import { prisma } from '@zcloud/database';
import { authOrigin } from './lib/auth.js';
import { preparePasswordReset } from './lib/password-reset.js';

try {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!authOrigin || !email || process.argv.length !== 3) throw new Error('Masukkan satu email dan aktifkan akses akun.');
  const prepared = await prisma.$transaction(async tx => {
    const [user] = await tx.$queryRaw<{ id: string; role: string }[]>`SELECT id, role FROM users WHERE email = ${email} AND status = 'ACTIVE' FOR UPDATE`;
    if (!user) return null;
    const link = await preparePasswordReset(tx, user.id);
    await tx.auditLog.create({ data: { action: 'operator.password_reset.issued', targetType: 'User', targetId: user.id } });
    const url = new URL(link);
    if (user.role === 'ADMIN') url.searchParams.set('operator', '1');
    return url.href;
  });
  if (!prepared) throw new Error('Akun aktif tidak ditemukan.');
  console.log(prepared);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Gagal membuat tautan reset.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
