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

### Status saat ini (US-00 — fondasi)

Yang sudah berjalan: server Express + SQLite (`node:sqlite`), migrasi, seed data sintetis idempoten, reset basis data development, halaman utama placeholder, dan container Docker. Login/RBAC/audit log/peminjaman aktif belum diimplementasikan (lihat tabel fitur di bawah sebagai rencana MVP).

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

## 👥 Peran Pengguna (direncanakan)

| Peran | Kemampuan Utama |
|-------|----------------|
| **Petugas Inventaris** | Registrasi aset, ubah lokasi/status, mutasi, rekonsiliasi, impor-ekspor |
| **Unit Peminjam** | Cari aset tersedia, ajukan peminjaman, lihat status, kembalikan aset |
| **Penanggung Jawab Fasilitas** | Setujui/tolak peminjaman, lihat laporan unit, tandai kondisi aset |
| **Admin Sistem** | Kelola akun dummy & peran, lihat audit log (read-only) |

> Semua peran disimulasikan menggunakan akun dummy. Bukan representasi struktur organisasi UISI.

---

## 🚀 Cara Menjalankan

### Prasyarat

- **Lokal:** [Node.js 24+](https://nodejs.org/) dan Git
- **Docker:** [Docker Desktop](https://www.docker.com/) (termasuk Docker Compose)

### Opsi A — lokal (Node.js)

```bash
git clone https://github.com/Andree75/PPPL_InventarisAsset-Peminjaman.git
cd PPPL_InventarisAsset-Peminjaman
npm ci
npm run dev
```

Aplikasi tersedia di `http://localhost:3000`. Saat start, server menjalankan migrasi lalu seed (idempoten) sebelum melayani permintaan.

### Opsi B — Docker

```bash
git clone https://github.com/Andree75/PPPL_InventarisAsset-Peminjaman.git
cd PPPL_InventarisAsset-Peminjaman
docker compose up --build
```

Aplikasi tersedia di `http://localhost:3000` (service `app`, container berjalan sebagai user non-root, data SQLite tersimpan di volume `app-data`). Migrasi dan seed berjalan otomatis saat container start.

Cek status aplikasi: `http://localhost:3000/api/health` → `{"status":"ok","database":"ok"}`.

### Konfigurasi (opsional, hanya untuk pengembangan lokal)

```bash
cp .env.example .env   # lalu sesuaikan PORT/NODE_ENV/DATA_DIR bila perlu
```

`.env` hanya berisi nilai lokal non-secret, tidak dibawa ke dalam image dan tidak dicommit. Container memakai default compose (port 3000).

---

## 🌱 Seed & Reset Basis Data

```bash
# Jalankan seed (idempoten; aman diulang, tidak menduplikasi fixture)
npm run seed

# Reset database development: hapus file SQLite, lalu migrasi + seed ulang
npm run db:reset

# Versi container
docker compose exec app npm run seed
docker compose exec app npm run db:reset
```

Reset ditolak bila `NODE_ENV=production` atau bila path database berada di luar direktori data proyek.

### Akun dummy (data sintetis, bukan akun nyata)

| Username | Peran | Unit |
|----------|-------|------|
| `staff.dummy` | STAFF_LAPANGAN | Unit Dummy Sarpras |
| `peminjam.dummy` | UNIT_PEMINJAM | Unit Dummy FTI |
| `supervisor.dummy` | SUPERVISOR_SARPRAS | Unit Dummy Sarpras |
| `admin.dummy` | SUPER_ADMIN | — |

Semua akun dummy memakai kata sandi publik simulasi `CampusAsset!2026` (hanya hash scrypt yang disimpan di database). Nilai ini bukan secret dan tidak boleh dipakai sebagai akun nyata. Login belum tersedia sampai US-01.

---

## 🧪 Menjalankan Pengujian

```bash
# Lint
npm run lint

# Test node:test (memakai database sementara, tidak menyentuh data developer)
npm test

# Validasi konfigurasi Docker Compose
docker compose config

# Versi container
docker compose exec app npm run lint
docker compose exec app npm test
```

---

## 🗂️ Struktur Folder

```text
PPPL_InventarisAsset-Peminjaman/
├── backend/
│   ├── src/
│   │   ├── server.js        # Start: migrasi → seed → listen
│   │   ├── app.js           # Express app, halaman statis, /api/health
│   │   ├── config.js        # Baca .env / variabel lingkungan
│   │   └── db/              # koneksi, migrasi, seed, reset
│   │       └── migrations/  # SQL migrasi berurutan
│   └── tests/               # node:test (database + HTTP)
├── frontend/
│   └── src/pages/           # Halaman utama statis placeholder (HTML/CSS)
├── docs/
│   ├── adr/                 # Keputusan arsitektur
│   ├── contracts/           # Kontrak API (OpenAPI)
│   └── qa/                  # Laporan pengujian
├── data/                    # File SQLite lokal (tidak dicommit)
├── docker-compose.yml
├── Dockerfile
├── .env.example
└── package.json             # Skrip dev/migrate/seed/reset/test/lint
```

---

## 🔐 Catatan Keamanan & Etika

- ✅ Tidak ada secret/kunci tersimpan di repository — konfigurasi lewat variabel lingkungan
- ✅ Seluruh data pengguna dan aset adalah **data fiktif** (sintetis)
- ✅ Seed tidak berjalan bila `NODE_ENV=production`
- ❌ Tidak mengklaim integrasi resmi ke ERP, SSO, atau sistem produksi UISI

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
