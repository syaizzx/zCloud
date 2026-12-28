import { verifiedAccount } from './email-verification.js';
import { prisma } from '@zcloud/database';
import { getSession } from './session.js';
import { type FastifyInstance } from 'fastify';

export function registerOperatorRoutes(app: FastifyInstance) {
  app.get('/api/operator/overview', async (request, reply) => {
    const session = await getSession(request);
    if (!session) return reply.code(401).send({ error: 'Belum masuk.' });
    if (session.user.role !== 'ADMIN') return reply.code(403).send({ error: 'Akses operator diperlukan.' });
    const [customers, activePlans, pendingTrials, pendingInvoices, refunds] = await Promise.all([
      prisma.user.count({ where: { role: 'CUSTOMER' } }),
      prisma.plan.count({ where: { isActive: true } }),
      prisma.trialClaim.count({ where: { status: 'PENDING', user: { OR: [...verifiedAccount.OR] } } }),
      prisma.invoice.count({ where: { status: 'PENDING', dueAt: { gt: new Date() } } }),
      prisma.refund.findMany({
        where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 20,
        select: { id: true, amountIDR: true, reason: true, payment: { select: {
          provider: true, invoice: { select: { number: true, user: { select: { email: true } } } },
        } } },
      }),
    ]);
    return { user: session.user, customers, activePlans, pendingTrials, pendingInvoices, refunds };
  });
}
