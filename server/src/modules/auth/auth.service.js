'use strict';

const nodeCrypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const config = require('../../config/env');
const prisma = require('../../lib/prisma');
const totp = require('../../lib/totp');
const { sendMail } = require('../../lib/mailer');
const {
  encryptField,
  decryptField,
  randomToken,
  sha256,
  signToken,
  verifyToken,
} = require('../../lib/crypto');
const { AppError, unauthorized, conflict, badRequest, forbidden, locked } = require('../../lib/errors');
const sessions = require('./session.service');
const { DEFAULT_CATEGORIES } = require('../categories/categories.defaults');

const BCRYPT_ROUNDS = config.isTest ? 4 : 12;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RECOVERY_CODE_COUNT = 8;
const RESET_COOLDOWN_MS = 2 * 60 * 1000;
// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('keepsafe-timing-equaliser', BCRYPT_ROUNDS);

const hashPassword = (plain) => bcrypt.hash(plain, BCRYPT_ROUNDS);

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    twoFactorEnabled: user.twoFactorEnabled,
    theme: user.theme,
    expiryNoticeDays: user.expiryNoticeDays,
    emailNotifications: user.emailNotifications,
    createdAt: user.createdAt,
  };
}

/* ---------------- registration & login ---------------- */

async function register({ name, email, password }, { res, userAgent, previousSessionId }) {
  if (!config.registrationEnabled) throw forbidden('Registration is disabled on this server.');
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw conflict('An account with this email already exists.');

  const passwordHash = await hashPassword(password);
  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      categories: { create: DEFAULT_CATEGORIES.map((c) => ({ ...c })) },
    },
  });
  await sessions.createSession(res, user.id, userAgent, previousSessionId);
  return publicUser(user);
}

