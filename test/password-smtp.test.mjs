import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passwordError } from '../apps/api/src/lib/password-policy.ts';
import { smtpError } from '../apps/api/src/lib/smtp-error.ts';

test('new passwords require letters, numbers and the role-specific minimum', () => {
  assert.equal(passwordError('Abcdefg1'), null);
  assert.ok(passwordError('Abcdefg1', true));
  assert.equal(passwordError('Abcdefghijk1', true), null);
  for (const invalid of ['Abcdef1', 'abcdefghi', '123456789', 'Abc1🙂🙂', '1' + 'a'.repeat(128)]) {
    assert.ok(passwordError(invalid));
  }
});

test('operator receives actionable SMTP errors without raw provider details', () => {
  for (const [code, hint] of [['EAUTH', /Sandi Aplikasi/], ['EDNS', /DNS/], ['EPRIVATE', /publik/],
    ['ETIMEDOUT', /port/], ['ETLS', /TLS/], ['unknown', /penyedia/]]) {
    const message = smtpError({ code, response: 'private', message: 'private' });
    assert.match(message, hint);
    assert.doesNotMatch(message, /private/);
  }
});

test('account email has an HTML action and plain-text fallback with identical token', async () => {
  const { accountMail } = await import('../apps/api/src/lib/mail-template.ts');
  const link = 'https://example.test/verifikasi-email#single-use-token';
  const mail = accountMail('zCloud', 'Verifikasi <email>', link, 'Verifikasi email', 'Berlaku satu jam.');
  assert.ok(mail.text.includes(link));
  assert.ok(mail.html.includes(`href="${link}"`));
  assert.ok(mail.html.includes('Verifikasi &lt;email&gt;'));
  assert.ok(mail.html.includes('Berlaku satu jam.'));
});

test('node memory labels use at most two decimal places in Indonesian', async () => {
  const { formatRam } = await import('../apps/web/src/lib/format.ts');
  assert.equal(formatRam(7775), '7,59 GiB RAM');
  assert.equal(formatRam(5831), '5,69 GiB RAM');
  assert.equal(formatRam(512), '512 MiB RAM');
});
