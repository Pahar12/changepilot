'use strict';

/**
 * Custom error class for API errors with status code and optional retry-after metadata.
 */
export class ApiError extends Error {
  constructor(message, status, details = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.retryAfter = details.retryAfter || null;
  }
}

/**
 * Client-side fetch wrapper for interacting with Next.js BFF endpoints.
 * Automatically prefixes backend calls to /api/backend and parses responses.
 *
 * @param {string} endpoint - API path, e.g. '/api/auth/login' or '/changes'
 * @param {RequestInit} [options]
 * @returns {Promise<any>}
 */
export async function apiFetch(endpoint, options = {}) {
  let url = endpoint;
  if (!url.startsWith('/api/')) {
    // Route backend requests through the restricted BFF proxy
    url = `/api/backend${url.startsWith('/') ? '' : '/'}${url}`;
  }

  const headers = new Headers(options.headers || {});
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
    options = {
      ...options,
      body: JSON.stringify(options.body)
    };
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin'
  });

  const contentType = response.headers.get('content-type') || '';
  let data = null;

  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
    try {
      data = await response.text();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message =
      (data && typeof data === 'object' && (data.error || data.message)) ||
      response.statusText ||
      `Request failed with status ${response.status}`;

    const retryAfter = response.headers.get('retry-after');
    throw new ApiError(message, response.status, {
      ...((data && typeof data === 'object') ? data : {}),
      retryAfter: retryAfter ? parseInt(retryAfter, 10) : null
    });
  }

  return data;
}
