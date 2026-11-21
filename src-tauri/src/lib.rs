//! Aplikasi Absen / Sedulang Babel Library Entry Point

pub mod commands;
pub mod db;
pub mod models;

use commands::{
    create_employee, create_user, delete_attendance, delete_employee, delete_user, export_attendance_csv,
    get_attendance_detail, get_attendance_records, get_dashboard_summary, get_employee_list, get_user_list, greet, login,
    record_attendance, register, update_employee, update_user,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            login,
            register,
            get_dashboard_summary,
            get_attendance_records,
            get_attendance_detail,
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
            delete_user
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
