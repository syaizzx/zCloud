import { fits, freeCapacity, lockCapacity } from './capacity.js';
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma, type Prisma } from '@zcloud/database';
import { agent } from './instances.js';

import { day, extendExpiration, lockSubscription } from './subscriptions.js';

const configuredRetention = process.env.ZCLOUD_EXPIRED_RETENTION_DAYS ?? '';
const retentionDays = /^[1-9][0-9]{0,3}$/.test(configuredRetention) ? Number(configuredRetention) : 0;
export const maxAttempts = 10;

function failureData(attempts: number, issue: string) {
  const next = attempts + 1;
  return { provisioningAttempts: next, provisioningIssue: next >= maxAttempts ? 'review:' + issue : issue };
}

const agentTransaction = { timeout: 40_000 };

export async function queueRefund(tx: Prisma.TransactionClient, orderId: string, invoiceId: string, reason: string) {
  const pending = await tx.order.updateMany({
    where: { id: orderId, status: 'PAID', invoice: { subscriptionId: null } }, data: { status: 'REFUND_PENDING' },
  });
  if (!pending.count) return;
  const payment = await tx.payment.findFirstOrThrow({ where: { invoiceId, status: 'SETTLED' } });
  await tx.refund.upsert({
    where: { paymentId: payment.id }, update: {},
    create: { paymentId: payment.id, reason, amountIDR: payment.amountIDR },
  });
  await tx.auditLog.create({ data: { action: 'billing.refund.queued', targetType: 'Invoice', targetId: invoiceId } });
}

function missingEngine(error: unknown) {
  return error instanceof Error && 'status' in error && error.status === 404;
}

class ProvisioningIssue extends Error {
  constructor(readonly code: 'starting' | 'existing_session' | 'runtime') {
    super(code);
  }
}

function issueOf(error: unknown) {
  if (error instanceof ProvisioningIssue) return error.code;
  if (error instanceof Error && 'status' in error) {
    if (error.status === 409) return 'capacity';
    if (error.status === 422) return 'plan_mismatch';
  }
  return 'runtime';
}

async function provisionInstance(id: string, plan: string, cpu: number, memory: number, storage: number) {
  const engineIdentity = createHash('sha256').update(id).digest('hex').slice(0, 32);
  const engineId = `order-${engineIdentity.slice(0, 26)}`;
  const instance = await agent<{ identity: string; observed: { status: string; health: string | null } }>(
    'provision', { engineId, engineIdentity }, { plan, cpu, memory, storage },
  );
  if (instance.identity !== engineIdentity) throw new ProvisioningIssue('runtime');
  if (instance.observed.status !== 'running' || instance.observed.health === 'unhealthy') throw new ProvisioningIssue('runtime');
  if (instance.observed.health !== 'healthy') throw new ProvisioningIssue('starting');
  const whatsapp = await agent<{ state: string }>('whatsapp-status', { engineId, engineIdentity });
  if (whatsapp.state !== 'unpaired') throw new ProvisioningIssue('existing_session');
  return { engineId, engineIdentity, runtime: 'whatsapp' };
}

