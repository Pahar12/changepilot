'use strict';

/**
 * tests/security.rateLimit.test.js
 *
 * Comprehensive integration tests for authentication rate limiting:
 *   - Threshold enforcement on POST /api/v1/auth/login
 *   - Threshold enforcement on POST /api/v1/auth/register
 *   - Independent buckets (login does not exhaust register and vice versa)
 *   - HTTP 429 response conforms to project JSON convention: { status: 'fail', message: '...' }
 *   - Non-auth endpoints (health, changes, /me) remain unaffected
 *   - Account enumeration prevention (identical 429 response regardless of account existence)
 *   - Spoofed X-Forwarded-For cannot bypass rate limiting when trust proxy is disabled
 *   - Rate limit configurability via options and environment variables
 */

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

require('dotenv').config();

const app = require('../app');
const prisma = require('../src/lib/prisma');
const env = require('../src/config/env');
const {
  createRateLimiter,
  resetAuthRateLimits
} = require('../src/middleware/rateLimiter');

// ── HTTP Helper ──────────────────────────────────────────────────────────────

function makeRequest(server, method, path, payload, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = payload !== undefined ? JSON.stringify(payload) : null;
    const addr = server.address();
    const reqHeaders = { ...headers };

    if (data !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(data);
    }

    const options = {
      hostname: '127.0.0.1',
      port: addr.port,
      path,
      method,
      headers: reqHeaders
    };

    const req = http.request(options, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, body: raw });
        }
      });
    });

    req.on('error', reject);
    if (data !== null) req.write(data);
    req.end();
  });
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('Authentication Rate Limiting: Core Behaviors & Route Scoping', () => {
  let server;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  beforeEach(async () => {
    await resetAuthRateLimits();
  });

  test('requests below the configured threshold succeed normally', async () => {
    // 1st login request with bad credentials should return 401, not 429
    const res = await makeRequest(server, 'POST', '/api/v1/auth/login', {
      email: 'nobody@example.com',
      password: 'WrongPassword123'
    });

    assert.equal(res.status, 401);
    assert.equal(res.body.status, 'fail');
    assert.equal(res.body.message, 'Invalid email or password');
  });

  test('repeated registration attempts eventually receive HTTP 429', async () => {
    const max = env.authRegisterRateLimitMax;
    assert.ok(max > 0, 'authRegisterRateLimitMax must be positive');

    // Make `max` registration requests (all should be processed: 400 validation error)
    for (let i = 0; i < max; i++) {
      const res = await makeRequest(server, 'POST', '/api/v1/auth/register', {
        name: `User ${i}`
        // Missing email & password triggers 400
      });
      assert.equal(res.status, 400, `Request ${i + 1} should be accepted and return 400`);
    }

    // The (max + 1)th request must receive HTTP 429
    const limitedRes = await makeRequest(server, 'POST', '/api/v1/auth/register', {
      name: 'Blocked User',
      email: 'blocked@example.com',
      password: 'Password123!'
    });

    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.body.status, 'fail');
    assert.equal(limitedRes.body.message, 'Too many authentication attempts, please try again later');
  });

  test('repeated login attempts eventually receive HTTP 429', async () => {
    const max = env.authLoginRateLimitMax;
    assert.ok(max > 0, 'authLoginRateLimitMax must be positive');

    // Make `max` login requests
    for (let i = 0; i < max; i++) {
      const res = await makeRequest(server, 'POST', '/api/v1/auth/login', {
        email: `attempt${i}@example.com`,
        password: 'Password123'
      });
      assert.equal(res.status, 401, `Request ${i + 1} should be processed and return 401`);
    }

    // The (max + 1)th request must be rate limited
    const limitedRes = await makeRequest(server, 'POST', '/api/v1/auth/login', {
      email: 'attempt-blocked@example.com',
      password: 'Password123'
    });

    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.body.status, 'fail');
    assert.equal(limitedRes.body.message, 'Too many authentication attempts, please try again later');
  });

  test('independent buckets: registration quota exhaustion does not block login', async () => {
    const regMax = env.authRegisterRateLimitMax;

    // Exhaust registration quota
    for (let i = 0; i < regMax; i++) {
      await makeRequest(server, 'POST', '/api/v1/auth/register', {});
    }

    // Verify registration is now blocked
    const regBlocked = await makeRequest(server, 'POST', '/api/v1/auth/register', {});
    assert.equal(regBlocked.status, 429);

    // Verify login is STILL functional and not blocked
    const loginRes = await makeRequest(server, 'POST', '/api/v1/auth/login', {
      email: 'nonexistent@example.com',
      password: 'Password123'
    });
    assert.equal(loginRes.status, 401, 'Login should not be blocked when registration limit is hit');
  });

  test('independent buckets: login quota exhaustion does not block registration', async () => {
    const loginMax = env.authLoginRateLimitMax;

    // Exhaust login quota
    for (let i = 0; i < loginMax; i++) {
      await makeRequest(server, 'POST', '/api/v1/auth/login', {
        email: 'test@example.com',
        password: 'wrong'
      });
    }

    // Verify login is blocked
    const loginBlocked = await makeRequest(server, 'POST', '/api/v1/auth/login', {
      email: 'test@example.com',
      password: 'wrong'
    });
    assert.equal(loginBlocked.status, 429);

    // Verify registration is STILL functional
    const regRes = await makeRequest(server, 'POST', '/api/v1/auth/register', {});
    assert.equal(regRes.status, 400, 'Registration should not be blocked when login limit is hit');
  });

  test('unrelated API routes remain unaffected when auth rate limits are hit', async () => {
    const loginMax = env.authLoginRateLimitMax;

    // Exhaust login quota
    for (let i = 0; i < loginMax; i++) {
      await makeRequest(server, 'POST', '/api/v1/auth/login', {
        email: 'test@example.com',
        password: 'wrong'
      });
    }

    // GET /api/health is completely unaffected
    const healthRes = await makeRequest(server, 'GET', '/api/health');
    assert.equal(healthRes.status, 200);

    // GET /api/v1/changes is unaffected by auth rate limits (returns 401 due to missing token, not 429)
    const changesRes = await makeRequest(server, 'GET', '/api/v1/changes');
    assert.equal(changesRes.status, 401);

    // GET /api/v1/auth/me is unaffected by the auth rate limiter (returns 401 due to missing token, not 429)
    const meRes = await makeRequest(server, 'GET', '/api/v1/auth/me');
    assert.equal(meRes.status, 401);
  });

  test('rate limit response never leaks whether an account exists', async () => {
    const loginMax = env.authLoginRateLimitMax;

    // Create a known user in the DB
    const existingEmail = 'ratelimit.known@example.com';
    const knownUser = await prisma.user.upsert({
      where: { email: existingEmail },
      update: {},
      create: {
        name: 'Known User',
        email: existingEmail,
        passwordHash: 'dummy:hash',
        role: 'REQUESTER'
      }
    });

    try {
      // Exhaust login quota
      for (let i = 0; i < loginMax; i++) {
        await makeRequest(server, 'POST', '/api/v1/auth/login', {
          email: 'random@example.com',
          password: 'pwd'
        });
      }

      // Check 429 with existing account
      const resExisting = await makeRequest(server, 'POST', '/api/v1/auth/login', {
        email: existingEmail,
        password: 'wrong'
      });

      // Check 429 with nonexistent account
      const resNonexistent = await makeRequest(server, 'POST', '/api/v1/auth/login', {
        email: 'completely-nonexistent@example.com',
        password: 'wrong'
      });

      assert.equal(resExisting.status, 429);
      assert.equal(resNonexistent.status, 429);
      assert.deepEqual(resExisting.body, resNonexistent.body, 'Rate limit response must be identical');
    } finally {
      await prisma.user.delete({ where: { id: knownUser.id } }).catch(() => {});
    }
  });

});

