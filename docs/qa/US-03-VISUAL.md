# Review Visual FINAL — US-03 PR #36 (T-309)

- **Commit yang direview: `089c9df`** — "fix(us-03): restyle admin and dashboard with Vben template components", branch `fix/15-visual-vben` (sudah di-push, remote tracking sama). PR: #36.
- **Verdict: PASS WITH NITS** — 0 blocker, 0 high, 3 medium, 5 low, 4 nit. Kontrak fungsional dan seluruh id DOM aman. Rekomendasi: **boleh merge**, dengan 3 temuan medium (2 kontras WCAG AA + 1 affordance scroll tabel di layar sempit) dikerjakan sebagai PR follow-up kecil (±10 baris CSS), bukan alasan menahan merge.
- Diff terhadap commit review sebelumnya: **4 file, semuanya `apps/web-ele`**, +243/−65 (`git diff --stat 0645836 089c9df`):

| File | Δ |
|---|---|
| `views/dashboard/index.vue` | +170/−? (Workbench header, `AnalysisOverview` KPI, `WorkbenchQuickNav`, Profil `ElDescriptions`, kartu aksi) |
| `views/admin/index.vue` | +103/−? (judul halaman + KPI, `ElCard` daftar akun & audit, `ElTable`/`ElSelect`/`ElInput`/`ElForm`, tombol) |
| `layouts/basic.vue` | 3 (tombol Keluar pakai ikon) |
| `styles.css` | +32 (hierarki tombol Element Plus, warna teks tag, focus-visible) |

Terhadap basis pra-PR, **`884ac76..089c9df` = 5 file, semuanya `apps/web-ele`**, +377/−172:

| File | Δ (vs `884ac76`) | Isi |
|---|---|---|
| `src/bootstrap.ts` | +4 | daftar `element-plus/dist/index.css` + `useElementPlusDesignTokens()` |
| `src/layouts/basic.vue` | +28/−? | slot header (`session-status`, `logout-button` berikon, `logout-error`), skip-link `#__vben_main_content` |
| `src/styles.css` | +88/−? | reset global dihapus; override tombol/tag/focus-visible |
| `src/views/admin/index.vue` | +268/−? | KPI + `ElCard`/`ElTable`/`ElSelect`/`ElInput`/`ElForm`, tombol, `resetAuditFilter` |
| `src/views/dashboard/index.vue` | +161/−? | header workbench, `AnalysisOverview` KPI, `WorkbenchQuickNav`, Profil `ElDescriptions`, kartu aksi |

Dari jumlah itu, **4 file terakhir yang berubah di `089c9df`** (+243/−65 vs `0645836`): `dashboard/index.vue` (+170), `admin/index.vue` (+103), `layouts/basic.vue` (3), `styles.css` (+32).

- Reviewer: QA independen. Hanya menulis file ini; **tidak mengubah kode, tidak commit/push/merge**.

## 0. Metode & integritas bukti

