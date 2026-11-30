# SPEC — US-01 Login & penyimpanan kata sandi hash

Acuan produk bersama: [`prd.md`](prd.md). Sumber US-01: GitHub issue Andree75/PPPL_InventarisAsset-Peminjaman#12 (dibuka kembali oleh pemilik setelah tertutup tanpa PR/implementasi), dibangun di atas US-00. Stack US-01 tetap Node.js 24 + Express 5 + SQLite dan HTML/CSS/JavaScript native. Rencana Vue/PostgreSQL dibahas melalui ADR terpisah, bukan di story ini.

## 1. Scope

IN: login akun dummy aktif, verifikasi hash scrypt dengan salt, sesi cookie HTTP-only, status sesi, logout, halaman login/dashboard ringkas per peran, pengamanan input/cookie/rate limit sederhana, pengujian backend dan frontend, serta dokumentasi instalasi Docker.

OUT: registrasi/lupa/reset password, SSO, MFA, RBAC endpoint domain (US-02), perubahan password, akun nyata kampus, session store terdistribusi, audit log, deployment production, serta migrasi Vue/PostgreSQL.

## 2. Perilaku dan keamanan

- Login memakai username exact dan password dari akun seed. Hanya `is_active=1` yang berhasil.
- Password tidak pernah disimpan/ditulis sebagai plaintext. Hash yang ada `scrypt$<salt-hex>$<hash-hex>` diverifikasi menggunakan `crypto.scryptSync` dan `timingSafeEqual`; hash malformed ditolak. Login username tidak dikenal tetap melakukan perhitungan dummy yang sebanding untuk mengurangi enumerasi/timing.
- Request JSON maksimal 16 KiB; body harus objek dengan `username` dan `password` string non-kosong (maksimum masing-masing 128 dan 1024 karakter). Kegagalan kredensial/akun nonaktif selalu respons yang sama.
- Sesi memakai token acak minimal 256 bit; hanya SHA-256 token disimpan dalam proses server (Map), bukan token mentah/cookie di database/log. TTL 8 jam sejak login, dibersihkan saat logout/kedaluwarsa. Maksimum 10.000 sesi global; entri kedaluwarsa dibersihkan lalu entri tertua dihapus saat kapasitas penuh. Tidak ada klaim persistensi sesi setelah restart.
- Cookie `campusasset_session`: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=28800`; `Secure` hanya bila `NODE_ENV=production`. Logout meng-expire-kan cookie dan selalu idempoten.
- Endpoint login dibatasi per kombinasi IP + username: 5 kegagalan dalam window 10 menit menyebabkan penolakan sampai window berakhir. Kegagalan malformed body ikut dihitung bila username valid; login sukses mereset counter kombinasi tersebut. State hanya in-memory dan dibatasi/cleanup agar tidak tumbuh tanpa batas. Respons limit tidak membocorkan akun.
- Endpoint API yang memakai cookie menerima hanya `application/json` untuk request ber-body. Origin browser yang ada dan berbeda dari host request ditolak untuk login/logout. Tidak ada CORS lintas origin.
- Response/log tidak memuat password, hash, token sesi, atau stack trace. Query memakai prepared statement. Log error hanya memakai nama/kode generik, tidak `error.message` dari parser atau body request. Respons login/session memakai `Cache-Control: no-store`.
- Redirect UI dilakukan JavaScript ke `/dashboard.html` setelah login sukses; API tetap JSON dan tidak meneruskan URL redirect dari client. Dashboard menyebut peran aktual dari server. Halaman login/dashboard tidak membocorkan akun sebelum autentikasi.

## 3. Kontrak API

Semua error JSON: `{ "error": { "code": "STRING", "message": "STRING" } }`.

### POST /api/auth/login

Body `{ "username": string, "password": string }`.

- `200`: `{ "user": { "username", "displayName", "role", "unitId" } }` + Set-Cookie sesi. `unitId` null untuk admin.
- `400` `VALIDATION_ERROR`: format body/field salah.
- `401` `INVALID_CREDENTIALS`: `Username atau kata sandi salah.` untuk username/password salah dan akun nonaktif.
- `413` `VALIDATION_ERROR`: body melebihi 16 KiB.
- `429` `LOGIN_RATE_LIMITED`: `Terlalu banyak percobaan login. Coba lagi nanti.` + `Retry-After` detik.
- `403` `ORIGIN_NOT_ALLOWED` untuk Origin berbeda; `415` `UNSUPPORTED_MEDIA_TYPE` bila Content-Type bukan JSON.

### GET /api/auth/session

- Tanpa sesi: `200` `{ "authenticated": false }` (tanpa detail akun).
- Dengan sesi valid: `200` `{ "authenticated": true, "user": { "username", "displayName", "role", "unitId" } }`.

### POST /api/auth/logout

- `200` `{ "loggedOut": true }` dan cookie dihapus, baik sesi ada, tidak ada, maupun tidak valid.
- `403`/`415` memakai aturan origin/media yang sama bila request mencoba mengirim body.

Route lain tetap kompatibel dengan US-00; tidak mengimplementasikan proteksi RBAC domain pada story ini.

## 4. UI

- `/` tetap halaman status, menambah tautan jelas ke `/login.html`.
- `/login.html`: satu `h1` CampusAsset, label simulasi, form dengan label terhubung, `autocomplete=username/current-password`, tombol submit, status/error `role=alert`/live region, navigasi keyboard, dan tampilan responsif. JavaScript native mengirim fetch JSON, menangani kegagalan tanpa membawa password ke URL/localStorage, lalu `location.assign('/dashboard.html')` pada sukses.
- `/dashboard.html`: hanya shell dan skrip native. Saat `GET session` belum login, alihkan ke login. Saat login tampilkan sapaan, display name, role yang dipetakan ke Bahasa Indonesia, unit bila ada, dan tombol logout. Logout kembali ke login. Tidak mempercayai data akun dari query/localStorage.
- `/styles.css`, `/login.js`, `/dashboard.js` dipakai bersama dari folder pages yang sama; tanpa CDN/framework/build step.

## 5. Acceptance criteria terukur

1. Login keempat akun seed aktif berhasil, mendapat cookie sesi, dan UI mengarah ke dashboard dengan peran sesuai database.
2. Password salah, username tidak ada, akun nonaktif, body invalid, dan akun valid masing-masing menghasilkan status/pesan sesuai kontrak; dua kasus kredensial gagal tidak membedakan username/password.
3. Database tetap hanya memiliki hash scrypt dengan salt; verifikasi salah tidak menerima password plaintext/hash dan negative test membuktikan `timingSafeEqual` digunakan dengan aman.
4. Session endpoint tidak membocorkan akun saat anonim; cookie valid mengembalikan pengguna yang benar; token acak/tampered/expired ditolak; logout menginvalidasi dan menghapus cookie.
5. Cookie memiliki seluruh atribut §2; login dibatasi setelah lima kegagalan per IP+username; origin/media-type/body-limit ditegakkan.
6. Semua file frontend tersedia langsung, label/input/live region/logout bekerja, dashboard tanpa sesi kembali ke login; tidak ada password/token di localStorage atau URL.
7. Test existing tetap lulus; test baru mencakup happy path seluruh peran, kegagalan, sesi/cookie/logout, hash, rate limit/origin/validasi. `npm test`, `npm run lint` lulus.
8. README menjelaskan prasyarat/instalasi Docker Desktop Windows (WSL2), macOS, Linux, perintah compose/reset/test/troubleshooting, akun dummy login, session in-memory dan batas development. `docker compose config` valid dan smoke Docker mencatat hasil aktual.
9. Security review dan QA independen mencatat temuan serta hasil aktual; tidak ada high/critical finding terbuka saat handoff.

## 6. Batas operasional

In-memory session/rate limit cocok hanya untuk satu proses development dan hilang saat restart. Production memerlukan store bersama, proxy/rate-limit terdistribusi, HTTPS, secret/config hardening, serta RBAC lanjutan. Tidak ada data identitas nyata atau rahasia baru yang dicommit.
