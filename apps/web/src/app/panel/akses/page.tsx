'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Mail, Search, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { MidtransEditor, OAuthEditor, SmtpEditor, type IntegrationChange, type ProviderStatus, type SmtpStatus } from '@/components/integration-controls';
import { StatusBadge } from '@/components/status-badge';
import { panelRequest, type PanelUser } from '@/lib/instances';

interface Customer {
  id: string;
  name: string;
  email: string;
  status: string;
  emailVerifiedAt: string | null;
  emailVerificationRequired: boolean;
}
interface AuthControls {
  registrationEnabled: boolean;
  emailVerificationRequired: boolean;
  mailConfigured: boolean;
  hasMore: boolean;
  providers?: ProviderStatus[];
  smtp?: SmtpStatus;
  midtrans?: { enabled: boolean; source: 'panel' | 'vps' | null; production: boolean };
  integrationsAvailable?: boolean;
  customers: Customer[];
}
type Change = {
  action: 'registration' | 'revoke-sessions' | 'resend-verification' | 'send-password-reset' | 'integration' | 'smtp-test';
  label: string;
  description: string;
  customerId?: string;
  registrationEnabled?: boolean;
  integration?: IntegrationChange;
};
const inputClass = 'min-w-0 rounded-xl border border-[var(--zc-line)] bg-[var(--zc-card)] px-3 py-2.5 text-sm';

