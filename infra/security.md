# Keamanan deployment zCloud

## Akun

Operator dapat mengaktifkan authenticator dari **Akun**. Untuk mewajibkan 2FA bagi admin, isi `ZCLOUD_REQUIRE_ADMIN_2FA=true` di `/opt/zcloud/.env` dan jalankan ulang installer. Admin yang belum mengaktifkannya diarahkan ke pengaturan akun setelah login. Simpan backup kunci `ZCLOUD_AUTH_ENCRYPTION_KEY` yang dibuat installer. Kunci itu diperlukan untuk memulihkan konfigurasi 2FA dari backup.

Akun baru pada domain HTTPS perlu verifikasi email. Isi `ZCLOUD_SMTP_URL` dan `ZCLOUD_MAIL_FROM` di konfigurasi deployment untuk pengiriman otomatis. Transport mendukung SMTP dengan STARTTLS atau SMTPS. Jika pengiriman email belum dikonfigurasi, operator bisa membuat tautan berikut dari folder deployment dan mengirimnya ke alamat email yang terdaftar.

```bash
sudo docker compose exec -T api node apps/api/dist/verify-email-link.js pelanggan@example.com
```

Penerima menetapkan kata sandinya sendiri ketika memakai tautan verifikasi. Akun lama dapat diverifikasi dengan tautan yang sama. Instalasi loopback bisa mewajibkan verifikasi untuk akun baru dengan `ZCLOUD_REQUIRE_VERIFIED_EMAIL=true`.

## Firewall dan penyimpanan

Installer memasang pembatasan pada bridge bot zCloud. Bot tetap bisa menggunakan internet lewat IPv4, sementara akses menuju VPS, jaringan privat, dan alamat metadata diblokir. IPv6 dari bridge bot diblokir. Konfigurasi ini membutuhkan backend firewall Docker yang menyediakan chain `DOCKER-USER` pada iptables. Pada host systemd, aturan diterapkan kembali saat Docker mulai.

Untuk menegakkan `storageMiB` pada **volume baru**, siapkan satu filesystem XFS khusus zCloud dengan mount option `prjquota`. Isi `ZCLOUD_XFS_STORAGE_DIR` dengan path mount tersebut lalu jalankan ulang installer. Installer memeriksa dukungan project quota; provisioning volume terkuota gagal jika limit tidak dapat diterapkan. Volume yang sudah terlanjur dibuat pada storage biasa perlu dimigrasikan terpisah dengan backup yang sudah diuji. Pastikan ruang total filesystem juga dipantau karena kuota tiap volume dapat melebihi ruang yang tersedia jika dijumlahkan.

## Kode bot

Pasang kode dan plugin yang kamu percayai. Runtime menghapus variabel kunci sesi sebelum mengimpor plugin, tetapi kode bot masih berjalan dengan hak proses dan akses data instance. Periksa plugin pihak ketiga dan hindari command chat yang mengevaluasi kode atau menjalankan shell. Gunakan daftar command yang diizinkan.
