# Sistem Absensi Pegawai - Kanwil Kemenkumham Babel

Aplikasi presensi desktop terintegrasi berbasis **Tauri v2**, **Rust**, **SQLite**, dan **Vanilla Web Technologies** (HTML5, Modern Modular CSS, ECMAScript Modules).

---

## Struktur Direktori Proyek

```
aplikasi_absen/
├── database/                   # Skema dan basis data SQLite
│   ├── absensi.db              # Database SQLite lokal utama
│   ├── absensi-flow.txt        # Spesifikasi alur bisnis & skema entitas
│   ├── schema.sql              # Definisi skema tabel SQL
│   ├── seed.py                 # Skrip penyedia data awal (dummy data)
│   └── README.md               # Dokumentasi database
│
├── src/                        # Frontend UI (Vanilla JS & Modern CSS)
│   ├── assets/
│   │   └── img/                # Gambar aset (bg-gedung, logokemenkum)
│   ├── css/
│   │   ├── variables.css       # Token desain & palet warna (Dark/Light mode)
│   │   ├── base.css            # Tipografi dasar & latar ambient blur
│   │   ├── auth.css            # Tata letak kartu split screen halaman login
│   │   ├── forms.css           # Kontrol input, label error, dan checkbox
│   │   ├── buttons.css         # Tombol utama, circle spinner, & toggle tema
│   │   └── dashboard.css       # Layout dashboard admin, sidebar, kartu, & modal
│   ├── js/
│   │   ├── api.js              # Jembatan IPC Tauri & fallback web preview
│   │   ├── auth.js             # Controller login, circle animation, & validasi
│   │   ├── dashboard.js        # Controller dashboard, filter tanggal, modal, & CSV
│   │   └── theme.js            # Pengelola tema sistem (Light / Dark)
│   ├── index.html              # Halaman utama aplikasi (Login & Admin Dashboard)
│   ├── main.js                 # Entry point inisialisasi modul JavaScript
│   └── styles.css              # Root stylesheet modular
│
├── src-tauri/                  # Backend Desktop Rust
│   ├── Cargo.toml              # Manifest dependensi Rust (Tauri, Rusqlite, Serde)
│   ├── tauri.conf.json         # Konfigurasi desktop Tauri & bundler ikon
│   ├── icons/                  # Ikon aplikasi multi-resolusi Pengayoman Kemenkumham
│   └── src/
│       ├── main.rs             # Binary entry point
│       ├── lib.rs              # Tauri builder & registrasi invoke handler
│       ├── db.rs               # Handler koneksi SQLite & kueri presensi
│       ├── commands/
│       │   ├── mod.rs          # Export modul perintah Tauri
│       │   ├── auth.rs         # Perintah autentikasi login via SQLite
│       │   └── admin.rs        # Perintah ringkasan dashboard, riwayat, & CSV
│       └── models/
│           └── mod.rs          # Struct data entitas & DTO transfer object
│
├── package.json                # Konfigurasi npm script
└── README.md                   # Dokumentasi proyek
```

---

## Akun Default Admin
- **Username**: `admin@kemenkumbabel.id`
- **Kata Sandi**: `admin123`

---

## Fitur Utama

1. **Autentikasi Aman**:
   - Terintegrasi langsung dengan database SQLite lokal.
   - Penanganan error dinamis pada label teks merah di bawah input tanpa pop-up native browser.
   - Animasi lingkaran loading modern (*circle spinner*) saat proses autentikasi berlangsung.
2. **Admin Dashboard Terpadu**:
   - Sidebar navigasi modern (*Dashboard, Riwayat Absen, Data Pegawai, Export CSV, Logout*).
   - Filter presensi dinamis berdasarkan tanggal.
   - 4 Kartu Statistik Kehadiran (*Yang Tidak Absen Pergi, Yang Tidak Absen Pulang, Yang Telat Absen, Total Kehadiran*).
   - Modal detail presensi dengan pratinjau **Foto Absen Masuk** dan **Foto Absen Pulang**.
   - Ekspor rekapitulasi presensi ke format `.csv`.
3. **Dual Mode Desain**:
   - Dark Mode elegan bergaya ChatGPT (`#171717`, `#212121`, `#2f2f2f`).
   - Light Mode resmi instansi dengan warna khas Kemenkumham (`#000633`).
