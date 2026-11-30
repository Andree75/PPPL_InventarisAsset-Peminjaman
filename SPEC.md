# SPEC — US-02 Otorisasi berbasis peran di sisi server

Acuan produk bersama: [`prd.md`](prd.md), khususnya FR-08 dan NFR-01. Sumber: GitHub issue Andree75/PPPL_InventarisAsset-Peminjaman#16. Story ini membangun di atas autentikasi US-01 dan tetap memakai Node.js 24 + Express 5 + SQLite serta HTML/CSS/JavaScript native.

## 1. Scope dan batas

IN: middleware autentikasi/otorisasi server yang reusable; pemetaan hak empat peran; halaman admin terproteksi; ringkasan akun admin yang tidak sensitif; endpoint batas persetujuan yang menolak peran tidak berwenang; UI sesuai hak; root langsung ke login dan penyempurnaan visual/responsif dashboard; regression test API; dokumentasi operasional dan arsitektur; security review; QA.

OUT: pengajuan/keputusan peminjaman dan pemeriksaan penanggung jawab aset (US-09), CRUD/perubahan akun atau peran, audit log (US-03), registrasi aset, migrasi Vue/PostgreSQL, dan deployment production. Jangan membuat stub endpoint yang mengembalikan `403` untuk semua peran seolah-olah fitur telah diimplementasikan.

Ketiadaan handler domain yang sah tetap `404` setelah role guard. Jangan membuat stub yang mengembalikan `403` untuk semua peran. Pada US-02, pasang role guard pada batas `POST /api/loans/:loanId/decision`: role tidak sah ditolak, sedangkan staff/supervisor diteruskan ke 404 karena handler belum ada. Pada tahap integrasi US-09, handler keputusan ditambahkan setelah middleware yang sama dan resource ownership tetap diperiksa di US-09.

## 2. Matriks otorisasi

Sumber kebenaran peran adalah baris `users` aktif yang dibaca ulang oleh `resolveSession` pada setiap request. Jangan percaya role/unit/user dari body, query, header khusus, cookie selain token sesi, atau JavaScript client.

| Resource/aksi | UNIT_PEMINJAM | STAFF_LAPANGAN | SUPERVISOR_SARPRAS | SUPER_ADMIN |
|---|---:|---:|---:|---:|
| Login, baca sesi sendiri, logout | Ya | Ya | Ya | Ya |
| Dashboard umum | Ya | Ya | Ya | Ya |
| `GET /api/admin/users` | Tidak | Tidak | Tidak | Ya |
| `GET /admin.html` | Tidak | Tidak | Tidak | Ya |
| `POST /api/loans/:loanId/decision` | Tidak | Ya* | Ya* | Tidak |
| Health check dan halaman publik | Ya, tanpa login | Ya | Ya | Ya |

`*` hanya izin pada lapisan role. US-09 wajib menambahkan pemeriksaan penanggung jawab setiap aset, status pengajuan, validasi keputusan/alasan, transaksi, dan audit. US-02 tidak mengimplementasikan route keputusan yang belum ada.

Perubahan role/nonaktif pada database berlaku pada request berikutnya tanpa login ulang. Sesi tidak menyimpan salinan role sebagai otoritas. UI boleh menyembunyikan tautan, tetapi tidak pernah menjadi pengganti pemeriksaan server.

## 3. Middleware dan respons keamanan

- Ekspor factory/middleware dari modul auth yang sudah ada atau modul RBAC kecil; gunakan kembali `auth.resolveSession`. Jangan menduplikasi parsing cookie atau query pengguna.
- `requireAuthentication`: tanpa sesi aktif menghasilkan `401 AUTHENTICATION_REQUIRED`, pesan `Silakan login terlebih dahulu.`
- `requireRole(...roles)`: memastikan sesi lalu mengizinkan hanya role yang disebut. Role salah menghasilkan `403 FORBIDDEN`, pesan `Anda tidak memiliki akses ke fitur ini.`
- Middleware hanya memanggil handler setelah role sah. Tol akses mengembalikan envelope error yang sama dengan US-01, tidak membocorkan data resource, dan tidak menjalankan perubahan database.
- Semua respons terautentikasi/ditolak pada route protected memakai `Cache-Control: no-store`. Jangan mengembalikan password hash, email, token, role akun lain, atau stack trace.
- Route domain berikutnya harus memasang guard sedekat mungkin dengan definisi route sehingga tidak bergantung pada urutan UI. Berikan unit/integration test yang membuktikan handler terproteksi tidak dipanggil untuk role salah.
- Penolakan konsisten untuk GET, POST, dan method lain yang didefinisikan pada route protected; method yang tidak tersedia mengikuti 404/405 standar tanpa membocorkan data.

