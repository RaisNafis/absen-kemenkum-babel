//! Modul Auto-Updater & Settings untuk Tauri 2
//! Mengelola pengecekan pembaruan langsung ke Supabase (tabel app_versions), pengunduhan di latar belakang, dan auto-relaunch installer

use std::path::PathBuf;
use tauri::{AppHandle, Emitter};
use crate::models::{ApiResponse, AppUpdateSettings, SaveSettingsRequest, UpdateInfo};
use crate::db;

/// Versi aplikasi saat ini dari Cargo.toml
pub const CURRENT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Model entitas tabel `app_versions` di Supabase
#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct SupabaseAppVersion {
    pub id: Option<i64>,
    pub version: String,
    pub description: Option<String>,
    pub date: Option<String>,
    pub url: Option<String>,
}

/// Fungsi perbandingan versi semantic versioning (v1 > v2 -> Greater, v1 < v2 -> Less, v1 == v2 -> Equal)
pub fn compare_versions(v1: &str, v2: &str) -> std::cmp::Ordering {
    let clean_v1 = v1.trim_start_matches(|c: char| !c.is_numeric());
    let clean_v2 = v2.trim_start_matches(|c: char| !c.is_numeric());

    let parts1: Vec<u64> = clean_v1.split('.').filter_map(|s| s.parse().ok()).collect();
    let parts2: Vec<u64> = clean_v2.split('.').filter_map(|s| s.parse().ok()).collect();

    let max_len = parts1.len().max(parts2.len());
    for i in 0..max_len {
        let p1 = parts1.get(i).copied().unwrap_or(0);
        let p2 = parts2.get(i).copied().unwrap_or(0);
        match p1.cmp(&p2) {
            std::cmp::Ordering::Greater => return std::cmp::Ordering::Greater,
            std::cmp::Ordering::Less => return std::cmp::Ordering::Less,
            std::cmp::Ordering::Equal => continue,
        }
    }
    std::cmp::Ordering::Equal
}

