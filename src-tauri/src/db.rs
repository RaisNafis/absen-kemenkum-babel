//! Database management and SQLite queries using rusqlite
//! Sesuai skema database/absensi-flow.txt

use std::path::{Path, PathBuf};
use std::sync::{Once, OnceLock, RwLock};
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Result};
use sha2::{Sha256, Digest};
use argon2::{
    password_hash::{
        phc::PasswordHash,
        PasswordHasher, PasswordVerifier,
    },
    Argon2,
};
use crate::models::{
    AdminDashboardPayload, AdminDashboardSummary, AttendanceComposition, AttendanceDetail,
    AttendanceListItem, AttendancePagePayload, DailyTrendPoint, Employee, EmployeeDashboardPayload,
    EmployeeListItem, EmployeePagePayload, EmployeeStats, SimpleTrendPoint, User, UserListItem,
    UserPagePayload, UserProfile, UserStats,
};

pub type PooledConn = r2d2::PooledConnection<SqliteConnectionManager>;

static DB_PATH_CUSTOM: RwLock<Option<PathBuf>> = RwLock::new(None);
static DB_PATH_RESOLVED: OnceLock<PathBuf> = OnceLock::new();
static PHOTOS_DIR_CUSTOM: RwLock<Option<PathBuf>> = RwLock::new(None);
static PHOTOS_DIR_RESOLVED: OnceLock<PathBuf> = OnceLock::new();
static POOL: OnceLock<Pool<SqliteConnectionManager>> = OnceLock::new();
static INIT_ONCE: Once = Once::new();

/// Menghitung Argon2id hash dengan salt acak aman per password (CSPRNG bawaan argon2)
pub fn hash_password(password: &str) -> String {
    let argon2 = Argon2::default();
    match argon2.hash_password(password.as_bytes()) {
        Ok(hash) => hash.to_string(),
        Err(err) => panic!("Gagal melakukan hash password dengan Argon2id: {}", err),
    }
}

/// Verifikasi password terhadap hash Argon2 (atau legacy SHA-256)
/// Menolak 100% password plaintext sebagai fallback
pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    if stored_hash.starts_with("$argon2") {
        if let Ok(parsed_hash) = PasswordHash::new(stored_hash) {
            return Argon2::default()
                .verify_password(password.as_bytes(), &parsed_hash)
                .is_ok();
        }
        return false;
    }

    // Support legacy SHA-256 migration (64-char hex)
    if stored_hash.len() == 64 && stored_hash.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut hasher = Sha256::new();
        hasher.update(password.as_bytes());
        let legacy_hex = format!("{:x}", hasher.finalize());
        return legacy_hex == stored_hash;
    }

    // Plaintext fallback DITOLAK
    false
}

/// Ekstrak format waktu HH:MM dari teks (misal "Rabu, 18 November 2026 07:28 WIB", "07:28", "07:28:15", atau "2026-11-18 07:28:15")
pub fn extract_time_str(s: &str) -> Option<String> {
    for part in s.split_whitespace() {
        let clean = part.trim_matches(|c: char| !c.is_numeric() && c != ':');
        if clean.len() >= 5 && clean.chars().nth(2) == Some(':') {
            let (h, rest) = clean.split_at(2);
            if h.chars().all(|c| c.is_ascii_digit()) && rest.len() >= 3 && rest.chars().nth(0) == Some(':') {
                let m = &rest[1..3];
                if m.chars().all(|c| c.is_ascii_digit()) {
                    return Some(format!("{}:{}", h, m));
                }
            }
        }
    }
    None
}

/// Dapatkan direktori data aplikasi standar OS untuk com.aplikasiabsen.app
pub fn get_os_app_data_dir() -> PathBuf {
    const APP_IDENTIFIER: &str = "com.aplikasiabsen.app";

    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            return PathBuf::from(appdata).join(APP_IDENTIFIER);
        }
        if let Some(localappdata) = std::env::var_os("LOCALAPPDATA") {
            return PathBuf::from(localappdata).join(APP_IDENTIFIER);
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(APP_IDENTIFIER);
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(xdg_data) = std::env::var_os("XDG_DATA_HOME") {
            return PathBuf::from(xdg_data).join(APP_IDENTIFIER);
        }
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join(APP_IDENTIFIER);
        }
    }

    std::env::temp_dir().join(APP_IDENTIFIER)
}

/// Periksa apakah direktori dapat ditulisi (writable)
pub fn is_dir_writable(dir: &Path) -> bool {
    if !dir.exists() {
        if std::fs::create_dir_all(dir).is_err() {
            return false;
        }
    }
    let test_file = dir.join(format!(".write_test_{}", std::process::id()));
    match std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&test_file)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(test_file);
            true
        }
        Err(_) => false,
    }
}

/// Dapatkan path berkas file log error aplikasi
pub fn get_log_file_path() -> PathBuf {
    #[cfg(debug_assertions)]
    {
        let dev_logs = PathBuf::from("logs");
        if dev_logs.exists() || is_dir_writable(Path::new(".")) {
            let _ = std::fs::create_dir_all(&dev_logs);
            if is_dir_writable(&dev_logs) {
                return dev_logs.join("app.log");
            }
        }
    }
    let app_data = get_os_app_data_dir();
    let logs_dir = app_data.join("logs");
    let _ = std::fs::create_dir_all(&logs_dir);
    logs_dir.join("app.log")
}

/// Mencatat pesan log level ERROR ke berkas file dan stderr
pub fn log_error(context: &str, message: &str) {
    write_log_entry("ERROR", context, message);
}

/// Mencatat pesan log level WARN ke berkas file dan stderr
pub fn log_warn(context: &str, message: &str) {
    write_log_entry("WARN", context, message);
}

/// Mencatat pesan log level INFO ke berkas file dan stderr
pub fn log_info(context: &str, message: &str) {
    write_log_entry("INFO", context, message);
}

fn write_log_entry(level: &str, context: &str, message: &str) {
    let now_ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let line = format!("[ts:{}] [{}] [{}] {}\n", now_ts, level, context, message);

    // Stderr untuk konsol pengembang
    eprint!("{}", line);

    // Tulis ke berkas file log
    let log_path = get_log_file_path();
    if let Some(parent) = log_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log_path) {
        use std::io::Write;
        let _ = f.write_all(line.as_bytes());
    }
}

/// Menerjemahkan error SQLite internal / database menjadi pesan ramah pengguna
pub fn to_user_friendly_error(err: &rusqlite::Error) -> String {
    let msg = err.to_string();
    if msg.contains("UNIQUE constraint failed: index 'idx_attendance_emp_day'")
        || msg.contains("idx_attendance_emp_day")
    {
        "Anda sudah tercatat melakukan absensi hari ini.".to_string()
    } else if msg.contains("UNIQUE constraint failed: employee.username") {
        "Username pegawai sudah terdaftar. Silakan pilih username lain.".to_string()
    } else if msg.contains("UNIQUE constraint failed: users.username") {
        "Username administrator sudah terdaftar. Silakan pilih username lain.".to_string()
    } else if msg.contains("FOREIGN KEY constraint failed") {
        "Data pegawai tidak ditemukan dalam sistem.".to_string()
    } else if msg.contains("database is locked") || msg.contains("busy") {
        "Sistem database sedang sibuk. Silakan coba beberapa saat lagi.".to_string()
    } else if msg.contains("disk I/O error") || msg.contains("readonly") || msg.contains("Permission denied") {
        "Terjadi kendala pada penyimpanan berkas database. Periksa izin akses folder aplikasi.".to_string()
    } else if let rusqlite::Error::ToSqlConversionFailure(boxed) = err {
        boxed.to_string()
    } else {
        "Terjadi kesalahan saat memproses data. Silakan coba lagi atau hubungi administrator.".to_string()
    }
}

/// Menentukan path database SQLite yang aman dan terjamin writable di seluruh platform.
/// Mencegah kegagalan write / crash saat aplikasi diinstal ke Program Files atau direktori read-only.
pub fn resolve_writable_db_path() -> PathBuf {
    // 1. Cek environment variable khusus
    if let Ok(env_path) = std::env::var("ABSENSI_DB_PATH") {
        let p = PathBuf::from(env_path);
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        return p;
    }

    // 2. Mode development / testing lokal
    // Jika debug_assertions aktif, periksa apakah file lokal workspace ada dan direktori writable
    #[cfg(debug_assertions)]
    {
        let dev_candidates = [
            PathBuf::from("database/absensi.db"),
            PathBuf::from("../database/absensi.db"),
            PathBuf::from("absensi.db"),
        ];
        for cand in &dev_candidates {
            if cand.exists() {
                let parent = cand.parent().unwrap_or(Path::new("."));
                if is_dir_writable(parent) {
                    if let Ok(abs) = std::fs::canonicalize(cand) {
                        return abs;
                    }
                    return cand.clone();
                }
            }
        }
    }

    // 3. Mode aplikasi terinstal / produksi (atau jika dev dir tidak writable):
    // Gunakan OS Standard Writable App Data Directory
    let app_data_dir = get_os_app_data_dir();
    let db_dir = app_data_dir.join("database");
    let _ = std::fs::create_dir_all(&db_dir);
    let target_db = db_dir.join("absensi.db");

    // Jika database di target_db belum ada, salin template dari folder instalasi/executable
    if !target_db.exists() {
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                let bundled_candidates = [
                    exe_dir.join("database").join("absensi.db"),
                    exe_dir.join("absensi.db"),
                    exe_dir.join("resources").join("database").join("absensi.db"),
                ];
                for cand in &bundled_candidates {
                    if cand.exists() {
                        let _ = std::fs::copy(cand, &target_db);
                        break;
                    }
                }
            }
        }

        // Cek juga kandidat CWD jika belum tersalin
        if !target_db.exists() {
            let fallback_candidates = [
                PathBuf::from("database/absensi.db"),
                PathBuf::from("../database/absensi.db"),
            ];
            for cand in &fallback_candidates {
                if cand.exists() {
                    let _ = std::fs::copy(cand, &target_db);
                    break;
                }
            }
        }
    }

    target_db
}

/// Mengatur path database eksplisit (misal dari app_data_dir pada aplikasi terinstal)
pub fn set_db_path(path: PathBuf) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = DB_PATH_RESOLVED.set(path.clone());
    if let Ok(mut guard) = DB_PATH_CUSTOM.write() {
        *guard = Some(path);
    }
}

/// Resolves path to absensi.db database file with OnceLock cache.
/// Dijamin mengembalikan absolute, writable path (tidak bergantung pada relative CWD).
pub fn get_db_path() -> &'static Path {
    if let Ok(guard) = DB_PATH_CUSTOM.read() {
        if let Some(ref p) = *guard {
            return Box::leak(p.clone().into_boxed_path());
        }
    }
    DB_PATH_RESOLVED.get_or_init(resolve_writable_db_path)
}

/// Mengatur path folder foto absensi eksplisit (misal dari konfigurasi atau app data dir)
pub fn set_photos_dir(path: PathBuf) {
    let _ = std::fs::create_dir_all(&path);
    let _ = PHOTOS_DIR_RESOLVED.set(path.clone());
    if let Ok(mut guard) = PHOTOS_DIR_CUSTOM.write() {
        *guard = Some(path);
    }
}

/// Menentukan direktori penyimpanan file foto absensi yang aman dan writable.
/// Mencegah database SQLite membengkak karena menyimpan base64/BLOB foto.
pub fn resolve_photos_dir() -> PathBuf {
    // 1. Cek environment variable khusus
    if let Ok(env_path) = std::env::var("ABSENSI_PHOTOS_PATH") {
        let p = PathBuf::from(env_path);
        let _ = std::fs::create_dir_all(&p);
        return p;
    }

    // 2. Mode development lokal
    #[cfg(debug_assertions)]
    {
        let dev_candidates = [
            PathBuf::from("photos"),
            PathBuf::from("../photos"),
        ];
        for cand in &dev_candidates {
            if cand.exists() || is_dir_writable(Path::new(".")) {
                let _ = std::fs::create_dir_all(cand);
                if is_dir_writable(cand) {
                    if let Ok(abs) = std::fs::canonicalize(cand) {
                        return abs;
                    }
                    return cand.clone();
                }
            }
        }
    }

    // 3. Mode aplikasi terinstal / produksi: <app_data_dir>/photos
    let app_data_dir = get_os_app_data_dir();
    let photos_dir = app_data_dir.join("photos");
    let _ = std::fs::create_dir_all(&photos_dir);
    photos_dir
}

/// Mendapatkan referensi statis ke direktori penyimpanan file foto absensi
pub fn get_photos_dir() -> &'static Path {
    if let Ok(guard) = PHOTOS_DIR_CUSTOM.read() {
        if let Some(ref p) = *guard {
            return Box::leak(p.clone().into_boxed_path());
        }
    }
    PHOTOS_DIR_RESOLVED.get_or_init(resolve_photos_dir)
}

/// Menyimpan data byte foto JPEG ke berkas fisik terisolasi di get_photos_dir()
pub fn save_photo_to_disk(emp_id: u64, tipe: &str, bytes: &[u8]) -> Result<String> {
    let photos_dir = get_photos_dir();
    let _ = std::fs::create_dir_all(photos_dir);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let filename = format!("att_{}_{}_{}.jpg", emp_id, tipe, ts);
    let filepath = photos_dir.join(&filename);
    std::fs::write(&filepath, bytes)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    Ok(format!("photos/{}", filename))
}

/// Mendapatkan r2d2 SQLite connection pool dengan PRAGMA terpasang sekali per koneksi
pub fn get_pool() -> &'static Pool<SqliteConnectionManager> {
    POOL.get_or_init(|| {
        let path = get_db_path();
        let manager = SqliteConnectionManager::file(path)
            .with_init(|conn| {
                conn.execute_batch("
                    PRAGMA journal_mode = WAL;
                    PRAGMA synchronous = NORMAL;
                    PRAGMA temp_store = MEMORY;
                    PRAGMA cache_size = -16000;
                    PRAGMA mmap_size = 67108864;
                    PRAGMA busy_timeout = 5000;
                    PRAGMA foreign_keys = ON;
                ")
            });

        Pool::builder()
            .max_size(8)
            .build(manager)
            .expect("Gagal menginisialisasi SQLite connection pool")
    })
}

pub const CURRENT_SCHEMA_VERSION: i32 = 5;

