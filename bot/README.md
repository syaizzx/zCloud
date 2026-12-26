# Memasang proyek bot ke zCloud

Folder ini diisi oleh operator. Setelah bot dipasang, pelanggan cukup membuka **Instance Saya** dan menghubungkan WhatsApp dari web.

## Sambungkan fitur bot

1. Salin handler pesan, plugin, dan aset proyekmu ke folder `bot/`.
2. Buka [`index.mjs`](index.mjs). Ekspor fungsi `onMessage` dan panggil handler proyekmu dari sana.
3. Tambahkan dependensi produksi ke `package.json` di folder ini dan sertakan `package-lock.json`. Gunakan `npm install nama-paket` dari folder `bot/` untuk memperbarui keduanya.
4. Jalankan `sudo bash install.sh` dari root repo. Buat instance uji baru dan cek respons bot dari web.

Contoh handler sederhana:

```js
export async function onMessage({ text, reply }) {
  if (text?.trim().toLowerCase() === '/ping') {
    await reply('Pong!');
  }
}
```

Jika proyekmu punya file utama yang login ke WhatsApp dan memanggil handler, sambungkan bagian handler dan pluginnya. Gunakan koneksi yang diberikan zCloud melalui `socket` bila fitur memerlukan akses langsung. Menyalin proyek mandiri ke sini tidak otomatis menjalankan perintah start proyek tersebut.

| Nilai yang diterima handler | Kegunaan |
|---|---|
| `text` | Teks pesan saat tersedia. |
| `jid` | ID chat pribadi atau grup. |
| `message` | Data pesan asli, termasuk informasi media. |
| `reply(content)` | Mengirim balasan teks atau objek pesan ke chat asal. |
| `socket` | Koneksi WhatsApp aktif yang dikelola zCloud. |
| `dataDir` | Direktori penyimpanan yang terpisah per instance. |

## Simpan database dan konfigurasi per instance

Gunakan `dataDir` untuk file yang berubah, seperti `config.json`, database JSON atau SQLite, dan data plugin. Nama bot, prefix, dan pengaturan plugin bisa berbeda pada setiap instance meskipun kodenya sama. Gunakan file bawaan sebagai template saat data instance belum ada.

```js
import { join } from 'node:path';

export function instanceFiles(dataDir) {
  return {
    config: join(dataDir, 'config.json'),
    database: join(dataDir, 'bot.sqlite'),
  };
}
```

Jika proyek menggunakan database eksternal, pertahankan pengaturan koneksi di proyek bot dan sediakan database serta kredensial terpisah untuk tiap instance. Database panel digunakan untuk akun, paket, dan tagihan. Simpan token, kata sandi database, dan file sesi di luar folder kode yang dibangun ke image.

Kode baru dari folder ini digunakan ketika container baru dibuat. Restart biasa menjalankan kembali container yang sama. Data lokal di `dataDir` tetap tersedia selama volume instance dipertahankan.