export default function AdminAccessPage() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [user, setUser] = useState<PanelUser>();
  const [data, setData] = useState<AuthControls>();
  const [search, setSearch] = useState({ value: '', page: 1 });
  const [pending, setPending] = useState<Change>();
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ q: search.value, page: String(search.page) });
      const [controls, account] = await Promise.all([
        panelRequest<AuthControls>(`/api/operator/auth?${params}`, { signal }),
        panelRequest<{ user: PanelUser }>('/api/auth/me', { signal }),
      ]);
      if (!signal?.aborted) { setData(controls); setUser(account.user); }
    } catch (reason) {
      if (signal?.aborted) return;
      const error = reason as Error & { status?: number };
      setData(undefined);
      if (error.status === 401) router.replace('/masuk?next=/panel');
      else setError(error.message);
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [router, search]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function searchUsers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    setSearch({ value, page: 1 });
  }

  function ask(change: Change) {
    setFormError('');
    setNotice('');
    setPending(change);
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setFormError('');
    try {
      await panelRequest(`/api/operator/auth/${pending.action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          integrationId: pending.integration?.integrationId, mode: pending.integration?.mode, settings: pending.integration?.settings,
          customerId: pending.customerId, registrationEnabled: pending.registrationEnabled,
          password: fields.get('password'), code: fields.get('code'),
        }),
      });
      dialog.current?.close();
      setNotice(pending.action === 'registration' ? 'Kebijakan pendaftaran diperbarui.'
        : pending.action === 'revoke-sessions' ? 'Sesi pelanggan telah dicabut.'
        : pending.action === 'integration' ? 'Pengaturan integrasi diperbarui.'
        : pending.action === 'smtp-test' ? 'Email uji telah dikirim ke alamat operator.'
        : 'Tautan telah dikirim ke email pelanggan.');
      await load();
    } catch (reason) {
      const error = reason as Error & { status?: number };
      if (error.status === 401) router.replace('/masuk?next=/panel');
      else setFormError(error.message);
    } finally { form.reset(); setBusy(false); }
  }

  return <AppShell userName={user?.name ?? 'zCloud'} userEmail={user?.email ?? ''} operator>
    <header className="zc-card zc-intro mb-6">
      <span className="zc-accent mb-3 inline-flex items-center gap-2 text-sm font-bold"><ShieldCheck size={18} /> Keamanan admin</span>
      <h1 className="zc-title">Pengguna &amp; Akses</h1>
      <p className="zc-muted mt-2 text-sm">Kelola pendaftaran, verifikasi email, pemulihan akun, dan sesi pelanggan.</p>
    </header>
    {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {!data && loading && <p role="status" className="zc-muted text-sm">Memuat pengaturan akses…</p>}
    {data && <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <section className="zc-card p-5">
          <h2 className="flex items-center gap-2 font-bold"><KeyRound size={18} className="zc-accent" /> Pendaftaran &amp; login</h2>
          <p className="mt-3"><StatusBadge label={data.registrationEnabled ? 'Pendaftaran dibuka' : 'Pendaftaran ditutup'} tone={data.registrationEnabled ? 'ok' : 'mute'} /></p>
          <p className="zc-muted mt-2 text-sm">2FA wajib untuk operator. Sesi operator berlaku maksimal satu jam.</p>
          <button type="button" className="zc-btn mt-4" onClick={() => ask({
            action: 'registration', registrationEnabled: !data.registrationEnabled,
            label: data.registrationEnabled ? 'Tutup pendaftaran' : 'Buka pendaftaran',
            description: data.registrationEnabled ? 'Pelanggan baru tidak dapat mendaftar sampai pendaftaran dibuka kembali.' : 'Pelanggan baru dapat membuat akun melalui halaman Daftar.',
          })}>{data.registrationEnabled ? 'Tutup pendaftaran' : 'Buka pendaftaran'}</button>
        </section>
        <section className="zc-card p-5">
          <h2 className="flex items-center gap-2 font-bold"><Mail size={18} className="zc-accent" /> Verifikasi &amp; pengiriman email</h2>
          <p className="mt-3"><StatusBadge label={data.mailConfigured ? 'SMTP dikonfigurasi' : 'SMTP belum dikonfigurasi'} tone={data.mailConfigured ? 'ok' : 'warn'} /></p>
          <p className="zc-muted mt-2 text-sm">{data.emailVerificationRequired ? 'Akun baru wajib memverifikasi email.' : 'Verifikasi email opsional untuk akun baru pada instalasi lokal.'}</p>
          <div className="mt-3 space-y-3">
            {data.integrationsAvailable && data.smtp && <SmtpEditor key={JSON.stringify(data.smtp)} value={data.smtp}
              prepare={integration => ask({ action: 'integration', label: integration.label, description: integration.description, integration })} />}
            {data.mailConfigured && user && <button type="button" className="zc-btn" onClick={() => ask({
              action: 'smtp-test', label: 'Kirim email uji',
              description: `Pesan uji akan dikirim ke ${user.email}.`,
            })}>Kirim email uji</button>}
          </div>
        </section>
      </div>
      {data.midtrans && <section className="zc-card p-5">
        <h2 className="flex items-center gap-2 font-bold"><KeyRound size={18} className="zc-accent" /> Pembayaran Midtrans</h2>
        <p className="mt-3"><StatusBadge label={data.midtrans.enabled ? (data.midtrans.production ? 'Production aktif' : 'Sandbox aktif') : 'Belum aktif'} tone={data.midtrans.enabled ? 'ok' : 'mute'} /></p>
        <p className="zc-muted mt-2 text-sm">Pasang Server Key dan atur Payment Notification URL di dashboard Midtrans.</p>
        <code className="zc-muted my-3 block break-all text-xs">{typeof window !== 'undefined' ? `${window.location.origin}/api/billing/webhooks/midtrans` : '/api/billing/webhooks/midtrans'}</code>
        {data.integrationsAvailable && <MidtransEditor value={data.midtrans}
          prepare={integration => ask({ action: 'integration', label: integration.label, description: integration.description, integration })} />}
      </section>}
      {!!data.providers?.length && <section className="zc-card p-5">
        <h2 className="flex items-center gap-2 font-bold"><KeyRound size={18} className="zc-accent" /> Login dengan akun lain</h2>
        <p className="zc-muted mt-2 text-sm">Daftarkan URL callback di konsol provider, lalu simpan kredensialnya di sini. Login sosial memerlukan HTTPS.</p>
        <ul className="mt-3 divide-y divide-[var(--zc-line)]">
          {data.providers.map(provider => <OAuthEditor key={JSON.stringify(provider)} provider={provider}
            available={data.integrationsAvailable === true}
            prepare={integration => ask({ action: 'integration', label: integration.label, description: integration.description, integration })} />)}
        </ul>
      </section>}
      <section className="zc-card p-5" aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">Manajemen pengguna</h2>
          <form className="flex min-w-0 gap-2" onSubmit={searchUsers}>
            <input className={inputClass} name="q" type="search" aria-label="Cari nama atau email pelanggan" placeholder="Nama atau email" maxLength={254} />
            <button className="zc-btn shrink-0" aria-label="Cari pengguna" disabled={loading}><Search size={16} /></button>
          </form>
        </div>
        <ul className="mt-4 divide-y divide-[var(--zc-line)]">
          {data.customers.map(customer => <li className="flex flex-wrap items-center justify-between gap-3 py-4" key={customer.id}>
            <div className="min-w-0">
              <strong className="block break-words text-sm">{customer.name}</strong>
              <span className="zc-muted block break-all text-xs">{customer.email}</span>
              <div className="mt-2"><StatusBadge label={customer.emailVerifiedAt ? 'Email terverifikasi'
                : customer.emailVerificationRequired ? 'Menunggu verifikasi' : 'Email belum diverifikasi'} tone={customer.emailVerifiedAt ? 'ok' : 'warn'} /></div>
            </div>
            <div className="flex flex-wrap gap-2">
              {data.mailConfigured && customer.status === 'ACTIVE' && <button type="button" className="zc-btn" onClick={() => ask({
                action: customer.emailVerifiedAt ? 'send-password-reset' : 'resend-verification', customerId: customer.id,
                label: customer.emailVerifiedAt ? 'Kirim tautan reset' : 'Kirim verifikasi',
                description: `Tautan sekali pakai akan dikirim ke ${customer.email}.`,
              })}>{customer.emailVerifiedAt ? 'Kirim tautan reset' : 'Kirim verifikasi'}</button>}
              <button type="button" className="zc-btn" onClick={() => ask({
                action: 'revoke-sessions', customerId: customer.id, label: 'Cabut sesi',
                description: `Semua sesi ${customer.email} akan diakhiri. Pelanggan perlu masuk kembali.`,
              })}>Cabut sesi</button>
            </div>
          </li>)}
        </ul>
        {!data.customers.length && <p className="zc-muted py-4 text-sm">Pelanggan tidak ditemukan.</p>}
        {(search.page > 1 || data.hasMore) && <nav aria-label="Halaman pelanggan" className="mt-4 flex flex-wrap items-center gap-3">
          <button className="zc-btn" type="button" disabled={loading || search.page <= 1} onClick={() => setSearch({ ...search, page: search.page - 1 })}>Sebelumnya</button>
          <span className="zc-muted text-sm">Halaman {search.page}</span>
          <button className="zc-btn" type="button" disabled={loading || !data.hasMore || search.page >= 1000} onClick={() => setSearch({ ...search, page: search.page + 1 })}>Berikutnya</button>
        </nav>}
      </section>
    </div>}
    <dialog ref={dialog} className="zc-card fixed inset-0 m-auto w-[min(92vw,26rem)] p-5 text-[var(--zc-ink)] backdrop:bg-slate-950/60"
      aria-labelledby="admin-action-title" onClose={event => { event.currentTarget.querySelector('form')?.reset(); setPending(undefined); }} onCancel={event => { if (busy) event.preventDefault(); }}>
      <form className="space-y-4" onSubmit={submit}>
        <div><h2 id="admin-action-title" className="text-lg font-extrabold">{pending?.label}</h2><p className="zc-muted mt-1 text-sm">{pending?.description}</p></div>
        <label className="grid gap-1 text-sm">Kata sandi admin<input className={inputClass} type="password" name="password" autoComplete="current-password" required maxLength={128} /></label>
        <label className="grid gap-1 text-sm">Kode authenticator terbaru<input className={inputClass} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>
        {formError && <p role="alert" className="rounded-xl bg-rose-50 p-2 text-sm text-rose-800">{formError}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="zc-btn" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Batal</button>
          <button className="zc-btn zc-btn-primary" disabled={busy}>{busy ? 'Memverifikasi…' : 'Konfirmasi'}</button>
        </div>
      </form>
    </dialog>
  </AppShell>;
}
