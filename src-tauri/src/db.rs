//! Database management and SQLite queries using rusqlite
//! Sesuai skema database/absensi-flow.txt

use std::path::PathBuf;
use rusqlite::{params, Connection, Result};
use sha2::{Sha256, Digest};
use crate::models::{AdminDashboardSummary, AttendanceDetail, AttendanceListItem, Employee, UserProfile, User};

/// Menghitung SHA-256 hash dari string kata sandi
pub fn hash_password(password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    let result = hasher.finalize();
    format!("{:x}", result)
}

/// Ekstrak format waktu HH:MM dari teks (misal "Rabu, 18 November 2026 07:28 WIB", "07:28", atau "2026-11-18 07:28:15")
pub fn extract_time_str(s: &str) -> Option<String> {
    for part in s.split_whitespace() {
        let clean = part.trim_matches(|c: char| !c.is_numeric() && c != ':');
        if clean.len() == 5 && clean.chars().nth(2) == Some(':') {
            return Some(clean.to_string());
        }
    }
    None
}

/// Resolves path to absensi.db database file
pub fn get_db_path() -> PathBuf {
    let candidate_paths = [
        PathBuf::from("database/absensi.db"),
        PathBuf::from("../database/absensi.db"),
        PathBuf::from("absensi.db"),
    ];

    for path in &candidate_paths {
        if path.exists() {
            return path.clone();
        }
    }

    // Default to database/absensi.db
    let default_path = PathBuf::from("database/absensi.db");
    if let Some(parent) = default_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    default_path
}

/// Open connection to SQLite database and ensure tables exist
pub fn get_connection() -> Result<Connection> {
    let path = get_db_path();
    let conn = Connection::open(&path)?;

    // Enable foreign keys
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;

    // Ensure schema tables exist dengan status TEXT ('active' / 'nonactive')
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            username TEXT NOT NULL UNIQUE,
            password TEXT NOT NULL,
            password_hint TEXT,
            status TEXT NOT NULL DEFAULT 'active'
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
            password_hint TEXT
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
        ",
    )?;

    // Ensure dummy admin user exists dengan password SHA-256 dan status active
    conn.execute(
        "INSERT OR IGNORE INTO users (id, name, username, password, password_hint, status)
         VALUES (1, 'Admin', 'admin', '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9', 'admin123', 'active');",
        [],
    )?;

    // Ensure dummy employee 'rais' exists dengan password SHA-256 dan status active
    conn.execute(
        "INSERT OR IGNORE INTO employee (id, username, password, name, gender, birth_of_date, phone, status, password_hint)
         VALUES (1, 'rais', '8209a4d4bb01b45ac5733c7e5fee617c36f3bf7d4a06d194c031ec44139ecf27', 'Muhammad Rais Annafis', 'L', '1987-03-18', '081377889900', 'active', 'rais123');",
        [],
    )?;

    // Migrasi kolom created_at pada employee jika belum ada
    let _ = conn.execute("ALTER TABLE employee ADD COLUMN created_at TEXT;", []);
    // Migrasi kolom created_at pada users jika belum ada
    let _ = conn.execute("ALTER TABLE users ADD COLUMN created_at TEXT;", []);

    Ok(conn)
}

