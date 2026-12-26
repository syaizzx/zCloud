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

## Contoh integrasi Ryzumi WA Bot V2

Contoh ini mengikuti struktur [Ryzumi WA Bot V2 pada commit `dc720f3`](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/tree/dc720f3404b2d98c8af082a34dfcce8a2ab127a8). Mulai dari satu command, lalu uji fitur satu per satu pada instance baru.

### Siapkan proyek dan datanya

1. Taruh salinan proyek di `bot/ryzumi/`. Pertahankan struktur `plugins/`, `middlewares/`, `libs/`, `assets/`, `databases/`, dan `config.js` agar impor relatif proyek tetap berfungsi. Biarkan `bot/index.mjs` menjadi penghubung ke zCloud. File `ryzumi/index.js` dipakai sebagai acuan saat memindahkan inisialisasi database dan event. [Struktur proyek](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/tree/dc720f3404b2d98c8af082a34dfcce8a2ab127a8)
2. Tambahkan dependensi yang diperlukan ke `bot/package.json` dan buat lockfile dengan `npm install` dari folder `bot/`. zCloud memasang dependensi dari manifest tersebut. Verifikasi dependensi yang memerlukan komponen native atau program tambahan pada image VPS. Driver SQLite Ryzumi, misalnya, perlu tersedia di image sebelum contoh di bawah dapat dijalankan. [Dependensi proyek](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/package.json)
3. Di `bot/ryzumi/middlewares/handler.js`, arahkan pemuat plugin ke folder proyek dengan `fileURLToPath(new URL('../plugins/', import.meta.url))`. Impor `fileURLToPath` dari `node:url`. Terapkan pola path relatif terhadap modul juga untuk aset yang sebelumnya dicari dari direktori kerja. File sementara bisa ditulis ke `/tmp`. [Pemuat plugin](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/middlewares/handler.js)
4. Untuk contoh SQLite, ubah `storage` di `bot/ryzumi/databases/connector.js` menjadi `join(process.env.RYZUMI_DATA_DIR, 'ryzumi_wa.sqlite')`, dengan `join` dari `node:path`. Jika fitur backup dipakai, arahkan sumber dan hasil backup ke direktori data yang sama. Siapkan `ryzumi-config.json` di `dataDir` setiap instance dengan `ownerNumber` milik operator bot itu dan `botName` jika diinginkan. Pengaturan ini diisi oleh operator di volume instance. [Konektor database](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/databases/connector.js)

### Hubungkan command dan tombol

Contoh isi `dataDir/ryzumi-config.json` untuk satu instance:

```json
{
  "ownerNumber": "+628123456789",
  "botName": "Bot Toko"
}
```

Setelah langkah di atas disiapkan, pola adapter ini meneruskan pesan mentah ke pembaca pesan Ryzumi. Pembaca pesan itu juga diperlukan saat pengguna menekan tombol atau memilih item daftar karena responsnya bisa membawa ID pilihan tanpa teks chat.

```js
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

let ready;

async function initialize(dataDir) {
  const settings = JSON.parse(await readFile(join(dataDir, 'ryzumi-config.json'), 'utf8'));
  if (!/^\+?[1-9][0-9]{6,14}$/.test(settings.ownerNumber ?? '')) {
    throw new Error('Isi ownerNumber dengan nomor internasional khusus instance.');
  }

  process.env.RYZUMI_DATA_DIR = dataDir;
  process.env.DB_DRIVER = 'sqlite3';
  process.env.OWNER_NUMBER = settings.ownerNumber.replace(/^\+/, '');
  process.env.BOT_NAME = settings.botName || 'Ryzumi';

  const { default: database } = await import('./ryzumi/databases/connector.js');
  const { default: handleMessage } = await import('./ryzumi/middlewares/handler.js');
  const { extractMessageData } = await import('./ryzumi/libs/adapter/messageAdapter.js');
  const { default: Setting } = await import('./ryzumi/databases/orm/Setting.js');
  await database.authenticate();
  await database.sync();
  await Setting.findOrCreate({ where: { id: 1 } });
  return { handleMessage, extractMessageData };
}

export async function onMessage({ socket, message, dataDir }) {
  if (!message.message) return;
  ready ??= initialize(dataDir).catch(error => {
    ready = undefined;
    throw error;
  });
  const { handleMessage, extractMessageData } = await ready;
  await handleMessage(socket, message, extractMessageData(message, socket));
}
```

Di instance uji, kirim `.menu` dari nomor yang diizinkan dan berbeda dari nomor bot, lalu pilih satu item. Periksa apakah menu terkirim dan apakah ID pilihan memicu command yang benar. Format tombol bawaan proyek bisa memerlukan penyesuaian pada fungsi pengirim pesan yang dipakai instance. [Plugin menu](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/plugins/main/main-menu.js) · [Pembaca respons tombol](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/libs/adapter/messageUnwrapper.js)

### Sambungkan welcome grup

Welcome Ryzumi dipicu oleh event `group-participants.update`. zCloud saat ini meneruskan pesan masuk ke `onMessage`. Untuk menjalankan welcome, tambahkan penerusan event anggota dari koneksi aktif setiap kali runtime membentuk koneksi, lalu panggil `onParticipantsUpdate(socket, update)` pada plugin welcome setelah database instance siap. Listener dipasang sekali per koneksi agar welcome tetap berfungsi setelah reconnect dan tidak terkirim ganda saat pesan biasa masuk. [Pengirim event di proyek asal](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/index.js#L246-L253) · [Plugin welcome](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/plugins/group/group-welcome-leave.js)

Setelah event tersambung, jalankan `.enable welcome` dari akun admin di grup uji dan undang satu anggota. Pastikan pengaturan grup tersimpan di database instance tersebut. Untuk welcome bergambar, isi konfigurasi layanan gambar yang dipakai plugin. Fitur panggilan, sinkronisasi grup ketika koneksi dibuka, dan tugas terjadwal juga mengikuti event atau inisialisasinya masing-masing. [Pengaturan fitur grup](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2/blob/dc720f3404b2d98c8af082a34dfcce8a2ab127a8/plugins/misc/misc-enable-disable.js#L98-L116)
