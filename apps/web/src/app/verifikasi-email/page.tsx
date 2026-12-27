'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { PasswordFields } from '@/components/password-fields';
import { panelRequest } from '@/lib/instances';

export default function VerifyEmailPage() {
  const token = useRef('');
  const [state, setState] = useState<'busy' | 'confirm' | 'done' | 'error'>('busy');
  const [error, setError] = useState('');

  async function verify(currentPassword?: string) {
    setState('busy');
    setError('');
    try {
      await panelRequest('/api/auth/verify-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.current, currentPassword }),
      });
      token.current = '';
      setState('done');
    } catch (reason) {
      const failure = reason as Error & { status?: number };
      setState(failure.status === 428 || failure.status === 403 ? 'confirm' : 'error');
      if (failure.status !== 428) setError(failure.message);
    }
  }

  useEffect(() => {
    if (token.current) return;
    token.current = location.hash.slice(1);
    history.replaceState(null, '', location.pathname);
    if (token.current) void verify();
    else {
      setState('error');
      setError('Buka tautan lengkap dari email verifikasi Anda.');
    }
  }, []);

  return <main className="zc-auth">
    <header className="zc-auth-wave"><Link href="/" className="zc-brand"><span>z</span><strong>zCloud</strong></Link></header>
    <section className="zc-auth-form space-y-4" aria-live="polite">
      <h1 className="text-2xl font-bold">{state === 'done' ? 'Email berhasil diverifikasi' : 'Verifikasi email'}</h1>
      {state === 'busy' && <p>Memeriksa tautan…</p>}
      {state === 'done' && <p>Masuk dengan kata sandi yang Anda buat saat mendaftar.</p>}
      {state === 'confirm' && <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        void verify(String(new FormData(event.currentTarget).get('password')));
      }}>
        <p className="text-sm">Browser ini belum dikenali. Gunakan kata sandi pendaftaran untuk mengonfirmasi akun Anda.</p>
        <PasswordFields login label="Kata sandi pendaftaran" />
        <button className="zc-btn zc-btn-primary w-full">Verifikasi email</button>
      </form>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      {state === 'error' && token.current && <button className="zc-btn" onClick={() => void verify()}>Coba lagi</button>}
      {state !== 'busy' && <Link href="/masuk" className="zc-btn zc-btn-primary w-full">Masuk</Link>}
    </section>
  </main>;
}
