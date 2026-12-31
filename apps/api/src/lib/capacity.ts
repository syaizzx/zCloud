import { prisma, type Prisma } from '@zcloud/database';
import { agent } from './instances.js';

type Resources = { cpuMilli: number; memoryMiB: number; storageMiB?: number };
export function fits(free: Resources, target: Resources, current?: Resources) {
  return (free.storageMiB === undefined || free.storageMiB >= Math.max(0, (target.storageMiB ?? 1024) - (current?.storageMiB ?? 0))) &&
    free.cpuMilli >= Math.max(0, target.cpuMilli - (current?.cpuMilli ?? 0)) &&
    free.memoryMiB >= Math.max(0, target.memoryMiB - (current?.memoryMiB ?? 0));
}

// Serialize admission for the single local node. Read holds before Docker so a
// concurrent provisioning completion can temporarily undercount, never oversell.
export async function lockCapacity(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(560082, 1)::text`;
}

// An activation replaces a database hold with a Docker allocation. Reject
// snapshots spanning that handoff instead of counting the slot as free.
export async function capacitySnapshot() {
  const { revision } = await prisma.capacityRevision.findUniqueOrThrow({ where: { id: 1 } });
  const { available, runtimeReady } = await agent<{
    runtimeReady?: boolean; available: { cpu_milli: number; memory_mib: number; storage_mib?: number };
  }>('capacity');
  return { revision, available, runtimeReady: runtimeReady === true };
}

// Public registration can reuse an observation. Admission still checks the
// revision and current holds under lock, and defers stale trials.
let recent: { until: number; result: Promise<Snapshot> } | undefined;
export function registrationCapacity() {
  if (!recent || recent.until <= Date.now()) {
    recent = { until: Date.now() + 2000, result: capacitySnapshot() };
  }
  return recent.result;
}

export type Snapshot = Awaited<ReturnType<typeof capacitySnapshot>>;

export async function allocationChanged(tx: Prisma.TransactionClient) {
  await lockCapacity(tx);
  await tx.capacityRevision.update({ where: { id: 1 }, data: { revision: { increment: 1 } } });
}

export async function freeCapacity(tx: Prisma.TransactionClient, snapshot: Snapshot, exceptInvoice?: string, exceptTrial?: string) {
  if (!snapshot.runtimeReady) return null;
  const { revision } = await tx.capacityRevision.findUniqueOrThrow({ where: { id: 1 } });
  if (revision !== snapshot.revision) return null;
  const holds = await tx.invoice.findMany({
    where: { subscriptionId: null, ...(exceptInvoice && { id: { not: exceptInvoice } }),
      OR: [
        { status: 'PENDING', dueAt: { gt: new Date() }, order: { status: 'PENDING' } },
        { status: 'PAID', order: { status: 'PAID' } },
      ] },
    select: { order: { select: {
      purchasedCpuMilli: true, purchasedMemoryMiB: true, plan: true,
      subscription: { select: { status: true, plan: true } },
    } } },
  });
  const { available } = snapshot;
  let cpuMilli = available.cpu_milli;
  let memoryMiB = available.memory_mib;
  let storageMiB = available.storage_mib;
  for (const { order } of holds) {
    const current = order.subscription?.status === 'ACTIVE' ? order.subscription.plan : null;
    if (storageMiB !== undefined) storageMiB -= Math.max(0, order.plan.storageMiB - (order.subscription?.plan.storageMiB ?? 0));
    cpuMilli -= Math.max(0, (order.purchasedCpuMilli ?? order.plan.cpuMilli) - (current?.cpuMilli ?? 0));
    memoryMiB -= Math.max(0, (order.purchasedMemoryMiB ?? order.plan.memoryMiB) - (current?.memoryMiB ?? 0));
  }
  const trials = await tx.trialClaim.findMany({
    where: { status: 'APPROVED', ...(exceptTrial && { id: { not: exceptTrial } }), subscription: { status: 'PENDING' } },
    select: { subscription: { select: { plan: { select: { cpuMilli: true, memoryMiB: true, storageMiB: true } } } } },
  });
  for (const trial of trials) {
    if (!trial.subscription) continue;
    const plan = trial.subscription.plan;
    cpuMilli -= plan.cpuMilli;
    memoryMiB -= plan.memoryMiB;
    if (storageMiB !== undefined) storageMiB -= plan.storageMiB;
  }
  return { cpuMilli, memoryMiB, storageMiB };
}
