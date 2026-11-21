//! Authentication commands for Tauri IPC with SQLite integration

use crate::db;
use crate::models::{ApiResponse, LoginData, LoginRequest, RegisterRequest};

/// Tauri command for authenticating user (Admin & Pegawai) via SQLite
#[tauri::command]
pub async fn login(request: LoginRequest) -> Result<ApiResponse<LoginData>, String> {
    let username = request.username.trim();
    let password = request.password.trim();

    if username.is_empty() || password.is_empty() {
        return Ok(ApiResponse::error(
            "Username dan kata sandi tidak boleh kosong.",
        ));
    }

    // Query SQLite database
    match db::authenticate_user(username, password) {
        Ok(Some(user_profile)) => {
            let session = LoginData {
                user: user_profile,
                session_id: format!("sess_{}", uuid_simple()),
            };

            Ok(ApiResponse::success(
                session,
                "Autentikasi berhasil diverifikasi.",
            ))
        }
        Ok(None) => {
            // User not found or incorrect password -> sertakan password hint jika username terdaftar
            let hint = db::get_password_hint(username);
            Ok(ApiResponse::error_with_hint(
                "Username atau kata sandi salah. Silakan periksa kembali.",
                hint,
            ))
        }
        Err(err) => {
            eprintln!("[Auth] Database error: {}", err);
            Ok(ApiResponse::error(format!(
                "Terjadi kendala pada database: {}",
                err
            )))
        }
    }
}

/// Tauri command for registering new user / pegawai
#[tauri::command]
pub async fn register(request: RegisterRequest) -> Result<ApiResponse<String>, String> {
    let name = request.name.trim();
    let password = request.password.trim();

    if name.is_empty() || password.is_empty() {
        return Ok(ApiResponse::error("Nama dan kata sandi wajib diisi."));
    }

    if password.len() < 8 {
        return Ok(ApiResponse::error("Kata sandi minimal 8 karakter."));
    }

    let username = request.username.unwrap_or_else(|| {
        name.to_lowercase().replace(' ', ".")
    });

    let password_hash = db::hash_password(password);

    // Insert to SQLite employee table
    if let Ok(conn) = db::get_connection() {
        let result = conn.execute(
            "INSERT INTO employee (username, password, name, gender, birth_of_date, phone, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active')",
            rusqlite::params![
                username,
                password_hash,
                name,
                request.gender.unwrap_or_else(|| "L".to_string()),
                request.birth_of_date.unwrap_or_default(),
                request.phone.unwrap_or_default(),
            ],
        );

        match result {
            Ok(_) => Ok(ApiResponse::success(
                name.to_string(),
                "Pendaftaran pegawai berhasil disimpan ke database.",
            )),
            Err(e) => Ok(ApiResponse::error(format!("Gagal mendaftar: {}", e))),
        }
    } else {
        Ok(ApiResponse::error("Gagal terhubung ke database."))
    }
}

/// Simple session id generator
fn uuid_simple() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    format!("{:x}", now)
}

/// Simple health check command
#[tauri::command]
pub fn greet(name: &str) -> String {
    format!("Absensi Magang Kanwil hukum Babel, {}!", name)
}
