// Run through stdin in /app/apps/api of the disposable QA stack only.
import { randomBytes } from 'node:crypto';
import { prisma } from '@zcloud/database';
import { TOTP, Secret } from 'otpauth';
import { prepareTotp, confirmTotp } from './dist/lib/totp.js';
import { hashPassword } from './dist/lib/auth.js';
import { changeIntegration } from './dist/lib/integration-settings.js';
if (process.env.DATABASE_URL !== 'postgresql://qa@postgres:5432/qa' ||
    process.env.ZCLOUD_AUTH_ORIGIN !== 'https://qa.example.test') throw new Error('Disposable source required');
const account = {
  email: 'operator@example.test',
  password: randomBytes(24).toString('hex'),
  serviceSecret: randomBytes(24).toString('hex'),
};
const { secret, challenge } = prepareTotp(account.email, 'drill');
const otp = new TOTP({ secret: Secret.fromBase32(secret) }).generate();
const proof = confirmTotp('drill', challenge, otp);
if (!proof) throw new Error('Enrollment failed');
await prisma.$transaction(async tx => {
  await tx.user.create({ data: { role: 'ADMIN', name: 'QA', email: account.email,
    passwordHash: await hashPassword(account.password), ...proof } });
  const saved = await changeIntegration(tx, 'github', 'save', { clientId: 'drill-client', serviceSecret: account.serviceSecret });
  if ('error' in saved) throw new Error('Integration setup failed');
});
await prisma.$disconnect();
process.stdout.write(JSON.stringify({ ...account, secret }));
