'use strict';

/**
 * src/middleware/rateLimiter.js — Authentication rate limiting middleware.
 *
 * Architecture & Deployment Notes:
 *   - Uses express-rate-limit with an in-memory store by default.
 *   - LIMITATION: In-memory counters are local to each Node process and are
 *     NOT shared across multiple horizontal application instances, container
 *     replicas, or cluster workers.
 *   - FUTURE EXTENSION: When scaling horizontally in production, pass a distributed
 *     store (e.g. rate-limit-redis using Redis) via createRateLimiter({ store: ... }).
 *   - PROXY TRUST: When behind a trusted reverse proxy (e.g. Nginx, Cloudflare, AWS ALB),
 *     configure the TRUST_PROXY environment variable with the number of hops or subnet.
 *     When TRUST_PROXY is false (default), client IP is resolved strictly from socket
 *     remoteAddress, preventing client IP spoofing via X-Forwarded-For headers.
 */

const { rateLimit, MemoryStore } = require('express-rate-limit');
const env = require('../config/env');

const loginStore = new MemoryStore();
const registerStore = new MemoryStore();

/**
 * Default handler conforming to ChangePilot JSON error format.
 */
function defaultHandler(req, res, _next, options) {
  res.status(options.statusCode).json({
    status: 'fail',
    message: options.message
  });
}

/**
 * Factory for creating configured rate-limit middleware.
 *
 * @param {Object} [options={}]
 * @param {number} [options.windowMs]
 * @param {number} [options.limit]
 * @param {number} [options.max]
 * @param {string} [options.message]
 * @param {Object} [options.store]
 * @returns {Function} Express middleware
 */
function createRateLimiter(options = {}) {
  const windowMs = options.windowMs ?? env.authRateLimitWindowMs;
  const limit = options.limit ?? options.max ?? env.authLoginRateLimitMax;
  const message = options.message || 'Too many authentication attempts, please try again later';
  const store = options.store || new MemoryStore();

  const limiter = rateLimit({
    windowMs,
    limit,
    message,
    statusCode: 429,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: {
      xForwardedForHeader: false,
      default: true
    },
    store,
    handler: defaultHandler,
    ...options
  });

  limiter.store = store;
  return limiter;
}

// Independent rate limiters for login and registration
const loginRateLimiter = createRateLimiter({
  windowMs: env.authRateLimitWindowMs,
  limit: env.authLoginRateLimitMax,
  store: loginStore,
  message: 'Too many authentication attempts, please try again later'
});

const registerRateLimiter = createRateLimiter({
  windowMs: env.authRateLimitWindowMs,
  limit: env.authRegisterRateLimitMax,
  store: registerStore,
  message: 'Too many authentication attempts, please try again later'
});

/**
 * Reset all in-memory rate limit counters for testing purposes.
 */
async function resetAuthRateLimits() {
  if (typeof loginStore.resetAll === 'function') {
    await loginStore.resetAll();
  }
  if (typeof registerStore.resetAll === 'function') {
    await registerStore.resetAll();
  }
}

module.exports = {
  createRateLimiter,
  loginRateLimiter,
  registerRateLimiter,
  resetAuthRateLimits
};
