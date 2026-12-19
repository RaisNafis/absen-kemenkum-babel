/**
 * Application Entry Point
 * Mengelola inisialisasi tema, sesi terotentikasi, proteksi rute, dan controller aplikasi.
 */

import './modules/toast.js';
import { themeManager } from './theme.js';
import { authController } from './auth.js';
import { sessionManager } from './session.js';
import { ApiService } from './api.js';
import { applyAppVersion } from './config.js';
import { updaterService } from './services/updater-service.js';

let dashboardInstance = null;

/**
 * Pembaruan judul window / tab halaman sesuai navigasi rute aktif
 * @param {string} tabName
 */
export function updatePageTitle(tabName) {
  const titles = {
    'login': 'Masuk | Absen Kemenkum Babel',
    'dashboard': 'Dashboard | Absen Kemenkum Babel',
    'employee-absen': 'Presensi Magang | Absen Kemenkum Babel',
    'employee-riwayat': 'Riwayat Absensi Saya | Absen Kemenkum Babel',
    'riwayat': 'Riwayat Absensi | Absen Kemenkum Babel',
    'pegawai': 'Data Pegawai | Absen Kemenkum Babel',
    'users': 'Data Administrator | Absen Kemenkum Babel',
    'management-hari': 'Management Hari | Absen Kemenkum Babel',
    'face-detector': 'Face Detector | Absen Kemenkum Babel',
    'settings': 'Settings | Absen Kemenkum Babel'
  };
  document.title = titles[tabName] || 'Absen Kemenkum Babel';
}

/**
 * Lazy loader untuk DashboardController (Code Splitting)
 * dashboard.js hanya diunduh dan diparse saat pengguna memiliki sesi aktif atau setelah login berhasil,
 * membebaskan halaman login dari beban parsing skrip dashboard sebesar ~140 KB.
 * @returns {Promise<typeof import('./dashboard.js').dashboardController>}
 */
export async function getDashboardController() {
  if (!dashboardInstance) {
    const mod = await import('./dashboard.js');
    dashboardInstance = mod.dashboardController;
    window.dashboardController = dashboardInstance;
  }
  return dashboardInstance;
}

/**
 * Inisialisasi Router Terproteksi (Protected Route Guard)
 */
async function initRouter() {
  try {
    // 1. Jika berjalan di desktop Tauri: sinkronisasi status autentikasi backend Rust
    // Backend Rust selalu mulai fresh (current_session: None) saat aplikasi dibuka baru
    if (ApiService.isTauriAvailable()) {
      try {
        const authCheck = await ApiService.invoke('is_authenticated');
        if (!authCheck || authCheck.success === false || authCheck.data !== true) {
          sessionManager.clearSession();
        }
      } catch (_) {
        sessionManager.clearSession();
      }
    }

    const session = sessionManager.getSession();
    const currentHash = window.location.hash || '';

    if (session && session.user) {
      // Pengguna memiliki sesi aktif dan valid
      const user = session.user;
      const isEmployee = user.role === 'employee';

      // Tentukan tab tujuan berdasarkan URL hash atau tab terakhir tersimpan
      let targetTab = session.activeTab;
      if (currentHash && currentHash !== '#/login') {
        targetTab = sessionManager.getTabFromHash(currentHash, user.role);
      } else {
        targetTab = isEmployee ? 'employee-absen' : 'dashboard';
      }

      // Pastikan peran pengguna sesuai dengan tab awal
      if (isEmployee && (targetTab !== 'employee-absen' && targetTab !== 'employee-riwayat')) {
        targetTab = 'employee-absen';
      } else if (!isEmployee && (targetTab === 'employee-absen' || targetTab === 'employee-riwayat')) {
        targetTab = 'dashboard';
      }

      // Pastikan hash di URL sinkron dengan tab aktif
      const targetHash = sessionManager.getHashForTab(targetTab);
      if (window.location.hash !== targetHash) {
        history.replaceState(null, '', targetHash);
      }

      updatePageTitle(targetTab);
      authController.hideAuthView();
      const dash = await getDashboardController();
      await dash.init(user, targetTab);
    } else {
      // Pengguna BELUM login (atau sesi kedaluwarsa)
      // Selalu arahkan ke form login #/login
      if (currentHash !== '#/login') {
        history.replaceState(null, '', '#/login');
      }
      updatePageTitle('login');

      // Sembunyikan dashboard jika ada dan tampilkan form login
      const dashEl = document.getElementById('admin-dashboard');
      if (dashEl) {
        dashEl.style.setProperty('display', 'none', 'important');
        dashEl.classList.add('hidden-view');
      }
      if (window.dashboardController) {
        window.dashboardController.hideDashboardView();
      }
      authController.init();
      authController.showAuthView();
    }
  } catch (err) {
    console.error('[Router] Inisialisasi router gagal, fallback aman ke login:', err);
    sessionManager.clearSession();
    if (window.location.hash !== '#/login') {
      history.replaceState(null, '', '#/login');
    }
    updatePageTitle('login');
    const dashEl = document.getElementById('admin-dashboard');
    if (dashEl) {
      dashEl.style.setProperty('display', 'none', 'important');
      dashEl.classList.add('hidden-view');
    }
    if (window.dashboardController) {
      window.dashboardController.hideDashboardView();
    }
    authController.init();
    authController.showAuthView();
  }

  // Listener untuk navigasi URL Hash (Back, Forward, atau klik langsung)
  window.addEventListener('hashchange', () => {
    handleHashNavigation();
  });
}

