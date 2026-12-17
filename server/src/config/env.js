'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');

const SERVER_ROOT = path.resolve(__dirname, '..', '..');

// Load server/.env (never overrides variables that are already set, e.g. by Docker).
// On Vercel, configuration comes only from the project's environment variables.
const envFile = path.join(SERVER_ROOT, '.env');
const shouldLoadEnvFile = process.env.NODE_ENV !== 'test' && !process.env.VERCEL;
if (shouldLoadEnvFile && fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const bool = (fallback) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no'])
    .optional()
    .transform((v) => (v === undefined ? fallback : ['true', '1', 'yes'].includes(v)));

const int = (fallback, min, max) => z.coerce.number().int().min(min).max(max).default(fallback);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: int(4000, 1, 65535),
  APP_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1).default('file:./data/keepsafe.db'),
  ENCRYPTION_KEY: z.string({ error: 'ENCRYPTION_KEY is required – run `npm run secrets` in server/' }).min(1),
  SESSION_IDLE_MINUTES: int(30, 1, 24 * 60),
  SESSION_MAX_DAYS: int(7, 1, 90),
  COOKIE_SECURE: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  REGISTRATION_ENABLED: bool(true),
  UPLOAD_DIR: z.string().default('./data/uploads'),
  MAX_UPLOAD_MB: int(25, 1, 500),
  MAX_BACKUP_MB: int(200, 1, 4096),
  STORAGE_QUOTA_MB: int(1024, 1, 1024 * 1024),
  AUTH_RATE_LIMIT_MAX: int(20, 1, 10000),
  AUTH_RATE_LIMIT_WINDOW_MINUTES: int(15, 1, 24 * 60),
  API_RATE_LIMIT_MAX: int(1000, 1, 1000000),
  MAX_FAILED_LOGINS: int(5, 1, 100),
  LOCKOUT_MINUTES: int(15, 1, 24 * 60),
  PASSWORD_RESET_MINUTES: int(30, 5, 24 * 60),
  TRASH_RETENTION_DAYS: int(30, 1, 3650),
  SCHEDULER_INTERVAL_MINUTES: int(5, 1, 24 * 60),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: int(587, 1, 65535),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('KeepSafe <no-reply@keepsafe.local>'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  SERVE_CLIENT: bool(true),
  STORAGE_DRIVER: z.enum(['local', 'vercel-blob', 'none']).optional(),
  PAYSTACK_SECRET_KEY: z
    .string()
    .regex(/^sk_(test|live)_[A-Za-z0-9]+$/, 'PAYSTACK_SECRET_KEY must look like sk_test_… or sk_live_…')
    .optional(),
  PAYSTACK_WEBHOOK_SECRET: z.string().regex(/^whsec_/, 'PAYSTACK_WEBHOOK_SECRET must start with whsec_').optional(),
  PAYSTACK_PLAN_MONTHLY: z.string().regex(/^PLN_[A-Za-z0-9]+$/, 'Plan codes look like PLN_…').optional(),
  PAYSTACK_PLAN_YEARLY: z.string().regex(/^PLN_[A-Za-z0-9]+$/, 'Plan codes look like PLN_…').optional(),
  PAYSTACK_API_URL: z.string().url().default('https://api.paystack.co'),
  FREE_STORAGE_MB: int(250, 1, 1024 * 1024),
  PREMIUM_STORAGE_MB: int(5120, 1, 1024 * 1024),
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional(),
});

function decodeKey(value) {
  const trimmed = value.trim();
  const buf = /^[0-9a-f]{64}$/i.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
  if (buf.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, encoded as base64 (44 chars) or hex (64 chars).');
  }
  return buf;
}

function parseTrustProxy(value) {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value; // e.g. "loopback" or a subnet list
}

/**
 * Platform defaults, applied only where a variable isn't set:
 *  - Render: public URL from RENDER_EXTERNAL_URL.
 *  - Vercel: public URL from the production domain, files in Vercel Blob, and
 *    limits that fit Vercel's 4.5 MB request/response cap.
 */
