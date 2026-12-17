'use strict';

const prisma = require('../../lib/prisma');
const logger = require('../../lib/logger');
const config = require('../../config/env');
const { sendMail } = require('../../lib/mailer');
const { badRequest, notFound } = require('../../lib/errors');

const DAY_MS = 24 * 60 * 60 * 1000;
const reminderInclude = { item: { select: { id: true, title: true, type: true, deletedAt: true } } };

const toDTO = (r) => ({
  id: r.id,
  title: r.title,
  note: r.note,
  remindAt: r.remindAt,
  repeat: r.repeat,
  isDone: r.isDone,
  notifiedAt: r.notifiedAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  item: r.item && !r.item.deletedAt ? { id: r.item.id, title: r.item.title, type: r.item.type } : null,
});

/** `date` moved forward by `n` repeat steps. Month ends are clamped (31 Jan + 1 month = 28/29 Feb). */
function addSteps(date, repeat, n) {
  const d = new Date(date);
  if (repeat === 'daily') d.setUTCDate(d.getUTCDate() + n);
  else if (repeat === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * n);
  else if (repeat === 'monthly' || repeat === 'yearly') {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + (repeat === 'monthly' ? n : 12 * n));
    const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, daysInMonth));
  }
  return d;
}

/** Next occurrence of a repeating reminder strictly after `after`. */
function nextOccurrence(date, repeat, after = new Date()) {
  if (repeat === 'none') return new Date(date);
  let n = 1;
  while (addSteps(date, repeat, n) <= after) n += 1;
  return addSteps(date, repeat, n);
}

async function assertItem(userId, itemId) {
  if (!itemId) return;
  const item = await prisma.item.findFirst({ where: { id: itemId, userId, deletedAt: null }, select: { id: true } });
  if (!item) throw badRequest('Item not found', [{ field: 'itemId', message: 'Item not found' }]);
}

async function findOwned(userId, id) {
  const reminder = await prisma.reminder.findFirst({ where: { id, userId } });
  if (!reminder) throw notFound('Reminder not found');
  return reminder;
}

async function list(userId, { status, itemId, limit }) {
  const now = new Date();
  const where = { userId, OR: [{ itemId: null }, { item: { deletedAt: null } }] };
  if (itemId) where.itemId = itemId;
  if (status === 'upcoming') Object.assign(where, { isDone: false, remindAt: { gte: now } });
  if (status === 'overdue') Object.assign(where, { isDone: false, remindAt: { lt: now } });
  if (status === 'done') where.isDone = true;
  const rows = await prisma.reminder.findMany({
    where,
    include: reminderInclude,
    orderBy: { remindAt: status === 'done' ? 'desc' : 'asc' },
    take: limit,
  });
  return rows.map(toDTO);
}

async function create(userId, input) {
  await assertItem(userId, input.itemId);
  const reminder = await prisma.reminder.create({
    data: { userId, title: input.title, note: input.note || null, remindAt: input.remindAt, repeat: input.repeat, itemId: input.itemId || null },
    include: reminderInclude,
  });
  return toDTO(reminder);
}

async function update(userId, id, input) {
  const existing = await findOwned(userId, id);
  if (input.itemId !== undefined) await assertItem(userId, input.itemId);
  const data = { ...input };
  if (input.note === '') data.note = null;
  if (input.remindAt && input.remindAt.getTime() !== existing.remindAt.getTime()) data.notifiedAt = null;
  const reminder = await prisma.reminder.update({ where: { id: existing.id }, data, include: reminderInclude });
  return toDTO(reminder);
}

/** Complete a reminder. Repeating reminders roll forward to their next occurrence instead. */
async function complete(userId, id) {
  const existing = await findOwned(userId, id);
  const data =
    existing.repeat === 'none'
      ? { isDone: true }
      : { remindAt: nextOccurrence(existing.remindAt, existing.repeat), notifiedAt: null, isDone: false };
  const reminder = await prisma.reminder.update({ where: { id: existing.id }, data, include: reminderInclude });
  return toDTO(reminder);
}

async function reopen(userId, id) {
  const existing = await findOwned(userId, id);
  const reminder = await prisma.reminder.update({ where: { id: existing.id }, data: { isDone: false }, include: reminderInclude });
  return toDTO(reminder);
}

async function remove(userId, id) {
  const existing = await findOwned(userId, id);
  await prisma.reminder.delete({ where: { id: existing.id } });
}

/* ---------------- notifications ---------------- */

/** Create a notification once per dedupe key. Returns true when it was new. */
async function notify(userId, { type, title, message, itemId = null, dedupeKey }) {
  try {
    await prisma.notification.create({ data: { userId, type, title, message, itemId, dedupeKey } });
    return true;
  } catch (err) {
    if (err.code === 'P2002') return false;
    throw err;
  }
}

async function emailUser(user, subject, text) {
  if (!user.emailNotifications) return;
  await sendMail({
    to: user.email,
    subject: `KeepSafe: ${subject}`,
    text: `Hi ${user.name},\n\n${text}\n\nOpen KeepSafe: ${config.appUrl}\n\nYou can turn off these emails in Settings.`,
  });
}

const formatDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Scheduler: notify about reminders that are due. Repeating reminders roll forward. */
async function processDueReminders(now = new Date(), { userId } = {}) {
  const due = await prisma.reminder.findMany({
    where: { isDone: false, notifiedAt: null, remindAt: { lte: now }, ...(userId ? { userId } : {}) },
    include: { user: { select: { id: true, name: true, email: true, emailNotifications: true } }, item: { select: { title: true, deletedAt: true } } },
    take: 500,
  });
  let sent = 0;
  for (const r of due) {
    if (r.item?.deletedAt) continue;
    const message = r.item ? `${r.title} — ${r.item.title}` : r.title;
    const created = await notify(r.userId, {
      type: 'reminder',
      title: 'Reminder',
      message,
      itemId: r.itemId,
      dedupeKey: `reminder:${r.id}:${r.remindAt.toISOString()}`,
    });
    if (created) {
      await emailUser(r.user, `Reminder: ${r.title}`, `${message}${r.note ? `\n\n${r.note}` : ''}`);
      sent += 1;
    }
    await prisma.reminder.update({
      where: { id: r.id },
      data: r.repeat === 'none' ? { notifiedAt: now } : { remindAt: nextOccurrence(r.remindAt, r.repeat, now), notifiedAt: null },
    });
  }
  return sent;
}

/** Scheduler: notify before (and when) items expire, using each user's notice window. */
async function processExpiringItems(now = new Date(), { userId } = {}) {
  const horizon = new Date(now.getTime() + 365 * DAY_MS);
  const items = await prisma.item.findMany({
    where: { deletedAt: null, isArchived: false, expiresAt: { not: null, lte: horizon }, ...(userId ? { userId } : {}) },
    select: {
      id: true,
      title: true,
      expiresAt: true,
      userId: true,
      user: { select: { id: true, name: true, email: true, emailNotifications: true, expiryNoticeDays: true } },
    },
    take: 5000,
  });
  let sent = 0;
  for (const item of items) {
    const msLeft = item.expiresAt.getTime() - now.getTime();
    const daysLeft = Math.ceil(msLeft / DAY_MS);
    const expired = msLeft <= 0;
    if (!expired && daysLeft > item.user.expiryNoticeDays) continue;
    if (expired && msLeft < -30 * DAY_MS) continue; // don't announce long-expired items

    const when = formatDate(item.expiresAt);
    const message = expired
      ? `"${item.title}" expired on ${when}.`
      : `"${item.title}" expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (on ${when}).`;
    const created = await notify(item.userId, {
      type: 'expiry',
      title: expired ? 'Item expired' : 'Expiring soon',
      message,
      itemId: item.id,
      dedupeKey: `expiry:${item.id}:${item.expiresAt.toISOString()}:${expired ? 'expired' : 'soon'}`,
    });
    if (created) {
      await emailUser(item.user, expired ? `${item.title} has expired` : `${item.title} expires soon`, message);
      sent += 1;
    }
  }
  return sent;
}

/**
 * Check one user's due reminders and expiring items when they use the app.
 * On serverless hosts the scheduler only runs once a day, so this keeps in-app
 * alerts timely. Throttled per process so it costs at most a query a minute.
 */
const lastRefresh = new Map();
const REFRESH = { reminders: 60 * 1000, expiry: 6 * 60 * 60 * 1000 };

async function refreshForUser(userId, now = Date.now()) {
  const last = lastRefresh.get(userId) || { reminders: 0, expiry: 0 };
  const next = { ...last };
  try {
    if (now - last.reminders >= REFRESH.reminders) {
      next.reminders = now;
      await processDueReminders(new Date(now), { userId });
    }
    if (now - last.expiry >= REFRESH.expiry) {
      next.expiry = now;
      await processExpiringItems(new Date(now), { userId });
    }
  } catch (err) {
    logger.warn('On-demand reminder check failed', { errorName: err.name });
  } finally {
    lastRefresh.set(userId, next);
    if (lastRefresh.size > 10000) lastRefresh.clear();
  }
}

async function listNotifications(userId, { limit = 30 } = {}) {
  const [notifications, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: limit }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    unread,
    notifications: notifications.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      message: n.message,
      itemId: n.itemId,
      readAt: n.readAt,
      createdAt: n.createdAt,
    })),
  };
}

async function markRead(userId, id) {
  const { count } = await prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
  if (count === 0 && !(await prisma.notification.findFirst({ where: { id, userId }, select: { id: true } }))) {
    throw notFound('Notification not found');
  }
}

async function markAllRead(userId) {
  await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
}

async function clearRead(userId) {
  await prisma.notification.deleteMany({ where: { userId, readAt: { not: null } } });
}

async function purgeOldNotifications(olderThanDays = 90) {
  const { count } = await prisma.notification.deleteMany({
    where: { readAt: { not: null }, createdAt: { lt: new Date(Date.now() - olderThanDays * DAY_MS) } },
  });
  if (count) logger.debug(`Purged ${count} old notifications`);
  return count;
}

module.exports = {
  list,
  create,
  update,
  complete,
  reopen,
  remove,
  nextOccurrence,
  processDueReminders,
  processExpiringItems,
  refreshForUser,
  listNotifications,
  markRead,
  markAllRead,
  clearRead,
  purgeOldNotifications,
  toDTO,
  reminderInclude,
};