/// Helper internal untuk mengecek update langsung dari tabel Supabase `app_versions`
pub async fn check_update_internal() -> Result<UpdateInfo, String> {
    let settings = db::get_all_app_settings().map_err(|e| e.to_string())?;

    let default_sb_url = "https://ezfhxwlbsptwkcjvhpgj.supabase.co".to_string();
    let default_sb_key = option_env!("SUPABASE_SECRET_KEY")
        .map(|s| s.to_string())
        .or_else(|| std::env::var("SUPABASE_SECRET_KEY").ok())
        .unwrap_or_default();

    let supabase_url = settings.get("supabase_url").unwrap_or(&default_sb_url);
    let supabase_key = settings.get("supabase_secret_key").unwrap_or(&default_sb_key);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Gagal inisialisasi HTTP client: {}", e))?;

    let now_str = chrono_or_simple_now();
    let _ = db::set_app_setting("last_update_check", &now_str);

    // Request langsung ke Supabase PostgREST endpoint untuk tabel `app_versions`
    let rest_url = format!("{}/rest/v1/app_versions?select=*&order=id.desc", supabase_url.trim_end_matches('/'));

    let res = client.get(&rest_url)
        .header("apikey", supabase_key.as_str())
        .header("Authorization", format!("Bearer {}", supabase_key))
        .header("Accept", "application/json")
        .header("User-Agent", "AbsenKemenkumBabel/1.0")
        .send()
        .await;

    match res {
        Ok(resp) => {
            if !resp.status().is_success() {
                return Err(format!("Supabase merespons dengan status: {}", resp.status()));
            }

            let updates: Vec<SupabaseAppVersion> = resp.json().await
                .map_err(|e| format!("Gagal membaca data app_versions: {}", e))?;

            // Filter update yang versinya lebih baru dari CURRENT_APP_VERSION
            let mut newer_updates: Vec<SupabaseAppVersion> = updates.into_iter()
                .filter(|u| compare_versions(&u.version, CURRENT_APP_VERSION) == std::cmp::Ordering::Greater)
                .collect();

            if newer_updates.is_empty() {
                let info = UpdateInfo {
                    update_available: false,
                    current_version: CURRENT_APP_VERSION.to_string(),
                    latest_version: CURRENT_APP_VERSION.to_string(),
                    download_url: "".to_string(),
                    release_notes: None,
                    last_checked: Some(now_str),
                };

                let _ = db::set_app_setting("cached_update_available", "false");
                let _ = db::set_app_setting("cached_latest_version", CURRENT_APP_VERSION);
                let _ = db::set_app_setting("cached_download_url", "");

                return Ok(info);
            }

            // Urutkan versi secara descending sehingga index 0 adalah versi terbaru
            newer_updates.sort_by(|a, b| compare_versions(&b.version, &a.version));
            let latest = newer_updates.remove(0);

            let raw_download_url = latest.url.unwrap_or_default();
            let mut final_download_url = raw_download_url.clone();

            // Jika URL adalah storage path relatif, buat signed URL via Supabase Storage
            if !final_download_url.is_empty() && !final_download_url.starts_with("http://") && !final_download_url.starts_with("https://") {
                let object_path = final_download_url.trim_start_matches('/');
                let bucket = "application";
                let clean_path = if object_path.starts_with("application/") {
                    object_path.strip_prefix("application/").unwrap_or(object_path)
                } else {
                    object_path
                };

                let sign_endpoint = format!("{}/storage/v1/object/sign/{}/{}", supabase_url.trim_end_matches('/'), bucket, clean_path);
                if let Ok(sign_res) = client.post(&sign_endpoint)
                    .header("apikey", supabase_key.as_str())
                    .header("Authorization", format!("Bearer {}", supabase_key))
                    .header("User-Agent", "AbsenKemenkumBabel/1.0")
                    .json(&serde_json::json!({ "expiresIn": 86400 * 365 }))
                    .send()
                    .await 
                {
                    if sign_res.status().is_success() {
                        if let Ok(sign_json) = sign_res.json::<serde_json::Value>().await {
                            if let Some(signed_url) = sign_json.get("signedURL").and_then(|v| v.as_str()) {
                                final_download_url = format!("{}{}", supabase_url.trim_end_matches('/'), signed_url);
                            }
                        }
                    }
                }
            }

            let info = UpdateInfo {
                update_available: true,
                current_version: CURRENT_APP_VERSION.to_string(),
                latest_version: latest.version.clone(),
                download_url: final_download_url.clone(),
                release_notes: latest.description,
                last_checked: Some(now_str),
            };

            // Simpan status cache di database SQLite
            let _ = db::set_app_setting("cached_update_available", "true");
            let _ = db::set_app_setting("cached_latest_version", &latest.version);
            let _ = db::set_app_setting("cached_download_url", &final_download_url);

            Ok(info)
        }
        Err(err) => {
            Err(format!("Tidak dapat terhubung ke Supabase: {}", err))
        }
    }
}

fn chrono_or_simple_now() -> String {
    // Dapatkan tanggal/waktu dari database SQLite (selalu sinkron dengan waktu server DB)
    if let Ok(conn) = db::get_connection() {
        if let Ok(now) = conn.query_row("SELECT datetime('now', 'localtime')", [], |r| r.get(0)) {
            return now;
        }
    }
    "".to_string()
}

