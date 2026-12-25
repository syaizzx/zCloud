import type { CSSProperties } from 'react';
import Script from 'next/script';
import { formatCpu, formatIDR, formatRam, STATIC_PLANS } from '@/lib/format';

function LandingPlans() {
  return STATIC_PLANS.map(plan => (
    <article key={plan.slug} className={`plan${plan.isFeatured ? ' plan-primary' : ''}`}>
      <h3>{plan.name}</h3>
      <p className="plan-use">{plan.description}</p>
      <p className="plan-price"><strong>{formatIDR(plan.priceIDR)}</strong><span> / {plan.isTrial ? `${plan.durationDays} hari` : 'bulan'}</span></p>
      <ul className="limits"><li>{formatCpu(plan.cpuMilli)}</li><li>{formatRam(plan.memoryMiB)}</li><li>{plan.maxSessions} sesi WhatsApp</li></ul>
      <a className={`btn${plan.isFeatured ? '' : ' ghost'}`} href={`/daftar?paket=${plan.slug}`}>{plan.isTrial ? 'Coba Play' : `Pilih ${plan.name}`}</a>
    </article>
  ));
}

export default function HomePage() {
  return (
    <main>
      {/* Keep the approved landing styling separate from the account and operator screens. */}
      <link rel="stylesheet" href="/landing.css" />
      <Script src="/landing.js" strategy="afterInteractive" />
      <div className="progress" id="progress" aria-hidden="true"></div>

      {/* FLOATING ADAPTIVE NAV */}
      <nav className="nav-bar intro" id="nav" style={{"--d": ".45s"} as CSSProperties} aria-label="Navigasi utama">
        <a className="logo" href="#top"><i>z</i>zCloud</a>
        <div className="links" id="navLinks">
          <a href="#fitur">Fitur</a>
          <a href="#pantau">Dashboard</a>
          <a href="#deploy">Deploy</a>
          <a href="#paket">Paket</a>
          <a href="#faq">FAQ</a>
          <a href="#instalasi">Instalasi</a>
        </div>
        <div className="navr">
          <a className="link-login" href="/masuk">Masuk</a>
          <a className="btn mag" href="/daftar">Daftar</a>
        </div>
      </nav>

      {/* 1. HERO (SINGLE-QUAD WEBGL LIGHT STREAMS) */}
      <section className="hero" id="top">
        <canvas id="fx" aria-hidden="true"></canvas>
        <div className="wrap">
          <div className="hmain" id="hmain">
            <div className="side intro" style={{"--d": "1.55s"} as CSSProperties}>
              <div className="stat sheen">
                <div className="t"><span>Uptime web</span><span className="live-dot" id="webStatus">Memeriksa</span></div>
                <b id="up">—</b>
                <small><i>zCloud</i>Status layanan web</small>
              </div>
            </div>

            <h1>
              <span className="l"><span className="w" style={{"--d": ".55s"} as CSSProperties}>Bot</span> <span className="w" style={{"--d": ".7s"} as CSSProperties}>WhatsApp,</span> <span className="w" style={{"--d": ".85s"} as CSSProperties}>nyala</span></span>
              <span className="l"><em><span className="w" style={{"--d": "1.05s"} as CSSProperties}>tanpa</span> <span className="w" style={{"--d": "1.22s"} as CSSProperties}><u>berhenti</u></span></em></span>
            </h1>

            <p className="intro" style={{"--d": "1.65s"} as CSSProperties}>
              zCloud membantu Anda menjalankan bot WhatsApp di server, dengan batas CPU dan RAM per paket serta pilihan pairing lewat QR atau kode.
            </p>

            <div className="acts intro" style={{"--d": "1.9s"} as CSSProperties}>
              <a className="btn mag" href="/daftar?paket=play">Coba gratis 3 hari</a>
              <a className="sec-link" href="#paket">Lihat paket</a>
            </div>
          </div>

          <div className="hfoot intro" style={{"--d": "2.15s"} as CSSProperties}>
            <a href="#tentang" className="scroll-cue">SCROLL <i>↓</i></a>
            <div className="pf">
              <i>WA</i><i>DK</i><i>MD</i>
              <span>Ubuntu 24.04 • Docker • Midtrans</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. ABOUT WORD-BY-WORD SCROLL ILLUMINATION */}
      <section className="about" id="tentang">
        <div className="wrap center">
          <span className="chip">Tentang zCloud</span>
          <p id="words">Rancangan zCloud menempatkan panel, billing, dan container bot terisolasi dalam satu VPS. Alur pelanggan mencakup pembayaran, pairing WhatsApp, dan pemantauan konsol dari browser.</p>
        </div>
      </section>

      {/* 3. NUMBERS ARC */}
      <section className="nums" id="angka">
        <div className="wrap">
          <span className="chip">Dalam angka</span>
          <div className="arc-wrap">
            <div className="stem"></div>
            <svg className="arc-svg" viewBox="0 0 520 74" fill="none" aria-hidden="true">
              <path d="M 16 70 Q 260 -22 504 70" stroke="#0b143022" strokeWidth="1.2" strokeDasharray="3 6" />
              <circle id="arcDot" className="arc-dot" cx="140" cy="36" r="4" fill="#2f8cf0" />
            </svg>
          </div>

          <div className="stage">
            <div className="num on">
              <b data-to="1" data-suf=" VPS">1 VPS</b>
              <p>All-in-One deployment mandiri</p>
              <small>Caddy HTTPS, Fastify, PostgreSQL, Redis &amp; Docker Agent</small>
            </div>
            <div className="num">
              <b data-to="2">2</b>
              <p>Cara menghubungkan WhatsApp</p>
              <small>Kode pairing atau pemindaian QR</small>
            </div>
            <div className="num">
              <b data-to="1">1</b>
              <p>Sesi WhatsApp per instance</p>
              <small>Setiap bot memiliki volume sesi sendiri dalam rancangan runtime</small>
            </div>
          </div>
          <div className="dots" id="dots"></div>
        </div>
      </section>

      {/* 4. BENTO GRID */}
      <section className="soft" id="fitur">
        <div className="wrap">
          <div className="center rv">
            <h2>Semua bot kamu,<br /><em>satu panel terisolasi</em></h2>
            <p className="sub">Rancangan panel mencakup start, stop, restart, pairing, dan log dalam satu tempat. Angka resource di bawah memakai data demo.</p>
          </div>

          <div className="bento">
            {/* Card 1: Interactive stack selector */}
            <div className="card sheen rv">
              <h3>Stack native, nol bloat</h3>
              <p>Dibangun khusus tanpa Pterodactyl atau Wings.</p>
              <button type="button" className="plat on" data-plat="0">
                <i>WA</i>
                <span>WhatsApp Baileys<small>1 instance = 1 session terenkripsi</small></span>
              </button>
              <button type="button" className="plat" data-plat="1">
                <i>DK</i>
                <span>Docker Non-Root<small>Read-only rootfs &amp; batas CPU/RAM</small></span>
              </button>
              <button type="button" className="plat" data-plat="2">
                <i>MD</i>
                <span>Midtrans Billing<small>Webhook idempotent &amp; auto-renewal</small></span>
              </button>
            </div>

            {/* Card 2: Live Resource Meters */}
            <div className="card sheen rv" style={{"--d": ".1s"} as CSSProperties}>
              <h3>Batas resource terkontrol</h3>
              <p>Kapasitas VPS (4 vCPU / 8 GB RAM) dipantau ketat agar tidak overselling.</p>

              <div className="meter-row"><span>Alokasi RAM</span><b id="ramPct">42%</b></div>
              <div className="meter"><span id="ramBar" style={{"--w": "42%"} as CSSProperties}></span></div>

              <div className="meter-row"><span>Beban CPU</span><b id="cpuPct">28%</b></div>
              <div className="meter"><span id="cpuBar" style={{"--w": "28%"} as CSSProperties}></span></div>

              <h3 style={{"marginTop": "20px"} as CSSProperties}>Auto-reconnect &amp; rekonsiliasi</h3>
              <p>Jika bot terputus atau VPS reboot, agent otomatis menyalakan ulang hanya instance yang masih aktif berlangganan.</p>
            </div>

            {/* Card 3: Interactive 3D Isometric Stack */}
            <div className="card sheen rv" style={{"--d": ".2s"} as CSSProperties}>
              <h3>Isolasi penuh per tenant</h3>
              <p>Tanpa file manager, upload script bebas, atau akses ke session milik user lain.</p>
              <div className="stack" id="isoStack" aria-hidden="true">
                <div className="stack-inner" id="isoInner">
                  <i style={{"--y": "36px", "--d": "0s"} as CSSProperties}>Volume</i>
                  <i style={{"--y": "10px", "--d": ".35s"} as CSSProperties}>Docker</i>
                  <i style={{"--y": "-16px", "--d": ".7s"} as CSSProperties}>zCloud</i>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. ELECTRIC BLUE DASHBOARD */}
      <section className="dash" id="pantau">
        <div className="wrap">
          <div className="center rv">
            <h2>Contoh pemantauan<br /><em>kondisi bot</em></h2>
            <p className="sub">Status langganan, container Docker, dan koneksi WhatsApp dipisahkan agar pemantauan selalu akurat.</p>
          </div>

          <div className="panel rv">
            <div className="panel-top">
              <div className="tabs" role="tablist">
                <button type="button" role="tab" aria-selected="true" data-k="0">Pesan</button>
                <button type="button" role="tab" aria-selected="false" data-k="1">Memori</button>
                <button type="button" role="tab" aria-selected="false" data-k="2">Billing IDR</button>
              </div>
              <div className="bar-badge" id="barBadge">Sab • 1.284 pesan</div>
            </div>

            <div className="pgrid">
              <div className="donut">
                <p id="dl">Pesan hari ini</p>
                <svg viewBox="0 0 100 100" role="img" aria-label="Grafik lingkaran metrik">
                  <circle cx="50" cy="50" r="42" stroke="#e6ecf8" />
                  <circle className="arc" id="arc" cx="50" cy="50" r="42" />
                  <text id="dv" x="50" y="55" textAnchor="middle">1.284</text>
                </svg>
                <div className="donut-foot">
                  <span id="dfLeft">State: <b>Connected</b></span>
                  <span id="dfRight"><b>+18.2%</b></span>
                </div>
              </div>
              <div className="bars" id="bars"></div>
            </div>

            <div className="note">
              <span>Klik batang hari untuk melihat detail metrik.</span>
              <span>Data simulasi panel • Node Ubuntu 24.04 LTS</span>
            </div>
          </div>
        </div>
      </section>

      {/* 6. DARK OPERATIONS, CONSOLE & ROADMAP */}
      <section className="dark" id="deploy">
        <div className="wrap">
          <div className="center rv">
            <h2>Simulasi deploy<br /><em>dari bayar ke pairing</em></h2>
          </div>

          <div className="dgrid">
            {/* Top Left: Interactive Read-Only Console */}
            <div className="dcard sheen rv">
              <div className="dcard-head">
                <h3>Contoh konsol read-only</h3>
                <div style={{"display": "flex", "flexWrap": "wrap", "gap": "6px"} as CSSProperties}>
                  <button type="button" className="mini-btn" id="btnPairCode">Kode pairing</button>
                  <button type="button" className="mini-btn" id="btnPairQr">Pindai QR</button>
                  <button type="button" className="mini-btn" id="btnReplayLog">Replay</button>
                </div>
              </div>
              <div className="term" id="term" aria-label="Contoh log provisioning dan runtime bot"></div>
              <p id="pairDemo" role="status">Pilih metode untuk melihat langkah pairing.</p>
            </div>

            {/* Top Right: 3-Step Automated Flow */}
            <div className="dcard blue rv" style={{"--d": ".1s"} as CSSProperties}>
              <h3 style={{"marginBottom": "14px"} as CSSProperties}>Alur otomatis</h3>
              <div className="plat on"><i>1</i><span>Pilih paket &amp; selesaikan invoice Midtrans</span></div>
              <div className="plat on"><i>2</i><span>BullMQ + Docker Agent buat container &amp; volume</span></div>
              <div className="plat on"><i>3</i><span>Pairing QR/Code di panel — bot langsung online</span></div>
            </div>

            {/* Bottom Left: Customer Power Control Card */}
            <div className="dcard sheen rv">
              <div className="dcard-head" style={{"marginBottom": "4px"} as CSSProperties}>
                <h3>Kontrol instan dari panel</h3>
                <span style={{"fontSize": "11.5px", "color": "#7dd3fc"} as CSSProperties}>Tanpa SSH</span>
              </div>
              <p>Start, stop, atau restart tiap bot secara terpisah tanpa memengaruhi instance lain.</p>
              <div className="ctrl-list" id="ctrlList"></div>
            </div>

            {/* Bottom Right: Live Vertical-Reel Odometer */}
            <div className="dcard lite rv" style={{"--d": ".1s"} as CSSProperties}>
              <h3>Event bot diproses (contoh)</h3>
              <p>Log token &amp; session otomatis diredaksi sebelum masuk stream WebSocket.</p>
              <div className="digits" id="digits" data-v="7495228"></div>
              <div className="odo-foot">
                <span>Session terenkripsi di volume terpisah</span>
                <span style={{"color": "#1d4ed8", "fontWeight": "600"} as CSSProperties}>Grace period 7 hari</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 7. USE-CASES RAIL */}
      <section className="trust">
        <div className="wrap">
          <div className="rv"><h2><em>Dipakai untuk</em><br />kebutuhan nyata</h2></div>
          <div className="rail" id="rail" tabIndex={0}>
            <article className="sheen"><small>Toko Online</small><h3>CS &amp; Katalog Otomatis</h3><p>Balas pesanan, cek stok, dan kirim invoice tanpa takut nomor disconnect saat laptop mati.</p></article>
            <article className="sheen"><small>Komunitas</small><h3>Moderasi Grup WA</h3><p>Sambut member baru, filter tautan spam, dan jalankan perintah grup 24 jam penuh.</p></article>
            <article className="sheen"><small>Operasional</small><h3>Notifikasi &amp; Alert</h3><p>Kirim pengingat jadwal, status server, atau laporan harian langsung ke grup tim.</p></article>
            <article className="sheen"><small>Edukasi</small><h3>Grup Kelas &amp; Tugas</h3><p>Rekap jadwal pelajaran dan pengingat tenggat tugas secara terjadwal dan ringan.</p></article>
            <article className="sheen"><small>Reseller</small><h3>Multi-Instance Terpisah</h3><p>Satu akun customer bisa mengelola beberapa bot dengan batas CPU/RAM terisolasi.</p></article>
          </div>
          <div className="rail-bar" aria-hidden="true"><i id="railThumb"></i></div>
          <div className="arrows">
            <button type="button" className="btn" id="prev" aria-label="Sebelumnya">←</button>
            <button type="button" className="btn" id="next" aria-label="Berikutnya">→</button>
          </div>
        </div>
      </section>

      {/* PAKET HOSTING */}
      <section className="catalog" id="paket">
        <div className="wrap">
          <div className="center rv">
            <h2>Pilih paket untuk<br /><em>bot Anda</em></h2>
            <p className="sub">Coba zCloud gratis selama 3 hari dengan Play, atau pilih kapasitas dari paket bulanan.</p>
          </div>
          <div className="catalog-grid rv"><LandingPlans /></div>
          <p className="catalog-note center rv">Aktivasi paket tersedia saat pendaftaran dibuka.</p>
        </div>
      </section>

      {/* 8. FAQ */}
      <section className="faq" id="faq">
        <div className="wrap">
          <div className="center rv"><h2>Ada <em>pertanyaan?</em></h2></div>
          <div className="qa">
            <div className="q open rv">
              <button type="button" className="q-btn" aria-expanded="true">Apakah customer mendapat akses SSH atau source code bot?<span>+</span></button>
              <div className="a"><div><p>Tidak. zCloud adalah managed hosting penuh. Container berjalan non-root dengan read-only root filesystem, tanpa file manager, SFTP, atau shell Linux.</p></div></div>
            </div>
            <div className="q rv">
              <button type="button" className="q-btn" aria-expanded="false">Apakah bot tetap hidup kalau HP atau laptop mati?<span>+</span></button>
              <div className="a"><div><p>Ya. Bot berjalan di VPS Ubuntu 24.04 LTS dan session WhatsApp disimpan di persistent volume terenkripsi sehingga bertahan meski container atau VPS restart.</p></div></div>
            </div>
            <div className="q rv">
              <button type="button" className="q-btn" aria-expanded="false">Apa yang terjadi saat masa aktif habis (expired)?<span>+</span></button>
              <div className="a"><div><p>Container dihentikan otomatis dan tombol start dikunci. Session tetap disimpan selama grace period 7 hari agar perpanjangan tidak perlu pairing ulang.</p></div></div>
            </div>
            <div className="q rv">
              <button type="button" className="q-btn" aria-expanded="false">Apakah ada risiko pembatasan nomor WhatsApp?<span>+</span></button>
              <div className="a"><div><p>Ada. Baileys merupakan integrasi tidak resmi, jadi hindari aktivitas spam dan disarankan memakai nomor khusus untuk bot.</p></div></div>
            </div>
          </div>
        </div>
      </section>

      {/* 9. FINAL CTA + FOOTER */}
      <section className="end" id="mulai">
        <div className="wrap center" id="instalasi" style={{"scrollMarginTop": "100px"} as CSSProperties}>
          <div className="rv">
            <h2>Jalankan web awal<br /><em>di VPS kamu</em></h2>
            <p style={{"margin": "14px 0"} as CSSProperties}>Installer menyiapkan web dan reverse proxy Caddy di Ubuntu 24.04.</p>
            <a className="sec-link" href="https://github.com/syaizzx/zCloud#instalasi">Panduan instalasi di GitHub</a>
            <p style={{"marginTop": "26px"} as CSSProperties}>
              <a className="btn mag" href="/daftar">Daftar sekarang</a>
            </p>
          </div>

          <footer style={{"textAlign": "left"} as CSSProperties}>
            <div>
              <span className="logo"><i>z</i>zCloud</span>
              <p style={{"marginTop": "6px"} as CSSProperties}>Managed WhatsApp Bot Hosting &amp; Billing Platform.</p>
            </div>
            <div className="cols">
              <div><a href="#fitur">Fitur</a><a href="#pantau">Dashboard</a></div>
              <div><a href="#deploy">Deploy</a><a href="#faq">FAQ</a></div>
            </div>
            <button type="button" className="top-btn" id="toTop" aria-label="Kembali ke atas">↑</button>
            <p style={{"width": "100%", "opacity": ".65"} as CSSProperties}>© 2026 zCloud</p>
          </footer>
        </div>
      </section>
    </main>
  );
}
