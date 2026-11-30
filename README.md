# 🏫 CampusAsset
### Sistem Manajemen Inventory & Asset Lifecycle Kampus

> ⚠️ **Ini adalah lingkungan simulasi untuk keperluan pendidikan. Bukan sistem resmi UISI.**

![Status](https://img.shields.io/badge/status-in%20development-yellow)
![Mata Kuliah](https://img.shields.io/badge/matkul-IF13PP13-blue)
![Versi](https://img.shields.io/badge/versi-0.1--draft-lightgrey)

---

## 📌 Tentang Proyek

**CampusAsset** adalah aplikasi web untuk mengelola siklus hidup aset kampus secara terpusat — mulai dari registrasi, penempatan, mutasi, peminjaman, pemeliharaan, hingga penghapusan — dilengkapi jejak audit lengkap dan akses berbasis peran (RBAC).

Proyek ini dikembangkan sebagai studi kasus pendidikan untuk mata kuliah **IF13PP13 – Proyek Pengembangan Perangkat Lunak** di **UISI**.

### Status saat ini

- **US-00 — fondasi:** server Express 5 + SQLite (`node:sqlite`), migrasi, seed data sintetis idempoten, reset basis data development, halaman utama, dan container Docker.
- **US-01 — login & sesi:** login akun dummy dengan verifikasi hash `scrypt` + salt (`timingSafeEqual`), cookie sesi `HttpOnly` in-memory (TTL 8 jam), logout idempoten, rate limit login in-memory, halaman login dan dashboard ringkas per peran.
- Belum ada: RBAC endpoint domain, registrasi/lupa/reset password, audit log, peminjaman aktif (US-02 dan seterusnya).

---

## ✨ Rencana Fitur Utama (MVP)

| Kode | Fitur | Deskripsi |
|------|-------|-----------|
| M1 | **Master Aset & Lokasi** | Registrasi aset dengan nomor unik, kategori, lokasi, unit, dan penanggung jawab |
| M2 | **Peminjaman & Pengembalian** | Alur ajukan → setujui → serah terima → kembali, dengan pencegahan bentrok otomatis |
| M3 | **Riwayat Mutasi & Status** | Setiap perubahan lokasi/status aset tercatat lengkap dengan pelaku dan waktu |
| M4 | **RBAC & Audit Log** | Hak akses per peran, audit log immutable untuk seluruh aksi penting |
| M5 | **Laporan, Impor-Ekspor & Rekonsiliasi** | Laporan status aset, impor/ekspor CSV, laporan selisih rekonsiliasi fisik |

---

## 👥 Peran Pengguna

| Peran | Kemampuan Utama |
|-------|----------------|
| **Petugas Inventaris** (`STAFF_LAPANGAN`) | Registrasi aset, ubah lokasi/status, mutasi, rekonsiliasi, impor-ekspor |
| **Unit Peminjam** (`UNIT_PEMINJAM`) | Cari aset tersedia, ajukan peminjaman, lihat status, kembalikan aset |
| **Penanggung Jawab Fasilitas** (`SUPERVISOR_SARPRAS`) | Setujui/tolak peminjaman, lihat laporan unit, tandai kondisi aset |
| **Admin Sistem** (`SUPER_ADMIN`) | Kelola akun dummy & peran, lihat audit log (read-only) |

> Semua peran disimulasikan menggunakan akun dummy. Bukan representasi struktur organisasi UISI.

---

## 🚀 Instalasi & Menjalankan

### Prasyarat

- **Git** (semua platform).
- **Docker Desktop / Docker Engine + Compose v2** untuk Opsi Docker — lihat instalasi per platform di bawah.
- **Node.js 24.2+** hanya untuk Opsi lokal (tanpa Docker; skrip seed/reset memakai `import.meta.main`).

### Windows 10/11 — Docker Desktop dengan WSL2

Prasyarat: Windows 10 22H2+ atau Windows 11 (64-bit), WSL 2.1.5+, RAM minimal 8 GB (16 GB disarankan), dan virtualisasi aktif di BIOS/UEFI.

1. Aktifkan virtualisasi (VT-x/AMD-V) di BIOS/UEFI.
2. Pasang/perbarui WSL2 dari PowerShell sebagai Administrator, lalu reboot bila diminta:
   ```powershell
   wsl --install
   wsl --update
   wsl --version
   wsl --status
   ```
   `wsl --version` harus menunjukkan WSL 2.1.5 atau lebih baru; `wsl --status` menampilkan versi default 2.
3. Unduh dan pasang [Docker Desktop untuk Windows](https://docs.docker.com/desktop/setup/install/windows-install/).
4. Buka Docker Desktop → **Settings → General**: aktifkan *Use the WSL 2 based engine*; **Settings → Resources → WSL Integration**: aktifkan distro Linux yang dipakai.
5. Tunggu hingga Docker Desktop menampilkan **Engine running**, lalu verifikasi dari terminal baru:
   ```powershell
   docker --version
   docker compose version
   docker info
   ```

### macOS

Prasyarat: versi macOS yang masih didukung Docker Desktop (lihat dokumen resmi), minimal RAM 4 GB.

1. Pasang [Docker Desktop untuk macOS](https://docs.docker.com/desktop/setup/install/mac-install/) (Apple Silicon atau Intel sesuai mesin).
2. Jalankan Docker Desktop dan tunggu status *Engine running*.
3. Verifikasi di Terminal:
   ```bash
   docker --version
   docker compose version
   docker info
   ```

### Linux (Ubuntu dan distro lain)

1. Pasang Docker Engine resmi (bukan paket distro) dan plugin Compose mengikuti [dokumentasi resmi Docker Engine](https://docs.docker.com/engine/install/). Untuk Ubuntu, tambahkan repo resmi Docker lebih dulu, lalu:
   ```bash
   sudo apt-get update
   sudo apt-get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   sudo usermod -aG docker "$USER"   # logout/login agar grup berlaku
   ```
   Paket distro seperti `docker.io` dan `docker-compose-v2` (Ubuntu universe) juga bisa dipakai, tetapi versinya lebih lama dan tidak selalu tersedia di semua distro; Debian/RHEL memakai `docker-compose-plugin` dari repo resmi Docker.
2. Verifikasi:
   ```bash
   docker --version
   docker compose version
   docker info
   ```

### Clone repository

```bash
git clone https://github.com/Andree75/PPPL_InventarisAsset-Peminjaman.git
cd PPPL_InventarisAsset-Peminjaman
```

### Opsi A — Docker (disarankan)

```bash
# Build image dan jalankan di background
docker compose up --build -d

# Lihat log aplikasi (migrasi + seed berjalan otomatis saat start)
docker compose logs -f app
```

Aplikasi tersedia di `http://localhost:3000`:

- `/` — halaman statis dengan tautan **Masuk ke CampusAsset**.
- `/login.html` — form login akun dummy.
- `/dashboard.html` — dashboard ringkas setelah login (peran dari server).
- `GET /api/health` — `{"status":"ok","database":"ok"}`.

Hentikan aplikasi:

```bash
docker compose down        # hentikan container; data tetap di volume compose app-data (nama Docker mengikuti nama folder, mis. pppl_inventarisasset-peminjaman_app-data; cek docker volume ls)
docker compose down -v     # hentikan dan HAPUS volume data (seed ulang saat start berikutnya)
```

### Opsi B — lokal (Node.js)

```bash
npm ci
npm run dev
```

Alamat yang sama: `http://localhost:3000`. Saat start, server menjalankan migrasi lalu seed (idempoten) sebelum melayani permintaan.

### Konfigurasi (opsional, hanya untuk pengembangan lokal)

```bash
cp .env.example .env   # sesuaikan PORT/NODE_ENV/DATA_DIR bila perlu; buka komentar DB_PATH untuk path khusus
```

`.env` hanya berisi nilai lokal non-secret, tidak dibawa ke dalam image, dan tidak dicommit. Container Docker memakai nilai default compose (port 3000). **Jangan** memakai `NODE_ENV=production` di development: seed dinonaktifkan dan cookie sesi memakai atribut `Secure` sehingga login lewat HTTP biasa gagal.

---

## 🔐 Login akun dummy

Password semua akun dummy: **`CampusAsset!2026`** (kata sandi publik simulasi — bukan secret, jangan dipakai untuk akun nyata). Database hanya menyimpan hash `scrypt$<salt>$<hash>`.

| Username | Peran | Unit |
|----------|-------|------|
| `staff.dummy` | `STAFF_LAPANGAN` | Unit Dummy Sarpras |
| `peminjam.dummy` | `UNIT_PEMINJAM` | Unit Dummy FTI |
| `supervisor.dummy` | `SUPERVISOR_SARPRAS` | Unit Dummy Sarpras |
| `admin.dummy` | `SUPER_ADMIN` | — (null) |

Alur: buka `/`, klik **Masuk ke CampusAsset** → `/login.html` → isi username/password → diarahkan ke `/dashboard.html` yang menampilkan nama, peran (dalam Bahasa Indonesia), dan ID unit dari server (contoh `unit-sarpras`; baris unit kosong untuk admin). Tombol **Keluar** memanggil logout dan kembali ke halaman login.

### Sesi & rate limit — in-memory, batas development

- Cookie `campusasset_session`: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=28800` (8 jam); `Secure` hanya bila `NODE_ENV=production`.
- Token sesi acak minimal 256 bit; server hanya menyimpan SHA-256 token di `Map` proses, bukan token mentah di database/log.
- Sesi kedaluwarsa 8 jam sejak login dan dihapus saat logout. **Semua sesi hilang saat server/container restart.**
- Login dibatasi per kombinasi **IP + username**: 5 kegagalan dalam 10 menit → `429` dengan header `Retry-After`; login sukses mereset hitungan. State juga in-memory.
- Batas ini hanya cocok untuk **satu proses development**. Production memerlukan store sesi bersama, HTTPS, serta rate limit/proxy terdistribusi (SPEC §6).

---

## 🌱 Seed & Reset Basis Data

```bash
# Lokal
npm run seed       # idempoten; aman diulang
npm run db:reset   # hapus SQLite development, lalu migrasi + seed ulang

# Container: reset menghapus file database, jadi restart server setelahnya
docker compose exec app npm run seed
docker compose exec app npm run db:reset && docker compose restart app
```

Seed menyediakan 4 unit, 4 akun (satu per peran), 3 ruangan, 6 aset, dan 2 peminjaman beserta item — seluruhnya fiktif (`.example`). Reset ditolak bila `NODE_ENV=production` atau path database berada di luar direktori data proyek.

---

## 🧪 Test & Lint

```bash
# Lokal
npm test
npm run lint

# Container
docker compose exec app npm test
docker compose exec app npm run lint

# Validasi konfigurasi Docker Compose
docker compose config
```

Test memakai database sementara dan tidak menyentuh data developer. Test login mencakup happy path seluruh peran, kredensial gagal, sesi/cookie/logout, hash, rate limit, origin, dan validasi body.

---

## 🩺 Troubleshooting

| Gejala | Penyebab | Solusi |
|--------|----------|--------|
| `docker: command not found` | Docker belum terpasang atau PATH terminal belum memuat instalasi | Pasang Docker Desktop/Engine, buka terminal baru, ulangi `docker --version` |
| `Cannot connect to the Docker daemon` / `open //./pipe/docker_engine` | Docker Desktop belum berjalan atau engine WSL2 belum siap | Jalankan Docker Desktop, tunggu *Engine running*, cek `docker info` |
| `WSL 2 installation is incomplete` | WSL2/kernel belum terpasang atau virtualisasi mati | `wsl --update` lalu reboot; aktifkan VT-x/AMD-V di BIOS/UEFI |
| Port 3000 sudah dipakai | Proses lain memakai port 3000 | Hentikan proses itu (`netstat -ano \| findstr :3000` di Windows, `lsof -i :3000` di macOS/Linux) atau ubah `ports` menjadi `"3001:3000"` di `docker-compose.yml`; akses `http://localhost:3001` |
| `/api/health` → `503` | Database tidak dapat dibaca | `docker compose exec app npm run db:reset && docker compose restart app`, lalu cek log `docker compose logs app` |
| Login selalu `401` | Username salah (peka huruf besar/kecil), password salah, atau akun nonaktif | Gunakan username tabel akun dummy dan password `CampusAsset!2026`; pulihkan data dengan `npm run db:reset` |
| Login `429` | Terlalu banyak kegagalan (5 dalam 10 menit untuk IP + username) | Tunggu hingga jendela 10 menit berakhir, atau restart container/server (state in-memory hilang) |
| Login sukses tetapi kembali ke halaman login | Cookie sesi tidak tersimpan/diblokir | Akses lewat `http://localhost:3000` (bukan IP/host lain), jangan set `NODE_ENV=production` di HTTP biasa (cookie `Secure`) |
| Perubahan kode tidak muncul di container | Image menyalin source saat build, bukan bind mount | `docker compose up --build -d` |
| `database is locked` | Lebih dari satu proses memakai file SQLite yang sama | Hentikan proses lain; jangan jalankan `npm run dev` dan container sekaligus |
| Build gagal saat `npm ci` | Jaringan ke registry npm bermasalah | Cek koneksi/VPN/proxy, ulangi `docker compose build --no-cache` |
| Data hilang setelah restart/`down -v` | Volume data dihapus atau bukan volume yang sama | Data SQLite hanya di volume compose `app-data` (nama Docker mengikuti folder clone, mis. `pppl_inventarisasset-peminjaman_app-data`; cek `docker volume ls`); hindari `docker compose down -v` bila ingin mempertahankan data |

---

## 🗂️ Struktur Folder

```text
PPPL_InventarisAsset-Peminjaman/
├── backend/
│   ├── src/
│   │   ├── server.js        # Start: migrasi → seed → listen
│   │   ├── app.js           # Express app, route kesehatan, halaman statis
│   │   ├── config.js        # Baca .env / variabel lingkungan
│   │   ├── auth/            # Login, verifikasi scrypt, session store, rate limiter
│   │   └── db/              # koneksi, migrasi, seed, reset
│   │       └── migrations/  # SQL migrasi berurutan
│   └── tests/               # node:test (database + HTTP + auth)
├── frontend/
│   └── src/pages/           # index, login, dashboard, CSS, JS native
├── docs/
│   ├── adr/                 # Keputusan arsitektur
│   ├── contracts/           # Kontrak API (OpenAPI)
│   ├── qa/                  # Laporan QA
│   └── security/            # Laporan security review
├── data/                    # File SQLite lokal (tidak dicommit)
├── docker-compose.yml
├── Dockerfile
├── .env.example
└── package.json             # Skrip dev/migrate/seed/reset/test/lint
```

---

## 🔐 Catatan Keamanan & Etika

- ✅ Password akun dummy tidak pernah disimpan sebagai plaintext: hanya hash `scrypt` dengan salt acak; verifikasi memakai `timingSafeEqual`.
- ✅ Tidak ada secret/kunci tersimpan di repository — konfigurasi lewat variabel lingkungan.
- ✅ Seluruh data pengguna dan aset adalah **data fiktif** (sintetis, domain `.example`).
- ✅ Seed tidak berjalan bila `NODE_ENV=production`.
- ⚠️ Sesi dan rate limit in-memory hanya untuk development satu proses; bukan desain production.
- ❌ Tidak mengklaim integrasi resmi ke ERP, SSO, atau sistem produksi UISI.

---

## 📋 Status Pengembangan

Lihat progress lengkap di **[GitHub Projects Board](https://github.com/users/Andree75/projects/2)**.

Alur kolom: `Backlog` → `Ready` → `In Progress` → `In Review` → `Done`

---

## 👨‍💻 Tim

| Peran Kerja | Tanggung Jawab |
|-------------|---------------|
| Product Owner / Analis | Telaah literatur, kuesioner, acceptance criteria, uji pengguna |
| Backend & Domain | State machine, pencegahan bentrok, audit log, RBAC |
| Frontend & UX | Antarmuka per peran, alur tugas, usability |
| QA & DevOps | Uji otomatis, CI, kontainer, deployment |

> Kelompok: **IF13PP13** · Mata Kuliah: Proyek Pengembangan Perangkat Lunak · **UISI**
