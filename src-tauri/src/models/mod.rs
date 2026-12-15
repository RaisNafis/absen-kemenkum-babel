//! Data models and Transfer Objects (DTO)
//! Sesuai skema database dan alur bisnis di database/absensi-flow.txt

use serde::{Deserialize, Serialize};

// ============================================================================
// 1. DATABASE ENTITIES (Sesuai database/absensi-flow.txt)
// ============================================================================

/// Entitas tabel `employee`
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Employee {
    pub id: Option<u64>,
    pub username: String,
    #[serde(default, skip_serializing)]
    pub password: String,
    pub name: String,
    #[serde(default)]
    pub gender: String,
    #[serde(default)]
    pub birth_of_date: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default = "default_active_status")]
    pub status: String,
    #[serde(default, skip_serializing)]
    pub password_hint: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
}

/// Entitas tabel `attendance`
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Attendance {
    pub id: Option<u64>,
    #[serde(alias = "created_at", rename = "createdAt")]
    pub created_at: String,
    pub jam_absen_masuk: Option<String>,
    pub jam_absen_pulang: Option<String>,
    pub foto_absen_masuk: Option<String>,
    pub foto_absen_pulang: Option<String>,
    pub employee_id: u64,
}

/// Entitas tabel `users` (Admin / Pengelola Sistem)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: Option<u64>,
    pub name: String,
    pub username: String,
    #[serde(default, skip_serializing)]
    pub password: String,
    #[serde(default, skip_serializing)]
    pub password_hint: Option<String>,
    #[serde(default = "default_active_status")]
    pub status: String,
    #[serde(default)]
    pub created_at: Option<String>,
}

fn default_active_status() -> String {
    "active".to_string()
}

/// DTO khusus untuk daftar pegawai tanpa password maupun password_hint (mencegah kebocoran kredensial ke IPC/DevTools)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmployeeListItem {
    pub id: Option<u64>,
    pub username: String,
    pub name: String,
    #[serde(default)]
    pub gender: String,
    #[serde(default)]
    pub birth_of_date: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default = "default_active_status")]
    pub status: String,
    #[serde(default)]
    pub created_at: Option<String>,
}

/// DTO khusus untuk daftar user tanpa password maupun password_hint (mencegah kebocoran kredensial ke IPC/DevTools)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserListItem {
    pub id: Option<u64>,
    pub name: String,
    pub username: String,
    #[serde(default = "default_active_status")]
    pub status: String,
    #[serde(default)]
    pub created_at: Option<String>,
}

// ============================================================================
// 2. FLOW ABSEN & ADMIN DTOs (Sesuai Flow di database/absensi-flow.txt)
// ============================================================================

/// Data ringkas absensi untuk daftar riwayat pegawai & admin (TANPA foto base64/payload berat)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttendanceListItem {
    pub id: u64,
    #[serde(rename = "createdAt")]
    pub created_at: String,
    pub jam_absen_masuk: Option<String>,
    pub jam_absen_pulang: Option<String>,
    pub employee_id: u64,
    pub employee_name: Option<String>,
    pub employee_username: Option<String>,
    pub status_kehadiran: Option<String>,
}

/// Data detail absensi untuk riwayat pegawai & admin (termasuk foto)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttendanceDetail {
    pub id: u64,
    #[serde(rename = "createdAt")]
    pub created_at: String,
    pub jam_absen_masuk: Option<String>,
    pub jam_absen_pulang: Option<String>,
    pub foto_absen_masuk: Option<String>,
    pub foto_absen_pulang: Option<String>,
    pub employee_id: u64,
    pub employee_name: Option<String>,
    pub employee_username: Option<String>,
    pub status_kehadiran: Option<String>, // Hadir, Telat, Tidak Absen Pulang
    pub gender: Option<String>,
}

/// Ringkasan statistik kartu Dashboard Admin (Bisa difilter tanggal)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AdminDashboardSummary {
    /// Yang tidak Absen (Pergi / Masuk)
    pub tidak_absen_pergi: u64,
    /// Yang Belum Absen Pulang (Sudah Datang, Belum Pulang, < 18:00 WIB)
    #[serde(default)]
    pub belum_absen_pulang: u64,
    /// Yang tidak Absen Pulang
    pub tidak_absen_pulang: u64,
    /// Yang Telat Absen Masuk & Pulang (gabungan legacy)
    pub telat_absen: u64,
    /// Yang Telat Absen Masuk (Pergi)
    pub telat_masuk: u64,
    /// Yang Telat Absen Pulang (Pulang Cepat)
    pub pulang_cepat: u64,
    /// Total kehadiran yang tercatat
    pub total_hadir: u64,
    /// Total pegawai terdaftar
    pub total_pegawai: u64,
}

