# Diagnosis lokal zCloud

Jalankan dari salinan repositori yang sudah ditinjau di VPS instalasi. Gunakan akun yang memiliki file konfigurasi dan akses ke Docker lokal. Pada instalasi standar, gunakan sudo. Ganti direktori tujuan jika installer memakai lokasi lain.

```bash
sudo bash doctor.sh --dir /opt/zcloud
sudo bash doctor.sh --dir /opt/zcloud --backup-dir /var/backups/zcloud --max-hours 26 --json
```

Skrip hanya membaca status instalasi. Ia tidak menjalankan isi `.env`, memperbaiki konfigurasi, menerapkan migrasi, mengubah firewall, membuat backup atau me-restart layanan. Docker dan server HTTP dapat mencatat permintaan seperti biasa. Gunakan hanya pada deployment tepercaya. Akses socket Docker memberi kewenangan tinggi di host.

## Membaca hasil

| Kode keluar | Hasil | Arti |
| --- | --- | --- |
| 0 | OK atau SKIP | Semua pemeriksaan yang berlaku lulus. Perhatikan yang dilewati sesuai mode instalasi. |
| 1 | WARN | Ada peringatan, misalnya sertifikat mendekati batas waktu atau backup masih menunggu pengiriman. |
| 2 | FAIL | Ada kegagalan atau pemeriksaan wajib tidak dapat dilakukan. Periksa komponen yang disebutkan sebelum mengambil tindakan. |
| 64 | Opsi tidak valid | Periksa `bash doctor.sh --help`. |

Kode tertinggi dari hasil pemeriksaan menentukan kode keluar. Dengan `--json`, program mengeluarkan `exitCode` dan objek `checks`. Setiap nama pemeriksaan mempunyai `status` dan `message`. Kesalahan opsi masuk ke stderr. Program tidak mencetak isi konfigurasi, keluaran mentah perintah atau pesan galat dari layanan.

Jika konfigurasi tidak dapat dibaca atau pemulihan belum selesai, program berhenti sebelum menghubungi layanan. Bila Docker gagal diakses, pemeriksaan yang bergantung pada Docker tidak muncul. Bila PostgreSQL gagal, pemeriksaan migrasi diberi SKIP. Ulangi setelah penyebab pertama ditangani.

## Cakupan dan batas

- **Konfigurasi dan Docker** — Memerlukan penanda installer, Compose dan `.env` privat milik akun pemeriksa. Gunakan format `NAMA=nilai` yang ditulis installer. Skrip memeriksa keberadaan password PostgreSQL dan format kunci enkripsi. Docker harus memakai socket lokal standar. Pemilihan container memakai label direktori kerja Compose, mengabaikan tugas sekali jalan dan menolak layanan ganda. Panel dan demo memerlukan Compose minimal 2.24.4. Container harus berjalan dan sehat. Proxy tanpa healthcheck juga diperiksa lewat HTTP.
- **Database dan migrasi** — Menjalankan dua kueri baca melalui psql di container PostgreSQL dengan batas waktu per pernyataan empat detik. Nama dan SHA-256 migrasi yang berhasil harus sama dengan file di direktori deployment. Migrasi yang belum selesai memicu FAIL kecuali sudah ditandai dibatalkan. Perubahan skema manual di luar Prisma memerlukan audit tersendiri.
- **API dan TLS** — Menghubungi Caddy melalui loopback pada port HTTP instalasi atau HTTPS 443 dengan nama domain untuk SNI. Respons /healthz harus berasal dari API zCloud. TLS diperiksa menggunakan penyimpanan CA sistem. Sisa masa berlaku paling lama 14 hari memicu WARN. HTTP lokal melewati TLS dan HTTP publik memicu WARN. DNS publik, CDN dan konektivitas dari internet berada di luar cakupan.
- **Agent dan runtime** — Menggunakan GET /healthz pada socket Unix agent. ID image yang disimpan installer harus tersedia di Docker dan sesuai dengan konfigurasi container agent. Pemeriksaan ini tidak memulai bot atau menguji koneksi WhatsApp.
- **XFS dan firewall** — Memeriksa mount XFS dengan kuota proyek aktif, opsi rw, nodev, nosuid, noexec dan ruang tersisa. Mencari aturan standar untuk bridge `zcb+` di IPv4 dan di IPv6 bila aktif, termasuk beberapa kondisi yang dapat melewati aturan. Diagnosis tidak menguji penulisan melebihi kuota, seluruh urutan aturan kustom, bridge lama atau lalu lintas aktual.
- **Backup** — Membaca konfigurasi sumber [backup terjadwal](backup.md) jika cocok dengan deployment. Tanpa lokasi yang diketahui, mode hosting memberi WARN. Untuk backup manual, berikan `--backup-dir` berupa direktori absolut di luar deployment. Batas umur bawaan 26 jam dapat diubah dengan `--max-hours` antara 1 dan 10000 jam. Jika direktori diberikan secara eksplisit, konfigurasi jadwal diabaikan.
- **Umur arsip** — Memeriksa nama dan header age pada arsip lokal di direktori utama, `pending` dan `sent`. Direktori harus dimiliki pemeriksa dan tidak dapat ditulis oleh grup atau pengguna lain. Arsip harus privat. Waktu UTC pada nama menentukan umur, sehingga menyalin arsip lama tidak mereset umur. Arsip hilang, terlalu tua atau bertanggal masa depan memicu FAIL. Arsip terbaru di `pending` memicu WARN selama masih segar. Hasil OK tidak menjamin transfer SFTP, integritas, dekripsi atau keberhasilan [restore](restore.md).

Dalam mode panel atau demo, pemeriksaan agent, runtime, XFS dan firewall bot dilewati. Keberadaan container agent pada proyek itu tetap memicu FAIL. Backup node dilewati kecuali direktori arsip diberikan. Cadangkan database dan konfigurasi panel secara terpisah.
