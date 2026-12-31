'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { InvoicePlan, InvoiceTime } from '@/components/invoice-details';
import { BillingNotices } from '@/components/billing-notices';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/status-badge';
import { type PlanItem, formatCpu, formatDate, formatIDR, formatRam } from '@/lib/format';

import { canRenew, invoiceProgress, type BillingOverview } from '@/lib/billing';
import { panelRequest } from '@/lib/instances';
import { usePolling } from '@/lib/use-polling';

type Capacity = { storageMiB?: number; cpuMilli: number; memoryMiB: number };

export default function BillingPage() {
  const router = useRouter();
  const [free, setFree] = useState<Capacity | null>(null);
  const [runtimeReady, setRuntimeReady] = useState<boolean | null>(null);
  const [availability, setAvailability] = useState<Record<string, boolean | null>>({});
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const orderKeys = useRef<Record<string, string>>({});
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);

  const loadOverview = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await panelRequest<BillingOverview>('/api/billing/overview', { signal });
      if (signal.aborted) return;
      setOverview(data);
      setLoadError('');
    } catch (reason) {
      if (signal.aborted) return;
      const failure = reason as Error & { status?: number };
      if (failure.status === 401) router.replace('/masuk?next=/billing');
      else setLoadError(failure.message);
    }
  }, [router]);
  usePolling(loadOverview, 5000, true, revision);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    panelRequest<{ plans: PlanItem[] }>('/api/plans', { signal })
      .then(data => { if (!signal.aborted) setPlans(data.plans); })
      .catch(() => { if (!signal.aborted) setNotice({ text: 'Gagal memuat daftar paket.', isError: true }); });
    return () => controller.abort();
  }, []);

  const loadAvailability = useCallback(async (signal: AbortSignal) => {
    try {
      const result = await panelRequest<{ free: Capacity | null; runtimeReady: boolean; available: Record<string, boolean | null> }>('/api/billing/availability', { signal });
      if (!signal.aborted) {
        setRuntimeReady(result.runtimeReady === true);
        setAvailability(result.available);
        setFree(result.free);
      }
    } catch {
      if (!signal.aborted) { setAvailability({}); setFree(null); setRuntimeReady(false); }
    }
  }, []);
  usePolling(loadAvailability, 10_000, true, revision);

  async function resumeCheckout(id: string) {
    setBusySlug(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/billing/invoices/${id}/checkout`, { method: 'POST' });
      const data = (await res.json()) as { checkoutUrl?: string; error?: string };
      if (res.ok && data.checkoutUrl) window.location.assign(data.checkoutUrl);
      else setNotice({ text: data.error ?? 'Checkout sementara tidak tersedia.', isError: true });
    } catch {
      setNotice({ text: 'Checkout sementara tidak tersedia.', isError: true });
    } finally {
      setBusySlug(null);
    }
  }

  async function handleOrder(slug: string, subscriptionId?: string, quotedAmountIDR?: number) {
    const key = subscriptionId ? subscriptionId + ':' + slug : slug;
    setBusySlug(key);
    setNotice(null);
    try {
      const idempotencyKey = orderKeys.current[key] ??= crypto.randomUUID();
      const res = await fetch('/api/billing/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: slug, subscriptionId, upgrade: quotedAmountIDR !== undefined, quotedAmountIDR, idempotencyKey }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        type?: string;
        checkoutUrl?: string | null;
        invoice?: { number: string; amountIDR: number };
      };
      if (!res.ok) {
        setNotice({ text: data.error ?? 'Gagal membuat pesanan.', isError: true });
      } else if (data.type === 'trial') {
        setNotice({ text: 'Permintaan trial Play tersimpan. Jika kapasitas tersedia, instance mulai disiapkan otomatis. Cek statusnya di Dashboard.', isError: false });
      } else if (data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      } else {
        setNotice({
          text: `Invoice ${data.invoice?.number ?? ''} berhasil dibuat (${formatIDR(data.invoice?.amountIDR ?? 0)}).`,
          isError: false,
        });
      }
      if (res.ok) delete orderKeys.current[key];
      setRevision(value => value + 1);
    } catch {
      setNotice({ text: 'Tidak dapat terhubung ke server API.', isError: true });
    } finally {
      setBusySlug(null);
    }
  }

  const trialClaimed = Boolean(overview?.user?.trialClaim);
  const invoices = overview?.invoices ?? [];
  const renewable = overview?.subscriptions.filter(sub => canRenew(sub) ||
    (sub.plan.isTrial && sub.status === 'ACTIVE' && sub.managedInstance && !sub.managedInstance.purgedAt)) ?? [];

  return (
    <AppShell userName={overview?.user?.name ?? 'Memuat...'} userEmail={overview?.user?.email ?? ''} operator={overview?.user?.role === 'ADMIN'}>
      <div className="mb-6">
        <h1 className="zc-title">Billing &amp; Paket</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {runtimeReady === false ? 'Layanan WhatsApp belum siap. Pembelian, perpanjangan, upgrade dan trial sementara tidak tersedia.' : overview?.checkoutEnabled
            ? 'Bayar paket bulanan untuk membuat instance otomatis, atau ajukan trial Play.'
            : 'Ajukan trial Play atau buat invoice paket bulanan. Pembayaran online belum aktif.'}
        </p>
      </div>

      {loadError && <p role="alert" className="mb-4 text-sm text-rose-700">{loadError}</p>}
      <BillingNotices overview={overview} />

      {notice && (
        <div
          role="status"
          className={`mb-5 rounded-xl border px-4 py-3 text-sm ${
            notice.isError
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-blue-200 bg-blue-50 text-blue-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {runtimeReady && <p className="zc-muted mb-4 text-sm">Kapasitas dicadangkan hingga 30 menit setelah invoice dibuat. Bayar sebelum jatuh tempo.</p>}
      {renewable.length > 0 && (
        <section id="perpanjangan" className="mb-6 zc-card p-4 sm:p-5">
          <h2 className="font-semibold">Perpanjang atau upgrade</h2>
          <p className="zc-muted mt-1 text-sm">Upgrade berlaku setelah pembayaran diproses. Anda membayar selisih tarif untuk seluruh sisa hari, termasuk perpanjangan. Tanggal berakhir tetap sama. Data dan sesi WhatsApp tetap di bot ini.</p>
          <ul className="mt-2 divide-y divide-slate-100">
            {renewable.map(sub => (
              <li key={sub.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-semibold">{sub.managedInstance?.name ?? sub.label ?? sub.plan.name}</p>
                  <p className="text-xs text-slate-600">{sub.plan.name} · Berakhir {formatDate(sub.expiresAt)} · {formatIDR(sub.plan.priceIDR)}</p>
                </div>
                {canRenew(sub) && <button type="button" disabled={!runtimeReady || busySlug !== null} onClick={() => void handleOrder(sub.plan.slug, sub.id)}
                  className="rounded-xl bg-[#1948c8] px-3 py-2 font-semibold text-white disabled:opacity-50">
                  {busySlug === sub.id + ':' + sub.plan.slug ? 'Memproses…' : 'Perpanjang bot ini'}
                </button>}
                {sub.status === 'ACTIVE' && plans.some(plan => sub.upgradeQuotes?.[plan.slug]) && (
                  <details className="w-full">
                    <summary className="zc-accent cursor-pointer py-1 font-semibold">Upgrade paket</summary>
                    {plans.filter(plan => !plan.isTrial && plan.priceIDR > sub.plan.priceIDR &&
                      plan.cpuMilli >= sub.plan.cpuMilli && plan.memoryMiB >= sub.plan.memoryMiB).map(plan => {
                      const quote = sub.upgradeQuotes?.[plan.slug];
                      if (!quote) return null;
                      const enough = free && free.cpuMilli >= plan.cpuMilli - sub.plan.cpuMilli &&
                        free.memoryMiB >= plan.memoryMiB - sub.plan.memoryMiB &&
                        (free.storageMiB === undefined || free.storageMiB >= (plan.storageMiB ?? 1024) - sub.plan.storageMiB);
                      return <div key={plan.slug} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
                        <div><strong>{plan.name}</strong> · {formatIDR(quote.amountIDR)}
                          <p className="zc-muted text-xs">Sisa {quote.days} hari · Berakhir {formatDate(sub.expiresAt)}</p>
                          <p className="zc-muted text-xs">{formatCpu(plan.cpuMilli)} · {formatRam(plan.memoryMiB)}</p>
                        </div>
                        <button type="button" className="zc-btn" disabled={!enough || busySlug !== null}
                          onClick={() => void handleOrder(plan.slug, sub.id, quote.amountIDR)}>
                          {runtimeReady === false ? 'Belum tersedia' : !free ? 'Memeriksa kapasitas…' : !enough ? 'Kapasitas penuh' : 'Upgrade ke ' + plan.name}
                        </button>
                      </div>;
                    })}
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <h2 className="mb-3 font-semibold">Paket untuk bot baru</h2>
      <section className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map(plan => {
          const stock = availability[plan.slug];
          const disabled = !runtimeReady || stock !== true || (plan.isTrial && trialClaimed) || busySlug !== null;
          return (
            <article
              key={plan.slug}
              className={`flex flex-col rounded-2xl border p-5 ${
                plan.isFeatured
                  ? 'zc-featured-plan border-[#1948c8]'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <h2 className="text-base font-semibold">{plan.name}</h2>
              <p className="mt-1 text-xs text-slate-500">{runtimeReady === false ? 'Layanan belum siap' : stock === true ? 'Kapasitas tersedia saat ini' : stock === false ? 'Kapasitas penuh' : 'Memeriksa kapasitas…'}</p>
              <p className="mt-1 text-xs text-slate-500">{plan.description}</p>
              <p className="mt-3 text-2xl font-bold tracking-tight">
                {formatIDR(plan.priceIDR)}
                <span className="ml-1 text-xs font-medium text-slate-500">
                  / {plan.isTrial ? `${plan.durationDays} hari` : '30 hari'}
                </span>
              </p>
              <ul className="my-4 space-y-1.5 text-xs text-slate-600">
                <li className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[#1948c8]" />{formatCpu(plan.cpuMilli)}</li>
                <li className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[#1948c8]" />{formatRam(plan.memoryMiB)}</li>
                <li className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[#1948c8]" />{plan.maxSessions} sesi WhatsApp</li>
              </ul>
              <button
                type="button"
                disabled={disabled}
                onClick={() => void handleOrder(plan.slug)}
                className={`mt-auto w-full rounded-full px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  plan.isFeatured
                    ? 'bg-[#1948c8] text-white hover:bg-[#1238a1]'
                    : 'border border-slate-200 bg-white text-[#0b1430] hover:bg-slate-50'
                }`}
              >
                {busySlug === plan.slug
                  ? 'Memproses...'
                  : runtimeReady === false ? 'Belum tersedia' : stock === false ? 'Kapasitas penuh' : stock !== true ? 'Memeriksa kapasitas…' : plan.isTrial
                    ? overview?.user.trialClaim?.status === 'REJECTED' ? 'Trial ditolak' : trialClaimed ? 'Sudah diklaim' : 'Mulai Trial Play'
                    : `${overview?.checkoutEnabled ? 'Beli' : 'Buat Invoice'} ${plan.name}`}
              </button>
            </article>
          );
        })}
      </section>

      <section className="zc-card p-4 sm:p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold">Riwayat Invoice</h2>
          <p className="text-xs text-slate-500">
            Lihat status pembayaran dan aktivasi instance.
          </p>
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
                invoices.map(inv => (
                  <tr key={inv.id} className="border-b border-slate-100 last:border-0">
                    <td data-label="Nomor invoice" className="font-mono-code py-3 pr-4 text-xs">{inv.number}</td>
                    <InvoicePlan invoice={inv} />
                    <td data-label="Nominal" className="py-3 pr-4">{formatIDR(inv.amountIDR)}</td>
                    <td data-label="Status" className="py-3 pr-4">
                      <StatusBadge label={inv.status} />
                      {invoiceProgress(inv) && <p className="mt-1 text-xs text-slate-600">{invoiceProgress(inv)}</p>}
                      {inv.subscription?.managedInstance && !inv.subscription.managedInstance.purgedAt && (
                        <Link className="mt-1 block text-xs text-[#1948c8]" href={`/instances/${inv.subscription.managedInstance.id}`}>Lihat instance</Link>
                      )}
                      {overview?.checkoutEnabled && inv.status === 'PENDING' && (
                        <button type="button" disabled={!runtimeReady || busySlug !== null} onClick={() => void resumeCheckout(inv.id)}
                          className="mt-1 block text-xs font-semibold text-[#1948c8] disabled:opacity-50">Bayar invoice</button>
                      )}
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