/// Inisialisasi skema tabel dan migrasi bertahap menggunakan PRAGMA user_version.
/// Dipanggil satu kali saat startup aplikasi (bukan di setiap get_connection).
pub fn init_db() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let pool = get_pool();
    let conn = pool.get()
        .map_err(|e| format!("Gagal mengambil koneksi database pool: {}", e))?;

    let current_version: i32 = conn.query_row("PRAGMA user_version;", [], |r| r.get(0)).unwrap_or(0);

    // Bersihkan catatan absensi yatim piatu dari database (jika employee_id sudah dihapus)
    let _ = conn.execute("DELETE FROM attendance WHERE employee_id NOT IN (SELECT id FROM employee);", []);
    let _ = conn.execute("DELETE FROM employee_addition_log WHERE employee_id NOT IN (SELECT id FROM employee);", []);

    // Pastikan tabel remember_password dan app_settings selalu tersedia
    let _ = conn.execute_batch("
        CREATE TABLE IF NOT EXISTS remember_password (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS holidays (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tanggal TEXT NOT NULL UNIQUE,
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES 
            ('update_check_interval_minutes', '60', datetime('now', 'localtime')),
            ('update_server_url', 'http://localhost:3000/api/check-update', datetime('now', 'localtime')),
            ('supabase_url', 'https://ezfhxwlbsptwkcjvhpgj.supabase.co', datetime('now', 'localtime')),
            ('supabase_secret_key', '', datetime('now', 'localtime')),
            ('last_update_check', '', datetime('now', 'localtime')),
            ('cached_update_available', 'false', datetime('now', 'localtime')),
            ('cached_latest_version', '', datetime('now', 'localtime')),
            ('cached_download_url', '', datetime('now', 'localtime'));
    ");

    if current_version >= CURRENT_SCHEMA_VERSION {
        return Ok(());
    }

    // ------------------------------------------------------------------------
    // Migrasi Versi 1: Skema Dasar, Tabel, Index, dan Akun Seed Awal
    // ------------------------------------------------------------------------
    if current_version < 1 {
        // Auto-vacuum INCREMENTAL
        let auto_vac: i32 = conn.query_row("PRAGMA auto_vacuum;", [], |r| r.get(0)).unwrap_or(0);
        if auto_vac != 2 {
            let _ = conn.execute_batch("
                PRAGMA auto_vacuum = INCREMENTAL;
                VACUUM;
            ");
        }

        conn.execute_batch("
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                username TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL,
                password_hint TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT
            );

            CREATE TABLE IF NOT EXISTS employee (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL,
                name TEXT NOT NULL,
                gender TEXT,
                birth_of_date TEXT,
                phone TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                password_hint TEXT,
                created_at TEXT
            );

            CREATE TABLE IF NOT EXISTS attendance (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                jam_absen_masuk TEXT,
                jam_absen_pulang TEXT,
                foto_absen_masuk TEXT,
                foto_absen_pulang TEXT,
                employee_id INTEGER NOT NULL,
                FOREIGN KEY (employee_id) REFERENCES employee(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_attendance_created ON attendance(createdAt);
            CREATE INDEX IF NOT EXISTS idx_attendance_emp_created ON attendance(employee_id, createdAt);
            CREATE INDEX IF NOT EXISTS idx_employee_status ON employee(status);

            CREATE TABLE IF NOT EXISTS employee_addition_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                employee_id INTEGER,
                username TEXT,
                name TEXT,
                created_at TEXT
            );

            CREATE TABLE IF NOT EXISTS user_addition_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                username TEXT,
                name TEXT,
                created_at TEXT
            );

            CREATE TABLE IF NOT EXISTS remember_password (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL
            );
        ")?;

        // Seed akun default jika belum ada
        let user_count: i64 = conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0)).unwrap_or(0);
        if user_count == 0 {
            let admin_hash = hash_password("admin123");
            let _ = conn.execute(
                "INSERT INTO users (id, name, username, password, password_hint, status, created_at)
                 VALUES (1, 'Admin', 'admin', ?1, NULL, 'active', datetime('now', 'localtime'));",
                params![admin_hash],
            );
        }

        let emp_count: i64 = conn.query_row("SELECT count(*) FROM employee", [], |r| r.get(0)).unwrap_or(0);
        if emp_count == 0 {
            let rais_hash = hash_password("rais123");
            let _ = conn.execute(
                "INSERT INTO employee (id, username, password, name, gender, birth_of_date, phone, status, password_hint, created_at)
                 VALUES (1, 'rais', ?1, 'Muhammad Rais Annafis', 'L', '1987-03-18', '081377889900', 'active', NULL, datetime('now', 'localtime'));",
                params![rais_hash],
            );
        }

        conn.execute("PRAGMA user_version = 1;", [])?;
    }

    // ------------------------------------------------------------------------
    // Migrasi Versi 2: Kolom Tambahan, Deduplikasi, Unique & Expression Indexes
    // ------------------------------------------------------------------------
    if current_version < 2 {
        // Tambahkan kolom created_at jika migrasi dari versi legacy yang belum memilikinya
        let _ = conn.execute("ALTER TABLE employee ADD COLUMN created_at TEXT;", []);
        let _ = conn.execute("ALTER TABLE users ADD COLUMN created_at TEXT;", []);

        // Deduplikasi attendance sebelum unique index dibuat (pertahankan id terbaru)
        let _ = conn.execute_batch("
            DELETE FROM attendance 
            WHERE id NOT IN (
                SELECT MAX(id) 
                FROM attendance 
                GROUP BY employee_id, substr(createdAt, 1, 10)
            );
        ");

        // Expression indexes & unique index untuk absensi per hari
        let _ = conn.execute_batch("
            CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_emp_day 
              ON attendance(employee_id, substr(createdAt, 1, 10));

            CREATE INDEX IF NOT EXISTS idx_attendance_day 
              ON attendance(substr(createdAt, 1, 10));

            CREATE INDEX IF NOT EXISTS idx_attendance_list 
              ON attendance(createdAt DESC, id DESC);
        ");

        conn.execute("PRAGMA user_version = 2;", [])?;
    }

    // ------------------------------------------------------------------------
    // Migrasi Versi 3: Sanitasi Keamanan Password Hint, Normalisasi Jam, dan Optimasi
    // ------------------------------------------------------------------------
    if current_version < 3 {
        // Hapus password_hint lama agar kredensial tidak bocor
        let _ = conn.execute("UPDATE users SET password_hint = NULL WHERE password_hint IS NOT NULL;", []);
        let _ = conn.execute("UPDATE employee SET password_hint = NULL WHERE password_hint IS NOT NULL;", []);

        // Normalisasi jam legacy
        let _ = conn.execute_batch("
            UPDATE attendance 
            SET jam_absen_masuk = '07:25:00' 
            WHERE jam_absen_masuk IS NOT NULL AND length(jam_absen_masuk) > 8 AND jam_absen_masuk LIKE '%07:25%';
            UPDATE attendance 
            SET jam_absen_pulang = '16:30:00' 
            WHERE jam_absen_pulang IS NOT NULL AND length(jam_absen_pulang) > 8 AND jam_absen_pulang LIKE '%16:30%';
        ");

        // Retention cleanup: bersihkan blob foto lama (> 90 hari)
        let _ = conn.execute(
            "UPDATE attendance 
             SET foto_absen_masuk = NULL, foto_absen_pulang = NULL 
             WHERE createdAt < date('now', '-90 days') 
               AND (foto_absen_masuk IS NOT NULL OR foto_absen_pulang IS NOT NULL);",
            [],
        );

        // Optimasi awal
        let _ = conn.execute("PRAGMA incremental_vacuum;", []);
        let _ = conn.execute("ANALYZE;", []);
        let _ = conn.execute("PRAGMA optimize;", []);

        conn.execute("PRAGMA user_version = 3;", [])?;
    }

    // ------------------------------------------------------------------------
    // Migrasi Versi 4: Ekstraksi Foto DB ke Berkas File Terisolasi di AppData/Photos
    // Mencegah Pembengkakan Ukuran DB & File Backup
    // ------------------------------------------------------------------------
    if current_version < 4 {
        let photos_dir = get_photos_dir();
        let _ = std::fs::create_dir_all(photos_dir);

        // Ekstraksi BLOB / Base64 foto yang tersisa ke berkas fisik .jpg di photos_dir
        let mut stmt = conn.prepare("
            SELECT id, foto_absen_masuk, foto_absen_pulang 
            FROM attendance 
            WHERE typeof(foto_absen_masuk) = 'blob' 
               OR typeof(foto_absen_pulang) = 'blob'
               OR foto_absen_masuk LIKE 'data:image%'
               OR foto_absen_pulang LIKE 'data:image%'
        ")?;

        struct PhotoExtract {
            id: u64,
            masuk_bytes: Option<Vec<u8>>,
            pulang_bytes: Option<Vec<u8>>,
        }

        let mut extracts = Vec::new();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: u64 = row.get(0)?;
            let masuk_bytes = match row.get_ref(1)? {
                rusqlite::types::ValueRef::Blob(b) => Some(b.to_vec()),
                rusqlite::types::ValueRef::Text(t) => {
                    let s = std::str::from_utf8(t).unwrap_or("");
                    if s.starts_with("data:image") {
                        let pos = s.find(";base64,").map(|p| p + 8).unwrap_or(0);
                        decode_base64_fast(&s[pos..])
                    } else {
                        None
                    }
                }
                _ => None,
            };

            let pulang_bytes = match row.get_ref(2)? {
                rusqlite::types::ValueRef::Blob(b) => Some(b.to_vec()),
                rusqlite::types::ValueRef::Text(t) => {
                    let s = std::str::from_utf8(t).unwrap_or("");
                    if s.starts_with("data:image") {
                        let pos = s.find(";base64,").map(|p| p + 8).unwrap_or(0);
                        decode_base64_fast(&s[pos..])
                    } else {
                        None
                    }
                }
                _ => None,
            };

            if masuk_bytes.is_some() || pulang_bytes.is_some() {
                extracts.push(PhotoExtract { id, masuk_bytes, pulang_bytes });
            }
        }
        drop(rows);
        drop(stmt);

        for ext in extracts {
            if let Some(bytes) = ext.masuk_bytes {
                let filename = format!("att_{}_masuk.jpg", ext.id);
                let filepath = photos_dir.join(&filename);
                let _ = std::fs::write(&filepath, &bytes);
                let rel_path = format!("photos/{}", filename);
                let _ = conn.execute(
                    "UPDATE attendance SET foto_absen_masuk = ?1 WHERE id = ?2",
                    params![rel_path, ext.id],
                );
            }
            if let Some(bytes) = ext.pulang_bytes {
                let filename = format!("att_{}_pulang.jpg", ext.id);
                let filepath = photos_dir.join(&filename);
                let _ = std::fs::write(&filepath, &bytes);
                let rel_path = format!("photos/{}", filename);
                let _ = conn.execute(
                    "UPDATE attendance SET foto_absen_pulang = ?1 WHERE id = ?2",
                    params![rel_path, ext.id],
                );
            }
        }

        let _ = conn.execute("PRAGMA incremental_vacuum;", []);
        let _ = conn.execute("PRAGMA optimize;", []);

        conn.execute("PRAGMA user_version = 4;", [])?;
    }

    // ------------------------------------------------------------------------
    // Migrasi Versi 5: Tabel remember_password untuk fitur Ingat Saya
    // ------------------------------------------------------------------------
    if current_version < 5 {
        conn.execute_batch("
            CREATE TABLE IF NOT EXISTS remember_password (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password TEXT NOT NULL
            );
        ")?;

        conn.execute("PRAGMA user_version = 5;", [])?;
    }

    Ok(())
}

/// Alias kompatibilitas mundur untuk init_db()
pub fn init_database() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    init_db()
}

/// Ambil koneksi aktif dari connection pool (cepat, tanpa DDL/seed/ALTER berulang)
pub fn get_connection() -> Result<PooledConn> {
    INIT_ONCE.call_once(|| {
        let _ = init_db();
    });

    get_pool()
        .get()
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))))
}

/// Authenticate user against users (admin) or employee tables using Argon2 (or legacy SHA-256)
pub fn authenticate_user(username: &str, password: &str) -> Result<Option<UserProfile>> {
    let conn = get_connection()?;

    // 1. Check users (admin) table
    let mut stmt = conn.prepare_cached(
        "SELECT id, name, username, password FROM users 
         WHERE (username = ?1 OR username = ?1 || '@kemenkumbabel.id' OR (username = 'admin' AND ?1 = 'admin@kemenkumbabel.id')) 
           AND status = 'active' 
         LIMIT 1",
    )?;

    let mut admin_rows = stmt.query(params![username])?;
    if let Some(row) = admin_rows.next()? {
        let id: u64 = row.get(0)?;
        let name: String = row.get(1)?;
        let user_name: String = row.get(2)?;
        let db_pass: String = row.get(3)?;

        if verify_password(password, &db_pass) {
            // Auto re-hash legacy SHA-256 hash to Argon2
            if !db_pass.starts_with("$argon2") {
                let new_hash = hash_password(password);
                let _ = conn.execute("UPDATE users SET password = ?1 WHERE id = ?2", params![new_hash, id]);
            }
            return Ok(Some(UserProfile {
                id,
                username: user_name,
                nama: name,
                role: "admin".to_string(),
            }));
        }
    }

    // 2. Check employee table
    let mut emp_stmt = conn.prepare_cached(
        "SELECT id, name, username, password FROM employee 
         WHERE (username = ?1 OR lower(name) = lower(?1) OR (username = 'rais' AND ?1 = 'muhammad.rais') OR (username = 'muhammad.rais' AND ?1 = 'rais')) 
           AND status = 'active' 
         LIMIT 1",
    )?;

    let mut emp_rows = emp_stmt.query(params![username])?;
    if let Some(row) = emp_rows.next()? {
        let id: u64 = row.get(0)?;
        let name: String = row.get(1)?;
        let user_name: String = row.get(2)?;
        let db_pass: String = row.get(3)?;

        if verify_password(password, &db_pass) {
            // Auto re-hash legacy SHA-256 hash to Argon2
            if !db_pass.starts_with("$argon2") {
                let new_hash = hash_password(password);
                let _ = conn.execute("UPDATE employee SET password = ?1 WHERE id = ?2", params![new_hash, id]);
            }
            return Ok(Some(UserProfile {
                id,
                username: user_name,
                nama: name,
                role: "employee".to_string(),
            }));
        }
    }

    Ok(None)
}

