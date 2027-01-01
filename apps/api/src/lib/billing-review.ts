import { prisma, type Prisma } from '@zcloud/database';
import { agent } from './instances.js';
import { maxAttempts, provisioningTarget, queueRefund } from './provisioning.js';

export const billingActions = ['retry-invoice', 'retry-trial', 'queue-refund', 'complete-refund'];

// Only a NEW order can leave a bot without a subscription after a crash.
// Check outside the transaction, then claim the exact invoice revision reviewed.
export async function inspectRefund(id: string) {
  const invoice = await prisma.invoice.findFirst({
    where: { id, status: 'PAID', subscriptionId: null, provisioningAttempts: { gte: maxAttempts },
      order: { status: 'PAID' } },
    select: { updatedAt: true, order: { select: { type: true } } },
  });
  if (!invoice) return;
  const { updatedAt } = invoice;
  if (invoice.order.type !== 'NEW') return { updatedAt, allocated: false };
  const result = await agent<{ allocated: boolean }>('allocation', provisioningTarget(id)).catch(() => null);
  return { updatedAt, allocated: typeof result?.allocated === 'boolean' ? result.allocated : null };
}

export async function billingReview(tx: Prisma.TransactionClient, actorId: string, action: string,
  id: string, reference?: string, inspection?: Awaited<ReturnType<typeof inspectRefund>>) {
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
    if (action === 'queue-refund') {
      if (!inspection) return conflict;
      if (inspection.allocated === null) return { status: 503, error: 'Alokasi belum dapat diperiksa. Periksa koneksi agent dan coba lagi.' };
      if (inspection.allocated) return { status: 409, error: 'Alokasi bot masih ada. Periksa node dan coba aktivasi ulang sebelum mengajukan refund.' };
    }
    const result = await tx.invoice.updateMany({ where: { id, status: 'PAID', subscriptionId: null,
      updatedAt: inspection?.updatedAt,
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
