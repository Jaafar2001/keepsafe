'use strict';

/**
 * Encrypted file storage on the local filesystem.
 *
 * Layout: UPLOAD_DIR/<userId>/<uuid>.enc  (directories 0700, files 0600)
 * File names on disk are random – the original name is stored encrypted in the DB.
 * Each file is AES-256-GCM encrypted with the owner id and storage key bound as
 * authenticated data, so files cannot be swapped between records undetected.
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const config = require('../config/env');
const { encryptBuffer, decryptBuffer } = require('./crypto');

const SAFE_SEGMENT = /^[a-zA-Z0-9_-]{8,64}$/;

function filePath(userId, storageKey) {
  if (!SAFE_SEGMENT.test(userId) || !SAFE_SEGMENT.test(storageKey)) throw new Error('Invalid storage path');
  const dir = path.join(config.uploadDir, userId);
  const full = path.join(dir, `${storageKey}.enc`);
  if (!full.startsWith(path.resolve(config.uploadDir) + path.sep)) throw new Error('Invalid storage path');
  return { dir, full };
}

const contextFor = (userId, storageKey) => `${userId}:${storageKey}`;

async function save(userId, buffer) {
  const storageKey = randomUUID();
  const { dir, full } = filePath(userId, storageKey);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const { data, iv, authTag } = encryptBuffer(buffer, contextFor(userId, storageKey));
  await fs.writeFile(full, data, { mode: 0o600, flag: 'wx' });
  return { storageKey, iv, authTag };
}

async function read(userId, { storageKey, iv, authTag }) {
  const { full } = filePath(userId, storageKey);
  const data = await fs.readFile(full);
  return decryptBuffer(data, iv, authTag, contextFor(userId, storageKey));
}

async function remove(userId, storageKey) {
  const { full } = filePath(userId, storageKey);
  await fs.rm(full, { force: true });
}

async function removeUserFolder(userId) {
  if (!SAFE_SEGMENT.test(userId)) return;
  await fs.rm(path.join(config.uploadDir, userId), { recursive: true, force: true });
}

module.exports = { save, read, remove, removeUserFolder, filePath };
