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
  if (!salt || !keyHex) return false;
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

export function isHttpsRequest(request: FastifyRequest): boolean {
  const proto = request.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0]?.trim() === 'https') return true;
  return false;
}

export function isSameOrigin(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  const host = request.headers['x-forwarded-host'] ?? request.headers.host;
  if (!origin || !host) return true;
  try {
    const parsed = new URL(origin);
    const expectedHost = Array.isArray(host) ? host[0] : host.split(',')[0]?.trim();
    return parsed.host === expectedHost;
  } catch {
    return false;
  }
}

export function sanitizeNextPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/dashboard';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/dashboard';
  return raw;
}

export function getClientIp(request: FastifyRequest): string {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0]?.trim() ?? 'unknown';
  }
  return request.ip || 'unknown';
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
export function checkRateLimit(key: string, limit = 15, windowMs = 600_000): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

export function formatInvoiceNumber(date = new Date()): string {
  const year = date.getUTCFullYear();
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `INV-${year}-${suffix}`;
}
