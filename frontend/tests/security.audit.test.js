import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST as loginHandler } from '../app/api/auth/login/route.js';
import { POST as registerHandler } from '../app/api/auth/register/route.js';
import { POST as logoutHandler } from '../app/api/auth/logout/route.js';
import { GET as meHandler } from '../app/api/auth/me/route.js';
import {
  GET as proxyGet,
  POST as proxyPost,
  PATCH as proxyPatch,
  DELETE as proxyDelete
} from '../app/api/backend/[...path]/route.js';
import {
  getBackendApiUrl,
  getSessionCookieOptions,
  buildClearCookieHeader,
  getAllowedOrigins,
  validateUserProfile,
  validateAuthenticationResponse,
  SESSION_COOKIE_NAME,
  MAX_BODY_SIZE_BYTES
} from '../lib/serverConfig.js';
import { validateCsrfOrigin } from '../lib/csrf.js';
import { extractSessionToken } from '../lib/session.js';
import { matchProxyRoute, buildProxyUpstreamHeaders } from '../lib/proxySecurity.js';
import { readBodyWithLimit } from '../lib/requestGuard.js';

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';
const MOCK_TOKEN = 'mock-audit-jwt-token';

function makeAuthHeaders(extra = {}) {
  return {
    'Origin': 'http://localhost:3001',
    'Cookie': `${SESSION_COOKIE_NAME}=${MOCK_TOKEN}`,
    ...extra
  };
}

