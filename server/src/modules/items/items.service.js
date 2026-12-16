'use strict';

const prisma = require('../../lib/prisma');
const storage = require('../../lib/storage');
const { encryptField, decryptField } = require('../../lib/crypto');
const { GROUP_MIMES } = require('../../lib/fileTypes');
const { badRequest, notFound } = require('../../lib/errors');

const ENCRYPTED_FIELDS = {
  description: 'descriptionEnc',
  content: 'contentEnc',
  url: 'urlEnc',
  storageLocation: 'locationEnc',
};

const itemInclude = {
  category: { select: { id: true, name: true, color: true, icon: true } },
  tags: { select: { name: true }, orderBy: { name: 'asc' } },
  attachments: {
    select: { id: true, nameEnc: true, mimeType: true, size: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
};

/* ---------------- mapping ---------------- */

function safeDecrypt(value, userId) {
  try {
    return decryptField(value, userId);
  } catch {
    return null; // corrupted or key mismatch – never crash a listing
  }
}

function toDTO(item) {
  const uid = item.userId;
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    description: safeDecrypt(item.descriptionEnc, uid),
    content: safeDecrypt(item.contentEnc, uid),
    url: safeDecrypt(item.urlEnc, uid),
    storageLocation: safeDecrypt(item.locationEnc, uid),
    language: item.language,
    eventDate: item.eventDate,
    expiresAt: item.expiresAt,
    isFavorite: item.isFavorite,
    isArchived: item.isArchived,
    deletedAt: item.deletedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    category: item.category || null,
    tags: (item.tags || []).map((t) => t.name),
    attachments: (item.attachments || []).map((a) => ({
      id: a.id,
      name: safeDecrypt(a.nameEnc, uid) || 'file',
      mimeType: a.mimeType,
      size: a.size,
      createdAt: a.createdAt,
    })),
  };
}

/** Convert validated input into Prisma data, encrypting sensitive fields. */
function toData(userId, input) {
  const data = {};
  for (const key of ['type', 'title', 'language', 'eventDate', 'expiresAt', 'isFavorite']) {
    if (input[key] !== undefined) data[key] = input[key];
  }
  for (const [field, column] of Object.entries(ENCRYPTED_FIELDS)) {
    if (input[field] !== undefined) data[column] = encryptField(input[field], userId);
  }
  return data;
}

const tagWrites = (userId, names) =>
  names.map((name) => ({ where: { userId_name: { userId, name } }, create: { userId, name } }));

async function assertCategory(userId, categoryId) {
  if (!categoryId) return;
  const exists = await prisma.category.findFirst({ where: { id: categoryId, userId }, select: { id: true } });
  if (!exists) throw badRequest('Category not found', [{ field: 'categoryId', message: 'Category not found' }]);
}

/** Every lookup is scoped by userId, so other users' items are indistinguishable from missing ones. */
async function findOwned(userId, id, extraWhere = {}) {
  const item = await prisma.item.findFirst({ where: { id, userId, ...extraWhere }, include: itemInclude });
  if (!item) throw notFound('Item not found');
  return item;
}

/* ---------------- queries ---------------- */

function buildWhere(userId, q) {
  const where = { userId };
  if (q.view === 'trash') where.deletedAt = { not: null };
  else Object.assign(where, { deletedAt: null, isArchived: q.view === 'archived' });

  if (q.favorite !== undefined) where.isFavorite = q.favorite;
  if (q.type?.length) where.type = { in: q.type };
  if (q.categoryId) where.categoryId = q.categoryId === 'none' ? null : q.categoryId;
  if (q.tag) where.tags = { some: { name: q.tag } };

  if (q.fileType === 'none') where.attachments = { none: {} };
  else if (q.fileType === 'any') where.attachments = { some: {} };
  else if (q.fileType) where.attachments = { some: { mimeType: { in: GROUP_MIMES[q.fileType] || [] } } };

  if (q.dateFrom || q.dateTo) {
    const column = { created: 'createdAt', updated: 'updatedAt', expires: 'expiresAt', event: 'eventDate' }[q.dateField];
    const range = {};
    if (q.dateFrom) range.gte = q.dateFrom;
    if (q.dateTo) {
      // Treat a date-only upper bound as inclusive of that whole day.
      const to = new Date(q.dateTo);
      if (to.getUTCHours() === 0 && to.getUTCMinutes() === 0 && to.getUTCSeconds() === 0) to.setUTCHours(23, 59, 59, 999);
      range.lte = to;
    }
    where[column] = range;
  }
  return where;
}

const DB_ORDER = {
  newest: [{ createdAt: 'desc' }, { id: 'desc' }],
  oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
  updated: [{ updatedAt: 'desc' }, { id: 'desc' }],
  expiring: [{ expiresAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
};

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const time = (d) => (d ? new Date(d).getTime() : Infinity);
const MEMORY_SORT = {
  newest: (a, b) => time(b.createdAt) - time(a.createdAt),
  oldest: (a, b) => time(a.createdAt) - time(b.createdAt),
  updated: (a, b) => time(b.updatedAt) - time(a.updatedAt),
  title_asc: (a, b) => collator.compare(a.title, b.title),
  title_desc: (a, b) => collator.compare(b.title, a.title),
  expiring: (a, b) => time(a.expiresAt) - time(b.expiresAt) || time(b.createdAt) - time(a.createdAt),
};

function matchesQuery(dto, terms) {
  const haystack = [
    dto.title,
    dto.description,
    dto.content,
    dto.url,
    dto.storageLocation,
    dto.language,
    dto.category?.name,
    ...dto.tags,
    ...dto.attachments.map((a) => a.name),
  ]
    .filter(Boolean)
    .join('\n')
    .toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}

/**
 * List items. Structured filters run in the database. Free-text search runs on
 * decrypted values in memory because encrypted columns can't be searched by SQL;
 * that is fast for personal-scale data (thousands of items).
 */
async function list(userId, q) {
  const where = buildWhere(userId, q);
  const terms = (q.q || '').toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const needsMemory = terms.length > 0 || q.sort === 'title_asc' || q.sort === 'title_desc';

  if (!needsMemory) {
    const [rows, total] = await prisma.$transaction([
      prisma.item.findMany({
        where,
        include: itemInclude,
        orderBy: DB_ORDER[q.sort],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      prisma.item.count({ where }),
    ]);
    return paginate(rows.map(toDTO), total, q);
  }

  const rows = await prisma.item.findMany({ where, include: itemInclude });
  const matched = rows
    .map(toDTO)
    .filter((dto) => (terms.length ? matchesQuery(dto, terms) : true))
    .sort(MEMORY_SORT[q.sort]);
  const start = (q.page - 1) * q.pageSize;
  return paginate(matched.slice(start, start + q.pageSize), matched.length, q);
}

const paginate = (items, total, q) => ({
  items,
  total,
  page: q.page,
  pageSize: q.pageSize,
  totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
});

async function get(userId, id) {
  return toDTO(await findOwned(userId, id));
}

/* ---------------- mutations ---------------- */

async function create(userId, input) {
  await assertCategory(userId, input.categoryId);
  const item = await prisma.item.create({
    data: {
      ...toData(userId, input),
      user: { connect: { id: userId } },
      ...(input.categoryId ? { category: { connect: { id: input.categoryId } } } : {}),
      ...(input.tags?.length ? { tags: { connectOrCreate: tagWrites(userId, input.tags) } } : {}),
    },
    include: itemInclude,
  });
  return toDTO(item);
}

async function update(userId, id, input) {
  const existing = await findOwned(userId, id);
  if (existing.deletedAt) throw badRequest('Restore this item from the trash before editing it.');
  if (input.categoryId !== undefined) await assertCategory(userId, input.categoryId);

  const data = toData(userId, input);
  if (input.categoryId !== undefined) {
    data.category = input.categoryId ? { connect: { id: input.categoryId } } : { disconnect: true };
  }
  if (input.tags !== undefined) data.tags = { set: [], connectOrCreate: tagWrites(userId, input.tags) };

  const item = await prisma.item.update({ where: { id: existing.id }, data, include: itemInclude });
  return toDTO(item);
}

async function setFlags(userId, id, flags, { allowTrashed = false } = {}) {
  const existing = await findOwned(userId, id);
  if (existing.deletedAt && !allowTrashed) throw badRequest('This item is in the trash.');
  const item = await prisma.item.update({ where: { id: existing.id }, data: flags, include: itemInclude });
  return toDTO(item);
}

async function toggleFavorite(userId, id, value) {
  const existing = await findOwned(userId, id);
  return setFlags(userId, id, { isFavorite: value ?? !existing.isFavorite });
}

const archive = (userId, id) => setFlags(userId, id, { isArchived: true });
const unarchive = (userId, id) => setFlags(userId, id, { isArchived: false });
const moveToTrash = (userId, id) => setFlags(userId, id, { deletedAt: new Date() });

async function restore(userId, id) {
  await findOwned(userId, id, { deletedAt: { not: null } });
  return setFlags(userId, id, { deletedAt: null }, { allowTrashed: true });
}

/** Permanently delete items (and their encrypted files) for one user. */
async function destroyItems(userId, itemIds) {
  if (itemIds.length === 0) return 0;
  const attachments = await prisma.attachment.findMany({
    where: { userId, itemId: { in: itemIds } },
    select: { storageKey: true },
  });
  const { count } = await prisma.item.deleteMany({ where: { userId, id: { in: itemIds } } });
  await Promise.all(attachments.map((a) => storage.remove(userId, a.storageKey)));
  return count;
}

async function deletePermanently(userId, id) {
  const existing = await findOwned(userId, id);
  if (!existing.deletedAt) throw badRequest('Move the item to the trash first.');
  await destroyItems(userId, [existing.id]);
}

async function emptyTrash(userId) {
  const trashed = await prisma.item.findMany({ where: { userId, deletedAt: { not: null } }, select: { id: true } });
  return destroyItems(userId, trashed.map((t) => t.id));
}

/** Scheduler: permanently remove items that have been in the trash longer than the retention period. */
async function purgeOldTrash(retentionMs) {
  const cutoff = new Date(Date.now() - retentionMs);
  const rows = await prisma.item.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, userId: true },
  });
  const byUser = rows.reduce((acc, r) => ((acc[r.userId] ||= []).push(r.id), acc), {});
  let total = 0;
  for (const [userId, ids] of Object.entries(byUser)) total += await destroyItems(userId, ids);
  return total;
}

/* ---------------- tags ---------------- */

async function listTags(userId) {
  const tags = await prisma.tag.findMany({
    where: { userId },
    select: { name: true, _count: { select: { items: { where: { deletedAt: null } } } } },
    orderBy: { name: 'asc' },
  });
  return tags.filter((t) => t._count.items > 0).map((t) => ({ name: t.name, count: t._count.items }));
}

async function purgeUnusedTags() {
  const { count } = await prisma.tag.deleteMany({ where: { items: { none: {} } } });
  return count;
}

module.exports = {
  itemInclude,
  toDTO,
  list,
  get,
  create,
  update,
  toggleFavorite,
  archive,
  unarchive,
  moveToTrash,
  restore,
  deletePermanently,
  emptyTrash,
  purgeOldTrash,
  destroyItems,
  findOwned,
  listTags,
  purgeUnusedTags,
};
