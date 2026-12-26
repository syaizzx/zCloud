import { prisma } from '@zcloud/database';
import type { FastifyInstance } from 'fastify';

const minute = 60_000;
const day = 24 * 60 * minute;
export const nodeSeries = 'node';
export const instanceSeries = (id: string) => `instance:${id}`;

type Sample = { cpuMilli: number; memoryMiB: number };
type Source = () => Promise<{ running: number; samples: Array<Sample & { identity: string }> }>;

export function recentMetrics(series: string) {
  const from = new Date(Date.now() - 60 * minute);
  return prisma.resourceSample.findMany({
    where: { series, sampledAt: { gte: from } }, orderBy: { sampledAt: 'asc' },
    select: { sampledAt: true, cpuMilli: true, memoryMiB: true },
  });
}

export async function recentRevenue() {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });
  const now = Date.now();
  const days = Array.from({ length: 7 }, (_, index) => date.format(new Date(now - (6 - index) * day)));
  const start = new Date(`${days[0]}T00:00:00+07:00`);
  const settled = await prisma.$queryRaw<Array<{ date: string; grossIDR: bigint }>>`
    SELECT TO_CHAR("paidAt" + INTERVAL '7 hours', 'YYYY-MM-DD') AS date, SUM("amountIDR") AS "grossIDR"
    FROM payments WHERE status = 'SETTLED' AND "paidAt" >= ${start}
    GROUP BY 1 ORDER BY 1
  `;
  const amounts = new Map(settled.map(row => [row.date, Number(row.grossIDR)]));
  return days.map(date => ({ date, grossIDR: amounts.get(date) ?? 0 }));
}

export function startMetrics(app: FastifyInstance, collect: Source) {
  if (!process.env.ZCLOUD_AGENT_SOCKET) return;
  let timer: NodeJS.Timeout | undefined;
  let maintenanceAt = 0;
  let closed = false;
  async function sample() {
    try {
      const sampledAt = new Date(Math.floor(Date.now() / minute) * minute);
      const { running, samples } = await collect();
      const instances = await prisma.managedInstance.findMany({
        where: { purgedAt: null, engineIdentity: { in: samples.map(sample => sample.identity) } },
        select: { id: true, engineIdentity: true },
      });
      const identities = new Map(instances.map(row => [row.engineIdentity, row.id]));
      const data = samples.flatMap(({ identity, cpuMilli, memoryMiB }) => {
        const id = identities.get(identity);
        return id ? [{ series: instanceSeries(id), sampledAt, cpuMilli, memoryMiB }] : [];
      });
      if (samples.length === running) {
        const total = samples.reduce((sum, row) => ({
          cpuMilli: sum.cpuMilli + row.cpuMilli, memoryMiB: sum.memoryMiB + row.memoryMiB,
        }), { cpuMilli: 0, memoryMiB: 0 });
        data.push({ ...total, series: nodeSeries, sampledAt });
      }
      if (data.length) await prisma.resourceSample.createMany({ data, skipDuplicates: true });
    } catch {
      app.log.debug('Pengukuran resource tidak tersedia.');
    }
    if (Date.now() >= maintenanceAt) {
      maintenanceAt = Date.now() + 60 * minute;
      await prisma.resourceSample.deleteMany({ where: { sampledAt: { lt: new Date(Date.now() - 7 * day) } } })
        .catch(() => app.log.warn('Pembersihan metrik resource tertunda.'));
    }
    if (!closed) timer = setTimeout(() => { void sample(); }, minute - Date.now() % minute + 1000).unref();
  }
  app.addHook('onReady', async () => { timer = setTimeout(() => { void sample(); }, 1000).unref(); });
  app.addHook('onClose', async () => { closed = true; clearTimeout(timer); });
}
