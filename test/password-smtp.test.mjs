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