- **Build bersih di worktree terpisah**: `git worktree add --detach %TEMP%\campus-t309 089c9df` → `pnpm --filter @campusasset/web build` (vite, 15,3 s, hanya warning chunk `basic-*.js` 434 kB) → `node scripts/build-frontend.js`. Working tree developer tidak disentuh.
- Kegagalan `EPERM` pada `build-frontend.js` muncul sekali lalu sukses saat diulang — ini **known non-blocker Windows**, bukan defect PR.
- **Server ephemeral** `127.0.0.1:56828` + **DB temp sendiri** (`migrate` + `seed`, NODE_ENV=development). Port 3000, container/volume `ca-audit2`/`pp-masq`, dan data developer tidak disentuh.
- Browser: Chrome (channel `chrome`, Playwright), viewport **1440×900** dan **390×844**.
- **Screenshot: `C:\Users\Dimas\AppData\Local\Temp\opencode\t309\` (17 berkas PNG, di luar repo).**

## 1. Hasil cek 5 hal yang diminta
| # | Yang diminta | Hasil | Bukti |
|---|---|---|---|
| 1 | Hierarki tombol jelas + hover/active/disabled + kontras AA | **LULUS** (hierarki & state), **1 catatan**: kontras teks alert error gagal AA | Aksi utama `Terapkan filter`/`Buka kelola akun`: terisi brand `rgb(181,43,25)` (#b52b19), teks putih, **kontras 6,32:1**. Hover `rgb(142,29,15)`, active `rgb(117,23,12)` — terukur. `Simpan peran` = primary **plain** per baris: bg `rgb(251,236,233)`, teks brand, **5,5:1**, hover `rgb(246,218,211)`. `Reset filter`/`Coba lagi`/`Keluar` = default berborder `rgb(228,228,231)`, teks `rgb(50,54,57)`, **12,19:1**. Disabled `Reset filter`: `is-disabled`, `opacity .6`, `cursor:not-allowed` (kontras 2,3:1 — dikecualikan WCAG untuk komponen nonaktif). Semua tombol radius 6 px, tinggi 36 px. |
| 2 | Kerapian layout 1440×900 & 390×844, KPI, tabel bisa digulir | **LULUS** dengan 1 catatan (affordance scroll) | 1440: `h1` kiri 84 px, KPI kiri 84 px kanan 1416 px, kartu kiri 84/kanan 1416 → **rata sempurna**; jarak h1→KPI 48 px, KPI→kartu 24 px. KPI 4 kolom × 321 px, tidak terpotong (`clipped:false`). Dashboard: grid 654+654 px, gap 24 px, kanan KPI = kanan section (1416). 390: KPI turun 1 kolom, tanpa overflow halaman (`scrollWidth - innerWidth = 0`) di semua halaman. Tabel: **bisa digulir** — `.el-scrollbar__wrap` 316/1010 px `overflow:auto`; `scrollLeft` 0→500 berhasil di-set, dan Tab ke kontrol per baris menggeser container ke 617 px (kontainer ikut menggulir saat fokus masuk). |
| 3 | Semua id DOM kontrak US-03 masih ada | **LULUS — 0 hilang** | Terverifikasi di DOM runtime: `users-heading`, `users-table-region`, `users-body`, `audit-heading`, `audit-table-region` (muncul setelah 1 event), `retry-button`, `audit-retry-button`, `role-error`, `audit-error`, `empty-state`, `audit-empty-state`, `admin-status`, `role-status`, `audit-status`, `session-retry-button`, `logout-button`, `account`, `display-name`, `role`, `unit`, `unit-row`, `future-feature`, `admin-feature`. `role-<username>` per baris juga ada (`role-admin.dummy`, `role-peminjam.dummy`, …). Perbandingan id statis source `884ac76` vs `089c9df`: 38 kemunculan, **0 hilang, 0 bertambah**. |
| 4 | a11y: role/aria-live/aria-busy/tabindex/skip-link/label | **LULUS** | `role="status"` + `aria-live="polite"` pada `session-status`, `admin-status`, `role-status`, `audit-status`; `role="alert"` terukur pada `role-error` & `audit-error`; `:aria-busy` pada kedua `ElCard`; `#users-table-region` `tabindex="0"` + `role="region"` + `aria-label`. **Skip-link: Tab pertama = `A.skip-link` ("Lewati ke konten utama", href `#__vben_main_content`, terlihat di top 8 px), Enter → fokus pindah ke `MAIN#__vben_main_content`.** Urutan Tab: skip-link → sidebar → `logout-button` → avatar → `users-table-region` → kontrol per baris. Label form: `Peran baru untuk <username>` terhubung lewat `for` ke combobox. `#role-error` `tabindex="-1"` dan **fokus berpindah ke alert** saat 409. |
| 5 | Kontrak fungsional tidak berubah | **LULUS** | 401: `/admin.html` tanpa sesi → `302 /login.html`, dan di klien `401` → `/login.html`. 403: staff → `403 {"code":"FORBIDDEN","message":"Anda tidak memiliki akses ke fitur ini."}` untuk `GET /api/admin/users` maupun PATCH peran. 404: PATCH user tak dikenal → `404`, **jumlah event audit tidak bertambah** (1 → 1). No-op: PATCH peran yang sama → `200` tanpa event baru. Pesan 409 **persis** `Minimal satu Super Admin harus tersisa.` Audit read-only: `PUT`/`DELETE /api/admin/audit` → `404`. Ubah peran nyata: live region `Peran peminjam.dummy berhasil disimpan.` + tepat 1 event audit (`role` · Unit Peminjam → Supervisor Sarpras). |

## 1.1 Verifikasi prediksi dari review v1 (0645836 → 089c9df)

Tech lead menduga beberapa temuan v1 masih ada di v2. Hasil cek ulang apa adanya:

