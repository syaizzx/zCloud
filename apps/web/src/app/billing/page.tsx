'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/status-badge';
import { type PlanItem, formatCpu, formatDate, formatIDR, formatRam } from '@/lib/format';

interface OverviewResponse {
  user: {
    id: string;
    name: string;
    email: string;
    role: 'ADMIN' | 'CUSTOMER';
    trialClaim?: { status: string; expiresAt: string | null } | null;
  };
  checkoutEnabled: boolean;
  invoices: Array<{
    id: string;
    number: string;
    amountIDR: number;
    status: string;
    dueAt: string;
    subscriptionId?: string | null;
    order?: { status: string; plan?: { name: string } };
  }>;
}

export default function BillingPage() {
  const router = useRouter();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const orderKeys = useRef<Record<string, string>>({});
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);

  const loadData = useCallback(async () => {
    const [plansRes, overviewRes] = await Promise.all([
      fetch('/api/plans', { credentials: 'same-origin' }),
      fetch('/api/billing/overview', { credentials: 'same-origin' }),
    ]);
    if (overviewRes.status === 401) {
      router.replace('/masuk?next=/billing');
      return;
    }
    const plansJson = (await plansRes.json().catch(() => ({ plans: [] }))) as { plans: PlanItem[] };
    const overviewJson = (await overviewRes.json().catch(() => ({}))) as OverviewResponse & { error?: string };
    if (!overviewRes.ok) {
      setNotice({ text: overviewJson.error ?? 'Gagal memuat data billing.', isError: true });
      return;
    }
    setPlans(plansJson.plans ?? []);
    setOverview(overviewJson);
  }, [router]);

  useEffect(() => {
    void loadData().catch(() => setNotice({ text: 'Layanan billing sementara tidak tersedia.', isError: true }));
  }, [loadData]);

  useEffect(() => {
    const timer = setInterval(() => void loadData().catch(() => {}), 15_000);
    return () => clearInterval(timer);
  }, [loadData]);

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

  async function handleOrder(slug: string) {
    setBusySlug(slug);
    setNotice(null);
    try {
      const idempotencyKey = orderKeys.current[slug] ??= crypto.randomUUID();
      const res = await fetch('/api/billing/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: slug, idempotencyKey }),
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
        setNotice({ text: 'Permintaan trial Play tersimpan. Cek statusnya di Dashboard.', isError: false });
      } else if (data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      } else {
        setNotice({
          text: `Invoice ${data.invoice?.number ?? ''} berhasil dibuat (${formatIDR(data.invoice?.amountIDR ?? 0)}).`,
          isError: false,
        });
      }
      if (res.ok) delete orderKeys.current[slug];
      await loadData();
    } catch {
      setNotice({ text: 'Tidak dapat terhubung ke server API.', isError: true });
    } finally {
      setBusySlug(null);
    }
  }

  const trialClaimed = Boolean(overview?.user?.trialClaim);
  const invoices = overview?.invoices ?? [];

  return (
    <AppShell userName={overview?.user?.name ?? 'Memuat...'} userEmail={overview?.user?.email ?? ''} operator={overview?.user?.role === 'ADMIN'}>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Billing &amp; Paket</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {overview?.checkoutEnabled
            ? 'Bayar paket bulanan untuk membuat instance otomatis, atau ajukan trial Play.'
            : 'Ajukan trial Play atau buat invoice paket bulanan. Pembayaran online belum aktif.'}
        </p>
      </div>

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

      <section className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map(plan => {
          const disabled = (plan.isTrial && trialClaimed) || busySlug !== null;
          return (
            <article
              key={plan.slug}
              className={`flex flex-col rounded-2xl border p-5 ${
                plan.isFeatured
                  ? 'border-[#1948c8] bg-gradient-to-br from-blue-50 to-white'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <h2 className="text-base font-semibold">{plan.name}</h2>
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
                  : plan.isTrial
                    ? overview?.user.trialClaim?.status === 'REJECTED' ? 'Trial ditolak' : trialClaimed ? 'Sudah diklaim' : 'Ajukan Trial Play'
                    : `${overview?.checkoutEnabled ? 'Beli' : 'Buat Invoice'} ${plan.name}`}
              </button>
            </article>
          );
        })}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold">Riwayat Invoice</h2>
          <p className="text-xs text-slate-500">
            Lihat status pembayaran dan aktivasi instance.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">No. Invoice</th>
                <th className="py-2.5 pr-4 font-semibold">Paket</th>
                <th className="py-2.5 pr-4 font-semibold">Nominal</th>
                <th className="py-2.5 pr-4 font-semibold">Status</th>
                <th className="py-2.5 font-semibold">Jatuh Tempo</th>
              </tr>
            </thead>
            <tbody>
              {invoices.length === 0 ? (
                <tr><td colSpan={5} className="py-4 text-slate-500">Belum ada invoice.</td></tr>
              ) : (
                invoices.map(inv => (
                  <tr key={inv.id} className="border-b border-slate-100 last:border-0">
                    <td className="font-mono-code py-3 pr-4 text-xs">{inv.number}</td>
                    <td className="py-3 pr-4">{inv.order?.plan?.name ?? 'Paket'}</td>
                    <td className="py-3 pr-4">{formatIDR(inv.amountIDR)}</td>
                    <td className="py-3 pr-4">
                      <StatusBadge label={inv.status} />
                      {inv.order?.status === 'REFUND_PENDING' && (
                        <p className="mt-1 text-xs text-slate-600">Pengembalian dana menunggu operator.</p>
                      )}
                      {inv.status === 'PAID' && inv.order?.status === 'PAID' && !inv.subscriptionId && (
                        <p className="mt-1 text-xs text-slate-600">Instance sedang disiapkan.</p>
                      )}
                      {inv.subscriptionId && <a className="mt-1 block text-xs text-[#1948c8]" href="/instances">Lihat instance</a>}
                      {overview?.checkoutEnabled && inv.status === 'PENDING' && (
                        <button type="button" disabled={busySlug !== null} onClick={() => void resumeCheckout(inv.id)}
                          className="mt-1 block text-xs font-semibold text-[#1948c8] disabled:opacity-50">Bayar invoice</button>
                      )}
                    </td>
                    <td className="py-3">{formatDate(inv.dueAt)}</td>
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
