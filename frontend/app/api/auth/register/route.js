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
const SAFE_REGISTER_4XX_MESSAGES = new Set([
  'Email is already registered'
]);

function responseJson(body, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Cache-Control', 'no-store');
  return NextResponse.json(body, { ...init, headers });
}

export async function POST(request) {
  // 1. CSRF origin verification
  const csrfCheck = validateCsrfOrigin(request);
  if (!csrfCheck.valid) {
    return responseJson(
      { error: 'Forbidden: Invalid request origin' },
      { status: 403 }
    );
  }

  // 2. Request body validation with 100KB stream limit and Content-Type enforcement
  const jsonResult = await readJsonBody(request);
  if (jsonResult.error) {
    return responseJson(
      { error: jsonResult.message || 'Invalid request body' },
      { status: jsonResult.status || 400 }
    );
  }

  const { name, email, password } = jsonResult.data || {};

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return responseJson(
      { error: 'Name is required' },
      { status: 400 }
    );
  }

  if (!email || typeof email !== 'string' || email.trim().length === 0) {
    return responseJson(
      { error: 'Email is required' },
      { status: 400 }
    );
  }

  if (!password || typeof password !== 'string' || password.length < 8) {
    return responseJson(
      { error: 'Password must be at least 8 characters long' },
      { status: 400 }
    );
  }

  // 3. Upstream registration request
  let backendUrl;
  try {
    backendUrl = getBackendApiUrl();
  } catch {
    return responseJson(
      { error: 'Registration service unavailable' },
      { status: 500 }
    );
  }

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(`${backendUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        name: name.trim(),
        email: email.trim(),
        password
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return responseJson(
        { error: 'Registration service timed out' },
        { status: 504 }
      );
    }
    return responseJson(
      { error: 'Registration service unavailable' },
      { status: 502 }
    );
  }

  // Refuse redirects
  if (REDIRECT_STATUSES.has(upstreamResponse.status) || upstreamResponse.type === 'opaqueredirect') {
    return responseJson(
      { error: 'Upstream redirected unexpectedly' },
      { status: 502 }
    );
  }

  if (upstreamResponse.status >= 500) {
    const headers = { 'Cache-Control': 'no-store' };
    const retryAfter = upstreamResponse.headers.get('retry-after');
    if (retryAfter) headers['Retry-After'] = retryAfter;
    return NextResponse.json(
      { error: 'Registration service unavailable' },
      { status: upstreamResponse.status, headers }
    );
  }

  const contentType = upstreamResponse.headers.get('content-type') || '';
  const mediaType = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return responseJson(
      { error: 'Unexpected registration response from backend' },
      { status: 502 }
    );
  }

  let responseData;
  try {
    responseData = await upstreamResponse.json();
  } catch {
    return responseJson(
      { error: 'Malformed registration response from backend' },
      { status: 502 }
    );
  }

  if (!responseData || typeof responseData !== 'object' || Array.isArray(responseData)) {
    return responseJson(
      { error: 'Malformed registration response from backend' },
      { status: 502 }
    );
  }

  if (!upstreamResponse.ok) {
    const headers = { 'Cache-Control': 'no-store' };
    const retryAfter = upstreamResponse.headers.get('retry-after');
    if (retryAfter) headers['Retry-After'] = retryAfter;

    const candidate = typeof responseData.message === 'string'
      ? responseData.message
      : null;
    const upstreamMessage = candidate && SAFE_REGISTER_4XX_MESSAGES.has(candidate.trim())
      ? candidate.trim()
      : 'Registration failed';

    return NextResponse.json(
      { error: upstreamMessage },
      { status: upstreamResponse.status, headers }
    );
  }

  // 5. Success: Set HttpOnly session cookie and return user profile ONLY (no token in body)
  const token = responseData.data?.token;
  const user = responseData.data?.user;
  if (!validateAuthenticationResponse(token, user)) {
    return responseJson(
      { error: 'Malformed registration response from backend' },
      { status: 502 }
    );
  }

  const res = responseJson(
    { status: 'success', data: { user } },
    { status: 201 }
  );
  res.cookies.set(SESSION_COOKIE_NAME, token.trim(), getSessionCookieOptions());
  return res;
}
