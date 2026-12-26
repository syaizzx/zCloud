# Keamanan deployment zCloud

## Akun

Operator wajib memakai 2FA untuk membuka panel admin. Masuk dengan akun operator, lalu buka halaman aktivasi yang ditampilkan. Dari folder deployment, buat token aktivasi sekali pakai untuk email operator.

```bash
sudo docker compose exec -T api node apps/api/dist/admin-enrollment.js admin@contoh.com
```

Masukkan token di web, pindai QR dengan authenticator, lalu konfirmasi dengan kode enam digit. Token berlaku 15 menit. Setelah aktivasi, masuk ulang dengan kode berikutnya. Pembaruan membatalkan akses operator dari sesi yang dibuat sebelum versi ini. Sesi operator baru berlaku satu jam. Cadangkan kunci `ZCLOUD_AUTH_ENCRYPTION_KEY` bersama database untuk memulihkan konfigurasi 2FA.

Di **Panel Admin → Pengguna & Akses**, operator dapat membuka atau menutup pendaftaran, mencari pelanggan, mencabut sesi, dan mengirim tautan verifikasi atau reset melalui SMTP. Perubahan ini memerlukan kata sandi dan kode authenticator terbaru. Kredensial SMTP tetap di konfigurasi VPS.

Akun baru pada domain HTTPS perlu verifikasi email. Isi `ZCLOUD_SMTP_URL` dan `ZCLOUD_MAIL_FROM` di konfigurasi deployment untuk pengiriman otomatis. Transport mendukung SMTP dengan STARTTLS atau SMTPS. Jika pengiriman email belum dikonfigurasi, operator bisa membuat tautan berikut dari folder deployment dan mengirimnya ke alamat email yang terdaftar.

```bash
sudo docker compose exec -T api node apps/api/dist/verify-email-link.js pelanggan@example.com
```

Penerima menetapkan kata sandinya sendiri ketika memakai tautan verifikasi. Akun lama dapat diverifikasi dengan tautan yang sama. Instalasi loopback bisa mewajibkan verifikasi untuk akun baru dengan `ZCLOUD_REQUIRE_VERIFIED_EMAIL=true`.

## Login Google, GitHub, dan Discord

Untuk mengaktifkan provider, buat aplikasi OAuth di konsol provider. Gunakan callback dari **Panel Admin → Pengguna & Akses → Login dengan akun lain**. Bentuk callback untuk tiap provider:

| Provider | Callback |
| --- | --- |
| Google | `https://domain-anda/api/auth/callback/google` |
| GitHub | `https://domain-anda/api/auth/callback/github` |
| Discord | `https://domain-anda/api/auth/callback/discord` |

Di `/opt/zcloud/.env`, isi **client ID** dan **client secret** sesuai pasangan variabel di bawah, kemudian jalankan ulang installer dengan domain HTTPS yang sama.

| Provider | Client ID | Client secret |
| --- | --- | --- |
| Google | `ZCLOUD_OAUTH_GOOGLE_CLIENT_ID` | `ZCLOUD_OAUTH_GOOGLE_CLIENT_SECRET` |
| GitHub | `ZCLOUD_OAUTH_GITHUB_CLIENT_ID` | `ZCLOUD_OAUTH_GITHUB_CLIENT_SECRET` |
| Discord | `ZCLOUD_OAUTH_DISCORD_CLIENT_ID` | `ZCLOUD_OAUTH_DISCORD_CLIENT_SECRET` |

Tombol hanya muncul untuk provider yang kedua kredensialnya terisi dan memakai domain HTTPS. Pendaftaran sosial mengikuti kebijakan pendaftaran di panel admin dan memerlukan email yang sudah diverifikasi oleh provider. Untuk akun lama, masuk dengan metode yang sudah ada, lalu tautkan provider dari **Akun → Koneksi akun** dalam 10 menit setelah login. Email provider harus sama. Login admin memakai kata sandi dan 2FA.

## Firewall dan penyimpanan

Installer memasang pembatasan pada bridge bot zCloud. Bot tetap bisa menggunakan internet lewat IPv4, sementara akses menuju VPS, jaringan privat, dan alamat metadata diblokir. IPv6 dari bridge bot diblokir. Konfigurasi ini membutuhkan backend firewall Docker yang menyediakan chain `DOCKER-USER` pada iptables. Pada host systemd, aturan diterapkan kembali saat Docker mulai.

Untuk menegakkan `storageMiB` pada **volume baru**, siapkan satu filesystem XFS khusus zCloud dengan mount option `prjquota`. Isi `ZCLOUD_XFS_STORAGE_DIR` dengan path mount tersebut lalu jalankan ulang installer. Installer memeriksa dukungan project quota; provisioning volume terkuota gagal jika limit tidak dapat diterapkan. Volume yang sudah terlanjur dibuat pada storage biasa perlu dimigrasikan terpisah dengan backup yang sudah diuji. Pastikan ruang total filesystem juga dipantau karena kuota tiap volume dapat melebihi ruang yang tersedia jika dijumlahkan.

## Kode bot

Pasang kode dan plugin yang kamu percayai. Runtime menghapus variabel kunci sesi sebelum mengimpor plugin, tetapi kode bot masih berjalan dengan hak proses dan akses data instance. Periksa plugin pihak ketiga dan hindari command chat yang mengevaluasi kode atau menjalankan shell. Gunakan daftar command yang diizinkan.
