'use strict';

const { rateLimit } = require('express-rate-limit');

const jsonHandler = (message) => (_req, res, _next, options) => {
  res.status(options.statusCode).json({ error: { code: 'RATE_LIMITED', message } });
};

/**
 * Rate limiters are created per app instance (memory store). For multiple
 * server instances, plug in a shared store such as rate-limit-redis.
 */
function createRateLimiters({ authMax, authWindowMs, apiMax }) {
  const base = { standardHeaders: 'draft-8', legacyHeaders: false };
  return {
    // Login, registration, 2FA and password reset attempts per IP.
    auth: rateLimit({
      ...base,
      windowMs: authWindowMs,
      limit: authMax,
      handler: jsonHandler('Too many attempts. Please wait a few minutes and try again.'),
    }),
    // Password reset emails: tighter limit to prevent mail flooding.
    email: rateLimit({
      ...base,
      windowMs: 60 * 60 * 1000,
      limit: Math.max(3, Math.ceil(authMax / 4)),
      handler: jsonHandler('Too many requests. Please try again later.'),
    }),
    // Everything else under /api.
    api: rateLimit({
      ...base,
      windowMs: 15 * 60 * 1000,
      limit: apiMax,
      handler: jsonHandler('Too many requests. Please slow down.'),
    }),
  };
}

module.exports = { createRateLimiters };
