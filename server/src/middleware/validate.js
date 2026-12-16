'use strict';

const { badRequest } = require('../lib/errors');

/**
 * Validate request parts with Zod schemas. Parsed (and coerced/trimmed) values
 * are placed on `req.valid.{body,query,params}`; handlers must read from there.
 */
function validate(schemas) {
  return (req, _res, next) => {
    req.valid = req.valid || {};
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((issue) => ({
          field: issue.path.join('.') || part,
          message: issue.message,
        }));
        return next(badRequest(details[0]?.message || 'Invalid request', details));
      }
      req.valid[part] = result.data;
    }
    return next();
  };
}

module.exports = { validate };
