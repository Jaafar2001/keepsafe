'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const { id, idParams } = require('../../lib/schemas');
const reminders = require('./reminders.service');

const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const fields = {
  title: z.string({ error: 'Title is required' }).trim().min(1, 'Title is required').max(200, 'Title is too long'),
  note: z.string().max(2000, 'Note is too long').nullable().optional(),
  remindAt: z.coerce.date({ error: 'Choose when to be reminded' }),
  repeat: z.enum(REPEATS).default('none'),
  itemId: id.nullable().optional(),
};
const createBody = z.object(fields);
const updateBody = z
  .object({ ...fields, repeat: z.enum(REPEATS) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const listQuery = z.object({
  status: z.enum(['upcoming', 'overdue', 'done', 'all']).default('all'),
  itemId: id.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

function register(api) {
  const router = express.Router();

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    res.json({ reminders: await reminders.list(req.user.id, req.valid.query) });
  });
  router.post('/', validate({ body: createBody }), async (req, res) => {
    res.status(201).json({ reminder: await reminders.create(req.user.id, req.valid.body) });
  });
  router.patch('/:id', validate({ params: idParams, body: updateBody }), async (req, res) => {
    res.json({ reminder: await reminders.update(req.user.id, req.valid.params.id, req.valid.body) });
  });
  router.post('/:id/done', validate({ params: idParams }), async (req, res) => {
    res.json({ reminder: await reminders.complete(req.user.id, req.valid.params.id) });
  });
  router.post('/:id/reopen', validate({ params: idParams }), async (req, res) => {
    res.json({ reminder: await reminders.reopen(req.user.id, req.valid.params.id) });
  });
  router.delete('/:id', validate({ params: idParams }), async (req, res) => {
    await reminders.remove(req.user.id, req.valid.params.id);
    res.status(204).end();
  });
  api.use('/reminders', requireAuth, router);

  const notifications = express.Router();
  notifications.get('/', async (req, res) => {
    await reminders.refreshForUser(req.user.id);
    res.json(await reminders.listNotifications(req.user.id));
  });
  notifications.post('/read-all', async (req, res) => {
    await reminders.markAllRead(req.user.id);
    res.status(204).end();
  });
  notifications.post('/:id/read', validate({ params: idParams }), async (req, res) => {
    await reminders.markRead(req.user.id, req.valid.params.id);
    res.status(204).end();
  });
  notifications.delete('/', async (req, res) => {
    await reminders.clearRead(req.user.id);
    res.status(204).end();
  });
  api.use('/notifications', requireAuth, notifications);
}

module.exports = { register };
