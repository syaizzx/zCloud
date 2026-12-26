# zCloud

zCloud menyediakan panel web untuk menjalankan bot WhatsApp. Operator memasang proyek bot, lalu pelanggan mengelola instance dan menghubungkan nomor WhatsApp miliknya dari web.

## Instalasi

Gunakan VPS Ubuntu 24.04 dengan Git. Untuk membuka panel dari HP, siapkan domain yang mengarah ke IP VPS dan buka port TCP 80 dan 443.

```bash
git clone --branch feat/roadmap-web-postgres https://github.com/syaizzx/zCloud.git
cd zCloud
sudo bash install.sh
```

Di terminal, pilih **Domain publik** untuk akses HTTPS dan masukkan domain tanpa awalan `https://`. Untuk tes dari VPS, pilih **Lokal** dan buka `http://127.0.0.1:3000`. Mode **IPv4 publik** menyediakan landing page melalui HTTP.

Masukkan email dan kata sandi operator saat diminta. Setelah instalasi selesai, masuk lewat web dengan akun itu dan buka **Panel Operator** di `/panel`. Instalasi ulang menggunakan akun dan konfigurasi yang sudah tersimpan. Kalau memasang dengan opsi `--non-interactive` pada VPS baru, installer menyimpan kredensial awal di `/opt/zcloud/admin.credentials`.

## Pasang proyek bot

Langkah ini dilakukan operator di folder repositori.

1. Salin fitur, plugin, dan aset proyek bot ke folder [`bot/`](bot/).
2. Sambungkan fungsi penangan pesan dari proyekmu ke [`bot/index.mjs`](bot/index.mjs). Proyek yang saat ini dijalankan dengan perintahnya sendiri perlu disesuaikan lewat fungsi tersebut. Lihat [panduan integrasi bot](bot/README.md).
3. Jalankan `sudo bash install.sh` untuk memasukkan kode bot ke instalasi. Versi ini dipakai oleh instance yang dibuat setelahnya.

Kode bot digunakan bersama. Konfigurasi, database lokal, dan sesi WhatsApp disimpan terpisah per instance. Gunakan `dataDir` saat kode bot membaca atau menulis database dan konfigurasi lokal.

Untuk contoh proyek dengan banyak plugin, lihat [integrasi Ryzumi WA Bot V2](bot/README.md#contoh-integrasi-ryzumi-wa-bot-v2), termasuk menu interaktif dan welcome grup.

## Aktifkan bot dari web

1. Pelanggan masuk ke **Billing & Paket**, lalu ajukan **Trial Play** atau pilih paket.
2. Operator buka **Panel Operator → Pengajuan pelanggan**, lalu pilih **Terima trial**. Untuk invoice yang dibayar manual, pilih **Konfirmasi bayar** setelah dana diterima. Jika pembayaran online aktif, pembayaran terverifikasi langsung memulai proses pembuatan bot.
3. Bot dibuat sesuai paket dan muncul otomatis di **Instance Saya** setelah siap. Jika statusnya **Menunggu kapasitas node**, sistem akan mencoba lagi setelah kuota tersedia. Instance yang berhenti masih memakai alokasi paketnya.

## Hubungkan WhatsApp

Pelanggan buka **Instance Saya → pilih bot → WhatsApp**, lalu pilih salah satu metode.

- **Pindai QR**. Klik **Mulai pairing**, lalu pindai kode dari **Perangkat tertaut** di WhatsApp.
- **Kode pairing**. Masukkan nomor WhatsApp dengan kode negara, misalnya `+628123456789`. Masukkan kode yang ditampilkan web melalui menu tautkan dengan nomor telepon di WhatsApp.

Setelah status **Terhubung**, coba kirim pesan ke bot dari nomor lain. Jika masih memakai proyek contoh, kirim `faq`. Penggunaan CPU dan RAM, log, serta tombol Start, Stop, dan Restart tersedia di halaman instance.

## Perbarui zCloud

Jalankan dari checkout branch yang sama di VPS.

```bash
git pull --ff-only && sudo bash install.sh
```

Jika instalasi awal memakai folder khusus, jalankan installer dengan opsi `--dir` yang sama.
