import { passwordError } from './password-policy.js';
import type { FastifyInstance } from 'fastify';
import { prisma, type Prisma } from '@zcloud/database';
import { authOrigin, createSessionToken, checkRateLimit, getClientIp, hashPassword, hashSessionToken, isSameOrigin, secureSession, SESSION_COOKIE_NAME, isAccountEmail } from './auth.js';
import { accountMail } from './mail-template.js';
import { sendAccountEmail } from './email-verification.js';

// Callers lock the user row before issuing a replacement link.
export async function preparePasswordReset(tx: Prisma.TransactionClient, userId: string) {
  const { raw, hash } = createSessionToken();
  const now = new Date();
  await tx.passwordReset.deleteMany({ where: { OR: [{ userId }, { expiresAt: { lte: now } }] } });
  await tx.passwordReset.create({ data: { tokenHash: hash, userId, expiresAt: new Date(now.getTime() + 30 * 60_000) } });
  return new URL(`/reset-password#${raw}`, authOrigin).href;
}

export function registerPasswordReset(app: FastifyInstance) {
  app.post<{ Body: { email?: string } }>('/api/auth/forgot-password', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const allowed = checkRateLimit(`forgot-ip:${getClientIp(request)}`, 10) &&
      (isAccountEmail(email) ? checkRateLimit(`forgot-email:${email}`, 3) : false);
    if (allowed) {
      const user = await prisma.user.findFirst({ where: { email, role: 'CUSTOMER', status: 'ACTIVE' }, select: { id: true } });
      if (user) {
        const link = await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
          const current = await tx.user.findFirst({ where: { id: user.id, role: 'CUSTOMER', status: 'ACTIVE' }, select: { id: true, email: true } });
          if (!current) return null;
          const url = await preparePasswordReset(tx, current.id);
          return { url, email: current.email };
        });
        if (link) {
          const mail = accountMail('Atur ulang kata sandi', 'Kami menerima permintaan untuk mengatur ulang kata sandi akun zCloud Anda.', link.url,
            'Atur ulang kata sandi', 'Tautan berlaku 30 menit dan hanya dapat digunakan sekali.');
          void sendAccountEmail(link.email, 'Atur ulang kata sandi zCloud', mail.text, mail.html)
            .catch(() => app.log.warn('Pengiriman tautan reset kata sandi gagal.'));
        }
      }
    }
    return reply.code(202).send({ message: 'Jika akun pelanggan dapat menggunakan alamat tersebut, instruksi reset akan dikirim melalui email.' });
  });

  app.post<{ Body: { token?: string; password?: string } }>('/api/auth/reset-password', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    if (!checkRateLimit(`reset:${getClientIp(request)}`, 10)) {
      return reply.code(429).send({ error: 'Terlalu banyak percobaan. Coba kembali nanti.' });
    }
    const { token, password } = request.body ?? {};
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token) ||
        typeof password !== 'string') {
      return reply.code(400).send({ error: 'Tautan reset atau kata sandi baru tidak valid.' });
    }
    const tokenHash = hashSessionToken(token);
    const entry = await prisma.passwordReset.findUnique({ where: { tokenHash }, include: { user: { select: { role: true } } } });
    if (!entry || entry.expiresAt <= new Date()) return reply.code(400).send({ error: 'Tautan reset sudah tidak berlaku.' });

    const error = passwordError(password, entry.user.role === 'ADMIN');
    if (error) return reply.code(400).send({ error });
    const passwordHash = await hashPassword(password);
    const changed = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${entry.userId} FOR UPDATE`;
      const used = await tx.passwordReset.deleteMany({
        where: { tokenHash, expiresAt: { gt: new Date() }, user: { status: 'ACTIVE', role: entry.user.role } },
      });
      if (!used.count) return false;
      await tx.user.update({ where: { id: entry.userId }, data: { passwordHash } });
      await tx.passwordReset.deleteMany({ where: { userId: entry.userId } });
      await tx.session.updateMany({ where: { userId: entry.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: entry.userId, action: 'auth.password_reset', targetType: 'User', targetId: entry.userId } });
      return true;
    });
    if (!changed) return reply.code(400).send({ error: 'Tautan reset sudah tidak berlaku.' });
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/', secure: secureSession, httpOnly: true, sameSite: 'lax' });
    return { ok: true };
  });
}
