'use strict';

/**
 * tests/security.env.test.js
 *
 * Unit and isolation tests for environment validation and production security requirements:
 *   - Production JWT_SECRET enforcement (missing, short, dev-fallback rejection)
 *   - Credential protection (secrets and passwords never leaked in error messages)
 *   - Production CORS_ORIGIN validation (required, wildcard rejection)
 *   - PORT, DATABASE_URL, and rate limit configuration validation
 *   - Pure behavior (validateEnv does not mutate process.env or emit console warnings)
 *   - Process startup isolation under production constraints
 */

const { test, describe, mock } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const {
  validateEnv,
  parseTrustProxy,
  DEV_FALLBACK_JWT_SECRET,
  MIN_JWT_SECRET_BYTES
} = require('../src/config/env');

const VALID_DEV_ENV = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/changepilot?schema=public'
};

const VALID_PROD_ENV = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://produser:prodpass@db.internal:5432/changepilot?schema=public',
  JWT_SECRET: 'production-secret-must-be-at-least-32-bytes-long-for-security',
  CORS_ORIGIN: 'https://changepilot.example.com',
  PORT: '4000',
  AUTH_RATE_LIMIT_WINDOW_MS: '600000',
  AUTH_LOGIN_RATE_LIMIT_MAX: '20',
  AUTH_REGISTER_RATE_LIMIT_MAX: '10'
};

describe('Environment Validation: JWT Secret Security', () => {

  test('production fails if JWT_SECRET is missing', () => {
    const env = { ...VALID_PROD_ENV };
    delete env.JWT_SECRET;

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Missing required environment variable: JWT_SECRET'));
        return true;
      }
    );
  });

  test('production fails if JWT_SECRET is empty string', () => {
    const env = { ...VALID_PROD_ENV, JWT_SECRET: '   ' };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Missing required environment variable: JWT_SECRET'));
        return true;
      }
    );
  });

  test('production fails if JWT_SECRET is the development fallback secret', () => {
    const env = { ...VALID_PROD_ENV, JWT_SECRET: DEV_FALLBACK_JWT_SECRET };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Insecure JWT_SECRET'));
        assert.ok(err.message.includes('development fallback secret cannot be used in production'));
        return true;
      }
    );
  });

  test('production fails if JWT_SECRET is shorter than 32 bytes', () => {
    const shortSecret = 'only-20-bytes-secret';
    assert.ok(Buffer.byteLength(shortSecret, 'utf8') < MIN_JWT_SECRET_BYTES);

    const env = { ...VALID_PROD_ENV, JWT_SECRET: shortSecret };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Insufficient JWT_SECRET strength'));
        assert.ok(err.message.includes('at least 32 bytes'));
        // Verify secret value is NEVER reflected in the error message
        assert.ok(!err.message.includes(shortSecret));
        return true;
      }
    );
  });

  test('production passes with valid >= 32 byte secret', () => {
    const validSecret = 'a-secure-production-secret-with-more-than-32-bytes!';
    assert.ok(Buffer.byteLength(validSecret, 'utf8') >= 32);

    const result = validateEnv({ ...VALID_PROD_ENV, JWT_SECRET: validSecret });
    assert.equal(result.jwtSecret, validSecret);
    assert.equal(result.isProduction, true);
    assert.equal(result.usingFallbackSecret, false);
  });

  test('development retains fallback secret when JWT_SECRET is omitted', () => {
    const result = validateEnv(VALID_DEV_ENV);
    assert.equal(result.jwtSecret, DEV_FALLBACK_JWT_SECRET);
    assert.equal(result.usingFallbackSecret, true);
    assert.equal(result.isDev, true);
  });

  test('development uses custom JWT_SECRET when provided', () => {
    const customSecret = 'my-custom-dev-secret';
    const result = validateEnv({ ...VALID_DEV_ENV, JWT_SECRET: customSecret });
    assert.equal(result.jwtSecret, customSecret);
    assert.equal(result.usingFallbackSecret, false);
  });

});

