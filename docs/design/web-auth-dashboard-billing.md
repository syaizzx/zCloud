# Desain Web zCloud — Auth, Dashboard & Billing

> Dokumen desain awal untuk sistem **Register & Login**, **Dashboard Customer**, dan **Billing** zCloud menggunakan **PostgreSQL + Prisma** sebagai service internal Docker Compose pada satu VPS.

Status: **Draft desain (siap direview sebelum implementasi)**

---

## 1. Tujuan & Prinsip Desain

1. **Konsisten dengan brand zCloud** yang sudah ada pada [index.html](../../web/index.html) dan [style.css](../../web/style.css): palet navy (`#020a22`), ink (`#0b1430`), paper (`#fbfcff`), aksen biru (`#1948c8` / `#2f8cf0`), serta tipografi `Inter`, `Instrument Serif` (aksen miring), dan `JetBrains Mono` (konsol, ID invoice, kode pairing).
2. **Satu VPS, satu Docker Compose** sesuai [ROADMAP.md](../../ROADMAP.md): PostgreSQL berjalan sebagai service **internal** tanpa membuka port publik `5432` ke internet.
3. **Database bertahap (extensible)**:
   - **Tahap 1 (Fondasi Web)**: tabel akun (`User`), sesi login (`Session`), dan katalog paket (`Plan`).
   - **Tahap 2 (Trial Play & Billing)**: status trial Play, langganan (`Subscription`), pesanan (`Order`), tagihan (`Invoice`), pembayaran (`Payment`), pengembalian dana (`Refund`), dan idempotensi webhook (`WebhookEvent`).
   - **Tahap 3 (Runtime Instance)**: terhubung ke `Instance`, `BotSession`, `ProvisionJob`, dan `AuditLog` sesuai roadmap.
4. **Kejelasan status**: status **Langganan**, **Container Docker**, dan **Koneksi WhatsApp** selalu dipisahkan agar `container running` tidak dianggap otomatis `WhatsApp connected`.

---

## 2. Arsitektur Layanan (Satu VPS)

```mermaid
flowchart TD
    U[Customer / Admin Browser] -->|HTTPS 443| C[Caddy Reverse Proxy]
    C -->|/| W[Web Panel + Auth API]
    W -->|DATABASE_URL via internal net| P[(PostgreSQL Internal)]
    G[Payment Gateway / Midtrans] -->|Webhook HTTPS| C
    C -->|/webhooks/payments| W
    P --- V[(Volume: pg_data)]
```

### Aturan Jaringan & Keamanan Docker Compose
- Hanya `proxy` (Caddy) yang membuka port publik `80/443`.
- Service `postgres` berada di jaringan internal (`internal: true`) sehingga **tidak punya akses keluar** dan **tidak dapat diakses dari internet**.
- Data database disimpan di named volume `pg_data` agar aman saat container di-build ulang atau di-update.
- Kredensial (`POSTGRES_PASSWORD`, `DATABASE_URL`, `SESSION_SECRET`) berasal dari `.env` di VPS, bukan di repository Git.
- Contoh konfigurasi tersedia di [compose.postgres.example.yml](./compose.postgres.example.yml).

---

## 3. Desain Database (PostgreSQL + Prisma)

Lihat skema lengkap di [schema.prisma](./schema.prisma).

### Tahap 1 — Tabel Inti (Mulai dari Sini)

| Model | Fungsi Utama | Catatan Desain |
|---|---|---|
| `User` | Akun customer & admin | `email` unik (lowercase), `passwordHash` (scrypt/Argon2id), `name`, `role` (`CUSTOMER`/`ADMIN`), `status` (`ACTIVE`/`SUSPENDED`), `emailVerifiedAt`. |
| `Session` | Sesi login server-side | Token mentah hanya dikirim via cookie `HttpOnly`. Database menyimpan `tokenHash` (SHA-256), `expiresAt`, `revokedAt`, `userAgent`, `ipAddress`. Mudah mencabut sesi dari semua perangkat. |
| `Plan` | Katalog paket hosting | `slug` (`play`, `starter`, `medium`, `high`), `name`, `priceIDR` (integer rupiah), `durationDays` (`3` untuk Play, `30` untuk bulanan), `cpuMilli` (`250`, `500`, `1000`, `2000`), `memoryMiB` (`256`, `512`, `1024`, `2048`), `isTrial`, `isActive`, `sortOrder`. |