## 4. Kontrak US-02

### GET / dan /index.html

- Request tanpa sesi valid: `302` ke `/login.html`.
- Request dengan sesi aktif: `302` ke `/dashboard.html`.
- Redirect dilakukan server tanpa menunggu JavaScript. Gunakan `auth.resolveSession` yang sama; akun nonaktif/kedaluwarsa dianggap anonymous.
- Jangan menambahkan data akun pada respons redirect.

### GET /api/admin/users

Hanya `SUPER_ADMIN`. Mengembalikan `200`:

```json
{
  "users": [
    {
      "username": "admin.dummy",
      "displayName": "Akun Dummy Admin",
      "role": "SUPER_ADMIN",
      "unitId": null,
      "isActive": true
    }
  ]
}
```

- Urutkan berdasarkan `username` agar deterministik.
- Field hanya `username`, `displayName`, `role`, `unitId`, `isActive`; tidak ada ID internal, email, password hash, timestamp, atau data unit lain.
- Respons mencerminkan status aktif terkini; endpoint read-only dan tidak mengubah data.
- Tanpa sesi `401 AUTHENTICATION_REQUIRED`; tiga role non-admin `403 FORBIDDEN`.
- Semua variasi respons route ini memakai `Cache-Control: no-store`.

### GET /admin.html

- Tanpa sesi: `302` dengan `Location: /login.html`; body/data admin tidak dikirim.
- Role non-admin: `403` HTML sederhana berbahasa Indonesia dengan tautan kembali ke `/dashboard.html`; tidak ada daftar/detail akun admin.
- Admin: `200` HTML shell admin dari frontend. Data daftar akun hanya diambil kemudian dari `/api/admin/users`.
- Semua respons route ini `Cache-Control: no-store`; `X-Content-Type-Options: nosniff` untuk HTML yang dihasilkan/ditolak server.
- Guard dipasang sebelum `express.static`. Shell HTML disimpan di `frontend/src/private/admin.html`, **di luar** root public static, dan dikirim lewat handler hanya setelah role guard; `admin.js` dan CSS bersama boleh tetap publik selama tidak memuat data admin. Jangan mengandalkan redirect JavaScript atau pencocokan alias filesystem sebagai perlindungan.
- Variasi encoded/dot-segment yang secara leksikal menuju `/admin.html` melewati guard dan handler privat yang sama. Short filename, alternate data stream, trailing suffix, atau path lain yang tidak cocok tidak dapat membuka shell melalui static karena file tersebut tidak ada di public root. Halaman login, dashboard, dan nested path publik mengikuti perilaku static seperti semula.

### POST /api/loans/:loanId/decision

Route keputusan belum memiliki handler bisnis pada US-02. Pasang authentication dan role guard pada batas `POST /api/loans/:loanId/decision` sekarang: tanpa sesi `401`; `UNIT_PEMINJAM`/`SUPER_ADMIN` `403 FORBIDDEN`; `STAFF_LAPANGAN`/`SUPERVISOR_SARPRAS` mendapat `404` standar aplikasi berupa `text/plain` dengan body `Not found`, tanpa membocorkan data pengajuan. US-09 menambahkan handler setelah guard yang sama, tanpa melemahkan guard. Tambahkan route probe ber-spy pada test untuk membuktikan role tidak sah tidak pernah mencapai handler.

## 5. Perilaku UI sementara

**Keputusan owner:** selama frontend masih HTML/CSS/JavaScript native, jangan melakukan redesign atau polishing visual tambahan karena tampilan akan diganti saat migrasi Vue. Pertahankan UI yang sudah ada; perubahan baru dibatasi pada fungsi, keamanan, dan koreksi defect nyata. Review akhir tidak menilai kesetaraan visual 403/login/dashboard/admin, polish CSS, screenshot desain, audit axe, zoom desktop literal, atau kompatibilitas browser di luar smoke yang tersedia.

