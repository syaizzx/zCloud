import { cn } from '@/lib/utils';

type Tone = 'ok' | 'warn' | 'err' | 'info' | 'mute';

const toneClasses: Record<Tone, string> = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warn: 'bg-amber-50 text-amber-800 ring-amber-200',
  err: 'bg-rose-50 text-rose-700 ring-rose-200',
  info: 'bg-blue-50 text-blue-700 ring-blue-200',
  mute: 'bg-slate-100 text-slate-600 ring-slate-200',
};

export function statusToTone(status: string): Tone {
  if (status === 'ACTIVE' || status === 'PAID' || status === 'CONNECTED' || status === 'RUNNING') return 'ok';
  if (status === 'PENDING' || status === 'UNPAIRED' || status === 'PAIRING') return 'warn';
  if (status === 'EXPIRED' || status === 'REFUNDED' || status === 'CANCELLED' || status === 'SUSPENDED') return 'err';
  return 'mute';
}

export function StatusBadge({ label, tone }: { label: string; tone?: Tone }) {
  const resolved = tone ?? statusToTone(label);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap',
        toneClasses[resolved],
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}