| Temuan v1 | Prediksi | Hasil di `089c9df` |
|---|---|---|
| M2 header tabel 3,08:1 | masih | **Masih.** `styles.css` v2 hanya menambah override `--el-tag-*` dan `.el-button*`; `--el-table-header-text-color` tidak disentuh. Terukur tetap `rgb(144,147,153)` di atas putih = **3,08:1**. |
| M3 teks alert 409 3,28:1 | masih | **Masih.** `ElAlert` light-error tidak di-override; terukur `rgb(255,56,96)` di `rgb(255,245,247)` = **3,28:1**. |
| M1 `tabindex=0` tapi scroll internal EP | masih | **Masih.** Region tetap `tabindex="0"` + `role="region"`; fokus di region lalu ArrowRight/End → `scrollLeft` tetap 0 (tab stop sia-sia). Bar horizontal `display:none`, tinggi 0. |
| M4 kolom Username pecah kata | mungkin beres (130→140) | **Beres.** `supervisor.dummy` utuh satu baris di 1440 maupun 390; tidak ada pemecahan token di tengah kata. |
| L1 avatar menempel tepi kanan | mungkin berubah | **Masih.** Layout v2 memindahkan header ke dalam konten, tetapi slot header tetap `gap 0` ke tepi: `headerRight - avatarRight = 0` px, lingkaran avatar terpotong di 1440 dan 390. |
| L3 dua kartu dashboard beda tinggi | mungkin berubah | **Berubah bentuk, bukan hilang.** Profil Anda 215 px vs kolom kanan 371 px di 1440, karena kolom kanan memang berisi dua kartu bertumpuk dengan `items-start`. Tidak ada konten terpotong → sekarang nit, bukan low. |
| L4 konten menempel breadcrumb | mungkin berubah | **Beres.** `#account` / halaman admin memakai `p-4 lg:p-6`, jadi ada jarak 24 px dari garis header; terukur `h1Top 74`, padding konten 24 px. |
| L2 `aria-describedby` tidak sampai ke DOM | (tidak disebut) | **Masih.** Terukur `null` pada input, wrapper, dan root `.el-select` — `ElSelect` tetap tidak meneruskan atribut. |
| L4→`/styles.css` 404 di halaman 403 | (tidak disebut) | **Masih, dan memang pre-existing.** `backend/src/app.js:299` sudah menautkan `/styles.css` sejak `884ac76`; di luar 4 file PR. |
| N1 `.status:empty` | cek kelas `#session-status` | **Masih.** `#session-status` di v2 berkelas `m-0 text-xs text-muted-foreground` — **tidak ada** kelas `status`, jadi aturan `.status:empty{display:none}` tidak berlaku dan elemen kosong tetap menjadi flex item yang memakan jarak 8 px. |

Catatan angka id: di source `apps/web-ele/src` ada **38 kemunculan id statis** (23 di antaranya id kontrak US-03), ditambah 1 id dinamis `role-<username>` per baris tabel.

## 1.2 Hitung ulang token a11y & panggilan API di `089c9df`

| Token | `884ac76` | `089c9df` | Catatan |
|---|---|---|---|
| `aria-live="polite"` | 4 | 4 | sama, pada 4 live region |
| `role="status"` | 4 | 4 | sama |
| `aria-busy` | 2 | 2 | sama, pada kedua `ElCard` |
| `role="alert"` (eksplisit) | 4 | 1 | `logout-error`; tiga kotak error lain pindah ke `ElAlert`, yang merender `role="alert"` sendiri (terukur di DOM) — **bukan regresi, hanya dicatat** |
| `aria-atomic` | 7 | 4 | hilang dari 3 kotak error karena `ElAlert` tidak meneruskannya; **dicatat, bukan temuan** (tiap kotak hanya satu simpul teks utuh) |
| `tabindex="-1"` | — | 5 | fokus programatik ke heading & kotak error |

Perbedaan perilaku yang perlu dicatat (di luar presentasi):

1. **Dashboard admin sekarang mengambil ringkasan** untuk KPI: `apiRequest('/admin/users')` + `listAudit()` (`views/dashboard/index.vue:61–62`), hanya berjalan bila `authStore.isAdmin` (`:89`, dan `watch` di `:91`), dengan `401` → `location.replace('/login.html')` (`:75`) dan kegagalan lain → `ElAlert` "Ringkasan akun tidak dapat dimuat.". Diverifikasi: akun staff **tidak** memicu request admin (console bersih, tanpa 403). Sifatnya read-only dan tidak mengubah kontrak 401/403.
2. **Tombol `Reset filter` baru** (`resetAuditFilter`) yang mengosongkan filter lalu memuat ulang audit — menambah jalur no-op yang aman.

## 2. Temuan berprioritas

Tingkat: **blocker / high / medium / low / nit**. Tidak ada blocker dan tidak ada high.