describe('Authentication Rate Limiting: Proxy Security & Custom Configurations', () => {

  test('spoofed X-Forwarded-For header cannot bypass rate limiting when trust proxy is false', async () => {
    // Create an isolated test express app with trust proxy = false (the default)
    const testApp = express();
    testApp.set('trust proxy', false);
    testApp.use(express.json());

    const limiter = createRateLimiter({
      limit: 2,
      windowMs: 60000
    });

    testApp.post('/test-login', limiter, (req, res) => {
      res.json({ status: 'success' });
    });

    const testServer = http.createServer(testApp);
    await new Promise((resolve) => testServer.listen(0, '127.0.0.1', resolve));

    try {
      // Request 1 with spoofed IP
      const res1 = await makeRequest(testServer, 'POST', '/test-login', {}, {
        'X-Forwarded-For': '198.51.100.1'
      });
      assert.equal(res1.status, 200);

      // Request 2 with a different spoofed IP
      const res2 = await makeRequest(testServer, 'POST', '/test-login', {}, {
        'X-Forwarded-For': '198.51.100.2'
      });
      assert.equal(res2.status, 200);

      // Request 3 with yet another spoofed IP: should still hit 429 because the socket IP is tracked!
      const res3 = await makeRequest(testServer, 'POST', '/test-login', {}, {
        'X-Forwarded-For': '198.51.100.3'
      });
      assert.equal(res3.status, 429, 'Spoofed X-Forwarded-For must NOT bypass rate limiter when trust proxy is false');
    } finally {
      await new Promise((resolve, reject) =>
        testServer.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  test('rate limiter factory respects custom limits and standard headers', async () => {
    const testApp = express();
    testApp.use(express.json());

    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 30000,
      message: 'Custom rate limit message'
    });

    testApp.post('/custom-limit', limiter, (req, res) => {
      res.json({ ok: true });
    });

    const testServer = http.createServer(testApp);
    await new Promise((resolve) => testServer.listen(0, '127.0.0.1', resolve));

    try {
      const res1 = await makeRequest(testServer, 'POST', '/custom-limit', {});
      assert.equal(res1.status, 200);
      assert.ok(res1.headers['ratelimit-limit'] || res1.headers['ratelimit'], 'Standard RateLimit headers must be present');

      const res2 = await makeRequest(testServer, 'POST', '/custom-limit', {});
      assert.equal(res2.status, 429);
      assert.equal(res2.body.status, 'fail');
      assert.equal(res2.body.message, 'Custom rate limit message');
    } finally {
      await new Promise((resolve, reject) =>
        testServer.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

});
