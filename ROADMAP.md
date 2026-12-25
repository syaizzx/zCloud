# zCloud — Development Roadmap

> All-in-One Managed WhatsApp Bot Hosting & Billing Platform

**Status:** Fondasi web, installer awal, dan pilot engine node | **Target awal:** Ubuntu 24.04 LTS, satu VPS, Docker Compose

Landing page, reverse proxy Caddy, dan health endpoint tersedia. Engine pilot memakai CLI operator dan SQLite untuk satu Docker Engine. CLI menyediakan alokasi CPU/RAM per paket, lifecycle container, dan runtime Baileys. Web Next.js menampilkan landing page, akun, dashboard, katalog, invoice pending, dan panel operator. API Fastify dan PostgreSQL/Prisma menyimpan akun, sesi, permintaan trial dan invoice. Penyediaan bot dari web serta pembayaran menyusul pada fase integrasi. Fase di bawah mencakup integrasi platform berikutnya.

## 1. Visi project

Platform hosting bot siap pakai dengan billing terintegrasi. Customer membeli instance bot, menghubungkan WhatsApp, dan mengelola lifecycle bot tanpa akses source code, filesystem, SSH, atau shell Linux.

- Satu VPS = satu deployment lengkap.
- Satu installer untuk seluruh komponen.
- Satu customer dapat memiliki beberapa instance bot.
- Satu instance memiliki satu session WhatsApp dan batas resource sendiri.
- Tidak bergantung pada Pterodactyl, Wings, atau panel billing eksternal.
- Tidak ada multi-node terpusat pada MVP. VPS tambahan merupakan deployment mandiri dengan database dan billing masing-masing.

**Fitur bot untuk pilot.** Usulannya adalah auto-reply FAQ menggunakan daftar pertanyaan dan jawaban bawaan. Uji dengan pesan dari akun uji yang terpisah. Setiap instance harus bisa membalas setelah terhubung dan kembali membalas setelah VPS reboot tanpa pairing ulang.

## 2. Arsitektur

```mermaid
flowchart TD
    U[Customer / Admin] --> C[Caddy HTTPS]
    C --> W[Web Panel]
    C --> A[Backend API + WebSocket]
    A --> P[(PostgreSQL)]
    A --> R[(Redis)]
    G[Payment Gateway] --> A
    R --> J[Job Worker]
    J --> D[Internal Docker Agent]
    D --> B1[Bot Instance A]
    D --> B2[Bot Instance B]
    B1 --> V1[(Session A)]
    B2 --> V2[(Session B)]
    D --> A
```

Semua komponen berada di VPS yang sama. Hanya reverse proxy membuka port publik 80/443. Database, Redis dan agent berada di jaringan internal. Docker agent adalah komponen berprivilege tinggi dan tidak boleh dapat diakses langsung dari browser atau container bot.

## 3. Technology stack

| Layer | Pilihan awal |
|---|---|
| Web | Next.js, TypeScript, Tailwind CSS, shadcn/ui |
| API | Fastify, TypeScript |
| Database | PostgreSQL + Prisma |
| Queue | Redis + BullMQ |
| Runtime agent | Node.js + Docker API |
| Bot | Baileys + Node.js |
| Console | WebSocket + xterm.js (read-only) |
| Deployment | Docker Compose + Bash |
| HTTPS | Caddy |
| Payment | Adapter gateway; Midtrans sebagai kandidat awal |
| Repository | pnpm workspace monorepo |

Gunakan versi dependency yang dikunci dan image bertag versi/digest. Pemilihan gateway final bergantung pada persetujuan merchant dan biaya transaksi.

## 4. Struktur repository

```text
zcloud/
├── apps/
│   ├── web/                 # Customer & admin dashboard
│   ├── api/                 # Auth, billing, instance API
│   ├── worker/              # Provisioning & scheduled jobs
│   └── agent/               # Internal Docker lifecycle service
├── bots/
│   └── whatsapp/            # Baileys runtime
│       ├── src/
│       └── Dockerfile
├── packages/
│   ├── database/            # Prisma schema & migrations
│   ├── shared/              # Types & validation
│   └── bot-sdk/             # Runtime events & approved commands
├── infra/
│   ├── compose.yml
│   ├── Caddyfile
│   └── backup/
├── scripts/
│   ├── install.sh
│   ├── update.sh
│   ├── backup.sh
│   └── restore.sh
├── .env.example
├── README.md
└── ROADMAP.md
```

