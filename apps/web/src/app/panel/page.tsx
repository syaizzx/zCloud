'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/app-shell';

interface OperatorOverview {
  user: { name: string; email: string };
  customers: number;
  activePlans: number;
  pendingTrials: number;
  pendingInvoices: number;
}

export default function OperatorPanel() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<OperatorOverview>();
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/operator/overview', { cache: 'no-store' })
      .then(async response => {
        if (response.status === 401) return router.replace('/masuk?next=/panel');
        if (!response.ok) throw new Error(response.status === 403 ? 'Akses operator diperlukan.' : 'Gagal memuat panel.');
        setMetrics(await response.json() as OperatorOverview);
      })
      .catch((reason: Error) => setError(reason.message));
  }, [router]);

  return (
    <AppShell userName={metrics?.user.name ?? 'zCloud'} userEmail={metrics?.user.email ?? ''} operator={Boolean(metrics)}>
      <h1 className="text-2xl font-semibold tracking-tight">Panel Operator</h1>
      <p className="mt-1 text-sm text-slate-600">Ringkasan akun, katalog, trial, dan invoice.</p>
      {error ? <p role="alert" className="mt-6 rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p>
        : metrics ? <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Akun pelanggan', metrics.customers],
            ['Paket tersedia', metrics.activePlans],
            ['Permintaan trial', metrics.pendingTrials],
            ['Invoice menunggu', metrics.pendingInvoices],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd className="mt-1 text-2xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl> : <p role="status" className="mt-6 text-slate-500">Memuat data operator…</p>}
    </AppShell>
  );
}
