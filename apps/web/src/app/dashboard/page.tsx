'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, CreditCard, Layers3, Server, Timer } from 'lucide-react';
import { InvoicePlan, InvoiceTime } from '@/components/invoice-details';
import { BillingNotices } from '@/components/billing-notices';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/status-badge';
import { formatCpu, formatDate, formatIDR, formatRam } from '@/lib/format';

import { canRenew, invoiceProgress, provisioningLabel, type BillingOverview } from '@/lib/billing';
import { panelRequest } from '@/lib/instances';
import { usePolling } from '@/lib/use-polling';

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<BillingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const overview = await panelRequest<BillingOverview>('/api/billing/overview', { signal });
      if (signal.aborted) return;
      setData(overview);
      setError(null);
    } catch (reason) {
      if (signal.aborted) return;
      const failure = reason as Error & { status?: number };
      if (failure.status === 401) router.replace('/masuk?next=/dashboard');
      else setError(failure.message);
    }
  }, [router]);
  usePolling(load, 5000);

  const user = data?.user;
  const subscriptions = data?.subscriptions ?? [];
  const invoices = data?.invoices ?? [];
  const activeSubs = subscriptions.filter(s => s.status === 'ACTIVE').length;
  const pendingInvoices = invoices.filter(i => i.status === 'PENDING');
  const pendingTotal = pendingInvoices.reduce((acc, i) => acc + i.amountIDR, 0);

  return (
    <AppShell userName={user?.name ?? 'Memuat...'} userEmail={user?.email ?? ''} operator={user?.role === 'ADMIN'}>
      <header className="zc-card zc-intro mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="zc-accent mb-2 text-sm font-bold">Ringkasan akun</p>
          <h1 className="zc-title break-words">{user ? <>Halo, {user.name}.</> : 'Dashboard'}</h1>
          <p className="zc-muted mt-2 text-sm">Pantau instance, langganan, dan tagihan Anda.</p>
        </div>
        <Link href="/billing" className="zc-btn zc-btn-primary">{data?.panelOnly ? 'Lihat Paket' : 'Pilih Paket'} <ArrowUpRight size={16} /></Link>
      </header>

      <BillingNotices overview={data} dashboard />

      {error && (
        <div className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <section className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="zc-card p-3.5 sm:p-4">
          <span className="zc-muted flex items-center gap-2 text-xs"><Layers3 size={15} className="zc-accent" /> Langganan aktif</span>
          <strong className="mt-1.5 block break-words text-xl font-extrabold tabular-nums sm:text-2xl">{data ? activeSubs : '—'}</strong>
          <small className="text-xs text-slate-500">Langganan yang berjalan</small>
        </div>
        <div className="zc-card p-3.5 sm:p-4">
          <span className="zc-muted flex items-center gap-2 text-xs"><Timer size={15} className="zc-accent" /> Trial Play</span>
          <strong className="mt-1.5 block text-sm font-extrabold sm:text-lg">
            {!data ? '—' : user?.trialClaim
              ? ({ PENDING: 'Menunggu kapasitas atau tinjauan operator', APPROVED: provisioningLabel(user.trialClaim.provisioningIssue), REJECTED: 'Ditolak',
                ACTIVE: 'Aktif', EXPIRED: 'Berakhir', CONVERTED: 'Dikonversi' } as Record<string, string>)[user.trialClaim.status] ?? user.trialClaim.status
              : data.panelOnly ? 'Belum tersedia' : 'Belum diklaim'}
          </strong>
          <small className="text-xs text-slate-500">
            {user?.trialClaim?.expiresAt ? `Berakhir ${formatDate(user.trialClaim.expiresAt)}` : data?.panelOnly ? 'Hosting belum aktif' : 'Gratis 3 hari (1× per akun)'}
          </small>
        </div>
        <div className="zc-card p-3.5 sm:p-4">
          <span className="zc-muted flex items-center gap-2 text-xs"><CreditCard size={15} className="zc-accent" /> Invoice menunggu</span>
          <strong className="mt-1.5 block break-words text-xl font-extrabold tabular-nums sm:text-2xl">{data ? pendingInvoices.length : '—'}</strong>
          <small className="text-xs text-slate-500">Menunggu pembayaran</small>
        </div>
        <div className="zc-card p-3.5 sm:p-4">
          <span className="zc-muted flex items-center gap-2 text-xs"><CreditCard size={15} className="zc-accent" /> Tagihan menunggu</span>
          <strong className="mt-1.5 block break-words text-xl font-extrabold tabular-nums sm:text-2xl">{data ? formatIDR(pendingTotal) : '—'}</strong>
          <small className="text-xs text-slate-500">Dalam rupiah</small>
        </div>
      </section>

      <section className="mb-6 zc-card p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold"><Server size={17} className="zc-accent" /> Langganan &amp; Instance</h2>
            <p className="text-xs text-slate-500">Detail paket dan proses penyediaan instance.</p>
          </div>
          <Link href="/billing" className="rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-semibold hover:bg-slate-50">
            Kelola Paket
          </Link>
        </div>

        {!data ? (
          <p className="py-4 text-sm text-slate-500">Memuat data langganan...</p>
        ) : data.panelOnly ? (
          <p className="py-4 text-sm text-slate-500">Layanan WhatsApp, pembelian dan trial belum aktif.</p>
        ) : subscriptions.length === 0 ? (
          <p className="py-4 text-sm text-slate-500">
            Belum ada langganan. Pilih paket atau aktifkan trial Play 3 hari di{' '}
            <Link href="/billing" className="font-semibold text-[#1948c8] underline">Billing &amp; Paket</Link>.
          </p>
        ) : (
          <div className="space-y-3">
            {subscriptions.map(sub => (
              <article key={sub.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">{sub.managedInstance?.name ?? sub.label ?? sub.plan.name}</h3>
                    <p className="font-mono-code mt-0.5 text-xs text-slate-500">
                      {sub.plan.slug} · {formatCpu(sub.plan.cpuMilli)} · {formatRam(sub.plan.memoryMiB)} · Berakhir {formatDate(sub.expiresAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500">
                      Langganan <StatusBadge label={sub.status} />
                    </span>
                    {canRenew(sub) && <Link href="/billing#perpanjangan" className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1948c8]">Perpanjang</Link>}
                    {sub.status === 'ACTIVE' && sub.managedInstance && !sub.managedInstance.purgedAt && (
                      <Link href={`/instances/${sub.managedInstance.id}`} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1948c8]">
                        Buka instance
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="zc-card p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Invoice Terbaru</h2>
            <p className="text-xs text-slate-500">Tagihan dan status pembayaran terakhir.</p>
          </div>
          <Link href="/billing" className="rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-semibold hover:bg-slate-50">
            Lihat semua
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="zc-responsive-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">No. Invoice</th>
                <th className="py-2.5 pr-4 font-semibold">Transaksi</th>
                <th className="py-2.5 pr-4 font-semibold">Nominal</th>
                <th className="py-2.5 pr-4 font-semibold">Status</th>
                <th className="py-2.5 font-semibold">Waktu (WIB)</th>
              </tr>
            </thead>
            <tbody>
              {invoices.length === 0 ? (
                <tr><td colSpan={5} className="py-4 text-slate-500">Belum ada invoice.</td></tr>
              ) : (
                invoices.slice(0, 5).map(inv => (
                  <tr key={inv.id} className="border-b border-slate-100 last:border-0">
                    <td data-label="Nomor invoice" className="font-mono-code py-3 pr-4 text-xs">{inv.number}</td>
                    <InvoicePlan invoice={inv} />
                    <td data-label="Nominal" className="py-3 pr-4">{formatIDR(inv.amountIDR)}</td>
                    <td data-label="Status" className="py-3 pr-4">
                      <StatusBadge label={inv.status} />
                      {invoiceProgress(inv) && <p className="mt-1 text-xs text-slate-600">{invoiceProgress(inv)}</p>}
                    </td>
                    <InvoiceTime invoice={inv} />
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
