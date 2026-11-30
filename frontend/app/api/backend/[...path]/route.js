import { NextResponse } from 'next/server.js';
import {
  getBackendApiUrl,
  UPSTREAM_TIMEOUT_MS,
  buildClearCookieHeader
} from '../../../../lib/serverConfig.js';
import { validateCsrfOrigin } from '../../../../lib/csrf.js';
import { extractSessionToken } from '../../../../lib/session.js';
import { matchProxyRoute, buildProxyUpstreamHeaders } from '../../../../lib/proxySecurity.js';
import { readBodyWithLimit } from '../../../../lib/requestGuard.js';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NO_BODY_STATUSES = new Set([204, 205, 304]);
const MAX_UPSTREAM_RESPONSE_BYTES = 5 * 1024 * 1024;

function responseJson(body, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Cache-Control', 'no-store');
  return NextResponse.json(body, { ...init, headers });
}

async function readBoundedUpstreamResponse(upstreamResponse) {
  if (NO_BODY_STATUSES.has(upstreamResponse.status)) {
    return { kind: 'body', buffer: null };
  }

  const contentLength = upstreamResponse.headers.get('content-length');
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength.trim())) {
      if (upstreamResponse.body) {
        try { await upstreamResponse.body.cancel(); } catch {}
      }
      return { kind: 'read-error' };
    }

    const declaredLength = Number(contentLength.trim());
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
      if (upstreamResponse.body) {
        try { await upstreamResponse.body.cancel(); } catch {}
      }
      return { kind: 'read-error' };
    }

    if (declaredLength > MAX_UPSTREAM_RESPONSE_BYTES) {
      if (upstreamResponse.body) {
        try { await upstreamResponse.body.cancel(); } catch {}
      }
      return { kind: 'too-large' };
    }
  }

  if (!upstreamResponse.body) {
    return { kind: 'body', buffer: null };
  }

  const reader = upstreamResponse.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_UPSTREAM_RESPONSE_BYTES) {
        try {
          await reader.cancel();
        } catch {}
        return { kind: 'too-large' };
      }

      chunks.push(value);
    }
  } catch {
    try {
      await reader.cancel();
    } catch {}
    return { kind: 'read-error' };
  }

  if (totalBytes === 0) {
    return { kind: 'body', buffer: null };
  }

  const buffer = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { kind: 'body', buffer };
}

/**
 * Core reverse proxy dispatcher for authenticated client calls.
 */
async function handleProxyRequest(request, context) {
  // 1. Extract path segments safely (handling Next.js 15/16 Promise-based params)
  const resolvedParams = context?.params ? await context.params : {};
  const pathSegments = resolvedParams?.path || [];

  // 2. CSRF origin verification on mutations
  const csrfResult = validateCsrfOrigin(request);
  if (!csrfResult.valid) {
    return responseJson({ error: 'Forbidden: Invalid request origin' }, { status: 403 });
  }

  // 3. Read HttpOnly session token
  const token = extractSessionToken(request);
  if (!token) {
    return responseJson({ error: 'Authentication required' }, { status: 401 });
  }

  // 4. Parse URL and query params
  const url = new URL(request.url);
  const searchParams = url.searchParams;

  // 5. Match route against strict security allowlist
  const match = matchProxyRoute(pathSegments, request.method, searchParams);
  if (!match.allowed) {
    return responseJson({ error: match.error || 'Endpoint not found' }, { status: match.status || 404 });
  }

  // 6. Request body limit verification and Content-Type enforcement
  let bodyBuffer = undefined;
  const method = request.method ? request.method.toUpperCase() : 'GET';

  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
    const bodyResult = await readBodyWithLimit(request);
    if (bodyResult.error) {
      return responseJson(
        { error: bodyResult.message || 'Payload too large (max 100KB allowed)' },
        { status: bodyResult.status || 400 }
      );
    }

    if (bodyResult.buffer && bodyResult.byteLength > 0) {
      const incomingContentType = request.headers.get('content-type') || '';
      const mediaType = incomingContentType.split(';', 1)[0].trim().toLowerCase();
      if (mediaType !== 'application/json') {
        return responseJson({ error: 'Unsupported Content-Type: only application/json is accepted' }, { status: 415 });
      }
      bodyBuffer = bodyResult.buffer;
    }
  }

  // 7. Sanitize and prepare upstream request
  const upstreamHeaders = buildProxyUpstreamHeaders(request.headers, token);
  let backendBase;
  try {
    backendBase = getBackendApiUrl();
  } catch {
    return responseJson({ error: 'Backend service unavailable' }, { status: 500 });
  }

  const queryString = searchParams.toString();
  const upstreamUrl = `${backendBase}${match.backendPath}${queryString ? `?${queryString}` : ''}`;

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      body: bodyBuffer,
      redirect: 'manual', // Never follow arbitrary upstream redirects
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
  } catch (err) {
    if (err.name === 'TimeoutError') {
      return responseJson({ error: 'Upstream service timed out' }, { status: 504 });
    }
    return responseJson({ error: 'Upstream service unavailable' }, { status: 502 });
  }

  // Refuse upstream redirects to prevent redirect-based token or SSRF leakage
  if (REDIRECT_STATUSES.has(upstreamResponse.status) || upstreamResponse.type === 'opaqueredirect') {
    return responseJson({ error: 'Upstream redirected unexpectedly' }, { status: 502 });
  }

  const responseBodyResult = await readBoundedUpstreamResponse(upstreamResponse);

  if (responseBodyResult.kind === 'read-error') {
    return responseJson({ error: 'Invalid upstream response' }, { status: 502 });
  }

  if (responseBodyResult.kind === 'too-large') {
    return responseJson({ error: 'Upstream response too large' }, { status: 502 });
  }

  // 8. Prepare downstream response (never forwarding upstream Set-Cookie)
  const responseData = responseBodyResult.buffer;
  const downstreamHeaders = new Headers({ 'Cache-Control': 'no-store' });

  const upstreamContentType = upstreamResponse.headers.get('content-type');
  if (upstreamContentType) downstreamHeaders.set('Content-Type', upstreamContentType);

  // If upstream revoked or rejected the JWT token with 401, clear session cookie with full matching attributes
  if (upstreamResponse.status === 401) {
    downstreamHeaders.set('Set-Cookie', buildClearCookieHeader());
  }

  const responseBody = NO_BODY_STATUSES.has(upstreamResponse.status) ? null : responseData;

  return new Response(responseBody, {
    status: upstreamResponse.status,
    headers: downstreamHeaders
  });
}

export async function GET(request, context) { return handleProxyRequest(request, context); }
export async function POST(request, context) { return handleProxyRequest(request, context); }
export async function PATCH(request, context) { return handleProxyRequest(request, context); }
export async function PUT(request, context) { return handleProxyRequest(request, context); }
export async function DELETE(request, context) { return handleProxyRequest(request, context); }
