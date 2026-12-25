# zCloud

Fondasi web untuk managed WhatsApp bot hosting di satu VPS. Rilis awal berisi landing page, simulasi interaktif, Caddy dan endpoint kesehatan. Checkout, pairing dan kontrol bot pada landing page adalah demo browser. Implementasi runtime WhatsApp, autentikasi pelanggan dan pembayaran tercantum di [roadmap](ROADMAP.md).

## Instal di Ubuntu 24.04 LTS

Untuk server publik, arahkan DNS domain ke VPS dan izinkan koneksi masuk TCP pada port 80 dan 443. Instal Git jika VPS belum memilikinya.

```bash
git clone https://github.com/syaizzx/zcloud.git
cd zcloud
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
