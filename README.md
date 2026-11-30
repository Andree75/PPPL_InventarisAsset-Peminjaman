# CampusAsset

> **Acuan produk bersama:** [PRD Sistem Inventory CampusAsset](prd.md). Seluruh spesifikasi, desain, implementasi, dan pengujian proyek harus mengacu pada dokumen tersebut; spesifikasi turunan tidak boleh mengubah kebutuhan produk tanpa revisi PRD.

CampusAsset adalah aplikasi web untuk mengelola siklus hidup aset kampus—registrasi, penempatan, mutasi, peminjaman, pemeliharaan, hingga penghapusan—dengan jejak audit lengkap dan akses berbasis peran. Aplikasi ini menyatukan data aset dengan aturan status yang tegas, peminjaman bebas bentrok, dan riwayat mutasi yang dapat ditelusuri.

Proyek ini merupakan studi kasus pendidikan untuk mata kuliah PPPL sekaligus implementasi resmi UISI yang dikembangkan secara berkelanjutan. Panduan ini menjelaskan cara menjalankan aplikasi, menggunakan login dan dashboard berbasis peran dengan akun dummy, serta mengelola data simulasi.

> **Simulasi pendidikan:** seluruh akun dan data bersifat fiktif serta tidak menggunakan data pengguna nyata. Peran dan alur dalam aplikasi merupakan simulasi, bukan representasi struktur atau SOP UISI.

## Prasyarat

Pilih salah satu cara menjalankan aplikasi:

- **Docker (disarankan):** Git, Docker Desktop atau Docker Engine, dan Docker Compose v2.
- **Node.js lokal:** Git dan Node.js **24.2 atau lebih baru**.

### Menyiapkan Docker

