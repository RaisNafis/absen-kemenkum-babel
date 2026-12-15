//! Authentication commands for Tauri IPC with SQLite integration

use crate::db;
use crate::models::{ApiResponse, AppState, LoginData, LoginRequest, SessionUser};

/// Tauri command for authenticating user (Admin & Pegawai) via SQLite (dijalankan di blocking thread pool)
#[tauri::command]
pub async fn login(
    request: LoginRequest,
    state: tauri::State<'_, AppState>,
) -> Result<ApiResponse<LoginData>, String> {
    let _timer = super::CommandTimer::new("login");
    let username = request.username.trim().to_string();
    let password = request.password.trim().to_string();
    let remember = request.remember.unwrap_or(false);

    if username.is_empty() || password.is_empty() {
        return Ok(ApiResponse::error(
            "Username dan kata sandi tidak boleh kosong.",
        ));
    }

    // Jalankan verifikasi Argon2 + SQLite di thread pool agar tidak memblokir main/IPC thread
    let auth_res = tauri::async_runtime::spawn_blocking(move || {
        let res = db::authenticate_user(&username, &password);
        if let Ok(Some(_)) = &res {
            if remember {
                if let Err(err) = db::save_remember_password(&username, &password) {
                    crate::db::log_warn("remember_password", &format!("Gagal menyimpan akun remember_password: {}", err));
                }
            }
        }
        let hint = if matches!(res, Ok(None)) {
            db::get_password_hint(&username)
        } else {
            None
        };
        (res, hint)
    })
    .await
    .map_err(|e| format!("Gagal memproses login: {}", e))?;

    match auth_res.0 {
        Ok(Some(user_profile)) => {
            let session_id = format!("sess_{}", uuid_simple());
            let session_user = SessionUser {
                id: user_profile.id,
                username: user_profile.username.clone(),
                name: user_profile.nama.clone(),
                role: user_profile.role.clone(),
            };
            state.set_current_session(&session_id, session_user);

            let session = LoginData {
                user: user_profile,
                session_id,
            };

            Ok(ApiResponse::success(
                session,
                "Autentikasi berhasil diverifikasi.",
            ))
        }
        Ok(None) => Ok(ApiResponse::error_with_hint(
            "Username atau kata sandi salah. Silakan periksa kembali.",
            auth_res.1,
        )),
        Err(err) => {
            crate::db::log_error("login", &format!("Database error during authentication: {}", err));
            Ok(ApiResponse::error(crate::db::to_user_friendly_error(&err)))
        }
    }
}

/// Tauri command for logging out and destroying server-side session
#[tauri::command]
pub fn logout(state: tauri::State<'_, AppState>) -> Result<ApiResponse<()>, String> {
    let _timer = super::CommandTimer::new("logout");
    state.clear_session(None);
    Ok(ApiResponse::success((), "Logout berhasil diverifikasi."))
}

/// Tauri command untuk memeriksa apakah ada sesi aktif di backend Rust
#[tauri::command]
pub fn is_authenticated(state: tauri::State<'_, AppState>) -> Result<ApiResponse<bool>, String> {
    let _timer = super::CommandTimer::new("is_authenticated");
    let is_auth = state.get_current_user().is_some();
    Ok(ApiResponse::success(is_auth, "Status autentikasi diverifikasi."))
}

/// Tauri command untuk mengambil daftar akun tersimpan (popover username)
#[tauri::command]
pub fn get_saved_accounts() -> Result<ApiResponse<Vec<crate::models::SavedAccount>>, String> {
    let _timer = super::CommandTimer::new("get_saved_accounts");
    match db::get_remember_passwords() {
        Ok(accounts) => Ok(ApiResponse::success(accounts, "Daftar akun tersimpan")),
        Err(err) => {
            crate::db::log_error("get_saved_accounts", &format!("Error retrieving saved accounts: {}", err));
            Ok(ApiResponse::error(crate::db::to_user_friendly_error(&err)))
        }
    }
}

/// Tauri command untuk menghapus akun tersimpan berdasarkan ID
#[tauri::command]
pub fn delete_saved_account(id: i64) -> Result<ApiResponse<()>, String> {
    let _timer = super::CommandTimer::new("delete_saved_account");
    match db::delete_remember_password(id) {
        Ok(_) => Ok(ApiResponse::success((), "Akun berhasil dihapus dari daftar tersimpan")),
        Err(err) => {
            crate::db::log_error("delete_saved_account", &format!("Error deleting saved account: {}", err));
            Ok(ApiResponse::error(crate::db::to_user_friendly_error(&err)))
        }
    }
}

/// Tauri command untuk menyimpan akun ke daftar tersimpan secara eksplisit
#[tauri::command]
pub fn save_saved_account(username: String, password: String) -> Result<ApiResponse<()>, String> {
    let _timer = super::CommandTimer::new("save_saved_account");
    let u = username.trim();
    let p = password.trim();
    if u.is_empty() || p.is_empty() {
        return Ok(ApiResponse::error("Username dan kata sandi tidak boleh kosong"));
    }
    match db::save_remember_password(u, p) {
        Ok(_) => Ok(ApiResponse::success((), "Akun berhasil disimpan")),
        Err(err) => {
            crate::db::log_error("save_saved_account", &format!("Error saving account: {}", err));
            Ok(ApiResponse::error(crate::db::to_user_friendly_error(&err)))
        }
    }
}

/// Tauri command to show the main window after frontend has mounted (eliminates white flash on startup)
#[tauri::command]
pub fn show_main_window(window: tauri::Window) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())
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
