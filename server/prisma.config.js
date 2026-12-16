'use strict';

/**
 * Prisma CLI configuration.
 *
 * KeepSafe runs Prisma entirely through driver adapters (no native query-engine
 * binary): better-sqlite3 for SQLite and node-postgres for PostgreSQL. The CLI
 * uses the same adapters, so `prisma generate` and `prisma migrate diff` work
 * offline and behind restrictive firewalls.
 *
 * Normally you don't call Prisma directly – use `node scripts/db.js …`.
 */

const path = require('node:path');
const { defineConfig } = require('prisma/config');

const url = process.env.DATABASE_URL || 'file:./data/keepsafe.db';
const isPostgres = /^postgres(ql)?:\/\//i.test(url);
const provider = isPostgres ? 'postgresql' : 'sqlite';

module.exports = defineConfig({
  experimental: { adapter: true },
  engine: 'js',
  schema: path.join(__dirname, 'prisma', '.build', `schema.${provider}.prisma`),
  async adapter() {
    if (isPostgres) {
      const { PrismaPg } = require('@prisma/adapter-pg');
      return new PrismaPg({ connectionString: url });
    }
    const { PrismaBetterSQLite3 } = require('@prisma/adapter-better-sqlite3');
    const raw = url.replace(/^file:/, '').split('?')[0];
    const file = path.isAbsolute(raw) ? raw : path.resolve(__dirname, raw);
    require('node:fs').mkdirSync(path.dirname(file), { recursive: true });
    return new PrismaBetterSQLite3({ url: `file:${file}` });
  },
});