- **Windows 10/11:** pasang [Docker Desktop untuk Windows](https://docs.docker.com/desktop/setup/install/windows-install/) dengan backend **WSL2**. Ikuti [panduan instalasi WSL](https://learn.microsoft.com/windows/wsl/install) bila WSL2 belum tersedia, lalu aktifkan *Use the WSL 2 based engine* di pengaturan Docker Desktop.
- **macOS:** pasang [Docker Desktop untuk macOS](https://docs.docker.com/desktop/setup/install/mac-install/) sesuai jenis prosesor (Apple Silicon atau Intel).
- **Linux:** pasang Docker Engine dan plugin Compose dengan mengikuti [dokumentasi resmi Docker](https://docs.docker.com/engine/install/) untuk distribusi yang digunakan.

Jalankan Docker Desktop bila diperlukan, kemudian pastikan Docker siap digunakan:

```bash
docker --version
docker compose version
docker info
```

## Instalasi

Unduh repository dan masuk ke direktorinya:

```bash
git clone https://github.com/Andree75/PPPL_InventarisAsset-Peminjaman.git
cd PPPL_InventarisAsset-Peminjaman
```

### Menjalankan dengan Docker

```bash
docker compose up --build -d
```

Migrasi dan pengisian data awal berjalan otomatis saat aplikasi pertama kali dimulai. Untuk melihat log:

```bash
docker compose logs -f app
```

### Menjalankan dengan Node.js

```bash
npm ci
npm run dev
```

Data awal juga disiapkan otomatis saat server dimulai. Jika dijalankan berulang, data yang sama tidak diduplikasi.

## Menggunakan aplikasi

Buka **http://localhost:3000**, lalu pilih **Masuk ke CampusAsset**.

| Halaman | Alamat | Kegunaan |
|---|---|---|
| Halaman utama | `http://localhost:3000/` | Informasi aplikasi dan tautan menuju login |
| Login | `http://localhost:3000/login.html` | Masuk dengan akun dummy |
| Dashboard | `http://localhost:3000/dashboard.html` | Informasi akun dan peran setelah login |
| Health check | `http://localhost:3000/api/health` | Status aplikasi dan database |

Setelah login berhasil, dashboard menampilkan nama, peran, dan ID unit akun. Gunakan tombol **Keluar** untuk mengakhiri sesi dan kembali ke halaman login.

## Akun dummy

Gunakan password **`CampusAsset!2026`** untuk seluruh akun berikut. Password ini hanya untuk simulasi dan tidak boleh digunakan pada akun nyata.

| Username | Peran | Unit |
|---|---|---|
| `staff.dummy` | Petugas Inventaris (`STAFF_LAPANGAN`) | Unit Dummy Sarpras (`unit-sarpras`) |
| `peminjam.dummy` | Unit Peminjam (`UNIT_PEMINJAM`) | Unit Dummy FTI (`unit-fti`) |
| `supervisor.dummy` | Penanggung Jawab Fasilitas (`SUPERVISOR_SARPRAS`) | Unit Dummy Sarpras (`unit-sarpras`) |
| `admin.dummy` | Admin Sistem (`SUPER_ADMIN`) | — |

### Sesi dan batas login

- Sesi berlaku selama **8 jam** atau sampai pengguna keluar.
- Seluruh sesi berakhir ketika server atau container dimulai ulang; pengguna perlu login kembali.
- Setelah **5 kegagalan login dalam 10 menit** untuk kombinasi IP dan username yang sama, percobaan berikutnya dibatasi sementara.

## Konfigurasi opsional

Untuk menjalankan aplikasi secara lokal, salin contoh konfigurasi:

```bash
cp .env.example .env
```

Di PowerShell:

```powershell
Copy-Item .env.example .env
```

Pengaturan yang tersedia:

| Variabel | Nilai awal | Kegunaan |
|---|---|---|
| `PORT` | `3000` | Port HTTP aplikasi lokal |
| `DATA_DIR` | `data` | Direktori penyimpanan data lokal |
| `DB_PATH` | `data/campusasset.sqlite` | Lokasi database SQLite; aktifkan barisnya di `.env` untuk mengubahnya |
| `NODE_ENV` | `development` | Mode aplikasi; biarkan `development` untuk penggunaan lokal |

File `.env` bersifat lokal dan tidak perlu dibagikan. Docker Compose menggunakan konfigurasi container dan port `3000` secara default.

> Jangan menggunakan `NODE_ENV=production` melalui HTTP lokal. Mode tersebut menonaktifkan data awal otomatis dan mewajibkan koneksi HTTPS untuk cookie sesi.

## Mengelola data awal

Data simulasi mencakup unit, akun, ruangan, aset, dan contoh peminjaman. Seluruhnya bersifat fiktif.

### Menambahkan data awal yang belum ada

Perintah berikut aman diulang tanpa menduplikasi data:

```bash
# Node.js lokal
npm run seed

# Docker
docker compose exec app npm run seed
```

### Mengembalikan database ke kondisi awal

> **Perhatian:** reset menghapus database development, termasuk seluruh perubahan data lokal, kemudian membuat ulang data simulasi.

Hentikan server Node.js lokal sebelum menjalankan reset:

```bash
npm run db:reset
npm run dev
```

Untuk Docker:

```bash
docker compose exec app npm run db:reset
docker compose restart app
```

## Menghentikan aplikasi

Jika aplikasi dijalankan dengan Node.js, tekan **Ctrl+C** di terminal server.

Untuk Docker:

```bash
# Menghentikan container dan mempertahankan data
docker compose down

# Menghentikan container dan menghapus seluruh data di volume
docker compose down -v
```

Nama volume Docker mengikuti nama direktori repository. Gunakan `docker volume ls` untuk melihat volume yang tersedia. Jangan menggunakan `down -v` jika data masih diperlukan.

## Troubleshooting

| Masalah | Solusi |
|---|---|
| `docker: command not found` | Pastikan Docker sudah dipasang, lalu buka terminal baru dan ulangi `docker --version`. |
| `Cannot connect to the Docker daemon` atau `open //./pipe/docker_engine` | Jalankan Docker Desktop dan tunggu sampai engine siap, kemudian periksa `docker info`. |
| `WSL 2 installation is incomplete` | Jalankan `wsl --update` di PowerShell sebagai Administrator dan ikuti petunjuk instalasi WSL. Mulai ulang komputer jika diminta. |
| Port 3000 sudah digunakan | Hentikan aplikasi yang memakai port tersebut. Untuk Docker, alternatifnya ubah pemetaan menjadi `"3001:3000"` di `docker-compose.yml`, lalu buka `http://localhost:3001`. |
| `/api/health` menghasilkan `503` | Periksa log dengan `docker compose logs app` atau log terminal Node.js. Pastikan tidak ada proses lain yang mengunci database. Gunakan reset hanya jika seluruh perubahan data lokal memang boleh dihapus. |
| Login menghasilkan `401` | Periksa kembali username dan password pada tabel akun dummy. Username peka terhadap huruf besar dan kecil. |
| Login menghasilkan `429` | Tunggu sampai batas waktu 10 menit berakhir, lalu coba kembali dengan kredensial yang benar. Memulai ulang server/container juga menghapus penghitung sementara dan seluruh sesi aktif. |
| Setelah login kembali ke halaman login | Buka aplikasi melalui `http://localhost:3000`, izinkan cookie untuk situs lokal, dan pastikan `NODE_ENV` tetap `development` saat menggunakan HTTP. |
| Perubahan kode tidak muncul di Docker | Bangun ulang container dengan `docker compose up --build -d`. |
| `database is locked` | Hentikan proses lain yang menggunakan database yang sama. Jangan menjalankan server Node.js lokal dan container secara bersamaan dengan database yang sama. |
| Data hilang setelah `docker compose down -v` | Perintah tersebut memang menghapus volume database. Jalankan aplikasi kembali untuk membuat data simulasi awal; perubahan data yang telah dihapus tidak dapat dipulihkan melalui aplikasi. |