/// Command IPC: Pengecekan pembaruan (Manual dari tombol Check Update atau otomatis)
#[tauri::command]
pub async fn check_update(
    manual: Option<bool>,
    app_handle: AppHandle,
) -> Result<ApiResponse<UpdateInfo>, String> {
    let _ = manual;
    match check_update_internal().await {
        Ok(info) => {
            let _ = app_handle.emit("update-status-changed", &info);
            Ok(ApiResponse::success(info, "Pengecekan update berhasil."))
        }
        Err(err) => {
            // Jika gagal, baca data cache terakhir dari DB agar UI tidak blank
            let settings = db::get_all_app_settings().unwrap_or_default();
            let is_avail = settings.get("cached_update_available").map(|v| v == "true").unwrap_or(false);
            let latest = settings.get("cached_latest_version").cloned().unwrap_or_else(|| CURRENT_APP_VERSION.to_string());
            let final_avail = is_avail && !latest.is_empty() && latest != CURRENT_APP_VERSION;
            let dl_url = settings.get("cached_download_url").cloned().unwrap_or_default();
            let last_chk = settings.get("last_update_check").cloned();

            let cached_info = UpdateInfo {
                update_available: final_avail,
                current_version: CURRENT_APP_VERSION.to_string(),
                latest_version: latest,
                download_url: dl_url,
                release_notes: None,
                last_checked: last_chk,
            };

            // Jika dipanggil manual, sertakan pesan error koneksi yang ringkas dan ramah pengguna
            if manual.unwrap_or(false) {
                let clean_msg = if err.contains("error sending request") || err.contains("connection refused") || err.contains("connect error") || err.contains("hyper_util") {
                    "Server pembaruan tidak dapat dijangkau.".to_string()
                } else if err.contains("status:") {
                    "Server pembaruan merespons dengan kesalahan.".to_string()
                } else {
                    "Gagal terhubung ke server pembaruan.".to_string()
                };
                Ok(ApiResponse::error(clean_msg))
            } else {
                Ok(ApiResponse::success(cached_info, "Menggunakan status pembaruan tersimpan."))
            }
        }
    }
}

/// Command IPC: Ambil konfigurasi pengaturan pembaruan dan status cache
#[tauri::command]
pub fn get_update_settings() -> Result<ApiResponse<AppUpdateSettings>, String> {
    let map = db::get_all_app_settings().map_err(|e| e.to_string())?;

    let interval_mins: u64 = map.get("update_check_interval_minutes")
        .and_then(|v| v.parse().ok())
        .unwrap_or(60);

    let update_server_url = map.get("update_server_url").cloned();

    let supabase_url = map.get("supabase_url")
        .cloned()
        .unwrap_or_else(|| "https://ezfhxwlbsptwkcjvhpgj.supabase.co".to_string());

    let supabase_secret_key = map.get("supabase_secret_key")
        .cloned()
        .unwrap_or_else(|| {
            option_env!("SUPABASE_SECRET_KEY")
                .map(|s| s.to_string())
                .or_else(|| std::env::var("SUPABASE_SECRET_KEY").ok())
                .unwrap_or_default()
        });

    let last_update_check = map.get("last_update_check").cloned();

    let cached_update_available = map.get("cached_update_available").map(|v| v == "true").unwrap_or(false);
    let cached_latest_version = map.get("cached_latest_version").cloned().unwrap_or_else(|| CURRENT_APP_VERSION.to_string());
    let final_available = cached_update_available && !cached_latest_version.is_empty() && cached_latest_version != CURRENT_APP_VERSION;
    let cached_download_url = map.get("cached_download_url").cloned().unwrap_or_default();

    let cached_update_info = Some(UpdateInfo {
        update_available: final_available,
        current_version: CURRENT_APP_VERSION.to_string(),
        latest_version: cached_latest_version,
        download_url: cached_download_url,
        release_notes: None,
        last_checked: last_update_check.clone(),
    });

    Ok(ApiResponse::success(AppUpdateSettings {
        check_interval_minutes: interval_mins,
        update_server_url,
        supabase_url,
        supabase_secret_key,
        last_update_check,
        current_version: CURRENT_APP_VERSION.to_string(),
        cached_update_info,
    }, "Pengaturan pembaruan berhasil diambil."))
}

