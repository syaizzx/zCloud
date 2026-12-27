const rupiah = new Intl.NumberFormat('id-ID');

export function formatIDR(amount: number): string {
  return `Rp${rupiah.format(Number(amount) || 0)}`;
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatCpu(cpuMilli: number): string {
  return `${(cpuMilli / 1000).toLocaleString('id-ID')} vCPU`;
}

export function formatRam(memoryMiB: number): string {
  return memoryMiB >= 1024 ? `${(memoryMiB / 1024).toLocaleString('id-ID', { maximumFractionDigits: 2 })} GiB RAM` : `${memoryMiB} MiB RAM`;
}

export interface PlanItem {
  slug: string;
  name: string;
  description: string;
  priceIDR: number;
  durationDays: number;
  cpuMilli: number;
  memoryMiB: number;
  storageMiB?: number;
  maxSessions: number;
  isTrial: boolean;
  isFeatured: boolean;
}

export const STATIC_PLANS: PlanItem[] = [
  { slug: 'play', name: 'Play', description: 'Untuk mencoba pairing dan menjalankan bot ringan.', priceIDR: 0, durationDays: 3, cpuMilli: 250, memoryMiB: 256, maxSessions: 1, isTrial: true, isFeatured: false },
  { slug: 'starter', name: 'Starter', description: 'Untuk bot balasan otomatis dan kebutuhan harian.', priceIDR: 45000, durationDays: 30, cpuMilli: 500, memoryMiB: 512, maxSessions: 1, isTrial: false, isFeatured: true },
  { slug: 'medium', name: 'Medium', description: 'Untuk bot dengan lebih banyak percakapan dan fitur.', priceIDR: 89000, durationDays: 30, cpuMilli: 1000, memoryMiB: 1024, maxSessions: 1, isTrial: false, isFeatured: false },
  { slug: 'high', name: 'High', description: 'Untuk bot dengan beban lebih tinggi dan kebutuhan integrasi.', priceIDR: 159000, durationDays: 30, cpuMilli: 2000, memoryMiB: 2048, maxSessions: 1, isTrial: false, isFeatured: false },
];
