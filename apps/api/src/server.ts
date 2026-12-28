import { fits, freeCapacity, lockCapacity } from './lib/capacity.js';
import { passwordError } from './lib/password-policy.js';
import { readIntegrationStatus } from './lib/integration-settings.js';
import { oauthProviders, registerOAuth } from './lib/oauth.js';
import { proofOptions, registrationProof, emailVerificationRequired, registerEmailVerification, sendVerification, verifyNotice, verifiedAccount } from './lib/email-verification.js';
import { registerAccountSecurity } from './lib/account-security.js';
import { consumeTotp, ENROLLMENT_TTL_MS, OPERATOR_SESSION_MS, totpEnabled } from './lib/totp.js';
import { readAuthPolicy, registerOperatorAuth } from './lib/operator-auth.js';
import { registerPasswordReset } from './lib/password-reset.js';
import { lockSubscription, requestTrial, upgradeQuote } from './lib/subscriptions.js';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import { prisma, Prisma } from '@zcloud/database';
import { registerManagedInstances } from './lib/instances.js';
import { checkoutEnabled, checkoutUrl, registerCheckout } from './lib/checkout.js';
import { startProvisioning } from './lib/provisioning.js';
import { registerOperatorReview } from './lib/operator-review.js';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  checkRateLimit,
  createSessionToken,
  formatInvoiceNumber,
  getClientIp,
  hashPassword,
  hashSessionToken,
  authEnabled,
  authOrigin,
  secureSession,
  isSameOrigin,
  isAccountEmail,
  sanitizeNextPath,
  verifyPassword,
} from './lib/auth.js';

const port = Number(process.env.API_PORT ?? 4000);
const host = process.env.API_HOST ?? '0.0.0.0';

const app = Fastify({ logger: { serializers: {
  req(request: FastifyRequest) { return { method: request.method, url: request.url?.split('?')[0] }; },
} }, bodyLimit: 16_384 });
await app.register(cookie);

const fallbackPlans = [
  { slug: 'play', name: 'Play', description: 'Untuk mencoba pairing dan menjalankan bot ringan.', priceIDR: 0, durationDays: 3, cpuMilli: 250, memoryMiB: 256, maxSessions: 1, isTrial: true, isFeatured: false },
  { slug: 'starter', name: 'Starter', description: 'Untuk bot balasan otomatis dan kebutuhan harian.', priceIDR: 45000, durationDays: 30, cpuMilli: 500, memoryMiB: 512, maxSessions: 1, isTrial: false, isFeatured: true },
  { slug: 'medium', name: 'Medium', description: 'Untuk bot dengan lebih banyak percakapan dan fitur.', priceIDR: 89000, durationDays: 30, cpuMilli: 1000, memoryMiB: 1024, maxSessions: 1, isTrial: false, isFeatured: false },
  { slug: 'high', name: 'High', description: 'Untuk bot dengan beban lebih tinggi dan kebutuhan integrasi.', priceIDR: 159000, durationDays: 30, cpuMilli: 2000, memoryMiB: 2048, maxSessions: 1, isTrial: false, isFeatured: false },
];

async function getSession(request: FastifyRequest, accountSetup = false) {
  const rawToken = request.cookies[SESSION_COOKIE_NAME];
  if (!authEnabled || !rawToken) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(rawToken) },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
          emailVerifiedAt: true, emailVerificationRequired: true, totpSecret: true,
          trialClaim: { select: { status: true, claimedAt: true, expiresAt: true } },
        },
      },
    },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') {
    return null;
  }
  const { totpSecret, ...user } = session.user;
  if (user.emailVerificationRequired && !user.emailVerifiedAt) return null;
  if (user.role === 'ADMIN') {
    if (!totpEnabled || (totpSecret
      ? !session.operatorVerifiedAt || Date.now() - session.operatorVerifiedAt.getTime() >= OPERATOR_SESSION_MS
      : !accountSetup || !session.operatorEnrollment || session.createdAt.getTime() <= Date.now() - ENROLLMENT_TTL_MS)) return null;
  }
  return { ...session, user };
}

function setSessionCookie(reply: FastifyReply, rawToken: string, ttl: number) {
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: secureSession,
    maxAge: ttl / 1000,
  });
}

app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('Cache-Control', 'no-store');
  reply.header('X-Content-Type-Options', 'nosniff');
  return payload;
});

app.get('/healthz', async (_request, reply) => {
  try { await prisma.$queryRaw`SELECT 1`; }
  catch { return reply.code(503).send({ status: 'unavailable', service: 'zcloud-api' }); }
  return { status: 'ok', service: 'zcloud-api', uptimeSeconds: Math.floor(process.uptime()) };
});

app.get('/api/auth/config', async () => ({ enabled: authEnabled, origin: authOrigin,
  registrationEnabled: authEnabled && (await readAuthPolicy()).registrationEnabled,
  providers: oauthProviders((await readIntegrationStatus()).oauth).filter(provider => provider.enabled).map(({ id, label }) => ({ id, label })),
}));

