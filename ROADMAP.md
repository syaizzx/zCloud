# Checklist kesiapan produksi zCloud

## Titik lanjut

- **Basis pemeriksaan** — `main` pada `f522fc0`, 29 Desember 2026. Periksa diff lokal ketika melanjutkan.
- **Terakhir selesai** — R2. Impor ke proyek Compose kosong, XFS dan rekonsiliasi diuji secara lokal dengan data sintetis. Aktivasi installer penuh masih memerlukan host terisolasi. Workflow GitHub yang diperbarui belum dijalankan di GitHub.
- **Berikutnya** — R3. Uji --recover dan aktivasi melalui installer pada VM Ubuntu pengganti terisolasi. Pastikan sumber sudah offline, uji login 2FA, kredensial, volume, integritas sesi dan ukur RPO/RTO. Jangan melakukan latihan pemulihan di deployment aktif.
- **Batas keputusan** — status tetap uji coba sampai jalur pembayaran, isolasi dan pemulihan terbukti. Target waktu dan cakupan di bawah adalah usulan, bukan hasil pengukuran.

Centang satu butir setelah kriteria pada baris itu lulus. Tambahkan tanggal, lingkungan, bukti dan batasan di log. Pisahkan tes dengan mock dari tes sistem nyata. Jika terblokir, tulis ketergantungan yang hilang dan lanjutkan pekerjaan independen.

## Kondisi awal

