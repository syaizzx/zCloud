# Memulihkan backup zCloud

Gunakan backup dengan penanda `COMPLETE`, file deployment `.env` yang sesuai, dan checkout versi yang sama dengan backup. Lakukan pemulihan pada host uji atau deployment kosong. Pastikan node asal tidak menjalankan instance dari backup yang sama ketika node pengganti diaktifkan.

Masuk ke folder backup lalu jalankan `sha256sum -c SHA256SUMS` sebelum memulihkan file.

1. Pulihkan `postgres.dump` ke **database PostgreSQL kosong** dengan `pg_restore --exit-on-error --no-owner`. Pertahankan file dump asli. Arahkan `POSTGRES_DB` di konfigurasi deployment ke database yang dipulihkan. Jalankan migrasi hanya setelah verifikasi awal.
2. Hentikan agent dan API pada deployment tujuan. Salin `node.sqlite` ke direktori host dari `ZCLOUD_STATE_DIR` dengan mode `0600`. Gunakan direktori state yang kosong agar tidak ada SQLite WAL lama yang ikut terbaca. File ini juga menyimpan kunci pembuka sesi bot.
3. Pulihkan setiap arsip volume yang tercatat di `volumes.txt` ke volume kosong dengan nama yang sama. Gunakan label `io.zcloud.node` dengan nilai dari `node-scope.txt` dan label `io.zcloud.instance` dengan ID yang berada di antara awalan `zc-SCOPE-` dan akhiran `-session`. Ekstrak isi arsip ke root volume, dengan mempertahankan UID/GID. Jalankan ekstraksi sebagai root pada host yang kamu kelola.
4. Jalankan agent. Jika Docker Engine berbeda, ikat kembali salinan database node ke engine tujuan dari folder deployment. Perintah ini mempertahankan scope dan ID instance agar engine menemukan volume yang dipulihkan.

   ```bash
   sudo docker compose up -d agent
   sudo docker compose exec -T agent node engine/cli.mjs node rebind --yes
   ```

5. Jalankan installer dari checkout. Setelah image siap, jalankan `sudo docker compose exec -T agent node engine/cli.mjs reconcile` di folder deployment untuk membangun ulang container berdasarkan status tersimpan. Uji login, invoice, dan satu bot sebelum mengarahkan pengguna ke host itu. Verifikasi konfigurasi lokal dan jalankan tes koneksi dari pelanggan yang mengontrol nomor WhatsApp tersebut.

Untuk instalasi HTTPS, gunakan `-f compose.yml -f compose.https.yml` pada perintah Compose. Simpan backup di lokasi privat karena salinan database, kunci sesi, dan volume dapat membuka akses ke data pelanggan.

Jika proyek bot memakai database eksternal, pulihkan database tersebut dengan prosedur penyedianya. Backup volume hanya mencakup data yang disimpan di volume instance.
