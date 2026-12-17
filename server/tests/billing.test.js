'use strict';

/**
 * Paystack subscriptions, tested against an in-process fake of the Paystack API.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { setup, teardown, registerUser, createClient } = require('./helpers');

const SECRET = 'sk_test_fakesecret123';
const WHSEC = 'whsec_fakesigningsecret';
const PLANS = {
  PLN_month1: { plan_code: 'PLN_month1', name: 'KeepSafe Premium (Monthly)', amount: 150000, interval: 'monthly', currency: 'NGN' },
  PLN_year1: { plan_code: 'PLN_year1', name: 'KeepSafe Premium (Yearly)', amount: 1500000, interval: 'annually', currency: 'NGN' },
};

/* ---------------- fake Paystack ---------------- */

const fake = { transactions: new Map(), subscriptions: new Map(), requests: [], nextCustomerId: 1000 };
const customers = new Map(); // email -> customer

function customerFor(email) {
  if (!customers.has(email)) {
    const id = fake.nextCustomerId++;
    customers.set(email, { id, email, customer_code: `CUS_${id}` });
  }
  return customers.get(email);
}

fake.pay = (reference, overrides = {}) => {
  const t = fake.transactions.get(reference);
  Object.assign(t, { status: 'success', paid_at: new Date().toISOString() }, overrides);
  return t;
};
fake.createSubscription = (email, planCode, extra = {}) => {
  const code = `SUB_${crypto.randomBytes(4).toString('hex')}`;
  const sub = {
    subscription_code: code,
    email_token: `tok_${crypto.randomBytes(4).toString('hex')}`,
    status: 'active',
    next_payment_date: new Date(Date.now() + 30 * 86400000).toISOString(),
    plan: { ...PLANS[planCode] },
    customer: customerFor(email),
    ...extra,
  };
  fake.subscriptions.set(code, sub);
  return sub;
};

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  const url = new URL(req.url, 'http://x');
  fake.requests.push({ method: req.method, path: url.pathname, query: url.search, body, auth: req.headers.authorization });
  const send = (status, data, ok = true) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: ok, message: ok ? 'ok' : 'error', data }));
  };
  if (req.headers.authorization !== `Bearer ${SECRET}`) return send(401, null, false);

  let m;
  if (req.method === 'GET' && (m = url.pathname.match(/^\/plan\/(.+)$/))) {
    return PLANS[m[1]] ? send(200, PLANS[m[1]]) : send(404, null, false);
  }
  if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
    fake.transactions.set(body.reference, {
      reference: body.reference,
      status: 'ongoing',
      amount: PLANS[body.plan]?.amount,
      currency: 'NGN',
      plan: body.plan,
      metadata: body.metadata,
      callback_url: body.callback_url,
      customer: customerFor(body.email),
    });
    return send(200, { authorization_url: `https://checkout.paystack.com/${body.reference}`, access_code: 'ac', reference: body.reference });
  }
  if (req.method === 'GET' && (m = url.pathname.match(/^\/transaction\/verify\/(.+)$/))) {
    const t = fake.transactions.get(decodeURIComponent(m[1]));
    return t ? send(200, t) : send(404, null, false);
  }
  if (req.method === 'GET' && url.pathname === '/subscription') {
    const id = Number(url.searchParams.get('customer'));
    return send(200, [...fake.subscriptions.values()].filter((s) => s.customer.id === id));
  }
  if (req.method === 'POST' && url.pathname === '/subscription/disable') {
    const sub = fake.subscriptions.get(body.code);
    if (!sub || sub.email_token !== body.token) return send(400, null, false);
    sub.status = 'non-renewing';
    sub.next_payment_date = null;
    return send(200, null);
  }
  if (req.method === 'GET' && (m = url.pathname.match(/^\/subscription\/([^/]+)\/manage\/link$/))) {
    return send(200, { link: `https://paystack.com/manage/subscriptions/${m[1]}` });
  }
  if (req.method === 'GET' && (m = url.pathname.match(/^\/subscription\/([^/]+)$/))) {
    const sub = fake.subscriptions.get(m[1]);
    return sub ? send(200, sub) : send(404, null, false);
  }
  return send(404, null, false);
});

/* ---------------- setup ---------------- */

let app;
let prisma;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    PAYSTACK_SECRET_KEY: SECRET,
    PAYSTACK_WEBHOOK_SECRET: WHSEC,
    PAYSTACK_PLAN_MONTHLY: 'PLN_month1',
    PAYSTACK_PLAN_YEARLY: 'PLN_year1',
    PAYSTACK_API_URL: `http://127.0.0.1:${server.address().port}`,
    FREE_STORAGE_MB: '1',
    PREMIUM_STORAGE_MB: '10',
  });
  prisma = await setup();
  app = require('../src/app').createApp();
});
after(async () => {
  server.close();
  await teardown();
});

