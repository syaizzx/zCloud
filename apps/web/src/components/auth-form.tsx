'use client';

import { PasswordFields, passwordProblem } from './password-fields';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { OAuthButtons, oauthMessage, type OAuthProvider } from './oauth-buttons';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check } from 'lucide-react';
import { STATIC_PLANS, formatCpu, formatIDR, formatRam } from '@/lib/format';

interface AuthFormProps {
  mode: 'login' | 'register';
}

export function AuthForm({ mode }: AuthFormProps) {
  const isRegister = mode === 'register';
  const router = useRouter();
  const searchParams = useSearchParams();
  const planSlug = (searchParams.get('paket') ?? '').toLowerCase();
  const selectedPlan = isRegister ? STATIC_PLANS.find(p => p.slug === planSlug) : undefined;
  const oauthNotice = oauthMessage(searchParams.get('oauth'));
  const activationDone = !isRegister && searchParams.get('aktivasi') === 'selesai';
  const [providers, setProviders] = useState<OAuthProvider[]>([]);
  const nextPath = searchParams.get('next') ?? '';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpRequired, setOtpRequired] = useState(false);
  const [emailRequired, setEmailRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<'loading' | 'disabled' | 'closed' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (!window.isSecureContext) {
      setAccess('disabled');
      return;
    }
    fetch('/api/auth/config', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('auth config');
        return response.json() as Promise<{ enabled: boolean; origin: string; registrationEnabled?: boolean; providers?: OAuthProvider[] }>;
      })
      .then(config => {
        setProviders(config.providers ?? []);
        setAccess(!config.enabled || config.origin !== window.location.origin ? 'disabled'
          : isRegister && config.registrationEnabled === false ? 'closed' : 'ready');
      })
      .catch(() => setAccess('error'));
  }, [isRegister]);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access !== 'ready') return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password'));
    const issue = isRegister && passwordProblem(password, String(fields.get('confirmation')));
    if (issue) {
      setMessage({ text: issue, isError: true });
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const payload = isRegister
        ? { name: name.trim(), email: email.trim(), password, plan: selectedPlan?.slug ?? '' }
        : { email: email.trim(), password, otp, next: nextPath };

      const response = await fetch(isRegister ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; code?: string; verificationRequired?: boolean; redirectTo?: string };
      if (!response.ok) {
        if (data.code === 'OTP_REQUIRED') setOtpRequired(true);
        setEmailRequired(data.code === 'EMAIL_REQUIRED');
        setMessage({ text: data.error ?? 'Gagal memproses permintaan.', isError: true });
        setLoading(false);
        return;
      }
      if (isRegister) {
        setSubmitted(true);
        setEmailRequired(!!data.verificationRequired);
        setLoading(false);
        setMessage({ text: data.verificationRequired
          ? 'Untuk akun baru, periksa kotak masuk atau spam. Tautan verifikasi berlaku 1 jam. Jika sudah punya akun, silakan masuk.'
          : 'Jika pendaftaran berhasil, silakan masuk. Jika sudah punya akun, gunakan email dan kata sandi Anda.', isError: false });
        return;
      }
      setMessage({ text: 'Berhasil masuk. Mengalihkan…', isError: false });
      router.push(data.redirectTo ?? '/dashboard');
      router.refresh();
    } catch {
      setMessage({ text: 'Tidak dapat terhubung ke server API.', isError: true });
      setLoading(false);
    }
  }

  return (
    <main className="zc-auth">
      <aside className="zc-auth-wave">
        <Link href="/" className="zc-brand"><span>z</span><strong>zCloud</strong></Link>
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-blue-100 hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Beranda
        </Link>
      </aside>
      <section className="zc-auth-form">
        <div className="mx-auto w-full max-w-md">
          <h1 className="mb-5 text-2xl font-bold tracking-tight">{submitted ? (emailRequired ? 'Periksa email Anda' : 'Lanjutkan ke halaman masuk') : isRegister ? 'Buat akun zCloud' : 'Masuk ke zCloud'}</h1>
          {!submitted && selectedPlan && (
            <aside className="mb-5 rounded-2xl border border-blue-200 bg-blue-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-base">{selectedPlan.name}</strong>
                <span className="text-sm font-semibold text-blue-800">
                  {formatIDR(selectedPlan.priceIDR)} / {selectedPlan.isTrial ? `${selectedPlan.durationDays} hari` : 'bulan'}
                </span>
              </div>
              <ul className="mt-3 space-y-1.5 text-sm text-blue-900">
                <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-600" />{formatCpu(selectedPlan.cpuMilli)}</li>
                <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-600" />{formatRam(selectedPlan.memoryMiB)}</li>
                <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-600" />{selectedPlan.maxSessions} sesi WhatsApp</li>
              </ul>
            </aside>
          )}
          {access !== 'ready' && (
            <p role="status" className="mt-4 rounded-xl bg-blue-50 p-3 text-sm text-blue-800">
              {access === 'loading' ? 'Memeriksa akses akun…' : access === 'error'
                ? 'Layanan akun sementara tidak tersedia.'
                : access === 'closed' ? 'Pendaftaran akun sedang ditutup.' : 'Akses akun tersedia melalui domain HTTPS atau instalasi lokal.'}
            </p>
          )}
          {activationDone && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">2FA aktif. Masuk kembali dengan kode authenticator berikutnya.</p>}
          {oauthNotice && <p role="status" className="mt-4 rounded-xl bg-blue-50 p-3 text-sm text-blue-800">{oauthNotice}</p>}
          {!submitted && access === 'ready' && providers.length > 0 && <div className="mt-5">
            <OAuthButtons providers={providers} intent={isRegister ? 'register' : 'login'} plan={selectedPlan?.slug} />
            <p className="mt-4 text-center text-xs text-slate-500">atau gunakan email</p>
          </div>}
          <form method="post" onSubmit={onSubmit} onChange={() => setMessage(null)} className="mt-6">
            {!submitted && <fieldset disabled={access !== 'ready' || loading} className="space-y-4 disabled:opacity-60">
            {isRegister && (
              <div>
                <label htmlFor="name" className="mb-1.5 block text-sm font-semibold">Nama lengkap</label>
                <input
                  id="name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  autoComplete="name"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100"
                />
              </div>
            )}

            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-semibold">Email</label>
              <input
                id="email"
                type="email"
                maxLength={254}
                autoComplete="email"
                required
                value={email}
                onChange={e => { setEmail(e.target.value); setEmailRequired(false); }}
                placeholder="nama@contoh.com"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <PasswordFields login={!isRegister} />

            {otpRequired && <label className="grid gap-1 text-sm">Kode authenticator
              <input autoFocus required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"
                value={otp} onChange={event => setOtp(event.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm" />
            </label>}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#1948c8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1238a1] disabled:opacity-50"
            >
              {loading ? (isRegister ? 'Membuat akun...' : 'Memeriksa...') : isRegister ? 'Daftar' : 'Masuk'}
            </button>

            </fieldset>}
          {message && <div role={message.isError ? 'alert' : 'status'} aria-live="polite"
            className={`mt-4 rounded-xl px-3.5 py-3 text-sm font-medium ${message.isError ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
            {message.text}
          </div>}
            {submitted && <Link href="/masuk" className="mt-5 block rounded-xl bg-[#1948c8] p-3 text-center text-sm font-semibold text-white">Masuk</Link>}
            {emailRequired && <button type="button" className="mt-3 text-sm font-semibold text-[#1948c8]" onClick={async () => {
              try {
                const response = await fetch('/api/auth/resend-verification', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ email }) });
                if (!response.ok) throw new Error('resend failed');
                setMessage({ text: 'Periksa email atau hubungi operator untuk tautan verifikasi.', isError: false });
              } catch { setMessage({ text: 'Layanan belum tersedia. Coba lagi nanti.', isError: true }); }
            }}>Kirim ulang tautan verifikasi</button>}

          </form>

          {!isRegister && <Link href="/reset-password" className="mt-4 inline-block text-sm font-semibold text-[#1948c8]">Lupa kata sandi?</Link>}
          {submitted ? <button type="button" className="mt-4 text-sm font-semibold text-[#1948c8]" onClick={() => {
            setSubmitted(false);
            setMessage(null);
            setEmailRequired(false);
          }}>Gunakan email lain</button> : <p className="mt-5 text-sm text-slate-500">
            {isRegister ? 'Sudah punya akun?' : 'Belum punya akun?'}{' '}
            <Link href={isRegister ? '/masuk' : '/daftar'} className="font-semibold text-[#1948c8] underline underline-offset-4">
              {isRegister ? 'Masuk' : 'Daftar'}
            </Link>
          </p>}
        </div>
      </section>
    </main>
  );
}
