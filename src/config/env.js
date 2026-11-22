const dotenv = require('dotenv');

dotenv.config();

const DEV_FALLBACK_JWT_SECRET = 'changepilot-dev-secret-key-replace-in-production';
const MIN_JWT_SECRET_BYTES = 32;

/**
 * Parse proxy trust configuration value.
 *
 * @param {string|number|boolean|undefined} val
 * @returns {boolean|number|string}
 */
function parseTrustProxy(val) {
  if (val === undefined || val === null || val === '' || val === false || val === 'false') {
    return false;
  }
  if (val === true || val === 'true') {
    return true;
  }
  const num = Number(val);
  if (Number.isInteger(num) && num >= 0) {
    return num;
  }
  if (typeof val === 'string') {
    return val.trim();
  }
  return false;
}

/**
 * Pure environment validation function.
 *
 * Validates configuration against production security constraints without side effects
 * (no console warnings, no process.env mutations).
 *
 * @param {Record<string, string|undefined>} [rawEnv=process.env]
 * @returns {Object} validated configuration
 */
function validateEnv(rawEnv = process.env) {
  const nodeEnv = rawEnv.NODE_ENV || 'development';
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    throw new Error(
      "Invalid environment variable: NODE_ENV must be one of 'development', 'test', or 'production'."
    );
  }

  const isProduction = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';
  const isDev = nodeEnv === 'development';

  // ── DATABASE_URL ───────────────────────────────────────────────────────────
  // Hard-required across all environments. Do not leak credentials on error.
  if (!rawEnv.DATABASE_URL || typeof rawEnv.DATABASE_URL !== 'string' || rawEnv.DATABASE_URL.trim().length === 0) {
    throw new Error('Missing required environment variable: DATABASE_URL. Set it in your .env file (see .env.example).');
  }

  const trimmedDbUrl = rawEnv.DATABASE_URL.trim();
  if (!trimmedDbUrl.startsWith('postgresql://') && !trimmedDbUrl.startsWith('postgres://')) {
    throw new Error('Invalid environment variable: DATABASE_URL must be a valid PostgreSQL connection string starting with postgresql:// or postgres://.');
  }

  // ── PORT ───────────────────────────────────────────────────────────────────
  const rawPort = rawEnv.PORT !== undefined && rawEnv.PORT !== '' ? rawEnv.PORT : 3000;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid environment variable: PORT must be an integer between 1 and 65535.');
  }

  // ── JWT_SECRET ─────────────────────────────────────────────────────────────
  const rawJwtSecret = rawEnv.JWT_SECRET;
  let jwtSecret;
  let usingFallbackSecret = false;

  if (isProduction) {
    if (!rawJwtSecret || typeof rawJwtSecret !== 'string' || rawJwtSecret.trim().length === 0) {
      throw new Error('Missing required environment variable: JWT_SECRET. In production, JWT_SECRET must be explicitly configured.');
    }
    if (rawJwtSecret === DEV_FALLBACK_JWT_SECRET) {
      throw new Error('Insecure JWT_SECRET: The development fallback secret cannot be used in production.');
    }
    if (Buffer.byteLength(rawJwtSecret, 'utf8') < MIN_JWT_SECRET_BYTES) {
      throw new Error(
        `Insufficient JWT_SECRET strength: JWT_SECRET must be at least ${MIN_JWT_SECRET_BYTES} bytes (256 bits) in production.`
      );
    }
    jwtSecret = rawJwtSecret;
  } else {
    if (!rawJwtSecret || typeof rawJwtSecret !== 'string' || rawJwtSecret.trim().length === 0) {
      jwtSecret = DEV_FALLBACK_JWT_SECRET;
      usingFallbackSecret = true;
    } else {
      jwtSecret = rawJwtSecret;
    }
  }

  // ── JWT_EXPIRES_IN ─────────────────────────────────────────────────────────
  const rawExpires = rawEnv.JWT_EXPIRES_IN !== undefined && rawEnv.JWT_EXPIRES_IN !== '' ? rawEnv.JWT_EXPIRES_IN : '86400';
  const parsedJwtExpiresIn = Number(rawExpires);
  if (!Number.isInteger(parsedJwtExpiresIn) || parsedJwtExpiresIn <= 0) {
    throw new Error('Invalid environment variable: JWT_EXPIRES_IN must be a positive integer representing lifetime in seconds.');
  }

  // ── CORS_ORIGIN ────────────────────────────────────────────────────────────
  const rawCors = rawEnv.CORS_ORIGIN;
  let corsOrigins = [];

  if (isProduction) {
    if (!rawCors || typeof rawCors !== 'string' || rawCors.trim().length === 0) {
      throw new Error('Missing required environment variable: CORS_ORIGIN. In production, CORS_ORIGIN must be explicitly configured with allowed origin(s).');
    }
    const list = rawCors.split(',').map((origin) => origin.trim()).filter(Boolean);
    if (list.length === 0) {
      throw new Error('Missing required environment variable: CORS_ORIGIN. In production, CORS_ORIGIN must be explicitly configured with allowed origin(s).');
    }
    if (list.includes('*')) {
      throw new Error("Insecure CORS_ORIGIN: Wildcard '*' is not permitted in production. Specify explicit allowed origin(s).");
    }
    corsOrigins = list;
  } else {
    corsOrigins = (rawCors || 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }

  // ── Rate Limiting (in-memory per application instance) ─────────────────────
  const rawWindow = rawEnv.AUTH_RATE_LIMIT_WINDOW_MS !== undefined && rawEnv.AUTH_RATE_LIMIT_WINDOW_MS !== ''
    ? rawEnv.AUTH_RATE_LIMIT_WINDOW_MS
    : '900000';
  const authRateLimitWindowMs = Number(rawWindow);
  if (!Number.isInteger(authRateLimitWindowMs) || authRateLimitWindowMs <= 0) {
    throw new Error('Invalid environment variable: AUTH_RATE_LIMIT_WINDOW_MS must be a positive integer.');
  }

  // Separate login and register thresholds, with optional generic fallback
  const rawLoginMax = rawEnv.AUTH_LOGIN_RATE_LIMIT_MAX !== undefined && rawEnv.AUTH_LOGIN_RATE_LIMIT_MAX !== ''
    ? rawEnv.AUTH_LOGIN_RATE_LIMIT_MAX
    : (rawEnv.AUTH_RATE_LIMIT_MAX !== undefined && rawEnv.AUTH_RATE_LIMIT_MAX !== '' ? rawEnv.AUTH_RATE_LIMIT_MAX : '10');
  const authLoginRateLimitMax = Number(rawLoginMax);
  if (!Number.isInteger(authLoginRateLimitMax) || authLoginRateLimitMax <= 0) {
    throw new Error('Invalid environment variable: AUTH_LOGIN_RATE_LIMIT_MAX must be a positive integer.');
  }

  const rawRegisterMax = rawEnv.AUTH_REGISTER_RATE_LIMIT_MAX !== undefined && rawEnv.AUTH_REGISTER_RATE_LIMIT_MAX !== ''
    ? rawEnv.AUTH_REGISTER_RATE_LIMIT_MAX
    : (rawEnv.AUTH_RATE_LIMIT_MAX !== undefined && rawEnv.AUTH_RATE_LIMIT_MAX !== '' ? rawEnv.AUTH_RATE_LIMIT_MAX : '5');
  const authRegisterRateLimitMax = Number(rawRegisterMax);
  if (!Number.isInteger(authRegisterRateLimitMax) || authRegisterRateLimitMax <= 0) {
    throw new Error('Invalid environment variable: AUTH_REGISTER_RATE_LIMIT_MAX must be a positive integer.');
  }

  // ── Reverse Proxy Trust ────────────────────────────────────────────────────
  const trustProxy = parseTrustProxy(rawEnv.TRUST_PROXY);

  return {
    port,
    databaseUrl: rawEnv.DATABASE_URL,
    jwtSecret,
    jwtExpiresIn: parsedJwtExpiresIn,
    corsOrigins,
    nodeEnv,
    isProduction,
    isTest,
    isDev,
    usingFallbackSecret,
    authRateLimitWindowMs,
    authLoginRateLimitMax,
    authRegisterRateLimitMax,
    trustProxy,
    aiProvider:   rawEnv.AI_PROVIDER || 'fake',
    openaiApiKey: rawEnv.OPENAI_API_KEY || ''
  };
}

/**
 * Emits console warnings for development fallbacks during process startup.
 * Suppressed when running automated tests.
 *
 * @param {Object} config
 */
function emitStartupWarnings(config) {
  if (config.usingFallbackSecret && config.nodeEnv !== 'test') {
    console.warn(
      '[warn] JWT_SECRET is not set — falling back to a well-known development ' +
        'secret. Tokens signed with this secret can be forged by anyone who has ' +
        'read the ChangePilot source. Set JWT_SECRET before running in production.'
    );
  }
}

// Perform fail-fast validation on process.env at load time
const activeConfig = validateEnv(process.env);
emitStartupWarnings(activeConfig);

module.exports = {
  ...activeConfig,
  validateEnv,
  parseTrustProxy,
  emitStartupWarnings,
  DEV_FALLBACK_JWT_SECRET,
  MIN_JWT_SECRET_BYTES
};
