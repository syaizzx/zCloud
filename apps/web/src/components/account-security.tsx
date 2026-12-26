'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toDataURL } from 'qrcode';
import { OAuthButtons, oauthMessage, type OAuthProvider } from '@/components/oauth-buttons';
import { AppShell } from '@/components/app-shell';
import { panelRequest, type PanelUser } from '@/lib/instances';

type Security = { user: PanelUser & { emailVerifiedAt: string | null }; twoFactor: boolean; available: boolean; required: boolean };
type Connections = { fresh: boolean; providers: Array<OAuthProvider & { enabled: boolean; linked: boolean }> };
type Enrollment = { challenge: string; secret: string; uri: string };

const inputClass = 'w-full rounded-xl border border-slate-300 p-2.5 text-sm';
const buttonClass = 'rounded-xl bg-[#1948c8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

export function AccountSecurity({ activation = false }: { activation?: boolean }) {
  const router = useRouter();
  const [security, setSecurity] = useState<Security>();
  const [enrollment, setEnrollment] = useState<(Enrollment & { image: string })>();
  const [enrollmentToken, setEnrollmentToken] = useState('');
  const [connections, setConnections] = useState<Connections>();
  const [oauthNotice, setOauthNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    panelRequest<Security>('/api/account/security', { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        const needsActivation = result.required && !result.twoFactor;
        if (needsActivation !== activation) {
          router.replace(needsActivation ? '/aktivasi-operator' : '/akun');
          return;
        }
        setSecurity(result);
      }).catch(reason => {
        if (controller.signal.aborted) return;
        if (reason.status === 401) router.replace('/masuk');
        else setError(reason.message);
      });
    return () => controller.abort();
  }, [activation, router]);

  useEffect(() => {
    setOauthNotice(oauthMessage(new URLSearchParams(window.location.search).get('oauth')) ?? '');
    if (security?.user.role !== 'CUSTOMER') return;
    const controller = new AbortController();
    panelRequest<Connections>('/api/account/connections', { signal: controller.signal })
      .then(setConnections).catch(() => { if (!controller.signal.aborted) setConnections(undefined); });
    return () => controller.abort();
  }, [security?.user.role]);

  async function submit(event: FormEvent<HTMLFormElement>, action: 'password' | 'totp-prepare' | 'totp-confirm') {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (action === 'password' && fields.newPassword !== fields.confirmation) {
      setError('Kedua kata sandi baru harus sama.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (action === 'totp-prepare') {
        const result = await panelRequest<Enrollment>('/api/account/security/totp-prepare', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
        });
        setEnrollmentToken(String(fields.enrollmentToken));
        setEnrollment({ ...result, image: await toDataURL(result.uri) });
      } else {
        await panelRequest(`/api/account/security/${action}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...fields, challenge: enrollment?.challenge, enrollmentToken }),
        });
        setEnrollment(undefined);
        setEnrollmentToken('');
        router.replace(activation ? '/masuk?aktivasi=selesai' : '/masuk');
      }
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  const setupRequired = security?.required && !security.twoFactor;

  return (
    <AppShell userName={security?.user.name ?? 'zCloud'} userEmail={security?.user.email ?? ''} operator={security?.user.role === 'ADMIN'} enrollment={activation}>
      <h1 className="zc-title">{activation ? 'Aktivasi 2FA operator' : 'Keamanan akun'}</h1>
      {activation && <p className="zc-muted mt-2 max-w-lg text-sm">Anda sedang berada dalam sesi aktivasi. Setelah 2FA aktif, masuk kembali dengan kode authenticator untuk membuka Panel Admin.</p>}
      {oauthNotice && <p role="status" className="mt-3 text-sm zc-accent">{oauthNotice}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-800">{error}</p>}
      {security && <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {!setupRequired && <form onSubmit={event => void submit(event, 'password')} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Ganti kata sandi</h2>
          <label className="grid gap-1 text-sm">Kata sandi saat ini<input className={inputClass} name="currentPassword" type="password" autoComplete="current-password" required /></label>
          <label className="grid gap-1 text-sm">Kata sandi baru<input className={inputClass} name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
          <label className="grid gap-1 text-sm">Ulangi kata sandi baru<input className={inputClass} name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
          {security.twoFactor && <label className="grid gap-1 text-sm">Kode authenticator<input className={inputClass} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>}
          <button className={buttonClass} disabled={busy}>Simpan kata sandi</button>
        </form>}
        {!!connections?.providers.length && <section className="zc-card space-y-3 p-5">
          <h2 className="font-semibold">Koneksi akun</h2>
          <p className="zc-muted text-sm">Tautkan akun dengan email terverifikasi yang sama.</p>
          {connections.providers.filter(provider => provider.linked).map(provider => (
            <p className="zc-muted text-sm" key={provider.id}>{provider.label} tertaut{!provider.enabled && ' · Login sementara dinonaktifkan'}</p>
          ))}
          {connections.fresh ? <OAuthButtons intent="link" providers={connections.providers.filter(provider => provider.enabled && !provider.linked)} />
            : connections.providers.some(provider => provider.enabled && !provider.linked) &&
              <p className="zc-muted text-sm">Masuk ulang untuk menautkan provider.</p>}
        </section>}
        {security.user.role === 'ADMIN' && <section className="zc-card space-y-3 p-5">
          <h2 className="font-semibold">Autentikasi dua faktor</h2>
          {security.twoFactor ? <p className="text-sm text-emerald-700">2FA aktif</p> : security.available ?
            <form key={enrollment ? 'confirm' : 'prepare'} className="space-y-3"
              onSubmit={event => void submit(event, enrollment ? 'totp-confirm' : 'totp-prepare')}>
              {!enrollment && <><p className="text-sm text-slate-600">Di terminal VPS, buka folder deployment. Ganti alamat contoh dengan email operator untuk membuat token yang berlaku 15 menit.</p>
                <code className="block overflow-auto rounded-lg bg-slate-100 p-2 text-xs">sudo docker compose exec -T api node apps/api/dist/admin-enrollment.js admin@contoh.com</code>
                <label className="grid gap-1 text-sm">Token aktivasi dari terminal<input className={inputClass} name="enrollmentToken" type="password" autoComplete="off" minLength={43} maxLength={43} required /></label>
              </>}
              {enrollment && <>
                <p className="text-sm">Pindai dengan aplikasi authenticator, atau masukkan kunci secara manual.</p>
                <img src={enrollment.image} alt="QR untuk autentikasi dua faktor" width={180} height={180} />
                <code className="block break-all bg-slate-100 p-2">{enrollment.secret}</code>
                <label className="grid gap-1 text-sm">Kode authenticator<input className={inputClass} name="code" inputMode="numeric" pattern="[0-9]{6}" required /></label>
                <p className="text-xs text-slate-600">Gunakan kode berikutnya saat masuk kembali.</p>
              </>}
              <label className="grid gap-1 text-sm">Kata sandi saat ini<input className={inputClass} name="currentPassword" type="password" autoComplete="current-password" required /></label>
              <button className={buttonClass} disabled={busy}>{enrollment ? 'Aktifkan 2FA' : 'Siapkan authenticator'}</button>
              {enrollment && <button type="button" className="zc-btn ml-2" onClick={() => { setEnrollment(undefined); setEnrollmentToken(''); setError(''); }}>Ulangi aktivasi</button>}
            </form> : <p className="text-sm text-slate-600">Kunci 2FA belum tersedia di VPS.</p>}
        </section>}
      </div>}
    </AppShell>
  );
}
