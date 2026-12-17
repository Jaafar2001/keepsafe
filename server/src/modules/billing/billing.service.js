'use strict';

/**
 * Subscriptions with Paystack.
 *
 * Trust model: nothing from the browser or from a webhook body is trusted on
 * its own. Payments are confirmed with GET /transaction/verify, and subscription
 * state is always re-fetched from Paystack's API before it's stored. That makes
 * every handler idempotent, so duplicate or replayed webhooks are harmless.
 *
 * Access: Premium lasts until currentPeriodEnd (+ a short grace period for
 * renewals that are still being charged). Cancelling stops renewal but keeps
 * the time already paid for.
 */

const crypto = require('node:crypto');
const config = require('../../config/env');
const prisma = require('../../lib/prisma');
const logger = require('../../lib/logger');
const { encryptField, decryptField } = require('../../lib/crypto');
const { AppError, badRequest, conflict, notFound } = require('../../lib/errors');
const paystack = require('./paystack.client');

const DAY_MS = 24 * 60 * 60 * 1000;
const RENEWAL_GRACE_MS = 3 * DAY_MS;
const PLAN_CACHE_MS = 10 * 60 * 1000;
const PREMIUM_STATUSES = new Set(['active', 'non-renewing', 'attention']);

const disabled = () => new AppError(404, 'Billing is not enabled on this server.', 'BILLING_DISABLED');

/* ---------------- plans ---------------- */

function intervalForPlanCode(code) {
  const { plans } = config.billing;
  if (code && code === plans.monthly) return 'monthly';
  if (code && code === plans.annually) return 'annually';
  return null;
}

const planCodeOf = (plan) => (typeof plan === 'string' ? plan : plan?.plan_code || null);

let planCache = { at: 0, plans: null };
async function listPlans() {
  if (!config.billing.enabled) return [];
  if (planCache.plans && Date.now() - planCache.at < PLAN_CACHE_MS) return planCache.plans;
  const entries = Object.entries(config.billing.plans).filter(([, code]) => code);
  const plans = [];
  for (const [interval, code] of entries) {
    const p = await paystack.fetchPlan(code);
    if (p) plans.push({ interval, code, name: p.name, amount: p.amount, currency: p.currency || 'NGN' });
  }
  planCache = { at: Date.now(), plans };
  return plans;
}

