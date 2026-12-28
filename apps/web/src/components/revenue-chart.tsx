import { Wallet } from 'lucide-react';
import { formatIDR } from '@/lib/format';

export interface RevenuePoint { date: string; grossIDR: number }
const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });

export function RevenueChart({ revenue }: { revenue: RevenuePoint[] }) {
  const total = revenue.reduce((sum, point) => sum + point.grossIDR, 0);
  const max = Math.max(1, ...revenue.map(point => point.grossIDR));
  return <section className="zc-card p-4 sm:p-5">
    <h2 className="flex items-center gap-2 font-extrabold"><Wallet size={18} className="zc-accent" /> Pembayaran tercatat</h2>
    <p className="mt-2 text-xl font-extrabold tabular-nums">{formatIDR(total)}</p>
    <p className="zc-muted mt-1 text-xs">7 hari terakhir · Pembayaran berstatus lunas · WIB</p>
    <ol className="mt-5 grid grid-cols-7 items-end gap-2 sm:gap-4" aria-label="Nominal pembayaran per hari">
      {revenue.map(point => {
        const label = dateLabel.format(new Date(`${point.date}T00:00:00+07:00`));
        return <li key={point.date} className="flex min-w-0 flex-col items-center gap-2"
          title={`${label}: ${formatIDR(point.grossIDR)}`}>
          <span className="sr-only">{label}: {formatIDR(point.grossIDR)}</span>
          <div aria-hidden="true" className="flex h-28 w-full items-end justify-center rounded-lg bg-[var(--zc-soft)]">
            <span className="block w-full max-w-20 rounded-md bg-[#4784f5]" style={{ height: `${point.grossIDR / max * 100}%` }} />
          </div>
          <span aria-hidden="true" className="zc-muted text-center text-[10px] sm:text-xs">{label}</span>
        </li>;
      })}
    </ol>
  </section>;
}
