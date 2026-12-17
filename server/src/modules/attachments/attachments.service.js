'use strict';

const config = require('../../config/env');
const prisma = require('../../lib/prisma');
const storage = require('../../lib/storage');
const billing = require('../billing/billing.service');
const logger = require('../../lib/logger');
const { encryptField, decryptField } = require('../../lib/crypto');
const { detect, sanitizeFileName, ALLOWED_EXTENSIONS } = require('../../lib/fileTypes');
const { AppError, badRequest, notFound, payloadTooLarge, unsupported } = require('../../lib/errors');

const toDTO = (a, userId) => ({
  id: a.id,
  itemId: a.itemId,
  name: decryptField(a.nameEnc, userId),
  mimeType: a.mimeType,
  size: a.size,
  createdAt: a.createdAt,
});

async function storageUsage(userId) {
  const [agg, user] = await Promise.all([
    prisma.attachment.aggregate({ where: { userId }, _sum: { size: true }, _count: true }),
    prisma.user.findUnique({ where: { id: userId }, select: { plan: true, currentPeriodEnd: true } }),
  ]);
  const quota = user ? billing.quotaFor(user) : config.billing.freeQuotaBytes;
  return { used: agg._sum.size || 0, quota, files: agg._count };
}

/**
 * Validate every file first (type + content + quota), then encrypt and store.
 * Either all files are stored or none are.
 */
async function addAttachments(userId, itemId, files) {
  if (!files || files.length === 0) throw badRequest('Choose at least one file to upload.');
  const item = await prisma.item.findFirst({ where: { id: itemId, userId }, select: { id: true, deletedAt: true } });
  if (!item) throw notFound('Item not found');
  if (item.deletedAt) throw badRequest('Restore this item from the trash before adding files.');

  const prepared = files.map((file) => {
    const name = sanitizeFileName(file.originalname);
    const type = detect(name, file.buffer);
    if (!type) {
      throw unsupported(
        `"${name}" is not an allowed file type, or its contents don't match its extension. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}.`,
      );
    }
    return { name, mime: type.mime, buffer: file.buffer };
  });

  const incoming = prepared.reduce((sum, f) => sum + f.buffer.length, 0);
  const { used, quota } = await storageUsage(userId);
  if (used + incoming > quota) {
    const upgrade = config.billing.enabled && quota < config.billing.premiumQuotaBytes ? ' Upgrade to Premium for more space.' : '';
    throw payloadTooLarge(`Not enough storage space. You have ${formatMB(quota - used)} MB left.${upgrade}`);
  }

  const saved = [];
  try {
    for (const file of prepared) {
      const stored = await storage.save(userId, file.buffer);
      saved.push(stored);
      file.stored = stored;
    }
    const created = await prisma.$transaction(
      prepared.map((file) =>
        prisma.attachment.create({
          data: {
            userId,
            itemId,
            nameEnc: encryptField(file.name, userId),
            mimeType: file.mime,
            size: file.buffer.length,
            storageKey: file.stored.storageKey,
            iv: file.stored.iv,
            authTag: file.stored.authTag,
          },
        }),
      ),
    );
    await prisma.item.update({ where: { id: itemId }, data: { updatedAt: new Date() } });
    return created.map((a) => toDTO(a, userId));
  } catch (err) {
    await Promise.all(saved.map((s) => storage.remove(userId, s.storageKey)));
    throw err;
  }
}

const formatMB = (bytes) => Math.max(0, bytes / 1048576).toFixed(1);

async function findOwned(userId, id) {
  const attachment = await prisma.attachment.findFirst({ where: { id, userId } });
  if (!attachment) throw notFound('File not found');
  return attachment;
}

/** Decrypt a file for download. Integrity is verified by the GCM auth tag. */
async function readAttachment(userId, id) {
  const attachment = await findOwned(userId, id);
  let buffer;
  try {
    buffer = await storage.read(userId, attachment);
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err.code === 'ENOENT') throw notFound('This file is missing from storage.');
    logger.error('Attachment failed integrity check', { attachmentId: attachment.id });
    throw new AppError(500, 'This file failed its integrity check and cannot be opened.', 'INTEGRITY_ERROR');
  }
  return { buffer, name: decryptField(attachment.nameEnc, userId), mimeType: attachment.mimeType };
}

async function removeAttachment(userId, id) {
  const attachment = await findOwned(userId, id);
  await prisma.attachment.delete({ where: { id: attachment.id } });
  await storage.remove(userId, attachment.storageKey);
}

module.exports = { addAttachments, readAttachment, removeAttachment, storageUsage, toDTO };
