import { prisma } from '@zcloud/database';
import { authOrigin } from './lib/auth.js';
import { preparePasswordReset } from './lib/password-reset.js';

try {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!authOrigin || !email || process.argv.length !== 3) throw new Error('Masukkan satu email dan aktifkan akses akun.');
  const prepared = await prisma.$transaction(async tx => {
    const [user] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE email = ${email} AND status = 'ACTIVE' FOR UPDATE`;
    if (!user) return null;
    const link = await preparePasswordReset(tx, user.id);
    await tx.auditLog.create({ data: { action: 'operator.password_reset.issued', targetType: 'User', targetId: user.id } });
    return link;
  });
  if (!prepared) throw new Error('Akun aktif tidak ditemukan.');
  console.log(prepared);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Gagal membuat tautan reset.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
