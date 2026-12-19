/**
 * Auth Controller Module
 * Mengelola interaksi Form Login, validasi input, toggle sandi, dan submit autentikasi.
 */

import { ApiService } from './api.js';
import { sessionManager } from './session.js';
import { realtimeClock } from './modules/clock.js';
import { initAuthTabs, stopAutoAbsenCamera } from './modules/auth-tabs.js';
import { escapeHtml } from './modules/utils.js';
import { updaterService } from './services/updater-service.js';

export class AuthController {
  constructor() {
    this.authCard = null;
    this.isSubmitting = false;
    this.initialized = false;
    this.failedAttempts = 0;
    this.lastAttemptedUsername = '';

    // Form Login Elements
    this.loginForm = null;
    this.usernameInput = null;
    this.passwordInput = null;
    this.rememberInput = null;
    this.btnSubmit = null;
    this.btnSpinner = null;
    this.btnText = null;
    this.togglePasswordBtn = null;
    this.alertBox = null;
    this.alertMessage = null;

    // Field Error Elements
    this.errorUsername = null;
    this.errorPassword = null;
    this.hintPasswordBox = null;
    this.hintPasswordText = null;

    // Saved Accounts Popover Elements
    this.savedAccountsPopover = null;
    this.popoverSearchInput = null;
    this.popoverCloseBtn = null;
    this.popoverAccountList = null;
    this.savedAccounts = [];
  }

  /**
   * Inisialisasi controller & pasang event listener (idempotent)
   */
  init() {
    this.cacheElements();
    if (!this.initialized) {
      this.bindEvents();
      this.initialized = true;
    }
    initAuthTabs();
    this.resetState();
    realtimeClock.init();
  }

  /**
   * Reset total state tombol, input, error, dan flag submission saat logout
   */
  handleLogoutCleanState() {
    stopAutoAbsenCamera();
    this.showAuthView();
    this.resetState(true);
    initAuthTabs();
  }

