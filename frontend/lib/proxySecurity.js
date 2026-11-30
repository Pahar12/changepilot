'use strict';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHANGES_ALLOWED_QUERY_PARAMS = new Set(['status', 'riskLevel', 'page', 'limit']);
const CHANGE_STATUSES = new Set(['DRAFT', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CLOSED']);
const RISK_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

/**
 * Hop-by-hop headers that must never be forwarded to the upstream backend.
 */
export const FORBIDDEN_FORWARD_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'authorization',
  'cookie'
]);

/**
 * Validates a string as a valid UUID format.
 * @param {string} val
 * @returns {boolean}
 */
export function isValidUuid(val) {
  return typeof val === 'string' && UUID_REGEX.test(val);
}

/**
 * Checks a path segments array and HTTP method against the strict proxy allowlist.
 * Explicitly guards against URL encoding manipulation, path traversal (..), null bytes,
 * and unauthorized query parameters.
 *
 * Supported backend paths:
 * - GET /api/v1/changes
 * - POST /api/v1/changes
 * - GET /api/v1/changes/:id
 * - PATCH /api/v1/changes/:id
 * - POST /api/v1/changes/:id/submit
 * - POST /api/v1/changes/:id/approve
 * - POST /api/v1/changes/:id/reject
 * - POST /api/v1/changes/:id/close
 * - POST /api/v1/changes/:id/analyze
 * - POST /api/v1/changes/:id/evidence
 * - GET /api/v1/changes/:id/evidence
 * - GET /api/v1/evidence/:id
 *
 * @param {string[]} segments - Array of path segments
 * @param {string} method - HTTP method in uppercase
 * @param {URLSearchParams} [searchParams] - Query parameters
 * @returns {{ allowed: boolean, backendPath?: string, status?: number, error?: string }}
 */
