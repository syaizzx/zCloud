# Panduan kerja zCloud

Untuk melanjutkan pekerjaan setelah pergantian sesi, baca [ROADMAP.md](ROADMAP.md), terutama bagian **Titik lanjut**. Periksa `git status -sb`, `git log -3 --oneline` dan diff lokal sebelum mengedit. Cocokkan catatan dengan kode aktual. Pertahankan perubahan pengguna.

Ikuti permintaan terbaru pengguna. Daftar di roadmap adalah rencana, bukan izin untuk deploy, push, merge atau mengubah data. Saat mengerjakan roadmap, perbarui titik lanjut, bukti tes, batasan dan langkah berikutnya. Jangan centang pekerjaan yang belum diverifikasi.

- Gunakan lingkungan QA terisolasi, data sintetis, dan Midtrans Sandbox atau mock. Jangan mengganggu layanan aktif, mengambil sesi pelanggan, atau menjalankan reset pada deployment aktif.
- Jangan menyimpan rahasia, isi .env, token, alamat privat, backup atau sesi dalam laporan dan Git.
- Pertahankan pilihan pustaka WhatsApp di tangan operator. Jangan tambahkan fork bawaan atau jalankan plugin yang belum ditinjau.
- Jika diminta push, verifikasi akun GitHub, author dan committer sebagai `syaizzx`. Jangan gunakan identitas otomatis mesin.
- Baca [CONTRIBUTING.md](CONTRIBUTING.md) untuk pengujian. Bedakan hasil nyata, simulasi dan pengujian yang terblokir. Laporkan dalam bahasa Indonesia.
