# SPEC — US-00 Setup proyek, struktur repo & data seed sintetis

Sumber kebutuhan: GitHub issue Andree75/PPPL_InventarisAsset-Peminjaman#14 dan PRD Sistem Inventory CampusAsset v0.1 (3 November), yang diberikan pemilik sebagai referensi pada 30 November 2026. Instruksi “kerjakan issue itu” menyetujui user story dan acceptance criteria pada issue tersebut. PRD asli tidak disalin ke repository karena memuat identitas anggota/narasumber; hanya kebutuhan produknya yang dirujuk.

## 1. Latar & masalah

Repository baru berisi README, sehingga belum ada aplikasi atau basis data yang dapat dipakai tim. Sprint berikutnya membutuhkan fondasi lokal yang dapat direset serta data sepenuhnya fiktif, bukan data internal kampus.

## 2. Scope

- IN: aplikasi web lokal, halaman utama placeholder, SQLite dan migrasi awal, seed idempoten untuk unit/akun/ruangan/aset/transaksi, reset basis data development, Docker Compose, dokumentasi menjalankan aplikasi, serta pengujian fondasi.
- OUT: login, RBAC, audit log, state machine, CRUD master, peminjaman aktif, laporan, import/export, deployment staging/production, dan desain UI produk.

## 3. Arsitektur & komponen

```text
Browser → Express (Node.js 24) → SQLite (node:sqlite)
                         └──────→ frontend/src/pages/index.html + CSS statis
```

- Satu proses monolit dan satu file SQLite; tidak ada service eksternal.
- `backend/src/server.js`: menjalankan HTTP setelah migrasi; melayani halaman statis dan health check.
- `backend/src/db/`: koneksi, migrasi berurutan, dan seed transaksional.
- `backend/tests/`: pengujian database dan HTTP memakai `node:test`.
- `frontend/`: hanya halaman utama statis placeholder, tanpa framework/build step.
- Root `package.json`: satu set perintah untuk development, migrasi, seed, reset, test, dan lint.
- Docker Compose: satu service `app`, volume untuk `data/`, host `http://localhost:3000`.

Halaman `/` berbahasa Indonesia, memakai `lang="id"`, judul dan heading “CampusAsset”, keterangan bahwa aplikasi berjalan, serta label simulasi pendidikan. Semantik HTML dasar (`main`, satu `h1`), responsif, dan tidak memakai CDN. Halaman ini bukan desain UI produk; DESIGN.md baru diperlukan saat story UI sesungguhnya.

Keputusan stack tercatat di `docs/adr/ADR-001-stack.md`.

## 4. Data model

Semua tabel memakai ID teks deterministik sebagai primary key, wajib `NOT NULL` untuk field inti, foreign key aktif, dan waktu ISO-8601 UTC. Nilai natural key diberi constraint `UNIQUE`. Foreign key historis memakai `ON DELETE RESTRICT`. Index dibuat untuk seluruh foreign key dan kolom pencarian status.

### `units`
- `id`, `code` unik, `name`, `created_at`, `updated_at`.

### `users`
- `id`, `username` unik, `display_name`, `email` unik dengan domain `.example`, `password_hash`, `role`, nullable `unit_id → units`, `is_active`, `created_at`, `updated_at`.
- `role`: `STAFF_LAPANGAN`, `UNIT_PEMINJAM`, `SUPERVISOR_SARPRAS`, `SUPER_ADMIN`.
- Tidak ada NIP, nomor telepon, alamat, atau nama orang nyata.

### `rooms`
- `id`, `code` unik, `name`, `location`, `capacity > 0`, `responsible_user_id → users`, `is_active`, `created_at`, `updated_at`.

### `assets`
- `id`, `asset_number` unik, `name`, `category`, `unit_id → units`, nullable `room_id → rooms`, `responsible_user_id → users`, `status`, `created_at`, `updated_at`.
- Status awal yang diizinkan: `TERSEDIA`, `DIPINJAM`, `PERBAIKAN`, `RUSAK`. Aturan transisi bukan scope US-00.

### `loans`
- `id`, `requester_user_id → users`, `unit_id → units`, nullable `approver_user_id → users`, `purpose`, `start_at`, `end_at` dengan `end_at > start_at`, `status`, nullable `rejection_reason`, nullable `handed_over_at`, nullable `handed_over_by_user_id → users`, nullable `returned_at`, nullable `returned_by_user_id → users`, nullable `return_condition`, `is_late`, `created_at`, `updated_at`.
- Status: `MENUNGGU`, `DISETUJUI`, `DITOLAK`, `DISERAHKAN`, `DIKEMBALIKAN`, `DIBATALKAN`.
- Peminjaman ruang belum dimodelkan; ditambahkan oleh US-13 bila dibutuhkan.

### `loan_items`
- Composite primary key `(loan_id, asset_id)`, keduanya foreign key `RESTRICT`.

### Migrasi, seed, dan reset

