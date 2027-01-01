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

## Cakupan pengujian dan hasil CI

Jalankan `pnpm test:coverage` setelah build dengan PostgreSQL uji seperti di atas. Perintah ini menjalankan seluruh `test/*.test.mjs` termasuk proses anak API. Reporter Node.js mencatat cakupan modul yang dimuat dari `apps/api/dist/lib` dan `engine`. Persentase mengacu pada JavaScript hasil kompilasi dan modul engine yang dijalankan. Pengujian Docker terpisah, WhatsApp nyata, browser dan Midtrans Sandbox berada di luar pengukuran ini.

Lihat **Summary** di GitHub Actions untuk jumlah tes dan cakupan cabang pemesanan, tinjauan operator, kapasitas, checkout dan provisioning. Log job **test** memuat nomor baris yang belum dijalankan. CI gagal jika ada tes gagal, dilewati, ditandai TODO, hasil cakupan hilang atau satu dari lima modul itu tidak menjalankan cabang apa pun. Bandingkan persentase antarkomit saat meninjau perubahan.

## Audit dependensi, rahasia dan image

Gunakan runner Linux x86_64 sementara dengan checkout lengkap, Bash, curl, tar, sha256sum, OpenSSL, Python 3, Docker dan Compose. Gunakan direktori sementara di disk dengan ruang cukup untuk database Trivy dan satu arsip image. Skrip memakai `TMPDIR` jika tersedia dan `/var/tmp` sebagai lokasi bawaan.

```bash
pnpm audit
npm --prefix runtime audit --package-lock-only
npm --prefix bot audit --package-lock-only
bash test/scan.sh secrets
bash test/scan.sh images
```

- Job **security** memeriksa tiga lockfile beserta dependensi pengembangan. Gitleaks memeriksa riwayat Git yang tersedia pada checkout lengkap dan isi file yang dilacak di direktori kerja. Temuan disamarkan. Jangan tempel nilai rahasia ke log. Cabut dan ganti kredensial yang terpapar sebelum membersihkan riwayat.
- Job **images** membangun dan memindai delapan image dengan tag sementara. Adapter WhatsApp berasal dari fixture. Pemindaian tidak mencakup adapter lokal, pustaka milik operator atau container yang sedang melayani pelanggan. Pindai ulang image aktual pada runner privat sebelum rilis.
- Skrip memeriksa SHA-256 Gitleaks dan Trivy sebelum menjalankannya. Trivy mengunduh database, lalu memindai paket OS dan aplikasi dari arsip Docker lokal. Ringkasan menghitung kombinasi unik advisory, paket, versi dan perbaikan per image. Periksa log untuk detail versi.
- Setiap temuan Critical menggagalkan job. Temuan High dengan versi perbaikan juga menggagalkan job pada image yang dibangun proyek. Temuan High pada binary Caddy resmi yang disertakan apa adanya dan temuan High tanpa versi perbaikan tetap dilaporkan untuk peninjauan sebelum rilis. Periksa ketersediaan versi penerbit dan komponen yang benar-benar digunakan. Kegagalan pemindai atau laporan tanpa hasil OS menggagalkan job.

## Mode instalasi dan adapter

Gunakan runner Linux terpisah dengan Docker lokal, Compose v2.24.4+, Python 3 dan curl. Jalankan `bash test/adapter.sh` untuk memeriksa ekspor adapter dan handler sintetis di Docker. Tes tidak menghubungkan WhatsApp. Jalankan `sudo bash test/panel-install.sh` untuk memasang demo dan panel pada dua proyek sementara, menguji halaman depan, pendaftaran, login, pembatasan pesanan serta persistensi saat instal ulang panel. Pembersihan hanya menyasar proyek QA yang dibuat tes ini.

Untuk pengujian hosting lengkap, ikuti [regresi installer di VM Ubuntu 24.04](docs/installer-qa.md). Tes memakai adapter sintetis dan membandingkan data sebelum serta sesudah upgrade.

## Pemeriksaan kesehatan container

Untuk [diagnosis lokal](infra/doctor.md), jalankan `python3 -IB test/doctor.py` dengan Python 3.11+ dan OpenSSL. Tes mencakup TLS lokal, izin file, penanganan galat, penyamaran data sensitif, kode keluar dan simulasi respons dependensi. Di runner Linux terpisah dengan iproute2, iptables dan dukungan network namespace, jalankan `sudo bash test/doctor-firewall.sh`. Tes ini memuat aturan dari `infra/egress.sh` di jaringan sementara dengan daftar bridge Docker kosong.

