# Arsitektur CampusAsset

Dokumen teknis untuk pengembang dan reviewer. Panduan pengguna ada di [`../README.md`](../README.md).

## 1. Stack aktual

| Lapisan | Teknologi | Catatan |
|---|---|---|
| Runtime | Node.js **24.2+** | Wajib: `node:sqlite` dan `import.meta.main` untuk skrip seed/reset |
| HTTP | Express **5** | Satu-satunya dependency runtime |
| Database | SQLite via `node:sqlite` | File tunggal, migrasi SQL eksplisit di `backend/src/db/migrate.js`; `001_init.sql` + `002_audit_events.sql` + `003_audit_asset_create.sql` + `004_audit_asset_transition.sql` + `005_audit_room_actions.sql` + `006_audit_loan_create.sql` |
| Audit | Tabel `audit_events` append-only | Service `backend/src/audit.js`; aksi `ASSET_UPDATE`, `ASSET_CREATE`, `ASSET_STATUS_CHANGE`, `ASSET_LOCATION_CHANGE`, `USER_ROLE_UPDATE`, `ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DEACTIVATE`, `ROOM_REACTIVATE`, `LOAN_CREATE` untuk entitas `ASSET`, `USER`, `ROOM`, dan `LOAN`; tiga trigger menolak UPDATE, DELETE, dan INSERT ulang id yang sama |
| Frontend | Vue 3 + Vben Admin 5.5.9 + Vite | Multi-page di `apps/web-ele/`; output publik `frontend/dist/pages/`, shell admin `frontend/dist/private/` |
| Test | `node:test` + `node:assert` | `pnpm test` (backend) dan `pnpm run test:frontend` |
| Lint | ESLint | `pnpm run lint` |
| Container | Docker + Docker Compose v2 | Satu service `app`, port 3000, volume `app-data` di `/app/data` |
| Kontrak API | OpenAPI **v0.9.0** | `docs/contracts/openapi.yaml` |
| CI / quality gate | GitHub Actions | `.github/workflows/quality-gate.yml`: backend test, frontend test, lint, build; jalan pada push `main`, `pull_request`, dan `workflow_dispatch` |

Keputusan stack beserta alternatif yang ditolak ada di [`adr/ADR-001-stack.md`](adr/ADR-001-stack.md).

**Migrasi frontend Vue/Vben aktif.** Login mengikuti thumbnail referensi Figma dua panel sejauh yang dapat diakses; dashboard/admin memakai komponen Vben. Hanya fitur existing yang diaktifkan: login cookie, profil/role/unit, daftar akun read-only, logout, **pendaftaran aset** (Staf Lapangan/Supervisor Sarpras), **master ruangan** (baca/cari untuk semua peran login; tulis hanya Staf Lapangan/Supervisor Sarpras), dan **pencarian aset tersedia** pada rentang waktu (semua peran login). **Pengajuan peminjaman** tersedia lewat API saja (`POST /api/loans`, `GET /api/loans/mine`, hanya Unit Peminjam); halaman pengajuan belum ada. Sidebar berisi Dashboard, Kelola akun khusus Super Admin, serta Pendaftaran aset untuk peran pendaftar; master ruangan dan aset tersedia dibuka lewat kartu dashboard untuk semua peran login; demo, statistik, dan kontrol tanpa API tidak diaktifkan.

ADR awal US-00 mencatat fondasi monolit dan SQLite; keputusan frontend statis di ADR tersebut telah digantikan oleh migrasi Vue issue #33. PostgreSQL tetap belum dimigrasikan.

## 2. Bentuk monolitik

Aplikasi adalah **satu proses Node.js** yang melayani API dan halaman statis sekaligus:

```
backend/src/
  server.js        # entrypoint: load config, buka DB, migrasi+seed, listen
  config.js        # .env opsional, DATA_DIR/DB_PATH/PORT/NODE_ENV
  app.js           # rakit middleware: health, auth, guard RBAC + normalisasi path statis, redirect root, static, 404, error
  auth/
    routes.js      # login/session/logout, cookie, rate limit, no-store
    guard.js       # requireAuthentication / requireRole
    password.js    # scrypt + salt, timingSafeEqual
    sessionStore.js# Map in-memory, TTL 8 jam
    loginLimiter.js# 5 kegagalan / 10 menit per IP+username
  db/
    index.js       # buka koneksi, assertInsideDataDir
    migrate.js     # runner migrasi (file SQL di db/migrations/)
    seed.js        # data sintetis idempoten
    reset.js       # hapus DB development lalu migrasi+seed
  audit.js         # append-only audit + withAudit (transaksi bersama perubahan data; opsi exclusive = BEGIN IMMEDIATE untuk pengajuan peminjaman)
  transitions.js   # state machine status aset: tabel transisi, canTransition, manualTransitions (US-05)
apps/web-ele/                   # sumber Vue multi-page
  login.html, dashboard.html, admin.html, assets.html, rooms.html, available.html
  src/api/core/auth.ts           # fetch same-origin + validasi kontrak API
  src/api/core/admin.ts          # updateRole + listAudit, validasi kontrak audit
  src/api/core/assets.ts         # createAsset + updateAssetStatus/updateAssetLocation + MANUAL_TRANSITIONS (cermin tabel backend) + list referensi (unit/ruangan/pengguna), validasi kontrak aset
  src/api/core/rooms.ts          # listRooms/getRoom/createRoom/updateRoom + validasi kontrak ruangan dan peran tulis
  src/store/auth.ts              # login, sesi, logout; bukan sumber otorisasi
  src/router/                    # URL HTML existing
  src/layouts/basic.vue          # shell Vben dan sidebar sesuai role server
  src/views/                     # login, dashboard, admin (daftar akun + ubah peran + audit read-only), assets (form registrasi aset + status/lokasi), rooms (master ruangan), available (cari aset tersedia)
packages/, internal/            # fondasi Vben 5.5.9 (MIT)
scripts/build-frontend.js       # output publik/private
frontend/dist/pages/            # root statis (publik)
  index.html, login.html, dashboard.html, assets/, rooms/, available/
frontend/dist/private/          # di luar root statis
  admin.html                    # shell halaman admin, hanya lewat route ber-guard
```

`frontend/dist/private/` sengaja berada di luar `frontend/dist/pages/`, sehingga `express.static` tidak dapat menjangkaunya lewat nama pendek, alternate data stream, sufiks, atau alias filesystem lain. Shell hanya dikirim oleh route ber-guard dengan `sendFile` ke path tetap (tidak pernah diturunkan dari URL), setelah `requireRole('SUPER_ADMIN')` untuk GET/HEAD. JavaScript/CSS aplikasi publik tidak memuat data; datanya baru diambil `/api/admin/users` yang juga ber-guard. Sumber `frontend/dist/private/admin.html` tetap dipertahankan untuk kontrak test legacy, tetapi output server berasal dari build Vue.

Tidak ada API gateway, worker terpisah, cache eksternal, atau database server. Semua state proses (sesi, penghitung login) hidup di memori proses yang sama.

## 3. Rute dan status

