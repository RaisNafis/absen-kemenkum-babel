//! Admin dashboard and attendance commands for Tauri IPC

use crate::db;
use crate::models::{AdminDashboardSummary, ApiResponse, AttendanceDetail, AttendanceListItem, Employee, User};

/// Ambil ringkasan statistik kartu admin dashboard (bisa difilter tanggal YYYY-MM-DD)
#[tauri::command]
pub async fn get_dashboard_summary(
    date: Option<String>,
) -> Result<ApiResponse<AdminDashboardSummary>, String> {
    match db::get_dashboard_summary(date.as_deref()) {
        Ok(summary) => Ok(ApiResponse::success(summary, "Berhasil memuat ringkasan dashboard")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat ringkasan: {}", err))),
    }
}

/// Ambil riwayat absensi semua pegawai dengan filter tanggal dan pencarian nama/username (list DTO tanpa foto)
#[tauri::command]
pub async fn get_attendance_records(
    date: Option<String>,
    search: Option<String>,
) -> Result<ApiResponse<Vec<AttendanceListItem>>, String> {
    match db::get_attendance_list(date.as_deref(), search.as_deref()) {
        Ok(records) => Ok(ApiResponse::success(records, "Berhasil memuat riwayat absensi")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat riwayat absensi: {}", err))),
    }
}

/// Ambil rincian lengkap satu catatan absensi beserta foto on-demand untuk modal
#[tauri::command]
pub async fn get_attendance_detail(
    id: u64,
) -> Result<ApiResponse<AttendanceDetail>, String> {
    match db::get_attendance_detail(id) {
        Ok(Some(detail)) => Ok(ApiResponse::success(detail, "Berhasil memuat detail absensi")),
        Ok(None) => Ok(ApiResponse::error("Data absensi tidak ditemukan")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat detail absensi: {}", err))),
    }
}

/// Ambil daftar seluruh pegawai terdaftar di tabel employee
#[tauri::command]
pub async fn get_employee_list() -> Result<ApiResponse<Vec<Employee>>, String> {
    match db::get_employee_list() {
        Ok(employees) => Ok(ApiResponse::success(employees, "Berhasil memuat data pegawai")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat data pegawai: {}", err))),
    }
}

/// Tambah data pegawai baru
#[tauri::command]
pub async fn create_employee(payload: Employee) -> Result<ApiResponse<Employee>, String> {
    match db::create_employee(payload) {
        Ok(emp) => Ok(ApiResponse::success(emp, "Berhasil menambahkan pegawai baru")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal menambahkan pegawai: {}", err))),
    }
}

/// Perbarui data pegawai
#[tauri::command]
pub async fn update_employee(payload: Employee) -> Result<ApiResponse<Employee>, String> {
    match db::update_employee(payload) {
        Ok(emp) => Ok(ApiResponse::success(emp, "Berhasil memperbarui data pegawai")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memperbarui pegawai: {}", err))),
    }
}

/// Hapus pegawai dari database
#[tauri::command]
pub async fn delete_employee(id: u64) -> Result<ApiResponse<()>, String> {
    match db::delete_employee(id) {
        Ok(_) => Ok(ApiResponse::success((), "Berhasil menghapus pegawai")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal menghapus pegawai: {}", err))),
    }
}

/// Hapus catatan absensi dari database
#[tauri::command]
pub async fn delete_attendance(id: u64) -> Result<ApiResponse<()>, String> {
    match db::delete_attendance(id) {
        Ok(_) => Ok(ApiResponse::success((), "Berhasil menghapus catatan absensi")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal menghapus catatan absensi: {}", err))),
    }
}

/// Export data riwayat absensi menjadi format string CSV
#[tauri::command]
pub async fn export_attendance_csv(date: Option<String>) -> Result<ApiResponse<String>, String> {
    match db::generate_attendance_csv(date.as_deref()) {
        Ok(csv_data) => Ok(ApiResponse::success(csv_data, "Data absensi berhasil diexport")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal mengekspor CSV: {}", err))),
    }
}

/// Merekam absensi pegawai via kamera
#[tauri::command]
pub async fn record_attendance(
    payload: crate::models::RecordAttendanceRequest,
) -> Result<ApiResponse<AttendanceDetail>, String> {
    match db::record_attendance(&payload) {
        Ok(detail) => Ok(ApiResponse::success(detail, "Absensi berhasil dicatat.")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal mencatat absensi: {}", err))),
    }
}

/// Ambil daftar seluruh user terdaftar di tabel users
#[tauri::command]
pub async fn get_user_list() -> Result<ApiResponse<Vec<User>>, String> {
    match db::get_user_list() {
        Ok(users) => Ok(ApiResponse::success(users, "Berhasil memuat data user")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memuat data user: {}", err))),
    }
}

/// Tambah data user baru
#[tauri::command]
pub async fn create_user(payload: User) -> Result<ApiResponse<User>, String> {
    match db::create_user(payload) {
        Ok(u) => Ok(ApiResponse::success(u, "Berhasil menambahkan user baru")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal menambahkan user: {}", err))),
    }
}

/// Update data user
#[tauri::command]
pub async fn update_user(payload: User) -> Result<ApiResponse<User>, String> {
    match db::update_user(payload) {
        Ok(u) => Ok(ApiResponse::success(u, "Berhasil memperbarui data user")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal memperbarui user: {}", err))),
    }
}

/// Hapus user
#[tauri::command]
pub async fn delete_user(id: u64) -> Result<ApiResponse<()>, String> {
    match db::delete_user(id) {
        Ok(_) => Ok(ApiResponse::success((), "Berhasil menghapus user")),
        Err(err) => Ok(ApiResponse::error(format!("Gagal menghapus user: {}", err))),
    }
}
