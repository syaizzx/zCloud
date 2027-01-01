// Run through stdin in the disposable API container. No HTTP ports or external payment calls.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { prisma as db } from '@zcloud/database';
import { Secret, TOTP } from 'otpauth';
import { createSessionToken, hashPassword, SESSION_COOKIE_NAME } from './dist/lib/auth.js';
import { getSession } from './dist/lib/session.js';
import { confirmTotp, prepareTotp } from './dist/lib/totp.js';
import { registerBillingRoutes } from './dist/lib/billing-routes.js';
import { expireOverdue, registerCheckout } from './dist/lib/checkout.js';
import { registerOperatorRoutes } from './dist/lib/operator-routes.js';
import { registerOperatorAuth } from './dist/lib/operator-auth.js';
import { agent, registerManagedInstances } from './dist/lib/instances.js';
import { startProvisioning } from './dist/lib/provisioning.js';

const origin = process.env.ZCLOUD_AUTH_ORIGIN;
assert.equal(origin, 'https://qa.example.test');
assert.equal(process.env.DATABASE_URL, 'postgresql://qa@postgres:5432/qa');
assert.equal(process.env.ZCLOUD_AGENT_SOCKET, '/socket/agent.sock');
assert.equal(await db.user.count(), 0);
const key = randomBytes(32).toString('hex');
process.env.ZCLOUD_MIDTRANS_SERVER_KEY = key;
process.env.ZCLOUD_MIDTRANS_PRODUCTION = 'false';
const gateway = new Map();
let snapCalls = 0;
globalThis.fetch = async (url, options) => {
  const { origin: host, pathname } = new URL(url);
  if (host === 'https://app.sandbox.midtrans.com' && pathname === '/snap/v1/transactions') {
    snapCalls++;
    const { order_id, gross_amount } = JSON.parse(options.body).transaction_details;
    if (gateway.has(order_id)) return new Response(null, { status: 409 });
    gateway.set(order_id, { amount: gross_amount, status: 'pending', hits: 0 });
    return Response.json({ redirect_url: host + '/snap/' + order_id });
  }
  const id = pathname.match(/^\/v2\/([A-Za-z0-9-]+)\/status$/)?.[1];
  if (host !== 'https://api.sandbox.midtrans.com' || !gateway.has(id)) throw new Error('Unexpected network request');
  const item = gateway.get(id);
  item.hits++;
  const status = item.status;
  if (item.wait) await item.wait();
  return Response.json({ order_id: id, currency: 'IDR', gross_amount: item.amount + '.00', transaction_status: status });
};

const app = Fastify({ logger: false });
await app.register(cookie);
registerBillingRoutes(app);
registerOperatorRoutes(app);
registerManagedInstances(app, getSession);
registerOperatorAuth(app, getSession, () => []);
const wake = startProvisioning(app, () => {});
registerCheckout(app, wake);
await app.ready();

async function account(id, extra = {}) {
  const token = createSessionToken();
  await db.user.create({ data: {
    id, name: 'QA', email: id + '@example.test', emailVerifiedAt: new Date(), passwordHash: 'disabled', ...extra,
    sessions: { create: { tokenHash: token.hash, expiresAt: new Date(Date.now() + 600000),
      operatorVerifiedAt: extra.role === 'ADMIN' ? new Date() : null } },
  } });
  return SESSION_COOKIE_NAME + '=' + token.raw;
}

