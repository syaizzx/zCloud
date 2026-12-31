import Link from 'next/link';
import { ArrowRight, Check, Cpu, MessageCircle, QrCode, Server, ShieldCheck, Wallet } from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';
import { formatCpu, formatIDR, formatRam, STATIC_PLANS } from '@/lib/format';

const features = [
  { name: 'Resource sesuai paket', detail: 'Setiap instance mendapat batas CPU dan RAM. Paket disediakan sesuai kapasitas node.', icon: Cpu },
  { name: 'Data terpisah', detail: 'Setiap instance menyimpan konfigurasi, database bot, dan sesi WhatsApp di volume sendiri.', icon: ShieldCheck },
  { name: 'Panel pengelolaan bot', detail: 'Pantau resource dan log, mulai ulang container, atau hubungkan WhatsApp dari panel.', icon: Server },
  { name: 'Tagihan dan perpanjangan', detail: 'Lihat invoice dan perpanjang paket dari Billing. Instance yang sama bisa dipakai selama datanya masih tersimpan.', icon: Wallet },
];

const questions = [
  ['Apa yang didapat dari Play?', 'Play menyediakan satu instance WhatsApp dengan 0,25 vCPU dan 256 MiB RAM selama 3 hari. Mulai trial dari panel pelanggan. Instance disiapkan otomatis saat kapasitas node tersedia.'],
  ['Bagaimana menghubungkan WhatsApp?', 'Buka instance, pilih tab WhatsApp, lalu pilih pindai QR atau kode pairing. Untuk kode pairing, masukkan nomor WhatsApp dengan kode negara.'],
  ['Apakah harus menautkan WhatsApp ulang setelah perpanjangan?', 'Sesi dan data bot tetap tersimpan ketika Anda memperpanjang instance yang sama sebelum data dihapus sesuai masa retensi.'],
  ['Kapan instance tersedia?', 'Setelah trial mendapat kapasitas atau pembayaran dikonfirmasi, sistem menyiapkan instance sesuai kapasitas node. Progresnya terlihat di Dashboard.'],
];

