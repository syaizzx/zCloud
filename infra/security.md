# Keamanan deployment zCloud

## Akun

Login kata sandi dibatasi 10 percobaan per pasangan email dan IP, 15 per IP, serta 60 per email lintas IP dalam 10 menit. Permintaan yang sudah ditolak oleh batas IP atau pasangan tidak memakai jatah global email. Penghitung mencakup percobaan yang berhasil. PostgreSQL menyimpan hash pengenal agar batas berlaku lintas proses API dan setelah restart. Ketika batas global operator tercapai, API mencatat peringatan tanpa alamat email. Batas global tetap dapat menunda login yang sah sampai jendela berakhir.

PostgreSQL juga menyimpan batas OTP login (6 per 5 menit), keamanan akun (12 per 10 menit), dan konfirmasi tindakan operator (6 per 5 menit, termasuk persetujuan invoice manual). Kontrol instance dibatasi 12 tindakan per pengguna per menit. Penghitung publik di memori dipisahkan per fitur. Pada verifikasi email lintas browser, pengguna mendapat lima kesempatan memasukkan kata sandi per tautan. Setelah itu, permintaan konfirmasi kata sandi berikutnya membatalkan tautan.

Data TOTP baru memakai subkunci HKDF khusus. API tetap dapat membaca data lama. Pertahankan kunci utama saat pembaruan. Sebelum rollback ke versi yang belum mengenal format `v2.`, periksa apakah operator sudah mengaktifkan 2FA dengan versi baru.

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

Akun pelanggan baru pada domain HTTPS wajib memverifikasi email. Setelah SMTP aktif, zCloud mengirim tautan verifikasi ketika pelanggan mendaftar. Tautan sekali pakai berlaku satu jam. Di browser pendaftaran, tautan langsung memverifikasi email. Browser lain meminta konfirmasi sandi yang dibuat saat mendaftar. Verifikasi tidak mengubah sandi.

Pelanggan yang lupa kata sandi dapat meminta tautan reset sendiri dari **Masuk → Lupa kata sandi?**. Respons tidak membedakan email terdaftar dan tidak terdaftar. Reset publik hanya tersedia bagi akun pelanggan aktif dan dibatasi per alamat IP serta email. Tautan sekali pakai berlaku 30 menit dan mencabut seluruh sesi lama setelah digunakan. SMTP harus aktif agar tautan sampai ke email pelanggan. Operator tetap dapat membuat tautan reset dari **Manajemen pengguna** setelah memverifikasi permintaan pelanggan, atau dari terminal jika SMTP belum tersedia.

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

Installer Ubuntu membuat filesystem XFS khusus untuk **volume baru** di dalam file `/var/lib/zcloud-storage/<id>/pool.xfs`. Saat pertama kali dijalankan, installer mengalokasikan sepertiga ruang kosong, maksimal 16 GiB. Sisakan minimal 3840 MiB dan ruang untuk build Docker. Mount dikelola systemd dengan loop device dan project quota. Jika VPS tidak mendukung loop device, sediakan mount XFS khusus dengan `prjquota` dan isi `ZCLOUD_XFS_STORAGE_DIR` sebelum instalasi. Jangan mengubah lokasi setelah volume dibuat.

Anggaran paket adalah 90% dari ukuran filesystem. Volume yang diarsipkan tetap memakai alokasi disk. Batas per volume mengikuti `storageMiB`. Pantau ruang aktual dan simpan backup terpisah. Volume Docker lama tetap di lokasi semula tanpa kuota sampai dimigrasikan dengan backup yang teruji. Panel admin menampilkan jumlahnya.

## Kode bot

Pasang kode dan plugin yang kamu percayai. Runtime menghapus variabel kunci sesi sebelum mengimpor plugin, tetapi kode bot masih berjalan dengan hak proses dan akses data instance. Periksa plugin pihak ketiga dan hindari command chat yang mengevaluasi kode atau menjalankan shell. Gunakan daftar command yang diizinkan.

## Pemantauan sesi WhatsApp

Runtime tetap menyimpan snapshot terenkripsi lengkap. Pantau log `WhatsApp: beban penyimpanan sesi` pada bot dengan banyak grup. Runtime melaporkan durasi dalam milidetik, ukuran snapshot, jumlah penulisan, dan total byte sejak laporan sebelumnya. Peringatan muncul paling sering sekali per menit bila penyimpanan memerlukan setidaknya 100 ms, data terenkripsi mencapai 1 MiB, atau akumulasi penulisan mencapai 16 MiB. Log ini tidak memuat key, nomor, atau isi pesan.
