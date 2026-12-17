'use strict';

/**
 * Scheduled maintenance for serverless hosts (Vercel Cron), which have no
 * long-running process to keep a timer. Vercel calls GET /api/cron/daily with
 * "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET the route is off.
 */

const config = require('../../config/env');
const logger = require('../../lib/logger');
const { safeEqual } = require('../../lib/crypto');

function register(api) {
  api.get('/cron/daily', async (req, res) => {
    if (!config.cronSecret) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
    }
    if (!safeEqual(req.get('authorization') || '', `Bearer ${config.cronSecret}`)) {
      return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid cron credentials' } });
    }
    const scheduler = require('../../jobs/scheduler');
    const results = await scheduler.runOnce();
    logger.info('Daily maintenance finished', { tasks: Object.keys(results).length });
    return res.json({ ok: true, results });
  });
}

module.exports = { register };
