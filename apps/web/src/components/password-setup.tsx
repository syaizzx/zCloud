'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { panelRequest } from '@/lib/instances';

export function PasswordSetup({ verification = false }: { verification?: boolean }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    const supplied = window.location.hash.slice(1);
    if (supplied) {
      setToken(supplied);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = fields.get('password');
    if (password !== fields.get('confirmation')) {
      setMessage('Kedua kata sandi harus sama.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await panelRequest(verification ? '/api/auth/verify-email' : '/api/auth/reset-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      setDone(true);
      setToken('');
    } catch (reason) {
      setMessage((reason as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <main className="zc-auth">
      <aside className="zc-auth-wave">
        <Link href="/" className="zc-brand"><span>z</span><strong>zCloud</strong></Link>
        <p className="text-4xl font-extrabold tracking-tight sm:text-6xl">{verification ? 'Verifikasi email.' : <>Reset <em className="editorial text-blue-100">kata sandi.</em></>}</p>
      </aside>
      <section className="zc-auth-form w-full max-w-lg justify-self-center">
        <h1 className="text-2xl font-semibold">{verification ? 'Verifikasi email' : 'Atur ulang kata sandi'}</h1>
        {done ? <p className="mt-3 text-sm text-slate-600">{verification ? 'Email terverifikasi. Masuk dengan kata sandi baru.' : 'Kata sandi sudah diubah. Masuk kembali untuk melanjutkan.'}</p>
          : !token ? <p className="mt-3 text-sm text-slate-600">{verification ? 'Buka tautan verifikasi melalui email atau minta bantuan operator.' : 'Minta tautan reset sekali pakai dari operator zCloud.'}</p>
          : <form className="mt-4 space-y-4" onSubmit={submit}>
            <label className="grid gap-1 text-sm">Kata sandi baru (minimal 12 karakter)
              <input required name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128}
                className="rounded-xl border border-slate-300 px-3 py-2" />
            </label>
            <label className="grid gap-1 text-sm">Ulangi kata sandi
              <input required name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={128}
                className="rounded-xl border border-slate-300 px-3 py-2" />
            </label>
            <button type="submit" disabled={busy} className="rounded-full bg-[#1948c8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? 'Menyimpan…' : 'Simpan kata sandi'}
            </button>
          </form>}
        {message && <p role="alert" className="mt-3 text-sm text-rose-800">{message}</p>}
        <Link href="/masuk" className="mt-5 inline-block text-sm font-semibold text-[#1948c8]">Kembali ke login</Link>
      </section>
    </main>
  );
}