const request = require('supertest');

function signModern(raw, { t = Math.floor(Date.now() / 1000), secret = WHSEC } = {}) {
  const sig = crypto.createHmac('sha512', secret).update(`${t}.`).update(raw).digest('hex');
  return `t=${t},v1=whk_test:${sig}`;
}
const signLegacy = (raw) => crypto.createHmac('sha512', SECRET).update(raw).digest('hex');

function postWebhook(payload, headers) {
  const raw = Buffer.from(JSON.stringify(payload));
  return request(app)
    .post('/api/billing/webhook')
    .set('Content-Type', 'application/json')
    .set(headers(raw))
    .send(raw.toString());
}

async function subscribe(client, interval = 'monthly') {
  const checkout = await client.post('/api/billing/checkout').send({ interval });
  assert.equal(checkout.status, 200, JSON.stringify(checkout.body));
  return checkout.body.reference;
}

/* ---------------- tests ---------------- */

describe('plans and checkout', () => {
  test('shows plans from Paystack and starts a hosted checkout', async () => {
    const { client, user, email } = await registerUser(app);
    const summary = (await client.get('/api/billing')).body;
    assert.equal(summary.enabled, true);
    assert.equal(summary.testMode, true);
    assert.equal(summary.plan, 'free');
    assert.equal(summary.storage.quota, 1024 * 1024);
    assert.deepEqual(summary.plans.map((p) => [p.interval, p.amount, p.currency]), [['monthly', 150000, 'NGN'], ['annually', 1500000, 'NGN']]);

    const res = await client.post('/api/billing/checkout').send({ interval: 'monthly' });
    assert.equal(res.status, 200);
    assert.match(res.body.authorizationUrl, /^https:\/\/checkout\.paystack\.com\//);

    const init = fake.requests.find((r) => r.path === '/transaction/initialize' && r.body.reference === res.body.reference);
    assert.equal(init.auth, `Bearer ${SECRET}`);
    assert.equal(init.body.email, email.toLowerCase());
    assert.equal(init.body.plan, 'PLN_month1');
    assert.match(init.body.callback_url, /\/billing$/);
    assert.equal(JSON.parse(init.body.metadata).userId, user.id);
    assert.match(res.body.reference, /^ks-[0-9a-f]{24}$/);
    const row = await prisma.payment.findUnique({ where: { reference: res.body.reference } });
    assert.equal(row.status, 'pending');
    assert.equal(row.userId, user.id);

    assert.equal((await client.post('/api/billing/checkout').send({ interval: 'weekly' })).status, 400);
  });

  test('billing endpoints need a session, and state changes need the CSRF token', async () => {
    assert.equal((await request(app).get('/api/billing')).status, 401);
    const { client } = await registerUser(app);
    const noCsrf = await client.agent.post('/api/billing/checkout').send({ interval: 'monthly' });
    assert.equal(noCsrf.status, 403);
  });
});

describe('confirming payments', () => {
  test('verifies with Paystack before granting Premium, idempotently', async () => {
    const { client } = await registerUser(app);
    const reference = await subscribe(client);

    const early = await client.post('/api/billing/verify').send({ reference });
    assert.equal(early.body.status, 'pending');
    assert.equal(early.body.billing.plan, 'free');

    fake.pay(reference);
    const done = await client.post('/api/billing/verify').send({ reference });
    assert.equal(done.body.status, 'success');
    assert.equal(done.body.billing.plan, 'premium');
    assert.equal(done.body.billing.interval, 'monthly');
    assert.equal(done.body.billing.storage.quota, 10 * 1024 * 1024);
    const end1 = new Date(done.body.billing.currentPeriodEnd).getTime();
    assert.ok(end1 > Date.now() + 27 * 86400000 && end1 < Date.now() + 32 * 86400000);
    assert.equal(done.body.billing.payments[0].status, 'success');
    assert.equal(done.body.billing.payments[0].amount, 150000);

    const again = await client.post('/api/billing/verify').send({ reference });
    assert.equal(new Date(again.body.billing.currentPeriodEnd).getTime(), end1, 'no double extension');
    assert.equal(again.body.billing.payments.length, 1);

    const already = await client.post('/api/billing/checkout').send({ interval: 'annually' });
    assert.equal(already.status, 409);
  });

  test("can't confirm someone else's payment", async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const reference = await subscribe(a.client);
    fake.pay(reference);
    assert.equal((await b.client.post('/api/billing/verify').send({ reference })).status, 404);
    assert.equal((await b.client.get('/api/billing')).body.plan, 'free');
  });

  test('rejects payments whose plan or email were changed', async () => {
    const plan = await registerUser(app);
    const ref1 = await subscribe(plan.client);
    fake.pay(ref1, { plan: 'PLN_somethingelse' });
    const r1 = await plan.client.post('/api/billing/verify').send({ reference: ref1 });
    assert.equal(r1.body.status, 'failed');
    assert.equal(r1.body.billing.plan, 'free');

    const mail = await registerUser(app);
    const ref2 = await subscribe(mail.client);
    fake.pay(ref2, { customer: { id: 1, email: 'attacker@example.com', customer_code: 'CUS_evil' } });
    const r2 = await mail.client.post('/api/billing/verify').send({ reference: ref2 });
    assert.equal(r2.body.status, 'failed');
    assert.equal(r2.body.billing.plan, 'free');
  });

  test('abandoned checkouts are recorded as such', async () => {
    const { client } = await registerUser(app);
    const reference = await subscribe(client);
    fake.transactions.get(reference).status = 'abandoned';
    const res = await client.post('/api/billing/verify').send({ reference });
    assert.equal(res.body.status, 'abandoned');
    assert.equal(res.body.billing.plan, 'free');
  });
});

