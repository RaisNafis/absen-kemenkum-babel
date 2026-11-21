/**
 * User Modal Form Module (Master Data Users CRUD)
 */
import { showConfirmModal } from './confirm-modal.js';
import { sessionManager } from '../session.js';

export class UserModalController {
  constructor() {
    this.modal = null;
    this.titleEl = null;
    this.errEl = null;
    this.isSubmitting = false;
  }

  ensureElements() {
    this.modal = document.getElementById('user-modal');
    this.titleEl = document.getElementById('user-modal-title');
    this.errEl = document.getElementById('user-form-error');
  }

  open(user = null) {
    this.ensureElements();
    if (!this.modal) return;

    if (this.errEl) {
      this.errEl.textContent = '';
      this.errEl.classList.add('hidden');
    }

    const subtitleEl = document.getElementById('user-modal-subtitle');

    if (user) {
      if (this.titleEl) this.titleEl.textContent = 'Edit Data User';
      if (subtitleEl) subtitleEl.textContent = 'Kelola akun pengguna dan hak akses sistem';
      document.getElementById('user-form-id').value = user.id || '';
      document.getElementById('user-form-name').value = user.name || user.nama || '';
      document.getElementById('user-form-username').value = user.username || '';
      document.getElementById('user-form-status').value = user.status || 'active';
      document.getElementById('user-form-password').value = '';
      const hintEl = document.getElementById('user-form-password-hint');
      if (hintEl) hintEl.value = user.password_hint || '';
    } else {
      if (this.titleEl) this.titleEl.textContent = 'Tambah User Baru';
      if (subtitleEl) subtitleEl.textContent = 'Lengkapi formulir untuk menambahkan akun user baru ke dalam sistem';
      document.getElementById('user-form-id').value = '';
      document.getElementById('user-form-name').value = '';
      document.getElementById('user-form-username').value = '';
      document.getElementById('user-form-status').value = 'active';
      document.getElementById('user-form-password').value = '';
      const hintEl = document.getElementById('user-form-password-hint');
      if (hintEl) hintEl.value = '';
    }

    this.modal.classList.add('active');
  }

  close() {
    this.ensureElements();
    if (!this.modal) return;
    this.modal.classList.remove('active');
  }

  bindEvents(apiService, onSaveSuccess) {
    this.ensureElements();

    const closeBtn = document.getElementById('btn-close-user-modal');
    const cancelBtn = document.getElementById('btn-cancel-user-modal');
    const form = document.getElementById('form-user');

    closeBtn?.addEventListener('click', () => this.close());
    cancelBtn?.addEventListener('click', () => this.close());

    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this.handleSubmit(apiService, onSaveSuccess);
      });
    }
  }

  async handleSubmit(apiService, onSaveSuccess) {
    this.ensureElements();
    if (this.isSubmitting) return;

    const idVal = document.getElementById('user-form-id')?.value;
    const name = document.getElementById('user-form-name')?.value.trim();
    const username = document.getElementById('user-form-username')?.value.trim().toLowerCase();
    const status = document.getElementById('user-form-status')?.value || 'active';
    const password = document.getElementById('user-form-password')?.value || '';
    const password_hint = document.getElementById('user-form-password-hint')?.value.trim() || '';

    if (!name || !username) {
      if (this.errEl) {
        this.errEl.textContent = 'Nama lengkap dan username wajib diisi.';
        this.errEl.classList.remove('hidden');
      }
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
        res = await apiService.updateUser(payload);
      } else {
        res = await apiService.createUser(payload);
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
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            showClass: {
              popup: 'swal2-modal swal2-show animate-scale-in'
            },
            hideClass: {
              popup: 'swal2-modal swal2-hide animate-scale-out'
            },
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        }
        if (typeof onSaveSuccess === 'function') {
          await onSaveSuccess();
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

  async handleDelete(id, userCache, apiService, onDeleteSuccess) {
    const user = (userCache || []).find(u => u.id === Number(id));
    const nama = user?.name || user?.nama || user?.username || 'User';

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
      message: `Apakah Anda yakin ingin menghapus user <strong class="text-white">'${nama}'</strong>?`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      type: 'danger'
    });

    if (!isConfirmed) return;

    try {
      const res = await apiService.deleteUser(id);
      if (res.success) {
        if (window.Swal) {
          const isLight = document.documentElement.classList.contains('light');
          Swal.fire({
            icon: 'success',
            title: 'User Dihapus',
            text: res.message || `User '${nama}' telah berhasil dihapus.`,
            confirmButtonText: 'Selesai',
            confirmButtonColor: '#16a34a',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            showClass: {
              popup: 'swal2-modal swal2-show animate-scale-in'
            },
            hideClass: {
              popup: 'swal2-modal swal2-hide animate-scale-out'
            },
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
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            showClass: {
              popup: 'swal2-modal swal2-show animate-scale-in'
            },
            hideClass: {
              popup: 'swal2-modal swal2-hide animate-scale-out'
            },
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
