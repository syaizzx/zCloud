import { allowAction, allowLogin } from './login-limit.js';
import { registrationCapacity } from './capacity.js';
import { passwordError } from './password-policy.js';
import { readIntegrationStatus } from './integration-settings.js';
import { oauthProviders } from './oauth.js';
import { proofOptions, registrationProof, emailVerificationRequired, sendVerification, verifyNotice } from './email-verification.js';
import { consumeTotp, ENROLLMENT_TTL_MS, OPERATOR_SESSION_MS, totpEnabled } from './totp.js';
import { readAuthPolicy } from './operator-auth.js';
import { requestTrial } from './subscriptions.js';
import { prisma } from '@zcloud/database';
import { SESSION_COOKIE_NAME, SESSION_TTL_MS, checkRateLimit, createSessionToken, getClientIp, hashPassword, hashSessionToken, authEnabled, authOrigin, secureSession, isSameOrigin, isAccountEmail, sanitizeNextPath, verifyPassword } from './auth.js';
import { getSession, setSessionCookie } from './session.js';
import { type FastifyInstance } from 'fastify';

const dummyHash = '0'.repeat(32) + ':' + '0'.repeat(128);

export function registerAuthRoutes(app: FastifyInstance) {
  const cleanup = setInterval(() => {
    void prisma.loginLimit.deleteMany({ where: { expires: { lte: new Date() } } })
      .catch(() => app.log.warn('Pembersihan batas login tertunda.'));
  }, 600_000);
  cleanup.unref();
  app.addHook('onClose', async () => { clearInterval(cleanup); });

  app.get('/api/auth/config', async () => ({ enabled: authEnabled, origin: authOrigin,
    registrationEnabled: authEnabled && (await readAuthPolicy()).registrationEnabled,
    providers: oauthProviders((await readIntegrationStatus()).oauth).filter(provider => provider.enabled).map(({ id, label }) => ({ id, label })),
  }));

  app.post<{ Body: { name?: string; email?: string; password?: string; plan?: string } }>(
    '/api/auth/register',
    { schema: { body: { type: 'object', required: ['name', 'email', 'password'], properties: {
        name: { type: 'string' },
        email: { type: 'string' },
        password: { type: 'string' },
        plan: { type: 'string' }
    } } } },
    async (request, reply) => {
      if (!authEnabled) {
        return reply.code(403).send({ error: 'Akses akun memerlukan HTTPS atau instalasi lokal.' });
      }
      if (!isSameOrigin(request)) {
        return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
      }
      const ip = getClientIp(request);
      if (!checkRateLimit(`reg:${ip}`, 10)) {
        return reply.code(429).send({ error: 'Terlalu banyak percobaan daftar. Coba lagi nanti.' });
      }

      const name = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
      const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
      const password = typeof request.body?.password === 'string' ? request.body.password : '';
      const planSlug = typeof request.body?.plan === 'string' ? request.body.plan.trim().toLowerCase() : '';

      if (name.length < 2 || name.length > 80) {
        return reply.code(400).send({ error: 'Nama lengkap harus antara 2 hingga 80 karakter.' });
      }
      if (!isAccountEmail(email)) {
        return reply.code(400).send({ error: 'Masukkan alamat email yang valid.' });
      }
      const error = passwordError(password);
      if (error) return reply.code(400).send({ error });

      const passwordHash = await hashPassword(password);
      const snapshot = planSlug === 'play' ? await registrationCapacity().catch(() => null) : null;
      const registrationOpen = await prisma.$transaction(async tx => {
        const [policy] = await tx.$queryRaw<{ registrationEnabled: boolean }[]>`
          SELECT "registrationEnabled" FROM auth_policy WHERE id = 1 FOR SHARE
        `;
        if (!policy?.registrationEnabled) return false;
        const [user] = await tx.user.createManyAndReturn({
          data: { name, email, passwordHash, emailVerificationRequired },
          skipDuplicates: true, select: { id: true },
        });
        if (!user) return true;
        if (planSlug === 'play' && snapshot?.runtimeReady) {
          const playPlan = await tx.plan.findUnique({ where: { slug: 'play' } });
          if (playPlan?.isActive && playPlan.isTrial) await requestTrial(tx, user.id, playPlan.id, snapshot);
        }
        await tx.auditLog.create({
          data: { actorId: user.id, action: 'auth.register', targetType: 'User', targetId: user.id },
        });
        return true;
      });
      if (!registrationOpen) return reply.code(403).send({ error: 'Pendaftaran akun sedang ditutup.' });
      if (emailVerificationRequired) reply.setCookie('zcloud_signup', registrationProof(passwordHash), { ...proofOptions, maxAge: 3600 });
      if (emailVerificationRequired && checkRateLimit(`verification:${email}`, 3)) {
        void sendVerification(email).catch(() => app.log.warn('Pengiriman verifikasi email gagal.'));
      }
      return reply.code(202).send({ ...verifyNotice, verificationRequired: emailVerificationRequired });
    },
  );

  app.post<{ Body: { email?: string; password?: string; next?: string; otp?: string } }>(
    '/api/auth/login',
    { schema: { body: { type: 'object', required: ['email', 'password'], properties: {
        email: { type: 'string' },
        password: { type: 'string' },
        next: { type: 'string' },
        otp: { type: 'string' }
    } } } },
    async (request, reply) => {
      if (!authEnabled) {
        return reply.code(403).send({ error: 'Akses akun memerlukan HTTPS atau instalasi lokal.' });
      }
      if (!isSameOrigin(request)) {
        return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
      }
      const ip = getClientIp(request);
      if (!await allowLogin('ip', ip)) {
        return reply.code(429).send({ error: 'Terlalu banyak percobaan masuk. Coba lagi nanti.' });
      }

      const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
      const password = typeof request.body?.password === 'string' ? request.body.password : '';
      const nextPath = sanitizeNextPath(request.body?.next);
      if (email.length > 254 || password.length > 128 || !email || !password) {
        return reply.code(401).send({ error: 'Email atau kata sandi tidak cocok.' });
      }

      if (!await allowLogin('pair', JSON.stringify([email, ip]))) {
        return reply.code(429).send({ error: 'Terlalu banyak percobaan masuk. Coba lagi nanti.' });
      }
      if (!await allowLogin('email', email)) {
        if (await prisma.user.findFirst({ where: { email, role: 'ADMIN' }, select: { id: true } })) {
          app.log.warn('Batas login global akun operator tercapai.');
        }
        return reply.code(429).send({ error: 'Terlalu banyak percobaan masuk. Coba lagi nanti.' });
      }

      const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, name: true, email: true, role: true, status: true, passwordHash: true, emailVerificationRequired: true, emailVerifiedAt: true, totpSecret: true },
      });
      const valid = await verifyPassword(password, user?.status === 'ACTIVE' ? user.passwordHash : dummyHash);
      if (!user || user.status !== 'ACTIVE' || !valid) {
        return reply.code(401).send({ error: 'Email atau kata sandi tidak cocok.' });
      }

      if (user.emailVerificationRequired && !user.emailVerifiedAt) {
        return reply.code(403).send({ error: 'Verifikasi email sebelum masuk.', code: 'EMAIL_REQUIRED' });
      }
      const operator = user.role === 'ADMIN';
      if (operator && !totpEnabled) return reply.code(503).send({ error: 'Keamanan operator belum dikonfigurasi di server.' });
      if (user.totpSecret && !request.body?.otp) {
        return reply.code(401).send({ error: 'Masukkan kode dari aplikasi authenticator.', code: 'OTP_REQUIRED' });
      }
      if (user.totpSecret && !await allowAction('login-otp', user.id, 6, 5)) {
        return reply.code(429).send({ error: 'Terlalu banyak percobaan kode authenticator.' });
      }
      const { raw, hash } = createSessionToken();
      const verifiedAt = new Date();
      const ttl = operator ? (user.totpSecret ? OPERATOR_SESSION_MS : ENROLLMENT_TTL_MS) : SESSION_TTL_MS;
      const expiresAt = new Date(verifiedAt.getTime() + ttl);
      const loggedIn = await prisma.$transaction(async tx => {
        const [current] = await tx.$queryRaw<{ passwordHash: string; totpSecret: string | null; role: string }[]>`
          SELECT "passwordHash", "totpSecret", role FROM users WHERE id = ${user.id} AND status = 'ACTIVE' FOR UPDATE
        `;
        if (current?.passwordHash !== user.passwordHash || current.totpSecret !== user.totpSecret || current.role !== user.role) return false;
        if (!(await consumeTotp(tx, user, request.body?.otp))) return false;
        await tx.session.create({
          data: {
            userId: user.id, tokenHash: hash, expiresAt, ipAddress: ip,
            operatorVerifiedAt: operator && user.totpSecret ? verifiedAt : null,
            operatorEnrollment: operator && !user.totpSecret,
            userAgent: String(request.headers['user-agent'] ?? '').slice(0, 250) || null,
          },
        });
        await tx.auditLog.create({ data: { actorId: user.id, action: 'auth.login', targetType: 'User', targetId: user.id } });
        return true;
      });
      if (!loggedIn) return reply.code(401).send(user.totpSecret
        ? { error: 'Kode authenticator salah atau sudah digunakan.', code: 'OTP_REQUIRED' }
        : { error: 'Email atau kata sandi tidak cocok.' });

      setSessionCookie(reply, raw, ttl);
      return reply.send({
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        redirectTo: operator ? (user.totpSecret ? '/panel' : '/aktivasi-operator') : nextPath,
      });
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    if (!isSameOrigin(request)) {
      return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    }
    const rawToken = request.cookies[SESSION_COOKIE_NAME];
    if (rawToken) {
      await prisma.session.updateMany({
        where: { tokenHash: hashSessionToken(rawToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/', secure: secureSession, httpOnly: true, sameSite: 'lax' });
    return reply.send({ ok: true, redirectTo: '/masuk' });
  });

  app.get('/api/auth/me', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    return reply.send({ user: session.user });
  });
}
