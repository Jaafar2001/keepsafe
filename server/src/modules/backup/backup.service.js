'use strict';

/**
 * Encrypted, portable per-user backups.
 *
 * Export: all categories, items (decrypted), attachments and reminders are
 * serialised to JSON, gzipped and encrypted with a passphrase chosen by the user
 * (scrypt → AES-256-GCM). The server's ENCRYPTION_KEY is NOT needed to restore,
 * so a backup survives a lost server or a key rotation.
 *
 * Import: merges into the current account. Items that already exist (same title
 * and creation time) are skipped, so importing twice does not duplicate data.
 */

const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { z } = require('zod');
const prisma = require('../../lib/prisma');
const storage = require('../../lib/storage');
const config = require('../../config/env');
const { encryptField, encryptWithPassphrase, decryptWithPassphrase } = require('../../lib/crypto');
const { detect, sanitizeFileName } = require('../../lib/fileTypes');
const { badRequest, payloadTooLarge } = require('../../lib/errors');
const items = require('../items/items.service');
const { CATEGORY_ICONS } = require('../categories/categories.defaults');
const { ITEM_TYPES } = require('../items/items.schemas');
const attachments = require('../attachments/attachments.service');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const FORMAT = 'keepsafe-backup';
const VERSION = 1;

async function exportBackup(userId, passphrase) {
  const [categories, rawItems, reminders] = await Promise.all([
    prisma.category.findMany({ where: { userId }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { userId }, include: items.itemInclude, orderBy: { createdAt: 'asc' } }),
    prisma.reminder.findMany({ where: { userId }, orderBy: { remindAt: 'asc' } }),
  ]);

  const attachmentRows = await prisma.attachment.findMany({ where: { userId } });
  const rowById = new Map(attachmentRows.map((a) => [a.id, a]));

  const exportedItems = [];
  for (const raw of rawItems) {
    const dto = items.toDTO(raw);
    const files = [];
    for (const a of dto.attachments) {
      const row = rowById.get(a.id);
      try {
        const buffer = await storage.read(userId, row);
        files.push({ name: a.name, mimeType: a.mimeType, data: buffer.toString('base64') });
      } catch {
        // A missing/corrupt file must not block the rest of the backup.
      }
    }
    exportedItems.push({
      ref: dto.id,
      type: dto.type,
      title: dto.title,
      description: dto.description,
      content: dto.content,
      url: dto.url,
      storageLocation: dto.storageLocation,
      language: dto.language,
      eventDate: dto.eventDate,
      expiresAt: dto.expiresAt,
      isFavorite: dto.isFavorite,
      isArchived: dto.isArchived,
      deletedAt: dto.deletedAt,
      createdAt: dto.createdAt,
      category: dto.category?.name || null,
      tags: dto.tags,
      attachments: files,
    });
  }

  const payload = {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    categories: categories.map((c) => ({ name: c.name, color: c.color, icon: c.icon })),
    items: exportedItems,
    reminders: reminders.map((r) => ({
      itemRef: r.itemId,
      title: r.title,
      note: r.note,
      remindAt: r.remindAt,
      repeat: r.repeat,
      isDone: r.isDone,
    })),
  };

  const compressed = await gzip(Buffer.from(JSON.stringify(payload), 'utf8'));
  return encryptWithPassphrase(compressed, passphrase);
}

/* ---------------- import ---------------- */

const nullableString = (max) => z.string().max(max).nullable().optional();
const backupSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  categories: z
    .array(z.object({ name: z.string().min(1).max(50), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), icon: z.string() }))
    .max(1000),
  items: z
    .array(
      z.object({
        ref: z.string().max(64),
        type: z.enum(ITEM_TYPES),
        title: z.string().min(1).max(200),
        description: nullableString(5000),
        content: nullableString(100000),
        url: nullableString(2048),
        storageLocation: nullableString(500),
        language: nullableString(40),
        eventDate: z.coerce.date().nullable().optional(),
        expiresAt: z.coerce.date().nullable().optional(),
        isFavorite: z.boolean().optional(),
        isArchived: z.boolean().optional(),
        deletedAt: z.coerce.date().nullable().optional(),
        createdAt: z.coerce.date(),
        category: nullableString(50),
        tags: z.array(z.string().min(1).max(40)).max(20).default([]),
        attachments: z
          .array(z.object({ name: z.string().max(255), mimeType: z.string().max(200), data: z.string() }))
          .max(100)
          .default([]),
      }),
    )
    .max(100000),
  reminders: z
    .array(
      z.object({
        itemRef: z.string().max(64).nullable().optional(),
        title: z.string().min(1).max(200),
        note: nullableString(2000),
        remindAt: z.coerce.date(),
        repeat: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']).default('none'),
        isDone: z.boolean().default(false),
      }),
    )
    .max(100000)
    .default([]),
});