/// Authenticate user against users (admin) or employee tables using hashed password
pub fn authenticate_user(username: &str, password: &str) -> Result<Option<UserProfile>> {
    let conn = get_connection()?;
    let hashed = hash_password(password);

    // 1. Check users (admin) table
    let mut stmt = conn.prepare(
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

        if db_pass == hashed || db_pass == password {
            return Ok(Some(UserProfile {
                id,
                username: user_name,
                nama: name,
                role: "admin".to_string(),
            }));
        }
    }

    // 2. Check employee table
    let mut emp_stmt = conn.prepare(
        "SELECT id, name, username, password FROM employee 
         WHERE (username = ?1 OR lower(name) = lower(?1) OR password_hint = ?1 OR (username = 'rais' AND ?1 = 'muhammad.rais') OR (username = 'muhammad.rais' AND ?1 = 'rais')) 
           AND status = 'active' 
         LIMIT 1",
    )?;

    let mut emp_rows = emp_stmt.query(params![username])?;
    if let Some(row) = emp_rows.next()? {
        let id: u64 = row.get(0)?;
        let name: String = row.get(1)?;
        let user_name: String = row.get(2)?;
        let db_pass: String = row.get(3)?;

        if db_pass == hashed || db_pass == password {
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

/// Ambil password hint berdasarkan username jika ada
pub fn get_password_hint(username: &str) -> Option<String> {
    let conn = get_connection().ok()?;
    let clean = username.trim().to_lowercase();

    // 1. Cek users (admin)
    if clean == "admin" || clean == "admin@kemenkumbabel.id" {
        if let Ok(hint) = conn.query_row::<String, _, _>(
            "SELECT password_hint FROM users WHERE username = 'admin' LIMIT 1",
            [],
            |r| r.get(0),
        ) {
            if !hint.trim().is_empty() {
                return Some(hint);
            }
        }
        return Some("admin123".to_string());
    }

    // 2. Cek employee
    if let Ok(hint) = conn.query_row::<Option<String>, _, _>(
        "SELECT password_hint FROM employee 
         WHERE (lower(username) = ?1 OR (username = 'rais' AND ?1 = 'muhammad.rais') OR (username = 'muhammad.rais' AND ?1 = 'rais'))
         LIMIT 1",
        params![clean],
        |r| r.get(0),
    ) {
        if let Some(h) = hint {
            if !h.trim().is_empty() {
                return Some(h);
            }
        }
    }

    None
}

/// Calculate admin dashboard statistics for a given date (defaults to today)
pub fn get_dashboard_summary(date_filter: Option<&str>) -> Result<AdminDashboardSummary> {
    let conn = get_connection()?;

    // Use provided date or default today format
    let target_date = match date_filter {
        Some(d) if !d.trim().is_empty() => d.trim().to_string(),
        _ => {
            let date_str: String = conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?;
            date_str
        }
    };

    // 1. Total Pegawai aktif ('active')
    let total_pegawai: u64 = conn.query_row(
        "SELECT count(*) FROM employee WHERE status = 'active'",
        [],
        |r| r.get(0),
    ).unwrap_or(0);

    // 2. Total Pegawai yang hadir (memiliki record attendance pada tanggal terkait)
    let total_hadir: u64 = conn.query_row(
        "SELECT count(DISTINCT employee_id) FROM attendance WHERE substr(createdAt, 1, 10) = ?1",
        params![target_date],
        |r| r.get(0),
    ).unwrap_or(0);

    // 3. Yang tidak Absen (Pergi / Masuk) = total_pegawai - total_hadir
    let tidak_absen_pergi = total_pegawai.saturating_sub(total_hadir);

    // 4. Yang tidak Absen Pulang (hadir tapi jam_absen_pulang IS NULL atau kosong / '-')
    //    Hanya dihitung jika sudah lewat jam 18:00 (waktu lokal)
    let raw_tidak_pulang: u64 = conn.query_row(
        "SELECT count(*) FROM attendance 
         WHERE substr(createdAt, 1, 10) = ?1 
           AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-')",
        params![target_date],
        |r| r.get(0),
    ).unwrap_or(0);

    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let hour_utc = (secs % 86400) / 3600;
    // Jam lokal Indonesia WIB = UTC+7; >=18 WIB = >=11 UTC
    let tidak_absen_pulang = if hour_utc >= 11 { raw_tidak_pulang } else { 0 };

    // 5. Yang Telat Absen Masuk (Pergi) dan Yang Telat Absen Pulang (Pulang Cepat)
    let mut stmt = conn.prepare(
        "SELECT jam_absen_masuk, jam_absen_pulang FROM attendance WHERE substr(createdAt, 1, 10) = ?1",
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
                if t.as_str() > "08:00" {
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
        tidak_absen_pulang,
        telat_absen,
        telat_masuk,
        pulang_cepat,
        total_hadir,
        total_pegawai,
    })
}

/// Retrieve attendance records (list DTO without heavy photo base64)
pub fn get_attendance_list(date_filter: Option<&str>, search: Option<&str>) -> Result<Vec<AttendanceListItem>> {
    let conn = get_connection()?;

    let date_param = date_filter.filter(|d| !d.trim().is_empty());
    let search_param = search.filter(|s| !s.trim().is_empty()).map(|s| format!("%{}%", s.trim()));

    let sql = "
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
        WHERE (?1 IS NULL OR substr(a.createdAt, 1, 10) = ?1)
          AND (?2 IS NULL OR e.name LIKE ?2 OR e.username LIKE ?2)
        ORDER BY a.createdAt DESC, a.id DESC
    ";

    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![date_param, search_param], |row| {
        let id: u64 = row.get(0)?;
        let created_at: String = row.get(1)?;
        let jam_absen_masuk: Option<String> = row.get(2)?;
        let jam_absen_pulang: Option<String> = row.get(3)?;
        let employee_id: u64 = row.get(4)?;
        let employee_name: Option<String> = row.get(5)?;
        let employee_username: Option<String> = row.get(6)?;

        // Calculate status kehadiran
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
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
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
            e.username
        FROM attendance a
        JOIN employee e ON a.employee_id = e.id
        WHERE a.id = ?1
    ";

    let mut stmt = conn.prepare(sql)?;
    let mut rows = stmt.query_map(params![id], |row| {
        let id: u64 = row.get(0)?;
        let created_at: String = row.get(1)?;
        let jam_absen_masuk: Option<String> = row.get(2)?;
        let jam_absen_pulang: Option<String> = row.get(3)?;
        let foto_absen_masuk: Option<String> = row.get(4)?;
        let foto_absen_pulang: Option<String> = row.get(5)?;
        let employee_id: u64 = row.get(6)?;
        let employee_name: Option<String> = row.get(7)?;
        let employee_username: Option<String> = row.get(8)?;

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
        })
    })?;

    if let Some(first) = rows.next() {
        Ok(Some(first?))
    } else {
        Ok(None)
    }
}

/// Retrieve list of all employees
pub fn get_employee_list() -> Result<Vec<Employee>> {
    let conn = get_connection()?;

    let mut stmt = conn.prepare(
        "SELECT id, username, password, name, gender, birth_of_date, phone, status, password_hint, created_at 
         FROM employee ORDER BY name ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let id: Option<u64> = row.get(0)?;
        let username: String = row.get(1)?;
        let password: String = row.get(2)?;
        let name: String = row.get(3)?;
        let gender: Option<String> = row.get(4)?;
        let birth_of_date: Option<String> = row.get(5)?;
        let phone: Option<String> = row.get(6)?;
        
        let status: String = match row.get::<_, String>(7) {
            Ok(s) => s,
            Err(_) => {
                let num: i64 = row.get(7).unwrap_or(1);
                if num == 1 { "active".to_string() } else { "nonactive".to_string() }
            }
        };
        let password_hint: Option<String> = row.get(8)?;
        let created_at: Option<String> = row.get(9).ok();

        Ok(Employee {
            id,
            username,
            password,
            name,
            gender: gender.unwrap_or_else(|| "L".to_string()),
            birth_of_date: birth_of_date.unwrap_or_default(),
            phone: phone.unwrap_or_default(),
            status,
            password_hint,
            created_at,
        })
    })?;

    let mut list = Vec::new();
    for row in rows {
        list.push(row?);
    }
    Ok(list)
}

/// Tambah pegawai baru ke tabel employee
pub fn create_employee(mut emp: Employee) -> Result<Employee> {
    let conn = get_connection()?;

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
    let hint = emp.password_hint.clone().unwrap_or_else(|| raw_pass.to_string());
    let now_str: String = conn.query_row("SELECT datetime('now', 'localtime')", [], |r| r.get(0)).unwrap_or_else(|_| "".to_string());

    conn.execute(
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

    let id = conn.last_insert_rowid() as u64;
    let _ = conn.execute(
        "INSERT INTO employee_addition_log (employee_id, username, name, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, emp.username, emp.name, now_str],
    );
    emp.id = Some(id);
    emp.password = String::new();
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
        let hint = emp.password_hint.clone().unwrap_or_else(|| emp.password.clone());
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
                emp.password_hint,
                id
            ],
        )?;
    }

    Ok(emp)
}

