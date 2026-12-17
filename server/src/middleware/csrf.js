'use strict';

/**
 * Double-submit-cookie CSRF protection.
 * The server sets a random, JS-readable `ks_csrf` cookie; the SPA copies it into
 * the `X-CSRF-Token` header on every state-changing request. A cross-site page
 * cannot read the cookie, so it cannot forge the header. This complements the
 * SameSite=Strict session cookie.
 */

const config = require('../config/env');
const { randomToken, safeEqual } = require('../lib/crypto');
const { AppError } = require('../lib/errors');

const CSRF_COOKIE = 'ks_csrf';
const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function setCsrfCookie(res, token) {
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: 'strict',
    secure: config.cookieSecure,
    path: '/',
  });
}

function ensureCsrfToken(req, res) {
  let token = req.cookies?.[CSRF_COOKIE];
  if (!token || token.length < 20) {
    token = randomToken(24);
    setCsrfCookie(res, token);
  }
  return token;
}

// Server-to-server callbacks authenticated by their own signature, not by a browser session.
const CSRF_EXEMPT = new Set(['POST /billing/webhook']);

function csrfProtection(req, res, next) {
  if (CSRF_EXEMPT.has(`${req.method} ${req.path}`)) return next();
  if (SAFE_METHODS.has(req.method)) {
    req.csrfToken = ensureCsrfToken(req, res);
    return next();
  }
  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.get(CSRF_HEADER);
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    return next(new AppError(403, 'Invalid or missing CSRF token. Refresh the page and try again.', 'CSRF_FAILED'));
  }
  return next();
}

module.exports = { csrfProtection, ensureCsrfToken, CSRF_COOKIE };