/**
 * Handler navigasi perubahan URL hash
 */
async function handleHashNavigation() {
  const session = sessionManager.getSession();
  const currentHash = window.location.hash || '';

  if (!session || !session.user) {
    // Jika tidak ada sesi aktif, paksa ke #/login
    if (currentHash !== '#/login') {
      history.replaceState(null, '', '#/login');
    }
    updatePageTitle('login');
    const dashEl = document.getElementById('admin-dashboard');
    if (dashEl) {
      dashEl.style.setProperty('display', 'none', 'important');
      dashEl.classList.add('hidden-view');
    }
    if (window.dashboardController) {
      window.dashboardController.hideDashboardView();
    }
    authController.init();
    authController.showAuthView();
    return;
  }

  const dash = await getDashboardController();

  // Jika sudah login tetapi mencoba akses #/login, arahkan kembali ke rute berandanya
  if (currentHash === '#/login') {
    const homeTab = session.user.role === 'employee' ? 'employee-absen' : 'dashboard';
    const homeHash = sessionManager.getHashForTab(homeTab);
    history.replaceState(null, '', homeHash);
    updatePageTitle(homeTab);
    dash.switchTab(homeTab, false);
    return;
  }

  // Dapatkan tab dari hash dan pastikan tampilan tab serta posisi sidebar notch selalu tersinkronkan
  const targetTab = sessionManager.getTabFromHash(currentHash, session.user.role);
  updatePageTitle(targetTab);
  dash.switchTab(targetTab, false);
}

function bootstrap() {
  // Expose controller secara global agar dapat diakses oleh komponen logout dan handler navigasi
  window.authController = authController;
  window.sessionManager = sessionManager;
  window.getDashboardController = getDashboardController;

  // 1. Inisialisasi Manajemen Tema (Light / Dark)
  themeManager.init();

  // Terapkan versi global ke antarmuka aplikasi
  applyAppVersion();

  // Inisialisasi Service Auto Updater & sinkronkan visibilitas tombol update dengan database
  updaterService.init();

  // 2. SELALU inisialisasi Auth Controller dari awal agar DOM form & listener tombol Masuk siap
  authController.init();

  // 3. Inisialisasi Protected Route & Session Guard
  initRouter();

  // 4. Tampilkan jendela Tauri setelah antarmuka ter-render sempurna (menghilangkan white flash saat startup)
  revealWindow();
}

/**
 * Tampilkan window aplikasi Tauri saat frontend sudah siap
 */
function revealWindow() {
  requestAnimationFrame(() => {
    try {
      const invokeFn = window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.core?.invoke || window.__TAURI__?.invoke;
      if (typeof invokeFn === 'function') {
        invokeFn('show_main_window').catch(() => {});
      } else if (window.__TAURI__?.window?.getCurrentWindow) {
        window.__TAURI__.window.getCurrentWindow().show();
      }
    } catch (_) {}
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
