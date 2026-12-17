'use strict';

/**
 * Serverless (Vercel) behaviour: Blob storage driver, cron endpoint, on-demand
 * reminders, reset-email cooldown, platform defaults and the api/ entry point.
 * The Vercel Blob SDK is replaced by an in-memory fake.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setup, teardown, registerUser, createClient, DEFAULT_PASSWORD } = require('./helpers');

process.env.STORAGE_DRIVER = 'vercel-blob';
process.env.CRON_SECRET = 'test-cron-secret-0123456789';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');

/** Minimal stand-in for @vercel/blob with the calls KeepSafe uses. */
function fakeBlob() {
  const store = new Map();
  const calls = [];
  return {
    store,
    calls,
    async put(pathname, body, options) {
      calls.push({ op: 'put', pathname, options });
      if (store.has(pathname) && !options.allowOverwrite) throw new Error('exists');
      store.set(pathname, Buffer.from(body));
      return { pathname, url: `https://store.private.blob.vercel-storage.com/${pathname}` };
    },
    async get(pathname, options) {
      calls.push({ op: 'get', pathname, options });
      const data = store.get(pathname);
      if (!data) return null;
      return { statusCode: 200, stream: new Blob([data]).stream(), blob: { contentType: 'application/octet-stream' } };
    },
    async del(target) {
      for (const p of [].concat(target)) store.delete(p);
    },
    async list({ prefix }) {
      return { blobs: [...store.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false };
    },
  };
}

let app;
let prisma;
let blob;
let outbox;

before(async () => {
  prisma = await setup();
  blob = fakeBlob();
  require('../src/lib/storage').setBlobClient(blob);
  ({ outbox } = require('../src/lib/mailer'));
  app = require('../src/app').createApp();
});
after(teardown);

const binary = (r, cb) => {
  const chunks = [];
  r.on('data', (c) => chunks.push(c));
  r.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Vercel Blob storage driver', () => {
  test('stores only ciphertext, privately, under random names', async () => {
    const { client, user } = await registerUser(app);
    const item = (await client.post('/api/items').send({ type: 'document', title: 'Degree' })).body.item;
    const up = await client.post(`/api/items/${item.id}/attachments`).attach('files', PDF, 'degree.pdf');
    assert.equal(up.status, 201, JSON.stringify(up.body));

    const put = blob.calls.find((c) => c.op === 'put');
    assert.equal(put.options.access, 'private');
    assert.equal(put.options.addRandomSuffix, false);
    assert.match(put.pathname, new RegExp(`^vault/${user.id}/[0-9a-f-]{36}\\.enc$`));
    assert.ok(!put.pathname.includes('degree'), 'original name never used');
    const stored = blob.store.get(put.pathname);
    assert.ok(!stored.includes(Buffer.from('%PDF')), 'blob holds ciphertext');

    const dl = await client.get(`/api/attachments/${up.body.attachments[0].id}/download`).buffer(true).parse(binary);
    assert.equal(dl.status, 200);
    assert.ok(dl.body.equals(PDF));

    assert.equal((await client.delete(`/api/attachments/${up.body.attachments[0].id}`)).status, 204);
    assert.ok(!blob.store.has(put.pathname));
  });

  test('a missing blob is reported as missing, and account deletion clears the user prefix', async () => {
    const { client, user } = await registerUser(app);
    const item = (await client.post('/api/items').send({ type: 'document', title: 'Two files' })).body.item;
    const up = await client
      .post(`/api/items/${item.id}/attachments`)
      .attach('files', PDF, 'a.pdf')
      .attach('files', PDF, 'b.pdf');
    const row = await prisma.attachment.findUnique({ where: { id: up.body.attachments[0].id } });
    blob.store.delete(`vault/${user.id}/${row.storageKey}.enc`);
    const missing = await client.get(`/api/attachments/${row.id}/download`);
    assert.equal(missing.status, 404);

    const prefix = `vault/${user.id}/`;
    assert.ok([...blob.store.keys()].some((k) => k.startsWith(prefix)));
    assert.equal((await client.delete('/api/settings/account').send({ password: DEFAULT_PASSWORD })).status, 204);
    assert.ok(![...blob.store.keys()].some((k) => k.startsWith(prefix)));
  });

  test('the "none" driver refuses uploads with a clear message', async () => {
    const { DRIVERS } = require('../src/lib/storage');
    await assert.rejects(DRIVERS.none.write('user12345', 'key123456', Buffer.from('x')), (err) => err.status === 503 && err.code === 'STORAGE_NOT_CONFIGURED');
  });
});