/// Command IPC: Simpan konfigurasi pengaturan pembaruan
#[tauri::command]
pub fn save_update_settings(req: SaveSettingsRequest) -> Result<ApiResponse<bool>, String> {
    let interval = req.check_interval_minutes.max(1);
    db::set_app_setting("update_check_interval_minutes", &interval.to_string()).map_err(|e| e.to_string())?;

    if let Some(ref s_url) = req.update_server_url {
        if !s_url.trim().is_empty() {
            let _ = db::set_app_setting("update_server_url", s_url.trim());
        }
    }

    if let Some(sb_url) = req.supabase_url {
        if !sb_url.trim().is_empty() {
            db::set_app_setting("supabase_url", sb_url.trim()).map_err(|e| e.to_string())?;
        }
    }
    if let Some(sb_key) = req.supabase_secret_key {
        if !sb_key.trim().is_empty() {
            db::set_app_setting("supabase_secret_key", sb_key.trim()).map_err(|e| e.to_string())?;
        }
    }

    Ok(ApiResponse::success(true, "Pengaturan pembaruan berhasil disimpan."))
}

/// Command IPC: Unduh dan eksekusi installer secara otomatis dengan Auto-Relaunch
#[tauri::command]
pub async fn download_and_install_update(
    download_url: String,
    app_handle: AppHandle,
) -> Result<ApiResponse<bool>, String> {
    if download_url.trim().is_empty() {
        return Ok(ApiResponse::error("URL unduhan pembaruan tidak valid atau kosong."));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Gagal membuat client HTTP download: {}", e))?;

    let mut req_builder = client.get(&download_url);
    if download_url.contains("supabase.co") {
        if let Ok(settings) = db::get_all_app_settings() {
            let default_sb_key = option_env!("SUPABASE_SECRET_KEY")
                .map(|s| s.to_string())
                .or_else(|| std::env::var("SUPABASE_SECRET_KEY").ok())
                .unwrap_or_default();
            let supabase_key = settings.get("supabase_secret_key").unwrap_or(&default_sb_key);
            req_builder = req_builder
                .header("apikey", supabase_key.as_str())
                .header("Authorization", format!("Bearer {}", supabase_key));
        }
    }

    let mut resp = req_builder
        .send()
        .await
        .map_err(|e| format!("Gagal menghubungi link download: {}", e))?;

    if !resp.status().is_success() {
        return Ok(ApiResponse::error(format!("Gagal mengunduh berkas installer (HTTP status {})", resp.status())));
    }

    let total_bytes = resp.content_length().unwrap_or(0);

    // Tentukan ekstensi dan nama berkas installer
    let is_msi = download_url.to_lowercase().contains(".msi");
    let ext = if is_msi { "msi" } else { "exe" };
    let temp_dir = std::env::temp_dir().join("update_absen");
    std::fs::create_dir_all(&temp_dir).map_err(|e| format!("Gagal membuat direktori temp: {}", e))?;

    let installer_filename = format!("Absen_Kemenkum_Babel_update.{}", ext);
    let installer_path = temp_dir.join(&installer_filename);

    let mut file = std::fs::File::create(&installer_path)
        .map_err(|e| format!("Gagal membuat berkas installer di disk: {}", e))?;

    let mut downloaded: u64 = 0;
    let mut last_emit_percent: u32 = 0;

    // Emit event inisial progress unduhan
    let _ = app_handle.emit("update-download-progress", serde_json::json!({
        "downloaded": 0,
        "total": total_bytes,
        "percent": 0,
        "finished": false
    }));

    use std::io::Write;
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Gagal membaca byte unduhan: {}", e))? {
        file.write_all(&chunk).map_err(|e| format!("Gagal menulis data installer ke disk: {}", e))?;
        downloaded += chunk.len() as u64;

        let percent = if total_bytes > 0 {
            (((downloaded as f64) / (total_bytes as f64)) * 100.0).min(100.0) as u32
        } else {
            0
        };

        if percent != last_emit_percent || percent == 100 {
            last_emit_percent = percent;
            let _ = app_handle.emit("update-download-progress", serde_json::json!({
                "downloaded": downloaded,
                "total": total_bytes,
                "percent": percent,
                "finished": false
            }));
        }
    }

    file.flush().map_err(|e| format!("Gagal menyelesaikan penulisan berkas: {}", e))?;

    if downloaded == 0 {
        return Ok(ApiResponse::error("File unduhan kosong."));
    }

    // Emit event unduhan selesai (100%)
    let _ = app_handle.emit("update-download-progress", serde_json::json!({
        "downloaded": downloaded,
        "total": total_bytes,
        "percent": 100,
        "finished": true
    }));

    // Dapatkan path aplikasi saat ini agar script launcher dapat meluncurkannya kembali setelah update
    let current_exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("aplikasi_absen.exe"));
    let current_exe_str = current_exe.to_string_lossy().to_string();
    let installer_path_str = installer_path.to_string_lossy().to_string();

    let script_path = temp_dir.join("update_and_reopen.cmd");

    // Script cmd batch yang menunggu installer selesai terpasang, lalu membuka kembali aplikasi baru
    let script_content = if is_msi {
        format!(
            "@echo off\r\n\
             timeout /t 2 /nobreak >nul\r\n\
             start /wait msiexec /i \"{}\" /passive /norestart\r\n\
             timeout /t 1 /nobreak >nul\r\n\
             start \"\" \"{}\"\r\n\
             del \"%~f0\"\r\n",
            installer_path_str,
            current_exe_str
        )
    } else {
        format!(
            "@echo off\r\n\
             timeout /t 2 /nobreak >nul\r\n\
             start /wait \"\" \"{}\"\r\n\
             timeout /t 1 /nobreak >nul\r\n\
             start \"\" \"{}\"\r\n\
             del \"%~f0\"\r\n",
            installer_path_str,
            current_exe_str
        )
    };

    std::fs::write(&script_path, script_content)
        .map_err(|e| format!("Gagal menulis relauncher script: {}", e))?;

    // Luncurkan relauncher script di latar belakang (detached tanpa jendela command prompt)
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let _ = std::process::Command::new("cmd")
            .args(["/C", &script_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = std::process::Command::new("sh")
            .arg(&script_path)
            .spawn();
    }

    // Beri jeda 500ms lalu tutup aplikasi agar file executable tidak terkunci saat installer berjalan
    let handle_clone = app_handle.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        handle_clone.exit(0);
    });

    Ok(ApiResponse::success(true, "Installer pembaruan berhasil diunduh dan diluncurkan."))
}

