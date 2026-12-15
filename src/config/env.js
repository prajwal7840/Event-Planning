function bool(name, fallback = false) {
  const value = process.env[name];
  return value == null || value === '' ? fallback : value === 'true';
}

function integer(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const value = process.env[name];
  const parsed = value == null || value === '' ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return parsed;
}

function string(name, fallback = '') { return process.env[name] ?? fallback; }

// Read configuration in one place. Values are deliberately read when requested so
// local tooling and tests can set environment variables before starting the app.
function getConfig() {
  const production = process.env.NODE_ENV === 'production';
  const clientOrigins = string('CLIENT_ORIGIN', 'http://localhost:5173').split(',').map(value => value.trim()).filter(Boolean);
  const config = {
    production,
    port: integer('PORT', 5000, { min: 1, max: 65535 }),
    host: string('HOST') || undefined,
    clientOrigins,
    appBaseUrl: string('APP_BASE_URL', 'http://localhost:5000'),
    trustProxyHops: integer('TRUST_PROXY_HOPS', bool('TRUST_PROXY') ? 1 : 0, { min: 0, max: 10 }),
    database: {
      host: string('DB_HOST', 'localhost'), port: integer('DB_PORT', 3306, { min: 1, max: 65535 }),
      user: string('DB_USER', 'root'), password: string('DB_PASSWORD'), name: string('DB_NAME', 'eventplanningdb'),
      ssl: bool('DB_SSL'), rejectUnauthorized: bool('DB_SSL_REJECT_UNAUTHORIZED', true),
      sslCaFile: string('DB_SSL_CA_FILE'),
      connectionLimit: integer('DB_CONNECTION_LIMIT', 10, { min: 1, max: 100 }),
      queueLimit: integer('DB_QUEUE_LIMIT', 50, { min: 0, max: 10000 }),
      connectTimeoutMs: integer('DB_CONNECT_TIMEOUT_MS', 10000, { min: 1000, max: 120000 })
    },
    security: {
      jwtSecret: string('JWT_SECRET'), jwtExpiresIn: string('JWT_EXPIRES_IN', '1d'),
      sessionHours: integer('SESSION_TTL_HOURS', 24, { min: 1, max: 168 }),
      bodyLimit: string('REQUEST_BODY_LIMIT', '100kb'),
      apiRateLimit: integer('API_RATE_LIMIT', 300, { min: 1 }), apiRateWindowMs: integer('API_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, { min: 1000 }),
      authRateLimit: integer('AUTH_RATE_LIMIT', 10, { min: 1 }), authRateWindowMs: integer('AUTH_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, { min: 1000 }),
      loginFailureLimit: integer('LOGIN_FAILURE_LIMIT', 5, { min: 1, max: 100 }),
      loginLockoutMinutes: integer('LOGIN_LOCKOUT_MINUTES', 15, { min: 1, max: 1440 }),
      healthcheckToken: string('HEALTHCHECK_TOKEN'), enableApiDocs: bool('ENABLE_API_DOCS'),
      requestTimeoutMs: integer('REQUEST_TIMEOUT_MS', 30000, { min: 1000 }), headersTimeoutMs: integer('HEADERS_TIMEOUT_MS', 35000, { min: 1000 }), keepAliveTimeoutMs: integer('KEEP_ALIVE_TIMEOUT_MS', 5000, { min: 1000 })
    },
    // SMTP (e.g. Gmail with an app password) is used when SMTP_HOST is set; otherwise Resend.
    email: { apiKey: string('RESEND_API_KEY'), from: string('INVITATION_FROM_EMAIL'), timeoutMs: integer('EMAIL_TIMEOUT_MS', 10000, { min: 1000, max: 120000 }), concurrency: integer('EMAIL_SEND_CONCURRENCY', 5, { min: 1, max: 50 }),
      smtp: { host: string('SMTP_HOST'), port: integer('SMTP_PORT', 465, { min: 1, max: 65535 }), user: string('SMTP_USER'), password: string('SMTP_PASSWORD') } },
    // Optional: unless PLAN_DRAFT_AI=bedrock, event planning drafts use the built-in rule parser only.
    ai: { enabled: string('PLAN_DRAFT_AI') === 'bedrock', region: string('AWS_REGION', 'ap-southeast-2'),
      model: string('EVENT_PLAN_AI_MODEL', 'au.anthropic.claude-haiku-4-5-20251001-v1:0'), timeoutMs: integer('AI_TIMEOUT_MS', 15000, { min: 1000, max: 120000 }),
      rateLimit: integer('PLAN_DRAFT_RATE_LIMIT', 30, { min: 1 }), rateWindowMs: integer('PLAN_DRAFT_RATE_WINDOW_MS', 60 * 60 * 1000, { min: 1000 }) },
    invitations: { maxPerRequest: integer('MAX_INVITEES_PER_REQUEST', 50, { min: 1, max: 100 }), dailyLimit: integer('INVITATION_DAILY_LIMIT', 200, { min: 1 }), quotaEnabled: production || bool('ENFORCE_INVITATION_QUOTA') },
    accountSecurity: { statefulSessions: production || bool('STATEFUL_SESSIONS'), emailVerification: production || bool('REQUIRE_EMAIL_VERIFICATION'), loginLockout: production || bool('ENFORCE_LOGIN_LOCKOUT'), schemaVersion: integer('ACCOUNT_SECURITY_SCHEMA_VERSION', 0, { min: 0, max: 999 }) },
    cache: { ttlMs: integer('MARKETPLACE_CACHE_TTL_MS', 30000, { min: 1000 }), maxEntries: integer('MARKETPLACE_CACHE_MAX_ENTRIES', 200, { min: 1 }) },
    reminders: { enabled: bool('RUN_REMINDER_SCHEDULER', true), intervalMinutes: integer('REMINDER_INTERVAL_MINUTES', 60, { min: 0, max: 10080 }), hoursAhead: integer('REMINDER_HOURS_AHEAD', 24, { min: 1, max: 8760 }) }
  };
  if (production) {
    if (config.security.jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production');
    if (!config.database.user || config.database.user === 'root' || !config.database.password) throw new Error('Set a non-root DB_USER and DB_PASSWORD in production');
    if (!config.database.ssl) throw new Error('Set DB_SSL=true in production');
    if (!config.database.sslCaFile) throw new Error('Set DB_SSL_CA_FILE to the trusted database CA certificate in production');
    if (clientOrigins.some(origin => !origin.startsWith('https://'))) throw new Error('CLIENT_ORIGIN must use HTTPS in production');
    if (!config.appBaseUrl.startsWith('https://')) throw new Error('APP_BASE_URL must use HTTPS in production');
    if (!config.security.healthcheckToken) throw new Error('Set HEALTHCHECK_TOKEN in production');
    const smtp = config.email.smtp;
    if (!config.email.from || !(smtp.host ? smtp.user && smtp.password : config.email.apiKey)) throw new Error('Configure verified email delivery in production');
    if (config.accountSecurity.schemaVersion < 7) throw new Error('Apply security migrations through 007 and set ACCOUNT_SECURITY_SCHEMA_VERSION=7');
  }
  return config;
}

module.exports = { getConfig };