| # | Tingkat | Temuan (bahasa awam) | Lokasi | Bukti |
|---|---|---|---|---|
| **M1** | medium | **Teks judul kolom tabel terlalu pudar.** Warna `rgb(144,147,153)` di atas putih = **3,08:1**, di bawah target AA 4,5:1 untuk teks 14 px. Background header juga putih sama dengan isi tabel, jadi judul kolom menyatu dengan baris data dan sulit dipindai. | `styles.css` (tidak ada override `--el-table-header-text-color`/`--el-table-header-bg-color`); `views/admin/index.vue` ElTable | Terukur di `03-admin-1440.png`, `05-admin-after-rolechange.png` |
| **M2** | medium | **Teks kotak error 409 terlalu pudar.** `rgb(255,56,96)` di atas `rgb(255,245,247)` = **3,28:1**, di bawah AA. Pesan penting "Minimal satu Super Admin harus tersisa." jadi paling sulit dibaca justru saat dibutuhkan. | `ElAlert` di `views/admin/index.vue` (default light-error Element Plus) | Terukur di `06-admin-409.png` |
| **M3** | medium | **Tabel di layar sempit bisa digulir tapi tidak terlihat bisa digulir.** Di 390 px tabel 1010 px di dalam kotak 316 px: kontainer benar-benar bisa menggulir (`overflow:auto`, `scrollLeft` bisa dipindah, ikut bergeser saat Tab masuk), tetapi **scrollbar tidak ditampilkan** (`.el-scrollbar__bar.is-horizontal` `display:none`, tinggi 0) dan `#users-table-region` (`tabindex="0"`, `aria-label` "dapat digulir horizontal") **tidak bergerak** dengan ArrowRight/End (`scrollLeft` tetap 0). Akibatnya kolom Peran/Unit/Status/Ubah peran terpotong tanpa petunjuk, dan saat Tab ke tombol per baris, **"Simpan peran" masih terpotong 28 px** (kanan 418 px > 390 px). | `views/admin/index.vue:176` (`users-table-region`) & `:235` (`audit-table-region`); `styles.css` | `09-admin-390.png`, `16-admin-390-keyboard-scrolled.png`; terukur: region 316/316, scroller 316/1010 `auto`, bar `none/0`, ArrowRight → 0 |
| **L1** | low | **Avatar di header menempel tepi kanan layar** sehingga lingkarannya terpotong (jarak ke tepi = 0 px) di 1440 maupun 390. | `layouts/basic.vue:41–46` (slot header) | `02-dashboard-admin-1440.png`, `09-admin-390.png`; terukur `headerRight - avatarRight = 0` |
| **L2** | low | **Cincin fokus select/input hanya 1 px.** `ElSelect`/`ElInput` memakai inset shadow brand 1 px (bukan outline), di bawah pedoman 2 px keliling (WCAG 2.2 SC 2.4.11). Tombol sendiri sudah punya `outline: 2px` lewat `styles.css`. | `styles.css` (`:focus-visible` untuk `.el-button` saja) | Terukur pada `role-admin.dummy`: `outline:none`, `box-shadow rgb(191,46,24) 0 0 0 1px inset`; terlihat di `16-admin-390-keyboard-scrolled.png` |
| **L3** | low | **`aria-describedby` ke `#role-error` tidak sampai ke DOM.** Sudah diikat di template, tapi `ElSelect` tidak meneruskannya — terukur `null` pada input, wrapper, maupun root. Asosiasi select peran ↔ pesan error hilang; dampaknya diredam karena `role="alert"` + fokus pindah ke alert. | `views/admin/index.vue` (`:aria-describedby`) | Terukur `aria-describedby = null` |
| **L4** | low | **Halaman 403 menautkan `/styles.css` yang 404.** Saat akun non-admin membuka `/admin.html`, backend mengirim halaman 403 yang memuat `<link rel="stylesheet" href="/styles.css">` → 404 dan console error. **Bukan dari PR ini** (baris yang sama sudah ada di `884ac76`), tapi ikut terlihat saat review. | `backend/src/app.js:299` | `403 /admin.html` + `404 /styles.css` di console; `curl /styles.css` → 404 |
| **L5** | low | **Login belum ikut dimigrasi** (masih HTML + CSS sendiri, di luar 4 file T-308). Tombolnya sudah brand dan kontrasnya aman (6,32:1), tetapi tingginya 40 px vs 36 px di dalam aplikasi — beda kecil saat berpindah halaman. | `styles.css` bagian `.login-*`, `views/authentication/login.vue` | `01-login-1440.png`, `14-login-390.png` |
| **N1** | nit | **Angka KPI beranimasi naik dari 1.** Tangkapan pada ~1,2 s setelah muat menunjukkan "3" untuk total 4; setelah ±4 s menjadi 4. Hanya efek animasi template, bukan data salah. | `AnalysisOverview` (`VbenCountToAnimator`) | `02-dashboard-admin-1440.png` vs `15-dashboard-admin-1440-settled.png` |
| **N2** | nit | Dua jalan keluar di header: tombol "Keluar" berikon + menu di dropdown avatar. | `layouts/basic.vue:51` | `03-admin-1440.png` |
| **N3** | nit | Dua kolom dashboard tidak sama tinggi (Profil 215 px vs kolom kanan 371 px di 1440) karena `items-start`; tidak ada konten terpotong. | `views/dashboard/index.vue` | terukur `kids: 654×215`, `654×371` |
| **N4** | nit | `#admin-status` / `#audit-status` memakai teks 12 px (sebelumnya 13 px). Kontras aman (4,83:1), hanya lebih kecil. | `views/admin/index.vue` | `03-admin-1440.png` |