describe('webhooks', () => {
  test('rejects missing, forged and stale signatures', async () => {
    const payload = { event: 'subscription.create', data: { subscription_code: 'SUB_x' } };
    assert.equal((await postWebhook(payload, () => ({}))).status, 401);
    assert.equal((await postWebhook(payload, () => ({ 'x-paystack-signature': 'ab'.repeat(64) }))).status, 401);
    assert.equal((await postWebhook(payload, (raw) => ({ 'paystack-signature': signModern(raw, { secret: 'whsec_wrong' }) }))).status, 401);
    const stale = Math.floor(Date.now() / 1000) - 600;
    assert.equal((await postWebhook(payload, (raw) => ({ 'paystack-signature': signModern(raw, { t: stale }) }))).status, 401);
    // Signature over different bytes than were sent:
    const res = await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', signLegacy(Buffer.from('{"event":"other"}')))
      .send(JSON.stringify(payload));
    assert.equal(res.status, 401);
  });

  test('subscription.create links the subscription using data fetched from Paystack', async () => {
    const { client, user, email } = await registerUser(app);
    const reference = await subscribe(client);
    fake.pay(reference);
    await client.post('/api/billing/verify').send({ reference });

    const sub = fake.createSubscription(email.toLowerCase(), 'PLN_month1');
    // The webhook body claims a far-future date; KeepSafe must use what Paystack's API says instead.
    const payload = { event: 'subscription.create', data: { subscription_code: sub.subscription_code, next_payment_date: '2099-01-01', customer: sub.customer } };
    const res = await postWebhook(payload, (raw) => ({ 'paystack-signature': signModern(raw) }));
    assert.equal(res.status, 200);

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    assert.equal(stored.paystackSubscriptionCode, sub.subscription_code);
    assert.equal(stored.currentPeriodEnd.toISOString(), new Date(sub.next_payment_date).toISOString());
    assert.ok(stored.paystackEmailTokenEnc && !stored.paystackEmailTokenEnc.includes(sub.email_token), 'email token encrypted');

    // Same event again (Paystack resends) changes nothing.
    assert.equal((await postWebhook(payload, (raw) => ({ 'x-paystack-signature': signLegacy(raw) }))).status, 200);
  });

  test('renewal charges are verified, recorded once and extend access', async () => {
    const { client, user, email } = await registerUser(app);
    const reference = await subscribe(client);
    fake.pay(reference);
    await client.post('/api/billing/verify').send({ reference });
    const sub = fake.createSubscription(email.toLowerCase(), 'PLN_month1');
    await postWebhook({ event: 'subscription.create', data: { subscription_code: sub.subscription_code } }, (raw) => ({ 'paystack-signature': signModern(raw) }));

    // Paystack charges the card next month.
    const renewalRef = `T${crypto.randomBytes(6).toString('hex')}`;
    sub.next_payment_date = new Date(Date.now() + 60 * 86400000).toISOString();
    fake.transactions.set(renewalRef, {
      reference: renewalRef,
      status: 'success',
      amount: 150000,
      currency: 'NGN',
      plan: { plan_code: 'PLN_month1' },
      customer: sub.customer,
      paid_at: new Date().toISOString(),
    });
    const payload = { event: 'charge.success', data: { reference: renewalRef, customer: sub.customer } };
    assert.equal((await postWebhook(payload, (raw) => ({ 'paystack-signature': signModern(raw) }))).status, 200);
    assert.equal((await postWebhook(payload, (raw) => ({ 'paystack-signature': signModern(raw) }))).status, 200);

    const payments = await prisma.payment.findMany({ where: { userId: user.id, status: 'success' } });
    assert.equal(payments.length, 2, 'initial + one renewal, not duplicated');
    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    assert.equal(stored.currentPeriodEnd.toISOString(), new Date(sub.next_payment_date).toISOString());

    // A forged "renewal" Paystack doesn't know about does nothing.
    const fakeRef = { event: 'charge.success', data: { reference: 'T-not-real', customer: sub.customer } };
    assert.equal((await postWebhook(fakeRef, (raw) => ({ 'paystack-signature': signModern(raw) }))).status, 200);
    assert.equal(await prisma.payment.count({ where: { userId: user.id } }), 2);
  });
});

