'use strict';

const { z } = require('zod');

const email = z
  .string({ error: 'Email is required' })
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email({ error: 'Enter a valid email address' }));

const password = z
  .string({ error: 'Password is required' })
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  // bcrypt only uses the first 72 bytes; refuse longer input rather than silently truncating it.
  .refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'Password is too long (72 bytes at most)')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must contain letters and numbers');

const name = z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(80, 'Name is too long');

const id = z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/, 'Invalid id');
const idParams = z.object({ id });

const optionalDate = z
  .union([z.null(), z.literal(''), z.coerce.date({ error: 'Invalid date' })])
  .optional()
  .transform((v) => (v === '' ? null : v));

module.exports = { email, password, name, id, idParams, optionalDate };
