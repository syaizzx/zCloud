import { ENROLLMENT_TTL_MS, OPERATOR_SESSION_MS, totpEnabled } from './totp.js';
import { type FastifyReply, type FastifyRequest } from 'fastify';
import { prisma } from '@zcloud/database';
import { SESSION_COOKIE_NAME, hashSessionToken, authEnabled, secureSession } from './auth.js';

export async function getSession(request: FastifyRequest, accountSetup = false) {
  const rawToken = request.cookies[SESSION_COOKIE_NAME];
  if (!authEnabled || !rawToken) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(rawToken) },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
          emailVerifiedAt: true, emailVerificationRequired: true, totpSecret: true,
          trialClaim: { select: { status: true, claimedAt: true, expiresAt: true } },
        },
      },
    },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') {
    return null;
  }
  const { totpSecret, ...user } = session.user;
  if (user.emailVerificationRequired && !user.emailVerifiedAt) return null;
  if (user.role === 'ADMIN') {
    if (!totpEnabled || (totpSecret
      ? !session.operatorVerifiedAt || Date.now() - session.operatorVerifiedAt.getTime() >= OPERATOR_SESSION_MS
      : !accountSetup || !session.operatorEnrollment || session.createdAt.getTime() <= Date.now() - ENROLLMENT_TTL_MS)) return null;
  }
  return { ...session, user };
}

export function setSessionCookie(reply: FastifyReply, rawToken: string, ttl: number) {
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: secureSession,
    maxAge: ttl / 1000,
  });
}
