'use strict';

/**
 * Minimal structured logger with redaction.
 *
 * Rules (see docs/SECURITY.md):
 *  - never log request bodies, query strings, cookies or headers;
 *  - any metadata key that looks sensitive is replaced with "[REDACTED]";
 *  - string values that look like emails are masked.
 */

const config = require('../config/env');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const SENSITIVE_KEY = /pass|secret|token|cookie|authorization|auth|code|key|email|session|otp|content|description|url|location|name/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;

function redact(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[…]';
  if (typeof value === 'string') return value.replace(EMAIL, '[email]');
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) && !['status', 'statusCode', 'errorCode'].includes(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

function write(level, message, meta) {
  if (config.isTest && !process.env.LOG_IN_TESTS) return;
  if (LEVELS[level] < LEVELS[config.logLevel]) return;
  const safeMessage = redact(String(message));
  const safeMeta = meta ? redact(meta) : undefined;
  const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
  if (config.isProd) {
    stream.write(`${JSON.stringify({ time: new Date().toISOString(), level, msg: safeMessage, ...safeMeta })}\n`);
  } else {
    const extra = safeMeta && Object.keys(safeMeta).length ? ` ${JSON.stringify(safeMeta)}` : '';
    stream.write(`${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${safeMessage}${extra}\n`);
  }
}

module.exports = {
  debug: (msg, meta) => write('debug', msg, meta),
  info: (msg, meta) => write('info', msg, meta),
  warn: (msg, meta) => write('warn', msg, meta),
  error: (msg, meta) => write('error', msg, meta),
  redact,
};
