import { prisma } from '@zcloud/database';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkRateLimit, isSameOrigin, verifyPassword } from './auth.js';
import { emailVerificationRequired, mailConfigured, sendAccountEmail, sendVerification } from './email-verification.js';
import { preparePasswordReset } from './password-reset.js';
import { consumeTotp, OPERATOR_SESSION_MS } from './totp.js';

type OperatorLookup = (request: FastifyRequest) => Promise<{ id: string; user: { id: string; role: string } } | null>;
type Change = { registrationEnabled?: boolean; customerId?: string; password?: string; code?: string };
const policyId = 1;
const pageSize = 20;
const actions = ['registration', 'revoke-sessions', 'resend-verification', 'send-password-reset'];

export function readAuthPolicy() {
  return prisma.authPolicy.findUniqueOrThrow({ where: { id: policyId } });
}

export function registerOperatorAuth(app: FastifyInstance, getSession: OperatorLookup, providers: () => unknown[]) {
  app.get<{ Querystring: { q?: string; page?: string } }>('/api/operator/auth', async (request, reply) => {
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 254) : '';
    const page = Number(request.query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) return reply.code(400).send({ error: 'Halaman tidak valid.' });
    const contains = { contains: query, mode: 'insensitive' as const };
    const [policy, customers] = await Promise.all([
      readAuthPolicy(),
      prisma.user.findMany({
        where: { role: 'CUSTOMER', ...(query ? { OR: [{ name: contains }, { email: contains }] } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize + 1,
        select: { id: true, name: true, email: true, status: true, emailVerifiedAt: true, emailVerificationRequired: true },
      }),
    ]);
    return {
      registrationEnabled: policy.registrationEnabled, emailVerificationRequired, mailConfigured, providers: providers(),
      customers: customers.slice(0, pageSize), hasMore: customers.length > pageSize,
    };
  });

  app.post<{ Params: { action: string }; Body: Change }>('/api/operator/auth/:action', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const { action } = request.params;
    if (!actions.includes(action)) return reply.code(404).send();
    const { registrationEnabled, customerId, password, code } = request.body ?? {};
    if (typeof password !== 'string' || !password || password.length > 128 ||
        typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        (action === 'registration' ? typeof registrationEnabled !== 'boolean'
          : typeof customerId !== 'string' || !customerId || customerId.length > 64)) {
      return reply.code(400).send({ error: 'Lengkapi data, kata sandi, dan kode authenticator.' });
    }
    if (!checkRateLimit(`operator-auth:${session.user.id}`, 6, 5 * 60_000)) {
      return reply.code(429).send({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' });
    }
    const actor = await prisma.user.findUnique({ where: { id: session.user.id }, select: { passwordHash: true } });
    if (!actor || !(await verifyPassword(password, actor.passwordHash))) {
      return reply.code(403).send({ error: 'Verifikasi operator tidak valid.' });
    }
    const result = await prisma.$transaction(async tx => {
      const now = new Date();
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${session.user.id} FOR UPDATE`;
      const latest = await tx.user.findUnique({ where: { id: session.user.id } });
      const activeSession = await tx.session.findFirst({ where: {
        id: session.id, revokedAt: null, expiresAt: { gt: now },
        operatorVerifiedAt: { gt: new Date(now.getTime() - OPERATOR_SESSION_MS) },
      }, select: { id: true } });
      if (!activeSession || latest?.role !== 'ADMIN' || latest.status !== 'ACTIVE' ||
          latest.passwordHash !== actor.passwordHash || !latest.totpSecret ||
          !(await consumeTotp(tx, latest, code))) return { status: 403 };

      if (action === 'registration') {
        await tx.authPolicy.update({ where: { id: policyId }, data: { registrationEnabled } });
        await tx.auditLog.create({ data: {
          actorId: latest.id, action: registrationEnabled ? 'auth.registration_opened' : 'auth.registration_closed',
          targetType: 'AuthPolicy', targetId: String(policyId),
        } });
        return { status: 200 };
      }

      const customer = await tx.user.findFirst({
        where: { id: customerId, role: 'CUSTOMER' }, select: { id: true, email: true, emailVerifiedAt: true, status: true },
      });
      if (!customer) return { status: 404 };
      let resetLink: string | undefined;
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${customer.id} FOR UPDATE`;
      if (action === 'revoke-sessions') {
        await tx.session.updateMany({ where: { userId: customer.id, revokedAt: null }, data: { revokedAt: now } });
      } else {
        const reset = action === 'send-password-reset';
        if (!mailConfigured || customer.status !== 'ACTIVE' || Boolean(customer.emailVerifiedAt) !== reset) return { status: 409 };
        const bucket = reset ? 'reset-mail' : 'verification';
        if (!checkRateLimit(`${bucket}:${customer.email}`, 3)) return { status: 429 };
        if (reset) resetLink = await preparePasswordReset(tx, customer.id);
      }
      await tx.auditLog.create({ data: {
        actorId: latest.id, action: action === 'revoke-sessions' ? 'auth.sessions_revoked'
          : resetLink ? 'auth.password_reset_requested' : 'auth.verification_requested',
        targetType: 'User', targetId: customer.id,
      } });
      return { status: 200, email: action !== 'revoke-sessions' ? customer.email : undefined, resetLink };
    });

    if (result.status === 403) return reply.code(403).send({ error: 'Verifikasi operator tidak valid atau kode sudah dipakai.' });
    if (result.status === 404) return reply.code(404).send({ error: 'Pelanggan tidak ditemukan.' });
    if (result.status === 409) return reply.code(409).send({ error: 'Pengiriman email tidak tersedia untuk akun ini.' });
    if (result.status === 429) return reply.code(429).send({ error: 'Batas pengiriman email tercapai.' });
    if (result.email) {
      try {
        const sent = result.resetLink
          ? await sendAccountEmail(result.email, 'Atur ulang kata sandi zCloud', `Tautan reset berlaku 30 menit.\n\n${result.resetLink}`)
          : await sendVerification(result.email);
        if (!sent) return reply.code(409).send({ error: 'Akun ini tidak memerlukan pengiriman ulang.' });
      } catch {
        app.log.warn('Pengiriman email oleh operator gagal.');
        return reply.code(502).send({ error: 'Server email gagal mengirim tautan.' });
      }
    }
    return { ok: true };
  });
}