async function request(path, session = '', body) {
  return app.inject({ method: body ? 'POST' : 'GET', url: '/api/' + path,
    headers: { origin, cookie: session }, payload: body });
}
async function call(path, session, body, expected = 200) {
  const result = await request(path, session, body);
  assert.equal(result.statusCode, expected, path + ' HTTP ' + result.statusCode);
  return result.json();
}
const order = (session, body) => request('billing/orders', session, body);
const purchase = async (session, body) => (await call('billing/orders', session, body, 201)).invoice;
const gatewayRow = invoice => gateway.get(invoice.number);
async function notify(invoice, count = 1) {
  const order_id = invoice.number;
  const gross_amount = invoice.amountIDR + '.00';
  const signature_key = createHash('sha512').update(order_id + '200' + gross_amount + key).digest('hex');
  await Promise.all(Array.from({ length: count }, () => call('billing/webhooks/midtrans', '',
    { order_id, gross_amount, status_code: '200', signature_key })));
}
const payment = invoice => db.payment.findFirstOrThrow({ where: { invoiceId: invoice.id } });
async function waitFor(check, timeout = 50000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(200);
  }
  assert.fail('Condition did not become true: ' + check.toString().slice(0, 100));
}
async function ageForRecheck(invoice) {
  await db.payment.update({ where: { id: (await payment(invoice)).id },
    data: { updatedAt: new Date(Date.now() - 16 * 60000) } });
}
async function reconcileUntil(check) {
  // A new API process polls on startup. Keep the same database and gateway state.
  const replica = Fastify();
  registerCheckout(replica, wake);
  await replica.ready();
  try { await waitFor(check, 12000); }
  finally { await replica.close(); }
}

