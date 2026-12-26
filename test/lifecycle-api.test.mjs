import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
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

test('paid renewal preserves customer data; operator enrollment and access controls require fresh verification', {
  skip: !database && 'Set ZCLOUD_TEST_DATABASE_URL to test with PostgreSQL.',
  timeout: 160_000,
}, async () => {
  const url = new URL(database);
  url.searchParams.set('schema', `zcloud_test_${randomUUID().replaceAll('-', '')}`);
  const dir = await mkdtemp(join(tmpdir(), 'zcloud-lifecycle-'));
  const socket = join(dir, 'agent.sock');
  const instances = new Map();
  const agent = createServer(async (request, response) => {
    let content = '';
    for await (const chunk of request) content += chunk;
    const { engineId, identity, action } = JSON.parse(content);
    const send = (value, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (action === 'provision') {
      if (!instances.has(engineId)) instances.set(engineId, { identity, paired: false, data: '', parked: false });
      return send({ identity, observed: { status: 'running', health: 'healthy' } });
    }
    const row = instances.get(engineId);
    if (row?.identity !== identity) return send({}, 404);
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
  const env = {
    ...process.env, DATABASE_URL: url.href, ZCLOUD_AUTH_ORIGIN: origin, ZCLOUD_AGENT_SOCKET: socket,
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
    api = spawn(process.execPath, ['apps/api/dist/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    api.stdout.on('data', chunk => { output = (output + chunk).slice(-4000); });
    api.stderr.on('data', chunk => { output = (output + chunk).slice(-4000); });
    await until(async () => (await fetch(origin + '/healthz').catch(() => null))?.ok, 15_000);
    const post = (path, body, cookie) => fetch(origin + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
    const get = async (path, cookie) => {
      const response = await fetch(origin + path, { headers: cookie ? { cookie } : {} });
      assert.equal(response.status, 200);
      return response.json();
    };
    const password = 'original-fixture-password';
    async function register(email) {
      const create = () => post('/api/auth/register', { email, name: 'Fixture User', password });
      const response = await create();
      assert.equal(response.status, 202, await response.clone().text());
      assert.equal(response.headers.get('set-cookie'), null);
      const repeated = await create();
      assert.equal(repeated.status, 202);
      assert.deepEqual(await response.json(), await repeated.json());
      assert.equal((await post('/api/auth/login', { email, password })).status, 403);
      const { stdout } = await run(process.execPath, ['apps/api/dist/verify-email-link.js', email], { env });
      const token = new URL(stdout.trim()).hash.slice(1);
      assert.equal((await post('/api/auth/verify-email', { token, password })).status, 200);
      assert.equal((await post('/api/auth/verify-email', { token, password })).status, 400);
      const login = await post('/api/auth/login', { email, password });
      assert.equal(login.status, 200, await login.clone().text());
      return login.headers.get('set-cookie').split(';')[0];
    }
    const buyerEmail = 'buyer@example.test';
    const buyer = await register(buyerEmail);
    const stranger = await register('other@example.test');
    const formerCustomer = await register('admin@example.test');
    const adminUser = await db.user.update({ where: { email: 'admin@example.test' }, data: { role: 'ADMIN' } });
    assert.equal((await fetch(origin + '/api/operator/auth', { headers: { cookie: buyer } })).status, 403);
    assert.equal((await fetch(origin + '/api/account/security', { headers: { cookie: formerCustomer } })).status, 401);

    const authAdmin = otp => post('/api/auth/login', { email: adminUser.email, password, otp });
    const setupLogin = await authAdmin();
    assert.equal(setupLogin.status, 200);
    assert.equal((await setupLogin.json()).redirectTo, '/akun');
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
    assert.equal((await db.auditLog.count({ where: { actorId: adminUser.id, action: 'auth.registration_closed' } })), 1);

    async function place(subscriptionId) {
      const response = await post('/api/billing/orders', { plan: 'starter', subscriptionId, idempotencyKey: randomUUID() }, buyer);
      assert.equal(response.status, 201, await response.clone().text());
      const data = await response.json();
      assert.equal(data.order.type, subscriptionId ? 'RENEWAL' : 'NEW');
      const approve = await post('/api/operator/reviews/invoice/' + data.invoice.id, { decision: 'approve' }, admin);
      assert.equal(approve.status, 200, await approve.clone().text());
      return data.invoice.id;
    }
    async function fulfilled(id) {
      return until(async () => {
        const invoice = await db.invoice.findUnique({ where: { id }, include: { subscription: true } });
        return invoice.subscription;
      });
    }

    const original = await fulfilled(await place());
    const [item] = (await get('/api/instances', buyer)).instances;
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
    assert.equal(reactivated.id, original.id);
    assert.equal(machine.parked, false);
    assert.equal(machine.paired, true);
    assert.equal(machine.data, 'unique customer configuration');
    const [same] = (await get('/api/instances', buyer)).instances;
    assert.equal(same.id, item.id);
    assert.equal(instances.size, 1);

    await db.subscription.update({ where: { id: original.id }, data: { status: 'EXPIRED', expiresAt: new Date(0), suspendedAt: new Date(0) } });
    machine.parked = true;
    await until(() => !instances.has(item.engineId));
    await until(async () => (await db.managedInstance.findUnique({ where: { id: item.id } })).purgedAt);
    assert.equal((await get('/api/instances', buyer)).instances.length, 0);
    const purged = await post('/api/billing/orders', { plan: 'starter', subscriptionId: original.id }, buyer);
    assert.equal(purged.status, 409);

    const changedPassword = 'changed-fixture-password';
    assert.equal((await post('/api/account/security/password', { currentPassword: password, newPassword: changedPassword }, buyer)).status, 200);
    assert.equal((await fetch(origin + '/api/auth/me', { headers: { cookie: buyer } })).status, 401);
    assert.equal((await post('/api/auth/login', { email: buyerEmail, password: changedPassword })).status, 200);
    const { stdout } = await run(process.execPath, ['apps/api/dist/reset-password-link.js', buyerEmail], { env });
    const token = new URL(stdout.trim()).hash.slice(1);
    assert.equal((await db.passwordReset.findUnique({ where: { tokenHash: token } })), null);
    const updatedPassword = 'a different test password';
    const reset = () => post('/api/auth/reset-password', { token, password: updatedPassword });
    assert.deepEqual((await Promise.all([reset(), reset()])).map(result => result.status).sort(), [200, 400]);
    assert.equal((await fetch(origin + '/api/auth/me', { headers: { cookie: buyer } })).status, 401);
    assert.equal((await post('/api/auth/login', { email: buyerEmail, password })).status, 401);
    const renewedLogin = await post('/api/auth/login', { email: buyerEmail, password: updatedPassword });
    assert.equal(renewedLogin.status, 200);
    const renewedCookie = renewedLogin.headers.get('set-cookie').split(';')[0];
    const target = await db.user.findUniqueOrThrow({ where: { email: buyerEmail } });
    const revokeCode = codes.generate({ timestamp: Math.max(Date.now(), timestamp + 60_000) });
    assert.equal((await post('/api/operator/auth/revoke-sessions', { customerId: target.id, password, code: revokeCode }, admin)).status, 200);
    assert.equal((await fetch(origin + '/api/auth/me', { headers: { cookie: renewedCookie } })).status, 401);
    await db.session.updateMany({ where: { userId: adminUser.id, operatorVerifiedAt: { not: null } }, data: { operatorVerifiedAt: new Date(0) } });
    assert.equal((await fetch(origin + '/api/operator/overview', { headers: { cookie: admin } })).status, 401);
  } catch (error) {
    throw new Error(output, { cause: error });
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
