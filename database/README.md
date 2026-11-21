# Basis Data Sistem Absensi Pegawai Kanwil Kemenkumham Babel

Direktori ini memuat berkas skema dan basis data SQLite lokal untuk aplikasi Sistem Absensi.

## Berkas dalam Folder:
- **`absensi.db`**: Berkas database SQLite utama yang digunakan aplikasi Tauri.
- **`schema.sql`**: Definisi skema SQL (tabel `users`, `employee`, dan `attendance`).
- **`absensi-flow.txt`**: Spesifikasi alur bisnis dan struktur relasi entitas aplikasi.
- **`seed.py`**: Skrip seeding data awal (pengguna dummy admin, pegawai, dan rekam presensi).

## Akun Bawaan (Default Dummy):
- **Role**: Administrator
- **Username**: `admin@kemenkumbabel.id`
- **Kata Sandi**: `admin123`
