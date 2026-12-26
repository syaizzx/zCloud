'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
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
  const nextPath = searchParams.get('next') ?? '';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [otpRequired, setOtpRequired] = useState(false);
  const [emailRequired, setEmailRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<'loading' | 'disabled' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (!window.isSecureContext) {
      setAccess('disabled');
      return;
    }
    fetch('/api/auth/config', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('auth config');
        return response.json() as Promise<{ enabled: boolean; origin: string }>;
      })
      .then(config => setAccess(config.enabled && config.origin === window.location.origin ? 'ready' : 'disabled'))
      .catch(() => setAccess('error'));
  }, []);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (access !== 'ready') return;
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
        setOtpRequired(data.code === 'OTP_REQUIRED');
        setEmailRequired(data.code === 'EMAIL_REQUIRED');
        setMessage({ text: data.error ?? 'Gagal memproses permintaan.', isError: true });
        setLoading(false);
        return;
      }
      if (isRegister) {
        setPassword('');
        setLoading(false);
        setMessage({ text: data.verificationRequired
          ? 'Periksa email untuk tautan verifikasi. Jika belum menerima tautan, hubungi operator.'
          : 'Lanjutkan ke halaman Masuk.', isError: false });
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
    <div
      className="flex min-h-screen flex-col text-white"
      style={{
        background:
          'radial-gradient(ellipse at 15% 25%, #2259e0, transparent 47%), radial-gradient(ellipse at 68% 98%, #192c69, transparent 56%), #020a22',
      }}
    >
      <header className="mx-auto w-full max-w-6xl px-5 pt-6">
        <nav className="flex items-center justify-between rounded-2xl border border-white/15 bg-[#071336]/75 px-4 py-2.5 backdrop-blur-xl">
          <a href="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-white text-sm font-bold text-[#020a22]">
              z
            </span>
            zCloud
          </a>
          <div className="flex items-center gap-4 text-sm">
            <a href="/#paket" className="text-slate-200 hover:text-white">
              Lihat paket
            </a>
            <Link
              href={isRegister ? '/masuk' : '/daftar'}
              className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#020a22] hover:bg-blue-100"
            >
              {isRegister ? 'Masuk' : 'Daftar'}
            </Link>
          </div>
        </nav>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-12 px-5 py-12 md:grid-cols-[1fr_430px]">
        <div>
          <a href="/" className="mb-5 inline-flex items-center gap-1.5 text-sm text-blue-200 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            Kembali ke beranda
          </a>
          <h1 className="text-5xl leading-[1.02] font-medium tracking-tight md:text-7xl">
            {isRegister ? (
              <>
                Mulai dengan <em className="editorial text-blue-100">zCloud.</em>
              </>
            ) : (
              <>
                Selamat <em className="editorial text-blue-100">datang kembali.</em>
              </>
            )}
          </h1>
          <p className="mt-4 max-w-md text-slate-300">
            Hosting bot WhatsApp dengan instance terisolasi dan kapasitas yang sesuai kebutuhan.
          </p>

          {selectedPlan && (
            <aside className="mt-7 max-w-sm rounded-2xl border border-blue-300/35 bg-[#061539]/75 p-5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-base">{selectedPlan.name}</strong>
                <span className="text-sm font-semibold text-blue-200">
                  {formatIDR(selectedPlan.priceIDR)} / {selectedPlan.isTrial ? `${selectedPlan.durationDays} hari` : 'bulan'}
                </span>
              </div>
              <ul className="mt-3 space-y-1.5 text-sm text-blue-100">
                <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-300" />{formatCpu(selectedPlan.cpuMilli)}</li>
                <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-300" />{formatRam(selectedPlan.memoryMiB)}</li>
                <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-300" />{selectedPlan.maxSessions} sesi WhatsApp</li>
              </ul>
            </aside>
          )}
        </div>

        <section className="rounded-3xl bg-white p-7 text-[#0b1430] shadow-2xl">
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
                : 'Akses akun tersedia melalui domain HTTPS atau instalasi lokal.'}
            </p>
          )}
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
              <input
                id="password"
                type="password"
                maxLength={128}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                minLength={isRegister ? 8 : 1}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={isRegister ? 'Minimal 8 karakter' : 'Masukkan kata sandi'}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100"
              />
            </div>

            {otpRequired && <label className="grid gap-1 text-sm">Kode authenticator
              <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"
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
                await fetch('/api/auth/resend-verification', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ email }) });
                setMessage({ text: 'Periksa email atau hubungi operator untuk tautan verifikasi.', isError: false });
              } catch { setMessage({ text: 'Layanan belum tersedia. Coba lagi nanti.', isError: true }); }
            }}>Kirim ulang tautan verifikasi</button>}

            {message && (
              <p
                role="status"
                className={`mt-4 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  message.isError ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {message.text}
              </p>
            )}
          </form>

          {!isRegister && <Link href="/reset-password" className="mt-4 inline-block text-sm font-semibold text-[#1948c8]">Lupa kata sandi?</Link>}
          <p className="mt-5 text-sm text-slate-500">
            {isRegister ? 'Sudah punya akun?' : 'Belum punya akun?'}{' '}
            <Link href={isRegister ? '/masuk' : '/daftar'} className="font-semibold text-[#1948c8] underline underline-offset-4">
              {isRegister ? 'Masuk' : 'Daftar'}
            </Link>
          </p>
        </section>
      </main>
    </div>
  );
}
