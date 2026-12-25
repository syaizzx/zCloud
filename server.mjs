import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { renderPlans, renderPlanSummary } from './web/plans.mjs';
import { getPrisma, getDbStatus, disconnectDb } from './lib/db.mjs';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashSessionToken,
  parseCookies,
  isHttpsRequest,
  buildSessionCookie,
  buildClearSessionCookie,
  isSameOrigin,
  sanitizeNextPath,
  getClientIp,
  checkRateLimit,
  formatInvoiceNumber,
} from './lib/auth.mjs';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT harus berupa angka antara 1 dan 65535.');
}

const readWeb = name => readFile(new URL(`./web/${name}`, import.meta.url), 'utf8');
const [
  index,
  account,
  dashboardHtml,
  billingHtml,
  style,
  appStyle,
  landingScript,
  accountScript,
  dashboardScript,
  billingScript,
] = await Promise.all([
  readWeb('index.html'),
  readWeb('account.html'),
  readWeb('dashboard.html'),
  readWeb('billing.html'),
  readWeb('style.css'),
  readWeb('app.css'),
  readWeb('landing.js'),
  readWeb('account.js'),
  readWeb('dashboard.js'),
  readWeb('billing.js'),
]);

const page = index.replace('{{plans}}', renderPlans());
const assets = new Map([
  ['/style.css', [style, 'text/css; charset=utf-8']],
  ['/app.css', [appStyle, 'text/css; charset=utf-8']],
  ['/landing.js', [landingScript, 'application/javascript; charset=utf-8']],
  ['/account.js', [accountScript, 'application/javascript; charset=utf-8']],
  ['/dashboard.js', [dashboardScript, 'application/javascript; charset=utf-8']],
  ['/billing.js', [billingScript, 'application/javascript; charset=utf-8']],
]);

function renderAccount(register, planId) {
  const fields = {
    mode: register ? 'register' : 'login',
    tabTitle: register ? 'Daftar' : 'Masuk',
    title: register ? 'Buat akun zCloud' : 'Masuk ke zCloud',
    headline: register ? 'Mulai dengan <em>zCloud.</em>' : 'Selamat <em>datang kembali.</em>',
    alternateUrl: register ? '/masuk' : '/daftar',
    alternateLabel: register ? 'Masuk' : 'Daftar',
    alternatePrompt: register ? 'Sudah punya akun?' : 'Belum punya akun?',
    nameField: register ? '<label for="name">Nama lengkap</label><input id="name" name="name" autocomplete="name" minlength="2" placeholder="Contoh: Budi Santoso" required>' : '',
    passwordAutocomplete: register ? 'new-password' : 'current-password',
    passwordRule: register ? 'minlength="8" placeholder="Minimal 8 karakter"' : 'placeholder="Masukkan kata sandi"',
    button: register ? 'Daftar' : 'Masuk',
    plan: register ? renderPlanSummary(planId) : '',
    availability: register
      ? 'Akun dan sesi login disimpan aman di PostgreSQL internal.'
      : 'Masuk untuk mengelola instance bot dan tagihan Anda.',
    planSlug: register && planId ? String(planId).replace(/[^a-z0-9_-]/gi, '') : '',
  };
  return account.replace(/\{\{(\w+)\}\}/g, (_, name) => fields[name] ?? '');
}

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
};

const landingHeaders = {
  'Content-Security-Policy': securityHeaders['Content-Security-Policy'].replace(
    "style-src 'self'", "style-src 'self' 'unsafe-inline'",
  ),
};

function send(request, response, status, type, body, headers = {}) {
  response.writeHead(status, {
    ...securityHeaders,
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

function sendJson(request, response, status, payload, headers = {}) {
  return send(request, response, status, 'application/json; charset=utf-8', JSON.stringify(payload), headers);
}

function redirect(response, location, headers = {}) {
  response.writeHead(302, {
    ...securityHeaders,
    Location: location,
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end();
}

async function readJsonBody(request, maxBytes = 16_384) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  return JSON.parse(raw);
}

async function getSessionContext(request) {
  const cookies = parseCookies(request.headers.cookie);
  const rawToken = cookies.get(SESSION_COOKIE_NAME);
  if (!rawToken) return null;
  const prisma = await getPrisma();
  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
          trialClaim: {
            select: { status: true, claimedAt: true, expiresAt: true },
          },
        },
      },
    },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') {
    return null;
  }
  return session;
}