/// Titik tren harian kehadiran
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DailyTrendPoint {
    pub date: String,
    pub tepat_waktu: u64,
    pub telat: u64,
    #[serde(default)]
    pub tidak_hadir: u64,
}

/// Titik tren harian penambahan data sederhana (pegawai / user)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SimpleTrendPoint {
    pub date: String,
    pub count: u64,
}

/// Distribusi komposisi kehadiran
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AttendanceComposition {
    pub tepat_waktu: u64,
    pub telat_masuk: u64,
    pub tidak_absen_pergi: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub absent_label: Option<String>,
}

/// Screen payload untuk Admin Dashboard screen:
/// { summary, trend_7_hari, komposisi_status, recent_10, total_employee, total_users }
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminDashboardPayload {
    pub summary: AdminDashboardSummary,
    pub trend_7_hari: Vec<DailyTrendPoint>,
    pub komposisi_status: AttendanceComposition,
    pub recent_10: Vec<AttendanceListItem>,
    #[serde(default)]
    pub absent_records: Vec<AttendanceListItem>,
    pub total_employee: u64,
    pub total_users: u64,
}

/// Screen payload untuk Riwayat Absensi
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttendancePagePayload {
    pub records: Vec<AttendanceListItem>,
    pub total_records: u64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
    #[serde(default)]
    pub absent_records: Vec<AttendanceListItem>,
    #[serde(default)]
    pub total_absent_records: u64,
    pub trend_7_hari: Vec<DailyTrendPoint>,
    pub komposisi_status: AttendanceComposition,
}

/// Screen payload untuk Employee Dashboard / Absen screen
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmployeeDashboardPayload {
    pub profile: Option<EmployeeListItem>,
    pub today_attendance: Option<AttendanceListItem>,
    pub recent_history: Vec<AttendanceListItem>,
}

/// Screen payload untuk Daftar Pegawai (terpaginasi + stats agregat + log penambahan)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmployeeStats {
    pub total: u64,
    pub aktif: u64,
    pub nonaktif: u64,
    pub pria: u64,
    pub wanita: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmployeePagePayload {
    pub records: Vec<EmployeeListItem>,
    pub total_records: u64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
    pub stats: EmployeeStats,
    pub addition_log: Vec<String>,
}

/// Screen payload untuk Daftar Users (terpaginasi + stats agregat + log penambahan)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserStats {
    pub total: u64,
    pub aktif: u64,
    pub nonaktif: u64,
    pub baru: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserPagePayload {
    pub records: Vec<UserListItem>,
    pub total_records: u64,
    pub page: u32,
    pub page_size: u32,
    pub total_pages: u32,
    pub stats: UserStats,
    pub addition_log: Vec<String>,
}

/// Parameter filter riwayat absensi admin / pegawai
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AttendanceFilter {
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub employee_id: Option<u64>,
    pub status: Option<String>,
}

/// Request untuk pencatatan absen pegawai via kamera
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecordAttendanceRequest {
    pub employee_id: u64,
    /// Tipe absen: "masuk" atau "pulang"
    pub tipe: String,
    /// Jam absen dalam format "HH:mm:ss"
    pub jam: String,
    /// Foto dalam format binary bytes (BLOB)
    pub foto_bytes: Option<Vec<u8>>,
    /// Fallback string foto (base64 legacy atau path berkas)
    pub foto: Option<String>,
}

// ============================================================================
// 3. IPC COMMUNICATION & AUTH DTOs
// ============================================================================

/// Generic API response wrapper untuk IPC Tauri
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiResponse<T> {
    pub success: bool,
    pub message: String,
    pub data: Option<T>,
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password_hint: Option<String>,
}

impl<T> ApiResponse<T> {
    pub fn success(data: T, message: impl Into<String>) -> Self {
        Self {
            success: true,
            message: message.into(),
            data: Some(data),
            error: None,
            password_hint: None,
        }
    }

    pub fn error(error_message: impl Into<String>) -> Self {
        Self {
            success: false,
            message: "Request failed".to_string(),
            data: None,
            error: Some(error_message.into()),
            password_hint: None,
        }
    }

