# Absen Kemenkum Babel

Aplikasi desktop presensi pegawai untuk Kanwil Kemenkum Babel. Dibangun dengan **Tauri v2**, backend **Rust**, frontend **Vanilla JS / Tailwind CSS / Vite**, serta penyimpanan lokal **SQLite** dan sinkronisasi **Supabase**.

## Stack

- **Desktop & Backend**: Tauri 2, Rust (`rusqlite`, `r2d2_sqlite`, `argon2`, `reqwest`, `tokio`)
- **Frontend**: Vanilla ES Modules, Tailwind CSS 3, Vite 8, Chart.js 4, SweetAlert2
- **Database & Storage**: SQLite (lokal), Supabase (REST API & Storage)

## Struktur Proyek

```
aplikasi_absen/
├── src/
│   ├── assets/                 # Gambar & CSS input Tailwind
│   ├── js/
│   │   ├── api.js              # Bridge IPC Tauri & fallback
│   │   ├── auth.js             # Controller login
│   │   ├── config.js           # Konfigurasi & APP_VERSION runtime
│   │   ├── dashboard.js        # Controller utama dashboard
│   │   ├── session.js          # Manajemen sesi lokal
│   │   ├── theme.js            # Pengaturan tema
│   │   ├── modules/            # Modal, kamera, konfirmasi
│   │   ├── services/           # Layer komunikasi backend
│   │   └── tabs/               # View tab (Dashboard, Riwayat, Pegawai, Users, Management Hari, Settings, Employee Absen)
│   ├── index.html
│   └── main.js
├── src-tauri/
│   ├── src/
│   │   ├── commands/           # IPC handlers (auth, admin, updater)
│   │   ├── models/             # Struct & DTO
│   │   ├── db.rs               # Koneksi SQLite & kueri
│   │   ├── lib.rs              # Setup Tauri & daftar invoke handler
│   │   └── main.rs
│   ├── Cargo.toml
│   └── tauri.conf.json
├── scripts/
│   ├── bump-version.js         # Sinkronisasi versi aplikasi
│   └── generate_ipc_contracts.py
├── package.json
├── tailwind.config.cjs
└── vite.config.js
```

## Pengembangan Lokal

Prasyarat: Node.js, Rust toolchain (`cargo`), dan WebView2 (Windows).

```bash
npm install

# Jalankan frontend dev server saja
npm run dev

# Jalankan aplikasi desktop dalam mode dev
npm run tauri dev
```

Perintah utilitas lain:

```bash
npm run build        # Build CSS (Tailwind) + frontend (Vite) ke dist/
npm run typecheck    # Cek tipe TypeScript (tsc --noEmit)
npm run typegen      # Generate kontrak IPC
```

## Update Versi & Build Rilis

### 1. Bump Versi

```bash
# Cek versi aktif
npm run bump

# Ubah versi (format SemVer X.Y.Z)
npm run bump 1.0.9
```

Skrip ini menyinkronkan versi di `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src/js/config.js`, dan `src/index.html`.

### 2. Build Installer Windows

```bash
npm run build:tauri
```

Output hasil build berada di:
- **NSIS Setup**: `src-tauri/target/release/bundle/nsis/Absen Kemenkum Babel_<versi>_x64-setup.exe`
- **MSI (WiX)**: `src-tauri/target/release/bundle/msi/Absen Kemenkum Babel_<versi>_x64_en-US.msi`
- **Executable**: `src-tauri/target/release/aplikasi_absen.exe`

### 3. Build & Jalankan di macOS

#### Opsi A: Build via GitHub Actions (dari Windows tanpa Mac)
1. Buka tab **Actions** di repositori GitHub → pilih **Build macOS Desktop** → klik **Run workflow**.
2. Setelah selesai, unduh artifact **`absen-kemenkum-babel-macos`** (berisi `.dmg` dan `.app` universal untuk Intel & Apple Silicon).
3. Buka `.dmg` dan seret `Absen Kemenkum Babel.app` ke folder **Applications**.
4. Jika muncul peringatan developer tidak dikenal saat pertama kali dibuka, jalankan di Terminal Mac:
   ```bash
   xattr -cr "/Applications/Absen Kemenkum Babel.app"
   ```

#### Opsi B: Build / Run Langsung di MacBook
Prasyarat di MacBook: Xcode Command Line Tools (`xcode-select --install`), Node.js, dan Rust.

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm install

# Jalankan mode dev di MacBook
npm run tauri dev

# Build Universal Binary (.app & .dmg)
npx tauri build --target universal-apple-darwin
```

Output build berada di `src-tauri/target/universal-apple-darwin/release/bundle/` (`macos/*.app` dan `dmg/*.dmg`).

## Alur Auto-Update (Supabase)

1. Unggah berkas installer (`.exe` / `.msi`) ke Supabase Storage pada bucket `application`.
2. Tambahkan baris baru di tabel `app_versions` dengan kolom:
   - `version`: versi rilis baru (lebih tinggi dari versi klien)
   - `description`: ringkasan perubahan
   - `date`: tanggal rilis (`YYYY-MM-DD`)
   - `url`: path berkas di storage (contoh: `application/Absen Kemenkum Babel_1.0.9_x64-setup.exe`) atau URL publik
3. Klien akan mendeteksi pembaruan saat aplikasi dibuka atau melalui tombol **Check Update** di halaman Settings, lalu mengunduh dengan progress bar dan menjalankan installer secara otomatis.

## Repositori

https://github.com/RaisNafis/absen-kemenkum-babel
"# absenv2" 
