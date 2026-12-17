'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, createClient, registerUser, uniqueEmail, DEFAULT_PASSWORD } = require('./helpers');

let app;
let prisma;
let createApp;
let totp;
let outbox;

before(async () => {
  prisma = await setup();
  ({ createApp } = require('../src/app'));
  totp = require('../src/lib/totp');
  ({ outbox } = require('../src/lib/mailer'));
  app = createApp();
});
after(teardown);

describe('CSRF protection', () => {
  test('rejects state-changing requests without the CSRF header', async () => {
    const client = await createClient(app);
    const res = await client.agent
      .post('/api/auth/register')
      .send({ name: 'A', email: uniqueEmail(), password: DEFAULT_PASSWORD });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'CSRF_FAILED');
  });

  test('rejects a mismatched CSRF header', async () => {
    const client = await createClient(app);
    const res = await client.agent.post('/api/auth/login').set('X-CSRF-Token', 'x'.repeat(32)).send({});
    assert.equal(res.status, 403);
  });
});

describe('registration', () => {
  test('creates the account, a secure session cookie and default categories', async () => {
    const client = await createClient(app);
    const email = uniqueEmail('Reg');
    const res = await client.post('/api/auth/register').send({ name: '  Ada  ', email, password: DEFAULT_PASSWORD });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.name, 'Ada');
    assert.equal(res.body.user.email, email.toLowerCase());
    assert.equal(res.body.user.passwordHash, undefined);

    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('ks_session='));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);

    const me = await client.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.id, res.body.user.id);

    const stored = await prisma.user.findUnique({ where: { id: res.body.user.id } });
    assert.match(stored.passwordHash, /^\$2[aby]\$/);
    assert.equal(await prisma.category.count({ where: { userId: stored.id } }), 6);
  });

  test('rejects duplicates and weak input', async () => {
    const { email } = await registerUser(app);
    const client = await createClient(app);
    const dup = await client.post('/api/auth/register').send({ name: 'B', email, password: DEFAULT_PASSWORD });
    assert.equal(dup.status, 409);

    const weak = await client.post('/api/auth/register').send({ name: 'B', email: uniqueEmail(), password: 'short' });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.error.details[0].field, 'password');

    const badEmail = await client.post('/api/auth/register').send({ name: 'B', email: 'nope', password: DEFAULT_PASSWORD });
    assert.equal(badEmail.status, 400);
  });
});

describe('login, logout and lockout', () => {
  test('logs in with valid credentials and logs out', async () => {
    const { email } = await registerUser(app);
    const client = await createClient(app);
    assert.equal((await client.get('/api/auth/me')).status, 401);

    const bad = await client.post('/api/auth/login').send({ email, password: 'WrongPassword1' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.message, 'Invalid email or password.');

    const unknown = await client.post('/api/auth/login').send({ email: uniqueEmail(), password: 'WrongPassword1' });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error.message, bad.body.error.message);

    const ok = await client.post('/api/auth/login').send({ email: email.toUpperCase(), password: DEFAULT_PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal((await client.get('/api/auth/me')).status, 200);

    assert.equal((await client.post('/api/auth/logout')).status, 204);
    assert.equal((await client.get('/api/auth/me')).status, 401);
  });

  test('locks the account after repeated failures', async () => {
    const { email } = await registerUser(app);
    const client = await createClient(app);
    for (let i = 0; i < 5; i += 1) {
      await client.post('/api/auth/login').send({ email, password: 'WrongPassword1' });
    }
    const res = await client.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    assert.equal(res.status, 423);
    assert.match(res.body.error.message, /Try again in \d+ minute/);
  });

  test('rate-limits authentication attempts per IP', async () => {
    const limitedApp = createApp({ rateLimit: { authMax: 3 } });
    const client = await createClient(limitedApp);
    const statuses = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await client.post('/api/auth/login').send({ email: uniqueEmail(), password: 'x' });
      statuses.push(res.status);
    }
    assert.deepEqual(statuses.slice(0, 3), [401, 401, 401]);
    assert.equal(statuses[3], 429);
  });

  test('logout-all revokes every session', async () => {
    const { client, email } = await registerUser(app);
    const second = await createClient(app);
    await second.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    assert.equal((await client.post('/api/auth/logout-all')).status, 204);
    assert.equal((await second.get('/api/auth/me')).status, 401);
  });
});

describe('session expiration', () => {
  test('expires idle sessions', async () => {
    const { client, user } = await registerUser(app);
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { lastActiveAt: new Date(Date.now() - 31 * 60 * 1000) },
    });
    const res = await client.get('/api/auth/me');
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'SESSION_EXPIRED');
    assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);
  });

  test('expires sessions past their absolute lifetime', async () => {
    const { client, user } = await registerUser(app);
    await prisma.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await client.get('/api/auth/me')).status, 401);
  });

  test('stores only a hash of the session token', async () => {
    const client = await createClient(app);
    const res = await client
      .post('/api/auth/register')
      .send({ name: 'Hash', email: uniqueEmail(), password: DEFAULT_PASSWORD });
    const token = res.headers['set-cookie'].find((c) => c.startsWith('ks_session=')).split(';')[0].split('=')[1];
    const sessions = await prisma.session.findMany({ where: { userId: res.body.user.id } });
    assert.equal(sessions.length, 1);
    assert.notEqual(sessions[0].tokenHash, token);
    assert.equal(sessions[0].tokenHash.length, 64);
  });
});

