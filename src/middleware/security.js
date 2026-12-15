const { getConfig } = require('../config/env');

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function securityHeaders(req, res, next) {
  res.set({
    'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'",
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY'
  });
  if (getConfig().production) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

function createRateLimiter({ windowMs, max, key = req => req.ip, message }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const bucket = `${key(req)}:${Math.floor(now / windowMs)}`;
    const count = (hits.get(bucket) || 0) + 1;
    hits.set(bucket, count);
    if (hits.size > 10000) for (const [stored] of hits) if (!stored.endsWith(`:${Math.floor(now / windowMs)}`)) hits.delete(stored);
    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(Math.max(0, max - count)));
    if (count > max) {
      res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ message });
    }
    next();
  };
}

function csrfProtection(allowedOrigins) {
  return (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const cookies = parseCookies(req.headers.cookie);
    if (!cookies.gather_session) return next(); // Bearer-token clients are not browser-cookie sessions.
    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.includes(origin)) return res.status(403).json({ message: 'Invalid request origin' });
    next();
  };
}

function sessionCookieOptions() {
  const config = getConfig();
  return { httpOnly: true, secure: config.production, sameSite: 'strict', path: '/api', maxAge: config.security.sessionHours * 60 * 60 * 1000 };
}

module.exports = { parseCookies, securityHeaders, createRateLimiter, csrfProtection, sessionCookieOptions };
