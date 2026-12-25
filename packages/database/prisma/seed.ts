import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const plans = [
  {
    slug: 'play',
    name: 'Play',
    description: 'Untuk mencoba pairing dan menjalankan bot ringan.',
    priceIDR: 0,
    durationDays: 3,
    cpuMilli: 250,
    memoryMiB: 256,
    storageMiB: 512,
    maxSessions: 1,
    isTrial: true,
    isFeatured: false,
    isActive: true,
    sortOrder: 1,
  },
  {
    slug: 'starter',
    name: 'Starter',
    description: 'Untuk bot balasan otomatis dan kebutuhan harian.',
    priceIDR: 45000,
    durationDays: 30,
    cpuMilli: 500,
    memoryMiB: 512,
    storageMiB: 1024,
    maxSessions: 1,
    isTrial: false,
    isFeatured: true,
    isActive: true,
    sortOrder: 2,
  },
  {
    slug: 'medium',
    name: 'Medium',
    description: 'Untuk bot dengan lebih banyak percakapan dan fitur.',
    priceIDR: 89000,
    durationDays: 30,
    cpuMilli: 1000,
    memoryMiB: 1024,
    storageMiB: 2048,
    maxSessions: 1,
    isTrial: false,
    isFeatured: false,
    isActive: true,
    sortOrder: 3,
  },
  {
    slug: 'high',
    name: 'High',
    description: 'Untuk bot dengan beban lebih tinggi dan kebutuhan integrasi.',
    priceIDR: 159000,
    durationDays: 30,
    cpuMilli: 2000,
    memoryMiB: 2048,
    storageMiB: 4096,
    maxSessions: 1,
    isTrial: false,
    isFeatured: false,
    isActive: true,
    sortOrder: 4,
  },
];

async function main() {
  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { slug: plan.slug },
      update: plan,
      create: plan,
    });
  }
  console.log(`Seed selesai: ${plans.length} paket diperbarui.`);
}

main()
  .catch((error: unknown) => {
    console.error('Seed gagal:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
