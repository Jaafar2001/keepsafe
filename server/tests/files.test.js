'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, teardown, registerUser, createClient, DEFAULT_PASSWORD } = require('./helpers');

let app;
let prisma;
let alice;
let bob;
let config;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n');
const TEXT = Buffer.from('Grocery list: eggs, ñandú, 日本\n');

before(async () => {
  prisma = await setup();
  const { createApp } = require('../src/app');
  config = require('../src/config/env');
  app = createApp();
  alice = await registerUser(app, { name: 'Alice' });
  bob = await registerUser(app, { name: 'Bob' });
});
after(teardown);

async function newItem(client, title = 'Doc') {
  const res = await client.post('/api/items').send({ type: 'document', title });
  return res.body.item;
}

const diskPath = (userId, storageKey) => path.join(config.uploadDir, userId, `${storageKey}.enc`);

describe('uploads', () => {
  test('stores files encrypted on disk and downloads the original bytes', async () => {
    const item = await newItem(alice.client, 'Certificate');
    const res = await alice.client
      .post(`/api/items/${item.id}/attachments`)
      .attach('files', PDF, 'Degree certificate.pdf')
      .attach('files', PNG, 'photo.png')
      .attach('files', TEXT, 'notes ñ.txt');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.attachments.length, 3);
    const pdf = res.body.attachments.find((a) => a.mimeType === 'application/pdf');
    assert.equal(pdf.name, 'Degree certificate.pdf');
    assert.equal(pdf.size, PDF.length);
    assert.ok(res.body.attachments.some((a) => a.name === 'notes ñ.txt'), 'UTF-8 file names preserved');

    const row = await prisma.attachment.findUnique({ where: { id: pdf.id } });
    const onDisk = fs.readFileSync(diskPath(alice.user.id, row.storageKey));
    assert.ok(!onDisk.includes(Buffer.from('%PDF')), 'ciphertext on disk');
    assert.ok(!row.nameEnc.includes('Degree'), 'file name encrypted in DB');
    const mode = fs.statSync(diskPath(alice.user.id, row.storageKey)).mode & 0o777;
    assert.equal(mode, 0o600);

    const dl = await alice.client.get(`/api/attachments/${pdf.id}/download`).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(dl.status, 200);
    assert.ok(dl.body.equals(PDF));
    assert.match(dl.headers['content-disposition'], /^attachment;/);
    assert.equal(dl.headers['content-type'], 'application/pdf');
    assert.equal(dl.headers['x-content-type-options'], 'nosniff');
    assert.match(dl.headers['content-security-policy'], /sandbox/);

    const listed = await alice.client.get('/api/items?fileType=pdf');
    assert.ok(listed.body.items.some((i) => i.id === item.id));
    const noFiles = await alice.client.get('/api/items?fileType=none');
    assert.ok(!noFiles.body.items.some((i) => i.id === item.id));
  });

  test('rejects disallowed types and files whose content does not match the extension', async () => {
    const item = await newItem(alice.client);
    const cases = [
      [Buffer.from('MZ\x90\x00 fake exe'), 'setup.exe'],
      [Buffer.from('<html><script>alert(1)</script></html>'), 'page.html'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'logo.svg'],
      [Buffer.from('this is not really a png'), 'fake.png'],
      [Buffer.from('%PDF-1.4 but called jpg'), 'photo.jpg'],
      [Buffer.from([0x00, 0x01, 0x02, 0xff]), 'binary.txt'],
    ];
    for (const [buffer, name] of cases) {
      const res = await alice.client.post(`/api/items/${item.id}/attachments`).attach('files', buffer, name);
      assert.equal(res.status, 415, `${name} should be rejected`);
    }
    // All-or-nothing: one bad file rejects the whole batch.
    const mixed = await alice.client
      .post(`/api/items/${item.id}/attachments`)
      .attach('files', PDF, 'ok.pdf')
      .attach('files', Buffer.from('nope'), 'bad.exe');
    assert.equal(mixed.status, 415);
    assert.equal(await prisma.attachment.count({ where: { itemId: item.id } }), 0);
  });

  test('sanitises path components in file names', async () => {
    const item = await newItem(alice.client);
    const res = await alice.client
      .post(`/api/items/${item.id}/attachments`)
      .attach('files', TEXT, { filename: '../../etc/passwd.txt', contentType: 'text/plain' });
    assert.equal(res.status, 201);
    assert.equal(res.body.attachments[0].name, 'passwd.txt');
  });

  test('enforces the per-file size limit', async () => {
    const item = await newItem(alice.client);
    const big = Buffer.concat([PDF, Buffer.alloc(config.maxUploadBytes + 10, 32)]);
    const res = await alice.client.post(`/api/items/${item.id}/attachments`).attach('files', big, 'big.pdf');
    assert.equal(res.status, 413);
    assert.equal(res.body.error.code, 'FILE_TOO_LARGE');
  });

  test('enforces the storage quota', async () => {
    const carol = await registerUser(app, { name: 'Carol' });
    const item = await newItem(carol.client);
    const chunk = Buffer.concat([PDF, Buffer.alloc(config.maxUploadBytes - PDF.length - 1024, 32)]);
    let status = 201;
    let uploads = 0;
    while (status === 201 && uploads < 10) {
      status = (await carol.client.post(`/api/items/${item.id}/attachments`).attach('files', chunk, `f${uploads}.pdf`)).status;
      uploads += 1;
    }
    assert.equal(status, 413);
    const usage = (await carol.client.get('/api/storage')).body;
    assert.ok(usage.used <= usage.quota);
    assert.equal(usage.quota, config.storageQuotaBytes);
  });
});

