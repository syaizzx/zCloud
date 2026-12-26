# zCloud

zCloud menjalankan hosting WhatsApp bot di satu VPS. Landing page, akun, dashboard, billing, dan panel operator memakai Next.js dan Tailwind. Fastify menangani API dengan PostgreSQL dan Prisma. Engine WhatsApp tetap bisa dijalankan dari CLI operator.

## Instalasi

Pada Ubuntu 24.04, siapkan Git lalu ambil repositori:

```bash
git clone https://github.com/syaizzx/zCloud.git
cd zCloud
sudo bash install.sh
```

Pada instalasi pertama dari terminal, pilih mode akses, lalu masukkan email dan kata sandi admin. Untuk HTTPS, masukkan nama domain tanpa awalan `https://`. Kata sandi tidak ditampilkan saat diketik.

| Mode | Opsi installer | Akses |
|---|---|---|
| Lokal | `--port 3000` | `http://127.0.0.1:3000` dari VPS, termasuk fitur akun |
| IPv4 publik | `--public-ip --port 3000` | Landing page HTTP lewat IPv4 publik dan port 3000 |
| Domain HTTPS | `--domain zcloud.example.com` | Web publik dan fitur akun lewat HTTPS |

Untuk IPv4 publik, izinkan TCP pada port yang dipilih di firewall dan security group. Untuk HTTPS, ganti domain contoh, arahkan DNS ke VPS, dan izinkan TCP 80/443. Gunakan URL domain yang ditetapkan di installer untuk mendaftar dan masuk.

Satu kali menjalankan installer menyiapkan Docker jika diperlukan, PostgreSQL, katalog paket, web, API, node lokal, agent, dan image runtime WhatsApp. Service berjalan kembali saat Docker hidup setelah reboot. Installer mempertahankan database, akun, dan instance lama ketika dijalankan ulang. Cadangkan database dan volume sesi sebelum memperbarui instalasi.

Masuk melalui halaman login dengan email dan kata sandi yang kamu pilih, lalu buka **Panel Operator** di `/panel`. Untuk instalasi otomatis tanpa terminal, gunakan `--non-interactive`. Installer akan membuat kredensial awal di `/opt/zcloud/admin.credentials` jika belum ada operator. File ini hanya bisa dibaca root. Instalasi ulang mempertahankan akun operator yang sudah ada.

### Perbarui instalasi yang sudah ada

```bash
cd ~/zCloud
git pull --ff-only
sudo bash install.sh
```

Opsi akses yang tersimpan digunakan kembali. Untuk mengaktifkan akun publik pada deployment yang sebelumnya memakai IP publik HTTP, arahkan DNS dan jalankan ulang instalasi dengan `sudo bash install.sh --domain zcloud.example.com`. Gunakan `--dir` bila instalasi awal memakai folder khusus.

### Pengembangan lokal

Gunakan Node.js 24, pnpm, dan PostgreSQL. Buat database PostgreSQL untuk development, atur `DATABASE_URL`, lalu jalankan:

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm --filter @zcloud/database build
```

Jalankan `pnpm dev:api` dan `pnpm dev:web` pada terminal terpisah. Buka `http://127.0.0.1:3000`. Versi web ini membutuhkan dependensi proyek dan database untuk menguji fitur akun.

## Akun, billing, dan panel

Daftar dan masuk melalui web. Pelanggan dapat melihat paket, mengajukan trial Play, atau membeli paket melalui Midtrans jika pembayaran telah diaktifkan. Operator meninjau pengajuan trial Play dari `/panel`. Setelah disetujui, bot dibuat otomatis dan masa trial dimulai ketika instance sehat.

Di `/panel`, pengajuan pelanggan yang disetujui otomatis membuat dan menautkan instance sesuai paket. Penautan manual tersedia untuk instance lama dari CLI. Instance WhatsApp lama hanya dapat ditautkan jika berjalan dan belum memiliki sesi. Pelanggan dapat membuka **Instance Saya** untuk melihat status, resource, dan log, mengatur daya, serta melakukan pairing lewat QR atau kode. Hubungkan setiap akun WhatsApp dari menu **Perangkat tertaut** di ponsel.

### Konfirmasi pembayaran tanpa Midtrans

Saat Midtrans belum aktif, invoice pending muncul di **Pengajuan pelanggan** pada Panel Operator. Pilih **Konfirmasi bayar** setelah dana diterima atau **Tolak** untuk membatalkan invoice. Konfirmasi menyimpan pencatatan pembayaran oleh operator dan mengantrekan pembuatan bot. Pelanggan melihat bot di **Instance Saya** setelah runtime sehat.

### Aktifkan pembelian otomatis

Saat instalasi dengan domain, berikan Server Key Midtrans melalui file privat. Mode Sandbox atau produksi mengikuti jenis kunci. Midtrans memerlukan Payment Notification URL publik di dashboard merchant.

```bash
sudo bash install.sh --domain zcloud.example.com --midtrans-key-file /root/midtrans.key
```

Atur Payment Notification URL di Midtrans ke `https://zcloud.example.com/api/billing/webhooks/midtrans` dan uji pembayaran di Sandbox sebelum beralih ke produksi. Instalasi berikutnya mempertahankan kunci yang tersimpan.

Checkout memeriksa kapasitas saat tautan dibuat. Setelah webhook diverifikasi ke Midtrans, pesanan dibayar masuk antrean provisioning. Instance muncul di **Instance Saya** setelah runtime sehat, dan masa aktif dimulai saat itu. Pelanggan kemudian melakukan pairing WhatsApp. Instance otomatis dihentikan setelah masa aktif berakhir. Jika kapasitas habis setelah pelanggan membayar, permintaan refund muncul di panel operator untuk diproses di Midtrans.