Repositori dan source zCloud dipublikasikan di GitHub. Pisahkan kredensial deployment, akun gateway, sesi WhatsApp dan backup dari source yang dipublikasikan. Customer memakai panel dengan akses yang dibatasi per instance.

## 5. Fitur MVP

### Customer
- Register, login, reset password.
- Pilih paket, checkout, invoice, status pembayaran dan renewal.
- Daftar instance, status runtime, status koneksi WhatsApp, dan masa aktif.
- Start, stop, restart, dan live console read-only.
- Hubungkan WhatsApp dengan salah satu dari dua metode, **Kode pairing** atau **Pindai QR**. Putuskan tautan sesi dengan konfirmasi.
- Tidak ada file manager, upload script, SSH, SFTP atau terminal shell.

### Admin
- Lihat kapasitas VPS, daftar instance, status pembayaran dan status subscription.
- Kelola paket, suspend atau unsuspend instance, tangani provisioning gagal dan refund, serta catat operasi admin di audit log.
- Pantau job gagal, jalankan retry, dan periksa hasil backup.

Grafik resource per instance, statistik pendapatan, input command bot, dan konfigurasi gateway serta versi bot lewat panel dijadwalkan setelah closed beta. Selama pilot, operator mengelola konfigurasi gateway dan versi bot melalui konfigurasi deployment.

## 6. Data model

| Entity | Data utama |
|---|---|
| User | id, email, passwordHash, role, status |
| Plan | name, priceIDR, period, cpuLimit, ramLimit, storageLimit |
| Order | userId, planId, status, idempotencyKey |
| Invoice | orderId/subscriptionId, amountIDR, dueAt, status |
| Payment | invoiceId, provider, externalId, status, paidAt |
| Refund | paymentId, reason, status, providerRefundId |
| Subscription | userId, planId, startsAt, expiresAt, status |
| Instance | subscriptionId, runtimeId, imageVersion, desiredState, observedState |
| BotSession | instanceId, connectionStatus, encryptedStorageRef |
| ProvisionJob | instanceId, type, status, attempts, error |
| AuditLog | actorId, action, targetId, timestamp |
| WebhookEvent | provider, eventKey, processedAt |

Gunakan integer untuk nominal rupiah, UTC untuk timestamp, foreign key, unique constraint pada external payment/event ID, dan transaksi database untuk perubahan billing. Jangan menyimpan credential WhatsApp dalam log atau plaintext database.

## 7. Alur otomatis

```mermaid
flowchart TD
    A[Customer checkout] --> B[Invoice pending]
    B --> C[Payment gateway]
    C --> D[Webhook verified]
    D --> E[Payment recorded once]
    E --> L{Capacity available?}
    L -->|Yes| F[Reserve capacity + enqueue job]
    L -->|No| M[Refund pending]
    F --> G[Create volume and container]
    G --> H[Health check]
    H --> I[Instance ready]
    I --> J{WhatsApp setup method}
    J -->|Pairing code| N[Enter code in WhatsApp]
    J -->|QR| O[Scan QR in WhatsApp]
    N --> K[Bot connected]
    O --> K
```