  resetState(clearUsername = false) {
    this.isSubmitting = false;
    this.clearAllFieldErrors();
    this.closeSavedAccountsPopover();

    if (this.passwordInput) {
      this.passwordInput.type = 'password';
      this.passwordInput.value = '';
    }

    const eyeOpen = document.getElementById('login-icon-eye');
    const eyeClosed = document.getElementById('login-icon-eye-off');
    if (eyeOpen) eyeOpen.style.display = 'block';
    if (eyeClosed) eyeClosed.style.display = 'none';
    if (this.togglePasswordBtn) {
      this.togglePasswordBtn.setAttribute('aria-label', 'Lihat kata sandi');
      this.togglePasswordBtn.setAttribute('title', 'Lihat kata sandi');
    }

    if (clearUsername) {
      this.failedAttempts = 0;
      this.lastAttemptedUsername = '';
      if (this.usernameInput) {
        this.usernameInput.value = '';
      }
      if (this.rememberInput) {
        this.rememberInput.checked = false;
      }
      try {
        localStorage.removeItem('sedulang_remembered_username');
      } catch (e) {}
    } else {
      // Auto-fill username yang tersimpan jika ada
      const savedUsername = localStorage.getItem('sedulang_remembered_username');
      if (savedUsername && this.usernameInput) {
        if (!this.usernameInput.value) {
          this.usernameInput.value = savedUsername;
        }
        if (this.rememberInput) {
          this.rememberInput.checked = true;
        }
      }
    }

    // Pastikan tombol submit selalu dalam keadaan siap klik dengan teks 'Masuk'
    this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, false, 'Masuk');
    if (this.btnSubmit) {
      this.btnSubmit.disabled = false;
      this.btnSubmit.classList.remove('is-loading');
      this.btnSubmit.style.pointerEvents = 'auto';
      this.btnSubmit.style.opacity = '1';
      this.btnSubmit.style.cursor = 'pointer';
      this.btnSubmit.style.backgroundColor = '';
    }
    if (this.btnSpinner) {
      this.btnSpinner.style.display = 'none';
    }
    if (this.btnText) {
      this.btnText.style.display = 'inline';
      this.btnText.textContent = 'Masuk';
    }
  }

  /**
   * Cache elemen DOM
   */
  cacheElements() {
    this.authCard = document.getElementById('auth-card');

    // Login Form
    this.loginForm = document.getElementById('login-form');
    this.usernameInput = document.getElementById('username');
    this.passwordInput = document.getElementById('password');
    this.rememberInput = document.getElementById('remember');
    this.btnSubmit = document.getElementById('btn-submit');
    this.btnSpinner = document.getElementById('btn-spinner');
    this.btnText = document.getElementById('btn-text');
    this.togglePasswordBtn = document.getElementById('toggle-password');
    this.alertBox = document.getElementById('alert-error');
    this.alertMessage = document.getElementById('alert-message');

    // Error & Hint Labels
    this.errorUsername = document.getElementById('error-username');
    this.errorPassword = document.getElementById('error-password');
    this.hintPasswordBox = document.getElementById('hint-password-box');
    this.hintPasswordText = document.getElementById('hint-password-text');

    // Saved Accounts Popover Elements
    this.savedAccountsPopover = document.getElementById('saved-accounts-popover');
    this.popoverSearchInput = document.getElementById('popover-search-input');
    this.popoverCloseBtn = document.getElementById('popover-close-btn');
    this.popoverAccountList = document.getElementById('popover-account-list');
  }

  /**
   * Daftarkan seluruh event listener
   */
  bindEvents() {
    // Password Visibility Toggle
    this.setupPasswordToggle('toggle-password', 'password', 'login-icon-eye', 'login-icon-eye-off');

    // Real-time clearing saat user mengetik
    this.usernameInput?.addEventListener('input', () => {
      this.clearFieldError(this.usernameInput, this.errorUsername);
      const currentVal = (this.usernameInput?.value || '').trim().toLowerCase();
      if (this.lastAttemptedUsername && currentVal !== this.lastAttemptedUsername) {
        this.failedAttempts = 0;
        this.lastAttemptedUsername = currentVal;
      }
    });
    this.passwordInput?.addEventListener('input', () => this.clearFieldError(this.passwordInput, this.errorPassword));

    // Form Submission melalui submit event
    if (this.loginForm) {
      this.loginForm.addEventListener('submit', (e) => this.handleLoginSubmit(e));
    }

    // Direct button click listener (mencegah klik macet jika form submit dicegat)
    if (this.btnSubmit) {
      this.btnSubmit.addEventListener('click', (e) => {
        if (!this.isSubmitting) {
          this.handleLoginSubmit(e);
        }
      });
    }

    // Keydown Enter pada input username & password
    const handleEnter = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.closeSavedAccountsPopover();
        this.handleLoginSubmit(e);
      }
    };
    this.usernameInput?.addEventListener('keydown', handleEnter);
    this.passwordInput?.addEventListener('keydown', handleEnter);

    // Keyboard navigation di input username (misal tombol Escape untuk menutup dropup akun tersimpan)
    this.usernameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeSavedAccountsPopover();
      }
    });

    // Dropup Akun Tersimpan saat input username diklik / difokuskan
    this.usernameInput?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.savedAccountsPopover && this.savedAccountsPopover.style.display === 'flex') {
        return;
      }
      this.openSavedAccountsPopover();
    });
    this.usernameInput?.addEventListener('focus', (e) => {
      e.stopPropagation();
      if (this.savedAccountsPopover && this.savedAccountsPopover.style.display === 'flex') {
        return;
      }
      this.openSavedAccountsPopover();
    });

    // Tombol Toggle Chevron Dropdown Akun Tersimpan
    const btnToggleSaved = document.getElementById('btn-toggle-saved-popover');
    btnToggleSaved?.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = this.savedAccountsPopover &&
        this.savedAccountsPopover.style.display === 'flex' &&
        !this.savedAccountsPopover.classList.contains('popover-closing');
      if (isOpen) {
        this.closeSavedAccountsPopover();
      } else {
        this.openSavedAccountsPopover();
      }
    });

    // Tombol close (X) pada popover
    this.popoverCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeSavedAccountsPopover();
    });

    // Input filter search pada popover
    this.popoverSearchInput?.addEventListener('input', (e) => {
      e.stopPropagation();
      this.renderSavedAccounts(e.target.value);
    });
    this.popoverSearchInput?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    // Cegah klik di dalam popover menutup popover
    this.savedAccountsPopover?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    // Klik di luar popover untuk menutup
    document.addEventListener('click', (e) => {
      if (
        this.savedAccountsPopover &&
        this.savedAccountsPopover.style.display !== 'none' &&
        !this.savedAccountsPopover.classList.contains('popover-closing') &&
        !this.savedAccountsPopover.contains(e.target) &&
        e.target !== this.usernameInput &&
        !e.target.closest('#btn-toggle-saved-popover')
      ) {
        this.closeSavedAccountsPopover();
      }
    });

    // Tombol Escape menutup popover
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.savedAccountsPopover?.style.display !== 'none') {
        this.closeSavedAccountsPopover();
      }
    });

    // Tautan Update Versi di form Login (kanan bawah)
    const btnLoginUpdate = document.getElementById('btn-login-update');
    btnLoginUpdate?.addEventListener('click', (e) => {
      e.preventDefault();
      updaterService.handleUpdateClick();
    });
  }

  /**
   * Helper toggle password visibility
   */
  setupPasswordToggle(btnId, inputId, eyeOpenId = 'login-icon-eye', eyeClosedId = 'login-icon-eye-off') {
    const btn = document.getElementById(btnId);
    const input = document.getElementById(inputId);
    if (!btn || !input) return;

    const eyeOpen = btn.querySelector('#' + eyeOpenId) || btn.querySelector('.icon-eye-open') || document.getElementById(eyeOpenId);
    const eyeClosed = btn.querySelector('#' + eyeClosedId) || btn.querySelector('.icon-eye-closed') || document.getElementById(eyeClosedId);

    const syncIcon = () => {
      const isPlain = input.type === 'text';
      if (eyeOpen) eyeOpen.style.display = isPlain ? 'none' : 'block';
      if (eyeClosed) eyeClosed.style.display = isPlain ? 'block' : 'none';
      btn.setAttribute('aria-label', isPlain ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
      btn.setAttribute('title', isPlain ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
    };

    syncIcon();

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      input.type = input.type === 'password' ? 'text' : 'password';
      syncIcon();
      input.focus();
    });
  }

  /**
   * Handler submit Login
   */
  async handleLoginSubmit(event) {
    if (event) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
    }
    if (this.isSubmitting) return;

    this.hideError(this.alertBox);

    const username = this.usernameInput?.value.trim();
    const password = this.passwordInput?.value;
    const remember = Boolean(this.rememberInput?.checked);

    let isValid = true;
    if (!username) {
      this.showFieldError(this.usernameInput, this.errorUsername, 'Username wajib diisi.');
      isValid = false;
    }
    if (!password) {
      this.showFieldError(this.passwordInput, this.errorPassword, 'Kata sandi wajib diisi.');
      isValid = false;
    }

    if (!isValid) return;

    const cleanUser = (username || '').trim().toLowerCase();
    if (this.lastAttemptedUsername !== cleanUser) {
      this.failedAttempts = 0;
      this.lastAttemptedUsername = cleanUser;
    }

    this.isSubmitting = true;

    // Aktifkan animasi circle spinner murni (tanpa teks)
    this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, true);

    try {
      // Autentikasi langsung tanpa artificial latency
      const res = await ApiService.login(username, password, remember);

      if (!res || !res.success) {
        // Tambahkan hitungan percobaan gagal
        this.failedAttempts += 1;
        const hint = res?.password_hint || res?.data?.password_hint || res?.hint || null;
        this.showLoginError(
          res?.error || 'Username atau kata sandi salah. Silakan periksa kembali.',
          hint
        );
        this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, false, 'Masuk');
        this.isSubmitting = false;
        return;
      }

      // Berhasil login: reset hitungan percobaan gagal
      this.failedAttempts = 0;
      this.lastAttemptedUsername = '';

      // Biarkan circle spinner terus berputar tanpa teks & tanpa ubah bg color sampai berpindah halaman
      const user = res.data?.user;
      const sessionId = res.data?.session_id;
      const initialTab = user?.role === 'employee' ? 'employee-absen' : 'dashboard';
      
      // Simpan sesi login pengguna ke storage
      sessionManager.saveSession(user, remember, initialTab, sessionId);

      // Simpan preferensi "Ingat Saya" untuk auto-fill username & simpan ke database remember_password
      if (remember && username) {
        localStorage.setItem('sedulang_remembered_username', username);
        ApiService.saveSavedAccount(username, password).catch(() => {});
      } else {
        localStorage.removeItem('sedulang_remembered_username');
      }

      // Perbarui URL hash ke rute tujuan
      const targetHash = sessionManager.getHashForTab(initialTab);
      if (window.location.hash !== targetHash) {
        history.replaceState(null, '', targetHash);
      }

      try {
        const { updatePageTitle } = await import('./main.js');
        updatePageTitle(initialTab);
      } catch (_) {}

      // Berpindah ke Dashboard tanpa delay buatan
      stopAutoAbsenCamera();
      this.hideAuthView();
      this.resetState();

      // Lazy load DashboardController saat autentikasi dinyatakan sukses
      const { dashboardController } = await import('./dashboard.js');
      window.dashboardController = dashboardController;
      await dashboardController.init(user, initialTab);
    } catch (err) {
      console.error('[AuthController] Login error:', err);
      this.failedAttempts += 1;
      this.showAuthView();
      this.showLoginError(
        err?.message || 'Username atau kata sandi salah. Silakan periksa kembali.',
        err?.password_hint || null
      );
      this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, false, 'Masuk');
    } finally {
      this.isSubmitting = false;
    }
  }

  /**
   * Tampilkan pesan kegagalan login dan info sisa percobaan / password hint
   */
  showLoginError(message, hint = null) {
    if (this.passwordInput) this.passwordInput.classList.add('is-invalid');
    if (this.errorPassword) {
      this.errorPassword.textContent = message;
      this.errorPassword.style.display = 'block';
    }

    if (this.hintPasswordBox && this.hintPasswordText) {
      if (this.failedAttempts >= 3) {
        // Tampilkan hint password setelah 3x percobaan salah
        const cleanHint = hint && String(hint).trim() ? String(hint).trim() : 'Tidak tersedia';
        this.hintPasswordText.textContent = `Hint password: ${cleanHint}`;
        this.hintPasswordBox.style.display = 'block';
      } else {
        // Sisa percobaan untuk mendapatkan password hint
        const remaining = 3 - this.failedAttempts;
        this.hintPasswordText.textContent = `Sisa ${remaining} percobaan untuk mendapatkan password hint`;
        this.hintPasswordBox.style.display = 'block';
      }
    }
  }

  /**
   * Tampilkan label error di bawah field input tertentu (validasi form lokal)
   */
  showFieldError(inputEl, errorEl, message) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.style.display = 'block';
    }
  }

  /**
   * Bersihkan error pada field input tertentu
   */
  clearFieldError(inputEl, errorEl) {
    if (inputEl) inputEl.classList.remove('is-invalid');
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.style.display = 'none';
    }
    if (this.hintPasswordBox) {
      this.hintPasswordBox.style.display = 'none';
    }
  }

  /**
   * Bersihkan seluruh field error dan alert
   */
  clearAllFieldErrors() {
    this.clearFieldError(this.usernameInput, this.errorUsername);
    this.clearFieldError(this.passwordInput, this.errorPassword);
    if (this.hintPasswordBox) {
      this.hintPasswordBox.style.display = 'none';
    }
    this.hideError(this.alertBox);
  }

  /**
   * Helper loading state tombol
   * Saat loading: teks disembunyikan sepenuhnya sehingga HANYA animasi circle spinner yang tampil di tengah
   */
  setBtnLoading(btn, spinner, textEl, isLoading, textValue = 'Masuk') {
    if (!btn) return;
    btn.disabled = isLoading;
    if (isLoading) {
      btn.classList.add('is-loading');
      if (spinner) spinner.style.display = 'inline-flex';
      if (textEl) {
        textEl.style.display = 'none'; // Sembunyikan teks sepenuhnya
        textEl.textContent = '';
      }
    } else {
      btn.classList.remove('is-loading');
      if (spinner) spinner.style.display = 'none';
      if (textEl) {
        textEl.style.display = ''; // Tampilkan kembali teks
        textEl.textContent = textValue;
      }
    }
  }

  /**
   * Helper tampilkan error
   */
  showError(box, messageEl, text) {
    if (box && messageEl) {
      messageEl.textContent = text;
      box.style.display = 'flex';
    }
  }

  /**
   * Helper sembunyikan error
   */
  hideError(box) {
    if (box) box.style.display = 'none';
  }

  /**
   * Buka popover akun tersimpan (remember_password) - dropup ke atas dengan animasi smooth
   */
  async openSavedAccountsPopover() {
    if (!this.savedAccountsPopover) return;

    if (this._popoverCloseTimer) {
      clearTimeout(this._popoverCloseTimer);
      this._popoverCloseTimer = null;
    }

    try {
      this.savedAccounts = await ApiService.getSavedAccounts();
      if (!Array.isArray(this.savedAccounts)) {
        this.savedAccounts = [];
      }

      if (this.popoverSearchInput) {
        this.popoverSearchInput.value = '';
      }
      this.renderSavedAccounts('');

      this.savedAccountsPopover.classList.remove('popover-closing');
      this.savedAccountsPopover.classList.add('popover-opening');
      this.savedAccountsPopover.style.display = 'flex';

      const chevron = document.getElementById('popover-chevron-icon');
      if (chevron) {
        chevron.classList.add('rotate-180');
      }

      // Jangan curi fokus dari input username agar user bebas mengetik manual tanpa paksaan
    } catch (err) {
      console.warn('[AuthController] Gagal memuat akun tersimpan:', err);
    }
  }

  /**
   * Tutup popover akun tersimpan dengan transisi animasi mengecil lebar ke bawah halus & smooth
   */
  closeSavedAccountsPopover(immediate = false) {
    if (!this.savedAccountsPopover) return;

    const chevron = document.getElementById('popover-chevron-icon');
    if (chevron) {
      chevron.classList.remove('rotate-180');
    }

    if (this.popoverSearchInput) {
      this.popoverSearchInput.value = '';
    }

    if (this.savedAccountsPopover.style.display === 'none') {
      return;
    }

    if (immediate) {
      if (this._popoverCloseTimer) {
        clearTimeout(this._popoverCloseTimer);
        this._popoverCloseTimer = null;
      }
      this.savedAccountsPopover.classList.remove('popover-opening', 'popover-closing');
      this.savedAccountsPopover.style.display = 'none';
      return;
    }

    if (this.savedAccountsPopover.classList.contains('popover-closing')) {
      return;
    }

    this.savedAccountsPopover.classList.remove('popover-opening');
    this.savedAccountsPopover.classList.add('popover-closing');

    if (this._popoverCloseTimer) {
      clearTimeout(this._popoverCloseTimer);
    }

    this._popoverCloseTimer = setTimeout(() => {
      this.savedAccountsPopover.style.display = 'none';
      this.savedAccountsPopover.classList.remove('popover-closing');
      this._popoverCloseTimer = null;
    }, 110);
  }

  /**
   * Render item akun tersimpan ke dalam list popover
   * Format: Search input, username, password (circle hide: ●●●●●●●●)
   */
  renderSavedAccounts(query = '') {
    if (!this.popoverAccountList) return;

    const cleanQuery = (query || '').trim().toLowerCase();
    const filtered = (this.savedAccounts || []).filter(acc => {
      if (!cleanQuery) return true;
      return (acc.username || '').toLowerCase().includes(cleanQuery);
    });

    if (filtered.length === 0) {
      this.popoverAccountList.innerHTML = `
        <div class="py-4 px-3 text-center text-xs text-zinc-400">
          <p class="font-medium text-zinc-300">${cleanQuery ? 'Akun tidak ditemukan' : 'Belum ada akun tersimpan'}</p>
          <span class="text-[11px] text-zinc-500 mt-1 block">Centang "Ingat saya" saat masuk untuk menyimpan akun ke database.</span>
        </div>
      `;
      return;
    }

    this.popoverAccountList.innerHTML = '';
    filtered.forEach(acc => {
      const itemEl = document.createElement('div');
      itemEl.className = 'popover-account-item p-2.5 rounded-lg hover:bg-[#18181B] cursor-pointer flex items-center justify-between transition-colors group select-none border border-transparent hover:border-white/[0.08]';
      itemEl.title = `Gunakan akun ${acc.username}`;

      // Mask password dalam format circle hide sesuai panjang karakter aslinya (contoh: "123" -> 3 circle ●●●)
      const passLen = (acc.password != null ? String(acc.password).length : 0);
      const maskedPass = '●'.repeat(passLen);

      itemEl.innerHTML = `
        <div class="flex items-center gap-2.5 min-w-0 flex-1 pr-2">
          <div class="w-8 h-8 rounded-full bg-[#27272A] flex items-center justify-center text-zinc-300 text-xs font-semibold shrink-0 border border-white/[0.08]">
            ${(acc.username || 'U').charAt(0).toUpperCase()}
          </div>
          <div class="flex flex-col min-w-0">
            <span class="text-xs font-semibold text-white truncate transition-colors">${escapeHtml(acc.username)}</span>
            <span class="text-[11px] text-zinc-400 font-mono tracking-widest leading-none mt-1">${maskedPass}</span>
          </div>
        </div>
        <button type="button" class="btn-delete-saved p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-[#27272A] transition-colors shrink-0" title="Hapus akun dari daftar tersimpan" data-id="${acc.id}">
          <svg class="w-3.5 h-3.5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      `;

      // Event klik pilih akun tersimpan
      itemEl.addEventListener('click', (e) => {
        if (e.target.closest('.btn-delete-saved')) return;

        if (this.usernameInput) {
          this.usernameInput.readOnly = false;
          this.usernameInput.removeAttribute('readonly');
          this.usernameInput.value = acc.username || '';
          this.usernameInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (this.passwordInput) {
          this.passwordInput.readOnly = false;
          this.passwordInput.removeAttribute('readonly');
          this.passwordInput.value = acc.password || '';
          this.passwordInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (this.rememberInput) {
          this.rememberInput.checked = true;
        }
        this.clearAllFieldErrors();
        this.closeSavedAccountsPopover();
        if (this.passwordInput) {
          this.passwordInput.focus();
        }
      });

      // Event klik hapus akun dari daftar tersimpan
      const btnDelete = itemEl.querySelector('.btn-delete-saved');
      btnDelete?.addEventListener('click', async (e) => {
        e.stopPropagation();
        await ApiService.deleteSavedAccount(acc.id);
        this.savedAccounts = this.savedAccounts.filter(s => s.id !== acc.id);
        this.renderSavedAccounts(this.popoverSearchInput?.value || '');
      });

      this.popoverAccountList.appendChild(itemEl);
    });
  }

  /**
   * Tampilkan tampilan form login dan reset input
   */
  showAuthView() {
    document.documentElement.classList.remove('authenticated-session');
    const dashEl = document.getElementById('admin-dashboard');
    if (dashEl) {
      dashEl.style.setProperty('display', 'none', 'important');
      dashEl.classList.add('hidden-view');
      dashEl.style.pointerEvents = 'none';
    }

    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');

    if (authWrapper) {
      authWrapper.classList.remove('hidden-view');
      authWrapper.style.setProperty('display', 'flex', 'important');
      authWrapper.style.opacity = '1';
      authWrapper.style.pointerEvents = 'auto';
    }
    if (ambientBg) {
      ambientBg.classList.add('hidden-view');
      ambientBg.style.setProperty('display', 'none', 'important');
      ambientBg.style.opacity = '0';
      ambientBg.style.pointerEvents = 'none';
    }

    this.cacheElements();
    this.resetState();
    realtimeClock.init();
  }

  /**
   * Sembunyikan tampilan form login
   */
  hideAuthView() {
    document.documentElement.classList.add('authenticated-session');
    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');

    if (authWrapper) {
      authWrapper.style.setProperty('display', 'none', 'important');
      authWrapper.classList.add('hidden-view');
      authWrapper.style.pointerEvents = 'none';
    }
    if (ambientBg) {
      ambientBg.style.setProperty('display', 'none', 'important');
      ambientBg.classList.add('hidden-view');
      ambientBg.style.pointerEvents = 'none';
    }
  }
}

export const authController = new AuthController();