### 2.1 Yang sudah bagus — jangan "diperbaiki"

- **Hierarki tombol akhirnya jelas**: satu warna brand #b52b19 untuk aksi utama layar, primary-plain untuk aksi per baris, default berborder untuk aksi sekunder — persis yang diminta, dengan hover/active bertingkat dan tanpa warna liar.
- **KPI memakai komponen template Vben** (`AnalysisOverview`) dengan ikon berwarna semantik (aktif hijau, nonaktif merah, admin brand) dan angka besar yang mudah dibaca; pada 1440 empat kartu rapi, pada 390 turun satu kolom tanpa terpotong.
- **Dashboard admin terasa seperti workbench**: header sapaan + ringkasan akun/audit, `Menu cepat` tiga pintasan, dan kartu `Administrasi`. Dashboard staff tidak menampilkan KPI/menu admin sama sekali (tidak ada request ke endpoint admin, console bersih).
- **Alignment dan spacing konsisten**: margin kiri/kanan 84/1416 px dipakai bersama oleh judul, KPI, dan kartu; jarak 24 px antar kartu; kartu radius 8 px (ElCard) dan 12 px (section) dengan padding 18–20 px.
- **Semua kontras lain aman**: tombol 5,5–12,19:1, tag status 6,39/6,8/8,77:1, teks muted 4,83:1, teks isi gelap di atas putih.
- **Kontrak tidak berubah** — dibuktikan di UI dan di API, termasuk no-op tanpa event dan audit yang menolak `PUT`/`DELETE`.
- **Skip-link sekarang benar-benar bekerja** dan muncul sebagai Tab pertama.
- Tidak ada `pageerror` dan tidak ada console error di halaman normal (hanya `403 /styles.css` pada jalur non-admin yang sudah dijelaskan di L4).

## 3. Follow-up (kecil, tidak menahan merge)

1. **M1** — set `--el-table-header-text-color: var(--el-text-color-regular)` dan `--el-table-header-bg-color: var(--el-fill-color-light)` agar judul kolom ≥4,5:1 dan terpisah dari isi.
2. **M2** — timpa warna teks `ElAlert` error ke `--el-color-danger-dark-2`, atau ubah ke `effect="dark"`, agar ≥4,5:1.
3. **M3** — beri `overflow-x: auto` yang terlihat pada `#users-table-region`/`#audit-table-region` (atau `scrollbar-always-on` pada `ElTable`), dan hapus `tabindex="0"` + `aria-label` "dapat digulir horizontal" bila region memang tidak bisa digulir dengan keyboard.
4. **L1** — padding kanan pada slot header (mis. `pr-4`) agar avatar tidak menempel tepi.
5. **L2/L3** — naikkan cincin fokus select/input ke 2 px, dan bungkus select dengan elemen yang benar-benar meneruskan `aria-describedby`.
6. **L4** (backend, terpisah dari PR ini) — hapus atau sediakan `/styles.css` pada halaman 403.
7. **L5/N1–N4** — polish opsional.

## 4. Yang sengaja tidak diuji

- Jalur `sessionError` + `#session-retry-button`, `logoutError`, serta tombol retry muat akun/audit — butuh injeksi kegagalan backend; hanya diverifikasi keberadaannya di source/DOM.
- `#empty-state` (0 akun) — butuh DB tanpa pengguna; diverifikasi di source (`v-if="users.length === 0"`).
- Tag status **Nonaktif** (danger) — seed tidak punya akun nonaktif; kontrasnya diukur lewat probe elemen (`6,8:1`).
- Dark mode, `prefers-reduced-motion`, `forced-colors`, print.
- Browser selain Chrome; pengumuman screen reader sungguhan (tidak ada AT) — hanya atribut ARIA, urutan Tab, dan perilaku fokus.
- Perbandingan golden-image dengan tampilan pra-PR (repo tidak menyimpannya); penilaian bersifat deskriptif terhadap screenshot.
- Suite backend/frontend/lint — sudah digate Tech lead; QA hanya menjalankan build untuk menghasilkan artefak screenshot.

