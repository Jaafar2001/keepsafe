'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config/env');
const { requestLogger } = require('./middleware/requestLogger');
const { csrfProtection } = require('./middleware/csrf');
const { loadSession } = require('./middleware/auth');
const { createRateLimiters } = require('./middleware/rateLimit');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { createAuthRouter } = require('./modules/auth/auth.routes');

/**
 * Build the Express application. Options let tests tighten rate limits.
 * @param {{ rateLimit?: Partial<typeof config.rateLimit> }} [options]
 */
function createApp(options = {}) {
  const app = express();
  const limiters = createRateLimiters({ ...config.rateLimit, ...(options.rateLimit || {}) });

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'"],
          'font-src': ["'self'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'frame-src': ["'self'", 'blob:'],
          'object-src': ["'none'"],
          'connect-src': ["'self'"],
          'form-action': ["'self'"],
          'frame-ancestors': ["'none'"],
          'upgrade-insecure-requests': config.cookieSecure ? [] : null,
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
      strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    }),
  );
  app.use(requestLogger);

  /* ----------------------------- API ----------------------------- */
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store'); // vault data must never be cached
    next();
  });
  api.use(limiters.api);
  api.use(
    express.json({
      limit: '1mb',
      // Keep the exact bytes for webhook signature checks (Paystack signs the raw body).
      verify: (req, _res, buf) => {
        if (req.path === '/billing/webhook') req.rawBody = Buffer.from(buf);
      },
    }),
  );
  api.use(cookieParser());
  api.use(csrfProtection);
  api.use(loadSession);

  api.get('/health', (_req, res) => res.json({ status: 'ok' }));
  api.use('/auth', createAuthRouter(limiters));
  for (const register of options.modules || require('./modules')) register(api, limiters);
  api.use(notFoundHandler);

  app.use('/api', api);

  /* ------------------- Built React client (production) ------------------- */
  const clientDist = path.resolve(config.serverRoot, '..', 'client', 'dist');
  if (config.serveClient && fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist, { index: false, maxAge: '7d', immutable: true }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
