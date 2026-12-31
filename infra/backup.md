# Backup terjadwal dan pemulihan berkala

Fitur ini opsional. Installer tidak memasang timer. Siapkan tiga peran dengan akses terpisah.

| Peran | Tugas | Data rahasia yang diperlukan |
|---|---|---|
| VPS zCloud | Membuat arsip dan mengirim melalui SFTP | Kredensial SSH pengirim. Hanya kunci **publik** age |
| Penyimpanan di luar VPS | Menyimpan arsip terenkripsi di direktori `backups` | Kunci host SSH. Tidak memerlukan kunci privat age |
| Mesin pemulihan independen | Memantau umur backup, mengunduh dan menguji restore | Kredensial SSH baca saja dan kunci **privat** age |

Pilih mesin pemulihan tepercaya yang tidak melayani pelanggan. Pastikan waktunya sinkron. Pengirim dan pembaca harus melihat direktori SFTP yang sama, khusus untuk **satu deployment**. Jangan gabungkan beberapa node di satu direktori. Simpan kunci pemulihan cadangan secara offline.

## Jadwal bawaan

Semua waktu dalam UTC. Ubah `OnCalendar` di timer sebelum mengaktifkannya jika jam pemeliharaan berbeda.

| Job | Kapan | Perilaku |
|---|---|---|
| `snapshot` | Tiap hari 19.00 UTC (02.00 WIB hari berikutnya) | Memanggil `backup.sh` dengan lock deployment. API, agent dan bot aktif berhenti sementara. Jadwal yang terlewat saat host mati tidak dikejar setelah boot. |
| `sync` | Tiap 15 menit | Mengirim antrean terbaru dahulu, membaca kembali seluruh data dan membandingkan SHA-256 sebelum menerbitkan nama akhir. Percobaan ulang tidak menghentikan layanan. |
| `watch` | Tiap jam pada menit 05, 20, 35 dan 50 | Memeriksa nama arsip terbaru di SFTP dan waktu pemulihan sukses terakhir dari mesin independen. |
| `verify` | Minggu 06.00 | Mengunduh salinan terbaru, memeriksa checksum, mendekripsi dengan `restore.sh --prepare`, menguji PostgreSQL dan mencocokkan inventaris dengan SQLite. |

Jadwal harian memungkinkan kehilangan perubahan hampir sehari ditambah waktu pengiriman. Target RPO satu jam belum terbukti. Beri tahu pelanggan sebelum jendela pemeliharaan. Jangan menjadwalkan penghentian bot setiap jam tanpa menilai dampaknya.

## Persiapan

Gunakan Ubuntu 24.04 dengan Docker lokal, Compose v2, Python 3.11+, `age`, klien OpenSSH dan systemd. Pastikan image `postgres:16-alpine` sudah tersedia pada mesin pemulihan. Gunakan kode tepercaya dari versi yang sama dengan deployment.

Sebagai root, pasang skrip dari checkout di kedua mesin. Gunakan direktori khusus yang hanya dapat diubah root. Jangan menaruh skrip yang dijalankan timer root di checkout yang bisa ditulis pengguna biasa.

```bash
install -d -m 700 /etc/zcloud /opt/zcloud-tools/infra /var/backups/zcloud-jobs
install -m 700 backup.sh restore.sh /opt/zcloud-tools/
install -m 600 infra/{backup_jobs,restore,recover}.py /opt/zcloud-tools/infra/
install -m 644 infra/systemd/zcloud-backup@.service /etc/systemd/system/
```

Pada masing-masing mesin, buat `/etc/zcloud/backup-ssh.conf` dengan izin 0600. Gunakan akun SSH berbeda untuk pengiriman dan pemulihan. Batasi akun ke SFTP, pin kunci server yang telah diverifikasi lewat jalur tepercaya dan matikan login interaktif. Contoh berikut memakai nama contoh.

```sshconfig
Host zcloud-archive
    HostName storage.example.com
    User zcloud-writer
    IdentityFile /etc/zcloud/backup-ssh.key
    IdentitiesOnly yes
    UserKnownHostsFile /etc/zcloud/backup-known-hosts
    GlobalKnownHostsFile /dev/null
    StrictHostKeyChecking yes
    BatchMode yes
```

Pengirim memerlukan izin menulis, membaca kembali dan mengganti nama file sementara. Pembaca memerlukan izin melihat daftar dan membaca arsip final. Atur izin penyimpanan agar kedua akun bisa membaca arsip masing-masing sesuai perannya. Direktori `backups` harus ada di bawah direktori awal SFTP. Arsip disimpan sebagai `zcloud-<waktu UTC>-<id>-<SHA256>.tar.age`. Jangan memasukkan file manual ke antrean.

## Konfigurasi sumber

