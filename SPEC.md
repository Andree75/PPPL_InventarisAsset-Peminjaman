# SPEC — US-04 Pendaftaran aset baru dengan nomor unik

Acuan: [`prd.md`](prd.md) FR-01/UC-01, issue #17, backlog US-04.
Keputusan owner: scope = **pendaftaran aset + nomor unik + audit create**;
state machine penuh tetap #13, halaman riwayat aset tetap #18, peminjaman
tetap #07–#10. Stack tetap Node 24 + Express 5 + `node:sqlite` + Vue/Vben
(`apps/web-ele`). Pola kerja mengikuti Sprint 1 yang terkunci
(`Pola-Kerja-Sprint-Terkunci.md`). Kontrak dikunci 8 Des 2026; keempat
keputusan (A–D) disetujui pengguna sesuai usulan.

## 1. Scope

IN: migrasi `003_audit_asset_create.sql` (aksi `ASSET_CREATE`); `POST
/api/assets` (nomor auto-generated, status awal `TERSEDIA`, audit atomik);
tiga endpoint referensi read-only untuk dropdown form (`GET
/api/reference/units`, `/rooms`, `/users`); UI halaman registrasi aset
Vue (`/assets.html`) + tautan dari dashboard; test; docs; security review;
QA.

OUT: endpoint PATCH/DELETE aset / state machine (#13), halaman riwayat aset
(#18), CRUD master data (unit/ruangan/pengguna), peminjaman (#07–#10),
endpoint apa pun untuk ubah/hapus log audit.

## 2. Skema dan nomor unik

### 2.1 Tabel `assets` — sudah ada (migrasi 001, tanpa perubahan)

```sql
assets (
  id TEXT PRIMARY KEY,
  asset_number TEXT NOT NULL UNIQUE,   -- nomor unik, server-generated
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit_id TEXT NOT NULL REFERENCES units (id),
  room_id TEXT REFERENCES rooms (id),  -- nullable di skema, WAJIB diisi saat pendaftaran (FR-01)
  responsible_user_id TEXT NOT NULL REFERENCES users (id),
  status TEXT NOT NULL CHECK (status IN ('TERSEDIA','DIPINJAM','PERBAIKAN','RUSAK')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)
```

### 2.2 Format nomor aset

Format: `AST-` + nomor urut 3 digit zero-padded (`AST-001`, `AST-002`, …,
`AST-1000` bila melewati 999). Nomor urut = suffix numerik terbesar di
antara `asset_number` yang cocok pola `^AST-(\d+)$`, ditambah 1; baris
seed `AST-DUMMY-001` s.d. `AST-DUMMY-006` tidak cocok pola dan diabaikan
sehingga aset pertama yang dibuat mendapat `AST-001`.

Penurunan nomor + INSERT aset + append audit berjalan dalam **satu
transaksi `withAudit` yang sama, satu blok sinkron** (pelajaran SEC-30:
tidak ada interleave antar request dalam satu proses `node:sqlite`).
`UNIQUE(asset_number)` adalah backstop; bila `SQLITE_CONSTRAINT` tetap
terjadi (defensif), derivasi diulang sekali dalam transaksi baru; bila
masih gagal → `500` generik tanpa perubahan.

### 2.3 Aksi audit `ASSET_CREATE`

`audit_events.action` saat ini hanya `ASSET_UPDATE` / `USER_ROLE_UPDATE`
(migrasi 002 + `ACTIONS` di `audit.js`). Pendaftaran aset adalah
**pembuatan**, bukan update — memakai `ASSET_UPDATE` akan memalsukan
semantik audit. Maka migrasi `003_audit_asset_create.sql` membangun ulang
tabel audit dengan CHECK yang diperluas:

```sql
-- 003: rebuild audit_events (SQLite tidak bisa ALTER CHECK)
CREATE TABLE audit_events_new (
  id TEXT PRIMARY KEY NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('ASSET_UPDATE', 'ASSET_CREATE', 'USER_ROLE_UPDATE')),
  actor_user_id TEXT NOT NULL REFERENCES users (id),
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('ASSET', 'USER')),
  entity_id TEXT NOT NULL,
  changes TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO audit_events_new SELECT * FROM audit_events;
DROP TABLE audit_events;  -- ikut menghapus 3 trigger append-only
ALTER TABLE audit_events_new RENAME TO audit_events;
CREATE INDEX idx_audit_events_entity ON audit_events (entity_type, entity_id);
-- + buat ulang ketiga trigger BEFORE UPDATE / BEFORE DELETE / BEFORE INSERT WHEN EXISTS (salinan 002)
```

Seluruh rebuild dalam satu transaksi migrasi (`migrate.js`); state
"tabel tanpa trigger yang ter-commit" mustahil. `ACTIONS` di `audit.js`
dan enum `AuditEvent.action` di OpenAPI diperluas dengan `ASSET_CREATE`.
Event create: `entityType ASSET`, `entityId` = id aset, `changes` berisi
semua field dengan `before: null` (kontrak `audit.js`: tiap change wajib
punya `before`/`after`; `null` JSON dipertahankan), `createdAt` satu nilai
yang sama dengan `assets.created_at`/`updated_at`.

## 3. Peran yang boleh mendaftarkan

PRD memakai label peran **"Petugas Inventaris"** (UC-01) yang tidak ada di
enum peran database (`STAFF_LAPANGAN`, `UNIT_PEMINJAM`,
`SUPERVISOR_SARPRAS`, `SUPER_ADMIN`). FR-01 berkata "Supervisor dapat
mendaftarkan", user story berkata "Supervisor / Staff Sarpras".

**Keputusan terkunci:** yang boleh `POST /api/assets` (dan memakai
endpoint referensi) adalah `SUPERVISOR_SARPRAS` + `STAFF_LAPANGAN` —
pasangan peran operasional yang sama seperti route keputusan peminjaman
US-02. `UNIT_PEMINJAM` dan `SUPER_ADMIN` → `403 FORBIDDEN`; anonim →
`401`. Peran diambil dari sesi server (`resolveSession`), tidak pernah
dari body/header/query.

## 4. Kontrak API

Semua respons route baru `Cache-Control: no-store`; error memakai
envelope `{error:{code,message}}`. Urutan pemeriksaan: `401` → `403` →
validasi body. Body JSON ≤16 KiB, selain JSON `415`, rusak `400` (pola
auth/US-03 yang sama). Satu `createdAt` per request dipakai untuk baris
aset dan event auditnya.

### POST /api/assets — hanya SUPERVISOR_SARPRAS / STAFF_LAPANGAN

Body tepat `{"name","category","unitId","roomId","responsibleUserId"}` —
`additionalProperties: false`; field `assetNumber` dari klien → `400`
(nomor dibuat server); field ekstra/tipe salah → `400 VALIDATION_ERROR`.

Field wajib: **nama, kategori, lokasi, unit, penanggung jawab** — lokasi
(`roomId`) wajib mengikuti FR-01 walau kolom DB nullable (nullable
dipertahankan untuk state belakangan, mis. perbaikan); nama wajib
mengikuti `NOT NULL` di skema walau UC-01 tidak menyebutnya.

- Batas: `name` string 1–128, `category` string 1–64 (setelah trim,
  kosong = tidak diisi); `unitId`/`roomId`/`responsibleUserId` string
  1–128.
- Field wajib kosong → `400 VALIDATION_ERROR` dengan pesan yang menyebut
  **semua** field yang kurang, contoh:
  `{"error":{"code":"VALIDATION_ERROR","message":"Field wajib belum diisi: Nama aset, Kategori."}}`
  Label: `name` → "Nama aset", `category` → "Kategori", `unitId` →
  "Unit", `roomId` → "Lokasi", `responsibleUserId` → "Penanggung jawab".
- Referensi tidak ditemukan → `400 VALIDATION_ERROR` dengan pesan yang
  menyebut fieldnya: "Unit tidak ditemukan." / "Lokasi tidak ditemukan." /
  "Penanggung jawab tidak ditemukan atau tidak aktif." Penanggung jawab
  harus akun aktif (`is_active = 1`); unit dan lokasi harus ada (lokasi
  aktif — `is_active = 1`).
- Sukses → `201 {"asset": AssetSummary}`; transaksi menulis baris aset
  (`status` = `TERSEDIA`) + event `ASSET_CREATE`; kegagalan audit → `500`
  generik, aset tidak tersimpan (rollback terbukti).

`AssetSummary`: `id`, `assetNumber`, `name`, `category`, `unitId`,
`roomId`, `responsibleUserId`, `status`, `createdAt`, `updatedAt`.

### Endpoint referensi read-only

Form butuh dropdown unit, lokasi, dan penanggung jawab. Endpoint yang
ada (`GET /api/admin/users`) hanya untuk SUPER_ADMIN, dan tidak ada
endpoint baca unit/ruangan. **Keputusan terkunci:** tambahkan tiga
endpoint GET read-only, peran yang sama dengan create (§3),
`Cache-Control: no-store`, urut deterministik:

- `GET /api/reference/units` → `{"units":[{"id","code","name"}]}`, urut `code`.
- `GET /api/reference/rooms` → `{"rooms":[{"id","code","name","location"}]}`, hanya `is_active = 1`, urut `code`.
- `GET /api/reference/users` → `{"users":[{"id","username","displayName","role","unitId"}]}`, hanya `is_active = 1`, urut `username`; **tanpa** email/hash/token.

## 5. UI (Vue, `apps/web-ele`)

Halaman baru, tanpa redesign:

1. Route `/assets.html` di layout basic (`views/assets/index.vue`,
   judul "Daftarkan aset"); dashboard: panel "Segera tersedia" untuk
   non-admin diganti tautan "Daftarkan aset" yang hanya tampil untuk
   `STAFF_LAPANGAN`/`SUPERVISOR_SARPRAS` (server tetap menegakkan).
2. Form: Nama aset (teks), Kategori (teks), Lokasi (select ruangan),
   Unit (select unit), Penanggung jawab (select pengguna); petunjuk
   "Nomor aset dibuat otomatis oleh sistem". Submit disabled saat
   loading; sukses menampilkan nomor yang dibuat + status Tersedia +
   tombol "Daftarkan aset lain"; error `400/403/500` ditampilkan dengan
   pesan server via live region; `401` redirect login (pola existing).
3. Dropdown dimuat dari endpoint referensi (§4); loading/error/retry/
   empty mengikuti pola daftar akun. Tidak menyimpan data form/referensi
   di localStorage/URL; render teks biasa (tanpa innerHTML).

## 6. Acceptance criteria terukur

1. `POST /api/assets` dengan field lengkap → `201`, `assetNumber`
   unik berformat `AST-NNN`, `status TERSEDIA`, dan tepat satu event
   `ASSET_CREATE` berisi pelaku, waktu, dan semua field
   (`before: null` → `after: <nilai>`); `createdAt` event sama dengan
   `created_at`/`updated_at` aset; kegagalan audit membatalkan
   penyimpanan (rollback terbukti, aset tidak ada, event tidak
   bertambah).
2. Field wajib kosong → `400` dengan pesan yang menyebut field yang
   kurang; referensi tak dikenal/tidak aktif → `400` dengan pesan yang
   menyebut fieldnya; `assetNumber` dari klien / field ekstra / tipe
   salah → `400`; non-JSON → `415`; body >16 KiB → `400`/`413`
   (pola existing).
3. Nomor unik terjaga: pembuatan berurutan menghasilkan nomor berbeda
   dan naik; INSERT langsung dengan `asset_number` yang sudah ada
   ditolak `UNIQUE`; tidak ada jalur API yang menerima nomor dari
   klien (AC3 issue dibaca sebagai jaminan ini — lihat §2.2).
4. Matriks peran: anon `401`, `UNIT_PEMINJAM` `403`, `SUPER_ADMIN`
   `403`, `STAFF_LAPANGAN`/`SUPERVISOR_SARPRAS` `201`; klaim peran di
   body/header/query tidak menaikkan akses; tanpa side effect pada
   penolakan.
5. `pnpm test`, `pnpm run test:frontend`, `pnpm run lint`, `pnpm build`
   lulus; test foundation disesuaikan untuk 3 migrasi; OpenAPI v0.5.0
   cocok dengan implementasi.
6. Security review + QA independen memetakan tiga AC issue #17 ke bukti
   aktual; tanpa high/critical terbuka.

## 7. Batas operasional

Reset development (`db:reset`) tetap menghapus seluruh file DB termasuk
audit — operasi developer di luar aplikasi. Proteksi append-only berlaku
pada lapisan aplikasi/SQL, bukan terhadap akses file langsung. Sesi tetap
in-memory satu proses. Migrasi 003 tidak mengubah baris audit yang ada
(data disalin utuh; trigger dibuat ulang — T-404 memverifikasi).
