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
    #[serde(default)]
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
    #[serde(default)]
    pub password: String,
    pub password_hint: Option<String>,
    #[serde(default = "default_active_status")]
    pub status: String,
    #[serde(default)]
    pub created_at: Option<String>,
}

fn default_active_status() -> String {
    "active".to_string()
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
}

/// Ringkasan statistik kartu Dashboard Admin (Bisa difilter tanggal)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AdminDashboardSummary {
    /// Yang tidak Absen (Pergi / Masuk)
    pub tidak_absen_pergi: u64,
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
    /// Foto base64 atau path berkas foto kamera
    pub foto: String,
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

/// Payload request registrasi dari frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterRequest {
    #[serde(alias = "nama")]
    pub name: String,
    #[serde(default)]
    pub username: Option<String>,
    pub password: String,
    #[serde(default)]
    pub password_hint: Option<String>,
    #[serde(default)]
    pub gender: Option<String>,
    #[serde(default)]
    pub birth_of_date: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub nip: Option<String>,
    #[serde(default)]
    pub jabatan: Option<String>,
}
