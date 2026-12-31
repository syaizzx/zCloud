# Pemantauan layanan zCloud

Gunakan [doctor.sh](doctor.md) untuk diagnosis sekali jalan. Pemantauan berkala di bawah ini bersifat opsional. Installer tidak mengaktifkan timer atau saluran notifikasi.

## Proses dan kesiapan

| GET | HTTP 200 | Saat terganggu |
| --- | --- | --- |
| `/livez` | Proses API bisa menjawab permintaan | Tidak ada respons jika proses berhenti. Caddy dapat menjawab 502. |
| `/healthz` | API dapat menjalankan kueri PostgreSQL | 503 jika database gagal atau melewati batas waktu |
| `/readyz` | Database menjawab, worker provisioning menunjukkan kemajuan dan agent merespons dalam mode hosting | 503 jika salah satu syarat tidak terpenuhi |

Compose memakai `/readyz` untuk API. Web memakai `/healthz` milik Next.js di jaringan container. Di luar container, Caddy meneruskan ketiga jalur pada tabel ke API. Jangan memicu restart otomatis hanya karena database atau agent sedang bermasalah.

Pemeriksaan PostgreSQL dan socket agent berjalan paralel dengan batas dua detik dan hasil disimpan satu detik. Permintaan yang bersamaan berbagi pemeriksaan. Jika kueri database masih menggantung, pemeriksaan berikutnya melaporkan kegagalan sampai kueri tersebut selesai.

Worker mencoba rekonsiliasi setiap 15 detik. Batas tanpa kemajuan adalah 120 detik sejak proses mulai, sejak worker beralih ke item antrean berikutnya, atau sejak satu putaran selesai. Timer yang sekadar menyala atau gagal memperoleh lock tidak mengatur ulang batas itu. Kegagalan individual masih dapat terjadi saat worker sehat. Periksa antrean pembayaran dan status aktivasi secara terpisah. Pengukuran ini berlaku untuk satu replika API. Pada beberapa replika, worker yang kalah berebut lock dapat dilaporkan macet walau replika lain sehat.

## Metrik lokal

Dari direktori deployment, jalankan perintah berikut dengan akses Docker tepercaya.

```bash
sudo docker compose exec -T api wget -qO- http://127.0.0.1:4000/internal/metrics
```

API memeriksa alamat koneksi langsung dan menerima koneksi loopback saja. Caddy menolak jalur `/internal/*`. Jangan mempublikasikan port API atau meneruskan permintaan publik melalui proxy di dalam container API. Keluaran berupa teks Prometheus tanpa label pengguna atau detail galat.

- `zcloud_ready`, `zcloud_database_up` dan `zcloud_provisioning_up` bernilai 1 saat sehat dan 0 saat terganggu.
- `zcloud_agent_up` hanya muncul pada mode hosting. Ini mengukur respons socket agent. Gunakan `doctor.sh` untuk memeriksa image runtime dan status container.
- `zcloud_provisioning_progress_age_seconds` mengukur detik sejak kemajuan worker dengan jam monotonik.

## Peringatan pada host

Dari salinan repositori tepercaya di VPS, jalankan satu pemeriksaan dengan hak yang sama seperti untuk doctor. Contoh ini menyimpan penanda insiden di direktori privat khusus untuk instalasi tersebut.

```bash
sudo python3 -IB infra/monitor.py --dir /opt/zcloud --state-dir /var/lib/zcloud-monitor
```

- Monitor membaca metrik lewat Docker lokal. Jika API tidak terjangkau, insiden dependensi yang sudah tercatat tetap terbuka hingga ada data baru. Pemeriksaan disk dan backup tetap dijalankan.
- Ambang bawaan `--min-free-mib` adalah 512 MiB untuk filesystem deployment dan pool XFS bot. Monitor juga melaporkan gangguan disk jika mount XFS atau opsi kuota dan isolasinya hilang. Sesuaikan ambang dengan laju pertumbuhan data dan waktu respons operator. Pantau filesystem Docker atau PostgreSQL secara terpisah bila menggunakan disk lain.
- Hosting menggunakan konfigurasi [backup terjadwal](backup.md). Untuk arsip manual gunakan `--backup-dir` dengan jalur absolut dan bila perlu `--max-hours`. Lokasi tidak dikenal, arsip terlalu tua, format tidak valid atau penanda kegagalan snapshot maupun sync memicu peringatan. Arsip baru yang menunggu jadwal transfer masih dianggap segar. Verifikasi SFTP dan pemulihan tetap dilakukan oleh job terpisah. Pada panel dan demo pemeriksaan ini hanya dijalankan bila direktori arsip diberikan.
- Hasil proses adalah 0 saat semua pemeriksaan lulus, 1 jika ada gangguan dan 2 jika konfigurasi, penguncian atau pengiriman peringatan bermasalah.
- Tanpa opsi tambahan, peristiwa dicatat ke keluaran proses. Untuk mengirimnya ke saluran operator, gunakan `--notify /etc/zcloud/monitor-notify` dengan program tepercaya milik root berizin 0700. Program menerima dua argumen, nama komponen (`api`, `database`, `agent`, `provisioning`, `disk` atau `backup`) dan status (`failed` atau `recovered`). Ia dijalankan dari direktori status dengan PATH minimal. Simpan konfigurasi privat di file terpisah. Batas pengiriman 15 detik. Keluaran program dibuang.
- Insiden yang sama diingatkan kembali setelah enam jam. Pemulihan dikirim sekali. Jika program pengirim gagal, pemeriksaan berikutnya mencoba lagi selama kondisi tersebut masih berlaku. Gunakan penerima yang aman terhadap pengiriman ulang.

## Penjadwalan opsional

Contoh unit [service](systemd/zcloud-monitor.service) dan [timer](systemd/zcloud-monitor.timer) memakai skrip `monitor.py` dan `doctor.py` di `/opt/zcloud-tools/infra/`. Gunakan salinan milik root yang tidak dapat diubah pengguna lain. Untuk konfigurasi khusus ubah ExecStart melalui override systemd. Gunakan satu direktori status per deployment. Jalankan pemeriksaan manual dan pastikan penerima uji memperoleh pemberitahuan sebelum mengaktifkan timer.

Timer memeriksa sekitar satu menit setelah proses sebelumnya selesai. Unit menerima kode 1 sebagai pemeriksaan yang selesai dengan temuan. Lihat peristiwa melalui `journalctl -u zcloud-monitor.service`. Status unit saja tidak menunjukkan kesehatan aplikasi. Monitor pada VPS yang sama tidak dapat memberi tahu operator saat VPS atau jaringan sumber mati total. Sediakan pemantau independen untuk kondisi tersebut.
