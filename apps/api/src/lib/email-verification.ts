import type { FastifyInstance } from 'fastify';
import nodemailer from 'nodemailer';
import { prisma } from '@zcloud/database';
import { authOrigin, checkRateLimit, createSessionToken, getClientIp, hashPassword, hashSessionToken, isSameOrigin } from './auth.js';

export const emailVerificationRequired = authOrigin.startsWith('https://') || process.env.ZCLOUD_REQUIRE_VERIFIED_EMAIL === 'true';
export const verifiedAccount = { OR: [{ emailVerificationRequired: false }, { emailVerifiedAt: { not: null } }] } as const;
const smtp = process.env.ZCLOUD_SMTP_URL ? new URL(process.env.ZCLOUD_SMTP_URL) : null;
const from = process.env.ZCLOUD_MAIL_FROM;
if (smtp && !['smtp:', 'smtps:'].includes(smtp.protocol)) throw new Error('Gunakan smtp: atau smtps: untuk transport email.');
const transport = smtp && from ? nodemailer.createTransport({
  host: smtp.hostname,
  port: smtp.port ? Number(smtp.port) : smtp.protocol === 'smtps:' ? 465 : 587,
  secure: smtp.protocol === 'smtps:',
  requireTLS: smtp.protocol === 'smtp:',
  connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
  disableFileAccess: true, disableUrlAccess: true,
  auth: smtp.username ? { user: decodeURIComponent(smtp.username), pass: decodeURIComponent(smtp.password) } : undefined,
}) : null;

export const mailConfigured = transport !== null;

export const verifyNotice = { message: 'Jika alamat dapat digunakan, lanjutkan sesuai petunjuk verifikasi atau masuk ke akun yang sudah ada.' };

export function isAccountEmail(email: string) {
  return email.length <= 254 && !/[<>(),;:"\\\[\]]/.test(email) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function buildVerificationLink(email: string) {
  if (!authOrigin) return null;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, emailVerifiedAt: true, status: true, role: true } });
  if (!user || user.role !== 'CUSTOMER' || user.emailVerifiedAt || user.status !== 'ACTIVE') return null;
  const { raw, hash } = createSessionToken();
  const expiresAt = new Date(Date.now() + 60 * 60_000);
  await prisma.emailVerification.upsert({
    where: { userId: user.id }, create: { userId: user.id, tokenHash: hash, expiresAt },
    update: { tokenHash: hash, expiresAt },
  });
  return new URL(`/verifikasi-email#${raw}`, authOrigin).href;
}

export async function sendVerification(email: string) {
  if (!transport) return false;
  const link = await buildVerificationLink(email);
  if (!link) return false;
  return sendAccountEmail(email, 'Verifikasi email zCloud',
    `Buka tautan ini untuk memverifikasi akun dan menetapkan kata sandi. Tautan berlaku satu jam.\n\n${link}`);
}

export async function sendAccountEmail(email: string, subject: string, text: string) {
  if (!transport) return false;
  await transport.sendMail({ from, to: { address: email, name: '' }, subject, text });
  return true;
}

export function registerEmailVerification(app: FastifyInstance) {
  app.post<{ Body: { email?: string } }>('/api/auth/resend-verification', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    if (isAccountEmail(email) &&
        checkRateLimit(`verification-ip:${getClientIp(request)}`, 12) && checkRateLimit(`verification:${email}`, 3)) {
      void sendVerification(email).catch(() => app.log.warn('Pengiriman verifikasi email gagal.'));
    }
    return reply.code(202).send(verifyNotice);
  });

  app.post<{ Body: { token?: string; password?: string } }>('/api/auth/verify-email', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    if (!checkRateLimit(`verification-token:${getClientIp(request)}`, 15)) return reply.code(429).send({ error: 'Coba lagi nanti.' });
    const { token, password } = request.body ?? {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
        typeof password !== 'string' || password.length < 12 || password.length > 128) {
      return reply.code(400).send({ error: 'Tautan atau kata sandi tidak valid.' });
    }
    const tokenHash = hashSessionToken(token);
    const entry = await prisma.emailVerification.findUnique({ where: { tokenHash } });
    if (!entry || entry.expiresAt <= new Date()) return reply.code(400).send({ error: 'Tautan verifikasi sudah tidak berlaku.' });
    const passwordHash = await hashPassword(password);
    const verified = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${entry.userId} FOR UPDATE`;
      const now = new Date();
      const consumed = await tx.emailVerification.deleteMany({
        where: { tokenHash, expiresAt: { gt: now }, user: { role: 'CUSTOMER', status: 'ACTIVE', emailVerifiedAt: null } },
      });
      if (!consumed.count) return false;
      await tx.user.update({ where: { id: entry.userId }, data: { emailVerifiedAt: now, passwordHash } });
      await tx.session.updateMany({ where: { userId: entry.userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.passwordReset.deleteMany({ where: { userId: entry.userId } });
      await tx.auditLog.create({ data: { actorId: entry.userId, targetId: entry.userId, targetType: 'User', action: 'auth.email_verified' } });
      return true;
    });
    if (!verified) return reply.code(400).send({ error: 'Tautan verifikasi sudah tidak berlaku.' });
    return { ok: true };
  });
}