- [x] [CI f522fc0](https://github.com/syaizzx/zCloud/actions/runs/52515742743) lulus pada tiga job. Node melaporkan 19 lulus dan 0 dilewati. PostgreSQL dan XFS diuji di CI. Adapter sesi dan perintah Docker dalam tes backup memakai simulasi.
- [x] Konflik prosedur pemulihan direproduksi dengan pemeriksaan direktori installer terisolasi. Direktori baru yang berisi .env tanpa penanda instalasi ditolak. Lihat [installer](install.sh) dan [panduan](infra/restore.md). Belum dilakukan pemulihan penuh ke host baru.

## 1. P0 — Backup dan pemulihan

- [x] **B1** Ambil inventaris setelah API berhenti. Batalkan backup jika bot aktif keluar dengan kode gagal, inspeksi tidak tersedia atau inventaris dan waktu start/stop berubah selama penyalinan. Verifikasi pemulihan layanan setelah gagal.
- [x] **B2a** Jalankan [tes Docker](test/backup-docker.sh) pada stack sementara dengan PostgreSQL, agent, volume dan enkripsi nyata. Simulasikan bot yang mulai saat API berhenti. Verifikasi isi arsip, pemulihan SQL, SQLite dan status container.
- [x] **B2b** Uji dengan API dan worker provisioning asli. Pastikan pekerjaan agent selesai, cegah perubahan selama snapshot, dan cocokkan kepemilikan, volume serta transaksi. Verifikasi bot yang sebelumnya berhenti tetap berhenti.
- [x] **R1** Buat jalur restore khusus host kosong yang menerima arsip age dan identitas lokal. Validasi checksum, struktur arsip, ruang, versi dan kunci sebelum menulis. Tolak target aktif, arsip rusak dan kunci keliru. Pertahankan proteksi direktori installer biasa.
- [x] **R2** Pulihkan PostgreSQL, SQLite, .env, identitas node, volume dan kuota XFS. Siapkan adapter operator, lakukan rebind dan rekonsiliasi tanpa menjalankan sesi ganda. Dokumentasikan langkah pemulihan jika proses terputus.
- [ ] **R3** Latihan pada VM kedua. Bandingkan data akun, TOTP, invoice, subscription, konfigurasi, checksum volume dan kunci sintetis. Ukur kehilangan data dan durasi pemulihan. Usulan RPO ≤ 1 jam, RTO ≤ 30 menit.
- [ ] **R4** Sediakan jadwal, retensi, salinan terenkripsi di luar host dan peringatan jika backup gagal atau terlambat. Uji pemulihan berkala dari salinan tersebut.

## 2. P1 — Instalasi dan pengalaman operator

- [ ] **I1** Sediakan mode panel tanpa adapter, demo terisolasi dan bot kustom. Jangan jual layanan WhatsApp saat runtime belum siap. Periksa ekspor adapter sebelum mengubah deployment.
- [ ] **I2** Uji clean install, instal ulang dan upgrade di Ubuntu 24.04 terisolasi. Pastikan migrasi, secret, data, sesi dan kuota tetap utuh. Uji kegagalan dan rollback.
- [ ] **I3** Buat doctor.sh hanya-baca untuk Docker, database, migrasi, agent, firewall, XFS, sertifikat, runtime dan umur backup. Tes keluaran dan kode keluar tanpa membocorkan rahasia.
- [ ] **I4** Pisahkan pemeriksaan proses dan kesiapan. Batasi akses metrik internal. Simulasikan agent offline, worker macet, disk menipis, backup gagal dan pemulihan peringatan.

## 3. P1 — Pembayaran, kegagalan dan bukti pengujian

- [ ] **Q1** Uji restart API setelah settlement, saat provisioning dan sebelum commit langganan. Verifikasi tidak ada pembayaran hilang, alokasi yatim, duplikasi instance, refund atau langganan. Periksa batas retry dan intervensi operator.
- [ ] **Q2** Uji persaingan slot terakhir, pembayaran terlambat, webhook paralel, rekonsiliasi, upgrade dan renewal. Catat cakupan mock dan Sandbox terpisah. Cocokkan ledger pembayaran, refund dan pendapatan dengan riwayat.
- [ ] **Q3** Tambahkan CI typecheck eksplisit, laporan coverage, audit dependensi, pemindaian image dan rahasia. Pantau cakupan cabang billing dan provisioning serta tes yang dilewati.
- [ ] **Q4** Jalankan Playwright pelanggan dan admin pada lebar 360, 390, 412, 768, 1366, 1920 px di dua tema. Verifikasi navigasi, terminal, checkout, status dan error. Simpan bukti tanpa data privat.
- [ ] **Q5** Ukur latensi p95, konsumsi CPU/RAM, pertumbuhan disk, koneksi DB dan antrean dengan beban bertahap serta uji stabilitas 24 jam. Publikasikan spesifikasi lingkungan dan batas aman.

## 4. Isolasi, skala dan rilis

- [ ] **S1** Dokumentasikan model ancaman Docker socket dan kode bot. Pisahkan worker dari control plane. Uji pembatasan akses, pendaftaran sekali pakai, mTLS, rotasi dan pencabutan akses node.
- [ ] **S2** Uji penjadwalan multi-node, reservasi atomik, heartbeat, drain, migrasi dan pemulihan ketika jaringan terputus. Pastikan hanya satu runtime yang memegang sesi.
- [ ] **S3** Siapkan SECURITY.md, changelog, panduan upgrade, OpenAPI, arsitektur, benchmark, screenshot sintetis dan release bertag. Tautkan hasil tes yang sesuai versi.
- [ ] **S4** Uji eksternal jika tersedia akun QA khusus. Verifikasi pairing, reconnect setelah restore dengan nomor khusus, OAuth, SMTP dan Midtrans Sandbox. Jangan menyamakan refund manual dengan transfer dana.

## Log verifikasi

- 2026-12-29 — Baseline CI dan pemeriksaan direktori tercatat di atas. Belum ada persetujuan deploy dari roadmap ini.
- 2026-12-29 — B1. `sudo bash test/backup.sh` lulus untuk enam skenario dengan perintah Docker tiruan. Enkripsi age dan verifikasi checksum nyata. Pemeriksaan sebelum dan sesudah penyalinan tidak menjamin tidak ada penulisan di tengah proses.
- 2026-12-29 — B2a. `sudo bash test/backup-docker.sh` pada skrip f522fc0 menghasilkan arsip tanpa file penanda yang ditulis bot saat SIGTERM. Skrip lokal lulus pada skenario yang sama. PostgreSQL 16 dipulihkan ke database kosong, SQLite lolos integrity_check, scope cocok dan status bot aktif/nonaktif sesuai. API serta bot sintetis. Belum menguji sesi WhatsApp atau pemulihan VM penuh.
- 2026-12-29 — B2b. API dan agent berhenti berurutan sebelum inventaris bot. Exit code yang tidak bersih membatalkan snapshot. SQLite dicadangkan melalui CLI sementara pada mount state yang sama. Jangan menjalankan operasi engine manual selama backup.
- 2026-12-29 — PASS lokal pada `test/backup.sh` (8 skenario simulasi termasuk penghentian paksa API dan agent), `test/backup-docker.sh` dan `test/backup-worker.sh`. Tes worker memulai backup saat kontrol bot menunggu dan belum ada langganan. PostgreSQL asli dan hasil restore masing-masing memiliki tepat satu langganan aktif dan satu instance, dengan hubungan pembayaran, pemilik dan identitas yang sesuai. Integritas SQLite, keberadaan kunci, penulisan terakhir volume, restart bot dan kesehatan API lulus. Invoice dan pembayaran disiapkan melalui SQL, runtime WhatsApp sintetis. Pengujian tidak mencakup pembayaran eksternal, XFS di stack ini, koneksi WhatsApp atau restore lintas host.
- 2026-12-29 — Pemeriksaan ulang B1. Skenario awal bot yang muncul saat API berhenti tetap lulus. Ditemukan kegagalan terpisah pada Docker nyata ketika bot gagal menyimpan data terakhir saat SIGTERM dan keluar dengan kode 1, tetapi arsip tetap diterbitkan. Setelah perbaikan, tes menolak arsip dan memverifikasi pemulihan layanan tanpa menyalakan bot yang semula mati. PASS lokal pada 11 simulasi, kedua skenario Docker dan regresi worker asli. Perubahan waktu start/stop di tengah penyalinan diuji dengan simulasi. Pemeriksaan Docker tidak mendeteksi penulisan langsung dari host atau kegagalan aplikasi yang tetap mengembalikan kode 0.
- 2026-12-29 — R1 PASS lokal. `python3 -IB test/restore.py` lulus 9 kelompok tes, termasuk kegagalan kunci, korupsi, isi tambahan setelah tar volume, konflik target dan simulasi ruang terbatas. Tes backup simulasi (11), kedua skenario Docker dan worker asli lulus. `test/backup-worker.sh` menggunakan `restore.sh --prepare` di luar deployment QA, memulihkan dump ke PostgreSQL kosong dan membandingkan data. Pemeriksaan offline hanya memvalidasi header dump dan format kunci panel. Dekripsi kredensial, pemulihan XFS, pengaktifan node pengganti dan sesi WhatsApp masih memerlukan tahapan berikutnya.
- 2026-12-29 — R2 PASS lokal melalui `sudo bash test/restore-docker.sh` pada stack sementara. Sumber berupa backup worker sintetis. ID Docker Engine asing disimulasikan di salinan SQLite. PostgreSQL, SQLite, Docker, impor volume, UID/GID, kunci sesi, penegakan kuota kernel XFS 8 MiB dan dua kali rekonsiliasi ke satu bot diuji nyata. Mount berisi data, target lama, impor terputus, aktivasi tanpa konfirmasi dan binding volume yang hilang ditolak. Mount QA dilepas. Panduan ada di [infra/restore.md](infra/restore.md).
- 2026-12-29 — Regresi R2 PASS lokal. Lint, typecheck, build, 19 tes Node.js (0 dilewati), 9 kelompok tes restore, 11 skenario simulasi backup, 2 skenario Docker shutdown serta sintaks shell dan YAML. Belum menguji jalur aktivasi installer penuh yang mengubah firewall dan layanan host, VPS kedua, WhatsApp nyata atau GitHub Actions dari perubahan lokal ini.
