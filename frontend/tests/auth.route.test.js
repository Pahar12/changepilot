import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST as loginHandler } from '../app/api/auth/login/route.js';
import { POST as registerHandler } from '../app/api/auth/register/route.js';
import { POST as logoutHandler } from '../app/api/auth/logout/route.js';
import { GET as meHandler } from '../app/api/auth/me/route.js';
import { SESSION_COOKIE_NAME } from '../lib/serverConfig.js';

describe('BFF Authentication Route Handlers', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('POST /api/auth/login', () => {
    it('rejects requests with untrusted CSRF origin', async () => {
      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://evil-attacker.com',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'user@example.com', password: 'Password123!' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 403);
      const json = await response.json();
      assert.match(json.error, /Invalid request origin/);
    });

    it('rejects requests with missing or empty email', async () => {
      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: '   ', password: 'Password123!' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 400);
      const json = await response.json();
      assert.match(json.error, /Email and password are required/);
    });

    it('rejects requests with missing password', async () => {
      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'user@example.com' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 400);
    });

    it('propagates upstream 401 invalid credentials error', async () => {
      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'error', message: 'Invalid email or password' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'wrong@example.com', password: 'BadPassword!' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 401);
      const json = await response.json();
      assert.equal(json.error, 'Invalid email or password');
    });

    it('propagates upstream 429 rate limit with Retry-After header', async () => {
      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'error', message: 'Too many authentication attempts, please try again later' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '900'
          }
        });
      };

      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'limit@example.com', password: 'Password123!' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 429);
      assert.equal(response.headers.get('Retry-After'), '900');
    });

    it('handles upstream timeout with 504 Gateway Timeout', async () => {
      globalThis.fetch = async () => {
        const err = new Error('Timeout');
        err.name = 'TimeoutError';
        throw err;
      };

      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'user@example.com', password: 'Password123!' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 504);
      const json = await response.json();
      assert.match(json.error, /timed out/);
    });

    it('sets HttpOnly cookie and returns user profile WITHOUT token on success', async () => {
      const mockUser = {
        id: '99999999-9999-4999-8999-999999999999',
        name: 'Alice Tester',
        email: 'alice@example.com',
        role: 'REQUESTER'
      };
      const mockToken = 'mock.jwt.token.string';

      globalThis.fetch = async () => {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { user: mockUser, token: mockToken }
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        );
      };

      const request = new Request('http://localhost:3001/api/auth/login', {
        method: 'POST',
        headers: {
          'Origin': 'http://localhost:3001',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: 'alice@example.com', password: 'Password123!' })
      });

      const response = await loginHandler(request);
      assert.equal(response.status, 200);

      // Verify response body contains user and NEVER contains raw token
      const json = await response.json();
      assert.deepEqual(json.data.user, mockUser);
      assert.equal(json.data.token, undefined);
      assert.equal(JSON.stringify(json).includes(mockToken), false);

      // Verify Set-Cookie header contains HttpOnly session token
      const cookieHeader = response.headers.get('set-cookie');
      assert.ok(cookieHeader, 'Expected Set-Cookie header');
      assert.ok(cookieHeader.includes(`${SESSION_COOKIE_NAME}=${mockToken}`));
      assert.ok(cookieHeader.toLowerCase().includes('httponly'));
      assert.ok(cookieHeader.toLowerCase().includes('samesite=lax'));
      assert.ok(cookieHeader.includes('Path=/'));
    });
  });

  describe('POST /api/auth/register', () => {
    it('rejects untrusted CSRF origin', async () => {
      const request = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: {
          'Origin': 'http://malicious.org',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'Bob', email: 'bob@example.com', password: 'Password123!' })
      });

      const response = await registerHandler(request);
      assert.equal(response.status, 403);
    });

    it('rejects missing name, email, or password under 8 characters', async () => {
      // Missing name
      let req = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: { 'Origin': 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '   ', email: 'bob@example.com', password: 'Password123!' })
      });
      let res = await registerHandler(req);
      assert.equal(res.status, 400);

      // Short password (<8)
      req = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: { 'Origin': 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bob', email: 'bob@example.com', password: 'short' })
      });
      res = await registerHandler(req);
      assert.equal(res.status, 400);
      const json = await res.json();
      assert.match(json.error, /8 characters/);
    });

    it('propagates upstream 409 duplicate email', async () => {
      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'error', message: 'Email is already registered' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: { 'Origin': 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bob', email: 'exists@example.com', password: 'Password123!' })
      });

      const response = await registerHandler(request);
      assert.equal(response.status, 409);
      const json = await response.json();
      assert.match(json.error, /already registered/);
    });

    it('sets HttpOnly cookie and returns 201 with user profile on registration success', async () => {
      const mockUser = {
        id: '88888888-8888-4888-8888-888888888888',
        name: 'Bob New',
        email: 'bob@example.com',
        role: 'REQUESTER'
      };
      const mockToken = 'mock.register.jwt.token';

      globalThis.fetch = async () => {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { user: mockUser, token: mockToken }
          }),
          {
            status: 201,
            headers: { 'Content-Type': 'application/json' }
          }
        );
      };

      const request = new Request('http://localhost:3001/api/auth/register', {
        method: 'POST',
        headers: { 'Origin': 'http://localhost:3001', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bob New', email: 'bob@example.com', password: 'Password123!' })
      });

      const response = await registerHandler(request);
      assert.equal(response.status, 201);

      const json = await response.json();
      assert.deepEqual(json.data.user, mockUser);
      assert.equal(json.data.token, undefined);

      const cookieHeader = response.headers.get('set-cookie');
      assert.ok(cookieHeader);
      assert.ok(cookieHeader.includes(`${SESSION_COOKIE_NAME}=${mockToken}`));
      assert.ok(cookieHeader.toLowerCase().includes('httponly'));
    });
  });

  describe('POST /api/auth/logout', () => {
    it('rejects untrusted CSRF origin', async () => {
      const request = new Request('http://localhost:3001/api/auth/logout', {
        method: 'POST',
        headers: { 'Origin': 'http://hacker.com' }
      });
      const response = await logoutHandler(request);
      assert.equal(response.status, 403);
    });

    it('clears session cookie on logout', async () => {
      const request = new Request('http://localhost:3001/api/auth/logout', {
        method: 'POST',
        headers: { 'Origin': 'http://localhost:3001' }
      });
      const response = await logoutHandler(request);
      assert.equal(response.status, 200);

      const cookieHeader = response.headers.get('set-cookie');
      assert.ok(cookieHeader);
      assert.ok(cookieHeader.includes(`${SESSION_COOKIE_NAME}=;`));
      assert.ok(cookieHeader.includes('Max-Age=0'));
    });
  });

  describe('GET /api/auth/me', () => {
    it('returns 401 when session cookie is missing', async () => {
      const request = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET'
      });
      const response = await meHandler(request);
      assert.equal(response.status, 401);
      const json = await response.json();
      assert.match(json.error, /Authentication required/);
    });

    it('returns user profile when session cookie is valid', async () => {
      const mockUser = {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Existing User',
        email: 'user@example.com',
        role: 'REVIEWER'
      };

      globalThis.fetch = async (url, options) => {
        assert.equal(options.headers.Authorization, 'Bearer valid-session-token');
        return new Response(JSON.stringify({ status: 'success', data: { user: mockUser } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: {
          'Cookie': `${SESSION_COOKIE_NAME}=valid-session-token`
        }
      });

      const response = await meHandler(request);
      assert.equal(response.status, 200);
      const json = await response.json();
      assert.deepEqual(json.data.user, mockUser);
    });

    it('clears session cookie and returns 401 if backend reports token expired', async () => {
      globalThis.fetch = async () => {
        return new Response(JSON.stringify({ status: 'error', message: 'Token expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      const request = new Request('http://localhost:3001/api/auth/me', {
        method: 'GET',
        headers: {
          'Cookie': `${SESSION_COOKIE_NAME}=expired-token`
        }
      });

      const response = await meHandler(request);
      assert.equal(response.status, 401);
      const cookieHeader = response.headers.get('set-cookie');
      assert.ok(cookieHeader);
      assert.ok(cookieHeader.includes('Max-Age=0'));
    });
  });
});