| Rute | Metode | Akses | Hasil |
|---|---|---|---|
| `/api/health` | GET | publik | `200 {"status":"ok","database":"ok"}`; `503` bila query DB gagal |
| `/api/auth/login` | POST | publik | `200` + `Set-Cookie`, atau `400/401/413/415/429` |
| `/api/auth/session` | GET | publik | `200 {authenticated:true,user}` atau `{authenticated:false}` |
| `/api/auth/logout` | POST | publik | `200 {loggedOut:true}` |
| `/api/admin/users` | GET | `SUPER_ADMIN` | `200 {users:[...]}`; anon `401`; peran lain `403` |
| `/api/admin/users/:username/role` | PATCH | `SUPER_ADMIN` | `200 {user:{...}}`; anon `401`; non-admin `403`; username tidak ada `404`; body salah `400`; bukan JSON `415`; `409 LAST_SUPER_ADMIN` bila menurunkan Super Admin aktif terakhir; peran sama = `200` tanpa event |
| `/api/admin/audit` | GET | `SUPER_ADMIN` | `200 {events:[...]}` terbaru dulu; filter opsional `entityType=ASSET\|USER\|ROOM\|LOAN` + `entityId`; `entityType` di luar enum atau `entityId` tanpa `entityType` → `400`; method lain `404` |
| `/api/assets` | POST | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `201 {"asset":{...}}`; nomor `AST-NNN` server-generated, status awal `TERSEDIA`, event `ASSET_CREATE` atomik; anon `401`; peminjam/admin `403`; field wajib kosong, referensi tak dikenal/tidak aktif, atau `assetNumber` dari klien → `400`; bukan JSON `415` |
| `/api/assets/:id/status` | PATCH | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `200 {"asset":{...}}`; body tepat `{"toStatus"}`; hanya 5 transisi manual (lihat subbagian state machine di bawah), sisanya `409 TRANSITION_NOT_ALLOWED`; event `ASSET_STATUS_CHANGE` atomik; anon `401`; peminjam/admin `403`; `toStatus` tak dikenal → `400`; bukan JSON `415` |
| `/api/assets/:id/location` | PATCH | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `200 {"asset":{...}}`; body tepat `{"roomId"}`; hanya saat status `TERSEDIA`, bila tidak `409 TRANSITION_NOT_ALLOWED`; event `ASSET_LOCATION_CHANGE` atomik; ruangan tak dikenal/tidak aktif → `400`; anon `401`; peminjam/admin `403`; bukan JSON `415` |
| `/api/reference/units` | GET | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `200 {"units":[{id,code,name}]}` urut `code`; anon `401`; peran lain `403` |
| `/api/reference/rooms` | GET | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `200 {"rooms":[{id,code,name,location}]}` hanya aktif, urut `code`; anon `401`; peran lain `403` |
| `/api/reference/users` | GET | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `200 {"users":[{id,username,displayName,role,unitId}]}` hanya aktif, urut `username`, tanpa email/hash/token; anon `401`; peran lain `403` |
| `POST /api/rooms` | POST | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `201 {"room":{...}}`; body tepat `{name,location,capacity,responsibleUserId}`, `id` `room-<slug>` dan `code` `R-NN` server-generated, event `ROOM_CREATE` atomik; anon `401`; peminjam/admin `403`; field hilang/tidak valid, penanggung jawab tak dikenal, field tambahan termasuk `id`/`code` dari klien → `400`; bentrok kode → `409`; bukan JSON `415` |
| `PATCH /api/rooms/:id` | PATCH | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | `200 {"room":{...}}`; body sebagian dari `{name,location,capacity,responsibleUserId,isActive}`, minimal satu field; perubahan field data → `ROOM_UPDATE`, hanya `isActive` → `ROOM_DEACTIVATE`/`ROOM_REACTIVATE`, semuanya atomik; `isActive` bersama field lain → `400`; ruangan tak dikenal `404`; anon `401`; peminjam/admin `403`; bukan JSON `415`; tanpa perubahan = `200` tanpa event |
| `GET /api/rooms` | GET | semua peran login | `200 {"rooms":[...]}` urut `code`; `?q=` substring case-insensitive pada `name`/`location`/`code`; `?isActive=1\|0\|all` (default `1`); anon `401` |
| `GET /api/rooms/:id` | GET | semua peran login | `200 {"room":{...}}`; ruangan tak dikenal `404`; anon `401` |
| `/rooms.html` | GET | semua peran login (via dashboard) | Route Vue di layout basic (`views/rooms/index.vue`); daftar/cari/filter untuk semua peran login, kontrol tambah/ubah/nonaktifkan/aktifkan kembali hanya `STAFF_LAPANGAN`/`SUPERVISOR_SARPRAS`; otorisasi ditegakkan server pada endpoint ruangan |
| `/assets.html` | GET | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` (via dashboard) | Route Vue di layout basic (`views/assets/index.vue`); dibuka lewat kartu Pendaftaran aset di dashboard; blok aset yang baru didaftar memuat kontrol ubah status/lokasi; otorisasi ditegakkan server pada `POST /api/assets`, dua PATCH, dan endpoint referensi |
| `/admin.html` | GET/HEAD | `SUPER_ADMIN` | `200` shell dari `frontend/dist/private/`; anon `302 → /login.html`; peran lain `403` HTML |
| varian penulisan path admin (`/%61dmin.html`, `/admin%2Ehtml`, `//admin.html`, `/./admin.html`, `/x/%2e%2e/admin.html`) | GET | sama dengan `/admin.html` | guard menormalkan path seperti `express.static`, jadi hasilnya identik: anon `302`, non-admin `403`, admin `200` |
| `/admin.html/`, `/admin.html/missing` | GET | — | `404` untuk semua peran (tidak pernah membuka shell) |
| alias filesystem (`/admin~1.htm`, `/ADMIN~1.HTM`, `/admin%7E1.htm`, `/admin.html::$DATA`, `/admin.html.`, `/admin.html%20`, `/admin.html%2f`) | GET | — | `404` untuk semua peran; shell tidak ada di root statis, jadi alias tidak punya file tujuan |
| `/api/assets/available` | GET | semua peran login | `200 {"assets":[...]}`; query wajib `startAt` + `endAt` ISO 8601 berzona eksplisit, dinormalisasi UTC; hanya aset `TERSEDIA` tanpa peminjaman pemblokir (`MENUNGGU`/`DISETUJUI`/`DISERAHKAN`) beririsan setengah-terbuka; hasil kosong `200 {"assets":[]}`; parameter hilang/tidak valid atau `endAt <= startAt` → `400` menyebut parameter; anon `401` |
| `/api/loans` | POST | `UNIT_PEMINJAM` | `201 {"loan":{...}}` status awal `MENUNGGU`; body tepat `{assetId,purpose,startAt,endAt}`; pengaju/unit dari sesi/data akun server; rentang lampau atau `endAt <= startAt` → `400` menyebut field; aset tak dikenal `404 NOT_FOUND`; aset tidak `TERSEDIA` atau bentrok jadwal → `409 CONFLICT`; akun tanpa unit `409`; event `LOAN_CREATE` atomik dalam transaksi eksklusif; anon `401`; peran lain `403`; bukan JSON `415` |
| `/api/loans/mine` | GET | `UNIT_PEMINJAM` | `200 {"loans":[...]}` pengajuan milik sendiri, terbaru dulu, tanpa data pengaju lain; anon `401`; peran lain `403` |
| `/available.html` | GET | semua peran login (via dashboard) | Route Vue di layout basic (`views/available/index.vue`); form rentang waktu + hasil pencarian; tanpa tombol pengajuan (UI pengajuan ditunda) |
| `/api/loans/:loanId/decision` | POST | `STAFF_LAPANGAN`, `SUPERVISOR_SARPRAS` | anon `401`; peminjam/admin `403`; staff/supervisor `404 Not found` (handler US-09 belum ada) |
| `/` dan `/index.html` | GET/HEAD | publik | `302`: ke `/dashboard.html` bila sesi aktif, ke `/login.html` bila tidak; `Cache-Control: no-store`. Didaftarkan sebelum static |
| halaman publik lain (`/login.html`, `/dashboard.html`, aset statis) | GET | publik | `200` |
| path tak dikenal | apa pun | — | `404 text/plain "Not found"` |