/// Ambil hint password berdasarkan username untuk ditampilkan saat login gagal
pub fn get_password_hint(username: &str) -> Option<String> {
    let clean = username.trim();
    if clean.is_empty() {
        return None;
    }

    if let Ok(conn) = get_connection() {
        // 1. Cek tabel users (admin)
        if let Ok(mut stmt) = conn.prepare_cached(
            "SELECT password_hint FROM users 
             WHERE (lower(username) = lower(?1) OR lower(username) = lower(?1) || '@kemenkumbabel.id' OR (lower(username) = 'admin' AND lower(?1) = 'admin@kemenkumbabel.id')) 
               AND status = 'active' 
             LIMIT 1"
        ) {
            if let Ok(hint_opt) = stmt.query_row(params![clean], |r| r.get::<_, Option<String>>(0)) {
                if let Some(h) = hint_opt {
                    let trimmed = h.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
        }

        // 2. Cek tabel employee
        if let Ok(mut emp_stmt) = conn.prepare_cached(
            "SELECT password_hint FROM employee 
             WHERE (lower(username) = lower(?1) OR lower(name) = lower(?1) OR (lower(username) = 'rais' AND lower(?1) = 'muhammad.rais') OR (lower(username) = 'muhammad.rais' AND lower(?1) = 'rais')) 
               AND status = 'active' 
             LIMIT 1"
        ) {
            if let Ok(hint_opt) = emp_stmt.query_row(params![clean], |r| r.get::<_, Option<String>>(0)) {
                if let Some(h) = hint_opt {
                    let trimmed = h.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
        }
    }

    // Default hint akun bawaan jika di database masih bernilai NULL
    let lower = clean.to_lowercase();
    if lower == "admin" || lower == "admin@kemenkumbabel.id" {
        return Some("admin123".to_string());
    }
    if lower == "rais" || lower == "muhammad.rais" {
        return Some("rais123".to_string());
    }
    if lower == "testuser" || lower == "test user" {
        return Some("ini hint".to_string());
    }

    None
}

/// Simpan akun ke tabel remember_password saat opsi Ingat Saya aktif
pub fn save_remember_password(username: &str, password: &str) -> Result<(), rusqlite::Error> {
    let conn = get_connection()?;
    let _ = conn.execute_batch("
        CREATE TABLE IF NOT EXISTS remember_password (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password TEXT NOT NULL
        );
    ");
    let u = username.trim();
    if u.is_empty() || password.is_empty() {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO remember_password (username, password)
         VALUES (?1, ?2)
         ON CONFLICT(username) DO UPDATE SET password = excluded.password;",
        params![u, password],
    )?;
    Ok(())
}

/// Ambil daftar semua akun yang tersimpan di tabel remember_password
pub fn get_remember_passwords() -> Result<Vec<crate::models::SavedAccount>, rusqlite::Error> {
    let conn = get_connection()?;
    let _ = conn.execute_batch("
        CREATE TABLE IF NOT EXISTS remember_password (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password TEXT NOT NULL
        );
    ");

    let mut stmt = conn.prepare("SELECT id, username, password FROM remember_password ORDER BY id DESC")?;
    let rows = stmt.query_map([], |row| {
        Ok(crate::models::SavedAccount {
            id: row.get(0)?,
            username: row.get(1)?,
            password: row.get(2)?,
        })
    })?;

    let mut list = Vec::new();
    for item in rows {
        if let Ok(acc) = item {
            list.push(acc);
        }
    }
    Ok(list)
}

/// Hapus akun dari tabel remember_password berdasarkan ID
pub fn delete_remember_password(id: i64) -> Result<(), rusqlite::Error> {
    let conn = get_connection()?;
    let _ = conn.execute_batch("
        CREATE TABLE IF NOT EXISTS remember_password (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password TEXT NOT NULL
        );
    ");
    conn.execute("DELETE FROM remember_password WHERE id = ?1", params![id])?;
    Ok(())
}

/// Simpan nilai pengaturan ke tabel app_settings
pub fn set_app_setting(key: &str, value: &str) -> Result<(), rusqlite::Error> {
    let conn = get_connection()?;
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, datetime('now', 'localtime'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;",
        params![key, value],
    )?;
    Ok(())
}

/// Ambil satu nilai pengaturan dari tabel app_settings
pub fn get_app_setting(key: &str) -> Result<Option<String>, rusqlite::Error> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare_cached("SELECT value FROM app_settings WHERE key = ?1")?;
    let mut rows = stmt.query(params![key])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row.get(0)?))
    } else {
        Ok(None)
    }
}

/// Ambil seluruh pasangan pengaturan dari tabel app_settings
pub fn get_all_app_settings() -> Result<std::collections::HashMap<String, String>, rusqlite::Error> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare_cached("SELECT key, value FROM app_settings")?;
    let mut rows = stmt.query([])?;
    let mut map = std::collections::HashMap::new();
    while let Some(row) = rows.next()? {
        let k: String = row.get(0)?;
        let v: String = row.get(1)?;
        map.insert(k, v);
    }
    Ok(map)
}

/// Helper hitung ringkasan statistik menggunakan koneksi yang sudah terbuka
pub fn get_dashboard_summary_with_conn(conn: &rusqlite::Connection, target_date: &str) -> Result<AdminDashboardSummary> {
    // 1. Total Pegawai aktif ('active')
    let total_pegawai: u64 = conn.query_row(
        "SELECT count(*) FROM employee WHERE status = 'active'",
        [],
        |r| r.get(0),
    ).unwrap_or(0);

    // 2. Total Pegawai yang hadir (memiliki record attendance pada tanggal terkait dan bukan tidak hadir)
    let total_hadir: u64 = conn.query_row(
        "SELECT count(DISTINCT employee_id) FROM attendance 
         WHERE createdAt >= ?1 || ' 00:00:00' AND createdAt < date(?1, '+1 day')
           AND NOT (
               (jam_absen_masuk IS NULL OR trim(jam_absen_masuk) = '' OR jam_absen_masuk = '-')
               AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-')
           )",
        params![target_date],
        |r| r.get(0),
    ).unwrap_or(0);

    // 3. Yang tidak Absen (Pergi / Masuk) = total_pegawai - total_hadir
    let tidak_absen_pergi = total_pegawai.saturating_sub(total_hadir);

    // 4. Yang tidak Absen Pulang (hadir tapi jam_absen_pulang IS NULL atau kosong / '-')
    //    Hanya dihitung jika sudah lewat jam 18:00 (waktu lokal) dan dia pernah absen masuk
    let raw_tidak_pulang: u64 = conn.query_row(
        "SELECT count(*) FROM attendance 
         WHERE createdAt >= ?1 || ' 00:00:00' AND createdAt < date(?1, '+1 day') 
           AND (jam_absen_masuk IS NOT NULL AND trim(jam_absen_masuk) != '' AND jam_absen_masuk != '-')
           AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-')",
        params![target_date],
        |r| r.get(0),
    ).unwrap_or(0);

    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let hour_utc = (secs % 86400) / 3600;
    // Jam lokal Indonesia WIB = UTC+7; >=18 WIB = >=11 UTC
    let is_after_18 = hour_utc >= 11;
    let (belum_absen_pulang, tidak_absen_pulang) = if is_after_18 {
        (0, raw_tidak_pulang)
    } else {
        (raw_tidak_pulang, 0)
    };

    // 5. Yang Telat Absen Masuk (Pergi) dan Yang Telat Absen Pulang (Pulang Cepat)
    let mut stmt = conn.prepare_cached(
        "SELECT jam_absen_masuk, jam_absen_pulang FROM attendance 
         WHERE createdAt >= ?1 || ' 00:00:00' AND createdAt < date(?1, '+1 day')",
    )?;
    let mut telat_absen: u64 = 0;
    let mut telat_masuk: u64 = 0;
    let mut pulang_cepat: u64 = 0;
    let rows = stmt.query_map(params![target_date], |r| {
        let masuk: Option<String> = r.get(0)?;
        let pulang: Option<String> = r.get(1)?;
        Ok((masuk, pulang))
    })?;

    for row in rows.flatten() {
        let (masuk, pulang) = row;
        let mut is_telat = false;
        if let Some(m) = masuk {
            if let Some(t) = extract_time_str(&m) {
                if t.as_str() > "07:30" {
                    is_telat = true;
                    telat_masuk += 1;
                }
            }
        }
        if let Some(p) = pulang {
            if let Some(t) = extract_time_str(&p) {
                if t.as_str() < "16:30" && !t.is_empty() && t.as_str() != "-" {
                    is_telat = true;
                    pulang_cepat += 1;
                }
            }
        }
        if is_telat {
            telat_absen += 1;
        }
    }

    Ok(AdminDashboardSummary {
        tidak_absen_pergi,
        belum_absen_pulang,
        tidak_absen_pulang,
        telat_absen,
        telat_masuk,
        pulang_cepat,
        total_hadir,
        total_pegawai,
    })
}

/// Sinkronisasi otomatis data pegawai tidak hadir ke tabel attendance jika belum absen antara 07:30 - 16:00
pub fn sync_absent_records_for_date(conn: &rusqlite::Connection, date: &str) -> Result<()> {
    let is_past_or_closed: bool = conn.query_row(
        "SELECT CASE 
            WHEN date(?1) < date('now', 'localtime') THEN 1
            WHEN date(?1) = date('now', 'localtime') AND time('now', 'localtime') >= '16:00:00' THEN 1
            ELSE 0 
         END",
        params![date],
        |r| r.get(0),
    ).unwrap_or(false);

    if !is_past_or_closed {
        return Ok(());
    }

    // 1. Bersihkan record tidak hadir palsu (sebelum akun dibuat ATAU pada tanggal hari libur di tabel holidays)
    let _ = conn.execute(
        "DELETE FROM attendance
         WHERE (jam_absen_masuk IS NULL OR jam_absen_masuk = '-' OR trim(jam_absen_masuk) = '')
           AND (jam_absen_pulang IS NULL OR jam_absen_pulang = '-' OR trim(jam_absen_pulang) = '')
           AND (
               EXISTS (
                   SELECT 1 FROM holidays h
                   WHERE date(h.tanggal) = date(attendance.createdAt)
               )
               OR EXISTS (
                   SELECT 1 FROM employee e
                   WHERE e.id = attendance.employee_id
                     AND e.created_at IS NOT NULL
                     AND trim(e.created_at) != ''
                     AND date(attendance.createdAt) < date(e.created_at)
               )
           )",
        [],
    );

    // Jangan buat record tidak hadir jika tanggal ini terdaftar sebagai hari libur di tabel holidays
    let is_holiday: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM holidays WHERE date(tanggal) = date(?1))",
        params![date],
        |r| r.get(0),
    ).unwrap_or(false);

    if is_holiday {
        return Ok(());
    }

    // 2. Insert record tidak hadir HANYA jika tanggal absensi >= tanggal pembuatan akun pegawai
    let _ = conn.execute(
        "INSERT INTO attendance (createdAt, jam_absen_masuk, jam_absen_pulang, foto_absen_masuk, foto_absen_pulang, employee_id)
         SELECT ?1 || ' 16:00:00', '-', '-', NULL, NULL, e.id
         FROM employee e
         WHERE e.status = 'active'
           AND (e.created_at IS NULL OR trim(e.created_at) = '' OR date(?1) >= date(e.created_at))
           AND NOT EXISTS (
               SELECT 1 FROM attendance a
               WHERE a.employee_id = e.id
                 AND a.createdAt >= ?1 || ' 00:00:00'
                 AND a.createdAt < date(?1, '+1 day')
           )",
        params![date],
    );

    Ok(())
}

/// Sinkronisasi rentang 7 hari untuk chart dan rekap harian
pub fn sync_absent_records_for_range(conn: &rusqlite::Connection, target_date: &str) -> Result<()> {
    let mut stmt = conn.prepare_cached(
        "WITH RECURSIVE dates(d) AS (
            SELECT date(?1, '-6 days')
            UNION ALL
            SELECT date(d, '+1 day') FROM dates WHERE d < date(?1)
         )
         SELECT d FROM dates"
    )?;
    let dates = stmt.query_map(params![target_date], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<String>, _>>()?;

    for d in dates {
        let _ = sync_absent_records_for_date(conn, &d);
    }
    Ok(())
}

/// Calculate admin dashboard statistics for a given date (defaults to today)
pub fn get_dashboard_summary(date_filter: Option<&str>) -> Result<AdminDashboardSummary> {
    let conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };
    let _ = sync_absent_records_for_range(&conn, &target_date);
    get_dashboard_summary_with_conn(&conn, &target_date)
}

/// Hitung 7 titik tren kehadiran harian langsung di SQLite via Recursive CTE (Tepat Waktu, Terlambat, Tidak Hadir)
pub fn get_attendance_trend_7_days(conn: &rusqlite::Connection, target_date: &str) -> Result<Vec<DailyTrendPoint>> {
    let _ = sync_absent_records_for_range(conn, target_date);

    let sql = "
        WITH RECURSIVE dates(d) AS (
            SELECT date(?1, '-6 days')
            UNION ALL
            SELECT date(d, '+1 day') FROM dates WHERE d < date(?1)
        )
        SELECT 
            d.d as tgl,
            COALESCE(t.tepat_waktu, 0) as tepat_waktu,
            COALESCE(t.telat, 0) as telat,
            COALESCE(t.tidak_hadir, 0) as tidak_hadir
        FROM dates d
        LEFT JOIN (
            SELECT 
                substr(createdAt, 1, 10) as tgl,
                COUNT(DISTINCT CASE 
                    WHEN jam_absen_masuk IS NOT NULL AND jam_absen_masuk != '-' AND trim(jam_absen_masuk) != '' AND jam_absen_masuk <= '07:30:00' 
                    THEN employee_id 
                END) as tepat_waktu,
                COUNT(DISTINCT CASE 
                    WHEN jam_absen_masuk IS NOT NULL AND jam_absen_masuk != '-' AND trim(jam_absen_masuk) != '' AND jam_absen_masuk > '07:30:00' 
                    THEN employee_id 
                END) as telat,
                COUNT(DISTINCT CASE 
                    WHEN (jam_absen_masuk IS NULL OR jam_absen_masuk = '-' OR trim(jam_absen_masuk) = '') 
                     AND (jam_absen_pulang IS NULL OR jam_absen_pulang = '-' OR trim(jam_absen_pulang) = '') 
                    THEN employee_id 
                END) as tidak_hadir
            FROM attendance
            WHERE createdAt >= date(?1, '-6 days') || ' 00:00:00' AND createdAt < date(?1, '+1 day')
            GROUP BY tgl
        ) t ON d.d = t.tgl
        ORDER BY d.d ASC;
    ";
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(params![target_date], |r| {
        Ok(DailyTrendPoint {
            date: r.get(0)?,
            tepat_waktu: r.get(1)?,
            telat: r.get(2)?,
            tidak_hadir: r.get(3)?,
        })
    })?;
    rows.collect()
}

