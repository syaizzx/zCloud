import type { Prisma } from '@zcloud/database';
import { type Snapshot, fits, freeCapacity, lockCapacity } from './capacity.js';

export const day = 86_400_000;

export function extendExpiration(expiresAt: Date | null, now: Date, durationDays: number) {
  return new Date(Math.max(expiresAt?.getTime() ?? 0, now.getTime()) + durationDays * day);
}

export async function lockSubscription(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM subscriptions WHERE id = ${id} FOR UPDATE`;
  return tx.subscription.findUnique({ where: { id }, include: { managedInstance: true, plan: true } });
}

export async function requestTrial(tx: Prisma.TransactionClient, userId: string, planId: string, snapshot: Snapshot | null) {
  await lockCapacity(tx);
  const plan = await tx.plan.findUniqueOrThrow({ where: { id: planId } });
  const available = snapshot && await freeCapacity(tx, snapshot);
  const approved = available && fits(available, plan);
  const subscription = await tx.subscription.create({
    data: { userId, planId, label: 'Trial Play', status: 'PENDING' },
  });
  await tx.trialClaim.create({ data: { userId, subscriptionId: subscription.id, status: approved ? 'APPROVED' : 'PENDING' } });
  return subscription;
}

type Tariff = { priceIDR: number; durationDays: number };

export function upgradeQuote(current: Tariff, target: Tariff, expiresAt: Date, now: Date) {
  const days = Math.ceil((expiresAt.getTime() - now.getTime()) / day);
  if (days <= 0 || current.durationDays <= 0 || target.durationDays <= 0) return null;

  // Round each plan's remaining value consistently so intermediate upgrades
  // cancel exactly and a prepaid month always contributes the full difference.
  const remainingValue = (plan: Tariff) => Math.round(plan.priceIDR * days / plan.durationDays);
  const amountIDR = remainingValue(target) - remainingValue(current);
  if (!Number.isSafeInteger(amountIDR) || amountIDR < 1 || amountIDR > 2_147_483_647) return null;
  return { days, amountIDR };
}
