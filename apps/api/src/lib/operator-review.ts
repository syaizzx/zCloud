import { capacitySnapshot, lockCapacity } from './capacity.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zcloud/database';
import { allowAction } from './login-limit.js';
import { consumeTotp, OPERATOR_SESSION_MS } from './totp.js';
import { isSameOrigin, verifyPassword } from './auth.js';
import { verifiedAccount } from './email-verification.js';
import { checkoutEnabled } from './checkout.js';

type SessionLookup = (request: FastifyRequest) => Promise<{ id: string; user: { id: string; role: string } } | null>;
type Review = { Params: { resource: string; id: string }; Body: { decision?: string; password?: string; code?: string } };
const invoiceFields = {
  id: true, number: true, amountIDR: true, provisioningIssue: true,
  user: { select: { name: true, email: true } },
  order: { select: { type: true, plan: { select: { name: true } } } },
} as const;

export function registerOperatorReview(app: FastifyInstance, getSession: SessionLookup, wakeProvisioning: () => void) {
  app.get('/api/operator/reviews', async (request, reply) => {
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const [trials, invoices, preparing] = await Promise.all([
      prisma.trialClaim.findMany({
        where: { status: { in: ['PENDING', 'APPROVED'] }, user: { status: 'ACTIVE', OR: [...verifiedAccount.OR] } },
        orderBy: [{ status: 'asc' }, { claimedAt: 'asc' }], take: 30,
        select: { id: true, status: true, provisioningIssue: true, user: { select: { name: true, email: true } } },
      }),
      (await checkoutEnabled()) ? [] : prisma.invoice.findMany({
        where: { status: 'PENDING', dueAt: { gt: new Date() }, payments: { none: {} },
          order: { status: 'PENDING', type: { in: ['NEW', 'RENEWAL', 'UPGRADE'] } }, user: { status: 'ACTIVE' } },
        orderBy: { dueAt: 'asc' }, take: 30,
        select: invoiceFields,
      }),
      prisma.invoice.findMany({
        where: { status: 'PAID', subscriptionId: null, order: { status: 'PAID', type: { in: ['NEW', 'RENEWAL', 'UPGRADE'] } } },
        orderBy: { paidAt: 'asc' }, take: 30, select: invoiceFields,
      }),
    ]);
    return {
      trials,
      invoices: [
        ...invoices.map(invoice => ({ ...invoice, status: 'PENDING' })),
        ...preparing.map(invoice => ({ ...invoice, status: 'APPROVED' })),
      ],
      manualInvoicesEnabled: !(await checkoutEnabled()),
    };
  });

  app.post<Review>('/api/operator/reviews/:resource/:id', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const { resource, id } = request.params;
    const decision = request.body?.decision;
    if ((resource !== 'trial' && resource !== 'invoice') ||
        (decision !== 'approve' && decision !== 'reject') || !/^[a-z0-9]{1,64}$/.test(id)) {
      return reply.code(400).send({ error: 'Keputusan atau ID pengajuan tidak valid.' });
    }
    if (resource === 'invoice' && await checkoutEnabled()) {
      return reply.code(409).send({ error: 'Invoice ditangani oleh Midtrans saat pembayaran online aktif.' });
    }

    const approve = decision === 'approve';
    if (approve && !(await capacitySnapshot().catch(() => null))?.runtimeReady) {
      return reply.code(503).send({ error: 'Layanan WhatsApp belum siap. Persetujuan ditunda.' });
    }
    let verifiedHash: string | undefined;
    const { password, code } = request.body;
    if (resource === 'invoice' && approve) {
      if (typeof password !== 'string' || !password || password.length > 128 || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        return reply.code(400).send({ error: 'Masukkan kata sandi dan kode authenticator.' });
      }
      if (!await allowAction('operator-auth', session.user.id, 6, 5)) {
        return reply.code(429).send({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' });
      }
      const actor = await prisma.user.findUnique({ where: { id: session.user.id }, select: { passwordHash: true } });
      if (!actor || !await verifyPassword(password, actor.passwordHash)) {
        return reply.code(403).send({ error: 'Verifikasi operator tidak valid.' });
      }
      verifiedHash = actor.passwordHash;
    }
    const changed = await prisma.$transaction(async tx => {
      if (resource === 'trial') {
        const result = await tx.trialClaim.updateMany({
          where: { id, status: 'PENDING', user: { status: 'ACTIVE', OR: [...verifiedAccount.OR] }, subscription: { status: 'PENDING' } },
          data: { status: approve ? 'APPROVED' : 'REJECTED' },
        });
        if (!result.count) return false;
        if (!approve) {
          await tx.subscription.updateMany({
            where: { trialClaim: { id }, status: 'PENDING' }, data: { status: 'TERMINATED' },
          });
        }
      } else {
        if (approve) {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${session.user.id} FOR UPDATE`;
          const now = new Date();
          const actor = await tx.user.findFirst({ where: { id: session.user.id, role: 'ADMIN', status: 'ACTIVE',
            sessions: { some: { id: session.id, revokedAt: null, expiresAt: { gt: now },
              operatorVerifiedAt: { gt: new Date(now.getTime() - OPERATOR_SESSION_MS) } } } },
            select: { id: true, passwordHash: true, totpSecret: true } });
          if (!actor?.totpSecret || actor.passwordHash !== verifiedHash || !await consumeTotp(tx, actor, code)) return 'invalid';
        }
        await lockCapacity(tx);
        const now = new Date();
        const invoice = await tx.invoice.findUnique({ where: { id }, select: { orderId: true, number: true, amountIDR: true } });
        if (!invoice) return false;
        const result = await tx.invoice.updateMany({
          where: { id, status: 'PENDING', dueAt: { gt: now }, payments: { none: {} },
            order: { status: 'PENDING', type: { in: ['NEW', 'RENEWAL', 'UPGRADE'] } }, user: { status: 'ACTIVE' } },
          data: approve ? { status: 'PAID', paidAt: now } : { status: 'CANCELLED', cancelledAt: now },
        });
        if (!result.count) return false;
        await tx.order.update({ where: { id: invoice.orderId }, data: { status: approve ? 'PAID' : 'CANCELLED' } });
        if (approve) {
          await tx.payment.create({
            data: { invoiceId: id, provider: 'manual', externalId: invoice.number, method: 'operator',
              amountIDR: invoice.amountIDR, status: 'SETTLED', paidAt: now },
          });
        }
      }
      await tx.auditLog.create({
        data: { actorId: session.user.id, action: `operator.${resource}.${decision}`,
          targetType: resource === 'trial' ? 'TrialClaim' : 'Invoice', targetId: id },
      });
      return true;
    });

    if (changed === 'invalid') return reply.code(403).send({ error: 'Verifikasi operator tidak valid.' });
    if (!changed) return reply.code(409).send({ error: 'Pengajuan sudah diproses, kedaluwarsa, atau tidak dapat ditinjau.' });
    if (approve) wakeProvisioning();
    return { ok: true };
  });
}