`test/panel-install.sh` memeriksa hasil diagnosis instalasi dan migrasi tertunda dengan PostgreSQL nyata. `test/restore-docker.sh` juga memeriksa socket agent, ID image runtime, umur arsip terenkripsi dan mount XFS saat menyiapkan pemulihan sintetis.

Jalankan `python3 -IB test/healthcheck.py` dari root repository dengan akses Docker dan Compose v2. Tes membangun image API dan web sementara, mengambil perintah pemeriksaan dari Compose, lalu menjalankannya di container tanpa jaringan luar. Server HTTP uji menyimulasikan respons 200, 503 dan koneksi yang macet. Port tertutup harus ditolak. Tes juga menjalankan Next.js produksi dan memeriksa endpoint internal serta halaman utama.

Probe web memanggil `/healthz` langsung di container Next.js. Di sisi publik, Caddy tetap meneruskan `/healthz` ke API yang memeriksa PostgreSQL. Installer juga meminta halaman utama melalui Caddy agar kesalahan rendering saat aktivasi terlihat. Probe berkala tidak merender halaman utama.

Probe API di Compose memanggil `/readyz`. Jalankan `python3 -IB test/monitor.py` untuk menguji pencatatan insiden dan kegagalan pengiriman peringatan. Gunakan `sudo bash test/monitor-docker.sh` di runner Linux terpisah dengan Docker, Compose, age, xfsprogs dan akses loop device. Tes menggunakan jaringan internal, data sintetis dan file XFS 768 MiB. Tes menahan lock provisioning lebih dari 120 detik dan memeriksa pemulihan setelah gangguan. Ambang disk dinaikkan untuk simulasi. Peringatan masuk ke file sementara. Lihat [panduan pemantauan](infra/monitor.md).

## Pemulihan pembayaran setelah API berhenti

Jalankan `sudo bash test/backup-worker.sh --crash` pada runner Linux khusus QA dengan Docker, Compose, OpenSSL dan Python 3. Gunakan hanya stack sementara yang dibuat skrip. Tes memerlukan beberapa menit karena worker benar-benar menjalani sepuluh percobaan dengan agent offline. Layanan WhatsApp dan gateway Midtrans disimulasikan. Semua transaksi dan akun bersifat sintetis.

