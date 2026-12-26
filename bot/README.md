# Memasang proyek bot ke zCloud

Operator menyiapkan proyek di folder `bot/`. Pelanggan membuka **Instance Saya** untuk menyalakan bot dan menghubungkan WhatsApp dari web.

## Sambungkan proyek

1. Salin handler, plugin, aset, dan modul database proyek ke `bot/`. Pertahankan struktur folder yang dibutuhkan oleh impor antarfile.
2. Cari fungsi proyek yang menerima pesan dan memanggil fitur. Sambungkan fungsi itu dari [`bot/index.mjs`](index.mjs) melalui ekspor `onMessage`. Jika file utama proyek juga membuka koneksi WhatsApp, pisahkan logika penangan pesan supaya dapat memakai koneksi dari zCloud.
3. Masukkan dependensi produksi yang diperlukan ke `bot/package.json`, lalu perbarui `bot/package-lock.json`. Jika proyek memerlukan komponen native atau program tambahan, pastikan keduanya tersedia di image yang dipakai.
4. Jalankan `sudo bash install.sh` dari root repo, buat instance uji melalui panel, lalu hubungkan WhatsApp dan uji fitur yang dipasang.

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
| `dataDir` | Direktori yang bisa ditulis dan terpisah untuk setiap instance. |

Proyek mandiri yang mengandalkan perintah start, inisialisasi database, atau listener tambahan perlu disesuaikan saat membuat penghubung. zCloud memanggil `onMessage` untuk pesan masuk. Untuk fitur yang membutuhkan jenis event lain, cek dulu apakah runtime menyediakan event tersebut.

## Pisahkan pengaturan dan database

Gunakan `dataDir` untuk data yang bisa berubah, seperti nama bot, prefix, pengaturan plugin, dan database lokal. Gunakan config bawaan sebagai template saat file instance belum ada. Periksa path relatif seperti `./config.json` atau `./database.sqlite` dan arahkan penulisannya ke `dataDir`.

Jika proyek memakai database eksternal, siapkan database dan kredensial yang terpisah per instance. Simpan token, kata sandi database, dan file sesi di luar folder kode yang dibangun ke image.

Kode dari `bot/` dipakai saat container dibuat. Untuk menguji versi kode terbaru, buat instance uji baru setelah build selesai. Data di `dataDir` tetap tersedia selama volume instance dipertahankan.
