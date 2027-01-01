'use client';

import { useCallback, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Activity, ArrowUpRight, Link2, Server, ShieldCheck } from 'lucide-react';
import { ResourceCharts, type ResourceSample } from '@/components/resource-charts';
import { RevenueChart, type RevenuePoint } from '@/components/revenue-chart';
import { AppShell } from '@/components/app-shell';
import { BillingReview } from '@/components/billing-review';
import { OperatorReviews, type ReviewQueue } from '@/components/operator-reviews';
import { StatusBadge } from '@/components/status-badge';
import { formatCpu, formatIDR, formatRam } from '@/lib/format';
import { panelRequest, type Instance, type PanelUser } from '@/lib/instances';
import { usePolling } from '@/lib/use-polling';

interface Overview {
  user: PanelUser;
  customers: number;
  activePlans: number;
  pendingTrials: number;
  pendingInvoices: number;
  refunds: { id: string; amountIDR: number; reason: string; payment: { provider: string; invoice: { number: string; user: { email: string } } } }[];
}

interface Inventory {
  mode: string;
  runtimeReady: boolean;
  agentOnline: boolean;
  node?: {
    name: string; cpuMilli: number; memoryMiB: number; allocatedCpuMilli: number; allocatedMemoryMiB: number; instances: number;
    disk?: { budget: number; allocated: number; legacy: number };
    host?: { cpuMilli: number; memoryMiB: number } | null;
  } | null;
  unassigned: { engineId: string; runtime: string; cpuMilli: number; memoryMiB: number }[];
  assigned: Array<Instance & { owner: { name: string; email: string }; desired: string | null }>;
}

