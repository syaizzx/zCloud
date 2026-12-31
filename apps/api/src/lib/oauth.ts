import { registrationCapacity } from './capacity.js';
import * as oauth from 'oauth4webapi';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { prisma, Prisma } from '@zcloud/database';
import {
  authOrigin, secureSession, isSameOrigin, isAccountEmail, checkRateLimit, getClientIp, createSessionToken,
  hashSessionToken, hashPassword, SESSION_COOKIE_NAME, SESSION_TTL_MS,
} from './auth.js';

import { readIntegrationStatus, readOAuth } from './integration-settings.js';
import { readAuthPolicy } from './operator-auth.js';
import { requestTrial } from './subscriptions.js';

const providers = {
  google: {
    label: 'Google', issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    token_endpoint: 'https://oauth2.googleapis.com/token', scope: 'openid email profile',
  },
  github: {
    label: 'GitHub', issuer: 'https://github.com', authorization_endpoint: 'https://github.com/login/oauth/authorize',
    token_endpoint: 'https://github.com/login/oauth/access_token', scope: 'read:user user:email',
  },
  discord: {
    label: 'Discord', issuer: 'https://discord.com', authorization_endpoint: 'https://discord.com/oauth2/authorize',
    token_endpoint: 'https://discord.com/api/oauth2/token', scope: 'identify email',
  },
} as const;
type Provider = keyof typeof providers;
type ProviderParams = { provider: string };
type Begin = { intent?: string; plan?: string };
type Lookup = (request: FastifyRequest) => Promise<{
  id: string; createdAt: Date; user: { id: string; role: string; email: string };
} | null>;
type Profile = { subject: string; email: string; name: string };
const flowCookie = 'zcloud_oauth_state';
const flowMs = 10 * 60_000;
const cookieOptions = { path: '/api/auth/callback', httpOnly: true, secure: true, sameSite: 'lax' as const };
const isProvider = (value: string): value is Provider => Object.hasOwn(providers, value);
const nonceFor = (state: string) => hashSessionToken(`zcloud-oidc:${state}`);
const recent = (createdAt: Date) => createdAt.getTime() > Date.now() - flowMs;

async function providerConfig(provider: Provider) {
  if (!secureSession) return null;
  const config = await readOAuth(provider);
  if (!config) return null;
  const callback = new URL(`/api/auth/callback/${provider}`, authOrigin).href;
  return { server: providers[provider], client: { client_id: config.clientId }, secret: config.clientSecret, callback };
}

type ProviderStatus = Awaited<ReturnType<typeof readIntegrationStatus>>['oauth'];

export function oauthProviders(status: ProviderStatus) {
  return status.map(({ id, enabled, source, clientId }) => ({
    id, label: providers[id].label, enabled, source, clientId,
    callback: secureSession ? new URL(`/api/auth/callback/${id}`, authOrigin).href : null,
  }));
}

function normalizeProfile(subject: unknown, email: unknown, verified: unknown, name: unknown): Profile | null {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (verified !== true || !isAccountEmail(address) || typeof subject !== 'string' || !subject || subject.length > 255) return null;
  const label = typeof name === 'string' ? name.trim().slice(0, 80) : '';
  return { subject, email: address, name: label.length >= 2 ? label : address.split('@')[0]!.slice(0, 80) };
}

async function profileRequest(url: string, token: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    signal, redirect: 'error', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'zCloud' },
  });
  if (!response.ok) throw new Error('OAuth profile request failed');
  return response.json();
}

async function readProfile(provider: Provider, config: NonNullable<Awaited<ReturnType<typeof providerConfig>>>, query: URLSearchParams, state: string, verifier: string) {
  const { server, client, secret, callback } = config;
  const parameters = oauth.validateAuthResponse(server, client, query, state);
  const signal = AbortSignal.timeout(12_000);
  const response = await oauth.authorizationCodeGrantRequest(server, client,
    oauth.ClientSecretPost(secret), parameters, callback, verifier, { signal });
  const tokens = await oauth.processAuthorizationCodeResponse(server, client, response,
    provider === 'google' ? { expectedNonce: nonceFor(state), requireIdToken: true } : undefined);
  if (provider === 'google') {
    const claims = oauth.getValidatedIdTokenClaims(tokens);
    return claims && normalizeProfile(claims.sub, claims.email, claims.email_verified, claims.name);
  }
  if (tokens.token_type !== 'bearer') return null;
  if (provider === 'discord') {
    const profile = await profileRequest('https://discord.com/api/v10/users/@me', tokens.access_token, signal) as
      { id?: string; email?: string; verified?: boolean; global_name?: string; username?: string };
    return normalizeProfile(profile.id, profile.email, profile.verified, profile.global_name ?? profile.username);
  }
  const [profile, addresses] = await Promise.all([
    profileRequest('https://api.github.com/user', tokens.access_token, signal) as Promise<{ id?: number; name?: string; login?: string }>,
    profileRequest('https://api.github.com/user/emails', tokens.access_token, signal) as Promise<Array<{ email?: string; primary?: boolean; verified?: boolean }>>,
  ]);
  const primary = addresses.find(entry => entry.primary === true && entry.verified === true);
  return normalizeProfile(Number.isSafeInteger(profile.id) ? String(profile.id) : null, primary?.email, primary?.verified, profile.name ?? profile.login);
}

