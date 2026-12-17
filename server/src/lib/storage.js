'use strict';

/**
 * Encrypted file storage with pluggable back ends (STORAGE_DRIVER):
 *
 *   local        UPLOAD_DIR/<userId>/<uuid>.enc   (directories 0700, files 0600)
 *   vercel-blob  private Vercel Blob store, pathname vault/<userId>/<uuid>.enc
 *   none         uploads disabled with a clear error (e.g. Vercel without a Blob store)
 *
 * Whatever the back end, files are AES-256-GCM encrypted on the server BEFORE
 * they are stored, with the owner id and storage key bound as authenticated data
 * so files cannot be swapped between records undetected. The storage provider
 * only ever sees ciphertext under random names.
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const config = require('../config/env');
const logger = require('./logger');
const { AppError } = require('./errors');
const { encryptBuffer, decryptBuffer } = require('./crypto');

const SAFE_SEGMENT = /^[a-zA-Z0-9_-]{8,64}$/;
const contextFor = (userId, storageKey) => `${userId}:${storageKey}`;

function assertSafe(userId, storageKey) {
  if (!SAFE_SEGMENT.test(userId) || (storageKey !== undefined && !SAFE_SEGMENT.test(storageKey))) {
    throw new Error('Invalid storage path');
  }
}

const notFoundError = () => Object.assign(new Error('Stored file not found'), { code: 'ENOENT' });

/* ---------------- local filesystem ---------------- */

function filePath(userId, storageKey) {
  assertSafe(userId, storageKey);
  const dir = path.join(config.uploadDir, userId);
  const full = path.join(dir, `${storageKey}.enc`);
  if (!full.startsWith(path.resolve(config.uploadDir) + path.sep)) throw new Error('Invalid storage path');
  return { dir, full };
}

const localDriver = {
  async write(userId, storageKey, data) {
    const { dir, full } = filePath(userId, storageKey);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(full, data, { mode: 0o600, flag: 'wx' });
  },
  async read(userId, storageKey) {
    return fs.readFile(filePath(userId, storageKey).full);
  },
  async remove(userId, storageKey) {
    await fs.rm(filePath(userId, storageKey).full, { force: true });
  },
  async removeAll(userId) {
    assertSafe(userId);
    await fs.rm(path.join(config.uploadDir, userId), { recursive: true, force: true });
  },
};

/* ---------------- Vercel Blob (private store) ---------------- */

let blobClient = null;
const blob = () => blobClient || (blobClient = require('@vercel/blob'));
const blobPath = (userId, storageKey) => {
  assertSafe(userId, storageKey);
  return `vault/${userId}/${storageKey}.enc`;
};

const blobDriver = {
  async write(userId, storageKey, data) {
    await blob().put(blobPath(userId, storageKey), data, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: 'application/octet-stream',
    });
  },
  async read(userId, storageKey) {
    const result = await blob().get(blobPath(userId, storageKey), { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) throw notFoundError();
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  },
  async remove(userId, storageKey) {
    try {
      await blob().del(blobPath(userId, storageKey));
    } catch (err) {
      logger.warn('Could not delete a stored file', { errorName: err.name });
    }
  },
  async removeAll(userId) {
    assertSafe(userId);
    let cursor;
    do {
      const page = await blob().list({ prefix: `vault/${userId}/`, cursor, limit: 1000 });
      const targets = page.blobs.map((b) => b.pathname);
      if (targets.length) await blob().del(targets);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  },
};

/* ---------------- disabled ---------------- */

const notConfigured = () =>
  new AppError(
    503,
    "File storage isn't set up on this server yet. Connect a private Vercel Blob store to the project, then redeploy.",
    'STORAGE_NOT_CONFIGURED',
  );

const noneDriver = {
  async write() {
    throw notConfigured();
  },
  async read() {
    throw notConfigured();
  },
  async remove() {},
  async removeAll() {},
};

const DRIVERS = { local: localDriver, 'vercel-blob': blobDriver, none: noneDriver };
const driver = () => DRIVERS[config.storageDriver] || localDriver;

/* ---------------- public API ---------------- */

async function save(userId, buffer) {
  const storageKey = randomUUID();
  assertSafe(userId, storageKey);
  const { data, iv, authTag } = encryptBuffer(buffer, contextFor(userId, storageKey));
  await driver().write(userId, storageKey, data);
  return { storageKey, iv, authTag };
}

async function read(userId, { storageKey, iv, authTag }) {
  const data = await driver().read(userId, storageKey);
  return decryptBuffer(data, iv, authTag, contextFor(userId, storageKey));
}

const remove = (userId, storageKey) => driver().remove(userId, storageKey);
const removeUserFolder = (userId) => driver().removeAll(userId);

/** Tests only: replace the Vercel Blob SDK with a fake. */
function setBlobClient(client) {
  blobClient = client;
}

module.exports = { save, read, remove, removeUserFolder, filePath, setBlobClient, DRIVERS };