export default function OperatorPanel() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Overview>();
  const [history, setHistory] = useState<{ usage: ResourceSample[]; revenue: RevenuePoint[] }>();
  const [historyError, setHistoryError] = useState('');
  const [inventory, setInventory] = useState<Inventory>();
  const [reviews, setReviews] = useState<ReviewQueue>();
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [engineId, setEngineId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const [overview, items, queue] = await Promise.all([
        panelRequest<Overview>('/api/operator/overview', { signal }),
        panelRequest<Inventory>('/api/operator/instances', { signal }),
        panelRequest<ReviewQueue>('/api/operator/reviews', { signal }),
      ]);
      if (signal.aborted) return;
      setMetrics(overview);
      setInventory(items);
      setReviews(queue);
      setLoadError('');
    } catch (reason) {
      if (signal.aborted) return;
      const failure = reason as Error & { status?: number };
      if (failure.status === 401 || failure.status === 403) {
        setMetrics(undefined); setInventory(undefined); setReviews(undefined); setHistory(undefined);
      }
      if (failure.status === 401) router.replace('/masuk?next=/panel');
      else setLoadError(failure.message);
    }
  }, [router]);
  usePolling(load, 8000, !busy);

  const loadMetrics = useCallback(async (signal: AbortSignal) => {
    try {
      const result = await panelRequest<{ usage: ResourceSample[]; revenue: RevenuePoint[] }>('/api/operator/metrics', { signal });
      if (!signal.aborted) { setHistory(result); setHistoryError(''); }
    } catch (reason) {
      if (!signal.aborted) setHistoryError((reason as Error).message);
    }
  }, []);
  usePolling(loadMetrics, 30_000, Boolean(metrics));

  async function decide(resource: 'trial' | 'invoice', id: string, decision: 'approve' | 'reject', proof?: { password: string; code: string }) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await panelRequest(`/api/operator/reviews/${resource}/${id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, ...proof }),
      });
      setNotice(decision === 'approve' ? 'Pengajuan disetujui. Bot akan dibuat otomatis.' : 'Pengajuan ditolak.');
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
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <AppShell userName={metrics?.user.name ?? 'zCloud'} userEmail={metrics?.user.email ?? ''} operator={Boolean(metrics)}>
      <header className="zc-card zc-intro flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="zc-accent mb-2 flex items-center gap-1.5 text-sm font-bold"><Activity size={16} /> Infrastruktur</p>
          <h1 className="zc-title">Panel Admin</h1>
          <p className="zc-muted mt-2 text-sm">Pantau kapasitas VPS, pengajuan, dan instance pelanggan.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {inventory && <StatusBadge label={inventory.mode === 'demo' ? 'Demo lokal' : inventory.mode === 'panel' ? 'Mode panel' : inventory.node ? 'Agent terhubung' : inventory.agentOnline ? 'Kapasitas Docker tidak tersedia' : 'Agent belum terhubung'} tone={inventory.node ? 'ok' : 'warn'} />}
          {metrics && <Link href="/panel/akses" className="zc-btn"><ShieldCheck size={16} /> Pengguna &amp; Akses <ArrowUpRight size={14} /></Link>}
        </div>
      </header>
      {inventory && !inventory.runtimeReady && (
        <p role="status" className="zc-muted mt-4 text-sm">Layanan WhatsApp belum siap. Pembelian dan trial dinonaktifkan.</p>
      )}
      {(error || loadError) && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error || loadError}</p>}
      {notice && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {metrics ? <>
        <dl className="my-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
          {[
            ['Akun pelanggan', metrics.customers], ['Paket tersedia', metrics.activePlans],
            ['Permintaan trial', metrics.pendingTrials], ['Invoice menunggu', metrics.pendingInvoices],
          ].map(([label, value]) => (
            <div key={label} className="zc-card p-3.5 sm:p-4">
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {inventory && <section className="zc-card mb-5 p-5">
          <h2 className="flex items-center gap-2 font-extrabold"><Server size={18} className="zc-accent" /> Kapasitas node</h2>
          {inventory.node ? <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <h3 className="font-bold">{inventory.node.name}</h3>
              <p className="zc-muted mt-1 text-sm">{inventory.node.instances} instance dialokasikan</p>
              {inventory.node.disk?.legacy ? <p className="mt-1 text-xs font-medium">{inventory.node.disk.legacy} volume lama belum memiliki kuota disk.</p> : null}
              {inventory.node.host && <p className="zc-muted mt-1 text-xs">Host Docker · {formatCpu(inventory.node.host.cpuMilli)} · {formatRam(inventory.node.host.memoryMiB)}</p>}
            </div>
            {[
              { label: 'CPU', used: inventory.node.allocatedCpuMilli, total: inventory.node.cpuMilli, format: formatCpu },
              { label: 'RAM', used: inventory.node.allocatedMemoryMiB, total: inventory.node.memoryMiB, format: formatRam },
              ...(inventory.node.disk ? [{ label: 'disk', used: inventory.node.disk.allocated, total: inventory.node.disk.budget,
                format: (mib: number) => formatRam(mib).replace(' RAM', '') }] : []),
            ].map(({ label, used, total, format }) => <div key={label}>
              <p className="flex flex-wrap justify-between gap-2 text-sm"><strong>Alokasi {label}</strong><span className="zc-muted">{format(used)} / {format(total)}</span></p>
              <progress className="mt-2 block h-2 w-full accent-[#245ce3]" aria-label={`Alokasi ${label}`} value={used} max={Math.max(1, total)} />
            </div>)}
          </div> : <p className="zc-muted mt-3 text-sm">Kapasitas node belum tersedia.</p>}
        </section>}
        <div className="mb-6 grid gap-5">
          <ResourceCharts title="Pemakaian bot di node" usage={history?.usage} error={historyError}
            cpuLimit={inventory?.node?.cpuMilli} memoryLimit={inventory?.node?.memoryMiB} />
          {history && <RevenueChart revenue={history.revenue} />}
        </div>
        {reviews && <OperatorReviews queue={reviews} busy={busy} decide={decide} />}
        {metrics.refunds?.length > 0 && (
          <section className="mb-4 zc-card p-4 sm:p-5">
            <h2 className="font-semibold">Pengembalian dana menunggu operator</h2>
            <ul className="mt-3 space-y-1 text-sm">
              {metrics.refunds.map(item => (
                <li key={item.id} className="break-words border-t border-slate-200 py-3">
                  <strong>{item.payment.invoice.number} · {formatIDR(item.amountIDR)}</strong>
                  <p className="zc-muted">{item.payment.invoice.user.email} · {item.payment.provider}</p>
                  <p>{item.reason}</p>
                  <BillingReview id={item.id} kind="refund" />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="space-y-4">
          <section className="zc-card p-4 sm:p-5">
            <div className="mb-4 flex items-center gap-2"><Server className="h-4 w-4 text-[#1948c8]" /><h2 className="font-semibold">Instance pelanggan</h2></div>
            {inventory?.assigned.length ? <div className="overflow-x-auto">
              <table className="zc-responsive-table w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-600"><tr><th className="pb-2 pr-3">Instance</th><th className="pb-2 pr-3">Pemilik</th><th className="pb-2">Target daya</th></tr></thead>
                <tbody>
                  {inventory.assigned.map(item => <tr key={item.id} className="border-b border-slate-100 last:border-0">
                    <td data-label="Instance" className="py-3 pr-3 [overflow-wrap:anywhere]"><strong className="block">{item.name}</strong><small className="font-mono-code text-slate-500">{item.engineId}</small></td>
                    <td data-label="Pemilik" className="py-3 pr-3 [overflow-wrap:anywhere]"><span className="block">{item.owner.name}</span><small className="break-all text-slate-500">{item.owner.email}</small></td>
                    <td data-label="Target daya" className="py-3"><StatusBadge label={item.desired === 'running' ? 'Berjalan' : item.desired === 'stopped' ? 'Berhenti' : 'Tidak tersedia'} tone={item.desired === 'running' ? 'ok' : 'mute'} /></td>
                  </tr>)}
                </tbody>
              </table>
            </div> : <p className="text-sm text-slate-500">Bot muncul otomatis setelah trial disetujui atau pembayaran dikonfirmasi.</p>}
          </section>
          {!!inventory?.unassigned.length && <details className="zc-card p-4 sm:p-5">
            <summary className="cursor-pointer text-sm font-semibold"><Link2 className="mr-2 inline h-4 w-4 text-[#1948c8]" />Tautkan instance lama</summary>
            <p className="my-3 text-sm text-slate-500">Khusus instance dari CLI. Instance WhatsApp harus berjalan dan belum memiliki sesi.</p>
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
          </details>}
        </div>
      </> : !(error || loadError) && <p role="status" className="mt-6 text-slate-500">Memuat data operator…</p>}
    </AppShell>
  );
}