/// Hapus data pegawai dari database (serta absensi terkait)
pub fn delete_employee(id: u64) -> Result<()> {
    let conn = get_connection()?;
    conn.execute("DELETE FROM attendance WHERE employee_id = ?1", params![id])?;
    conn.execute("DELETE FROM employee WHERE id = ?1", params![id])?;
    Ok(())
}

/// Hapus catatan absensi tunggal dari tabel attendance
pub fn delete_attendance(id: u64) -> Result<()> {
    let conn = get_connection()?;
    conn.execute("DELETE FROM attendance WHERE id = ?1", params![id])?;
    Ok(())
}

/// Ambil daftar semua user akun dari tabel users (Admin/Pengguna Sistem)
pub fn get_user_list() -> Result<Vec<User>> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, name, username, password, password_hint, status, created_at 
         FROM users ORDER BY id ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let id: Option<u64> = row.get(0)?;
        let name: String = row.get(1)?;
        let username: String = row.get(2)?;
        let password: String = row.get(3)?;
        let password_hint: Option<String> = row.get(4)?;
        let status: String = match row.get::<_, String>(5) {
            Ok(s) => s,
            Err(_) => {
                let num: i64 = row.get(5).unwrap_or(1);
                if num == 1 { "active".to_string() } else { "nonactive".to_string() }
            }
        };
        let created_at: Option<String> = row.get(6).ok();

        Ok(User {
            id,
            name,
            username,
            password,
            password_hint,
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

/// Tambah user baru ke tabel users
pub fn create_user(mut user: User) -> Result<User> {
    let conn = get_connection()?;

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
    let hint = user.password_hint.clone().unwrap_or_else(|| raw_pass.to_string());
    let now_str: String = conn.query_row("SELECT datetime('now', 'localtime')", [], |r| r.get(0)).unwrap_or_else(|_| "".to_string());

    conn.execute(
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

    let id = conn.last_insert_rowid() as u64;
    let _ = conn.execute(
        "INSERT INTO user_addition_log (user_id, username, name, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, user.username, user.name, now_str],
    );
    user.id = Some(id);
    user.password = String::new();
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
        let hint = user.password_hint.clone().unwrap_or_else(|| user.password.clone());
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
        conn.execute(
            "UPDATE users 
             SET name = ?1, username = ?2, password_hint = ?3, status = ?4
             WHERE id = ?5",
            params![
                user.name,
                user.username,
                user.password_hint,
                user.status,
                id
            ],
        )?;
    }

    Ok(user)
}

/// Hapus user dari database (kecuali id = 1 default admin)
pub fn delete_user(id: u64) -> Result<()> {
    let conn = get_connection()?;
    if id == 1 {
        return Err(rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "Akun administrator utama (ID: 1) tidak dapat dihapus.",
        ))));
    }
    conn.execute("DELETE FROM users WHERE id = ?1", params![id])?;
    Ok(())
}

