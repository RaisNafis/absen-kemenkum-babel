//! Aplikasi Absen / Sedulang Babel Library Entry Point

pub mod commands;
pub mod db;
pub mod models;

use tauri::Manager;
use commands::{
    backup_database, check_update, cleanup_attendance_photos, create_employee, create_user, delete_attendance, delete_employee, delete_saved_account, delete_user, download_and_install_update, export_attendance_csv,
    get_admin_dashboard, get_attendance_detail, get_attendance_page, get_attendance_photo, get_attendance_records,
    get_dashboard_summary, get_employee_dashboard, get_employee_list, get_holidays, get_my_attendance, get_saved_accounts, get_update_settings, get_user_list,
    is_authenticated, login, logout, optimize_database, record_attendance, save_saved_account, save_update_settings, show_main_window, start_updater_background_worker, update_employee, update_user, upsert_holiday, delete_holiday,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    {
        // Nonaktifkan popup 'Saved info' / browser autofill bawaan WebView2 (Chromium)
        unsafe {
            std::env::set_var(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--disable-features=AutofillServerCommunication,PasswordManager,PasswordManagerOnboarding,Autofill --disable-save-password-bubble",
            );
        }
    }

    tauri::Builder::default()
        .setup(|app| {
            // Gunakan app_data_dir() yang aman dan writable pada aplikasi terinstal
            if let Ok(app_data_dir) = app.path().app_data_dir() {
                let db_dir = app_data_dir.join("database");
                let _ = std::fs::create_dir_all(&db_dir);
                let target_db = db_dir.join("absensi.db");

                // Jika target_db belum ada atau berukuran 0 bytes, salin dari kandidat database bawaan
                let needs_copy = !target_db.exists()
                    || std::fs::metadata(&target_db).map(|m| m.len() == 0).unwrap_or(true);

                if needs_copy {
                    let mut local_candidates = Vec::new();
                    if let Ok(exe_path) = std::env::current_exe() {
                        if let Some(exe_dir) = exe_path.parent() {
                            local_candidates.push(exe_dir.join("database").join("absensi.db"));
                            local_candidates.push(exe_dir.join("absensi.db"));
                        }
                    }
                    if let Ok(res_dir) = app.path().resource_dir() {
                        local_candidates.push(res_dir.join("database").join("absensi.db"));
                        local_candidates.push(res_dir.join("absensi.db"));
                    }
                    local_candidates.push(std::path::PathBuf::from("database/absensi.db"));
                    local_candidates.push(std::path::PathBuf::from("../database/absensi.db"));

                    for cand in &local_candidates {
                        if cand.exists() {
                            if let Ok(meta) = std::fs::metadata(cand) {
                                if meta.len() > 0 {
                                    let _ = std::fs::copy(cand, &target_db);
                                    break;
                                }
                            }
                        }
                    }
                }

                db::set_db_path(target_db);
            }

            // Jalankan migrasi dan seed database satu kali saat startup aplikasi
            if let Err(err) = db::init_database() {
                db::log_error("startup", &format!("Gagal inisialisasi database: {}", err));
            }
            app.manage(db::get_pool().clone());
            app.manage(crate::models::AppState::default());

            // Pastikan jendela utama selalu tampil dan fokus di desktop
            if let Some(main_window) = app.get_webview_window("main") {
                let _ = main_window.show();
                let _ = main_window.set_focus();
            }

            // Jalankan background worker auto-update (senyap tanpa visual counter)
            start_updater_background_worker(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_main_window,
            is_authenticated,
            login,
            logout,
            get_saved_accounts,
            delete_saved_account,
            save_saved_account,
            get_admin_dashboard,
            get_attendance_page,
            get_employee_dashboard,
            get_dashboard_summary,
            get_attendance_records,
            get_my_attendance,
            get_attendance_detail,
            get_attendance_photo,
            get_employee_list,
            create_employee,
            update_employee,
            delete_employee,
            delete_attendance,
            export_attendance_csv,
            record_attendance,
            get_user_list,
            create_user,
            update_user,
            delete_user,
            optimize_database,
            cleanup_attendance_photos,
            backup_database,
            get_holidays,
            upsert_holiday,
            delete_holiday,
            check_update,
            get_update_settings,
            save_update_settings,
            download_and_install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