function lockMessage(user) {
  const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000));
  return `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

async function recordFailure(user) {
  const failed = user.failedLoginCount + 1;
  const shouldLock = failed >= config.lockout.maxFailed;
  await prisma.user.update({
    where: { id: user.id },
    data: shouldLock
      ? { failedLoginCount: 0, lockedUntil: new Date(Date.now() + config.lockout.durationMs) }
      : { failedLoginCount: failed },
  });
}

async function clearFailures(userId) {
  await prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0, lockedUntil: null } });
}

const isLocked = (user) => user.lockedUntil && user.lockedUntil.getTime() > Date.now();

async function login({ email, password }, { res, userAgent, previousSessionId }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw unauthorized('Invalid email or password.', 'INVALID_CREDENTIALS');
  }
  if (isLocked(user)) throw locked(lockMessage(user));

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    await recordFailure(user);
    throw unauthorized('Invalid email or password.', 'INVALID_CREDENTIALS');
  }

  if (user.twoFactorEnabled) {
    // Password is correct but a second factor is still required. No session yet.
    const challengeToken = signToken({ sub: user.id, purpose: '2fa-login' }, CHALLENGE_TTL_MS);
    return { twoFactorRequired: true, challengeToken };
  }

  await clearFailures(user.id);
  await sessions.createSession(res, user.id, userAgent, previousSessionId);
  return { user: publicUser(user) };
}

/* ---------------- second factor ---------------- */

const normaliseRecoveryCode = (code) => String(code).toLowerCase().replace(/[^a-z0-9]/g, '');

function generateRecoveryCodes() {
  const codes = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i += 1) {
    const raw = totp.base32Encode(nodeCrypto.randomBytes(7)).toLowerCase().slice(0, 10);
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return { codes, hashes: codes.map((c) => sha256(normaliseRecoveryCode(c))) };
}

/**
 * Verify a TOTP or recovery code. On success returns the DB update needed to
 * prevent reuse (latest TOTP step, or the remaining recovery codes).
 */
function checkSecondFactor(user, { code, recoveryCode }) {
  if (code) {
    const secret = decryptField(user.twoFactorSecretEnc, user.id);
    const step = totp.verify(secret, code, { lastUsedStep: user.twoFactorLastStep ?? null });
    return step === null ? null : { twoFactorLastStep: step };
  }
  if (recoveryCode) {
    const hashes = JSON.parse(user.recoveryCodeHashes || '[]');
    const target = sha256(normaliseRecoveryCode(recoveryCode));
    const index = hashes.indexOf(target);
    if (index === -1) return null;
    hashes.splice(index, 1);
    return { recoveryCodeHashes: JSON.stringify(hashes) };
  }
  return null;
}

async function completeTwoFactorLogin({ challengeToken, code, recoveryCode }, { res, userAgent, previousSessionId }) {
  const payload = verifyToken(challengeToken);
  if (!payload || payload.purpose !== '2fa-login') {
    throw unauthorized('Your sign-in attempt expired. Please enter your password again.', 'CHALLENGE_EXPIRED');
  }
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.twoFactorEnabled) throw unauthorized('Invalid sign-in attempt.', 'CHALLENGE_EXPIRED');
  if (isLocked(user)) throw locked(lockMessage(user));

  const update = checkSecondFactor(user, { code, recoveryCode });
  if (!update) {
    await recordFailure(user);
    throw unauthorized('Invalid authentication code.', 'INVALID_2FA_CODE');
  }
  await prisma.user.update({ where: { id: user.id }, data: { ...update, failedLoginCount: 0, lockedUntil: null } });
  await sessions.createSession(res, user.id, userAgent, previousSessionId);
  const remaining = recoveryCode ? JSON.parse(update.recoveryCodeHashes).length : undefined;
  return { user: publicUser(user), ...(remaining !== undefined ? { recoveryCodesRemaining: remaining } : {}) };
}

async function setupTwoFactor(userId) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.twoFactorEnabled) throw conflict('Two-factor authentication is already enabled.');
  const secret = totp.generateSecret();
  await prisma.user.update({ where: { id: userId }, data: { twoFactorPendingEnc: encryptField(secret, userId) } });
  const otpauthUrl = totp.keyUri({ secret, account: user.email });
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
  return { secret, otpauthUrl, qrCodeDataUrl };
}

async function enableTwoFactor(userId, { code }) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.twoFactorEnabled) throw conflict('Two-factor authentication is already enabled.');
  if (!user.twoFactorPendingEnc) throw badRequest('Start two-factor setup first.');
  const secret = decryptField(user.twoFactorPendingEnc, userId);
  const step = totp.verify(secret, code);
  if (step === null) throw badRequest('That code is not valid. Check your device clock and try again.');

  const { codes, hashes } = generateRecoveryCodes();
  await prisma.user.update({
    where: { id: userId },
    data: {
      twoFactorEnabled: true,
      twoFactorSecretEnc: encryptField(secret, userId),
      twoFactorPendingEnc: null,
      twoFactorLastStep: step,
      recoveryCodeHashes: JSON.stringify(hashes),
    },
  });
  return { recoveryCodes: codes };
}

async function disableTwoFactor(userId, { password, code, recoveryCode }) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.twoFactorEnabled) throw badRequest('Two-factor authentication is not enabled.');
  if (!(await bcrypt.compare(password, user.passwordHash))) throw badRequest('Incorrect password.');
  if (!checkSecondFactor(user, { code, recoveryCode })) throw badRequest('Invalid authentication code.');
  await prisma.user.update({
    where: { id: userId },
    data: {
      twoFactorEnabled: false,
      twoFactorSecretEnc: null,
      twoFactorPendingEnc: null,
      twoFactorLastStep: null,
      recoveryCodeHashes: null,
    },
  });
}

/* ---------------- password reset & change ---------------- */

async function forgotPassword({ email }) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true, email: true } });
  if (!user) return; // Same response either way – never reveal whether the email exists.

  // At most one reset email per account every 2 minutes, stored in the DB so it
  // holds even when requests land on different serverless instances.
  const recent = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESET_COOLDOWN_MS) } },
    select: { id: true },
  });
  if (recent) return;

  const token = randomToken(32);
  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
    prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + config.passwordResetMs) },
    }),
  ]);
  // Token goes in the URL fragment, which browsers never send to servers or in Referer headers.
  const link = `${config.appUrl}/reset-password#token=${token}`;
  const minutes = Math.round(config.passwordResetMs / 60000);
  await sendMail({
    to: user.email,
    subject: 'Reset your KeepSafe password',
    text: `Hi ${user.name},\n\nSomeone asked to reset the password for your KeepSafe account.\nOpen this link within ${minutes} minutes to choose a new password:\n\n${link}\n\nIf this wasn't you, you can ignore this email – your password will not change.\n`,
  });
}

async function resetPassword({ token, password }) {
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'This reset link is invalid or has expired. Request a new one.', 'INVALID_RESET_TOKEN');
  }
  const passwordHash = await hashPassword(password);
  const user = await prisma.user.update({
    where: { id: record.userId },
    data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
  });
  await prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
  await sessions.destroyAllSessions(record.userId); // sign out everywhere
  await sendMail({
    to: user.email,
    subject: 'Your KeepSafe password was changed',
    text: `Hi ${user.name},\n\nYour KeepSafe password was just reset and all devices were signed out.\nIf this wasn't you, reset your password immediately.\n`,
  });
}

async function changePassword(userId, { currentPassword, newPassword }, currentSessionId) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw badRequest('Current password is incorrect.');
  if (await bcrypt.compare(newPassword, user.passwordHash)) {
    throw badRequest('New password must be different from the current one.');
  }
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(newPassword) } });
  await sessions.destroyAllSessions(userId, { exceptId: currentSessionId });
}

async function verifyPassword(userId, password) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  return bcrypt.compare(password, user.passwordHash);
}

module.exports = {
  publicUser,
  register,
  login,
  completeTwoFactorLogin,
  setupTwoFactor,
  enableTwoFactor,
  disableTwoFactor,
  forgotPassword,
  resetPassword,
  changePassword,
  verifyPassword,
  hashPassword,
};