function callbackReply(reply: FastifyReply, path: string, status: string) {
  reply.header('Referrer-Policy', 'no-referrer');
  return reply.redirect(`${path}?oauth=${status}`, 303);
}

export function registerOAuth(app: FastifyInstance, getSession: Lookup) {
  app.get('/api/account/connections', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    if (session.user.role !== 'CUSTOMER') return reply.code(403).send({ error: 'Koneksi sosial hanya tersedia bagi pelanggan.' });
    const identities = await prisma.oAuthIdentity.findMany({ where: { userId: session.user.id }, select: { provider: true } });
    return { fresh: recent(session.createdAt), providers: oauthProviders((await readIntegrationStatus()).oauth)
      .filter(provider => provider.enabled || identities.some(identity => identity.provider === provider.id))
      .map(({ id, label, enabled }) => ({ id, label, enabled, linked: identities.some(identity => identity.provider === id) })) };
  });

  app.post<{ Params: ProviderParams; Body: Begin }>('/api/auth/oauth/:provider/start', async (request, reply) => {
    if (!isSameOrigin(request)) return reply.code(403).send({ error: 'Permintaan lintas origin ditolak.' });
    const { provider } = request.params;
    const config = isProvider(provider) ? await providerConfig(provider) : null;
    if (!isProvider(provider) || !config) return reply.code(404).send({ error: 'Provider belum tersedia.' });
    const { intent, plan } = request.body ?? {};
    if (intent !== 'login' && intent !== 'register' && intent !== 'link') {
      return reply.code(400).send({ error: 'Pilih tindakan yang valid.' });
    }
    if (!checkRateLimit(`oauth-start:${getClientIp(request)}`, 20)) return reply.code(429).send({ error: 'Terlalu banyak percobaan.' });
    const session = intent === 'link' ? await getSession(request) : null;
    if (intent === 'link' && (!session || session.user.role !== 'CUSTOMER' || !recent(session.createdAt))) {
      return reply.code(403).send({ error: 'Masuk ulang sebagai pelanggan untuk menautkan akun.' });
    }
    if (intent === 'register' && !(await readAuthPolicy()).registrationEnabled) {
      return reply.code(403).send({ error: 'Pendaftaran akun sedang ditutup.' });
    }
    const state = createSessionToken();
    const verifier = oauth.generateRandomCodeVerifier();
    const url = new URL(config.server.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code', client_id: config.client.client_id, redirect_uri: config.callback,
      scope: config.server.scope, state: state.raw, code_challenge: await oauth.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    }).toString();
    if (provider === 'google') {
      url.searchParams.set('nonce', nonceFor(state.raw));
      url.searchParams.set('prompt', 'select_account');
    }
    await prisma.$transaction([
      prisma.oAuthFlow.deleteMany({ where: { expiresAt: { lte: new Date() } } }),
      prisma.oAuthFlow.create({ data: { stateHash: state.hash, provider, verifier, intent, sessionId: session?.id,
        trial: intent === 'register' && plan === 'play', expiresAt: new Date(Date.now() + flowMs) } }),
    ]);
    reply.setCookie(flowCookie, state.raw, { ...cookieOptions, maxAge: flowMs / 1000 });
    return { url: url.href };
  });

  app.get<{ Params: ProviderParams }>('/api/auth/callback/:provider', async (request, reply) => {
    const { provider } = request.params;
    const config = isProvider(provider) ? await providerConfig(provider) : null;
    const query = new URL(request.url, authOrigin || 'http://localhost').searchParams;
    const state = query.get('state');
    if (!isProvider(provider) || !config || !state || state.length !== 43 || state !== request.cookies[flowCookie]) {
      return callbackReply(reply, '/masuk', 'failed');
    }
    reply.clearCookie(flowCookie, cookieOptions);
    const stateHash = hashSessionToken(state);
    const flow = await prisma.oAuthFlow.findUnique({ where: { stateHash } });
    if (!flow || flow.provider !== provider || !(await prisma.oAuthFlow.deleteMany({
      where: { stateHash, expiresAt: { gt: new Date() } },
    })).count) return callbackReply(reply, '/masuk', 'failed');

    const returnPath = flow.intent === 'link' ? '/akun' : flow.intent === 'register' ? '/daftar' : '/masuk';
    if (query.has('error')) return callbackReply(reply, returnPath, 'cancelled');
    let profile;
    try { profile = await readProfile(provider, config, query, state, flow.verifier); }
    catch { return callbackReply(reply, returnPath, 'failed'); }
    if (!profile) return callbackReply(reply, returnPath, 'unverified');

    try {
      if (flow.intent === 'link') {
        const session = await getSession(request);
        if (!session || session.id !== flow.sessionId || session.user.role !== 'CUSTOMER' ||
            !recent(session.createdAt) || session.user.email !== profile.email) return callbackReply(reply, returnPath, 'mismatch');
        const linked = await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${session.user.id} FOR UPDATE`;
          const [user, activeSession] = await Promise.all([
            tx.user.findUnique({ where: { id: session.user.id } }),
            tx.session.findFirst({ where: { id: session.id, revokedAt: null, expiresAt: { gt: new Date() } } }),
          ]);
          if (!activeSession || user?.role !== 'CUSTOMER' || user.status !== 'ACTIVE' || user.email !== profile.email) return false;
          await tx.oAuthIdentity.create({ data: { userId: user.id, provider, subject: profile.subject } });
          await tx.auditLog.create({ data: { actorId: user.id, action: `auth.oauth_linked.${provider}`, targetType: 'User', targetId: user.id } });
          return true;
        });
        return callbackReply(reply, returnPath, linked ? 'linked' : 'failed');
      }

      const sessionToken = createSessionToken();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      const passwordHash = flow.intent === 'register' ? await hashPassword(createSessionToken().raw) : undefined;
      const snapshot = flow.trial ? await registrationCapacity().catch(() => null) : null;
      const result = await prisma.$transaction(async tx => {
        const identity = await tx.oAuthIdentity.findUnique({ where: { provider_subject: { provider, subject: profile.subject } } });
        let userId = identity?.userId;
        if (!userId) {
          if (await tx.user.findUnique({ where: { email: profile.email }, select: { id: true } })) return 'link-required';
          if (flow.intent !== 'register') return 'signup-required';
          const [policy] = await tx.$queryRaw<{ registrationEnabled: boolean }[]>`
            SELECT "registrationEnabled" FROM auth_policy WHERE id = 1 FOR SHARE
          `;
          if (!policy?.registrationEnabled) return 'closed';
          const user = await tx.user.create({ data: { email: profile.email, name: profile.name,
            passwordHash: passwordHash!, emailVerifiedAt: new Date(), emailVerificationRequired: true } });
          userId = user.id;
          await tx.oAuthIdentity.create({ data: { userId, provider, subject: profile.subject } });
          if (flow.trial && snapshot?.runtimeReady) {
            const play = await tx.plan.findUnique({ where: { slug: 'play' } });
            if (play?.isActive && play.isTrial) await requestTrial(tx, userId, play.id, snapshot);
          }
          await tx.auditLog.create({ data: { actorId: userId, action: `auth.oauth_registered.${provider}`, targetType: 'User', targetId: userId } });
        }
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
        const user = await tx.user.findUnique({ where: { id: userId } });
        if (user?.role !== 'CUSTOMER' || user.status !== 'ACTIVE' || user.totpSecret ||
            (user.emailVerificationRequired && !user.emailVerifiedAt)) return 'failed';
        await tx.session.create({ data: { userId, tokenHash: sessionToken.hash, expiresAt, ipAddress: getClientIp(request),
          userAgent: String(request.headers['user-agent'] ?? '').slice(0, 250) || null } });
        await tx.auditLog.create({ data: { actorId: userId, action: `auth.oauth_login.${provider}`, targetType: 'User', targetId: userId } });
        return 'ok';
      });
      if (result !== 'ok') return callbackReply(reply, returnPath, result);
      reply.setCookie(SESSION_COOKIE_NAME, sessionToken.raw, { path: '/', httpOnly: true, sameSite: 'lax', secure: true, maxAge: SESSION_TTL_MS / 1000 });
      reply.header('Referrer-Policy', 'no-referrer');
      return reply.redirect('/dashboard', 303);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return callbackReply(reply, returnPath, flow.intent === 'link' ? 'already-linked' : 'link-required');
      }
      app.log.error('OAuth account transaction failed.');
      return callbackReply(reply, returnPath, 'failed');
    }
  });
}
