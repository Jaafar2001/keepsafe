'use strict';

const express = require('express');
const { z } = require('zod');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const { id, idParams } = require('../../lib/schemas');
const { CATEGORY_ICONS } = require('./categories.defaults');
const categories = require('./categories.service');

const fields = {
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(50, 'Name is too long'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be a hex value like #3b82f6').transform((v) => v.toLowerCase()),
  icon: z.enum(CATEGORY_ICONS, { error: 'Choose an icon from the list' }),
};
const createCategory = z.object(fields);
const updateCategory = z
  .object(fields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const deleteQuery = z.object({ moveTo: id.optional() });

function register(api) {
  const router = express.Router();

  router.get('/', async (req, res) => res.json({ categories: await categories.list(req.user.id) }));

  router.get('/icons', (_req, res) => res.json({ icons: CATEGORY_ICONS }));

  router.post('/', validate({ body: createCategory }), async (req, res) => {
    res.status(201).json({ category: await categories.create(req.user.id, req.valid.body) });
  });

  router.patch('/:id', validate({ params: idParams, body: updateCategory }), async (req, res) => {
    res.json({ category: await categories.update(req.user.id, req.valid.params.id, req.valid.body) });
  });

  router.delete('/:id', validate({ params: idParams, query: deleteQuery }), async (req, res) => {
    await categories.remove(req.user.id, req.valid.params.id, req.valid.query);
    res.status(204).end();
  });

  api.use('/categories', requireAuth, router);
}

module.exports = { register };