describe('cancelling and managing', () => {
  test('cancel stops renewal but keeps the paid period; manage returns a Paystack link', async () => {
    const { client, email } = await registerUser(app);
    const reference = await subscribe(client);
    fake.pay(reference);
    await client.post('/api/billing/verify').send({ reference });
    const sub = fake.createSubscription(email.toLowerCase(), 'PLN_month1');
    await postWebhook({ event: 'subscription.create', data: { subscription_code: sub.subscription_code } }, (raw) => ({ 'paystack-signature': signModern(raw) }));

    const before = (await client.get('/api/billing')).body;
    assert.equal(before.canCancel, true);
    assert.equal(before.renews, true);

    const link = await client.post('/api/billing/manage');
    assert.match(link.body.link, /^https:\/\/paystack\.com\/manage\/subscriptions\//);

    const res = await client.post('/api/billing/cancel');
    assert.equal(res.status, 200);
    const disable = fake.requests.find((r) => r.path === '/subscription/disable' && r.body.code === sub.subscription_code);
    assert.equal(disable.body.token, sub.email_token, 'decrypted email token sent to Paystack');
    assert.equal(res.body.plan, 'premium', 'still premium until the period ends');
    assert.equal(res.body.status, 'non-renewing');
    assert.equal(res.body.renews, false);
    assert.equal(res.body.canCancel, false);
    assert.equal(new Date(res.body.currentPeriodEnd).toISOString(), new Date(before.currentPeriodEnd).toISOString());
  });

  test('access ends after the paid period (plus grace)', async () => {
    const { client, user } = await registerUser(app);
    const reference = await subscribe(client);
    fake.pay(reference);
    await client.post('/api/billing/verify').send({ reference });
    await prisma.user.update({ where: { id: user.id }, data: { currentPeriodEnd: new Date(Date.now() - 2 * 86400000) } });
    assert.equal((await client.get('/api/billing')).body.plan, 'premium', 'within 3-day grace');
    await prisma.user.update({ where: { id: user.id }, data: { currentPeriodEnd: new Date(Date.now() - 4 * 86400000) } });
    const after = (await client.get('/api/billing')).body;
    assert.equal(after.plan, 'free');
    assert.equal(after.storage.quota, 1024 * 1024);
  });
});

describe('plan limits', () => {
  test('free accounts hit the free quota; Premium gets more room', async () => {
    const file = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1.5 * 1024 * 1024, 32)]);
    const free = await registerUser(app);
    const item = (await free.client.post('/api/items').send({ type: 'document', title: 'Big' })).body.item;
    const blocked = await free.client.post(`/api/items/${item.id}/attachments`).attach('files', file, 'big.pdf');
    assert.equal(blocked.status, 413);
    assert.match(blocked.body.error.message, /Upgrade to Premium/);

    const reference = await subscribe(free.client);
    fake.pay(reference);
    await free.client.post('/api/billing/verify').send({ reference });
    const ok = await free.client.post(`/api/items/${item.id}/attachments`).attach('files', file, 'big.pdf');
    assert.equal(ok.status, 201);
    assert.equal((await free.client.get('/api/storage')).body.quota, 10 * 1024 * 1024);
  });

  test('the client config advertises billing', async () => {
    const res = await (await createClient(app)).get('/api/auth/config');
    assert.equal(res.body.billingEnabled, true);
  });
});
