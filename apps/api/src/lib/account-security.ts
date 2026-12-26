import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zcloud/database';
import { checkRateLimit, getClientIp, hashPassword, isSameOrigin, secureSession, SESSION_COOKIE_NAME, verifyPassword } from './auth.js';
import { confirmTotp, consumeTotp, prepareTotp, requireAdminTotp, totpEnabled } from './totp.js';

type AccountSession = (req: FastifyRequest) => Promise<{ user: { id: string } } | null>;
type Changes = { currentPassword?: string; newPassword?: string; code?: string; challenge?: string };

export function registerAccountSecurity(app: FastifyInstance, getSession: AccountSession) {
  app.get('/api/account/security', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: session.user.id },
      select: { id: true, role: true, name: true, email: true, emailVerifiedAt: true, totpSecret: true },
    });
    const { totpSecret, ...profile } = user;
    return { user: profile, twoFactor: Boolean(totpSecret), available: totpEnabled && user.role === 'ADMIN',
      required: requireAdminTotp && user.role === 'ADMIN' };
  });

  app.post<{ Params: { action: string }; Body: Changes }>('/api/account/security/:action', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    const { action } = request.params;
    if (!['password', 'totp-prepare', 'totp-confirm'].includes(action)) return reply.code(404).send();
    if (!checkRateLimit(`security:${session.user.id}:${getClientIp(request)}`, 12)) {
      return reply.code(429).send({ error: 'Terlalu banyak percobaan.' });
    }
    const { currentPassword, newPassword, code, challenge } = request.body ?? {};
    if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 128) {
      return reply.code(403).send({ error: 'Masukkan kata sandi saat ini.' });
    }
    const user = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      return reply.code(403).send({ error: 'Kata sandi saat ini tidak cocok.' });
    }
    if (action !== 'password' && (user.role !== 'ADMIN' || user.totpSecret || !totpEnabled)) {
      return reply.code(409).send({ error: 'Aktivasi 2FA tidak tersedia.' });
    }
    if (action === 'totp-prepare') return prepareTotp(user);

    let changes;
    if (action === 'password') {
      if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128) {
        return reply.code(400).send({ error: 'Gunakan kata sandi baru dengan 12–128 karakter.' });
      }
      changes = { passwordHash: await hashPassword(newPassword) };
    } else {
      changes = confirmTotp(user.id, challenge, code);
      if (!changes) return reply.code(400).send({ error: 'Kode authenticator salah atau pengaturan kedaluwarsa.' });
    }

    const changed = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
      const latest = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (latest.status !== 'ACTIVE' || latest.passwordHash !== user.passwordHash || latest.totpSecret !== user.totpSecret ||
          (action !== 'password' && latest.role !== 'ADMIN')) return false;
      if (action === 'password' && !(await consumeTotp(tx, latest, code))) return false;
      await tx.user.update({ where: { id: user.id }, data: changes! });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.passwordReset.deleteMany({ where: { userId: user.id } });
      await tx.auditLog.create({ data: { actorId: user.id, targetId: user.id, targetType: 'User',
        action: action === 'password' ? 'auth.password_changed' : 'auth.totp_enabled' } });
      return true;
    });
    if (!changed) return reply.code(403).send({ error: 'Kode authenticator tidak valid atau sudah dipakai. Coba lagi.' });
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/', secure: secureSession, httpOnly: true, sameSite: 'lax' });
    return { ok: true };
  });
}