/// Jalankan worker latar belakang berkala (60 menit default, tanpa visual counter)
pub fn start_updater_background_worker(app_handle: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // Tunggu 10 detik setelah aplikasi dimulai agar startup utama tidak terganggu
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;

        loop {
            // Ambil interval terbaru dari database SQLite
            let interval_mins = db::get_app_setting("update_check_interval_minutes")
                .ok()
                .flatten()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(60)
                .max(1);

            // Jalankan pengecekan secara senyap di background
            if let Ok(info) = check_update_internal().await {
                let _ = app_handle.emit("update-status-changed", &info);
            }

            // Tidur selama interval_mins menit
            tokio::time::sleep(std::time::Duration::from_secs(interval_mins * 60)).await;
        }
    });
}

/// Command IPC: Buka URL eksternal di browser default sistem (Chrome / default browser)
#[tauri::command]
pub fn open_external_url(url: String) -> Result<ApiResponse<bool>, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Ok(ApiResponse::error("URL tidak valid."));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Gagal membuka browser: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Gagal membuka browser: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Gagal membuka browser: {}", e))?;
    }

    Ok(ApiResponse::success(true, "Browser dibuka."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compare_versions() {
        assert_eq!(compare_versions("1.0.3", "1.0.2"), std::cmp::Ordering::Greater);
        assert_eq!(compare_versions("1.0.2", "1.0.2"), std::cmp::Ordering::Equal);
        assert_eq!(compare_versions("1.0.1", "1.0.2"), std::cmp::Ordering::Less);
        assert_eq!(compare_versions("V.1.0.4", "1.0.3"), std::cmp::Ordering::Greater);
        assert_eq!(compare_versions("1.10.0", "1.9.0"), std::cmp::Ordering::Greater);
        assert_eq!(compare_versions("2.0.0", "1.99.99"), std::cmp::Ordering::Greater);
    }
}