- Checkout memeriksa kapasitas dan membuat reservasi dengan TTL. Untuk pembelian instance baru, pembayaran terverifikasi mengonversi reservasi yang masih valid menjadi alokasi secara atomik. Jika reservasi sudah berakhir, coba alokasikan slot baru secara atomik.
- Verifikasi signature, nominal, order ID dan status pembayaran ke provider. Gunakan hasil verifikasi provider sebagai sumber status pembayaran.
- Jika pembayaran valid sudah diterima dan slot habis, simpan pembayaran dan buat satu permintaan refund penuh dalam transaksi yang sama. Tampilkan **Refund diproses** hingga provider mengonfirmasi pengembalian dana. Usulan untuk pilot adalah admin memulai refund paling lambat satu hari kerja. Waktu dana masuk mengikuti metode pembayaran dan estimasi provider. Refund gagal masuk antrean tindak lanjut admin.
- Pemrosesan webhook berulang harus menghasilkan paling banyak satu alokasi dan satu instance per pembelian, atau satu permintaan refund ketika slot habis. Gunakan transactional outbox atau rekonsiliasi job yang tahan crash. Rekonsiliasi status ke provider sebelum mengulang permintaan refund yang hasilnya belum diketahui.
- Jika provisioning gagal, lakukan retry terbatas, tampilkan status gagal dan beri admin jalur pemulihan atau refund. Pertahankan riwayat invoice dan pembayaran.
- Masa aktif pembelian awal dimulai saat instance berhasil siap. Renewal aktif memperpanjang expiry lama; renewal setelah expiry dimulai saat aktivasi kembali.
- Expired: hentikan container dan blokir start/restart. Session dipertahankan selama grace period (usulan 7 hari), kemudian dihapus sesuai kebijakan yang diumumkan.
- Restart VPS: rekonsiliasi database dengan Docker, hanya jalankan instance yang masih berhak aktif dan memiliki desired state running.

### State machine

- Invoice: `pending → paid | expired | cancelled`. Pembayaran valid yang baru terkonfirmasi setelah invoice kedaluwarsa dapat mengubah `expired → paid`. Invoice berubah dari `paid → refunded` setelah provider mengonfirmasi refund penuh.
- Refund: `pending → processing → succeeded | failed`. Admin dapat menindaklanjuti `failed → processing` setelah rekonsiliasi dengan provider.
- Subscription: `pending → active → expired/suspended → active | terminated`.
- Runtime: `provisioning → stopped → starting → running → stopping → stopped`; kegagalan dapat masuk `error`.
- WhatsApp: `unpaired → pairing → connected`. Pairing yang dibatalkan atau kedaluwarsa kembali ke `unpaired`. Koneksi yang terputus sementara dapat pulih dari `disconnected → connected` memakai sesi tersimpan. Status `logged_out` memerlukan pairing ulang.

Pisahkan status subscription, container dan WhatsApp agar container running tidak otomatis berarti WhatsApp connected.

### Menghubungkan WhatsApp

1. **Kode pairing.** Customer memasukkan nomor WhatsApp dalam format internasional di panel. Runtime menghasilkan kode sementara. Customer memilih tautkan dengan nomor telepon di menu **Perangkat tertaut** pada WhatsApp, lalu memasukkan kode yang ditampilkan panel.
2. **Pindai QR.** Runtime menampilkan QR sementara di panel. Customer membuka **Perangkat tertaut** di WhatsApp, memilih **Tautkan perangkat**, lalu memindai QR.

Kedua metode mengarah ke satu sesi WhatsApp per instance. Izinkan satu percobaan aktif per instance. Pergantian metode atau pembatalan menutup percobaan lama di runtime. Event dari percobaan lama diabaikan dan sesi baru hanya disimpan setelah koneksi terkonfirmasi untuk percobaan aktif. Panel menampilkan masa berlaku yang dilaporkan runtime dan memberi opsi untuk meminta kode atau QR baru setelah kedaluwarsa. Customer harus memutuskan tautan dengan konfirmasi sebelum mengganti akun yang sudah terhubung.

## 8. API minimum

| Method | Endpoint | Fungsi |
|---|---|---|
| POST | /auth/register | Register |
| POST | /auth/login | Login |
| GET | /plans | Daftar paket |
| POST | /orders | Checkout |
| GET | /invoices/:id | Detail invoice |
| POST | /webhooks/payments/:provider | Payment webhook |
| GET | /instances | Instance milik user |
| GET | /instances/:id | Status dan resource |
| POST | /instances/:id/power | start/stop/restart |
| POST | /instances/:id/pairing | Mulai atau ganti metode pairing. Gunakan `method: "code"` dengan nomor internasional atau `method: "qr"` |
| GET | /instances/:id/pairing | Ambil status percobaan aktif dan kode atau QR yang masih berlaku |
| DELETE | /instances/:id/pairing | Batalkan percobaan aktif |
| POST | /instances/:id/unlink | Hapus session setelah konfirmasi |
| WS | /instances/:id/console | Stream log terotorisasi |
| GET | /admin/system | Kapasitas VPS |
| POST | /admin/instances/:id/suspend | Suspend |