try {
  const users = await Promise.all(Array.from({ length: 10 }, (_, n) => account('buyer' + n)));
  const medium = { plan: 'medium' };
  const starter = { plan: 'starter' };
  const orders = await Promise.all(users.map(user => order(user, medium)));
  assert.deepEqual(orders.map(r => r.statusCode).sort(), [201, ...Array(9).fill(409)]);
  const winner = orders.findIndex(r => r.statusCode === 201);
  const first = orders[winner].json().invoice;
  assert.equal(await db.invoice.count(), 1);
  assert.equal(snapCalls, 1);
  const buyers = users.filter((_, i) => i !== winner);
  assert.equal((await order(buyers[0], starter)).statusCode, 409);
  await db.invoice.update({ where: { id: first.id }, data: { dueAt: new Date(0) } });
  await expireOverdue();
  assert.equal((await payment(first)).status, 'EXPIRED');
  console.log('PASS ten buyers, one slot, one invoice and release at expiry');

  const same = { ...medium, idempotencyKey: randomUUID() };
  const repeats = await Promise.all(Array.from({ length: 5 }, () => order(buyers[0], same)));
  assert.deepEqual(repeats.map(row => row.statusCode).sort(), [200, 200, 200, 200, 201]);
  const cancelled = repeats[0].json().invoice;
  assert.ok(repeats.every(row => row.json().invoice.id === cancelled.id));
  assert.equal(snapCalls, 2);
  assert.equal(await db.payment.count(), 2);
  gatewayRow(cancelled).status = 'cancel';
  await notify(cancelled, 3);
  assert.equal((await payment(cancelled)).status, 'FAILED');
  console.log('PASS five idempotent requests, one Snap, duplicate cancellation');

  const expired = await purchase(buyers[1], medium);
  gatewayRow(expired).status = 'expire';
  await notify(expired);
  assert.equal((await payment(expired)).status, 'EXPIRED');
  const failed = await purchase(buyers[4], medium);
  gatewayRow(failed).status = 'failure';
  await notify(failed);
  assert.equal((await payment(failed)).status, 'FAILED');
  const failedHits = gatewayRow(failed).hits;
  await ageForRecheck(failed);
  await db.invoice.update({ where: { id: failed.id }, data: { dueAt: new Date(Date.now() - 25 * 3600000) } });
  const backlog = [];
  for (let i = 0; i < 8; i++) {
    const item = await purchase(buyers[5], starter);
    gatewayRow(item).status = 'failure';
    await notify(item);
    backlog.push(item);
  }
  // Ten small reservations fit at once, without starting any extra containers.
  await db.plan.create({ data: { slug: 'tiny', name: 'QA', description: 'QA', priceIDR: 1000,
    cpuMilli: 100, memoryMiB: 96, storageMiB: 64, durationDays: 30 } });
  const tiny = await Promise.all(users.map(user => purchase(user, { plan: 'tiny' })));
  for (const item of backlog) await ageForRecheck(item);
  const hits = () => [...gateway.values()].reduce((sum, item) => sum + item.hits, 0);
  const start = hits();
  await reconcileUntil(() => hits() >= start + 10);
  assert.equal(hits() - start, 10);
  assert.equal(tiny.filter(item => gatewayRow(item).hits === 1).length, 8);
  assert.equal(backlog.filter(item => gatewayRow(item).hits === 2).length, 2);
  await Promise.all(tiny.map(item => {
    gatewayRow(item).status = 'cancel';
    return notify(item);
  }));
  console.log('PASS eight live checks and two retries in a full batch');

  const owner = buyers[2];
  const live = await purchase(owner, starter);
  const hold = await purchase(buyers[3], starter);
  for (const item of [cancelled, expired]) {
    await ageForRecheck(item);
    gatewayRow(item).status = 'settlement';
  }
  for (const item of backlog) await ageForRecheck(item);
  const beforePoll = hits();
  const holdHits = gatewayRow(hold).hits;
  await reconcileUntil(() => hits() >= beforePoll + 10);
  assert.equal(hits() - beforePoll, 10);
  assert.equal(gatewayRow(hold).hits, holdHits + 1, 'pending payment skipped behind failed payments');
  assert.equal(gatewayRow(failed).hits, failedHits, 'rechecked outside the 24-hour window');
  for (const item of [expired, cancelled]) {
    assert.equal((await payment(item)).status, 'SETTLED', 'missed late settlement after ' + (item === expired ? 'expiry' : 'cancellation'));
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: item.orderId } })).status, 'REFUND_PENDING');
  }
  console.log('PASS bounded reconciliation checks pending and late settlements without webhooks');

  // The stock is now held by other buyers. The late payment must not activate.
  gatewayRow(first).status = 'settlement';
  await notify(live);
  assert.equal((await payment(live)).status, 'PENDING');
  gatewayRow(live).status = 'settlement';
  await Promise.all([notify(first, 8), notify(live, 8)]);
  assert.equal(await db.refund.count(), 3);
  assert.equal(await db.auditLog.count({ where: { action: 'billing.payment.settled' } }), 4);
  const current = () => db.subscription.findFirstOrThrow({
    include: { managedInstance: true, plan: true },
  });
  await waitFor(async () => await db.subscription.count() === 1);
  const sub = await current();
  assert.equal(sub.userId, live.userId);
  assert.equal(sub.status, 'ACTIVE');
  assert.equal(sub.plan.slug, 'starter');
  assert.equal(await db.managedInstance.count(), 1);
  assert.equal(await db.auditLog.count({ where: { action: 'instance.provisioned' } }), 1);
  const { engineId, engineIdentity } = sub.managedInstance;
  const target = { engineId, engineIdentity };
  const original = await agent('status', target);
  assert.equal(original.identity, engineIdentity);
  assert.equal(original.observed.health, 'healthy');
  console.log('PASS 16 parallel webhooks, delayed settlement queued for refund, one active Starter bot');

  // Backdate seven days on synthetic data only.
  const day = 86400000;
  const end = new Date(Date.now() + 23 * day - 60000);
  await db.subscription.update({ where: { id: sub.id }, data: { expiresAt: end, startsAt: new Date(+end - 30 * day) } });
  await db.invoice.update({ where: { id: live.id }, data: { activeUntil: end } });
  const renew = { ...starter, subscriptionId: sub.id };
  const upgrade = { ...medium, subscriptionId: sub.id, upgrade: true, quotedAmountIDR: 33733 };
  const overview = () => call('billing/overview', owner);
  assert.deepEqual((await overview()).subscriptions[0].upgradeQuotes.medium, { days: 23, amountIDR: 33733 });
  assert.equal((await order(owner, upgrade)).statusCode, 409);
  gatewayRow(hold).status = 'deny';
  await notify(hold);
  assert.equal((await payment(hold)).status, 'FAILED');
  const deniedHits = gatewayRow(hold).hits;
  const beforeRace = await db.invoice.count();
  const contenders = await Promise.all([order(owner, upgrade), order(owner, renew)]);
  assert.deepEqual(contenders.map(row => row.statusCode).sort(), [201, 409]);
  assert.equal(await db.invoice.count(), beforeRace + 1);
  const selected = contenders.find(row => row.statusCode === 201).json();
  let renewal = selected.invoice;
  if (selected.order.type === 'UPGRADE') {
    assert.equal(selected.invoice.amountIDR, 33733);
    gatewayRow(selected.invoice).status = 'cancel';
    await notify(selected.invoice);
    renewal = await purchase(owner, renew);
  }
  assert.equal(renewal.amountIDR, 45000);
  gatewayRow(renewal).status = 'settlement';
  await reconcileUntil(async () => (await payment(renewal)).status === 'SETTLED');
  assert.equal(gatewayRow(hold).hits, deniedHits, 'rechecked before 15 minutes elapsed');
  const activeUntil = new Date(+end + 30 * day);
  await waitFor(async () => +(await current()).expiresAt === +activeUntil);
  assert.equal((await current()).managedInstance.id, sub.managedInstance.id);
  assert.equal(await db.auditLog.count({ where: { action: 'subscription.renewed' } }), 1);
  await notify(renewal, 3);
  assert.equal((await order(owner, upgrade)).statusCode, 409);
  assert.deepEqual((await overview()).subscriptions[0].upgradeQuotes.medium, { days: 53, amountIDR: 77733 });
  console.log('PASS concurrent upgrade and renewal, no-webhook renewal +30 days, stale quote rejected');

  const quoted = { ...upgrade, quotedAmountIDR: 77733 };
  const lateUpgrade = await purchase(owner, quoted);
  await db.invoice.update({ where: { id: lateUpgrade.id }, data: { dueAt: new Date(0) } });
  gatewayRow(lateUpgrade).status = 'settlement';
  await notify(lateUpgrade, 4);
  assert.equal((await current()).plan.slug, 'starter');
  assert.equal(await db.refund.count(), 4);
  const applied = await purchase(owner, quoted);
  assert.equal(applied.amountIDR, 77733);

  // Hold the older cancel response while a fresh status check confirms settlement.
  const inFlight = Promise.withResolvers();
  const release = Promise.withResolvers();
  const row = gatewayRow(applied);
  row.status = 'cancel';
  row.wait = () => { inFlight.resolve(); return release.promise; };
  const delayed = notify(applied);
  try {
    await Promise.race([inFlight.promise, delayed.then(() => assert.fail('Missing status check'))]);
    delete row.wait;
    row.status = 'settlement';
    await notify(applied, 4);
  } finally {
    release.resolve();
  }
  await delayed;
  await waitFor(async () => (await current()).plan.slug === 'medium');
  const upgraded = await current();
  assert.equal(+upgraded.expiresAt, +activeUntil);
  assert.equal(upgraded.managedInstance.id, sub.managedInstance.id);
  assert.equal(upgraded.managedInstance.engineIdentity, engineIdentity);
  const final = await agent('status', target);
  assert.ok(original.observed.id);
  assert.equal(final.observed.id, original.observed.id);
  assert.equal(final.observed.health, 'healthy');
  assert.equal(final.observed.configured_cpu_milli, 1000);
  assert.equal(final.observed.configured_memory_mib, 1024);
  assert.equal((await agent('list')).length, 1);
  assert.equal(await db.auditLog.count({ where: { action: 'subscription.upgraded' } }), 1);
  assert.equal(await db.subscription.count(), 1);
  console.log('PASS delayed upgrade refund, out-of-order cancellation, same container, Medium limits and unchanged expiry');

  const password = randomBytes(24).toString('hex');
  const { secret, challenge } = prepareTotp('admin@example.test', 'qa');
  const otp = new TOTP({ secret: Secret.fromBase32(secret) });
  const proof = confirmTotp('qa', challenge, otp.generate());
  assert.ok(proof);
  const admin = await account('admin', { role: 'ADMIN', passwordHash: await hashPassword(password), ...proof });
  const operator = () => call('operator/overview', admin);
  const chart = async () => (await call('operator/metrics', admin)).revenue;
  // Place two synthetic payments on opposite sides of midnight in Jakarta.
  const midnight = new Date(Date.now() - 3 * day);
  midnight.setUTCHours(17, 0, 0, 0);
  for (const [item, paidAt] of [[first, new Date(+midnight - 1000)], [expired, midnight]]) {
    await db.$transaction([
      db.payment.update({ where: { id: (await payment(item)).id }, data: { paidAt } }),
      db.invoice.update({ where: { id: item.id }, data: { paidAt } }),
    ]);
  }
  const pending = [first, cancelled, expired, lateUpgrade];
  const queue = (await operator()).refunds;
  assert.equal(queue.length, pending.length);
  for (const invoice of pending) {
    const refund = queue.find(r => r.payment.invoice.number === invoice.number);
    assert.equal(refund.amountIDR, invoice.amountIDR);
    assert.equal(refund.payment.invoice.user.email, invoice.userId + '@example.test');
  }
  const gross = pending.reduce((total, item) => total + item.amountIDR, 0) + 45000 + 45000 + 77733;
  const total = points => points.reduce((sum, point) => sum + point.grossIDR, 0);
  assert.equal(total(await chart()), gross);
  const refund = queue.find(r => r.payment.invoice.number === cancelled.number);
  const code = otp.generate({ timestamp: (proof.totpLastStep + 1) * 30000 });
  await call('operator/auth/complete-refund', admin,
    { reviewId: refund.id, password, code, reference: 'QA-' + randomUUID() });
  await notify(cancelled, 3);
  assert.equal((await operator()).refunds.length, 3);
  const revenue = await chart();
  assert.equal(revenue.length, 7);
  assert.equal(total(revenue), gross - cancelled.amountIDR);
  assert.equal((await payment(cancelled)).status, 'REFUNDED');
  assert.equal(await db.refund.count({ where: { status: 'SUCCEEDED' } }), 1);
  assert.equal(await db.auditLog.count({ where: { action: 'billing.complete-refund' } }), 1);
  const history = (await Promise.all(users.map(session => call('billing/overview', session))))
    .flatMap(result => result.invoices);
  const ledger = await db.payment.findMany({ include: { refund: true, invoice: { include: { order: true } } } });
  assert.equal(ledger.length, gateway.size);
  assert.equal(await db.order.count(), ledger.length);
  assert.equal(history.length, ledger.length);
  assert.equal(new Set(history.map(i => i.id)).size, ledger.length);
  const daily = new Map();
  const wib = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });
  for (const entry of ledger) {
    const invoice = history.find(i => i.id === entry.invoiceId);
    assert.equal(invoice.number, entry.externalId);
    assert.equal(invoice.amountIDR, gateway.get(entry.externalId).amount);
    assert.equal(invoice.amountIDR, entry.amountIDR);
    assert.equal(invoice.amountIDR, entry.invoice.order.amountIDR);
    assert.equal(invoice.order.status, entry.invoice.order.status);
    assert.equal(invoice.paidAt, entry.paidAt?.toISOString() ?? null);
    if (entry.status === 'SETTLED') {
      assert.equal(invoice.status, 'PAID');
      assert.equal(invoice.order.status, entry.refund ? 'REFUND_PENDING' : 'PAID');
      const date = wib.format(entry.paidAt);
      daily.set(date, (daily.get(date) ?? 0) + entry.amountIDR);
    } else if (entry.status === 'REFUNDED') {
      assert.equal(invoice.status, 'REFUNDED');
      assert.ok(invoice.refundedAt);
      assert.equal(entry.refund.status, 'SUCCEEDED');
    } else {
      assert.equal(entry.status, 'FAILED');
      assert.equal(invoice.status, 'CANCELLED');
    }
  }
  assert.ok(daily.size >= 3);
  for (const point of revenue) assert.equal(point.grossIDR, daily.get(point.date) ?? 0);
  assert.equal(await db.auditLog.count({ where: { action: 'billing.payment.settled' } }), 7);
  console.log('PASS ledger, customer history, refunds and seven-day WIB totals', gross, total(revenue));
} finally {
  await app.close();
  await db.$disconnect();
}
