'use client';

import { useState, type FormEvent } from 'react';
import { panelRequest } from '@/lib/instances';

export function BillingReview({ id, kind }: { id: string; kind: 'invoice' | 'trial' | 'refund' }) {
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const complete = action === 'complete-refund';
  const queue = action === 'queue-refund';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      await panelRequest('/api/operator/auth/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, reviewId: id }),
      });
      setDone(true);
    } catch (reason) { setError((reason as Error).message); }
    finally { form.reset(); setBusy(false); }
  }

  if (done) return <p role="status" className="zc-accent text-sm">{complete ? 'Refund tercatat.' : queue ? 'Masuk antrean refund.' : 'Aktivasi dijadwalkan ulang.'}</p>;
  if (!action) return <div className="mt-2 flex flex-wrap gap-2">
    {kind === 'refund' ? <button type="button" className="zc-btn" onClick={() => setAction('complete-refund')}>Catat refund selesai</button>
      : <button type="button" className="zc-btn" onClick={() => setAction('retry-' + kind)}>Coba aktivasi lagi</button>}
    {kind === 'invoice' && <button type="button" className="zc-btn" onClick={() => setAction('queue-refund')}>Ajukan refund</button>}
  </div>;
  const input = 'min-w-0 rounded-lg border border-slate-300 px-3 py-2';
  return <form onSubmit={submit} className="mt-3 grid w-full max-w-md gap-3 text-sm">
    <p>{complete ? 'Pastikan dana sudah dikembalikan melalui penyedia pembayaran. Form ini hanya mencatat hasilnya.'
      : queue ? 'Periksa node terlebih dahulu. Pastikan layanan belum diberikan dan tidak ada alokasi tersisa untuk pesanan ini. Refund perlu diproses terpisah.'
      : 'Pastikan penyebab kegagalan sudah diperbaiki. Sistem akan mencoba kembali hingga 10 kali.'}</p>
    {complete && <label className="grid gap-1">Referensi pengembalian dana<input className={input} name="reference" required minLength={4} maxLength={100} /></label>}
    <label className="grid gap-1">Kata sandi operator<input className={input} name="password" type="password" autoComplete="current-password" required /></label>
    <label className="grid gap-1">Kode authenticator terbaru<input className={input} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>
    {error && <p role="alert" className="zc-pass-error">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="zc-btn zc-btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : complete ? 'Dana sudah dikembalikan' : queue ? 'Masukkan ke antrean refund' : 'Coba lagi'}</button>
      <button className="zc-btn" type="button" disabled={busy} onClick={() => { setAction(''); setError(''); }}>Batal</button>
    </div>
  </form>;
}
