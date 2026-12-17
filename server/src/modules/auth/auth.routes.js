'use strict';

const express = require('express');
const config = require('../../config/env');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const schemas = require('./auth.schemas');
const auth = require('./auth.service');
const sessions = require('./session.service');

function createAuthRouter(limiters) {
  const router = express.Router();
  const ctx = (req, res) => ({ res, userAgent: req.get('user-agent'), previousSessionId: req.authSession?.id });

  router.get('/csrf', (req, res) => res.json({ csrfToken: req.csrfToken }));

  router.get('/config', (_req, res) =>
    res.json({
      registrationEnabled: config.registrationEnabled,
      uploadsEnabled: config.storageDriver !== 'none',
      maxUploadMb: Math.floor(config.maxUploadBytes / 1048576),
      maxBackupMb: Math.floor(config.maxBackupBytes / 1048576),
      billingEnabled: config.billing.enabled,
    }),
  );

  router.post('/register', limiters.auth, validate({ body: schemas.register }), async (req, res) => {
    const user = await auth.register(req.valid.body, ctx(req, res));
    res.status(201).json({ user });
  });

  router.post('/login', limiters.auth, validate({ body: schemas.login }), async (req, res) => {
    res.json(await auth.login(req.valid.body, ctx(req, res)));
  });

  router.post('/login/2fa', limiters.auth, validate({ body: schemas.loginTwoFactor }), async (req, res) => {
    res.json(await auth.completeTwoFactorLogin(req.valid.body, ctx(req, res)));
  });

  router.post('/logout', async (req, res) => {
    if (req.authSession) await sessions.destroySession(req.authSession.id);
    sessions.clearSessionCookie(res);
    res.status(204).end();
  });

  router.post('/logout-all', requireAuth, async (req, res) => {
    await sessions.destroyAllSessions(req.user.id);
    sessions.clearSessionCookie(res);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => res.json({ user: auth.publicUser(req.user) }));

  router.post(
    '/forgot-password',
    limiters.email,
    limiters.auth,
    validate({ body: schemas.forgotPassword }),
    async (req, res) => {
      await auth.forgotPassword(req.valid.body);
      res.json({ message: 'If an account exists for that email, a reset link has been sent.' });
    },
  );

  router.post('/reset-password', limiters.auth, validate({ body: schemas.resetPassword }), async (req, res) => {
    await auth.resetPassword(req.valid.body);
    sessions.clearSessionCookie(res);
    res.json({ message: 'Your password has been reset. Please sign in.' });
  });

  router.post('/2fa/setup', requireAuth, async (req, res) => {
    res.json(await auth.setupTwoFactor(req.user.id));
  });

  router.post('/2fa/enable', requireAuth, limiters.auth, validate({ body: schemas.enableTwoFactor }), async (req, res) => {
    res.json(await auth.enableTwoFactor(req.user.id, req.valid.body));
  });

  router.post('/2fa/disable', requireAuth, limiters.auth, validate({ body: schemas.disableTwoFactor }), async (req, res) => {
    await auth.disableTwoFactor(req.user.id, req.valid.body);
    res.json({ message: 'Two-factor authentication disabled.' });
  });

  return router;
}

module.exports = { createAuthRouter };