/// Generate CSV formatted string from attendance list
pub fn generate_attendance_csv(date_filter: Option<&str>) -> Result<String> {
    let records = get_attendance_list(date_filter, None)?;
    let mut csv = String::from("No,ID,Nama Pegawai,Username,Tanggal,Jam Masuk,Jam Pulang,Status Kehadiran\n");

    for (i, r) in records.iter().enumerate() {
        let date_part = if r.created_at.len() >= 10 {
            &r.created_at[0..10]
        } else {
            &r.created_at
        };

        csv.push_str(&format!(
            "{},{},\"{}\",\"{}\",{},\"{}\",\"{}\",\"{}\"\n",
            i + 1,
            r.id,
            r.employee_name.as_deref().unwrap_or("-"),
            r.employee_username.as_deref().unwrap_or("-"),
            date_part,
            r.jam_absen_masuk.as_deref().unwrap_or("-"),
            r.jam_absen_pulang.as_deref().unwrap_or("-"),
            r.status_kehadiran.as_deref().unwrap_or("Hadir")
        ));
    }

    Ok(csv)
}

/// Merekam absensi masuk / pulang pegawai ke SQLite
pub fn record_attendance(req: &crate::models::RecordAttendanceRequest) -> Result<AttendanceDetail> {
    let conn = get_connection()?;
    let today: String = conn.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?;

    if req.tipe == "masuk" {
        conn.execute(
            "INSERT INTO attendance (createdAt, jam_absen_masuk, foto_absen_masuk, employee_id)
             VALUES (datetime('now', 'localtime'), ?1, ?2, ?3)",
            params![req.jam, req.foto, req.employee_id],
        )?;
    } else {
        let updated = conn.execute(
            "UPDATE attendance 
             SET jam_absen_pulang = ?1, foto_absen_pulang = ?2 
             WHERE employee_id = ?3 AND substr(createdAt, 1, 10) = ?4",
            params![req.jam, req.foto, req.employee_id, today],
        )?;

        if updated == 0 {
            conn.execute(
                "INSERT INTO attendance (createdAt, jam_absen_pulang, foto_absen_pulang, employee_id)
                 VALUES (datetime('now', 'localtime'), ?1, ?2, ?3)",
                params![req.jam, req.foto, req.employee_id],
            )?;
        }
    }

    let mut stmt = conn.prepare(
        "SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, 
                a.foto_absen_masuk, a.foto_absen_pulang, a.employee_id, e.name, e.username
         FROM attendance a
         JOIN employee e ON a.employee_id = e.id
         WHERE a.employee_id = ?1
         ORDER BY a.id DESC LIMIT 1",
    )?;

    let detail = stmt.query_row(params![req.employee_id], |row| {
        let id: u64 = row.get(0)?;
        let created_at: String = row.get(1)?;
        let jam_absen_masuk: Option<String> = row.get(2)?;
        let jam_absen_pulang: Option<String> = row.get(3)?;
        let foto_absen_masuk: Option<String> = row.get(4)?;
        let foto_absen_pulang: Option<String> = row.get(5)?;
        let employee_id: u64 = row.get(6)?;
        let employee_name: Option<String> = row.get(7)?;
        let employee_username: Option<String> = row.get(8)?;

        let status_kehadiran = if jam_absen_masuk.is_some() && jam_absen_pulang.is_some() {
            "Selesai".to_string()
        } else if jam_absen_masuk.is_some() {
            "Belum Pulang".to_string()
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
        })
    })?;

    Ok(detail)
}
