# Billing dan aktivasi bot

Untuk pembayaran online, ikuti [pengaturan Midtrans](../infra/security.md#pembayaran-midtrans).

## Aktivasi

1. Pelanggan masuk ke **Billing & Paket**, lalu mulai **Trial Play** atau pilih paket. Jika kapasitas CPU, RAM, dan disk tersedia, sistem menyetujui trial dan menyiapkan instance otomatis. Jika kapasitas belum tersedia, permintaan menunggu kapasitas atau tinjauan operator.
2. Jika trial belum mendapat kapasitas, operator dapat meninjaunya di **Panel Admin → Pengajuan pelanggan** dan memilih **Terima trial**. Untuk invoice yang dibayar manual, pilih **Konfirmasi bayar** setelah dana diterima, periksa nomor dan nominal invoice, lalu masukkan kata sandi operator dan kode authenticator baru. Jika pembayaran online aktif, pembayaran terverifikasi langsung memulai proses pembuatan bot.
3. Bot dibuat sesuai paket dan muncul otomatis di **Instance Saya** setelah siap. Jika statusnya **Menunggu kapasitas node**, sistem akan mencoba lagi setelah kuota tersedia. Instance yang berhenti masih memakai alokasi paketnya.

## Pembelian, perpanjangan, dan upgrade

- **Pembelian baru** membuat bot baru. Masa aktif dimulai setelah bot siap.
- **Perpanjang bot ini** menambah durasi paket yang sama dari akhir masa aktif, atau dari saat aktivasi ulang jika langganan sudah kedaluwarsa.
- **Upgrade paket** pada bot aktif menaikkan batas CPU dan RAM di instance yang sama. Pilih paket yang lebih tinggi di **Billing & Paket → Perpanjang atau upgrade**. Tanggal berakhir tetap sama. Biaya upgrade adalah selisih nilai paket tujuan dan paket saat ini untuk seluruh sisa hari, termasuk perpanjangan. Sisa hari dibulatkan ke atas. Nilai masing-masing paket dihitung dari harga dikali sisa hari dibagi durasi paket, lalu dibulatkan ke rupiah terdekat. Contohnya, upgrade Starter ke Medium dengan sisa 53 hari dikenakan Rp77.733. Setiap 30 hari tambahan menambah biaya upgrade Rp44.000. Play bernilai Rp0. Sesi WhatsApp, konfigurasi, dan database tetap digunakan. Kuota disk diterapkan jika XFS project quota aktif.

Dashboard dan Billing mencatat jenis transaksi serta waktu pembayaran dalam WIB. Batas bayar menunjukkan waktu terakhir pembayaran invoice. Masa aktif setelah transaksi disimpan saat aktivasi berhasil. Invoice lama yang belum menyimpan tanggal ini tetap menampilkan durasi yang dibeli jika tersedia. Lihat tanggal berakhir terkini di langganan.

Satu pelanggan dapat memiliki satu invoice pembelian baru yang belum dibayar dan belum jatuh tempo. Batas ini terpisah dari perpanjangan dan upgrade. Permintaan ulang dengan kunci idempotensi yang sama tetap menggunakan invoice awal. Endpoint pembuatan pesanan menerima hingga 20 permintaan per akun per menit.

## Notifikasi pelanggan

Dashboard dan Billing menampilkan pengingat sejak 72 jam sebelum masa aktif berakhir, status aktivasi, pembayaran, upgrade, perpanjangan, dan refund. Waktu ditampilkan dalam WIB. Notifikasi diperbarui saat halaman terbuka. Pencatatan refund oleh operator tidak mengonfirmasi dana sudah diterima pelanggan.

### Pengingat email

Dengan [SMTP aktif](../infra/security.md#smtp-dan-verifikasi-pelanggan), pelanggan aktif dengan email terverifikasi menerima pengingat pada sisa 72 jam dan 24 jam. Trial hanya menerima pengingat 24 jam. Jika pemeriksaan pertama terjadi dalam 24 jam terakhir, hanya pengingat terakhir yang dikirim.

Setiap menit, API meminta satu ringkasan status dari agent node. Agent membaca inventaris Docker dan hasil healthcheck WhatsApp dalam kelompok hingga 100 container. Status yang ditampilkan dapat tertinggal hingga siklus healthcheck berikutnya.

Jika gangguan masih terdeteksi setelah lima menit, pelanggan menerima salah satu peringatan berikut.

- **WhatsApp terputus** ketika runtime melaporkan `disconnected` atau `logged_out`.
- **Bot tidak merespons** ketika container masih berjalan tetapi healthcheck Docker berstatus `unhealthy`. Status `starting` tidak memicu peringatan.
- **Container berhenti** ketika bot seharusnya berjalan tetapi container hilang, keluar, mati, atau terus melakukan restart.

Kedua jenis peringatan berbagi batas satu email per bot dalam enam jam. Gangguan yang sama tidak memicu pengiriman ulang setelah enam jam. Jika bot sempat pulih lalu kembali bermasalah, peringatan baru menunggu akhir jeda dan minimal lima menit sejak gangguan baru terdeteksi. Pengingat masa aktif terpisah dari batas ini.

Bot yang sengaja dihentikan atau diarsipkan tidak memicu peringatan. Kegagalan membaca status agent dicatat di log API dan tidak dianggap sebagai kegagalan container. Pemeriksaan masa aktif tetap berjalan.

Sistem menyimpan status pengiriman di PostgreSQL dan mencoba lagi setelah sepuluh menit jika SMTP gagal, selama kondisi masih berlaku. Jika SMTP sudah menerima email tetapi API berhenti sebelum mencatat keberhasilan, email bisa terkirim ulang.

## Jika checkout bermasalah

Jika Snap belum terbuka, tunggu 15 detik lalu coba lagi dari invoice yang sama. Sistem menggunakan kembali URL yang sudah tersimpan. Jika URL gagal disimpan, percobaan berikutnya dapat menggunakan ID transaksi Midtrans baru untuk invoice yang sama. Jangan membuat pesanan kedua.

Invoice baru menahan kapasitas CPU, RAM dan disk hingga 30 menit. Batas bayar upgrade tidak melewati akhir masa aktif. Upgrade bot aktif hanya memerlukan selisih kapasitas. Invoice yang sudah dibayar tetap menahan kapasitas selama proses aktivasi. Jika agent sementara tidak tersedia, sistem mencoba kembali setiap 15 detik dengan identitas bot yang sama. Setelah 10 kegagalan, operator perlu meninjau aktivasi. Cek status invoice sebelum memesan ulang.

### Jika notifikasi Midtrans terlambat

Saat API mulai dan setiap menit sesudahnya, zCloud memeriksa hingga sepuluh transaksi Midtrans. Jika kedua antrean penuh, delapan pemeriksaan dipakai untuk pembayaran `PENDING` dan dua untuk pembayaran `EXPIRED` atau `FAILED`. Tiap antrean memprioritaskan transaksi yang paling lama belum diperbarui dan dapat memakai sisa jatah antrean lain.

Pembayaran `EXPIRED` atau `FAILED` dapat diperiksa lagi setelah 15 menit sejak pembaruan terakhir hingga 24 jam setelah jatuh tempo invoice. Jika ada selisih di luar periode ini, cocokkan nomor transaksi dan nominal dengan catatan Midtrans sebelum mengambil tindakan.

Jika Midtrans mengonfirmasi pembayaran setelah reservasi dilepas, pesanan masuk `REFUND_PENDING`. Kapasitas yang sudah dilepas tetap tersedia untuk pembeli lain. Grafik **Pembayaran tercatat** menghitung pembayaran `SETTLED` berdasarkan tanggal pembayaran dalam WIB, termasuk transaksi yang menunggu refund. Setelah operator mencatat refund selesai, transaksi tersebut keluar dari total hari pembayarannya. Simpan bukti pengembalian dana dari penyedia pembayaran sebelum menandai refund selesai di panel.

### Aktivasi tertunda setelah pembayaran

Di **Panel Admin → Pengajuan pelanggan**, cocokkan invoice dan periksa node. Setelah gangguan teratasi, pilih **Coba aktivasi lagi** dan konfirmasi dengan kata sandi serta kode authenticator baru. Bot yang sudah dibuat sebelum API berhenti dapat dipakai kembali dengan identitas dan volume yang sama. Jangan membuat pesanan pengganti atau menghapus sesi untuk mengatasi aktivasi tertunda.

Saat operator memilih **Ajukan refund** untuk pembelian baru yang gagal diaktifkan, API memeriksa reservasi engine, container, volume dan jaringan Docker. Jika alokasi masih ada, pengajuan ditolak agar bot tidak kehilangan kaitan dengan pembayaran. Jika agent tidak menjawab atau versinya belum mendukung pemeriksaan, pulihkan akses dan pastikan API serta agent sudah diperbarui bersama. Jika operator lain sudah mengulangi aktivasi, muat ulang antrean. Untuk perpanjangan dan upgrade, periksa kondisi layanan lama secara terpisah.

Jika node menolak alokasi karena penuh setelah pembayaran atau Midtrans baru mengonfirmasi setelah batas bayar, transaksi masuk antrean **Pengembalian dana menunggu operator**. Operator harus memeriksa transaksi di Midtrans dan memproses pengembalian dana. Status antrean tidak berarti dana sudah dikembalikan.

Saat langganan kedaluwarsa, bot dihentikan dan kuota CPU/RAM dilepas. Data tetap tersedia untuk perpanjangan, yang akan mengambil kuota lagi jika diperlukan. Operator dapat mengaktifkan penghapusan data yang sudah diarsipkan dengan mengisi `ZCLOUD_EXPIRED_RETENTION_DAYS` di `/opt/zcloud/.env` lalu menjalankan ulang installer. Nilai awal `0` menyimpan data arsip. Siapkan backup dan tentukan masa retensi sebelum mengaktifkan penghapusan otomatis.