Tes menahan lock PostgreSQL setelah settlement, menghentikan paksa API saat agent memeriksa bot, lalu mengulang gangguan tepat sebelum transaksi aktivasi selesai. Trigger sementara pada database QA menunda penulisan audit terakhir. Pemeriksaan mencocokkan pembayaran, jejak audit, kepemilikan, langganan, identitas engine, kunci sesi sintetis, ID container dan isi volume. Skenario refund tambahan memakai status tinjauan yang disiapkan di database QA. Lihat [panduan operator](docs/billing.md#aktivasi-tertunda-setelah-pembayaran).

## Checkout, rekonsiliasi dan refund

Jalankan `sudo bash test/backup-worker.sh --billing` pada runner Docker QA yang sama. Skrip membuat proyek Compose sementara, menjalankan migrasi dan seed, lalu memberi node kapasitas satu Medium. Tes [billing-race.mjs](test/fixtures/billing-race.mjs) mengirim permintaan langsung ke route Fastify melalui `inject`. PostgreSQL, worker, agent, SQLite dan container berjalan sungguhan. Respons Snap dan status transaksi dibuat di memori per nomor invoice. Bot memakai runtime sintetis.

Tes memeriksa perebutan slot, pengulangan checkout, webhook bersamaan dan tidak berurutan, rekonsiliasi tanpa webhook, perpanjangan, upgrade serta refund. Waktu reservasi dan masa aktif diubah pada baris QA. Tes membandingkan riwayat pelanggan dengan pembayaran, antrean operator dan grafik tujuh hari. Konfirmasi refund menggunakan operator QA dan TOTP sintetis. Integrasi Midtrans Sandbox dan perpindahan dana memerlukan verifikasi terpisah.

## Regresi tata letak setelah login

[Tes Chromium](test/browser-layout.cjs) memeriksa kontras teks dan lebar tabel pada halaman billing pelanggan serta daftar instance operator. Tes menjalankan 24 kombinasi dari dua halaman, enam ukuran layar dan dua tema. Jalankan terpisah dari `pnpm test` pada stack QA HTTP di loopback dengan port eksplisit.

Gunakan dua akun sintetis pada origin yang sama. Pelanggan perlu memiliki invoice dan operator perlu melihat minimal satu instance dengan pemilik. Setelah login, simpan hasil `context.storageState()` Playwright sebagai `buyer.json` dan `admin.json` di direktori privat di luar repositori. Gunakan konteks baru tanpa pilihan tema tersimpan agar aplikasi mengikuti tema browser. File ini memuat sesi aktif. Batasi izin direktori ke 0700 dan hapus penyimpanan sesi setelah pengujian.

Contoh berikut mengasumsikan `ZCLOUD_QA_ORIGIN` berisi origin QA tanpa garis miring akhir dan `ZCLOUD_QA_BROWSER_DIR` menunjuk ke direktori sesi. Gunakan runner dengan pustaka sistem Chromium. Tes mengizinkan pemuatan font Google dan membatasi permintaan lain ke origin QA.

```bash
deps=$(mktemp -d)
npm install --prefix "$deps" --ignore-scripts playwright@1.66.1 axe-core@4.14.1
"$deps/node_modules/.bin/playwright" install chromium
NODE_PATH="$deps/node_modules" node test/browser-layout.cjs
```

## Performa dan stabilitas

Jalankan pada runner QA Linux dengan cgroup v2, Python 3.10+, Docker Engine rootful di `/var/lib/docker`, Compose dan akses host ke bridge internal Docker. Sisakan ruang di `/var/tmp` dan filesystem Docker. Jangan arahkan runner ke deployment. Setiap perintah membuat stack sementara sendiri tanpa port publik. Gunakan satu mode per pengujian.

```bash
# Pengukuran singkat termasuk pemulihan API
sudo bash test/backup-worker.sh --performance

# Pengukuran yang sama dilanjutkan 24 jam. Simpan log privat di luar Git.
set -o pipefail
log=$(mktemp /var/tmp/zcloud-perf.XXXXXXXX)
sudo bash test/backup-worker.sh --soak | tee "$log"
python3 -IB test/performance-report.py < "$log"
```

[Runner](test/performance.py) menyiapkan tiga pelanggan sintetis dengan sesi QA dan invoice Starter berstatus lunas. Worker, PostgreSQL, SQLite, agent, Caddy, Next.js dan container berjalan nyata. Bot hanya melaporkan status belum tertaut. Tidak ada login pihak ketiga atau panggilan gateway. Koneksi HTTP baru melewati proxy internal tanpa TLS. Runner memeriksa isi respons sekaligus status HTTP.

1. Ukur idle, lalu amati antrean hingga tiga langganan aktif. Batas waktu antrean dua menit.
2. Jalankan 30 putaran per tingkat dengan 1, 2 dan 4 klien. Setiap klien meminta satu rute per putaran dengan jeda target satu detik. Rute bergilir mencakup instance, ringkasan tagihan, ketersediaan, paket dan halaman utama. Empat klien berbagi tiga akun. P95 API dihitung per tingkat memakai peringkat terdekat ke atas, terpisah dari web.
3. Restart hanya container API QA. Periksa kesiapan worker, akses ketiga akun dan jumlah instance.
4. Mode panjang menjalankan 24 blok masing-masing 720 permintaan dengan interval minimal lima detik antarputaran terjadwal. Setiap 12 putaran, periksa kesiapan dan ambil sampel resource, ukuran log, database, koneksi dan antrean. Putaran lambat dapat memperpanjang durasi. Laporan meminta 24 jam penuh, 1.440 sampel, 24 ringkasan dan penanda selesai sebelum memberi status PASS.

Pengaman lokal menghentikan pengukuran ketika RAM tersedia di bawah 2 GiB, ruang kosong di bawah 10 GiB, CPU host mencapai 85% selama 20 detik menurut sampel atau koneksi database mencapai 60. Pemeriksaan gagal bila isi respons meleset, p95 API per tingkat atau jam mencapai dua detik, proses berhenti, container mengalami OOM atau antrean muncul lagi setelah aktivasi. Ambang ini membatasi eksperimen dan tidak menjamin kapasitas produksi. Selisih ukuran log dipengaruhi rotasi. Nilai RAM cgroup meliputi cache.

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
