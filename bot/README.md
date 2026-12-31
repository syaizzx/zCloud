# Memasang proyek bot ke zCloud

Operator menyiapkan proyek di folder `bot/`. Pelanggan membuka **Instance Saya** untuk menyalakan bot dan menghubungkan WhatsApp dari web.

## Adapter WhatsApp

Operator memilih dan meninjau pustaka sendiri. Tambahkan versi yang sudah ditinjau ke `bot/package.json` dan perbarui `bot/package-lock.json` dengan `npm --prefix bot install --ignore-scripts --package-lock-only`. Buat file lokal `bot/baileys.mjs` seperti contoh berikut. Ganti nama paket dengan nama dependensi yang dipilih.

```js
export {
  BufferJSON, initAuthCreds, proto, Browsers, DisconnectReason, makeWASocket
} from 'nama-paket-pilihan';
```

Adapter harus kompatibel dengan API socket dan format sesi yang dipakai runtime. Uji pairing, reconnect dan pemuatan salinan sesi uji sebelum mengganti versi. Simpan adapter lokal secara terpisah karena Git mengabaikannya. Jangan sertakan kredensial atau sesi di folder bot. Jangan menerima unggahan plugin pelanggan. Semua modul berjalan dalam proses yang dapat membaca data sesi.

### Periksa sebelum memasang

Jalankan `sudo bash infra/prepare-runtime.sh` dari root repositori untuk membangun kandidat tanpa mengganti tag runtime yang aktif. Build dapat mengunduh dependensi. Setelah build, pemeriksaan berjalan di container hanya-baca tanpa jaringan, kredensial deployment atau volume pelanggan. Impor modul menjalankan kode tingkat atas, jadi periksa kode dan dependensinya lebih dulu.

Pemeriksaan memerlukan fungsi `onMessage`, `makeWASocket`, `initAuthCreds`, `BufferJSON.replacer`, `BufferJSON.reviver`, `proto.Message.AppStateSyncKeyData.fromObject` dan `Browsers.ubuntu`. Nilai `DisconnectReason.loggedOut` dan `DisconnectReason.restartRequired` harus berupa bilangan bulat.

Installer menjalankan pemeriksaan yang sama sebelum mengganti konfigurasi hosting dan menyimpan ID image yang lolos. Agent memeriksa keberadaan ID tersebut saat membaca kapasitas. Bila image hilang atau agent lama tidak melaporkan kesiapan, pesanan baru dan trial diblokir. Jalankan ulang installer dengan adapter yang sesuai. Pemeriksaan ekspor belum membuktikan pairing, koneksi atau kompatibilitas sesi asli.

## Sambungkan proyek

1. Salin handler, plugin, aset, dan modul database proyek ke `bot/`. Pertahankan struktur folder yang dibutuhkan oleh impor antarfile.
2. Cari fungsi proyek yang menerima pesan dan memanggil fitur. Sambungkan fungsi itu dari [`bot/index.mjs`](index.mjs) melalui ekspor `onMessage`. Jika file utama proyek juga membuka koneksi WhatsApp, pisahkan logika penangan pesan supaya dapat memakai koneksi dari zCloud.
3. Masukkan dependensi produksi yang diperlukan ke `bot/package.json`, lalu perbarui `bot/package-lock.json`. Jika proyek memerlukan komponen native atau program tambahan, pastikan keduanya tersedia di image yang dipakai.
4. Jalankan `sudo bash install.sh --whatsapp` dari root repo, buat instance uji melalui panel, lalu hubungkan WhatsApp dan uji fitur yang dipasang.

### Bentuk penghubung

Ganti path dan nama fungsi sesuai proyekmu. Jika fungsi memakai parameter berbeda, petakan data di `onMessage` ke bentuk yang diperlukan handler.

```js
import { handleMessage } from './fitur/handler.mjs';

export async function onMessage(context) {
  await handleMessage(context);
}
```

| Isi `context` | Kegunaan |
|---|---|
| `message` | Pesan asli untuk adapter atau parser proyek. |
| `socket` | Koneksi WhatsApp milik instance. |
| `jid` dan `text` | ID chat dan teks pesan bila tersedia. |
| `reply(content)` | Kirim balasan ke chat asal. Terima teks atau objek konten pesan. |
| `dataDir` | Direktori yang bisa ditulis dan terpisah untuk setiap instance. |

Proyek mandiri yang mengandalkan perintah start, inisialisasi database, atau listener tambahan perlu disesuaikan saat membuat penghubung. zCloud memanggil `onMessage` untuk pesan masuk. Untuk fitur yang membutuhkan jenis event lain, cek dulu apakah runtime menyediakan event tersebut.

## Pisahkan pengaturan dan database

Gunakan `dataDir` untuk data yang bisa berubah, seperti nama bot, prefix, pengaturan plugin, dan database lokal. Gunakan config bawaan sebagai template saat file instance belum ada. Periksa path relatif seperti `./config.json` atau `./database.sqlite` dan arahkan penulisannya ke `dataDir`.

Di dalam container, `dataDir` selalu berada di `/state/bot`. Setiap instance punya volume tersendiri, sehingga konfigurasi dan database lokal tetap terpisah meskipun path-nya sama.

Simpan template bersama sebagai `bot/config.default.json`:

```json
{ "prefix": "." }
```

Contoh `bot/index.mjs` berikut menyalin template hanya ketika instance belum punya `config.json`:

```js
import { existsSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export async function onMessage({ text, reply, dataDir }) {
  const file = join(dataDir, 'config.json');
  if (!existsSync(file)) {
    copyFileSync(new URL('./config.default.json', import.meta.url), file);
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));

  if (text === `${config.prefix}ping`) await reply('pong');
}
```

Jika proyek memakai database eksternal, siapkan database dan kredensial yang terpisah per instance. Simpan token, kata sandi database, dan file sesi di luar folder kode yang dibangun ke image.

Kode dari `bot/` dipakai saat container dibuat. Untuk menguji versi kode terbaru, buat instance uji baru setelah build selesai. Data di `dataDir` tetap tersedia selama volume instance dipertahankan.
