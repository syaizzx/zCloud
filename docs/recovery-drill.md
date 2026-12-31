# Latihan pemulihan lintas host

Gunakan dua lingkungan QA terpisah. Sumber membuat pesanan sintetis dan backup dengan API, PostgreSQL, agent dan Docker. Tujuannya adalah VM Ubuntu 24.04 khusus yang tidak memiliki data atau layanan lain. Gunakan Docker lokal, mount XFS kosong dengan project quota dan checkout versi yang sama. Lihat [syarat pemulihan](../infra/restore.md).

Jangan gunakan fixture ini di deployment pelanggan. Adapter uji hanya menerima kredensial sintetis, tidak menghubungi WhatsApp dan menyimulasikan status terhubung. Kredensial OAuth acak dipakai untuk memeriksa enkripsi panel tanpa menghubungi penyedia.

## Sumber

Jalankan dari checkout QA yang bersih. Folder tujuan harus baru, privat dan di luar repository.

```bash
sudo bash test/backup-worker.sh --save-drill /var/tmp/zcloud-drill
```

Skrip membuat akun operator sekali pakai, mengaktifkan TOTP, menyimpan integrasi sintetis, menambahkan konfigurasi, SQLite dan sesi terenkripsi ke bot uji. Skrip membuat arsip saat provisioning berlangsung. Tunggu proses sukses dan pastikan stack sumber sudah berhenti.

Transfer arsip `.tar.age`, checksum `expected`, penanda waktu `checkpoint` dan `cutoff` melalui jalur privat. File `identity` dan `account.json` memuat kunci dan kredensial uji. Pisahkan keduanya dari arsip selama transfer. Jangan mengunggah folder ini ke Git atau sebagai artefak CI publik.

## VM pengganti

Simpan fixture dalam folder privat `/root/drill` dengan izin 0700. Jalankan langkah berikut sebagai root di checkout sementara tanpa proyek bot pelanggan. Jangan menimpa adapter yang sudah ada. Siapkan dependensi dan image sebelum mengisolasi jaringan keluar.

```bash
set -euo pipefail
test ! -e bot/baileys.mjs
test ! -e bot/codec.mjs
cp test/fixtures/baileys.mjs bot/codec.mjs
cp test/fixtures/drill-baileys.mjs bot/baileys.mjs
date +%s
bash restore.sh /root/drill/*.tar.age --identity /root/drill/identity --prepare /root/drill-check
(cd /root/drill-check && sha256sum --status -c /root/drill/expected)
bash restore.sh /root/drill/*.tar.age --identity /root/drill/identity \
  --recover /opt/zcloud-drill --storage /mnt/drill-xfs
```

Periksa ulang isolasi sumber dan pastikan tidak ada container yang masih menjalankan sesi itu. Aktivasi berikut mengubah firewall dan menyalakan layanan di VM pengganti.

```bash
bash install.sh --dir /opt/zcloud-drill --activate-restore --source-offline --non-interactive
python3 -IB test/recovery-verify.py /root/drill /opt/zcloud-drill /root/drill-check
```

Verifikasi harus menolak login tanpa OTP, menerima TOTP dan memeriksa sesi admin melalui HTTP loopback. Periksa juga kepemilikan instance, pembayaran, invoice, langganan aktif, dekripsi integrasi, identitas engine, isi database bot dan pembukaan sesi sintetis.

Jika aktivasi berhenti sebelum verifikasi, periksa status layanan dan waktu pemeriksaan kesehatan di Docker. Ikuti [prosedur pemulihan terputus](../infra/restore.md#jika-proses-terputus). Catat setiap perubahan konfigurasi QA secara terpisah. Jangan menganggap konfigurasi bawaan lulus bila aktivasi hanya berhasil setelah penyesuaian.

## Pengukuran

- Catat waktu penghentian sumber, awal impor, aktivasi dan verifikasi selesai dalam UTC. Pisahkan waktu persiapan VM dan pengunduhan image dari waktu impor bila diukur sendiri. Masukkan kegagalan serta percobaan ulang dalam waktu pemulihan keseluruhan.
- `cutoff` adalah akhir pembuatan fixture. Selisih dengan `checkpoint` mengukur umur penanda yang berhasil dipulihkan saat itu. Angka ini tidak menjamin RPO backup terjadwal. Periksa transaksi yang benar-benar hilang dengan membandingkan data kedua sisi.
- Hapus salinan kredensial dan disk QA setelah verifikasi. Pertahankan hanya ringkasan hasil anonim. Jangan mengarahkan trafik pelanggan ke VM uji.
