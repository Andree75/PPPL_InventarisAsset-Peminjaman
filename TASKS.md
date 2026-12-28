# TASKS — US-09 Setujui / tolak pengajuan hanya oleh penanggung jawab aset

Acuan: [`prd.md`](prd.md) FR-05/UC-02, issue #21. Kontrak di `SPEC.md` +
`docs/contracts/openapi.yaml` (v0.10.0) dikunci pengguna 28 Des 2026:
keputusan A–E sesuai usulan. Branch `feat/21-loan-decision` dari
`origin/main` HEAD `96891a8` (terverifikasi 28 Des 2026). Pemilik menurut
Pembagian Tugas: Andree75 (backend). US-10 tidak diambil alih.

| ID | Role | Task | Allowed files | Depends on | Acceptance |
|---|---|---|---|---|---|
| T-901 | Backend dev | Migrasi 007 + `LOAN_APPROVE`/`LOAN_REJECT` di `audit.js` (transaksi eksklusif); `POST /api/loans/:loanId/decision` + `GET /api/loans/pending` sesuai SPEC §§2–3; test AC1–AC3, keputusan ulang, antrean, aset tidak tersedia; OpenAPI v0.10.0. | `backend/**`, `docs/contracts/openapi.yaml`, `SPEC.md`, `TASKS.md` | Kontrak dikunci | SPEC AC1–5 sisi server; gate hijau; tanpa UI. |
| T-902 | Frontend dev | UI antrean persetujuan untuk Supervisor/Staf: daftar pengajuan menunggu aset tanggung jawabnya, setujui, tolak dengan alasan wajib, pesan server apa adanya; hasil keputusan terlihat peminjam di daftar pengajuan saya. | `apps/web-ele/**` | T-901 disetujui | Form teruji; tombol selalu aktif dengan pesan penyebut field; tanpa innerHTML; tanpa penyimpanan di storage/URL. |
| T-903 | Devops engineer | Sinkronkan README + `docs/architecture.md`; smoke Docker: ajukan, setujui sampai aset `DIPINJAM`, tolak beralasan, bukan penanggung jawab ditolak. | `README.md`, `docs/architecture.md` | T-902 disetujui | Klaim sesuai fitur aktual; smoke belum jalan ditulis menunggu. |
| T-904 | Security reviewer | Review: otorisasi kepemilikan aset, kebocoran antrean dan pesan 403/404, validasi alasan, rate limit endpoint keputusan, integritas transaksi, migrasi 007. | `docs/security/US-09.md` | T-903 disetujui | Temuan ber-severity + repro; high/critical dieskalasikan. |
| T-905 | QA engineer | Verifikasi tiga AC issue #21 dengan bukti HTTP/test aktual, perhatian khusus AC3 bukan penanggung jawab dan AC2 alasan wajib. | `docs/qa/US-09.md` | T-904 disetujui, blocker fixed | PASS/FAIL per AC dengan bukti; defect dikembalikan ke pengguna. |

## Koordinasi

- **Sequential:** satu task aktif; task berikutnya hanya setelah handoff + review + gate eksplisit pengguna. Commit berkala per milestone oleh pengguna setelah gate lulus.
- Implementer tidak mengubah SPEC/TASKS/OpenAPI/docs peran lain; deviasi kontrak dihentikan dan ditanyakan.
- Commit/push/PR dilakukan pelaksana atas perintah eksplisit pengguna (persetujuan 28 Des 2026); merge hanya oleh pengguna (Andree75).
- Status papan Project dipindah manual oleh pengguna; US-10 tidak dimulai sebelum US-09 selesai karena serah terima butuh pengajuan yang disetujui.
