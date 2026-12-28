# TASKS — US-08 Ajukan peminjaman; bentrok ditolak otomatis

Acuan: [`prd.md`](prd.md) FR-04/UC-03, issue #20. Kontrak di `SPEC.md` +
`docs/contracts/openapi.yaml` (v0.9.0) dikunci pengguna 28 Des 2026:
keputusan A–D sesuai usulan, UI di E ditunda. Branch
`feat/20-loan-request` dari `origin/main` HEAD `8ccff09` (terverifikasi
28 Des 2026; tidak ada PR terbuka). Pemilik menurut Pembagian Tugas:
Andree75 (backend). US-09/US-10 tidak diambil alih; stub decision tidak
disentuh.

| ID | Role | Task | Allowed files | Depends on | Acceptance |
|---|---|---|---|---|---|
| T-801 | Backend dev | Migrasi 006 + `LOAN_CREATE`/`LOAN` di `audit.js` (transaksi eksklusif `BEGIN IMMEDIATE`); `POST /api/loans` + `GET /api/loans/mine` sesuai SPEC §§2–3; test matriks bentrok, validasi/peran, mine, dan paralel AC3; OpenAPI v0.9.0. | `backend/**`, `docs/contracts/openapi.yaml`, `SPEC.md`, `TASKS.md` | Kontrak dikunci | SPEC AC1–5 sisi server; gate hijau; tanpa UI; tanpa endpoint persetujuan. |
| T-802 | Frontend dev | UI ajukan di halaman ketersediaan + daftar pengajuan saya; validator audit frontend mengenal `LOAN_CREATE`. **Ditunda** atas keputusan pengguna 28 Des 2026, dijadwalkan ulang terpisah. | `apps/web-ele/**` | T-801 disetujui, keputusan UI baru | Form teruji; tombol selalu aktif dengan pesan penyebut field; tanpa innerHTML; tanpa penyimpanan di storage/URL. |
| T-803 | Devops engineer | Sinkronkan README + `docs/architecture.md`; smoke Docker: ajukan aset bebas → `MENUNGGU`, ajukan lagi rentang beririsan → ditolak, rentang bersentuhan → diterima. | `README.md`, `docs/architecture.md` | T-801 disetujui | Klaim sesuai fitur aktual; smoke belum jalan ditulis menunggu. |
| T-804 | Security reviewer | Review: otorisasi pengajuan, kebocoran identitas pengaju lain di pesan `409` dan daftar mine, validasi waktu, rate limit endpoint tulis baru (bandingkan residual SEC-41/43/46), integritas transaksi eksklusif, migrasi 006. | `docs/security/US-08.md` | T-803 disetujui | Temuan ber-severity + repro; high/critical dieskalasikan. |
| T-805 | QA engineer | Verifikasi tiga AC issue #20 dengan bukti HTTP/test aktual, perhatian khusus bukti paralel AC3 dan batas sentuh. | `docs/qa/US-08.md` | T-804 disetujui, blocker fixed | PASS/FAIL per AC dengan bukti; defect dikembalikan ke pengguna. |

## Koordinasi

- **Sequential:** satu task aktif; task berikutnya hanya setelah handoff + review + gate eksplisit pengguna. Commit berkala per milestone oleh pengguna setelah gate lulus.
- Implementer tidak mengubah SPEC/TASKS/OpenAPI/docs peran lain; deviasi kontrak dihentikan dan ditanyakan.
- Commit/push/PR dilakukan pelaksana atas perintah eksplisit pengguna (persetujuan 28 Des 2026); merge hanya oleh pengguna (Andree75).
- Status papan Project dipindah manual oleh pengguna; US-09 tidak dimulai sebelum US-08 selesai karena persetujuan butuh pengajuan yang ada.