app.setErrorHandler((error, request, reply) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return reply.code(409).send({ error: 'Data ini sudah terdaftar atau sedang diproses.' });
  }
  const status = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return reply.code(status).send({ error: 'Permintaan tidak dapat diproses.' });
  }
  request.log.error(error);
  return reply.code(500).send({ error: 'Terjadi kesalahan pada server.' });
});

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

app.post<{ Body: { name?: string; email?: string; password?: string; plan?: string } }>(
  '/api/auth/register',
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
      if (planSlug === 'play') {
        const playPlan = await tx.plan.findUnique({ where: { slug: 'play' } });
        if (playPlan?.isActive && playPlan.isTrial) await requestTrial(tx, user.id, playPlan.id);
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
  async (request, reply) => {
    if (!authEnabled) {
      return reply.code(403).send({ error: 'Akses akun memerlukan HTTPS atau instalasi lokal.' });
    }
    if (!isSameOrigin(request)) {
      return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    }
    const ip = getClientIp(request);
    if (!checkRateLimit(`login:${ip}`, 15)) {
      return reply.code(429).send({ error: 'Terlalu banyak percobaan masuk. Coba lagi nanti.' });
    }

    const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    const password = typeof request.body?.password === 'string' ? request.body.password : '';
    const nextPath = sanitizeNextPath(request.body?.next);
    if (email.length > 254 || password.length > 128 || !email || !password) {
      return reply.code(401).send({ error: 'Email atau kata sandi tidak cocok.' });
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, name: true, email: true, role: true, status: true, passwordHash: true, emailVerificationRequired: true, emailVerifiedAt: true, totpSecret: true },
    });
    const valid = user !== null && user.status === 'ACTIVE' && (await verifyPassword(password, user.passwordHash));
    if (!valid) {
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
    if (user.totpSecret && !checkRateLimit(`login-otp:${user.id}`, 6, 5 * 60_000)) {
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
    checkoutEnabled: await checkoutEnabled(),
    invoices: invoices.map(inv => ({ ...inv, status: inv.status === 'PENDING' && inv.dueAt <= now ? 'EXPIRED' : inv.status })),
  });
});

app.get('/api/billing/availability', async (request, reply) => {
  const session = await getSession(request);
  if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
  const plans = await prisma.plan.findMany({ where: { isActive: true }, select: { slug: true, cpuMilli: true, memoryMiB: true, storageMiB: true } });
  const free = await freeCapacity(prisma).catch(() => null);
  return { free, available: Object.fromEntries(plans.map(plan => [plan.slug, free ? fits(free, plan) : null])) };
});

app.post<{ Body: { plan?: string; subscriptionId?: string; upgrade?: boolean; quotedAmountIDR?: number; idempotencyKey?: string } }>(
  '/api/billing/orders',
  async (request, reply) => {
    if (!authEnabled) {
      return reply.code(403).send({ error: 'Akses akun memerlukan HTTPS atau instalasi lokal.' });
    }
    if (!isSameOrigin(request)) {
      return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    }
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });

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

    if (plan.isTrial) {
      if (renewalId) return reply.code(409).send({ error: 'Trial Play tidak dapat diperpanjang.' });
      const existingTrial = await prisma.trialClaim.findUnique({ where: { userId: session.user.id } });
      if (existingTrial) {
        return reply.code(409).send({ error: 'Akun Anda sudah pernah menggunakan trial Play.' });
      }
      const subscription = await prisma.$transaction(async tx => {
        const sub = await requestTrial(tx, session.user.id, plan.id);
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
      const free = await freeCapacity(tx).catch(() => null);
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

app.get('/api/operator/overview', async (request, reply) => {
  const session = await getSession(request);
  if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
  if (session.user.role !== 'ADMIN') return reply.code(403).send({ error: 'Akses operator diperlukan.' });
  const [customers, activePlans, pendingTrials, pendingInvoices, refunds] = await Promise.all([
    prisma.user.count({ where: { role: 'CUSTOMER' } }),
    prisma.plan.count({ where: { isActive: true } }),
    prisma.trialClaim.count({ where: { status: 'PENDING', user: { OR: [...verifiedAccount.OR] } } }),
    prisma.invoice.count({ where: { status: 'PENDING', dueAt: { gt: new Date() } } }),
    prisma.refund.findMany({
      where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 20,
      select: { id: true, amountIDR: true, reason: true, payment: { select: {
        provider: true, invoice: { select: { number: true, user: { select: { email: true } } } },
      } } },
    }),
  ]);
  return { user: session.user, customers, activePlans, pendingTrials, pendingInvoices, refunds };
});

registerEmailVerification(app);
registerPasswordReset(app);
registerAccountSecurity(app, request => getSession(request, true));
registerOAuth(app, getSession);
registerOperatorAuth(app, getSession, oauthProviders);
registerManagedInstances(app, getSession);
const wakeProvisioning = startProvisioning(app);
registerCheckout(app, wakeProvisioning);
registerOperatorReview(app, getSession, wakeProvisioning);

app.listen({ port, host }).catch((err: unknown) => {
  app.log.error(err);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await prisma.$disconnect();
  });
}
