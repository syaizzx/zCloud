import { prisma } from '@zcloud/database';
import { createSessionToken, authEnabled } from './lib/auth.js';
import { ENROLLMENT_TTL_MS, totpEnabled } from './lib/totp.js';

try {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || !totpEnabled || !authEnabled) throw new Error('Tentukan email operator dan aktifkan akses akun serta kunci 2FA.');
  const { raw, hash } = createSessionToken();
  const updated = await prisma.user.updateMany({
    where: { email, role: 'ADMIN', status: 'ACTIVE', totpSecret: null },
    data: { totpEnrollmentHash: hash, totpEnrollmentExpiresAt: new Date(Date.now() + ENROLLMENT_TTL_MS) },
  });
  if (!updated.count) throw new Error('Tidak ada operator aktif yang menunggu aktivasi 2FA untuk email tersebut.');
  console.log(raw);
} catch (error) {
  console.error(error instanceof Error && error.name === 'Error' ? error.message : 'Gagal menyiapkan aktivasi operator.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
