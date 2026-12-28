import { registerServiceNotices } from './lib/service-notices.js';
import { oauthProviders, registerOAuth } from './lib/oauth.js';
import { registerEmailVerification } from './lib/email-verification.js';
import { registerAccountSecurity } from './lib/account-security.js';
import { registerOperatorAuth } from './lib/operator-auth.js';
import { registerPasswordReset } from './lib/password-reset.js';
import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import { prisma, Prisma } from '@zcloud/database';
import { registerManagedInstances } from './lib/instances.js';
import { registerCheckout } from './lib/checkout.js';
import { startProvisioning } from './lib/provisioning.js';
import { registerOperatorReview } from './lib/operator-review.js';
import { getSession } from './lib/session.js';

import { registerOperatorRoutes } from './lib/operator-routes.js';
import { registerBillingRoutes } from './lib/billing-routes.js';
import { registerAuthRoutes } from './lib/auth-routes.js';
const port = Number(process.env.API_PORT ?? 4000);
const host = process.env.API_HOST ?? '0.0.0.0';

const app = Fastify({ ajv: { customOptions: { coerceTypes: false } }, logger: { serializers: {
  req(request: FastifyRequest) { return { method: request.method, url: request.url?.split('?')[0] }; },
} }, bodyLimit: 16_384 });
await app.register(cookie);

app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('Cache-Control', 'no-store');
  reply.header('X-Content-Type-Options', 'nosniff');
  return payload;
});

app.get('/healthz', async (_request, reply) => {
  try { await prisma.$queryRaw`SELECT 1`; }
  catch { return reply.code(503).send({ status: 'unavailable', service: 'zcloud-api' }); }
  return { status: 'ok', service: 'zcloud-api', uptimeSeconds: Math.floor(process.uptime()) };
});

app.setErrorHandler((error, request, reply) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return reply.code(409).send({ error: 'Data ini sudah terdaftar atau sedang diproses.' });
  }
  const status = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return reply.code(status).send({ error: 'Permintaan tidak dapat diproses.' });
  }
  request.log.error(error);
  return reply.code(500).send({ error: 'Terjadi kesalahan pada server.' });
});

registerServiceNotices(app);
registerAuthRoutes(app);
registerBillingRoutes(app);
registerOperatorRoutes(app);
registerEmailVerification(app);
registerPasswordReset(app);
registerAccountSecurity(app, request => getSession(request, true));
registerOAuth(app, getSession);
registerOperatorAuth(app, getSession, oauthProviders);
registerManagedInstances(app, getSession);
const wakeProvisioning = startProvisioning(app);
registerCheckout(app, wakeProvisioning);
registerOperatorReview(app, getSession, wakeProvisioning);

app.listen({ port, host }).catch((err: unknown) => {
  app.log.error(err);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await prisma.$disconnect();
  });
}
