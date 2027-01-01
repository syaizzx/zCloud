import { checkRateLimit, getClientIp } from './auth.js';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zcloud/database';
import { queueRefund } from './provisioning.js';
import { capacitySnapshot, fits, freeCapacity, lockCapacity } from './capacity.js';

import { readMidtrans } from './integration-settings.js';

export async function checkoutEnabled() { return Boolean(await readMidtrans()); }

async function midtrans(key: string, host: string, path: string, body?: object) {
  if (!key) throw new Error('Midtrans belum dikonfigurasi.');
  const response = await fetch(`https://${host}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Basic ${Buffer.from(key + ':').toString('base64')}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error('Midtrans gagal memproses permintaan.');
  return response.json() as Promise<Record<string, unknown>>;
}

export async function checkoutUrl(invoice: { id: string; number: string; amountIDR: number; status: string; dueAt: Date }) {
  if (invoice.status !== 'PENDING' || invoice.dueAt <= new Date()) return null;
  if (!await checkoutEnabled()) return null;
  const snapshot = await capacitySnapshot();
  const claim = await prisma.$transaction(async tx => {
    await lockCapacity(tx);
    await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(560081, 4)::text`;
    const config = await readMidtrans(tx);
    if (!config) return null;
    const checkoutHost = config.production ? 'app.midtrans.com' : 'app.sandbox.midtrans.com';
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoice.id} FOR UPDATE`;
    const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id },
      include: { order: { include: { plan: true, subscription: { include: { plan: true, managedInstance: true } } } } } });
    const { order } = fresh;
    if (fresh.status !== 'PENDING' || order.status !== 'PENDING' || fresh.dueAt <= new Date()) return null;
    const sub = order.subscription;
    if (order.type !== 'NEW' && (!sub?.managedInstance || sub.managedInstance.purgedAt ||
        !['ACTIVE', 'EXPIRED'].includes(sub.status))) return null;
    const free = await freeCapacity(tx, snapshot, invoice.id);
    if (!free || !fits(free, { cpuMilli: order.purchasedCpuMilli ?? order.plan.cpuMilli,
      memoryMiB: order.purchasedMemoryMiB ?? order.plan.memoryMiB, storageMiB: order.plan.storageMiB },
      sub?.status === 'ACTIVE' ? sub.plan : sub ? { cpuMilli: 0, memoryMiB: 0, storageMiB: sub.plan.storageMiB } : undefined)) return null;
    const existing = await tx.payment.findFirst({ where: { invoiceId: fresh.id, provider: 'midtrans' } });
    if (existing) {
      if (existing.status !== 'PENDING') return null;
      if (existing.checkoutUrl) return existing.checkoutUrl;
      if (!existing.checkoutStartedAt || Date.now() - existing.checkoutStartedAt.getTime() < 15_000) return null;
    }
    const seconds = Math.floor((fresh.dueAt.getTime() - Date.now()) / 1000);
    if (seconds < 60) return null;

    // Only an unpublished attempt can be replaced. Fence late responses by externalId.
    const checkoutStartedAt = new Date();
    const payment = existing
      ? await tx.payment.update({ where: { id: existing.id, checkoutUrl: null, status: 'PENDING' },
          data: { externalId: randomUUID(), checkoutStartedAt } })
      : await tx.payment.create({ data: { invoiceId: fresh.id, provider: 'midtrans',
          externalId: fresh.number, amountIDR: fresh.amountIDR, checkoutStartedAt } });
    return { config, checkoutHost, payment, seconds };
  });
  if (!claim || typeof claim === 'string') return claim;
  const { config, checkoutHost, payment, seconds } = claim;
  const origin = process.env.ZCLOUD_AUTH_ORIGIN;
  const snap = await midtrans(config.serverKey, checkoutHost, '/snap/v1/transactions', {
    expiry: { unit: 'minutes', duration: Math.floor(seconds / 60) },
    transaction_details: { order_id: payment.externalId, gross_amount: payment.amountIDR },
    ...(origin?.startsWith('https://') ? { callbacks: { finish: new URL('/billing', origin).href } } : {}),
  });
  if (typeof snap.redirect_url !== 'string') throw new Error('URL checkout Midtrans kosong.');
  const url = new URL(snap.redirect_url);
  if (url.origin !== `https://${checkoutHost}`) throw new Error('URL checkout Midtrans tidak valid.');
  const saved = await prisma.payment.updateMany({
    where: { id: payment.id, externalId: payment.externalId, status: 'PENDING', checkoutUrl: null,
      invoice: { status: 'PENDING', dueAt: { gt: new Date() }, order: { status: 'PENDING' } } },
    data: { checkoutUrl: url.href, checkoutStartedAt: null },
  });
  return saved.count ? url.href : null;
}

