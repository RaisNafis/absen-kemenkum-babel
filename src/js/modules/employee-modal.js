/**
 * Employee Modal Form Module (Master Data Pegawai CRUD)
 */
import { showConfirmModal } from './confirm-modal.js';
import { escapeHtml } from './utils.js';
import { ApiService } from '../api.js';
import Swal, { Toast } from './toast.js';

export class EmployeeModalController {
  constructor() {
    this.modal = null;
    this.titleEl = null;
    this.errEl = null;
    this.eventsBound = false;
    this.isSubmitting = false;
    this.apiService = null;
    this.onSaveSuccess = null;
  }

  bindEvents(apiService, onSaveSuccess) {
    this.ensureElements();
    if (apiService) this.apiService = apiService;
    if (onSaveSuccess) this.onSaveSuccess = onSaveSuccess;
  }

  ensureElements() {
    if (!this.modal) {
      let el = document.getElementById('employee-modal');
      if (!el) {
        const tmpl = document.getElementById('template-employee-modal');
        if (tmpl) {
          document.body.appendChild(tmpl.content.cloneNode(true));
          el = document.getElementById('employee-modal');
          if (el) void el.offsetHeight;
        }
      }
      this.modal = el;
      this.titleEl = document.getElementById('employee-modal-title');
      this.errEl = document.getElementById('emp-form-error');
    }

    if (!this.eventsBound && this.modal) {
      this.eventsBound = true;
      const closeBtn = document.getElementById('btn-close-emp-modal');
      const cancelBtn = document.getElementById('btn-cancel-emp-modal');
      const form = document.getElementById('form-employee');
      const saveBtn = document.getElementById('btn-save-emp');

      closeBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        this.close();
      });
      cancelBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        this.close();
      });

      this.modal.addEventListener('click', (e) => {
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
          await this.handleSave(e);
        });
      }

      if (saveBtn) {
        saveBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          await this.handleSave(e);
        });
      }

      // Toggle password hide/unhide icon
      const togglePasswordBtn = document.getElementById('toggle-emp-form-password');
      const passwordInputEl = document.getElementById('emp-form-password');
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

  clearErrors() {
    if (this.errEl) {
      this.errEl.textContent = '';
      this.errEl.classList.add('hidden');
    }
    const inputs = this.modal?.querySelectorAll('input, select');
    inputs?.forEach(inp => inp.classList.remove('!border-red-500'));
  }

  open(emp = null) {
    this.ensureElements();
    if (!this.modal) return;

    this.clearErrors();

    const subtitleEl = document.getElementById('employee-modal-subtitle');
    const passwordStar = document.getElementById('emp-form-password-star');
    const passwordInput = /** @type {HTMLInputElement} */ (document.getElementById('emp-form-password'));

    if (emp) {
      if (this.titleEl) this.titleEl.textContent = 'Edit Data Pegawai';
      if (subtitleEl) subtitleEl.textContent = 'Kelola data pegawai dan hak akses akun absensi';
      if (passwordStar) {
        passwordStar.textContent = '(Opsional)';
        passwordStar.className = 'text-[#71717A] text-[11px] font-normal';
      }
      if (passwordInput) passwordInput.placeholder = 'Kosongkan jika tidak ingin mengubah sandi';
      document.getElementById('emp-form-id').value = emp.id || '';
      document.getElementById('emp-form-name').value = emp.name || '';
      document.getElementById('emp-form-username').value = emp.username || '';
      document.getElementById('emp-form-gender').value = emp.gender || 'L';
      document.getElementById('emp-form-birth').value = emp.birth_of_date || '';
      document.getElementById('emp-form-phone').value = emp.phone || '';
      document.getElementById('emp-form-status').value = emp.status || 'active';
      document.getElementById('emp-form-password').value = '';
      const hintEl = document.getElementById('emp-form-password-hint');
      if (hintEl) hintEl.value = '';
    } else {
      if (this.titleEl) this.titleEl.textContent = 'Tambah Pegawai Baru';
      if (subtitleEl) subtitleEl.textContent = 'Lengkapi formulir untuk menambahkan pegawai baru ke dalam sistem';
      if (passwordStar) {
        passwordStar.textContent = '*';
        passwordStar.className = 'text-red-500';
      }
      if (passwordInput) passwordInput.placeholder = 'Password';
      document.getElementById('emp-form-id').value = '';
      document.getElementById('emp-form-name').value = '';
      document.getElementById('emp-form-username').value = '';
      document.getElementById('emp-form-gender').value = 'L';
      document.getElementById('emp-form-birth').value = '';
      document.getElementById('emp-form-phone').value = '';
      document.getElementById('emp-form-status').value = 'active';
      document.getElementById('emp-form-password').value = '';
      const hintEl = document.getElementById('emp-form-password-hint');
      if (hintEl) hintEl.value = '';
    }

    // Reset password toggle view
    if (passwordInput) passwordInput.type = 'password';
    const toggleBtn = document.getElementById('toggle-emp-form-password');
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
    if (this.modal) {
      this.clearErrors();
      this.modal.classList.remove('active');
      this.modal.style.removeProperty('display');
    }
  }

  async handleSave(e = null, apiServiceParam = null, employeeCacheParam = null, onSuccessParam = null) {
    if (e && e.preventDefault) e.preventDefault();
    if (this.isSubmitting) return;
    this.ensureElements();

    const idVal = document.getElementById('emp-form-id')?.value || '';
    const nameInput = document.getElementById('emp-form-name');
    const usernameInput = document.getElementById('emp-form-username');
    const genderInput = document.getElementById('emp-form-gender');
    const birthInput = document.getElementById('emp-form-birth');
    const phoneInput = document.getElementById('emp-form-phone');
    const statusInput = document.getElementById('emp-form-status');
    const passwordInput = document.getElementById('emp-form-password');
    const hintInput = document.getElementById('emp-form-password-hint');

    const name = (nameInput?.value || '').trim();
    const username = (usernameInput?.value || '').trim();
    const gender = (genderInput?.value || '').trim();
    const birth_of_date = (birthInput?.value || '').trim();
    const phone = (phoneInput?.value || '').trim();
    const status = statusInput?.value || 'active';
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

    // Validasi input required: nama lengkap, username, jenis kelamin, tanggal lahir, dan kata sandi
    if (!name) {
      markInvalid(nameInput, 'Nama Lengkap wajib diisi!');
    }
    if (!username) {
      markInvalid(usernameInput, 'Username wajib diisi!');
    }
    if (!gender) {
      markInvalid(genderInput, 'Jenis Kelamin wajib dipilih!');
    }
    if (!birth_of_date) {
      markInvalid(birthInput, 'Tanggal Lahir wajib diisi!');
    } else {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      const birthYear = parseInt(birth_of_date.substring(0, 4), 10);
      if (!dateRegex.test(birth_of_date) || isNaN(birthYear) || birthYear < 1900 || birthYear > 2100) {
        markInvalid(birthInput, 'Format tanggal tidak valid. Gunakan format YYYY-MM-DD.');
      }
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

    // Validasi Unik Username (Case-Insensitive)
    const cleanUsername = username.toLowerCase();
    const activeCache = employeeCacheParam || window.dashboardController?.employeeCache || [];
    const isDuplicate = activeCache.some(emp => {
      if (idVal && Number(emp.id) === Number(idVal)) {
        return false; // Pegawai yang sama saat proses edit
      }
      return emp.username && emp.username.toLowerCase() === cleanUsername;
    });

    if (isDuplicate || cleanUsername === 'admin') {
      markInvalid(usernameInput, `Username "${username}" sudah digunakan! Silakan pilih username lain.`);
      if (this.errEl) {
        this.errEl.textContent = errorMsg;
        this.errEl.classList.remove('hidden');
      }
      if (usernameInput) usernameInput.focus();
      return;
    }

    const saveBtn = document.getElementById('btn-save-emp');
    this.isSubmitting = true;
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = `<span>Menyimpan...</span>`;
    }

    const payload = {
      username,
      name,
      gender,
      birth_of_date,
      phone,
      status,
      password,
      password_hint: password_hint || null,
    };

    try {
      const service = apiServiceParam || this.apiService || ApiService;
      let res;
      if (idVal) {
        payload.id = Number(idVal);
        res = await service.updateEmployee(payload);
      } else {
        res = await service.createEmployee(payload);
      }

      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = `
          <svg class="w-4 h-4 text-black" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          <span>Simpan Data</span>
        `;
      }

      if (!res.success) {
        if (this.errEl) {
          this.errEl.textContent = res.error || 'Gagal menyimpan data pegawai.';
          this.errEl.classList.remove('hidden');
        }
        return;
      }

      // Catat penambahan pegawai baru ke log historis (grafik tidak akan berkurang jika dihapus)
      if (!idVal) {
        if (window.dashboardController) {
          window.dashboardController.recordEmployeeAddition();
        }
      }

      this.close();

      if (window.Swal) {
        const isLight = document.documentElement.classList.contains('light');
        Swal.fire({
          icon: 'success',
          title: 'Data employee berhasil di simpan',
          confirmButtonText: 'Selesai',
          confirmButtonColor: '#16a34a',
          background: isLight ? '#ffffff' : '#121214',
          color: isLight ? '#0f172a' : '#f5f5f5',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
            confirmButton: 'rounded-xl px-6 py-2.5 font-bold text-white'
          }
        });
      }

      const cb = onSuccessParam || this.onSaveSuccess;
      if (typeof cb === 'function') {
        await cb();
      } else if (window.dashboardController?.pegawaiTab) {
        await window.dashboardController.pegawaiTab.loadEmployees(
          window.dashboardController.pegawaiSearchQuery,
          window.dashboardController.pegawaiDateFilter,
          window.dashboardController.pegawaiPage
        );
        await window.dashboardController.loadSummary();
      }
    } catch (err) {
      console.error('[EmployeeModal] Gagal menyimpan data:', err);
      if (this.errEl) {
        this.errEl.textContent = err?.message || 'Terjadi kesalahan sistem saat menyimpan.';
        this.errEl.classList.remove('hidden');
      }
    } finally {
      this.isSubmitting = false;
      if (saveBtn) {
        saveBtn.disabled = false;
      }
    }
  }

  async handleDelete(id, employeeCache, apiService = null, onSuccess = null) {
    const numId = Number(id);
    const emp = (employeeCache || window.dashboardController?.employeeCache || []).find(e => Number(e.id) === numId)
      || window.dashboardController?.employeeMap?.get(numId);
    const empName = emp ? (emp.name || emp.nama || emp.username) : `ID #${numId}`;
    const safeEmpName = escapeHtml(empName);

    const confirmed = await showConfirmModal({
      title: 'Hapus Data Pegawai?',
      message: `Apakah Anda yakin ingin menghapus data pegawai <strong class="text-white">"${safeEmpName}"</strong>?<br><span class="text-xs text-red-400/90 mt-1.5 block">Seluruh data absensi pegawai ini juga akan dihapus.</span>`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      type: 'danger'
    });

    if (!confirmed) return;

    const service = apiService || this.apiService || ApiService;
    const res = await service.deleteEmployee(numId);
    if (!res.success) {
      if (window.Swal) {
        const isLight = document.documentElement.classList.contains('light');
        Swal.fire({
          icon: 'error',
          title: 'Gagal Menghapus',
          text: res.error || 'Gagal menghapus data pegawai.',
          background: isLight ? '#ffffff' : '#121214',
          color: isLight ? '#0f172a' : '#f5f5f5',
          confirmButtonColor: '#ef4444',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
            confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
          }
        });
      } else {
        alert(res.error || 'Gagal menghapus data pegawai.');
      }
      return;
    }

    if (window.Swal) {
      const isLight = document.documentElement.classList.contains('light');
      Swal.fire({
        icon: 'success',
        title: 'Pegawai Dihapus',
        text: `Data pegawai "${empName}" telah berhasil dihapus.`,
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
    }
  }
}

export const employeeModalController = new EmployeeModalController();
