'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Server } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { panelRequest, type Instance, type PanelUser } from '@/lib/instances';

export default function InstancesPage() {
  const router = useRouter();
  const [data, setData] = useState<{ user: PanelUser; instances: Instance[] }>();
  const [error, setError] = useState('');

  useEffect(() => {
    panelRequest<{ user: PanelUser; instances: Instance[] }>('/api/instances')
      .then(setData)
      .catch(reason => reason.status === 401 ? router.replace('/masuk?next=/instances') : setError(reason.message));
  }, [router]);

  return (
    <AppShell userName={data?.user.name ?? 'zCloud'} userEmail={data?.user.email ?? ''} operator={data?.user.role === 'ADMIN'}>
      <h1 className="text-2xl font-semibold tracking-tight">Instance Saya</h1>
      <p className="mt-1 text-sm text-slate-600">Pilih bot untuk membuka konsol, cek resource, atau tautkan WhatsApp.</p>
      {error ? <p role="alert" className="mt-5 rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p>
        : !data ? <p role="status" className="mt-5 text-slate-500">Memuat instance…</p>
        : data.instances.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="font-semibold">Belum ada instance</h2>
            <p className="mt-1 text-sm text-slate-600">Instance muncul di sini setelah operator menautkannya ke akun Anda.</p>
            <Link href="/billing" className="mt-4 inline-block text-sm font-semibold text-[#1948c8]">Lihat paket →</Link>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {data.instances.map(instance => (
              <Link key={instance.id} href={`/instances/${instance.id}`} className="group flex items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-blue-300 hover:shadow-md">
                <span className="rounded-xl bg-blue-50 p-2.5 text-[#1948c8]"><Server className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <strong className="block break-words text-base">{instance.name}</strong>
                  <span className="mt-1 block font-mono-code text-xs text-slate-500">{instance.engineId}</span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-[#1948c8]" />
              </Link>
            ))}
          </div>
        )}
    </AppShell>
  );
}
