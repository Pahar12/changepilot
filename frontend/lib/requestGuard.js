'use strict';

import { MAX_BODY_SIZE_BYTES } from './serverConfig.js';

/**
 * Reads an incoming request body stream with a strict byte limit.
 * Prevents memory exhaustion attacks by stopping consumption as soon
 * as accumulated bytes exceed maxBytes, even on chunked requests or
 * requests with missing or falsified Content-Length headers.
 *
 * @param {Request} request
 * @param {number} [maxBytes]
 * @returns {Promise<{ buffer: Uint8Array|null, byteLength: number, error?: string, status?: number, message?: string }>}
 */
export async function readBodyWithLimit(request, maxBytes = MAX_BODY_SIZE_BYTES) {
  // 1. Fast-fail check on Content-Length header if present
  const contentLengthHeader = request.headers?.get ? request.headers.get('content-length') : null;
  if (contentLengthHeader !== null && contentLengthHeader !== undefined && contentLengthHeader !== '') {
    if (!/^\d+$/.test(contentLengthHeader)) {
      return {
        buffer: null,
        byteLength: 0,
        error: 'INVALID_CONTENT_LENGTH',
        status: 400,
        message: 'Invalid Content-Length header'
      };
    }

    const declaredLength = Number(contentLengthHeader);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
      return {
        buffer: null,
        byteLength: 0,
        error: 'INVALID_CONTENT_LENGTH',
        status: 400,
        message: 'Invalid Content-Length header'
      };
    }

    if (declaredLength > maxBytes) {
      return {
        buffer: null,
        byteLength: 0,
        error: 'PAYLOAD_TOO_LARGE',
        status: 413,
        message: `Payload too large (max ${maxBytes} bytes allowed)`
      };
    }
  }

  // 2. If no body stream is available
  if (!request.body) {
    return { buffer: null, byteLength: 0 };
  }

  // 3. Stream-read chunks with running byte counter
  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        // Abort the stream immediately to save memory and server bandwidth
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancellation error
        }
        return {
          buffer: null,
          byteLength: totalBytes,
          error: 'PAYLOAD_TOO_LARGE',
          status: 413,
          message: `Payload too large (max ${maxBytes} bytes allowed)`
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      buffer: null,
      byteLength: totalBytes,
      error: 'READ_FAILED',
      status: 400,
      message: 'Failed to read request payload stream'
    };
  }

  if (totalBytes === 0) {
    return { buffer: null, byteLength: 0 };
  }

  // 4. Concatenate collected chunks into a single Uint8Array
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { buffer: combined, byteLength: totalBytes };
}

/**
 * Validates Content-Type and parses JSON payload with strict body limit.
 *
 * @param {Request} request
 * @param {number} [maxBytes]
 * @returns {Promise<{ data: any, error?: string, status?: number, message?: string }>}
 */
export async function readJsonBody(request, maxBytes = MAX_BODY_SIZE_BYTES) {
  const contentType = request.headers?.get ? (request.headers.get('content-type') || '') : '';

  const bodyResult = await readBodyWithLimit(request, maxBytes);
  if (bodyResult.error) {
    return {
      data: null,
      error: bodyResult.error,
      status: bodyResult.status,
      message: bodyResult.message
    };
  }

  // If a body payload was provided, verify the exact media type is application/json.
  if (bodyResult.buffer && bodyResult.byteLength > 0) {
    const mediaType = contentType.split(';', 1)[0].trim().toLowerCase();
    if (mediaType !== 'application/json') {
      return {
        data: null,
        error: 'UNSUPPORTED_MEDIA_TYPE',
        status: 415,
        message: 'Unsupported Content-Type: only application/json is accepted'
      };
    }

    try {
      const text = new TextDecoder().decode(bodyResult.buffer);
      return { data: JSON.parse(text) };
    } catch {
      return {
        data: null,
        error: 'INVALID_JSON',
        status: 400,
        message: 'Invalid JSON request body'
      };
    }
  }

  return { data: {} };
}
