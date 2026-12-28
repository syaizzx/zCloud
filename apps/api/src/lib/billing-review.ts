import type { Prisma } from '@zcloud/database';
import { maxAttempts, queueRefund } from './provisioning.js';

export const billingActions = ['retry-invoice', 'retry-trial', 'queue-refund', 'complete-refund'];

export async function billingReview(tx: Prisma.TransactionClient, actorId: string, action: string,
  id: string, reference?: string) {
  const conflict = { status: 400, error: 'Status sudah berubah. Muat ulang antrean sebelum melanjutkan.' };
  const reset = { provisioningAttempts: 0, provisioningIssue: null };
  if (action === 'complete-refund') {
    const ref = typeof reference === 'string' ? reference.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{3,99}$/.test(ref))
      return { status: 400, error: 'Masukkan nomor referensi pengembalian dana yang valid.' };
    const row = await tx.refund.findUnique({ where: { id }, include: { payment: { include: { invoice: { include: { order: true } } } } } });
    if (!row || row.status !== 'PENDING') return conflict;
    const { payment } = row;
    const { invoice } = payment;
    if (payment.status !== 'SETTLED' || invoice.status !== 'PAID' || invoice.subscriptionId ||
        invoice.order.status !== 'REFUND_PENDING' || payment.amountIDR !== row.amountIDR || invoice.amountIDR !== row.amountIDR) return conflict;
    const now = new Date();
    const claimed = await tx.refund.updateMany({ where: { id, status: 'PENDING' },
      data: { status: 'SUCCEEDED', providerRefundId: ref, processedAt: now } });
    if (!claimed.count) return conflict;
    await tx.payment.update({ where: { id: payment.id }, data: { status: 'REFUNDED' } });
    await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'REFUNDED', refundedAt: now } });
    await tx.order.update({ where: { id: invoice.orderId }, data: { status: 'CANCELLED', reservedUntil: null } });
  } else if (action === 'retry-trial') {
    const result = await tx.trialClaim.updateMany({ where: { id, status: 'APPROVED',
      provisioningAttempts: { gte: maxAttempts }, subscription: { status: 'PENDING' } }, data: reset });
    if (!result.count) return conflict;
  } else {
    const result = await tx.invoice.updateMany({ where: { id, status: 'PAID', subscriptionId: null,
      provisioningAttempts: { gte: maxAttempts }, order: { status: 'PAID' } }, data: reset });
    if (!result.count) return conflict;
    if (action === 'queue-refund') {
      const invoice = await tx.invoice.findUniqueOrThrow({ where: { id } });
      await queueRefund(tx, invoice.orderId, id, 'Aktivasi gagal dan telah ditinjau operator.');
    }
  }
  await tx.auditLog.create({ data: { actorId, action: 'billing.' + action,
    targetType: action === 'complete-refund' ? 'Refund' : action === 'retry-trial' ? 'TrialClaim' : 'Invoice', targetId: id } });
  return { status: 200 };
}
