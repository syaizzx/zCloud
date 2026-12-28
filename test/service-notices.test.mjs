import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as smtpServer } from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const database = process.env.ZCLOUD_TEST_DATABASE_URL;

test('service reminders and disconnect alerts use verified recipients and deduplicate across workers', {
  skip: !database && 'Requires isolated PostgreSQL', timeout: 90000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zcloud-notices-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const cert = join(dir, 'cert.pem');
  const key = join(dir, 'key.pem');
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-out', cert, '-keyout', key]);
  const messages = [];
  let reject = false;
  const smtp = smtpServer({ cert: await readFile(cert), key: await readFile(key) }, socket => {
    socket.write('220 localhost ESMTP\r\n');
    let buffer = '';
    let message = null;
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      buffer += chunk;
      while (buffer.includes('\r\n')) {
        const line = buffer.slice(0, buffer.indexOf('\r\n'));
        buffer = buffer.slice(line.length + 2);
        if (message !== null && line !== '.') { message += line + '\n'; continue; }
        if (message !== null) { messages.push(message); message = null; }
        if (line === 'DATA') { message = ''; socket.write('354 Send message\r\n'); }
        else if (line === 'QUIT') socket.end('221 Bye\r\n');
        else if (line.startsWith('RCPT TO:') && reject) socket.write('451 Temporary failure\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve));
  t.after(() => smtp.close());
  const socket = join(dir, 'agent.sock');
  let state = 'connected';
  let desired = 'running';
  let container = 'running';
  let health = 'healthy';
  let available = true;
  let calls = 0;
  const agent = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.deepEqual(JSON.parse(body), { action: 'service-status' });
    calls++;
    if (!available) { res.writeHead(503); res.end(); return; }
    res.end(JSON.stringify({ node: 'qa', statuses: [
      { identity: '1'.repeat(32), state, desired, container, health },
      { identity: '2'.repeat(32), state: 'connected', desired: 'running', container: 'running' },
    ] }));
  });
  await new Promise(resolve => agent.listen(socket, resolve));
  t.after(() => agent.close());
  const url = new URL(database);
  url.searchParams.set('schema', 'notice_' + randomUUID().replaceAll('-', ''));
  const env = { ...process.env, DATABASE_URL: url.href, ZCLOUD_AUTH_ORIGIN: 'https://qa.example.test',
    ZCLOUD_AGENT_SOCKET: socket, NODE_EXTRA_CA_CERTS: cert, ZCLOUD_MAIL_FROM: 'qa@example.test',
    ZCLOUD_SMTP_URL: 'smtps://127.0.0.1:' + smtp.address().port };
  await run('pnpm', ['db:migrate'], { env });
  const { PrismaClient } = await import('../packages/database/dist/index.js');
  const db = new PrismaClient({ datasourceUrl: url.href });
  t.after(() => db.$disconnect());
  const now = Date.now();
  const at = minutes => new Date(now + minutes * 60000);
  const user = await db.user.create({ data: { name: 'QA', email: 'customer@example.test', passwordHash: 'fixture' } });
  const plan = await db.plan.create({ data: { slug: 'qa', name: 'QA', description: 'QA', durationDays: 30,
    priceIDR: 1000, cpuMilli: 250, memoryMiB: 256 } });
  const sub = await db.subscription.create({ data: { userId: user.id, planId: plan.id, status: 'ACTIVE', expiresAt: at(72 * 60) } });
  await db.managedInstance.create({ data: { ownerId: user.id, subscriptionId: sub.id, engineId: 'qa',
    engineIdentity: '1'.repeat(32), name: 'Bot QA', runtime: 'whatsapp' } });
  const tick = minutes => run(process.execPath, ['--input-type=module', '-e', `
    import { checkServiceNotices } from './apps/api/dist/lib/service-notices.js';
    await checkServiceNotices(new Date(${at(minutes).getTime()}));
  `], { env });
  await tick(0);
  assert.equal(messages.length, 0);
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: at(0) } });
  await Promise.all([tick(0), tick(0)]);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /customer@example.test/);
  assert.match(messages[0], /text\/html/);
  assert.match(messages[0], /text\/plain/);
  state = 'disconnected';
  await tick(1);
  await tick(5);
  assert.equal(messages.length, 1);
  await tick(6);
  await tick(7);
  assert.equal(messages.length, 2);
  state = 'connected';
  await tick(8);
  state = 'logged_out';
  await tick(9);
  await tick(14);
  await tick(365);
  assert.equal(messages.length, 2);
  await tick(366);
  assert.equal(messages.length, 3);
  state = 'connected';
  await tick(367);
  available = false;
  await assert.rejects(tick(730));
  available = true;
  container = 'exited';
  desired = 'stopped';
  await tick(731);
  await tick(737);
  assert.equal(messages.length, 3);
  desired = 'running';
  const second = await db.subscription.create({ data: { userId: user.id, planId: plan.id, status: 'ACTIVE', expiresAt: at(200 * 60) } });
  await db.managedInstance.create({ data: { ownerId: user.id, subscriptionId: second.id, engineId: 'qa2',
    engineIdentity: '2'.repeat(32), name: 'Bot QA2', runtime: 'whatsapp' } });
  const before = calls;
  await tick(738);
  assert.equal(calls - before, 1);
  assert.equal(messages.length, 3);
  await Promise.all([tick(743), tick(743)]);
  assert.equal(messages.length, 4);
  assert.match(messages[3], /Container bot zCloud berhenti/);
  container = 'running';
  await tick(744);
  health = 'unhealthy';
  state = null;
  await tick(1104);
  await tick(1108);
  assert.equal(messages.length, 4);
  await tick(1109);
  await tick(1110);
  assert.equal(messages.length, 5);
  assert.match(messages[4], /Bot zCloud tidak merespons/);
  reject = true;
  await assert.rejects(tick(48 * 60));
  reject = false;
  await tick(48 * 60 + 1);
  assert.equal(messages.length, 5);
  await tick(48 * 60 + 11);
  assert.equal(messages.length, 6);
});
