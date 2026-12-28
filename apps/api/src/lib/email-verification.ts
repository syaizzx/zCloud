import { timingSafeEqual } from 'node:crypto';
import { allowAction } from './login-limit.js';
import { accountMail } from './mail-template.js';
import type { FastifyInstance } from 'fastify';
import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import nodemailer from 'nodemailer';
import { readSmtp } from './integration-settings.js';
import { prisma } from '@zcloud/database';
import { authOrigin, checkRateLimit, createSessionToken, getClientIp, secureSession, verifyPassword, hashSessionToken, isSameOrigin, isAccountEmail } from './auth.js';

export const emailVerificationRequired = authOrigin.startsWith('https://') || process.env.ZCLOUD_REQUIRE_VERIFIED_EMAIL === 'true';
export const verifiedAccount = { OR: [{ emailVerificationRequired: false }, { emailVerifiedAt: { not: null } }] } as const;
export const verifyNotice = { message: 'Jika alamat dapat digunakan, lanjutkan sesuai petunjuk verifikasi atau masuk ke akun yang sudah ada.' };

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

const excludedV6 = ['2002::/16', '2001::/32', '2001:db8::/32', '2001:10::/28', '2001:2::/48']
  .map(prefix => ipaddr.IPv6.parseCIDR(prefix));

export function publicMailAddress(address: string) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  if (ip.kind() === 'ipv4') return true;
  const v6 = ip as ipaddr.IPv6;
  return v6.match(ipaddr.IPv6.parse('2000::'), 3) && !excludedV6.some(prefix => v6.match(prefix));
}

async function publicAddress(host: string) {
  const resolver = new Resolver({ timeout: 2500, tries: 1 });
  const results = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  const addresses = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  if (!addresses.length) throw Object.assign(new Error(), { code: 'EDNS' });
  if (addresses.some(address => !publicMailAddress(address))) throw Object.assign(new Error(), { code: 'EPRIVATE' });
  return addresses[0]!;
}

type SmtpConnection = NonNullable<Awaited<ReturnType<typeof readSmtp>>>;

async function dispatchMail(config: SmtpConnection, email: string, subject: string, text: string, html?: string) {
  // Connect to the vetted IP directly to avoid resolving it again. Verify TLS against the configured hostname.
  const host = config.fromPanel ? await publicAddress(config.host) : config.host;
  const transport = nodemailer.createTransport({
    host, port: config.port, secure: config.tls === 'smtps', requireTLS: config.tls === 'starttls',
    tls: isIP(config.host) ? { rejectUnauthorized: true } : { servername: config.host, rejectUnauthorized: true },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
    auth: config.username ? { user: config.username, pass: config.password } : undefined,
  });
  await transport.sendMail({ from: config.from, to: { address: email, name: '' }, subject, text, html });
  return true;
}

export async function sendVerification(email: string) {
  const config = await readSmtp();
  if (!config) return false;
  const link = await buildVerificationLink(email);
  if (!link) return false;
  const mail = accountMail('Konfirmasi alamat email Anda', 'Terima kasih sudah mendaftar di zCloud. Buka tautan ini di browser yang Anda gunakan saat mendaftar untuk mengaktifkan akun.', link, 'Verifikasi email', 'Tautan berlaku satu jam dan hanya dapat digunakan sekali.');
  return dispatchMail(config, email, 'Verifikasi email zCloud', mail.text, mail.html);
}

export async function sendAccountEmail(email: string, subject: string, text: string, html?: string) {
  const config = await readSmtp();
  return config ? dispatchMail(config, email, subject, text, html) : false;
}

// Each registration attempt has a fresh scrypt salt, including duplicate attempts.
// The cookie proves the browser created this particular password, without granting a session.
export function registrationProof(hash: string) {
  return hashSessionToken('registration:' + hash);
}
export const proofOptions = { path: '/api/auth/verify-email', secure: secureSession, httpOnly: true, sameSite: 'strict' as const };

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

  app.post<{ Body: { token?: string; currentPassword?: string } }>('/api/auth/verify-email', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    if (!checkRateLimit(`verification-token:${getClientIp(request)}`, 15)) return reply.code(429).send({ error: 'Coba lagi nanti.' });
    const { token, currentPassword } = request.body ?? {};
    const invalid = { error: 'Tautan sudah digunakan atau kedaluwarsa. Minta tautan baru dari halaman masuk.' };
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return reply.code(400).send(invalid);
    const tokenHash = hashSessionToken(token);
    const entry = await prisma.emailVerification.findUnique({ where: { tokenHash }, include: { user: { select: { passwordHash: true } } } });
    if (!entry || entry.expiresAt <= new Date()) return reply.code(400).send(invalid);
    const { passwordHash } = entry.user;
    const supplied = Buffer.from(request.cookies.zcloud_signup ?? '');
    const expected = Buffer.from(registrationProof(passwordHash));
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      if (!currentPassword) return reply.code(428).send({ error: 'Konfirmasi kata sandi pendaftaran di browser ini.' });
      if (!await allowAction('verification-proof', tokenHash, 5, 60)) {
        await prisma.emailVerification.deleteMany({ where: { tokenHash } });
        return reply.code(400).send(invalid);
      }
      if (typeof currentPassword !== 'string' || currentPassword.length > 128 || !await verifyPassword(currentPassword, passwordHash))
        return reply.code(403).send({ error: 'Kata sandi pendaftaran tidak cocok.' });
    }
    const verified = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${entry.userId} FOR UPDATE`;
      const now = new Date();
      const consumed = await tx.emailVerification.deleteMany({
        where: { tokenHash, expiresAt: { gt: now }, user: { role: 'CUSTOMER', status: 'ACTIVE', emailVerifiedAt: null, passwordHash } },
      });
      if (!consumed.count) return false;
      await tx.user.update({ where: { id: entry.userId }, data: { emailVerifiedAt: now } });
      await tx.session.updateMany({ where: { userId: entry.userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.passwordReset.deleteMany({ where: { userId: entry.userId } });
      await tx.auditLog.create({ data: { actorId: entry.userId, targetId: entry.userId, targetType: 'User', action: 'auth.email_verified' } });
      return true;
    });
    if (!verified) return reply.code(400).send({ error: 'Tautan verifikasi sudah tidak berlaku.' });
    reply.clearCookie('zcloud_signup', proofOptions);
    return { ok: true };
  });
}