describe('file access control and integrity', () => {
  test("other users cannot download, delete or upload to someone's files", async () => {
    const item = await newItem(alice.client);
    const up = await alice.client.post(`/api/items/${item.id}/attachments`).attach('files', PDF, 'private.pdf');
    const id = up.body.attachments[0].id;
    assert.equal((await bob.client.get(`/api/attachments/${id}/download`)).status, 404);
    assert.equal((await bob.client.delete(`/api/attachments/${id}`)).status, 404);
    assert.equal((await bob.client.post(`/api/items/${item.id}/attachments`).attach('files', PDF, 'x.pdf')).status, 404);
    const anon = await createClient(app);
    assert.equal((await anon.get(`/api/attachments/${id}/download`)).status, 401);
  });

  test('detects tampered files', async () => {
    const item = await newItem(alice.client);
    const up = await alice.client.post(`/api/items/${item.id}/attachments`).attach('files', PDF, 'tamper.pdf');
    const row = await prisma.attachment.findUnique({ where: { id: up.body.attachments[0].id } });
    const file = diskPath(alice.user.id, row.storageKey);
    const bytes = fs.readFileSync(file);
    bytes[5] ^= 0xff;
    fs.writeFileSync(file, bytes);
    const res = await alice.client.get(`/api/attachments/${row.id}/download`);
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, 'INTEGRITY_ERROR');
  });

  test('deleting an attachment or permanently deleting an item removes files from disk', async () => {
    const item = await newItem(alice.client);
    const up = await alice.client
      .post(`/api/items/${item.id}/attachments`)
      .attach('files', PDF, 'a.pdf')
      .attach('files', PNG, 'b.png');
    const rows = await prisma.attachment.findMany({ where: { itemId: item.id } });
    const [first, second] = rows.map((r) => diskPath(alice.user.id, r.storageKey));
    assert.ok(fs.existsSync(first) && fs.existsSync(second));

    assert.equal((await alice.client.delete(`/api/attachments/${up.body.attachments[0].id}`)).status, 204);
    const remaining = await prisma.attachment.findMany({ where: { itemId: item.id } });
    assert.equal(remaining.length, 1);

    await alice.client.delete(`/api/items/${item.id}`);
    await alice.client.delete(`/api/items/${item.id}/permanent`);
    assert.ok(!fs.existsSync(first) && !fs.existsSync(second));
    assert.equal(await prisma.attachment.count({ where: { itemId: item.id } }), 0);
  });
});