const links = <><a href="#platform">Platform</a><a href="#fitur">Keunggulan</a><a href="#paket">Harga</a><a href="#faq">FAQ</a></>;

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const panelOnly = process.env.ZCLOUD_MODE === 'panel' || process.env.ZCLOUD_MODE === 'demo';
  return (
    <div className="zc-surface">
      <header className="zc-topbar">
        <div className="zc-topbar-inner max-w-6xl sm:px-6">
          <Link href="/" className="zc-brand"><span>z</span><strong>zCloud</strong></Link>
          <nav aria-label="Navigasi utama" className="zc-muted hidden gap-7 text-sm font-semibold md:flex">{links}</nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link href="/masuk" className="zc-btn">Masuk</Link>
            <Link href="/daftar" className="zc-btn zc-btn-primary hidden! sm:inline-flex!">Daftar</Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        <section className="grid items-center gap-8 pb-14 pt-12 sm:gap-12 sm:pb-24 sm:pt-24 lg:grid-cols-2" id="top">
          <div>
            <p className="zc-accent mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--zc-line)] bg-[var(--zc-card)] px-3.5 py-1.5 text-xs font-bold"><span className="size-2 rounded-full bg-emerald-500" /> Hosting WhatsApp Bot</p>
            <h1 className="text-[clamp(2.45rem,6vw,3.8rem)] leading-[1.06] font-extrabold tracking-[-0.045em]">
              Deploy bot WhatsApp, aktif <em className="editorial zc-accent text-[1.14em]">tanpa henti.</em>
            </h1>
            <p className="zc-muted mt-5 max-w-lg text-base leading-7">Jalankan bot WhatsApp di container terisolasi dengan kapasitas sesuai paket. Kelola bot, tautkan nomor, dan lihat log dari satu panel.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              {panelOnly ? <p role="status">Panel tersedia untuk dicoba. Hosting WhatsApp, trial dan pembelian belum aktif.</p> :
                <Link className="zc-btn zc-btn-primary min-h-12 px-6" href="/daftar?paket=play">Coba gratis 3 hari <ArrowRight size={17} /></Link>}
              <a className="zc-btn min-h-12 px-6" href="#paket">Lihat paket harga</a>
            </div>
          </div>
          <div id="platform" className="zc-card scroll-mt-24 space-y-4 p-5 sm:p-7">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--zc-line)] pb-4">
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-full bg-[var(--zc-ink)] px-3 py-1.5 text-[var(--zc-paper)]">WhatsApp</span>
                <span className="zc-muted rounded-full bg-[var(--zc-soft)] px-3 py-1.5">Discord · Rencana</span>
                <span className="zc-muted rounded-full bg-[var(--zc-soft)] px-3 py-1.5">Telegram · Rencana</span>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-[var(--zc-line)] bg-[var(--zc-soft)] p-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--zc-card)] text-emerald-600"><MessageCircle size={22} /></span>
              <div><h2 className="font-extrabold">Bot WhatsApp</h2><p className="zc-muted mt-1 text-sm">Tautkan akun Anda dan pantau bot dari panel instance.</p></div>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold zc-muted">
              <span className="inline-flex items-center gap-1.5"><QrCode size={15} /> Pairing QR atau kode</span>
              <span className="inline-flex items-center gap-1.5"><Server size={15} /> Satu sesi per instance</span>
            </div>
          </div>
        </section>

        <section id="fitur" className="scroll-mt-20 py-10 sm:py-16">
          <h2 className="zc-title mb-7">Satu fondasi untuk <em className="editorial zc-accent text-[1.14em]">bot Anda.</em></h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {features.map(({ icon: Icon, name, detail }) => <article className="zc-card flex gap-4 p-5 sm:p-6" key={name}>
              <span className="zc-accent grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--zc-soft)]"><Icon size={20} /></span>
              <div><h3 className="font-extrabold">{name}</h3><p className="zc-muted mt-1 text-sm leading-relaxed">{detail}</p></div>
            </article>)}
          </div>
        </section>

        <section id="paket" className="scroll-mt-20 py-10 sm:py-16">
          <h2 className="zc-title mb-7">Harga jelas untuk <em className="editorial zc-accent text-[1.14em]">setiap skala.</em></h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STATIC_PLANS.map(plan => <article key={plan.slug} className={`zc-card flex flex-col p-5 ${plan.isFeatured ? 'border-[#7098f2]!' : ''}`}>
              <h3 className="font-extrabold">{plan.name}</h3>
              <p className="zc-muted mt-2 text-xs leading-relaxed">{plan.description}</p>
              <div className="my-4"><strong className="text-2xl font-extrabold tracking-tight">{formatIDR(plan.priceIDR)}</strong><span className="zc-muted text-xs"> / {plan.isTrial ? `${plan.durationDays} hari` : 'bulan'}</span></div>
              <ul className="zc-muted grow space-y-2 pb-5 text-sm">
                {[formatCpu(plan.cpuMilli), formatRam(plan.memoryMiB), `${plan.maxSessions} sesi WhatsApp`].map(label =>
                  <li className="flex items-center gap-2" key={label}><Check size={15} className="zc-accent" />{label}</li>)}
              </ul>
              {panelOnly ? <span className="zc-muted text-sm">Belum tersedia</span> : <Link className={`zc-btn ${plan.isFeatured ? 'zc-btn-primary' : ''}`} href={`/daftar?paket=${plan.slug}`}>{plan.isTrial ? 'Coba Play' : `Pilih ${plan.name}`}</Link>}
            </article>)}
          </div>
        </section>

        <section id="faq" className="mx-auto max-w-2xl scroll-mt-20 py-10 sm:py-16">
          <h2 className="zc-title mb-7 text-center">Pertanyaan umum</h2>
          <div className="space-y-3">{questions.map(([question, answer]) => <details className="zc-card p-4 sm:px-5" key={question}>
            <summary className="cursor-pointer font-bold">{question}</summary><p className="zc-muted mt-2 text-sm leading-relaxed">{answer}</p>
          </details>)}</div>
        </section>
        {!panelOnly && <section className="zc-card zc-intro mb-12 flex flex-wrap items-center justify-between gap-5 sm:mb-20">
          <h2 className="zc-title">Siap luncurkan bot <em className="editorial zc-accent">hari ini?</em></h2>
          <Link className="zc-btn zc-btn-primary" href="/daftar?paket=play">Mulai gratis 3 hari <ArrowRight size={16} /></Link>
        </section>}
      </main>
      <footer className="border-t border-[var(--zc-line)]">
        <div className="zc-muted mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-4 py-6 text-sm sm:px-6">
          <Link href="/" className="zc-brand"><span>z</span><strong>zCloud</strong></Link>
          <a href="https://github.com/syaizzx/zCloud" className="self-center hover:underline">GitHub &amp; instalasi</a>
        </div>
      </footer>
    </div>
  );
}