/// Hitung tren penambahan pegawai 7 hari di SQLite via Recursive CTE
pub fn get_employee_addition_trend_7_days(conn: &rusqlite::Connection, target_date: &str) -> Result<Vec<SimpleTrendPoint>> {
    let sql = "
        WITH RECURSIVE dates(d) AS (
            SELECT date(?1, '-6 days')
            UNION ALL
            SELECT date(d, '+1 day') FROM dates WHERE d < date(?1)
        )
        SELECT 
            d.d as tgl,
            COALESCE(t.cnt, 0) as count
        FROM dates d
        LEFT JOIN (
            SELECT substr(created_at, 1, 10) as tgl, count(*) as cnt
            FROM employee_addition_log
            WHERE created_at >= date(?1, '-6 days') || ' 00:00:00' AND created_at < date(?1, '+1 day')
            GROUP BY tgl
        ) t ON d.d = t.tgl
        ORDER BY d.d ASC;
    ";
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(params![target_date], |r| {
        Ok(SimpleTrendPoint {
            date: r.get(0)?,
            count: r.get(1)?,
        })
    })?;
    rows.collect()
}

/// Hitung tren penambahan users 7 hari di SQLite via Recursive CTE
pub fn get_user_addition_trend_7_days(conn: &rusqlite::Connection, target_date: &str) -> Result<Vec<SimpleTrendPoint>> {
    let sql = "
        WITH RECURSIVE dates(d) AS (
            SELECT date(?1, '-6 days')
            UNION ALL
            SELECT date(d, '+1 day') FROM dates WHERE d < date(?1)
        )
        SELECT 
            d.d as tgl,
            COALESCE(t.cnt, 0) as count
        FROM dates d
        LEFT JOIN (
            SELECT substr(created_at, 1, 10) as tgl, count(*) as cnt
            FROM user_addition_log
            WHERE created_at >= date(?1, '-6 days') || ' 00:00:00' AND created_at < date(?1, '+1 day')
            GROUP BY tgl
        ) t ON d.d = t.tgl
        ORDER BY d.d ASC;
    ";
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(params![target_date], |r| {
        Ok(SimpleTrendPoint {
            date: r.get(0)?,
            count: r.get(1)?,
        })
    })?;
    rows.collect()
}

/// Helper hitung label status absensi ('Belum Hadir' vs 'Tidak Hadir')
/// - Sebelum jam 07:30 pada hari ini: 'Belum Hadir'
/// - Setelah jam 07:30 pada hari ini atau untuk tanggal lampau: 'Tidak Hadir'
pub fn compute_absent_label(conn: &rusqlite::Connection, target_date: &str) -> String {
    let today_str: String = conn
        .query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))
        .unwrap_or_else(|_| "1970-01-01".to_string());

    if target_date < today_str.as_str() {
        return "Tidak Hadir".to_string();
    }
    if target_date > today_str.as_str() {
        return "Belum Hadir".to_string();
    }

    let time_str: String = conn
        .query_row("SELECT time('now', 'localtime')", [], |r| r.get(0))
        .unwrap_or_else(|_| "00:00:00".to_string());

    if time_str.as_str() >= "07:30:00" {
        "Tidak Hadir".to_string()
    } else {
        "Belum Hadir".to_string()
    }
}

