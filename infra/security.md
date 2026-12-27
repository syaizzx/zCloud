# Keamanan deployment zCloud

## Akun

### Aktivasi 2FA operator

1. Masuk melalui halaman **Masuk** dengan email dan kata sandi operator. zCloud mengarahkan akun yang baru dibuat ke **Aktivasi 2FA Operator** di `/aktivasi-operator`.
2. Dari terminal VPS di folder deployment, jalankan perintah berikut dengan email operator Anda.

   ```bash
   sudo docker compose exec -T api node apps/api/dist/admin-enrollment.js admin@contoh.com
   ```

3. Masukkan token di halaman aktivasi, pindai QR dengan aplikasi authenticator, lalu masukkan kode enam digit. Token berlaku 15 menit.
4. Masuk kembali dengan kode authenticator berikutnya. Setelah itu, zCloud membuka **Panel Admin** di `/panel`.

Sesi aktivasi hanya memberi akses ke penyetelan 2FA. SMTP tidak diperlukan untuk aktivasi operator. Setelah masuk dengan 2FA, sesi operator berlaku maksimal satu jam.

### SMTP dan verifikasi pelanggan

Buka **Panel Admin → Pengguna & Akses → Verifikasi & pengiriman email → Atur SMTP**. Isi hostname publik, alamat pengirim, username, dan kata sandi SMTP dari penyedia Anda. Gunakan STARTTLS pada port 587 atau 2525, atau TLS pada port 465. Simpan dengan kata sandi admin dan kode authenticator terbaru. Pilih **Kirim email uji** untuk mengecek pengiriman ke alamat operator.

Untuk Gmail, gunakan `smtp.gmail.com` dan STARTTLS 587 atau TLS 465. Isi username dan alamat pengirim dengan alamat Gmail lengkap. Aktifkan Verifikasi 2 Langkah Google dan buat [Sandi Aplikasi](https://myaccount.google.com/apppasswords) 16 karakter. Jika opsi ini tidak tersedia, periksa kebijakan akun Google Workspace. Saat mengganti host, masukkan kembali username dan sandi. Setelah uji berhasil, cek kotak masuk dan spam. Penerimaan pesan oleh server SMTP belum menjamin pesan masuk ke kotak utama.

Sandi baru di web harus mengandung huruf dan angka, minimal 8 karakter untuk pelanggan dan 12 karakter untuk operator. Batas maksimum 128 karakter. Aturan ini berlaku saat membuat atau mengganti sandi. Akun lama tetap bisa masuk dengan sandi sebelumnya.

Akun pelanggan baru pada domain HTTPS wajib memverifikasi email. Setelah SMTP aktif, zCloud mengirim tautan verifikasi ketika pelanggan mendaftar. Tautan sekali pakai berlaku satu jam. Di browser pendaftaran, tautan langsung memverifikasi email. Browser lain meminta konfirmasi sandi yang dibuat saat mendaftar. Verifikasi tidak mengubah sandi. Operator juga dapat mengirim ulang tautan atau mengirim tautan reset dari **Manajemen pengguna**. Jika SMTP belum tersedia, operator dapat membuat tautan sekali pakai dari terminal.

```bash
sudo docker compose exec -T api node apps/api/dist/verify-email-link.js pelanggan@example.com
```

Instalasi loopback dapat mewajibkan verifikasi email dengan `ZCLOUD_REQUIRE_VERIFIED_EMAIL=true`.

## Login Google, GitHub, dan Discord

Buka **Panel Admin → Pengguna & Akses → Login dengan akun lain**. Buat aplikasi OAuth di konsol provider dan daftarkan URL callback yang sesuai dengan domain zCloud.

| Provider | Callback |
| --- | --- |
| Google | `https://domain-anda/api/auth/callback/google` |
| GitHub | `https://domain-anda/api/auth/callback/github` |
| Discord | `https://domain-anda/api/auth/callback/discord` |

Pilih **Atur** pada provider, masukkan client ID dan client secret, lalu konfirmasi dengan kata sandi admin dan kode authenticator. Tombol provider aktif akan muncul di halaman Masuk dan Daftar pada domain HTTPS. Pendaftaran sosial mengikuti kebijakan pendaftaran dan memerlukan email yang diverifikasi provider. Untuk akun lama, masuk dengan metode yang sudah ada, lalu tautkan provider dalam 10 menit lewat **Akun → Koneksi akun** dengan alamat email yang sama.

Perubahan SMTP dan OAuth dari panel berlaku langsung. Setelan `.env` yang sudah ada tetap dapat dipakai melalui **Gunakan setelan VPS**. Kredensial yang disimpan lewat panel dienkripsi dan hanya ditulis dari formulir. Cadangkan `ZCLOUD_AUTH_ENCRYPTION_KEY` bersama database untuk memulihkan kredensial panel dan konfigurasi 2FA.

## Pembayaran Midtrans

Buka **Panel Admin → Pengguna & Akses → Pembayaran Midtrans**, pilih Sandbox atau Production, lalu masukkan Server Key dari dashboard Midtrans. Simpan dengan kata sandi admin dan kode authenticator. Atur Payment Notification URL di dashboard Midtrans sesuai alamat yang ditampilkan panel. Sandbox dipakai untuk pengujian dan Production untuk pembayaran nyata.

Konfigurasi disimpan terenkripsi. Nilai dari VPS tetap tersedia melalui **Gunakan setelan VPS**. Transaksi Midtrans yang masih berstatus menunggu harus selesai sebelum konfigurasi diganti atau dinonaktifkan.

## Firewall dan penyimpanan

Installer memasang pembatasan pada bridge bot zCloud. Bot tetap bisa menggunakan internet lewat IPv4, sementara akses menuju VPS, jaringan privat, dan alamat metadata diblokir. IPv6 dari bridge bot diblokir. Konfigurasi ini membutuhkan backend firewall Docker yang menyediakan chain `DOCKER-USER` pada iptables. Pada host systemd, aturan diterapkan kembali saat Docker mulai.

Untuk menegakkan `storageMiB` pada **volume baru**, siapkan satu filesystem XFS khusus zCloud dengan mount option `prjquota`. Isi `ZCLOUD_XFS_STORAGE_DIR` dengan path mount tersebut lalu jalankan ulang installer. Installer memeriksa dukungan project quota; provisioning volume terkuota gagal jika limit tidak dapat diterapkan. Volume yang sudah terlanjur dibuat pada storage biasa perlu dimigrasikan terpisah dengan backup yang sudah diuji. Pastikan ruang total filesystem juga dipantau karena kuota tiap volume dapat melebihi ruang yang tersedia jika dijumlahkan.

## Kode bot

Pasang kode dan plugin yang kamu percayai. Runtime menghapus variabel kunci sesi sebelum mengimpor plugin, tetapi kode bot masih berjalan dengan hak proses dan akses data instance. Periksa plugin pihak ketiga dan hindari command chat yang mengevaluasi kode atau menjalankan shell. Gunakan daftar command yang diizinkan.
