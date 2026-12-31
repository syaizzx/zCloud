import { allowAction } from './login-limit.js';
import { request as httpRequest } from 'node:http';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zcloud/database';
import { instanceSeries, nodeSeries, recentMetrics, recentRevenue, startMetrics } from './metrics.js';
import { isSameOrigin } from './auth.js';

type Viewer = { id: string; name: string; email: string; role: 'ADMIN' | 'CUSTOMER' };
type SessionLookup = (request: FastifyRequest) => Promise<{ user: Viewer } | null>;
type EngineInstance = {
  id: string; identity: string; runtime: string; desired: string;
  cpu_milli: number; memory_mib: number;
};
type Resources = { cpu_milli: number; memory_mib: number };
type NodeCapacity = {
  runtimeReady?: boolean;
  disk?: { budget: number; allocated: number; legacy: number };
  node: (Resources & { name: string }) | null;
  physical?: Resources;
  allocated: Resources & { instances: number };
};
type EngineStatus = {
  observed: { status: string; health: string | null; configured_cpu_milli?: number; configured_memory_mib?: number };
  usage?: { CPUPerc?: string; MemUsage?: string; MemPerc?: string } | null;
};
type Pairing = { state: string; stage?: string; method?: string; code?: string; qr?: string; expiresAt?: number; expiresInSeconds?: number; lastDisconnectCode?: number; pairingFailure?: { reason: string; statusCode?: number } };
type Target = { engineId: string; engineIdentity: string };

const socketPath = process.env.ZCLOUD_AGENT_SOCKET;
const identityExists = /^[a-f0-9]{32}$/;

export function agent<T>(action: string, target?: Target, options?: { method?: string; phone?: string; plan?: string; cpu?: number; memory?: number; storage?: number }): Promise<T> {
  if (!socketPath) return Promise.reject(new Error('Agent node belum dihubungkan.'));
  const body = JSON.stringify({ action, engineId: target?.engineId, identity: target?.engineIdentity, ...options });
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      socketPath, path: '/instance', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, response => {
      let result = '';
      response.setEncoding('utf8');
      response.on('error', reject);
      response.on('data', chunk => {
        result += chunk;
        if (result.length > (action === 'service-status' ? 4 * 1024 ** 2 : 256 * 1024)) request.destroy(new Error('Respons agent terlalu besar.'));
      });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          return reject(Object.assign(new Error('Agent tidak dapat menjalankan operasi.'), { status: response.statusCode }));
        }
        try { resolve(JSON.parse(result) as T); }
        catch { reject(new Error('Respons agent tidak valid.')); }
      });
    });
    request.setTimeout(30_000, () => request.destroy(new Error('Agent tidak merespons.')));
    request.on('error', reject);
    request.end(body);
  });
}

const instanceFields = { id: true, name: true, engineId: true, runtime: true, createdAt: true } as const;
const privateInstanceFields = { ...instanceFields, engineIdentity: true } as const;
type InstanceParams = { Params: { id: string } };