## Masukkan proyek bot

Simpan kode fitur dan aset bot di folder root [`bot/`](bot/). Entry point [`index.mjs`](bot/index.mjs) dipanggil oleh koneksi WhatsApp zCloud. Installer memasukkan folder ini ke image WhatsApp untuk instance baru. Lihat [cara menyambungkan proyek bot](bot/README.md) untuk format handler dan dependensi.

## Paket awal

| Paket | Harga | CPU | RAM |
|---|---|---|---|
| Play | Gratis selama 3 hari | 0,25 vCPU | 256 MiB |
| Starter | Rp45.000/bulan | 0,5 vCPU | 512 MiB |
| Medium | Rp89.000/bulan | 1 vCPU | 1 GiB |
| High | Rp159.000/bulan | 2 vCPU | 2 GiB |

Setiap paket memberi satu instance dan satu sesi WhatsApp saat sudah diprovision.

## Sistem node dan paket

Installer membuat node lokal dengan anggaran awal 75% CPU dan menyisihkan minimal 768 MiB RAM untuk sistem dan web. Anggaran node dan paket yang sudah dikonfigurasi tetap dipakai. Untuk memeriksa kapasitas setelah instalasi:

```bash
cd /opt/zcloud
sudo docker compose exec -T agent node engine/cli.mjs node status
```

Untuk menjalankan contoh CLI dari checkout secara langsung, gunakan Node.js 24, Linux, serta akun dan konteks Docker yang sama dengan installer. Database engine berada di direktori state operator. Pada instalasi sudo standar lokasinya `/root/.local/state/zcloud`. Gunakan `ZCLOUD_STATE_DIR` saat instalasi jika instalasi lama memakai direktori berbeda.

Instance yang berhenti tetap memegang CPU dan RAM yang dialokasikan. Perubahan paket berlaku untuk instance baru. Docker memberi setiap instance volume sesi, jaringan sendiri, dan batas log. Kuota disk per instance belum tersedia.

### Pairing WhatsApp dari terminal

```bash
node engine/cli.mjs instance pair bot-qr --method qr
node engine/cli.mjs instance pairing bot-qr
node engine/cli.mjs instance pair bot-kode --method code --phone +628123456789
node engine/cli.mjs instance pairing bot-kode
```

Ganti nomor contoh dengan nomor milikmu. Untuk QR, pindai hasil dari terminal lewat **Perangkat tertaut → Tautkan perangkat**. Untuk kode, pilih opsi tautkan dengan nomor telepon di WhatsApp, lalu masukkan kode yang tampil di terminal. Ulangi perintah `pairing` jika runtime masih menunggu respons. Jika percobaan kedaluwarsa atau gagal, jalankan `pair` lagi. Untuk membatalkan, gunakan `instance cancel-pairing ID`. Jaga kerahasiaan keluaran pairing.

Runtime memakai fork [Itsukichann/Baileys](https://github.com/Itsukichann/Baileys) yang dikunci ke paket `@itsukichan/baileys@7.4.0`. Status `requesting_code` berarti runtime menunggu proses pengiriman permintaan pairing. Gunakan kode terbaru saat statusnya `code_ready`. Status itu menunjukkan kode sudah tersedia, sedangkan tautan berhasil ketika WhatsApp melaporkan `connected`. Hitung mundur di terminal menunjukkan berapa lama zCloud menampilkan kode. WhatsApp dapat mengakhiri percobaan lebih cepat. Jika percobaan gagal, ambil status dengan `instance whatsapp-status ID` agar kode rahasia tetap tersembunyi. Bagian `pairingFailure` menunjukkan tahap kegagalan dan kode status dari Baileys atau WhatsApp jika tersedia.

Setelah terhubung, kirim pesan `faq` dari akun lain ke nomor bot. Gunakan `instance whatsapp-status ID` untuk melihat status WhatsApp dan `instance logs ID` untuk melihat log runtime. Baileys merupakan integrasi tidak resmi. Uji dengan akun WhatsApp yang kamu kontrol.

### Operasional node

- `instance start|stop|restart ID` mengontrol container. `instance status ID` menampilkan status Docker, sedangkan `instance stats ID` juga menampilkan penggunaan saat ini.
- Jika CLI atau Docker berhenti saat provisioning, jalankan `node engine/cli.mjs reconcile` setelah Docker tersedia. Perintah melanjutkan keadaan yang tercatat di database.
- `instance delete ID --yes` menghapus container, jaringan dan sesi instance serta melepas alokasinya.
- Database disimpan di `~/.local/state/zcloud/node.sqlite` secara default. Gunakan `ZCLOUD_STATE_DIR` untuk menentukan direktori lain. Database node terikat pada satu Docker Engine.
- Sesi WhatsApp disimpan terenkripsi di volume. Database node memegang kunci sesi. Simpan backup database dan volume dengan akses terbatas, dan lindungi backup kunci secara terpisah. Operator yang memiliki akses Docker dapat membaca konfigurasi container.

Untuk menguji provisioning tanpa akun WhatsApp, bangun image melalui `node engine/cli.mjs runtime build smoke`, lalu buat instance dengan `--runtime smoke`. Runtime node memerlukan Linux dengan Docker. Pengujian engine membutuhkan Linux dengan Docker.
