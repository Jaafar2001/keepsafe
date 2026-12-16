'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const config = require('../config/env');

function createAdapter(url) {
  if (/^postgres(ql)?:\/\//i.test(url)) {
    const { PrismaPg } = require('@prisma/adapter-pg');
    return new PrismaPg({ connectionString: url });
  }
  const { PrismaBetterSQLite3 } = require('@prisma/adapter-better-sqlite3');
  const raw = url.replace(/^file:/, '').split('?')[0];
  const file = path.isAbsolute(raw) ? raw : path.resolve(config.serverRoot, raw);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return new PrismaBetterSQLite3({ url: `file:${file}` });
}

function createClient() {
  try {
    return new PrismaClient({
      adapter: createAdapter(config.databaseUrl),
      log: config.isProd ? [] : [{ level: 'warn', emit: 'stdout' }],
      errorFormat: 'minimal',
    });
  } catch (err) {
    if (/not compatible with the provider/.test(err.message)) {
      err.message += '\nThe Prisma Client was generated for a different database. Run `npm run db:generate` in server/.';
    }
    throw err;
  }
}

const prisma = createClient();

module.exports = prisma;
