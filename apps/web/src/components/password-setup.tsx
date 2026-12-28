'use client';

import Link from 'next/link';
import { PasswordFields, passwordProblem } from './password-fields';
import { useEffect, useState, type FormEvent } from 'react';
import { panelRequest } from '@/lib/instances';

export function PasswordSetup() {
  const [min, setMin] = useState(8);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);
  const [email, setEmail] = useState('');
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    const supplied = window.location.hash.slice(1);
    if (supplied) {
      if (new URLSearchParams(window.location.search).get('operator') === '1') setMin(12);
      setToken(supplied);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password'));
    const issue = passwordProblem(password, String(fields.get('confirmation')), min);
    if (issue) {
      setMessage(issue);
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await panelRequest('/api/auth/reset-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      setDone(true);
      setToken('');
    } catch (reason) {
      setMessage((reason as Error).message);
    } finally { setBusy(false); }
  }

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await panelRequest('/api/auth/forgot-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      setRequested(true);
    } catch (reason) {
      setMessage((reason as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <main className="zc-auth">
      <aside className="zc-auth-wave">
        <Link href="/" className="zc-brand"><span>z</span><strong>zCloud</strong></Link>
        <Link href="/" className="text-sm">Beranda</Link>
      </aside>
      <section className="zc-auth-form w-full max-w-lg justify-self-center">
        <h1 className="text-2xl font-semibold">Atur ulang kata sandi</h1>
        {done ? <p className="mt-3 text-sm text-slate-600">Kata sandi sudah diubah. Masuk kembali untuk melanjutkan.</p>
          : !token ? requested ? <p role="status" className="mt-3 text-sm text-slate-600">Jika akun pelanggan dapat menggunakan alamat tersebut, instruksi reset akan dikirim melalui email.</p>
            : <form className="mt-4 space-y-4" onSubmit={requestReset}>
              <p className="text-sm text-slate-600">Masukkan email akun pelanggan. Jika akun dapat menggunakan alamat tersebut, kami akan mengirim tautan reset.</p>
              <label className="block text-sm font-semibold" htmlFor="reset-email">Email</label>
              <input id="reset-email" name="email" type="email" autoComplete="email" required maxLength={254}
                value={email} onChange={event => setEmail(event.target.value)} className="zc-input w-full" />
              <button type="submit" disabled={busy} className="rounded-full bg-[#1948c8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? 'Mengirim…' : 'Kirim tautan reset'}
              </button>
            </form>
          : <form className="mt-4 space-y-4" onSubmit={submit} onChange={() => setMessage('')}>
            <PasswordFields min={min} label="Kata sandi baru" />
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