const fallbackPlans = [
  { slug: 'play', name: 'Play', description: 'Untuk mencoba pairing dan menjalankan bot ringan.', priceIDR: 0, durationDays: 3, cpuMilli: 250, memoryMiB: 256, maxSessions: 1, isTrial: true, isFeatured: false },
  { slug: 'starter', name: 'Starter', description: 'Untuk bot balasan otomatis dan kebutuhan harian.', priceIDR: 45000, durationDays: 30, cpuMilli: 500, memoryMiB: 512, maxSessions: 1, isTrial: false, isFeatured: true },
  { slug: 'medium', name: 'Medium', description: 'Untuk bot dengan lebih banyak percakapan dan fitur.', priceIDR: 89000, durationDays: 30, cpuMilli: 1000, memoryMiB: 1024, maxSessions: 1, isTrial: false, isFeatured: false },
  { slug: 'high', name: 'High', description: 'Untuk bot dengan beban lebih tinggi dan kebutuhan integrasi.', priceIDR: 159000, durationDays: 30, cpuMilli: 2000, memoryMiB: 2048, maxSessions: 1, isTrial: false, isFeatured: false },
];

async function handleApi(request, response, path, search) {
  const method = request.method;
  const secure = isHttpsRequest(request);

  if (method === 'POST' && !isSameOrigin(request)) {
    return sendJson(request, response, 403, { error: 'Permintaan lintas origin ditolak.' });
  }

  if (path === '/api/plans' && method === 'GET') {
    try {
      const prisma = await getPrisma();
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
          maxSessions: true,
          isTrial: true,
          isFeatured: true,
        },
      });
      return sendJson(request, response, 200, { source: 'postgres', plans: plans.length ? plans : fallbackPlans });
    } catch {
      return sendJson(request, response, 200, { source: 'fallback', plans: fallbackPlans });
    }
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const ip = getClientIp(request);
    if (!checkRateLimit(`reg:${ip}`, { limit: 10, windowMs: 10 * 60_000 })) {
      return sendJson(request, response, 429, { error: 'Terlalu banyak percobaan daftar. Coba lagi beberapa menit lagi.' });
    }
    let body;
    try {
      body = await readJsonBody(request);
    } catch {
      return sendJson(request, response, 400, { error: 'Format data tidak valid.' });
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const planSlug = typeof body.plan === 'string' ? body.plan.trim().toLowerCase() : '';

    if (name.length < 2 || name.length > 80) {
      return sendJson(request, response, 400, { error: 'Nama lengkap harus antara 2 hingga 80 karakter.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(request, response, 400, { error: 'Masukkan alamat email yang valid.' });
    }
    if (password.length < 8 || password.length > 128) {
      return sendJson(request, response, 400, { error: 'Kata sandi minimal 8 karakter.' });
    }

    const prisma = await getPrisma();
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      return sendJson(request, response, 409, { error: 'Email sudah terdaftar. Silakan masuk.' });
    }

    const passwordHash = await hashPassword(password);
    const { raw, hash } = createSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    const result = await prisma.$transaction(async tx => {
      const user = await tx.user.create({
        data: { name, email, passwordHash },
        select: { id: true, name: true, email: true, role: true },
      });
      await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: hash,
          expiresAt,
          ipAddress: ip,
          userAgent: String(request.headers['user-agent'] ?? '').slice(0, 250) || null,
        },
      });
      let trialActivated = false;
      if (planSlug === 'play') {
        const playPlan = await tx.plan.findUnique({ where: { slug: 'play' } });
        if (playPlan && playPlan.isTrial) {
          const startsAt = new Date();
          const trialEndsAt = new Date(startsAt.getTime() + playPlan.durationDays * 86400_000);
          const subscription = await tx.subscription.create({
            data: {
              userId: user.id,
              planId: playPlan.id,
              label: 'Bot Uji Coba (Play)',
              status: 'ACTIVE',
              startsAt,
              expiresAt: trialEndsAt,
              graceEndsAt: new Date(trialEndsAt.getTime() + 7 * 86400_000),
            },
          });
          await tx.trialClaim.create({
            data: {
              userId: user.id,
              subscriptionId: subscription.id,
              status: 'ACTIVE',
              expiresAt: trialEndsAt,
            },
          });
          trialActivated = true;
        }
      }
      await tx.auditLog.create({
        data: { actorId: user.id, action: 'auth.register', targetType: 'User', targetId: user.id },
      });
      return { user, trialActivated };
    });

    const redirectTo = planSlug && planSlug !== 'play'
      ? `/billing?paket=${encodeURIComponent(planSlug)}`
      : '/dashboard';
    return sendJson(
      request,
      response,
      201,
      { user: result.user, trialActivated: result.trialActivated, redirectTo },
      { 'Set-Cookie': buildSessionCookie(raw, { secure }) },
    );
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const ip = getClientIp(request);
    if (!checkRateLimit(`login:${ip}`, { limit: 15, windowMs: 10 * 60_000 })) {
      return sendJson(request, response, 429, { error: 'Terlalu banyak percobaan masuk. Coba lagi nanti.' });
    }
    let body;
    try {
      body = await readJsonBody(request);
    } catch {
      return sendJson(request, response, 400, { error: 'Format data tidak valid.' });
    }
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const nextPath = sanitizeNextPath(body.next || new URLSearchParams(search).get('next'));

    const prisma = await getPrisma();
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, name: true, email: true, role: true, status: true, passwordHash: true },
    });
    const valid = user && user.status === 'ACTIVE' && (await verifyPassword(password, user.passwordHash));
    if (!valid) {
      return sendJson(request, response, 401, { error: 'Email atau kata sandi tidak cocok.' });
    }

    const { raw, hash } = createSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await prisma.$transaction([
      prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: hash,
          expiresAt,
          ipAddress: ip,
          userAgent: String(request.headers['user-agent'] ?? '').slice(0, 250) || null,
        },
      }),
      prisma.auditLog.create({
        data: { actorId: user.id, action: 'auth.login', targetType: 'User', targetId: user.id },
      }),
    ]);

    return sendJson(
      request,
      response,
      200,
      { user: { id: user.id, name: user.name, email: user.email, role: user.role }, redirectTo: nextPath },
      { 'Set-Cookie': buildSessionCookie(raw, { secure }) },
    );
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const cookies = parseCookies(request.headers.cookie);
    const rawToken = cookies.get(SESSION_COOKIE_NAME);
    if (rawToken) {
      try {
        const prisma = await getPrisma();
        await prisma.session.updateMany({
          where: { tokenHash: hashSessionToken(rawToken), revokedAt: null },
          data: { revokedAt: new Date() },
        });
      } catch {
        // Tetap hapus cookie meskipun DB sedang tidak tersedia
      }
    }
    return sendJson(
      request,
      response,
      200,
      { ok: true, redirectTo: '/masuk' },
      { 'Set-Cookie': buildClearSessionCookie({ secure }) },
    );
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const session = await getSessionContext(request);
    if (!session) return sendJson(request, response, 401, { error: 'Belum masuk.' });
    return sendJson(request, response, 200, { user: session.user });
  }

  if (path === '/api/billing/overview' && method === 'GET') {
    const session = await getSessionContext(request);
    if (!session) return sendJson(request, response, 401, { error: 'Belum masuk.' });
    const prisma = await getPrisma();
    const [subscriptions, invoices] = await Promise.all([
      prisma.subscription.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: 'desc' },
        include: { plan: { select: { slug: true, name: true, cpuMilli: true, memoryMiB: true, priceIDR: true, isTrial: true } } },
      }),
      prisma.invoice.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: 'desc' },
        include: { order: { select: { plan: { select: { slug: true, name: true, durationDays: true } } } } },
      }),
    ]);
    return sendJson(request, response, 200, {
      user: session.user,
      subscriptions,
      invoices,
    });
  }

  if (path === '/api/billing/orders' && method === 'POST') {
    const session = await getSessionContext(request);
    if (!session) return sendJson(request, response, 401, { error: 'Belum masuk.' });
    let body;
    try {
      body = await readJsonBody(request);
    } catch {
      return sendJson(request, response, 400, { error: 'Format data tidak valid.' });
    }
    const planSlug = typeof body.plan === 'string' ? body.plan.trim().toLowerCase() : '';
    const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 80)
      : randomUUID();

    const prisma = await getPrisma();
    const plan = await prisma.plan.findUnique({ where: { slug: planSlug } });
    if (!plan || !plan.isActive) {
      return sendJson(request, response, 404, { error: 'Paket tidak ditemukan.' });
    }

    if (plan.isTrial) {
      const existingTrial = await prisma.trialClaim.findUnique({ where: { userId: session.user.id } });
      if (existingTrial) {
        return sendJson(request, response, 409, { error: 'Akun Anda sudah pernah menggunakan trial Play.' });
      }
      const startsAt = new Date();
      const expiresAt = new Date(startsAt.getTime() + plan.durationDays * 86400_000);
      const subscription = await prisma.$transaction(async tx => {
        const sub = await tx.subscription.create({
          data: {
            userId: session.user.id,
            planId: plan.id,
            label: 'Bot Uji Coba (Play)',
            status: 'ACTIVE',
            startsAt,
            expiresAt,
            graceEndsAt: new Date(expiresAt.getTime() + 7 * 86400_000),
          },
          include: { plan: true },
        });
        await tx.trialClaim.create({
          data: { userId: session.user.id, subscriptionId: sub.id, status: 'ACTIVE', expiresAt },
        });
        await tx.auditLog.create({
          data: { actorId: session.user.id, action: 'trial.play.claimed', targetType: 'Subscription', targetId: sub.id },
        });
        return sub;
      });
      return sendJson(request, response, 201, { type: 'trial', subscription });
    }

    const existingOrder = await prisma.order.findUnique({
      where: { idempotencyKey },
      include: { invoice: true },
    });
    if (existingOrder) {
      return sendJson(request, response, 200, { type: 'invoice', order: existingOrder, invoice: existingOrder.invoice });
    }

    const dueAt = new Date(Date.now() + 24 * 60 * 60_000);
    const reservedUntil = new Date(Date.now() + 30 * 60_000);
    const created = await prisma.$transaction(async tx => {
      const order = await tx.order.create({
        data: {
          userId: session.user.id,
          planId: plan.id,
          type: 'NEW',
          status: 'PENDING',
          amountIDR: plan.priceIDR,
          idempotencyKey,
          reservedUntil,
        },
      });
      const invoice = await tx.invoice.create({
        data: {
          number: formatInvoiceNumber(),
          userId: session.user.id,
          orderId: order.id,
          amountIDR: plan.priceIDR,
          status: 'PENDING',
          dueAt,
        },
      });
      await tx.auditLog.create({
        data: { actorId: session.user.id, action: 'billing.invoice.created', targetType: 'Invoice', targetId: invoice.id },
      });
      return { order, invoice };
    });

    return sendJson(request, response, 201, { type: 'invoice', ...created });
  }

  return sendJson(request, response, 404, { error: 'Endpoint API tidak ditemukan.' });
}

