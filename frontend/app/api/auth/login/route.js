import { NextResponse } from 'next/server.js';
import {
  getBackendApiUrl,
  getSessionCookieOptions,
  validateAuthenticationResponse,
  SESSION_COOKIE_NAME,
  UPSTREAM_TIMEOUT_MS
} from '../../../../lib/serverConfig.js';
import { validateCsrfOrigin } from '../../../../lib/csrf.js';
import { readJsonBody } from '../../../../lib/requestGuard.js';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SAFE_LOGIN_4XX_MESSAGES = new Set([
  'Invalid email or password',
  'Too many authentication attempts, please try again later'
]);

function responseJson(body, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Cache-Control', 'no-store');
  return NextResponse.json(body, { ...init, headers });
}

export async function POST(request) {
  const csrfCheck = validateCsrfOrigin(request);
  if (!csrfCheck.valid) {
    return responseJson({ error: 'Forbidden: Invalid request origin' }, { status: 403 });
  }

  const jsonResult = await readJsonBody(request);
  if (jsonResult.error) {
    return responseJson(
      { error: jsonResult.message || 'Invalid request body' },
      { status: jsonResult.status || 400 }
    );
  }

  const { email, password } = jsonResult.data || {};
  if (!email || typeof email !== 'string' || email.trim().length === 0 || typeof password !== 'string') {
    return responseJson({ error: 'Email and password are required' }, { status: 400 });
  }

  let backendUrl;
  try {
    backendUrl = getBackendApiUrl();
  } catch {
    return responseJson({ error: 'Authentication service unavailable' }, { status: 500 });
  }

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(`${backendUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return responseJson({ error: 'Authentication service timed out' }, { status: 504 });
    }
    return responseJson({ error: 'Authentication service unavailable' }, { status: 502 });
  }

  if (REDIRECT_STATUSES.has(upstreamResponse.status) || upstreamResponse.type === 'opaqueredirect') {
    return responseJson({ error: 'Upstream redirected unexpectedly' }, { status: 502 });
  }

  if (upstreamResponse.status >= 500) {
    const headers = { 'Cache-Control': 'no-store' };
    const retryAfter = upstreamResponse.headers.get('retry-after');
    if (retryAfter) headers['Retry-After'] = retryAfter;
    return NextResponse.json(
      { error: 'Authentication service unavailable' },
      { status: upstreamResponse.status, headers }
    );
  }

  const contentType = upstreamResponse.headers.get('content-type') || '';
  const mediaType = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return responseJson(
      { error: 'Unexpected authentication response from backend' },
      { status: 502 }
    );
  }

  let responseData;
  try {
    responseData = await upstreamResponse.json();
  } catch {
    return responseJson(
      { error: 'Malformed authentication response from backend' },
      { status: 502 }
    );
  }

  if (!responseData || typeof responseData !== 'object' || Array.isArray(responseData)) {
    return responseJson(
      { error: 'Malformed authentication response from backend' },
      { status: 502 }
    );
  }

  if (!upstreamResponse.ok) {
    const candidate = typeof responseData.message === 'string'
      ? responseData.message
      : null;
    const upstreamMessage = candidate && SAFE_LOGIN_4XX_MESSAGES.has(candidate.trim())
      ? candidate.trim()
      : 'Authentication failed';

    const headers = { 'Cache-Control': 'no-store' };
    const retryAfter = upstreamResponse.headers.get('retry-after');
    if (retryAfter) headers['Retry-After'] = retryAfter;

    return NextResponse.json(
      { error: upstreamMessage },
      { status: upstreamResponse.status, headers }
    );
  }

  const token = responseData.data?.token;
  const user = responseData.data?.user;
  if (!validateAuthenticationResponse(token, user)) {
    return responseJson({ error: 'Malformed authentication response from backend' }, { status: 502 });
  }

  const res = responseJson({ status: 'success', data: { user } }, { status: 200 });
  res.cookies.set(SESSION_COOKIE_NAME, token.trim(), getSessionCookieOptions());
  return res;
}
