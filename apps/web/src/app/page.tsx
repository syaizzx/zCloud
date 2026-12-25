import Link from 'next/link';
import { Check, ShieldCheck, TerminalSquare, Zap } from 'lucide-react';
import { STATIC_PLANS, formatCpu, formatIDR, formatRam } from '@/lib/format';

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#f5f8ff] text-[#0b1430]">
      {/* Hero */}
      <section
        className="relative overflow-hidden text-white"
        style={{
          background:
            'radial-gradient(ellipse at 72% 40%, #164fc6, transparent 52%), #020a22',
        }}
      >
        <div className="mx-auto max-w-6xl px-5 pb-20 pt-6">
          <nav className="flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-[#071336]/70 px-4 py-2.5 backdrop-blur-xl">
            <Link href="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-white text-sm font-bold text-[#020a22]">
                z
              </span>
              zCloud
            </Link>
            <div className="hidden items-center gap-7 text-sm text-blue-100 md:flex">
              <a href="#fitur" className="hover:text-white">Fitur</a>
              <a href="#paket" className="hover:text-white">Paket</a>
              <Link href="/dashboard" className="hover:text-white">Dashboard</Link>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <Link href="/masuk" className="text-blue-100 hover:text-white">Masuk</Link>
              <Link
                href="/daftar"
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#020a22] hover:bg-blue-100"
              >
                Daftar
              </Link>
            </div>
          </nav>

          <div className="mt-24 max-w-3xl pb-6">
            <h1 className="text-5xl leading-[1.03] font-medium tracking-tight md:text-7xl">
              Bot WhatsApp, nyala <br />
              <em className="editorial text-blue-100">tanpa berhenti</em>
            </h1>
            <p className="mt-6 max-w-xl text-base text-blue-100/85 md:text-lg">
              Platform managed hosting bot WhatsApp dengan instance terisolasi, pairing QR atau kode, dan billing terintegrasi dalam satu VPS.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/daftar?paket=play"
                className="rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#020a22] hover:bg-blue-100"
              >
                Coba gratis 3 hari
              </Link>
              <a
                href="#paket"
                className="rounded-full border border-white/30 bg-white/5 px-6 py-3 text-sm font-semibold text-white hover:bg-white/15"
              >
                Lihat paket
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Fitur */}
      <section id="fitur" className="mx-auto max-w-6xl px-5 py-20">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-medium tracking-tight md:text-5xl">
            Semua bot kamu, <em className="editorial text-[#1948c8]">satu panel terisolasi</em>
          </h2>
          <p className="mt-3 text-slate-600">
            Dibangun dengan Next.js, Fastify, PostgreSQL + Prisma, dan Docker non-root tanpa akses SSH atau file manager.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
          {[
            {
              icon: ShieldCheck,
              title: 'Isolasi penuh per tenant',
              desc: 'Setiap instance punya volume sesi terpisah, batas CPU/RAM ketat, dan read-only rootfs.',
            },
            {
              icon: Zap,
              title: 'Pairing QR & Kode',
              desc: 'Hubungkan WhatsApp dengan kode pairing atau pindai QR langsung dari dashboard customer.',
            },
            {
              icon: TerminalSquare,
              title: 'Konsol read-only & billing',
              desc: 'Pantau log dengan redaksi token otomatis, invoice integer rupiah, dan trial Play 3 hari.',
            },
          ].map(item => {
            const Icon = item.icon;
            return (
              <article key={item.title} className="rounded-2xl border border-slate-200 bg-white p-6">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-[#1948c8]">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-base font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm text-slate-600">{item.desc}</p>
              </article>
            );
          })}
        </div>
      </section>

      {/* Paket */}
      <section id="paket" className="bg-[#020a22] py-20 text-white">
        <div className="mx-auto max-w-6xl px-5">
          <div className="text-center">
            <h2 className="text-3xl font-medium tracking-tight md:text-5xl">
              Pilih paket untuk <em className="editorial text-blue-200">bot Anda</em>
            </h2>
            <p className="mt-3 text-slate-300">
              Mulai gratis 3 hari dengan Play, atau pilih kapasitas dari paket bulanan.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {STATIC_PLANS.map(plan => (
              <article
                key={plan.slug}
                className={`flex flex-col rounded-2xl border p-5 ${
                  plan.isFeatured
                    ? 'border-blue-400 bg-gradient-to-br from-[#1946be] to-[#14285f]'
                    : 'border-white/15 bg-[#0e1a36]'
                }`}
              >
                <h3 className="text-lg font-semibold">{plan.name}</h3>
                <p className="mt-1.5 min-h-[3em] text-sm text-blue-100/80">{plan.description}</p>
                <p className="mt-4 text-2xl font-bold tracking-tight">
                  {formatIDR(plan.priceIDR)}
                  <span className="ml-1 text-xs font-medium text-blue-200">
                    / {plan.isTrial ? `${plan.durationDays} hari` : 'bulan'}
                  </span>
                </p>
                <ul className="my-5 space-y-1.5 border-t border-white/15 pt-4 text-sm text-blue-50">
                  <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-300" />{formatCpu(plan.cpuMilli)}</li>
                  <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-300" />{formatRam(plan.memoryMiB)}</li>
                  <li className="flex items-center gap-2"><Check className="h-4 w-4 text-blue-300" />{plan.maxSessions} sesi WhatsApp</li>
                </ul>
                <Link
                  href={`/daftar?paket=${plan.slug}`}
                  className={`mt-auto rounded-full px-4 py-2.5 text-center text-sm font-semibold transition-colors ${
                    plan.isFeatured
                      ? 'bg-white text-[#020a22] hover:bg-blue-100'
                      : 'border border-white/25 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  {plan.isTrial ? 'Coba Play' : `Pilih ${plan.name}`}
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <footer className="bg-[#020a22] border-t border-white/10 py-8 text-sm text-slate-400">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5">
          <span>© 2026 zCloud</span>
          <div className="flex gap-5">
            <Link href="/masuk" className="hover:text-white">Masuk</Link>
            <Link href="/daftar" className="hover:text-white">Daftar</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
