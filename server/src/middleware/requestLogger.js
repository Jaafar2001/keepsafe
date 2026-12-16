'use strict';

const logger = require('../lib/logger');

/** Logs method, path (without query string), status and duration – nothing else. */
function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const pathOnly = (req.originalUrl || req.url).split('?')[0];
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    if (!pathOnly.startsWith('/api') && res.statusCode < 400) return; // skip static assets
    logger[level](`${req.method} ${pathOnly} ${res.statusCode} ${ms.toFixed(1)}ms`);
  });
  next();
}

module.exports = { requestLogger };
