import { createInterface } from 'node:readline/promises';
import { prisma } from '@zcloud/database';
import { hashPassword, verifyPassword } from './lib/auth.js';

try {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const lines: string[] = [];
  try {
    for await (const line of input) {
      lines.push(line);
      if (lines.length === 2) break;
    }
  } finally {
    input.close();
  }

  const [enteredEmail, password] = lines;
  const email = enteredEmail?.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !password || password.length < 12 || password.length > 128) throw new Error('Kredensial awal operator tidak valid.');

  const operator = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { email: true, status: true, passwordHash: true } });
  if (operator) {
    const matches = operator.email === email && operator.status === 'ACTIVE' && await verifyPassword(password, operator.passwordHash);
    console.log(matches ? 'ready' : 'existing');
  } else {
    await prisma.user.create({ data: { name: 'Operator zCloud', email, role: 'ADMIN', passwordHash: await hashPassword(password) } });
    console.log('ready');
  }
} catch {
  console.error('Gagal menyiapkan operator awal. Periksa log database.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