export function matchProxyRoute(segments, method, searchParams = new URLSearchParams()) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { allowed: false, status: 404, error: 'Endpoint not found' };
  }

  // 1. Decode each segment and verify no traversal (.., /, \, null byte)
  const decodedSegments = [];
  for (const seg of segments) {
    if (typeof seg !== 'string') {
      return { allowed: false, status: 400, error: 'Invalid path segment' };
    }

    let decoded;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return { allowed: false, status: 400, error: 'Malformed URL encoding in path segment' };
    }

    // Path traversal and null byte guard
    if (
      decoded.includes('..') ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      decoded.includes('\0')
    ) {
      return { allowed: false, status: 400, error: 'Path traversal attempt rejected' };
    }

    decodedSegments.push(decoded);
  }

  // 2. Normalize segments: strip leading 'api' / 'v1'
  let normalized = [...decodedSegments];
  if (normalized[0] === 'api' && normalized[1] === 'v1') {
    normalized = normalized.slice(2);
  } else if (normalized[0] === 'v1') {
    normalized = normalized.slice(1);
  }

  const upperMethod = method ? method.toUpperCase() : 'GET';

  // Route 1: /changes
  if (normalized.length === 1 && normalized[0] === 'changes') {
    if (upperMethod === 'GET') {
      const seen = new Set();

      // Validate query parameters
      for (const key of searchParams.keys()) {
        if (!CHANGES_ALLOWED_QUERY_PARAMS.has(key)) {
          return { allowed: false, status: 400, error: `Disallowed query parameter: "${key}"` };
        }
        if (seen.has(key)) {
          return { allowed: false, status: 400, error: `Duplicate query parameter: "${key}"` };
        }
        seen.add(key);
      }

      for (const [key, value] of searchParams.entries()) {
        if (value.length === 0 || value.includes('\0')) {
          return { allowed: false, status: 400, error: `Invalid value for query parameter: "${key}"` };
        }

        if (key === 'status' && !CHANGE_STATUSES.has(value)) {
          return { allowed: false, status: 400, error: 'Invalid status query parameter' };
        }
        if (key === 'riskLevel' && !RISK_LEVELS.has(value)) {
          return { allowed: false, status: 400, error: 'Invalid riskLevel query parameter' };
        }
        if (key === 'page' || key === 'limit') {
          if (!/^\d+$/.test(value)) {
            return { allowed: false, status: 400, error: `Invalid ${key} query parameter` };
          }
          const number = Number(value);
          if (!Number.isSafeInteger(number) || number <= 0) {
            return { allowed: false, status: 400, error: `Invalid ${key} query parameter` };
          }
          if (key === 'limit' && number > 100) {
            return { allowed: false, status: 400, error: 'limit must not exceed 100' };
          }
        }
      }

      return { allowed: true, backendPath: '/api/v1/changes' };
    }

    if (upperMethod === 'POST') {
      if (searchParams.toString().length > 0) {
        return { allowed: false, status: 400, error: 'Query parameters not permitted on POST /changes' };
      }
      return { allowed: true, backendPath: '/api/v1/changes' };
    }

    return { allowed: false, status: 405, error: `Method ${upperMethod} not allowed on /changes` };
  }

  // Route 2: /changes/:id
  if (normalized.length === 2 && normalized[0] === 'changes') {
    const id = normalized[1];
    if (!isValidUuid(id)) {
      return { allowed: false, status: 400, error: 'Invalid change ID format (UUID required)' };
    }

    if (upperMethod === 'GET' || upperMethod === 'PATCH') {
      if (searchParams.toString().length > 0) {
        return { allowed: false, status: 400, error: `Query parameters not permitted on ${upperMethod} /changes/:id` };
      }
      return { allowed: true, backendPath: `/api/v1/changes/${encodeURIComponent(id)}` };
    }
    return { allowed: false, status: 405, error: `Method ${upperMethod} not allowed on /changes/:id` };
  }

  // Route 3: /changes/:id/(submit|approve|reject|close|analyze|evidence)
  if (normalized.length === 3 && normalized[0] === 'changes') {
    const id = normalized[1];
    const subAction = normalized[2];
    if (!isValidUuid(id)) {
      return { allowed: false, status: 400, error: 'Invalid change ID format (UUID required)' };
    }
    if (searchParams.toString().length > 0) {
      return { allowed: false, status: 400, error: `Query parameters not permitted on /changes/:id/${subAction}` };
    }

    if (subAction === 'evidence') {
      if (upperMethod === 'GET' || upperMethod === 'POST') {
        return { allowed: true, backendPath: `/api/v1/changes/${encodeURIComponent(id)}/evidence` };
      }
      return { allowed: false, status: 405, error: `Method ${upperMethod} not allowed on /changes/:id/evidence` };
    }

    if (['submit', 'approve', 'reject', 'close', 'analyze'].includes(subAction) && upperMethod === 'POST') {
      return { allowed: true, backendPath: `/api/v1/changes/${encodeURIComponent(id)}/${subAction}` };
    }

    return { allowed: false, status: 405, error: `Method ${upperMethod} not allowed on /changes/:id/${subAction}` };
  }

  // Route 4: /evidence/:id
  if (normalized.length === 2 && normalized[0] === 'evidence') {
    const id = normalized[1];
    if (!isValidUuid(id)) {
      return { allowed: false, status: 400, error: 'Invalid evidence ID format (UUID required)' };
    }
    if (searchParams.toString().length > 0) {
      return { allowed: false, status: 400, error: 'Query parameters not permitted on GET /evidence/:id' };
    }
    if (upperMethod === 'GET') return { allowed: true, backendPath: `/api/v1/evidence/${encodeURIComponent(id)}` };
    return { allowed: false, status: 405, error: `Method ${upperMethod} not allowed on /evidence/:id` };
  }

  return { allowed: false, status: 404, error: 'Endpoint not found' };
}

/**
 * Sanitizes and prepares incoming headers for proxy forwarding.
 * Strips hop-by-hop headers, client cookies, and client Authorization headers.
 * Injects the secure Bearer token.
 *
 * @param {Headers} incomingHeaders
 * @param {string} token - Upstream JWT token
 * @returns {Headers}
 */
export function buildProxyUpstreamHeaders(incomingHeaders, token) {
  const outgoing = new Headers();
  const connectionHeader = incomingHeaders.get('connection');
  const connectionNominated = new Set();

  if (connectionHeader) {
    for (const name of connectionHeader.split(',')) {
      const trimmed = name.trim().toLowerCase();
      if (trimmed) connectionNominated.add(trimmed);
    }
  }

  for (const [key, value] of incomingHeaders.entries()) {
    const lower = key.toLowerCase();
    if (!FORBIDDEN_FORWARD_HEADERS.has(lower) && !connectionNominated.has(lower)) {
      outgoing.set(key, value);
    }
  }

  outgoing.set('Authorization', `Bearer ${token}`);
  outgoing.set('Accept', 'application/json');
  return outgoing;
}
