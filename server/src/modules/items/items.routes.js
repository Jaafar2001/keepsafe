'use strict';

const express = require('express');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const { idParams } = require('../../lib/schemas');
const schemas = require('./items.schemas');
const items = require('./items.service');

function register(api) {
  const router = express.Router();
  const byId = validate({ params: idParams });

  router.get('/', validate({ query: schemas.listQuery }), async (req, res) => {
    res.json(await items.list(req.user.id, req.valid.query));
  });

  router.post('/', validate({ body: schemas.createItem }), async (req, res) => {
    res.status(201).json({ item: await items.create(req.user.id, req.valid.body) });
  });

  // Declared before "/:id" so "trash" is not treated as an id.
  router.delete('/trash', async (req, res) => {
    res.json({ deleted: await items.emptyTrash(req.user.id) });
  });

  router.get('/:id', byId, async (req, res) => {
    res.json({ item: await items.get(req.user.id, req.valid.params.id) });
  });

  router.patch('/:id', byId, validate({ body: schemas.updateItem }), async (req, res) => {
    res.json({ item: await items.update(req.user.id, req.valid.params.id, req.valid.body) });
  });

  router.delete('/:id', byId, async (req, res) => {
    res.json({ item: await items.moveToTrash(req.user.id, req.valid.params.id) });
  });

  router.post('/:id/favorite', byId, validate({ body: schemas.favoriteBody }), async (req, res) => {
    res.json({ item: await items.toggleFavorite(req.user.id, req.valid.params.id, req.valid.body.isFavorite) });
  });

  router.post('/:id/archive', byId, async (req, res) => {
    res.json({ item: await items.archive(req.user.id, req.valid.params.id) });
  });

  router.post('/:id/unarchive', byId, async (req, res) => {
    res.json({ item: await items.unarchive(req.user.id, req.valid.params.id) });
  });

  router.post('/:id/restore', byId, async (req, res) => {
    res.json({ item: await items.restore(req.user.id, req.valid.params.id) });
  });

  router.delete('/:id/permanent', byId, async (req, res) => {
    await items.deletePermanently(req.user.id, req.valid.params.id);
    res.status(204).end();
  });

  api.use('/items', requireAuth, router);
  api.get('/tags', requireAuth, async (req, res) => res.json({ tags: await items.listTags(req.user.id) }));
}

module.exports = { register };