- Migrasi SQL tersimpan di `backend/src/db/migrations/` dan dicatat di tabel metadata migrasi agar tidak dijalankan dua kali.
- Seed berjalan dalam satu transaksi dan aman diulang: ID fixture tetap, `INSERT` tidak menggandakan atau menimpa perubahan lokal yang sudah ada.
- Fixture minimal: 4 unit, 4 akun (satu per peran), 3 ruangan, 6 aset, 2 peminjaman beserta itemnya; satu transaksi menunggu dan satu sudah dikembalikan.
- Nama fixture memakai label seperti “Unit Dummy Sarpras” dan “Akun Dummy Staff”; seluruh email memakai `.example`.
- Semua akun dummy memakai kata sandi publik untuk simulasi `CampusAsset!2026`; hanya hash `scrypt` dengan salt acak yang disimpan di database. Nilai ini bukan secret dan tidak boleh dipakai sebagai akun nyata.
- Seed tidak berjalan otomatis bila `NODE_ENV=production`.
- Reset hanya untuk development/test dan hanya menghapus file SQLite yang dikonfigurasi setelah memastikan path berada di dalam direktori data proyek; reset menolak berjalan bila `NODE_ENV=production`. Setelah reset, migrasi dan seed berjalan kembali.

## 5. API surface

Kontrak HTTP ada di `docs/contracts/openapi.yaml`.

- `GET /api/health` → `200` dengan `{ "status": "ok", "database": "ok" }`; query database nyata harus berhasil.
- `GET /` → `200 text/html` halaman utama.
- Tidak ada endpoint domain lain pada US-00.

## 6. Security requirements

- Belum ada autentikasi/autorisasi pada story ini; US-01 dan US-02 akan menambahkannya. Jangan membuat login palsu atau endpoint mutasi sebagai jalan pintas.
- Tidak ada input publik selain dua GET di atas. Nonaktifkan header identitas Express.
- Konfigurasi melalui `.env`; `.env`, file database, dan secret tidak dicommit. `.env.example` hanya berisi nilai lokal non-secret.
- Tidak ada rate limiting pada US-00 karena tidak ada login atau endpoint tulis; wajib dinilai kembali pada US-01.
- Jangan mencetak isi environment, `password_hash`, isi database, atau stack error ke response/log HTTP normal.
- Container memakai user non-root.
- Seluruh data seed harus jelas sintetis; jangan mengambil data dari kampus.

## 7. Non-goals

- Menyelesaikan fitur dari issue #11–#13 dan #15–#29.
- Memilih library autentikasi, membuat session, atau mendefinisikan matriks RBAC.
- Menjamin migrasi production/zero-downtime; environment saat ini khusus development dengan data sintetis.
- Menambah ORM, frontend framework, database server, atau layanan cloud.

## 8. Acceptance criteria

- [ ] Pada checkout bersih, `npm ci` lalu `npm run dev` menyediakan `/` dan `/api/health` pada port 3000; keduanya merespons 200.
- [ ] `docker compose up --build` juga menyediakan kedua respons tersebut.
- [ ] Setelah `npm run seed`, tersedia minimal 4 unit, 4 akun mencakup seluruh empat peran, 3 ruangan, 6 aset, dan 2 transaksi beserta itemnya.
- [ ] Seluruh nama/email seed fiktif; tidak ada identitas pribadi. Field `password_hash` bukan teks `CampusAsset!2026` dan memakai format hash scrypt.
- [ ] Menjalankan `npm run seed` dua kali tidak menambah duplikat atau mengubah jumlah/natural key fixture.
- [ ] `npm run db:reset` pada database test/development menghasilkan kumpulan fixture dengan ID, natural key, relasi, jumlah, dan waktu fixture yang konsisten.
- [ ] Reset produk­si ditolak dan path database di luar direktori data proyek ditolak.
- [ ] `npm test`, `npm run lint`, dan pemeriksaan `docker compose config` lulus.
- [ ] README memuat prasyarat, perintah lokal/Docker, seed/reset, akun dummy, test/lint, dan struktur folder yang benar.

## 9. Open questions

Tidak ada.

## 10. Implementation notes

- T-001: gunakan ESM dan dependency runtime hanya Express; SQLite memakai `node:sqlite` bawaan Node 24. Buat test reset/idempotensi memakai file database sementara, bukan database developer. Jalankan migrasi sebelum seed/server.
- T-002: HTML dan CSS statis saja; jangan menambah JavaScript atau dependency.
- T-003: Compose menjalankan migrasi dan seed sebelum server. README mengganti placeholder URL clone dengan URL repository sebenarnya.
- T-004: uji dari database sementara/checkout bersih dan catat hasil aktual, bukan mengulang klaim implementer.

## 11. Code quality baseline

- Runtime minimum Node.js 24; JavaScript ESM.
- `npm test`: seluruh test `node:test` lulus tanpa menyentuh database developer.
- `npm run lint`: ESLint tanpa error untuk JavaScript backend/test.
- `docker compose config`: konfigurasi valid.
- Tidak ada dependency baru di luar Express dan ESLint untuk US-00 tanpa perubahan ADR oleh tech-lead.
