//! Commands module exports

pub mod admin;
pub mod auth;
pub mod face;
pub mod updater;

pub use admin::*;
pub use auth::*;
pub use face::*;
pub use updater::*;

/// RAII timer to track command execution duration and log warning if > 20ms
pub struct CommandTimer<'a> {
    name: &'a str,
    start: std::time::Instant,
}

impl<'a> CommandTimer<'a> {
    pub fn new(name: &'a str) -> Self {
        Self {
            name,
            start: std::time::Instant::now(),
        }
    }
}

impl<'a> Drop for CommandTimer<'a> {
    fn drop(&mut self) {
        let elapsed = self.start.elapsed();
        let threshold_ms: u128 = match self.name {
            "login" | "create_user" | "create_employee" | "update_user" | "update_employee"
            | "check_update" | "download_and_install_update" | "backup_database" | "optimize_database" => 500,
            "get_admin_dashboard" | "get_employee_dashboard" | "get_attendance_page" | "get_my_attendance" => 250,
            _ => 50,
        };
        if elapsed.as_millis() > threshold_ms {
            crate::db::log_warn(
                "slow_command",
                &format!("Command '{}' took {}ms (>{}ms threshold)", self.name, elapsed.as_millis(), threshold_ms),
            );
        }
    }
}