export function startProvisioning(app: FastifyInstance) {
  let active: Promise<void> | undefined;
  async function archiveExpired() {
    const expired = await prisma.managedInstance.findMany({
      where: { purgedAt: null, subscription: {
        OR: [{ status: 'ACTIVE', expiresAt: { lte: new Date() } }, { status: 'EXPIRED', suspendedAt: null }],
      } },
      take: 10,
    });
    for (const item of expired) {
      try {
        await prisma.$transaction(async tx => {
          await lockCapacity(tx);
          const sub = await lockSubscription(tx, item.subscriptionId!);
          const now = new Date();
          if (!sub || !sub.expiresAt || sub.expiresAt > now ||
              (sub.status !== 'ACTIVE' && (sub.status !== 'EXPIRED' || sub.suspendedAt))) return;
          let missing = false;
          try { await agent('park', item); }
          catch (error) {
            if (!missingEngine(error)) throw error;
            missing = true;
          }
          await tx.subscription.update({
            where: { id: sub.id }, data: { status: missing ? 'TERMINATED' : 'EXPIRED', suspendedAt: now },
          });
          await tx.trialClaim.updateMany({
            where: { subscriptionId: sub.id, status: 'ACTIVE' }, data: { status: 'EXPIRED' },
          });
          if (missing) await tx.managedInstance.update({ where: { id: item.id }, data: { purgedAt: now } });
        }, agentTransaction);
      } catch {
        app.log.warn({ instanceId: item.id }, 'Gagal mengarsipkan instance kedaluwarsa.');
      }
    }
  }

  async function renewPaid() {
    const queue = await prisma.invoice.findMany({
      where: { status: 'PAID', subscriptionId: null, provisioningAttempts: { lt: maxAttempts }, order: { type: { in: ['RENEWAL', 'UPGRADE'] }, status: 'PAID' } },
      include: { order: { include: { plan: true } } }, orderBy: { updatedAt: 'asc' }, take: 5,
    });
    for (const invoice of queue) {
      const { order } = invoice;
      try {
        await prisma.$transaction(async tx => {
          const subscription = order.subscriptionId ? await lockSubscription(tx, order.subscriptionId) : null;
          const current = await tx.invoice.findUnique({ where: { id: invoice.id }, include: { order: true } });
          if (!current || current.subscriptionId || current.status !== 'PAID' || current.order.status !== 'PAID') return;
          if (!subscription || !subscription.managedInstance || subscription.managedInstance.purgedAt ||
              !['ACTIVE', 'EXPIRED'].includes(subscription.status) || subscription.userId !== order.userId) {
            await queueRefund(tx, order.id, invoice.id, 'Instance perpanjangan sudah tidak tersedia.');
            return;
          }
          const now = new Date();
          const upgrade = order.type === 'UPGRADE';
          // Earlier full-price invoices included an extension. Honor their original terms.
          const prorated = upgrade && order.purchasedDurationDays === 0;
          if (prorated && (subscription.status !== 'ACTIVE' || !subscription.expiresAt || subscription.expiresAt <= now)) {
            await queueRefund(tx, order.id, invoice.id, 'Masa aktif berakhir sebelum upgrade dapat diterapkan.');
            return;
          }
          if (subscription.managedInstance.ownerId !== order.userId ||
              (upgrade ? subscription.plan.priceIDR >= order.plan.priceIDR : subscription.planId !== order.planId)) {
            await queueRefund(tx, order.id, invoice.id, 'Paket asal sudah berubah.');
            return;
          }
          try {
            if (upgrade) {
              const cpu = order.purchasedCpuMilli ?? order.plan.cpuMilli;
              const memory = order.purchasedMemoryMiB ?? order.plan.memoryMiB;
              const updated = await agent<{ identity: string; cpu_milli: number; memory_mib: number }>('upgrade',
                subscription.managedInstance, { plan: order.plan.slug, cpu, memory, storage: order.plan.storageMiB });
              if (updated.identity !== subscription.managedInstance.engineIdentity ||
                  updated.cpu_milli !== cpu || updated.memory_mib !== memory) throw new ProvisioningIssue('runtime');
            } else if (subscription.status === 'EXPIRED' || !subscription.expiresAt || subscription.expiresAt <= now) {
              await agent('resume', subscription.managedInstance);
            }
          } catch (error) {
            if (!missingEngine(error) && issueOf(error) !== 'capacity') throw error;
            await queueRefund(tx, order.id, invoice.id, missingEngine(error) ? 'Instance sudah tidak tersedia.' : 'Kapasitas node habis.');
            return;
          }
          if (upgrade) {
            await tx.trialClaim.updateMany({ where: { subscriptionId: subscription.id, status: 'ACTIVE' }, data: { status: 'EXPIRED', expiresAt: now } });
            const item = subscription.managedInstance;
            const prefix = 'Bot ' + subscription.plan.name;
            if (item.name === prefix || item.name.startsWith(prefix + ' · ')) {
              await tx.managedInstance.update({ where: { id: item.id }, data: { name: 'Bot ' + order.plan.name + item.name.slice(prefix.length) } });
            }
          }
          const expiresAt = prorated ? subscription.expiresAt! :
            extendExpiration(subscription.expiresAt, now, order.purchasedDurationDays ?? order.plan.durationDays);
          await tx.subscription.update({
            where: { id: subscription.id }, data: { expiresAt, status: 'ACTIVE', suspendedAt: null, ...(upgrade && { planId: order.planId, label: order.plan.name }) },
          });
          await tx.invoice.update({
            where: { id: invoice.id }, data: { subscriptionId: subscription.id, activeUntil: expiresAt, provisioningIssue: null },
          });
          await tx.auditLog.create({ data: { action: upgrade ? 'subscription.upgraded' : 'subscription.renewed', targetType: 'Invoice', targetId: invoice.id } });
        }, agentTransaction);
      } catch (error) {
        const issue = issueOf(error);
        await prisma.invoice.updateMany({ where: { id: invoice.id, subscriptionId: null, provisioningAttempts: invoice.provisioningAttempts, order: { status: 'PAID' } }, data: failureData(invoice.provisioningAttempts, issue) });
        app.log.warn({ orderId: order.id, issue }, 'Aktivasi langganan belum berhasil.');
      }
    }
  }

  async function cleanArchived() {
    if (!retentionDays) return;
    const cutoff = new Date(Date.now() - retentionDays * day);
    const candidates = await prisma.managedInstance.findMany({
      where: { purgedAt: null, subscription: {
        suspendedAt: { lte: cutoff }, status: { in: ['EXPIRED', 'TERMINATED'] },
      } },
      take: 5,
    });
    for (const item of candidates) {
      try {
        const claimed = await prisma.$transaction(async tx => {
          const sub = await lockSubscription(tx, item.subscriptionId!);
          if (!sub || sub.managedInstance?.purgedAt || !sub.suspendedAt || sub.suspendedAt > cutoff ||
              !['EXPIRED', 'TERMINATED'].includes(sub.status)) return false;
          if (sub.status === 'TERMINATED') return true;
          const pending = await tx.invoice.count({
            where: { subscriptionId: null, order: { subscriptionId: sub.id, type: { in: ['RENEWAL', 'UPGRADE'] }, status: { in: ['PENDING', 'PAID'] } },
              OR: [{ status: 'PAID' }, { status: 'PENDING', dueAt: { gt: new Date() } }] },
          });
          if (pending) return false;
          await tx.subscription.update({ where: { id: sub.id }, data: { status: 'TERMINATED' } });
          return true;
        });
        if (!claimed) continue;
        try { await agent('purge', item); }
        catch (error) { if (!missingEngine(error)) throw error; }
        await prisma.managedInstance.update({ where: { id: item.id }, data: { purgedAt: new Date() } });
      } catch {
        app.log.warn({ instanceId: item.id }, 'Pembersihan instance kedaluwarsa akan dicoba kembali.');
      }
    }
  }

  async function prepareOrders() {
    const queue = await prisma.invoice.findMany({
      where: { status: 'PAID', subscriptionId: null, provisioningAttempts: { lt: maxAttempts }, order: { type: 'NEW', status: 'PAID', user: { status: 'ACTIVE' } } },
      include: { order: { include: { plan: true } } },
      orderBy: { updatedAt: 'asc' },
      take: 5,
    });
    for (const invoice of queue) {
      const { order } = invoice;
      const cpu = order.purchasedCpuMilli ?? order.plan.cpuMilli;
      const memory = order.purchasedMemoryMiB ?? order.plan.memoryMiB;
      try {
        const instance = await provisionInstance(invoice.id, order.plan.slug, cpu, memory, order.plan.storageMiB);
        const startsAt = new Date();
        const expiresAt = new Date(startsAt.getTime() + (order.purchasedDurationDays ?? order.plan.durationDays) * day);
        await prisma.$transaction(async tx => {
          const claimed = await tx.order.updateMany({
            where: { id: order.id, status: 'PAID', subscriptionId: null }, data: { updatedAt: startsAt },
          });
          if (!claimed.count) return;
          const subscription = await tx.subscription.create({
            data: { userId: order.userId, planId: order.planId, status: 'ACTIVE', startsAt, expiresAt },
          });
          const item = await tx.managedInstance.create({
            data: { ...instance, ownerId: order.userId, subscriptionId: subscription.id,
              name: `Bot ${order.plan.name} · ${invoice.number}` },
          });
          await tx.order.update({ where: { id: order.id }, data: { subscriptionId: subscription.id } });
          await tx.invoice.update({ where: { id: invoice.id }, data: { subscriptionId: subscription.id, activeUntil: expiresAt, provisioningIssue: null } });
          await tx.auditLog.create({ data: { action: 'instance.provisioned', targetType: 'ManagedInstance', targetId: item.id } });
        });
      } catch (error) {
        const issue = issueOf(error);
        if (issue === 'capacity') {
          await prisma.$transaction(tx => queueRefund(tx, order.id, invoice.id, 'Kapasitas node habis.'));
        } else {
          await prisma.invoice.updateMany({
            where: { id: invoice.id, subscriptionId: null, provisioningAttempts: invoice.provisioningAttempts, order: { status: 'PAID' } },
            data: failureData(invoice.provisioningAttempts, issue),
          });
          if (issue !== 'starting') app.log.warn({ orderId: order.id, issue }, 'Pembuatan instance belum berhasil.');

        }
      }
    }
  }

  async function prepareTrials() {
    const queue = await prisma.trialClaim.findMany({
      where: { status: { in: ['PENDING', 'APPROVED'] }, provisioningAttempts: { lt: maxAttempts }, user: { status: 'ACTIVE' }, subscription: { status: 'PENDING' } },
      include: { subscription: { include: { plan: true } } },
      orderBy: { updatedAt: 'asc' }, take: 5,
    });
    for (const trial of queue) {
      const subscription = trial.subscription;
      if (!subscription) continue;
      const { plan } = subscription;
      try {
        if (trial.status === 'PENDING') {
          const approved = await prisma.$transaction(async tx => {
            await lockCapacity(tx);
            const current = await tx.trialClaim.findUnique({ where: { id: trial.id }, include: { subscription: true } });
            if (!current || current.status !== 'PENDING' || current.subscription?.status !== 'PENDING' ||
                !fits(await freeCapacity(tx), plan)) return current?.status === 'APPROVED';
            return Boolean((await tx.trialClaim.updateMany({ where: { id: trial.id, status: 'PENDING' },
              data: { status: 'APPROVED', provisioningIssue: null } })).count);
          });
          if (!approved) continue;
        }
        const instance = await prisma.$transaction(async tx => {
          await lockCapacity(tx);
          // A previous attempt can already own a container while its health check starts.
          const identity = createHash('sha256').update(`trial:${trial.id}`).digest('hex').slice(0, 32);
          if (!fits(await freeCapacity(tx, undefined, trial.id), plan)) {
            const rows = await agent<{ identity: string }[]>('list');
            if (!rows.some(row => row.identity === identity)) throw Object.assign(new Error('capacity'), { status: 409 });
          }
          return provisionInstance(`trial:${trial.id}`, plan.slug, plan.cpuMilli, plan.memoryMiB, plan.storageMiB);
        }, agentTransaction);
        const startsAt = new Date();
        const expiresAt = new Date(startsAt.getTime() + plan.durationDays * day);
        await prisma.$transaction(async tx => {
          const changed = await tx.trialClaim.updateMany({
            where: { id: trial.id, status: 'APPROVED' }, data: { status: 'ACTIVE', expiresAt, provisioningIssue: null },
          });
          if (!changed.count) return;
          await tx.subscription.update({ where: { id: subscription.id }, data: { status: 'ACTIVE', startsAt, expiresAt } });
          const item = await tx.managedInstance.create({
            data: { ...instance, ownerId: trial.userId, subscriptionId: subscription.id, name: `Bot ${plan.name}` },
          });
          await tx.auditLog.create({ data: { action: 'trial.instance.provisioned', targetType: 'ManagedInstance', targetId: item.id } });
        });
      } catch (error) {
        const issue = issueOf(error);
        await prisma.trialClaim.updateMany({
          where: { id: trial.id, status: 'APPROVED', provisioningAttempts: trial.provisioningAttempts }, data: failureData(trial.provisioningAttempts, issue),
        });
        if (issue !== 'starting') app.log.warn({ trialId: trial.id, issue }, 'Pembuatan instance trial belum berhasil.');
      }
    }
  }

  function wake() {
    active ??= renewPaid().then(archiveExpired).then(cleanArchived).then(prepareOrders).then(prepareTrials).catch(error => app.log.error(error, 'Rekonsiliasi provisioning gagal.'))
      .finally(() => { active = undefined; });
  }
  const timer = setInterval(wake, 15_000);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await active;
  });
  return wake;
}
