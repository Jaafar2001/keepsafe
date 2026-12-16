'use strict';

/**
 * Email delivery.
 *  - With SMTP_* configured: sends through nodemailer.
 *  - Development without SMTP: writes each message to data/dev-mailbox/ so you can
 *    open password-reset links locally. Messages are never written to the log.
 *  - Tests: messages are kept in memory (`outbox`) for assertions.
 */

const fs = require('node:fs');
const path = require('node:path');
const nodemailer = require('nodemailer');
const config = require('../config/env');
const logger = require('./logger');

const outbox = [];
let transport = null;

function getTransport() {
  if (!transport && config.smtp) {
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  return transport;
}

async function sendMail({ to, subject, text, html }) {
  const message = { from: config.mailFrom, to, subject, text, html };
  if (config.isTest) {
    outbox.push(message);
    return { delivered: true };
  }
  const smtp = getTransport();
  if (smtp) {
    try {
      await smtp.sendMail(message);
      return { delivered: true };
    } catch (err) {
      logger.error('Email delivery failed', { errorCode: err.code || err.name });
      return { delivered: false };
    }
  }
  if (!config.isProd) {
    const dir = path.join(config.serverRoot, 'data', 'dev-mailbox');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.txt`);
    fs.writeFileSync(file, `To: ${to}\nSubject: ${subject}\n\n${text}\n`, { mode: 0o600 });
    logger.info('Email written to data/dev-mailbox (SMTP not configured)');
    return { delivered: true };
  }
  logger.warn('Email not sent: SMTP is not configured');
  return { delivered: false };
}

const isEmailConfigured = () => Boolean(config.smtp) || !config.isProd;

module.exports = { sendMail, outbox, isEmailConfigured };