Setiap akses instance wajib memeriksa ownership dan hak subscription di server. Terapkan rate limit pada endpoint pairing dan gunakan `Cache-Control: no-store` untuk respons yang memuat kode pairing atau QR. WebSocket wajib memeriksa origin, autentikasi, ownership dan expiry, lalu memutus stream saat akses dicabut. Agent menerima operasi terstruktur serta image dan konfigurasi yang diizinkan.

## 9. Roadmap implementasi

### Phase 0 — Foundation
- [ ] Inisialisasi monorepo dan TypeScript strict.
- [ ] Buat Compose development untuk PostgreSQL, Redis, API, worker, agent dan web.
- [ ] Prisma migration, seed admin aman, konfigurasi environment tervalidasi.
- [ ] CI: lint, typecheck, unit test, build dan dependency scan.
- **Done:** seluruh service dapat berjalan dari satu Compose project.

### Phase 1 — Bot engine & isolation
- [ ] Buat image Baileys dari source publik dengan versi dependency terkunci.
- [ ] Implementasikan kode pairing dan pemindaian QR, termasuk kedaluwarsa, pembatalan, dan pergantian metode.
- [ ] Implementasikan auto-reply FAQ untuk pilot, reconnect dengan exponential backoff, dan graceful shutdown.
- [ ] Persistent session per instance dan event status terstruktur.
- [ ] Health check, log sanitization, resource limits dan non-root runtime.
- [ ] Uji dua instance dengan akun berbeda. Hubungkan satu lewat kode pairing dan satu lewat QR. Kirim pertanyaan uji sebelum dan sesudah restart serta setelah koneksi jaringan pulih.
- **Done:** kedua bot membalas secara independen dan sesi bertahan setelah restart tanpa pairing ulang.

### Phase 2 — Provisioning & agent
- [ ] Implement create/start/stop/restart/delete/inspect/logs/stats.
- [ ] Resource reservation, queue, retry, idempotency dan reconciliation.
- [ ] Gunakan volume unik dan nama container internal berdasarkan ID.
- [ ] Tolak image, mount, privileged flag, command dan network yang tidak diizinkan.
- [ ] Uji crash worker dan reboot VPS.
- **Done:** instance dibuat otomatis tanpa akses Docker dari customer.

### Phase 3 — Authentication & dashboard
- [ ] Auth, role customer/admin, password reset, rate limit dan secure cookie.
- [ ] Dashboard customer dengan detail instance, power control dan live console read-only.
- [ ] UI untuk kode pairing dan pindai QR, status koneksi WhatsApp, masa berlaku, coba lagi, pembatalan, dan unlink dengan konfirmasi.
- [ ] Dashboard admin ringkas untuk kapasitas, instance, paket dan job gagal.
- [ ] Uji akses lintas akun pada instance, pairing dan WebSocket.
- **Done:** customer hanya dapat mengelola instance miliknya.

### Phase 4 — Billing & subscription
- [ ] Paket, order, invoice dan payment adapter.
- [ ] Integrasi gateway sandbox dan webhook terverifikasi.
- [ ] Pembayaran terverifikasi memicu provisioning jika slot tersedia. Tambahkan retry provisioning dan alur refund penuh saat pembayaran valid masuk ketika slot habis.
- [ ] Renewal, expiry, suspend, grace period dan cleanup.
- [ ] Uji webhook duplikat, nominal salah, dan pembayaran setelah reservasi berakhir saat slot masih tersedia maupun saat kapasitas penuh. Uji pengulangan webhook dan rekonsiliasi refund pada skenario kapasitas penuh.
- **Done:** transaksi sandbox menghasilkan tepat satu instance siap dihubungkan jika slot tersedia. Pembayaran valid saat slot habis menghasilkan tepat satu permintaan refund yang dapat diproses admin.

