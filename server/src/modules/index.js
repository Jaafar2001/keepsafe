'use strict';

/**
 * Feature modules mounted under /api. Each entry receives the API router and the
 * shared rate limiters and registers its own routes. Auth is mounted in app.js.
 */
module.exports = [
  require('./items/items.routes').register,
  require('./categories/categories.routes').register,
  require('./attachments/attachments.routes').register,
  require('./reminders/reminders.routes').register,
  require('./dashboard/dashboard.routes').register,
  require('./backup/backup.routes').register,
  require('./settings/settings.routes').register,
  require('./cron/cron.routes').register,
  require('./billing/billing.routes').register,
];
