'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { OAuthButtons, oauthMessage, type OAuthProvider } from './oauth-buttons';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, Eye, EyeOff } from 'lucide-react';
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
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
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

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (access !== 'ready') return;
    if (isRegister && password !== confirmation) {
      setMessage({ text: 'Konfirmasi kata sandi belum sama.', isError: true });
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
        setPassword('');
        setConfirmation('');
        setLoading(false);
        setMessage({ text: data.verificationRequired
          ? 'Jika email dapat digunakan, periksa kotak masuk atau spam untuk tautan verifikasi. Jika sudah punya akun, silakan masuk. Hubungi operator jika email tidak diterima.'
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
        <div>
          <Link href="/" className="mb-4 inline-flex items-center gap-1.5 text-sm text-blue-100 hover:text-white">
            <ArrowLeft className="h-4 w-4" /> Kembali ke beranda
          </Link>
          <h1 className="max-w-md text-[clamp(2.55rem,5vw,5.4rem)] leading-[.98] font-extrabold tracking-[-.045em]">
            {isRegister ? 'Buat akun' : 'Selamat datang'} <em className="editorial text-[1.13em] text-blue-100">{isRegister ? 'baru.' : 'kembali.'}</em>
          </h1>
        </div>
      </aside>
      <section className="zc-auth-form">
        <div className="mx-auto w-full max-w-md">
          <nav className="mb-5 flex w-fit gap-1 rounded-full bg-slate-100 p-1 text-sm font-semibold" aria-label="Akses akun">
            <Link href="/masuk" aria-current={!isRegister ? 'page' : undefined} className={`rounded-full px-4 py-2 ${!isRegister ? 'bg-white shadow-sm text-blue-800' : 'text-slate-600'}`}>Masuk</Link>
            <Link href="/daftar" aria-current={isRegister ? 'page' : undefined} className={`rounded-full px-4 py-2 ${isRegister ? 'bg-white shadow-sm text-blue-800' : 'text-slate-600'}`}>Daftar</Link>
          </nav>
          {selectedPlan && (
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
          <h2 className="text-2xl font-semibold tracking-tight">
            {isRegister ? 'Buat akun zCloud' : 'Masuk ke zCloud'}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {isRegister ? 'Gunakan email Anda untuk membuat akun.' : 'Masuk untuk melihat langganan dan tagihan Anda.'}
          </p>

          {access !== 'ready' && (
            <p role="status" className="mt-4 rounded-xl bg-blue-50 p-3 text-sm text-blue-800">
              {access === 'loading' ? 'Memeriksa akses akun…' : access === 'error'
                ? 'Layanan akun sementara tidak tersedia.'
                : access === 'closed' ? 'Pendaftaran akun sedang ditutup.' : 'Akses akun tersedia melalui domain HTTPS atau instalasi lokal.'}
            </p>
          )}
          {activationDone && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">2FA aktif. Masuk kembali dengan kode authenticator berikutnya.</p>}
          {oauthNotice && <p role="status" className="mt-4 rounded-xl bg-blue-50 p-3 text-sm text-blue-800">{oauthNotice}</p>}
          {access === 'ready' && providers.length > 0 && <div className="mt-5">
            <OAuthButtons providers={providers} intent={isRegister ? 'register' : 'login'} plan={selectedPlan?.slug} />
            <p className="mt-4 text-center text-xs text-slate-500">atau gunakan email</p>
          </div>}
          {message && <div role={message.isError ? 'alert' : 'status'} aria-live="polite"
            className={`mt-4 rounded-xl px-3.5 py-3 text-sm font-medium ${message.isError ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
            {message.text}
          </div>}
          <form method="post" onSubmit={onSubmit} className="mt-6">
            <fieldset disabled={access !== 'ready' || loading} className="space-y-4 disabled:opacity-60">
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
                onChange={e => setEmail(e.target.value)}
                placeholder="nama@contoh.com"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-semibold">Kata sandi</label>
              <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                maxLength={128}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                minLength={isRegister ? 12 : 1}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={isRegister ? 'Minimal 12 karakter' : 'Masukkan kata sandi'}
                aria-describedby={isRegister ? 'password-help' : undefined}
                className="w-full rounded-xl border border-slate-300 py-2.5 pl-3.5 pr-12 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100"
              />
              <button type="button" aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-600" onClick={() => setShowPassword(value => !value)}>
                {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
              </div>
              {isRegister && <p id="password-help" className="mt-1 text-xs text-slate-600">Gunakan 12–128 karakter.</p>}
            </div>

            {isRegister && <div>
              <label htmlFor="confirmation" className="mb-1.5 block text-sm font-semibold">Konfirmasi kata sandi</label>
              <div className="relative">
                <input id="confirmation" type={showConfirmation ? 'text' : 'password'} required minLength={12} maxLength={128}
                  autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)}
                  aria-invalid={confirmation.length > 0 && password !== confirmation}
                  aria-describedby={confirmation && password !== confirmation ? 'confirmation-error' : undefined}
                  className="w-full rounded-xl border border-slate-300 py-2.5 pl-3.5 pr-12 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100" />
                <button type="button" aria-label={showConfirmation ? 'Sembunyikan konfirmasi kata sandi' : 'Tampilkan konfirmasi kata sandi'} aria-pressed={showConfirmation}
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-600" onClick={() => setShowConfirmation(value => !value)}>
                  {showConfirmation ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
              {confirmation && password !== confirmation && <p id="confirmation-error" className="mt-1 text-xs text-rose-700">Kata sandi belum sama.</p>}
            </div>}

            {otpRequired && <label className="grid gap-1 text-sm">Kode authenticator
              <input autoFocus required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"
                value={otp} onChange={event => setOtp(event.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm" />
            </label>}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-full bg-[#1948c8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1238a1] disabled:opacity-50"
            >
              {loading ? (isRegister ? 'Membuat akun...' : 'Memeriksa...') : isRegister ? 'Daftar' : 'Masuk'}
            </button>

            </fieldset>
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
          <p className="mt-5 text-sm text-slate-500">
            {isRegister ? 'Sudah punya akun?' : 'Belum punya akun?'}{' '}
            <Link href={isRegister ? '/masuk' : '/daftar'} className="font-semibold text-[#1948c8] underline underline-offset-4">
              {isRegister ? 'Masuk' : 'Daftar'}
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
