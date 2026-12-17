'use strict';

const express = require('express');
const multer = require('multer');
const config = require('../../config/env');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const { idParams } = require('../../lib/schemas');
const attachments = require('./attachments.service');
const { sendInChunks } = require('../../lib/send');

const MAX_FILES_PER_REQUEST = 10;

// Files stay in memory only until they are validated and encrypted – the
// plaintext never touches the disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: MAX_FILES_PER_REQUEST, fields: 10, parts: 20 },
  defParamCharset: 'utf8',
});

function register(api) {
  api.post(
    '/items/:id/attachments',
    requireAuth,
    validate({ params: idParams }),
    upload.array('files', MAX_FILES_PER_REQUEST),
    async (req, res) => {
      const created = await attachments.addAttachments(req.user.id, req.valid.params.id, req.files);
      res.status(201).json({ attachments: created });
    },
  );

  api.get('/attachments/:id/download', requireAuth, validate({ params: idParams }), async (req, res) => {
    const file = await attachments.readAttachment(req.user.id, req.valid.params.id);
    const isText = file.mimeType.startsWith('text/') || file.mimeType === 'application/json';
    res.set({
      'Content-Type': isText ? `${file.mimeType}; charset=utf-8` : file.mimeType,
      'Content-Length': String(file.buffer.length),
      // Always a download, never rendered by the browser as a page.
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    });
    res.attachment(file.name);
    await sendInChunks(res, file.buffer);
  });

  api.delete('/attachments/:id', requireAuth, validate({ params: idParams }), async (req, res) => {
    await attachments.removeAttachment(req.user.id, req.valid.params.id);
    res.status(204).end();
  });

  api.get('/storage', requireAuth, async (req, res) => {
    res.json(await attachments.storageUsage(req.user.id));
  });
}

module.exports = { register };
