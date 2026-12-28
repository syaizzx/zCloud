'use client';

import { useState } from 'react';
import { BillingReview } from './billing-review';
import { StatusBadge } from '@/components/status-badge';
import { provisioningLabel } from '@/lib/billing';
import { formatIDR } from '@/lib/format';

type Customer = { name: string; email: string };
type Resource = 'trial' | 'invoice';
type Decision = 'approve' | 'reject';
type Review = { id: string; status: 'PENDING' | 'APPROVED'; provisioningIssue?: string | null; user: Customer };

export type ReviewQueue = {
  trials: Review[];
  invoices: (Review & { number: string; amountIDR: number; order: { type?: string; plan: { name: string } } })[];
  manualInvoicesEnabled: boolean;
};

export function OperatorReviews({ queue, busy, decide }: {
  queue: ReviewQueue;
  busy: boolean;
  decide: (resource: Resource, id: string, decision: Decision, proof?: { password: string; code: string }) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<string>();
  const rows = [
    ...queue.trials.map(trial => ({ ...trial, resource: 'trial' as const, label: 'Trial Play', reference: '' })),
    ...queue.invoices.map(invoice => ({ ...invoice, resource: 'invoice' as const,
      label: invoice.order.type === 'UPGRADE' ? `Upgrade ke ${invoice.order.plan.name}` : invoice.order.type === 'RENEWAL' ? `Perpanjangan ${invoice.order.plan.name}` : invoice.order.plan.name,
      reference: `${invoice.number} · ${formatIDR(invoice.amountIDR)}` })),
  ];

  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">Pengajuan pelanggan</h2>
      <p className="mt-1 text-sm text-slate-500">
        {queue.manualInvoicesEnabled ? 'Tinjau trial atau konfirmasi invoice setelah dana diterima.' : 'Tinjau trial. Invoice dibayar melalui Midtrans.'}
      </p>
      {rows.length ? (
        <ul className="mt-2 divide-y divide-slate-100">
          {rows.map(row => (
            <li key={`${row.resource}-${row.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-semibold">{row.label}{row.reference && ` · ${row.reference}`}</p>
                <p className="break-all text-xs text-slate-500">{row.user.name} · {row.user.email}</p>
              </div>
              {row.provisioningIssue?.startsWith('review:') ? <div className="w-full">
                <p className="zc-pass-error">Aktivasi terhenti setelah 10 percobaan · {row.provisioningIssue.slice(7)}</p>
                <BillingReview kind={row.resource} id={row.id} />
              </div> : row.status === 'APPROVED' ? <StatusBadge label={provisioningLabel(row.provisioningIssue)} tone={row.provisioningIssue && row.provisioningIssue !== 'starting' ? 'warn' : 'info'} /> : (
                row.resource === 'invoice' && confirming === row.id ? (
                  <form className="grid w-full gap-2 text-sm sm:max-w-md" onSubmit={event => {
                    event.preventDefault();
                    const fields = new FormData(event.currentTarget);
                    setConfirming(undefined);
                    void decide('invoice', row.id, 'approve', {
                      password: String(fields.get('password')), code: String(fields.get('code')),
                    });
                  }}>
                    <p>Pastikan dana untuk {row.reference} sudah diterima.</p>
                    <label>Kata sandi operator<input className="zc-input w-full" type="password" name="password" autoComplete="current-password" maxLength={128} required /></label>
                    <label>Kode authenticator<input className="zc-input w-full" name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required /></label>
                    <button disabled={busy} className="zc-btn zc-btn-primary">Konfirmasi pembayaran</button>
                    <button type="button" onClick={() => setConfirming(undefined)}>Batal</button>
                  </form>
                ) : <div className="flex gap-2">
                  <button type="button" disabled={busy} className="rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:opacity-50"
                    onClick={() => void decide(row.resource, row.id, 'reject')}>Tolak</button>
                  <button type="button" disabled={busy} className="rounded-lg bg-[#1948c8] px-3 py-2 text-sm text-white disabled:opacity-50"
                    onClick={() => {
                      if (row.resource === 'invoice') return setConfirming(row.id);
                      void decide(row.resource, row.id, 'approve');
                    }}>{row.resource === 'invoice' ? 'Konfirmasi bayar' : 'Terima trial'}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-sm text-slate-500">Belum ada pengajuan menunggu.</p>}
    </section>
  );
}