## 5. Putusan

- **Fungsional & kontrak: PASS.** 401/403/404/no-op/409/audit read-only semuanya sesuai, seluruh id DOM kontrak ada, tidak ada perubahan perilaku.
- **a11y struktural: PASS.** `role`/`aria-live`/`aria-busy`/`tabindex`, label form, fokus programatik ke alert, dan skip-link bekerja.
- **Visual: jauh lebih rapi dan konsisten** dengan shell Vben; hierarki tombol akhirnya jelas. Sisa pekerjaan bersifat perbaikan kecil: **2 kegagalan kontras AA** (judul kolom tabel 3,08:1 dan teks alert 409 3,28:1) serta **affordance scroll tabel di layar sempit**, ditambah low/nit.
- **Verdict: PASS WITH NITS — boleh merge.** Tidak ada blocker/high; tiga temuan medium sebaiknya masuk PR follow-up kecil (±10 baris CSS) setelah merge.

## 6. Addendum Tech lead — perbaikan setelah review

Ketiga temuan medium (M1–M3) plus L1 dikerjakan di PR yang sama, commit **`1f267df`** ("fix(us-03): perbaiki kontras tabel dan alert dari review T-309"), 3 file, +15/−5:

- **M1** — `.el-table` diberi `--el-table-header-bg-color: var(--el-fill-color-light)` dan `--el-table-header-text-color: var(--el-text-color-regular)`. Terukur dari CSS hasil `pnpm build` (probe headless Chrome): **5,69:1**; saat runtime `--el-text-color-regular` di-bridge ke `--foreground`, jadi kontrasnya lebih tinggi lagi.
- **M2** — `.el-alert--error.is-light` dan deskripsinya memakai `#a4262c`: **6,55:1** (sebelumnya 3,28:1).
- **M3** — kedua `ElTable` memakai `scrollbar-always-on` sehingga scrollbar horizontal terlihat; `tabindex="0"` dan janji "dapat digulir horizontal" dihapus dari `#users-table-region`/`#audit-table-region` karena panah memang tidak menggeser scroller internal Element Plus (id, `role="region"`, dan `aria-label` tetap ada).
- **L1** — slot header diberi `pr-4`, avatar tidak lagi menempel tepi.

Gate: `pnpm build` sukses (EPERM sekali lalu retry, known Windows), `test:frontend` 9/9, `lint` 0. Verifikasi ulang visual M1–M3 diminta ke QA (T-310) sebelum merge.

## 7. Re-check T-310 — perbaikan `1f267df` di `47f30eb`

**Verdict: PASS** (4 dari 5 cek lulus penuh, cek 3 lulus dengan 1 catatan sisa: `Simpan peran` masih terpotong 28 px saat difokuskan di 390 px). Cek 1, 2, 4, 5 **PASS**.

Metode sama: worktree terpisah `%TEMP%\campus-t310` @ `47f30eb`, `pnpm --filter @campusasset/web build` + `build-frontend.js` sukses, server ephemeral `127.0.0.1:59033` + DB temp sendiri (`t310-ui-1lWw8u`), Chrome 1440×900 & 390×844. Server/worktree/DB dimatikan & dihapus setelah pengukuran. Tidak ada kode yang diubah.

| # | Yang diminta | Verdict | Angka terukur |
|---|---|---|---|
| 1 | Header tabel admin ≥4,5:1 dan terpisah dari baris data | **PASS** | Teks header `rgb(50,54,57)` di atas `rgb(244,244,245)` = **11,09:1** (sebelumnya 3,08:1). Header **terpisah**: `headerSeparated: true` (header abu vs baris putih). Teks isi tetap 12,19:1. Ukuran header 14 px/600. Header tabel audit juga **11,09:1**. |
| 2 | Teks alert 409 ≥4,5:1 | **PASS** | Dipicu dengan menurunkan Super Admin terakhir. Teks `rgb(164,38,44)` di atas `rgb(255,245,247)` = **6,8:1** (sebelumnya 3,28:1); elemen `.el-alert__description` juga 6,8:1. Pesan persis `Minimal satu Super Admin harus tersisa.`, `role="alert"`, `tabindex="-1"`, dan fokus berpindah ke alert. |
| 3 | 390×844: scrollbar horizontal terlihat, halaman tidak overflow | **PASS dengan catatan** | Scrollbar **terlihat**: `.el-scrollbar__bar.is-horizontal` `display:block`, `visibility:visible`, `opacity:1`, tinggi **6 px**, thumb 96×6 px (sebelumnya `display:none`, tinggi 0). Scroller 316/1010 px `overflow-x:auto`. Overflow halaman **0**. `tabindex` dan frasa "dapat digulir horizontal" sudah hilang; `role="region"` + `aria-label="Daftar akun"` tetap ada. **Catatan sisa:** Tab ke tombol per baris → fokus `Simpan peran` di x 296–418, **masih terpotong 28 px** di kanan (`scrollLeft` 617, viewport 390) — sama seperti T-309; tombol butuh 28 px geser lagi. |
| 4 | Jarak kanan avatar ke tepi > 0 | **PASS** | Gap **16 px** di 1440 (avatar kanan 1424) dan **16 px** di 390 (avatar kanan 374). Sebelumnya 0 px. |
| 5 | Regresi: id kontrak, console, kontrak 401/403/404/no-op/409 | **PASS** | Lihat tabel di bawah. |