Buat `/etc/zcloud/backup.conf` milik root, izin 0600. Ganti alamat kunci publik contoh dengan penerima dari [panduan backup](../README.md#backup-dan-pemulihan-akun). Jangan menyalin kunci privat age ke VPS.

```ini
ZCLOUD_BACKUP_DIR=/var/backups/zcloud-jobs
ZCLOUD_BACKUP_DEPLOYMENT=/opt/zcloud
ZCLOUD_BACKUP_RECIPIENT=age1...
ZCLOUD_BACKUP_SSH_CONFIG=/etc/zcloud/backup-ssh.conf
ZCLOUD_BACKUP_KEEP=7
ZCLOUD_BACKUP_MAX_HOURS=26
ZCLOUD_BACKUP_TRANSFER_MINUTES=60
```

Gunakan direktori antrean khusus di luar deployment, tanpa symlink, milik root dan izin 0700. Sediakan ruang untuk proses backup di `/var/tmp`, arsip lokal, antrean gagal kirim dan satu salinan pembanding penuh. Batas waktu transfer berlaku untuk tiap sesi SFTP.

- `pending` berisi arsip terenkripsi yang belum dikonfirmasi. Job tidak menghapus antrean yang gagal. Perbaiki koneksi atau kapasitas dan jalankan ulang `sync`. Pantau ruang jika jaringan terputus lama.
- `sent` menyimpan tujuh arsip terkonfirmasi terbaru secara bawaan, minimal dua. Rotasi hanya berlaku untuk nama arsip terkelola setelah transfer sukses dan pemeriksaan umur. File asing tidak ikut dipangkas.
- Aktifkan retensi terpisah pada penyimpanan eksternal, misalnya versi terkunci selama 30 hari dan kebijakan pembersihan file sementara. Skrip tidak menghapus salinan jarak jauh. Jangan beri akun VPS wewenang mengubah kebijakan retensi. Enkripsi age dan checksum mendeteksi kerusakan, tetapi tidak membuktikan identitas pembuat arsip. Gunakan hanya sumber yang dipercaya.

## Konfigurasi mesin pemulihan

Gunakan `/etc/zcloud/backup.conf` terpisah dengan izin 0600. Atur alias SSH yang sama ke akun pembaca. Kunci privat age harus milik root dengan izin 0600 dan dapat dipakai tanpa prompt.

```ini
ZCLOUD_BACKUP_DIR=/var/backups/zcloud-jobs
ZCLOUD_BACKUP_IDENTITY=/etc/zcloud/recovery.key
ZCLOUD_BACKUP_SSH_CONFIG=/etc/zcloud/backup-ssh.conf
ZCLOUD_BACKUP_MAX_HOURS=26
ZCLOUD_BACKUP_VERIFY_HOURS=192
ZCLOUD_BACKUP_TRANSFER_MINUTES=60
```

Umur dihitung dari timestamp UTC arsip, bukan waktu unggah ulang. Ambang pemulihan bawaan delapan hari. Pemeriksaan umur tidak membuka arsip. Job `verify` menolak arsip terbaru yang rusak tanpa beralih diam-diam ke versi lama.

Sediakan ruang privat untuk unduhan, data hasil dekripsi dan PostgreSQL. PostgreSQL sementara berjalan tanpa jaringan, port publik atau mount host, dengan batas satu CPU dan RAM 512 MiB. Database uji dan folder sementara dibersihkan saat selesai. Jika mesin mati paksa, periksa sisa data sementara sebelum melanjutkan. Gunakan penyimpanan terenkripsi di mesin pemulihan.

Tes ini tidak menjalankan bot atau mengaktifkan deployment. Lakukan [latihan pemulihan penuh](restore.md) berkala di lingkungan kosong untuk menguji kuota, login, integrasi dan sesi. Pertahankan salinan terpisah kode bot serta adapter versi yang sesuai.

## Peringatan

Semua kegagalan menghasilkan status nonnol di systemd. Untuk pemberitahuan di luar jurnal, tambahkan baris berikut ke konfigurasi masing-masing mesin setelah menyiapkan hook.

```ini
ZCLOUD_BACKUP_NOTIFY=/etc/zcloud/notify-backup
```

Hook harus berupa file executable absolut milik root dengan izin 0700. Job memanggilnya dengan dua argumen, nama job dan kode kejadian. Contoh kode meliputi `missing`, `stale`, `verification-overdue`, `remote-integrity`, `job-failed` dan `recovered`. Peringatan yang sama dibatasi sekali per enam jam per job. Kegagalan hook tidak dianggap sebagai pengiriman sukses. Hook tidak menerima isi arsip atau output perintah melalui argumen.

Contoh untuk mesin dengan MTA lokal yang telah dikonfigurasi. Ganti alamat contoh dengan tujuan yang disetujui. Uji lewat kotak masuk QA terlebih dahulu.

```sh
#!/bin/sh
set -eu
printf 'To: ops@example.com\nSubject: zCloud backup %s %s\n\nJob %s, event %s\n' \
  "$1" "$2" "$1" "$2" | /usr/sbin/sendmail -t
```

Tanpa hook, pemantauan hanya menulis ke jurnal. Pantau pula kegagalan unit dan keberadaan timer dari luar kedua mesin. Kegagalan membaca konfigurasi, disk penuh atau matinya mesin pemantau dapat mencegah hook berjalan.

## Aktivasi opsional

Lakukan hanya setelah memeriksa konfigurasi, menguji penerima notifikasi dan menentukan jendela pemeliharaan. Jalankan perintah sumber saat layanan boleh berhenti sementara. Perintah `start` memicu pengujian pertama.

Jalankan langkah sumber dari checkout tepercaya sebagai root pada VPS zCloud.

```bash
install -m 644 infra/systemd/zcloud-backup@{snapshot,sync}.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start zcloud-backup@snapshot.service && systemctl start zcloud-backup@sync.service
```

Setelah arsip pertama berhasil dikirim, jalankan langkah berikut di mesin pemulihan.

```bash
install -m 644 infra/systemd/zcloud-backup@{verify,watch}.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start zcloud-backup@verify.service && systemctl start zcloud-backup@watch.service
```

Setelah semua pengujian lulus, aktifkan hanya pasangan timer yang sesuai. Pada sumber gunakan `systemctl enable --now zcloud-backup@{snapshot,sync}.timer`. Pada mesin pemulihan gunakan `systemctl enable --now zcloud-backup@{verify,watch}.timer`.

Periksa `systemctl list-timers 'zcloud-backup@*'` dan `journalctl -u 'zcloud-backup@*' --since today`. Untuk menjeda jadwal, gunakan `systemctl disable --now` dengan nama **timer** terkait. Biarkan snapshot yang sedang berjalan selesai agar layanan kembali aktif.
