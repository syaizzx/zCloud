# zCloud

zCloud menjalankan hosting WhatsApp bot di satu VPS. Landing page, akun, dashboard, billing, dan panel operator memakai Next.js dan Tailwind. Fastify menangani API dengan PostgreSQL dan Prisma. Engine WhatsApp tetap bisa dijalankan dari CLI operator.

## Instalasi

Pada Ubuntu 24.04, siapkan Git lalu ambil repositori:

```bash
git clone https://github.com/syaizzx/zCloud.git
cd zCloud
```

| Mode | Perintah | Akses |
|---|---|---|
| Lokal | `sudo bash install.sh --port 3000` | `http://127.0.0.1:3000` dari VPS, termasuk fitur akun |
| IPv4 publik | `sudo bash install.sh --public-ip --port 3000` | Landing page HTTP lewat IPv4 publik dan port 3000 |
| Domain HTTPS | `sudo bash install.sh --domain zcloud.example.com` | Web publik dan fitur akun lewat HTTPS |

Untuk IPv4 publik, izinkan TCP pada port yang dipilih di firewall dan security group. Untuk HTTPS, ganti domain contoh, arahkan DNS ke VPS, dan izinkan TCP 80/443. Gunakan URL domain yang ditetapkan di installer untuk mendaftar dan masuk.

Installer membangun web dan API, menyiapkan PostgreSQL di jaringan internal, menjalankan migration Prisma, dan menambahkan katalog awal. Konfigurasi di `/opt/zcloud/.env` memuat kredensial PostgreSQL. Database tersimpan di volume `pg_data`. Simpan backup database sebelum melakukan pembaruan deployment yang sudah menyimpan data pengguna.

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

Daftar dan masuk melalui web. Pelanggan dapat melihat paket, mengajukan trial Play, atau membeli paket melalui Midtrans jika pembayaran telah diaktifkan. Permintaan trial Play masih menunggu penyiapan instance.

Untuk memberi akses operator, buat satu akun lewat web lalu jalankan perintah berikut dari `/opt/zcloud`. Ganti alamat contoh dengan email akun operator.

```bash
sudo docker compose exec api pnpm --filter @zcloud/database exec tsx prisma/promote.ts operator@example.com
```

Untuk deployment domain, tambahkan opsi `-f compose.yml -f compose.https.yml` setelah `docker compose`. Masuk dengan akun tersebut dan buka `/panel`. Gunakan `/healthz` untuk memeriksa API dan koneksi database.

### Hubungkan panel pelanggan ke node

Jalankan agent di host VPS dengan akun operator yang sama dengan CLI engine. Jika sebelumnya menjalankan CLI melalui sudo:

```bash
sudo install -d -m 0750 -o root -g 1000 /var/lib/zcloud-agent
sudo env ZCLOUD_AGENT_GROUP=1000 "$(command -v node)" engine/agent.mjs
```

Biarkan agent berjalan. Agent menggunakan database SQLite operator dan menerima operasi melalui soket Unix di direktori tadi. API Docker mengakses soket tersebut sebagai grup 1000. Untuk database node yang disimpan di lokasi khusus, teruskan `ZCLOUD_STATE_DIR` yang sama saat menjalankan agent.

Di `/panel`, pilih instance yang sudah dibuat lewat CLI, isi nama dan email akun pelanggan, lalu tautkan. Pelanggan dapat membuka **Instance Saya** untuk melihat status, resource, log read-only, mengatur daya, dan pairing. QR web memerlukan image WhatsApp terbaru. Identitas generasi mesin dibuat otomatis untuk instance lama saat engine membaca database.

### Aktifkan pembelian otomatis

Jalankan agent, build image WhatsApp, dan pastikan node memiliki kapasitas untuk paket yang dijual. Samakan batas paket CLI dan katalog PostgreSQL untuk Starter (500 millicore, 512 MiB), Medium (1000 millicore, 1024 MiB), dan High (2000 millicore, 2048 MiB).

Untuk menguji Midtrans Sandbox, isi `ZCLOUD_MIDTRANS_SERVER_KEY` di `/opt/zcloud/.env` dengan Server Key Sandbox dan biarkan `ZCLOUD_MIDTRANS_PRODUCTION=false`. Jalankan ulang installer. Di Midtrans, atur Payment Notification URL ke `https://domain-zcloud.example/api/billing/webhooks/midtrans`. Gunakan domain deployment yang dapat diakses dari Midtrans. Uji dengan transaksi sandbox sebelum mengganti kunci dan mode ke produksi.

Checkout memeriksa kapasitas saat tautan dibuat. Setelah webhook diverifikasi ke Midtrans, pesanan dibayar masuk antrean provisioning. Instance muncul di **Instance Saya** setelah runtime sehat, dan masa aktif dimulai saat itu. Pelanggan kemudian melakukan pairing WhatsApp. Instance otomatis dihentikan setelah masa aktif berakhir. Jika kapasitas habis setelah pelanggan membayar, permintaan refund muncul di panel operator untuk diproses di Midtrans.

## Paket awal

| Paket | Harga | CPU | RAM |
|---|---|---|---|
| Play | Gratis selama 3 hari | 0,25 vCPU | 256 MiB |
| Starter | Rp45.000/bulan | 0,5 vCPU | 512 MiB |
| Medium | Rp89.000/bulan | 1 vCPU | 1 GiB |
| High | Rp159.000/bulan | 2 vCPU | 2 GiB |

Setiap paket memberi satu instance dan satu sesi WhatsApp saat sudah diprovision.

## Sistem node dan paket

Jalankan dari checkout di Linux atau VPS dengan Node.js 24 dan akses operator ke Docker Engine. Gunakan akun dan konteks Docker yang sama pada setiap perintah. Engine menolak pendaftaran node jika Docker tidak mendukung batas CPU, RAM, swap dan PID. Installer web tetap bisa dijalankan terpisah.

Contoh berikut menyisihkan alokasi uji untuk dua instance. Masukkan kapasitas yang ingin dialokasikan ke bot setelah menyisihkan kebutuhan sistem dan web. Satuan CPU adalah millicore. Nilai 500 setara 0,5 vCPU.

```bash
node engine/cli.mjs runtime build whatsapp
node engine/cli.mjs node set lokal --cpu-milli 1000 --memory-mib 1024
node engine/cli.mjs plan set starter --cpu-milli 500 --memory-mib 512
node engine/cli.mjs instance create bot-qr --plan starter
node engine/cli.mjs instance create bot-kode --plan starter
node engine/cli.mjs node status
node engine/cli.mjs instance stats bot-qr
```

Dengan kapasitas tersebut, instance ketiga ditolak. Instance yang berhenti tetap memegang CPU dan RAM yang dialokasikan. Perubahan paket berlaku untuk instance baru. Docker memberi setiap instance volume sesi, jaringan sendiri, dan batas log. Kuota disk per instance belum tersedia.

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