describe('password reset', () => {
  test('does not reveal whether an email exists', async () => {
    const client = await createClient(app);
    const before = outbox.length;
    const res = await client.post('/api/auth/forgot-password').send({ email: uniqueEmail() });
    assert.equal(res.status, 200);
    assert.equal(outbox.length, before);
  });

  test('resets the password with a single-use emailed token and signs out other sessions', async () => {
    const { client: oldSession, email } = await registerUser(app);
    const client = await createClient(app);
    const res = await client.post('/api/auth/forgot-password').send({ email });
    assert.equal(res.status, 200);

    const mail = outbox.at(-1);
    assert.equal(mail.to, email.toLowerCase());
    const match = mail.text.match(/reset-password#token=([A-Za-z0-9_-]+)/);
    assert.ok(match, 'reset link with token in URL fragment');
    const token = match[1];

    const newPassword = 'BrandNewPassw0rd';
    const reset = await client.post('/api/auth/reset-password').send({ token, password: newPassword });
    assert.equal(reset.status, 200);

    assert.equal((await oldSession.get('/api/auth/me')).status, 401);
    const reuse = await client.post('/api/auth/reset-password').send({ token, password: 'AnotherPassw0rd' });
    assert.equal(reuse.status, 400);

    const oldLogin = await client.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    assert.equal(oldLogin.status, 401);
    const login = await client.post('/api/auth/login').send({ email, password: newPassword });
    assert.equal(login.status, 200);
  });

  test('rejects expired reset tokens', async () => {
    const { email, user } = await registerUser(app);
    const client = await createClient(app);
    await client.post('/api/auth/forgot-password').send({ email });
    const token = outbox.at(-1).text.match(/#token=([A-Za-z0-9_-]+)/)[1];
    await prisma.passwordResetToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(0) } });
    const res = await client.post('/api/auth/reset-password').send({ token, password: 'BrandNewPassw0rd' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RESET_TOKEN');
  });
});

describe('two-factor authentication', () => {
  test('full lifecycle: setup, enable, login with TOTP and recovery code, disable', async () => {
    const { client, email, user } = await registerUser(app);

    const setupRes = await client.post('/api/auth/2fa/setup');
    assert.equal(setupRes.status, 200);
    const { secret } = setupRes.body;
    assert.match(setupRes.body.otpauthUrl, /^otpauth:\/\/totp\//);
    assert.match(setupRes.body.qrCodeDataUrl, /^data:image\/png;base64,/);

    const wrong = await client.post('/api/auth/2fa/enable').send({ code: '000000' });
    if (totp.generate(secret) !== '000000') assert.equal(wrong.status, 400);

    const enable = await client.post('/api/auth/2fa/enable').send({ code: totp.generate(secret) });
    assert.equal(enable.status, 200);
    assert.equal(enable.body.recoveryCodes.length, 8);

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    assert.equal(stored.twoFactorEnabled, true);
    assert.ok(!stored.twoFactorSecretEnc.includes(secret), 'secret encrypted at rest');
    assert.ok(!stored.recoveryCodeHashes.includes(enable.body.recoveryCodes[0]), 'recovery codes hashed');

    // Password alone is no longer enough.
    const fresh = await createClient(app);
    const step1 = await fresh.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    assert.equal(step1.status, 200);
    assert.equal(step1.body.twoFactorRequired, true);
    assert.equal((await fresh.get('/api/auth/me')).status, 401);

    const badCode = await fresh
      .post('/api/auth/login/2fa')
      .send({ challengeToken: step1.body.challengeToken, code: totp.generate(secret) === '123456' ? '654321' : '123456' });
    assert.equal(badCode.status, 401);

    // Next time-step code (enable consumed the current one, so it can't be replayed).
    const nextCode = totp.generate(secret, Date.now() + 30_000);
    const step2 = await fresh.post('/api/auth/login/2fa').send({ challengeToken: step1.body.challengeToken, code: nextCode });
    assert.equal(step2.status, 200);
    assert.equal((await fresh.get('/api/auth/me')).status, 200);

    // Replaying the same code is rejected.
    const replay = await createClient(app);
    const r1 = await replay.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    const r2 = await replay.post('/api/auth/login/2fa').send({ challengeToken: r1.body.challengeToken, code: nextCode });
    assert.equal(r2.status, 401);

    // Recovery codes work exactly once.
    const recovery = enable.body.recoveryCodes[0];
    const viaRecovery = await replay
      .post('/api/auth/login/2fa')
      .send({ challengeToken: r1.body.challengeToken, recoveryCode: recovery.toUpperCase() });
    assert.equal(viaRecovery.status, 200);
    assert.equal(viaRecovery.body.recoveryCodesRemaining, 7);
    const again = await createClient(app);
    const a1 = await again.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    const a2 = await again.post('/api/auth/login/2fa').send({ challengeToken: a1.body.challengeToken, recoveryCode: recovery });
    assert.equal(a2.status, 401);

    // Forged challenge token is rejected.
    const forged = await again.post('/api/auth/login/2fa').send({ challengeToken: 'abc.def.ghi-forged-token', code: '123456' });
    assert.equal(forged.status, 401);

    // Disable requires the password and a second factor.
    const noPw = await client
      .post('/api/auth/2fa/disable')
      .send({ password: 'WrongPassword1', recoveryCode: enable.body.recoveryCodes[1] });
    assert.equal(noPw.status, 400);
    const disable = await client
      .post('/api/auth/2fa/disable')
      .send({ password: DEFAULT_PASSWORD, recoveryCode: enable.body.recoveryCodes[1] });
    assert.equal(disable.status, 200);
    const after = await createClient(app);
    const plain = await after.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    assert.ok(plain.body.user, 'password-only login works again');
  });
});

describe('session hardening', () => {
  test('signing in again replaces the previous session (no fixation)', async () => {
    const { client, email, user } = await registerUser(app);
    const before = await prisma.session.findMany({ where: { userId: user.id } });
    assert.equal(before.length, 1);
    await client.post('/api/auth/login').send({ email, password: DEFAULT_PASSWORD });
    const after = await prisma.session.findMany({ where: { userId: user.id } });
    assert.equal(after.length, 1);
    assert.notEqual(after[0].id, before[0].id);
  });

  test('rejects passwords bcrypt would silently truncate', async () => {
    const client = await createClient(app);
    const res = await client
      .post('/api/auth/register')
      .send({ name: 'Long', email: uniqueEmail(), password: `Aa1${'é'.repeat(40)}` });
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /72 bytes/);
  });

  test('ignores unknown fields (no mass assignment)', async () => {
    const client = await createClient(app);
    const res = await client
      .post('/api/auth/register')
      .send({ name: 'Mallory', email: uniqueEmail(), password: DEFAULT_PASSWORD, twoFactorEnabled: true, id: 'chosen-id' });
    assert.equal(res.status, 201);
    assert.notEqual(res.body.user.id, 'chosen-id');
    assert.equal(res.body.user.twoFactorEnabled, false);
  });
});

describe('billing switched off', () => {
  test('without Paystack keys billing is disabled and quotas are unchanged', async () => {
    const { client } = await registerUser(app);
    const summary = (await client.get('/api/billing')).body;
    assert.equal(summary.enabled, false);
    assert.equal(summary.plan, 'free');
    assert.equal(summary.storage.quota, 5 * 1024 * 1024);
    const checkout = await client.post('/api/billing/checkout').send({ interval: 'monthly' });
    assert.equal(checkout.status, 404);
    assert.equal(checkout.body.error.code, 'BILLING_DISABLED');
    const hook = await client.agent.post('/api/billing/webhook').send({ event: 'charge.success' });
    assert.equal(hook.status, 401, 'unsigned webhooks are refused even when billing is off');
  });
});

describe('API hardening', () => {
  test('sends security headers and no-store on API responses', async () => {
    const client = await createClient(app);
    const res = await client.get('/api/health');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(res.headers['content-security-policy']);
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  test('returns JSON 404 for unknown API routes and 400 for malformed JSON', async () => {
    const client = await createClient(app);
    assert.equal((await client.get('/api/nope')).status, 404);
    const bad = await client.post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'BAD_JSON');
  });
});
