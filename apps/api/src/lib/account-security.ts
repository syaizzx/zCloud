import { allowAction } from './login-limit.js';
import { passwordError } from './password-policy.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zcloud/database';
import { hashPassword, hashSessionToken, isSameOrigin, secureSession, SESSION_COOKIE_NAME, verifyPassword } from './auth.js';
import { confirmTotp, consumeTotp, prepareTotp, totpEnabled } from './totp.js';

type AccountSession = (req: FastifyRequest) => Promise<{ id: string; user: { id: string } } | null>;
type Changes = { currentPassword?: string; newPassword?: string; code?: string; challenge?: string; enrollmentToken?: string };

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
      required: user.role === 'ADMIN' };
  });

  app.post<{ Params: { action: string }; Body: Changes }>('/api/account/security/:action', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    const { action } = request.params;
    if (!['password', 'totp-prepare', 'totp-confirm'].includes(action)) return reply.code(404).send();
    if (!await allowAction('security', session.user.id, 12)) {
      return reply.code(429).send({ error: 'Terlalu banyak percobaan.' });
    }
    const { currentPassword, newPassword, code, challenge, enrollmentToken } = request.body ?? {};
    if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 128) {
      return reply.code(403).send({ error: 'Masukkan kata sandi saat ini.' });
    }
    const user = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      return reply.code(403).send({ error: 'Kata sandi saat ini tidak cocok.' });
    }
    let changes;
    if (action === 'password') {
      if (user.role === 'ADMIN' && !user.totpSecret) return reply.code(403).send({ error: 'Aktifkan 2FA terlebih dahulu.' });
      if (typeof newPassword !== 'string') return reply.code(400).send({ error: 'Isi kata sandi baru.' });
      const error = passwordError(newPassword, user.role === 'ADMIN');
      if (error) return reply.code(400).send({ error });
      changes = { passwordHash: await hashPassword(newPassword) };
    } else {
      if (user.role !== 'ADMIN' || user.totpSecret || !totpEnabled ||
          typeof enrollmentToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(enrollmentToken) ||
          user.totpEnrollmentHash !== hashSessionToken(enrollmentToken) ||
          !user.totpEnrollmentExpiresAt || user.totpEnrollmentExpiresAt <= new Date()) {
        return reply.code(403).send({ error: 'Token aktivasi tidak valid atau kedaluwarsa.' });
      }
      const binding = `${session.id}:${user.totpEnrollmentHash}`;
      if (action === 'totp-prepare') return prepareTotp(user.email, binding);
      const confirmed = confirmTotp(binding, challenge, code);
      if (!confirmed) return reply.code(400).send({ error: 'Kode authenticator salah atau pengaturan kedaluwarsa.' });
      changes = { ...confirmed, totpEnrollmentHash: null, totpEnrollmentExpiresAt: null };
    }

    const changed = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
      const latest = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (latest.status !== 'ACTIVE' || latest.passwordHash !== user.passwordHash || latest.totpSecret !== user.totpSecret ||
          (action !== 'password' && (latest.role !== 'ADMIN' || latest.totpEnrollmentHash !== user.totpEnrollmentHash ||
            !latest.totpEnrollmentExpiresAt || latest.totpEnrollmentExpiresAt <= new Date()))) return false;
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