function matchesAmount(value: unknown, expected: number) {
  return typeof value === 'string' && /^\d+(?:\.00)?$/.test(value) && Number(value) === expected;
}

type PendingPayment = {
  id: string; externalId: string; amountIDR: number; invoiceId: string;
  invoice: { orderId: string };
};

// Expiry is local to the reservation. A later verified settlement still needs
// accounting and must not consume capacity released to another buyer.
export async function closeUnpaid(paymentId: string, expired: boolean, externalId?: string) {
  return prisma.$transaction(async tx => {
    await lockCapacity(tx);
    const now = new Date();
    const payment = await tx.payment.findUnique({ where: { id: paymentId }, include: { invoice: true } });
    if (!payment || (externalId && externalId !== payment.externalId) || payment.provider !== 'midtrans' || payment.status !== 'PENDING' || payment.invoice.status !== 'PENDING') return;
    await tx.payment.update({ where: { id: paymentId }, data: { status: expired ? 'EXPIRED' : 'FAILED' } });
    await tx.invoice.update({ where: { id: payment.invoiceId }, data: expired
      ? { status: 'EXPIRED', expiredAt: now } : { status: 'CANCELLED', cancelledAt: now } });
    await tx.order.update({ where: { id: payment.invoice.orderId }, data: {
      status: expired ? 'EXPIRED' : 'CANCELLED', reservedUntil: null,
    } });
    await tx.auditLog.create({ data: { action: expired ? 'billing.payment.expired' : 'billing.payment.failed',
      targetType: 'Invoice', targetId: payment.invoiceId } });
  });
}

async function verifyPayment(payment: PendingPayment, config: { serverKey: string; production: boolean }) {
  const host = config.production ? 'api.midtrans.com' : 'api.sandbox.midtrans.com';
  const verified = await midtrans(config.serverKey, host, `/v2/${encodeURIComponent(payment.externalId)}/status`);
  if (verified.order_id !== payment.externalId || verified.currency !== 'IDR' ||
      !matchesAmount(verified.gross_amount, payment.amountIDR)) throw new Error('Status Midtrans tidak sesuai invoice.');
  const paid = verified.transaction_status === 'settlement' ||
    (verified.transaction_status === 'capture' && verified.fraud_status === 'accept');
  if (!paid) {
    const status = verified.transaction_status;
    if (status === 'expire' || status === 'deny' || status === 'cancel' || status === 'failure') {
      await closeUnpaid(payment.id, status === 'expire', payment.externalId);
    }
    return false;
  }
  const paidAt = new Date();
  const changed = await prisma.$transaction(async tx => {
    await lockCapacity(tx);
    const settled = await tx.payment.updateMany({ where: { id: payment.id, externalId: payment.externalId, status: { in: ['PENDING', 'EXPIRED', 'FAILED'] } }, data: { status: 'SETTLED', paidAt } });
    if (!settled.count) return false;
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: payment.invoiceId } });
    await tx.invoice.update({ where: { id: payment.invoiceId }, data: { status: 'PAID', paidAt } });
    await tx.order.update({ where: { id: payment.invoice.orderId }, data: { status: 'PAID' } });
    // A released slot may already belong to another checkout.
    if (invoice.status !== 'PENDING' || invoice.dueAt <= new Date()) {
      await queueRefund(tx, payment.invoice.orderId, payment.invoiceId, 'Pembayaran terkonfirmasi setelah reservasi berakhir.');
    }
    await tx.auditLog.create({ data: { action: 'billing.payment.settled', targetType: 'Invoice', targetId: payment.invoiceId } });
    return true;
  });
  return changed;
}

