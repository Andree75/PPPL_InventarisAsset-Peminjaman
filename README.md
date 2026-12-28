# CampusAsset

CampusAsset adalah aplikasi web untuk mengelola siklus hidup aset kampus—registrasi, penempatan, mutasi, peminjaman, pemeliharaan, hingga penghapusan—dengan jejak audit lengkap dan akses berbasis peran. Aplikasi ini menyatukan data aset dengan aturan status yang tegas, peminjaman bebas bentrok, dan riwayat mutasi yang dapat ditelusuri.

Proyek ini merupakan studi kasus pendidikan untuk mata kuliah PPPL sekaligus implementasi resmi UISI yang dikembangkan secara berkelanjutan. Panduan ini menjelaskan cara menjalankan aplikasi, menggunakan login, dashboard berbasis peran, halaman admin dengan kontrol ubah peran dan audit log baca-saja, pendaftaran aset bernomor unik, ubah status dan lokasi aset lewat state machine, master ruangan, pencarian aset tersedia, pengajuan peminjaman lewat API, akun dummy, serta pengelolaan data simulasi.

> **Simulasi pendidikan:** seluruh akun dan data bersifat fiktif serta tidak menggunakan data pengguna nyata. Peran dan alur dalam aplikasi merupakan simulasi, bukan representasi struktur atau SOP UISI.

## Prasyarat

Pilih salah satu cara menjalankan aplikasi:

- **Docker (disarankan):** Git, Docker Desktop atau Docker Engine, dan Docker Compose v2.
- **Node.js lokal:** Git, Node.js **24.2 atau lebih baru**, dan pnpm **10.12.4** (`corepack enable`).

### Menyiapkan Docker

