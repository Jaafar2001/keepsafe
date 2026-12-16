#!/usr/bin/env node
'use strict';

/**
 * Creates server/.env from .env.example (if missing) and fills in ENCRYPTION_KEY.
 * Never replaces an existing key – doing so would make stored data unreadable.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');
const examplePath = path.join(root, '.env.example');

if (!fs.existsSync(envPath)) {
  fs.copyFileSync(examplePath, envPath);
  fs.chmodSync(envPath, 0o600);
  console.log('Created server/.env from .env.example');
}

let content = fs.readFileSync(envPath, 'utf8');
const match = content.match(/^ENCRYPTION_KEY=(.*)$/m);
if (match && match[1].trim()) {
  console.log('ENCRYPTION_KEY already set – leaving it unchanged.');
} else {
  const key = crypto.randomBytes(32).toString('base64');
  content = match ? content.replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${key}`) : `${content}\nENCRYPTION_KEY=${key}\n`;
  fs.writeFileSync(envPath, content, { mode: 0o600 });
  console.log('Generated a new ENCRYPTION_KEY in server/.env. Back it up somewhere safe!');
}
