# Fitur bot

Salin modul, command, dan aset proyek bot kamu ke folder ini. `index.mjs` adalah penghubung ke runtime zCloud. Pertahankan ekspor `onMessage`, lalu panggil modul proyekmu dari fungsi tersebut.

```js
import { handleCommand } from './commands.mjs';

export async function onMessage(context) {
  await handleCommand(context);
}
```

Handler menerima satu objek berisi:

| Properti | Kegunaan |
|---|---|
| `text` | Teks pesan jika tersedia. |
| `jid` | ID chat pribadi atau grup. |
| `message` | Objek pesan Baileys asli, termasuk media. |
| `reply(content)` | Kirim balasan ke chat tersebut. Bisa berupa teks atau objek konten Baileys. |
| `socket` | Koneksi Baileys yang sudah dikelola zCloud. |
| `dataDir` | Lokasi data yang bisa ditulis dan dipertahankan per instance (`/state/bot`). |

Gunakan koneksi dari `socket` jika kode bot lama mempunyai fungsi yang menerima koneksi Baileys. Pindahkan pemanggilan logika command ke `onMessage` agar pairing QR dan kode tetap dikelola zCloud. Handler bisa menerima pesan masuk dari grup, jadi tentukan chat yang boleh memicu fitur di dalam kode. Contoh FAQ yang tersedia hanya membalas chat pribadi.

Tambahkan dependensi di folder ini dengan `npm install nama-paket` dan sertakan `package-lock.json`. Build menginstal dependensi produksi dengan lifecycle script dinonaktifkan. Simpan token dan sesi WhatsApp di luar repo dan folder yang dibangun ke image.

Saat menjalankan `sudo bash install.sh` dari checkout, installer membangun image dengan isi terbaru folder ini. Untuk membangun ulang image saja dari checkout, gunakan `sudo node engine/cli.mjs runtime build whatsapp`. Image baru dipakai saat container dibuat. Container lama tetap memakai image asalnya.
