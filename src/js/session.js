/**
 * Session & Route Management Module
 * Mengelola sesi login berbasis sessionStorage (per-window lifecycle)
 * sehingga ketika aplikasi ditutup dan dibuka kembali, sesi otomatis dibersihkan
 * dan pengguna diarahkan ke halaman login, bukan langsung ke dashboard.
 */

const SESSION_STORAGE_KEY = 'sedulang_portal_session';

/**
 * Deteksi apakah pemuatan halaman saat ini adalah Reload (F5 / Refresh)
 * @returns {boolean}
 */
function isPageReload() {
  try {
    const navEntries = performance.getEntriesByType && performance.getEntriesByType('navigation');
    if (navEntries && navEntries.length > 0) {
      return navEntries[0].type === 'reload';
    }
    if (window.performance && window.performance.navigation) {
      return window.performance.navigation.type === 1; // TYPE_RELOAD
    }
  } catch (e) {}
  return false;
}

export class SessionManager {
  constructor() {
    this.sessionKey = SESSION_STORAGE_KEY;
    this._cachedSession = undefined;
    this.enforceAppClosePolicy();
  }

  /**
   * Pastikan jika aplikasi baru dibuka (bukan reload F5),
   * seluruh sesi sebelumnya dibersihkan sehingga kembali ke halaman login.
   */
  enforceAppClosePolicy() {
    try {
      // Selalu bersihkan residu sesi di localStorage jika ada
      localStorage.removeItem(this.sessionKey);

      // Jika BUKAN reload (misal buka tab baru, reopen aplikasi setelah ditutup) atau jika di rute login
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      if (!isPageReload() || hash === '#/login') {
        sessionStorage.removeItem(this.sessionKey);
        this._cachedSession = null;
        document.documentElement.classList.remove('authenticated-session');
      }
    } catch (e) {
      console.warn('[SessionManager] Gagal menerapkan kebijakan penutupan aplikasi:', e);
    }
  }

  /**
   * Simpan sesi pengguna ke storage (hanya di sessionStorage)
   * @param {any} user Data pengguna (id, username, nama, role, dll)
   * @param {boolean} remember Apakah opsi "Ingat Saya" dicentang
   * @param {string|null} initialTab Tab aktif awal
   */
  saveSession(user, remember = false, initialTab = null, sessionId = null) {
    const isEmployee = user.role === 'employee';
    const defaultTab = isEmployee ? 'employee-absen' : 'dashboard';

    const sessionData = {
      user: {
        id: user.id,
        username: user.username,
        nama: user.nama || user.name || 'Pengguna',
        name: user.nama || user.name || 'Pengguna',
        role: user.role || 'employee',
        gender: user.gender || null,
        phone: user.phone || null,
      },
      session_id: sessionId || user.session_id || null,
      remember: Boolean(remember),
      activeTab: initialTab || defaultTab,
      loginAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), // 24 jam dalam sesi aktif
    };

    this._cachedSession = sessionData;

    try {
      // Simpan HANYA di sessionStorage agar saat aplikasi ditutup sesi otomatis hilang
      sessionStorage.setItem(this.sessionKey, JSON.stringify(sessionData));
      // Pastikan localStorage bersih dari sesi login
      localStorage.removeItem(this.sessionKey);
    } catch (err) {
      console.error('[SessionManager] Gagal menyimpan sesi:', err);
    }

    // Tandai class html agar anti-flicker
    document.documentElement.classList.add('authenticated-session');

