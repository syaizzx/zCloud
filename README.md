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

Masukkan email dan kata sandi operator saat diminta. Setelah instalasi selesai, masuk lewat web dengan akun itu dan [aktifkan 2FA](infra/security.md#akun) sebelum membuka **Panel Admin** di `/panel`. Instalasi ulang menggunakan akun dan konfigurasi yang sudah tersimpan. Kalau memasang dengan opsi `--non-interactive` pada VPS baru, installer menyimpan kredensial awal di `/opt/zcloud/admin.credentials`.

## Pasang proyek bot

Langkah ini dilakukan operator di folder repositori.

1. Salin fitur, plugin, dan aset proyek bot ke folder [`bot/`](bot/).
2. Sambungkan fungsi penangan pesan dari proyekmu ke [`bot/index.mjs`](bot/index.mjs). Proyek yang saat ini dijalankan dengan perintahnya sendiri perlu disesuaikan lewat fungsi tersebut. Lihat [panduan integrasi bot](bot/README.md).
3. Jalankan `sudo bash install.sh` untuk memasukkan kode bot ke instalasi. Versi ini dipakai oleh instance yang dibuat setelahnya.

Kode bot digunakan bersama. Konfigurasi, database lokal, dan sesi WhatsApp disimpan terpisah per instance. Gunakan `dataDir` saat kode bot membaca atau menulis database dan konfigurasi lokal.

## Aktifkan bot dari web

1. Pelanggan masuk ke **Billing & Paket**, lalu mulai **Trial Play** atau pilih paket. Jika kapasitas CPU, RAM, dan disk tersedia, sistem menyetujui trial dan menyiapkan instance otomatis. Jika kapasitas belum tersedia, permintaan menunggu kapasitas atau tinjauan operator.
2. Jika trial belum mendapat kapasitas, operator dapat meninjaunya di **Panel Admin → Pengajuan pelanggan** dan memilih **Terima trial**. Untuk invoice yang dibayar manual, pilih **Konfirmasi bayar** setelah dana diterima. Jika pembayaran online aktif, pembayaran terverifikasi langsung memulai proses pembuatan bot.
3. Bot dibuat sesuai paket dan muncul otomatis di **Instance Saya** setelah siap. Jika statusnya **Menunggu kapasitas node**, sistem akan mencoba lagi setelah kuota tersedia. Instance yang berhenti masih memakai alokasi paketnya.

### Pembelian, perpanjangan, dan upgrade

- **Pembelian baru** membuat bot baru. Masa aktif dimulai setelah bot siap.
- **Perpanjang bot ini** menambah durasi paket yang sama dari akhir masa aktif, atau dari saat aktivasi ulang jika langganan sudah kedaluwarsa.
- **Upgrade paket** pada bot aktif menaikkan batas CPU dan RAM di instance yang sama. Pilih paket yang lebih tinggi di **Billing & Paket → Perpanjang atau upgrade**. Tanggal berakhir tetap sama. Biaya upgrade adalah selisih nilai paket tujuan dan paket saat ini untuk seluruh sisa hari, termasuk perpanjangan. Sisa hari dibulatkan ke atas. Nilai masing-masing paket dihitung dari harga dikali sisa hari dibagi durasi paket, lalu dibulatkan ke rupiah terdekat. Contohnya, upgrade Starter ke Medium dengan sisa 53 hari dikenakan Rp77.733. Setiap 30 hari tambahan menambah biaya upgrade Rp44.000. Play bernilai Rp0. Sesi WhatsApp, konfigurasi, dan database tetap digunakan. Kuota disk diterapkan jika XFS project quota aktif.

Dashboard dan Billing mencatat jenis transaksi serta waktu pembayaran dalam WIB. Batas bayar menunjukkan waktu terakhir pembayaran invoice. Masa aktif setelah transaksi disimpan saat aktivasi berhasil. Invoice lama yang belum menyimpan tanggal ini tetap menampilkan durasi yang dibeli jika tersedia. Lihat tanggal berakhir terkini di langganan.

### Jika checkout bermasalah

Invoice baru menahan kapasitas CPU dan RAM hingga 30 menit. Batas bayar upgrade tidak melewati akhir masa aktif. Upgrade bot aktif hanya memerlukan selisih kapasitas. Invoice yang sudah dibayar tetap menahan kapasitas selama proses aktivasi. Jika agent sementara tidak tersedia, sistem mencoba kembali setiap 15 detik dengan identitas bot yang sama. Cek status invoice sebelum memesan ulang.

Jika node menolak alokasi karena penuh setelah pembayaran atau Midtrans baru mengonfirmasi setelah batas bayar, transaksi masuk antrean **Pengembalian dana menunggu operator**. Operator harus memeriksa transaksi di Midtrans dan memproses pengembalian dana. Status antrean tidak berarti dana sudah dikembalikan.

Saat langganan kedaluwarsa, bot dihentikan dan kuota CPU/RAM dilepas. Data tetap tersedia untuk perpanjangan, yang akan mengambil kuota lagi jika diperlukan. Operator dapat mengaktifkan penghapusan data yang sudah diarsipkan dengan mengisi `ZCLOUD_EXPIRED_RETENTION_DAYS` di `/opt/zcloud/.env` lalu menjalankan ulang installer. Nilai awal `0` menyimpan data arsip. Siapkan backup dan tentukan masa retensi sebelum mengaktifkan penghapusan otomatis.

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

Jika instalasi awal memakai folder khusus, jalankan installer dengan opsi `--dir` yang sama.

Installer memperbarui image bot yang sedang berjalan satu per satu sambil memakai kembali volume dan kunci sesi yang sama. Jika pemeriksaan kesehatan image baru gagal, installer mencoba menjalankan kembali image sebelumnya dan melaporkan instance yang gagal. Bot yang berhenti menggunakan image terbaru ketika dinyalakan.

## Backup dan pemulihan akun

Jalankan backup dari checkout pada waktu pemeliharaan. Bot aktif dan API berhenti sementara selama penyalinan untuk menjaga konsistensi data.

```bash
sudo bash backup.sh /var/backups/zcloud
```

Backup berisi dump database web, salinan SQLite node beserta kunci sesi, dan arsip tiap volume bot. Folder dibuat dengan akses terbatas dan ditandai `COMPLETE` setelah diperiksa. Simpan salinan backup di luar VPS melalui penyimpanan privat. Cadangkan juga file deployment `.env` secara terpisah karena berisi kredensial dan konfigurasi layanan. [Panduan pemulihan backup](infra/restore.md)

Pelanggan yang lupa kata sandi dapat memilih **Lupa kata sandi?** di halaman Masuk dan meminta tautan reset melalui email. Respons tidak membedakan email terdaftar dan tidak terdaftar. Tautan berlaku 30 menit, hanya bisa digunakan sekali, dan mencabut semua sesi lama. SMTP harus aktif agar email reset terkirim.

Operator tetap dapat membuat tautan reset dari folder deployment setelah memverifikasi permintaan pelanggan.

```bash
sudo docker compose exec -T api node apps/api/dist/reset-password-link.js pelanggan@example.com
```

Kirim tautan kepada pemilik akun melalui kanal privat. Tautan berlaku 30 menit dan hanya bisa dipakai sekali. Kata sandi baru dimasukkan di web dan semua sesi login lama dicabut.

## Pengujian

Gunakan Node.js 24 dan pnpm versi yang tercantum di `package.json`. Jalankan seluruh pemeriksaan dari root repository:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
```

Sebagian test unit dan engine dapat berjalan tanpa PostgreSQL. Agar lifecycle API, checkout, webhook, race condition, dan provisioning ikut diuji, sediakan PostgreSQL khusus test lalu set `ZCLOUD_TEST_DATABASE_URL`. Test memakai schema acak untuk mengisolasi data pada setiap run dan menjalankan migrasi di schema tersebut. Schema test tertinggal di database khusus test setelah run, sehingga database itu sebaiknya hanya dipakai untuk pengujian. Jangan arahkan URL ini ke database deployment.

```bash
export ZCLOUD_TEST_DATABASE_URL='postgresql://zcloud_test:password@127.0.0.1:5432/zcloud_test'
export DATABASE_URL="$ZCLOUD_TEST_DATABASE_URL"
pnpm build
pnpm test
```

Lifecycle API memakai PostgreSQL nyata, tetapi agent WhatsApp dan endpoint Midtrans/OAuth memakai fixture lokal. Hasilnya menguji logika integrasi, callback, otorisasi, retry, dan idempotensi tanpa menghubungi provider atau nomor WhatsApp sungguhan. Test storage memakai direktori sementara. CI menjalankan build dan test dengan PostgreSQL 16, serta test kuota project XFS pada runner Linux disposable dengan Docker. Test GitHub Actions tidak memasang atau mengubah deployment pelanggan.

## Login sosial dan grafik

Pelanggan bisa memakai Google, GitHub, atau Discord setelah operator [mengonfigurasi provider OAuth dari panel admin](infra/security.md#login-google-github-dan-discord). Setiap provider bisa diaktifkan terpisah.

Panel admin menampilkan kapasitas fisik yang dilaporkan Docker, anggaran node untuk container, dan bagian anggaran yang sudah dialokasikan. Grafik instance dan admin menampilkan pengukuran CPU/RAM Docker satu jam terakhir. Agent mengambil sampel per menit dan menyimpannya selama tujuh hari. Grafik pembayaran di admin merangkum pembayaran berstatus lunas untuk tujuh hari terakhir dalam WIB.

## Keamanan

Buka **Akun** untuk mengganti kata sandi. Operator mengelola pendaftaran dan sesi pelanggan melalui **Panel Admin → Pengguna & Akses**. Installer memasang firewall khusus jaringan bot. Lihat [panduan keamanan VPS](infra/security.md) untuk verifikasi email, penerapan 2FA wajib, dan konfigurasi kuota disk.

## Reset instalasi uji

Untuk memulai ulang semua data pada deployment standar `/opt/zcloud`, jalankan `sudo bash reset-test.sh --yes` dari checkout. Perintah ini menghapus semua instance node dan sesi WhatsApp, database web termasuk akun admin dan pelanggan, langganan serta tagihan, konfigurasi deployment, dan sertifikat Caddy. File proyek bot di checkout tetap ada. Setelah reset selesai, jalankan `sudo bash install.sh` untuk membuat instalasi dan akun operator baru. Siapkan backup jika masih ada data yang dibutuhkan.
