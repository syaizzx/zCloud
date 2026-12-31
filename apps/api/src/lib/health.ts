import { get } from 'node:http';
import { prisma } from '@zcloud/database';
import type { FastifyInstance } from 'fastify';

const timeout = 2_000;
const stallSeconds = 120;

// Age advances even if a timer fires but the worker is stuck or cannot acquire its lease.
export function workerClock(now = () => performance.now()) {
  let last = now();
  return {
    progress() { last = now(); },
    age() { return Math.floor((now() - last) / 1000); },
  };
}

function agentUp(socketPath: string | undefined): Promise<boolean> {
  if (!socketPath) return Promise.resolve(false);
  return new Promise(resolve => {
    const request = get({ socketPath, path: '/healthz', agent: false, signal: AbortSignal.timeout(timeout) }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 256) response.destroy(new Error('Invalid probe'));
      });
      response.on('error', () => resolve(false));
      response.on('end', () => {
        try { resolve(response.statusCode === 200 && JSON.parse(body)?.status === 'ok'); }
        catch { resolve(false); }
      });
    });
    request.on('error', () => resolve(false));
  });
}

// Keep one timed-out probe until the underlying operation finishes. Repeated
// readiness requests must not exhaust the connection pool during an outage.
export function probe(check: () => Promise<boolean>, deadline = timeout) {
  let cached: Promise<boolean> | undefined;
  let until = 0;
  return () => {
    if (cached && performance.now() < until) return cached;
    until = Infinity;
    cached = new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), deadline);
      void Promise.resolve().then(check).then(resolve, () => resolve(false)).finally(() => {
        clearTimeout(timer);
        until = performance.now() + 1000;
      });
    });
    return cached;
  };
}

export function registerHealth(app: FastifyInstance, workerAge: () => number) {
  const hosting = !['panel', 'demo'].includes(process.env.ZCLOUD_MODE ?? '');
  const database = probe(async () => {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  });
  const agent = probe(() => agentUp(process.env.ZCLOUD_AGENT_SOCKET));
  const ok = { status: 'ok', service: 'zcloud-api' };
  const unavailable = { status: 'unavailable', service: 'zcloud-api' };
  const snapshot = async () => {
    const [db, node] = await Promise.all([database(), hosting ? agent() : true]);
    const age = workerAge();
    const worker = age < stallSeconds;
    return { db, node, worker, age, ready: db && node && worker };
  };

  app.get('/livez', async () => ok);
  app.get('/healthz', async (_request, reply) => {
    if (!await database()) return reply.code(503).send(unavailable);
    return { ...ok, uptimeSeconds: Math.floor(process.uptime()) };
  });
  app.get('/readyz', async (_request, reply) => {
    if (!(await snapshot()).ready) return reply.code(503).send(unavailable);
    return ok;
  });
  app.get('/internal/metrics', async (request, reply) => {
    // Check the actual TCP peer. Forwarding headers are not an access control.
    const peer = request.raw.socket.remoteAddress;
    if (peer !== '127.0.0.1' && peer !== '::1' && peer !== '::ffff:127.0.0.1') {
      return reply.code(404).send();
    }
    const { db, node, age, worker, ready } = await snapshot();
    const values = {
      ready: +ready, database_up: +db, provisioning_up: +worker, provisioning_progress_age_seconds: age,
      ...(hosting ? { agent_up: +node } : {}),
    };
    return reply.type('text/plain; version=0.0.4; charset=utf-8')
      .send(Object.entries(values).map(([name, value]) => 'zcloud_' + name + ' ' + value + '\n').join(''));
  });
}