Method yang tidak didefinisikan pada rute di atas jatuh ke 404 standar, bukan 405.

### State machine status aset

Satu-satunya sumber kebenaran transisi status adalah `backend/src/transitions.js` (SPEC US-05 §3): fungsi `canTransition(from, to, {viaFlow})` memutuskan satu transisi, `manualTransitions(from)` mengembalikan target manual yang valid dari satu status, dan alur peminjaman/pengembalian (US-08–US-10) memanggil fungsi mesin yang sama dari sisi server. Frontend hanya menampilkan transisi manual yang valid lewat cermin `MANUAL_TRANSITIONS` di `src/api/core/assets.ts`; server tetap menegakkan dan menjawab `409` untuk apa pun di luar daftar.

| Dari \ Ke | TERSEDIA | DIPINJAM | PERBAIKAN | RUSAK |
|---|---|---|---|---|
| **TERSEDIA** | — | ✅ hanya lewat alur pinjam | ✅ manual | ✅ manual |
| **DIPINJAM** | ✅ hanya lewat alur kembali | — | ✅ hanya lewat alur kembali | ✅ hanya lewat alur kembali |
| **PERBAIKAN** | ✅ manual | ❌ | — | ✅ manual |
| **RUSAK** | ❌ | ❌ | ✅ manual | — |

Lima transisi manual lewat `PATCH /api/assets/:id/status`: `TERSEDIA → PERBAIKAN`, `TERSEDIA → RUSAK`, `PERBAIKAN → TERSEDIA`, `PERBAIKAN → RUSAK`, `RUSAK → PERBAIKAN`. Transisi ke status yang sama dan pasangan lain ditolak. Ubah lokasi (`PATCH /api/assets/:id/location`) hanya saat status `TERSEDIA`; pindah ke ruangan yang sama dijawab `200` tanpa event (no-op).

### Field API admin

`GET /api/admin/users` hanya mengembalikan `username`, `displayName`, `role`, `unitId`, `isActive`, terurut menurut `username`. Tidak ada ID internal, email, password hash, atau timestamp. Seluruh respons `Cache-Control: no-store`.

`PATCH /api/admin/users/:username/role` menerima body tepat `{"role":"<enum 4 peran>"}`, mengembalikan ringkasan user yang sama bentuknya, dan menulis `users.role` + `updated_at` + satu event `USER_ROLE_UPDATE` (`changes.role.before`/`after`) dalam satu transaksi. No-op (role sama) tidak menulis event dan tidak mengubah `updated_at`.

`GET /api/admin/audit` mengembalikan event `{id, action, actor:{username,role}, entityType, entityId, changes, createdAt}`, terurut `created_at DESC, id DESC`. Tidak mengekspos `actor_user_id`, email, atau token. `changes` adalah objek `{field:{before,after}}` dengan `null` sebagai nilai sah. Endpoint read-only: tidak ada route ubah/hapus log, dan method selain GET jatuh ke `404` standar.

`POST /api/assets` mengembalikan `201 {"asset": AssetSummary}` dengan `id`, `assetNumber`, `name`, `category`, `unitId`, `roomId`, `responsibleUserId`, `status` (`TERSEDIA`), `createdAt`, `updatedAt`. Dalam transaksi yang sama dengan INSERT aset, server menulis satu event `ASSET_CREATE` (`entityType ASSET`) dengan `changes` berisi semua field aset (`before: null` → `after: <nilai>`); gagal audit → `500` dan aset tidak tersimpan. Nomor aset `AST-NNN` diturunkan server dari suffix numerik terbesar yang cocok pola `^AST-(\d+)$` + 1 (baris seed `AST-DUMMY-xxx` diabaikan, aset pertama = `AST-001`); `UNIQUE(asset_number)` sebagai backstop dengan satu kali retry derivasi.

`PATCH /api/assets/:id/status` menerima body tepat `{"toStatus"}` dan `PATCH /api/assets/:id/location` body tepat `{"roomId"}`; keduanya mengembalikan `200 {"asset": AssetSummary}`. Transisi diperiksa `backend/src/transitions.js`: lima transisi manual diizinkan, transisi alur (`TERSEDIA → DIPINJAM`, `DIPINJAM → *`) dijawab `409 TRANSITION_NOT_ALLOWED` dengan pesan yang menyebut status lama, status tujuan, dan alasan, dan transisi ke status yang sama atau status tak dikenal juga ditolak. Perubahan status/lokasi ditulis bersama satu event audit (`ASSET_STATUS_CHANGE` dengan `changes.status.before`/`after`, `ASSET_LOCATION_CHANGE` dengan `changes.roomId.before`/`after`) dalam satu transaksi `withAudit`; kegagalan audit → `500` dan data tidak berubah. Pindah ke ruangan yang sama dijawab `200` tanpa event (no-op). Ubah lokasi hanya saat status `TERSEDIA`; ruangan harus ada dan aktif.


`POST /api/rooms` menerima body tepat `{"name","location","capacity","responsibleUserId"}` dan mengembalikan `201 {"room": RoomSummary}`. `RoomSummary` tepat berisi `id`, `code`, `name`, `location`, `capacity`, `responsibleUserId`, dan `isActive`. Nama/lokasi di-trim, tidak boleh kosong, dan maksimal 128 karakter; `capacity` bilangan bulat ≥ 1; `responsibleUserId` harus pengguna yang ada. Field wajib yang hilang dijawab `400 VALIDATION_ERROR` dengan pesan yang menyebut field-nya; pelanggaran bentuk lain memakai pesan generik. `id` berbentuk `room-<slug-nama>` (bentrok slug diberi akhiran penomoran + retry) dan `code` unik berbentuk `R-NN`, keduanya dibuat server dan tidak boleh dikirim klien. INSERT ruangan dan satu event `ROOM_CREATE` (`entityType ROOM`) ditulis dalam transaksi yang sama.

`PATCH /api/rooms/:id` menerima sebagian field `name`, `location`, `capacity`, `responsibleUserId`, dan `isActive`, minimal satu field, lalu mengembalikan `200 {"room": RoomSummary}`. Perubahan field data menulis `ROOM_UPDATE`; perubahan hanya `isActive` menulis `ROOM_DEACTIVATE` saat `true → false` atau `ROOM_REACTIVATE` saat `false → true`; menggabungkan `isActive` dengan field lain dalam satu request ditolak `400`, supaya satu event hanya memuat satu jenis perubahan. Tidak ada endpoint hapus ruangan. Menonaktifkan diizinkan walau ruangan masih berisi aset: aset tetap terikat dan tidak dipindah otomatis, tetapi ruangan nonaktif tidak muncul di `GET /api/reference/rooms` dan tidak dapat dipilih untuk pendaftaran aset baru atau pemindahan lokasi aset. Request tanpa perubahan dijawab `200` tanpa event. Seluruh respons ruangan memakai `Cache-Control: no-store` dan envelope error `{error:{code,message}}`.

