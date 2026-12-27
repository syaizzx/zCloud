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