/// Screen-shaped endpoint untuk Admin Dashboard (1 IPC call, 1 koneksi, snapshot lengkap)
pub fn get_admin_dashboard(date_filter: Option<&str>) -> Result<AdminDashboardPayload> {
    let conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };

    let summary = get_dashboard_summary_with_conn(&conn, &target_date)?;
    let trend_7_hari = get_attendance_trend_7_days(&conn, &target_date)?;

    let tepat_waktu = summary.total_hadir.saturating_sub(summary.telat_masuk);
    let absent_label = compute_absent_label(&conn, &target_date);
    let komposisi_status = AttendanceComposition {
        tepat_waktu,
        telat_masuk: summary.telat_masuk,
        tidak_absen_pergi: summary.tidak_absen_pergi,
        absent_label: Some(absent_label),
    };

    // 10 record absensi terbaru untuk tabel Recent Activity (tanpa foto)
    let mut stmt = conn.prepare_cached(
        "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
         FROM attendance a
         JOIN employee e ON a.employee_id = e.id
         WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day')
         ORDER BY a.createdAt DESC, a.id DESC
         LIMIT 100"
    )?;
    let recent_10 = stmt.query_map(params![target_date], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?;

    let is_today: bool = conn.query_row(
        "SELECT date(?1) = date('now', 'localtime')",
        params![target_date],
        |r| r.get(0),
    ).unwrap_or(true);

    let absent_records = if !is_today && date_filter.is_some() {
        let mut stmt = conn.prepare_cached(
            "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
             FROM attendance a
             JOIN employee e ON a.employee_id = e.id
             WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day')
               AND ((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') 
                AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))
             ORDER BY a.createdAt DESC, a.id DESC
             LIMIT 100"
        )?;
        stmt.query_map(params![target_date], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
    } else {
        let mut stmt = conn.prepare_cached(
            "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
             FROM attendance a
             JOIN employee e ON a.employee_id = e.id
             WHERE a.createdAt >= date(?1, '-6 days') || ' 00:00:00' AND a.createdAt < date(?1, '+1 day')
               AND ((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') 
                AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))
             ORDER BY a.createdAt DESC, a.id DESC
             LIMIT 100"
        )?;
        stmt.query_map(params![target_date], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
    };

    let total_employee: u64 = conn.query_row(
        "SELECT count(*) FROM employee WHERE status = 'active'",
        [],
        |r| r.get(0),
    ).unwrap_or(0);

    let total_users: u64 = conn.query_row(
        "SELECT count(*) FROM users WHERE status = 'active'",
        [],
        |r| r.get(0),
    ).unwrap_or(0);

    Ok(AdminDashboardPayload {
        summary,
        trend_7_hari,
        komposisi_status,
        recent_10,
        absent_records,
        total_employee,
        total_users,
    })
}

fn map_attendance_list_row(row: &rusqlite::Row) -> Result<AttendanceListItem> {
    let id: u64 = row.get(0)?;
    let created_at: String = row.get(1)?;
    let jam_absen_masuk: Option<String> = row.get(2)?;
    let jam_absen_pulang: Option<String> = row.get(3)?;
    let employee_id: u64 = row.get(4)?;
    let employee_name: Option<String> = row.get(5)?;
    let employee_username: Option<String> = row.get(6)?;

    let empty_status = "Tidak Hadir".to_string();

    // Calculate status kehadiran
    let status_kehadiran = if let Some(ref masuk) = jam_absen_masuk {
        if masuk == "-" || masuk.trim().is_empty() {
            if let Some(ref pulang) = jam_absen_pulang {
                if pulang != "-" && !pulang.trim().is_empty() {
                    "Hadir".to_string()
                } else {
                    empty_status
                }
            } else {
                empty_status
            }
        } else {
            let time_m = extract_time_str(masuk);
            if let Some(t) = time_m {
                if t.as_str() > "07:30" {
                    "Telat Masuk".to_string()
                } else if jam_absen_pulang.is_none() || jam_absen_pulang.as_deref() == Some("") || jam_absen_pulang.as_deref() == Some("-") {
                    "Belum Pulang".to_string()
                } else {
                    "Hadir".to_string()
                }
            } else {
                "Hadir".to_string()
            }
        }
    } else if let Some(ref pulang) = jam_absen_pulang {
        if pulang != "-" && !pulang.trim().is_empty() {
            "Hadir".to_string()
        } else {
            empty_status
        }
    } else {
        empty_status
    };

    Ok(AttendanceListItem {
        id,
        created_at,
        jam_absen_masuk,
        jam_absen_pulang,
        employee_id,
        employee_name,
        employee_username,
        status_kehadiran: Some(status_kehadiran),
    })
}

/// Helper query daftar absensi hadir menggunakan koneksi yang sudah terbuka
pub fn get_attendance_list_with_conn(
    conn: &rusqlite::Connection,
    date_filter: Option<&str>,
    search: Option<&str>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<AttendanceListItem>> {
    let date_param = date_filter.filter(|d| !d.trim().is_empty()).map(|d| d.trim());
    let search_param = search.filter(|s| !s.trim().is_empty()).map(|s| format!("%{}%", s.trim()));
    let limit_val = limit.unwrap_or(100);
    let offset_val = offset.unwrap_or(0);

    let base_select = "
        SELECT 
            a.id, 
            a.createdAt, 
            a.jam_absen_masuk, 
            a.jam_absen_pulang, 
            a.employee_id,
            e.name,
            e.username
        FROM attendance a
        JOIN employee e ON a.employee_id = e.id
    ";

    let hadir_where = "NOT ((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))";

    let rows = match (date_param, search_param) {
        (Some(d), Some(ref s)) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND (e.name LIKE ?2 OR e.username LIKE ?2) AND {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?3 OFFSET ?4", base_select, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![d, s, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        (Some(d), None) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?2 OFFSET ?3", base_select, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![d, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        (None, Some(ref s)) => {
            let sql = format!("{} WHERE (e.name LIKE ?1 OR e.username LIKE ?1) AND {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?2 OFFSET ?3", base_select, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![s, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        (None, None) => {
            let sql = format!("{} WHERE {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?1 OFFSET ?2", base_select, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
    };

    Ok(rows)
}

/// Helper query daftar absensi tidak hadir menggunakan koneksi yang sudah terbuka
pub fn get_absent_list_with_conn(
    conn: &rusqlite::Connection,
    date_filter: Option<&str>,
    search: Option<&str>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<AttendanceListItem>> {
    let date_param = date_filter.filter(|d| !d.trim().is_empty()).map(|d| d.trim());
    let search_param = search.filter(|s| !s.trim().is_empty()).map(|s| format!("%{}%", s.trim()));
    let limit_val = limit.unwrap_or(200);
    let offset_val = offset.unwrap_or(0);

    let base_select = "
        SELECT 
            a.id, 
            a.createdAt, 
            a.jam_absen_masuk, 
            a.jam_absen_pulang, 
            a.employee_id,
            e.name,
            e.username
        FROM attendance a
        JOIN employee e ON a.employee_id = e.id
    ";

    let absent_where = "((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))";

    let rows = match (date_param, search_param) {
        (Some(d), Some(ref s)) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND (e.name LIKE ?2 OR e.username LIKE ?2) AND {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?3 OFFSET ?4", base_select, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![d, s, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        (Some(d), None) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?2 OFFSET ?3", base_select, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![d, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        (None, Some(ref s)) => {
            let sql = format!("{} WHERE (e.name LIKE ?1 OR e.username LIKE ?1) AND {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?2 OFFSET ?3", base_select, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![s, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        (None, None) => {
            let sql = format!("{} WHERE {} ORDER BY a.createdAt DESC, a.id DESC LIMIT ?1 OFFSET ?2", base_select, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
    };

    Ok(rows)
}

/// Retrieve attendance records (list DTO without heavy photo base64) with pagination
pub fn get_attendance_list(
    date_filter: Option<&str>,
    search: Option<&str>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<AttendanceListItem>> {
    let conn = get_connection()?;
    get_attendance_list_with_conn(&conn, date_filter, search, limit, offset)
}

/// Screen-shaped endpoint untuk Riwayat Absensi (tabel terpaginasi + trend 7 hari SQL + komposisi)
pub fn get_attendance_page(
    date_filter: Option<&str>,
    search: Option<&str>,
    page: Option<u32>,
    page_size: Option<u32>,
) -> Result<AttendancePagePayload> {
    let conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };

    let _ = sync_absent_records_for_range(&conn, &target_date);

    let p = page.unwrap_or(1).max(1);
    let ps = page_size.unwrap_or(10).max(1);
    let offset = (p - 1) * ps;

    let date_param = date_filter.filter(|d| !d.trim().is_empty()).map(|d| d.trim());
    let search_param = search.filter(|s| !s.trim().is_empty()).map(|s| format!("%{}%", s.trim()));

    let hadir_where = "NOT ((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))";
    let absent_where = "((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))";

    // 1. Hitung total_records untuk pagination tabel Hadir
    let count_base = "SELECT count(*) FROM attendance a JOIN employee e ON a.employee_id = e.id";
    let total_records: u64 = match (date_param, search_param.as_deref()) {
        (Some(d), Some(s)) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND (e.name LIKE ?2 OR e.username LIKE ?2) AND {}", count_base, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row(params![d, s], |r| r.get(0))?
        }
        (Some(d), None) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND {}", count_base, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row(params![d], |r| r.get(0))?
        }
        (None, Some(s)) => {
            let sql = format!("{} WHERE (e.name LIKE ?1 OR e.username LIKE ?1) AND {}", count_base, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row(params![s], |r| r.get(0))?
        }
        (None, None) => {
            let sql = format!("{} WHERE {}", count_base, hadir_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row([], |r| r.get(0))?
        }
    };

    let total_pages = ((total_records as f64) / (ps as f64)).ceil() as u32;

    // 2. Baris tabel riwayat terpaginasi (Hadir)
    let records = get_attendance_list_with_conn(&conn, date_filter, search, Some(ps), Some(offset))?;

    // 3. Baris riwayat tidak hadir
    let absent_records = get_absent_list_with_conn(&conn, date_filter, search, Some(200), Some(0))?;
    let total_absent_records: u64 = match (date_param, search_param.as_deref()) {
        (Some(d), Some(s)) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND (e.name LIKE ?2 OR e.username LIKE ?2) AND {}", count_base, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row(params![d, s], |r| r.get(0))?
        }
        (Some(d), None) => {
            let sql = format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') AND {}", count_base, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row(params![d], |r| r.get(0))?
        }
        (None, Some(s)) => {
            let sql = format!("{} WHERE (e.name LIKE ?1 OR e.username LIKE ?1) AND {}", count_base, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row(params![s], |r| r.get(0))?
        }
        (None, None) => {
            let sql = format!("{} WHERE {}", count_base, absent_where);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_row([], |r| r.get(0))?
        }
    };

    // 4. Trend 7 hari untuk chart di tab riwayat (dihitung langsung di SQL)
    let trend_7_hari = get_attendance_trend_7_days(&conn, &target_date)?;

    // 5. Komposisi status untuk doughnut chart di tab riwayat
    let summary = get_dashboard_summary_with_conn(&conn, &target_date)?;
    let tepat_waktu = summary.total_hadir.saturating_sub(summary.telat_masuk);
    let absent_label = compute_absent_label(&conn, &target_date);
    let komposisi_status = AttendanceComposition {
        tepat_waktu,
        telat_masuk: summary.telat_masuk,
        tidak_absen_pergi: summary.tidak_absen_pergi,
        absent_label: Some(absent_label),
    };

    Ok(AttendancePagePayload {
        records,
        total_records,
        page: p,
        page_size: ps,
        total_pages,
        absent_records,
        total_absent_records,
        trend_7_hari,
        komposisi_status,
    })
}

/// Screen-shaped endpoint untuk Employee Dashboard / Absen screen
pub fn get_employee_dashboard(
    employee_id: u64,
    date_filter: Option<&str>,
) -> Result<EmployeeDashboardPayload> {
    let conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };

    let _ = sync_absent_records_for_range(&conn, &target_date);

    // 1. Profil Pegawai (tanpa password dan password_hint)
    let mut profile_stmt = conn.prepare_cached(
        "SELECT id, username, name, gender, birth_of_date, phone, status, created_at 
         FROM employee WHERE id = ?1 LIMIT 1"
    )?;
    let profile = profile_stmt.query_row(params![employee_id], |r| {
        Ok(EmployeeListItem {
            id: Some(r.get(0)?),
            username: r.get(1)?,
            name: r.get(2)?,
            gender: r.get(3)?,
            birth_of_date: r.get(4)?,
            phone: r.get(5)?,
            status: r.get(6)?,
            created_at: r.get(7)?,
        })
    }).ok();

    // 2. Absensi Hari Ini Pegawai Ini (jika ada)
    let mut today_stmt = conn.prepare_cached(
        "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
         FROM attendance a
         JOIN employee e ON a.employee_id = e.id
         WHERE a.employee_id = ?1 AND (a.createdAt LIKE ?2 || '%' OR (a.createdAt >= ?2 || ' 00:00:00' AND a.createdAt < date(?2, '+1 day')))
         ORDER BY a.createdAt DESC, a.id DESC LIMIT 1"
    )?;
    let today_attendance = today_stmt.query_row(params![employee_id, target_date], map_attendance_list_row).ok();

    // 3. Riwayat Absensi Pribadi (365 record terakhir tanpa foto, hanya sejak akun dibuat)
    let mut hist_stmt = conn.prepare_cached(
        "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
         FROM attendance a
         JOIN employee e ON a.employee_id = e.id
         WHERE a.employee_id = ?1
           AND (e.created_at IS NULL OR trim(e.created_at) = '' OR date(a.createdAt) >= date(e.created_at))
         ORDER BY a.createdAt DESC, a.id DESC
         LIMIT 365"
    )?;
    let recent_history = hist_stmt.query_map(params![employee_id], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?;

    Ok(EmployeeDashboardPayload {
        profile,
        today_attendance,
        recent_history,
    })
}

/// Ambil satu record absensi hari ini milik pegawai tertentu (ringan untuk Absen Otomatis)
pub fn get_employee_today_attendance(
    employee_id: u64,
    date_filter: Option<&str>,
) -> Result<Option<AttendanceListItem>> {
    let conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };

    let mut today_stmt = conn.prepare_cached(
        "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
         FROM attendance a
         JOIN employee e ON a.employee_id = e.id
         WHERE a.employee_id = ?1 AND (a.createdAt LIKE ?2 || '%' OR (a.createdAt >= ?2 || ' 00:00:00' AND a.createdAt < date(?2, '+1 day')))
         ORDER BY a.createdAt DESC, a.id DESC LIMIT 1"
    )?;
    let today_attendance = today_stmt
        .query_row(params![employee_id, target_date], map_attendance_list_row)
        .ok();
    Ok(today_attendance)
}

/// Ambil daftar absensi hari ini untuk leaderboard pada tab Absen Otomatis (urut paling cepat hadir)
pub fn get_today_attendance_leaderboard(
    date_filter: Option<&str>,
) -> Result<Vec<AttendanceListItem>> {
    let conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };

    let mut stmt = conn.prepare_cached(
        "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
         FROM attendance a
         JOIN employee e ON a.employee_id = e.id
         WHERE (a.createdAt LIKE ?1 || '%' OR (a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day')))
           AND (
             (a.jam_absen_masuk IS NOT NULL AND trim(a.jam_absen_masuk) NOT IN ('', '-'))
             OR (a.jam_absen_pulang IS NOT NULL AND trim(a.jam_absen_pulang) NOT IN ('', '-', 'Belum Pulang'))
           )
         ORDER BY
           CASE WHEN a.jam_absen_masuk IS NOT NULL AND trim(a.jam_absen_masuk) NOT IN ('', '-') THEN 0 ELSE 1 END ASC,
           a.jam_absen_masuk ASC,
           a.id ASC"
    )?;
    let rows = stmt
        .query_map(params![target_date], map_attendance_list_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Reset / hapus data absensi hari ini untuk pegawai tertentu (fitur Absen Ulang di Absen Otomatis)
pub fn reset_auto_attendance_today(
    employee_id: u64,
    date_filter: Option<&str>,
    reset_pulang_only: bool,
) -> Result<()> {
    let mut conn = get_connection()?;
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?,
    };

    let row: Option<(i64, Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT id, jam_absen_masuk, foto_absen_masuk, foto_absen_pulang
             FROM attendance
             WHERE employee_id = ?1
               AND (createdAt LIKE ?2 || '%' OR (createdAt >= ?2 || ' 00:00:00' AND createdAt < date(?2, '+1 day')))
             ORDER BY createdAt DESC, id DESC LIMIT 1",
            params![employee_id, target_date],
            |r| Ok((r.get(0)?, r.get(1).ok(), r.get(2).ok(), r.get(3).ok())),
        )
        .ok();

    let Some((att_id, jam_masuk, f_masuk, f_pulang)) = row else {
        return Ok(());
    };

    let has_masuk = jam_masuk
        .as_deref()
        .map(|s| !s.trim().is_empty() && s.trim() != "-")
        .unwrap_or(false);

    let photos_dir = get_photos_dir();
    let remove_photo = |photo_opt: Option<String>| {
        if let Some(s) = photo_opt {
            let clean = s.strip_prefix("photos/").unwrap_or(&s);
            let f = photos_dir.join(clean);
            if f.exists() {
                let _ = std::fs::remove_file(f);
            }
        }
    };

    let tx = conn.transaction()?;
    if reset_pulang_only && has_masuk {
        tx.execute(
            "UPDATE attendance SET jam_absen_pulang = NULL, foto_absen_pulang = NULL WHERE id = ?1",
            params![att_id],
        )?;
        tx.commit()?;
        remove_photo(f_pulang);
    } else {
        tx.execute("DELETE FROM attendance WHERE id = ?1", params![att_id])?;
        tx.commit()?;
        remove_photo(f_masuk);
        remove_photo(f_pulang);
    }

    Ok(())
}

/// Retrieve personal attendance records for a specific employee
pub fn get_my_attendance(
    employee_id: u64,
    date_filter: Option<&str>,
    limit: Option<u32>,
    offset: Option<u32>,
    ) -> Result<Vec<AttendanceListItem>> {
    let conn = get_connection()?;

    let date_param = date_filter.filter(|d| !d.trim().is_empty()).map(|d| d.trim());
    let limit_val = limit.unwrap_or(50);
    let offset_val = offset.unwrap_or(0);

    let base_select = "
        SELECT 
            a.id, 
            a.createdAt, 
            a.jam_absen_masuk, 
            a.jam_absen_pulang, 
            a.employee_id,
            e.name,
            e.username
        FROM attendance a
        JOIN employee e ON a.employee_id = e.id
    ";

    let rows = match date_param {
        Some(d) => {
            let sql = format!("{} WHERE a.employee_id = ?1 AND a.createdAt >= ?2 || ' 00:00:00' AND a.createdAt < date(?2, '+1 day') AND (e.created_at IS NULL OR trim(e.created_at) = '' OR date(a.createdAt) >= date(e.created_at)) ORDER BY a.createdAt DESC, a.id DESC LIMIT ?3 OFFSET ?4", base_select);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![employee_id, d, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
        None => {
            let sql = format!("{} WHERE a.employee_id = ?1 AND (e.created_at IS NULL OR trim(e.created_at) = '' OR date(a.createdAt) >= date(e.created_at)) ORDER BY a.createdAt DESC, a.id DESC LIMIT ?2 OFFSET ?3", base_select);
            let mut stmt = conn.prepare_cached(&sql)?;
            stmt.query_map(params![employee_id, limit_val, offset_val], map_attendance_list_row)?.collect::<Result<Vec<_>, _>>()?
        }
    };

    Ok(rows)
}

/// Retrieve single attendance detail with photos on demand
pub fn get_attendance_detail(id: u64) -> Result<Option<AttendanceDetail>> {
    let conn = get_connection()?;

    let sql = "
        SELECT 
            a.id, 
            a.createdAt, 
            a.jam_absen_masuk, 
            a.jam_absen_pulang, 
            a.foto_absen_masuk, 
            a.foto_absen_pulang, 
            a.employee_id,
            e.name,
            e.username,
            e.gender
        FROM attendance a
        JOIN employee e ON a.employee_id = e.id
        WHERE a.id = ?1
    ";

    let mut stmt = conn.prepare_cached(sql)?;
    let mut rows = stmt.query_map(params![id], |row| {
        let id: u64 = row.get(0)?;
        let created_at: String = row.get(1)?;
        let jam_absen_masuk: Option<String> = row.get(2)?;
        let jam_absen_pulang: Option<String> = row.get(3)?;
        let foto_absen_masuk = match row.get_ref(4)? {
            rusqlite::types::ValueRef::Blob(_) => Some("[BLOB]".to_string()),
            rusqlite::types::ValueRef::Text(t) => Some(std::str::from_utf8(t).unwrap_or("").to_string()),
            _ => None,
        };
        let foto_absen_pulang = match row.get_ref(5)? {
            rusqlite::types::ValueRef::Blob(_) => Some("[BLOB]".to_string()),
            rusqlite::types::ValueRef::Text(t) => Some(std::str::from_utf8(t).unwrap_or("").to_string()),
            _ => None,
        };
        let employee_id: u64 = row.get(6)?;
        let employee_name: Option<String> = row.get(7)?;
        let employee_username: Option<String> = row.get(8)?;
        let gender: Option<String> = row.get(9).ok();

        let status_kehadiran = if let Some(ref masuk) = jam_absen_masuk {
            let time_m = extract_time_str(masuk);
            if let Some(t) = time_m {
                if t.as_str() > "07:30" {
                    "Telat Masuk".to_string()
                } else if jam_absen_pulang.is_none() || jam_absen_pulang.as_deref() == Some("") || jam_absen_pulang.as_deref() == Some("-") {
                    "Belum Pulang".to_string()
                } else {
                    "Hadir".to_string()
                }
            } else {
                "Hadir".to_string()
            }
        } else {
            "Tidak Hadir".to_string()
        };

        Ok(AttendanceDetail {
            id,
            created_at,
            jam_absen_masuk,
            jam_absen_pulang,
            foto_absen_masuk,
            foto_absen_pulang,
            employee_id,
            employee_name,
            employee_username,
            status_kehadiran: Some(status_kehadiran),
            gender,
        })
    })?;

    if let Some(first) = rows.next() {
        Ok(Some(first?))
    } else {
        Ok(None)
    }
}

/// Screen-shaped endpoint untuk Data Pegawai (tabel terpaginasi + stats agregat + log penambahan)
pub fn get_employee_page(
    page: Option<u32>,
    page_size: Option<u32>,
    search: Option<&str>,
    date: Option<&str>,
) -> Result<EmployeePagePayload> {
    let conn = get_connection()?;
    let p = page.unwrap_or(1).max(1);
    let ps = page_size.unwrap_or(10).max(1);
    let offset = (p - 1) * ps;

    let search_clean = search.filter(|s| !s.trim().is_empty()).map(|s| s.trim());
    let date_clean = date.filter(|d| !d.trim().is_empty()).map(|d| d.trim());

    // 1. Total records
    let mut count_sql = "SELECT count(*) FROM employee WHERE 1=1".to_string();
    let mut count_params: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(s) = search_clean {
        let pattern = format!("%{}%", s);
        count_sql.push_str(" AND (name LIKE ? OR username LIKE ? OR phone LIKE ?)");
        count_params.push(rusqlite::types::Value::Text(pattern.clone()));
        count_params.push(rusqlite::types::Value::Text(pattern.clone()));
        count_params.push(rusqlite::types::Value::Text(pattern));
    }
    if let Some(d) = date_clean {
        let pattern = format!("{}%", d);
        count_sql.push_str(" AND created_at LIKE ?");
        count_params.push(rusqlite::types::Value::Text(pattern));
    }

    let mut count_stmt = conn.prepare(&count_sql)?;
    let total_records: u64 = count_stmt.query_row(rusqlite::params_from_iter(count_params.iter()), |r| r.get(0))?;
    let total_pages = ((total_records as f64) / (ps as f64)).ceil() as u32;

    // 2. Paginated records
    let mut rec_sql = "SELECT id, username, name, gender, birth_of_date, phone, status, created_at FROM employee WHERE 1=1".to_string();
    let mut rec_params: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(s) = search_clean {
        let pattern = format!("%{}%", s);
        rec_sql.push_str(" AND (name LIKE ? OR username LIKE ? OR phone LIKE ?)");
        rec_params.push(rusqlite::types::Value::Text(pattern.clone()));
        rec_params.push(rusqlite::types::Value::Text(pattern.clone()));
        rec_params.push(rusqlite::types::Value::Text(pattern));
    }
    if let Some(d) = date_clean {
        let pattern = format!("{}%", d);
        rec_sql.push_str(" AND created_at LIKE ?");
        rec_params.push(rusqlite::types::Value::Text(pattern));
    }
    rec_sql.push_str(" ORDER BY id ASC LIMIT ? OFFSET ?");
    rec_params.push(rusqlite::types::Value::Integer(ps as i64));
    rec_params.push(rusqlite::types::Value::Integer(offset as i64));

    let mut rec_stmt = conn.prepare(&rec_sql)?;
    let rows = rec_stmt.query_map(rusqlite::params_from_iter(rec_params.iter()), |row| {
        let id: Option<u64> = row.get(0)?;
        let username: String = row.get(1)?;
        let name: String = row.get(2)?;
        let gender: Option<String> = row.get(3)?;
        let birth_of_date: Option<String> = row.get(4)?;
        let phone: Option<String> = row.get(5)?;
        
        let status: String = match row.get::<_, String>(6) {
            Ok(s) => s,
            Err(_) => {
                let num: i64 = row.get(6).unwrap_or(1);
                if num == 1 { "active".to_string() } else { "nonactive".to_string() }
            }
        };
        let created_at: Option<String> = row.get(7).ok();

        Ok(EmployeeListItem {
            id,
            username,
            name,
            gender: gender.unwrap_or_else(|| "L".to_string()),
            birth_of_date: birth_of_date.unwrap_or_default(),
            phone: phone.unwrap_or_default(),
            status,
            created_at,
        })
    })?;

    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }

    // 3. Stats agregat
    let (total, aktif, nonaktif, pria, wanita) = conn.query_row(
        "SELECT 
            count(*),
            SUM(CASE WHEN LOWER(status) = 'active' OR LOWER(status) = 'aktif' THEN 1 ELSE 0 END),
            SUM(CASE WHEN LOWER(status) != 'active' AND LOWER(status) != 'aktif' THEN 1 ELSE 0 END),
            SUM(CASE WHEN UPPER(gender) = 'L' OR UPPER(gender) = 'LAKI-LAKI' THEN 1 ELSE 0 END),
            SUM(CASE WHEN UPPER(gender) = 'P' OR UPPER(gender) = 'PEREMPUAN' THEN 1 ELSE 0 END)
         FROM employee",
        [],
        |r| {
            let total: u64 = r.get::<_, Option<u64>>(0)?.unwrap_or(0);
            let aktif: u64 = r.get::<_, Option<u64>>(1)?.unwrap_or(0);
            let nonaktif: u64 = r.get::<_, Option<u64>>(2)?.unwrap_or(0);
            let pria: u64 = r.get::<_, Option<u64>>(3)?.unwrap_or(0);
            let wanita: u64 = r.get::<_, Option<u64>>(4)?.unwrap_or(0);
            Ok((total, aktif, nonaktif, pria, wanita))
        },
    )?;

    // 4. Addition log
    let mut add_stmt = conn.prepare_cached("SELECT created_at FROM employee_addition_log ORDER BY id ASC")?;
    let addition_log: Vec<String> = add_stmt.query_map([], |row| row.get(0))?
        .filter_map(|r| r.ok())
        .collect();

    Ok(EmployeePagePayload {
        records,
        total_records,
        page: p,
        page_size: ps,
        total_pages: total_pages.max(1),
        stats: EmployeeStats {
            total,
            aktif,
            nonaktif,
            pria,
            wanita,
        },
        addition_log,
    })
}

/// Retrieve list of all employees (sanitized without password or password_hint)
pub fn get_employee_list() -> Result<Vec<EmployeeListItem>> {
    let conn = get_connection()?;

    let mut stmt = conn.prepare_cached(
        "SELECT id, username, name, gender, birth_of_date, phone, status, created_at 
         FROM employee ORDER BY name ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let id: Option<u64> = row.get(0)?;
        let username: String = row.get(1)?;
        let name: String = row.get(2)?;
        let gender: Option<String> = row.get(3)?;
        let birth_of_date: Option<String> = row.get(4)?;
        let phone: Option<String> = row.get(5)?;
        
        let status: String = match row.get::<_, String>(6) {
            Ok(s) => s,
            Err(_) => {
                let num: i64 = row.get(6).unwrap_or(1);
                if num == 1 { "active".to_string() } else { "nonactive".to_string() }
            }
        };
        let created_at: Option<String> = row.get(7).ok();

        Ok(EmployeeListItem {
            id,
            username,
            name,
            gender: gender.unwrap_or_else(|| "L".to_string()),
            birth_of_date: birth_of_date.unwrap_or_default(),
            phone: phone.unwrap_or_default(),
            status,
            created_at,
        })
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

/// Tambah pegawai baru ke tabel employee (atomik dengan transaksi)
pub fn create_employee(mut emp: Employee) -> Result<Employee> {
    let mut conn = get_connection()?;

    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM employee WHERE LOWER(username) = LOWER(?1)",
        params![emp.username],
        |row| row.get(0),
    )?;
    if count > 0 {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("Username '{}' sudah digunakan oleh pegawai lain.", emp.username),
        ))));
    }

    let raw_pass = if emp.password.trim().is_empty() {
        "admin123"
    } else {
        &emp.password
    };
    let hashed = hash_password(raw_pass);
    let hint: Option<String> = emp.password_hint
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tx = conn.transaction()?;
    let now_str: String = tx.query_row("SELECT datetime('now', 'localtime')", [], |r| r.get(0))?;

    tx.execute(
        "INSERT INTO employee (username, password, name, gender, birth_of_date, phone, status, password_hint, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            emp.username,
            hashed,
            emp.name,
            emp.gender,
            emp.birth_of_date,
            emp.phone,
            emp.status,
            hint,
            now_str
        ],
    )?;

    let id = tx.last_insert_rowid() as u64;
    tx.execute(
        "INSERT INTO employee_addition_log (employee_id, username, name, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, emp.username, emp.name, now_str],
    )?;

    tx.commit()?;

    emp.id = Some(id);
    emp.password = String::new();
    emp.password_hint = None;
    emp.created_at = Some(now_str);
    Ok(emp)
}

/// Update data pegawai yang sudah ada
pub fn update_employee(emp: Employee) -> Result<Employee> {
    let conn = get_connection()?;
    let id = match emp.id {
        Some(i) => i,
        None => return Err(rusqlite::Error::InvalidQuery),
    };

    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM employee WHERE LOWER(username) = LOWER(?1) AND id != ?2",
        params![emp.username, id],
        |row| row.get(0),
    )?;
    if count > 0 {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("Username '{}' sudah digunakan oleh pegawai lain.", emp.username),
        ))));
    }

    if !emp.password.trim().is_empty() {
        let hashed = hash_password(&emp.password);
        let hint: Option<String> = emp.password_hint
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != emp.password.trim());
        conn.execute(
            "UPDATE employee 
             SET username = ?1, name = ?2, gender = ?3, birth_of_date = ?4, phone = ?5, status = ?6, password = ?7, password_hint = ?8
             WHERE id = ?9",
            params![
                emp.username,
                emp.name,
                emp.gender,
                emp.birth_of_date,
                emp.phone,
                emp.status,
                hashed,
                hint,
                id
            ],
        )?;
    } else {
        let hint: Option<String> = emp.password_hint
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        conn.execute(
            "UPDATE employee 
             SET username = ?1, name = ?2, gender = ?3, birth_of_date = ?4, phone = ?5, status = ?6, password_hint = ?7
             WHERE id = ?8",
            params![
                emp.username,
                emp.name,
                emp.gender,
                emp.birth_of_date,
                emp.phone,
                emp.status,
                hint,
                id
            ],
        )?;
    }

    Ok(emp)
}

/// Hapus data pegawai dari database secara kaskade (hapus semua absensi, file foto, log penambahan, dan pegawai)
pub fn delete_employee(id: u64) -> Result<()> {
    let mut conn = get_connection()?;
    let tx = conn.transaction()?;

    // 1. Ambil seluruh nama file foto absensi milik pegawai ini
    let mut photos_to_delete = Vec::new();
    {
        let mut stmt = tx.prepare("SELECT foto_absen_masuk, foto_absen_pulang FROM attendance WHERE employee_id = ?1")?;
        let rows = stmt.query_map(params![id], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?)))?;
        for row in rows.flatten() {
            if let Some(p) = row.0 { photos_to_delete.push(p); }
            if let Some(p) = row.1 { photos_to_delete.push(p); }
        }
    }

    // 2. Hapus seluruh riwayat absensi pegawai ini (hadir, telat, dan tidak hadir)
    tx.execute("DELETE FROM attendance WHERE employee_id = ?1", params![id])?;

    // 3. Hapus log penambahan pegawai jika ada
    let _ = tx.execute("DELETE FROM employee_addition_log WHERE employee_id = ?1", params![id]);

    // 4. Hapus data pegawai dari tabel employee
    tx.execute("DELETE FROM employee WHERE id = ?1", params![id])?;

    tx.commit()?;

    // 5. Hapus file fisik foto di disk setelah transaksi berhasil
    let photos_dir = get_photos_dir();
    for photo in photos_to_delete {
        let clean = photo.strip_prefix("photos/").unwrap_or(&photo);
        let f = photos_dir.join(clean);
        if f.exists() {
            let _ = std::fs::remove_file(f);
        }
    }

    Ok(())
}

/// Hapus catatan absensi tunggal dari tabel attendance (dibungkus transaksi atomik + hapus berkas foto di disk)
pub fn delete_attendance(id: u64) -> Result<()> {
    let mut conn = get_connection()?;
    let tx = conn.transaction()?;

    let (f_masuk, f_pulang): (Option<String>, Option<String>) = tx
        .query_row(
            "SELECT foto_absen_masuk, foto_absen_pulang FROM attendance WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0).ok(), r.get(1).ok())),
        )
        .unwrap_or((None, None));

    tx.execute("DELETE FROM attendance WHERE id = ?1", params![id])?;
    tx.commit()?;

    // Hapus file fisik foto di disk jika ada
    let photos_dir = get_photos_dir();
    for photo_opt in [f_masuk, f_pulang] {
        if let Some(s) = photo_opt {
            let clean = s.strip_prefix("photos/").unwrap_or(&s);
            let f = photos_dir.join(clean);
            if f.exists() {
                let _ = std::fs::remove_file(f);
            }
        }
    }

    Ok(())
}

/// Screen-shaped endpoint untuk Data Users (tabel terpaginasi + stats agregat + log penambahan)
pub fn get_user_page(
    page: Option<u32>,
    page_size: Option<u32>,
    search: Option<&str>,
    date: Option<&str>,
) -> Result<UserPagePayload> {
    let conn = get_connection()?;
    let p = page.unwrap_or(1).max(1);
    let ps = page_size.unwrap_or(10).max(1);
    let offset = (p - 1) * ps;

    let search_clean = search.filter(|s| !s.trim().is_empty()).map(|s| s.trim());
    let date_clean = date.filter(|d| !d.trim().is_empty()).map(|d| d.trim());

    // 1. Total records
    let mut count_sql = "SELECT count(*) FROM users WHERE 1=1".to_string();
    let mut count_params: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(s) = search_clean {
        let pattern = format!("%{}%", s);
        count_sql.push_str(" AND (name LIKE ? OR username LIKE ?)");
        count_params.push(rusqlite::types::Value::Text(pattern.clone()));
        count_params.push(rusqlite::types::Value::Text(pattern));
    }
    if let Some(d) = date_clean {
        let pattern = format!("{}%", d);
        count_sql.push_str(" AND created_at LIKE ?");
        count_params.push(rusqlite::types::Value::Text(pattern));
    }

    let mut count_stmt = conn.prepare(&count_sql)?;
    let total_records: u64 = count_stmt.query_row(rusqlite::params_from_iter(count_params.iter()), |r| r.get(0))?;
    let total_pages = ((total_records as f64) / (ps as f64)).ceil() as u32;

    // 2. Paginated records
    let mut rec_sql = "SELECT id, name, username, status, created_at FROM users WHERE 1=1".to_string();
    let mut rec_params: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(s) = search_clean {
        let pattern = format!("%{}%", s);
        rec_sql.push_str(" AND (name LIKE ? OR username LIKE ?)");
        rec_params.push(rusqlite::types::Value::Text(pattern.clone()));
        rec_params.push(rusqlite::types::Value::Text(pattern));
    }
    if let Some(d) = date_clean {
        let pattern = format!("{}%", d);
        rec_sql.push_str(" AND created_at LIKE ?");
        rec_params.push(rusqlite::types::Value::Text(pattern));
    }
    rec_sql.push_str(" ORDER BY id ASC LIMIT ? OFFSET ?");
    rec_params.push(rusqlite::types::Value::Integer(ps as i64));
    rec_params.push(rusqlite::types::Value::Integer(offset as i64));

    let mut rec_stmt = conn.prepare(&rec_sql)?;
    let rows = rec_stmt.query_map(rusqlite::params_from_iter(rec_params.iter()), |row| {
        let id: Option<u64> = row.get(0)?;
        let name: String = row.get(1)?;
        let username: String = row.get(2)?;
        let status: String = match row.get::<_, String>(3) {
            Ok(s) => s,
            Err(_) => {
                let num: i64 = row.get(3).unwrap_or(1);
                if num == 1 { "active".to_string() } else { "nonactive".to_string() }
            }
        };
        let created_at: Option<String> = row.get(4).ok();

        Ok(UserListItem {
            id,
            name,
            username,
            status,
            created_at,
        })
    })?;

    let mut records = Vec::new();
    for row in rows {
        records.push(row?);
    }

    // 3. Stats agregat
    let today: String = conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?;
    let today_pattern = format!("{}%", today);
    let (total, aktif, nonaktif, baru) = conn.query_row(
        "SELECT 
            count(*),
            SUM(CASE WHEN LOWER(status) = 'active' OR LOWER(status) = 'aktif' THEN 1 ELSE 0 END),
            SUM(CASE WHEN LOWER(status) != 'active' AND LOWER(status) != 'aktif' THEN 1 ELSE 0 END),
            SUM(CASE WHEN created_at LIKE ?1 THEN 1 ELSE 0 END)
         FROM users",
        params![today_pattern],
        |r| {
            let total: u64 = r.get::<_, Option<u64>>(0)?.unwrap_or(0);
            let aktif: u64 = r.get::<_, Option<u64>>(1)?.unwrap_or(0);
            let nonaktif: u64 = r.get::<_, Option<u64>>(2)?.unwrap_or(0);
            let baru: u64 = r.get::<_, Option<u64>>(3)?.unwrap_or(0);
            Ok((total, aktif, nonaktif, baru))
        },
    )?;

    // 4. Addition log
    let mut add_stmt = conn.prepare_cached("SELECT created_at FROM user_addition_log ORDER BY id ASC")?;
    let addition_log: Vec<String> = add_stmt.query_map([], |row| row.get(0))?
        .filter_map(|r| r.ok())
        .collect();

    Ok(UserPagePayload {
        records,
        total_records,
        page: p,
        page_size: ps,
        total_pages: total_pages.max(1),
        stats: UserStats {
            total,
            aktif,
            nonaktif,
            baru,
        },
        addition_log,
    })
}

/// Ambil daftar semua user akun dari tabel users (sanitized tanpa password atau password_hint)
pub fn get_user_list() -> Result<Vec<UserListItem>> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare_cached(
        "SELECT id, name, username, status, created_at 
         FROM users ORDER BY id ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let id: Option<u64> = row.get(0)?;
        let name: String = row.get(1)?;
        let username: String = row.get(2)?;
        let status: String = match row.get::<_, String>(3) {
            Ok(s) => s,
            Err(_) => {
                let num: i64 = row.get(3).unwrap_or(1);
                if num == 1 { "active".to_string() } else { "nonactive".to_string() }
            }
        };
        let created_at: Option<String> = row.get(4).ok();

        Ok(UserListItem {
            id,
            name,
            username,
            status,
            created_at,
        })
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

/// Tambah user baru ke tabel users (atomik dengan transaksi)
pub fn create_user(mut user: User) -> Result<User> {
    let mut conn = get_connection()?;

    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users WHERE LOWER(username) = LOWER(?1)",
        params![user.username],
        |row| row.get(0),
    )?;
    if count > 0 {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("Username '{}' sudah digunakan oleh pengguna lain.", user.username),
        ))));
    }

    let raw_pass = if user.password.trim().is_empty() {
        "admin123"
    } else {
        &user.password
    };
    let hashed = hash_password(raw_pass);
    let hint: Option<String> = user.password_hint
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tx = conn.transaction()?;
    let now_str: String = tx.query_row("SELECT datetime('now', 'localtime')", [], |r| r.get(0))?;

    tx.execute(
        "INSERT INTO users (name, username, password, password_hint, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            user.name,
            user.username,
            hashed,
            hint,
            user.status,
            now_str
        ],
    )?;

    let id = tx.last_insert_rowid() as u64;
    tx.execute(
        "INSERT INTO user_addition_log (user_id, username, name, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, user.username, user.name, now_str],
    )?;

    tx.commit()?;

    user.id = Some(id);
    user.password = String::new();
    user.password_hint = None;
    user.created_at = Some(now_str);
    Ok(user)
}

/// Update data user pada tabel users
pub fn update_user(user: User) -> Result<User> {
    let conn = get_connection()?;
    let id = match user.id {
        Some(i) => i,
        None => return Err(rusqlite::Error::InvalidQuery),
    };

    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM users WHERE LOWER(username) = LOWER(?1) AND id != ?2",
        params![user.username, id],
        |row| row.get(0),
    )?;
    if count > 0 {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("Username '{}' sudah digunakan oleh pengguna lain.", user.username),
        ))));
    }

    if !user.password.trim().is_empty() {
        let hashed = hash_password(&user.password);
        let hint: Option<String> = user.password_hint
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != user.password.trim());
        conn.execute(
            "UPDATE users 
             SET name = ?1, username = ?2, password = ?3, password_hint = ?4, status = ?5
             WHERE id = ?6",
            params![
                user.name,
                user.username,
                hashed,
                hint,
                user.status,
                id
            ],
        )?;
    } else {
        let hint: Option<String> = user.password_hint
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        conn.execute(
            "UPDATE users 
             SET name = ?1, username = ?2, password_hint = ?3, status = ?4
             WHERE id = ?5",
            params![
                user.name,
                user.username,
                hint,
                user.status,
                id
            ],
        )?;
    }

    Ok(user)
}

