# ADR-001: Fondasi monolit Node.js dan SQLite

- Status: accepted
- Tanggal: 2026-11-30

## Konteks

US-00 membutuhkan aplikasi pendidikan yang dapat dijalankan dan direset secara lokal dengan sedikit komponen. Story berikutnya memerlukan relasi, transaksi, constraint, dan uji konkurensi peminjaman, tetapi belum memerlukan deployment terdistribusi.

## Keputusan

Gunakan satu proses Node.js 24 dengan Express, SQLite melalui `node:sqlite`, JavaScript ESM, serta HTML/CSS statis untuk halaman placeholder. Dependency runtime hanya Express; pengujian memakai `node:test` dan lint memakai ESLint. Satu Docker Compose service menjalankan aplikasi dan menyimpan SQLite pada volume.

## Alternatif yang dipertimbangkan

- PostgreSQL: kuat untuk production dan konkurensi, tetapi menambah database server yang belum dibutuhkan pada Sprint 0.
- Prisma/ORM: membantu tooling, tetapi menambah generasi kode dan dependency sebelum query domain ada.
- React/Vite: berguna untuk UI produk berikutnya, tetapi build framework berlebihan untuk satu halaman status.
- SQLite melalui native package: API stabil, tetapi instalasi native tidak diperlukan karena runtime minimum sudah menyediakan `node:sqlite`.

## Konsekuensi

- Positif: setup cepat, reset deterministik, sedikit dependency, transaksi dan constraint relasional tetap tersedia.
- Negatif: SQLite dan HTML statis mungkin perlu diganti/ditingkatkan ketika kebutuhan deployment dan UI nyata tiba; `node:sqlite` mengunci runtime minimum Node 24.
- Mitigasi: akses database dibatasi di modul `backend/src/db/`, migrasi SQL tetap eksplisit, dan perubahan stack berikutnya memerlukan ADR baru.
