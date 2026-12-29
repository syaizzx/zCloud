# Memulihkan backup zCloud

Gunakan backup dengan penanda `COMPLETE`, file deployment `.env` yang sesuai, dan checkout versi yang sama dengan backup. Lakukan pemulihan pada host uji atau deployment kosong. Pastikan node asal tidak menjalankan instance dari backup yang sama ketika node pengganti diaktifkan.

Untuk arsip terenkripsi, jalankan di host pemulihan tepercaya dengan folder baru. Hentikan proses jika salah satu langkah gagal.

```bash
set -euo pipefail
umask 077
mkdir pemulihan
age -d -i backup.key backup.tar.age | tar -xf - -C pemulihan
cd pemulihan
test -f COMPLETE
sha256sum -c SHA256SUMS
```

Gunakan nama arsip dan lokasi kunci privat yang sesuai. Pulihkan `.env` dari arsip ke deployment tujuan dengan izin `0600` sebelum menjalankan installer. Pertahankan `ZCLOUD_AUTH_ENCRYPTION_KEY` asli agar data 2FA dan integrasi terbaca. Siapkan juga proyek bot dan adapter yang sesuai. Untuk backup lama berbentuk folder, periksa checksum dari folder itu dan gunakan salinan `.env` terpisah. Jangan menimpa deployment aktif.

1. Pulihkan `postgres.dump` ke **database PostgreSQL kosong** dengan `pg_restore --exit-on-error --no-owner`. Pertahankan file dump asli. Arahkan `POSTGRES_DB` di konfigurasi deployment ke database yang dipulihkan. Jalankan migrasi hanya setelah verifikasi awal.
2. Hentikan agent dan API pada deployment tujuan. Salin `node.sqlite` ke direktori host dari `ZCLOUD_STATE_DIR` dengan mode `0600`. Gunakan direktori state yang kosong agar tidak ada SQLite WAL lama yang ikut terbaca. File ini juga menyimpan kunci pembuka sesi bot.
3. Jalankan agent. Jika Docker Engine berbeda, ikat kembali salinan database node ke engine tujuan dari folder deployment. Perintah ini mempertahankan scope dan ID instance agar engine menemukan volume yang dipulihkan.

   ```bash
   sudo docker compose up -d agent
   sudo docker compose exec -T agent node engine/cli.mjs node rebind --yes
   ```

4. Untuk setiap arsip di `volumes.txt`, ambil ID di antara awalan `zc-SCOPE-` dan akhiran `-session`. Siapkan volume kosong dengan `sudo docker compose exec -T agent node engine/cli.mjs instance prepare-storage ID`, lalu ekstrak arsip ke root volume yang dilaporkan, sambil mempertahankan UID/GID. Untuk volume berkuota, siapkan XFS dan image helper pada host tujuan sebelum memanggil perintah ini. API tetap berhenti saat volume dipulihkan.
5. Jalankan installer dari checkout. Setelah image siap, jalankan `sudo docker compose exec -T agent node engine/cli.mjs reconcile` di folder deployment untuk membangun ulang container berdasarkan status tersimpan. Uji login, invoice, dan satu bot sebelum mengarahkan pengguna ke host itu. Verifikasi konfigurasi lokal dan jalankan tes koneksi dari pelanggan yang mengontrol nomor WhatsApp tersebut.

Untuk instalasi HTTPS, gunakan `-f compose.yml -f compose.https.yml` pada perintah Compose. Simpan backup di lokasi privat karena salinan database, kunci sesi, dan volume dapat membuka akses ke data pelanggan.

Jika proyek bot memakai database eksternal, pulihkan database tersebut dengan prosedur penyedianya. Backup volume hanya mencakup data yang disimpan di volume instance.
