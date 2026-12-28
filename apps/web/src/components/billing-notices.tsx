import Link from 'next/link';
import { Bell } from 'lucide-react';
import { invoiceProgress, type BillingOverview } from '@/lib/billing';
import { formatIDR } from '@/lib/format';

const day = 86_400_000;
const wib = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta',
});

function deadline(value: string) {
  return wib.format(new Date(value)) + ' WIB';
}

export function BillingNotices({ overview, dashboard = false }: {
  overview: BillingOverview | null;
  dashboard?: boolean;
}) {
  if (!overview) return null;
  const now = Date.now();
  const notices: { id: string; text: string; priority: number; time: number }[] = [];
  for (const sub of overview.subscriptions) {
    if (!sub.expiresAt || sub.managedInstance?.purgedAt) continue;
    const time = Date.parse(sub.expiresAt);
    const remaining = time - now;
    const name = sub.managedInstance?.name || sub.label || sub.plan.name;
    if (sub.status === 'ACTIVE' && remaining > 0 && remaining <= 3 * day) {
      const action = sub.plan.isTrial ? 'Pilih paket berbayar untuk melanjutkan.' : 'Perpanjang agar bot tetap aktif.';
      notices.push({ id: sub.id, priority: 1, time, text: name + ' berakhir pada ' + deadline(sub.expiresAt) + '. ' + action });
    } else if (sub.status === 'EXPIRED' && remaining <= 0 && remaining > -3 * day) {
      notices.push({ id: sub.id, priority: 2, time, text: name + ' sudah berakhir pada ' + deadline(sub.expiresAt) + '.' });
    }
  }
  for (const inv of overview.invoices) {
    const kind = inv.order?.type === 'UPGRADE' ? 'Upgrade' : inv.order?.type === 'RENEWAL' ? 'Perpanjangan' : 'Pembelian';
    const title = [kind, inv.order?.plan?.name, inv.number, formatIDR(inv.amountIDR)].filter(Boolean).join(' · ');
    const due = Date.parse(inv.dueAt);
    const paid = Date.parse(inv.paidAt ?? '');
    const progress = invoiceProgress(inv);
    let message = '';
    let priority = 0;
    if (inv.status === 'REFUNDED') {
      if (Date.parse(inv.refundedAt ?? '') > now - 7 * day) message = 'Operator mencatat pengembalian dana.';
    } else if (progress) {
      message = progress;
    } else if (inv.status === 'PENDING' && due > now) {
      message = 'Bayar sebelum ' + deadline(inv.dueAt) + '.';
    } else if (inv.status === 'PAID' && paid > now - 7 * day) {
      priority = 3;
      message = inv.subscription ? kind + ' berhasil.' : 'Pembayaran diterima.';
    } else if (inv.status === 'CANCELLED' && Date.parse(inv.cancelledAt ?? '') > now - day) {
      priority = 3;
      message = 'Pesanan dibatalkan.';
    } else if (inv.status === 'EXPIRED' && due > now - day) {
      priority = 3;
      message = 'Batas pembayaran telah lewat.';
    }
    if (message) notices.push({ id: inv.id, priority, time: priority === 3 ? -(paid || due) : due, text: title + ' — ' + message });
  }
  if (!notices.length) return null;
  notices.sort((a, b) => a.priority - b.priority || a.time - b.time);
  return (
    <section aria-label="Notifikasi" className="zc-card mb-5 min-w-0 p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold"><Bell size={16} aria-hidden />Notifikasi ({notices.length})</h2>
        {dashboard && <Link href="/billing" className="zc-accent font-semibold">Buka billing</Link>}
      </div>
      <ul className="mt-2 max-h-44 space-y-2 overflow-y-auto break-words pr-2" aria-live="polite">
        {notices.map(item => <li key={item.id}>{item.text}</li>)}
      </ul>
    </section>
  );
}
