'use strict';

const config = require('../../config/env');
const prisma = require('../../lib/prisma');
const { randomToken, sha256 } = require('../../lib/crypto');

// With HTTPS, the __Host- prefix pins the cookie to this exact host, path "/" and Secure.
const SESSION_COOKIE = config.cookieSecure ? '__Host-ks_session' : 'ks_session';
// Avoid a DB write on every request: refresh lastActiveAt at most once a minute.
const TOUCH_INTERVAL_MS = 60 * 1000;

const userSelect = {
  id: true,
  email: true,
  name: true,
  twoFactorEnabled: true,
  theme: true,
  expiryNoticeDays: true,
  emailNotifications: true,
  createdAt: true,
};

function cookieOptions(expires) {
  return { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/', expires };
}

async function createSession(res, userId, userAgent, previousSessionId) {
  // Never reuse a session across sign-ins (prevents session fixation).
  if (previousSessionId) await prisma.session.deleteMany({ where: { id: previousSessionId } });
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + config.session.maxAgeMs);
  await prisma.session.create({
    data: { tokenHash: sha256(token), userId, userAgent: userAgent ? String(userAgent).slice(0, 200) : null, expiresAt },
  });
  res.cookie(SESSION_COOKIE, token, cookieOptions(expiresAt));
}

/**
 * Look up a session by raw cookie token and enforce both the idle timeout and
 * the absolute lifetime. Expired sessions are deleted.
 */
async function resolveSession(token, { touch = true } = {}) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return { session: null };
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: userSelect } },
  });
  if (!session) return { session: null };

  const now = Date.now();
  const idleExpired = now - session.lastActiveAt.getTime() > config.session.idleMs;
  const absoluteExpired = session.expiresAt.getTime() <= now;
  if (idleExpired || absoluteExpired) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return { session: null, expired: true };
  }

  // Background polling (X-Background-Request) must not keep an idle session alive.
  if (touch && now - session.lastActiveAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastActiveAt: new Date(now) } });
  }
  return { session };
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/' });
}

async function destroySession(sessionId) {
  await prisma.session.deleteMany({ where: { id: sessionId } });
}

async function destroyAllSessions(userId, { exceptId } = {}) {
  await prisma.session.deleteMany({ where: { userId, ...(exceptId ? { id: { not: exceptId } } : {}) } });
}

async function purgeExpiredSessions() {
  const idleCutoff = new Date(Date.now() - config.session.idleMs);
  const { count } = await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lte: new Date() } }, { lastActiveAt: { lt: idleCutoff } }] },
  });
  return count;
}

module.exports = {
  SESSION_COOKIE,
  userSelect,
  createSession,
  resolveSession,
  clearSessionCookie,
  destroySession,
  destroyAllSessions,
  purgeExpiredSessions,
};
