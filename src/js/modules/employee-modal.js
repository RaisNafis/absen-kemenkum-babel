/**
 * Employee Modal Form Module (Master Data Pegawai CRUD)
 */
import { showConfirmModal } from './confirm-modal.js';

export class EmployeeModalController {
  constructor() {
    this.modal = null;
    this.titleEl = null;
    this.errEl = null;
  }

  ensureElements() {
    this.modal = document.getElementById('employee-modal');
    this.titleEl = document.getElementById('employee-modal-title');
    this.errEl = document.getElementById('emp-form-error');
  }

  open(emp = null) {
    this.ensureElements();
    if (!this.modal) return;

    if (this.errEl) {
      this.errEl.textContent = '';
      this.errEl.classList.add('hidden');
    }

    const subtitleEl = document.getElementById('employee-modal-subtitle');

    if (emp) {
      if (this.titleEl) this.titleEl.textContent = 'Edit Data Pegawai';
      if (subtitleEl) subtitleEl.textContent = 'Kelola data pegawai dan hak akses akun absensi';
      document.getElementById('emp-form-id').value = emp.id || '';
      document.getElementById('emp-form-name').value = emp.name || '';
      document.getElementById('emp-form-username').value = emp.username || '';
      document.getElementById('emp-form-gender').value = emp.gender || 'L';
      document.getElementById('emp-form-birth').value = emp.birth_of_date || '';
      document.getElementById('emp-form-phone').value = emp.phone || '';
      document.getElementById('emp-form-status').value = emp.status || 'active';
      document.getElementById('emp-form-password').value = '';
      const hintEl = document.getElementById('emp-form-password-hint');
      if (hintEl) hintEl.value = emp.password_hint || '';
    } else {
      if (this.titleEl) this.titleEl.textContent = 'Tambah Pegawai Baru';
      if (subtitleEl) subtitleEl.textContent = 'Lengkapi formulir untuk menambahkan pegawai baru ke dalam sistem';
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

    this.modal.classList.add('active');
  }

  close() {
    this.ensureElements();
    if (this.modal) this.modal.classList.remove('active');
  }

  async handleSave(e, ApiService, employeeCache, onSuccess) {
    e.preventDefault();
    this.ensureElements();

    const idVal = document.getElementById('emp-form-id').value;
    const name = document.getElementById('emp-form-name').value.trim();
    const username = document.getElementById('emp-form-username').value.trim();
    const gender = document.getElementById('emp-form-gender').value;
    const birth_of_date = document.getElementById('emp-form-birth').value;
    const phone = document.getElementById('emp-form-phone').value.trim();
    const status = document.getElementById('emp-form-status').value;
    const password = document.getElementById('emp-form-password').value;
    const password_hint = (document.getElementById('emp-form-password-hint')?.value || '').trim();

    if (!name || !username) {
      if (this.errEl) {
        this.errEl.textContent = 'Nama Lengkap dan Username wajib diisi!';
        this.errEl.classList.remove('hidden');
      }
      return;
    }

    // Validasi Unik Username (Case-Insensitive)
    const cleanUsername = username.toLowerCase();
    const isDuplicate = (employeeCache || []).some(emp => {
      if (idVal && Number(emp.id) === Number(idVal)) {
        return false; // Pegawai yang sama saat proses edit
      }
      return emp.username && emp.username.toLowerCase() === cleanUsername;
    });

    if (isDuplicate || cleanUsername === 'admin') {
      if (this.errEl) {
        this.errEl.textContent = `Username "${username}" sudah digunakan! Silakan pilih username lain.`;
        this.errEl.classList.remove('hidden');
      }
      return;
    }

    const saveBtn = document.getElementById('btn-save-emp');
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

    let res;
    if (idVal) {
      payload.id = Number(idVal);
      res = await ApiService.updateEmployee(payload);
    } else {
      res = await ApiService.createEmployee(payload);
    }

    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = `
        <svg class="w-4 h-4 text-[#121212]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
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
          confirmButton: 'rounded-xl px-6 py-2.5 font-bold text-white'
        }
      });
    }

    if (typeof onSuccess === 'function') {
      await onSuccess();
    }
  }

  async handleDelete(id, employeeCache, ApiService, onSuccess) {
    const emp = (employeeCache || []).find(e => e.id === id);
    const empName = emp ? emp.name : `ID #${id}`;

    const confirmed = await showConfirmModal({
      title: 'Hapus Data Pegawai?',
      message: `Apakah Anda yakin ingin menghapus data pegawai <strong class="text-white">"${empName}"</strong>?<br><span class="text-xs text-red-400/90 mt-1.5 block">Seluruh data absensi pegawai ini juga akan dihapus.</span>`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      type: 'danger'
    });

    if (!confirmed) return;

    const res = await ApiService.deleteEmployee(id);
    if (!res.success) {
      if (window.Swal) {
        const isLight = document.documentElement.classList.contains('light');
        Swal.fire({
          icon: 'error',
          title: 'Gagal Menghapus',
          text: res.error || 'Gagal menghapus data pegawai.',
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          confirmButtonColor: '#ef4444',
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

    if (typeof onSuccess === 'function') {
      await onSuccess();
    }
  }
}

export const employeeModalController = new EmployeeModalController();
