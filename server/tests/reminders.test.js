'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, registerUser } = require('./helpers');

let app;
let prisma;
let alice;
let bob;
let reminders;
let outbox;

const DAY = 86400000;
const inDays = (d) => new Date(Date.now() + d * DAY).toISOString();

before(async () => {
  prisma = await setup();
  const { createApp } = require('../src/app');
  reminders = require('../src/modules/reminders/reminders.service');
  ({ outbox } = require('../src/lib/mailer'));
  app = createApp();
  alice = await registerUser(app, { name: 'Alice' });
  bob = await registerUser(app, { name: 'Bob' });
});
after(teardown);

const newItem = async (client, body) => (await client.post('/api/items').send({ type: 'document', title: 'Doc', ...body })).body.item;

describe('reminder API', () => {
  test('creates, lists by status, edits, completes and deletes reminders', async () => {
    const item = await newItem(alice.client, { title: 'Passport' });
    const create = await alice.client.post('/api/reminders').send({ title: 'Renew passport', remindAt: inDays(3), itemId: item.id, note: 'Book appointment' });
    assert.equal(create.status, 201);
    assert.equal(create.body.reminder.item.title, 'Passport');
    assert.equal(create.body.reminder.repeat, 'none');
    const id = create.body.reminder.id;

    await alice.client.post('/api/reminders').send({ title: 'Overdue thing', remindAt: inDays(-2) });

    const upcoming = (await alice.client.get('/api/reminders?status=upcoming')).body.reminders;
    assert.deepEqual(upcoming.map((r) => r.title), ['Renew passport']);
    const overdue = (await alice.client.get('/api/reminders?status=overdue')).body.reminders;
    assert.deepEqual(overdue.map((r) => r.title), ['Overdue thing']);
    const forItem = (await alice.client.get(`/api/reminders?itemId=${item.id}`)).body.reminders;
    assert.equal(forItem.length, 1);

    const edited = await alice.client.patch(`/api/reminders/${id}`).send({ title: 'Renew passport now', note: '' });
    assert.equal(edited.body.reminder.title, 'Renew passport now');
    assert.equal(edited.body.reminder.note, null);

    const done = await alice.client.post(`/api/reminders/${id}/done`);
    assert.equal(done.body.reminder.isDone, true);
    const doneList = (await alice.client.get('/api/reminders?status=done')).body.reminders;
    assert.ok(doneList.some((r) => r.id === id));
    const reopened = await alice.client.post(`/api/reminders/${id}/reopen`);
    assert.equal(reopened.body.reminder.isDone, false);

    assert.equal((await alice.client.delete(`/api/reminders/${id}`)).status, 204);
    assert.equal((await alice.client.delete(`/api/reminders/${id}`)).status, 404);
  });

  test('completing a repeating reminder rolls it forward', async () => {
    const remindAt = new Date(Date.now() - DAY);
    const res = await alice.client.post('/api/reminders').send({ title: 'Water plants', remindAt: remindAt.toISOString(), repeat: 'weekly' });
    const done = await alice.client.post(`/api/reminders/${res.body.reminder.id}/done`);
    assert.equal(done.body.reminder.isDone, false);
    const next = new Date(done.body.reminder.remindAt);
    assert.equal(next.getTime(), remindAt.getTime() + 7 * DAY);
  });

  test('validates input and keeps reminders private', async () => {
    assert.equal((await alice.client.post('/api/reminders').send({ title: '', remindAt: inDays(1) })).status, 400);
    assert.equal((await alice.client.post('/api/reminders').send({ title: 'x', remindAt: 'not a date' })).status, 400);
    assert.equal((await alice.client.post('/api/reminders').send({ title: 'x', remindAt: inDays(1), repeat: 'hourly' })).status, 400);

    const bobItem = await newItem(bob.client, { title: 'Bob doc' });
    const linkOther = await alice.client.post('/api/reminders').send({ title: 'x', remindAt: inDays(1), itemId: bobItem.id });
    assert.equal(linkOther.status, 400);

    const mine = (await alice.client.post('/api/reminders').send({ title: 'Private', remindAt: inDays(1) })).body.reminder;
    assert.equal((await bob.client.patch(`/api/reminders/${mine.id}`).send({ title: 'pwned' })).status, 404);
    assert.equal((await bob.client.post(`/api/reminders/${mine.id}/done`)).status, 404);
    assert.equal((await bob.client.delete(`/api/reminders/${mine.id}`)).status, 404);
    const bobList = (await bob.client.get('/api/reminders')).body.reminders;
    assert.ok(!bobList.some((r) => r.id === mine.id));
  });
});