function withPlatformDefaults(source) {
  const env = { ...source };
  // A variable set to an empty string (e.g. "SMTP_HOST=") means "not set".
  for (const key of Object.keys(env)) if (env[key] === '') delete env[key];
  const onVercel = Boolean(env.VERCEL);
  if (!env.APP_URL && env.RENDER_EXTERNAL_URL) env.APP_URL = env.RENDER_EXTERNAL_URL;
  if (!env.APP_URL && env.VERCEL_PROJECT_PRODUCTION_URL) env.APP_URL = `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (!env.STORAGE_DRIVER) {
    if (env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN) env.STORAGE_DRIVER = 'vercel-blob';
    else env.STORAGE_DRIVER = onVercel ? 'none' : 'local'; // Vercel's filesystem is read-only and temporary
  }
  if (onVercel) {
    env.NODE_ENV ??= 'production';
    env.MAX_UPLOAD_MB ??= '4';
    env.MAX_BACKUP_MB ??= '4';
    env.TRUST_PROXY ??= '1';
    env.SERVE_CLIENT ??= 'false'; // Vercel serves the built client itself
  }
  return env;
}

function loadConfig(source = process.env) {
  source = withPlatformDefaults(source);
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const e = parsed.data;
  const isProd = e.NODE_ENV === 'production';
  return Object.freeze({
    env: e.NODE_ENV,
    isProd,
    isTest: e.NODE_ENV === 'test',
    port: e.PORT,
    appUrl: e.APP_URL.replace(/\/$/, ''),
    databaseUrl: e.DATABASE_URL,
    encryptionKey: decodeKey(e.ENCRYPTION_KEY),
    session: {
      idleMs: e.SESSION_IDLE_MINUTES * 60 * 1000,
      maxAgeMs: e.SESSION_MAX_DAYS * 24 * 60 * 60 * 1000,
    },
    cookieSecure: e.COOKIE_SECURE === undefined ? isProd : e.COOKIE_SECURE === 'true',
    trustProxy: parseTrustProxy(e.TRUST_PROXY),
    registrationEnabled: e.REGISTRATION_ENABLED,
    uploadDir: path.isAbsolute(e.UPLOAD_DIR) ? e.UPLOAD_DIR : path.resolve(SERVER_ROOT, e.UPLOAD_DIR),
    maxUploadBytes: e.MAX_UPLOAD_MB * 1024 * 1024,
    maxBackupBytes: e.MAX_BACKUP_MB * 1024 * 1024,
    storageQuotaBytes: e.STORAGE_QUOTA_MB * 1024 * 1024,
    rateLimit: {
      authMax: e.AUTH_RATE_LIMIT_MAX,
      authWindowMs: e.AUTH_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
      apiMax: e.API_RATE_LIMIT_MAX,
    },
    lockout: { maxFailed: e.MAX_FAILED_LOGINS, durationMs: e.LOCKOUT_MINUTES * 60 * 1000 },
    passwordResetMs: e.PASSWORD_RESET_MINUTES * 60 * 1000,
    trashRetentionMs: e.TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    schedulerIntervalMs: e.SCHEDULER_INTERVAL_MINUTES * 60 * 1000,
    smtp: e.SMTP_HOST
      ? { host: e.SMTP_HOST, port: e.SMTP_PORT, secure: e.SMTP_SECURE, user: e.SMTP_USER, pass: e.SMTP_PASS }
      : null,
    mailFrom: e.MAIL_FROM,
    logLevel: e.LOG_LEVEL,
    serveClient: e.SERVE_CLIENT,
    serverRoot: SERVER_ROOT,
    storageDriver: e.STORAGE_DRIVER,
    cronSecret: e.CRON_SECRET || null,
    billing: (() => {
      const plans = { monthly: e.PAYSTACK_PLAN_MONTHLY || null, annually: e.PAYSTACK_PLAN_YEARLY || null };
      const enabled = Boolean(e.PAYSTACK_SECRET_KEY && (plans.monthly || plans.annually));
      return {
        enabled,
        secretKey: e.PAYSTACK_SECRET_KEY || null,
        webhookSecret: e.PAYSTACK_WEBHOOK_SECRET || null,
        testMode: Boolean(e.PAYSTACK_SECRET_KEY?.startsWith('sk_test_')),
        apiUrl: e.PAYSTACK_API_URL.replace(/\/$/, ''),
        plans,
        // Without billing, everyone gets STORAGE_QUOTA_MB (self-hosted personal use).
        freeQuotaBytes: (enabled ? e.FREE_STORAGE_MB : e.STORAGE_QUOTA_MB) * 1024 * 1024,
        premiumQuotaBytes: e.PREMIUM_STORAGE_MB * 1024 * 1024,
      };
    })(),
    isServerless: Boolean(source.VERCEL),
  });
}

module.exports = loadConfig();
