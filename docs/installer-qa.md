# Regresi installer di VM Ubuntu 24.04

Gunakan VM QEMU baru dengan Docker lokal, disk virtual kosong, dukungan loop dan XFS, serta akses root. Isolasi jaringan dari pelanggan, metadata cloud dan node lain. Hanya gunakan akun sintetis. Skrip di halaman ini memasang layanan, memasang filesystem, mengubah firewall di dalam VM, dan menghentikan bot uji. Jangan menjalankannya di VPS deployment.

## Persiapan

Siapkan dua checkout tepercaya. Letakkan rilis acuan di `/opt/i2/old` dan kandidat di `/opt/i2/current`. Salin `test/installer-fixture.sh` dan `test/installer-state.py` dari kandidat ke `/opt/i2`. Buat penanda `/run/i2-guest` lewat cloud-init hanya di VM khusus uji. Jalankan perintah sebagai root.

Pada kedua checkout bersih, salin `test/fixtures/baileys.mjs` milik kandidat menjadi `bot/codec.mjs`, dan `test/fixtures/drill-baileys.mjs` menjadi `bot/baileys.mjs`. Gunakan handler FAQ bawaan. Adapter ini hanya menerima sesi sintetis dan menyimulasikan koneksi. Jangan menyertakan modul tersebut dalam rilis.

Installer memerlukan repositori paket Ubuntu serta dependensi build. Untuk VM tanpa internet, gunakan cache paket bertanda tangan. Image dapat dibangun lebih dulu di host QA, diberi tag unik untuk tiap versi, lalu ditransfer dengan `docker save` dan `docker load`. Dalam salinan checkout khusus VM, masing-masing Dockerfile cukup memuat `FROM` diikuti referensi image lokal yang sesuai. Catat batasan tes ini. Build Dockerfile asli berlangsung di host QA, sedangkan pemasangan dan migrasi berlangsung di guest. Pertahankan installer dan Compose sesuai versi sumber.

## Upgrade dengan data

Gunakan direktori baru untuk setiap percobaan. Jangan memakai ulang state node lain. Periksa status dan kode keluar setiap langkah sebelum melanjutkan.

```bash
cd /opt/i2
ZCLOUD_STATE_DIR=/opt/i2/legacy/.engine bash old/install.sh --non-interactive --dir /opt/i2/legacy --port 3101
cd legacy
bash ../installer-fixture.sh seed
```

Tahap `seed` menambahkan satu akun sintetis lewat SQL dan satu instance lewat CLI agent dengan kuota 16 MiB. Ia menulis konfigurasi, SQLite bot dan sesi terenkripsi lalu menyimpan ringkasan hash privat di VM. Tes ini tidak melakukan checkout atau transaksi. Jangan menjalankan `seed` dua kali. Ambil snapshot disk VM untuk titik pemulihan sebelum upgrade.

```bash
cd /opt/i2/legacy
bash ../current/install.sh --non-interactive --dir /opt/i2/legacy
bash ../installer-fixture.sh compare
bash ../installer-fixture.sh rollback
bash ../current/install.sh --non-interactive --dir /opt/i2/legacy
bash ../installer-fixture.sh compare
```

Tahap `compare` memeriksa akun, migrasi, paket, identitas node dan instance, database, mount XFS, kuota, kunci dan data bot. Ia membandingkan isi sesi setelah dekripsi karena koneksi ulang dapat menghasilkan ciphertext baru. Tahap `rollback` menjalankan rollout lewat CLI agent dengan image gagal yang diberikan khusus pada satu perintah. Pastikan CLI mengembalikan galat, ID container berubah, image lama kembali sehat dan data tetap sama. Ini menguji rollback runtime per bot. Pemulihan seluruh rilis dan migrasi database memerlukan uji terpisah.

Uji juga kandidat dengan ekspor adapter yang hilang pada salinan checkout sementara. Installer harus berhenti sebelum mengganti `.env`, tag runtime dan konfigurasi Compose yang sudah bekerja. Ulangi `compare` setelah kegagalan.

## Instalasi baru dan peralihan panel

Gunakan VM baru atau hentikan hanya stack dan bot sintetis sebelumnya di VM uji. Gunakan folder, port, state dan proyek Compose yang terpisah. Untuk pemasangan baru, jalankan dari `/opt/i2` dengan `ZCLOUD_STATE_DIR=/opt/i2/fresh/.engine bash current/install.sh --whatsapp --dir /opt/i2/fresh --port 3102 --non-interactive`. Periksa kesehatan container, halaman utama dan `/healthz`, kapasitas node, mount XFS, aturan firewall dan daftar migrasi.

Untuk peralihan panel, pasang `--panel-only` di `/opt/i2/panel` pada port 3103. Buat akun sintetis dan ambil bukti privat identitas proyek serta konfigurasi. Jalankan kembali installer menggunakan `--whatsapp --dir /opt/i2/panel --non-interactive`. Verifikasi akun, proyek, kunci enkripsi dan password PostgreSQL tetap sama, lalu cek agent dan kuota.

Hapus VM sementara setelah memperoleh hasil anonim. Jangan memublikasikan log mentah, file bukti, kredensial atau disk VM.
