'use strict';

/**
 * Thin Paystack REST client (https://paystack.com/docs/api/).
 * Only the server talks to Paystack, with the secret key. Card details never
 * reach KeepSafe: customers pay on Paystack's hosted checkout page.
 */

const crypto = require('node:crypto');
const config = require('../../config/env');
const logger = require('../../lib/logger');
const { AppError } = require('../../lib/errors');

const TIMEOUT_MS = 15000;

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`${config.billing.apiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.billing.secretKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    logger.error('Paystack request failed', { errorName: err.name, route: path.split('/')[1] });
    throw new AppError(502, "We couldn't reach the payment provider. Please try again in a moment.", 'PAYMENT_PROVIDER_ERROR');
  }
  const json = await res.json().catch(() => null);
  if (res.status === 404) return null;
  if (!res.ok || !json || json.status !== true) {
    logger.error('Paystack returned an error', { statusCode: res.status, route: path.split('/')[1] });
    throw new AppError(502, 'The payment provider returned an error. Please try again.', 'PAYMENT_PROVIDER_ERROR');
  }
  return json.data;
}

const enc = encodeURIComponent;

module.exports = {
  initializeTransaction: (body) => call('POST', '/transaction/initialize', body),
  verifyTransaction: (reference) => call('GET', `/transaction/verify/${enc(reference)}`),
  fetchPlan: (code) => call('GET', `/plan/${enc(code)}`),
  fetchSubscription: (code) => call('GET', `/subscription/${enc(code)}`),
  listSubscriptions: (customerId) => call('GET', `/subscription?customer=${enc(customerId)}&perPage=50`),
  disableSubscription: (code, token) => call('POST', '/subscription/disable', { code, token }),
  manageLink: (code) => call('GET', `/subscription/${enc(code)}/manage/link`),
};

/* ---------------- webhook signatures ---------------- */

const TOLERANCE_SECONDS = 300;

function timingSafeHexEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * Verify a Paystack webhook. Supports both schemes Paystack documents:
 *  - "Paystack-Signature: t=<unix>,v1=<key id>:<hex>"  – HMAC-SHA512 over "<t>.<raw body>"
 *    with the whsec_ signing secret, rejected if t is more than 5 minutes off;
 *  - "X-Paystack-Signature: <hex>" (deprecated) – HMAC-SHA512 of the raw body with the secret key.
 * The raw request bytes are used, never re-serialised JSON.
 */
function verifyWebhookSignature(rawBody, headers, now = Date.now()) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) return false;
  const { secretKey, webhookSecret } = config.billing;

  const modern = headers['paystack-signature'];
  if (webhookSecret && typeof modern === 'string') {
    const parts = modern.split(',').map((p) => p.trim());
    const t = parts.find((p) => p.startsWith('t='))?.slice(2);
    const timestamp = Number(t);
    if (!Number.isInteger(timestamp) || Math.abs(now / 1000 - timestamp) > TOLERANCE_SECONDS) return false;
    const expected = crypto.createHmac('sha512', webhookSecret).update(`${t}.`).update(rawBody).digest('hex');
    return parts
      .filter((p) => p.startsWith('v1='))
      .map((p) => p.slice(3).split(':').pop())
      .some((sig) => /^[0-9a-f]{128}$/.test(sig) && timingSafeHexEqual(sig, expected));
  }

  const legacy = headers['x-paystack-signature'];
  if (secretKey && typeof legacy === 'string' && /^[0-9a-f]{128}$/i.test(legacy)) {
    const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
    return timingSafeHexEqual(legacy.toLowerCase(), expected);
  }
  return false;
}

module.exports.verifyWebhookSignature = verifyWebhookSignature;
