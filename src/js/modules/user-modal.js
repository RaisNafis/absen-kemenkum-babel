/**
 * User Modal Form Module (Master Data Users CRUD)
 */
import { showConfirmModal } from './confirm-modal.js';
import { escapeHtml } from './utils.js';
import { sessionManager } from '../session.js';
import { ApiService } from '../api.js';
import Swal, { Toast } from './toast.js';

export class UserModalController {
  constructor() {
    this.modal = null;
    this.titleEl = null;
    this.errEl = null;
    this.isSubmitting = false;
    this.eventsBound = false;
    this.apiService = null;
    this.onSaveSuccess = null;
  }

  ensureElements() {
    if (!this.modal) {
      let el = document.getElementById('user-modal');
      if (!el) {
        const tmpl = document.getElementById('template-user-modal');
        if (tmpl) {
          document.body.appendChild(tmpl.content.cloneNode(true));
          el = document.getElementById('user-modal');
          if (el) void el.offsetHeight;
        }
      }
      this.modal = el;
      this.titleEl = document.getElementById('user-modal-title');
      this.errEl = document.getElementById('user-form-error');
    }
  }

  clearErrors() {
    if (this.errEl) {
      this.errEl.textContent = '';
      this.errEl.classList.add('hidden');
    }
    const inputs = this.modal?.querySelectorAll('input, select');
    inputs?.forEach(inp => inp.classList.remove('!border-red-500'));
  }

  open(user = null) {
    this.ensureElements();
    if (!this.modal) return;

    this.clearErrors();

    const subtitleEl = document.getElementById('user-modal-subtitle');
    const passwordStar = document.getElementById('user-form-password-star');
    const passwordInput = /** @type {HTMLInputElement} */ (document.getElementById('user-form-password'));

    if (user) {
      if (this.titleEl) this.titleEl.textContent = 'Edit Data User';
      if (subtitleEl) subtitleEl.textContent = 'Kelola akun pengguna dan hak akses sistem';
      if (passwordStar) {
        passwordStar.textContent = '(Opsional)';
        passwordStar.className = 'text-[#71717A] text-[11px] font-normal';
      }
      if (passwordInput) passwordInput.placeholder = 'Kosongkan jika tidak ingin mengubah sandi';
      document.getElementById('user-form-id').value = user.id || '';
      document.getElementById('user-form-name').value = user.name || user.nama || '';
      document.getElementById('user-form-username').value = user.username || '';
      document.getElementById('user-form-status').value = user.status || 'active';
      document.getElementById('user-form-password').value = '';
      const hintEl = document.getElementById('user-form-password-hint');
      if (hintEl) hintEl.value = '';
    } else {
      if (this.titleEl) this.titleEl.textContent = 'Tambah User Baru';
      if (subtitleEl) subtitleEl.textContent = 'Lengkapi formulir untuk menambahkan akun user baru ke dalam sistem';
      if (passwordStar) {
        passwordStar.textContent = '*';
        passwordStar.className = 'text-red-500';
      }
      if (passwordInput) passwordInput.placeholder = 'Password';
      document.getElementById('user-form-id').value = '';
      document.getElementById('user-form-name').value = '';
      document.getElementById('user-form-username').value = '';
      document.getElementById('user-form-status').value = 'active';
      document.getElementById('user-form-password').value = '';
      const hintEl = document.getElementById('user-form-password-hint');
      if (hintEl) hintEl.value = '';
    }

    // Reset password toggle view
    if (passwordInput) passwordInput.type = 'password';
    const toggleBtn = document.getElementById('toggle-user-form-password');
    if (toggleBtn) {
      const eyeOpen = toggleBtn.querySelector('.icon-eye-open');
      const eyeClosed = toggleBtn.querySelector('.icon-eye-closed');
      if (eyeOpen) eyeOpen.style.display = 'block';
      if (eyeClosed) eyeClosed.style.display = 'none';
      toggleBtn.setAttribute('aria-label', 'Lihat kata sandi');
      toggleBtn.setAttribute('title', 'Lihat kata sandi');
    }

    // Pastikan gaya display inline bersih dan aktifkan flex
    this.modal.style.removeProperty('display');
    this.modal.style.display = 'flex';

    // Paksa kalkulasi gaya awal (reflow) sebelum mengaktifkan transisi
    void this.modal.offsetHeight;
    const card = this.modal.querySelector('.modal-card');
    if (card) void card.offsetHeight;

    requestAnimationFrame(() => {
      if (this.modal) this.modal.classList.add('active');
    });
  }

  close() {
    this.ensureElements();
    if (!this.modal) return;
    this.clearErrors();
    this.modal.classList.remove('active');
    this.modal.style.removeProperty('display');
  }