export async function expireOverdue() {
  const overdue = await prisma.payment.findMany({
    where: { provider: 'midtrans', status: 'PENDING', invoice: { status: 'PENDING', dueAt: { lte: new Date() } } },
    select: { id: true }, take: 100,
  });
  for (const row of overdue) await closeUnpaid(row.id, true);
}

export function registerCheckout(app: FastifyInstance, wakeProvisioning: () => void) {
  let polling = false;
  let closed = false;
  async function reconcile() {
    if (polling) return;
    polling = true;
    try {
      await expireOverdue();
      const config = await readMidtrans();
      if (!config) return;
      // Keep live reservations moving even when many old orders need a recheck.
      // Reserve two checks for late settlements and share unused slots both ways.
      const batchSize = 10;
      const oldestFirst = {
        include: { invoice: { select: { orderId: true } } }, orderBy: { updatedAt: 'asc' },
      } as const;
      const pending = await prisma.payment.findMany({
        ...oldestFirst, where: { provider: 'midtrans', status: 'PENDING' }, take: batchSize,
      });
      const now = Date.now();
      const late = await prisma.payment.findMany({
        ...oldestFirst,
        where: {
          provider: 'midtrans', status: { in: ['EXPIRED', 'FAILED'] },
          invoice: { dueAt: { gt: new Date(now - 86_400_000) } },
          updatedAt: { lt: new Date(now - 15 * 60_000) },
        },
        take: Math.max(2, batchSize - pending.length),
      });
      const payments = [...pending.slice(0, batchSize - late.length), ...late];
      for (const payment of payments) {
        if (closed) break;
        try {
          if (await verifyPayment(payment, config)) wakeProvisioning();
        } catch {
          app.log.warn({ paymentId: payment.id }, 'Pemeriksaan ulang Midtrans belum berhasil.');
        }
        await prisma.payment.updateMany({ where: { id: payment.id, status: payment.status }, data: { updatedAt: new Date() } });
      }
    } catch { app.log.warn('Pemeriksaan ulang pembayaran tertunda.'); }
    finally { polling = false; }
  }
  app.addHook('onReady', async () => { void reconcile(); });
  const timer = setInterval(() => { void reconcile(); }, 60_000);
  timer.unref();
  app.addHook('onClose', async () => { closed = true; clearInterval(timer); });

  app.post<{ Body: Record<string, unknown> }>('/api/billing/webhooks/midtrans', async (request, reply) => {
    if (!checkRateLimit(`midtrans-hook:${getClientIp(request)}`, 300, 60_000)) return reply.code(429).send();
    const { order_id, status_code, gross_amount, signature_key } = request.body ?? {};
    if (typeof order_id !== 'string' || !/^[A-Za-z0-9-]{1,50}$/.test(order_id) ||
        typeof status_code !== 'string' || !/^\d{3}$/.test(status_code) ||
        typeof gross_amount !== 'string' || !/^\d{1,12}(?:\.00)?$/.test(gross_amount) ||
        typeof signature_key !== 'string' || !/^[a-f0-9]{128}$/i.test(signature_key)) {
      return reply.code(400).send({ error: 'Notifikasi pembayaran tidak valid.' });
    }
    const config = await readMidtrans();
    if (!config) return reply.code(404).send();
    const key = config.serverKey;
    const signature = createHash('sha512').update(order_id + status_code + gross_amount + key).digest();
    if (!timingSafeEqual(signature, Buffer.from(signature_key, 'hex'))) return reply.code(403).send();
    const payment = await prisma.payment.findUnique({
      where: { provider_externalId: { provider: 'midtrans', externalId: order_id } },
      include: { invoice: { include: { order: true } } },
    });
    if (!payment) return reply.code(404).send();
    if (!matchesAmount(gross_amount, payment.amountIDR)) return reply.code(400).send();
    if (payment.status === 'SETTLED' || payment.status === 'REFUNDED') return { ok: true };
    const settled = await verifyPayment(payment, config);
    if (settled) wakeProvisioning();
    return { ok: true };
  });
}
