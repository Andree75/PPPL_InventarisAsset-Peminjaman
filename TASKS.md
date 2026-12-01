# TASKS — US-03 Audit log append-only

Acuan: [`prd.md`](prd.md), issue #15. Kontrak di `SPEC.md` dan `docs/contracts/openapi.yaml` dikunci tech-lead. Branch `feat/15-audit-log` pada `C:\Users\Dimas\Documents\CampusAsset`, berbasis `origin/main` `a4b29f1`. Scope owner: fondasi audit + perubahan peran; #13/#18 tidak diambil alih.

| ID | Role | Task | Allowed files | Depends on | Acceptance |
|---|---|---|---|---|---|
| T-301 | Backend dev | Migrasi 002 + 3 trigger; service audit atomik; PATCH role + GET audit sesuai SPEC §§2–4; test AC1–4 termasuk OR REPLACE, rollback, null, no-op, last-admin, matrix role; sesuaikan test foundation (2 migrasi). | `backend/**` | Kontrak di-commit | SPEC AC1–5 sisi server; `pnpm test` + lint lulus; tidak menyentuh frontend/docs/infra; tanpa route ubah/hapus log; tanpa endpoint mutasi aset. |
| T-302 | Frontend dev | Kontrol ubah peran + bagian audit read-only di view admin Vue sesuai SPEC §5; test kontrak klien. | `apps/web-ele/**` | T-301 disetujui tech-lead | SPEC AC2 (UI) + alur §5; `pnpm run test:frontend`, build, lint lulus; tanpa tombol ubah/hapus log; tanpa penyimpanan data di storage/URL. |
| T-303 | Devops engineer | Sinkronkan README + `docs/architecture.md` (rute baru, skema audit, batas reset); smoke Docker aktual dengan data sintetis terisolasi. | `README.md`, `docs/architecture.md` | T-302 disetujui | Perintah/hasil akurat; volume developer tidak dihapus; klaim sesuai fitur aktual. |
| T-304 | Security reviewer | Review independen: trigger append-only (termasuk OR REPLACE), atomicity, otorisasi route baru, kebocoran data, last-admin, UI tanpa kontrol ubah/hapus log. | `docs/security/US-03.md` | T-303 disetujui | Temuan ber-severity + repro; high/critical dieskalasikan. |
| T-305 | QA engineer | Verifikasi tiga AC issue #15 dengan bukti HTTP/UI/test aktual; acceptance matrix. | `docs/qa/US-03.md` | T-304 disetujui, blocker fixed | PASS/FAIL per AC dengan bukti; defect dikembalikan ke tech-lead. |

## Koordinasi

- **Sequential:** satu task aktif; task berikutnya hanya setelah handoff + review + gate eksplisit tech-lead. Commit berkala per milestone oleh tech-lead setelah gate lulus.
- Setiap bot mendelegasikan satu subagent fokus pada gilirannya, meninjau hasilnya, dan bertanggung jawab atas hasil akhir; tidak menyalakan subagent untuk task HOLD.
- Implementer tidak mengubah SPEC/TASKS/OpenAPI/docs peran lain; deviasi kontrak dihentikan dan ditanyakan.
- Jangan commit/push/PR/merge sendiri; tech-lead yang melakukan commit milestone.
- Laporan via `orca orchestration send --to bot:Tech lead --type handoff`: file berubah, test aktual, deviasi, blocker.