describe('Phase 2 Security & Correctness Audit', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  // =========================================================================
  // 1. Session Cookie Security
  // =========================================================================
  describe('1. Session Cookie Invariants', () => {
    it('sets Secure=true in production', () => {
      process.env.NODE_ENV = 'production';
      const opts = getSessionCookieOptions();
      assert.equal(opts.secure, true);
      assert.equal(opts.httpOnly, true);
      assert.equal(opts.sameSite, 'lax');
      assert.equal(opts.path, '/');
      assert.equal(opts.maxAge, 86400);

      const clearHeader = buildClearCookieHeader();
      assert.ok(clearHeader.includes('Secure'));
      assert.ok(clearHeader.includes('HttpOnly'));
      assert.ok(clearHeader.includes('SameSite=Lax'));
      assert.ok(clearHeader.includes('Max-Age=0'));
      assert.ok(clearHeader.includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT'));
    });

    it('sets Secure=false for local HTTP development', () => {
      process.env.NODE_ENV = 'development';
      const opts = getSessionCookieOptions();
      assert.equal(opts.secure, false);
      assert.equal(opts.httpOnly, true);
      assert.equal(opts.sameSite, 'lax');
      assert.equal(opts.path, '/');

      const clearHeader = buildClearCookieHeader();
      assert.equal(clearHeader.includes('; Secure'), false);
    });

    it('logout clears cookie with matching cookie attributes in production', async () => {
      process.env.NODE_ENV = 'production';
      process.env.FRONTEND_ORIGIN = 'http://localhost:3001';

      const req = new Request('http://localhost:3001/api/auth/logout', {
        method: 'POST',
        headers: { 'Origin': 'http://localhost:3001' }
      });
      const res = await logoutHandler(req);
      assert.equal(res.status, 200);

      const cookieHeader = res.headers.get('set-cookie');
      assert.ok(cookieHeader);
      assert.ok(cookieHeader.includes(`${SESSION_COOKIE_NAME}=;`));
      assert.ok(cookieHeader.includes('Max-Age=0'));
      assert.ok(cookieHeader.includes('Path=/'));
      assert.ok(cookieHeader.toLowerCase().includes('httponly'));
      assert.ok(cookieHeader.toLowerCase().includes('samesite=lax'));
      assert.ok(cookieHeader.includes('Secure'));
    });

    it('proxy clears cookie with matching attributes when upstream returns 401', async () => {
      process.env.NODE_ENV = 'production';
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';
      process.env.FRONTEND_ORIGIN = 'http://localhost:3001';

      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'error', message: 'Token expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 401);

      const cookieHeader = res.headers.get('set-cookie');
      assert.ok(cookieHeader);
      assert.ok(cookieHeader.includes(`${SESSION_COOKIE_NAME}=;`));
      assert.ok(cookieHeader.includes('Max-Age=0'));
      assert.ok(cookieHeader.includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT'));
      assert.ok(cookieHeader.includes('Secure'));
    });
  });

  // =========================================================================
  // 2. CSRF Origin Verification
  // =========================================================================
  describe('2. CSRF Origin Verification', () => {
    it('rejects untrusted Origin header on login, registration and proxy mutations', async () => {
      const endpoints = [
        { handler: loginHandler, name: 'login', body: { email: 'a@b.com', password: 'Password123!' } },
        { handler: registerHandler, name: 'register', body: { name: 'A', email: 'a@b.com', password: 'Password123!' } },
        { handler: logoutHandler, name: 'logout', body: {} }
      ];

      for (const ep of endpoints) {
        const req = new Request('http://localhost:3001/api/auth/' + ep.name, {
          method: 'POST',
          headers: {
            'Origin': 'http://attacker-site.com',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(ep.body)
        });
        const res = await ep.handler(req);
        assert.equal(res.status, 403, `Expected 403 for ${ep.name}`);
        const json = await res.json();
        assert.match(json.error, /Invalid request origin/);
      }
    });

    it('rejects malformed and null Origin headers', () => {
      const badOrigins = ['null', '', '   ', 'not-a-valid-url', 'javascript:alert(1)'];
      for (const origin of badOrigins) {
        const req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: { 'Origin': origin }
        });
        const result = validateCsrfOrigin(req);
        assert.equal(result.valid, false, `Expected invalid for Origin: "${origin}"`);
      }
    });

    it('rejects state-changing requests when both Origin and Referer are missing', () => {
      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Test' })
      });
      const result = validateCsrfOrigin(req);
      assert.equal(result.valid, false);
      assert.match(result.reason, /Missing Origin and Referer/);
    });

    it('allows valid Referer fallback when Origin is omitted', () => {
      const req = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Referer': 'http://localhost:3001/login'
        }
      });
      const result = validateCsrfOrigin(req);
      assert.equal(result.valid, true);
    });

    it('rejects untrusted Referer fallback', () => {
      const req = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Referer': 'http://evil.com/phishing-page'
        }
      });
      const result = validateCsrfOrigin(req);
      assert.equal(result.valid, false);
      assert.match(result.reason, /Untrusted request origin/);
    });

    it('never allows Host header spoofing to bypass CSRF', () => {
      const req = new Request('http://evil.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Host': 'evil.com',
          'Origin': 'http://evil.com'
        }
      });
      const result = validateCsrfOrigin(req);
      assert.equal(result.valid, false);
      assert.match(result.reason, /Untrusted request origin/);
    });
  });

  // =========================================================================
  // 3. Request Body Limits & Content-Type Enforcement
  // =========================================================================
  describe('3. Request Body Limits', () => {
    it('enforces 100 KB against actual received stream bytes (not just Content-Length)', async () => {
      const oversizedBytes = new Uint8Array(105 * 1024); // 105 KB
      oversizedBytes.fill(120);

      // Create stream without Content-Length
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(oversizedBytes);
          controller.close();
        }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: makeAuthHeaders({ 'Content-Type': 'application/json' }),
        body: stream,
        duplex: 'half'
      });

      const res = await proxyPost(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 413);
      const json = await res.json();
      assert.match(json.error, /Payload too large/);
    });

    it('rejects falsified Content-Length where declared is small but actual stream is oversized', async () => {
      const oversizedBytes = new Uint8Array(101 * 1024);
      oversizedBytes.fill(97);

      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(oversizedBytes);
          controller.close();
        }
      });

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: makeAuthHeaders({
          'Content-Type': 'application/json',
          'Content-Length': '10' // Falsified small header
        }),
        body: stream,
        duplex: 'half'
      });

      const res = await proxyPost(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 413);
    });

    it('rejects unsupported Content-Type on POST with body (415)', async () => {
      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'POST',
        headers: makeAuthHeaders({
          'Content-Type': 'text/plain'
        }),
        body: 'plain text body'
      });

      const res = await proxyPost(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 415);
      const json = await res.json();
      assert.match(json.error, /Unsupported Content-Type/);
    });

    it('login route enforces 100KB body limit and Content-Type', async () => {
      // 1. Oversized body
      const oversized = 'a'.repeat(105 * 1024);
      const req1 = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: oversized
      });
      const res1 = await loginHandler(req1);
      assert.equal(res1.status, 413);

      // 2. Unsupported Content-Type
      const req2 = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: 'email=a&password=b'
      });
      const res2 = await loginHandler(req2);
      assert.equal(res2.status, 415);
    });
  });

  // =========================================================================
  // 4. Reverse Proxy Strict Allowlist & Security
  // =========================================================================
  describe('4. Reverse Proxy Security Invariants', () => {
    it('rejects path traversal attempts (..) in path segments with 400', async () => {
      const traversalPaths = [
        ['api', 'v1', 'changes', '..', 'admin'],
        ['api', 'v1', '..', 'etc', 'passwd'],
        ['changes', '..%2f..%2fadmin']
      ];

      for (const p of traversalPaths) {
        const req = new Request('http://localhost:3001/api/backend/' + p.join('/'), {
          method: 'GET',
          headers: makeAuthHeaders()
        });
        const res = await proxyGet(req, { params: Promise.resolve({ path: p }) });
        assert.equal(res.status, 400, `Expected 400 for traversal path: ${p.join('/')}`);
        const json = await res.json();
        assert.match(json.error, /Path traversal attempt rejected/);
      }
    });

    it('rejects null bytes (%00) in path segments and query parameters with 400', async () => {
      // Path segment null byte
      const req1 = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res1 = await proxyGet(req1, { params: Promise.resolve({ path: ['changes%00admin'] }) });
      assert.equal(res1.status, 400);

      // Query parameter null byte
      const req2 = new Request('http://localhost:3001/api/backend/api/v1/changes?status=DRAFT%00admin', {
        method: 'GET',
        headers: makeAuthHeaders()
      });
      const res2 = await proxyGet(req2, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res2.status, 400);
    });

    it('refuses to follow arbitrary upstream redirects and returns 502', async () => {
      globalThis.fetch = async () => {
        return new Response(null, {
          status: 302,
          headers: { 'Location': 'http://evil.com/exfiltrate-auth' }
        });
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 502);
      const json = await res.json();
      assert.equal(json.error, 'Upstream redirected unexpectedly');
    });

    it('never exposes upstream Set-Cookie headers downstream', async () => {
      globalThis.fetch = async () => {
        const headers = new Headers();
        headers.set('Content-Type', 'application/json');
        headers.set('Set-Cookie', 'backend_secret_session=12345; Path=/');
        return new Response(JSON.stringify({ status: 'success', data: [] }), {
          status: 200,
          headers
        });
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: makeAuthHeaders()
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get('set-cookie');
      assert.equal(setCookie, null, 'Upstream Set-Cookie must never be forwarded downstream');
    });

    it('strips client-supplied Cookie and Authorization headers', async () => {
      let interceptedHeaders;
      globalThis.fetch = async (url, options) => {
        interceptedHeaders = options.headers;
        return new Response(JSON.stringify({ status: 'success' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const req = new Request('http://localhost:3001/api/backend/api/v1/changes', {
        method: 'GET',
        headers: {
          'Origin': 'http://localhost:3001',
          'Cookie': `${SESSION_COOKIE_NAME}=${MOCK_TOKEN}; custom_untrusted_cookie=exploit`,
          'Authorization': 'Bearer spoofed-attacker-token'
        }
      });

      const res = await proxyGet(req, { params: Promise.resolve({ path: ['api', 'v1', 'changes'] }) });
      assert.equal(res.status, 200);

      // Verify Authorization was overwritten with session token, not client token
      assert.equal(interceptedHeaders.get('authorization'), `Bearer ${MOCK_TOKEN}`);
      // Verify client cookies were not forwarded
      assert.equal(interceptedHeaders.get('cookie'), null);
    });
  });

  // =========================================================================
  // 5. Environment Configuration
  // =========================================================================
  describe('5. Environment Configuration', () => {
    it('requires explicit BACKEND_API_URL in production', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.BACKEND_API_URL;

      assert.throws(
        () => getBackendApiUrl(),
        /Backend configuration unavailable/
      );

      process.env.BACKEND_API_URL = '   ';
      assert.throws(
        () => getBackendApiUrl(),
        /Backend configuration unavailable/
      );
    });

    it('permits default http://127.0.0.1:3000 in development', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.BACKEND_API_URL;

      const url = getBackendApiUrl();
      assert.equal(url, 'http://127.0.0.1:3000');
    });

    it('rejects unsupported URL protocols for BACKEND_API_URL', () => {
      process.env.NODE_ENV = 'development';
      process.env.BACKEND_API_URL = 'ftp://backend.local:3000';

      assert.throws(
        () => getBackendApiUrl(),
        /Backend configuration unavailable/
      );
    });

    it('requires explicit FRONTEND_ORIGIN in production and rejects localhost fallback', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.FRONTEND_ORIGIN;

      assert.throws(
        () => getAllowedOrigins(),
        /Frontend configuration unavailable/
      );

      process.env.FRONTEND_ORIGIN = 'https://app.changepilot.io';
      const origins = getAllowedOrigins();
      assert.equal(origins.has('https://app.changepilot.io'), true);
      assert.equal(origins.has('http://localhost:3001'), false);
    });
  });

  // =========================================================================
  // Security hardening coverage
  // =========================================================================
  describe('Security hardening coverage', () => {
    it('treats malformed, missing, and empty session cookies as missing', () => {
      assert.equal(extractSessionToken(new Request('http://localhost:3001/api/auth/me')), null);
      assert.equal(extractSessionToken(new Request('http://localhost:3001/api/auth/me', {
        headers: { Cookie: 'cp_session=' }
      })), null);
      assert.equal(extractSessionToken(new Request('http://localhost:3001/api/auth/me', {
        headers: { Cookie: 'cp_session=%E0%A4%A' }
      })), null);
    });

    it('extracts a valid raw Cookie header session token', () => {
      const req = new Request('http://localhost:3001/api/auth/me', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-session-token` }
      });
      assert.equal(extractSessionToken(req), 'valid-session-token');
    });

    it('rejects backend URLs containing embedded credentials and never exposes values', () => {
      process.env.NODE_ENV = 'development';
      process.env.BACKEND_API_URL = 'http://secret-user:secret-pass@127.0.0.1:3000';
      assert.throws(() => getBackendApiUrl(), (err) => {
        assert.doesNotMatch(err.message, /secret-user|secret-pass|127\.0\.0\.1/);
        return true;
      });
    });

    it('rejects malformed authentication success payloads and invalid roles', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      const cases = [
        { status: 'success', data: { user: { id: '1', name: 'A', email: 'a@example.com', role: 'REQUESTER' } } },
        { status: 'success', data: { token: 'valid-token', user: { id: '1', name: 'A', email: 'a@example.com', role: 'SUPERADMIN' } } },
        { status: 'success', data: { token: 'valid-token', user: { id: '1', name: 'A' } } }
      ];

      for (const payload of cases) {
        globalThis.fetch = async () => new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
        const req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
        });
        const res = await loginHandler(req);
        assert.equal(res.status, 502);
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }

      globalThis.fetch = async () => new Response(JSON.stringify({
        status: 'success',
        data: {
          token: 'valid-token',
          user: { id: '1', name: 'A', email: 'a@example.com', role: 'REQUESTER' }
        }
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });

      const registerReq = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'A', email: 'a@example.com', password: 'Password123!' })
      });
      const registerRes = await registerHandler(registerReq);
      assert.equal(registerRes.status, 201);
      assert.equal(registerRes.headers.get('cache-control'), 'no-store');
    });

    it('applies no-store to auth/me and logout responses', async () => {
      const meReq = new Request('http://localhost:3001/api/auth/me');
      const meRes = await meHandler(meReq);
      assert.equal(meReq.headers.get('cookie'), null);
      assert.equal(meRes.status, 401);
      assert.equal(meRes.headers.get('cache-control'), 'no-store');

      const logoutReq = new Request('http://localhost:3001/api/auth/logout', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3001' }
      });
      const logoutRes = await logoutHandler(logoutReq);
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.headers.get('cache-control'), 'no-store');
      assert.ok(logoutRes.headers.get('set-cookie')?.includes('Max-Age=0'));
    });

    it('rejects duplicate and invalid change-list query parameters', () => {
      const cases = [
        '?status=DRAFT&status=CLOSED',
        '?page=0',
        '?page=1.5',
        '?limit=0',
        '?limit=101',
        '?status=',
        '?status=UNKNOWN',
        '?riskLevel=',
        '?riskLevel=SEVERE'
      ];
      for (const query of cases) {
        const result = matchProxyRoute(['api', 'v1', 'changes'], 'GET', new URLSearchParams(query));
        assert.equal(result.allowed, false, `Expected ${query} to be rejected`);
      }
    });

    it('accepts valid change-list query combinations', () => {
      const result = matchProxyRoute(
        ['api', 'v1', 'changes'],
        'GET',
        new URLSearchParams('?status=UNDER_REVIEW&riskLevel=HIGH&page=2&limit=100')
      );
      assert.equal(result.allowed, true);
    });

    it('strips Connection-nominated headers and injects the server bearer token', () => {
      const incoming = new Headers({
        Connection: 'X-Transport-Name, keep-alive',
        'X-Transport-Name': 'internal-only',
        'Keep-Alive': 'timeout=5',
        Cookie: 'cp_session=attacker',
        Authorization: 'Bearer attacker',
        'X-Safe-Header': 'preserved'
      });
      const outgoing = buildProxyUpstreamHeaders(incoming, 'server-extracted-token');
      assert.equal(outgoing.get('x-transport-name'), null);
      assert.equal(outgoing.get('keep-alive'), null);
      assert.equal(outgoing.get('cookie'), null);
      assert.equal(outgoing.get('authorization'), 'Bearer server-extracted-token');
      assert.equal(outgoing.get('x-safe-header'), 'preserved');
    });

    it('rejects malformed and ambiguous Content-Length values', async () => {
      for (const value of ['10x', '-1', '1, 1', '']) {
        const req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Length': value }
        });
        const result = await readBodyWithLimit(req);
        if (value === '') {
          assert.equal(result.error, undefined);
        } else {
          assert.equal(result.status, 400);
          assert.equal(result.error, 'INVALID_CONTENT_LENGTH');
        }
      }
    });

    it('accepts application/json with parameters and rejects lookalike media types', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      const loginValid = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3001',
          'Content-Type': ' Application/JSON ; charset=utf-8 '
        },
        body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
      });

      globalThis.fetch = async () => new Response(JSON.stringify({
        status: 'success',
        data: {
          token: 'valid-token',
          user: { id: '1', name: 'A', email: 'a@example.com', role: 'REQUESTER' }
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });

      const validRes = await loginHandler(loginValid);
      assert.equal(validRes.status, 200);

      for (const contentType of [
        'text/application/json',
        'application/json-seq',
        'application/json-patch+json',
        'application/x-json'
      ]) {
        const req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: {
            Origin: 'http://localhost:3001',
            'Content-Type': contentType
          },
          body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
        });
        const res = await loginHandler(req);
        assert.equal(res.status, 415);
      }
    });

    it('rejects authentication tokens with leading or trailing whitespace', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      for (const token of [' leading-token', 'trailing-token ', ' both-token ']) {
        globalThis.fetch = async () => new Response(JSON.stringify({
          status: 'success',
          data: {
            token,
            user: { id: '1', name: 'A', email: 'a@example.com', role: 'REQUESTER' }
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });

        const req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: {
            Origin: 'http://localhost:3001',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
        });

        const res = await loginHandler(req);
        assert.equal(res.status, 502);
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }
    });
  });

  // =========================================================================
  // Authentication profile and upstream response hardening
  // =========================================================================
  describe('Authentication profile and upstream response hardening', () => {
    it('validates user profiles and authentication responses with shared rules', () => {
      const validUser = {
        id: 'user-1',
        name: 'ChangePilot User',
        email: 'user@example.com',
        role: 'REQUESTER'
      };

      assert.equal(validateUserProfile(validUser), true);
      assert.equal(validateAuthenticationResponse('valid-token', validUser), true);

      for (const user of [
        null,
        [],
        {},
        { ...validUser, id: '  ' },
        { ...validUser, name: '' },
        { ...validUser, email: '   ' },
        { ...validUser, role: 'SUPERADMIN' }
      ]) {
        assert.equal(validateUserProfile(user), false);
      }

      assert.equal(validateAuthenticationResponse(' leading-token', validUser), false);
      assert.equal(validateAuthenticationResponse('trailing-token ', validUser), false);
    });

    it('accepts JSON parameters and rejects lookalike upstream auth media types', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      globalThis.fetch = async () => new Response(JSON.stringify({
        status: 'success',
        data: {
          token: 'valid-token',
          user: { id: '1', name: 'A', email: 'a@example.com', role: 'REQUESTER' }
        }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });

      const validReq = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
      });
      const validRes = await loginHandler(validReq);
      assert.equal(validRes.status, 200);

      for (const contentType of ['text/application/json', 'application/json-seq', 'application/json-patch+json']) {
        globalThis.fetch = async () => new Response(JSON.stringify({ status: 'success' }), {
          status: 200,
          headers: { 'Content-Type': contentType }
        });

        const req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
        });
        const res = await loginHandler(req);
        assert.equal(res.status, 502);
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }
    });

    it('does not expose upstream 5xx messages for login or registration', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      for (const [handler, path, body, genericError] of [
        [loginHandler, '/api/auth/login', { email: 'a@example.com', password: 'Password123!' }, 'Authentication service unavailable'],
        [registerHandler, '/api/auth/register', { name: 'A', email: 'a@example.com', password: 'Password123!' }, 'Registration service unavailable']
      ]) {
        globalThis.fetch = async () => new Response(JSON.stringify({
          status: 'error',
          message: 'database password and internal stack leaked'
        }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });

        const req = new Request(`http://localhost:3001${path}`, {
          method: 'POST',
          headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const res = await handler(req);
        assert.equal(res.status, 503);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const json = await res.json();
        assert.equal(json.error, genericError);
        assert.doesNotMatch(JSON.stringify(json), /database password|stack|internal/);
      }
    });

    it('handles login and registration 503 bodies without parsing them and preserves Retry-After', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      const variants = [
        { label: 'empty', body: null, contentType: null },
        { label: 'non-JSON', body: 'upstream unavailable', contentType: 'text/plain' },
        { label: 'malformed JSON', body: '{"broken"', contentType: 'application/json' },
        { label: 'JSON null', body: 'null', contentType: 'application/json' }
      ];

      for (const [handler, path, body, genericError] of [
        [loginHandler, '/api/auth/login', { email: 'a@example.com', password: 'Password123!' }, 'Authentication service unavailable'],
        [registerHandler, '/api/auth/register', { name: 'A', email: 'a@example.com', password: 'Password123!' }, 'Registration service unavailable']
      ]) {
        for (const variant of variants) {
          const headers = { 'Retry-After': '90' };
          if (variant.contentType) headers['Content-Type'] = variant.contentType;

          globalThis.fetch = async () => new Response(variant.body, {
            status: 503,
            headers
          });

          const req = new Request(`http://localhost:3001${path}`, {
            method: 'POST',
            headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          const res = await handler(req);

          assert.equal(res.status, 503, `${path} ${variant.label} should preserve 503`);
          assert.equal(res.headers.get('cache-control'), 'no-store');
          assert.equal(res.headers.get('retry-after'), '90');
          const json = await res.json();
          assert.equal(json.error, genericError);
        }
      }
    });

    it('uses safe generic fallback for malformed expected 4xx auth messages', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';
      globalThis.fetch = async () => new Response(JSON.stringify({ message: '   ' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });

      const req = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
      });
      const res = await loginHandler(req);
      assert.equal(res.status, 401);
      const json = await res.json();
      assert.equal(json.error, 'Authentication failed');
    });

    it('rejects malformed /me profiles and lookalike profile media types', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      globalThis.fetch = async () => new Response(JSON.stringify({
        status: 'success',
        data: { user: { id: '1', name: 'A', email: 'a@example.com', role: 'SUPERADMIN' } }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });

      let req = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-token` }
      });
      let res = await meHandler(req);
      assert.equal(res.status, 502);
      assert.equal(res.headers.get('cache-control'), 'no-store');

      globalThis.fetch = async () => new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json-seq' }
      });
      req = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-token` }
      });
      res = await meHandler(req);
      assert.equal(res.status, 502);
      assert.equal(await res.json().then((json) => json.error), 'Unexpected profile response from backend');
    });

    it('uses generic 5xx and safe 4xx behavior for /me', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'internal database details' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      });
      let req = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-token` }
      });
      let res = await meHandler(req);
      assert.equal(res.status, 503);
      let json = await res.json();
      assert.equal(json.error, 'Authentication service unavailable');

      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Session denied' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
      req = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-token` }
      });
      res = await meHandler(req);
      assert.equal(res.status, 403);
      json = await res.json();
      assert.equal(json.error, 'Failed to verify session');
    });

    it('rejects null, array and primitive upstream JSON for login and registration', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      for (const [handler, path, body, malformedError] of [
        [loginHandler, '/api/auth/login', { email: 'a@example.com', password: 'Password123!' }, 'Malformed authentication response from backend'],
        [registerHandler, '/api/auth/register', { name: 'A', email: 'a@example.com', password: 'Password123!' }, 'Malformed registration response from backend']
      ]) {
        for (const upstreamJson of [null, [], 'unexpected', 42, true]) {
          globalThis.fetch = async () => new Response(JSON.stringify(upstreamJson), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });

          const req = new Request(`http://localhost:3001${path}`, {
            method: 'POST',
            headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          const res = await handler(req);
          assert.equal(res.status, 502);
          const json = await res.json();
          assert.equal(json.error, malformedError);
        }
      }
    });

    it('rejects null, array and primitive upstream JSON for /me', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      for (const upstreamJson of [null, [], 'unexpected', 42, true]) {
        globalThis.fetch = async () => new Response(JSON.stringify(upstreamJson), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });

        const req = new Request('http://localhost:3001/api/auth/me', {
          method: 'GET',
          headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-token` }
        });
        const res = await meHandler(req);
        assert.equal(res.status, 502);
        const json = await res.json();
        assert.equal(json.error, 'Malformed profile response from backend');
      }
    });

    it('preserves Retry-After on login, registration and /me 5xx responses', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      for (const [handler, path, body] of [
        [loginHandler, '/api/auth/login', { email: 'a@example.com', password: 'Password123!' }],
        [registerHandler, '/api/auth/register', { name: 'A', email: 'a@example.com', password: 'Password123!' }]
      ]) {
        globalThis.fetch = async () => new Response(JSON.stringify({ message: 'internal failure' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '120' }
        });

        const req = new Request(`http://localhost:3001${path}`, {
          method: 'POST',
          headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const res = await handler(req);
        assert.equal(res.status, 503);
        assert.equal(res.headers.get('retry-after'), '120');
      }

      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'internal failure' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '180' }
      });
      const meReq = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=valid-token` }
      });
      const meRes = await meHandler(meReq);
      assert.equal(meRes.status, 503);
      assert.equal(meRes.headers.get('retry-after'), '180');
    });

    it('preserves known login and registration 4xx messages and rejects unknown or malformed messages', async () => {
      process.env.BACKEND_API_URL = 'http://127.0.0.1:3000';

      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Invalid email or password' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
      let req = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
      });
      let res = await loginHandler(req);
      assert.equal(res.status, 401);
      assert.equal((await res.json()).error, 'Invalid email or password');

      for (const payload of [
        { message: 'Unknown authentication detail' },
        { message: 123 },
        { message: null },
        { error: 'Invalid email or password' }
      ]) {
        globalThis.fetch = async () => new Response(JSON.stringify(payload), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
        req = new Request('http://localhost:3001/api/auth/login', {
          method: 'POST',
          headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'a@example.com', password: 'Password123!' })
        });
        res = await loginHandler(req);
        assert.equal(res.status, 401);
        assert.equal((await res.json()).error, 'Authentication failed');
      }

      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Email is already registered' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' }
      });
      req = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'A', email: 'a@example.com', password: 'Password123!' })
      });
      res = await registerHandler(req);
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, 'Email is already registered');

      for (const payload of [
        { message: 'Unknown registration detail' },
        { message: 123 },
        { message: null },
        { error: 'Email is already registered' }
      ]) {
        globalThis.fetch = async () => new Response(JSON.stringify(payload), {
          status: 409,
          headers: { 'Content-Type': 'application/json' }
        });
        req = new Request('http://localhost:3001/api/auth/register', {
          method: 'POST',
          headers: { Origin: 'http://localhost:3001', 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'A', email: 'a@example.com', password: 'Password123!' })
        });
        res = await registerHandler(req);
        assert.equal(res.status, 409);
        assert.equal((await res.json()).error, 'Registration failed');
      }
    });
  });
});
