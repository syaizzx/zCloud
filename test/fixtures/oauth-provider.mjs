// Intercept provider endpoints for the integration test. The app still uses the real OAuth client.
import { generateKeyPairSync, sign } from 'node:crypto';

const realFetch = globalThis.fetch;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const token = type => Response.json({ access_token: type, token_type: 'bearer' });
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
  const headers = new Headers(init?.headers);
  if (url === 'https://github.com/login/oauth/access_token') {
    if (!init.body.get('code_verifier')) throw new Error('PKCE required by fixture');
    return token('github-fixture');
  }
  if (url === 'https://api.github.com/user') {
    return headers.get('authorization') === 'Bearer github-fixture'
      ? Response.json({ id: 4201, name: 'GitHub Fixture' }) : new Response(null, { status: 401 });
  }
  if (url === 'https://api.github.com/user/emails') {
    return Response.json([{ primary: true, verified: true, email: 'social@example.test' }]);
  }
  if (url === 'https://discord.com/api/oauth2/token') {
    return token('discord-fixture');
  }
  if (url === 'https://discord.com/api/v10/users/@me') {
    return Response.json({ id: '4202', username: 'Discord Fixture', verified: false, email: 'unverified@example.test' });
  }
  if (url === 'https://oauth2.googleapis.com/token') {
    const [nonce] = String(init.body.get('code')).split('.');
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: 'https://accounts.google.com', aud: 'fixture-google', sub: 'fixture-user',
      nonce, iat: now, exp: now + 300, email: 'buyer@example.test', email_verified: true, name: 'Google Fixture' };
    const value = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}`;
    const proof = sign('RSA-SHA256', Buffer.from(value), privateKey).toString('base64url');
    return Response.json({ access_token: 'google-fixture', token_type: 'bearer', id_token: `${value}.${proof}` });
  }
  return realFetch(input, init);
};
