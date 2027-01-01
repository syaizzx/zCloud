import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { test } from 'node:test';

const run = promisify(execFile);
const database = process.env.ZCLOUD_TEST_DATABASE_URL;
const day = 86_400_000;
const { TOTP, Secret } = createRequire(new URL('../apps/api/package.json', import.meta.url))('otpauth');

async function until(check, timeout = 35_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(200);
  }
  throw new Error('Test fixture did not reach its expected state.');
}

test('registration, operator security, upgrades, last-slot race, payment retries and duplicate webhooks', {
  skip: !database && 'Set ZCLOUD_TEST_DATABASE_URL to test with PostgreSQL.',
  timeout: 220_000,
}, async () => {
  const url = new URL(database);
  url.searchParams.set('schema', `zcloud_test_${randomUUID().replaceAll('-', '')}`);
  const dir = await mkdtemp(join(tmpdir(), 'zcloud-lifecycle-'));
  const socket = join(dir, 'agent.sock');
  const instances = new Map();
  let inspectAllocation;
  let failure = 0;
  let disk = 1024;
  let runtimeReady = true;
  const agent = createServer(async (request, response) => {
    let content = '';
    for await (const chunk of request) content += chunk;
    const { engineId, identity, action, cpu, memory } = JSON.parse(content);
    const send = (value, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (action === 'list') return send([]);
    if (action === 'capacity') return send({
      runtimeReady,
      node: { name: 'lokal', cpu_milli: 1500, memory_mib: 3072 },
      available: { storage_mib: disk, cpu_milli: 1000, memory_mib: 2560 },
      physical: { engine_id: 'fixture-engine', cpu_milli: 2000, memory_mib: 4096 },
      allocated: { cpu_milli: 500, memory_mib: 512, instances: 1 },
    });
    if (action === 'metrics') return send({ running: 1, samples: [{ identity: 'f'.repeat(32), cpuMilli: 250, memoryMiB: 216 }] });
    if (action === 'allocation') {
      return send({ allocated: inspectAllocation ? await inspectAllocation() : instances.has(engineId) });
    }
    if (action === 'provision') {
      if (failure) return send({}, failure);
      if (!instances.has(engineId)) instances.set(engineId, { identity, paired: false, data: '', parked: false });
      return send({ identity, observed: { status: 'running', health: 'healthy' } });
    }
    const row = instances.get(engineId);
    if (row?.identity !== identity) return send({}, 404);
    if (action === 'upgrade') {
      Object.assign(row, { cpu_milli: cpu, memory_mib: memory });
      return send(row);
    }
    if (action === 'whatsapp-status') return send({ state: row.paired ? 'connected' : 'unpaired' });
    if (action === 'park' || action === 'resume') {
      row.parked = action === 'park';
      return send({ parked: row.parked });
    }
    if (action === 'purge') {
      instances.delete(engineId);
      return send({});
    }
    return send({}, 400);
  });
  await new Promise(resolve => agent.listen(socket, resolve));
  const portProbe = createServer();
  await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const { port } = portProbe.address();
  await new Promise(resolve => portProbe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const publicOrigin = 'https://zcloud.example.test';
  const env = {
    ...process.env, ZCLOUD_TRUST_CADDY: 'true', ZC_TEST_MIDTRANS_STATUS: join(dir, 'midtrans-status'), DATABASE_URL: url.href, ZCLOUD_AUTH_ORIGIN: publicOrigin, ZCLOUD_AGENT_SOCKET: socket,
    ZCLOUD_SMTP_URL: '', ZCLOUD_MAIL_FROM: '',
    ZCLOUD_OAUTH_GOOGLE_CLIENT_ID: 'fixture-google', ZCLOUD_OAUTH_GOOGLE_CLIENT_SECRET: 'fixture',
    ZCLOUD_OAUTH_GITHUB_CLIENT_ID: 'fixture-github', ZCLOUD_OAUTH_GITHUB_CLIENT_SECRET: 'fixture',
    ZCLOUD_OAUTH_DISCORD_CLIENT_ID: 'fixture-discord', ZCLOUD_OAUTH_DISCORD_CLIENT_SECRET: 'fixture',
    ZCLOUD_MIDTRANS_SERVER_KEY: '', ZCLOUD_REQUIRE_VERIFIED_EMAIL: 'true', ZCLOUD_AUTH_ENCRYPTION_KEY: 'aa'.repeat(32), API_HOST: '127.0.0.1', API_PORT: String(port), ZCLOUD_EXPIRED_RETENTION_DAYS: '1',
  };
  const previousUrl = process.env.DATABASE_URL;
  let api;
  let db;
  let output = '';
  try {
    await run('pnpm', ['db:migrate'], { env });
    await run('pnpm', ['db:seed'], { env });
    process.env.DATABASE_URL = url.href;
    const { PrismaClient } = await import('../packages/database/dist/index.js');
    db = new PrismaClient();
    api = spawn(process.execPath, ['--import', './test/fixtures/oauth-provider.mjs', '--import', './test/fixtures/midtrans.mjs', 'apps/api/dist/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    api.stdout.on('data', chunk => { output = (output + chunk).slice(-4000); });
    api.stderr.on('data', chunk => { output = (output + chunk).slice(-4000); });
    await until(async () => (await fetch(origin + '/healthz').catch(() => null))?.ok, 15_000);
    const post = (path, body, cookie, client = '192.0.2.1') => fetch(origin + path, {
      method: 'POST', headers: { 'x-zcloud-client-ip': client, origin: publicOrigin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
    const get = async (path, cookie) => {
      const response = await fetch(origin + path, { headers: cookie ? { cookie } : {} });
      assert.equal(response.status, 200);
      return response.json();
    };
    for (const weak of ['Abc1234', 'onlyletters', '12345678']) {
      assert.equal((await post('/api/auth/register', { name: 'Fixture', email: 'weak@example.test', password: weak })).status, 400);
    }
    const password = 'original-fixture-password1';
    async function register(email) {
      const create = () => post('/api/auth/register', { email, name: 'Fixture User', password });
      const response = await create();
      assert.equal(response.status, 202, await response.clone().text());
      const proof = response.headers.get('set-cookie').split(';')[0];
      assert.match(proof, /^zcloud_signup=/);
      const repeated = await create();
      assert.equal(repeated.status, 202);
      assert.deepEqual(await response.json(), await repeated.json());
      assert.equal((await post('/api/auth/login', { email, password })).status, 403);
      const { stdout } = await run(process.execPath, ['apps/api/dist/verify-email-link.js', email], { env });
      let token = new URL(stdout.trim()).hash.slice(1);
      if (email === 'other@example.test') {
        for (let i = 0; i < 5; i++) {
          assert.equal((await post('/api/auth/verify-email', { token, currentPassword: 'wrong' }, undefined, '192.0.2.' + (180 + i))).status, 403);
        }
        assert.equal((await post('/api/auth/verify-email', { token, currentPassword: password })).status, 400);
        const fresh = await run(process.execPath, ['apps/api/dist/verify-email-link.js', email], { env });
        token = new URL(fresh.stdout.trim()).hash.slice(1);
      }
      const before = await db.user.findUniqueOrThrow({ where: { email } });
      assert.equal((await post('/api/auth/verify-email', { token, password: 'attacker1' })).status, 428);
      assert.equal((await post('/api/auth/verify-email', { token, currentPassword: 'wrong' })).status, 403);
      const confirm = email === 'other@example.test' ? await post('/api/auth/verify-email', { token, currentPassword: password })
        : await post('/api/auth/verify-email', { token }, proof);
      assert.equal(confirm.status, 200);
      assert.equal((await db.user.findUniqueOrThrow({ where: { email } })).passwordHash, before.passwordHash);
      assert.equal((await post('/api/auth/verify-email', { token, password })).status, 400);
      const login = await post('/api/auth/login', { email, password });
      assert.equal(login.status, 200, await login.clone().text());
      return login.headers.get('set-cookie').split(';')[0];
    }
    const buyerEmail = 'buyer@example.test';
    const buyer = await register(buyerEmail);
    const stranger = await register('other@example.test');
    const forgotPassword = email => post('/api/auth/forgot-password', { email });
    const knownReset = await forgotPassword(buyerEmail);
    const unknownReset = await forgotPassword('missing@example.test');
    assert.equal(knownReset.status, 202);
    assert.equal(unknownReset.status, 202);
    assert.deepEqual(await knownReset.json(), await unknownReset.json());
    assert.equal(await db.passwordReset.count({ where: { userId: (await db.user.findUniqueOrThrow({ where: { email: buyerEmail } })).id } }), 1);
    const config = await get('/api/auth/config');
    assert.deepEqual(config.providers.map(provider => provider.id), ['google', 'github', 'discord']);
    assert.equal(JSON.stringify(config).includes('fixture-google'), false);

    async function oauthStart(provider, intent, cookie) {
      const response = await post(`/api/auth/oauth/${provider}/start`, { intent, plan: 'play' }, cookie);
      assert.equal(response.status, 200, await response.clone().text());
      const url = new URL((await response.json()).url);
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      const cookies = response.headers.get('set-cookie').split(';')[0] + (cookie ? `; ${cookie}` : '');
      const code = provider === 'google' ? `${url.searchParams.get('nonce')}.fixture` : 'fixture';
      const params = new URLSearchParams({ state: url.searchParams.get('state'), code });
      return {
        finish: (query = params) => fetch(`${origin}/api/auth/callback/${provider}?${query}`, {
          redirect: 'manual', headers: { cookie: cookies },
        }),
        params,
      };
    }
    const github = await oauthStart('github', 'register');
    const incorrectState = new URLSearchParams(github.params);
    incorrectState.set('state', 'x'.repeat(43));
    assert.equal((await github.finish(incorrectState)).headers.get('location'), '/masuk?oauth=failed');
    const registered = await github.finish();
    assert.equal(registered.headers.get('location'), '/dashboard');
    const social = await db.user.findUniqueOrThrow({ where: { email: 'social@example.test' }, include: { trialClaim: true } });
    assert.equal(social.role, 'CUSTOMER');
    assert.ok(social.emailVerifiedAt);
    assert.ok(['APPROVED', 'ACTIVE'].includes(social.trialClaim.status));
    await db.trialClaim.update({ where: { userId: social.id }, data: { status: 'REJECTED' } });
    await db.subscription.update({ where: { id: social.trialClaim.subscriptionId }, data: { status: 'TERMINATED' } });
    assert.equal((await github.finish()).headers.get('location'), '/masuk?oauth=failed');
    const unverified = await oauthStart('discord', 'register');
    assert.equal((await unverified.finish()).headers.get('location'), '/daftar?oauth=unverified');
    const collision = await oauthStart('google', 'login');
    assert.equal((await collision.finish()).headers.get('location'), '/masuk?oauth=link-required');
    const link = await oauthStart('google', 'link', buyer);
    assert.equal((await link.finish()).headers.get('location'), '/akun?oauth=linked');
    const linkedLogin = await oauthStart('google', 'login');
    assert.equal((await linkedLogin.finish()).headers.get('location'), '/dashboard');

    const formerCustomer = await register('admin@example.test');
    const adminUser = await db.user.update({ where: { email: 'admin@example.test' }, data: { role: 'ADMIN' } });
    assert.equal((await fetch(origin + '/api/operator/auth', { headers: { cookie: buyer } })).status, 403);
    assert.equal((await fetch(origin + '/api/account/security', { headers: { cookie: formerCustomer } })).status, 401);

    const authAdmin = otp => post('/api/auth/login', { email: adminUser.email, password, otp });
    const setupLogin = await authAdmin();
    assert.equal(setupLogin.status, 200);
    assert.equal((await setupLogin.json()).redirectTo, '/aktivasi-operator');
    const setup = setupLogin.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(origin + '/api/operator/overview', { headers: { cookie: setup } })).status, 401);
    assert.equal((await post('/api/account/security/totp-prepare', { currentPassword: password }, setup)).status, 403);
    assert.equal((await post('/api/account/security/password', { currentPassword: password, newPassword: 'blocked-password' }, setup)).status, 403);

    const { stdout: enrollmentOutput } = await run(process.execPath, ['apps/api/dist/admin-enrollment.js', adminUser.email], { env });
    const enrollmentToken = enrollmentOutput.trim();
    const enrollment = { currentPassword: password, enrollmentToken };
    const prep = await post('/api/account/security/totp-prepare', enrollment, setup);
    assert.equal(prep.status, 200);
    const { challenge, secret } = await prep.json();
    const codes = new TOTP({ secret: Secret.fromBase32(secret), algorithm: 'SHA1', period: 30, digits: 6 });
    if (Date.now() % 30_000 > 28_000) await new Promise(resolve => setTimeout(resolve, 2100));
    const timestamp = Date.now();
    const code = codes.generate({ timestamp: timestamp - 30_000 });
    const confirm = await post('/api/account/security/totp-confirm', { ...enrollment, challenge, code }, setup);
    assert.equal(confirm.status, 200);
    assert.equal((await db.user.findUnique({ where: { id: adminUser.id } })).totpEnrollmentHash, null);
    assert.equal((await fetch(origin + '/api/account/security', { headers: { cookie: setup } })).status, 401);
    assert.equal((await authAdmin()).status, 401);
    assert.equal((await authAdmin(code)).status, 401);
    const loginCode = codes.generate({ timestamp });
    const adminLogin = await authAdmin(loginCode);
    assert.equal(adminLogin.status, 200, await adminLogin.clone().text());
    assert.match(adminLogin.headers.get('set-cookie'), /Max-Age=3600/);
    assert.equal((await authAdmin(loginCode)).status, 401);
    const admin = adminLogin.headers.get('set-cookie').split(';')[0];
    assert.deepEqual((await get('/api/operator/instances', admin)).node, {
      name: 'lokal', cpuMilli: 1500, memoryMiB: 3072, host: { cpuMilli: 2000, memoryMiB: 4096 },
      allocatedCpuMilli: 500, allocatedMemoryMiB: 512, instances: 1,
    });
    assert.equal((await get('/api/operator/auth', admin)).registrationEnabled, true);
    const registrationPath = '/api/operator/auth/registration';
    const registrationChange = { registrationEnabled: false, password, code: loginCode };
    assert.equal((await post(registrationPath, registrationChange, buyer)).status, 403);
    assert.equal((await post(registrationPath, registrationChange, admin)).status, 403);
    const stepUp = codes.generate({ timestamp: timestamp + 30_000 });
    assert.equal((await post(registrationPath, { ...registrationChange, code: stepUp }, admin)).status, 200);
    assert.equal((await get('/api/auth/config')).registrationEnabled, false);
    assert.equal((await post('/api/auth/register', { email: 'blocked@example.test', name: 'Blocked User', password })).status, 403);
    assert.equal((await post(registrationPath, { ...registrationChange, code: stepUp }, admin)).status, 403);
    assert.equal((await post('/api/auth/oauth/github/start', { intent: 'register' })).status, 403);
    assert.equal((await post('/api/auth/oauth/github/start', { intent: 'link' }, admin)).status, 403);
    const existingSocial = await oauthStart('github', 'login');
    assert.equal((await existingSocial.finish()).headers.get('location'), '/dashboard');
    assert.equal((await fetch(origin + '/api/operator/metrics', { headers: { cookie: buyer } })).status, 403);
    await until(async () => (await get('/api/operator/metrics', admin)).usage.length);

    assert.equal((await db.auditLog.count({ where: { actorId: adminUser.id, action: 'auth.registration_closed' } })), 1);

    async function approveInvoice(id) {
      // Distinct verified reviewer sessions avoid reusing an already consumed TOTP step.
      const source = await db.user.findUniqueOrThrow({ where: { id: adminUser.id } });
      const reviewer = await db.user.create({ data: { email: randomUUID() + '@example.test', role: 'ADMIN',
        name: 'Manual reviewer', totpSecret: source.totpSecret, passwordHash: source.passwordHash } });
      const token = randomUUID();
      await db.session.create({ data: { userId: reviewer.id, tokenHash: createHash('sha256').update(token).digest('hex'),
        operatorVerifiedAt: new Date(), expiresAt: new Date(Date.now() + 60000) } });
      return post('/api/operator/reviews/invoice/' + id, { decision: 'approve', password, code: codes.generate() }, 'zcloud_session=' + token);
    }

    async function place(subscriptionId) {
      const response = await post('/api/billing/orders', { plan: 'starter', subscriptionId, idempotencyKey: randomUUID() }, buyer);
      assert.equal(response.status, 201, await response.clone().text());
      const data = await response.json();
      assert.equal(data.order.type, subscriptionId ? 'RENEWAL' : 'NEW');
      const reviewPath = '/api/operator/reviews/invoice/' + data.invoice.id;
      assert.equal((await post(reviewPath, { decision: 'approve' }, admin)).status, 400);
      const approve = await approveInvoice(data.invoice.id);
      assert.equal(approve.status, 200, await approve.clone().text());
      return data.invoice.id;
    }
    async function fulfilled(id) {
      return until(async () => {
        const invoice = await db.invoice.findUnique({ where: { id }, include: { subscription: true } });
        return invoice.subscription;
      });
    }

    disk = 4096;
    // An old agent (no readiness field) or a missing validated image cannot sell a slot.
    for (const state of [undefined, false]) {
      runtimeReady = state;
      const status = await get('/api/billing/availability', stranger);
      assert.equal(status.runtimeReady, false);
      assert.equal(status.available.starter, false);
      assert.equal(status.available.play, false);
      for (const plan of ['starter', 'play']) {
        assert.equal((await post('/api/billing/orders', { plan }, stranger)).status, 503);
      }
    }
    assert.equal(await db.invoice.count(), 0);
    assert.equal(await db.trialClaim.count({ where: { user: { email: 'other@example.test' } } }), 0);
    runtimeReady = true;
    const newOrders = [randomUUID(), randomUUID()].map(idempotencyKey => ({ plan: 'starter', idempotencyKey }));
    const results = await Promise.all(newOrders.map(body => post('/api/billing/orders', body, buyer)));
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    const index = results.findIndex(r => r.status === 201);
    const first = await results[index].json();
    const repeat = await post('/api/billing/orders', newOrders[index], buyer);
    assert.equal(repeat.status, 200);
    assert.equal((await repeat.json()).invoice.id, first.invoice.id);
    runtimeReady = false;
    assert.equal((await approveInvoice(first.invoice.id)).status, 503);
    assert.equal(await db.payment.count({ where: { invoiceId: first.invoice.id } }), 0);
    runtimeReady = true;
    assert.equal((await post('/api/operator/reviews/invoice/' + first.invoice.id,
      { decision: 'approve', password: 'incorrect', code: '000000' }, admin)).status, 403);
    assert.equal((await approveInvoice(first.invoice.id)).status, 200);
    disk = 1024;
    const original = await fulfilled(first.invoice.id);
    runtimeReady = false;
    for (const upgrade of [false, true]) {
      assert.equal((await post('/api/billing/orders', {
        plan: upgrade ? 'medium' : 'starter', subscriptionId: original.id, upgrade,
      }, buyer)).status, 503);
    }
    runtimeReady = true;
    const originalInvoice = await db.invoice.findFirstOrThrow({ where: { subscriptionId: original.id } });
    const marker = await db.payment.create({ data: {
      invoiceId: originalInvoice.id, provider: 'midtrans', externalId: 'fixture-pending',
      amountIDR: 45000, status: 'PENDING',
    } });
    const probe = `
      import assert from 'node:assert/strict';
      import { prisma } from './packages/database/dist/index.js';
      import { changeIntegration, readMidtrans, readIntegrationStatus } from './apps/api/dist/lib/integration-settings.js';
      const save = () => prisma.$transaction(tx => changeIntegration(tx, 'midtrans', 'save', { production: false, serviceSecret: 'fixture-midtrans-key' }));
      const blocked = await save();
      assert.match(blocked.error, /menunggu/);
      await prisma.payment.delete({ where: { id: process.env.ZC_TEST_PAYMENT_ID } });
      assert.equal((await save()).mode, 'save');
      assert.equal((await readMidtrans()).serverKey, 'fixture-midtrans-key');
      assert.equal(JSON.stringify(await readIntegrationStatus()).includes('fixture-midtrans-key'), false);
      await prisma.authIntegration.delete({ where: { id: 'midtrans' } });
      await prisma.$disconnect();
    `;
    await run(process.execPath, ['--input-type=module', '-e', probe], { env: { ...env, ZC_TEST_PAYMENT_ID: marker.id } });
    const [item] = (await get('/api/instances', buyer)).instances;
    await db.resourceSample.create({ data: { series: `instance:${item.id}`, sampledAt: new Date(), cpuMilli: 123, memoryMiB: 80 } });
    assert.equal((await get(`/api/instances/${item.id}/metrics`, buyer)).usage[0].cpuMilli, 123);
    assert.equal((await fetch(`${origin}/api/instances/${item.id}/metrics`, { headers: { cookie: stranger } })).status, 404);
    const machine = instances.get(item.engineId);
    machine.paired = true;
    machine.data = 'unique customer configuration';
    const access = await post('/api/billing/orders', { plan: 'starter', subscriptionId: original.id }, stranger);
    assert.equal(access.status, 409);

    const renewed = await fulfilled(await place(original.id));
    assert.equal(renewed.id, original.id);
    assert.equal(renewed.expiresAt.getTime() - original.expiresAt.getTime(), 30 * day);
    await db.subscription.update({ where: { id: original.id }, data: { expiresAt: new Date(0) } });
    await until(() => machine.parked);
    assert.equal((await fetch(origin + '/api/instances/' + item.id, { headers: { cookie: buyer } })).status, 403);

    const reactivated = await fulfilled(await place(original.id));
    const { revenue } = await get('/api/operator/metrics', admin);
    assert.equal(revenue.length, 7);
    assert.equal(revenue.reduce((total, point) => total + point.grossIDR, 0), 3 * 45000);

    assert.equal(reactivated.id, original.id);
    assert.equal(machine.parked, false);
    assert.equal(machine.paired, true);
    assert.equal(machine.data, 'unique customer configuration');
    const [same] = (await get('/api/instances', buyer)).instances;
    assert.equal(same.id, item.id);
    assert.equal(instances.size, 1);

    await db.subscription.update({ where: { id: original.id }, data: { expiresAt: new Date(Date.now() + 23 * day) } });
    const beforeRenewal = (await get('/api/billing/overview', buyer)).subscriptions.find(sub => sub.id === original.id);
    assert.deepEqual(beforeRenewal.upgradeQuotes.medium, { days: 23, amountIDR: 33733 });
    const { expiresAt: unchangedEnd } = await fulfilled(await place(original.id));
    const preview = (await get('/api/billing/overview', buyer)).subscriptions.find(sub => sub.id === original.id);
    assert.deepEqual(preview.upgradeQuotes.medium, { days: 53, amountIDR: 77733 });
    const payload = { plan: 'medium', subscriptionId: original.id, upgrade: true, quotedAmountIDR: 77733 };
    const order = (body, session = buyer) => post('/api/billing/orders', { ...body, idempotencyKey: randomUUID() }, session);
    assert.equal((await order(payload, stranger)).status, 409);
    assert.equal((await order({ ...payload, quotedAmountIDR: 1 })).status, 409);
    assert.equal((await order({ ...payload, quotedAmountIDR: beforeRenewal.upgradeQuotes.medium.amountIDR })).status, 409);
    const upgrade = await order(payload);
    assert.equal(upgrade.status, 201);
    const upgraded = await upgrade.json();
    assert.equal(upgraded.order.type, 'UPGRADE');
    assert.equal(upgraded.invoice.amountIDR, 77733);
    assert.equal(upgraded.order.amountIDR, 77733);
    assert.equal(upgraded.order.purchasedDurationDays, 0);
    assert.equal((await order(payload)).status, 409);
    assert.equal((await approveInvoice(upgraded.invoice.id)).status, 200);
    const afterUpgrade = await fulfilled(upgraded.invoice.id);
    const history = (await get('/api/billing/overview', buyer)).invoices;
    for (const [type, end] of [['NEW', original.expiresAt], ['RENEWAL', renewed.expiresAt], ['UPGRADE', afterUpgrade.expiresAt]]) {
      assert.ok(history.some(inv => inv.order.type === type && inv.activeUntil === end.toISOString() && inv.paidAt));
    }
    assert.equal(afterUpgrade.id, original.id);
    assert.equal(afterUpgrade.planId, upgraded.order.planId);
    assert.equal(afterUpgrade.expiresAt.getTime(), unchangedEnd.getTime());
    assert.equal(machine.cpu_milli, 1000);
    assert.equal(machine.paired, true);
    assert.equal(machine.data, 'unique customer configuration');
    assert.equal((await order({ ...payload, plan: 'starter' })).status, 409);

    await db.subscription.update({ where: { id: original.id }, data: { status: 'EXPIRED', expiresAt: new Date(0), suspendedAt: new Date(0) } });
    machine.parked = true;
    await until(() => !instances.has(item.engineId));
    await until(async () => (await db.managedInstance.findUnique({ where: { id: item.id } })).purgedAt);
    assert.equal((await get('/api/instances', buyer)).instances.length, 0);
    const purged = await post('/api/billing/orders', { plan: 'starter', subscriptionId: original.id }, buyer);
    assert.equal(purged.status, 409);

    // The fake node has exactly one Medium slot. Submit from two accounts at once.
    disk = 0;
    assert.equal((await get('/api/billing/availability', buyer)).available.starter, false);
    assert.equal((await order({ plan: 'starter' }, stranger)).status, 409);
    disk = 2048;
    const race = await Promise.all([buyer, stranger].map(cookie => order({ plan: 'medium' }, cookie)));
    assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
    const winner = await race.find(r => r.status === 201).json();
    assert.equal((await get('/api/billing/availability', buyer)).available.starter, false);
    failure = 409;
    const approvals = await Promise.all([approveInvoice(winner.invoice.id), approveInvoice(winner.invoice.id)]);
    assert.deepEqual(approvals.map(r => r.status).sort(), [200, 409]);
    await until(async () => (await db.order.findUnique({ where: { id: winner.order.id } })).status === 'REFUND_PENDING');
    assert.equal(await db.refund.count({ where: { payment: { invoiceId: winner.invoice.id } } }), 1);
    assert.equal(instances.size, 0);
    // Exercise step-up verification with a separate operator, avoiding real transfers.
    const sourceOperator = await db.user.findUniqueOrThrow({ where: { id: adminUser.id } });
    const operatorAction = async (action, reviewId, reference) => {
      const reviewer = await db.user.create({ data: { email: randomUUID() + '@example.test', role: 'ADMIN',
        name: 'Billing operator', totpSecret: sourceOperator.totpSecret, passwordHash: sourceOperator.passwordHash } });
      if (Date.now() % 30000 > 27000) await delay(3100);
      const login = await post('/api/auth/login', { email: reviewer.email, password, otp: codes.generate({ timestamp: Date.now() - 30000 }) }, undefined, '192.0.2.2');
      const cookie = login.headers.get('set-cookie').split(';')[0];
      return post('/api/operator/auth/' + action, { reviewId, password, reference, code: codes.generate() }, cookie);
    };
    const refund = await db.refund.findFirstOrThrow({ where: { payment: { invoiceId: winner.invoice.id } } });
    assert.equal((await post('/api/operator/auth/complete-refund', { reviewId: refund.id }, buyer)).status, 403);
    assert.equal((await post('/api/operator/auth/complete-refund', { reviewId: refund.id, password }, admin)).status, 400);
    assert.equal((await operatorAction('complete-refund', refund.id, 'TEST-REF-001')).status, 200);
    assert.equal((await operatorAction('complete-refund', refund.id, 'TEST-REF-002')).status, 400);
    assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: winner.invoice.id } })).status, 'REFUNDED');
    assert.equal((await db.payment.findUniqueOrThrow({ where: { id: refund.paymentId } })).status, 'REFUNDED');
    assert.equal(await db.auditLog.count({ where: { targetId: refund.id, action: 'billing.complete-refund' } }), 1);
    failure = 503;
    const retryId = await place();
    await until(async () => (await db.invoice.findUnique({ where: { id: retryId } })).provisioningIssue === 'runtime');
    // Fast forward the stored counter instead of waiting for nine timer intervals.
    await db.invoice.update({ where: { id: retryId }, data: { provisioningAttempts: 9 } });
    await until(async () => (await db.invoice.findUnique({ where: { id: retryId } })).provisioningIssue === 'review:runtime');
    // Docker already created this bot, but the API didn't commit its subscription.
    const stalledIdentity = createHash('sha256').update(retryId).digest('hex').slice(0, 32);
    const stalledId = 'order-' + stalledIdentity.slice(0, 26);
    instances.set(stalledId, { identity: stalledIdentity, paired: false, data: 'preserved', parked: false });
    assert.equal((await operatorAction('queue-refund', retryId)).status, 409);
    assert.equal(await db.refund.count({ where: { payment: { invoiceId: retryId } } }), 0);
    // A delayed "no allocation" response cannot override a concurrent operator retry.
    const inspection = Promise.withResolvers();
    const release = Promise.withResolvers();
    inspectAllocation = () => { inspection.resolve(); return release.promise; };
    const staleRefund = operatorAction('queue-refund', retryId);
    await Promise.race([inspection.promise, staleRefund.then(() => assert.fail('Inspection was skipped'))]);
    failure = 0;
    try {
      assert.equal((await operatorAction('retry-invoice', retryId)).status, 200);
    } finally {
      inspectAllocation = undefined;
      release.resolve(false);
    }
    assert.equal((await staleRefund).status, 400);
    assert.equal(await db.refund.count({ where: { payment: { invoiceId: retryId } } }), 0);
    await fulfilled(retryId);
    assert.equal(instances.size, 1);
    assert.equal(instances.get(stalledId).data, 'preserved');

    await run(process.execPath, ['--input-type=module', '-e', `
      import { prisma } from './packages/database/dist/index.js';
      import { changeIntegration } from './apps/api/dist/lib/integration-settings.js';
      await prisma.$transaction(tx => changeIntegration(tx, 'midtrans', 'save', { production: false, serviceSecret: 'fixture-midtrans-key' }));
      await prisma.$disconnect();
    `], { env });
    const notify = invoice => {
      const order_id = invoice.number;
      const gross_amount = invoice.amountIDR + '.00';
      const signature_key = createHash('sha512').update(order_id + '200' + gross_amount + 'fixture-midtrans-key').digest('hex');
      return post('/api/billing/webhooks/midtrans', { order_id, gross_amount, status_code: '200', signature_key });
    };
    for (const status of ['expire', 'deny', 'cancel', 'failure']) {
      const trial = await (await order({ plan: 'medium' }, stranger)).json();
      await writeFile(env.ZC_TEST_MIDTRANS_STATUS, status);
      assert.equal((await notify(trial.invoice)).status, 200);
      assert.equal((await notify(trial.invoice)).status, 200);
      const payment = await db.payment.findFirstOrThrow({ where: { invoiceId: trial.invoice.id }, include: { invoice: { include: { order: true } } } });
      assert.equal(payment.status, status === 'expire' ? 'EXPIRED' : 'FAILED');
      assert.equal(payment.invoice.status, status === 'expire' ? 'EXPIRED' : 'CANCELLED');
      assert.equal(payment.invoice.order.status, payment.invoice.status);
      assert.equal(payment.invoice.order.reservedUntil, null);
    }
    await writeFile(env.ZC_TEST_MIDTRANS_STATUS, 'settlement');
    const firstSnap = await order({ plan: 'medium' });
    assert.equal(firstSnap.status, 201);
    const snap = await firstSnap.json();
    assert.ok(snap.checkoutUrl?.startsWith('https://app.sandbox.midtrans.com/'));
    runtimeReady = false;
    assert.equal((await post('/api/billing/invoices/' + snap.invoice.id + '/checkout', {}, buyer)).status, 503);
    runtimeReady = true;
    assert.equal((await order({ plan: 'starter' }, stranger)).status, 409);
    await db.invoice.update({ where: { id: snap.invoice.id }, data: { dueAt: new Date(0) } });
    await run(process.execPath, ['--input-type=module', '-e', `
      import { prisma } from './packages/database/dist/index.js';
      import { expireOverdue } from './apps/api/dist/lib/checkout.js';
      await expireOverdue();
      await prisma.$disconnect();
    `], { env });
    assert.equal((await db.payment.findFirstOrThrow({ where: { invoiceId: snap.invoice.id } })).status, 'EXPIRED');
    // Snap succeeds but PostgreSQL refuses publication of its URL.
    await db.$executeRawUnsafe('ALTER TABLE payments ADD CONSTRAINT qa_fail_url CHECK ("checkoutUrl" IS NULL) NOT VALID');
    const nextSnap = await (await order({ plan: 'medium' }, stranger)).json();
    await db.$executeRawUnsafe('ALTER TABLE payments DROP CONSTRAINT qa_fail_url');
    assert.equal(nextSnap.checkoutUrl, null);
    const retryCheckout = () => post('/api/billing/invoices/' + nextSnap.invoice.id + '/checkout', {}, stranger);
    const attempt = await db.payment.findFirstOrThrow({ where: { invoiceId: nextSnap.invoice.id } });
    assert.equal(attempt.checkoutUrl, null);
    await db.payment.update({ where: { id: attempt.id }, data: { checkoutStartedAt: new Date(0) } });
    const recovered = await (await retryCheckout()).json();
    assert.ok(recovered.checkoutUrl?.startsWith('https://app.sandbox.midtrans.com/'));
    assert.equal((await (await retryCheckout()).json()).checkoutUrl, recovered.checkoutUrl);
    assert.equal(await db.payment.count({ where: { invoiceId: nextSnap.invoice.id } }), 1);
    const replacement = await db.payment.findUniqueOrThrow({ where: { id: attempt.id } });
    assert.notEqual(replacement.externalId, attempt.externalId);
    const recoveredInvoice = { ...nextSnap.invoice, number: replacement.externalId };
    assert.equal((await notify(snap.invoice)).status, 200);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: snap.order.id } })).status, 'REFUND_PENDING');
    const duplicates = await Promise.all([notify(recoveredInvoice), notify(recoveredInvoice)]);
    assert.deepEqual(duplicates.map(response => response.status), [200, 200]);
    await fulfilled(nextSnap.invoice.id);
    assert.equal(await db.payment.count({ where: { invoiceId: nextSnap.invoice.id, status: 'SETTLED' } }), 1);
    assert.equal(instances.size, 2);

    const changedPassword = 'changed-fixture-password2';
    assert.equal((await post('/api/account/security/password', { currentPassword: password, newPassword: changedPassword }, buyer)).status, 200);
    assert.equal((await fetch(origin + '/api/auth/me', { headers: { cookie: buyer } })).status, 401);
    assert.equal((await post('/api/auth/login', { email: buyerEmail, password: changedPassword })).status, 200);
    const { stdout } = await run(process.execPath, ['apps/api/dist/reset-password-link.js', buyerEmail], { env });
    const token = new URL(stdout.trim()).hash.slice(1);
    assert.equal((await db.passwordReset.findUnique({ where: { tokenHash: token } })), null);
    const updatedPassword = 'NewPass3';
    const reset = () => post('/api/auth/reset-password', { token, password: updatedPassword });
    assert.deepEqual((await Promise.all([reset(), reset()])).map(result => result.status).sort(), [200, 400]);
    assert.equal((await fetch(origin + '/api/auth/me', { headers: { cookie: buyer } })).status, 401);
    assert.equal((await post('/api/auth/login', { email: buyerEmail, password })).status, 401);
    const renewedLogin = await post('/api/auth/login', { email: buyerEmail, password: updatedPassword });
    assert.equal(renewedLogin.status, 200);
    const renewedCookie = renewedLogin.headers.get('set-cookie').split(';')[0];
    const target = await db.user.findUniqueOrThrow({ where: { email: buyerEmail } });
    await until(() => Math.floor(Date.now() / 30_000) > Math.floor(timestamp / 30_000) + 1, 65_000);
    const revokeCode = codes.generate();
    assert.equal((await post('/api/operator/auth/revoke-sessions', { customerId: target.id, password, code: revokeCode }, admin)).status, 200);
    assert.equal((await fetch(origin + '/api/auth/me', { headers: { cookie: renewedCookie } })).status, 401);
    await db.session.updateMany({ where: { userId: adminUser.id, operatorVerifiedAt: { not: null } }, data: { operatorVerifiedAt: new Date(0) } });
    assert.equal((await fetch(origin + '/api/operator/overview', { headers: { cookie: admin } })).status, 401);
    // Use a separate verified operator fixture so the previous test's consumed codes do not affect setup.
    const source = await db.user.findUniqueOrThrow({ where: { id: adminUser.id } });
    const configAdmin = await db.user.create({
      data: { email: 'config-operator@example.test', name: 'Configuration operator', role: 'ADMIN',
        passwordHash: source.passwordHash, totpSecret: source.totpSecret },
    });
    if (Date.now() % 30_000 > 27_000) await delay(3100);
    const setupTime = Date.now();
    const prev = codes.generate({ timestamp: setupTime - 30_000 });
    const login = await post('/api/auth/login', { email: configAdmin.email, password, otp: prev });
    assert.equal(login.status, 200, await login.clone().text());
    const configSession = login.headers.get('set-cookie').split(';')[0];
    const path = '/api/operator/auth/integration';
    const smtpFields = { integrationId: 'smtp', mode: 'save',
      settings: { host: 'smtp.example.test', port: 587, tls: 'starttls', from: 'zcloud@example.test',
        username: 'fixture-smtp-user', serviceSecret: 'fixture-smtp-secret' } };
    const current = codes.generate({ timestamp: setupTime });
    const next = codes.generate({ timestamp: setupTime + 30_000 });
    assert.equal((await post(path, { ...smtpFields, password, code: current }, stranger)).status, 403);
    assert.equal((await post(path, { ...smtpFields, password }, configSession)).status, 400);
    const smtpSave = await post(path, { ...smtpFields, password, code: current }, configSession);
    assert.equal(smtpSave.status, 200, await smtpSave.clone().text());
    const githubFields = { integrationId: 'github', mode: 'save',
      settings: { clientId: 'panel-github-fixture', serviceSecret: 'panel-github-secret' } };
    assert.equal((await post(path, { ...githubFields, password, code: current }, configSession)).status, 403);
    const githubSave = await post(path, { ...githubFields, password, code: next }, configSession);
    assert.equal(githubSave.status, 200, await githubSave.clone().text());
    const panelSettings = await get('/api/operator/auth', configSession);
    assert.equal(panelSettings.smtp.host, 'smtp.example.test');
    assert.equal(panelSettings.mailConfigured, true);
    assert.equal(panelSettings.providers.find(row => row.id === 'github').source, 'panel');
    assert(!JSON.stringify(panelSettings).includes('fixture-smtp-secret'));
    assert(!JSON.stringify(panelSettings).includes('fixture-smtp-user'));
    assert(!JSON.stringify(panelSettings).includes('panel-github-secret'));
    const stored = await db.authIntegration.findUniqueOrThrow({ where: { id: 'github' } });
    assert(!stored.ciphertext.includes('panel-github-secret'));
    const overridden = await post('/api/auth/oauth/github/start', { intent: 'login' });
    assert.equal(new URL((await overridden.json()).url).searchParams.get('client_id'), 'panel-github-fixture');
    assert.equal((await db.auditLog.count({ where: { actorId: configAdmin.id, action: 'auth.integration.save' } })), 2);

    assert.equal((await post('/api/billing/orders', { plan: 'play', upgrade: 'false' }, stranger)).status, 400);
    for (let i = 0; i <= 10; i++) {
      const response = await post('/api/auth/login', {
        email: i % 2 ? 'Limit@example.test' : 'limit@example.test', password: 'fixture',
      }, undefined, '192.0.2.100');
      assert.equal(response.status, i < 10 ? 401 : 429);
    }

    // A saturated pair must not block a different IP. The global limit
    // counts only requests admitted by both the IP and the pair.
    for (let i = 0; i <= 50; i++) {
      const response = await post('/api/auth/login', {
        email: 'limit@example.test', password: 'fixture',
      }, undefined, '192.0.2.' + (101 + i));
      assert.equal(response.status, i < 50 ? 401 : 429);
    }

    disk = 0;
    const deferredResponse = await order({ plan: 'play' }, stranger);
    assert.equal(deferredResponse.status, 201);
    assert.equal((await deferredResponse.json()).type, 'trial');
    const strangerUser = await db.user.findUniqueOrThrow({ where: { email: 'other@example.test' } });
    assert.equal((await db.trialClaim.findUniqueOrThrow({ where: { userId: strangerUser.id } })).status, 'PENDING');
    disk = 1024;
    await until(async () => (await db.trialClaim.findUniqueOrThrow({ where: { userId: strangerUser.id } })).status === 'ACTIVE');

  } catch (error) {
    throw new Error(`${output}\n${error instanceof Error ? error.stack : String(error)}`, { cause: error });
  } finally {
    if (api && api.exitCode === null) {
      const exited = new Promise(resolve => api.once('exit', resolve));
      api.kill('SIGTERM');
      await exited;
    }
    await db?.$disconnect();
    await new Promise(resolve => agent.close(resolve));
    await rm(dir, { recursive: true, force: true });
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});