**Cek 5 — rincian**

| Aspek | Hasil |
|---|---|
| id kontrak (`admin.html`) | 21 dari 22 hadir. Satu-satunya yang tidak ada: `audit-empty-state` — **by design**, karena tabel audit sedang berisi 1 event (`empty-state` juga kondisional). `role-admin.dummy`, `role-peminjam.dummy`, `role-staff.dummy`, `role-supervisor.dummy` **semuanya ada**. |
| id kontrak (`dashboard.html` admin) | `account`, `greeting`, `display-name`, `role`, `profile-heading`, `admin-feature` ada. `unit`/`unit-row` tidak ada karena `admin.dummy` memang tanpa `unitId` — kondisi yang sama seperti `089c9df`, bukan regresi. |
| id kontrak (dashboard staff) | 8/8 ada; `admin-feature` benar-benar tidak dirender untuk staff. |
| Console/pageerror | **0 `pageerror`**, **0 `404`**. Satu-satunya error console adalah `409` dari skenario 409 yang sengaja dipicu. Halaman normal (dashboard admin, dashboard staff, admin setelah ubah peran) console bersih. |
| 401 | `/admin.html` tanpa sesi → berakhir di `/login.html`. |
| 403 | staff: `GET /api/admin/users` dan `PATCH .../role` keduanya `403 {"code":"FORBIDDEN","message":"Anda tidak memiliki akses ke fitur ini."}`. |
| 404 | `PATCH /api/admin/users/ghost.user/role` → `404`, jumlah event audit **1 → 1** (tidak menulis). |
| No-op | `PATCH` peran yang sama → `200`, jumlah event **1 → 1**. |
| 409 | Pesan persis, `role="alert"`, fokus pindah ke alert (lihat cek 2). |
| Audit read-only | `PUT` dan `DELETE /api/admin/audit` → `404`. |
| Ubah peran nyata | Live region `Peran peminjam.dummy berhasil disimpan.`, `#audit-table-region` muncul dengan tepat 1 baris, `audit-empty-state` hilang. |

