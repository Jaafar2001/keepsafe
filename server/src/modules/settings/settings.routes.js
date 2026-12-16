'use strict';

const express = require('express');
const { z } = require('zod');
const prisma = require('../../lib/prisma');
const storage = require('../../lib/storage');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const { name, password, idParams } = require('../../lib/schemas');
const { badRequest, notFound } = require('../../lib/errors');
const auth = require('../auth/auth.service');
const sessions = require('../auth/session.service');

const profileBody = z.object({ name });
const preferencesBody = z
  .object({
    theme: z.enum(['light', 'dark', 'system']).optional(),
    expiryNoticeDays: z.coerce.number().int().min(1).max(365).optional(),
    emailNotifications: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const passwordBody = z.object({ currentPassword: z.string().min(1, 'Current password is required').max(128), newPassword: password });
const deleteBody = z.object({ password: z.string().min(1, 'Password is required').max(128) });

function register(api, limiters) {
  const router = express.Router();

  router.patch('/profile', validate({ body: profileBody }), async (req, res) => {
    const user = await prisma.user.update({ where: { id: req.user.id }, data: req.valid.body });
    res.json({ user: auth.publicUser(user) });
  });

  router.patch('/preferences', validate({ body: preferencesBody }), async (req, res) => {
    const user = await prisma.user.update({ where: { id: req.user.id }, data: req.valid.body });
    res.json({ user: auth.publicUser(user) });
  });

  router.post('/password', limiters.auth, validate({ body: passwordBody }), async (req, res) => {
    await auth.changePassword(req.user.id, req.valid.body, req.authSession.id);
    res.json({ message: 'Password changed. Other devices have been signed out.' });
  });

  router.get('/sessions', async (req, res) => {
    const rows = await prisma.session.findMany({
      where: { userId: req.user.id },
      orderBy: { lastActiveAt: 'desc' },
      select: { id: true, userAgent: true, createdAt: true, lastActiveAt: true, expiresAt: true },
    });
    res.json({ sessions: rows.map((s) => ({ ...s, current: s.id === req.authSession.id })) });
  });

  router.delete('/sessions/:id', validate({ params: idParams }), async (req, res) => {
    const { count } = await prisma.session.deleteMany({ where: { id: req.valid.params.id, userId: req.user.id } });
    if (count === 0) throw notFound('Session not found');
    if (req.valid.params.id === req.authSession.id) sessions.clearSessionCookie(res);
    res.status(204).end();
  });

  router.delete('/account', limiters.auth, validate({ body: deleteBody }), async (req, res) => {
    if (!(await auth.verifyPassword(req.user.id, req.valid.body.password))) throw badRequest('Incorrect password.');
    await prisma.user.delete({ where: { id: req.user.id } }); // cascades to all user data
    await storage.removeUserFolder(req.user.id);
    sessions.clearSessionCookie(res);
    res.status(204).end();
  });

  api.use('/settings', requireAuth, router);
}

module.exports = { register };