describe('cron endpoint', () => {
  test('requires the cron secret and runs every maintenance task', async () => {
    const request = require('supertest');
    assert.equal((await request(app).get('/api/cron/daily')).status, 401);
    assert.equal((await request(app).get('/api/cron/daily').set('Authorization', 'Bearer wrong-secret-value')).status, 401);
    const ok = await request(app).get('/api/cron/daily').set('Authorization', `Bearer ${process.env.CRON_SECRET}`);
    assert.equal(ok.status, 200);
    for (const name of ['due-reminders', 'expiring-items', 'purge-old-trash', 'purge-expired-sessions']) {
      assert.ok(name in ok.body.results, `${name} ran`);
    }
  });
});

describe('on-demand reminders (no background process)', () => {
  test('opening notifications delivers reminders that came due', async () => {
    const { client, user } = await registerUser(app);
    const r = (await client.post('/api/reminders').send({ title: 'Renew licence', remindAt: new Date(Date.now() + 86400000).toISOString() })).body.reminder;
    await prisma.reminder.update({ where: { id: r.id }, data: { remindAt: new Date(Date.now() - 60000) } });
    const res = await client.get('/api/notifications');
    assert.equal(res.body.unread, 1);
    assert.equal(res.body.notifications[0].message, 'Renew licence');
    const dash = await client.get('/api/dashboard');
    assert.equal(dash.body.stats.unreadNotifications, 1, 'not duplicated');
    assert.ok(await prisma.reminder.findFirst({ where: { id: r.id, userId: user.id, notifiedAt: { not: null } } }));
  });
});

describe('password reset email cooldown', () => {
  test('sends at most one reset email per account every two minutes', async () => {
    const { email } = await registerUser(app);
    const client = await createClient(app);
    const before = outbox.length;
    await client.post('/api/auth/forgot-password').send({ email });
    await client.post('/api/auth/forgot-password').send({ email });
    await client.post('/api/auth/forgot-password').send({ email });
    assert.equal(outbox.length - before, 1);
  });
});

describe('client configuration', () => {
  test('exposes upload limits and storage status', async () => {
    const res = await (await createClient(app)).get('/api/auth/config');
    assert.equal(res.body.uploadsEnabled, true);
    assert.equal(typeof res.body.maxUploadMb, 'number');
    assert.equal(typeof res.body.maxBackupMb, 'number');
  });
});

describe('platform defaults', () => {
  const readConfig = (env) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['-e', "const c=require('./src/config/env');process.stdout.write(JSON.stringify({appUrl:c.appUrl,env:c.env,storageDriver:c.storageDriver,maxUploadBytes:c.maxUploadBytes,trustProxy:c.trustProxy,serveClient:c.serveClient,cookieSecure:c.cookieSecure}))"],
        { cwd: path.resolve(__dirname, '..'), env: { PATH: process.env.PATH, ENCRYPTION_KEY: process.env.ENCRYPTION_KEY, NODE_ENV: 'test', ...env } },
      ).toString(),
    );

  test('on Vercel: production, HTTPS URL, 4 MB uploads, Blob when connected', () => {
    const withBlob = readConfig({ VERCEL: '1', NODE_ENV: '', VERCEL_PROJECT_PRODUCTION_URL: 'keepsafe-jaafar.vercel.app', BLOB_STORE_ID: 'store_123' });
    assert.equal(withBlob.appUrl, 'https://keepsafe-jaafar.vercel.app');
    assert.equal(withBlob.storageDriver, 'vercel-blob');
    assert.equal(withBlob.maxUploadBytes, 4 * 1024 * 1024);
    assert.equal(withBlob.trustProxy, 1);
    assert.equal(withBlob.serveClient, false);

    const noBlob = readConfig({ VERCEL: '1' });
    assert.equal(noBlob.storageDriver, 'none', 'never writes to the read-only filesystem');
  });

  test('elsewhere: local disk and the usual limits', () => {
    const local = readConfig({});
    assert.equal(local.storageDriver, 'local');
    assert.equal(local.maxUploadBytes, 25 * 1024 * 1024);
  });
});

describe('Vercel entry point', () => {
  test('api/index.js exports the Express app', async () => {
    const request = require('supertest');
    const handler = require('../../api/index.js');
    assert.equal(typeof handler, 'function');
    const res = await request(handler).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });
});