### Phase 5 — All-in-One installer
- [ ] Validasi OS, arsitektur CPU, RAM, disk, domain dan port.
- [ ] Instal Docker Engine dan Compose plugin bila belum tersedia.
- [ ] Buat secret acak, konfigurasi HTTPS dan akun admin awal.
- [ ] Build image dari checkout atau pull image publik versi tetap, jalankan migration dan mulai seluruh service.
- [ ] Health check akhir, tampilkan URL panel dan prosedur login awal.
- [ ] Installer idempotent, tidak menimpa database atau secret existing.
- [ ] Update, backup, restore dan rollback yang terdokumentasi.
- **Done:** VPS Ubuntu bersih dapat menjalankan seluruh platform melalui satu installer; instalasi ulang tidak merusak data.

### Phase 6 — Production hardening & launch
- [ ] Uji beban dengan bot dan traffic realistis; tentukan batas kapasitas aktual.
- [ ] Backup terenkripsi off-site dan uji restore pada VPS baru.
- [ ] Monitoring CPU/RAM/disk, queue, error, uptime dan koneksi bot.
- [ ] Security review, isolasi tenant, secret rotation dan log retention.
- [ ] Kebijakan penggunaan, privasi, refund, retention dan risiko Baileys.
- [ ] Closed beta sebelum membuka penjualan umum. Ukur provisioning, kapasitas aktif dan pemulihan terhadap target pilot di bagian 12.
- **Done:** seluruh acceptance test lulus, target pilot dievaluasi, dan pemulihan backup terbukti.

## 10. One-click deployment

Target UX (contoh rancangan, URL belum tersedia):

```bash
curl -fsSLo install.sh https://example.com/install.sh
# Verifikasi checksum/signature release dari sumber tepercaya sebelum eksekusi.
sudo bash install.sh
```

Installer produksi akan menerima domain dan konfigurasi akun admin awal. DNS harus sudah mengarah ke VPS, port 80/443 tersedia, dan gateway merchant perlu dikonfigurasi sebelum pembayaran nyata dapat diterima. Installer tidak dapat mengotomatisasi persetujuan merchant atau menjamin penerbitan TLS jika DNS salah.

Lokasi deployment usulan: `/opt/zcloud`. Data disimpan di persistent volumes, bukan di filesystem container sementara. Update tidak boleh menghapus volume. Backup database, session dan konfigurasi secara konsisten; simpan encryption key terpisah dan aman. Rollback image tidak otomatis membalik migration database yang inkompatibel.

## 11. Security & capacity

- Bot container non-root, read-only root filesystem, writable volume hanya untuk data/session, tmpfs jika dibutuhkan, drop capabilities, no-new-privileges, PID/CPU/RAM limit, tanpa Docker socket atau host mounts.
- Batasi akses jaringan bot ke service internal; jangan publikasikan port bot ke internet. Gunakan network policy/firewall yang sesuai Docker.
- Docker agent bersifat setara privilege host; isolasi agent, autentikasi komunikasi internal, validasi semua request dan audit operasi.
- Batasi log dan redaksi kode pairing, payload QR, nomor WhatsApp untuk pairing, kredensial sesi, token dan pesan sensitif. Sajikan kode atau QR hanya lewat endpoint pairing terotorisasi selama masih berlaku.
- Enkripsi session dan backup, gunakan HTTPS, secret file permission ketat, serta MFA admin sebelum produksi.
- Batasi spam, penyalahgunaan, reconnect storm dan request rate. Baileys merupakan integrasi tidak resmi; risiko perubahan protokol dan pembatasan akun tetap ada.
- Kapasitas awal usulan: VPS 4 vCPU, 8 GB RAM, SSD 80 GB. Sisihkan minimal 25% RAM atau kebutuhan sistem terukur (mana lebih besar); kapasitas juga dibatasi CPU, disk, dan hasil load test. Jangan menjual slot berdasarkan RAM saja.
- All-in-One memiliki single point of failure: satu VPS mati berarti panel, billing dan bot ikut terdampak. Backup off-site dan prosedur restore wajib; bukan high availability.

