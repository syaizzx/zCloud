import { allowAction } from './login-limit.js';
import { capacitySnapshot, fits, freeCapacity, lockCapacity } from './capacity.js';
import { lockSubscription, requestTrial, upgradeQuote } from './subscriptions.js';
import { randomUUID } from 'node:crypto';
import { prisma } from '@zcloud/database';
import { checkoutEnabled, checkoutUrl } from './checkout.js';
import { checkRateLimit, formatInvoiceNumber, authEnabled, isSameOrigin } from './auth.js';
import { getSession } from './session.js';
import { type FastifyInstance } from 'fastify';

export function registerBillingRoutes(app: FastifyInstance) {
  const fallbackPlans = [
    { slug: 'play', name: 'Play', description: 'Untuk mencoba pairing dan menjalankan bot ringan.', priceIDR: 0, durationDays: 3, cpuMilli: 250, memoryMiB: 256, maxSessions: 1, isTrial: true, isFeatured: false },
    { slug: 'starter', name: 'Starter', description: 'Untuk bot balasan otomatis dan kebutuhan harian.', priceIDR: 45000, durationDays: 30, cpuMilli: 500, memoryMiB: 512, maxSessions: 1, isTrial: false, isFeatured: true },
    { slug: 'medium', name: 'Medium', description: 'Untuk bot dengan lebih banyak percakapan dan fitur.', priceIDR: 89000, durationDays: 30, cpuMilli: 1000, memoryMiB: 1024, maxSessions: 1, isTrial: false, isFeatured: false },
    { slug: 'high', name: 'High', description: 'Untuk bot dengan beban lebih tinggi dan kebutuhan integrasi.', priceIDR: 159000, durationDays: 30, cpuMilli: 2000, memoryMiB: 2048, maxSessions: 1, isTrial: false, isFeatured: false },
  ];

  app.get('/api/plans', async () => {
    try {
      const plans = await prisma.plan.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: {
          slug: true,
          name: true,
          description: true,
          priceIDR: true,
          durationDays: true,
          cpuMilli: true,
          memoryMiB: true,
          storageMiB: true,
          maxSessions: true,
          isTrial: true,
          isFeatured: true,
        },
      });
      return { source: 'postgres', plans: plans.length ? plans : fallbackPlans };
    } catch {
      return { source: 'fallback', plans: fallbackPlans };
    }
  });

  app.get('/api/billing/overview', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    const [subscriptions, invoices, trial, targets] = await prisma.$transaction([
      prisma.subscription.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: 'desc' },
        include: {
          plan: { select: { slug: true, name: true, cpuMilli: true, memoryMiB: true, storageMiB: true, durationDays: true, priceIDR: true, isTrial: true, isActive: true } },
          managedInstance: { select: { id: true, name: true, purgedAt: true } },
        },
      }),
      prisma.invoice.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: 'desc' },
        include: {
          order: { select: { status: true, type: true, purchasedDurationDays: true, plan: { select: { slug: true, name: true, durationDays: true } } } },
          subscription: { select: { managedInstance: { select: { id: true, purgedAt: true } } } },
        },
      }),
      prisma.trialClaim.findUnique({
        where: { userId: session.user.id }, select: { status: true, claimedAt: true, expiresAt: true, provisioningIssue: true },
      }),
      prisma.plan.findMany({ where: { isActive: true, isTrial: false },
        select: { slug: true, priceIDR: true, durationDays: true, cpuMilli: true, memoryMiB: true, storageMiB: true } }),
    ], { isolationLevel: 'RepeatableRead' });
    const now = new Date();
    const statusAt = (status: string, expiresAt?: Date | null) =>
      status === 'ACTIVE' && expiresAt && expiresAt <= now ? 'EXPIRED' : status;
    return reply.send({
      user: { ...session.user, trialClaim: trial ? { ...trial, status: statusAt(trial.status, trial.expiresAt) } : null },
      subscriptions: subscriptions.map(sub => ({
        ...sub, status: statusAt(sub.status, sub.expiresAt),
        upgradeQuotes: sub.status === 'ACTIVE' && sub.expiresAt && sub.expiresAt > now
          ? Object.fromEntries(targets.filter(target => target.priceIDR > sub.plan.priceIDR &&
            target.cpuMilli >= sub.plan.cpuMilli && target.memoryMiB >= sub.plan.memoryMiB &&
            target.storageMiB >= sub.plan.storageMiB).map(target => [target.slug, upgradeQuote(sub.plan, target, sub.expiresAt!, now)]))
          : {},
      })),
      panelOnly: process.env.ZCLOUD_MODE === 'panel' || process.env.ZCLOUD_MODE === 'demo',
      checkoutEnabled: await checkoutEnabled(),
      invoices: invoices.map(inv => ({ ...inv, status: inv.status === 'PENDING' && inv.dueAt <= now ? 'EXPIRED' : inv.status })),
    });
  });

  app.get('/api/billing/availability', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    const plans = await prisma.plan.findMany({ where: { isActive: true }, select: { slug: true, cpuMilli: true, memoryMiB: true, storageMiB: true } });
    const snapshot = await capacitySnapshot().catch(() => null);
    const runtimeReady = snapshot?.runtimeReady === true;
    const free = snapshot && await freeCapacity(prisma, snapshot);
    return { free, runtimeReady, available: Object.fromEntries(plans.map(plan =>
      [plan.slug, free ? fits(free, plan) : runtimeReady ? null : false])) };
  });

  app.post<{ Body: { plan?: string; subscriptionId?: string; upgrade?: boolean; quotedAmountIDR?: number; idempotencyKey?: string } }>(
    '/api/billing/orders',
    { schema: { body: { type: 'object', required: ['plan'], properties: {
        plan: { type: 'string' },
        subscriptionId: { type: 'string' },
        upgrade: { type: 'boolean' },
        quotedAmountIDR: { type: 'integer' },
        idempotencyKey: { type: 'string' }
    } } } },
    async (request, reply) => {
      if (!authEnabled) {
        return reply.code(403).send({ error: 'Akses akun memerlukan HTTPS atau instalasi lokal.' });
      }
      if (!isSameOrigin(request)) {
        return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
      }
      const session = await getSession(request);
      if (!session) return reply.code(401).send({ error: 'Belum masuk.' });

      if (!await allowAction('order', session.user.id, 20, 1)) {
        return reply.code(429).send({ error: 'Terlalu banyak pesanan. Coba lagi dalam satu menit.' });
      }
      const planSlug = typeof request.body?.plan === 'string' ? request.body.plan.trim().toLowerCase() : '';
      const renewalId = request.body?.subscriptionId;
      const upgrade = request.body?.upgrade === true;
      if (upgrade && !renewalId) return reply.code(400).send({ error: 'Pilih bot yang ingin di-upgrade.' });
      const type = upgrade ? 'UPGRADE' : renewalId ? 'RENEWAL' : 'NEW';
      if (renewalId !== undefined && (typeof renewalId !== 'string' || !/^[a-z0-9]{1,64}$/.test(renewalId))) {
        return reply.code(400).send({ error: 'Langganan tidak valid.' });
      }
      const idempotencyKey =
        typeof request.body?.idempotencyKey === 'string' && request.body.idempotencyKey.trim()
          ? request.body.idempotencyKey.trim().slice(0, 80)
          : randomUUID();

      const plan = await prisma.plan.findUnique({ where: { slug: planSlug } });
      if (!plan || !plan.isActive) {
        return reply.code(404).send({ error: 'Paket tidak ditemukan.' });
      }

      const snapshot = await capacitySnapshot().catch(() => null);
      if (!snapshot?.runtimeReady) {
        return reply.code(503).send({ error: 'Layanan WhatsApp belum siap. Pesanan dan trial belum tersedia.' });
      }
      if (plan.isTrial) {
        if (renewalId) return reply.code(409).send({ error: 'Trial Play tidak dapat diperpanjang.' });
        const existingTrial = await prisma.trialClaim.findUnique({ where: { userId: session.user.id } });
        if (existingTrial) {
          return reply.code(409).send({ error: 'Akun Anda sudah pernah menggunakan trial Play.' });
        }
        const subscription = await prisma.$transaction(async tx => {
          const sub = await requestTrial(tx, session.user.id, plan.id, snapshot);
          await tx.auditLog.create({
            data: { actorId: session.user.id, action: 'trial.play.requested', targetType: 'Subscription', targetId: sub.id },
          });
          return sub;
        });
        return reply.code(201).send({ type: 'trial', subscription });
      }

      const created = await prisma.$transaction(async tx => {
        await lockCapacity(tx);
        const existing = await tx.order.findUnique({
          where: { userId_idempotencyKey: { userId: session.user.id, idempotencyKey } }, include: { invoice: true },
        });
        if (existing) {
          if (!existing.invoice || existing.planId !== plan.id || existing.type !== type ||
              (renewalId && existing.subscriptionId !== renewalId)) return null;
          return { order: existing, invoice: existing.invoice, repeated: true };
        }
        if (type === 'NEW' && await tx.invoice.findFirst({
          where: { userId: session.user.id, status: 'PENDING', dueAt: { gt: new Date() },
            order: { type: 'NEW', status: 'PENDING' } }, select: { id: true },
        })) return 'pending';
        let credit;
        let upgradeEnd: Date | null = null;
        if (renewalId) {
          const sub = await lockSubscription(tx, renewalId);
          if (!sub || sub.userId !== session.user.id || (upgrade ? (sub.status !== 'ACTIVE' || !sub.expiresAt || sub.expiresAt <= new Date() ||
                plan.priceIDR <= sub.plan.priceIDR || plan.cpuMilli < sub.plan.cpuMilli ||
                plan.memoryMiB < sub.plan.memoryMiB || plan.storageMiB < sub.plan.storageMiB) : sub.planId !== plan.id) ||
              (sub.status !== 'ACTIVE' && sub.status !== 'EXPIRED') ||
              !sub.managedInstance || sub.managedInstance.ownerId !== session.user.id || sub.managedInstance.purgedAt) return null;
          if (upgrade) upgradeEnd = sub.expiresAt;
          credit = sub.status === 'ACTIVE' ? sub.plan : { ...sub.plan, cpuMilli: 0, memoryMiB: 0 };
          const pending = await tx.invoice.findFirst({
            where: {
              order: { subscriptionId: renewalId, type: { in: ['UPGRADE', 'RENEWAL'] }, status: { in: ['PENDING', 'PAID'] } },
              subscriptionId: null,
              OR: [{ status: 'PAID' }, { status: 'PENDING', dueAt: { gt: new Date() } }],
            },
            select: { id: true },
          });
          if (pending) return null;
        }
        const free = snapshot && await freeCapacity(tx, snapshot);
        if (!free) return 'offline';
        if (!fits(free, plan, credit)) return 'full';
        const now = new Date();
        const quote = upgradeEnd && credit && upgradeQuote(credit, plan, upgradeEnd, now);
        if (upgrade && (!quote || (request.body?.quotedAmountIDR !== undefined &&
            request.body.quotedAmountIDR !== quote.amountIDR))) return 'changed';
        const amountIDR = quote?.amountIDR ?? plan.priceIDR;
        const dueAt = new Date(Math.min(now.getTime() + 30 * 60_000, upgradeEnd?.getTime() ?? Infinity));
        if (dueAt.getTime() - now.getTime() < 60_000) return 'changed';
        const order = await tx.order.create({
          data: {
            userId: session.user.id,
            planId: plan.id,
            type, reservedUntil: dueAt,
            subscriptionId: renewalId,
            status: 'PENDING',
            amountIDR,
            purchasedCpuMilli: plan.cpuMilli,
            purchasedMemoryMiB: plan.memoryMiB,
            purchasedDurationDays: upgrade ? 0 : plan.durationDays,
            idempotencyKey,
          },
        });
        const invoice = await tx.invoice.create({
          data: {
            number: formatInvoiceNumber(),
            userId: session.user.id,
            orderId: order.id,
            amountIDR,
            status: 'PENDING',
            dueAt,
          },
        });
        await tx.auditLog.create({
          data: { actorId: session.user.id, action: 'billing.invoice.created', targetType: 'Invoice', targetId: invoice.id },
        });
        return { order, invoice, repeated: false };
      }, { timeout: 40_000 });

      if (!created) return reply.code(409).send({ error: 'Pesanan tidak valid atau masih ada invoice untuk bot ini.' });
      if (created === 'pending') return reply.code(409).send({ error: 'Selesaikan invoice pembelian sebelumnya atau tunggu batas pembayarannya berakhir.' });
      if (created === 'changed') return reply.code(409).send({ error: 'Harga berubah atau masa aktif hampir habis. Periksa kembali paket sebelum membayar.' });
      if (created === 'offline') return reply.code(503).send({ error: 'Kapasitas node belum dapat diperiksa. Coba lagi nanti.' });
      if (created === 'full') return reply.code(409).send({ error: 'Kapasitas node tidak cukup. Belum ada tagihan baru.' });
      const url = await checkoutUrl(created.invoice).catch(() => null);
      return reply.code(created.repeated ? 200 : 201).send({ type: 'invoice', order: created.order, invoice: created.invoice, checkoutUrl: url });
    },
  );

  app.post<{ Params: { id: string } }>('/api/billing/invoices/:id/checkout', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    if (!(await checkoutEnabled())) return reply.code(503).send({ error: 'Pembayaran belum tersedia.' });
    if (!checkRateLimit(`checkout:${session.user.id}`, 12, 60_000)) {
      return reply.code(429).send({ error: 'Coba lagi dalam satu menit.' });
    }
    const invoice = await prisma.invoice.findFirst({ where: { id: request.params.id, userId: session.user.id } });
    if (!invoice) return reply.code(404).send({ error: 'Invoice tidak ditemukan.' });
    if (invoice.status !== 'PENDING' || invoice.dueAt <= new Date()) {
      return reply.code(409).send({ error: 'Invoice ini sudah tidak dapat dibayar.' });
    }
    const url = await checkoutUrl(invoice).catch(() => null);
    if (!url) return reply.code(503).send({ error: 'Checkout sementara tidak tersedia. Coba lagi dari riwayat invoice.' });
    return { checkoutUrl: url };
  });
}