describe('next occurrence', () => {
  const { nextOccurrence } = require('../src/modules/reminders/reminders.service');
  test('handles each repeat and clamps month ends', () => {
    const base = new Date('2026-01-31T09:00:00Z');
    const after = new Date('2026-02-01T00:00:00Z');
    assert.equal(nextOccurrence(base, 'daily', after).toISOString(), '2026-02-01T09:00:00.000Z');
    assert.equal(nextOccurrence(base, 'weekly', after).toISOString(), '2026-02-07T09:00:00.000Z');
    assert.equal(nextOccurrence(base, 'monthly', after).toISOString(), '2026-02-28T09:00:00.000Z');
    assert.equal(nextOccurrence(base, 'yearly', after).toISOString(), '2027-01-31T09:00:00.000Z');
    assert.equal(nextOccurrence(new Date('2024-02-29T00:00:00Z'), 'yearly', new Date('2024-03-01')).toISOString(), '2025-02-28T00:00:00.000Z');
    assert.equal(nextOccurrence(base, 'none', after).toISOString(), base.toISOString());
  });
});

describe('scheduled notifications', () => {
  test('notifies due reminders once, by email and in-app', async () => {
    const carol = await registerUser(app, { name: 'Carol' });
    const item = await newItem(carol.client, { title: 'Car insurance' });
    const r = (await carol.client.post('/api/reminders').send({ title: 'Pay insurance', remindAt: inDays(1), itemId: item.id })).body.reminder;
    await prisma.reminder.update({ where: { id: r.id }, data: { remindAt: new Date(Date.now() - 60000) } });

    const mailsBefore = outbox.length;
    await reminders.processDueReminders();
    const list = (await carol.client.get('/api/notifications')).body;
    const n = list.notifications.find((x) => x.type === 'reminder');
    assert.ok(n, 'reminder notification created');
    assert.equal(n.message, 'Pay insurance — Car insurance');
    assert.equal(n.itemId, item.id);
    assert.equal(list.unread, 1);
    assert.ok(outbox.slice(mailsBefore).some((m) => m.to === carol.email.toLowerCase() && m.subject.includes('Pay insurance')));

    await reminders.processDueReminders();
    assert.equal((await carol.client.get('/api/notifications')).body.notifications.filter((x) => x.type === 'reminder').length, 1);
    const stored = await prisma.reminder.findUnique({ where: { id: r.id } });
    assert.ok(stored.notifiedAt);
  });

  test('repeating reminders roll forward after notifying', async () => {
    const dan = await registerUser(app, { name: 'Dan' });
    const r = (await dan.client.post('/api/reminders').send({ title: 'Birthday', remindAt: inDays(1), repeat: 'yearly' })).body.reminder;
    const due = new Date(Date.now() - 60000);
    await prisma.reminder.update({ where: { id: r.id }, data: { remindAt: due } });
    await reminders.processDueReminders();
    const stored = await prisma.reminder.findUnique({ where: { id: r.id } });
    assert.equal(stored.notifiedAt, null);
    assert.equal(new Date(stored.remindAt).getUTCFullYear(), due.getUTCFullYear() + 1);
  });

  test('warns about expiring and expired items within the notice window', async () => {
    const erin = await registerUser(app, { name: 'Erin' });
    await erin.client.patch('/api/settings/preferences').send({ expiryNoticeDays: 30, emailNotifications: false });
    await newItem(erin.client, { title: 'Passport', expiresAt: inDays(10) });
    await newItem(erin.client, { title: 'Licence', expiresAt: inDays(-3) });
    await newItem(erin.client, { title: 'Far away', expiresAt: inDays(60) });
    const archived = await newItem(erin.client, { title: 'Archived ID', expiresAt: inDays(5) });
    await erin.client.post(`/api/items/${archived.id}/archive`);

    const mailsBefore = outbox.length;
    await reminders.processExpiringItems();
    await reminders.processExpiringItems(); // idempotent
    const { notifications } = (await erin.client.get('/api/notifications')).body;
    const messages = notifications.map((n) => `${n.title}: ${n.message}`).sort();
    assert.equal(messages.length, 2);
    assert.match(messages[0], /^Expiring soon: "Passport" expires in 10 days/);
    assert.match(messages[1], /^Item expired: "Licence" expired on/);
    assert.equal(outbox.filter((m) => m.to === erin.email.toLowerCase()).length, 0, 'email preference respected');
    assert.equal(outbox.length, mailsBefore);
  });

  test('notification read state', async () => {
    const fay = await registerUser(app, { name: 'Fay' });
    await newItem(fay.client, { title: 'A', expiresAt: inDays(2) });
    await newItem(fay.client, { title: 'B', expiresAt: inDays(3) });
    await reminders.processExpiringItems();
    let list = (await fay.client.get('/api/notifications')).body;
    assert.equal(list.unread, 2);
    assert.equal((await bob.client.post(`/api/notifications/${list.notifications[0].id}/read`)).status, 404);
    await fay.client.post(`/api/notifications/${list.notifications[0].id}/read`);
    assert.equal((await fay.client.get('/api/notifications')).body.unread, 1);
    await fay.client.post('/api/notifications/read-all');
    list = (await fay.client.get('/api/notifications')).body;
    assert.equal(list.unread, 0);
    await fay.client.delete('/api/notifications');
    assert.equal((await fay.client.get('/api/notifications')).body.notifications.length, 0);
  });

  test('the scheduler runs every task without failing', async () => {
    const scheduler = require('../src/jobs/scheduler');
    const results = await scheduler.runOnce();
    for (const t of scheduler.tasks) assert.ok(t.name in results, `${t.name} ran`);
  });
});

