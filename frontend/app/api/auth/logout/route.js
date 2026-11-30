import { NextResponse } from 'next/server.js';
import {
  getSessionCookieOptions,
  SESSION_COOKIE_NAME
} from '../../../../lib/serverConfig.js';
import { validateCsrfOrigin } from '../../../../lib/csrf.js';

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

  // 2. Clear HttpOnly session cookie
  const res = responseJson(
    { status: 'success', message: 'Logged out successfully' },
    { status: 200 }
  );

  res.cookies.set(SESSION_COOKIE_NAME, '', getSessionCookieOptions({
    maxAge: 0,
    expires: new Date(0)
  }));

  return res;
}