`GET /api/assets/available` tersedia untuk semua peran yang sudah login (US-07). Query `startAt` dan `endAt` wajib, berbentuk ISO 8601 date-time dengan zona eksplisit (`Z` atau offset `±HH:MM`), dinormalisasi ke UTC sebelum dibandingkan; rentang lampau diizinkan untuk pencarian. Aset tampil hanya bila statusnya `TERSEDIA` dan tidak ada peminjaman pemblokir (`MENUNGGU`, `DISETUJUI`, `DISERAHKAN`) yang memuat aset itu dengan irisan setengah-terbuka `loan.start_at < endAt AND startAt < loan.end_at`; bersentuhan di ujung tidak bentrok, dan `DITOLAK`/`DIBATALKAN`/`DIKEMBALIKAN` tidak menghalangi. Hasil datar berisi `id`, `assetNumber`, `name`, `category`, `unitId`, `unitName`, `roomId`, `roomName`, `roomLocation` (ruangan boleh null), urut `assetNumber`, tanpa paginasi dan tanpa audit.

`POST /api/loans` hanya untuk `UNIT_PEMINJAM` (US-08) dan menerima body tepat `{"assetId","purpose","startAt","endAt"}`: satu pengajuan satu aset, `purpose` tidak kosong dan maks 256 karakter, rentang ISO 8601 berzona eksplisit dinormalisasi UTC. Berbeda dari pencarian, rentang lampau ditolak `400` menyebut field. `requester_user_id` diambil dari sesi server dan `unit_id` dari `users.unit_id` akun pengaju, tidak pernah dari body; akun peminjam tanpa unit ditolak `409 CONFLICT`. Definisi bentrok persis kunci US-07 di atas: aset tak dikenal dijawab `404 NOT_FOUND`, aset tidak `TERSEDIA` atau bentrok jadwal dijawab `409 CONFLICT` dengan pesan menyebut nomor aset dan rentang yang diminta, tanpa identitas pengaju lain. Berhasil dijawab `201 {"loan":{id, assetId, purpose, startAt, endAt, status:"MENUNGGU", createdAt}}` dengan id UUID dari server; status aset tidak berubah. Cek bentrok, insert `loans` + satu baris `loan_items`, dan event `LOAN_CREATE` (entity `LOAN`) berjalan dalam satu transaksi tulis eksklusif `BEGIN IMMEDIATE` lewat `withAudit(work, { exclusive: true })`, sehingga dua pengajuan paralel identik menghasilkan tepat satu `201` dan satu `409`. Urutan pemeriksaan `401` → `403` → validasi → `404`/`409`; seluruh respons `Cache-Control: no-store` dengan envelope error `{error:{code,message}}`.

`GET /api/loans/mine` hanya untuk `UNIT_PEMINJAM` dan mengembalikan pengajuan milik pengaju sendiri, terbaru dulu, tanpa data pengaju lain. Peminjaman lama multi-aset muncul satu baris per item aset; pengajuan US-08 selalu satu aset.

`GET /api/rooms` tersedia untuk semua peran yang sudah login dan mengembalikan daftar urut `code` tanpa paginasi. Query `q` dicocokkan sebagai substring case-insensitive ke `name`, `location`, dan `code`; `isActive=1` (default) hanya memuat ruangan aktif, `isActive=0` hanya nonaktif, dan `isActive=all` memuat keduanya. `GET /api/rooms/:id` mengembalikan satu `RoomSummary` atau `404` bila id tidak dikenal.

## 4. Keamanan dan perilaku

- **Root mengikuti sesi.** `GET`/`HEAD` `/` dan `/index.html` dijawab route sebelum static: `302` ke `/dashboard.html` bila `resolveSession` menemukan sesi aktif, ke `/login.html` bila tidak, selalu `Cache-Control: no-store`. Karena sesi dibaca ulang dari DB, akun nonaktif diperlakukan seperti anonymous. Method lain jatuh ke `404` standar. **Residual SEC-20 (low):** varian ejaan `index.html` yang dinormalisasi static server dapat menyajikan placeholder publik `200`, bukan redirect; tidak ada data akun atau bypass otorisasi dan diterima untuk US-02.

- **Peran berasal dari server.** `resolveSession` membaca ulang baris `users` aktif pada setiap request. Role/unit/username di body, query, header, atau JavaScript klien tidak pernah dipercaya. Perubahan peran atau `is_active=0` langsung berlaku pada request berikutnya tanpa login ulang.
- **Pengajuan peminjaman.** Hanya `UNIT_PEMINJAM` yang boleh mengajukan dan melihat daftar milik sendiri; pengaju dan unit berasal dari sesi/data akun server, kunci body di luar empat field wajib ditolak. Pesan `409` bentrok tidak membocorkan identitas pengaju lain. Cek bentrok, insert, dan audit `LOAN_CREATE` atomik dalam transaksi eksklusif `BEGIN IMMEDIATE`, jadi permintaan paralel tidak bisa sama-sama lolos. Belum ada halaman pengajuan; validator audit frontend belum mengenal `LOAN_CREATE` (follow-up saat UI dikerjakan).
- **Master ruangan.** Baca/cari ruangan diizinkan untuk semua peran login, tetapi tambah/ubah/nonaktifkan/aktifkan kembali hanya untuk `STAFF_LAPANGAN` dan `SUPERVISOR_SARPRAS`; peran selalu berasal dari sesi server. Tidak ada endpoint hapus ruangan. Ruangan nonaktif tetap dapat dilihat pada daftar master dengan filter nonaktif/semua agar bisa diaktifkan kembali, tetapi dikeluarkan dari endpoint referensi dan ditolak sebagai lokasi aset baru atau tujuan pindah lokasi. Perubahan `isActive` tidak boleh digabung dengan perubahan field lain dalam satu request.
- **State machine status aset.** Transisi status hanya ditegakkan server oleh `backend/src/transitions.js`; frontend hanya menampilkan transisi manual yang valid (cermin `MANUAL_TRANSITIONS`) dan server tetap menolak yang lain dengan `409 TRANSITION_NOT_ALLOWED`. Ubah lokasi hanya saat `TERSEDIA`; tanpa endpoint ubah/hapus log audit.
- **Sesi** adalah token acak di `Map` in-memory (token di-hash SHA-256 sebagai kunci), TTL 8 jam, cookie `HttpOnly; SameSite=Strict; Path=/` (plus `Secure` bila `NODE_ENV=production`). Restart proses menghapus semua sesi.
- **Rate limit login** in-memory: 5 kegagalan per kombinasi IP+username (username dinormalisasi trim + lowercase) dalam 10 menit, lalu `429 LOGIN_RATE_LIMITED` dengan `Retry-After`.
- **Origin check** pada POST auth: `Origin` yang host-nya berbeda dari `Host` ditolak `403 ORIGIN_NOT_ALLOWED`. Tidak ada CORS.
- **Batas body**: 16 KB, `Content-Type` harus JSON, timeout baca 10 detik.
- **Pesan error** memakai envelope `{error:{code,message}}` dengan kode `AUTHENTICATION_REQUIRED`, `FORBIDDEN`, `INVALID_CREDENTIALS`, `VALIDATION_ERROR`, `TRANSITION_NOT_ALLOWED`, `LOGIN_RATE_LIMITED`, `NOT_FOUND`, `CONFLICT`.
- **Cache**: semua respons auth, `/api/admin/users`, dan `/admin.html` (termasuk penolakan dan redirect) memakai `Cache-Control: no-store`; HTML yang dihasilkan server juga `X-Content-Type-Options: nosniff`. Route keputusan juga `no-store` pada `401`, `403`, dan `404`; seluruh respons endpoint ruangan, pencarian aset tersedia, dan pengajuan peminjaman juga `no-store`.
- **Audit append-only.** `audit_events` hanya bisa ditambah. Tiga trigger `RAISE(ABORT)` menolak `UPDATE`, `DELETE`, dan `INSERT` dengan `id` yang sudah ada (menutup `INSERT OR REPLACE`, yang menimpa baris tanpa memicu trigger update/delete). Tidak ada route maupun tombol untuk mengubah atau menghapus log. Snapshot `actor_username`/`actor_role` menjaga riwayat tetap benar setelah akun berubah.
- **Audit atomik dengan perubahan data.** `withAudit` menjalankan `BEGIN` → perubahan data → `INSERT` audit → `COMMIT` (pengajuan peminjaman memakai opsi `exclusive` → `BEGIN IMMEDIATE`); error apa pun `ROLLBACK` dan route menjawab `500 Internal server error` tanpa data berubah. Tidak ada event yatim dan tidak ada perubahan data tanpa log.
- **Shell admin tidak publik.** `admin.html` hanya ada di `frontend/dist/private/`, di luar root statis. Satu route ber-guard (`requireRole('SUPER_ADMIN')` untuk GET/HEAD) mengirimnya dengan `sendFile` ke path tetap; alias filesystem, dot segment, dan sufiks berakhir `404`.
- **Tidak ada kebocoran**: halaman penolakan `/admin.html` tidak memuat shell admin, tabel, script, maupun tautan API.