function addInterval(date, interval) {
  const d = new Date(date);
  if (interval === 'annually') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

/* ---------------- entitlements ---------------- */

function isPremium(user, now = Date.now()) {
  if (!config.billing.enabled) return false;
  if (user.plan !== 'premium' || !user.currentPeriodEnd) return false;
  return new Date(user.currentPeriodEnd).getTime() + RENEWAL_GRACE_MS > now;
}

function quotaFor(user) {
  return isPremium(user) ? config.billing.premiumQuotaBytes : config.billing.freeQuotaBytes;
}

const billingSelect = {
  id: true,
  email: true,
  plan: true,
  billingStatus: true,
  billingInterval: true,
  currentPeriodEnd: true,
  paystackCustomerCode: true,
  paystackSubscriptionCode: true,
  paystackEmailTokenEnc: true,
};

const loadUser = (userId) => prisma.user.findUniqueOrThrow({ where: { id: userId }, select: billingSelect });

async function summary(userId) {
  const user = await loadUser(userId);
  const premium = isPremium(user);
  const agg = await prisma.attachment.aggregate({ where: { userId }, _sum: { size: true } });
  const base = {
    enabled: config.billing.enabled,
    testMode: config.billing.testMode,
    plan: premium ? 'premium' : 'free',
    storage: { used: agg._sum.size || 0, quota: quotaFor(user) },
    quotas: { free: config.billing.freeQuotaBytes, premium: config.billing.premiumQuotaBytes },
  };
  if (!config.billing.enabled) return base;

  const [plans, payments] = await Promise.all([
    listPlans().catch(() => []),
    prisma.payment.findMany({
      where: { userId, status: { not: 'pending' } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { reference: true, interval: true, amount: true, currency: true, status: true, paidAt: true, createdAt: true },
    }),
  ]);
  return {
    ...base,
    status: premium ? user.billingStatus : null,
    interval: premium ? user.billingInterval : null,
    currentPeriodEnd: premium ? user.currentPeriodEnd : null,
    renews: premium && user.billingStatus === 'active',
    canCancel: premium && user.billingStatus === 'active' && Boolean(user.paystackSubscriptionCode && user.paystackEmailTokenEnc),
    canManage: Boolean(user.paystackSubscriptionCode),
    plans,
    payments,
  };
}

/* ---------------- checkout ---------------- */

async function startCheckout(userId, interval) {
  if (!config.billing.enabled) throw disabled();
  const planCode = config.billing.plans[interval];
  if (!planCode) throw badRequest('That billing option is not available.');
  const user = await loadUser(userId);
  if (isPremium(user) && user.billingStatus === 'active') {
    throw conflict('You already have Premium. Manage or cancel it from this page.');
  }

  const plan = (await listPlans()).find((p) => p.code === planCode);
  if (!plan) throw new AppError(502, 'This plan could not be loaded from the payment provider.', 'PAYMENT_PROVIDER_ERROR');

  // Paystack references allow letters, digits, "-", "." and "=".
  const reference = `ks-${crypto.randomBytes(12).toString('hex')}`;
  await prisma.payment.create({ data: { userId, reference, planCode, interval, status: 'pending' } });

  const data = await paystack.initializeTransaction({
    email: user.email,
    amount: String(plan.amount), // ignored by Paystack when a plan is set, but required
    plan: planCode,
    reference,
    callback_url: `${config.appUrl}/billing`,
    metadata: JSON.stringify({ userId, interval, app: 'keepsafe' }),
  });

  const url = data?.authorization_url;
  if (!url || !/^https:\/\/([a-z0-9-]+\.)*paystack\.(com|co)\//i.test(url)) {
    throw new AppError(502, 'The payment provider returned an unexpected checkout link.', 'PAYMENT_PROVIDER_ERROR');
  }
  return { authorizationUrl: url, reference };
}

/* ---------------- confirming payments ---------------- */

function parseMetadata(metadata) {
  if (!metadata) return {};
  if (typeof metadata === 'object') return metadata;
  try {
    return JSON.parse(metadata);
  } catch {
    return {};
  }
}

/**
 * Confirm a payment with Paystack and apply it. Safe to call repeatedly.
 * Returns the stored payment status.
 */
async function confirmPayment(payment, user) {
  if (payment.status === 'success') return 'success';
  const data = await paystack.verifyTransaction(payment.reference);
  if (!data) return payment.status;

  const status = String(data.status || '').toLowerCase();
  if (status === 'failed' || status === 'abandoned' || status === 'reversed') {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: status === 'reversed' ? 'failed' : status } });
    return status;
  }
  if (status !== 'success') return 'pending';

  // Everything must match what we created: plan, account and email.
  const planCode = planCodeOf(data.plan) || planCodeOf(data.plan_object);
  const meta = parseMetadata(data.metadata);
  const email = String(data.customer?.email || '').toLowerCase();
  if (planCode !== payment.planCode || email !== user.email || (meta.userId && meta.userId !== user.id)) {
    logger.warn('Payment verification mismatch', { paymentId: payment.id });
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });
    return 'failed';
  }

  const paidAt = data.paid_at || data.paidAt ? new Date(data.paid_at || data.paidAt) : new Date();
  const interval = intervalForPlanCode(planCode);
  const existingEnd = user.currentPeriodEnd && isPremium(user) ? new Date(user.currentPeriodEnd) : null;
  const provisionalEnd = addInterval(existingEnd && existingEnd > paidAt ? existingEnd : paidAt, interval);

  await prisma.$transaction([
    prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'success', paidAt, amount: Number(data.amount) || null, currency: data.currency || null },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: {
        plan: 'premium',
        billingStatus: 'active',
        billingInterval: interval,
        currentPeriodEnd: provisionalEnd,
        ...(data.customer?.customer_code ? { paystackCustomerCode: data.customer.customer_code } : {}),
      },
    }),
  ]);

  // The subscription itself is created asynchronously; link it if it already exists.
  if (data.customer?.id) {
    const subs = await paystack.listSubscriptions(data.customer.id).catch(() => null);
    const match = Array.isArray(subs)
      ? subs.find((s) => planCodeOf(s.plan) === planCode && PREMIUM_STATUSES.has(s.status))
      : null;
    if (match?.subscription_code) await syncSubscription(user.id, match.subscription_code);
  }
  return 'success';
}

