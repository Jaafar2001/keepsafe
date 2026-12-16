'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, registerUser } = require('./helpers');

let app;
let prisma;
let alice;
let bob;

before(async () => {
  prisma = await setup();
  const { createApp } = require('../src/app');
  app = createApp();
  alice = await registerUser(app, { name: 'Alice' });
  bob = await registerUser(app, { name: 'Bob' });
});
after(teardown);

const createItem = async (client, body) => {
  const res = await client.post('/api/items').send(body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.item;
};

describe('item CRUD', () => {
  test('creates an item with tags and category, encrypting sensitive fields at rest', async () => {
    const cats = (await alice.client.get('/api/categories')).body.categories;
    const identification = cats.find((c) => c.name === 'Identification');
    const item = await createItem(alice.client, {
      type: 'document',
      title: 'Passport',
      description: 'Passport number X9876543, issued in Lagos',
      storageLocation: 'Top drawer, blue folder',
      categoryId: identification.id,
      tags: ['ID', 'travel', 'travel'],
      expiresAt: '2030-05-01',
    });
    assert.equal(item.title, 'Passport');
    assert.equal(item.description, 'Passport number X9876543, issued in Lagos');
    assert.deepEqual(item.tags, ['id', 'travel']);
    assert.equal(item.category.name, 'Identification');
    assert.equal(item.isFavorite, false);
    assert.ok(item.createdAt && item.updatedAt);

    const row = await prisma.item.findUnique({ where: { id: item.id } });
    assert.ok(row.descriptionEnc.startsWith('v1:'));
    assert.ok(!row.descriptionEnc.includes('X9876543'));
    assert.ok(!row.locationEnc.includes('drawer'));
  });

  test('validates input per item type and rejects unsafe URLs', async () => {
    const noUrl = await alice.client.post('/api/items').send({ type: 'link', title: 'Bank' });
    assert.equal(noUrl.status, 400);
    assert.equal(noUrl.body.error.details[0].field, 'url');

    const js = await alice.client.post('/api/items').send({ type: 'link', title: 'x', url: 'javascript:alert(1)' });
    assert.equal(js.status, 400);

    const noDate = await alice.client.post('/api/items').send({ type: 'date', title: 'Birthday' });
    assert.equal(noDate.status, 400);

    const badType = await alice.client.post('/api/items').send({ type: 'virus', title: 'x' });
    assert.equal(badType.status, 400);

    const longTitle = await alice.client.post('/api/items').send({ type: 'note', title: 'x'.repeat(201) });
    assert.equal(longTitle.status, 400);

    const badTag = await alice.client.post('/api/items').send({ type: 'note', title: 'x', tags: ['<script>'] });
    assert.equal(badTag.status, 400);
  });

  test('updates fields, replaces tags and clears optional values', async () => {
    const item = await createItem(alice.client, {
      type: 'note',
      title: 'Wi-Fi',
      content: 'network: home / pass: hunter2',
      tags: ['home', 'network'],
    });
    const res = await alice.client
      .patch(`/api/items/${item.id}`)
      .send({ title: 'Home Wi-Fi', tags: ['router'], content: '', description: 'Router in hallway' });
    assert.equal(res.status, 200);
    assert.equal(res.body.item.title, 'Home Wi-Fi');
    assert.deepEqual(res.body.item.tags, ['router']);
    assert.equal(res.body.item.content, null);
    assert.equal(res.body.item.description, 'Router in hallway');
    assert.ok(new Date(res.body.item.updatedAt) >= new Date(item.updatedAt));
  });

  test("cannot use another user's category", async () => {
    const bobCats = (await bob.client.get('/api/categories')).body.categories;
    const res = await alice.client
      .post('/api/items')
      .send({ type: 'note', title: 'x', categoryId: bobCats[0].id });
    assert.equal(res.status, 400);
  });
});

describe('access control', () => {
  test("users can never read or change each other's items", async () => {
    const secret = await createItem(alice.client, { type: 'note', title: 'Alice secret', content: 'top secret' });
    const id = secret.id;

    assert.equal((await bob.client.get(`/api/items/${id}`)).status, 404);
    assert.equal((await bob.client.patch(`/api/items/${id}`).send({ title: 'pwned' })).status, 404);
    assert.equal((await bob.client.delete(`/api/items/${id}`)).status, 404);
    assert.equal((await bob.client.post(`/api/items/${id}/favorite`).send({})).status, 404);
    assert.equal((await bob.client.post(`/api/items/${id}/archive`)).status, 404);
    assert.equal((await bob.client.delete(`/api/items/${id}/permanent`)).status, 404);

    const bobList = await bob.client.get('/api/items?q=secret');
    assert.equal(bobList.body.items.length, 0);
    const unchanged = await alice.client.get(`/api/items/${id}`);
    assert.equal(unchanged.body.item.title, 'Alice secret');
  });

  test('rejects unauthenticated access', async () => {
    const request = require('supertest');
    assert.equal((await request(app).get('/api/items')).status, 401);
    assert.equal((await request(app).get('/api/categories')).status, 401);
  });
});

describe('favourites, archive and trash', () => {
  test('moves items between active, archived and trash views', async () => {
    const item = await createItem(alice.client, { type: 'note', title: 'Lifecycle test' });

    const fav = await alice.client.post(`/api/items/${item.id}/favorite`).send({});
    assert.equal(fav.body.item.isFavorite, true);
    const favs = await alice.client.get('/api/items?favorite=true');
    assert.ok(favs.body.items.some((i) => i.id === item.id));
    const unfav = await alice.client.post(`/api/items/${item.id}/favorite`).send({ isFavorite: false });
    assert.equal(unfav.body.item.isFavorite, false);

    await alice.client.post(`/api/items/${item.id}/archive`);
    const active = await alice.client.get('/api/items');
    assert.ok(!active.body.items.some((i) => i.id === item.id));
    const archived = await alice.client.get('/api/items?view=archived');
    assert.ok(archived.body.items.some((i) => i.id === item.id));
    await alice.client.post(`/api/items/${item.id}/unarchive`);

    const premature = await alice.client.delete(`/api/items/${item.id}/permanent`);
    assert.equal(premature.status, 400);

    await alice.client.delete(`/api/items/${item.id}`);
    const trash = await alice.client.get('/api/items?view=trash');
    assert.ok(trash.body.items.some((i) => i.id === item.id && i.deletedAt));
    const editTrashed = await alice.client.patch(`/api/items/${item.id}`).send({ title: 'nope' });
    assert.equal(editTrashed.status, 400);

    const restored = await alice.client.post(`/api/items/${item.id}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.item.deletedAt, null);

    await alice.client.delete(`/api/items/${item.id}`);
    assert.equal((await alice.client.delete(`/api/items/${item.id}/permanent`)).status, 204);
    assert.equal((await alice.client.get(`/api/items/${item.id}`)).status, 404);
  });

  test('empties the trash', async () => {
    const a = await createItem(alice.client, { type: 'note', title: 'trash a' });
    const b = await createItem(alice.client, { type: 'note', title: 'trash b' });
    await alice.client.delete(`/api/items/${a.id}`);
    await alice.client.delete(`/api/items/${b.id}`);
    const res = await alice.client.delete('/api/items/trash');
    assert.equal(res.status, 200);
    assert.ok(res.body.deleted >= 2);
    assert.equal((await alice.client.get('/api/items?view=trash')).body.total, 0);
  });

  test('purges trash older than the retention period', async () => {
    const items = require('../src/modules/items/items.service');
    const old = await createItem(alice.client, { type: 'note', title: 'old trash' });
    await alice.client.delete(`/api/items/${old.id}`);
    await prisma.item.update({ where: { id: old.id }, data: { deletedAt: new Date(Date.now() - 40 * 86400000) } });
    const purged = await items.purgeOldTrash(30 * 86400000);
    assert.ok(purged >= 1);
    assert.equal(await prisma.item.count({ where: { id: old.id } }), 0);
  });
});

describe('search, filter and sort', () => {
  let carol;
  before(async () => {
    carol = await registerUser(app, { name: 'Carol' });
    const cats = (await carol.client.get('/api/categories')).body.categories;
    const academic = cats.find((c) => c.name === 'Academic');
    await createItem(carol.client, { type: 'document', title: 'bachelor degree', description: 'University of Ibadan 2019', categoryId: academic.id, tags: ['education'] });
    await createItem(carol.client, { type: 'link', title: 'Online banking', url: 'https://bank.example.com/login', tags: ['finance'] });
    await createItem(carol.client, { type: 'code', title: 'Deploy script', content: 'docker compose up -d', language: 'bash' });
    await createItem(carol.client, { type: 'note', title: 'Alpha note', content: 'meeting notes', isFavorite: true });
    await createItem(carol.client, { type: 'location', title: 'Spare keys', storageLocation: 'Kitchen cabinet, red box' });
  });

  test('searches title, encrypted description/content/location and tags', async () => {
    const q = async (term) => (await carol.client.get(`/api/items?q=${encodeURIComponent(term)}`)).body.items.map((i) => i.title);
    assert.deepEqual(await q('ibadan'), ['bachelor degree']);
    assert.deepEqual(await q('DOCKER'), ['Deploy script']);
    assert.deepEqual(await q('kitchen'), ['Spare keys']);
    assert.deepEqual(await q('finance'), ['Online banking']);
    assert.deepEqual(await q('bank.example'), ['Online banking']);
    assert.deepEqual(await q('nothing-matches-this'), []);
    assert.deepEqual(await q('degree 2019'), ['bachelor degree']);
  });

  test('filters by type, category, tag and favourite', async () => {
    const get = async (qs) => (await carol.client.get(`/api/items?${qs}`)).body;
    assert.equal((await get('type=code')).items[0].title, 'Deploy script');
    assert.equal((await get('type=code,link')).total, 2);
    const cats = (await carol.client.get('/api/categories')).body.categories;
    const academic = cats.find((c) => c.name === 'Academic');
    assert.equal((await get(`categoryId=${academic.id}`)).total, 1);
    assert.equal((await get('categoryId=none')).total, 4);
    assert.equal((await get('tag=education')).total, 1);
    assert.equal((await get('favorite=true')).items[0].title, 'Alpha note');
    assert.equal((await carol.client.get('/api/items?type=bogus')).status, 400);
  });

  test('filters by date range', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const inRange = await carol.client.get(`/api/items?dateFrom=${today}&dateTo=${today}`);
    assert.equal(inRange.body.total, 5);
    const none = await carol.client.get('/api/items?dateTo=2000-01-01');
    assert.equal(none.body.total, 0);
  });

  test('sorts alphabetically (case-insensitive) and by date, with pagination', async () => {
    const asc = (await carol.client.get('/api/items?sort=title_asc')).body.items.map((i) => i.title);
    assert.deepEqual(asc, ['Alpha note', 'bachelor degree', 'Deploy script', 'Online banking', 'Spare keys']);
    const desc = (await carol.client.get('/api/items?sort=title_desc')).body.items.map((i) => i.title);
    assert.deepEqual(desc, [...asc].reverse());
    const oldest = (await carol.client.get('/api/items?sort=oldest')).body.items[0].title;
    assert.equal(oldest, 'bachelor degree');

    const page2 = (await carol.client.get('/api/items?sort=title_asc&pageSize=2&page=2')).body;
    assert.deepEqual(page2.items.map((i) => i.title), ['Deploy script', 'Online banking']);
    assert.equal(page2.totalPages, 3);
    assert.equal(page2.total, 5);
  });

  test('lists tags with counts', async () => {
    const tags = (await carol.client.get('/api/tags')).body.tags;
    assert.deepEqual(tags, [
      { name: 'education', count: 1 },
      { name: 'finance', count: 1 },
    ]);
  });
});

describe('categories', () => {
  test('creates, renames, recolours and deletes categories', async () => {
    const created = await alice.client.post('/api/categories').send({ name: 'Medical', color: '#FF0000', icon: 'stethoscope' });
    assert.equal(created.status, 201);
    assert.equal(created.body.category.color, '#ff0000');

    const dup = await alice.client.post('/api/categories').send({ name: 'Medical', color: '#00ff00', icon: 'heart' });
    assert.equal(dup.status, 409);
    const badColor = await alice.client.post('/api/categories').send({ name: 'X', color: 'red', icon: 'heart' });
    assert.equal(badColor.status, 400);
    const badIcon = await alice.client.post('/api/categories').send({ name: 'X', color: '#000000', icon: 'skull' });
    assert.equal(badIcon.status, 400);

    const id = created.body.category.id;
    const updated = await alice.client.patch(`/api/categories/${id}`).send({ name: 'Health', icon: 'heart' });
    assert.equal(updated.body.category.name, 'Health');

    const item = await createItem(alice.client, { type: 'note', title: 'Blood type', categoryId: id });
    const listed = (await alice.client.get('/api/categories')).body.categories.find((c) => c.id === id);
    assert.equal(listed.itemCount, 1);

    assert.equal((await bob.client.patch(`/api/categories/${id}`).send({ name: 'mine' })).status, 404);
    assert.equal((await bob.client.delete(`/api/categories/${id}`)).status, 404);

    assert.equal((await alice.client.delete(`/api/categories/${id}`)).status, 204);
    const after = await alice.client.get(`/api/items/${item.id}`);
    assert.equal(after.body.item.category, null);
  });

  test('can move items to another category when deleting', async () => {
    const a = (await alice.client.post('/api/categories').send({ name: 'Old', color: '#111111', icon: 'folder' })).body.category;
    const b = (await alice.client.post('/api/categories').send({ name: 'New', color: '#222222', icon: 'folder' })).body.category;
    const item = await createItem(alice.client, { type: 'note', title: 'Move me', categoryId: a.id });
    assert.equal((await alice.client.delete(`/api/categories/${a.id}?moveTo=${b.id}`)).status, 204);
    const moved = await alice.client.get(`/api/items/${item.id}`);
    assert.equal(moved.body.item.category.id, b.id);
  });
});
