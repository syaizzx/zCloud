import { prisma } from '@zcloud/database';
import { authOrigin, createSessionToken } from './lib/auth.js';

try {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!authOrigin || !email || process.argv.length !== 3) throw new Error('Masukkan satu email dan aktifkan akses akun.');
  const { raw, hash } = createSessionToken();
  const now = new Date();
  const prepared = await prisma.$transaction(async tx => {
    const [user] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE email = ${email} AND status = 'ACTIVE' FOR UPDATE`;
    if (!user) return false;
    await tx.passwordReset.deleteMany({ where: { OR: [{ userId: user.id }, { expiresAt: { lte: now } }] } });
    await tx.passwordReset.create({ data: { tokenHash: hash, userId: user.id, expiresAt: new Date(now.getTime() + 30 * 60_000) } });
    await tx.auditLog.create({ data: { action: 'operator.password_reset.issued', targetType: 'User', targetId: user.id } });
    return true;
  });
  if (!prepared) throw new Error('Akun aktif tidak ditemukan.');
  console.log(new URL(`/reset-password#${raw}`, authOrigin).href);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Gagal membuat tautan reset.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
