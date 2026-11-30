'use strict';

/**
 * Server-only configuration for ChangePilot BFF (Backend-for-Frontend).
 * This module is never bundled into client-side code.
 */

export const SESSION_COOKIE_NAME = 'cp_session';
export const COOKIE_MAX_AGE_SECONDS = 86400;
export const MAX_BODY_SIZE_BYTES = 100 * 1024;
export const UPSTREAM_TIMEOUT_MS = 5000;

/**
 * Validates and retrieves the upstream Express backend base URL.
 * In production, BACKEND_API_URL is strictly required.
 * In development and test environments, falls back to http://127.0.0.1:3000.
 */
export function getBackendApiUrl() {
  const isProd = process.env.NODE_ENV === 'production';
  const rawUrl = process.env.BACKEND_API_URL;

  if (isProd && (!rawUrl || typeof rawUrl !== 'string' || rawUrl.trim().length === 0)) {
    throw new Error('Backend configuration unavailable');
  }

  const effectiveUrl = (rawUrl && rawUrl.trim().length > 0) ? rawUrl.trim() : 'http://127.0.0.1:3000';
  let parsed;
  try {
    parsed = new URL(effectiveUrl);
  } catch {
    throw new Error('Backend configuration unavailable');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Backend configuration unavailable');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Backend configuration unavailable');
  }

  // Return normalized origin without path, query or trailing slashes
  return `${parsed.protocol}//${parsed.host}`;
}

/**
 * Standard cookie options for the HttpOnly session token.
 * Secure=true strictly in production, Secure=false for local HTTP development.
 */
export function getSessionCookieOptions(overrides = {}) {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
    ...overrides
  };
}

/**
 * Formats a Set-Cookie header string for clearing the session cookie.
 * Ensures identical attributes (Path=/, HttpOnly, SameSite=Lax, and Secure in prod)
 * alongside Max-Age=0 and epoch Expires for cross-browser compliance.
 */
export function buildClearCookieHeader() {
  const isProd = process.env.NODE_ENV === 'production';
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${isProd ? '; Secure' : ''}`;
}

/**
 * Returns set of allowed origins for CSRF validation.
 * In production, FRONTEND_ORIGIN is strictly required and localhost defaults are disallowed.
 */
export function getAllowedOrigins() {
  const isProd = process.env.NODE_ENV === 'production';
  const customOrigin = process.env.FRONTEND_ORIGIN;

  if (isProd && (!customOrigin || typeof customOrigin !== 'string' || customOrigin.trim().length === 0)) {
    throw new Error('Frontend configuration unavailable');
  }

  const origins = new Set();

  if (!isProd) {
    origins.add('http://localhost:3001');
    origins.add('http://127.0.0.1:3001');
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }

  if (customOrigin) {
    const parts = customOrigin.split(',').map((origin) => origin.trim()).filter(Boolean);
    for (const part of parts) {
      let parsed;
      try {
        parsed = new URL(part);
      } catch {
        if (isProd) throw new Error('Frontend configuration unavailable');
        continue;
      }

      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        if (isProd) throw new Error('Frontend configuration unavailable');
        continue;
      }

      if (isProd && parsed.host.includes('*')) {
        throw new Error('Frontend configuration unavailable');
      }

      origins.add(`${parsed.protocol}//${parsed.host}`);
    }

    if (isProd && origins.size === 0) {
      throw new Error('Frontend configuration unavailable');
    }
  }

  return origins;
}

/**
 * Validates the structure and content of an authentication response.
 * Ensures the presence of required fields and checks the role against allowed values.
 */
export function validateAuthenticationResponse(token, user) {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token !== token.trim()
  ) {
    return false;
  }

  return validateUserProfile(user);
}

export function validateUserProfile(user) {
  const allowedRoles = new Set(['REQUESTER', 'REVIEWER', 'ADMIN']);

  if (!user || typeof user !== 'object' || Array.isArray(user)) return false;
  if (typeof user.id !== 'string' || user.id.trim().length === 0) return false;
  if (typeof user.name !== 'string' || user.name.trim().length === 0) return false;
  if (typeof user.email !== 'string' || user.email.trim().length === 0) return false;
  if (typeof user.role !== 'string' || !allowedRoles.has(user.role)) return false;

  return true;
}
