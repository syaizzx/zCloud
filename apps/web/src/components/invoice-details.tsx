import type { BillingOverview } from '@/lib/billing';

type Invoice = BillingOverview['invoices'][number];
const time = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function InvoicePlan({ invoice }: { invoice: Invoice }) {
  const order = invoice.order;
  const kind = order?.type === 'RENEWAL' ? 'Perpanjangan' : order?.type === 'UPGRADE' ? 'Upgrade' :
    order?.type === 'NEW' ? 'Pembelian baru' : 'Paket';
  const duration = order?.purchasedDurationDays;
  return <td data-label="Transaksi" className="py-3 pr-4">
    <strong className="font-semibold">{kind}</strong>
    <p className="zc-muted text-xs">{order?.plan?.name}{order?.type === 'UPGRADE' && duration === 0 ? ' · Prorata, masa aktif tetap' : duration ? ` · ${order?.type === 'NEW' ? '' : '+'}${duration} hari` : ''}</p>
  </td>;
}

export function InvoiceTime({ invoice }: { invoice: Invoice }) {
  const paid = invoice.status === 'PAID';
  const refunded = invoice.status === 'REFUNDED';
  const date = refunded ? invoice.refundedAt : paid ? invoice.paidAt : invoice.dueAt;
  return <td data-label="Waktu (WIB)" className="py-3 text-xs">
    <span className="zc-muted">{refunded ? 'Dikembalikan' : paid ? 'Dibayar' : 'Batas bayar'}</span>
    <p>{date ? time.format(new Date(date)) : '—'}</p>
    {invoice.activeUntil && <><p className="zc-muted mt-1">Aktif hingga</p>
      <p>{time.format(new Date(invoice.activeUntil))}</p></>}
  </td>;
}