describe('Environment Validation: CORS & Network Security', () => {

  test('production fails if CORS_ORIGIN is missing', () => {
    const env = { ...VALID_PROD_ENV };
    delete env.CORS_ORIGIN;

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Missing required environment variable: CORS_ORIGIN'));
        return true;
      }
    );
  });

  test('production fails if CORS_ORIGIN is empty string', () => {
    const env = { ...VALID_PROD_ENV, CORS_ORIGIN: '   ' };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Missing required environment variable: CORS_ORIGIN'));
        return true;
      }
    );
  });

  test('production rejects wildcard CORS_ORIGIN ("*")', () => {
    const env = { ...VALID_PROD_ENV, CORS_ORIGIN: '*' };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes("Wildcard '*' is not permitted in production"));
        return true;
      }
    );
  });

  test('production rejects CORS_ORIGIN containing wildcard among other origins', () => {
    const env = { ...VALID_PROD_ENV, CORS_ORIGIN: 'https://example.com, *' };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes("Wildcard '*' is not permitted in production"));
        return true;
      }
    );
  });

  test('production parses multiple explicit CORS origins correctly', () => {
    const origins = 'https://app.changepilot.io, https://admin.changepilot.io';
    const result = validateEnv({ ...VALID_PROD_ENV, CORS_ORIGIN: origins });
    assert.deepEqual(result.corsOrigins, [
      'https://app.changepilot.io',
      'https://admin.changepilot.io'
    ]);
  });

  test('development defaults CORS_ORIGIN to http://localhost:3000', () => {
    const result = validateEnv(VALID_DEV_ENV);
    assert.deepEqual(result.corsOrigins, ['http://localhost:3000']);
  });

});

describe('Environment Validation: Database URL & Port Security', () => {

  test('fails if DATABASE_URL is missing', () => {
    const env = { ...VALID_DEV_ENV };
    delete env.DATABASE_URL;

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('Missing required environment variable: DATABASE_URL'));
        return true;
      }
    );
  });

  test('fails if DATABASE_URL does not start with postgresql:// or postgres://', () => {
    const invalidUrl = 'mysql://admin:supersecretpassword@localhost:3306/db';
    const env = { ...VALID_DEV_ENV, DATABASE_URL: invalidUrl };

    assert.throws(
      () => validateEnv(env),
      (err) => {
        assert.ok(err.message.includes('DATABASE_URL must be a valid PostgreSQL connection string'));
        // Verify credentials/URL are NOT in the error message
        assert.ok(!err.message.includes('supersecretpassword'));
        assert.ok(!err.message.includes('mysql://'));
        return true;
      }
    );
  });

  test('rejects non-integer or out-of-range PORT', () => {
    assert.throws(() => validateEnv({ ...VALID_DEV_ENV, PORT: 'abc' }), /PORT must be an integer/);
    assert.throws(() => validateEnv({ ...VALID_DEV_ENV, PORT: '0' }), /PORT must be an integer/);
    assert.throws(() => validateEnv({ ...VALID_DEV_ENV, PORT: '70000' }), /PORT must be an integer/);
    assert.throws(() => validateEnv({ ...VALID_DEV_ENV, PORT: '-1' }), /PORT must be an integer/);
  });

  test('accepts valid PORT', () => {
    const result = validateEnv({ ...VALID_DEV_ENV, PORT: '8080' });
    assert.equal(result.port, 8080);
  });

  test('defaults PORT to 3000 when unset', () => {
    const result = validateEnv(VALID_DEV_ENV);
    assert.equal(result.port, 3000);
  });

});

