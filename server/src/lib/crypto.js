'use strict';

/**
 * Cryptography helpers.
 *
 * A single 256-bit master key (ENCRYPTION_KEY) is expanded with HKDF into
 * independent sub-keys, so a key used for one purpose is never reused for another:
 *   - fields : AES-256-GCM for encrypted database columns
 *   - files  : AES-256-GCM for uploaded files on disk
 *   - hmac   : HMAC-SHA256 for short-lived signed tokens (2FA login challenge)
 */

const crypto = require('node:crypto');
const config = require('../config/env');

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const FIELD_PREFIX = 'v1';

const derive = (info) => Buffer.from(crypto.hkdfSync('sha256', config.encryptionKey, Buffer.alloc(0), info, 32));
const KEYS = Object.freeze({
  fields: derive('keepsafe:fields:v1'),
  files: derive('keepsafe:files:v1'),
  hmac: derive('keepsafe:hmac:v1'),
});

const b64u = (buf) => buf.toString('base64url');
const fromB64u = (str) => Buffer.from(str, 'base64url');

/**
 * Encrypt a string for storage in the database.
 * `context` (e.g. the owner's user id) is bound as additional authenticated data,
 * so a ciphertext copied into another user's row will fail to decrypt.
 */
function encryptField(plaintext, context = '') {
  if (plaintext === null || plaintext === undefined || plaintext === '') return null;
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, KEYS.fields, iv);
  cipher.setAAD(Buffer.from(String(context)));
  const data = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return [FIELD_PREFIX, b64u(iv), b64u(cipher.getAuthTag()), b64u(data)].join(':');
}

function decryptField(payload, context = '') {
  if (!payload) return null;
  const [version, iv, tag, data] = String(payload).split(':');
  if (version !== FIELD_PREFIX || !iv || !tag || data === undefined) throw new Error('Malformed encrypted field');
  const decipher = crypto.createDecipheriv(ALGO, KEYS.fields, fromB64u(iv));
  decipher.setAAD(Buffer.from(String(context)));
  decipher.setAuthTag(fromB64u(tag));
  return Buffer.concat([decipher.update(fromB64u(data)), decipher.final()]).toString('utf8');
}

/** Encrypt a file buffer. Returns ciphertext plus the IV and auth tag to store alongside it. */
function encryptBuffer(buffer, context = '') {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, KEYS.files, iv);
  cipher.setAAD(Buffer.from(String(context)));
  const data = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return { data, iv: b64u(iv), authTag: b64u(cipher.getAuthTag()) };
}

function decryptBuffer(data, iv, authTag, context = '') {
  const decipher = crypto.createDecipheriv(ALGO, KEYS.files, fromB64u(iv));
  decipher.setAAD(Buffer.from(String(context)));
  decipher.setAuthTag(fromB64u(authTag));
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/* ---------- passphrase-based encryption (backups) ---------- */

const BACKUP_MAGIC = Buffer.from('KSBK1');
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const scryptAsync = (passphrase, salt) =>
  new Promise((resolve, reject) => {
    crypto.scrypt(String(passphrase).normalize('NFKC'), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });

async function encryptWithPassphrase(buffer, passphrase) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(passphrase, salt);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  cipher.setAAD(BACKUP_MAGIC);
  const data = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([BACKUP_MAGIC, salt, iv, cipher.getAuthTag(), data]);
}

async function decryptWithPassphrase(blob, passphrase) {
  const minLength = BACKUP_MAGIC.length + 16 + IV_BYTES + 16;
  if (!Buffer.isBuffer(blob) || blob.length < minLength || !blob.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) {
    throw new Error('Not a KeepSafe backup file');
  }
  let offset = BACKUP_MAGIC.length;
  const salt = blob.subarray(offset, (offset += 16));
  const iv = blob.subarray(offset, (offset += IV_BYTES));
  const tag = blob.subarray(offset, (offset += 16));
  const data = blob.subarray(offset);
  const key = await scryptAsync(passphrase, salt);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAAD(BACKUP_MAGIC);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/* ---------- tokens & hashing ---------- */

const randomToken = (bytes = 32) => b64u(crypto.randomBytes(bytes));
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const hmac = (value) => crypto.createHmac('sha256', KEYS.hmac).update(String(value)).digest('base64url');

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Create a tamper-proof, expiring token: base64url(json).signature */
function signToken(payload, ttlMs) {
  const body = b64u(Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlMs })));
  return `${body}.${hmac(body)}`;
}

function verifyToken(token) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig || !safeEqual(sig, hmac(body))) return null;
  try {
    const payload = JSON.parse(fromB64u(body).toString('utf8'));
    return typeof payload.exp === 'number' && payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

module.exports = {
  encryptField,
  decryptField,
  encryptBuffer,
  decryptBuffer,
  encryptWithPassphrase,
  decryptWithPassphrase,
  randomToken,
  sha256,
  hmac,
  safeEqual,
  signToken,
  verifyToken,
};