### Tahap 2 — Trial Play, Langganan, Invoice & Pembayaran

| Model | Fungsi Utama | Catatan Desain |
|---|---|---|
| `TrialClaim` | Mencegah klaim ganda trial **Play** | Relasi `userId` unik (`@unique`) sehingga 1 akun hanya bisa klaim 1× trial Play 3 hari. Menyimpan `claimedAt`, `expiresAt`, `status` (`ACTIVE`/`EXPIRED`/`CONVERTED`). |
| `Order` | Niat pembelian / perpanjangan paket | Menyimpan `userId`, `planId`, `type` (`NEW`/`RENEWAL`), `status`, dan `idempotencyKey` unik agar double-click checkout tidak membuat tagihan ganda. |
| `Subscription` | Masa aktif layanan customer | `status`: `PENDING` → `ACTIVE` → `EXPIRED`/`SUSPENDED` → `ACTIVE`/`TERMINATED`. Menyimpan `startsAt`, `expiresAt`, `graceEndsAt` (usulan 7 hari setelah expired). |
| `Invoice` | Tagihan dalam integer rupiah | `number` unik (mis. `INV-2026-0001`), `amountIDR`, `dueAt`, `paidAt`, `status`: `PENDING` → `PAID`/`EXPIRED`/`CANCELLED`/`REFUNDED`. |
| `Payment` | Catatan transaksi dari gateway | `provider` (`midtrans`), `externalId` unik, `method`, `amountIDR`, `status`, `rawPayload` (disaring dari rahasia). |
| `Refund` | Permintaan refund penuh otomatis | Dibuat atomik dalam transaksi yang sama jika pembayaran valid masuk saat kapasitas VPS penuh. `status`: `PENDING` → `PROCESSING` → `SUCCEEDED`/`FAILED`. |
| `WebhookEvent` | Idempotensi webhook gateway | Unique constraint pada `(provider, eventKey)` agar webhook ulang tidak pernah menggandakan pembayaran, langganan, atau refund. |
| `AuditLog` | Jejak aksi penting | Mencatat login sensitif, suspend, perubahan paket, dan tindak lanjut refund admin. |

> **Standar Data**: Semua nominal uang memakai `Int` rupiah (`priceIDR`, `amountIDR`), seluruh timestamp memakai UTC (`timestamptz`), dan transaksi database (`prisma.$transaction`) wajib dipakai untuk setiap perubahan status billing.

---

## 4. Desain Sistem Register & Login

### Alur Pengguna
1. **Landing → Daftar dengan konteks paket**:
   - Tombol pada kartu paket mengarah ke `/daftar?paket=play` atau `/daftar?paket=starter`.
   - Halaman daftar menampilkan ringkasan paket terpilih di kolom kiri (CPU, RAM, durasi, harga).
   - Validasi input: nama lengkap (min. 2 karakter), email valid (dinormalisasi lowercase), kata sandi (min. 8 karakter + indikator kekuatan).
