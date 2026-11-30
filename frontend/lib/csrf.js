'use strict';

import { getAllowedOrigins } from './serverConfig.js';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Validates request origin on mutation methods to prevent Cross-Site Request Forgery (CSRF).
 * Performs exact comparison against allowed origins. Never trusts incoming Host headers.
 *
 * @param {Request} request - Web API standard Request object
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateCsrfOrigin(request) {
  const method = request.method ? request.method.toUpperCase() : 'GET';
  if (!MUTATION_METHODS.has(method)) {
    return { valid: true };
  }

  const originHeader = request.headers?.get ? request.headers.get('origin') : null;
  const refererHeader = request.headers?.get ? request.headers.get('referer') : null;

  let sourceOrigin = null;

  if (originHeader) {
    if (originHeader === 'null' || originHeader.trim() === '') {
      return { valid: false, reason: 'Untrusted or null Origin header' };
    }
    try {
      const parsed = new URL(originHeader);
      sourceOrigin = `${parsed.protocol}//${parsed.host}`;
    } catch {
      return { valid: false, reason: 'Malformed Origin header' };
    }
  } else if (refererHeader) {
    if (refererHeader.trim() === '') {
      return { valid: false, reason: 'Empty Referer header' };
    }
    try {
      const parsed = new URL(refererHeader);
      sourceOrigin = `${parsed.protocol}//${parsed.host}`;
    } catch {
      return { valid: false, reason: 'Malformed Referer header' };
    }
  } else {
    // Both Origin and Referer missing on a state-changing mutation
    return { valid: false, reason: 'Missing Origin and Referer headers on state-changing request' };
  }

  let allowed;
  try {
    allowed = getAllowedOrigins();
  } catch {
    return { valid: false, reason: 'Origin configuration unavailable' };
  }

  if (!allowed.has(sourceOrigin)) {
    return { valid: false, reason: 'Untrusted request origin' };
  }

  return { valid: true };
}
