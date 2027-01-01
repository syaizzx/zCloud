// Only executed via stdin inside the isolated API container.
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { prisma } from '@zcloud/database';
import { Secret, TOTP } from 'otpauth';
import { prepareTotp, confirmTotp } from './dist/lib/totp.js';
import { hashPassword, createSessionToken, SESSION_COOKIE_NAME } from './dist/lib/auth.js';

const origin = process.env.ZCLOUD_AUTH_ORIGIN;
assert.equal(origin, 'https://qa.example.test');
assert.equal(process.env.DATABASE_URL, 'postgresql://qa@postgres:5432/qa');
assert.equal(process.env.ZCLOUD_MIDTRANS_PRODUCTION, 'false');
const command = process.argv[2];

async function call(path, cookie, body, expected = 200) {
  const response = await fetch('http://127.0.0.1:4000/api/' + path, {
    headers: { origin, cookie, ...(body && { 'content-type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, expected, path + ' returned HTTP ' + response.status);
  return response.json();
}

async function session(userId, operator = false) {
  const { raw, hash } = createSessionToken();
  await prisma.session.create({ data: { userId, tokenHash: hash, expiresAt: new Date(Date.now() + 600000),
    operatorVerifiedAt: operator ? new Date() : null } });
  return SESSION_COOKIE_NAME + '=' + raw;
}

if (command === 'buy') {
  await prisma.user.create({ data: { id: 'buyer', email: 'buyer@example.test', name: 'QA',
    emailVerifiedAt: new Date(), passwordHash: 'disabled' } });
  const result = await call('billing/orders', await session('buyer'),
    { plan: 'starter', idempotencyKey: 'qa-recovery' }, 201);
  assert.equal(new URL(result.checkoutUrl).hostname, 'app.sandbox.midtrans.com');
}

const refundTest = command === 'refund' || command === 'duplicate';
const payment = await prisma.payment.findFirstOrThrow({ where: refundTest ? { invoiceId: 'unallocated' } : {} });
assert.equal(payment.provider, 'midtrans');
assert.equal(payment.amountIDR, 45000);
const reviewId = payment.invoiceId;
if (command === 'buy' || command === 'replay') {
  const order_id = payment.externalId;
  const gross_amount = payment.amountIDR + '.00';
  const signature_key = createHash('sha512').update(order_id + '200' + gross_amount +
    process.env.ZCLOUD_MIDTRANS_SERVER_KEY).digest('hex');
  const notify = () => call('billing/webhooks/midtrans', '', { order_id, gross_amount, status_code: '200', signature_key });
  await Promise.all(Array.from({ length: command === 'buy' ? 1 : 3 }, notify));
} else if (['retry', 'offline', 'blocked', 'refund', 'duplicate'].includes(command)) {
  const buyer = await session('buyer');
  const overview = await call('billing/overview', buyer);
  if (command !== 'duplicate') {
    assert.equal(overview.invoices.find(row => row.id === reviewId)?.provisioningIssue, 'review:runtime');
  }
  assert.equal(overview.subscriptions.length, refundTest ? 1 : 0);
  await call('operator/auth/retry-invoice', buyer, { reviewId }, 403);
  const password = randomBytes(24).toString('hex');
  const email = randomBytes(8).toString('hex') + '@example.test';
  const { challenge, secret } = prepareTotp(email, 'crash');
  const otp = new TOTP({ secret: Secret.fromBase32(secret) });
  const proof = confirmTotp('crash', challenge, otp.generate());
  assert.ok(proof);
  const operator = await prisma.user.create({ data: { name: 'QA', email, role: 'ADMIN',
    passwordHash: await hashPassword(password), ...proof } });
  const cookie = await session(operator.id, true);
  const reviews = await call('operator/reviews', cookie);
  if (command !== 'duplicate') {
    assert.equal(reviews.invoices.find(row => row.id === reviewId)?.provisioningIssue, 'review:runtime');
  }
  const code = otp.generate({ timestamp: (proof.totpLastStep + 1) * 30000 });
  const action = command === 'retry' ? 'retry-invoice' : 'queue-refund';
  const expected = { retry: 200, offline: 503, blocked: 409, refund: 200, duplicate: 400 };
  await call('operator/auth/' + action, cookie, { reviewId, password, code }, expected[command]);
} else {
  throw new Error('Unknown test step');
}
await prisma.$disconnect();