async function verifyForUser(userId, reference) {
  if (!config.billing.enabled) throw disabled();
  const payment = await prisma.payment.findFirst({ where: { reference, userId } });
  if (!payment) throw notFound('Payment not found');
  const user = await loadUser(userId);
  const status = await confirmPayment(payment, user);
  return { status, billing: await summary(userId) };
}

/* ---------------- subscriptions ---------------- */

/** Re-fetch a subscription from Paystack and store its state on its owner. */
async function syncSubscription(userId, subscriptionCode) {
  const sub = await paystack.fetchSubscription(subscriptionCode);
  if (!sub) return null;
  const planCode = planCodeOf(sub.plan);
  const interval = intervalForPlanCode(planCode);
  if (!interval) return null; // not one of KeepSafe's plans

  const user = await loadUser(userId);
  const customerEmail = String(sub.customer?.email || '').toLowerCase();
  if (customerEmail && customerEmail !== user.email) {
    logger.warn('Subscription email does not match account', { userId });
    return null;
  }
  const nextPayment = sub.next_payment_date ? new Date(sub.next_payment_date) : null;
  const status = String(sub.status || '').toLowerCase();

  await prisma.user.update({
    where: { id: userId },
    data: {
      plan: 'premium',
      billingStatus: status || null,
      billingInterval: interval,
      paystackSubscriptionCode: sub.subscription_code,
      ...(sub.email_token ? { paystackEmailTokenEnc: encryptField(sub.email_token, userId) } : {}),
      ...(sub.customer?.customer_code ? { paystackCustomerCode: sub.customer.customer_code } : {}),
      // Keep the paid-up period when Paystack stops reporting a next payment (cancelled/completed).
      ...(nextPayment && PREMIUM_STATUSES.has(status) ? { currentPeriodEnd: nextPayment } : {}),
    },
  });
  return status;
}

async function cancel(userId) {
  if (!config.billing.enabled) throw disabled();
  const user = await loadUser(userId);
  if (!user.paystackSubscriptionCode || !user.paystackEmailTokenEnc) {
    throw badRequest('There is no active subscription to cancel.');
  }
  await paystack.disableSubscription(user.paystackSubscriptionCode, decryptField(user.paystackEmailTokenEnc, userId));
  await syncSubscription(userId, user.paystackSubscriptionCode);
  // Paystack may report the status a moment later; make the intent visible now.
  await prisma.user.updateMany({
    where: { id: userId, billingStatus: 'active' },
    data: { billingStatus: 'non-renewing' },
  });
  return summary(userId);
}

async function manageLink(userId) {
  if (!config.billing.enabled) throw disabled();
  const user = await loadUser(userId);
  if (!user.paystackSubscriptionCode) throw badRequest('There is no subscription to manage yet.');
  const data = await paystack.manageLink(user.paystackSubscriptionCode);
  if (!data?.link || !/^https:\/\/([a-z0-9-]+\.)*paystack\.(com|co)\//i.test(data.link)) {
    throw new AppError(502, 'The payment provider returned an unexpected link.', 'PAYMENT_PROVIDER_ERROR');
  }
  return data.link;
}

