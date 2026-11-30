import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  GET as proxyGet,
  POST as proxyPost,
  PATCH as proxyPatch,
  DELETE as proxyDelete
} from '../app/api/backend/[...path]/route.js';
import { SESSION_COOKIE_NAME } from '../lib/serverConfig.js';

const VALID_UUID = 'a1b2c3d4-e5f6-4a1b-8c2d-3e4f5a6b7c8d';
const MOCK_TOKEN = 'mock-session-jwt-token';

function makeAuthHeaders(extra = {}) {
  return {
    'Origin': 'http://localhost:3001',
    'Cookie': `${SESSION_COOKIE_NAME}=${MOCK_TOKEN}`,
    ...extra
  };
}

describe('Restricted Authenticated Backend Proxy (/api/backend/[...path])', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('Authentication & Session Protection', () => {
    it('rejects unauthenticated requests without session cookie with 401', async () => {
      const request = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET'
      });
      const response = await proxyGet(request, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(response.status, 401);
      const json = await response.json();
      assert.equal(json.error, 'Authentication required');
    });

    it('injects Authorization Bearer token into upstream request', async () => {
      let interceptedHeaders = null;
      globalThis.fetch = async (url, options) => {
        interceptedHeaders = options.headers;
        return new Response(JSON.stringify({ status: 'success', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const response = await proxyGet(request, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(response.status, 200);
      assert.ok(interceptedHeaders);
      assert.equal(interceptedHeaders.get('authorization'), `Bearer ${MOCK_TOKEN}`);
    });

    it('clears session cookie if upstream returns 401 (token invalidated/expired)', async () => {
      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'error', message: 'Token invalid' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const response = await proxyGet(request, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(response.status, 401);
      const cookieHeader = response.headers.get('set-cookie');
      assert.ok(cookieHeader);
      assert.ok(cookieHeader.includes('Max-Age=0'));
    });
  });

  describe('CSRF Origin Verification', () => {
    it('rejects POST request with untrusted Origin header (403)', async () => {
      const request = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: {
          'Origin': 'http://evil-site.com',
          'Cookie': `${SESSION_COOKIE_NAME}=${MOCK_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ title: 'Test Change' })
      });

      const response = await proxyPost(request, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(response.status, 403);
      const json = await response.json();
      assert.match(json.error, /Invalid request origin/);
    });

    it('allows GET requests even without origin header', async () => {
      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'success', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: {
          'Cookie': `${SESSION_COOKIE_NAME}=${MOCK_TOKEN}`
        }
      });

      const response = await proxyGet(request, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(response.status, 200);
    });
  });

  describe('Explicit Route & Method Allowlist', () => {
    it('allows valid allowlisted routes: GET and POST /changes', async () => {
      globalThis.fetch = async (url) => {
        assert.ok(url.includes('/api/v1/changes'));
        return new Response(JSON.stringify({ status: 'success', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const getReq = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const getRes = await proxyGet(getReq, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(getRes.status, 200);
    });

    it('allows valid allowlisted routes: POST /changes/:id/submit, approve, reject, close, analyze, evidence', async () => {
      const actions = ['submit', 'approve', 'reject', 'close', 'analyze', 'evidence'];

      for (const action of actions) {
        let calledUrl = '';
        globalThis.fetch = async (url) => {
          calledUrl = url;
          return new Response(JSON.stringify({ status: 'success' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        };

        const req = new Request(`http://localhost:3001/api/backend/api/v1/changes/${VALID_UUID}/${action}`, {
          method: 'POST',
          headers: makeAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({})
        });

        const res = await proxyPost(req, {
          params: Promise.resolve({ path: ['api', 'v1', 'changes', VALID_UUID, action] })
        });

        assert.equal(res.status, 200, `Expected 200 for action ${action}`);
        assert.ok(calledUrl.endsWith(`/api/v1/changes/${VALID_UUID}/${action}`));
      }
    });

    it('allows GET /evidence/:id and GET /changes/:id/evidence', async () => {
      globalThis.fetch = async (url) => {
        return new Response(JSON.stringify({ status: 'success' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      // GET /changes/:id/evidence
      const req1 = new Request(`http://localhost:3001/api/backend/api/v1/changes/${VALID_UUID}/evidence`, {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res1 = await proxyGet(req1, {
        params: Promise.resolve({ path: ['api', 'v1', 'changes', VALID_UUID, 'evidence'] })
      });
      assert.equal(res1.status, 200);

      // GET /evidence/:id
      const req2 = new Request(`http://localhost:3001/api/backend/api/v1/evidence/${VALID_UUID}`, {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res2 = await proxyGet(req2, {
        params: Promise.resolve({ path: ['api', 'v1', 'evidence', VALID_UUID] })
      });
      assert.equal(res2.status, 200);
    });

    it('rejects arbitrary unlisted routes (404)', async () => {
      const disallowedPaths = [
        ['api', 'v1', 'users'],
        ['api', 'v1', 'admin', 'secrets'],
        ['secret'],
        ['etc', 'passwd'],
        ['api', 'v1', 'audit']
      ];

      for (const p of disallowedPaths) {
        const req = new Request(`http://localhost:3001/api/backend/${p.join('/')}`, {
          method: 'GET',
          headers: makeAuthHeaders()
        });
        const res = await proxyGet(req, { params: Promise.resolve({ path: p }) });
        assert.equal(res.status, 404, `Expected 404 for unlisted path: ${p.join('/')}`);
      }
    });

    it('rejects disallowed methods on allowed routes (405)', async () => {
      // DELETE on /changes/:id is not supported
      const req = new Request(`http://localhost:3001/api/backend/api/v1/changes/${VALID_UUID}`, {
        method: 'DELETE',
        headers: makeAuthHeaders()
      });
      const res = await proxyDelete(req, {
        params: Promise.resolve({ path: ['api', 'v1', 'changes', VALID_UUID] })
      });
      assert.equal(res.status, 405);
    });
  });

  describe('UUID Validation', () => {
    it('rejects invalid UUID format on parameterized paths with 400', async () => {
      const invalidIds = ['not-a-uuid', '12345', '123e4567-e89b-invalid-id', '../../../hack'];

      for (const badId of invalidIds) {
        const req = new Request(`http://localhost:3001/api/backend/api/v1/changes/${badId}`, {
          method: 'GET',
          headers: makeAuthHeaders()
        });
        const res = await proxyGet(req, {
          params: Promise.resolve({ path: ['api', 'v1', 'changes', badId] })
        });
        assert.equal(res.status, 400, `Expected 400 for bad id: ${badId}`);
        const json = await res.json();
        assert.match(json.error, /UUID required|Path traversal attempt rejected/);
      }
    });
  });

  describe('Query Parameter Restrictions', () => {
    it('allows allowed query parameters on GET /changes', async () => {
      let forwardedUrl = '';
      globalThis.fetch = async (url) => {
        forwardedUrl = url;
        return new Response(JSON.stringify({ status: 'success', data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes?status=DRAFT&riskLevel=HIGH&page=1&limit=20', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 200);
      assert.ok(forwardedUrl.includes('status=DRAFT'));
      assert.ok(forwardedUrl.includes('riskLevel=HIGH'));
    });

    it('rejects disallowed query parameters on GET /changes with 400', async () => {
      const req = new Request('http://localhost:3001/api/backend/api/v1/changes?status=DRAFT&admin=true', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 400);
      const json = await res.json();
      assert.match(json.error, /Disallowed query parameter/);
    });

    it('rejects query parameters on routes that do not accept them', async () => {
      const req = new Request(`http://localhost:3001/api/backend/api/v1/changes/${VALID_UUID}?include=all`, {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, {
        params: Promise.resolve({ path: ['api', 'v1', 'changes', VALID_UUID] })
      });
      assert.equal(res.status, 400);
    });
  });

  describe('Payload Size & Header Protection', () => {
    it('rejects payload exceeding 100KB with 413 Payload Too Large', async () => {
      const largePayload = 'a'.repeat(101 * 1024); // 101KB
      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: makeAuthHeaders({
          'Content-Type': 'application/json',
          'Content-Length': String(largePayload.length)
        }),
        body: largePayload
      });

      const res = await proxyPost(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 413);
      const json = await res.json();
      assert.match(json.error, /Payload too large/);
    });

    it('strips client-supplied Authorization header and prevents token override', async () => {
      let forwardedAuth = '';
      globalThis.fetch = async (url, options) => {
        forwardedAuth = options.headers.get('authorization');
        return new Response(JSON.stringify({ status: 'success' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders({
          'Authorization': 'Bearer evil-spoofed-token'
        })
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 200);
      assert.equal(forwardedAuth, `Bearer ${MOCK_TOKEN}`);
      assert.notEqual(forwardedAuth, 'Bearer evil-spoofed-token');
    });

    it('handles upstream service timeouts with clean 504 and no internal leak', async () => {
      globalThis.fetch = async () => {
        const err = new Error('Timeout');
        err.name = 'TimeoutError';
        throw err;
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 504);
      const json = await res.json();
      assert.equal(json.error, 'Upstream service timed out');
      assert.equal(JSON.stringify(json).includes('127.0.0.1'), false);
    });

    it('handles upstream connection failure with clean 502 and no internal leak', async () => {
      globalThis.fetch = async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:3000');
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Upstream service unavailable');
      assert.equal(JSON.stringify(json).includes('ECONNREFUSED'), false);
    });

    it('accepts application/json parameters and rejects lookalike media types', async () => {
      const validReq = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: makeAuthHeaders({ 'Content-Type': ' Application/JSON ; charset=utf-8 ' }),
        body: JSON.stringify({ title: 'Valid' })
      });
      globalThis.fetch = async () => new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
      const validRes = await proxyPost(validReq, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(validRes.status, 200);

      for (const contentType of ['text/application/json', 'application/json-seq', 'application/json-patch+json']) {
        const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
          method: 'POST',
          headers: makeAuthHeaders({ 'Content-Type': contentType }),
          body: JSON.stringify({ title: 'Invalid media type' })
        });
        const res = await proxyPost(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
        assert.equal(res.status, 415);
      }
    });

    it('rejects upstream responses that declare more than 5 MB', async () => {
      globalThis.fetch = async () => new Response('declared oversized', {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(5 * 1024 * 1024 + 1)
        }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Upstream response too large');
    });

    it('rejects upstream streaming bodies larger than 5 MB and cancels the reader', async () => {
      let cancelled = false;
      const stream = new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(5 * 1024 * 1024 + 1));
        },
        cancel() {
          cancelled = true;
        }
      });

      globalThis.fetch = async () => new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Upstream response too large');
      assert.equal(cancelled, true);
    });

    it('returns a controlled 502 when upstream response streaming fails', async () => {
      const stream = new ReadableStream({
        pull(controller) {
          controller.error(new Error('upstream stream failure'));
        }
      });

      globalThis.fetch = async () => new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Invalid upstream response');
    });

    it('returns null bodies for upstream 204, 205 and 304 responses', async () => {
      for (const status of [204, 205, 304]) {
        globalThis.fetch = async () => new Response(null, {
          status,
          headers: { 'Content-Type': 'application/json' }
        });

        const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
          method: 'GET',
          headers: makeAuthHeaders()
        });
        const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
        assert.equal(res.status, status);
        assert.equal(await res.text(), '');
      }
    });

    it('forwards valid upstream responses below the 5 MB limit', async () => {
      const responseBody = JSON.stringify({ status: 'success', data: [{ id: '1' }] });
      globalThis.fetch = async () => new Response(responseBody, {
        status: 202,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': String(Buffer.byteLength(responseBody))
        }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });

      assert.equal(res.status, 202);
      assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(await res.text(), responseBody);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });

    it('returns controlled 502 for malformed upstream Content-Length', async () => {
      let cancelled = false;
      const stream = new ReadableStream({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('{"status":"success"}'));
          controller.close();
        },
        cancel() {
          cancelled = true;
        }
      });

      globalThis.fetch = async () => new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': 'not-a-number'
        }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });

      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Invalid upstream response');
      assert.equal(cancelled, true);
    });

    it('returns controlled 502 and attempts cancellation for oversized upstream Content-Length', async () => {
      let cancelled = false;
      const stream = new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(1));
          controller.close();
        },
        cancel() {
          cancelled = true;
        }
      });

      globalThis.fetch = async () => new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(5 * 1024 * 1024 + 1)
        }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });

      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Upstream response too large');
      assert.equal(cancelled, true);
    });

    it('returns controlled 502 and cancels when a streaming response exceeds 5 MB across chunks', async () => {
      let cancelled = false;
      let chunkIndex = 0;

      const stream = new ReadableStream({
        pull(controller) {
          chunkIndex += 1;
          controller.enqueue(new Uint8Array(3 * 1024 * 1024));
        },
        cancel() {
          cancelled = true;
        }
      });

      globalThis.fetch = async () => new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });

      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Upstream response too large');
      assert.equal(cancelled, true);
    });
  });
});