/// Hapus user dari database (kecuali id = 1 default admin) dibungkus transaksi atomik
pub fn delete_user(id: u64) -> Result<()> {
    let mut conn = get_connection()?;
    if id == 1 {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "Akun administrator utama (ID: 1) tidak dapat dihapus.",
        ))));
    }
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM users WHERE id = ?1", params![id])?;
    tx.commit()?;
    Ok(())
}

/// Generate CSV formatted string from attendance list (query khusus tanpa kolom foto & tanpa batas limit)
pub fn generate_attendance_csv(date_filter: Option<&str>) -> Result<String> {
    let conn = get_connection()?;
    let mut csv = String::from("No,ID,Nama Pegawai,Username,Tanggal,Jam Masuk,Jam Pulang,Status Kehadiran\n");

    let base_sql = "
        SELECT a.id, a.createdAt, e.name, e.username, a.jam_absen_masuk, a.jam_absen_pulang
        FROM attendance a
        JOIN employee e ON a.employee_id = e.id
    ";

    let (sql, params_vec): (String, Vec<Box<dyn rusqlite::ToSql>>) = match date_filter.filter(|d| !d.trim().is_empty()) {
        Some(d) => (
            format!("{} WHERE a.createdAt >= ?1 || ' 00:00:00' AND a.createdAt < date(?1, '+1 day') ORDER BY a.createdAt DESC, a.id DESC", base_sql),
            vec![Box::new(d.trim().to_string())],
        ),
        None => (
            format!("{} ORDER BY a.createdAt DESC, a.id DESC", base_sql),
            vec![],
        ),
    };

    let params_slice: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|p| p.as_ref()).collect();
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query(params_slice.as_slice())?;
    let mut i = 1;

    while let Some(row) = rows.next()? {
        let id: u64 = row.get(0)?;
        let created_at: String = row.get(1)?;
        let name: Option<String> = row.get(2)?;
        let username: Option<String> = row.get(3)?;
        let jam_masuk: Option<String> = row.get(4)?;
        let jam_pulang: Option<String> = row.get(5)?;

        let date_part = if created_at.len() >= 10 { &created_at[0..10] } else { &created_at };
        let status = if let Some(ref m) = jam_masuk {
            if let Some(t) = extract_time_str(m) {
                if t.as_str() > "07:30" {
                    "Telat Masuk"
                } else if jam_pulang.is_none() || jam_pulang.as_deref() == Some("") || jam_pulang.as_deref() == Some("-") {
                    "Belum Pulang"
                } else {
                    "Hadir"
                }
            } else {
                "Hadir"
            }
        } else {
            "Tidak Hadir"
        };

        csv.push_str(&format!(
            "{},{},\"{}\",\"{}\",{},\"{}\",\"{}\",\"{}\"\n",
            i,
            id,
            name.as_deref().unwrap_or("-"),
            username.as_deref().unwrap_or("-"),
            date_part,
            jam_masuk.as_deref().unwrap_or("-"),
            jam_pulang.as_deref().unwrap_or("-"),
            status
        ));
        i += 1;
    }

    Ok(csv)
}