## 12. Acceptance criteria MVP

- [ ] Instalasi pada VPS bersih berhasil dengan satu installer.
- [ ] Customer membayar invoice sandbox saat slot tersedia dan instance otomatis siap dihubungkan.
- [ ] Webhook yang dikirim ulang tidak menggandakan instance.
- [ ] Dua customer uji dapat menghubungkan akun WhatsApp berbeda, satu lewat kode pairing dan satu lewat pemindaian QR. Masing-masing bot menjawab pertanyaan FAQ uji.
- [ ] Percobaan pairing kedaluwarsa, dibatalkan atau diganti metode dapat diulang dengan aman. Hanya satu sesi aktif per instance. Unlink dengan konfirmasi menghapus sesi dan memungkinkan penghubungan ulang.
- [ ] Customer dapat start, stop, restart dan melihat log instancenya sendiri. Pengujian lintas akun menolak akses ke kode pairing, QR, log dan sesi milik customer lain.
- [ ] Customer tidak mendapat akses shell atau filesystem server melalui panel.
- [ ] Kedua bot kembali menjawab pertanyaan FAQ setelah restart container dan VPS tanpa pairing ulang.
- [ ] Subscription expired tidak dapat menyalakan bot.
- [ ] Pembayaran valid setelah reservasi habis menghasilkan satu instance jika slot tersedia. Saat slot habis, pembayaran tercatat, satu refund penuh dijadwalkan, statusnya terlihat di panel, dan webhook ulang tidak menggandakan refund.
- [ ] Backup berhasil dipulihkan pada VPS bersih.
- [ ] Update mempertahankan data dan instance.

### Target awal closed beta (usulan)

| Metrik | Target untuk diuji |
|---|---|
| Waktu provisioning | Maksimal 60 detik untuk setidaknya 95% percobaan pada beban pilot, sejak pembayaran terverifikasi hingga instance siap dihubungkan. Ukur pada VPS dengan image bot sudah tersedia. |
| Kapasitas aktif | Uji 10 bot terhubung secara bersamaan selama 60 menit pada VPS 4 vCPU / 8 GB RAM dengan traffic FAQ yang mewakili pilot. Semua bot harus tetap responsif tanpa OOM dan penggunaan RAM total harus menyisakan cadangan yang ditetapkan di bagian 11. |
| Waktu pemulihan | Maksimal 2 jam sejak proses restore ke VPS bersih dimulai hingga panel bisa diakses, data billing terverifikasi, dan kedua bot uji kembali terhubung. |

Angka ini adalah target pengujian. Gunakan hasil pengukuran untuk menetapkan kapasitas yang dapat dijual dan sasaran layanan.

## 13. Di luar scope MVP

Multi-node terpusat, HA, Kubernetes, reseller, marketplace script, custom upload, SSH/SFTP, file manager, Telegram/Discord, auto-scaling dan pembuatan VPS via provider API. Tambahkan hanya setelah core stabil. Template runtime dapat dibuat generik tanpa membangun semua integrasi sejak awal.

## 14. Prioritas pertama

Gunakan Compose All-in-One sejak Phase 0. Bangun satu image bot dan buat dua instance melalui Docker agent. Hubungkan akun pertama dengan kode pairing dan akun kedua dengan pemindaian QR. Buktikan keduanya bisa menjawab FAQ, pulih setelah reboot, dan punya log serta kontrol daya masing-masing. Setelah alur ini stabil, hubungkan billing dan lanjutkan installer produksi.

Keputusan yang masih perlu dikonfirmasi mencakup isi FAQ pilot dan fitur bot untuk penjualan umum, harga paket, gateway pembayaran, kebijakan retention dan refund, domain, spesifikasi VPS, serta target closed beta. Seluruh target di roadmap ini menunggu hasil pengujian.
