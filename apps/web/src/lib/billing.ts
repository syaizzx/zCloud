import type { PanelUser } from '@/lib/instances';

export type BillingOverview = {
  user: PanelUser & { trialClaim: { status: string; expiresAt: string | null; provisioningIssue?: string | null } | null };
  checkoutEnabled: boolean;
  subscriptions: {
    id: string;
    label?: string | null;
    status: string;
    expiresAt?: string | null;
    plan: { slug: string; name: string; cpuMilli: number; memoryMiB: number; isTrial: boolean };
    managedInstance?: { id: string } | null;
  }[];
  invoices: {
    id: string;
    number: string;
    amountIDR: number;
    status: string;
    dueAt: string;
    provisioningIssue?: string | null;
    subscription?: { managedInstance: { id: string } | null } | null;
    order?: { status: string; plan?: { name: string } };
  }[];
};

const provisioningLabels: Record<string, string> = {
  capacity: 'Menunggu kapasitas node',
  plan_mismatch: 'Konfigurasi paket perlu diperiksa',
  runtime: 'Runtime belum siap. Sistem akan mencoba lagi.',
  existing_session: 'Sesi lama terdeteksi. Hubungi operator.',
};

export function provisioningLabel(issue?: string | null) {
  return (issue && provisioningLabels[issue]) || 'Menyiapkan bot';
}

export function invoiceProgress(invoice: BillingOverview['invoices'][number]) {
  if (invoice.order?.status === 'REFUND_PENDING') return 'Pengembalian dana menunggu operator.';
  if (invoice.status === 'PAID' && invoice.order?.status === 'PAID' && !invoice.subscription?.managedInstance) {
    return provisioningLabel(invoice.provisioningIssue);
  }
  return null;
}
