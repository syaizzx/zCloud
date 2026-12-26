import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import type { Prisma } from '@zcloud/database';

const configured = process.env.ZCLOUD_AUTH_ENCRYPTION_KEY ?? '';
const key = /^[a-f0-9]{64}$/i.test(configured) ? Buffer.from(configured, 'hex') : null;
export const totpEnabled = key !== null;
export const OPERATOR_SESSION_MS = 60 * 60_000;
export const ENROLLMENT_TTL_MS = 15 * 60_000;

function authenticator(secret: Secret, label: string) {
  return new TOTP({ issuer: 'zCloud', label, secret, algorithm: 'SHA1', digits: 6, period: 30 });
}

function encrypt(value: string) {
  if (!key) throw new Error('Kunci 2FA belum tersedia.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function prepareTotp(email: string, enrollment: string) {
  const secret = new Secret({ size: 20 });
  return {
    secret: secret.base32,
    uri: authenticator(secret, email).toString(),
    challenge: encrypt(JSON.stringify({ enrollment, secret: secret.base32, expiry: Date.now() + 10 * 60_000 })),
  };
}

function open(value: string) {
  if (!key) throw new Error('Kunci 2FA belum tersedia.');
  const data = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}

function validate(secret: string, token: unknown) {
  if (typeof token !== 'string' || !/^\d{6}$/.test(token)) return null;
  const time = Date.now();
  const delta = authenticator(Secret.fromBase32(secret), 'account').validate({ token, timestamp: time, window: 1 });
  return delta === null ? null : Math.floor(time / 30_000) + delta;
}

export function confirmTotp(enrollment: string, challenge: unknown, code: unknown) {
  if (typeof challenge !== 'string' || challenge.length > 1024 || !totpEnabled) return null;
  try {
    const payload = JSON.parse(open(challenge));
    if (payload.enrollment !== enrollment || payload.expiry <= Date.now()) return null;
    const step = validate(payload.secret, code);
    return step === null ? null : { totpSecret: encrypt(payload.secret), totpLastStep: step };
  } catch { return null; }
}

export async function consumeTotp(tx: Prisma.TransactionClient, user: { id: string; totpSecret: string | null }, code: unknown) {
  if (!user.totpSecret) return true;
  if (!totpEnabled) return false;
  const step = validate(open(user.totpSecret), code);
  if (step === null) return false;
  const changed = await tx.user.updateMany({
    where: { id: user.id, totpSecret: user.totpSecret, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    data: { totpLastStep: step },
  });
  return changed.count === 1;
}
