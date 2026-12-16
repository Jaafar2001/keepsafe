'use strict';

/**
 * Test harness. Must be required before any application module, because the
 * configuration is read once at load time.
 *
 * Every test file gets its own temporary SQLite database and upload folder.
 * Set TEST_DATABASE_URL=postgresql://… to run the same suite against PostgreSQL.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keepsafe-test-'));

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || `file:${path.join(tmpDir, 'test.db')}`;
process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.APP_URL = 'http://localhost:5173';
process.env.SERVE_CLIENT = 'false';
process.env.MAX_UPLOAD_MB = process.env.MAX_UPLOAD_MB || '2';
process.env.STORAGE_QUOTA_MB = process.env.STORAGE_QUOTA_MB || '5';
process.env.AUTH_RATE_LIMIT_MAX = '10000'; // the rate-limit test builds its own app with a low limit

const request = require('supertest');
const { migrate } = require('../scripts/db');

let prisma;

async function setup() {
  await migrate({ url: process.env.DATABASE_URL, log: () => {} });
  prisma = require('../src/lib/prisma');
  if (process.env.TEST_DATABASE_URL) await prisma.user.deleteMany(); // shared DB: start clean
  return prisma;
}

async function teardown() {
  if (prisma) await prisma.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

/** A cookie-keeping HTTP client that sends the CSRF header automatically. */
async function createClient(app) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  const csrf = res.body.csrfToken;
  const withCsrf = (method) => (url) => agent[method](url).set('X-CSRF-Token', csrf);
  return {
    agent,
    csrf,
    get: (url) => agent.get(url),
    post: withCsrf('post'),
    patch: withCsrf('patch'),
    put: withCsrf('put'),
    delete: withCsrf('delete'),
  };
}

let counter = 0;
function uniqueEmail(prefix = 'user') {
  counter += 1;
  return `${prefix}.${process.pid}.${Date.now()}.${counter}@example.com`;
}

const DEFAULT_PASSWORD = 'CorrectHorse42battery';

async function registerUser(app, overrides = {}) {
  const client = await createClient(app);
  const body = { name: 'Test User', email: uniqueEmail(), password: DEFAULT_PASSWORD, ...overrides };
  const res = await client.post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`Registration failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { client, user: res.body.user, email: body.email, password: body.password };
}

module.exports = { setup, teardown, createClient, registerUser, uniqueEmail, DEFAULT_PASSWORD, tmpDir };