- `/` dan `/index.html`: redirect server sesuai sesi ke login/dashboard. Halaman login menjadi pintu masuk aplikasi tanpa klik tambahan.
- Login dan dashboard mempertahankan label, autocomplete, identitas sesi, role/unit aktual, logout, serta loading/error/retry yang berfungsi. Tidak ada tautan root yang menimbulkan redirect loop, statistik palsu, atau kontrol fitur domain yang belum tersedia.
- `/dashboard.html`: tautan `Kelola akun` hanya ditampilkan setelah sesi terverifikasi `SUPER_ADMIN`; role lain tidak mendapat tautan admin.
- `/admin.html`: shell berbahasa Indonesia, `h1`, label simulasi, status/error live region, navigasi dashboard/logout. HTML awal tidak menyertakan daftar akun atau credential; shell tetap berada di folder privat.
- JavaScript admin memvalidasi respons `/api/admin/users`, merender data dengan `textContent`, menangani `401/403` dan error jaringan tanpa menyisakan data lama, serta menyediakan empty state. Tabel read-only menampilkan field publik kontrak; data akun tidak disimpan di localStorage/URL.
- Bukti browser Chrome/Edge yang sudah dijalankan menjadi baseline fungsional. Perubahan CSS/aksesibilitas tambahan dan perluasan matrix visual/browser ditunda hingga frontend Vue, kecuali diperlukan untuk memperbaiki bug fungsional atau keamanan.

## 6. Acceptance criteria terukur

1. Anonymous dan ketiga role non-admin yang mengakses `/admin.html` langsung masing-masing mendapat redirect login atau `403`; body tidak memuat data admin. Admin mendapat shell dan dapat memuat daftar akun melalui API.
2. `/api/admin/users` hanya dapat diakses admin; semua role salah mendapat `403` dan anonymous `401`. Body sukses tepat memiliki field publik yang ditetapkan, terurut, dan tidak mengandung rahasia.
3. Matrix test keempat role + anonymous membuktikan otorisasi server konsisten. Spy membuktikan handler/side-effect protected tidak berjalan untuk role tidak sah; role staff/supervisor dapat melewati role guard pada probe keputusan sedangkan peminjam/admin tidak.
4. Role pengguna yang diubah setelah login langsung mengubah hasil request berikutnya; akun nonaktif ditolak. Klaim role pada body/query/header tidak dapat meningkatkan akses.
5. Dashboard hanya menampilkan navigasi admin untuk admin; respons `401/403` admin UI ditangani konsisten dan tanpa menyimpan data akun di localStorage/URL. Login sukses seluruh role masuk dashboard dengan identitas/role/unit aktual.
6. Root tanpa sesi langsung redirect server ke login dan root dengan sesi ke dashboard. Login seluruh role menampilkan identitas/role/unit aktual; admin hanya untuk admin, navigasi admin sesuai role, dan 401/403/error/logout berfungsi tanpa kebocoran data. Protected API/page memakai `no-store`; error memakai pesan dan envelope kontrak. Bukti browser Chrome/Edge yang sudah ada menjadi baseline; **polish visual native, matrix mobile/zoom/aksesibilitas tambahan, dan perluasan browser ditunda sampai Vue sesuai keputusan owner**. Regresi auth US-01, static asset, health, dan 404 tetap lulus.
7. `npm test` dan `npm run lint` lulus, termasuk negative test untuk setiap role dan pemeriksaan tidak ada kebocoran data.
8. README tetap panduan pengguna ringkas: setup, penggunaan, akun dummy, reset, troubleshooting, ringkasan arsitektur monolitik, dan tautan ke dokumen teknis. `docs/architecture.md` memuat stack aktual, batas migrasi Vue/PostgreSQL, struktur request/auth/RBAC/data, dan detail teknis tanpa duplikasi README. Docker smoke dilakukan dengan data sintetis tanpa menghapus volume yang masih diperlukan.
9. Security reviewer dan QA independen mencatat hasil aktual; tidak ada high/critical terbuka. Tiga AC issue #16 dipetakan eksplisit ke bukti HTTP/browser.

## 7. Batas operasional

Guard role bukan pengganti resource ownership. Ketika US-09 mengimplementasikan keputusan, staff/supervisor yang lolos role guard belum otomatis boleh memutuskan semua pengajuan. Store sesi tetap in-memory untuk satu proses development; production membutuhkan session store bersama dan HTTPS sebagaimana US-01.