    pub fn error_with_hint(error_message: impl Into<String>, hint: Option<String>) -> Self {
        Self {
            success: false,
            message: "Request failed".to_string(),
            data: None,
            error: Some(error_message.into()),
            password_hint: hint,
        }
    }
}

/// Payload request login dari frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
    pub remember: Option<bool>,
}

/// Profil pengguna yang terautentikasi (bisa admin atau employee)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserProfile {
    pub id: u64,
    pub username: String,
    pub nama: String,
    /// "admin" atau "employee" sesuai alur bisnis
    pub role: String,
}

/// Data respon login berhasil
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoginData {
    pub user: UserProfile,
    pub session_id: String,
}

/// Akun tersimpan dari tabel remember_password
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAccount {
    pub id: i64,
    pub username: String,
    pub password: String,
}

/// Profil sesi pengguna yang tersimpan di AppState backend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionUser {
    pub id: u64,
    pub username: String,
    pub name: String,
    pub role: String, // "admin" atau "employee"
}

/// Global App State untuk mengelola sesi pengguna dan otorisasi di tingkat backend Rust
#[derive(Default)]
pub struct AppState {
    pub current_session: std::sync::Mutex<Option<SessionUser>>,
    pub sessions: std::sync::Mutex<std::collections::HashMap<String, SessionUser>>,
}

impl AppState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Simpan sesi pengguna yang berhasil login
    pub fn set_current_session(&self, session_id: &str, user: SessionUser) {
        if let Ok(mut cur) = self.current_session.lock() {
            *cur = Some(user.clone());
        }
        if let Ok(mut map) = self.sessions.lock() {
            map.insert(session_id.to_string(), user);
        }
    }

    /// Hapus sesi saat logout
    pub fn clear_session(&self, session_id: Option<&str>) {
        if let Ok(mut cur) = self.current_session.lock() {
            *cur = None;
        }
        if let Some(sid) = session_id {
            if let Ok(mut map) = self.sessions.lock() {
                map.remove(sid);
            }
        }
    }

    /// Ambil profil pengguna aktif
    pub fn get_current_user(&self) -> Option<SessionUser> {
        self.current_session.lock().ok().and_then(|guard| guard.clone())
    }

    /// Verifikasi bahwa pengguna sudah terautentikasi
    pub fn require_authenticated(&self) -> Result<SessionUser, String> {
        self.get_current_user()
            .ok_or_else(|| "Akses ditolak: Sesi tidak ditemukan atau telah kedaluwarsa. Silakan login kembali.".to_string())
    }

    /// Verifikasi bahwa pengguna aktif memiliki peran Administrator
    pub fn require_admin(&self) -> Result<SessionUser, String> {
        let user = self.require_authenticated()?;
        if user.role != "admin" {
            return Err("Akses ditolak: Operasi ini hanya diizinkan untuk Administrator.".to_string());
        }
        Ok(user)
    }
}

// ============================================================================
// 4. INPUT VALIDATION HELPERS (Mencegah XSS, Injection, dan Data Corrupt)
// ============================================================================

/// Validasi username: 3-50 karakter alfanumerik, titik, garis bawah, atau strip
pub fn validate_username(username: &str) -> Result<(), &'static str> {
    let u = username.trim();
    if u.len() < 3 || u.len() > 50 {
        return Err("Username harus terdiri dari 3 hingga 50 karakter.");
    }
    if !u.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-') {
        return Err("Username hanya boleh mengandung huruf, angka, titik (.), strip (-), atau garis bawah (_).");
    }
    Ok(())
}

/// Validasi nama: 1-100 karakter, bebas tag script / HTML berbahaya / control character
pub fn validate_name(name: &str) -> Result<(), &'static str> {
    let n = name.trim();
    if n.is_empty() || n.len() > 100 {
        return Err("Nama tidak boleh kosong dan maksimal 100 karakter.");
    }
    if n.contains('<') || n.contains('>') || n.contains('\0') {
        return Err("Nama mengandung karakter yang tidak diizinkan.");
    }
    Ok(())
}

/// Validasi nomor telepon: opsional, maksimal 25 karakter alfanumerik standar telepon
pub fn validate_phone(phone: &str) -> Result<(), &'static str> {
    let p = phone.trim();
    if p.is_empty() {
        return Ok(());
    }
    if p.len() > 25 {
        return Err("Nomor telepon maksimal 25 karakter.");
    }
    if !p.chars().all(|c| c.is_ascii_digit() || c == '+' || c == '-' || c == ' ' || c == '(' || c == ')') {
        return Err("Nomor telepon mengandung karakter yang tidak valid.");
    }
    Ok(())
}

