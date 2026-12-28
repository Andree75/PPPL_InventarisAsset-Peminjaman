# SPEC — US-09 Setujui / tolak pengajuan hanya oleh penanggung jawab aset

Acuan: [`prd.md`](prd.md) FR-05/UC-02, issue #21, backlog US-09 (5 poin,
Sprint 3). Kontrak A–E dikunci pengguna 28 Des 2026. Story ini backend
saja (T-901); UI antrean persetujuan adalah T-902 terpisah. Definisi
bentrok US-07/US-08 dan state machine aset US-05 tidak berubah. Stack
tetap Node 24 + Express 5 + `node:sqlite`. Pola kerja mengikuti pola
Sprint yang terkunci (`Pola-Kerja-Sprint-Terkunci.md`).

## 1. Scope

IN: migrasi `007_audit_loan_decision.sql` (aksi `LOAN_APPROVE` dan
`LOAN_REJECT`); `POST /api/loans/:loanId/decision` (persetujuan dan
penolakan oleh penanggung jawab aset); `GET /api/loans/pending` (antrean
pengajuan `MENUNGGU` milik penanggung jawab yang login); test; OpenAPI
v0.10.0.

OUT: UI antrean persetujuan (T-902); serah terima/pengembalian US-10;
pembatalan pengajuan; perubahan definisi bentrok US-07/US-08; docs,
security review, dan QA penutup (T-903–T-905).

## 2. Keputusan terkunci

### A — Hanya penanggung jawab aset yang memutuskan

Yang boleh memutuskan adalah akun berperan `SUPERVISOR_SARPRAS` atau
`STAFF_LAPANGAN` yang menjadi `assets.responsible_user_id` untuk seluruh
aset pada pengajuan. Bukan penanggung jawab, termasuk `SUPER_ADMIN` dan
`UNIT_PEMINJAM`, ditolak `403`; anonim `401`. Pengajuan yang tidak
ditemukan dijawab `404 NOT_FOUND`; pengajuan yang ada tetapi asetnya
tanggung jawab petugas lain dijawab `403`, sesuai bunyi keputusan A,
sehingga keberadaan pengajuan hanya terungkap ke peran petugas.

### B — Persetujuan mengubah pengajuan dan aset sekaligus

Persetujuan mengubah pengajuan `MENUNGGU` menjadi `DISETUJUI` dan aset
`TERSEDIA` menjadi `DIPINJAM` dalam satu transaksi eksklusif, sesuai
AC1, walaupun serah terima fisik baru dicatat di US-10. `approver_user_id`
dan waktu keputusan tercatat. Bila aset tidak lagi `TERSEDIA` saat
keputusan diambil, persetujuan ditolak `409 CONFLICT` menyebut nomor
aset dan statusnya, tanpa mengubah apa pun; penolakan tetap bisa
dilakukan karena tidak membutuhkan ketersediaan aset.

### C — Penolakan wajib beralasan

Penolakan tanpa alasan, atau alasan kosong sesudah trim, ditolak `400`
menyebut field Alasan penolakan, dan tidak bisa disimpan (AC2). Alasan
maks 256 karakter, tersimpan di `rejection_reason`; pengajuan menjadi
`DITOLAK`, status aset tidak berubah, dan slot waktunya bebas karena
`DITOLAK` bukan pemblokir. Alasan yang dikirim bersama persetujuan
ditolak sebagai body tidak valid, bukan disimpan diam-diam. Pengajuan
yang sudah diputuskan tidak bisa diputuskan ulang: `409 CONFLICT`.

### D — Endpoint dan antrean

- `POST /api/loans/:loanId/decision` dengan body
  `{decision: "DISETUJUI"|"DITOLAK", reason?}`; kunci di luar dua field
  itu ditolak, nilai bukan string ditolak, body JSON maks 16 KiB.
  Berhasil → `200 {"loan": LoanDecisionSummary}`, yaitu ringkasan
  pengajuan US-08 ditambah `rejectionReason`. `Cache-Control: no-store`;
  urutan pemeriksaan `401` → `403` peran → validasi → `404` → `403`
  kepemilikan → `409`; envelope error `{error:{code,message}}`.
- `GET /api/loans/pending` untuk penanggung jawab yang login: hanya
  pengajuan `MENUNGGU` yang seluruh asetnya tanggung jawab pemanggil,
  terlama dulu supaya yang paling lama menunggu diputuskan lebih dulu,
  tanpa paginasi. Setiap baris memuat peminjam (username dan nama
  tampil), unit, aset (id, nomor, nama), tujuan, dan rentang, yaitu
  yang dibutuhkan UI antrean T-902; email dan kredensial tidak pernah
  disertakan.
- Pengajuan lama multi-aset diputuskan sebagai satu kesatuan: pemanggil
  harus penanggung jawab seluruh asetnya, persetujuan memindahkan
  seluruh asetnya ke `DIPINJAM`, dan antrean menampilkan satu baris per
  item aset. Pengajuan US-08 selalu satu aset.

### E — Audit migrasi 007

Persetujuan menulis event `LOAN_APPROVE` dan penolakan `LOAN_REJECT`,
entity `LOAN`, mengikuti pola US-04–US-08. Constraint aksi audit
diperluas lewat migrasi `007_audit_loan_decision.sql` (rebuild tabel,
tiga trigger append-only dibuat ulang). Perubahan status pengajuan,
status aset, dan event audit atomik dalam transaksi eksklusif yang sama;
kegagalan audit membatalkan keputusan dan dijawab `500` generik.

## 3. Acceptance criteria terukur

1. AC1: penanggung jawab menyetujui pengajuan aset `TERSEDIA` tanpa
   bentrok → `200`, pengajuan `DISETUJUI`, aset `DIPINJAM`,
   `approver_user_id` dan waktu tercatat, event `LOAN_APPROVE` tercatat.
2. AC2: penolakan tanpa alasan → `400` menyebut Alasan penolakan dan
   tidak tersimpan; dengan alasan → `DITOLAK`, alasan tersimpan, status
   aset tidak berubah, slot yang sama bisa diajukan ulang.
3. AC3: petugas lain, supervisor lain, `SUPER_ADMIN`, dan peminjam
   ditolak `403`; anonim `401`; tidak ada perubahan dan tidak ada event
   audit dari penolakan akses itu.
4. Keputusan ulang → `409`; pengajuan tidak ada → `404`; aset tidak
   `TERSEDIA` saat persetujuan → `409` tanpa perubahan; antrean hanya
   memuat pengajuan `MENUNGGU` aset tanggung jawab pemanggil, terlama
   dulu, dan pengajuan yang sudah diputuskan keluar dari antrean.
5. Gate: `pnpm test`, `pnpm run test:frontend`, lint, build lulus lewat
   quality gate Actions; security review + QA memetakan tiga AC issue
   #21 ke bukti aktual, tanpa high/critical terbuka.
