'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, MessageCircle, Play, RefreshCw, RotateCcw, Square, Terminal } from 'lucide-react';
import { toDataURL } from 'qrcode';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/status-badge';
import { formatCpu, formatRam } from '@/lib/format';
import { panelRequest, type InstanceDetails, type Pairing } from '@/lib/instances';

const labelState: Record<string, string> = {
  running: 'Berjalan', exited: 'Berhenti', created: 'Belum berjalan', restarting: 'Memulai ulang',
  missing: 'Container belum tersedia', connected: 'Terhubung', unpaired: 'Belum tertaut',
  pairing: 'Menunggu pairing', disconnected: 'Terputus', pairing_failed: 'Pairing gagal',
  pairing_expired: 'Pairing kedaluwarsa', logged_out: 'Sesi keluar',
};
const pill = 'rounded-xl px-3.5 py-2 text-sm font-semibold disabled:opacity-40';
const outline = `${pill} border border-slate-200 bg-white hover:bg-slate-50`;

function Resource({ title, value, limit, percentage }: { title: string; value?: string; limit: string; percentage?: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">{title}</p>
      <strong className="mt-1 block text-lg tabular-nums">{value ?? '—'}</strong>
      <p className="mt-1 text-xs text-slate-500">Alokasi {limit}</p>
      <progress className="mt-3 block h-1.5 w-full accent-[#1948c8]" aria-label={title} max={100} value={percentage ?? 0} />
    </div>
  );
}