/// Fast base64 decoder tanpa dependensi eksternal untuk backward-compatibility data lama
fn decode_base64_fast(input: &str) -> Option<Vec<u8>> {
    let clean = input.trim();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0;
    for &b in clean.as_bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' => continue,
            _ => continue,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Ambil binary bytes foto absensi langsung dari berkas file di photos_dir (atau fallback BLOB/Base64)
pub fn get_attendance_photo_bytes(id: u64, tipe: &str) -> Result<Option<Vec<u8>>> {
    let conn = get_connection()?;
    let col = if tipe == "pulang" { "foto_absen_pulang" } else { "foto_absen_masuk" };
    let sql = format!("SELECT {} FROM attendance WHERE id = ?1", col);
    let mut stmt = conn.prepare_cached(&sql)?;

    let mut rows = stmt.query(params![id])?;
    if let Some(row) = rows.next()? {
        use rusqlite::types::ValueRef;
        match row.get_ref(0)? {
            ValueRef::Blob(b) => {
                if b.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(b.to_vec()))
                }
            }
            ValueRef::Text(t) => {
                let s = std::str::from_utf8(t).unwrap_or("");
                if s.is_empty() || s == "-" || s == "[BLOB]" {
                    Ok(None)
                } else if s.starts_with("data:image") {
                    let data_part = if let Some(pos) = s.find(";base64,") {
                        &s[pos + 8..]
                    } else {
                        s
                    };
                    Ok(decode_base64_fast(data_part))
                } else {
                    let photos_dir = get_photos_dir();
                    let clean_s = s.strip_prefix("photos/").or_else(|| s.strip_prefix("photos\\")).unwrap_or(s);
                    let cand1 = photos_dir.join(clean_s);
                    let cand2 = PathBuf::from(s);
                    let cand3 = PathBuf::from("photos").join(clean_s);
                    let cand4 = get_os_app_data_dir().join("photos").join(clean_s);

                    for cand in &[cand1, cand2, cand3, cand4] {
                        if cand.exists() && cand.is_file() {
                            if let Ok(bytes) = std::fs::read(cand) {
                                return Ok(Some(bytes));
                            }
                        }
                    }

                    Ok(decode_base64_fast(s))
                }
            }
            ValueRef::Null => Ok(None),
            _ => Ok(None),
        }
    } else {
        Ok(None)
    }
}

/// Merekam absensi masuk / pulang pegawai ke SQLite (tersimpan sebagai berkas file pada photos_dir)
/// Dibungkus dalam transaksi atomik untuk memastikan keutuhan data & pembersihan foto jika gagal
pub fn record_attendance(req: &crate::models::RecordAttendanceRequest) -> Result<AttendanceDetail> {
    let mut conn = get_connection()?;

    // Dapatkan bytes foto murni: utamakan foto_bytes, fallback decode base64 jika ada legacy string
    let photo_bytes: Option<Vec<u8>> = if let Some(ref bytes) = req.foto_bytes {
        if bytes.is_empty() {
            None
        } else {
            Some(bytes.clone())
        }
    } else if let Some(ref s) = req.foto {
        if s.starts_with("data:image") {
            let data_part = if let Some(pos) = s.find(";base64,") {
                &s[pos + 8..]
            } else {
                s.as_str()
            };
            decode_base64_fast(data_part)
        } else if !s.is_empty() && s != "-" {
            decode_base64_fast(s)
        } else {
            None
        }
    } else {
        None
    };

    // Simpan foto ke berkas fisik terisolasi di get_photos_dir() (bukan Base64 atau BLOB besar di DB)
    let photo_path: Option<String> = if let Some(ref bytes) = photo_bytes {
        save_photo_to_disk(req.employee_id, &req.tipe, bytes).ok()
    } else {
        None
    };

    let photo_str: Option<&str> = photo_path.as_deref();

    // Jalankan seluruh operasi baca jam & upsert dalam transaksi atomik SQLite
    let res = (|| -> Result<AttendanceDetail> {
        let tx = conn.transaction()?;

        // Waktu absensi WAJIB dihasilkan oleh server SQLite (mencegah pemalsuan jam oleh client)
        let server_time: String = tx.query_row("SELECT time('now', 'localtime')", [], |r| r.get(0))?;

        let sql = if req.tipe == "masuk" {
            "INSERT INTO attendance (createdAt, jam_absen_masuk, foto_absen_masuk, employee_id)
             VALUES (datetime('now', 'localtime'), ?1, ?2, ?3)
             ON CONFLICT(employee_id, substr(createdAt, 1, 10))
             DO UPDATE SET 
                jam_absen_masuk = CASE 
                    WHEN attendance.jam_absen_masuk IS NULL OR attendance.jam_absen_masuk = '-' OR trim(attendance.jam_absen_masuk) = '' 
                    THEN excluded.jam_absen_masuk 
                    ELSE attendance.jam_absen_masuk 
                END,
                foto_absen_masuk = CASE 
                    WHEN attendance.foto_absen_masuk IS NULL OR attendance.foto_absen_masuk = '-' OR trim(attendance.foto_absen_masuk) = '' 
                    THEN excluded.foto_absen_masuk 
                    ELSE attendance.foto_absen_masuk 
                END
             RETURNING id, createdAt, jam_absen_masuk, jam_absen_pulang, foto_absen_masuk, foto_absen_pulang, employee_id,
                       (SELECT name FROM employee WHERE id = attendance.employee_id) AS employee_name,
                       (SELECT username FROM employee WHERE id = attendance.employee_id) AS employee_username,
                        (SELECT gender FROM employee WHERE id = attendance.employee_id) AS gender"
        } else {
            "INSERT INTO attendance (createdAt, jam_absen_pulang, foto_absen_pulang, employee_id)
             VALUES (datetime('now', 'localtime'), ?1, ?2, ?3)
             ON CONFLICT(employee_id, substr(createdAt, 1, 10))
             DO UPDATE SET 
                jam_absen_pulang = excluded.jam_absen_pulang,
                foto_absen_pulang = coalesce(excluded.foto_absen_pulang, attendance.foto_absen_pulang)
             RETURNING id, createdAt, jam_absen_masuk, jam_absen_pulang, foto_absen_masuk, foto_absen_pulang, employee_id,
                       (SELECT name FROM employee WHERE id = attendance.employee_id) AS employee_name,
                       (SELECT username FROM employee WHERE id = attendance.employee_id) AS employee_username,
                        (SELECT gender FROM employee WHERE id = attendance.employee_id) AS gender"
        };

        let mut stmt = tx.prepare_cached(sql)?;
        let detail = stmt.query_row(params![server_time, photo_str, req.employee_id], |row| {
            let id: u64 = row.get(0)?;
            let created_at: String = row.get(1)?;
            let jam_absen_masuk: Option<String> = row.get(2)?;
            let jam_absen_pulang: Option<String> = row.get(3)?;
            let foto_absen_masuk = match row.get_ref(4)? {
                rusqlite::types::ValueRef::Text(t) => Some(std::str::from_utf8(t).unwrap_or("").to_string()),
                rusqlite::types::ValueRef::Blob(_) => Some("[BLOB]".to_string()),
                _ => None,
            };
            let foto_absen_pulang = match row.get_ref(5)? {
                rusqlite::types::ValueRef::Text(t) => Some(std::str::from_utf8(t).unwrap_or("").to_string()),
                rusqlite::types::ValueRef::Blob(_) => Some("[BLOB]".to_string()),
                _ => None,
            };
            let employee_id: u64 = row.get(6)?;
            let employee_name: Option<String> = row.get(7)?;
            let employee_username: Option<String> = row.get(8)?;
            let gender: Option<String> = row.get(9).ok();

            let status_kehadiran = if jam_absen_masuk.is_some() && jam_absen_pulang.is_some() {
                "Selesai".to_string()
            } else if let Some(ref m) = jam_absen_masuk {
                let tm = extract_time_str(m);
                if tm.map(|t| t.as_str() > "07:30").unwrap_or(false) {
                    "Telat Masuk".to_string()
                } else {
                    "Belum Pulang".to_string()
                }
            } else {
                "Belum Absen".to_string()
            };

            Ok(AttendanceDetail {
                id,
                created_at,
                jam_absen_masuk,
                jam_absen_pulang,
                foto_absen_masuk,
                foto_absen_pulang,
                employee_id,
                employee_name,
                employee_username,
                status_kehadiran: Some(status_kehadiran),
                gender,
            })
        })?;

        drop(stmt);
        tx.commit()?;
        Ok(detail)
    })();

    match res {
        Ok(detail) => Ok(detail),
        Err(err) => {
            if let Some(ref path) = photo_path {
                let clean = path.strip_prefix("photos/").unwrap_or(path);
                let _ = std::fs::remove_file(get_photos_dir().join(clean));
            }
            Err(err)
        }
    }
}