- **Windows 10/11:** pasang [Docker Desktop untuk Windows](https://docs.docker.com/desktop/setup/install/windows-install/) dengan backend **WSL2**. Ikuti [panduan instalasi WSL](https://learn.microsoft.com/windows/wsl/install) bila WSL2 belum tersedia, lalu aktifkan *Use the WSL 2 based engine* di pengaturan Docker Desktop.
- **macOS:** pasang [Docker Desktop untuk macOS](https://docs.docker.com/desktop/setup/install/mac-install/) sesuai jenis prosesor (Apple Silicon atau Intel).
- **Linux:** pasang Docker Engine dan plugin Compose dengan mengikuti [dokumentasi resmi Docker](https://docs.docker.com/engine/install/) untuk distribusi yang digunakan.

Jalankan Docker Desktop bila diperlukan, kemudian pastikan Docker siap digunakan:

```bash
docker --version
docker compose version
docker info
```

## Instalasi

Unduh repository dan masuk ke direktorinya:

```bash
git clone https://github.com/Andree75/PPPL_InventarisAsset-Peminjaman.git
cd PPPL_InventarisAsset-Peminjaman
```

### Menjalankan dengan Docker

```bash
docker compose up --build -d
```

Migrasi dan pengisian data awal berjalan otomatis setiap kali aplikasi dimulai (idempoten, data yang sama tidak diduplikasi). Untuk melihat log:

```bash
docker compose logs -f app
```

### Menjalankan dengan Node.js

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm run dev
```

Data awal juga disiapkan otomatis saat server dimulai. Jika dijalankan berulang, data yang sama tidak diduplikasi.

## Menggunakan aplikasi

Buka **http://localhost:3000**. Server langsung mengarahkan Anda: tanpa sesi aktif ke halaman login, dengan sesi aktif ke dashboard.

| Halaman | Alamat | Kegunaan |
|---|---|---|
| Alamat utama | `http://localhost:3000/` | Mengarahkan ke login (belum masuk) atau dashboard (sudah masuk) |
| Login | `http://localhost:3000/login.html` | Masuk dengan akun dummy |
| Dashboard | `http://localhost:3000/dashboard.html` | Profil akun dan fitur yang tersedia untuk peran Anda |
| Pendaftaran aset | `http://localhost:3000/assets.html` | Form pendaftaran aset baru; hanya Staf Lapangan dan Supervisor Sarpras, dibuka lewat kartu **Pendaftaran aset** di dashboard; aset yang baru didaftar bisa diubah status/lokasinya di halaman yang sama |
| Master ruangan | `http://localhost:3000/rooms.html` | Daftar, pencarian, dan filter ruangan untuk semua peran yang sudah login; tambah/ubah/nonaktifkan ruangan hanya Staf Lapangan dan Supervisor Sarpras, dibuka lewat kartu **Master ruangan** di dashboard |
| Aset tersedia | `http://localhost:3000/available.html` | Cari aset yang tersedia pada rentang waktu tertentu; semua peran yang sudah login, dibuka lewat kartu **Aset tersedia** di dashboard |
| Halaman admin | `http://localhost:3000/admin.html` | Daftar akun, ubah peran, dan audit log baca-saja; hanya untuk Super Admin |
| Health check | `http://localhost:3000/api/health` | Status aplikasi dan database |

Setelah login berhasil, dashboard menampilkan nama dan peran akun. Baris **Unit** hanya muncul untuk akun yang memiliki unit—`admin.dummy` tidak memiliki unit sehingga baris itu disembunyikan. Semua peran yang sudah login melihat kartu **Master ruangan** untuk membuka daftar ruangan. Super Admin juga melihat panel **Kelola akun** berisi tautan ke halaman admin; Staf Lapangan dan Supervisor Sarpras juga melihat kartu **Pendaftaran aset** berisi tautan ke halaman registrasi aset. Unit Peminjam dapat melihat dan mencari ruangan, mencari aset tersedia pada rentang waktu tertentu, dan mengajukan peminjaman lewat API (halaman pengajuan belum ada; lihat *Mencoba pengajuan peminjaman*). Gunakan tombol **Keluar** untuk mengakhiri sesi dan kembali ke halaman login.

## Akun dummy

Gunakan password **`CampusAsset!2026`** untuk seluruh akun berikut. Password ini hanya untuk simulasi dan tidak boleh digunakan pada akun nyata.

| Username | Peran | Unit |
|---|---|---|
| `staff.dummy` | Petugas Inventaris (`STAFF_LAPANGAN`) | Unit Dummy Sarpras (`unit-sarpras`) |
| `peminjam.dummy` | Unit Peminjam (`UNIT_PEMINJAM`) | Unit Dummy FTI (`unit-fti`) |
| `supervisor.dummy` | Penanggung Jawab Fasilitas (`SUPERVISOR_SARPRAS`) | Unit Dummy Sarpras (`unit-sarpras`) |
| `admin.dummy` | Admin Sistem (`SUPER_ADMIN`) | — |

### Sesi dan batas login

- Sesi berlaku selama **8 jam** atau sampai pengguna keluar.
- Seluruh sesi berakhir ketika server atau container dimulai ulang; pengguna perlu login kembali.
- Setelah **5 kegagalan login dalam 10 menit** untuk kombinasi IP dan username yang sama, percobaan berikutnya dibatasi sementara.

## Hak akses dan halaman admin

Otorisasi diperiksa di server pada setiap request memakai peran akun dari database—bukan dari cookie, URL, atau JavaScript halaman. Perubahan peran atau status nonaktif langsung berlaku pada request berikutnya tanpa login ulang.

| Halaman / aksi | Unit Peminjam | Staf Lapangan | Supervisor Sarpras | Super Admin |
|---|---:|---:|---:|---:|
| Login, dashboard, dan sesi sendiri | ✅ | ✅ | ✅ | ✅ |
| Pendaftaran aset dan `POST /api/assets` | ❌ | ✅ | ✅ | ❌ |
| Lihat dan cari master ruangan (`GET /api/rooms`, `GET /api/rooms/:id`) | ✅ | ✅ | ✅ | ✅ |
| Tambah, ubah, nonaktifkan, dan aktifkan kembali ruangan (`POST /api/rooms`, `PATCH /api/rooms/:id`) | ❌ | ✅ | ✅ | ❌ |
| Cari aset tersedia pada rentang waktu (`GET /api/assets/available`) | ✅ | ✅ | ✅ | ✅ |
| Ajukan peminjaman dan lihat pengajuan sendiri (`POST /api/loans`, `GET /api/loans/mine`) | ✅ | ❌ | ❌ | ❌ |
| Halaman admin, daftar akun, ubah peran, dan audit log | ❌ | ❌ | ❌ | ✅ |

**Halaman admin** menampilkan username, nama, peran, unit, dan status aktif seluruh akun. Datanya diambil setelah halaman terbuka; HTML awal tidak memuat daftar akun maupun kredensial. Super Admin dapat mengubah peran akun lain lewat pilihan peran per baris, dan membaca **Audit log** di bagian bawah halaman. Audit log bersifat baca-saja: tidak ada tombol untuk mengubah atau menghapusnya, dan server tidak menyediakan rute untuk itu. Pada tahap ini belum ada tambah/hapus akun maupun penonaktifan akun lewat aplikasi.

**Ubah peran** hanya boleh oleh Super Admin. Peran baru langsung berlaku pada request berikutnya tanpa login ulang, dan sistem menolak perubahan yang menghabiskan Super Admin aktif terakhir. Setiap perubahan peran tercatat otomatis di audit log bersama pelaku, waktu, dan nilai sebelum–sesudah.

**Pendaftaran aset** hanya boleh oleh Staf Lapangan dan Supervisor Sarpras (Unit Peminjam dan Super Admin ditolak `403`). Petugas mengisi nama, kategori, lokasi, unit, dan penanggung jawab; **nomor aset dibuat otomatis oleh server** dengan format `AST-NNN` (mis. `AST-001`, `AST-002`) dan dijamin unik oleh server. Aset baru tersimpan dengan status awal `Tersedia`, dan pendaftaran tercatat otomatis di audit log sebagai aksi **Pendaftaran aset** (`ASSET_CREATE`) bersama pelaku dan waktu.

**Ubah status dan lokasi aset** juga hanya boleh oleh Staf Lapangan dan Supervisor Sarpras. Status aset hanya boleh berubah lewat transisi yang valid menurut state machine (`backend/src/transitions.js`): lima transisi manual — `Tersedia → Perbaikan`, `Tersedia → Rusak`, `Perbaikan → Tersedia`, `Perbaikan → Rusak`, `Rusak → Perbaikan` — sedangkan transisi pinjam/kembali (`Tersedia → Dipinjam`, `Dipinjam → …`) hanya lewat alur peminjaman/pengembalian (US-08–US-10) dan ditolak `409` bila dipicu manual. Lokasi hanya boleh diubah saat status `Tersedia`. Setiap perubahan status tercatat di audit log sebagai aksi **Perubahan status aset** (`ASSET_STATUS_CHANGE`) dan setiap perubahan lokasi sebagai **Perubahan lokasi aset** (`ASSET_LOCATION_CHANGE`), bersama pelaku, waktu, dan nilai sebelum–sesudah; perubahan dan event audit-nya ditulis dalam satu transaksi, jadi kegagalan audit membatalkan perubahan.

**Master ruangan** dapat dilihat dan dicari oleh semua peran yang sudah login, tetapi hanya Staf Lapangan dan Supervisor Sarpras yang boleh menambah, mengubah, menonaktifkan, atau mengaktifkan kembali ruangan (Unit Peminjam dan Super Admin ditolak `403` untuk penulisan). Setiap ruangan memiliki nama, lokasi, kapasitas bilangan bulat minimal 1, dan penanggung jawab; `id` berbentuk `room-<slug-nama>` dan kode unik berbentuk `R-NN` dibuat oleh server, bukan diisi klien. Daftar dapat dicari dengan kata kunci pada nama, lokasi, atau kode dan difilter aktif/nonaktif. Ruangan tidak dihapus: ruangan yang dinonaktifkan tetap terlihat pada daftar master bila filter nonaktif/semua dipilih, tetapi tidak muncul sebagai pilihan lokasi aset baru dan tidak dapat dipilih untuk pendaftaran atau pemindahan lokasi aset. Penonaktifan tetap diizinkan bila ruangan masih berisi aset; aset tersebut tidak dipindah otomatis. Penambahan, perubahan, penonaktifan, dan pengaktifan kembali masing-masing tercatat di audit log sebagai `ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DEACTIVATE`, dan `ROOM_REACTIVATE`, bersama pelaku, waktu, dan nilai sebelum–sesudah dalam transaksi yang sama dengan perubahannya.

**Pengajuan peminjaman** hanya boleh oleh Unit Peminjam (peran lain ditolak `403`, tanpa sesi `401`) dan saat ini tersedia lewat API `POST /api/loans`; halaman pengajuan belum ada. Satu pengajuan memuat satu aset (`assetId`), tujuan (`purpose`, maks 256 karakter), dan rentang `startAt`–`endAt` ISO 8601 berzona eksplisit. Pengaju dan unit diambil dari sesi/data akun di server, tidak pernah dari body. Rentang lampau ditolak `400`. Pengajuan diterima hanya bila aset berstatus `Tersedia` dan tidak ada peminjaman pemblokir (`MENUNGGU`, `DISETUJUI`, `DISERAHKAN`) yang beririsan; rentang yang bersentuhan persis di ujung tidak bentrok, sedangkan bentrok atau aset tidak tersedia dijawab `409` tanpa membocorkan identitas pengaju lain. Pengajuan yang diterima berstatus awal `MENUNGGU`, tidak mengubah status aset, dan tercatat di audit log sebagai `LOAN_CREATE`. Peminjam melihat pengajuannya sendiri lewat `GET /api/loans/mine` (terbaru dulu). Cek bentrok dan penulisan berjalan dalam satu transaksi eksklusif, sehingga dua pengajuan paralel untuk aset dan rentang yang sama menghasilkan tepat satu yang berhasil.

Keputusan peminjaman (setujui/tolak) belum berfungsi pada tahap ini (menunggu US-09), begitu juga serah terima dan pengembalian (US-10). Matriks rute lengkap, kode status, dan catatan keamanan ada di [`docs/architecture.md`](docs/architecture.md).

### Mencoba akses admin

1. Masuk sebagai `admin.dummy` (password `CampusAsset!2026`).
2. Buka **Kelola akun** dari dashboard, atau langsung `http://localhost:3000/admin.html`. Daftar akun muncul di tabel.
3. Keluar, lalu masuk sebagai `staff.dummy`. Tautan **Kelola akun** tidak muncul.
4. Buka langsung `http://localhost:3000/admin.html`. Server menjawab **403** dengan halaman "Akses ditolak" dan tautan kembali ke dashboard—bukan halaman admin.
5. Tanpa login (jendela privat atau setelah keluar), buka alamat yang sama. Server mengalihkan ke `/login.html`.

Daftar akun hanya berisi field publik (username, nama, peran, unit, status aktif); tidak ada password, email, maupun ID internal. Halaman admin disimpan di luar static root (`frontend/dist/private/admin.html`, hasil build dari `apps/web-ele/admin.html`) dan hanya dikirim setelah pemeriksaan peran: varian penulisan path admin tetap dijaga (anon dialihkan ke login, non-admin ditolak), sedangkan alias nama file dan path turunan seperti `/admin.html/…` berakhir `404`. Detail perilaku dan matriks pengujian ada di **[`docs/architecture.md`](docs/architecture.md)**.

### Mencoba ubah peran dan audit log

1. Masuk sebagai `admin.dummy`, lalu buka halaman admin.
2. Pada baris `peminjam.dummy`, pilih peran lain dan tekan **Simpan peran**. Baris berubah dan tabel **Audit log** di bawahnya menampilkan satu entri baru berisi pelaku `admin.dummy`, aksi **Perubahan peran pengguna**, dan nilai sebelum–sesudah.
3. Coba ubah peran `admin.dummy` (Super Admin aktif terakhir). Server menolak dengan pesan bahwa minimal satu Super Admin harus tersisa; tidak ada entri audit baru.
4. Filter audit log memakai **Jenis entitas** `USER`, `ASSET`, atau `ROOM`, dan opsional **ID entitas**.

Audit log tidak dapat diubah atau dihapus dari aplikasi. Reset database development menghapus seluruh isinya—itu operasi developer, bukan fitur aplikasi (lihat bagian *Mengelola data awal*).

### Mencoba pendaftaran aset

1. Masuk sebagai `staff.dummy` atau `supervisor.dummy` (password `CampusAsset!2026`), lalu buka dashboard.
2. Pada kartu **Pendaftaran aset**, tekan **Daftarkan aset**. Isi nama, kategori, lokasi, unit, dan penanggung jawab, lalu tekan simpan. Halaman menampilkan nomor aset yang dibuat (mis. `AST-001`) dan status awal `Tersedia`.
3. Masuk sebagai `admin.dummy`, lalu buka halaman admin dan filter audit log memakai **Jenis entitas** `ASSET`. Entri baru berisi pelaku pendaftar, aksi **Pendaftaran aset**, dan nilai seluruh field aset.
4. Coba simpan dengan satu field wajib kosong. Server menolak dengan pesan yang menyebut field yang kurang, dan tidak ada aset baru yang tersimpan.
5. Coba buka halaman pendaftaran sebagai `peminjam.dummy` atau `admin.dummy`. Kartu **Pendaftaran aset** tidak tampil di dashboard, dan `POST /api/assets` dijawab `403`.

### Mencoba ubah status dan lokasi aset

1. Masuk sebagai `staff.dummy` atau `supervisor.dummy` (password `CampusAsset!2026`), buka dashboard, lalu tekan **Daftarkan aset** dan daftarkan satu aset (lihat langkah di atas). Di bawah form, blok aset yang baru didaftar menampilkan status `Tersedia` beserta kontrol **Ubah status dan lokasi**.
2. Pada kontrol status, pilih **Perbaikan** lalu simpan. Halaman menampilkan status baru `Perbaikan` dan tautan ke audit log.
3. Coba ubah lokasi selagi status `Perbaikan`. Kontrol lokasi tidak tampil — hanya keterangan bahwa aset hanya bisa pindah lokasi saat tersedia.
4. Ubah status kembali ke **Tersedia**, lalu ubah lokasi ke ruangan lain. Halaman menampilkan lokasi baru.
5. Masuk sebagai `admin.dummy`, buka halaman admin dan filter audit log memakai **Jenis entitas** `ASSET`. Entri baru berisi aksi **Perubahan status aset** dan **Perubahan lokasi aset** beserta pelaku dan nilai sebelum–sesudah.
6. Coba ubah status sebagai `peminjam.dummy` atau `admin.dummy`. Server menjawab `403`.


### Mencoba master ruangan

1. Masuk sebagai `staff.dummy` atau `supervisor.dummy` (password `CampusAsset!2026`), lalu buka kartu **Master ruangan** di dashboard. Daftar ruangan tampil beserta kode, nama, lokasi, kapasitas, penanggung jawab, dan status aktif.
2. Tambahkan ruangan sintetis dengan nama, lokasi, kapasitas, dan penanggung jawab. Halaman menampilkan ruangan baru dengan kode `R-NN` yang dibuat server dan tautan ke audit log.
3. Cari memakai sebagian nama, lokasi, atau kode ruangan. Hasil hanya memuat ruangan yang cocok; ubah filter aktif/nonaktif untuk memeriksa daftar yang ditampilkan.
4. Ubah nama, lokasi, kapasitas, atau penanggung jawab ruangan tersebut, lalu simpan. Daftar menampilkan nilai baru.
5. Nonaktifkan ruangan dan konfirmasi. Ruangan berlabel **Nonaktif**, tidak tampil pada filter aktif, dan tidak muncul sebagai pilihan lokasi pada form pendaftaran aset; ruangan tetap tampil bila filter nonaktif atau semua dipilih. Aktifkan kembali untuk mengembalikannya ke daftar aktif.
6. Masuk sebagai `admin.dummy`, buka halaman admin, lalu filter audit log memakai **Jenis entitas** `ROOM`. Entri `ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DEACTIVATE`, dan `ROOM_REACTIVATE` tampil beserta pelaku dan nilai sebelum–sesudah.
7. Masuk sebagai `peminjam.dummy`. Daftar dan pencarian ruangan dapat dibuka, tetapi kontrol tambah/ubah/nonaktifkan tidak tersedia dan penulisan ke API dijawab `403`.

### Mencoba pengajuan peminjaman (API)

Halaman pengajuan belum ada, jadi langkah ini memakai API langsung. Langkah smoke lengkapnya ada di [`docs/architecture.md`](docs/architecture.md) §6 dan **belum dijalankan**; hasil aktualnya menunggu verifikasi pengguna.

1. Masuk sebagai `peminjam.dummy` (password `CampusAsset!2026`), lalu cari aset bebas lewat kartu **Aset tersedia** atau `GET /api/assets/available` dengan rentang waktu ke depan.
2. Ajukan peminjaman aset tersebut lewat `POST /api/loans` dengan `assetId`, `purpose`, `startAt`, dan `endAt` di masa depan. Server menjawab `201` dengan status `MENUNGGU`.
3. Ajukan lagi aset yang sama pada rentang beririsan. Server menjawab `409` karena bentrok; rentang yang bersentuhan persis di ujung rentang pertama diterima.
4. Periksa `GET /api/loans/mine`. Pengajuan tampil di daftar milik sendiri, terbaru dulu.
5. Masuk sebagai `admin.dummy` dan periksa audit log dengan filter entitas `LOAN` lewat API. Entri `LOAN_CREATE` tampil beserta pelaku dan nilai pengajuan. Validator audit di frontend belum mengenal aksi ini, jadi tampilan audit log di halaman admin untuk event tersebut adalah follow-up tersendiri.
6. Coba mengajukan sebagai `staff.dummy` atau `admin.dummy`. Server menjawab `403`; tanpa sesi dijawab `401`.

### Batas tahap saat ini

- **Bukan seluruh fitur PRD.** Yang tersedia baru login, dashboard, halaman admin (daftar akun, ubah peran, audit log baca-saja), fondasi audit log, **pendaftaran aset** (form + nomor unik + audit `ASSET_CREATE`), **ubah status/lokasi aset** (state machine + audit `ASSET_STATUS_CHANGE` / `ASSET_LOCATION_CHANGE`), **master ruangan** (daftar/cari/filter, tambah/ubah, nonaktif/aktif kembali, audit `ROOM_*`), **pencarian aset tersedia** pada rentang waktu, dan **pengajuan peminjaman lewat API** (status awal `MENUNGGU`, bentrok ditolak `409`, audit `LOAN_CREATE`). Halaman pengajuan, persetujuan/penolakan (US-09), serah terima/pengembalian (US-10), peminjaman ruangan, pemeliharaan, dan halaman riwayat aset belum ada; aplikasi ini belum siap produksi.
- **Halaman admin belum lengkap.** Tidak ada tambah/hapus akun maupun penonaktifan akun lewat aplikasi. Audit log hanya bisa dibaca, bukan diubah atau dihapus.
- **Reset menghapus audit.** `pnpm run db:reset` (atau reset di Docker) mengosongkan database development termasuk seluruh audit log. Itu operasi developer, bukan fitur aplikasi.
- **Peran bukan kepemilikan.** Staf Lapangan dan Supervisor Sarpras belum boleh memutuskan peminjaman apa pun; batas itu baru ditegakkan di US-09.
- **Tampilan Vue/Vben aktif.** Login memakai referensi thumbnail Figma dua panel; dashboard dan admin memakai fondasi Vue Vben Admin v5.5.9. Pendaftaran aset, master ruangan, dan pencarian aset tersedia sudah aktif; pengajuan peminjaman baru tersedia lewat API, halamannya belum ada.
- **Satu proses saja.** Sesi dan penghitung login disimpan di memori proses, sehingga semua sesi berakhir saat server/container dimulai ulang dan tidak dibagi antar-instance. Deployment produksi membutuhkan session store bersama dan HTTPS.

## Memverifikasi instalasi

Gate resmi setiap pull request adalah **GitHub Actions quality gate** (`.github/workflows/quality-gate.yml`), yang berjalan otomatis pada push ke `main`, setiap pull request, dan pemicu manual (`workflow_dispatch`). Isinya backend test, frontend test, lint, dan build frontend. Merge hanya sesudah check **Test, lint, and build** hijau; gate manual lewat Docker tidak lagi wajib.

Perintah yang sama tetap bisa dijalankan lokal dari checkout:

```bash
pnpm run test:frontend # 42 test kontrak klien API/auth/admin/aset/status-lokasi/ruangan/ketersediaan
pnpm test            # 149 test backend
pnpm run lint
pnpm build
docker compose config
```

Test memakai database sementara sehingga tidak menyentuh data developer. Untuk smoke test akses admin, detail kontrak API, status kode, dan catatan keamanan, lihat **[`docs/architecture.md`](docs/architecture.md)**.

## Arsitektur singkat

CampusAsset adalah **monolit Node.js**: satu proses Express 5 melayani API dan hasil build Vue 3 + Vue Vben Admin 5.5.9, dengan database SQLite satu file lewat `node:sqlite`. Frontend dibundel Vite sebagai multi-page `login.html`, `dashboard.html`, dan `admin.html`; halaman registrasi aset adalah route Vue `/assets.html` di layout basic yang dibuka lewat kartu Pendaftaran aset di dashboard, halaman master ruangan adalah route Vue `/rooms.html` yang dibuka lewat kartu Master ruangan, dan pencarian aset tersedia adalah route Vue `/available.html`; pengajuan peminjaman tersedia lewat API `POST /api/loans` dan `GET /api/loans/mine` tanpa halaman. URL existing tetap dipertahankan. Perubahan data penting—perubahan peran akun, pendaftaran aset baru, perubahan status dan lokasi aset, perubahan master ruangan, serta pengajuan peminjaman—dicatat ke tabel `audit_events` yang append-only dalam transaksi yang sama dengan perubahannya. Tidak ada database server, worker, atau cache eksternal; sesi dan penghitung login disimpan di memori proses.

```
apps/web-ele/           sumber aplikasi Vue, router, views, store, entry HTML
packages/ internal/     fondasi Vue Vben Admin v5.5.9 (MIT)
backend/src/            server.js · app.js · config.js · audit.js · transitions.js · auth/ · db/
scripts/build-frontend.js  memisahkan output publik dan private
frontend/dist/pages/    login · dashboard · aset · ruangan · ketersediaan publik (static root)
frontend/dist/private/  admin.html (hanya lewat route Super Admin)
```

Build produksi wajib dijalankan sebelum server lokal pertama kali. PostgreSQL belum dimigrasikan. Rincian struktur, rute, matriks akses, dan batas keamanan ada di **[`docs/architecture.md`](docs/architecture.md)**; ADR awal stack ada di [`docs/adr/ADR-001-stack.md`](docs/adr/ADR-001-stack.md).

## Konfigurasi opsional

Untuk menjalankan aplikasi secara lokal, salin contoh konfigurasi:

```bash
cp .env.example .env
```

Di PowerShell:

```powershell
Copy-Item .env.example .env
```

Pengaturan yang tersedia:

| Variabel | Nilai awal | Kegunaan |
|---|---|---|
| `PORT` | `3000` | Port HTTP aplikasi lokal |
| `DATA_DIR` | `data` | Direktori penyimpanan data lokal |
| `DB_PATH` | `data/campusasset.sqlite` | Lokasi database SQLite; aktifkan barisnya di `.env` untuk mengubahnya |
| `NODE_ENV` | `development` | Mode aplikasi; biarkan `development` untuk penggunaan lokal |

File `.env` bersifat lokal dan tidak perlu dibagikan. Setelan di tabel ini hanya berlaku untuk Node.js lokal: Docker Compose tidak membaca `.env` dan tidak meneruskan variabel apa pun ke container. Container selalu memakai port `3000` dan `NODE_ENV=development` dari image, dengan database di volume `/app/data`.

> Jangan menggunakan `NODE_ENV=production` melalui HTTP lokal. Mode tersebut menonaktifkan data awal otomatis dan mewajibkan koneksi HTTPS untuk cookie sesi.

## Mengelola data awal

Data simulasi mencakup unit, akun, ruangan, aset, dan contoh peminjaman. Seluruhnya bersifat fiktif.

### Menambahkan data awal yang belum ada

Perintah berikut aman diulang tanpa menduplikasi data:

```bash
# Node.js lokal
pnpm run seed

# Docker (gambar harus hasil `docker compose up --build`, dan butuh akses registry saat pertama dipanggil)
docker compose exec app pnpm run seed
```

### Mengembalikan database ke kondisi awal

> **Perhatian:** reset menghapus database development, termasuk seluruh perubahan data lokal **dan seluruh audit log**, kemudian membuat ulang data simulasi.

Hentikan server Node.js lokal sebelum menjalankan reset:

```bash
pnpm run db:reset
pnpm run dev
```

Untuk Docker, hentikan container dulu agar proses tidak menulis ke database yang sudah dihapus:

```bash
docker compose stop app
docker compose run --rm app pnpm run db:reset
docker compose start app
```

## Menghentikan aplikasi

Jika aplikasi dijalankan dengan Node.js, tekan **Ctrl+C** di terminal server.

Untuk Docker:

```bash
# Menghentikan container dan mempertahankan data
docker compose down

# Menghentikan container dan menghapus seluruh data di volume
docker compose down -v
```

Nama volume Docker mengikuti nama direktori repository. Gunakan `docker volume ls` untuk melihat volume yang tersedia. Jangan menggunakan `down -v` jika data masih diperlukan.

## Troubleshooting

| Masalah | Solusi |
|---|---|
| `docker: command not found` | Pastikan Docker sudah dipasang, lalu buka terminal baru dan ulangi `docker --version`. |
| `Cannot connect to the Docker daemon` atau `open //./pipe/docker_engine` | Jalankan Docker Desktop dan tunggu sampai engine siap, kemudian periksa `docker info`. |
| `WSL 2 installation is incomplete` | Jalankan `wsl --update` di PowerShell sebagai Administrator dan ikuti petunjuk instalasi WSL. Mulai ulang komputer jika diminta. |
| Port 3000 sudah digunakan | Hentikan aplikasi yang memakai port tersebut. Untuk Docker, alternatifnya ubah pemetaan menjadi `"3001:3000"` di `docker-compose.yml`, lalu buka `http://localhost:3001`. |
| `/api/health` menghasilkan `503` | Periksa log dengan `docker compose logs app` atau log terminal Node.js. Pastikan tidak ada proses lain yang mengunci database. Gunakan reset hanya jika seluruh perubahan data lokal memang boleh dihapus. |
| Login menghasilkan `401` | Periksa kembali username dan password pada tabel akun dummy. Username peka terhadap huruf besar dan kecil. |
| Login menghasilkan `429` | Tunggu sampai batas waktu 10 menit berakhir, lalu coba kembali dengan kredensial yang benar. Memulai ulang server/container juga menghapus penghitung sementara dan seluruh sesi aktif. |
| Setelah login kembali ke halaman login | Buka aplikasi melalui `http://localhost:3000`, izinkan cookie untuk situs lokal, dan pastikan `NODE_ENV` tetap `development` saat menggunakan HTTP. |
| Halaman admin dialihkan ke login padahal sudah masuk | Sesi berakhir (server dimulai ulang) atau akun dinonaktifkan. Login ulang sebagai `admin.dummy`. |
| `/admin.html` atau `/api/admin/users` menjawab `403` | Akun yang dipakai bukan Super Admin. Hanya `admin.dummy` yang boleh membuka daftar akun; ini perilaku yang benar. |
| Perubahan kode tidak muncul di Docker | Bangun ulang container dengan `docker compose up --build -d`. |
| `database is locked` | Hentikan proses lain yang menggunakan database yang sama. Jangan menjalankan server Node.js lokal dan container secara bersamaan dengan database yang sama. |
| Data hilang setelah `docker compose down -v` | Perintah tersebut memang menghapus volume database. Jalankan aplikasi kembali untuk membuat data simulasi awal; perubahan data yang telah dihapus tidak dapat dipulihkan melalui aplikasi. |
