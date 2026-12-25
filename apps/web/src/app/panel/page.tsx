'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Link2, Server } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { OperatorReviews, type ReviewQueue } from '@/components/operator-reviews';
import { StatusBadge } from '@/components/status-badge';
import { formatCpu, formatIDR, formatRam } from '@/lib/format';
import { panelRequest, type Instance, type PanelUser } from '@/lib/instances';

interface Overview {
  user: PanelUser;
  customers: number;
  activePlans: number;
  pendingTrials: number;
  pendingInvoices: number;
  refunds: { id: string; amountIDR: number; payment: { invoice: { number: string } } }[];
}

interface Inventory {
  agentOnline: boolean;
  unassigned: { engineId: string; runtime: string; cpuMilli: number; memoryMiB: number }[];
  assigned: Array<Instance & { owner: { name: string; email: string }; desired: string | null }>;
}

export default function OperatorPanel() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Overview>();
  const [inventory, setInventory] = useState<Inventory>();
  const [reviews, setReviews] = useState<ReviewQueue>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [engineId, setEngineId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  const load = useCallback(async () => {
    try {
      const overview = await panelRequest<Overview>('/api/operator/overview');
      setMetrics(overview);
      const [items, queue] = await Promise.all([
        panelRequest<Inventory>('/api/operator/instances'),
        panelRequest<ReviewQueue>('/api/operator/reviews'),
      ]);
      setInventory(items);
      setReviews(queue);
    } catch (reason) {
      const failure = reason as Error & { status?: number };
      if (failure.status === 401) router.replace('/masuk?next=/panel');
      else setError(failure.message);
    }
  }, [router]);

  useEffect(() => { void load(); }, [load]);

  async function decide(resource: 'trial' | 'invoice', id: string, decision: 'approve' | 'reject') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await panelRequest(`/api/operator/reviews/${resource}/${id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
      });
      setNotice(decision === 'approve' ? 'Pengajuan disetujui. Bot akan dibuat otomatis.' : 'Pengajuan ditolak.');
      await load();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  async function assign(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await panelRequest('/api/operator/instances', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId, name, email }),
      });
      setNotice('Instance muncul di panel pelanggan.');
      setEngineId(''); setName(''); setEmail('');
      await load();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <AppShell userName={metrics?.user.name ?? 'zCloud'} userEmail={metrics?.user.email ?? ''} operator={Boolean(metrics)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight">Panel Operator</h1>
          <p className="mt-1 text-sm text-slate-600">Tinjau pengajuan pelanggan dan kelola instance.</p></div>
        {inventory && <StatusBadge label={inventory.agentOnline ? 'Agent terhubung' : 'Agent belum terhubung'} tone={inventory.agentOnline ? 'ok' : 'warn'} />}
      </div>
      {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {metrics ? <>
        <dl className="my-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Akun pelanggan', metrics.customers], ['Paket tersedia', metrics.activePlans],
            ['Permintaan trial', metrics.pendingTrials], ['Invoice menunggu', metrics.pendingInvoices],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {reviews && <OperatorReviews queue={reviews} busy={busy} decide={decide} />}
        {metrics.refunds?.length > 0 && (
          <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold">Pengembalian dana menunggu operator</h2>
            <ul className="mt-3 space-y-1 text-sm">
              {metrics.refunds.map(item => (
                <li key={item.id}>{item.payment.invoice.number} · {formatIDR(item.amountIDR)}</li>
              ))}
            </ul>
          </section>
        )}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(270px,1fr)]">
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="mb-4 flex items-center gap-2"><Server className="h-4 w-4 text-[#1948c8]" /><h2 className="font-semibold">Instance pelanggan</h2></div>
            {inventory?.assigned.length ? <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-600"><tr><th className="pb-2 pr-3">Instance</th><th className="pb-2 pr-3">Pemilik</th><th className="pb-2">Target daya</th></tr></thead>
                <tbody>
                  {inventory.assigned.map(item => <tr key={item.id} className="border-b border-slate-100 last:border-0">
                    <td className="py-3 pr-3"><strong className="block">{item.name}</strong><small className="font-mono-code text-slate-500">{item.engineId}</small></td>
                    <td className="py-3 pr-3"><span className="block">{item.owner.name}</span><small className="break-all text-slate-500">{item.owner.email}</small></td>
                    <td className="py-3"><StatusBadge label={item.desired === 'running' ? 'Berjalan' : item.desired === 'stopped' ? 'Berhenti' : 'Tidak tersedia'} tone={item.desired === 'running' ? 'ok' : 'mute'} /></td>
                  </tr>)}
                </tbody>
              </table>
            </div> : <p className="text-sm text-slate-500">Belum ada instance yang ditautkan ke pelanggan.</p>}
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center gap-2"><Link2 className="h-4 w-4 text-[#1948c8]" /><h2 className="font-semibold">Tautkan instance</h2></div>
            <form onSubmit={assign}>
              <fieldset disabled={busy || !inventory?.unassigned.length} className="space-y-3">
                <label className="grid gap-1 text-sm">Instance node
                  <select className="w-full rounded-xl border border-slate-200 px-3 py-2" required value={engineId} onChange={event => { setEngineId(event.target.value); setName(event.target.value); }}>
                    <option value="">Pilih instance</option>
                    {inventory?.unassigned.map(item => <option key={item.engineId} value={item.engineId}>{item.engineId} · {formatCpu(item.cpuMilli)} · {formatRam(item.memoryMiB)}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-sm">Nama tampilan
                  <input className="rounded-xl border border-slate-200 px-3 py-2" value={name} onChange={event => setName(event.target.value)} required maxLength={80} />
                </label>
                <label className="grid gap-1 text-sm">Email pelanggan
                  <input className="rounded-xl border border-slate-200 px-3 py-2" value={email} onChange={event => setEmail(event.target.value)} placeholder="pelanggan@contoh.com" type="email" required maxLength={254} />
                </label>
                <button className="w-full rounded-xl bg-[#1948c8] px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Menautkan…' : 'Tautkan ke pelanggan'}</button>
              </fieldset>
            </form>
            {!inventory?.unassigned.length && <p className="mt-3 text-xs text-slate-500">Instance baru harus tersedia di node sebelum ditautkan.</p>}
          </section>
        </div>
      </> : !error && <p role="status" className="mt-6 text-slate-500">Memuat data operator…</p>}
    </AppShell>
  );
}
