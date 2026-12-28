'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { StatusBadge } from './status-badge';

type Source = 'panel' | 'vps' | null;
type IntegrationId = 'smtp' | 'google' | 'github' | 'discord' | 'midtrans';

export interface SmtpStatus {
  enabled: boolean;
  source: Source;
  host: string;
  port: number;
  tls: 'starttls' | 'smtps';
  from: string;
  hasCredentials: boolean;
}

export interface ProviderStatus {
  id: 'google' | 'github' | 'discord';
  label: string;
  enabled: boolean;
  source: Source;
  callback: string | null;
  clientId: string;
}

export interface IntegrationChange {
  integrationId: IntegrationId;
  mode: 'save' | 'disable' | 'vps';
  settings?: Record<string, string | number | boolean>;
  label: string;
  description: string;
}

const input = 'min-w-0 rounded-xl border border-[var(--zc-line)] bg-[var(--zc-card)] px-3 py-2.5 text-sm';

function IntegrationEditor({ id, label, enabled, source, children, serialize, prepare }: {
  id: IntegrationId;
  label: string;
  enabled: boolean;
  source: Source;
  children: ReactNode;
  serialize: (data: FormData) => Record<string, string | number | boolean>;
  prepare: (change: IntegrationChange) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    prepare({
      integrationId: id, mode: 'save', settings: serialize(new FormData(event.currentTarget)),
      label: `Simpan ${label}`, description: 'Konfirmasi untuk menyimpan dan mengaktifkan pengaturan ini.',
    });
    event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(field => { field.value = ''; });
  }

  return <details className="rounded-xl border border-[var(--zc-line)] p-3">
    <summary className="cursor-pointer text-sm font-bold">Atur {label}</summary>
    <form onSubmit={submit} className="mt-4 grid gap-3">
      <p className="zc-muted text-xs">{source === 'panel' ? 'Sumber konfigurasi: panel admin.' : source === 'vps' ? 'Sumber konfigurasi: VPS.' : 'Konfigurasi belum tersedia.'}</p>
      {children}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="zc-btn zc-btn-primary">Simpan &amp; aktifkan</button>
        {enabled && <button type="button" className="zc-btn" onClick={() => prepare({
          integrationId: id, mode: 'disable', label: `Nonaktifkan ${label}`,
          description: id === 'smtp' ? 'Pengiriman email otomatis akan berhenti.'
            : id === 'midtrans' ? 'Pembayaran baru melalui Midtrans akan dihentikan.' : 'Tombol login pelanggan untuk provider ini akan disembunyikan.',
        })}>Nonaktifkan</button>}
        {source === 'panel' && <button type="button" className="zc-btn" onClick={() => prepare({
          integrationId: id, mode: 'vps', label: `Gunakan setelan VPS untuk ${label}`,
          description: 'Setelan dari panel akan dihapus. zCloud akan memakai konfigurasi VPS yang tersedia.',
        })}>Gunakan setelan VPS</button>}
      </div>
    </form>
  </details>;
}

