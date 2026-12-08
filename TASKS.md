# TASKS — US-04 Pendaftaran aset baru dengan nomor unik

Acuan: [`prd.md`](prd.md) FR-01/UC-01, issue #17. Kontrak di
`SPEC.md` + `docs/contracts/openapi.yaml` (v0.5.0) dikunci pengguna
8 Des 2026. Branch `feat/17-asset-registration` dari `origin/main` HEAD
`884ac76` (terverifikasi 8 Des 2026; PR #36, rework dashboard/admin,
masih terbuka — rebase bila main bergerak). Scope owner: pendaftaran aset
+ nomor unik + audit create; #13/#18/#07–#10 tidak diambil alih.

Pelaksana T-401 + T-402: Andree75 (pemilik US-04; pola Sprint 1: satu
orang, satu branch, satu PR). T-403/T-404/T-405 mengikuti gate yang sama
seperti US-03 (T-301 s.d. T-305).

| ID | Role | Task | Allowed files | Depends on | Acceptance |
|---|---|---|---|---|---|
| T-401 | Backend dev | Migrasi 003 + `ASSET_CREATE` di `audit.js`; `POST /api/assets` + 3 endpoint referensi sesuai SPEC §§2–4; test AC1–4 termasuk rollback audit, nomor unik berurutan + UNIQUE, matriks peran, trigger selamat dari rebuild; sesuaikan test foundation (3 migrasi) + OpenAPI v0.5.0. | `backend/**`, `docs/contracts/openapi.yaml` | Kontrak di-commit | SPEC AC1–5 sisi server; `pnpm test` + lint lulus; tidak menyentuh frontend/docs/infra lain; tanpa route ubah/hapus log; tanpa endpoint mutasi aset lain. |
| T-402 | Frontend dev | Halaman `/assets.html` + form registrasi + tautan dashboard sesuai SPEC §5; test kontrak klien. | `apps/web-ele/**` | T-401 disetujui pengguna | SPEC §5 + alur form; `pnpm run test:frontend`, build, lint lulus; tanpa penyimpanan data di storage/URL; tanpa innerHTML. |
| T-403 | Devops engineer | Sinkronkan README + `docs/architecture.md` (route baru, `ASSET_CREATE`, format nomor, 3 migrasi); smoke Docker aktual dengan data sintetis terisolasi. | `README.md`, `docs/architecture.md` | T-402 disetujui | Perintah/hasil akurat; volume developer tidak dihapus; klaim sesuai fitur aktual. |
| T-404 | Security reviewer | Review independen: migrasi 003 (trigger append-only selamat + data audit utuh), atomicity create+audit, race nomor unik, otorisasi route baru + referensi, kebocoran data, UI tanpa kontrol ubah/hapus log. | `docs/security/US-04.md` | T-403 disetujui | Temuan ber-severity + repro; high/critical dieskalasikan. |
| T-405 | QA engineer | Verifikasi tiga AC issue #17 dengan bukti HTTP/UI/test aktual; acceptance matrix. | `docs/qa/US-04.md` | T-404 disetujui, blocker fixed | PASS/FAIL per AC dengan bukti; defect dikembalikan ke pengguna. |

## Koordinasi

- **Sequential:** satu task aktif; task berikutnya hanya setelah handoff + review + gate eksplisit pengguna. Commit berkala per milestone oleh pengguna setelah gate lulus.
- Implementer tidak mengubah SPEC/TASKS/OpenAPI/docs peran lain; deviasi kontrak dihentikan dan ditanyakan.
- Commit/push/PR dilakukan pelaksana atas perintah eksplisit pengguna (persetujuan 8 Des 2026); merge hanya oleh pengguna (Andree75).
- Perhatian: PR #36 (rework dashboard/admin Vben) menyentuh file yang sama dengan T-402 — rebase dan selesaikan konflik sebelum PR, jangan menimpa pekerjaan PR #36.
