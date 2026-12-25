let prismaInstance = null;
let loadError = null;

export async function getPrisma() {
  if (prismaInstance) return prismaInstance;
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL belum dikonfigurasi.');
  }
  try {
    const { PrismaClient } = await import('@prisma/client');
    prismaInstance = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
    return prismaInstance;
  } catch (error) {
    loadError = error;
    throw error;
  }
}

export function getDbStatus() {
  if (!process.env.DATABASE_URL) return 'unconfigured';
  if (loadError) return 'unavailable';
  return prismaInstance ? 'ready' : 'configured';
}

export async function disconnectDb() {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}
