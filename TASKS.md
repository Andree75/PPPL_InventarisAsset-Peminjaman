# TASKS — US-01 Login & penyimpanan kata sandi hash

Acuan produk bersama adalah [`prd.md`](prd.md). Kontrak di `SPEC.md` dan `docs/contracts/openapi.yaml` merupakan turunan PRD dan dikunci tech-lead. Implementer tidak mengubah kontrak/ADR/task milik peran lain. Semua pekerjaan berada di branch `feat/us-01-login` pada `C:\Users\Dimas\Documents\CampusAsset`.

| ID | Role | Task | Inputs | Outputs | Allowed files | Depends on | Acceptance criteria |
|---|---|---|---|---|---|---|---|
| T-101 | Backend dev | Implementasikan login scrypt, cookie sesi in-memory, session/logout, pengamanan request/rate-limit, dan test. | SPEC §§1–3,5–6; OpenAPI; kode US-00 | Route/middleware/service auth + test; config bila dibutuhkan | `backend/**`; `package.json`/lockfile hanya bila benar-benar perlu dependency | Kontrak | Seluruh API dan negative test §5 lulus; existing 12 test tidak rusak; `npm test`/lint lulus; tidak menyentuh frontend/docs/root infra. |
| T-102 | Frontend dev | Buat UI login/dashboard native dan tautan dari homepage sesuai API, tanpa build step. | SPEC §§2–5; OpenAPI | HTML/CSS/JS login/dashboard | `frontend/**` | Kontrak; koordinasi response API | Form aksesibel/responsif, error aman, redirect/dashboard/logout bekerja; tidak ada credential/token di storage/URL/CDN; tidak menyentuh backend/package/root docs. |
| T-103 | Devops engineer | Perbarui README dan contoh konfigurasi dengan instalasi/runbook Docker serta login dummy yang akurat. | SPEC §§4–6; package/Docker aktual; UI/API kontrak | README Docker lengkap dan env note bila perlu | `README.md`, `.env.example`, `.dockerignore`; Docker/Compose hanya jika ada kebutuhan konkret dan laporkan dahulu | Kontrak | Instalasi Windows/WSL2/macOS/Linux, build/up/down/reset/test/troubleshooting terdokumentasi; akun dan perintah aktual; session/rate-limit in-memory dijelaskan; compose config valid. |
| T-104 | Security reviewer | Review desain/implementasi auth dan uji ancaman secara independen; bukan memperbaiki kode. | SPEC §§2–6; hasil T-101–T-103 | Laporan keamanan dengan severity/repro | `docs/security/US-01.md` | T-101, T-102, T-103 | Hash, cookie, session fixation/tamper/expiry, enumeration, injection, CSRF/origin, rate-limit, log/storage diperiksa; high/critical dieskalasikan; re-review setelah fix. |
| T-105 | QA engineer | Verifikasi semua AC dan alur browser/API aktual serta catat bukti; bukan memperbaiki kode. | SPEC §5; hasil T-101–T-104 | Laporan QA aktual | `docs/qa/US-01.md` | T-101–T-104 | 9 AC diberi PASS/FAIL, command/output dan HTTP/browser smoke dicatat; test/lint/Docker dites bila tersedia; defect dilaporkan untuk diperbaiki owner. |

## Peta kepemilikan dan koordinasi

- Backend hanya T-101; frontend hanya T-102; README/infra T-103; security T-104; QA T-105. Tech-lead memiliki `SPEC.md`, `TASKS.md`, `docs/contracts/**`, `docs/adr/**`.
- **Sequential gate wajib:** hanya T-101 yang aktif. T-102 mulai setelah handoff T-101 selesai; T-103 setelah T-102 selesai; T-104 setelah T-103 selesai; T-105 setelah T-104 selesai dan seluruh finding yang memblokir diperbaiki owner. Tidak ada implementasi/review/test eksekusi downstream sebelum handoff eksplisit tech-lead.
- Setiap bot mendelegasikan satu subagent fokus hanya pada giliran tugasnya (test desain/backend, aksesibilitas/frontend, Docker runbook, threat model/security, acceptance matrix/QA), menunggu dan meninjau hasil subagent tersebut, lalu bertanggung jawab atas hasil akhir. Jangan menyalakan subagent untuk tugas yang sedang HOLD.
- Gunakan perubahan minimal: tidak ada Vue/PostgreSQL, ORM, auth framework, atau fitur US-02 dalam story ini.
- Jangan `git commit`, push, merge, atau membuat PR; tech-lead meminta persetujuan pemilik pada saat setiap operasi tersebut akan dilakukan.
- Laporkan file yang diubah, test aktual, dan blocker melalui `orca orchestration send --to bot:Tech lead --type handoff`.
