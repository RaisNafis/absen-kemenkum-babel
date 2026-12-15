// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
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

    aplikasi_absen_lib::run()
}