  bindEvents(apiService, onSaveSuccess) {
    this.ensureElements();
    if (apiService) this.apiService = apiService;
    if (onSaveSuccess) this.onSaveSuccess = onSaveSuccess;

    if (!this.eventsBound && this.modal) {
      this.eventsBound = true;
      const closeBtn = document.getElementById('btn-close-user-modal');
      const cancelBtn = document.getElementById('btn-cancel-user-modal');
      const form = document.getElementById('form-user');
      const saveBtn = document.getElementById('btn-save-user');

      closeBtn?.addEventListener('click', () => this.close());
      cancelBtn?.addEventListener('click', () => this.close());

      this.modal?.addEventListener('click', (e) => {
        if (e.target === this.modal) this.close();
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.modal && this.modal.classList.contains('active')) {
          this.close();
        }
      });

      if (form) {
        form.addEventListener('input', (e) => {
          const target = /** @type {HTMLElement} */ (e.target);
          if (target) target.classList.remove('!border-red-500');
          if (this.errEl) {
            this.errEl.textContent = '';
            this.errEl.classList.add('hidden');
          }
        });
        form.addEventListener('change', (e) => {
          const target = /** @type {HTMLElement} */ (e.target);
          if (target) target.classList.remove('!border-red-500');
          if (this.errEl) {
            this.errEl.textContent = '';
            this.errEl.classList.add('hidden');
          }
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          await this.handleSubmit();
        });
      }

      if (saveBtn) {
        saveBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          await this.handleSubmit();
        });
      }

      // Toggle password hide/unhide icon
      const togglePasswordBtn = document.getElementById('toggle-user-form-password');
      const passwordInputEl = document.getElementById('user-form-password');
      if (togglePasswordBtn && passwordInputEl) {
        togglePasswordBtn.addEventListener('click', (e) => {
          e.preventDefault();
          const isPass = passwordInputEl.type === 'password';
          passwordInputEl.type = isPass ? 'text' : 'password';
          const eyeOpen = togglePasswordBtn.querySelector('.icon-eye-open');
          const eyeClosed = togglePasswordBtn.querySelector('.icon-eye-closed');
          if (eyeOpen) eyeOpen.style.display = isPass ? 'none' : 'block';
          if (eyeClosed) eyeClosed.style.display = isPass ? 'block' : 'none';
          togglePasswordBtn.setAttribute('aria-label', isPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
          togglePasswordBtn.setAttribute('title', isPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
          passwordInputEl.focus();
        });
      }
    }
  }

  async handleSubmit(apiService = null, onSaveSuccess = null) {
    this.ensureElements();
    if (this.isSubmitting) return;

    const service = apiService || this.apiService || ApiService;
    const onSuccess = onSaveSuccess || this.onSaveSuccess;

    const idVal = document.getElementById('user-form-id')?.value;
    const nameInput = document.getElementById('user-form-name');
    const usernameInput = document.getElementById('user-form-username');
    const statusInput = document.getElementById('user-form-status');
    const passwordInput = document.getElementById('user-form-password');
    const hintInput = document.getElementById('user-form-password-hint');

    const name = (nameInput?.value || '').trim();
    const username = (usernameInput?.value || '').trim().toLowerCase();
    const status = (statusInput?.value || '').trim();
    const password = passwordInput?.value || '';
    const password_hint = (hintInput?.value || '').trim();

    this.clearErrors();

    let firstInvalid = null;
    let errorMsg = '';

    const markInvalid = (el, msg) => {
      if (el) el.classList.add('!border-red-500');
      if (!errorMsg) {
        errorMsg = msg;
        firstInvalid = el;
      }
    };

    // Validasi input required: nama lengkap, username, status, dan kata sandi
    if (!name) {
      markInvalid(nameInput, 'Nama Lengkap wajib diisi!');
    }
    if (!username) {
      markInvalid(usernameInput, 'Username wajib diisi!');
    }
    if (!status) {
      markInvalid(statusInput, 'Status wajib dipilih!');
    }
    if (!idVal && !password.trim()) {
      markInvalid(passwordInput, 'Kata Sandi wajib diisi!');
    }

    if (errorMsg) {
      if (this.errEl) {
        this.errEl.textContent = errorMsg;
        this.errEl.classList.remove('hidden');
      }
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    // Cek duplikasi username di userCache
    const users = window.dashboardController?.userCache || [];
    const isDup = users.some(u => {
      if (idVal && Number(u.id) === Number(idVal)) return false;
      return u.username && u.username.toLowerCase() === username;
    });
    if (isDup) {
      markInvalid(usernameInput, `Username "${username}" sudah digunakan! Silakan pilih username lain.`);
      if (this.errEl) {
        this.errEl.textContent = errorMsg;
        this.errEl.classList.remove('hidden');
      }
      if (usernameInput) usernameInput.focus();
      return;
    }

    const payload = {
      name,
      username,
      status,
      password,
      password_hint: password_hint || (password ? password : username),
      role: 'admin',
    };

    if (idVal) {
      payload.id = Number(idVal);
    }

    const btnSave = document.getElementById('btn-save-user');
    const origHtml = btnSave ? btnSave.innerHTML : '';
    if (btnSave) {
      btnSave.disabled = true;
      btnSave.innerHTML = '<span>Menyimpan...</span>';
    }
    this.isSubmitting = true;

    try {
      let res;
      if (idVal) {
        res = await service.updateUser(payload);
      } else {
        res = await service.createUser(payload);
      }

      if (res.success) {
        this.close();

        // Jika user baru, catat ke log historis
        if (!idVal) {
          if (window.dashboardController) {
            window.dashboardController.recordUserAddition();
          }
        }

        // Jika user yang diedit adalah user yang sedang login, update sesi dan profil sidebar
        const savedData = res.data || payload;
        const currentSession = sessionManager.getSession();
        if (currentSession?.user && (
          (idVal && Number(currentSession.user.id) === Number(idVal)) ||
          (currentSession.user.username && currentSession.user.username.toLowerCase() === username.toLowerCase())
        )) {
          sessionManager.updateSessionUser(savedData);
          if (window.dashboardController) {
            window.dashboardController.updateSidebarProfile(savedData);
          }
        }

        if (window.Swal) {
          const isLight = document.documentElement.classList.contains('light');
          Swal.fire({
            icon: 'success',
            title: 'Data user berhasil di simpan',
            confirmButtonText: 'Selesai',
            confirmButtonColor: '#16a34a',
            background: isLight ? '#ffffff' : '#121214',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        }
        if (typeof onSuccess === 'function') {
          await onSuccess();
        } else if (window.dashboardController?.usersTab) {
          await window.dashboardController.usersTab.loadUsers();
        }
      } else {
        if (this.errEl) {
          this.errEl.textContent = res.error || 'Gagal menyimpan data user.';
          this.errEl.classList.remove('hidden');
        }
      }
    } catch (err) {
      console.error('[UserModal] Submit error:', err);
      if (this.errEl) {
        this.errEl.textContent = err?.message || 'Terjadi kesalahan sistem saat menyimpan user.';
        this.errEl.classList.remove('hidden');
      }
    } finally {
      this.isSubmitting = false;
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.innerHTML = origHtml;
      }
    }
  }

  async handleDelete(id, userCache, apiService = null, onDeleteSuccess = null) {
    const user = (userCache || []).find(u => u.id === Number(id));
    const nama = user?.name || user?.nama || user?.username || 'User';
    const safeNama = escapeHtml(nama);

    if (Number(id) === 1) {
      if (window.Swal) {
        Swal.fire({
          icon: 'warning',
          title: 'Tidak Dapat Dihapus',
          text: 'Akun administrator utama (ID: 1) tidak dapat dihapus.',
          confirmButtonColor: '#3b82f6',
        });
      } else {
        alert('Akun administrator utama tidak dapat dihapus.');
      }
      return;
    }

    const isConfirmed = await showConfirmModal({
      title: 'Hapus Data User?',
      message: `Apakah Anda yakin ingin menghapus user <strong class="text-white">'${safeNama}'</strong>?`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      type: 'danger'
    });

    if (!isConfirmed) return;

    try {
      const service = apiService || this.apiService || ApiService;
      const res = await service.deleteUser(id);
      if (res.success) {
        if (window.Swal) {
          const isLight = document.documentElement.classList.contains('light');
          Swal.fire({
            icon: 'success',
            title: 'User Dihapus',
            text: res.message || `User '${nama}' telah berhasil dihapus.`,
            confirmButtonText: 'Selesai',
            confirmButtonColor: '#16a34a',
            background: isLight ? '#ffffff' : '#121214',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        }
        if (typeof onDeleteSuccess === 'function') {
          await onDeleteSuccess();
        }
      } else {
        if (window.Swal) {
          const isLight = document.documentElement.classList.contains('light');
          Swal.fire({
            icon: 'error',
            title: 'Gagal Menghapus',
            text: res.error || 'Terjadi kesalahan saat menghapus user.',
            confirmButtonColor: '#ef4444',
            background: isLight ? '#ffffff' : '#121214',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        }
      }
    } catch (err) {
      console.error('[UserModal] Delete error:', err);
    }
  }
}

export const userModalController = new UserModalController();