/* ---------------- webhooks ---------------- */

/** Find the KeepSafe account a Paystack event belongs to. */
async function findUserForEvent(data) {
  const subscriptionCode = data?.subscription_code || data?.subscription?.subscription_code;
  const customerCode = data?.customer?.customer_code;
  if (subscriptionCode) {
    const u = await prisma.user.findUnique({ where: { paystackSubscriptionCode: subscriptionCode }, select: { id: true } });
    if (u) return { userId: u.id, subscriptionCode };
  }
  if (customerCode) {
    const u = await prisma.user.findUnique({ where: { paystackCustomerCode: customerCode }, select: { id: true } });
    if (u) return { userId: u.id, subscriptionCode };
  }
  const email = String(data?.customer?.email || '').toLowerCase();
  if (email) {
    const u = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (u) return { userId: u.id, subscriptionCode };
  }
  // Minimal payload: ask Paystack who owns the subscription.
  if (subscriptionCode && !customerCode && !email) {
    const sub = await paystack.fetchSubscription(subscriptionCode);
    if (sub?.customer) return findUserForEvent({ subscription_code: subscriptionCode, customer: sub.customer });
  }
  return { userId: null, subscriptionCode };
}

async function handleWebhookEvent(event, data) {
  if (!config.billing.enabled || typeof event !== 'string') return { handled: false };

  if (event === 'charge.success' && data?.reference) {
    const reference = String(data.reference).slice(0, 100);
    const payment = await prisma.payment.findUnique({ where: { reference } });
    if (payment) {
      const user = await loadUser(payment.userId);
      await confirmPayment(payment, user);
      return { handled: true };
    }
    // A renewal charge (Paystack-initiated): confirm it, record it, refresh the subscription.
    const verified = await paystack.verifyTransaction(reference);
    const planCode = planCodeOf(verified?.plan) || planCodeOf(verified?.plan_object);
    if (!verified || String(verified.status).toLowerCase() !== 'success' || !intervalForPlanCode(planCode)) {
      return { handled: false };
    }
    const { userId, subscriptionCode } = await findUserForEvent(verified);
    if (!userId) return { handled: false };
    await prisma.payment.upsert({
      where: { reference },
      update: {},
      create: {
        userId,
        reference,
        planCode,
        interval: intervalForPlanCode(planCode),
        amount: Number(verified.amount) || null,
        currency: verified.currency || null,
        status: 'success',
        paidAt: verified.paid_at ? new Date(verified.paid_at) : new Date(),
      },
    });
    const user = await loadUser(userId);
    const code = subscriptionCode || user.paystackSubscriptionCode;
    if (code) await syncSubscription(userId, code);
    else {
      await prisma.user.update({
        where: { id: userId },
        data: { plan: 'premium', billingStatus: 'active', currentPeriodEnd: addInterval(new Date(), intervalForPlanCode(planCode)) },
      });
    }
    return { handled: true };
  }

  if (event.startsWith('subscription.') || event.startsWith('invoice.')) {
    const { userId, subscriptionCode } = await findUserForEvent(data);
    if (!userId || !subscriptionCode) return { handled: false };
    await syncSubscription(userId, subscriptionCode);
    return { handled: true };
  }

  return { handled: false };
}

/** Scheduler: mark checkouts that were never completed. */
async function expireStalePayments() {
  const { count } = await prisma.payment.updateMany({
    where: { status: 'pending', createdAt: { lt: new Date(Date.now() - 2 * DAY_MS) } },
    data: { status: 'abandoned' },
  });
  return count;
}

function resetPlanCache() {
  planCache = { at: 0, plans: null };
}

module.exports = {
  isPremium,
  quotaFor,
  summary,
  listPlans,
  startCheckout,
  verifyForUser,
  confirmPayment,
  syncSubscription,
  cancel,
  manageLink,
  handleWebhookEvent,
  expireStalePayments,
  intervalForPlanCode,
  resetPlanCache,
};
