import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { checkRateLimit, hashPassword, verifyPassword } from '../apps/api/src/lib/auth.ts';
import { publicMailAddress } from '../apps/api/src/lib/email-verification.ts';

test('public rate limits do not exhaust unrelated endpoint budgets', () => {
  for (let i = 0; i < 10000; i++) assert.ok(checkRateLimit('forgot-email:' + i));
  assert.equal(checkRateLimit('forgot-email:extra'), false);
  assert.ok(checkRateLimit('checkout:fixture'));
  assert.ok(checkRateLimit('verification:fixture'));
});

test('SMTP policy excludes mapped, documentation and transition addresses', () => {
  for (const ip of ['::ffff:127.0.0.1', '::ffff:8.8.8.8', '2002::1', '2001::1', '2001:db8::1',
    '2001:10::1', '2001:2::1', '64:ff9b::1', '127.0.0.1', '169.254.169.254']) {
    assert.equal(publicMailAddress(ip), false);
  }
  assert.ok(publicMailAddress('2606:4700:4700::1111'));
  assert.ok(publicMailAddress('8.8.8.8'));
});

test('password verification rejects incomplete or malformed encodings', async () => {
  const stored = await hashPassword('synthetic');
  assert.ok(await verifyPassword('synthetic', stored));
  for (const value of [stored.slice(0, -2), stored + 'zz', stored.slice(1), ':']) {
    assert.equal(await verifyPassword('synthetic', value), false);
  }
});

test('existing operator TOTP still verifies with the original encrypted format', async () => {
  const { Secret, TOTP } = createRequire(new URL('../apps/api/package.json', import.meta.url))('otpauth');
  const key = randomBytes(32);
  const previous = process.env.ZCLOUD_AUTH_ENCRYPTION_KEY;
  process.env.ZCLOUD_AUTH_ENCRYPTION_KEY = key.toString('hex');
  try {
    const { consumeTotp, prepareTotp } = await import('../apps/api/src/lib/totp.ts?compat');
    const secret = new Secret({ size: 20 });
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const data = Buffer.concat([cipher.update(secret.base32, 'utf8'), cipher.final()]);
    const totpSecret = Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url');
    const tx = { user: { updateMany: async () => ({ count: 1 }) } };
    assert.ok(await consumeTotp(tx, { id: 'qa', totpSecret }, new TOTP({ secret }).generate()));
    assert.ok(prepareTotp('qa@example.test', 'test').challenge.startsWith('v2.'));
  } finally {
    if (previous === undefined) delete process.env.ZCLOUD_AUTH_ENCRYPTION_KEY;
    else process.env.ZCLOUD_AUTH_ENCRYPTION_KEY = previous;
  }
});