export function SmtpEditor({ value, prepare }: { value: SmtpStatus; prepare: (change: IntegrationChange) => void }) {
  const [host, setHost] = useState(value.host);
  const changed = host.trim().toLowerCase() !== value.host.toLowerCase();
  const reuse = value.hasCredentials && !changed;
  const wrongHost = host.trim().toLowerCase() === 'smtp.google.com';
  return <IntegrationEditor id="smtp" label="SMTP" source={value.source} enabled={value.enabled} prepare={prepare}
    serialize={data => {
      const [tls, port] = String(data.get('transport')).split(':');
      return {
        host: String(data.get('host')), from: String(data.get('from')), username: String(data.get('username')),
        serviceSecret: String(data.get('smtpSecret')), tls: tls!, port: Number(port),
      };
    }}>
    <label className="grid gap-1 text-sm">Host SMTP
      <input className={input} name="host" value={host} onChange={event => setHost(event.target.value)}
        aria-invalid={wrongHost} aria-describedby="smtp-help"  maxLength={253} placeholder="smtp.provider.com" required />
    </label>
    <div id="smtp-help" className="zc-muted text-xs leading-relaxed">
      {wrongHost && <p role="alert" className="font-semibold">Ganti smtp.google.com menjadi smtp.gmail.com.</p>}
      Gmail memakai <strong>smtp.gmail.com</strong> dengan STARTTLS 587 atau TLS 465.
      Masukkan alamat Gmail lengkap sebagai username dan pengirim. Aktifkan Verifikasi 2 Langkah lalu buat{' '}
      <a className="zc-accent underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">Sandi Aplikasi Google</a> (16 karakter).
      {changed && value.hasCredentials && <p>Host berubah. Isi kembali username dan sandi SMTP.</p>}
    </div>
    <label className="grid gap-1 text-sm">Enkripsi dan port
      <select className={input} name="transport" defaultValue={`${value.tls}:${value.port}`}>
        <option value="starttls:587">STARTTLS · 587</option>
        <option value="starttls:2525">STARTTLS · 2525</option>
        <option value="smtps:465">TLS · 465</option>
      </select>
    </label>
    <label className="grid gap-1 text-sm">Alamat email pengirim
      <input className={input} name="from" type="email" defaultValue={value.from} maxLength={254} required />
    </label>
    <label className="grid gap-1 text-sm">Username SMTP
      <input className={input} name="username" autoComplete="off" maxLength={512}
        placeholder={reuse ? 'Kosongkan untuk memakai username tersimpan' : undefined} required={!reuse} />
    </label>
    <label className="grid gap-1 text-sm">Kata sandi SMTP
      <input className={input} name="smtpSecret" type="password" autoComplete="new-password" maxLength={1024}
        placeholder={reuse ? 'Kosongkan untuk memakai kata sandi tersimpan' : undefined} required={!reuse} />
    </label>
  </IntegrationEditor>;
}

export function OAuthEditor({ provider, available, prepare }: {
  provider: ProviderStatus; available: boolean; prepare: (change: IntegrationChange) => void;
}) {
  return <li className="space-y-3 py-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0"><strong className="text-sm">{provider.label}</strong>
        {provider.callback && <code className="zc-muted block break-all text-xs">{provider.callback}</code>}</div>
      <StatusBadge label={provider.enabled ? 'Aktif' : provider.source ? 'Nonaktif' : 'Belum dikonfigurasi'} tone={provider.enabled ? 'ok' : 'mute'} />
    </div>
    {available && provider.callback && <IntegrationEditor id={provider.id} label={provider.label} source={provider.source}
      enabled={provider.enabled} prepare={prepare}
      serialize={data => ({ clientId: String(data.get('clientId')), serviceSecret: String(data.get('clientSecret')) })}>
      <label className="grid gap-1 text-sm">Client ID
        <input className={input} name="clientId" defaultValue={provider.clientId} maxLength={512} required />
      </label>
      <label className="grid gap-1 text-sm">Client secret
        <input className={input} name="clientSecret" autoComplete="new-password" type="password" maxLength={1024}
          placeholder={provider.clientId ? 'Kosongkan untuk memakai secret tersimpan' : undefined} required={!provider.clientId} />
      </label>
    </IntegrationEditor>}
  </li>;
}

export function MidtransEditor({ value, prepare }: {
  value: { enabled: boolean; source: Source; production: boolean };
  prepare: (change: IntegrationChange) => void;
}) {
  return <IntegrationEditor id="midtrans" label="Midtrans" source={value.source} enabled={value.enabled} prepare={prepare}
    serialize={data => ({ production: data.get('environment') === 'production', serviceSecret: String(data.get('serverKey')) })}>
    <label className="grid gap-1 text-sm">Lingkungan
      <select className={input} name="environment" defaultValue={value.production ? 'production' : 'sandbox'}>
        <option value="sandbox">Sandbox · pengujian</option>
        <option value="production">Production · pembayaran nyata</option>
      </select>
    </label>
    <label className="grid gap-1 text-sm">Server Key
      <input className={input} name="serverKey" type="password" autoComplete="new-password" maxLength={1024}
        placeholder={value.source ? 'Kosongkan untuk mempertahankan key pada mode yang sama' : undefined} required={!value.source} />
    </label>
    <p className="zc-muted text-xs">Perubahan memerlukan kata sandi admin dan kode authenticator. Selesaikan transaksi Midtrans yang masih menunggu sebelum mengganti pengaturan.</p>
  </IntegrationEditor>;
}
