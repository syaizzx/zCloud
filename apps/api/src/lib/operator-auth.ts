import { allowAction } from './login-limit.js';
import { billingActions, billingReview, inspectRefund } from './billing-review.js';
import { accountMail } from './mail-template.js';
import { smtpError } from './smtp-error.js';
import { prisma } from '@zcloud/database';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkRateLimit, isSameOrigin, verifyPassword } from './auth.js';
import { emailVerificationRequired, sendAccountEmail, sendVerification } from './email-verification.js';
import { changeIntegration, readIntegrationStatus, readSmtp } from './integration-settings.js';
import { preparePasswordReset } from './password-reset.js';
import { consumeTotp, OPERATOR_SESSION_MS } from './totp.js';

type OperatorLookup = (request: FastifyRequest) => Promise<{ id: string; user: { id: string; role: string } } | null>;
type Change = {
  reviewId?: string; reference?: string;
  registrationEnabled?: boolean; customerId?: string; password?: string; code?: string;
  integrationId?: string; mode?: string; settings?: unknown;
};
type IntegrationStatus = Awaited<ReturnType<typeof readIntegrationStatus>>;
const policyId = 1;
const pageSize = 20;
const actions = [...billingActions, 'registration', 'revoke-sessions', 'resend-verification', 'send-password-reset', 'integration', 'smtp-test'];

export function readAuthPolicy() {
  return prisma.authPolicy.findUniqueOrThrow({ where: { id: policyId } });
}

export function registerOperatorAuth(app: FastifyInstance, getSession: OperatorLookup, providers: (settings: IntegrationStatus['oauth']) => unknown[]) {
  app.get<{ Querystring: { q?: string; page?: string } }>('/api/operator/auth', async (request, reply) => {
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 254) : '';
    const page = Number(request.query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) return reply.code(400).send({ error: 'Halaman tidak valid.' });
    const contains = { contains: query, mode: 'insensitive' as const };
    const [policy, settings, customers] = await Promise.all([
      readAuthPolicy(),
      readIntegrationStatus(),
      prisma.user.findMany({
        where: { role: 'CUSTOMER', ...(query ? { OR: [{ name: contains }, { email: contains }] } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize + 1,
        select: { id: true, name: true, email: true, status: true, emailVerifiedAt: true, emailVerificationRequired: true },
      }),
    ]);
    return {
      registrationEnabled: policy.registrationEnabled, emailVerificationRequired, mailConfigured: settings.smtp.enabled,
      smtp: settings.smtp, midtrans: settings.midtrans, integrationsAvailable: settings.available, providers: providers(settings.oauth),
      customers: customers.slice(0, pageSize), hasMore: customers.length > pageSize,
    };
  });

  app.post<{ Params: { action: string }; Body: Change }>('/api/operator/auth/:action', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const { action } = request.params;
    if (!actions.includes(action)) return reply.code(404).send();
    const { reviewId, reference, registrationEnabled, customerId, password, code, integrationId, mode, settings } = request.body ?? {};
    if (typeof password !== 'string' || !password || password.length > 128 ||
        typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        (billingActions.includes(action) ? typeof reviewId !== 'string' || !/^[a-z0-9]{1,64}$/.test(reviewId)
          : action === 'registration' ? typeof registrationEnabled !== 'boolean'
          : action !== 'integration' && action !== 'smtp-test' &&
            (typeof customerId !== 'string' || !customerId || customerId.length > 64))) {
      return reply.code(400).send({ error: 'Lengkapi data, kata sandi, dan kode authenticator.' });
    }
    if (!await allowAction('operator-auth', session.user.id, 6, 5)) {
      return reply.code(429).send({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' });
    }
    const actor = await prisma.user.findUnique({ where: { id: session.user.id }, select: { passwordHash: true } });
    if (!actor || !(await verifyPassword(password, actor.passwordHash))) {
      return reply.code(403).send({ error: 'Verifikasi operator tidak valid.' });
    }
    const inspection = action === 'queue-refund' ? await inspectRefund(reviewId!) : undefined;
    const result: { status: number; error?: string; email?: string; resetLink?: string; smtpTest?: boolean } = await prisma.$transaction(async tx => {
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

      if (billingActions.includes(action)) return billingReview(tx, latest.id, action, reviewId!, reference, inspection);
      if (action === 'registration') {
        await tx.authPolicy.update({ where: { id: policyId }, data: { registrationEnabled } });
        await tx.auditLog.create({ data: {
          actorId: latest.id, action: registrationEnabled ? 'auth.registration_opened' : 'auth.registration_closed',
          targetType: 'AuthPolicy', targetId: String(policyId),
        } });
        return { status: 200 };
      }

      if (action === 'integration') {
        const change = await changeIntegration(tx, integrationId, mode, settings);
        if (change.error) return { status: 400, error: change.error };
        await tx.auditLog.create({ data: { actorId: latest.id, action: `auth.integration.${change.mode}`,
          targetType: 'AuthIntegration', targetId: change.id } });
        return { status: 200 };
      }
      if (action === 'smtp-test') {
        await tx.auditLog.create({ data: { actorId: latest.id, action: 'auth.smtp_test_requested',
          targetType: 'User', targetId: latest.id } });
        return { status: 200, email: latest.email, smtpTest: true };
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
        if (!(await readSmtp(tx)) || customer.status !== 'ACTIVE' || Boolean(customer.emailVerifiedAt) !== reset) return { status: 409 };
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

    if (result.status === 400) return reply.code(400).send({ error: result.error });
    if (result.status === 403) return reply.code(403).send({ error: 'Verifikasi operator tidak valid atau kode sudah dipakai.' });
    if (result.status === 404) return reply.code(404).send({ error: 'Pelanggan tidak ditemukan.' });
    if (result.status === 503) return reply.code(503).send({ error: result.error });
    if (result.status === 409) return reply.code(409).send({ error: result.error ?? 'Pengiriman email tidak tersedia untuk akun ini.' });
    if (result.status === 429) return reply.code(429).send({ error: 'Batas pengiriman email tercapai.' });
    if (result.email) {
      try {
        const reset = result.resetLink && accountMail('Atur ulang kata sandi', 'Gunakan tombol ini untuk memilih kata sandi baru bagi akun zCloud Anda.', result.resetLink, 'Atur ulang kata sandi', 'Tautan berlaku 30 menit dan hanya dapat digunakan sekali.');
        const sent = result.smtpTest
          ? await sendAccountEmail(result.email, 'Uji SMTP zCloud', 'Email ini dikirim dari pengaturan SMTP di Panel Admin zCloud.')
          : reset
          ? await sendAccountEmail(result.email, 'Atur ulang kata sandi zCloud', reset.text, reset.html)
          : await sendVerification(result.email);
        if (!sent) return reply.code(409).send({ error: result.smtpTest ? 'SMTP belum aktif.' : 'Tautan email tidak dapat dikirim untuk akun ini.' });
      } catch (reason) {
        const error = smtpError(reason);
        app.log.warn(error);
        return reply.code(502).send({ error });
      }
    }
    return { ok: true };
  });
}