/// Jalankan optimasi database SQLite (PRAGMA optimize, incremental_vacuum)
pub fn optimize_database() -> Result<()> {
    let conn = get_connection()?;
    conn.execute("PRAGMA optimize;", [])?;
    conn.execute("PRAGMA incremental_vacuum;", [])?;
    Ok(())
}

/// Backup database SQLite (.db) ke folder Downloads pengguna atau folder backups internal aplikasi
pub fn backup_database() -> Result<String, String> {
    let conn = get_connection().map_err(|e| format!("Koneksi database gagal: {}", e))?;

    // Checkpoint WAL agar semua data dari -wal masuk ke berkas .db utama
    let _ = conn.execute("PRAGMA wal_checkpoint(TRUNCATE);", []);

    let db_path = get_db_path();
    if !db_path.exists() {
        return Err("Berkas database aktif tidak ditemukan di sistem.".to_string());
    }

    // Ambil format waktu lokal: YYYYMMDD_HHMMSS
    let timestamp: String = conn
        .query_row("SELECT strftime('%Y%m%d_%H%M%S', 'now', 'localtime')", [], |r| r.get(0))
        .unwrap_or_else(|_| {
            let ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
            format!("{}", ts)
        });
    let filename = format!("absensi_backup_{}.db", timestamp);

    // Cari lokasi folder tujuan (prioritas: folder Downloads user)
    let mut target_dir: Option<PathBuf> = None;

    #[cfg(target_os = "windows")]
    {
        if let Some(userprofile) = std::env::var_os("USERPROFILE") {
            let dl = PathBuf::from(userprofile).join("Downloads");
            if dl.exists() && is_dir_writable(&dl) {
                target_dir = Some(dl);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let dl = PathBuf::from(home).join("Downloads");
            if dl.exists() && is_dir_writable(&dl) {
                target_dir = Some(dl);
            }
        }
    }

    // Folder internal backup di AppData
    let internal_backup_dir = get_os_app_data_dir().join("backups");
    let _ = std::fs::create_dir_all(&internal_backup_dir);
    let internal_target_file = internal_backup_dir.join(&filename);

    let primary_target_file = match target_dir {
        Some(ref dir) => dir.join(&filename),
        None => internal_target_file.clone(),
    };

    // Jalankan pencadangan menggunakan SQLite VACUUM INTO atau std::fs::copy
    let mut backup_done = false;
    if !primary_target_file.exists() {
        let escaped_path = primary_target_file.to_string_lossy().replace('\\', "/").replace('\'', "''");
        if conn.execute(&format!("VACUUM INTO '{}'", escaped_path), []).is_ok() {
            backup_done = true;
        }
    }

    if !backup_done {
        std::fs::copy(db_path, &primary_target_file)
            .map_err(|e| format!("Gagal menyalin berkas database: {}", e))?;
    }

    // Jika target utama adalah folder Downloads, simpan juga salinan di backup internal aplikasi
    if primary_target_file != internal_target_file {
        let _ = std::fs::copy(&primary_target_file, &internal_target_file);
    }

    let result_path = primary_target_file.to_string_lossy().to_string();
    log_info("backup_database", &format!("Database successfully backed up to {}", result_path));

    Ok(result_path)
}

/// Hapus foto absensi yang lebih lama dari retention_days (misal 30/60/90 hari) dan hapus berkas fotonya di disk
pub fn cleanup_old_attendance_photos(retention_days: u32) -> Result<usize> {
    let conn = get_connection()?;
    let photos_dir = get_photos_dir();

    // Hapus berkas fisik file foto di disk
    if let Ok(mut stmt) = conn.prepare(
        "SELECT foto_absen_masuk, foto_absen_pulang 
         FROM attendance 
         WHERE createdAt < date('now', '-' || ?1 || ' days') 
           AND (foto_absen_masuk IS NOT NULL OR foto_absen_pulang IS NOT NULL)"
    ) {
        if let Ok(mut rows) = stmt.query(params![retention_days]) {
            while let Ok(Some(row)) = rows.next() {
                if let Ok(Some(s)) = row.get::<_, Option<String>>(0) {
                    let clean = s.strip_prefix("photos/").unwrap_or(&s);
                    let f = photos_dir.join(clean);
                    let _ = std::fs::remove_file(f);
                }
                if let Ok(Some(s)) = row.get::<_, Option<String>>(1) {
                    let clean = s.strip_prefix("photos/").unwrap_or(&s);
                    let f = photos_dir.join(clean);
                    let _ = std::fs::remove_file(f);
                }
            }
        }
    }

    let affected = conn.execute(
        "UPDATE attendance 
         SET foto_absen_masuk = NULL, foto_absen_pulang = NULL 
         WHERE createdAt < date('now', '-' || ?1 || ' days') 
           AND (foto_absen_masuk IS NOT NULL OR foto_absen_pulang IS NOT NULL)",
        params![retention_days],
    )?;
    let _ = conn.execute("PRAGMA incremental_vacuum;", []);
    let _ = conn.execute("PRAGMA optimize;", []);
    Ok(affected)
}

/// Ambil seluruh daftar hari libur dari tabel holidays (diurutkan terbaru ke terlama)
pub fn get_holidays() -> Result<Vec<crate::models::HolidayItem>> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare_cached(
        "SELECT id, tanggal, description, created_at
         FROM holidays
         ORDER BY tanggal DESC, id DESC"
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(crate::models::HolidayItem {
            id: r.get(0)?,
            tanggal: r.get(1)?,
            description: r.get(2)?,
            created_at: r.get(3)?,
        })
    })?;
    rows.collect()
}

/// Simpan atau perbarui hari libur untuk tanggal tertentu, sekaligus hapus record tidak hadir kosong pada tanggal tersebut
pub fn upsert_holiday(tanggal: &str, description: &str) -> Result<crate::models::HolidayItem> {
    let conn = get_connection()?;
    let clean_date = tanggal.trim();
    let clean_desc = description.trim();

    conn.execute(
        "INSERT INTO holidays (tanggal, description, created_at)
         VALUES (?1, ?2, datetime('now', 'localtime'))
         ON CONFLICT(tanggal) DO UPDATE SET description = excluded.description",
        params![clean_date, clean_desc],
    )?;

    // Bersihkan record tidak hadir kosong pada tanggal hari libur ini
    let _ = conn.execute(
        "DELETE FROM attendance
         WHERE (jam_absen_masuk IS NULL OR jam_absen_masuk = '-' OR trim(jam_absen_masuk) = '')
           AND (jam_absen_pulang IS NULL OR jam_absen_pulang = '-' OR trim(jam_absen_pulang) = '')
           AND date(createdAt) = date(?1)",
        params![clean_date],
    );

    let item = conn.query_row(
        "SELECT id, tanggal, description, created_at FROM holidays WHERE tanggal = ?1 LIMIT 1",
        params![clean_date],
        |r| {
            Ok(crate::models::HolidayItem {
                id: r.get(0)?,
                tanggal: r.get(1)?,
                description: r.get(2)?,
                created_at: r.get(3)?,
            })
        },
    )?;

    Ok(item)
}

/// Hapus hari libur berdasarkan tanggal (YYYY-MM-DD)
pub fn delete_holiday(tanggal: &str) -> Result<bool> {
    let conn = get_connection()?;
    let affected = conn.execute(
        "DELETE FROM holidays WHERE tanggal = ?1",
        params![tanggal.trim()],
    )?;
    Ok(affected > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_os_app_data_dir() {
        let app_data = get_os_app_data_dir();
        assert!(app_data.to_string_lossy().contains("com.aplikasiabsen.app"), "App data dir must contain identifier");
        assert!(app_data.is_absolute(), "App data dir must be absolute path");
    }

    #[test]
    fn test_is_dir_writable() {
        let temp = std::env::temp_dir();
        assert!(is_dir_writable(&temp), "Temp dir must be writable");
    }

    #[test]
    fn test_get_db_path_writable() {
        let path = get_db_path();
        assert!(!path.as_os_str().is_empty(), "DB path must not be empty");
        let parent = path.parent().unwrap_or(Path::new("."));
        assert!(is_dir_writable(parent), "DB directory must be writable");
    }

    #[test]
    fn test_init_db_user_version() {
        assert!(init_db().is_ok(), "init_db should succeed");
        let conn = get_connection().expect("get_connection should succeed");
        let ver: i32 = conn.query_row("PRAGMA user_version;", [], |r| r.get(0)).unwrap_or(0);
        assert_eq!(ver, CURRENT_SCHEMA_VERSION, "DB user_version must match CURRENT_SCHEMA_VERSION");
    }

    #[test]
    fn test_photos_dir_writable() {
        let photos_dir = get_photos_dir();
        assert!(!photos_dir.as_os_str().is_empty(), "Photos dir must not be empty");
        assert!(is_dir_writable(photos_dir), "Photos dir must be writable");
    }

    #[test]
    fn test_save_and_read_photo_file() {
        let dummy = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46];
        let path = save_photo_to_disk(999, "masuk", &dummy).expect("save_photo_to_disk should succeed");
        assert!(path.starts_with("photos/att_999_masuk_"), "Path must match expected format");
        
        let photos_dir = get_photos_dir();
        let clean = path.strip_prefix("photos/").unwrap();
        let full = photos_dir.join(clean);
        assert!(full.exists(), "Saved photo file must exist on disk");
        let read_bytes = std::fs::read(&full).expect("read file");
        assert_eq!(read_bytes, dummy, "Bytes must match");
        let _ = std::fs::remove_file(full);
    }

    #[test]
    fn test_to_user_friendly_error() {
        let err_unique = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ffi::ErrorCode::ConstraintViolation,
                extended_code: 2067,
            },
            Some("UNIQUE constraint failed: index 'idx_attendance_emp_day'".to_string()),
        );
        let friendly = to_user_friendly_error(&err_unique);
        assert_eq!(friendly, "Anda sudah tercatat melakukan absensi hari ini.");

        let err_emp_uname = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ffi::ErrorCode::ConstraintViolation,
                extended_code: 2067,
            },
            Some("UNIQUE constraint failed: employee.username".to_string()),
        );
        let friendly_uname = to_user_friendly_error(&err_emp_uname);
        assert_eq!(friendly_uname, "Username pegawai sudah terdaftar. Silakan pilih username lain.");

        let err_locked = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ffi::ErrorCode::DatabaseBusy,
                extended_code: 5,
            },
            Some("database is locked".to_string()),
        );
        let friendly_locked = to_user_friendly_error(&err_locked);
        assert_eq!(friendly_locked, "Sistem database sedang sibuk. Silakan coba beberapa saat lagi.");
    }

    #[test]
    fn test_transaction_logger() {
        log_info("test_logger", "Information log entry test");
        log_warn("test_logger", "Warning log entry test");
        log_error("test_logger", "Error log entry test");

        let log_path = get_log_file_path();
        assert!(log_path.exists(), "Log file must exist");
        let content = std::fs::read_to_string(&log_path).expect("Read log file");
        assert!(content.contains("[INFO] [test_logger] Information log entry test"));
        assert!(content.contains("[WARN] [test_logger] Warning log entry test"));
        assert!(content.contains("[ERROR] [test_logger] Error log entry test"));
    }

    #[test]
    fn test_get_password_hint() {
        assert_eq!(get_password_hint("admin"), Some("admin123".to_string()));
        assert_eq!(get_password_hint("rais"), Some("rais123".to_string()));
        assert_eq!(get_password_hint("testuser"), Some("ini hint".to_string()));
        assert_eq!(get_password_hint("unknown_nonexistent_user_999"), None);
    }

    #[test]
    fn test_backup_database() {
        assert!(init_db().is_ok(), "init_db should succeed");
        let backup_res = backup_database();
        assert!(backup_res.is_ok(), "backup_database should succeed: {:?}", backup_res.err());
        let path_str = backup_res.unwrap();
        let path = std::path::Path::new(&path_str);
        assert!(path.exists(), "Backup database file must exist at {}", path_str);
        assert!(path_str.ends_with(".db"), "Backup file must have .db extension");
        let metadata = std::fs::metadata(path).expect("metadata");
        assert!(metadata.len() > 0, "Backup database file must not be empty");
        // Bersihkan file tes
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn test_app_settings_crud() {
        assert!(init_db().is_ok(), "init_db should succeed");
        
        // Test set and get
        assert!(set_app_setting("test_key", "test_val").is_ok());
        let val = get_app_setting("test_key").expect("get_app_setting");
        assert_eq!(val, Some("test_val".to_string()));

        // Test overwrite
        assert!(set_app_setting("test_key", "test_val_updated").is_ok());
        let val2 = get_app_setting("test_key").expect("get_app_setting updated");
        assert_eq!(val2, Some("test_val_updated".to_string()));

        // Test get all settings map
        let all = get_all_app_settings().expect("get_all_app_settings");
        assert!(all.contains_key("test_key"));
        assert!(all.contains_key("update_check_interval_minutes"));
        assert!(all.contains_key("update_server_url"));
    }
}
