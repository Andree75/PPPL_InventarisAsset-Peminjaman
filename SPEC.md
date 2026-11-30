# SPEC — US-03 Audit log append-only

Acuan: [`prd.md`](prd.md) FR-08/NFR-04, issue #15. Keputusan owner: scope = **fondasi audit + perubahan peran**; state machine aset penuh tetap #13, halaman riwayat aset tetap #18. Stack tetap Node 24 + Express 5 + `node:sqlite` + Vue/Vben (`apps/web-ele`).

## 1. Scope

IN: migrasi `002_audit_events.sql` append-only; service audit bersama; `PATCH /api/admin/users/:username/role` (Super Admin); `GET /api/admin/audit` read-only berfilter entitas; UI admin: kontrol ubah peran + daftar audit read-only; test atomicity/rollback memakai transaksi aset nyata lewat service; regression test; docs; security review; QA.

OUT: endpoint PATCH aset / state machine (#13), halaman riwayat aset (#18), CRUD akun lain, endpoint apa pun untuk ubah/hapus log, registrasi aset, peminjaman.

## 2. Skema dan append-only (AC2)

Migrasi `backend/src/db/migrations/002_audit_events.sql`:

```sql
CREATE TABLE audit_events (
  id             TEXT PRIMARY KEY NOT NULL,
  action         TEXT NOT NULL CHECK (action IN ('ASSET_UPDATE', 'USER_ROLE_UPDATE')),
  actor_user_id  TEXT NOT NULL REFERENCES users (id),
  actor_username TEXT NOT NULL,
  actor_role     TEXT NOT NULL,
  entity_type    TEXT NOT NULL CHECK (entity_type IN ('ASSET', 'USER')),
  entity_id      TEXT NOT NULL,
  changes        TEXT NOT NULL,           -- JSON {"field":{"before":...,"after":...}}
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_audit_events_entity ON audit_events (entity_type, entity_id);
```

Tiga trigger wajib, semuanya `RAISE(ABORT, ...)`: `BEFORE UPDATE`, `BEFORE DELETE`, dan `BEFORE INSERT WHEN EXISTS (SELECT 1 FROM audit_events WHERE id = NEW.id)`. Trigger ketiga menutup celah `INSERT OR REPLACE` yang terbukti menimpa baris tanpa memicu dua trigger pertama. Test wajib mencoba ketiganya + `INSERT OR REPLACE` dan memastikan baris asli utuh.

Snapshot `actor_username`/`actor_role` disimpan saat kejadian agar riwayat tetap benar setelah akun berubah. `changes` memakai `null` JSON untuk nilai kosong (mis. `roomId` null). Satu request = satu event dengan beberapa kunci field. `id` = `randomUUID()`; `created_at` = satu `new Date().toISOString()` per request, dipakai juga untuk `updated_at` entitas.

## 3. Service audit dan atomicitas (AC1)

Modul `backend/src/audit.js` (atau setara) mengekspor fungsi append yang **dipanggil di dalam transaksi milik pemanggil**: `BEGIN` → UPDATE entitas → INSERT audit → `COMMIT`; error apa pun → `ROLLBACK` + error diteruskan. Tidak ada commit perubahan data tanpa log; kegagalan audit = `500` standar `Internal server error`, data tidak berubah. No-op (nilai sama) tidak menulis event dan tidak mengubah `updated_at`.

Semua mutasi penting story berikutnya (#13, #9, #10, #11) wajib memakai service ini; bentuk `changes` di atas adalah kontraknya. US-03 membuktikan AC1 untuk status/lokasi lewat test integrasi: transaksi UPDATE `assets.status`/`room_id` nyata + append `ASSET_UPDATE`, termasuk `null` → nilai dan rollback saat INSERT audit dipaksa gagal. Tidak ada endpoint publik mutasi aset di story ini.

## 4. Kontrak API

Semua respons route baru `Cache-Control: no-store`; error memakai envelope `{error:{code,message}}`. Urutan pemeriksaan: `401` → `403` → `404` → validasi body, sehingga role salah tidak belajar apakah resource ada. Body JSON ≤16 KiB, selain JSON `415`, rusak `400` (pola auth existing).

### PATCH /api/admin/users/:username/role — hanya SUPER_ADMIN

- Body tepat `{"role": "<enum 4 peran>"}`; field ekstra/tipe salah → `400 VALIDATION_ERROR`.
- Username tidak ditemukan → `404` standar.
- Menurunkan/mengubah peran satu-satunya `SUPER_ADMIN` aktif → `409 LAST_SUPER_ADMIN`, pesan `Minimal satu Super Admin aktif harus tersisa.`, tanpa perubahan/log.
- Nilai sama dengan peran sekarang → `200` dengan ringkasan user, tanpa event (no-op).
- Sukses → `200 {"user": AdminUserSummary}`; transaksi menulis `users.role`, `updated_at`, dan event `USER_ROLE_UPDATE` (`entity_type USER`, `entity_id` = id user, `changes {"role":{"before","after"}}`). Perubahan berlaku pada request berikutnya lewat `resolveSession` existing.

### GET /api/admin/audit — hanya SUPER_ADMIN

- Query opsional `entityType` (`ASSET`|`USER`) dan `entityId` (string); nilai `entityType` di luar enum → `400`. `entityId` tanpa `entityType` → `400`.
- `200 {"events":[...]}` terurut `created_at DESC, id DESC` (terbaru dulu, deterministik saat timestamp sama). Field event: `id`, `action`, `actor:{username,role}`, `entityType`, `entityId`, `changes` (objek hasil parse), `createdAt`. Tidak mengekspos `actor_user_id`, email, password, token.
- Tanpa filter mengembalikan semua event; empty state `{"events":[]}` sah.
- Tidak ada route POST/PUT/PATCH/DELETE pada audit; method tak terdaftar jatuh `404` standar.

## 5. UI (Vue, `apps/web-ele`)

Halaman admin existing ditambah, tanpa redesign:

1. Kontrol ubah peran per baris akun (select 4 peran + tombol simpan); disabled saat loading; sukses memperbarui baris; error `400/403/404/409/500` ditampilkan dengan pesan server via live region; `401` redirect login (pola existing).
2. Bagian **Audit log** read-only: tabel waktu, pelaku, aksi, entitas, perubahan before→after; filter sederhana entityType/entityId opsional; loading/error/retry/empty mengikuti pola daftar akun. Tidak ada tombol ubah/hapus log di mana pun.
3. Tidak menyimpan data audit/peran di localStorage/URL; render teks biasa (tanpa innerHTML).

## 6. Acceptance criteria terukur

1. Test integrasi membuktikan event `ASSET_UPDATE` (status & lokasi, termasuk `null`) dan `USER_ROLE_UPDATE` memuat pelaku, waktu, before/after; kegagalan audit membatalkan mutasi (rollback terbukti, hitungan event tidak bertambah).
2. `UPDATE`, `DELETE`, dan `INSERT OR REPLACE` pada `audit_events` ditolak trigger; tidak ada route/UI ubah-hapus log; probe HTTP method tak terdaftar → `404`.
3. Perubahan peran oleh Super Admin via API menghasilkan event yang terbaca di `GET /api/admin/audit`; role non-admin `403`, anonim `401`, tanpa side effect.
4. Last-super-admin guard `409`; no-op tanpa event; klaim role di body/header tidak menaikkan akses (regresi US-02 tetap lulus).
5. `pnpm test`, `pnpm run test:frontend`, `pnpm run lint`, `pnpm build` lulus; test foundation disesuaikan untuk 2 migrasi.
6. Security review + QA independen memetakan tiga AC issue #15 ke bukti aktual; tanpa high/critical terbuka.

## 7. Batas operasional

Reset development (`db:reset`) tetap menghapus seluruh file DB termasuk audit — itu operasi developer di luar aplikasi, bukan fitur aplikasi, dan didokumentasikan apa adanya. Proteksi append-only berlaku pada lapisan aplikasi/SQL, bukan terhadap akses file langsung. Sesi tetap in-memory satu proses.