2. **Submit Register**:
   - Cek keunikan email (pesan error generik & ramah jika sudah terdaftar).
   - Hash kata sandi menggunakan `Argon2id` (atau `scrypt` bawaan Node.js bila ingin minim native dependency).
   - Buat `User` + `Session` dalam satu transaksi, set cookie sesi (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`).
   - Jika `paket=play` dipilih dan user belum pernah klaim trial, arahkan ke `/dashboard?onboarding=play` (atau halaman konfirmasi aktivasi trial).
   - Jika paket berbayar dipilih, arahkan ke `/billing/checkout?paket=<slug>`.
3. **Login (`/masuk`)**:
   - Form email + kata sandi dengan opsi tampilkan/sembunyikan sandi.
   - Pesan error seragam: *"Email atau kata sandi tidak cocok."* (mencegah enumerasi akun).
   - Redirect ke parameter `next` yang tervalidasi (hanya path relatif internal) atau default `/dashboard`.
4. **Logout (`POST /auth/logout`)**:
   - Set `revokedAt` pada baris `Session` di PostgreSQL dan hapus cookie.
5. **Proteksi Keamanan**:
   - Rate limit per IP dan per email pada `/auth/register` dan `/auth/login`.
   - Proteksi CSRF via pengecekan `Origin`/`Host` + cookie `SameSite=Lax`.
   - Reset password disiapkan pada fase berikutnya dengan tabel `PasswordResetToken` (token hash + TTL 30 menit).

### State UI yang Harus Dirancang
- Default, Loading (tombol disabled + spinner), Error field inline, Error server/rate limit, Sukses redirect, dan Kartu ringkasan paket (Play gratis 3 hari vs paket berbayar).

---

## 5. Desain Sistem Dashboard Customer

### Tata Letak (Layout Shell)
- **Sidebar kiri** (collapse menjadi drawer/bottom-nav di layar mobile):
  - Brand `zCloud`
  - **Ringkasan** (`/dashboard`)
  - **Instance Bot** (`/dashboard/instances`)
  - **Billing & Paket** (`/dashboard/billing`)
  - **Invoice** (`/dashboard/invoices`)
  - **Akun & Keamanan** (`/dashboard/settings`)
  - Bagian bawah sidebar: identitas user + tombol **Keluar**
- **Header atas**: judul halaman, tombol cepat **+ Tambah Instance** (atau **Aktifkan Play** jika belum pernah klaim), serta indikator status layanan global.

### Halaman `/dashboard` (Ringkasan)
1. **Baris Metrik Ringkas (3–4 kartu)**:
   - Bot Aktif (mis. `1 / 1 running`)
   - Status WhatsApp (`Terhubung` / `Perlu pairing`)
   - Masa Aktif Berikutnya (mis. `Sisa 26 hari` atau `Trial 2 hari lagi`)
   - Tagihan Menunggu (`Rp0` atau badge kuning jika ada `INV` pending)
2. **Daftar Instance Bot**:
   Setiap kartu/baris instance **wajib** memisahkan 3 badge status:
   - **Langganan**: `Aktif` / `Trial Play` / `Grace Period` / `Expired`
   - **Container**: `Running` / `Stopped` / `Provisioning` / `Error`
   - **WhatsApp**: `Connected` / `Pairing` / `Disconnected` / `Unpaired`
   - Dilengkapi spesifikasi (`0,5 vCPU · 512 MiB RAM`), tombol aksi cepat (`Start`, `Stop`, `Restart`), dan tombol **Kelola**.
3. **Banner Kontekstual**:
   - Jika user baru & belum punya bot → kartu **Onboarding 3 langkah**: (1) Pilih paket / aktifkan Play 3 hari, (2) Tunggu container siap, (3) Hubungkan WhatsApp via Kode Pairing atau QR.
   - Jika ada invoice `pending` → banner pengingat dengan tombol **Lanjutkan Pembayaran**.
   - Jika subscription `expired` → banner merah/amber yang menjelaskan **grace period 7 hari** (container dihentikan, sesi WA tetap aman sementara).

### Halaman Detail Instance (`/dashboard/instances/:id`)
1. **Tab Kontrol & Status**:
   - Tombol `Start`, `Stop`, `Restart` (dinonaktifkan otomatis saat `subscription` berstatus `expired`/`suspended`).
   - Indikator masa aktif & tombol **Perpanjang**.
2. **Tab Koneksi WhatsApp**:
   - Switcher 2 metode: **Kode Pairing** (input nomor internasional `+62...`) dan **Pindai QR**.
   - Menampilkan hitung mundur masa berlaku kode/QR dari runtime + tombol **Minta ulang** & **Batalkan**.
   - Respons API pairing wajib memakai `Cache-Control: no-store`.
   - Tombol **Putuskan Tautan (Unlink)** membutuhkan dialog konfirmasi eksplisit sebelum menghapus sesi.
3. **Tab Konsol Read-Only**:
   - Tampilan terminal monospace (`JetBrains Mono`) berlatar `#04060c` dengan badge `Read-only · Token diredaksi`.
   - Tanpa input command, tanpa upload file, tanpa SSH/SFTP sesuai visi zCloud.

---

## 6. Desain Sistem Billing & Paket

### Katalog Paket (Sumber Tunggal dari Tabel `Plan`)
| Paket | Harga | Durasi | CPU | RAM | Catatan |
|---|---|---|---|---|---|
| **Play** | Rp0 | 3 hari | 0,25 vCPU | 256 MiB | 1× per akun (`TrialClaim`), untuk mencoba pairing & bot ringan. |
| **Starter** | Rp45.000 | 30 hari | 0,5 vCPU | 512 MiB | Rekomendasi utama (`plan-primary`). |
| **Medium** | Rp89.000 | 30 hari | 1 vCPU | 1 GiB | Untuk trafik percakapan lebih padat. |
| **High** | Rp159.000 | 30 hari | 2 vCPU | 2 GiB | Beban tinggi & kebutuhan integrasi. |

### Alur Checkout & Invoice
1. User memilih paket (baru atau perpanjangan) di `/dashboard/billing`.
2. Backend memeriksa kapasitas VPS dan membuat `Order` (dengan `idempotencyKey`) + `Invoice` berstatus `PENDING` dengan batas waktu bayar (`dueAt`).
3. Halaman **Detail Invoice** (`/dashboard/invoices/:id`) menampilkan:
   - Nomor invoice (`INV-YYYY-XXXX`), status badge, rincian paket, nominal rupiah (`Rp45.000`), batas waktu bayar.
   - Tombol **Bayar Sekarang** (adapter gateway, kandidat awal: Midtrans Snap/VA/QRIS).
   - Riwayat status pembayaran & tombol unduh/cetak ringkasan invoice.
4. **Webhook Terverifikasi**:
   - Cek signature, nominal, `orderId`, dan status ke provider.
   - Simpan `WebhookEvent` unik; jika duplikat, balas `200 OK` tanpa efek samping ganda.
   - Jika slot VPS tersedia → tandai invoice `PAID`, aktifkan/perpanjang `Subscription`, dan picu provisioning instance.
   - Jika pembayaran valid masuk saat slot penuh → tetap catat `Payment`, buat 1 `Refund` penuh berstatus `PENDING`, dan tampilkan status **Refund diproses** di halaman invoice user.

### Siklus Hidup Langganan
- **Aktif → Perpanjang**: menambah `+30 hari` dari `expiresAt` lama (tidak memotong sisa hari).
- **Expired**: container dihentikan otomatis, `start/restart` diblokir, sesi WA disimpan selama **grace period 7 hari**.
- **Perpanjang saat Grace Period**: langsung reaktivasi tanpa perlu pairing ulang.

---

## 7. Endpoint Minimum yang Direncanakan

| Method | Path | Fungsi |
|---|---|---|
| `POST` | `/auth/register` | Buat akun + sesi awal (opsional klaim trial Play) |
| `POST` | `/auth/login` | Verifikasi kredensial + buat `Session` |
| `POST` | `/auth/logout` | Revoke `Session` + hapus cookie |
| `GET` | `/auth/me` | Data user aktif + status `TrialClaim` |
| `GET` | `/plans` | Daftar paket aktif dari PostgreSQL |
| `GET` | `/dashboard/summary` | Ringkasan metrik untuk dashboard customer |
| `GET` | `/billing/subscriptions` | Daftar langganan user |
| `POST` | `/billing/orders` | Buat `Order` & `Invoice` (dengan `idempotencyKey`) |
| `GET` | `/billing/invoices` | Riwayat invoice user |
| `GET` | `/billing/invoices/:id` | Detail invoice & status pembayaran/refund |
| `POST` | `/webhooks/payments/:provider` | Receiver webhook terverifikasi & idempotent |

---

## 8. Artefak Desain dalam Branch Ini

- [web-auth-dashboard-billing.md](./web-auth-dashboard-billing.md) — Dokumen spesifikasi desain ini.
- [schema.prisma](./schema.prisma) — Draft skema Prisma untuk PostgreSQL (Tahap 1 & Tahap 2).
- [compose.postgres.example.yml](./compose.postgres.example.yml) — Draft service PostgreSQL internal di Docker Compose.
- [prototype.html](./prototype.html) — Prototipe visual interaktif (Register/Login, Dashboard Customer, Pairing QR/Kode, Billing & Invoice).
