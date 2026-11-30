# TASKS — US-00

Kontrak dan batas file dikunci oleh tech-lead. Implementer tidak mengubah SPEC.md, `docs/contracts/openapi.yaml`, ADR, atau bagian task milik peran lain tanpa keputusan tech-lead.

| ID | Role | Task (satu kalimat) | Inputs (file/dokumen) | Outputs (file yang dihasilkan) | Allowed files (batas sentuh) | Depends on (ID task) | Acceptance criteria (terukur) |
|---|---|---|---|---|---|---|---|
| T-001 | backend-dev | Bangun server Express, migrasi SQLite, seed/reset sintetis idempoten, dan test fondasi. | SPEC.md §§2–6, 8, 10–11; docs/contracts/openapi.yaml | Server/backend, migrasi, seed, test, package scripts/lockfile, ESLint config | `backend/**`, `package.json`, `package-lock.json`, `eslint.config.js` | — | `npm test` dan `npm run lint` lulus; health/home route siap; seed/reset memenuhi seluruh butir data dan pengamanan SPEC §8; tidak menyentuh frontend atau file Docker/README. |
| T-002 | frontend-dev | Buat halaman utama statis placeholder CampusAsset yang dapat disajikan backend. | SPEC.md §3 dan §8 | Halaman HTML dan CSS statis | `frontend/**` | — | `/` memiliki `lang=id`, satu `h1` CampusAsset, status aplikasi berjalan, label simulasi pendidikan, `main`, viewport responsif, dan tanpa dependency/CDN/JavaScript. |
| T-003 | devops-engineer | Sediakan container development dan dokumentasi runbook untuk fondasi yang sudah diimplementasikan. | SPEC.md §§3, 6, 8, 10–11; hasil T-001/T-002 | Dockerfile, Compose, env/template ignore, README runbook | `Dockerfile`, `docker-compose.yml`, `.env.example`, `.dockerignore`, `.gitignore`, `README.md` | T-001, T-002 | `docker compose config` valid; Compose menyalakan app di port 3000 dengan volume data, migrasi+seed, user non-root; README sesuai perintah aktual dan clone URL benar; tidak mengubah kode aplikasi. |
| T-004 | qa-engineer | Verifikasi seluruh AC US-00 secara independen dan catat hasil aktual. | SPEC.md §8; hasil T-001–T-003 | Laporan QA dengan perintah, hasil, dan temuan | `docs/qa/US-00.md` | T-001, T-002, T-003 | Semua sembilan butir SPEC §8 diberi PASS/FAIL dengan bukti perintah; kegagalan direproduksi, bukan diperbaiki oleh QA. |

## Peta kepemilikan file

- Backend hanya T-001; frontend hanya T-002; infra/runbook hanya T-003; laporan pengujian hanya T-004.
- `SPEC.md`, `TASKS.md`, `docs/contracts/**`, dan `docs/adr/**` dimiliki tech-lead.
- Tidak ada `git commit`, branch, push, merge, atau PR tanpa persetujuan eksplisit pemilik pada saat operasi itu akan dilakukan.
