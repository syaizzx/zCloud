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

## Mode instalasi dan adapter

Gunakan runner Linux terpisah dengan Docker lokal, Compose v2.24.4+, Python 3 dan curl. Jalankan `bash test/adapter.sh` untuk memeriksa ekspor adapter dan handler sintetis di Docker. Tes tidak menghubungkan WhatsApp. Jalankan `sudo bash test/panel-install.sh` untuk memasang demo dan panel pada dua proyek sementara, menguji halaman depan, pendaftaran, login, pembatasan pesanan serta persistensi saat instal ulang panel. Pembersihan hanya menyasar proyek QA yang dibuat tes ini.

Untuk pengujian hosting lengkap, ikuti [regresi installer di VM Ubuntu 24.04](docs/installer-qa.md). Tes memakai adapter sintetis dan membandingkan data sebelum serta sesudah upgrade.

## Pemeriksaan kesehatan container

Untuk [diagnosis lokal](infra/doctor.md), jalankan `python3 -IB test/doctor.py` dengan Python 3.11+ dan OpenSSL. Tes mencakup TLS lokal, izin file, penanganan galat, penyamaran data sensitif, kode keluar dan simulasi respons dependensi. Di runner Linux terpisah dengan iproute2, iptables dan dukungan network namespace, jalankan `sudo bash test/doctor-firewall.sh`. Tes ini memuat aturan dari `infra/egress.sh` di jaringan sementara dengan daftar bridge Docker kosong.

`test/panel-install.sh` memeriksa hasil diagnosis instalasi dan migrasi tertunda dengan PostgreSQL nyata. `test/restore-docker.sh` juga memeriksa socket agent, ID image runtime, umur arsip terenkripsi dan mount XFS saat menyiapkan pemulihan sintetis.

Jalankan `python3 -IB test/healthcheck.py` dari root repository dengan akses Docker dan Compose v2. Tes membangun image API dan web sementara, mengambil perintah pemeriksaan dari Compose, lalu menjalankannya di container tanpa jaringan luar. Server HTTP uji menyimulasikan respons 200, 503 dan koneksi yang macet. Port tertutup harus ditolak. Tes juga menjalankan Next.js produksi dan memeriksa endpoint internal serta halaman utama.

Probe web memanggil `/healthz` langsung di container Next.js. Di sisi publik, Caddy tetap meneruskan `/healthz` ke API yang memeriksa PostgreSQL. Installer juga meminta halaman utama melalui Caddy agar kesalahan rendering saat aktivasi terlihat. Probe berkala tidak merender halaman utama.

Probe API di Compose memanggil `/readyz`. Jalankan `python3 -IB test/monitor.py` untuk menguji pencatatan insiden dan kegagalan pengiriman peringatan. Gunakan `sudo bash test/monitor-docker.sh` di runner Linux terpisah dengan Docker, Compose, age, xfsprogs dan akses loop device. Tes menggunakan jaringan internal, data sintetis dan file XFS 768 MiB. Tes menahan lock provisioning lebih dari 120 detik dan memeriksa pemulihan setelah gangguan. Ambang disk dinaikkan untuk simulasi. Peringatan masuk ke file sementara. Lihat [panduan pemantauan](infra/monitor.md).

## Regresi backup

Jalankan dari root repo pada runner QA terpisah dengan Bash, Docker Compose v2, age, OpenSSL dan Python 3.11 atau lebih baru. Tes Docker membangun agent dengan akses Docker socket. Gunakan host uji yang tepercaya.

```bash
sudo bash test/backup.sh
python3 -IB test/restore.py
sudo bash test/backup-docker.sh
sudo bash test/backup-worker.sh
sudo bash test/restore-docker.sh
```

Tes Python memeriksa penolakan target aktif, checksum tidak lengkap, identitas salah, arsip rusak, path berbahaya dan ruang terbatas. Gunakan akun biasa. Tes ini memakai berkas PostgreSQL sintetis. Tes worker menjalankan pemulihan dump PostgreSQL nyata melalui `pg_restore` setelah `restore.sh --prepare`.

Tes shell pertama menyimulasikan perintah Docker, termasuk penghentian paksa, kegagalan inspeksi dan bot yang sempat berjalan lalu berhenti lagi saat penyalinan. Tes shell kedua membuat proyek Compose sementara dengan PostgreSQL, agent dan volume Docker nyata. API serta bot sintetis mengatur waktu shutdown. Tes memeriksa data terakhir yang disimpan bot, status container setelah backup, integritas SQLite dan pemulihan PostgreSQL ke database kosong. Tes ini juga memaksa bot gagal ketika menerima SIGTERM dan memastikan tidak ada arsip yang diterbitkan serta layanan sebelumnya kembali berjalan.

Tes shell ketiga menjalankan migrasi Prisma, API, worker provisioning, PostgreSQL, agent dan Docker pada proyek Compose terpisah. Pesanan berstatus lunas dibuat langsung di database QA tanpa transaksi eksternal. Agent QA menggunakan tag image khusus untuk bot sintetis. Tes memulai backup ketika worker masih menunggu status WhatsApp. Setelah restore, tes mencocokkan pembayaran, pemilik, langganan, identitas engine, keberadaan kunci sesi dan penulisan terakhir bot. Tes ini tidak menguji integrasi gateway, WhatsApp asli atau pemulihan pada VPS kedua.

Tes `restore-docker.sh` menjalankan tes worker sekali lagi untuk membuat arsip sintetis segar. Jalankan pada runner disposable dengan `xfsprogs`, loop device, dan izin mount. Tes memakai file loop baru 1536 MiB, meniru perubahan identitas Docker Engine, menguji kuota kernel 8 MiB, rebind, pemulihan database, kunci dan file volume, serta dua kali rekonsiliasi. Adapter tiruan tidak menghubungi WhatsApp. Tes tidak mengubah firewall atau menjalankan aktivasi installer penuh.

Tes `restore-docker.sh` juga menjalankan `test/backup-jobs.sh` dengan fixture sintetis yang baru dibuat. Sediakan klien OpenSSH. Server SFTP uji berada di container tanpa antarmuka jaringan luar. OpenSSH dijalankan melalui `docker exec` tanpa membuka port. Pengujian mencakup pin kunci host, retry, retensi, pemantauan usia, notifikasi ke hook lokal, korupsi arsip serta dua pemulihan PostgreSQL. Tidak ada timer yang dipasang. Periksa unit dengan `systemd-analyze verify infra/systemd/zcloud-backup*`.

Lihat [checklist kesiapan produksi](ROADMAP.md) untuk cakupan yang tersisa.

Lihat [latihan pemulihan lintas host](docs/recovery-drill.md) untuk validasi operator, TOTP dan sesi sintetis pada VM pengganti.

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
