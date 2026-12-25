import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

export const SESSION_COOKIE_NAME = 'zcloud_session';
export const SESSION_TTL_DAYS = 14;
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':', 2);
  if (!salt || !keyHex) return false;
  const key = Buffer.from(keyHex, 'hex');
  const derived = await scrypt(password, salt, key.length);
  return key.length === derived.length && timingSafeEqual(key, derived);
}

export function createSessionToken() {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashSessionToken(raw) };
}

export function hashSessionToken(rawToken) {
  return createHash('sha256').update(String(rawToken)).digest('hex');
}

export function parseCookies(cookieHeader = '') {
  const cookies = new Map();
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies.set(key, decodeURIComponent(val));
  }
  return cookies;
}

export function isHttpsRequest(request) {
  const proto = request.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') return true;
  return Boolean(request.socket?.encrypted);
}

export function buildSessionCookie(rawToken, { secure = false, maxAgeSeconds = SESSION_TTL_DAYS * 86400 } = {}) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearSessionCookie({ secure = false } = {}) {
  return buildSessionCookie('', { secure, maxAgeSeconds: 0 });
}

export function isSameOrigin(request) {
  const origin = request.headers.origin;
  const host = request.headers['x-forwarded-host'] || request.headers.host;
  if (!origin || !host) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === String(host).split(',')[0].trim();
  } catch {
    return false;
  }
}

export function sanitizeNextPath(raw) {
  if (typeof raw !== 'string') return '/dashboard';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/dashboard';
  return raw;
}

export function getClientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return request.socket?.remoteAddress || 'unknown';
}

// Rate limiter sederhana in-memory per kunci (IP / email)
const buckets = new Map();
export function checkRateLimit(key, { limit = 10, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || now > entry.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

export function formatInvoiceNumber(date = new Date()) {
  const year = date.getUTCFullYear();
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `INV-${year}-${suffix}`;
}
