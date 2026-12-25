# zCloud

Fondasi web untuk managed WhatsApp bot hosting di satu VPS. Rilis awal berisi landing page, simulasi interaktif, Caddy dan endpoint kesehatan. Checkout, pairing dan kontrol bot pada landing page adalah demo browser. Operator dapat menguji node, paket, dan runtime WhatsApp dari terminal. Autentikasi pelanggan, integrasi web, dan pembayaran mengikuti [roadmap](ROADMAP.md).

## Instal di Ubuntu 24.04 LTS

Untuk server publik, arahkan DNS domain ke VPS dan izinkan koneksi masuk TCP pada port 80 dan 443. Instal Git jika VPS belum memilikinya.

```bash
git clone https://github.com/syaizzx/zCloud.git
cd zCloud
sudo bash install.sh --domain zcloud.example.com
```

Ganti `zcloud.example.com` dengan domainmu. Installer menyiapkan Docker Engine, Compose v2 dan curl bila diperlukan di Ubuntu 24.04. Caddy akan mengurus sertifikat HTTPS. File deployment disimpan di `/opt/zcloud` dan Caddy menyimpan datanya di volume Docker.

Untuk uji HTTP tanpa domain, jalankan perintah berikut dari checkout. Web hanya dapat diakses melalui loopback server pada `http://127.0.0.1:3000`.

```bash
sudo bash install.sh --port 3000
curl -fsS http://127.0.0.1:3000/healthz
```

Gunakan folder deployment terpisah dengan `--dir` jika ingin menguji mode lokal di VPS yang sudah memiliki instalasi publik. Rerun perintah dengan opsi yang sama setelah memperbarui checkout untuk membangun ulang web dengan konfigurasi dan volume yang tersimpan.

## Jalankan dari source

Dengan Node.js 24, jalankan `node server.mjs` lalu buka `http://localhost:3000`. Web dan endpoint `GET /healthz` dapat berjalan tanpa dependensi npm. Endpoint melaporkan status proses web dan uptime.

Untuk memeriksa deployment HTTPS:

```bash
cd /opt/zcloud
sudo docker compose -f compose.yml -f compose.https.yml ps
sudo docker compose -f compose.yml -f compose.https.yml logs --tail=80 proxy
```

Untuk deployment HTTP, jalankan perintah Compose dengan `-f compose.yml` saja.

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

Untuk menguji provisioning tanpa akun WhatsApp, bangun image melalui `node engine/cli.mjs runtime build smoke`, lalu buat instance dengan `--runtime smoke`. Runtime node memerlukan Linux dengan Docker. Termux dapat menjalankan landing page seperti pada bagian sebelumnya.
