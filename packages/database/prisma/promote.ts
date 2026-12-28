import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const email = process.argv[2]?.trim().toLowerCase();
try {
  if (!email) throw new Error('Masukkan email akun yang sudah terdaftar.');
  const result = await prisma.user.updateMany({ where: { email, status: 'ACTIVE' }, data: { role: 'ADMIN' } });
  if (!result.count) throw new Error('Akun aktif tidak ditemukan.');
  console.log('Akses operator diberikan.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Gagal memberi akses operator.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
