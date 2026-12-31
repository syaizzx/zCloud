# Memulihkan backup zCloud

## Periksa arsip sebelum pemulihan

Gunakan host Linux tepercaya dengan Python 3.11 atau lebih baru, SQLite dari pustaka standar Python dan `age`. Gunakan akun biasa dengan akses ke kunci privat lokal. Pilih hanya backup dari sumber yang dipercaya. Enkripsi age melindungi isi arsip, tetapi tidak membuktikan identitas pembuatnya.

Siapkan ruang kerja privat di luar deployment. Sediakan sedikitnya dua kali ukuran arsip ditambah 64 MiB untuk pemeriksaan, serta ruang untuk isi volume setelah dekompresi. Pemeriksaan memakai filesystem tempat direktori kerja berada. Kapasitas PostgreSQL dan pool XFS tujuan tetap harus diperiksa terpisah.

```bash
umask 077
mkdir -m 700 "$HOME/zcloud-recovery"
chmod 600 backup.key
TMPDIR="$HOME/zcloud-recovery" bash restore.sh backup.tar.age --identity backup.key --check
```

Mode `--check` menghapus hasil sementara ketika selesai. Untuk menyimpan hasil tanpa menjalankan layanan, gunakan nama direktori baru di bawah direktori privat yang sudah tersedia. Mode ini mengulang pemeriksaan dan menolak direktori yang sudah ada, termasuk direktori kosong.

```bash
bash restore.sh backup.tar.age --identity backup.key --prepare "$HOME/zcloud-recovery/snapshot"
```

- Skrip menerima format v1 dan format awal terenkripsi tanpa file `FORMAT` (v0) dengan struktur yang sesuai. Versi format backup berbeda dari versi aplikasi. Gunakan checkout, adapter operator dan lockfile yang sesuai dengan deployment asal.
- Pemeriksaan mencakup dekripsi, `COMPLETE`, checksum seluruh berkas, format kunci panel, header dump PostgreSQL, integritas SQLite, scope, inventaris volume, kunci sesi WhatsApp dan struktur arsip volume. Link dan file khusus dalam arsip ditolak.
- Hasil `--prepare` berisi data sensitif dalam bentuk terbuka. Direktori hasil memakai izin 0700 dan file 0600. Jangan memasukkannya ke Git atau memindahkannya ke penyimpanan publik.
- Kedua mode tidak menjalankan Docker, menulis ke deployment, membuka koneksi WhatsApp, atau menguji apakah kunci panel dapat mendekripsi kredensial dalam database. Uji pemulihan penuh diperlukan untuk memastikan layanan dapat berjalan.

## Pulihkan data ke VPS pengganti

Gunakan VPS khusus yang kosong dan siapkan Docker Engine lokal pada `/var/run/docker.sock`, Compose v2, `age`, Python 3.11+, serta mount XFS kosong milik root dengan project quota aktif. Gunakan mount persisten yang tersedia sebelum Docker mulai, dengan opsi `prjquota,nodev,nosuid,noexec`. Proses ini tidak memformat disk. Mount harus khusus untuk node pengganti. Jangan pakai pool deployment lain.

Sebelum membuat direktori tujuan, pemulihan memeriksa apakah Docker mendukung pembatasan CPU, RAM, swap dan jumlah proses. CPU dan RAM harus cukup untuk alokasi node asal. Jika pemeriksaan gagal, periksa dukungan cgroup dan kapasitas host pengganti.