### Batas yang diketahui saat ini

1. **Role guard ≠ kepemilikan resource.** US-09 wajib menambahkan pemeriksaan penanggung jawab aset, status pengajuan, validasi keputusan, transaksi, dan audit sebelum route keputusan berfungsi.
2. **Satu proses.** Sesi dan limiter tidak dibagi antar-instance; produksi membutuhkan session store bersama dan HTTPS.
3. **Endpoint tulis belum punya rate limit** selain login, termasuk `POST /api/loans` (kelanjutan residual SEC-41/43/46); dibahas di security review US-08.
4. **Folder `private/` tidak boleh dijadikan static root.** Menambah `frontend/dist/private` ke `express.static` akan mengembalikan seluruh masalah akses shell. Symlink dari `pages/` menuju `private/` bukan skenario repo ini dan tidak ditangani khusus.

## 5. Database dan data sintetis

- Lokasi default `data/campusasset.sqlite` (relatif ke root repo); `DATA_DIR` dan `DB_PATH` dapat diubah untuk Node.js lokal. `DB_PATH` harus berada di dalam `DATA_DIR`, jika tidak `pnpm run db:reset` menolak.
- Skema saat ini 6 migrasi: `001_init.sql` (domain: unit, user, ruangan, aset, peminjaman), `002_audit_events.sql` (tabel `audit_events` append-only + 3 trigger), `003_audit_asset_create.sql` (aksi `ASSET_CREATE`: rebuild tabel audit dengan CHECK diperluas, data lama disalin utuh, 3 trigger dibuat ulang), `004_audit_asset_transition.sql` (aksi `ASSET_STATUS_CHANGE` + `ASSET_LOCATION_CHANGE`: rebuild tabel audit dengan CHECK diperluas, data lama disalin utuh, 3 trigger dibuat ulang), `005_audit_room_actions.sql` (aksi `ROOM_CREATE` + `ROOM_UPDATE` + `ROOM_DEACTIVATE` + `ROOM_REACTIVATE` dan entitas `ROOM`: rebuild tabel audit dengan CHECK diperluas, data lama disalin utuh, 3 trigger dibuat ulang; tabel `rooms` sendiri sudah ada sejak migrasi 001), `006_audit_loan_create.sql` (aksi `LOAN_CREATE` dan entitas `LOAN`: rebuild tabel audit dengan CHECK diperluas, data lama disalin utuh, 3 trigger dibuat ulang; tabel `loans`/`loan_items` sendiri sudah ada sejak migrasi 001).
- Migrasi dan seed berjalan otomatis saat server start. Seed idempoten.
- Akun dummy (password `CampusAsset!2026`): `staff.dummy`, `peminjam.dummy`, `supervisor.dummy`, `admin.dummy`.
- `pnpm run db:reset` menghapus file DB development lalu migrasi + seed ulang. Di Docker, restart `app` setelah reset agar proses memakai file baru.
- Reset ikut menghapus seluruh riwayat `audit_events`. Itu operasi developer sesuai SPEC §7, bukan fitur aplikasi: proteksi append-only berlaku pada lapisan SQL/aplikasi, bukan terhadap akses langsung ke file database.
- Test memakai SQLite in-memory atau direktori temp OS, bukan database developer.

## 6. Verifikasi dan smoke test

Gate resmi setiap pull request adalah **GitHub Actions quality gate** (`.github/workflows/quality-gate.yml`), berjalan otomatis pada push ke `main`, setiap `pull_request`, dan pemicu manual `workflow_dispatch`, dengan isi backend test, frontend test, lint, dan build frontend (Node 24, pnpm 10.12.4, `pnpm install --frozen-lockfile`). Merge hanya sesudah check **Test, lint, and build** hijau; tabel Hasil gate pada deskripsi PR diisi dari hasil check terverifikasi itu, bukan dari klaim. Gate manual lewat Docker tidak lagi wajib.

Perintah yang sama tetap bisa dijalankan lokal dari checkout:

```bash
pnpm run test:frontend # 42 test kontrak klien API/auth/admin/aset/status-lokasi/ruangan/ketersediaan
pnpm test          # 149 test backend: auth, session, rate limit, RBAC, guard path+alias, root redirect, audit, regresi, registrasi aset, state machine status/lokasi, master ruangan, aset tersedia, pengajuan peminjaman
pnpm run lint
pnpm build
docker compose config
```

Test dan lint lokal dijalankan dari checkout (butuh devDependency + sumber `apps/web-ele`). Image runtime hanya memasang dependency produksi dan hanya memuat `frontend/dist`, jadi `docker compose exec app pnpm test` bukan cara yang sah untuk memverifikasi suite.

### Smoke test akses admin (PowerShell)

Jalankan di terminal lain selagi aplikasi hidup:

```powershell
$login = @{ username = 'admin.dummy'; password = 'CampusAsset!2026' } | ConvertTo-Json

# 1. Login admin -> 200, cookie sesi disimpan di $admin
Invoke-WebRequest http://localhost:3000/api/auth/login -Method Post -SessionVariable admin `
  -ContentType 'application/json' -Body $login | Select-Object StatusCode

# 2. Daftar akun -> 200, no-store, hanya field publik
$r = Invoke-WebRequest http://localhost:3000/api/admin/users -WebSession $admin
$r.StatusCode; $r.Headers['Cache-Control']; $r.Content