describe('dashboard', () => {
  test('summarises the vault', async () => {
    const gus = await registerUser(app, { name: 'Gus' });
    await newItem(gus.client, { title: 'Expiring', expiresAt: inDays(5), isFavorite: true });
    await newItem(gus.client, { type: 'note', title: 'Note' });
    const archived = await newItem(gus.client, { title: 'Archived' });
    await gus.client.post(`/api/items/${archived.id}/archive`);
    const trashed = await newItem(gus.client, { title: 'Trashed' });
    await gus.client.delete(`/api/items/${trashed.id}`);
    await gus.client.post('/api/reminders').send({ title: 'Soon', remindAt: inDays(1) });
    await gus.client.post('/api/reminders').send({ title: 'Late', remindAt: inDays(-1) });

    const d = (await gus.client.get('/api/dashboard')).body;
    assert.equal(d.stats.total, 2);
    assert.equal(d.stats.favorites, 1);
    assert.equal(d.stats.archived, 1);
    assert.equal(d.stats.trashed, 1);
    assert.equal(d.stats.overdueReminders, 1);
    assert.deepEqual(d.stats.byType, { document: 1, note: 1 });
    assert.equal(d.recent.length, 2);
    assert.equal(d.favorites[0].title, 'Expiring');
    assert.equal(d.expiringSoon[0].title, 'Expiring');
    assert.deepEqual(d.upcomingReminders.map((r) => r.title), ['Soon']);
    assert.equal(d.storage.used, 0);
  });
});

describe('idle sessions and background polling', () => {
  test('background requests do not keep a session alive', async () => {
    const hal = await registerUser(app, { name: 'Hal' });
    const stale = new Date(Date.now() - 10 * 60 * 1000);
    await prisma.session.updateMany({ where: { userId: hal.user.id }, data: { lastActiveAt: stale } });
    await hal.client.get('/api/notifications').set('X-Background-Request', '1');
    let s = await prisma.session.findFirst({ where: { userId: hal.user.id } });
    assert.equal(s.lastActiveAt.getTime(), stale.getTime());
    await hal.client.get('/api/notifications');
    s = await prisma.session.findFirst({ where: { userId: hal.user.id } });
    assert.ok(s.lastActiveAt.getTime() > stale.getTime());
  });
});
