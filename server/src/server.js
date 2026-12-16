'use strict';

const config = require('./config/env');
const logger = require('./lib/logger');
const prisma = require('./lib/prisma');
const { createApp } = require('./app');
const scheduler = require('./jobs/scheduler');

if (config.isProd) {
  if (!config.cookieSecure) logger.warn('COOKIE_SECURE is false in production – session cookies will be sent over plain HTTP.');
  if (!config.appUrl.startsWith('https://')) logger.warn('APP_URL is not https:// – serve KeepSafe over HTTPS in production.');
  if (config.databaseUrl.startsWith('file:')) logger.warn('Using SQLite in production. PostgreSQL is recommended.');
  if (!config.smtp) logger.warn('SMTP is not configured – password-reset and alert emails will not be sent.');
}

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`KeepSafe API listening on http://localhost:${config.port} (${config.env})`);
  scheduler.start();
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  scheduler.stop();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { errorName: reason?.name });
});
