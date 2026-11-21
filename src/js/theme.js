/**
 * Theme Manager Module
 * Mengelola preferensi tema Terang (Light) dan Gelap (Dark) dengan persistensi localStorage.
 */

const THEME_STORAGE_KEY = 'sedulang_portal_theme';

export class ThemeManager {
  constructor() {
    this.storageKey = THEME_STORAGE_KEY;
    this._listenerAttached = false;
  }

  /**
   * Inisialisasi tema saat aplikasi dimuat
   */
  init() {
    const savedTheme = localStorage.getItem(this.storageKey);
    
    if (savedTheme === 'light') {
      this.applyTheme('light');
    } else {
      // Default: Dark mode enterprise
      this.applyTheme('dark');
      if (!savedTheme) {
        localStorage.setItem(this.storageKey, 'dark');
      }
    }

    // Pasang listener sekali dengan event delegation agar selalu bekerja untuk semua tombol ganti tema
    if (!this._listenerAttached) {
      document.addEventListener('click', (e) => {
        const btn = e.target.closest('#theme-toggle, #dash-theme-toggle');
        if (btn) {
          e.preventDefault();
          e.stopPropagation();
          this.toggle();
        }
      });
      this._listenerAttached = true;
    }
  }

  /**
   * Beralih antara tema gelap dan terang
   */
  toggle() {
    const nextTheme = this.isDark() ? 'light' : 'dark';
    this.applyTheme(nextTheme);
    localStorage.setItem(this.storageKey, nextTheme);
  }

  /**
   * Terapkan tema ke elemen root <html>
   * @param {'light'|'dark'} theme 
   */
  applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.add('light');
      document.documentElement.classList.remove('dark');
    }
    window.dispatchEvent(new CustomEvent('themechanged', { detail: { theme } }));
  }

  /**
   * Cek apakah tema saat ini adalah Dark Mode
   * @returns {boolean}
   */
  isDark() {
    return document.documentElement.classList.contains('dark');
  }
}

export const themeManager = new ThemeManager();
