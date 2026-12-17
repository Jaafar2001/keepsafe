'use strict';

/**
 * Lightweight in-process scheduler (no cron dependency).
 * Runs every SCHEDULER_INTERVAL_MINUTES. Each task is isolated so one failure
 * never stops the others. For several server instances, run the scheduler on
 * only one of them (set ENABLE_SCHEDULER=false on the rest).
 */

const config = require('../config/env');
const logger = require('../lib/logger');
const prisma = require('../lib/prisma');
const sessions = require('../modules/auth/session.service');
const items = require('../modules/items/items.service');
const reminders = require('../modules/reminders/reminders.service');
const billing = require('../modules/billing/billing.service');

const tasks = [
  {
    name: 'purge-expired-sessions',
    run: () => sessions.purgeExpiredSessions(),
  },
  { name: 'due-reminders', run: () => reminders.processDueReminders() },
  { name: 'expiring-items', run: () => reminders.processExpiringItems() },
  { name: 'purge-old-trash', run: () => items.purgeOldTrash(config.trashRetentionMs) },
  { name: 'purge-unused-tags', run: () => items.purgeUnusedTags() },
  { name: 'purge-old-notifications', run: () => reminders.purgeOldNotifications() },
  { name: 'expire-stale-checkouts', run: () => billing.expireStalePayments() },
  {
    name: 'purge-old-reset-tokens',
    run: async () =>
      (await prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count,
  },
];

let timer = null;
let running = false;

async function runOnce() {
  if (running) return {};
  running = true;
  const results = {};
  try {
    for (const task of tasks) {
      try {
        results[task.name] = await task.run();
      } catch (err) {
        logger.error(`Scheduled task failed: ${task.name}`, { errorName: err.name });
      }
    }
  } finally {
    running = false;
  }
  return results;
}

function start() {
  if (timer || process.env.ENABLE_SCHEDULER === 'false') return;
  setTimeout(runOnce, 5000).unref();
  timer = setInterval(runOnce, config.schedulerIntervalMs);
  timer.unref();
  logger.info(`Scheduler started (every ${Math.round(config.schedulerIntervalMs / 60000)} min)`);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

function registerTask(task) {
  tasks.push(task);
}

module.exports = { start, stop, runOnce, registerTask, tasks };
