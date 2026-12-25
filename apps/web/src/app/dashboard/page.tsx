'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/status-badge';
import { formatCpu, formatDate, formatIDR, formatRam } from '@/lib/format';

interface OverviewResponse {
  user: {
    id: string;
    name: string;
    email: string;
    role: 'ADMIN' | 'CUSTOMER';
    trialClaim?: { status: string; expiresAt: string | null } | null;
  };
  subscriptions: Array<{
    id: string;
    label?: string | null;
    status: string;
    expiresAt?: string | null;
    plan: { slug: string; name: string; cpuMilli: number; memoryMiB: number; isTrial: boolean };
  }>;
  invoices: Array<{
    id: string;
    number: string;
    amountIDR: number;
    status: string;
    dueAt: string;
    order?: { plan?: { name: string } };
  }>;
}

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/billing/overview', { credentials: 'same-origin' })
      .then(async res => {
        if (res.status === 401) {
          router.replace('/masuk?next=/dashboard');
          return null;
        }
        const json = (await res.json()) as OverviewResponse & { error?: string };
        if (!res.ok) throw new Error(json.error ?? 'Gagal memuat dashboard.');
        return json;
      })
      .then(result => {
        if (result) setData(result);
      })
      .catch((err: Error) => setError(err.message));
  }, [router]);

  const user = data?.user;
  const subscriptions = data?.subscriptions ?? [];
  const invoices = data?.invoices ?? [];
  const activeSubs = subscriptions.filter(s => s.status === 'ACTIVE').length;
  const pendingInvoices = invoices.filter(i => i.status === 'PENDING');
  const pendingTotal = pendingInvoices.reduce((acc, i) => acc + i.amountIDR, 0);

  return (
    <AppShell userName={user?.name ?? 'Memuat...'} userEmail={user?.email ?? ''} operator={user?.role === 'ADMIN'}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard Customer</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Ringkasan langganan, status trial Play, dan tagihan akun Anda.
          </p>
        </div>
        <Link
          href="/billing"
          className="rounded-full bg-[#1948c8] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1238a1]"
        >
          + Pilih Paket
        </Link>
      </div>

      {error && (
        <div className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <section className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs text-slate-500">Langganan Aktif</span>
          <strong className="mt-1.5 block text-2xl font-semibold tabular-nums">{activeSubs}</strong>
          <small className="text-xs text-slate-500">Langganan yang berjalan</small>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs text-slate-500">Status Trial Play</span>
          <strong className="mt-1.5 block text-2xl font-semibold">
            {user?.trialClaim
              ? ({ PENDING: 'Menunggu persetujuan', APPROVED: 'Menyiapkan bot', REJECTED: 'Ditolak',
                ACTIVE: 'Aktif', EXPIRED: 'Berakhir', CONVERTED: 'Dikonversi' } as Record<string, string>)[user.trialClaim.status] ?? user.trialClaim.status
              : 'Belum diklaim'}
          </strong>
          <small className="text-xs text-slate-500">
            {user?.trialClaim?.expiresAt ? `Berakhir ${formatDate(user.trialClaim.expiresAt)}` : 'Gratis 3 hari (1× per akun)'}
          </small>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs text-slate-500">Invoice Pending</span>
          <strong className="mt-1.5 block text-2xl font-semibold tabular-nums">{pendingInvoices.length}</strong>
          <small className="text-xs text-slate-500">Menunggu pembayaran</small>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs text-slate-500">Total Tagihan Pending</span>
          <strong className="mt-1.5 block text-2xl font-semibold tabular-nums">{formatIDR(pendingTotal)}</strong>
          <small className="text-xs text-slate-500">Dalam rupiah</small>
        </div>
      </section>

      <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Langganan &amp; Instance</h2>
            <p className="text-xs text-slate-500">Detail paket dan proses penyediaan instance.</p>
          </div>
          <Link href="/billing" className="rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-semibold hover:bg-slate-50">
            Kelola Paket
          </Link>
        </div>

        {!data ? (
          <p className="py-4 text-sm text-slate-500">Memuat data langganan...</p>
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
                    <h3 className="text-sm font-semibold">{sub.label ?? sub.plan.name}</h3>
                    <p className="font-mono-code mt-0.5 text-xs text-slate-500">
                      {sub.plan.slug} · {formatCpu(sub.plan.cpuMilli)} · {formatRam(sub.plan.memoryMiB)} · Berakhir {formatDate(sub.expiresAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500">
                      Langganan <StatusBadge label={sub.status} />
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500">
                      Container <StatusBadge label="Belum tersedia" tone="mute" />
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500">
                      WhatsApp <StatusBadge label="Belum tersedia" tone="mute" />
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Invoice Terbaru</h2>
            <p className="text-xs text-slate-500">Riwayat tagihan dari PostgreSQL.</p>
          </div>
          <Link href="/billing" className="rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-semibold hover:bg-slate-50">
            Lihat semua
          </Link>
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
                invoices.slice(0, 5).map(inv => (
                  <tr key={inv.id} className="border-b border-slate-100 last:border-0">
                    <td className="font-mono-code py-3 pr-4 text-xs">{inv.number}</td>
                    <td className="py-3 pr-4">{inv.order?.plan?.name ?? 'Paket'}</td>
                    <td className="py-3 pr-4">{formatIDR(inv.amountIDR)}</td>
                    <td className="py-3 pr-4"><StatusBadge label={inv.status} /></td>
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
