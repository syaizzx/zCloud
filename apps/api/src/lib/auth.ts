import { isIP } from 'node:net';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyRequest } from 'fastify';

const scrypt = promisify(scryptCallback);

export const SESSION_COOKIE_NAME = 'zcloud_session';
export const SESSION_TTL_DAYS = 14;
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || !/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(keyHex)) return false;
  const key = Buffer.from(keyHex, 'hex');
  const derived = (await scrypt(password, salt, key.length)) as Buffer;
  return key.length === derived.length && timingSafeEqual(key, derived);
}

export function createSessionToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashSessionToken(raw) };
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export const authOrigin = process.env.ZCLOUD_AUTH_ORIGIN ?? 'http://127.0.0.1:3000';
export const authEnabled = authOrigin !== '';
export const secureSession = authOrigin.startsWith('https://');

if (authEnabled) {
  const url = new URL(authOrigin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.origin !== authOrigin || !(secureSession || (url.protocol === 'http:' && loopback))) {
    throw new Error('ZCLOUD_AUTH_ORIGIN harus berupa origin HTTPS atau HTTP loopback.');
  }
}

export function isSameOrigin(request: FastifyRequest): boolean {
  return authEnabled && request.headers.origin === authOrigin;
}

export function sanitizeNextPath(raw: unknown): string {
  return raw === '/billing' || raw === '/panel' || raw === '/instances' ? raw : '/dashboard';
}

export function getClientIp(request: FastifyRequest): string {
  const forwarded = request.headers['x-zcloud-client-ip'];
  if (process.env.ZCLOUD_TRUST_CADDY === 'true' && typeof forwarded === 'string' && isIP(forwarded)) return forwarded;
  return request.ip || 'unknown';
}

type Bucket = { count: number; resetAt: number };
const pools = new Map<string, Map<string, Bucket>>();
export function checkRateLimit(key: string, limit = 15, windowMs = 600_000): boolean {
  const now = Date.now();
  // Only server-defined endpoint names precede the first colon.
  const scope = key.split(':', 1)[0]!;
  let rateBuckets = pools.get(scope);
  if (!rateBuckets) pools.set(scope, rateBuckets = new Map());
  const entry = rateBuckets.get(key);
  if (rateBuckets.size >= 10_000 && !entry) {
    for (const [bucket, value] of rateBuckets) {
      if (value.resetAt <= now) rateBuckets.delete(bucket);
    }
    if (rateBuckets.size >= 10_000) return false;
  }
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

export function formatInvoiceNumber(date = new Date()): string {
  const year = date.getUTCFullYear();
  const suffix = randomBytes(8).toString('hex').toUpperCase();
  return `INV-${year}-${suffix}`;
}

export function isAccountEmail(email: string) {
  return email.length <= 254 && !/[<>(),;:"\\[\]]/.test(email) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
