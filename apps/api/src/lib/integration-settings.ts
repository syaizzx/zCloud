import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { prisma, type Prisma } from '@zcloud/database';
import { isAccountEmail, secureSession } from './auth.js';

const ids = ['smtp', 'google', 'github', 'discord', 'midtrans'] as const;
type Integration = typeof ids[number];
export type OAuthProviderId = 'google' | 'github' | 'discord';
type Source = 'panel' | 'vps';
type SmtpSettings = { host: string; port: number; tls: 'starttls' | 'smtps'; from: string; username: string; password: string };
type MidtransSettings = { serverKey: string; production: boolean };
type OAuthSettings = { clientId: string; clientSecret: string };
type Stored = { enabled: boolean; ciphertext: string | null };
type Reader = Pick<Prisma.TransactionClient, 'authIntegration'>;
type Input = Record<string, unknown>;
const rootKey = process.env.ZCLOUD_AUTH_ENCRYPTION_KEY ?? '';
const integrationKey = /^[a-f0-9]{64}$/i.test(rootKey)
  ? Buffer.from(hkdfSync('sha256', Buffer.from(rootKey, 'hex'), '', 'zcloud/auth/integration-settings/v1', 32)) : null;
export const integrationSettingsAvailable = integrationKey !== null;

function seal(id: Integration, settings: SmtpSettings | OAuthSettings | MidtransSettings) {
  if (!integrationKey) throw new Error('Kunci konfigurasi tidak tersedia.');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', integrationKey, nonce);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(JSON.stringify(settings)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url');
}

function unseal(id: Integration, value: string) {
  if (!integrationKey) throw new Error('Kunci konfigurasi tidak tersedia.');
  const data = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', integrationKey, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
}

function envSmtp(): SmtpSettings | null {
  if (!process.env.ZCLOUD_SMTP_URL || !process.env.ZCLOUD_MAIL_FROM) return null;
  try {
    const url = new URL(process.env.ZCLOUD_SMTP_URL);
    if (!url.hostname || !['smtp:', 'smtps:'].includes(url.protocol)) return null;
    const secure = url.protocol === 'smtps:';
    return {
      host: url.hostname.replace(/^\[(.*)\]$/, '$1'), port: url.port ? Number(url.port) : secure ? 465 : 587,
      tls: secure ? 'smtps' : 'starttls', from: process.env.ZCLOUD_MAIL_FROM,
      username: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    };
  } catch { return null; }
}