# 3. Halaman admin -> 200, berisi "Kelola akun"
(Invoke-WebRequest http://localhost:3000/admin.html -WebSession $admin).StatusCode
```

Penolakan yang diharapkan:

```powershell
# Tanpa sesi: halaman 302 ke login, API 401
(Invoke-WebRequest http://localhost:3000/admin.html -MaximumRedirection 0 -ErrorAction SilentlyContinue).StatusCode
try { Invoke-WebRequest http://localhost:3000/api/admin/users } catch { [int]$_.Exception.Response.StatusCode }

# Non-admin: 403 untuk halaman dan API
$staff = @{ username = 'staff.dummy'; password = 'CampusAsset!2026' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/auth/login -Method Post -SessionVariable staff `
  -ContentType 'application/json' -Body $staff | Out-Null
try { Invoke-WebRequest http://localhost:3000/admin.html -WebSession $staff } catch { [int]$_.Exception.Response.StatusCode }
try { Invoke-WebRequest http://localhost:3000/api/admin/users -WebSession $staff } catch { [int]$_.Exception.Response.StatusCode }
```

Dengan `curl`:

```bash
curl -s -c admin.txt -H 'Content-Type: application/json' \
  -d '{"username":"admin.dummy","password":"CampusAsset!2026"}' http://localhost:3000/api/auth/login
curl -si -b admin.txt http://localhost:3000/api/admin/users | head -n 12
curl -si -b admin.txt http://localhost:3000/admin.html | head -n 12
curl -si http://localhost:3000/admin.html | head -n 3            # 302 ke /login.html
```

### Smoke test registrasi aset (PowerShell)

Jalankan dengan data sintetis terisolasi selagi aplikasi hidup (`docker compose up --build -d`). Langkah ini belum dijalankan untuk PR ini — hasil aktual menunggu verifikasi pengguna (T-405); yang tertulis di bawah adalah perilaku yang diharapkan dari kontrak US-04.

```powershell
# 0. Health -> 200 {"status":"ok","database":"ok"}
Invoke-WebRequest http://localhost:3000/api/health | Select-Object StatusCode

# 1. Login staf -> 200, cookie sesi disimpan di $staff
$staffLogin = @{ username = 'staff.dummy'; password = 'CampusAsset!2026' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/auth/login -Method Post -SessionVariable staff `
  -ContentType 'application/json' -Body $staffLogin | Select-Object StatusCode

# 2. Endpoint referensi -> 200, dipakai dropdown form
Invoke-WebRequest http://localhost:3000/api/reference/units -WebSession $staff | Select-Object StatusCode
Invoke-WebRequest http://localhost:3000/api/reference/rooms -WebSession $staff | Select-Object StatusCode
Invoke-WebRequest http://localhost:3000/api/reference/users -WebSession $staff | Select-Object StatusCode

# 3. Daftarkan satu aset -> 201, nomor AST-NNN + status TERSEDIA
$asset = @{ name = 'Laptop Smoke 01'; category = 'Elektronik'; unitId = 'unit-sarpras';
  roomId = 'room-lab-1'; responsibleUserId = 'user-staff' } | ConvertTo-Json
$r = Invoke-WebRequest http://localhost:3000/api/assets -Method Post -WebSession $staff `
  -ContentType 'application/json' -Body $asset
$r.StatusCode; $r.Content

# 4. Event ASSET_CREATE tercatat (login admin, lalu filter ASSET)
$adminLogin = @{ username = 'admin.dummy'; password = 'CampusAsset!2026' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/auth/login -Method Post -SessionVariable admin `
  -ContentType 'application/json' -Body $adminLogin | Out-Null
(Invoke-WebRequest 'http://localhost:3000/api/admin/audit?entityType=ASSET' -WebSession $admin).Content
```

Verifikasi UI: login sebagai `staff.dummy`, buka dashboard, tekan **Daftarkan aset** pada kartu Pendaftaran aset — form registrasi tampil; isi kelima field dan simpan — halaman menampilkan nomor aset yang dibuat dan status `Tersedia`. Bila tombol tidak membuka form, catat sebagai temuan smoke (T-405): `/assets.html` adalah route Vue di layout basic tanpa entry build terpisah, jadi perilaku load halamannya wajib dipastikan lewat smoke ini.

### Smoke test ubah status/lokasi aset (PowerShell)

Jalankan dengan data sintetis terisolasi selagi aplikasi hidup (`docker compose up --build -d`). Langkah ini belum dijalankan — hasil aktual menunggu verifikasi pengguna (T-505); yang tertulis di bawah adalah perilaku yang diharapkan dari kontrak US-05.

```powershell
# 0. Health -> 200 {"status":"ok","database":"ok"}
Invoke-WebRequest http://localhost:3000/api/health | Select-Object StatusCode

# 1. Login staf -> 200, cookie sesi disimpan di $staff
$staffLogin = @{ username = 'staff.dummy'; password = 'CampusAsset!2026' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/auth/login -Method Post -SessionVariable staff `
  -ContentType 'application/json' -Body $staffLogin | Select-Object StatusCode

# 2. Daftarkan satu aset -> 201, nomor AST-NNN + status TERSEDIA (lihat smoke registrasi)
$asset = @{ name = 'Laptop Smoke 02'; category = 'Elektronik'; unitId = 'unit-sarpras';
  roomId = 'room-lab-1'; responsibleUserId = 'user-staff' } | ConvertTo-Json
$r = Invoke-WebRequest http://localhost:3000/api/assets -Method Post -WebSession $staff `
  -ContentType 'application/json' -Body $asset
$assetId = ($r.Content | ConvertFrom-Json).asset.id

# 3. Ubah status TERSEDIA -> PERBAIKAN -> 200, event ASSET_STATUS_CHANGE tercatat
$status = @{ toStatus = 'PERBAIKAN' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/assets/$assetId/status -Method Patch -WebSession $staff `
  -ContentType 'application/json' -Body $status | Select-Object StatusCode

# 4. Ubah lokasi saat PERBAIKAN -> 409 TRANSITION_NOT_ALLOWED, lokasi tidak berubah
$loc = @{ roomId = 'room-lab-2' } | ConvertTo-Json
try { Invoke-WebRequest http://localhost:3000/api/assets/$assetId/location -Method Patch -WebSession $staff `
  -ContentType 'application/json' -Body $loc } catch { [int]$_.Exception.Response.StatusCode }

# 5. Ubah status PERBAIKAN -> TERSEDIA -> 200, lalu ubah lokasi -> 200
$status = @{ toStatus = 'TERSEDIA' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/assets/$assetId/status -Method Patch -WebSession $staff `
  -ContentType 'application/json' -Body $status | Select-Object StatusCode
Invoke-WebRequest http://localhost:3000/api/assets/$assetId/location -Method Patch -WebSession $staff `
  -ContentType 'application/json' -Body $loc | Select-Object StatusCode

# 6. Transisi alur lewat endpoint manual -> 409 (mis. TERSEDIA -> DIPINJAM)
$status = @{ toStatus = 'DIPINJAM' } | ConvertTo-Json
try { Invoke-WebRequest http://localhost:3000/api/assets/$assetId/status -Method Patch -WebSession $staff `
  -ContentType 'application/json' -Body $status } catch { [int]$_.Exception.Response.StatusCode }

# 7. Event ASSET_STATUS_CHANGE + ASSET_LOCATION_CHANGE tercatat (login admin, filter ASSET)
$adminLogin = @{ username = 'admin.dummy'; password = 'CampusAsset!2026' } | ConvertTo-Json
Invoke-WebRequest http://localhost:3000/api/auth/login -Method Post -SessionVariable admin `
  -ContentType 'application/json' -Body $adminLogin | Out-Null
(Invoke-WebRequest 'http://localhost:3000/api/admin/audit?entityType=ASSET' -WebSession $admin).Content
```

Verifikasi UI: login sebagai `staff.dummy`, daftarkan satu aset lewat dashboard — blok aset yang baru didaftar menampilkan kontrol **Ubah status dan lokasi**; pilih status **Perbaikan** dan simpan — halaman menampilkan status baru dan tautan ke audit log; kontrol lokasi tidak tampil selagi status `Perbaikan`, hanya keterangan alasannya; ubah status kembali ke **Tersedia**, lalu ubah lokasi — halaman menampilkan lokasi baru.

### Smoke test master ruangan (bash + Docker)

Jalankan dengan data sintetis terisolasi selagi aplikasi hidup. Langkah ini belum dijalankan untuk PR ini — hasil aktual menunggu verifikasi pengguna; yang tertulis di bawah adalah perilaku yang diharapkan dari kontrak US-06. Gunakan nama ruangan sintetis yang unik agar mudah dikenali dan tidak tertukar dengan data seed.

Mulai aplikasi dari checkout lokal:

```bash
docker compose up --build -d
curl -s http://localhost:3000/api/health
```

Gate test/lint/build resmi berjalan di GitHub Actions; pola container sekali pakai berikut hanya untuk menjalankan perintah yang sama secara lokal bila diperlukan:

```bash
docker run --rm -it -v "$(pwd):/app" -w /app node:24-slim bash
# di dalam container:
corepack enable
corepack prepare pnpm@10.12.4 --activate
pnpm install --frozen-lockfile
pnpm test
pnpm run test:frontend
pnpm run lint
pnpm build
```

Smoke API ruangan dari host (bash):

```bash
# 1. Login staf -> cookie sesi di staff.txt
curl -s -c staff.txt -H 'Content-Type: application/json' \
  -d '{"username":"staff.dummy","password":"CampusAsset!2026"}' \
  http://localhost:3000/api/auth/login

# 2. Tambah ruangan sintetis -> 201, id room-<slug> + code R-NN dari server
curl -s -b staff.txt -H 'Content-Type: application/json' \
  -d '{"name":"Ruang Smoke US06","location":"Gedung Smoke","capacity":12,"responsibleUserId":"user-staff"}' \
  http://localhost:3000/api/rooms | tee /tmp/room-smoke.json
ROOM_ID=$(python3 -c 'import json; print(json.load(open("/tmp/room-smoke.json"))["room"]["id"])')

# 3. Cari berdasarkan substring nama/lokasi/kode -> ruangan smoke tampil
curl -s -b staff.txt 'http://localhost:3000/api/rooms?q=smoke%20us06'
curl -s -b staff.txt 'http://localhost:3000/api/rooms?q=gedung%20smoke'

# 4. Ubah kapasitas -> 200, event ROOM_UPDATE tercatat
curl -s -b staff.txt -X PATCH -H 'Content-Type: application/json' \
  -d '{"capacity":16}' "http://localhost:3000/api/rooms/$ROOM_ID"

# 5. Nonaktifkan -> 200; hilang dari daftar aktif dan referensi, tetap ada di filter nonaktif
curl -s -b staff.txt -X PATCH -H 'Content-Type: application/json' \
  -d '{"isActive":false}' "http://localhost:3000/api/rooms/$ROOM_ID"
curl -s -b staff.txt 'http://localhost:3000/api/rooms?q=smoke%20us06'
curl -s -b staff.txt 'http://localhost:3000/api/rooms?q=smoke%20us06&isActive=0'
curl -s -b staff.txt http://localhost:3000/api/reference/rooms

# 6. Aktifkan kembali -> 200; tampil lagi pada daftar aktif
curl -s -b staff.txt -X PATCH -H 'Content-Type: application/json' \
  -d '{"isActive":true}' "http://localhost:3000/api/rooms/$ROOM_ID"
curl -s -b staff.txt 'http://localhost:3000/api/rooms?q=smoke%20us06'

# 7. Event ROOM_* tercatat (login admin, filter ROOM)
curl -s -c admin.txt -H 'Content-Type: application/json' \
  -d '{"username":"admin.dummy","password":"CampusAsset!2026"}' \
  http://localhost:3000/api/auth/login
curl -s -b admin.txt 'http://localhost:3000/api/admin/audit?entityType=ROOM'
```

Penolakan peran yang diharapkan: tanpa sesi, `GET /api/rooms` dijawab `401`; sebagai `peminjam.dummy`, `GET /api/rooms` dijawab `200` tetapi `POST /api/rooms` dan `PATCH /api/rooms/:id` dijawab `403`.

Verifikasi UI: login sebagai `staff.dummy`, buka kartu **Master ruangan** di dashboard — daftar ruangan tampil; tambahkan ruangan sintetis lewat form — halaman menampilkan ruangan baru dan tautan ke audit log; cari memakai sebagian nama/lokasi/kode dan ubah filter aktif/nonaktif — hasil mengikuti kata kunci dan filter; ubah ruangan lalu simpan — nilai baru tampil; nonaktifkan dan konfirmasi — ruangan berlabel **Nonaktif** dan hilang dari filter aktif serta pilihan lokasi form aset; aktifkan kembali — ruangan tampil lagi pada filter aktif. Login sebagai `peminjam.dummy` — daftar dan pencarian tetap dapat dibuka, tetapi kontrol tambah/ubah/nonaktifkan tidak tersedia.

### Smoke test pengajuan peminjaman (bash + Docker)

Langkah ini **belum dijalankan** — hasil aktual menunggu verifikasi pengguna; yang tertulis di bawah adalah perilaku yang diharapkan dari kontrak US-08. Gunakan rentang waktu ke depan yang belum dipakai pengajuan lain agar tidak bentrok dengan data sebelumnya, dan aset seed yang berstatus `TERSEDIA` (contoh di bawah `asset-laptop-01`).

Mulai aplikasi dari checkout lokal:

```bash
docker compose up --build -d
curl -s http://localhost:3000/api/health
```

Smoke API pengajuan dari host (bash). Rentang contoh memakai offset `+07:00`; sesuaikan tanggalnya ke masa depan saat menjalankan:

```bash
# 1. Login peminjam -> cookie sesi di peminjam.txt
curl -s -c peminjam.txt -H 'Content-Type: application/json' \
  -d '{"username":"peminjam.dummy","password":"CampusAsset!2026"}' \
  http://localhost:3000/api/auth/login

# 2. Ajukan aset bebas -> 201, status MENUNGGU, status aset tidak berubah
curl -s -b peminjam.txt -H 'Content-Type: application/json' \
  -d '{"assetId":"asset-laptop-01","purpose":"Smoke US-08","startAt":"2027-01-10T09:00:00+07:00","endAt":"2027-01-10T11:00:00+07:00"}' \
  http://localhost:3000/api/loans

# 3. Ajukan lagi rentang beririsan -> 409 CONFLICT, tanpa identitas pengaju lain
curl -s -b peminjam.txt -H 'Content-Type: application/json' \
  -d '{"assetId":"asset-laptop-01","purpose":"Smoke US-08 bentrok","startAt":"2027-01-10T10:00:00+07:00","endAt":"2027-01-10T12:00:00+07:00"}' \
  http://localhost:3000/api/loans

# 4. Rentang bersentuhan persis di ujung -> 201 MENUNGGU
curl -s -b peminjam.txt -H 'Content-Type: application/json' \
  -d '{"assetId":"asset-laptop-01","purpose":"Smoke US-08 sentuh ujung","startAt":"2027-01-10T11:00:00+07:00","endAt":"2027-01-10T12:00:00+07:00"}' \
  http://localhost:3000/api/loans

# 5. Daftar pengajuan sendiri -> dua pengajuan di atas tampil, terbaru dulu
curl -s -b peminjam.txt http://localhost:3000/api/loans/mine

# 6. Event LOAN_CREATE tercatat (login admin, filter LOAN)
curl -s -c admin.txt -H 'Content-Type: application/json' \
  -d '{"username":"admin.dummy","password":"CampusAsset!2026"}' \
  http://localhost:3000/api/auth/login
curl -s -b admin.txt 'http://localhost:3000/api/admin/audit?entityType=LOAN'
```

Penolakan yang diharapkan: tanpa sesi, `POST /api/loans` dan `GET /api/loans/mine` dijawab `401`; sebagai `staff.dummy` atau `admin.dummy` dijawab `403`; rentang lampau dijawab `400` menyebut field; aset tidak dikenal dijawab `404`. Belum ada halaman pengajuan, jadi verifikasi UI untuk story ini tidak ada; pencarian aset tersedia di `/available.html` dapat dipakai untuk memilih aset dan rentang sebelum mengajukan lewat API.

### Hasil terukur (US-02, container Linux)

| Pemeriksaan | Hasil |
|---|---|
| `GET /api/health` | `200 {"status":"ok","database":"ok"}` |
| `GET /` dan `/index.html` (anonymous) | `302 → /login.html`, `Cache-Control: no-store` |
| `GET /` dan `/index.html` (admin/staff login) | `302 → /dashboard.html`, `no-store` |
| `GET /dashboard.html` (semua peran aktif) | `200 text/html` |
| login `admin.dummy` | `200` + `Set-Cookie` |
| `GET /api/admin/users` (admin) | `200`, `Cache-Control: no-store`, 4 akun, field publik saja |
| `GET /admin.html` (admin) | `200 text/html`, `no-store`, `nosniff`, berisi `<h1>Kelola akun</h1>` (dikirim dari `frontend/dist/private/` lewat `sendFile` path tetap) |
| `GET /admin.html` (anonim) | `302 → /login.html`, `no-store`, `nosniff`, tanpa shell |
| `GET /api/admin/users` (anonim) | `401 AUTHENTICATION_REQUIRED`, `no-store` |
| staff / peminjam / supervisor → `/admin.html` | `403 text/html` "Akses ditolak", `no-store`, `nosniff`, tanpa shell |
| staff / peminjam / supervisor → `/api/admin/users` | `403 FORBIDDEN`, `no-store` |
| alias filesystem (`/admin~1.htm`, `/admin.html::$DATA`, `/admin.html.`, `/admin.html%20`, `/admin.html%2f`) | `404 text/plain` untuk anon, staff, supervisor, dan admin; tanpa shell (Linux container **dan** host Windows) |
| `HEAD /admin.html` (anon / staff / admin) | `302 → /login.html` / `403` / `200`, semuanya `no-store` + `nosniff` |
| `POST …/decision` | anon `401`; peminjam & admin `403`; staff & supervisor `404 text/plain "Not found"`; semuanya `no-store` |
| `POST /api/auth/logout` | `200 {"loggedOut":true}` |
| `GET /api/admin/audit` (anon / staff / admin) | `401 AUTHENTICATION_REQUIRED` / `403 FORBIDDEN` / `200 {"events":[...]}`, semuanya `no-store` |
| `PATCH /api/admin/users/peminjam.dummy/role` → `STAFF_LAPANGAN` (admin) | `200`, `no-store`, ringkasan user dengan role baru; event `USER_ROLE_UPDATE` bertambah 1 dengan `changes.role.before=UNIT_PEMINJAM`, `after=STAFF_LAPANGAN` |
| `PATCH` peran yang sama (no-op) | `200`, jumlah event tidak bertambah |
| `PATCH admin.dummy` → peran lain (Super Admin aktif terakhir) | `409 LAST_SUPER_ADMIN`, `no-store`, tanpa perubahan |
| `PATCH` oleh staff | `403 FORBIDDEN`, `no-store` |
| `GET /api/admin/audit?entityType=BOGUS` dan `?entityId=…` tanpa `entityType` | `400 VALIDATION_ERROR`, `no-store` |
| `POST` / `DELETE /api/admin/audit` | `404` standar |

Verifikasi UI dilakukan di Chrome dan Edge (login keempat peran, halaman admin, logout, kondisi negatif/loading/error/empty/retry, serta lebar mobile dan desktop) dan dilaporkan lulus pada handoff Frontend; hasil di atas adalah pengukuran HTTP saya sendiri pada container Linux.

Trigger append-only diprobe langsung di database container: `UPDATE`, `DELETE`, dan `INSERT OR REPLACE` pada `audit_events` semuanya ditolak `audit_events is append-only`, jumlah baris tidak berubah.

### Matriks varian path admin (hasil saya jalankan sendiri)

Dikirim lewat socket mentah di container Linux agar klien tidak menormalkan dot segment. Shell hanya ada di `frontend/dist/private/`, jadi seluruh varian alias berakhir di 404 apa pun perannya.

| Path | anon | staff / peminjam / supervisor | admin |
|---|---|---|---|
| `/admin.html` | 302 → login | 403, tanpa shell | 200 shell |
| `/%61dmin.html` | 302 → login | 403, tanpa shell | 200 shell |
| `/admin%2Ehtml` | 302 → login | 403, tanpa shell | 200 shell |
| `//admin.html` | 302 → login | 403, tanpa shell | 200 shell |
| `/./admin.html` | 302 → login | 403, tanpa shell | 200 shell |
| `/x/%2e%2e/admin.html` | 302 → login | 403, tanpa shell | 200 shell |
| `/admin~1.htm`, `/ADMIN~1.HTM`, `/admin%7E1.htm` | 404 | 404 | 404 |
| `/admin.html::$DATA`, `/ADMIN.HTML::$DATA` | 404 | 404 | 404 |
| `/admin.html.`, `/admin.html%20`, `/admin.html%2f` | 404 | 404 | 404 |

Semua respons 302/403/200 di atas `no-store` + `nosniff`; seluruh 404 tanpa shell. `HEAD /admin.html` mengikuti hasil GET (anon 302, staff 403, admin 200 `no-store`).

Kontrol negatif: `/login.html` dan `/a/../login.html` tetap `200` publik untuk semua peran; `/admin.html/` dan `/admin.html/missing` `404` untuk semua peran; `/admin.html/..` dijawab `301` oleh lapisan statis.

Host Windows diuji terpisah dengan `createApp` + `pagesDir` yang sama (jalur `pnpm start`), hasilnya konsisten: kanonik + encoded 302/403/200 sesuai peran dengan `no-store`+`nosniff`, dan seluruh alias (8.3 short name, ADS, titik, `%20`, `%2f`) `404` tanpa shell untuk anon, staff, maupun admin. Alias tidak lagi berbahaya karena tidak ada file `admin.html` di root statis yang bisa dijangkau.