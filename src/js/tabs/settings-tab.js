/**
 * Admin Settings Tab Controller
 * Mengelola tab Pengaturan Aplikasi (Settings), interval auto-update,
 * URL server endpoint, dan tombol pemeriksaan update manual.
 */

import { ApiService } from '../api.js';
import { updaterService } from '../services/updater-service.js';
import Swal, { Toast } from '../modules/toast.js';
import { APP_VERSION } from '../config.js';
import { formatFullIndoDateTime } from '../modules/utils.js';

export class SettingsTab {
  constructor(dashboard) {
    this.dashboard = dashboard;
    this.currentSettings = null;
    this.isChecking = false;
    this.isSaving = false;
  }

  /**
   * Inisialisasi event listener form dan tombol pada tab settings
   */
  bindEvents() {
    const form = document.getElementById('form-settings-update');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSaveSettings();
      });
    }

    const btnCheckUpdate = document.getElementById('btn-settings-check-update');
    if (btnCheckUpdate) {
      btnCheckUpdate.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleManualCheckUpdate();
      });
    }
  }

  /**
   * Muat data pengaturan saat tab Settings aktif
   */
  async loadSettings() {
    try {
      const res = await ApiService.getUpdateSettings();
      if (res && res.success && res.data) {
        this.currentSettings = res.data;
        this.renderSettingsForm(res.data);
      }
    } catch (err) {
      console.error('[SettingsTab] Gagal memuat pengaturan:', err);
    }
  }

  /**
   * Render nilai form input dan kartu status
   * @param {any} data 
   */
  renderSettingsForm(data) {
    const inputInterval = /** @type {HTMLInputElement} */ (document.getElementById('input-setting-interval'));
    const badgeVersion = document.getElementById('settings-current-version-badge');
    const badgeStatus = document.getElementById('settings-update-status-badge');
    const textLastChecked = document.getElementById('settings-last-checked-text');

    if (inputInterval) inputInterval.value = String(data.check_interval_minutes || 60);

    if (badgeVersion) {
      badgeVersion.textContent = `V.${APP_VERSION}`;
    }

    const updateInfo = data.cached_update_info || {};
    if (badgeStatus) {
      if (updateInfo.update_available && updateInfo.latest_version && updateInfo.latest_version !== APP_VERSION) {
        badgeStatus.className = 'text-xs font-medium text-blue-400';
        badgeStatus.textContent = `Pembaruan Tersedia (V.${updateInfo.latest_version})`;
      } else {
        badgeStatus.className = 'text-xs font-medium text-emerald-400';
        badgeStatus.textContent = 'Versi Terbaru';
      }
    }

    if (textLastChecked) {
      if (data.last_update_check) {
        textLastChecked.textContent = formatFullIndoDateTime(data.last_update_check) || data.last_update_check;
      } else {
        textLastChecked.textContent = 'Belum pernah diperiksa';
      }
    }
  }

  /**
   * Tangani penyimpanan konfigurasi
   */
  async handleSaveSettings() {
    if (this.isSaving) return;

    const inputInterval = /** @type {HTMLInputElement} */ (document.getElementById('input-setting-interval'));
    const btnSave = document.getElementById('btn-save-settings');

    const intervalVal = parseInt(inputInterval?.value || '60', 10);
    if (isNaN(intervalVal) || intervalVal < 1) {
      Swal.fire({
        icon: 'error',
        title: 'Input Tidak Valid',
        text: 'Interval pengecekan minimal 1 menit.',
        background: '#18181B',
        color: '#FFFFFF',
        confirmButtonColor: '#2563EB',
      });
      return;
    }

    const payload = {
      check_interval_minutes: intervalVal
    };

    this.isSaving = true;
    if (btnSave) {
      btnSave.classList.add('opacity-70', 'cursor-not-allowed');
      btnSave.textContent = 'Menyimpan...';
    }

    try {
      const res = await ApiService.saveUpdateSettings(payload);
      if (res && res.success) {
        Swal.fire({
          icon: 'success',
          title: 'Berhasil Disimpan',
          text: 'Pengaturan pembaruan berhasil disimpan.',
          timer: 2000,
          showConfirmButton: false,
          background: '#18181B',
          color: '#FFFFFF',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl'
          }
        });
      } else {
        Swal.fire({
          icon: 'error',
          title: 'Gagal Menyimpan',
          text: res?.error || 'Gagal menyimpan pengaturan.',
          background: '#18181B',
          color: '#FFFFFF',
          confirmButtonColor: '#2563EB',
        });
      }
    } catch (err) {
      Swal.fire({
        icon: 'error',
        title: 'Kesalahan Sistem',
        text: err?.message || 'Terjadi kesalahan sistem saat menyimpan pengaturan.',
        background: '#18181B',
        color: '#FFFFFF',
        confirmButtonColor: '#2563EB',
      });
    } finally {
      this.isSaving = false;
      if (btnSave) {
        btnSave.classList.remove('opacity-70', 'cursor-not-allowed');
        btnSave.textContent = 'Simpan Pengaturan';
      }
    }
  }

  /**
   * Tangani pemeriksaan update manual
   */
  async handleManualCheckUpdate() {
    if (this.isChecking) return;
    this.isChecking = true;

    const btnCheck = document.getElementById('btn-settings-check-update');

    if (btnCheck) {
      btnCheck.classList.add('opacity-70', 'cursor-not-allowed');
      btnCheck.textContent = 'Memeriksa...';
    }

    try {
      const res = await updaterService.checkUpdateManual();
      const textLastChecked = document.getElementById('settings-last-checked-text');
      if (textLastChecked) {
        textLastChecked.textContent = 'Baru saja';
      }

      if (res.success && res.data) {
        const info = res.data;
        const badgeStatus = document.getElementById('settings-update-status-badge');
        if (badgeStatus) {
          if (info.update_available && info.latest_version && info.latest_version !== APP_VERSION) {
            badgeStatus.className = 'text-sm font-medium text-blue-400';
            badgeStatus.textContent = `Pembaruan Tersedia (V.${info.latest_version})`;
          } else {
            badgeStatus.className = 'text-sm font-medium text-emerald-400';
            badgeStatus.textContent = 'Versi Terbaru';
          }
        }

        if (info.update_available) {
          Swal.fire({
            title: 'Pembaruan Tersedia!',
            text: `Versi ${info.latest_version} telah tersedia untuk diunduh. Tautan update di sidebar telah dimunculkan.`,
            icon: 'info',
            background: '#18181B',
            color: '#FFFFFF',
            confirmButtonColor: '#2563EB',
          });
        } else {
          Toast.fire({
            icon: 'success',
            title: `Aplikasi sudah menggunakan versi terbaru (V.${APP_VERSION}).`,
          });
        }
      } else {
        Toast.fire({
          icon: 'info',
          title: res.error || 'Server pembaruan sedang tidak merespons.',
        });
      }
    } catch (err) {
      Toast.fire({
        icon: 'error',
        title: err?.message || 'Gagal memeriksa pembaruan.',
      });
    } finally {
      this.isChecking = false;
      if (btnCheck) {
        btnCheck.classList.remove('opacity-70', 'cursor-not-allowed');
        btnCheck.textContent = 'Check Update Sekarang';
      }
    }
  }
}
