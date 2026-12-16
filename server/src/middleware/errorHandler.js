'use strict';

const multer = require('multer');
const config = require('../config/env');
const logger = require('../lib/logger');
const { AppError } = require('../lib/errors');

function toAppError(err) {
  if (err instanceof AppError) return err;

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return new AppError(413, `File is too large (max ${Math.round(config.maxUploadBytes / 1048576)} MB)`, 'FILE_TOO_LARGE');
    }
    return new AppError(400, 'Invalid file upload', 'UPLOAD_ERROR');
  }

  // body-parser errors
  if (err.type === 'entity.parse.failed') return new AppError(400, 'Malformed JSON body', 'BAD_JSON');
  if (err.type === 'entity.too.large') return new AppError(413, 'Request body is too large', 'PAYLOAD_TOO_LARGE');

  // Prisma known errors
  if (err.code === 'P2002') return new AppError(409, 'A record with this value already exists', 'CONFLICT');
  if (err.code === 'P2025') return new AppError(404, 'Not found', 'NOT_FOUND');
  if (err.code === 'P2003') return new AppError(400, 'Related record does not exist', 'BAD_REFERENCE');

  return null;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  const known = toAppError(err);
  if (known) {
    if (known.status >= 500) logger.error(known.message, { errorCode: known.code });
    return res.status(known.status).json({
      error: { code: known.code, message: known.message, ...(known.details ? { details: known.details } : {}) },
    });
  }

  // Unexpected: log type and stack (dev only) – never the request body or user data.
  logger.error(`Unhandled error on ${req.method} ${(req.originalUrl || '').split('?')[0]}`, {
    errorName: err.name,
    errorCode: err.code,
    ...(config.isProd ? {} : { stack: err.stack }),
  });
  if (res.headersSent) return res.end();
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
}

function notFoundHandler(_req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
}

module.exports = { errorHandler, notFoundHandler };