function envOAuth(id: OAuthProviderId): OAuthSettings | null {
  const prefix = `ZCLOUD_OAUTH_${id.toUpperCase()}`;
  const clientId = process.env[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function resolve<T>(id: Integration, row: Stored | null | undefined, fallback: () => T | null) {
  let settings: T | null;
  try { settings = row ? (row.ciphertext ? unseal(id, row.ciphertext) as T : null) : fallback(); }
  catch { settings = null; }
  const source: Source | null = row ? 'panel' : settings ? 'vps' : null;
  return { source, enabled: Boolean(settings && (row?.enabled ?? true)), settings };
}

function smtpRecord(row: Stored | null | undefined) {
  return resolve('smtp', row, envSmtp);
}

function oauthRecord(id: OAuthProviderId, row: Stored | null | undefined) {
  return resolve(id, row, () => envOAuth(id));
}

export async function readSmtp(reader: Reader = prisma) {
  const current = smtpRecord(await reader.authIntegration.findUnique({ where: { id: 'smtp' } }));
  return current.enabled && current.settings ? { ...current.settings, fromPanel: current.source === 'panel' } : null;
}

export async function readOAuth(id: OAuthProviderId) {
  const current = oauthRecord(id, await prisma.authIntegration.findUnique({ where: { id } }));
  return current.enabled ? current.settings : null;
}

function midtransRecord(row: Stored | null | undefined) {
  return resolve<MidtransSettings>('midtrans', row, () => {
    const serverKey = process.env.ZCLOUD_MIDTRANS_SERVER_KEY?.trim();
    return serverKey ? { serverKey, production: process.env.ZCLOUD_MIDTRANS_PRODUCTION === 'true' } : null;
  });
}

export async function readMidtrans(reader: Reader = prisma) {
  const current = midtransRecord(await reader.authIntegration.findUnique({ where: { id: 'midtrans' } }));
  return secureSession && current.enabled ? current.settings : null;
}

export async function readIntegrationStatus() {
  const records = new Map((await prisma.authIntegration.findMany()).map(row => [row.id, row]));
  const mail = smtpRecord(records.get('smtp'));
  return {
    available: integrationSettingsAvailable,
    midtrans: { source: midtransRecord(records.get('midtrans')).source,
      enabled: secureSession && midtransRecord(records.get('midtrans')).enabled,
      production: midtransRecord(records.get('midtrans')).settings?.production ?? false },
    smtp: {
      source: mail.source, enabled: mail.enabled, host: mail.settings?.host ?? '', port: mail.settings?.port ?? 587,
      tls: mail.settings?.tls ?? 'starttls', from: mail.settings?.from ?? '', hasCredentials: Boolean(mail.settings?.username && mail.settings.password),
    },
    oauth: (['google', 'github', 'discord'] as const).map(id => {
      const provider = oauthRecord(id, records.get(id));
      return { id, source: provider.source, enabled: secureSession && provider.enabled, clientId: provider.settings?.clientId ?? '' };
    }),
  };
}

class InvalidIntegration extends Error {}

function value(raw: unknown, max: number, trim = true) {
  if (typeof raw !== 'string' || raw.length > max || Array.from(raw).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    throw new InvalidIntegration('Periksa kembali format pengaturan.');
  }
  return trim ? raw.trim() : raw;
}

function smtpSettings(input: Input, current: SmtpSettings | null): SmtpSettings {
  const host = value(input.host, 253).toLowerCase();
  const from = value(input.from, 254);
  const port = input.port;
  const tls = input.tls;
  if (host === 'smtp.google.com') throw new InvalidIntegration('Untuk Gmail gunakan smtp.gmail.com dengan STARTTLS 587 atau TLS 465.');
  if (host === 'smtp.gmail.com' && port === 2525) throw new InvalidIntegration('Gmail memerlukan STARTTLS 587 atau TLS 465.');
  // Panel settings use authenticated SMTP submission ports and a DNS hostname.
  const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (!domain.test(host) || !isAccountEmail(from) || typeof port !== 'number' ||
      !((tls === 'smtps' && port === 465) || (tls === 'starttls' && [587, 2525].includes(port)))) {
    throw new InvalidIntegration('Isi hostname publik, alamat pengirim, dan port SMTP yang sesuai.');
  }
  // Preserve credentials on edits to sender or TLS settings only for the same server.
  const sameHost = current?.host === host;
  const username = value(input.username ?? '', 512) || (sameHost ? current?.username : '') || '';
  const password = value(input.serviceSecret ?? '', 1024, false) ||
    (sameHost && current?.username === username ? current.password : '');
  if (!username || !password) throw new InvalidIntegration('Isi username dan kata sandi SMTP.');
  // Google displays app passwords in four groups of four characters.
  const grouped = /^[a-z]{4}( [a-z]{4}){3}$/i.test(password);
  return { host, port, tls, from, username, password: host === 'smtp.gmail.com' && grouped ? password.replaceAll(' ', '') : password };
}

export async function changeIntegration(tx: Prisma.TransactionClient, id: unknown, mode: unknown, input: unknown) {
  if (!integrationSettingsAvailable || !ids.includes(id as Integration) || (mode !== 'save' && mode !== 'disable' && mode !== 'vps')) {
    return { error: 'Pengaturan integrasi tidak valid.' };
  }
  const key = id as Integration;
  // Serialize changes to the same integration across operator sessions before retaining credentials.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(560081, ${ids.indexOf(key)}::int)::text`;
  if (key === 'midtrans') {
    const pending = await tx.payment.count({ where: { provider: 'midtrans', status: 'PENDING' } });
    if (pending) return { error: 'Selesaikan semua transaksi Midtrans yang masih menunggu sebelum mengubah konfigurasi.' };
  }
  if (mode === 'vps') {
    await tx.authIntegration.deleteMany({ where: { id: key } });
    return { id: key, mode };
  }
  if (mode === 'disable') {
    await tx.authIntegration.upsert({ where: { id: key }, update: { enabled: false }, create: { id: key, enabled: false } });
    return { id: key, mode };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Lengkapi pengaturan integrasi.' };
  const fields = input as Input;
  const row = await tx.authIntegration.findUnique({ where: { id: key } });
  try {
    let settings: SmtpSettings | OAuthSettings | MidtransSettings;
    if (key === 'smtp') settings = smtpSettings(fields, smtpRecord(row).settings);
    else if (key === 'midtrans') {
      if (!secureSession) return { error: 'Aktifkan HTTPS sebelum mengatur Midtrans.' };
      const current = midtransRecord(row).settings;
      if (typeof fields.production !== 'boolean') return { error: 'Pilih mode Midtrans.' };
      const serverKey = value(fields.serviceSecret ?? '', 1024, false) ||
        (current?.production === fields.production ? current.serverKey : '');
      if (!serverKey) return { error: 'Isi server key Midtrans untuk mode yang dipilih.' };
      settings = { serverKey, production: fields.production };
    } else {
      if (!secureSession) return { error: 'Aktifkan HTTPS sebelum mengatur OAuth.' };
      const current = oauthRecord(key, row).settings;
      const clientId = value(fields.clientId, 512);
      const clientSecret = value(fields.serviceSecret ?? '', 1024) || (current?.clientId === clientId ? current.clientSecret : '');
      if (!clientId || !clientSecret) return { error: 'Isi client ID dan client secret provider.' };
      settings = { clientId, clientSecret };
    }
    const ciphertext = seal(key, settings);
    await tx.authIntegration.upsert({
      where: { id: key }, update: { enabled: true, ciphertext }, create: { id: key, ciphertext },
    });
    return { id: key, mode: 'save' };
  } catch (error) {
    if (error instanceof InvalidIntegration) return { error: error.message };
    throw error;
  }
}
