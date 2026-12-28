# SPEC — US-08 Ajukan peminjaman; bentrok ditolak otomatis

Acuan: [`prd.md`](prd.md) FR-04/UC-03, issue #20, backlog US-08 (8 poin,
Sprint 3). Kontrak dikunci pengguna 28 Des 2026: keputusan A–D sesuai
usulan, UI pada keputusan E **ditunda** atas keputusan pengguna, jadi
story ini backend saja. Definisi bentrok memakai kunci US-07 keputusan A
dan state machine aset US-05. Stack tetap Node 24 + Express 5 +
`node:sqlite`. Pola kerja mengikuti pola Sprint yang terkunci
(`Pola-Kerja-Sprint-Terkunci.md`).

## 1. Scope

IN: migrasi `006_audit_loan_create.sql` (aksi `LOAN_CREATE`, entity
`LOAN`); `POST /api/loans` (satu pengajuan satu aset, penolakan otomatis
bila bentrok, jaminan tepat satu berhasil pada permintaan paralel);
`GET /api/loans/mine` (pengajuan milik sendiri); test; OpenAPI v0.9.0;
docs; security review; QA.

OUT: UI pengajuan (ditunda atas keputusan pengguna 28 Des 2026);
persetujuan/penolakan US-09 (stub decision tidak disentuh); serah
terima/pengembalian US-10; pembatalan pengajuan oleh peminjam (belum ada
story-nya, status `DIBATALKAN` tidak ditulis di sini); peminjaman
ruangan US-13; perubahan status aset (pengajuan tidak mengubah status
aset).

## 2. Keputusan terkunci

### A — Satu pengajuan, satu aset

Body memuat satu `assetId`. Skema mendukung banyak aset per peminjaman
lewat `loan_items`, tetapi AC issue #20 berbicara tunggal dan persetujuan
US-09 per penanggung jawab aset menjadi rumit bila satu pengajuan memuat
aset dari beberapa penanggung jawab. `loan_items` tetap ditulis satu
baris, jadi multi-aset kelak tidak butuh migrasi.

### B — Siapa mengajukan, field apa

- Hanya `UNIT_PEMINJAM` yang boleh mengajukan dan melihat daftar milik
  sendiri; peran lain `403`, anonim `401`. `requester_user_id` diambil
  dari sesi server dan `unit_id` dari data akun pengguna di server
  (`users.unit_id`, terverifikasi ada di migrasi 001 dan terisi untuk
  akun peminjam seed), tidak pernah dari body. Akun peminjam yang belum
  terikat unit ditolak `409 CONFLICT` karena `loans.unit_id` NOT NULL.
- Field wajib: `assetId`, `purpose` (tidak boleh kosong, maks 256
  karakter), `startAt`, `endAt` ISO 8601 date-time dengan zona eksplisit
  (`Z` atau offset `±HH:MM`), dinormalisasi ke UTC, mengikuti aturan
  US-07. Field yang hilang/kosong dijawab `400` dengan pesan menyebut
  semua field yang kurang, pola US-04.
- Berbeda dari pencarian US-07: rentang lampau **ditolak** (`startAt`
  sebelum waktu server → `400` menyebut field), karena pengajuan adalah
  komitmen ke depan. `endAt <= startAt` → `400` menyebut field.
- Tanpa batas durasi maksimum (tidak dituntut PRD/issue). Body JSON
  maks 16 KiB, kunci di luar empat field wajib ditolak.

### C — Definisi bentrok memakai kunci US-07

Pengajuan diterima bila dan hanya bila aset berstatus `TERSEDIA` dan
tidak ada peminjaman pemblokir (`MENUNGGU`, `DISETUJUI`, `DISERAHKAN`)
yang memuat aset itu dengan irisan setengah-terbuka
`loan.start_at < endAt AND startAt < loan.end_at`. Persis definisi
keputusan A US-07, supaya hasil pencarian dan hasil pengajuan tidak
pernah bertentangan. Rentang bersentuhan di ujung tidak bentrok.
Peminjaman `DITOLAK`/`DIBATALKAN`/`DIKEMBALIKAN` tidak menghalangi.
Aset tidak ditemukan → `404 NOT_FOUND`. Aset ada tetapi tidak `TERSEDIA`
atau bentrok jadwal → `409 CONFLICT` dengan pesan menyebut nomor aset
dan rentang yang diminta, tanpa membocorkan identitas pengaju lain.

### D — Konkurensi AC3: cek dan tulis dalam satu transaksi eksklusif

Cek bentrok, insert `loans` + `loan_items`, dan append audit berjalan
dalam satu transaksi tulis eksklusif (`BEGIN IMMEDIATE` lewat
`withAudit(work, { exclusive: true })` di `audit.js`, driver
`node:sqlite` sinkron) sehingga permintaan paralel kedua membaca keadaan
sesudah permintaan pertama ter-commit dan ditolak `409`. Test membuktikan
AC3 secara aktual: dua pengajuan paralel identik menghasilkan tepat satu
`201`, satu `409`, dan tepat satu baris pemblokir di DB.

### E — Endpoint, respons, audit (tanpa UI)

- `POST /api/loans` → `201 {"loan":{id, assetId, purpose, startAt,
  endAt, status:"MENUNGGU", createdAt}}`. Id dibuat server (UUID, pola
  aset). `Cache-Control: no-store`; urutan pemeriksaan `401` → `403` →
  validasi → `404`/`409`; envelope error `{error:{code,message}}`.
- `GET /api/loans/mine` untuk peminjam melihat pengajuannya sendiri
  (terbaru dulu), tanpa data pengaju lain. Peminjaman lama multi-aset
  muncul satu baris per item aset; pengajuan US-08 selalu satu aset.
- Audit: pengajuan menulis event `LOAN_CREATE` entity `LOAN` mengikuti
  pola US-04–US-06. Constraint aksi/entity audit diperluas lewat migrasi
  `006_audit_loan_create.sql` (rebuild tabel, tiga trigger append-only
  dibuat ulang), disebut eksplisit di PR.
- UI ditunda atas keputusan pengguna; tidak ada halaman/tombol baru di
  story ini. Validator audit di frontend perlu mengenal `LOAN_CREATE`
  sebelum halaman audit menampilkan event ini (follow-up T-802).

## 3. Acceptance criteria terukur

1. AC1: aset `TERSEDIA` tanpa bentrok → `201`, status awal `MENUNGGU`,
   status aset tidak berubah, muncul di `GET /api/loans/mine` pengaju
   dan tidak di milik orang lain, event `LOAN_CREATE` tercatat.
2. AC2: aset dengan peminjaman `MENUNGGU`/`DISETUJUI`/`DISERAHKAN`
   beririsan (termasuk irisan sebagian) → `409`; peminjaman
   `DITOLAK`/`DIBATALKAN`/`DIKEMBALIKAN` tidak menghalangi; rentang
   bersentuhan di ujung diterima; offset `+07:00` setara bentuk `Z`-nya.
3. AC3: dua pengajuan paralel identik → tepat satu `201`, satu `409`,
   satu baris pemblokir di DB, satu event audit.
4. Validasi dan peran: anonim `401`; bukan `UNIT_PEMINJAM` `403`;
   field hilang/tujuan kosong/rentang lampau/`endAt <= startAt` → `400`
   menyebut field; aset tidak ada `404`; aset tidak `TERSEDIA` `409`;
   akun tanpa unit `409`.
5. Gate: `pnpm test`, `pnpm run test:frontend`, lint, build lulus;
   security review + QA memetakan tiga AC issue #20 ke bukti aktual,
   tanpa high/critical terbuka.
