import type { PanelUser } from '@/lib/instances';

export type BillingOverview = {
  user: PanelUser & { trialClaim: { status: string; expiresAt: string | null; provisioningIssue?: string | null } | null };
  panelOnly: boolean;
  checkoutEnabled: boolean;
  subscriptions: {
    id: string;
    label?: string | null;
    status: string;
    expiresAt?: string | null;
    upgradeQuotes?: Record<string, { days: number; amountIDR: number } | null>;
    plan: { slug: string; name: string; cpuMilli: number; memoryMiB: number; storageMiB: number; priceIDR: number; isTrial: boolean; isActive: boolean };
    managedInstance?: { id: string; name: string; purgedAt: string | null } | null;
  }[];
  invoices: {
    id: string;
    number: string;
    amountIDR: number;
    status: string;
    dueAt: string;
    activeUntil?: string | null;
    paidAt?: string | null;
    refundedAt?: string | null;
    cancelledAt?: string | null;
    provisioningIssue?: string | null;
    subscription?: { managedInstance: { id: string; purgedAt: string | null } | null } | null;
    order?: { status: string; type?: string; purchasedDurationDays?: number | null; plan?: { name: string } };
  }[];
};

const provisioningLabels: Record<string, string> = {
  capacity: 'Menunggu kapasitas node',
  plan_mismatch: 'Konfigurasi paket perlu diperiksa',
  runtime: 'Runtime belum siap. Sistem akan mencoba lagi.',
  existing_session: 'Sesi lama terdeteksi. Hubungi operator.',
};

export function provisioningLabel(issue?: string | null) {
  if (issue?.startsWith('review:')) return 'Aktivasi tertunda. Operator perlu memeriksa layanan Anda.';
  return (issue && provisioningLabels[issue]) || 'Menyiapkan bot';
}

export function invoiceProgress(invoice: BillingOverview['invoices'][number]) {
  if (invoice.order?.status === 'REFUND_PENDING') return 'Pengembalian dana menunggu operator.';
  if (invoice.status === 'PAID' && invoice.order?.status === 'PAID' && !invoice.subscription?.managedInstance) {
    if (invoice.order.type === 'UPGRADE' && !invoice.provisioningIssue) return 'Memproses upgrade';
    if (invoice.order.type === 'RENEWAL' && !invoice.provisioningIssue) return 'Memproses perpanjangan';
    return provisioningLabel(invoice.provisioningIssue);
  }
  return null;
}

export function canRenew(subscription: BillingOverview['subscriptions'][number]) {
  return !subscription.plan.isTrial && subscription.plan.isActive &&
    !!subscription.managedInstance && !subscription.managedInstance.purgedAt &&
    (subscription.status === 'ACTIVE' || subscription.status === 'EXPIRED');
}
