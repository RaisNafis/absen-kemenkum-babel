/**
 * Global Application Configuration & Versioning
 * Single source of truth untuk informasi nama dan versi aplikasi.
 * Ubah nilai APP_VERSION di sini atau di window.APP_VERSION untuk memperbarui versi di seluruh antarmuka.
 */

import { updaterService } from './services/updater-service.js';

// 1. Variabel Global Tunggal Versi Aplikasi (Ubah di sini)
export const APP_VERSION = (typeof window !== 'undefined' && window.APP_VERSION) 
  ? window.APP_VERSION 
  : '1.1.10';

export const APP_NAME = (typeof window !== 'undefined' && window.APP_NAME) 
  ? window.APP_NAME 
  : 'Absen Kemenkum Babel';

export const APP_CONFIG = {
  NAME: APP_NAME,
  VERSION: APP_VERSION,
  get LOGIN_VERSION_TEXT() {
    return `${this.NAME} V.${this.VERSION}`;
  },
  get SIDEBAR_VERSION_TEXT() {
    return `${this.NAME} V.${this.VERSION}`;
  },
  get UPDATE_LINK_TEXT() {
    return `Update Version ${this.VERSION}`;
  }
};

// Pastikan selalu terdaftar di window global
if (typeof window !== 'undefined') {
  window.APP_VERSION = APP_VERSION;
  window.APP_NAME = APP_NAME;
  window.APP_CONFIG = APP_CONFIG;
}

/**
 * Menerapkan nilai variabel global versi ke seluruh elemen antarmuka DOM:
 * - Teks versi login di ujung kanan bawah (#login-app-version)
 * - Teks versi sidebar di atas border profil (.sidebar-version)
 * - Text link update bergaris bawah di bawah versi (#link-sidebar-update)
 * - Atribut title tooltip pada elemen versi
 */
export function applyAppVersion() {
  if (typeof document === 'undefined') return;

  const version = (typeof window !== 'undefined' && window.APP_VERSION) ? window.APP_VERSION : APP_VERSION;
  const name = (typeof window !== 'undefined' && window.APP_NAME) ? window.APP_NAME : APP_NAME;

  // 1. Sinkronkan teks versi pada form Login (kanan bawah)
  const loginVersionEl = document.getElementById('login-app-version');
  if (loginVersionEl) {
    const textSpan = loginVersionEl.querySelector('span');
    if (textSpan) {
      textSpan.textContent = `${name} V.${version}`;
    }
    loginVersionEl.setAttribute('title', `Versi Aplikasi: V.${version}`);
  }

  // 2. Sinkronkan teks versi pada Sidebar (di atas profil)
  const sidebarVersionEl = document.querySelector('.sidebar-version');
  if (sidebarVersionEl) {
    const textSpan = document.getElementById('sidebar-version-text') || sidebarVersionEl.querySelector('.version-text');
    if (textSpan) {
      textSpan.textContent = `${name} V.${version}`;
    }
    sidebarVersionEl.setAttribute('title', `${name} V.${version}`);
  }

  // 3. Sinkronkan seluruh elemen beranotasi [data-app-version]
  document.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = `V.${version}`;
  });

  // 4. Sinkronkan badge versi di Tab Settings
  const settingsBadge = document.getElementById('settings-current-version-badge');
  if (settingsBadge) {
    settingsBadge.textContent = `V.${version}`;
  }
}

// Jalankan auto-apply saat DOM siap
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyAppVersion);
  } else {
    applyAppVersion();
  }
}

/**
 * Pengecekan update terpusat untuk tombol/tautan update di sidebar maupun form login
 * Menghubungkan langsung ke UpdaterService (SweetAlert konfirmasi -> background download -> auto reopen)
 * @param {HTMLElement|null} [btnElement]
 */
export async function triggerCheckUpdate(btnElement = null) {
  return updaterService.handleUpdateClick();
}
