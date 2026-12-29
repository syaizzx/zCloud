# Pengujian zCloud

Manifest [package.json](package.json) menetapkan Node.js `>=22`. Gunakan Node.js 24 agar sesuai dengan CI dan image API/web, serta versi pnpm pada kolom `packageManager`. Jalankan dari direktori utama repositori.

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm build
pnpm typecheck
pnpm test
```

Tes notifikasi email memakai OpenSSL untuk sertifikat sementara, SMTP lokal dengan TLS, agent simulasi, dan skema PostgreSQL terpisah.

Sebagian test unit dan engine dapat berjalan tanpa PostgreSQL. Agar lifecycle API, checkout, webhook, race condition, dan provisioning ikut diuji, sediakan PostgreSQL khusus test lalu set `ZCLOUD_TEST_DATABASE_URL`. Test memakai schema acak untuk mengisolasi data pada setiap run dan menjalankan migrasi di schema tersebut. Schema test tertinggal di database khusus test setelah run, sehingga database itu sebaiknya hanya dipakai untuk pengujian. Jangan arahkan URL ini ke database deployment.

```bash
export ZCLOUD_TEST_DATABASE_URL='postgresql://zcloud_test:password@127.0.0.1:5432/zcloud_test'
export DATABASE_URL="$ZCLOUD_TEST_DATABASE_URL"
pnpm build
pnpm test
```

Lifecycle API memakai PostgreSQL nyata, tetapi agent WhatsApp dan endpoint Midtrans/OAuth memakai fixture lokal. Hasilnya menguji logika integrasi, callback, otorisasi, retry, dan idempotensi tanpa menghubungi provider atau nomor WhatsApp sungguhan. Test storage memakai direktori sementara. CI menjalankan build dan test dengan PostgreSQL 16, serta test kuota project XFS pada runner Linux disposable dengan Docker. Test GitHub Actions tidak memasang atau mengubah deployment pelanggan.

## Regresi sesi WhatsApp

Job GitHub Actions `whatsapp-session` menjalankan tes ini pada push dan pull request. Untuk mengulang secara lokal, jalankan dari root repositori. Tes ini menggunakan adapter tiruan tanpa koneksi WhatsApp. Tes membuat sesi sintetis pada tmpfs, menghitung penulisan selama 100 perubahan serentak, memuat ulang sesi, lalu memastikan pembatalan tidak mengembalikan sesi yang sudah dihapus.

```bash
bash test/build-session.sh
docker run --rm --network none --tmpfs /state:uid=1000,gid=1000,mode=0700 \
  --mount "type=bind,src=$PWD/test,dst=/app/test,readonly" \
  -e ZCLOUD_QA_TMPFS=yes zcloud-session-qa node /app/test/fixtures/session-storage.mjs
```

## Reset instalasi uji

**Khusus VPS uji terisolasi. Jangan jalankan pada deployment aktif.**

Untuk memulai ulang semua data pada deployment standar `/opt/zcloud`, jalankan `sudo bash reset-test.sh --yes` dari checkout. Perintah ini menghapus semua instance node dan sesi WhatsApp, database web termasuk akun admin dan pelanggan, langganan serta tagihan, konfigurasi deployment, dan sertifikat Caddy. File proyek bot di checkout tetap ada. Setelah reset selesai, jalankan `sudo bash install.sh` untuk membuat instalasi dan akun operator baru. Siapkan backup jika masih ada data yang dibutuhkan.