async function readBackup(fileBuffer, passphrase) {
  let json;
  try {
    const compressed = await decryptWithPassphrase(fileBuffer, passphrase);
    json = JSON.parse((await gunzip(compressed, { maxOutputLength: config.maxBackupBytes * 4 })).toString('utf8'));
  } catch {
    throw badRequest('Could not open the backup. Check that the file is a KeepSafe backup and the passphrase is correct.');
  }
  const parsed = backupSchema.safeParse(json);
  if (!parsed.success) throw badRequest('This backup file is not in a supported format.');
  return parsed.data;
}

const safeUrl = (u) => {
  try {
    return u && ['http:', 'https:'].includes(new URL(u).protocol) ? u : null;
  } catch {
    return null;
  }
};
const normaliseTag = (t) => t.trim().toLowerCase().replace(/[^\p{L}\p{N} _.+#-]/gu, '').slice(0, 40);

async function importBackup(userId, fileBuffer, passphrase) {
  const data = await readBackup(fileBuffer, passphrase);
  const summary = { categories: 0, items: 0, skipped: 0, attachments: 0, reminders: 0 };

  // Quota check up-front for all files in the backup.
  const incoming = data.items.reduce(
    (sum, it) => sum + it.attachments.reduce((s, a) => s + Math.floor((a.data.length * 3) / 4), 0),
    0,
  );
  const usage = await attachments.storageUsage(userId);
  if (usage.used + incoming > usage.quota) throw payloadTooLarge('Not enough storage space to import this backup.');

  // Categories: match by name, create missing ones.
  const categoryIds = new Map(
    (await prisma.category.findMany({ where: { userId } })).map((c) => [c.name.toLowerCase(), c.id]),
  );
  for (const c of data.categories) {
    if (categoryIds.has(c.name.toLowerCase())) continue;
    const icon = CATEGORY_ICONS.includes(c.icon) ? c.icon : 'folder';
    const created = await prisma.category.create({ data: { userId, name: c.name, color: c.color.toLowerCase(), icon } });
    categoryIds.set(c.name.toLowerCase(), created.id);
    summary.categories += 1;
  }

  const refToId = new Map();
  for (const it of data.items) {
    const duplicate = await prisma.item.findFirst({
      where: { userId, title: it.title, createdAt: it.createdAt },
      select: { id: true },
    });
    if (duplicate) {
      refToId.set(it.ref, duplicate.id);
      summary.skipped += 1;
      continue;
    }

    const tags = [...new Set(it.tags.map(normaliseTag).filter(Boolean))];
    const categoryId = it.category ? categoryIds.get(it.category.toLowerCase()) : null;
    const item = await prisma.item.create({
      data: {
        userId,
        type: it.type,
        title: it.title,
        descriptionEnc: encryptField(it.description, userId),
        contentEnc: encryptField(it.content, userId),
        urlEnc: encryptField(safeUrl(it.url), userId),
        locationEnc: encryptField(it.storageLocation, userId),
        language: it.language || null,
        eventDate: it.eventDate || null,
        expiresAt: it.expiresAt || null,
        isFavorite: Boolean(it.isFavorite),
        isArchived: Boolean(it.isArchived),
        deletedAt: it.deletedAt || null,
        createdAt: it.createdAt,
        categoryId: categoryId || null,
        tags: { connectOrCreate: tags.map((name) => ({ where: { userId_name: { userId, name } }, create: { userId, name } })) },
      },
    });
    refToId.set(it.ref, item.id);
    summary.items += 1;

    for (const file of it.attachments) {
      const buffer = Buffer.from(file.data, 'base64');
      const name = sanitizeFileName(file.name);
      const type = detect(name, buffer); // re-validate: backups are untrusted input too
      if (!type) continue;
      const stored = await storage.save(userId, buffer);
      await prisma.attachment.create({
        data: {
          userId,
          itemId: item.id,
          nameEnc: encryptField(name, userId),
          mimeType: type.mime,
          size: buffer.length,
          storageKey: stored.storageKey,
          iv: stored.iv,
          authTag: stored.authTag,
        },
      });
      summary.attachments += 1;
    }
  }

  for (const r of data.reminders) {
    const itemId = r.itemRef ? refToId.get(r.itemRef) || null : null;
    const exists = await prisma.reminder.findFirst({
      where: { userId, title: r.title, remindAt: r.remindAt },
      select: { id: true },
    });
    if (exists) continue;
    await prisma.reminder.create({
      data: { userId, itemId, title: r.title, note: r.note || null, remindAt: r.remindAt, repeat: r.repeat, isDone: r.isDone },
    });
    summary.reminders += 1;
  }

  return summary;
}

module.exports = { exportBackup, importBackup };
