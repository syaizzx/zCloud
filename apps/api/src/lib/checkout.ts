import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zcloud/database';
import { queueRefund } from './provisioning.js';
import { fits, freeCapacity, lockCapacity } from './capacity.js';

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
  return prisma.$transaction(async tx => {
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
    const free = await freeCapacity(tx, invoice.id);
    if (!fits(free, { cpuMilli: order.purchasedCpuMilli ?? order.plan.cpuMilli,
      memoryMiB: order.purchasedMemoryMiB ?? order.plan.memoryMiB }, sub?.status === 'ACTIVE' ? sub.plan : undefined)) return null;
    const existing = await tx.payment.findUnique({
      where: { provider_externalId: { provider: 'midtrans', externalId: invoice.number } },
    });
    if (existing) return existing.status === 'PENDING' ? existing.checkoutUrl : null;
    const seconds = Math.floor((fresh.dueAt.getTime() - Date.now()) / 1000);
    if (seconds < 60) return null;

    const origin = process.env.ZCLOUD_AUTH_ORIGIN;
    const snap = await midtrans(config.serverKey, checkoutHost, '/snap/v1/transactions', {
      expiry: { unit: 'minutes', duration: Math.floor(seconds / 60) },
      transaction_details: { order_id: invoice.number, gross_amount: invoice.amountIDR },
      ...(origin?.startsWith('https://') ? { callbacks: { finish: new URL('/billing', origin).href } } : {}),
    });
    if (typeof snap.redirect_url !== 'string') throw new Error('URL checkout Midtrans kosong.');
    const url = new URL(snap.redirect_url);
    if (url.origin !== `https://${checkoutHost}`) throw new Error('URL checkout Midtrans tidak valid.');
    const payment = await tx.payment.upsert({
      where: { provider_externalId: { provider: 'midtrans', externalId: invoice.number } },
      update: {},
      create: { invoiceId: invoice.id, provider: 'midtrans', externalId: invoice.number, amountIDR: invoice.amountIDR, checkoutUrl: url.href },
    });
    return payment.status === 'PENDING' ? payment.checkoutUrl : null;
  }, { timeout: 45000 });
}

function matchesAmount(value: unknown, expected: number) {
  return typeof value === 'string' && /^\d+(?:\.00)?$/.test(value) && Number(value) === expected;
}

type PendingPayment = {
  id: string; externalId: string; amountIDR: number; invoiceId: string;
  invoice: { orderId: string };
};

async function verifyPayment(payment: PendingPayment, config: { serverKey: string; production: boolean }) {
  const host = config.production ? 'api.midtrans.com' : 'api.sandbox.midtrans.com';
  const verified = await midtrans(config.serverKey, host, `/v2/${encodeURIComponent(payment.externalId)}/status`);
  if (verified.order_id !== payment.externalId || verified.currency !== 'IDR' ||
      !matchesAmount(verified.gross_amount, payment.amountIDR)) throw new Error('Status Midtrans tidak sesuai invoice.');
  const paid = verified.transaction_status === 'settlement' ||
    (verified.transaction_status === 'capture' && verified.fraud_status === 'accept');
  if (!paid) return false;
  const paidAt = new Date();
  const changed = await prisma.$transaction(async tx => {
    await lockCapacity(tx);
    const settled = await tx.payment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { status: 'SETTLED', paidAt } });
    if (!settled.count) return false;
    const invoice = await tx.invoice.update({ where: { id: payment.invoiceId }, data: { status: 'PAID', paidAt } });
    await tx.order.update({ where: { id: payment.invoice.orderId }, data: { status: 'PAID' } });
    // A released slot may already belong to another checkout.
    if (invoice.dueAt <= new Date()) {
      await queueRefund(tx, payment.invoice.orderId, payment.invoiceId, 'Pembayaran terkonfirmasi setelah reservasi berakhir.');
    }
    await tx.auditLog.create({ data: { action: 'billing.payment.settled', targetType: 'Invoice', targetId: payment.invoiceId } });
    return true;
  });
  return changed;
}

export function registerCheckout(app: FastifyInstance, wakeProvisioning: () => void) {
  let polling = false;
  let closed = false;
  async function reconcile() {
    if (polling) return;
    polling = true;
    try {
      const config = await readMidtrans();
      if (!config) return;
      const payments = await prisma.payment.findMany({
        where: { provider: 'midtrans', status: 'PENDING' },
        include: { invoice: { select: { orderId: true } } }, orderBy: { updatedAt: 'asc' }, take: 10,
      });
      for (const payment of payments) {
        if (closed) break;
        try {
          if (await verifyPayment(payment, config)) wakeProvisioning();
        } catch {
          app.log.warn({ paymentId: payment.id }, 'Pemeriksaan ulang Midtrans belum berhasil.');
        }
        await prisma.payment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { updatedAt: new Date() } });
      }
    } catch { app.log.warn('Pemeriksaan ulang pembayaran tertunda.'); }
    finally { polling = false; }
  }
  const timer = setInterval(() => { void reconcile(); }, 60_000);
  timer.unref();
  app.addHook('onClose', async () => { closed = true; clearInterval(timer); });

  app.post<{ Body: Record<string, unknown> }>('/api/billing/webhooks/midtrans', async (request, reply) => {
    const config = await readMidtrans();
    if (!config) return reply.code(404).send();
    const key = config.serverKey;
    const { order_id, status_code, gross_amount, signature_key } = request.body ?? {};
    if (typeof order_id !== 'string' || !/^[A-Za-z0-9-]{1,50}$/.test(order_id) ||
        typeof status_code !== 'string' || !/^\d{3}$/.test(status_code) ||
        typeof gross_amount !== 'string' || !/^\d{1,12}(?:\.00)?$/.test(gross_amount) ||
        typeof signature_key !== 'string' || !/^[a-f0-9]{128}$/i.test(signature_key)) {
      return reply.code(400).send({ error: 'Notifikasi pembayaran tidak valid.' });
    }
    const signature = createHash('sha512').update(order_id + status_code + gross_amount + key).digest();
    if (!timingSafeEqual(signature, Buffer.from(signature_key, 'hex'))) return reply.code(403).send();
    const payment = await prisma.payment.findUnique({
      where: { provider_externalId: { provider: 'midtrans', externalId: order_id } },
      include: { invoice: { include: { order: true } } },
    });
    if (!payment) return reply.code(404).send();
    if (!matchesAmount(gross_amount, payment.amountIDR)) return reply.code(400).send();
    if (payment.status === 'SETTLED') return { ok: true };
    const settled = await verifyPayment(payment, config);
    if (settled) wakeProvisioning();
    return { ok: true };
  });
}