**Screenshot** (`%TEMP%\opencode\t310\`): `01-admin-1440.png` (header tabel baru), `07-admin-409.png` (alert 6,8:1), `08-admin-390.png` (scrollbar horizontal 6 px terlihat), `09-admin-390-tab-simpan.png` (`Simpan peran` terpotong 28 px saat Tab), `05-admin-1440-after-rolechange.png` (1 event audit).

**Sisa (tidak menahan merge):** tombol `Simpan peran` masih terpotong 28 px saat difokuskan di 390 px. Scrollbar sekarang terlihat sehingga pengguna punya petunjuk, tetapi kontrol yang sedang fokus belum sepenuhnya masuk viewport — perbaikan kecil: `scroll-padding-inline-end` pada scroller atau `min-width` kolom aksi yang lebih kecil.

## 8. Re-check T-312 (sidebar) — `67dc418`

**Verdict: PASS pada 5 dari 6 cek; cek 4 PARTIAL** (drawer 390 lulus, rail ikon lulus, tetapi tooltip tidak pernah muncul dan kontrol collapse memberi dua hasil berbeda antar-run). Temuan ini kosmetik untuk fungsi navigasi — tidak menghalangi merge.

Metode: worktree terpisah `%TEMP%\campus-t312` @ `67dc418`, `pnpm --filter @campusasset/web build` sukses, `build-frontend.js` gagal `EPERM` (rename `dist/assets`) **persisten** kali ini sehingga langkah salinannya dijalankan manual dengan hasil identik (`pages/` = index+login+dashboard+assets, `private/` = admin.html). Server ephemeral `127.0.0.1:51574` + DB temp sendiri. Tidak ada kode yang diubah.

| # | Yang diminta | Verdict | Angka / bukti |
|---|---|---|---|
| 1 | Ikon tampil; staff hanya Dashboard | **PASS** | Admin: 2 item — `Dashboard` (svg 18×18, warna brand) dan `Kelola akun` (svg gear). Staff: **1 item `Dashboard` dengan ikon**, tanpa `Kelola akun`. `01-sidebar-admin-1440.png`, `12-sidebar-staff-1440.png` |
| 2 | Kontras runtime + hover | **PASS** | Aktif: teks `rgb(142,29,15)` di atas `rgb(251,236,233)` = **7,83:1** (target ≥4,5). Ikon aktif `rgb(181,43,25)` di tint yang sama = **5,5:1**. Nonaktif: `rgb(50,54,57)` di putih = **12,19:1** (target ≥7). Hover: background putih → `rgb(244,244,245)`, **teks tetap** `rgb(50,54,57)` (tidak berubah warna). Item 40 px, radius 8 px, bar kiri aktif 3 px. |
| 3 | Keyboard sampai item, outline, Enter/Space berpindah halaman | **PASS** | Urutan Tab: `#skip-link` ("Lewati ke konten utama") → logo `CampusAsset` → container scroll sidebar → `LI Dashboard` → `LI Kelola akun` → tombol header → `#logout-button`. Item `role="menuitem"`, `tabindex="0"`, fokus `outline: 2px solid rgb(181,43,25)` `offset: 2px`. **Enter → `/admin.html`**, **Space → `/admin.html`** (URL berubah, bukan hanya fokus). |
| 4 | Collapsed: ikon + tint + tooltip; drawer 390 | **PARTIAL** | **Drawer 390: PASS** — header 60 px, overflow 0, hamburger membuka sidebar 224 px berisi menu, tap di luar menutupnya kembali (overlay) dan overflow tetap 0 (`06-sidebar-390-drawer.png`, `07-sidebar-390-closed.png`). **Rail: PASS** — pada state collapsed 60 px, ikon tetap 18×18, label 0 px, tint aktif `rgb(251,236,233)` + bar 3 px tetap ada. **Tooltip: tidak terbukti** — tidak ada elemen tooltip yang muncul saat ikon di-hover, baik di rail maupun di sidebar penuh (hover hanya mengubah background). Selain itu kontrol collapse memberi dua hasil berbeda antar-run: rail 60 px dan sidebar tersembunyi penuh (0 px, `10-sidebar-collapsed.png`). |
| 5 | Header 60 selaras area logo, tanpa overflow | **PASS dengan catatan** | `header` 60 px; area logo sidebar **59 px** → selisih **1 px** (memang `headerHeight − 1`), warna garis hampir sama (`rgb(228,228,231)` vs `rgb(228,229,233)`). Pada crop 1:1 (`09-band-seam.png`) garisnya **tampak menyambung**, tidak ada patahan yang terlihat. Overflow horizontal **0** di 1440 dan 390. |
| 6 | Regresi id, console, 401/403/404/no-op/409 | **PASS** | `admin.html`: 19/21 id hadir — yang absen hanya `session-retry-button` dan `audit-table-region`, keduanya kondisional by design (tidak ada error sesi / belum ada event audit). Dashboard admin: `account`, `greeting`, `display-name`, `role`, `profile-heading`, `admin-feature`, `skip-link`, `logout-button`, `session-status` semua ada. `role-<username>` 4/4. **0 `pageerror`**, tidak ada 404 pada run terakhir. Kontrak: 401 → `/login.html`; 403 `FORBIDDEN` + "Anda tidak memiliki akses ke fitur ini."; 404 user tak dikenal → 404 dengan audit tetap 1; no-op → 200 dengan audit tetap 1; `PUT /api/admin/audit` → 404; demote Super Admin terakhir → **409 `LAST_SUPER_ADMIN`** dan pesan persis `Minimal satu Super Admin harus tersisa.` |

**Catatan untuk dev (bukan blocker):** tooltip item sidebar saat collapsed perlu dicek manual — `menu-ui` merender trigger tooltip (`div.vben-menu-tooltip__trigger`), tetapi tidak ada elemen tooltip yang muncul pada hover di build ini. Sekalian pastikan tombol collapse di sidebar menghasilkan rail 60 px secara konsisten, bukan sidebar tersembunyi 0 px.

**Screenshot** (`%TEMP%\opencode\t312\`): `01-sidebar-admin-1440.png`, `12-sidebar-staff-1440.png`, `09-band-seam.png`, `06-sidebar-390-drawer.png`, `07-sidebar-390-closed.png`, `10-sidebar-collapsed.png` (state tersembunyi 0 px).

