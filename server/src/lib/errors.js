'use strict';

class AppError extends Error {
  constructor(status, message, code = 'ERROR', details = undefined) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (message = 'Invalid request', details) => new AppError(400, message, 'BAD_REQUEST', details);
const unauthorized = (message = 'Authentication required', code = 'UNAUTHENTICATED') =>
  new AppError(401, message, code);
const forbidden = (message = 'You do not have access to this resource') => new AppError(403, message, 'FORBIDDEN');
const notFound = (message = 'Not found') => new AppError(404, message, 'NOT_FOUND');
const conflict = (message = 'Conflict') => new AppError(409, message, 'CONFLICT');
const payloadTooLarge = (message = 'Payload too large') => new AppError(413, message, 'PAYLOAD_TOO_LARGE');
const unsupported = (message = 'Unsupported file type') => new AppError(415, message, 'UNSUPPORTED_MEDIA_TYPE');
const locked = (message = 'Account temporarily locked') => new AppError(423, message, 'ACCOUNT_LOCKED');
const tooMany = (message = 'Too many requests, please try again later') => new AppError(429, message, 'RATE_LIMITED');

module.exports = {
  AppError,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  payloadTooLarge,
  unsupported,
  locked,
  tooMany,
};