1. Gunakan checkout yang sesuai dengan versi backup. [Siapkan adapter dan proyek bot](../bot/README.md#adapter-whatsapp) milik operator. Kode itu harus sudah ditinjau. Uji impor adapter berjalan tanpa jaringan atau akses ke data pelanggan.
2. Pilih direktori tujuan yang belum ada di bawah direktori tepercaya milik root. Jangan memakai direktori deployment aktif maupun folder hasil `--prepare`. Pastikan kunci privat hanya dapat dibaca pemiliknya.
3. Jalankan dari checkout dengan nama arsip, lokasi identitas, target dan mount yang sesuai. Skrip memvalidasi ulang arsip dan membersihkan area kerja privat saat selesai.

```bash
sudo bash restore.sh backup.tar.age --identity backup.key \
  --recover /opt/zcloud-recovered --storage /mnt/zcloud-recovery
```

Skrip memilih nama proyek Compose baru, memeriksa konflik scope Docker lokal, menyalin SQLite, mengikat node ke Docker Engine tujuan dan mempertahankan identitas instance. Perhitungan reservasi menggunakan 90% ruang kosong XFS. Project ID lama dipertahankan, volume lama tanpa project ID diberi kuota. PostgreSQL dipulihkan ke volume baru dalam satu transaksi. Isi, pemilik file dan kuota setiap volume diperiksa. API, agent HTTP dan bot belum berjalan. PostgreSQL dihentikan setelah pemeriksaan.

Konfigurasi yang dikenali dari installer, termasuk kunci enkripsi panel dan kredensial PostgreSQL, dipertahankan. Jalur host dan nama proyek dibuat ulang. Akses awal dibatasi ke loopback. Periksa secara privat pengaturan integrasi dan nilai khusus yang perlu dipasang kembali. Database eksternal milik bot perlu dipulihkan terpisah.

## Aktifkan setelah mengisolasi node asal

Pastikan node lama tidak dapat berjalan kembali, termasuk melalui restart otomatis Docker. Putuskan akses jaringannya atau matikan VM asal melalui penyedia infrastruktur. Konfirmasi `--source-offline` adalah pernyataan operator. Pemeriksaan Docker lokal tidak dapat mengetahui keadaan VPS lain. Jangan melakukan aktivasi bila status node lama belum diketahui.

Hanya jalankan perintah ini pada host pengganti khusus. Installer membangun image runtime, menyiapkan firewall serta mengaktifkan API dan bot. Pakai domain yang sesuai dengan konfigurasi OAuth dan webhook saat beralih ke HTTPS.

```bash
sudo bash install.sh --dir /opt/zcloud-recovered \
  --activate-restore --source-offline --domain panel.example.com
```

Installer memeriksa volume PostgreSQL, kapasitas, scope dan kuota XFS sebelum rekonsiliasi. Migrasi berjalan tanpa seeding paket atau pembuatan ulang operator. Setelah aktif, periksa `/healthz`, login operator dengan 2FA, integrasi terenkripsi, status pembayaran, kepemilikan instance, kuota, dan bot uji. Alihkan trafik pelanggan setelah verifikasi. Jangan menyalakan kembali node lama ketika node pengganti masih berjalan.

## Jika proses terputus

| Kondisi | Tindakan |
|---|---|
| Direktori target belum dibuat | Periksa arsip, ruang, status mount dan adapter. Perbaiki penyebabnya lalu ulangi pemeriksaan. |
| Ada `.restore-incomplete` | Hentikan proses aktivasi. Pertahankan target, volume dan arsip untuk diperiksa. Lihat nama proyek di `.env` secara privat. Periksa status PostgreSQL proyek itu. Ulangi impor pada host kosong terpisah atau setelah resource gagal ditinjau dan dibersihkan oleh operator. |
| Ada `.restore-ready` | Impor selesai. Jika aktivasi belum pernah dimulai, lakukan pemeriksaan node asal terlebih dahulu. Bila aktivasi terputus, periksa container dan jaringan proyek sebelum mencoba kembali. Jangan membuat ulang volume. |
| Ada `.zcloud-install` | Periksa status layanan dan log melalui Compose di direktori target. Jangan mengimpor ulang di atas deployment ini. |

Jangan mengganti nama penanda atau membuat penanda instalasi secara manual. Jika perlu kembali ke node lama, isolasi node pengganti dahulu dan rekonsiliasikan transaksi serta data yang berubah sejak backup. Untuk instalasi HTTPS gunakan `docker compose -f compose.yml -f compose.https.yml ps` dari direktori deployment.