const server = createServer(async (request, response) => {
  try {
    const [path, search] = request.url.split('?', 2);

    if (path.startsWith('/api/')) {
      return await handleApi(request, response, path, search ?? '');
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return send(request, response, 405, 'text/plain; charset=utf-8',
        'Method Not Allowed', { Allow: 'GET, HEAD' });
    }

    if (path === '/healthz') {
      return sendJson(request, response, 200, {
        status: 'ok',
        service: 'zcloud-web',
        db: getDbStatus(),
        uptimeSeconds: Math.floor(process.uptime()),
      });
    }

    if (path === '/') {
      return send(request, response, 200, 'text/html; charset=utf-8', page, landingHeaders);
    }

    if (path === '/masuk' || path === '/daftar') {
      const planId = new URLSearchParams(search).get('paket');
      return send(request, response, 200, 'text/html; charset=utf-8', renderAccount(path === '/daftar', planId));
    }

    if (path === '/dashboard' || path === '/billing') {
      if (process.env.DATABASE_URL) {
        const session = await getSessionContext(request);
        if (!session) return redirect(response, `/masuk?next=${encodeURIComponent(path)}`);
      }
      return send(request, response, 200, 'text/html; charset=utf-8', path === '/dashboard' ? dashboardHtml : billingHtml);
    }

    const asset = assets.get(path);
    if (asset) {
      const [body, type] = asset;
      return send(request, response, 200, type, body);
    }

    return send(request, response, 404, 'text/plain; charset=utf-8', 'Halaman tidak ditemukan.');
  } catch (error) {
    console.error('Request error:', error?.message ?? error);
    return sendJson(request, response, 500, { error: 'Terjadi kesalahan internal pada server.' });
  }
});

server.listen(port, '0.0.0.0', () => console.log(`zCloud listening on port ${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await disconnectDb();
    server.close();
  });
}
