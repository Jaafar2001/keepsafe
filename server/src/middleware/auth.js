'use strict';

const { unauthorized } = require('../lib/errors');
const sessions = require('../modules/auth/session.service');

/** Attach `req.user` / `req.authSession` when a valid session cookie is present. */
async function loadSession(req, res, next) {
  try {
    const token = req.cookies?.[sessions.SESSION_COOKIE];
    if (!token) return next();
    const result = await sessions.resolveSession(token, { touch: !req.get('x-background-request') });
    if (!result.session) {
      sessions.clearSessionCookie(res);
      if (result.expired) req.sessionExpired = true;
      return next();
    }
    req.authSession = result.session;
    req.user = result.session.user;
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireAuth(req, _res, next) {
  if (req.user) return next();
  if (req.sessionExpired) return next(unauthorized('Your session has expired. Please sign in again.', 'SESSION_EXPIRED'));
  return next(unauthorized());
}

module.exports = { loadSession, requireAuth };