export function registerManagedInstances(app: FastifyInstance, getSession: SessionLookup) {
  startMetrics(app, () => agent('metrics'));

  app.get('/api/operator/metrics', async (request, reply) => {
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const [usage, revenue] = await Promise.all([recentMetrics(nodeSeries), recentRevenue()]);
    return { usage, revenue };
  });

  async function ownInstance(request: FastifyRequest<InstanceParams>) {
    const session = await getSession(request);
    if (!session) return { status: 401, error: 'Belum masuk.' } as const;
    const row = await prisma.managedInstance.findFirst({
      where: { id: request.params.id, ownerId: session.user.id, purgedAt: null },
      select: { ...privateInstanceFields, subscription: { select: { status: true, expiresAt: true } } },
    });
    if (!row) return { status: 404, error: 'Instance tidak ditemukan.' } as const;
    const { subscription, ...instance } = row;
    if (subscription && (subscription.status !== 'ACTIVE' || !subscription.expiresAt || subscription.expiresAt <= new Date())) {
      return { status: 403, error: 'Masa aktif instance telah berakhir.' } as const;
    }
    return { row: instance, user: session.user } as const;
  }

  app.get('/api/instances', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    const instances = await prisma.managedInstance.findMany({
      where: { ownerId: session.user.id, purgedAt: null }, orderBy: { createdAt: 'desc' },
      select: { ...instanceFields, subscription: { select: { status: true, expiresAt: true } } },
    });
    const now = new Date();
    return {
      user: session.user,
      instances: instances.map(({ subscription, ...item }) => ({
        ...item, available: !subscription || (subscription.status === 'ACTIVE' && !!subscription.expiresAt && subscription.expiresAt > now),
      })),
    };
  });

  app.get<InstanceParams>('/api/instances/:id', async (request, reply) => {
    const session = await ownInstance(request);
    if ('error' in session) return reply.code(session.status ?? 500).send({ error: session.error });
    const { engineIdentity: _identity, ...instance } = session.row;
    const state = await agent<EngineStatus>('stats', session.row)
      .catch(() => agent<EngineStatus>('status', session.row)).catch(() => null);
    const whatsapp = instance.runtime === 'whatsapp' && state?.observed.status === 'running'
      ? await agent<Pairing>('whatsapp-status', session.row).catch(() => null) : null;
    return {
      user: session.user, instance,
      observed: state?.observed ?? null,
      usage: state?.usage ?? null,
      whatsapp: whatsapp ? { state: whatsapp.state, stage: whatsapp.stage, lastDisconnectCode: whatsapp.lastDisconnectCode } : null,
    };
  });

  app.get<InstanceParams>('/api/instances/:id/metrics', async (request, reply) => {
    const session = await ownInstance(request);
    if ('error' in session) return reply.code(session.status ?? 500).send({ error: session.error });
    return { usage: await recentMetrics(instanceSeries(session.row.id)) };
  });

  app.get<InstanceParams>('/api/instances/:id/logs', async (request, reply) => {
    const session = await ownInstance(request);
    if ('error' in session) return reply.code(session.status ?? 500).send({ error: session.error });
    try { return await agent<{ logs: string }>('logs', session.row); }
    catch { return reply.code(503).send({ error: 'Log instance sementara tidak tersedia.' }); }
  });

  app.get<InstanceParams>('/api/instances/:id/pairing', async (request, reply) => {
    const session = await ownInstance(request);
    if ('error' in session) return reply.code(session.status ?? 500).send({ error: session.error });
    if (session.row.runtime !== 'whatsapp') return reply.code(409).send({ error: 'Instance tidak mendukung WhatsApp.' });
    try { return await agent<Pairing>('pairing', session.row); }
    catch { return reply.code(503).send({ error: 'Status pairing sementara tidak tersedia.' }); }
  });

  app.post<InstanceParams & { Body: { action?: string; method?: string; phone?: string } }>('/api/instances/:id/actions', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await ownInstance(request);
    if ('error' in session) return reply.code(session.status ?? 500).send({ error: session.error });
    const body = request.body;
    const action = body?.action;
    if (!action || !['start', 'stop', 'restart', 'pair', 'cancel-pairing'].includes(action)) {
      return reply.code(400).send({ error: 'Operasi tidak dikenal.' });
    }
    if (!await allowAction('instance', session.user.id, 12, 1)) {
      return reply.code(429).send({ error: 'Terlalu banyak perintah. Coba lagi dalam satu menit.' });
    }
    const method = typeof body.method === 'string' ? body.method : undefined;
    const phone = typeof body.phone === 'string' ? body.phone : undefined;
    if (action === 'pair' && (session.row.runtime !== 'whatsapp' ||
      !['qr', 'code'].includes(method ?? '') || (method === 'code' && !/^\+?[1-9][0-9]{6,14}$/.test(phone ?? '')))) {
      return reply.code(400).send({ error: 'Pilih metode dan masukkan nomor internasional untuk kode pairing.' });
    }
    try {
      await agent(action, session.row, { method, phone });
      return { ok: true };
    } catch {
      return reply.code(503).send({ error: 'Operasi gagal. Periksa status instance atau hubungi operator.' });
    }
  });

  app.get('/api/operator/instances', async (request, reply) => {
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const [assigned, instances, capacity] = await Promise.all([
      prisma.managedInstance.findMany({
        where: { purgedAt: null },
        select: { ...privateInstanceFields, owner: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      agent<EngineInstance[]>('list').catch(() => null),
      agent<NodeCapacity>('capacity').catch(() => null),
    ]);
    return {
      agentOnline: instances !== null || capacity !== null,
      mode: process.env.ZCLOUD_MODE ?? 'whatsapp',
      runtimeReady: capacity?.runtimeReady === true,
      node: capacity?.node ? {
        name: capacity.node.name, disk: capacity.disk,
        cpuMilli: capacity.node.cpu_milli, memoryMiB: capacity.node.memory_mib,
        host: capacity.physical ? { cpuMilli: capacity.physical.cpu_milli, memoryMiB: capacity.physical.memory_mib } : null,
        allocatedCpuMilli: capacity.allocated.cpu_milli, allocatedMemoryMiB: capacity.allocated.memory_mib,
        instances: capacity.allocated.instances,
      } : null,
      unassigned: (instances ?? []).filter(row => !row.id.startsWith('order-') && row.desired !== 'deleting' && identityExists.test(row.identity) &&
        !assigned.some(item => item.engineIdentity === row.identity))
        .map(row => ({ engineId: row.id, runtime: row.runtime, cpuMilli: row.cpu_milli, memoryMiB: row.memory_mib })),
      assigned: assigned.map(({ engineIdentity, ...item }) => ({
        ...item, desired: instances?.find(row => row.identity === engineIdentity)?.desired ?? null,
      })),
    };
  });

  app.post<{ Body: { engineId?: string; email?: string; name?: string } }>('/api/operator/instances', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const session = await getSession(request);
    if (session?.user.role !== 'ADMIN') return reply.code(session ? 403 : 401).send({ error: 'Akses operator diperlukan.' });
    const { engineId, email, name } = request.body ?? {};
    if (typeof engineId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(engineId) ||
        typeof email !== 'string' || email.length > 254 || typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
      return reply.code(400).send({ error: 'Masukkan instance, email pelanggan, dan nama tampilan yang valid.' });
    }
    const list = await agent<EngineInstance[]>('list').catch(() => null);
    if (!list) return reply.code(503).send({ error: 'Agent node belum tersedia.' });
    const target = list.find(row => row.id === engineId && !row.id.startsWith('order-') && row.desired !== 'deleting' && identityExists.test(row.identity));
    if (!target) return reply.code(404).send({ error: 'Instance tidak ditemukan di node.' });
    if (target.runtime === 'whatsapp') {
      const status = await agent<Pairing>('whatsapp-status', { engineId: target.id, engineIdentity: target.identity }).catch(() => null);
      if (!status || status.state !== 'unpaired') {
        return reply.code(409).send({ error: 'Hanya instance yang berjalan dan belum memiliki sesi WhatsApp yang boleh ditautkan.' });
      }
    }
    const owner = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase(), role: 'CUSTOMER', status: 'ACTIVE' } });
    if (!owner) return reply.code(404).send({ error: 'Akun pelanggan aktif tidak ditemukan.' });
    const instance = await prisma.$transaction(async tx => {
      const item = await tx.managedInstance.create({ data: {
        ownerId: owner.id, engineId: target.id, engineIdentity: target.identity, name: name.trim(), runtime: target.runtime,
      }, select: instanceFields });
      await tx.auditLog.create({ data: { actorId: session.user.id, action: 'instance.assigned', targetType: 'ManagedInstance', targetId: item.id } });
      return item;
    });
    return reply.code(201).send({ instance });
  });
}
