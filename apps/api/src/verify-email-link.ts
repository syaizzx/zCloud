import { prisma } from '@zcloud/database';
import { buildVerificationLink } from './lib/email-verification.js';

try {
  const email = process.argv[2]?.trim().toLowerCase();
  const link = email && await buildVerificationLink(email);
  if (!link) throw new Error('Akun belum terverifikasi tidak ditemukan atau akses akun belum aktif.');
  console.log(link);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Gagal menyiapkan tautan verifikasi.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