describe('Environment Validation: Rate Limiting & Proxy Configuration', () => {

  test('defaults rate limit values to sensible defaults', () => {
    const result = validateEnv(VALID_DEV_ENV);
    assert.equal(result.authRateLimitWindowMs, 900000); // 15 min
    assert.equal(result.authLoginRateLimitMax, 10);
    assert.equal(result.authRegisterRateLimitMax, 5);
  });

  test('accepts custom rate limit values', () => {
    const result = validateEnv({
      ...VALID_DEV_ENV,
      AUTH_RATE_LIMIT_WINDOW_MS: '60000',
      AUTH_LOGIN_RATE_LIMIT_MAX: '25',
      AUTH_REGISTER_RATE_LIMIT_MAX: '12'
    });
    assert.equal(result.authRateLimitWindowMs, 60000);
    assert.equal(result.authLoginRateLimitMax, 25);
    assert.equal(result.authRegisterRateLimitMax, 12);
  });

  test('falls back to AUTH_RATE_LIMIT_MAX if endpoint-specific max is omitted', () => {
    const result = validateEnv({
      ...VALID_DEV_ENV,
      AUTH_RATE_LIMIT_MAX: '30'
    });
    assert.equal(result.authLoginRateLimitMax, 30);
    assert.equal(result.authRegisterRateLimitMax, 30);
  });

  test('rejects non-positive integer rate limit values', () => {
    assert.throws(
      () => validateEnv({ ...VALID_DEV_ENV, AUTH_RATE_LIMIT_WINDOW_MS: '0' }),
      /AUTH_RATE_LIMIT_WINDOW_MS must be a positive integer/
    );
    assert.throws(
      () => validateEnv({ ...VALID_DEV_ENV, AUTH_LOGIN_RATE_LIMIT_MAX: '-5' }),
      /AUTH_LOGIN_RATE_LIMIT_MAX must be a positive integer/
    );
    assert.throws(
      () => validateEnv({ ...VALID_DEV_ENV, AUTH_REGISTER_RATE_LIMIT_MAX: 'abc' }),
      /AUTH_REGISTER_RATE_LIMIT_MAX must be a positive integer/
    );
  });

  test('parseTrustProxy correctly parses options', () => {
    assert.equal(parseTrustProxy(undefined), false);
    assert.equal(parseTrustProxy(''), false);
    assert.equal(parseTrustProxy('false'), false);
    assert.equal(parseTrustProxy(false), false);
    assert.equal(parseTrustProxy('true'), true);
    assert.equal(parseTrustProxy(true), true);
    assert.equal(parseTrustProxy('1'), 1);
    assert.equal(parseTrustProxy(2), 2);
    assert.equal(parseTrustProxy('loopback'), 'loopback');
  });

});

describe('Environment Validation: Purity and Process Isolation', () => {

  test('validateEnv is a pure function and emits zero console warnings', () => {
    const warnSpy = mock.method(console, 'warn', () => {});
    const errorSpy = mock.method(console, 'error', () => {});

    try {
      // Validating dev env with fallback secret should NOT log warnings inside validateEnv
      const result = validateEnv(VALID_DEV_ENV);
      assert.equal(result.usingFallbackSecret, true);
      assert.equal(warnSpy.mock.callCount(), 0, 'validateEnv must not call console.warn');
      assert.equal(errorSpy.mock.callCount(), 0, 'validateEnv must not call console.error');
    } finally {
      warnSpy.mock.restore();
      errorSpy.mock.restore();
    }
  });

  test('subprocess fails startup in production without JWT_SECRET', () => {
    const script = `require(${JSON.stringify(path.resolve(__dirname, '../src/config/env.js'))});`;
    const res = spawnSync(process.execPath, ['-e', script], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/changepilot?schema=public',
        CORS_ORIGIN: 'https://example.com',
        JWT_SECRET: '' // empty in production
      },
      encoding: 'utf8'
    });

    assert.notEqual(res.status, 0, 'Subprocess must exit with non-zero status');
    assert.ok(res.stderr.includes('Missing required environment variable: JWT_SECRET'));
  });

  test('subprocess fails startup in production with fallback JWT_SECRET', () => {
    const script = `require(${JSON.stringify(path.resolve(__dirname, '../src/config/env.js'))});`;
    const res = spawnSync(process.execPath, ['-e', script], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/changepilot?schema=public',
        CORS_ORIGIN: 'https://example.com',
        JWT_SECRET: DEV_FALLBACK_JWT_SECRET
      },
      encoding: 'utf8'
    });

    assert.notEqual(res.status, 0, 'Subprocess must exit with non-zero status');
    assert.ok(res.stderr.includes('Insecure JWT_SECRET: The development fallback secret cannot be used in production'));
  });

});