/// Validasi gender: L atau P
pub fn validate_gender(gender: &str) -> Result<(), &'static str> {
    let g = gender.trim();
    if g.is_empty() || g == "L" || g == "P" || g == "Laki-laki" || g == "Perempuan" {
        Ok(())
    } else {
        Err("Pilihan jenis kelamin tidak valid (hanya L atau P).")
    }
}

/// Validasi format tanggal YYYY-MM-DD
pub fn validate_date_opt(date_str: Option<&str>) -> Result<(), &'static str> {
    if let Some(d) = date_str {
        let trimmed = d.trim();
        if trimmed.is_empty() {
            return Ok(());
        }
        if trimmed.len() != 10 {
            return Err("Format tanggal tidak valid. Gunakan format YYYY-MM-DD.");
        }
        let parts: Vec<&str> = trimmed.split('-').collect();
        if parts.len() != 3 || !parts.iter().all(|p| p.chars().all(|c| c.is_ascii_digit())) {
            return Err("Format tanggal harus berupa angka YYYY-MM-DD.");
        }
    }
    Ok(())
}

/// Validasi tipe absensi: masuk atau pulang
pub fn validate_attendance_type(tipe: &str) -> Result<(), &'static str> {
    match tipe.trim() {
        "masuk" | "pulang" => Ok(()),
        _ => Err("Tipe absensi tidak valid. Hanya diizinkan 'masuk' atau 'pulang'."),
    }
}

/// Validasi batas maksimal ukuran foto absensi (5 MB)
pub fn validate_photo_size(foto_bytes: Option<&[u8]>) -> Result<(), &'static str> {
    if let Some(bytes) = foto_bytes {
        const MAX_SIZE: usize = 5 * 1024 * 1024; // 5 MB
        if bytes.len() > MAX_SIZE {
            return Err("Ukuran berkas foto absensi melebihi batas maksimal 5 MB.");
        }
    }
    Ok(())
}

