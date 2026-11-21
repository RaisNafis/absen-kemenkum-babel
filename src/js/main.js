/**
 * Application Entry Point
 * Mengelola inisialisasi tema, sesi terotentikasi, proteksi rute, dan controller aplikasi.
 */

import { themeManager } from './theme.js';
import { authController } from './auth.js';
import { dashboardController } from './dashboard.js';
import { sessionManager } from './session.js';

// Expose globally agar dapat diakses oleh modul modal atau handler
window.dashboardController = dashboardController;

/**
 * Inisialisasi Router Terproteksi (Protected Route Guard)
 */
function initRouter() {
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

    // Pastikan hash di URL sinkron dengan tab aktif
    const targetHash = sessionManager.getHashForTab(targetTab);
    if (window.location.hash !== targetHash) {
      history.replaceState(null, '', targetHash);
    }

    // Tampilkan dashboard dan muat data
    authController.hideAuthView();
    dashboardController.init(user, targetTab);
  } else {
    // Pengguna BELUM login (atau sesi kedaluwarsa)
    // Jika mencoba membuka halaman terproteksi, redirect ke #/login
    if (currentHash && currentHash !== '#/login') {
      history.replaceState(null, '', '#/login');
    }

    // Sembunyikan dashboard dan tampilkan form login
    dashboardController.hideDashboardView();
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
function handleHashNavigation() {
  const session = sessionManager.getSession();
  const currentHash = window.location.hash || '';

  if (!session || !session.user) {
    // Jika tidak ada sesi aktif, paksa ke #/login
    if (currentHash !== '#/login') {
      history.replaceState(null, '', '#/login');
    }
    dashboardController.hideDashboardView();
    authController.init();
    authController.showAuthView();
    return;
  }

  // Jika sudah login tetapi mencoba akses #/login, arahkan kembali ke rute berandanya
  if (currentHash === '#/login') {
    const homeTab = session.user.role === 'employee' ? 'employee-absen' : 'dashboard';
    const homeHash = sessionManager.getHashForTab(homeTab);
    history.replaceState(null, '', homeHash);
    dashboardController.switchTab(homeTab, false);
    return;
  }

  // Dapatkan tab dari hash dan pastikan tampilan tab serta posisi sidebar notch selalu tersinkronkan
  const targetTab = sessionManager.getTabFromHash(currentHash, session.user.role);
  dashboardController.switchTab(targetTab, false);
}

function bootstrap() {
  // Expose controller secara global agar dapat diakses oleh komponen logout dan handler navigasi
  window.authController = authController;
  window.dashboardController = dashboardController;
  window.sessionManager = sessionManager;

  // 1. Inisialisasi Manajemen Tema (Light / Dark)
  themeManager.init();

  // 2. SELALU inisialisasi Auth Controller dari awal agar DOM form & listener tombol Masuk siap
  authController.init();

  // 3. Inisialisasi Protected Route & Session Guard
  initRouter();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
