'use strict';

import { SESSION_COOKIE_NAME } from './serverConfig.js';

/**
 * Extracts the session token from a Next.js Request or standard Web Request.
 * Supports both request.cookies.get() and raw Cookie header parsing.
 *
 * @param {Request} request
 * @returns {string|null}
 */
export function extractSessionToken(request) {
  if (!request) return null;

  // Next.js NextRequest provides request.cookies
  if (request.cookies && typeof request.cookies.get === 'function') {
    const cookie = request.cookies.get(SESSION_COOKIE_NAME);
    if (cookie && typeof cookie.value === 'string' && cookie.value.trim().length > 0) {
      return cookie.value;
    }
  }

  // Fallback to standard Cookie header parsing
  const rawCookie = request.headers?.get ? request.headers.get('cookie') : null;
  if (!rawCookie) return null;

  const escapedName = SESSION_COOKIE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = rawCookie.match(new RegExp(`(?:^|;\\s*)${escapedName}=([^;]*)`));
  if (!match || match[1].trim().length === 0) return null;

  try {
    const decoded = decodeURIComponent(match[1]);
    return decoded.trim().length > 0 ? decoded : null;
  } catch {
    return null;
  }
}
