# Frontend CampusAsset

Sumber aplikasi Vue + Vben v5.5.9 berada di `apps/web-ele/`; paket shell Vben berada di `packages/` sesuai lisensi MIT pada `../LICENSE`. Jalankan `pnpm install` dan `pnpm build` dari root repository.

Build menghasilkan `dist/pages/` untuk halaman publik dan `dist/private/admin.html` untuk shell yang hanya boleh disajikan route Super Admin. Jangan menambahkan `dist/private/` ke static root. Folder `src/` adalah implementasi native sebelum migrasi dan bukan output server setelah build.
