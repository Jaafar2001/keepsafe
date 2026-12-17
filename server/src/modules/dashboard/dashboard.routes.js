'use strict';

const prisma = require('../../lib/prisma');
const { requireAuth } = require('../../middleware/auth');
const items = require('../items/items.service');
const reminders = require('../reminders/reminders.service');
const { storageUsage } = require('../attachments/attachments.service');

const DAY_MS = 24 * 60 * 60 * 1000;

async function getDashboard(user) {
  const userId = user.id;
  const active = { userId, deletedAt: null, isArchived: false };
  const now = new Date();
  const noticeHorizon = new Date(now.getTime() + user.expiryNoticeDays * DAY_MS);

  const [total, favorites, archived, trashed, byType, recent, favoriteItems, expiring, upcoming, overdue, storage, unread] =
    await Promise.all([
      prisma.item.count({ where: active }),
      prisma.item.count({ where: { ...active, isFavorite: true } }),
      prisma.item.count({ where: { userId, deletedAt: null, isArchived: true } }),
      prisma.item.count({ where: { userId, deletedAt: { not: null } } }),
      prisma.item.groupBy({ by: ['type'], where: active, _count: { _all: true } }),
      prisma.item.findMany({ where: active, include: items.itemInclude, orderBy: { createdAt: 'desc' }, take: 6 }),
      prisma.item.findMany({ where: { ...active, isFavorite: true }, include: items.itemInclude, orderBy: { updatedAt: 'desc' }, take: 6 }),
      prisma.item.findMany({
        where: { ...active, expiresAt: { not: null, lte: noticeHorizon, gte: new Date(now.getTime() - 30 * DAY_MS) } },
        include: items.itemInclude,
        orderBy: { expiresAt: 'asc' },
        take: 6,
      }),
      reminders.list(userId, { status: 'upcoming', limit: 5 }),
      prisma.reminder.count({ where: { userId, isDone: false, remindAt: { lt: now } } }),
      storageUsage(userId),
      prisma.notification.count({ where: { userId, readAt: null } }),
    ]);

  return {
    stats: {
      total,
      favorites,
      archived,
      trashed,
      overdueReminders: overdue,
      unreadNotifications: unread,
      byType: Object.fromEntries(byType.map((g) => [g.type, g._count._all])),
    },
    storage,
    recent: recent.map(items.toDTO),
    favorites: favoriteItems.map(items.toDTO),
    expiringSoon: expiring.map(items.toDTO),
    upcomingReminders: upcoming,
  };
}

function register(api) {
  api.get('/dashboard', requireAuth, async (req, res) => {
    await reminders.refreshForUser(req.user.id);
    res.json(await getDashboard(req.user));
  });
}

module.exports = { register, getDashboard };
