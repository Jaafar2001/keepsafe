'use strict';

const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const config = require('../../config/env');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const { badRequest } = require('../../lib/errors');
const { verifyPassword } = require('../auth/auth.service');
const backup = require('./backup.service');
const { sendInChunks } = require('../../lib/send');

const passphrase = z
  .string({ error: 'Passphrase is required' })
  .min(12, 'Use a passphrase of at least 12 characters')
  .max(256, 'Passphrase is too long');

const exportBody = z.object({ password: z.string().min(1, 'Password is required').max(128), passphrase });
const importBody = z.object({ passphrase });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxBackupBytes, files: 1, fields: 5 } });

function register(api, limiters) {
  const router = express.Router();

  // Re-authenticate before handing out a full copy of the vault.
  router.post('/export', limiters.auth, validate({ body: exportBody }), async (req, res) => {
    if (!(await verifyPassword(req.user.id, req.valid.body.password))) throw badRequest('Incorrect password.');
    const file = await backup.exportBackup(req.user.id, req.valid.body.passphrase);
    const date = new Date().toISOString().slice(0, 10);
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(file.length) });
    res.attachment(`keepsafe-backup-${date}.ksbackup`);
    await sendInChunks(res, file);
  });

  router.post('/import', limiters.auth, upload.single('file'), validate({ body: importBody }), async (req, res) => {
    if (!req.file) throw badRequest('Choose a backup file to import.');
    const summary = await backup.importBackup(req.user.id, req.file.buffer, req.valid.body.passphrase);
    res.json({ summary });
  });

  api.use('/backup', requireAuth, router);
}

module.exports = { register };