describe('encrypted backup and restore', () => {
  const binaryParser = (r, cb) => {
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  };

  test('exports an encrypted backup and restores it into another account', async () => {
    const dave = await registerUser(app, { name: 'Dave' });
    const cat = (await dave.client.post('/api/categories').send({ name: 'Vehicle', color: '#123456', icon: 'car' })).body.category;
    const item = (
      await dave.client.post('/api/items').send({
        type: 'document',
        title: 'Car papers',
        description: 'VIN 1HGCM82633A004352',
        categoryId: cat.id,
        tags: ['car'],
        expiresAt: '2031-01-01',
      })
    ).body.item;
    await dave.client.post(`/api/items/${item.id}/attachments`).attach('files', PDF, 'registration.pdf');
    await prisma.reminder.create({
      data: { userId: dave.user.id, itemId: item.id, title: 'Renew registration', remindAt: new Date('2030-12-01') },
    });

    const wrongPw = await dave.client.post('/api/backup/export').send({ password: 'WrongPassword1', passphrase: 'a very long passphrase' });
    assert.equal(wrongPw.status, 400);
    const shortPass = await dave.client.post('/api/backup/export').send({ password: DEFAULT_PASSWORD, passphrase: 'short' });
    assert.equal(shortPass.status, 400);

    const exp = await dave.client
      .post('/api/backup/export')
      .send({ password: DEFAULT_PASSWORD, passphrase: 'a very long passphrase' })
      .buffer(true)
      .parse(binaryParser);
    assert.equal(exp.status, 200);
    assert.match(exp.headers['content-disposition'], /keepsafe-backup-\d{4}-\d{2}-\d{2}\.ksbackup/);
    assert.ok(exp.body.subarray(0, 5).equals(Buffer.from('KSBK1')));
    assert.ok(!exp.body.includes(Buffer.from('Car papers')), 'backup is encrypted');

    const erin = await registerUser(app, { name: 'Erin' });
    const bad = await erin.client
      .post('/api/backup/import')
      .field('passphrase', 'the wrong passphrase')
      .attach('file', exp.body, 'backup.ksbackup');
    assert.equal(bad.status, 400);

    const imp = await erin.client
      .post('/api/backup/import')
      .field('passphrase', 'a very long passphrase')
      .attach('file', exp.body, 'backup.ksbackup');
    assert.equal(imp.status, 200, JSON.stringify(imp.body));
    assert.deepEqual(imp.body.summary, { categories: 1, items: 1, skipped: 0, attachments: 1, reminders: 1 });

    const restored = (await erin.client.get('/api/items?q=car')).body.items[0];
    assert.equal(restored.description, 'VIN 1HGCM82633A004352');
    assert.equal(restored.category.name, 'Vehicle');
    assert.deepEqual(restored.tags, ['car']);
    const dl = await erin.client
      .get(`/api/attachments/${restored.attachments[0].id}/download`)
      .buffer(true)
      .parse(binaryParser);
    assert.ok(dl.body.equals(PDF));

    const again = await erin.client
      .post('/api/backup/import')
      .field('passphrase', 'a very long passphrase')
      .attach('file', exp.body, 'backup.ksbackup');
    assert.equal(again.body.summary.items, 0);
    assert.equal(again.body.summary.skipped, 1);
  });
});

describe('settings', () => {
  test('updates profile and preferences', async () => {
    const res = await alice.client.patch('/api/settings/profile').send({ name: 'Alice Smith' });
    assert.equal(res.body.user.name, 'Alice Smith');
    const prefs = await alice.client.patch('/api/settings/preferences').send({ theme: 'dark', expiryNoticeDays: 14 });
    assert.equal(prefs.body.user.theme, 'dark');
    assert.equal(prefs.body.user.expiryNoticeDays, 14);
    const bad = await alice.client.patch('/api/settings/preferences').send({ theme: 'neon' });
    assert.equal(bad.status, 400);
  });

  test('changing the password signs out other sessions only', async () => {
    const frank = await registerUser(app, { name: 'Frank' });
    const other = await createClient(app);
    await other.post('/api/auth/login').send({ email: frank.email, password: DEFAULT_PASSWORD });
    const sessions = (await frank.client.get('/api/settings/sessions')).body.sessions;
    assert.equal(sessions.length, 2);
    assert.equal(sessions.filter((s) => s.current).length, 1);

    const wrong = await frank.client.post('/api/settings/password').send({ currentPassword: 'nope', newPassword: 'NewPassword123' });
    assert.equal(wrong.status, 400);
    const res = await frank.client
      .post('/api/settings/password')
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'NewPassword123' });
    assert.equal(res.status, 200);
    assert.equal((await frank.client.get('/api/auth/me')).status, 200);
    assert.equal((await other.get('/api/auth/me')).status, 401);
  });

  test('revokes a single session', async () => {
    const gina = await registerUser(app, { name: 'Gina' });
    const other = await createClient(app);
    await other.post('/api/auth/login').send({ email: gina.email, password: DEFAULT_PASSWORD });
    const target = (await gina.client.get('/api/settings/sessions')).body.sessions.find((s) => !s.current);
    assert.equal((await gina.client.delete(`/api/settings/sessions/${target.id}`)).status, 204);
    assert.equal((await other.get('/api/auth/me')).status, 401);
    assert.equal((await bob.client.delete(`/api/settings/sessions/${target.id}`)).status, 404);
  });

  test('deleting the account removes all data and files', async () => {
    const hank = await registerUser(app, { name: 'Hank' });
    const item = await newItem(hank.client);
    await hank.client.post(`/api/items/${item.id}/attachments`).attach('files', PDF, 'x.pdf');
    const folder = path.join(config.uploadDir, hank.user.id);
    assert.ok(fs.existsSync(folder));

    assert.equal((await hank.client.delete('/api/settings/account').send({ password: 'wrong' })).status, 400);
    assert.equal((await hank.client.delete('/api/settings/account').send({ password: DEFAULT_PASSWORD })).status, 204);
    assert.equal(await prisma.user.count({ where: { id: hank.user.id } }), 0);
    assert.equal(await prisma.item.count({ where: { userId: hank.user.id } }), 0);
    assert.equal(await prisma.session.count({ where: { userId: hank.user.id } }), 0);
    assert.ok(!fs.existsSync(folder));
    assert.equal((await hank.client.get('/api/auth/me')).status, 401);
  });
});
