'use strict';

const { z } = require('zod');
const { id, optionalDate } = require('../../lib/schemas');

const ITEM_TYPES = ['document', 'note', 'link', 'image', 'code', 'date', 'location'];
const FILE_TYPES = ['any', 'none', 'pdf', 'image', 'document', 'spreadsheet', 'text', 'archive'];
const SORTS = ['newest', 'oldest', 'updated', 'title_asc', 'title_desc', 'expiring'];
const VIEWS = ['active', 'archived', 'trash'];

const optionalText = (max, label) =>
  z
    .string()
    .max(max, `${label} must be at most ${max} characters`)
    .nullable()
    .optional()
    .transform((v) => (typeof v === 'string' && v.trim() === '' ? null : v));

// Only http(s) links are stored, so a saved link can never become a javascript: URL.
const url = z
  .string()
  .trim()
  .max(2048, 'URL is too long')
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => {
    if (v === null || v === undefined) return true;
    try {
      const parsed = new URL(v);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Enter a valid http(s) URL');

const tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(40, 'Tags must be at most 40 characters')
  .regex(/^[\p{L}\p{N} _.+#-]+$/u, 'Tags may contain letters, numbers, spaces and - _ . + #');

const fields = {
  type: z.enum(ITEM_TYPES, { error: 'Choose an item type' }),
  title: z.string({ error: 'Title is required' }).trim().min(1, 'Title is required').max(200, 'Title is too long'),
  description: optionalText(5000, 'Description'),
  content: optionalText(100000, 'Content'),
  url,
  storageLocation: optionalText(500, 'Storage location'),
  language: z.string().trim().max(40).nullable().optional(),
  categoryId: id.nullable().optional(),
  tags: z
    .array(tag)
    .max(20, 'At most 20 tags')
    .optional()
    .transform((v) => (v ? [...new Set(v)] : v)),
  eventDate: optionalDate,
  expiresAt: optionalDate,
  isFavorite: z.boolean().optional(),
};

const createItem = z.object(fields).superRefine((v, ctx) => {
  if (v.type === 'link' && !v.url) ctx.addIssue({ code: 'custom', path: ['url'], message: 'A link needs a URL' });
  if (v.type === 'date' && !v.eventDate) {
    ctx.addIssue({ code: 'custom', path: ['eventDate'], message: 'Choose the date to remember' });
  }
  if (v.type === 'location' && !v.storageLocation) {
    ctx.addIssue({ code: 'custom', path: ['storageLocation'], message: 'Describe where the item is kept' });
  }
});

const updateItem = z
  .object(fields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  type: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : undefined))
    .pipe(z.array(z.enum(ITEM_TYPES)).optional()),
  categoryId: z.union([id, z.literal('none')]).optional(),
  tag: tag.optional(),
  favorite: bool.optional(),
  view: z.enum(VIEWS).default('active'),
  fileType: z.enum(FILE_TYPES).optional(),
  dateField: z.enum(['created', 'updated', 'expires', 'event']).default('created'),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  sort: z.enum(SORTS).default('newest'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

const favoriteBody = z.object({ isFavorite: z.boolean().optional() });

module.exports = { ITEM_TYPES, FILE_TYPES, SORTS, createItem, updateItem, listQuery, favoriteBody };