// ============================================================================
// 6. UPDATER & APP SETTINGS DTOs
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateInfo {
    #[serde(default)]
    pub update_available: bool,
    #[serde(default)]
    pub current_version: String,
    #[serde(default)]
    pub latest_version: String,
    #[serde(default)]
    pub download_url: String,
    #[serde(default)]
    pub release_notes: Option<String>,
    #[serde(default)]
    pub last_checked: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppUpdateSettings {
    pub check_interval_minutes: u64,
    #[serde(default)]
    pub update_server_url: Option<String>,
    pub supabase_url: String,
    pub supabase_secret_key: String,
    pub last_update_check: Option<String>,
    pub current_version: String,
    pub cached_update_info: Option<UpdateInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveSettingsRequest {
    pub check_interval_minutes: u64,
    #[serde(default)]
    pub update_server_url: Option<String>,
    pub supabase_url: Option<String>,
    pub supabase_secret_key: Option<String>,
}

/// Data hari libur dari tabel holidays (Management Hari)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HolidayItem {
    pub id: i64,
    pub tanggal: String,
    pub description: String,
    pub created_at: Option<String>,
}

/// Request untuk menyimpan atau memperbarui hari libur
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertHolidayRequest {
    pub tanggal: String,
    pub description: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_employee_and_user_password_not_serialized() {
        let emp = Employee {
            id: Some(1),
            username: "rais".to_string(),
            password: "secret_argon2_hash".to_string(),
            name: "Rais".to_string(),
            gender: "L".to_string(),
            birth_of_date: "1990-01-01".to_string(),
            phone: "08123456789".to_string(),
            status: "active".to_string(),
            password_hint: Some("my_hint".to_string()),
            created_at: Some("2026-11-21".to_string()),
        };
        let emp_json = serde_json::to_string(&emp).unwrap();
        assert!(!emp_json.contains("password"), "JSON must not contain 'password' field");
        assert!(!emp_json.contains("secret_argon2_hash"), "JSON must not leak password hash");
        assert!(!emp_json.contains("password_hint"), "JSON must not contain 'password_hint' field");
        assert!(!emp_json.contains("my_hint"), "JSON must not leak password hint");

        let user = User {
            id: Some(1),
            name: "Admin".to_string(),
            username: "admin".to_string(),
            password: "admin_secret_hash".to_string(),
            password_hint: Some("admin_hint".to_string()),
            status: "active".to_string(),
            created_at: Some("2026-11-21".to_string()),
        };
        let user_json = serde_json::to_string(&user).unwrap();
        assert!(!user_json.contains("password"), "JSON must not contain 'password' field");
        assert!(!user_json.contains("admin_secret_hash"), "JSON must not leak password hash");
        assert!(!user_json.contains("password_hint"), "JSON must not contain 'password_hint' field");
        assert!(!user_json.contains("admin_hint"), "JSON must not leak password hint");
    }

    #[test]
    fn test_list_items_dto_clean() {
        let emp_list_item = EmployeeListItem {
            id: Some(1),
            username: "rais".to_string(),
            name: "Rais".to_string(),
            gender: "L".to_string(),
            birth_of_date: "1990-01-01".to_string(),
            phone: "08123456789".to_string(),
            status: "active".to_string(),
            created_at: Some("2026-11-21".to_string()),
        };
        let emp_json = serde_json::to_string(&emp_list_item).unwrap();
        assert!(!emp_json.contains("password"), "EmployeeListItem must not contain password");

        let user_list_item = UserListItem {
            id: Some(1),
            name: "Admin".to_string(),
            username: "admin".to_string(),
            status: "active".to_string(),
            created_at: Some("2026-11-21".to_string()),
        };
        let user_json = serde_json::to_string(&user_list_item).unwrap();
        assert!(!user_json.contains("password"), "UserListItem must not contain password");
    }

    #[test]
    fn test_app_state_authorization() {
        let state = AppState::new();

        // 1. Unauthenticated checks fail
        assert!(state.require_authenticated().is_err());
        assert!(state.require_admin().is_err());

        // 2. Set employee session
        let emp_user = SessionUser {
            id: 10,
            username: "rais".to_string(),
            name: "Rais".to_string(),
            role: "employee".to_string(),
        };
        state.set_current_session("sess_123", emp_user);

        // Authenticated as employee
        let cur = state.require_authenticated().expect("Must be authenticated");
        assert_eq!(cur.id, 10);
        assert_eq!(cur.role, "employee");

        // Employee cannot access admin commands
        let admin_err = state.require_admin().expect_err("Employee must not be admin");
        assert!(admin_err.contains("Akses ditolak"));

        // 3. Set admin session
        let admin_user = SessionUser {
            id: 1,
            username: "admin".to_string(),
            name: "Admin Sistem".to_string(),
            role: "admin".to_string(),
        };
        state.set_current_session("sess_456", admin_user);

        // Admin checks pass
        let admin_auth = state.require_admin().expect("Admin check must pass");
        assert_eq!(admin_auth.id, 1);
        assert_eq!(admin_auth.role, "admin");

        // 4. Logout / clear session
        state.clear_session(Some("sess_456"));
        assert!(state.require_authenticated().is_err());
        assert!(state.require_admin().is_err());
    }

    #[test]
    fn test_input_validation() {
        // Username
        assert!(validate_username("valid_user.123").is_ok());
        assert!(validate_username("ab").is_err(), "Too short");
        assert!(validate_username("user<script>").is_err(), "Contains XSS/injection");
        assert!(validate_username("user name").is_err(), "Contains space");

        // Name
        assert!(validate_name("Budi Santoso").is_ok());
        assert!(validate_name("").is_err(), "Empty name");
        assert!(validate_name("<script>alert(1)</script>").is_err(), "Contains HTML tags");

        // Phone
        assert!(validate_phone("08123456789").is_ok());
        assert!(validate_phone("+62 (21) 123-456").is_ok());
        assert!(validate_phone("08123<script>").is_err());

        // Gender
        assert!(validate_gender("L").is_ok());
        assert!(validate_gender("P").is_ok());
        assert!(validate_gender("X").is_err());

        // Date
        assert!(validate_date_opt(Some("2026-11-21")).is_ok());
        assert!(validate_date_opt(None).is_ok());
        assert!(validate_date_opt(Some("2026/11/21")).is_err());
        assert!(validate_date_opt(Some("2026-11-XX")).is_err());

        // Attendance type
        assert!(validate_attendance_type("masuk").is_ok());
        assert!(validate_attendance_type("pulang").is_ok());
        assert!(validate_attendance_type("other").is_err());

        // Photo size
        let small_blob = vec![0u8; 100];
        assert!(validate_photo_size(Some(&small_blob)).is_ok());
        let huge_blob = vec![0u8; 6 * 1024 * 1024];
        assert!(validate_photo_size(Some(&huge_blob)).is_err(), "Should reject photo > 5MB");
    }
}
