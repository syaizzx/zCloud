import type { Prisma } from '@zcloud/database';

export const day = 86_400_000;

export function extendExpiration(expiresAt: Date | null, now: Date, durationDays: number) {
  return new Date(Math.max(expiresAt?.getTime() ?? 0, now.getTime()) + durationDays * day);
}

export async function lockSubscription(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM subscriptions WHERE id = ${id} FOR UPDATE`;
  return tx.subscription.findUnique({ where: { id }, include: { managedInstance: true, plan: true } });
}

export async function requestTrial(tx: Prisma.TransactionClient, userId: string, planId: string) {
  const subscription = await tx.subscription.create({
    data: { userId, planId, label: 'Trial Play', status: 'PENDING' },
  });
  await tx.trialClaim.create({ data: { userId, subscriptionId: subscription.id, status: 'PENDING' } });
  return subscription;
}

// Bill the destination plan for all remaining days, including prepaid renewals.
export function upgradeQuote(plan: { priceIDR: number; durationDays: number }, expiresAt: Date, now: Date) {
  const days = Math.ceil((expiresAt.getTime() - now.getTime()) / day);
  if (days <= 0 || plan.durationDays <= 0) return null;
  const amountIDR = Math.round(plan.priceIDR * days / plan.durationDays);
  if (!Number.isSafeInteger(amountIDR) || amountIDR < 1 || amountIDR > 2_147_483_647) return null;
  return { days, amountIDR };
}
