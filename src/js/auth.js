/**
 * Auth Controller Module
 * Mengelola interaksi Form Login, validasi input, toggle sandi, dan submit autentikasi.
 */

import { ApiService } from './api.js';
import { dashboardController } from './dashboard.js';
import { sessionManager } from './session.js';
import { realtimeClock } from './modules/clock.js';

export class AuthController {
  constructor() {
    this.authCard = null;
    this.isSubmitting = false;
    this.initialized = false;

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
    this.resetState();
    realtimeClock.init();
  }

  /**
   * Reset total state tombol, input, error, dan flag submission
   */
  resetState(clearUsername = false) {
    this.isSubmitting = false;
    this.clearAllFieldErrors();

    if (this.passwordInput) {
      this.passwordInput.value = '';
    }

    if (clearUsername) {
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
  }

  /**
   * Daftarkan seluruh event listener
   */
  bindEvents() {
    // Password Visibility Toggle
    this.setupPasswordToggle('toggle-password', 'password', 'icon-eye', 'icon-eye-off');

    // Real-time clearing saat user mengetik
    this.usernameInput?.addEventListener('input', () => this.clearFieldError(this.usernameInput, this.errorUsername));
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
        this.handleLoginSubmit(e);
      }
    };
    this.usernameInput?.addEventListener('keydown', handleEnter);
    this.passwordInput?.addEventListener('keydown', handleEnter);
  }

  /**
   * Helper toggle password visibility
   */
  setupPasswordToggle(btnId, inputId, eyeOpenId, eyeClosedId) {
    const btn = document.getElementById(btnId);
    const input = document.getElementById(inputId);
    const eyeOpen = document.getElementById(eyeOpenId);
    const eyeClosed = document.getElementById(eyeClosedId);

    if (!btn || !input) return;

    btn.addEventListener('click', () => {
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';

      if (eyeOpen && eyeClosed) {
        eyeOpen.style.display = isPassword ? 'none' : 'block';
        eyeClosed.style.display = isPassword ? 'block' : 'none';
      }

      btn.setAttribute('aria-label', isPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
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

    this.isSubmitting = true;

    // Aktifkan animasi circle spinner murni (tanpa teks)
    this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, true);

    try {
      // Tunggu respons login dengan putaran circle yang mulus
      const [res] = await Promise.all([
        ApiService.login(username, password, remember),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);

      if (!res || !res.success) {
        // Tampilkan label error di bawah kata sandi jika gagal (beserta password hint jika ada)
        this.showFieldError(
          this.passwordInput,
          this.errorPassword,
          res?.error || 'Username atau kata sandi salah. Silakan periksa kembali.',
          res?.password_hint
        );
        this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, false, 'Masuk');
        this.isSubmitting = false;
        return;
      }

      // Berhasil login: Biarkan circle spinner terus berputar tanpa teks & tanpa ubah bg color sampai berpindah halaman
      const user = res.data?.user;
      const initialTab = user?.role === 'employee' ? 'employee-absen' : 'dashboard';
      
      // Simpan sesi login pengguna ke storage
      sessionManager.saveSession(user, remember, initialTab);

      // Simpan preferensi "Ingat Saya" untuk auto-fill username
      if (remember && username) {
        localStorage.setItem('sedulang_remembered_username', username);
      } else {
        localStorage.removeItem('sedulang_remembered_username');
      }

      // Dukungan Native Browser Password Manager & Autocomplete Credential API
      if (window.PasswordCredential && navigator.credentials && navigator.credentials.store) {
        try {
          const cred = new PasswordCredential({
            id: username,
            password: password,
            name: user?.name || username
          });
          navigator.credentials.store(cred).catch(() => {});
        } catch (e) {
          // Abaikan jika tidak didukung oleh browser sandbox
        }
      }

      // Perbarui URL hash ke rute tujuan
      const targetHash = sessionManager.getHashForTab(initialTab);
      if (window.location.hash !== targetHash) {
        history.replaceState(null, '', targetHash);
      }

      // Berpindah ke Dashboard dengan transisi halus
      const authWrapper = document.querySelector('.auth-wrapper');
      const ambientBg = document.querySelector('.page-ambient-bg');
      if (authWrapper) authWrapper.classList.add('view-transition-fade-out');
      if (ambientBg) ambientBg.classList.add('view-transition-fade-out');

      await new Promise((resolve) => setTimeout(resolve, 200));

      this.hideAuthView();
      if (authWrapper) authWrapper.classList.remove('view-transition-fade-out');
      if (ambientBg) ambientBg.classList.remove('view-transition-fade-out');

      this.resetState();
      await dashboardController.init(user, initialTab);
    } catch (err) {
      this.showFieldError(
        this.passwordInput,
        this.errorPassword,
        err?.message || 'Username atau kata sandi salah.'
      );
      this.setBtnLoading(this.btnSubmit, this.btnSpinner, this.btnText, false, 'Masuk');
    } finally {
      this.isSubmitting = false;
    }
  }

  /**
   * Tampilkan label error di bawah field input tertentu (dan hint jika ada)
   */
  showFieldError(inputEl, errorEl, message, hint = null) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.style.display = 'block';
    }
    if (this.hintPasswordBox && this.hintPasswordText) {
      if (hint && String(hint).trim()) {
        this.hintPasswordText.textContent = String(hint).trim();
        this.hintPasswordBox.style.display = 'block';
      } else {
        this.hintPasswordBox.style.display = 'none';
      }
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
   * Tampilkan tampilan form login dan reset input
   */
  showAuthView() {
    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');

    if (authWrapper) {
      authWrapper.style.display = 'flex';
      authWrapper.style.pointerEvents = 'auto';
    }
    if (ambientBg) {
      ambientBg.style.display = 'block';
    }

    this.cacheElements();
    this.resetState();
    realtimeClock.init();
  }

  /**
   * Sembunyikan tampilan form login
   */
  hideAuthView() {
    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');

    if (authWrapper) authWrapper.style.display = 'none';
    if (ambientBg) ambientBg.style.display = 'none';
  }
}

export const authController = new AuthController();
