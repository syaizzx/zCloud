import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zcloud/database';
import { agent } from './instances.js';

const day = 86_400_000;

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

async function provisionInstance(id: string, plan: string, cpu: number, memory: number) {
  const engineIdentity = createHash('sha256').update(id).digest('hex').slice(0, 32);
  const engineId = `order-${engineIdentity.slice(0, 26)}`;
  const instance = await agent<{ identity: string; observed: { status: string; health: string | null } }>(
    'provision', { engineId, engineIdentity }, { plan, cpu, memory },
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
  async function reconcile() {
    const expired = await prisma.managedInstance.findMany({
      where: { subscription: { status: 'ACTIVE', expiresAt: { lte: new Date() } } },
      take: 10,
    });
    for (const item of expired) {
      try {
        await agent('stop', item);
        await prisma.$transaction(async tx => {
          const expiredAt = new Date();
          await tx.subscription.updateMany({
            where: { id: item.subscriptionId!, status: 'ACTIVE', expiresAt: { lte: expiredAt } },
            data: { status: 'EXPIRED' },
          });
          await tx.trialClaim.updateMany({
            where: { subscriptionId: item.subscriptionId, status: 'ACTIVE', expiresAt: { lte: expiredAt } },
            data: { status: 'EXPIRED' },
          });
        });
      } catch {
        app.log.warn({ instanceId: item.id }, 'Gagal menghentikan instance kedaluwarsa.');
      }
    }

    const queue = await prisma.invoice.findMany({
      where: { status: 'PAID', subscriptionId: null, order: { type: 'NEW', status: 'PAID', user: { status: 'ACTIVE' } } },
      include: { order: { include: { plan: true } } },
      orderBy: { updatedAt: 'asc' },
      take: 5,
    });
    for (const invoice of queue) {
      const { order } = invoice;
      const cpu = order.purchasedCpuMilli ?? order.plan.cpuMilli;
      const memory = order.purchasedMemoryMiB ?? order.plan.memoryMiB;
      try {
        const instance = await provisionInstance(invoice.id, order.plan.slug, cpu, memory);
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
          await tx.invoice.update({ where: { id: invoice.id }, data: { subscriptionId: subscription.id, provisioningIssue: null } });
          await tx.auditLog.create({ data: { action: 'instance.provisioned', targetType: 'ManagedInstance', targetId: item.id } });
        });
      } catch (error) {
        const issue = issueOf(error);
        if (issue === 'capacity') {
          await prisma.$transaction(async tx => {
            const pending = await tx.order.updateMany({
              where: { id: order.id, status: 'PAID', subscriptionId: null }, data: { status: 'REFUND_PENDING' },
            });
            if (!pending.count) return;
            const payment = await tx.payment.findFirstOrThrow({ where: { invoiceId: invoice.id, status: 'SETTLED' } });
            await tx.refund.upsert({
              where: { paymentId: payment.id }, update: {},
              create: { paymentId: payment.id, reason: 'Kapasitas node habis.', amountIDR: payment.amountIDR },
            });
            await tx.auditLog.create({ data: { action: 'billing.refund.queued', targetType: 'Invoice', targetId: invoice.id } });
          });
        } else {
          await prisma.invoice.updateMany({
            where: { id: invoice.id, subscriptionId: null, order: { status: 'PAID' } },
            data: { provisioningIssue: issue },
          });
          if (issue !== 'starting') app.log.warn({ orderId: order.id, issue }, 'Provisioning akan dicoba kembali.');

        }
      }
    }
  }

  async function prepareTrials() {
    const queue = await prisma.trialClaim.findMany({
      where: { status: 'APPROVED', user: { status: 'ACTIVE' }, subscription: { status: 'PENDING' } },
      include: { subscription: { include: { plan: true } } },
      orderBy: { updatedAt: 'asc' }, take: 5,
    });
    for (const trial of queue) {
      const subscription = trial.subscription;
      if (!subscription) continue;
      const { plan } = subscription;
      try {
        const instance = await provisionInstance(`trial:${trial.id}`, plan.slug, plan.cpuMilli, plan.memoryMiB);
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
          where: { id: trial.id, status: 'APPROVED' }, data: { provisioningIssue: issue },
        });
        if (issue !== 'starting') app.log.warn({ trialId: trial.id, issue }, 'Provisioning trial akan dicoba kembali.');
      }
    }
  }

  function wake() {
    active ??= reconcile().then(prepareTrials).catch(error => app.log.error(error, 'Rekonsiliasi provisioning gagal.'))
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
