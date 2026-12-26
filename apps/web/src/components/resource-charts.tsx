'use client';

import { Activity, Cpu, MemoryStick } from 'lucide-react';

export interface ResourceSample {
  sampledAt: string;
  cpuMilli: number;
  memoryMiB: number;
}

const time = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' });
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const span = 60 * 60_000;
const width = 420;
const height = 136;
const top = 8;
const graphHeight = height - 2 * top;

function UsageChart({ usage, title, format, color, metric, now, limit }: {
  usage: ResourceSample[];
  title: string;
  format: (value: number) => string;
  color: string;
  metric: 'cpuMilli' | 'memoryMiB';
  now: number;
  limit?: number;
}) {
  const Icon = metric === 'cpuMilli' ? Cpu : MemoryStick;
  const start = now - span;
  const chartLimit = Math.max(1, limit ?? 0, ...usage.map(point => point[metric]));
  const x = (date: number) => Math.max(0, Math.min(width, (date - start) / span * width));
  const y = (value: number) => height - top - value / chartLimit * graphHeight;
  const points = usage.map(sample => ({ at: new Date(sample.sampledAt).getTime(), value: sample[metric] }));
  const last = points.at(-1);
  const line = points.map(({ at, value }, index) => {
    const command = index === 0 || at - points[index - 1]!.at > 120_000 ? 'M' : 'L';
    return `${command} ${x(at)} ${y(value)}`;
  }).join(' ');

  return <section className="zc-card overflow-hidden p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-extrabold"><Icon size={16} className="zc-accent" /> {title}</h3>
      {last && <span className="zc-muted text-xs tabular-nums">{format(last.value)} · {time.format(last.at)}</span>}
    </div>
    {last ? <div className="mt-4">
      <p className="zc-muted text-[11px] tabular-nums">{format(chartLimit)}</p>
      <svg className="block h-32 w-full overflow-visible" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
        role="img" aria-label={`Riwayat ${title} dalam satu jam. Sampel terakhir ${format(last.value)}.`}>
        {[0, .25, .5, .75, 1].map(mark => <line key={mark} x1={0} x2={width} y1={y(mark * chartLimit)}
          y2={y(mark * chartLimit)} stroke="var(--zc-line)" vectorEffect="non-scaling-stroke" />)}
        <path d={line} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {points.map(point => <circle key={point.at} cx={x(point.at)} cy={y(point.value)} r={point === last ? 4 : 2.1} fill={color}>
          <title>{time.format(point.at)} · {format(point.value)}</title>
        </circle>)}
      </svg>
      <div className="zc-muted flex justify-between gap-1 text-[11px] tabular-nums">
        <span>{time.format(start)}</span><span>{time.format(start + span / 2)}</span><span>{time.format(now)}</span>
      </div>
    </div> : <p className="zc-muted mt-4 text-sm">Belum ada sampel resource dalam satu jam terakhir.</p>}
  </section>;
}

export function ResourceCharts({ usage, title, cpuLimit, memoryLimit, error }: {
  usage?: ResourceSample[]; title: string; cpuLimit?: number; memoryLimit?: number; error?: string;
}) {
  const now = Date.now();
  return <section className="space-y-3">
    <h2 className="flex items-center gap-2 font-extrabold"><Activity size={18} className="zc-accent" /> {title}</h2>
    <p className="zc-muted text-xs">Satu jam terakhir · pengukuran tiap menit</p>
    {error && <p role="alert" className="zc-muted text-sm">{error}</p>}
    {usage ? <div className="grid gap-3 md:grid-cols-2">
      <UsageChart usage={usage} metric="cpuMilli" title="CPU" now={now} limit={cpuLimit}
        format={value => `${number.format(value / 1000)} vCPU`} color="#4784f5" />
      <UsageChart usage={usage} metric="memoryMiB" title="RAM" now={now} limit={memoryLimit}
        format={value => `${number.format(value)} MiB`} color="#a171f2" />
    </div> : !error && <p role="status" className="zc-muted text-sm">Memuat riwayat resource…</p>}
  </section>;
}