    return sessionData;
  }

  /**
   * Ambil data sesi yang tersimpan dan valid (di-cache di memori untuk performa O(1))
   * @returns {{user: any, activeTab: string, remember: boolean, expiresAt: string}|null}
   */
  getSession() {
    if (this._cachedSession !== undefined) {
      return this._cachedSession;
    }

    try {
      const raw = sessionStorage.getItem(this.sessionKey);
      if (!raw) {
        if (localStorage.getItem(this.sessionKey)) {
          localStorage.removeItem(this.sessionKey);
        }
        this._cachedSession = null;
        return null;
      }

      const session = JSON.parse(raw);
      if (!session || !session.user) {
        this.clearSession();
        return null;
      }

      // Validasi masa berlaku sesi
      if (session.expiresAt && new Date(session.expiresAt) < new Date()) {
        console.warn('[SessionManager] Sesi telah kedaluwarsa.');
        this.clearSession();
        return null;
      }

      // Normalisasi username (Username bukan email)
      if (session.user) {
        if (session.user.username && session.user.username.includes('@')) {
          session.user.username = session.user.username.split('@')[0];
        }

        // Koreksi otomatis jika ada sisa tabrakan ID user vs employee
        if (session.user.role === 'employee' && session.user.username === 'rais') {
          if (!session.user.name || session.user.name.toLowerCase().includes('admin')) {
            session.user.name = 'Muhammad Rais Annafis';
            session.user.nama = 'Muhammad Rais Annafis';
            try {
              sessionStorage.setItem(this.sessionKey, JSON.stringify(session));
            } catch (_) {}
          }
        }
      }

      this._cachedSession = session;
      return session;
    } catch (e) {
      console.error('[SessionManager] Gagal mem-parse sesi:', e);
      this.clearSession();
      return null;
    }
  }

  /**
   * Cek apakah ada sesi aktif yang valid
   * @returns {boolean}
   */
  hasSession() {
    return this.getSession() !== null;
  }

  /**
   * Ambil objek data pengguna dari sesi aktif
   * @returns {any|null}
   */
  getUser() {
    const session = this.getSession();
    return session ? session.user : null;
  }

  /**
   * Ambil data pegawai (employee) dari sesi aktif
   * @returns {any|null}
   */
  getEmployee() {
    const session = this.getSession();
    return session && session.user && session.user.role === 'employee' ? session.user : null;
  }

  /**
   * Perbarui tab aktif yang sedang dibuka oleh user ke sessionStorage
   * @param {string} tabName 
   */
  updateActiveTab(tabName) {
    const session = this.getSession();
    if (!session) return;
    if (session.activeTab === tabName) return; // Tab tidak berubah, zero work

    session.activeTab = tabName;
    this._cachedSession = session;

    try {
      sessionStorage.setItem(this.sessionKey, JSON.stringify(session));
      localStorage.removeItem(this.sessionKey);
    } catch (err) {
      console.error('[SessionManager] Gagal mengupdate activeTab:', err);
    }
  }

  /**
   * Perbarui data profil pengguna di sesi aktif
   * @param {Object} updatedUser
   */
  updateSessionUser(updatedUser) {
    if (!updatedUser) return;
    const session = this.getSession();
    if (!session || !session.user) return;

    // Cegah penimpaan sesi jika peran/role tidak sesuai
    if (session.user.role === 'employee') {
      if (updatedUser.role === 'admin' || (updatedUser.name && updatedUser.name.toLowerCase().includes('admin') && session.user.username !== 'admin')) {
        console.warn('[SessionManager] Cegah penimpaan profil employee oleh data user admin.');
        return;
      }
    } else if (session.user.role === 'admin') {
      if (updatedUser.role === 'employee') {
        console.warn('[SessionManager] Cegah penimpaan profil admin oleh data employee.');
        return;
      }
    }

    const newName = updatedUser.name || updatedUser.nama || session.user.name || session.user.nama;
    session.user = {
      ...session.user,
      ...updatedUser,
      nama: newName,
      name: newName,
    };
    if (session.user.username && session.user.username.includes('@')) {
      session.user.username = session.user.username.split('@')[0];
    }

    this._cachedSession = session;

    try {
      sessionStorage.setItem(this.sessionKey, JSON.stringify(session));
      localStorage.removeItem(this.sessionKey);
    } catch (err) {
      console.error('[SessionManager] Gagal mengupdate session user:', err);
    }
  }

  /**
   * Hapus seluruh sesi login (Logout)
   */
  clearSession() {
    this._cachedSession = null;
    try {
      sessionStorage.removeItem(this.sessionKey);
      localStorage.removeItem(this.sessionKey);
      localStorage.removeItem('sedulang_remembered_username');
    } catch (e) {
      console.error('[SessionManager] Gagal membersihkan storage sesi:', e);
    }
    document.documentElement.classList.remove('authenticated-session');
  }

  /**
   * Mendapatkan mapping rute URL hash ke nama tab dan otoritas role
   */
  getRouteConfig() {
    return {
      '#/login': { tab: null, protected: false },
      '#/dashboard': { tab: 'dashboard', protected: true, role: 'admin' },
      '#/riwayat': { tab: 'riwayat', protected: true, role: 'admin' },
      '#/pegawai': { tab: 'pegawai', protected: true, role: 'admin' },
      '#/users': { tab: 'users', protected: true, role: 'admin' },
      '#/management-hari': { tab: 'management-hari', protected: true, role: 'admin' },
      '#/settings': { tab: 'settings', protected: true, role: 'admin' },
      '#/export': { tab: 'riwayat', protected: true, role: 'admin' },
      '#/absen': { tab: 'employee-absen', protected: true, role: 'employee' },
      '#/riwayat-pribadi': { tab: 'employee-riwayat', protected: true, role: 'employee' },
    };
  }

  /**
   * Konversi nama tab ke URL hash
   * @param {string} tab 
   */
  getHashForTab(tab) {
    switch (tab) {
      case 'dashboard': return '#/dashboard';
      case 'riwayat': return '#/riwayat';
      case 'pegawai': return '#/pegawai';
      case 'users': return '#/users';
      case 'management-hari': return '#/management-hari';
      case 'settings': return '#/settings';
      case 'export': return '#/riwayat';
      case 'employee-absen': return '#/absen';
      case 'employee-riwayat': return '#/riwayat-pribadi';
      default: return '#/dashboard';
    }
  }

  /**
   * Evaluasi URL hash saat ini dan kembalikan tab yang sah sesuai peran pengguna
   * @param {string} hash 
   * @param {'admin'|'employee'} userRole 
   * @returns {string} Nama tab yang valid
   */
  getTabFromHash(hash, userRole) {
    const cleanHash = (hash || '').split('?')[0];
    const routes = this.getRouteConfig();
    const route = routes[cleanHash];

    const defaultTab = userRole === 'employee' ? 'employee-absen' : 'dashboard';

    if (route && route.protected) {
      // Pastikan peran pengguna sesuai dengan izin akses rute
      if (route.role && route.role !== userRole) {
        console.warn(`[RouteGuard] Akses ditolak: role '${userRole}' tidak diizinkan mengakses '${cleanHash}'.`);
        return defaultTab;
      }
      return route.tab;
    }

    return defaultTab;
  }
}

export const sessionManager = new SessionManager();