export default function InstancePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const url = `/api/instances/${encodeURIComponent(id)}`;
  const [data, setData] = useState<InstanceDetails>();
  const [tab, setTab] = useState<'console' | 'whatsapp'>('console');
  const [logs, setLogs] = useState('');
  const [logError, setLogError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState('');
  const [method, setMethod] = useState<'qr' | 'code'>('qr');
  const [phone, setPhone] = useState('');
  const [pairing, setPairing] = useState<Pairing>();
  const [qrImage, setQrImage] = useState('');
  const [pairingExpiry, setPairingExpiry] = useState(0);

  const refresh = useCallback(async () => {
    try {
      setData(await panelRequest<InstanceDetails>(url));
    } catch (reason) {
      const failure = reason as Error & { status?: number };
      if (failure.status === 401) router.replace('/masuk?next=/instances');
      else setError(failure.message);
    }
  }, [router, url]);

  useEffect(() => {
    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    async function poll() {
      await refresh();
      if (active) timeout = setTimeout(poll, 7000);
    }
    void poll();
    return () => { active = false; clearTimeout(timeout); };
  }, [refresh]);

  const refreshLogs = useCallback(async () => {
    try {
      setLogs((await panelRequest<{ logs: string }>(`${url}/logs`)).logs);
      setLogError('');
    } catch (reason) { setLogError((reason as Error).message); }
  }, [url]);
  const ready = Boolean(data?.observed);
  const running = data?.observed?.status === 'running';

  useEffect(() => {
    if (tab !== 'console' || !ready) return;
    void refreshLogs();
    const timer = setInterval(refreshLogs, 9500);
    return () => clearInterval(timer);
  }, [tab, ready, refreshLogs]);

  const refreshPair = useCallback(async () => {
    const status = await panelRequest<Pairing>(`${url}/pairing`);
    setPairing(status);
    setPairingExpiry(status.expiresAt ?? 0);
    setQrImage(status.qr ? await toDataURL(status.qr, { width: 240, margin: 3 }) : '');
  }, [url]);

  useEffect(() => {
    if (tab !== 'whatsapp' || !running) {
      setPairing(undefined);
      setQrImage('');
      return;
    }
    const poll = () => void refreshPair().catch(() => { setPairing(undefined); setQrImage(''); });
    poll();
    const timer = setInterval(poll, 3000);
    return () => clearInterval(timer);
  }, [tab, running, refreshPair]);

  useEffect(() => {
    if (!pairingExpiry) return;
    const timer = setTimeout(() => {
      setQrImage('');
      setPairing(current => current ? { ...current, qr: undefined, code: undefined } : undefined);
    }, Math.max(0, pairingExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [pairingExpiry]);

  async function run(next: string, opts?: { method: string; phone?: string }) {
    setAction(next);
    setNotice('');
    setError('');
    try {
      await panelRequest(`${url}/actions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: next, ...opts }),
      });
      setNotice(next === 'pair' ? 'Permintaan pairing dikirim.' : 'Perintah selesai.');
      await refresh();
      if (next === 'pair' || next === 'cancel-pairing') await refreshPair();
    } catch (reason) { setError((reason as Error).message); }
    finally { setAction(''); }
  }

  function startPair(event: FormEvent) {
    event.preventDefault();
    void run('pair', { method, phone: method === 'code' ? phone : undefined });
  }

  const cpu = data?.observed?.configured_cpu_milli;
  const memory = data?.observed?.configured_memory_mib;
  const cpuUsed = parseFloat(data?.usage?.CPUPerc ?? '') || 0;
  const memUsed = parseFloat(data?.usage?.MemPerc ?? '') || 0;
  const whatsapp = pairing?.state ?? data?.whatsapp?.state;

  return (
    <AppShell userName={data?.user.name ?? 'zCloud'} userEmail={data?.user.email ?? ''} operator={data?.user.role === 'ADMIN'}>
      <Link href="/instances" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-[#1948c8]"><ArrowLeft className="h-4 w-4" /> Instance Saya</Link>
      {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {!data ? (!error && <p role="status">Memuat instance…</p>) : <>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{data.instance.name}</h1>
            <p className="mt-1 font-mono-code text-xs text-slate-500">{data.instance.engineId}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={`${pill} flex items-center gap-1.5 bg-[#1948c8] text-white hover:bg-blue-800`} disabled={Boolean(action) || !ready || running || data.observed?.status === 'restarting'} onClick={() => void run('start')}><Play className="h-4 w-4" /> Start</button>
            <button className={`${outline} flex items-center gap-1.5`} disabled={Boolean(action) || !running} onClick={() => void run('stop')}><Square className="h-4 w-4" /> Stop</button>
            <button className={`${outline} flex items-center gap-1.5`} disabled={Boolean(action) || !running} onClick={() => void run('restart')}><RotateCcw className="h-4 w-4" /> Restart</button>
          </div>
        </div>
        {notice && <p role="status" className="mt-4 rounded-xl bg-blue-50 p-3 text-sm text-blue-800">{notice}</p>}
        {!ready && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Agent belum bisa membaca instance ini.</p>}
        <div className="my-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-sm text-slate-600">Status runtime</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge label={data.observed ? labelState[data.observed.status] ?? data.observed.status : 'Tidak tersedia'} tone={running ? 'ok' : 'mute'} />
              {data.instance.runtime === 'whatsapp' && <span className="text-slate-500">WhatsApp {whatsapp ? labelState[whatsapp] ?? whatsapp : '—'}</span>}
            </div>
          </div>
          <Resource title="CPU" value={data.usage?.CPUPerc} limit={cpu ? formatCpu(cpu) : '—'} percentage={cpu ? Math.min(100, cpuUsed * 1000 / cpu) : 0} />
          <Resource title="RAM" value={data.usage?.MemUsage} limit={memory ? formatRam(memory) : '—'} percentage={Math.min(100, memUsed)} />
        </div>
        <div className="flex gap-2 border-b border-slate-200" aria-label="Pengelolaan instance">
          <button aria-pressed={tab === 'console'} className={`${pill} flex items-center gap-2 ${tab === 'console' ? 'bg-blue-50 text-[#1948c8]' : 'text-slate-600'}`} onClick={() => setTab('console')}><Terminal className="h-4 w-4" /> Konsol</button>
          {data.instance.runtime === 'whatsapp' && <button aria-pressed={tab === 'whatsapp'} className={`${pill} flex items-center gap-2 ${tab === 'whatsapp' ? 'bg-blue-50 text-[#1948c8]' : 'text-slate-600'}`} onClick={() => setTab('whatsapp')}><MessageCircle className="h-4 w-4" /> WhatsApp</button>}
        </div>
        {tab === 'console' ? <section className="mt-4 overflow-hidden rounded-2xl border border-[#233153] bg-[#071126] text-slate-100">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#233153] px-5 py-3">
            <div><h2 className="text-sm font-semibold">Log runtime</h2><p className="text-xs text-slate-400">100 baris terbaru · hanya baca</p></div>
            <button className={`${pill} flex items-center gap-2 bg-[#142446] text-slate-200`} onClick={() => void refreshLogs()} disabled={!ready}><RefreshCw className="h-4 w-4" /> Muat ulang</button>
          </header>
          <pre className="min-h-52 max-h-[26rem] overflow-auto whitespace-pre-wrap break-all p-5 font-mono-code text-xs leading-6 text-[#a7c8f6]">{logError || logs || 'Belum ada log runtime.'}</pre>
        </section> : <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Tautkan WhatsApp</h2>
          <p className="mt-1 text-sm text-slate-600">Status {whatsapp ? labelState[whatsapp] ?? whatsapp : 'belum tersedia'}.</p>
          {pairing?.pairingFailure && <p className="mt-2 text-xs text-rose-700">{pairing.pairingFailure.reason}{pairing.pairingFailure.statusCode ? ` (${pairing.pairingFailure.statusCode})` : ''}</p>}
          {running && whatsapp !== 'connected' && <>
            {pairing?.state !== 'pairing' ? <form onSubmit={startPair} className="mt-4 flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm">Metode
                <select className="rounded-xl border border-slate-200 px-3 py-2" value={method} onChange={e => setMethod(e.target.value as 'qr' | 'code')}>
                  <option value="qr">Pindai QR</option><option value="code">Kode pairing</option>
                </select>
              </label>
              {method === 'code' && <label className="grid gap-1 text-sm">Nomor WhatsApp
                <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" placeholder="+628123456789" required />
              </label>}
              <button className={`${pill} bg-[#1948c8] text-white`} disabled={Boolean(action)}>Mulai pairing</button>
            </form> : <div className="mt-4 space-y-3">
              {qrImage && <img src={qrImage} alt="QR pairing WhatsApp" width={240} height={240} className="rounded-xl border border-slate-200" />}
              {pairing.code && <output className="inline-block rounded-xl bg-blue-50 px-4 py-2 font-mono-code text-xl tracking-[.2em] text-blue-900">{pairing.code}</output>}
              <p className="text-sm text-slate-600">{qrImage ? 'Pindai lewat menu Perangkat tertaut di WhatsApp.' : pairing.code ? 'Masukkan kode terbaru melalui menu Perangkat tertaut.' : 'Menunggu respons WhatsApp…'}</p>
              <button type="button" className={outline} disabled={Boolean(action)} onClick={() => void run('cancel-pairing')}>Batalkan pairing</button>
            </div>}
          </>}
        </section>}
      </>}
    </AppShell>
  );
}
