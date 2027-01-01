# zCloud

> [!WARNING]
> **zCloud masih dalam tahap uji coba dan belum direkomendasikan untuk produksi.**
> Gunakan VPS khusus tanpa layanan penting lain, data uji, dan nomor WhatsApp khusus. Untuk pembayaran, gunakan Midtrans Sandbox.
>
> Agent memiliki akses penuh ke Docker socket. Jika penyerang menguasai agent, ia berpotensi menguasai seluruh VPS.
> Pemulihan ke VM terisolasi sudah diuji dengan data sintetis. Pemulihan di VPS eksternal dan penyambungan kembali sesi WhatsApp asli belum diuji. Simpan backup di luar VPS dan ikuti [panduan pemulihan](infra/restore.md).

zCloud menyediakan panel web untuk menjalankan bot WhatsApp. Operator memasang proyek bot, lalu pelanggan mengelola instance dan menghubungkan nomor WhatsApp miliknya dari web.

**Bot bawaan hanya contoh FAQ.** Setelah pairing, kirim `faq` atau `/faq` dari nomor lain lewat chat pribadi. Bot membalas “Halo! Ini bot FAQ uji zCloud.” Pesan lain dan pesan grup diabaikan. Untuk fitur lain, [pasang proyek bot sendiri](#pasang-proyek-bot).

**Risiko WhatsApp** — zCloud tidak menyertakan Baileys. Operator menyediakan sendiri pustaka WhatsApp yang kompatibel. Baileys adalah pustaka tidak resmi. WhatsApp dapat membatasi atau memblokir nomor yang terhubung. Untuk uji coba, gunakan nomor khusus.

## Fitur

- Hubungkan WhatsApp lewat QR atau kode pairing, kelola bot, baca log, dan pantau CPU serta RAM.
- Kelola trial, invoice, pembayaran manual atau Midtrans, perpanjangan, dan upgrade.
- Lindungi akun dengan verifikasi email, reset kata sandi mandiri, dan 2FA wajib untuk operator.

![Dashboard pelanggan dengan satu bot FAQ aktif dan ringkasan tagihan](docs/images/dashboard.png)

*Tangkapan layar panel lokal dengan data contoh.*

## Paket bawaan

| Paket | Harga | Masa aktif | vCPU | RAM | Disk |
|---|---:|---:|---:|---:|---:|
| Play | Gratis | 3 hari | 0,25 | 256 MiB | 512 MiB |
| Starter | Rp45.000 | 30 hari | 0,5 | 512 MiB | 1 GiB |
| Medium | Rp89.000 | 30 hari | 1 | 1 GiB | 2 GiB |
| High | Rp159.000 | 30 hari | 2 | 2 GiB | 4 GiB |

Setiap [paket awal](packages/database/prisma/seed.ts) mencakup satu sesi WhatsApp. Stok mengikuti kapasitas node.

## Arsitektur

```mermaid
flowchart LR
  Browser --> Caddy
  Caddy --> Web[Web Next.js]
  Caddy --> API[API Fastify]
  API --> PostgreSQL
  API --> Agent
  Agent --> SQLite
  Agent --> Docker
  Docker --> Bot[Container bot per instance]
  Bot --> Volume[Volume data per instance]
```

Pada mode domain, Caddy menangani HTTPS. Web menampilkan panel, API mengelola akun dan transaksi, lalu agent mengatur container Docker dan mencatat alokasi node di SQLite.

## Syarat VPS

- Gunakan Ubuntu 24.04 dengan Git. Untuk instalasi kecil, rekomendasi awalnya **2 vCPU, RAM 4 GiB, dan disk 40 GiB**. Ini perkiraan perencanaan. Sisakan CPU dan RAM untuk sistem, build, PostgreSQL, dan panel sebelum menghitung jumlah bot.
- Saat membuat pool XFS pertama kali, installer mengambil **sepertiga ruang kosong, maksimal 16 GiB**. Sebelum langkah ini harus tersedia **minimal 3840 MiB** agar pool mencapai 1280 MiB. Sediakan ruang tambahan untuk image Docker, build, log, dan backup.
- Pool otomatis memerlukan loop device dan XFS project quota. Anggaran volume bot sebesar 90% dari ukuran pool, termasuk volume arsip. Jika loop device tidak tersedia, ikuti [panduan mount XFS khusus](infra/security.md#firewall-dan-penyimpanan).

## Instalasi

Build pertama memerlukan akses ke registry Docker, npm, paket sistem, serta proxy dan basis data checksum modul Go. Compose membangun image dari PostgreSQL 16 Alpine dan mengompilasi ulang utilitas `gosu` dengan Go di tahap build terpisah. Go tidak perlu dipasang di VPS. Sebelum memperbarui instalasi, buat backup dan baca [pemeriksaan keamanan CI](CONTRIBUTING.md#audit-dependensi-rahasia-dan-image).

Untuk membuka panel dari HP, siapkan domain yang mengarah ke IP VPS dan buka port TCP 80 dan 443.

```bash
git clone https://github.com/syaizzx/zCloud.git
cd zCloud
```

### Pilih mode instalasi

| Mode | Perintah dari folder repositori | Yang tersedia |
|---|---|---|
| Demo lokal | `sudo bash install.sh --demo` | Panel di `http://127.0.0.1:3100` dengan database dan direktori baru. Gunakan akun sintetis. |
| Panel saja | `sudo bash install.sh --panel-only` | Web, API, Caddy dan PostgreSQL. Bisa diperbarui dan diaktifkan untuk hosting nanti. |
| Hosting WhatsApp | `sudo bash install.sh --whatsapp` | Panel, agent, XFS, firewall dan runtime bot pilihan operator. |

Demo dan panel memerlukan Docker Compose v2.24.4 atau lebih baru. Keduanya berjalan tanpa adapter, agent dan pool XFS. Pendaftaran tidak memakai hak trial. Pembelian, perpanjangan dan upgrade dinonaktifkan. `backup.sh` khusus untuk hosting dengan node. Sebelum mengubah panel, simpan dump PostgreSQL dan `.env` dalam penyimpanan terenkripsi.

Demo memakai jaringan internal untuk web, API dan database. Hanya Caddy yang menerbitkan port di loopback. Installer menampilkan folder demo yang berisi `admin.credentials`. Gunakan `--port` untuk menghindari benturan. Untuk menghentikan demo, masuk ke folder **demo** tersebut dan jalankan `sudo docker compose stop`. Demo tidak dapat diubah menjadi hosting.

### Aktifkan hosting dengan bot sendiri

[Siapkan adapter WhatsApp](bot/README.md#adapter-whatsapp) di `bot/baileys.mjs` beserta dependensi dan lockfile proyek. Gunakan VPS khusus dan hanya jalankan kode yang sudah ditinjau operator. Plugin bot dapat membaca sesi pelanggan. Dari checkout, gunakan perintah berikut untuk instalasi baru atau untuk mengaktifkan hosting pada panel yang sudah ada. Sertakan `--dir` yang sama jika sebelumnya memakai folder khusus.

```bash
sudo bash install.sh --whatsapp
```

Di terminal, pilih **Domain publik** untuk akses HTTPS dan masukkan domain tanpa awalan `https://`. Untuk tes dari VPS, pilih **Lokal** dan buka `http://127.0.0.1:3000`. Mode **IPv4 publik** menyediakan landing page melalui HTTP.

Masukkan email dan kata sandi operator saat diminta. Instalasi ulang menggunakan akun dan konfigurasi yang sudah tersimpan. Kalau memasang dengan opsi `--non-interactive` pada VPS baru, installer menyimpan kredensial awal di `/opt/zcloud/admin.credentials`.

### Aktivasi 2FA operator

Masuk dengan akun operator untuk membuka `/aktivasi-operator`. Panel admin memerlukan 2FA. Buat token di terminal VPS dari direktori deployment dan ganti alamat contoh dengan email operator.

```bash
cd /opt/zcloud
sudo docker compose exec -T api node apps/api/dist/admin-enrollment.js admin@contoh.com
```

Masukkan token dalam 15 menit, pindai QR dengan aplikasi authenticator, lalu masukkan kode enam digit. Masuk kembali dengan kode berikutnya untuk membuka `/panel`. Simpan token dan QR secara privat. Selanjutnya, [atur SMTP](infra/security.md#smtp-dan-verifikasi-pelanggan) untuk verifikasi email dan reset kata sandi.

## Pasang proyek bot

Langkah ini dilakukan operator di folder repositori.

1. Salin fitur, plugin, dan aset proyek bot ke folder [`bot/`](bot/).
2. Sambungkan fungsi penangan pesan dari proyekmu ke [`bot/index.mjs`](bot/index.mjs). Proyek yang saat ini dijalankan dengan perintahnya sendiri perlu disesuaikan lewat fungsi tersebut. Lihat [panduan integrasi bot](bot/README.md).
3. Jalankan `sudo bash install.sh --whatsapp` untuk memasukkan kode bot ke instalasi. Uji koneksi dan pesan pada nomor khusus QA sebelum menerima pelanggan.

Kode bot digunakan bersama. Konfigurasi, database lokal, dan sesi WhatsApp disimpan terpisah per instance. Gunakan `dataDir` saat kode bot membaca atau menulis database dan konfigurasi lokal.

## Trial dan pembayaran

Buka **Billing & Paket** untuk memulai Trial Play atau membeli paket. Trial diproses otomatis saat CPU, RAM, dan disk tersedia. Jika kapasitas penuh, klaim yang sudah tercatat menunggu. Bot yang siap muncul di **Instance Saya**.

Untuk pembayaran manual, operator mengonfirmasi invoice setelah dana diterima. Untuk Midtrans, buka **Panel Admin → Pengguna & Akses → Pembayaran Midtrans**, pilih Sandbox untuk pengujian, simpan Server Key, lalu salin **Payment Notification URL** dari panel ke dashboard Midtrans. Ikuti [panduan Midtrans](infra/security.md#pembayaran-midtrans) sebelum menerima pembayaran nyata.

Perpanjangan menambah masa aktif. Upgrade menghitung selisih harga untuk seluruh sisa hari tanpa mengubah tanggal berakhir. Lihat [contoh biaya, reservasi, refund, dan retensi](docs/billing.md).

## Hubungkan WhatsApp

Pelanggan buka **Instance Saya → pilih bot → WhatsApp**, lalu pilih salah satu metode.

- **Pindai QR**. Klik **Mulai pairing**, lalu pindai kode dari **Perangkat tertaut** di WhatsApp.
- **Kode pairing**. Masukkan nomor WhatsApp dengan kode negara, misalnya `+628123456789`. Masukkan kode yang ditampilkan web melalui menu tautkan dengan nomor telepon di WhatsApp.

Setelah status **Terhubung**, uji salah satu fitur proyek dari nomor lain. Penggunaan CPU dan RAM, log, serta tombol Start, Stop, dan Restart tersedia di halaman instance.

## Perbarui zCloud

Jalankan dari checkout branch yang sama di VPS.

```bash
git pull --ff-only && sudo bash install.sh
```

Jika instalasi awal memakai folder khusus, jalankan installer dengan opsi `--dir` yang sama. Tanpa opsi mode, installer mempertahankan mode panel atau hosting. Instalasi baru tanpa opsi mode dan instalasi versi lama memerlukan adapter. Installer menolak penggantian hosting dengan panel atau demo.

Installer memperbarui image bot yang sedang berjalan satu per satu sambil memakai kembali volume dan kunci sesi yang sama. Jika pemeriksaan kesehatan image baru gagal, installer mencoba menjalankan kembali image sebelumnya dan melaporkan instance yang gagal. Bot yang berhenti menggunakan image terbaru ketika dinyalakan.

## Backup dan pemulihan akun

Untuk [backup terjadwal dan pemantauan](infra/backup.md), tersedia timer systemd opsional. Arsip terenkripsi dikirim melalui SFTP dan diperiksa ulang. Mesin pemulihan dapat memantau usia salinan dan menguji pemulihan PostgreSQL tiap minggu. Installer tidak mengaktifkannya otomatis.

Jadwalkan backup di jam sepi dan beri tahu pelanggan sebelum mulai. API, agent dan bot aktif berhenti sementara selama penyalinan. Backup dibatalkan jika API, agent atau bot aktif tidak berhenti dengan bersih, atau jika inventaris dan waktu hidup bot berubah selama penyalinan. Hindari operasi Docker dan perintah CLI engine lain selama pemeliharaan. Sediakan ruang untuk salinan sementara di `/var/tmp` dan arsip akhir di tujuan.

Pasang `age` di VPS dan komputer pemulihan. Buat kunci sekali di **komputer pemulihan** dengan `age-keygen -o backup.key`. Simpan kunci privat di luar VPS. Salin hanya kunci publik dari `age-keygen -y backup.key` ke perintah berikut di VPS.

```bash
sudo bash backup.sh /var/backups/zcloud 'age1...'
```

Sesuaikan juga perintah terjadwal lama. Arsip `.tar.age` mencakup `.env` beserta kunci enkripsi panel, PostgreSQL, SQLite node, kunci sesi dan volume bot. Pindahkan hanya arsip terenkripsi ke luar VPS. Simpan salinan terpisah proyek bot, adapter dan lockfile yang sesuai. Di host pemulihan, jalankan `bash restore.sh backup.tar.age --identity backup.key --check` untuk memeriksa arsip tanpa mengaktifkan layanan. Ikuti [panduan pemulihan](infra/restore.md) untuk mengimpor data ke VPS pengganti melalui `--recover`. Aktivasi memerlukan konfirmasi bahwa node lama sudah offline.

Pelanggan yang lupa kata sandi dapat memilih **Lupa kata sandi?** di halaman Masuk dan meminta tautan reset melalui email. Respons tidak membedakan email terdaftar dan tidak terdaftar. Tautan berlaku 30 menit, hanya bisa digunakan sekali, dan mencabut semua sesi lama. SMTP harus aktif agar email reset terkirim.

Operator tetap dapat membuat tautan reset dari folder deployment setelah memverifikasi permintaan pelanggan.

```bash
sudo docker compose exec -T api node apps/api/dist/reset-password-link.js pelanggan@example.com
```

Kirim tautan kepada pemilik akun melalui kanal privat. Tautan berlaku 30 menit dan hanya bisa dipakai sekali. Kata sandi baru dimasukkan di web dan semua sesi login lama dicabut.

## Login sosial dan grafik

Pelanggan bisa memakai Google, GitHub, atau Discord setelah operator [mengonfigurasi provider OAuth dari panel admin](infra/security.md#login-google-github-dan-discord). Setiap provider bisa diaktifkan terpisah.

Panel admin menampilkan kapasitas fisik yang dilaporkan Docker, anggaran node untuk container, dan bagian anggaran yang sudah dialokasikan. Grafik instance dan admin menampilkan pengukuran CPU/RAM Docker satu jam terakhir. Agent mengambil sampel per menit dan menyimpannya selama tujuh hari. Grafik pembayaran di admin merangkum pembayaran berstatus lunas untuk tujuh hari terakhir dalam WIB.

## Keamanan

Buka **Akun** untuk mengganti kata sandi. Operator mengelola pendaftaran dan sesi pelanggan melalui **Panel Admin → Pengguna & Akses**. Installer memasang firewall khusus jaringan bot. Lihat [panduan keamanan VPS](infra/security.md) untuk verifikasi email, penerapan 2FA wajib, dan konfigurasi kuota disk.

## Troubleshooting

Jalankan `sudo bash doctor.sh --dir /opt/zcloud` dari repositori di VPS untuk memeriksa instalasi tanpa restart atau migrasi. Untuk backup manual, tambahkan `--backup-dir` dengan jalur absolut direktori arsip. Lihat [arti hasil, batas pemeriksaan dan keluaran JSON](infra/doctor.md).

Gunakan `/livez` untuk memeriksa proses API dan `/readyz` untuk menilai kesiapan layanan. Panduan [pemantauan dan peringatan](infra/monitor.md) menjelaskan metrik lokal, ambang disk dan pemberitahuan saat layanan pulih.

| Gejala | Langkah pemeriksaan |
|---|---|
| Panel tidak terbuka | Periksa DNS dan port 80/443 untuk mode domain. Jalankan `sudo docker compose ps` dari direktori deployment untuk melihat status layanan. |
| Operator tertahan di halaman aktivasi | Buat [token aktivasi](#aktivasi-2fa-operator) baru jika kedaluwarsa. Pastikan waktu ponsel tersinkron otomatis. |
| Bot terhubung tetapi diam | Kirim `faq` dari nomor lain di chat pribadi, lalu cek log instance. |
| Bot belum muncul setelah pembayaran | Cek invoice dan kapasitas node sebelum memesan ulang. Lihat [penanganan checkout](docs/billing.md#jika-checkout-bermasalah). |
| Pool XFS gagal dibuat | Periksa ruang kosong dengan `df -h /var/lib`, dukungan loop device, dan [konfigurasi kuota](infra/security.md#firewall-dan-penyimpanan). |

## Pengembangan

Lihat [CONTRIBUTING.md](CONTRIBUTING.md) untuk versi Node.js, build, dan pengujian PostgreSQL terisolasi.

## Lisensi

zCloud menggunakan [Lisensi MIT](LICENSE).
