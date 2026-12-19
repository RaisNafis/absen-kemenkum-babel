//! Admin dashboard, screen-shaped payloads, and attendance commands for Tauri IPC

use crate::db;
use crate::models::{
    validate_attendance_type, validate_date_opt, validate_gender, validate_name,
    validate_phone, validate_photo_size, validate_username,
    AdminDashboardPayload, AdminDashboardSummary, ApiResponse, AppState, AttendanceDetail,
    AttendanceListItem, AttendancePagePayload, Employee, EmployeeDashboardPayload,
    EmployeePagePayload, User, UserPagePayload,
};

/// Screen-shaped endpoint untuk Admin Dashboard (1 panggilan untuk summary, 7 titik tren, komposisi, 10 aktivitas terbaru)
#[tauri::command]
pub fn get_admin_dashboard(
    date: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<AdminDashboardPayload>, String> {
    let _timer = super::CommandTimer::new("get_admin_dashboard");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::get_admin_dashboard(date.as_deref()) {
        Ok(payload) => Ok(ApiResponse::success(payload, "Berhasil memuat data admin dashboard")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat admin dashboard: {}", err))),
    }
}

/// Screen-shaped endpoint untuk Halaman Riwayat Absensi (tabel terpaginasi + 7 hari tren SQL + komposisi status)
#[tauri::command]
pub fn get_attendance_page(
    date: Option<String>,
    search: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
    limit: Option<u32>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<AttendancePagePayload>, String> {
    let _timer = super::CommandTimer::new("get_attendance_page");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    let effective_ps = page_size.or(limit);
    match db::get_attendance_page(date.as_deref(), search.as_deref(), page, effective_ps) {
        Ok(payload) => Ok(ApiResponse::success(payload, "Berhasil memuat halaman absensi")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat riwayat absensi: {}", err))),
    }
}

/// Screen-shaped endpoint untuk Dashboard Pegawai / Layar Absen (profil + absensi hari ini + 30 riwayat pribadi)
#[tauri::command]
pub fn get_employee_dashboard(
    employee_id: Option<u64>,
    date: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<EmployeeDashboardPayload>, String> {
    let _timer = super::CommandTimer::new("get_employee_dashboard");
    let session = match state.require_authenticated() {
        Ok(s) => s,
        Err(err) => return Ok(ApiResponse::error(err)),
    };
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    // Keamanan: Pegawai hanya boleh melihat dashboard miliknya sendiri (mencegah ID-spoofing)
    let target_id = if session.role == "employee" {
        session.id
    } else if let Some(id) = employee_id {
        if id > 0 { id } else { session.id }
    } else {
        session.id
    };
    match db::get_employee_dashboard(target_id, date.as_deref()) {
        Ok(payload) => Ok(ApiResponse::success(payload, "Berhasil memuat data dashboard pegawai")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat dashboard pegawai: {}", err))),
    }
}

/// Ambil ringkasan statistik kartu admin dashboard (bisa difilter tanggal YYYY-MM-DD)
#[tauri::command]
pub fn get_dashboard_summary(
    date: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<AdminDashboardSummary>, String> {
    let _timer = super::CommandTimer::new("get_dashboard_summary");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::get_dashboard_summary(date.as_deref()) {
        Ok(summary) => Ok(ApiResponse::success(summary, "Berhasil memuat ringkasan dashboard")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat ringkasan: {}", err))),
    }
}

/// Ambil riwayat absensi semua pegawai dengan filter tanggal dan pencarian (list DTO tanpa foto)
#[tauri::command]
pub fn get_attendance_records(
    date: Option<String>,
    search: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<Vec<AttendanceListItem>>, String> {
    let _timer = super::CommandTimer::new("get_attendance_records");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::get_attendance_list(date.as_deref(), search.as_deref(), limit, offset) {
        Ok(records) => Ok(ApiResponse::success(records, "Berhasil memuat riwayat absensi")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat riwayat absensi: {}", err))),
    }
}

/// Ambil absensi milik pegawai tertentu (tanpa scan absensi seluruh kantor)
#[tauri::command]
pub fn get_my_attendance(
    employee_id: Option<u64>,
    date: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<Vec<AttendanceListItem>>, String> {
    let _timer = super::CommandTimer::new("get_my_attendance");
    let session = match state.require_authenticated() {
        Ok(s) => s,
        Err(err) => return Ok(ApiResponse::error(err)),
    };
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    // Keamanan: Pegawai hanya boleh melihat riwayat absensi miliknya sendiri
    let target_id = if session.role == "employee" {
        session.id
    } else if let Some(id) = employee_id {
        if id > 0 { id } else { session.id }
    } else {
        session.id
    };
    match db::get_my_attendance(target_id, date.as_deref(), limit, offset) {
        Ok(records) => Ok(ApiResponse::success(records, "Berhasil memuat absensi pribadi")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat absensi pribadi: {}", err))),
    }
}

/// Ambil rincian lengkap satu catatan absensi beserta foto on-demand untuk modal
#[tauri::command]
pub fn get_attendance_detail(
    id: u64,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<AttendanceDetail>, String> {
    let _timer = super::CommandTimer::new("get_attendance_detail");
    let session = match state.require_authenticated() {
        Ok(s) => s,
        Err(err) => return Ok(ApiResponse::error(err)),
    };
    match db::get_attendance_detail(id) {
        Ok(Some(detail)) => {
            // Pegawai hanya boleh melihat detail absensinya sendiri
            if session.role == "employee" && detail.employee_id != session.id {
                return Ok(ApiResponse::error("Akses ditolak: Anda hanya dapat melihat detail absensi Anda sendiri."));
            }
            Ok(ApiResponse::success(detail, "Berhasil memuat detail absensi"))
        }
        Ok(None) => Ok(ApiResponse::error("Data absensi tidak ditemukan")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat detail absensi: {}", err))),
    }
}

/// Endpoint binary stream untuk mengambil foto absensi tanpa encode Base64
#[tauri::command]
pub fn get_attendance_photo(
    id: u64,
    tipe: String,
    state: tauri::State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let _timer = super::CommandTimer::new("get_attendance_photo");
    let session = state.require_authenticated()?;
    if let Err(err) = validate_attendance_type(&tipe) {
        return Err(err.to_string());
    }
    if session.role == "employee" {
        if let Ok(Some(detail)) = db::get_attendance_detail(id) {
            if detail.employee_id != session.id {
                return Err("Akses ditolak: Anda hanya dapat mengakses foto absensi Anda sendiri.".to_string());
            }
        }
    }
    match db::get_attendance_photo_bytes(id, &tipe) {
        Ok(Some(bytes)) => Ok(tauri::ipc::Response::new(bytes)),
        Ok(None) => Ok(tauri::ipc::Response::new(Vec::new())),
        Err(err) => Err(format!("Gagal memuat foto: {}", err)),
    }
}

/// Ambil daftar seluruh pegawai terdaftar di tabel employee (terpaginasi + stats + addition_log)
#[tauri::command]
pub fn get_employee_list(
    page: Option<u32>,
    page_size: Option<u32>,
    limit: Option<u32>,
    search: Option<String>,
    date: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<EmployeePagePayload>, String> {
    let _timer = super::CommandTimer::new("get_employee_list");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    let effective_ps = page_size.or(limit);
    match db::get_employee_page(page, effective_ps, search.as_deref(), date.as_deref()) {
        Ok(payload) => Ok(ApiResponse::success(payload, "Berhasil memuat data pegawai")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat data pegawai: {}", err))),
    }
}

/// Tambah data pegawai baru
#[tauri::command]
pub fn create_employee(
    payload: Employee,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<Employee>, String> {
    let _timer = super::CommandTimer::new("create_employee");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_username(&payload.username) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_name(&payload.name) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_phone(&payload.phone) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_gender(&payload.gender) {
        return Ok(ApiResponse::error(err));
    }
    match db::create_employee(payload) {
        Ok(emp) => Ok(ApiResponse::success(emp, "Berhasil menambahkan pegawai baru")),
        Err(err) => {
            db::log_error("create_employee", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Perbarui data pegawai
#[tauri::command]
pub fn update_employee(
    payload: Employee,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<Employee>, String> {
    let _timer = super::CommandTimer::new("update_employee");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_username(&payload.username) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_name(&payload.name) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_phone(&payload.phone) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_gender(&payload.gender) {
        return Ok(ApiResponse::error(err));
    }
    match db::update_employee(payload) {
        Ok(emp) => Ok(ApiResponse::success(emp, "Berhasil memperbarui data pegawai")),
        Err(err) => {
            db::log_error("update_employee", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Hapus pegawai dari database
#[tauri::command]
pub fn delete_employee(
    id: u64,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<()>, String> {
    let _timer = super::CommandTimer::new("delete_employee");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    match db::delete_employee(id) {
        Ok(_) => Ok(ApiResponse::success((), "Berhasil menghapus pegawai")),
        Err(err) => {
            db::log_error("delete_employee", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Hapus catatan absensi dari database
#[tauri::command]
pub fn delete_attendance(
    id: u64,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<()>, String> {
    let _timer = super::CommandTimer::new("delete_attendance");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    match db::delete_attendance(id) {
        Ok(_) => Ok(ApiResponse::success((), "Berhasil menghapus catatan absensi")),
        Err(err) => {
            db::log_error("delete_attendance", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Export data riwayat absensi menjadi format string CSV
#[tauri::command]
pub fn export_attendance_csv(
    date: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<String>, String> {
    let _timer = super::CommandTimer::new("export_attendance_csv");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::generate_attendance_csv(date.as_deref()) {
        Ok(csv_data) => Ok(ApiResponse::success(csv_data, "Data absensi berhasil diexport")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal mengekspor CSV: {}", err))),
    }
}

/// Merekam absensi pegawai via kamera
#[tauri::command]
pub fn record_attendance(
    mut payload: crate::models::RecordAttendanceRequest,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<AttendanceDetail>, String> {
    let _timer = super::CommandTimer::new("record_attendance");
    let session = match state.require_authenticated() {
        Ok(s) => s,
        Err(err) => return Ok(ApiResponse::error(err)),
    };

    if let Err(err) = validate_attendance_type(&payload.tipe) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_photo_size(payload.foto_bytes.as_deref()) {
        return Ok(ApiResponse::error(err));
    }

    // Keamanan: Jika login sebagai pegawai, employee_id WAJIB diambil dari session backend (tidak boleh spoofing)
    if session.role == "employee" {
        payload.employee_id = session.id;
    } else if payload.employee_id == 0 {
        payload.employee_id = session.id;
    }

    match db::record_attendance(&payload) {
        Ok(detail) => Ok(ApiResponse::success(detail, "Absensi berhasil dicatat.")),
        Err(err) => {
            db::log_error("record_attendance", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Ambil status absensi hari ini untuk employee hasil face detector pada tab Absen Otomatis (tanpa perlu login)
#[tauri::command]
pub fn get_auto_absen_today_status(
    employee_id: u64,
    date: Option<String>,
) -> Result<ApiResponse<Option<AttendanceListItem>>, String> {
    let _timer = super::CommandTimer::new("get_auto_absen_today_status");
    if employee_id == 0 {
        return Ok(ApiResponse::error("ID pegawai tidak valid."));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::get_employee_today_attendance(employee_id, date.as_deref()) {
        Ok(item) => Ok(ApiResponse::success(item, "Berhasil memuat status absensi hari ini.")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat status absensi: {}", err))),
    }
}

/// Ambil daftar leaderboard absensi hari ini untuk tab Absen Otomatis (tanpa perlu login)
#[tauri::command]
pub fn get_auto_absen_today_leaderboard(
    date: Option<String>,
) -> Result<ApiResponse<Vec<AttendanceListItem>>, String> {
    let _timer = super::CommandTimer::new("get_auto_absen_today_leaderboard");
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::get_today_attendance_leaderboard(date.as_deref()) {
        Ok(items) => Ok(ApiResponse::success(items, "Berhasil memuat leaderboard absensi hari ini.")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat leaderboard absensi: {}", err))),
    }
}

/// Merekam absensi dari tab Absen Otomatis berdasarkan employee_id hasil deteksi wajah (tanpa perlu login)
#[tauri::command]
pub fn record_auto_attendance(
    payload: crate::models::RecordAttendanceRequest,
) -> Result<ApiResponse<AttendanceDetail>, String> {
    let _timer = super::CommandTimer::new("record_auto_attendance");
    if payload.employee_id == 0 {
        return Ok(ApiResponse::error("Pegawai tidak dikenali. Pastikan wajah terdeteksi."));
    }
    if let Err(err) = validate_attendance_type(&payload.tipe) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_photo_size(payload.foto_bytes.as_deref()) {
        return Ok(ApiResponse::error(err));
    }

    match db::record_attendance(&payload) {
        Ok(detail) => Ok(ApiResponse::success(detail, "Absensi berhasil dicatat.")),
        Err(err) => {
            db::log_error("record_auto_attendance", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Reset / hapus absensi hari ini milik pegawai dari tab Absen Otomatis (tombol Absen Ulang)
#[tauri::command]
pub fn reset_auto_attendance(
    employee_id: u64,
    date: Option<String>,
    reset_pulang_only: Option<bool>,
) -> Result<ApiResponse<bool>, String> {
    let _timer = super::CommandTimer::new("reset_auto_attendance");
    if employee_id == 0 {
        return Ok(ApiResponse::error("ID pegawai tidak valid."));
    }
    if let Err(err) = validate_date_opt(date.as_deref()) {
        return Ok(ApiResponse::error(err));
    }
    match db::reset_auto_attendance_today(employee_id, date.as_deref(), reset_pulang_only.unwrap_or(false)) {
        Ok(()) => Ok(ApiResponse::success(true, "Data absensi berhasil direset.")),
        Err(err) => {
            db::log_error("reset_auto_attendance", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Ambil daftar seluruh user terdaftar di tabel users (terpaginasi + stats + addition_log)
#[tauri::command]
pub fn get_user_list(
    page: Option<u32>,
    page_size: Option<u32>,
    limit: Option<u32>,
    search: Option<String>,
    date: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<UserPagePayload>, String> {
    let _timer = super::CommandTimer::new("get_user_list");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    let effective_ps = page_size.or(limit);
    match db::get_user_page(page, effective_ps, search.as_deref(), date.as_deref()) {
        Ok(payload) => Ok(ApiResponse::success(payload, "Berhasil memuat data user")),
        Err(err) => {
            db::log_error("get_user_list", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Tambah data user baru
#[tauri::command]
pub fn create_user(
    payload: User,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<User>, String> {
    let _timer = super::CommandTimer::new("create_user");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_username(&payload.username) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_name(&payload.name) {
        return Ok(ApiResponse::error(err));
    }
    match db::create_user(payload) {
        Ok(u) => Ok(ApiResponse::success(u, "Berhasil menambahkan user baru")),
        Err(err) => {
            db::log_error("create_user", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Update data user
#[tauri::command]
pub fn update_user(
    payload: User,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<User>, String> {
    let _timer = super::CommandTimer::new("update_user");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_username(&payload.username) {
        return Ok(ApiResponse::error(err));
    }
    if let Err(err) = validate_name(&payload.name) {
        return Ok(ApiResponse::error(err));
    }
    match db::update_user(payload) {
        Ok(u) => Ok(ApiResponse::success(u, "Berhasil memperbarui data user")),
        Err(err) => {
            db::log_error("update_user", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Hapus user
#[tauri::command]
pub fn delete_user(
    id: u64,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<()>, String> {
    let _timer = super::CommandTimer::new("delete_user");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    match db::delete_user(id) {
        Ok(_) => Ok(ApiResponse::success((), "Berhasil menghapus user")),
        Err(err) => {
            db::log_error("delete_user", &err.to_string());
            Ok(ApiResponse::error(db::to_user_friendly_error(&err)))
        }
    }
}

/// Optimasi database (PRAGMA optimize, vacuum/wal checkpoint)
#[tauri::command]
pub fn optimize_database(
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<String>, String> {
    let _timer = super::CommandTimer::new("optimize_database");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    match db::optimize_database() {
        Ok(_) => Ok(ApiResponse::success("Database berhasil dioptimasi".to_string(), "Optimize berhasil")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal optimasi database: {}", err))),
    }
}

/// Cadangkan berkas database SQLite (.db) ke folder Downloads dan folder backup
#[tauri::command]
pub fn backup_database(
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<String>, String> {
    let _timer = super::CommandTimer::new("backup_database");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    match db::backup_database() {
        Ok(path) => Ok(ApiResponse::success(path, "Database berhasil dicadangkan")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal mencadangkan database: {}", err))),
    }
}

/// Bersihkan foto lama
#[tauri::command]
pub fn cleanup_attendance_photos(
    days_threshold: Option<u32>,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<usize>, String> {
    let _timer = super::CommandTimer::new("cleanup_attendance_photos");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    let days = days_threshold.unwrap_or(90);
    match db::cleanup_old_attendance_photos(days) {
        Ok(count) => Ok(ApiResponse::success(count, format!("Berhasil membersihkan {} foto lama", count))),
        Err(err) => Ok(ApiResponse::error(format!("Gagal membersihkan foto lama: {}", err))),
    }
}

/// Ambil seluruh daftar hari libur (dapat diakses admin maupun pegawai)
#[tauri::command]
pub fn get_holidays(
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<Vec<crate::models::HolidayItem>>, String> {
    let _timer = super::CommandTimer::new("get_holidays");
    if let Err(err) = state.require_authenticated() {
        return Ok(ApiResponse::error(err));
    }
    match db::get_holidays() {
        Ok(list) => Ok(ApiResponse::success(list, "Daftar hari libur dimuat")),
        Err(err) => Ok(ApiResponse::error(db::to_user_friendly_error(&err))),
    }
}

/// Tambah atau perbarui hari libur (khusus admin)
#[tauri::command]
pub fn upsert_holiday(
    tanggal: String,
    description: String,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<crate::models::HolidayItem>, String> {
    let _timer = super::CommandTimer::new("upsert_holiday");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    let clean_date = tanggal.trim().to_string();
    if let Err(err) = crate::models::validate_date_opt(Some(&clean_date)) {
        return Ok(ApiResponse::error(err));
    }
    if clean_date.is_empty() {
        return Ok(ApiResponse::error("Tanggal hari libur tidak boleh kosong."));
    }
    match db::upsert_holiday(&clean_date, &description) {
        Ok(item) => Ok(ApiResponse::success(item, "Hari libur berhasil diterapkan")),
        Err(err) => Ok(ApiResponse::error(db::to_user_friendly_error(&err))),
    }
}

/// Hapus hari libur berdasarkan tanggal (khusus admin)
#[tauri::command]
pub fn delete_holiday(
    tanggal: String,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<bool>, String> {
    let _timer = super::CommandTimer::new("delete_holiday");
    if let Err(err) = state.require_admin() {
        return Ok(ApiResponse::error(err));
    }
    match db::delete_holiday(&tanggal) {
        Ok(deleted) => Ok(ApiResponse::success(deleted, "Hari libur berhasil dihapus")),
        Err(err) => Ok(ApiResponse::error(db::to_user_friendly_error(&err))),
    }
}
