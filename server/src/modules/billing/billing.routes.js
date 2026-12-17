'use strict';

const express = require('express');
const { z } = require('zod');
const logger = require('../../lib/logger');
const { validate } = require('../../middleware/validate');
const { requireAuth } = require('../../middleware/auth');
const billing = require('./billing.service');
const { verifyWebhookSignature } = require('./paystack.client');

const checkoutBody = z.object({ interval: z.enum(['monthly', 'annually'], { error: 'Choose monthly or yearly billing' }) });
const verifyBody = z.object({ reference: z.string().trim().regex(/^[A-Za-z0-9.=-]{6,100}$/, 'Invalid payment reference') });

function register(api, limiters) {
  const router = express.Router();

  router.get('/', requireAuth, async (req, res) => res.json(await billing.summary(req.user.id)));

  router.post('/checkout', requireAuth, limiters.auth, validate({ body: checkoutBody }), async (req, res) => {
    res.json(await billing.startCheckout(req.user.id, req.valid.body.interval));
  });

  router.post('/verify', requireAuth, limiters.auth, validate({ body: verifyBody }), async (req, res) => {
    res.json(await billing.verifyForUser(req.user.id, req.valid.body.reference));
  });

  router.post('/cancel', requireAuth, limiters.auth, async (req, res) => {
    res.json(await billing.cancel(req.user.id));
  });

  router.post('/manage', requireAuth, limiters.auth, async (req, res) => {
    res.json({ link: await billing.manageLink(req.user.id) });
  });

  // Paystack → KeepSafe. No session or CSRF token: authenticity comes from the
  // HMAC signature over the raw body (see paystack.client.js).
  router.post('/webhook', async (req, res) => {
    if (!verifyWebhookSignature(req.rawBody, req.headers)) {
      logger.warn('Rejected a webhook with an invalid signature');
      return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature' } });
    }
    const { event, data } = req.body || {};
    try {
      const result = await billing.handleWebhookEvent(event, data);
      logger.info(`Paystack webhook ${String(event).slice(0, 40)} ${result.handled ? 'applied' : 'ignored'}`);
      return res.json({ received: true });
    } catch (err) {
      // A 5xx makes Paystack retry later; every handler is idempotent.
      logger.error('Paystack webhook processing failed', { errorName: err.name, errorCode: err.code });
      return res.status(500).json({ error: { code: 'WEBHOOK_FAILED', message: 'Processing failed' } });
    }
  });

  api.use('/billing', router);
}

module.exports = { register };
