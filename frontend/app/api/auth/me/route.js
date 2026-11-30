import { NextResponse } from 'next/server.js';
import {
  getBackendApiUrl,
  getSessionCookieOptions,
  validateUserProfile,
  SESSION_COOKIE_NAME,
  UPSTREAM_TIMEOUT_MS
} from '../../../../lib/serverConfig.js';
import { extractSessionToken } from '../../../../lib/session.js';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function responseJson(body, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Cache-Control', 'no-store');
  return NextResponse.json(body, { ...init, headers });
}

export async function GET(request) {
  // 1. Read session token from cookie
  const token = extractSessionToken(request);
  if (!token) {
    return responseJson(
      { error: 'Authentication required' },
      { status: 401 }
    );
  }

  // 2. Query upstream backend for profile
  let backendUrl;
  try {
    backendUrl = getBackendApiUrl();
  } catch {
    return responseJson(
      { error: 'Authentication service unavailable' },
      { status: 500 }
    );
  }

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(`${backendUrl}/api/v1/auth/me`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return responseJson(
        { error: 'Authentication service timed out' },
        { status: 504 }
      );
    }
    return responseJson(
      { error: 'Authentication service unavailable' },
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

  // 3. If upstream returns 401 (session expired / revoked), clear cookie and return 401
  if (!upstreamResponse.ok && upstreamResponse.status === 401) {
    const res = responseJson(
      { error: 'Session expired or invalid' },
      { status: 401 }
    );
    res.cookies.set(SESSION_COOKIE_NAME, '', getSessionCookieOptions({
      maxAge: 0,
      expires: new Date(0)
    }));
    return res;
  }

  if (!upstreamResponse.ok) {
    if (upstreamResponse.status >= 500) {
      const headers = { 'Cache-Control': 'no-store' };
      const retryAfter = upstreamResponse.headers.get('retry-after');
      if (retryAfter) headers['Retry-After'] = retryAfter;
      return NextResponse.json(
        { error: 'Authentication service unavailable' },
        { status: upstreamResponse.status, headers }
      );
    }

    return responseJson(
      { error: 'Failed to verify session' },
      { status: upstreamResponse.status }
    );
  }

  const contentType = upstreamResponse.headers.get('content-type') || '';
  const mediaType = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return responseJson(
      { error: 'Unexpected profile response from backend' },
      { status: 502 }
    );
  }

  let responseData;
  try {
    responseData = await upstreamResponse.json();
  } catch {
    return responseJson(
      { error: 'Malformed profile response from backend' },
      { status: 502 }
    );
  }

  if (!responseData || typeof responseData !== 'object' || Array.isArray(responseData)) {
    return responseJson(
      { error: 'Malformed profile response from backend' },
      { status: 502 }
    );
  }

  const user = responseData.data?.user;
  if (!validateUserProfile(user)) {
    return responseJson(
      { error: 'Invalid profile data returned from backend' },
      { status: 502 }
    );
  }

  return responseJson(
    { status: 'success', data: { user } },
    { status: 200 }
  );
}
