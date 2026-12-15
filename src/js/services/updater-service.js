/**
 * In-App Auto Updater Service
 * Mengelola deteksi versi baru, SweetAlert2 konfirmasi, smooth toast notifikasi,
 * dan sinkronisasi visibilitas tombol Update di sidebar & login.
 */

import { ApiService } from '../api.js';
import Swal, { UpdateToast } from '../modules/toast.js';
import { APP_VERSION } from '../config.js';

class UpdaterService {
  constructor() {
    this.updateAvailable = false;
    this.latestVersion = APP_VERSION;
    this.downloadUrl = '';
    this.lastChecked = null;
    this.isDownloading = false;
    this.initialized = false;
  }

  /**
   * Inisialisasi service updater, dengarkan event Tauri, dan pasang event listener tombol
   */
  async init() {
    if (this.initialized) return;
    this.initialized = true;

    this.bindClickEvents();

    // Dengarkan event pembaruan dari worker latar belakang Rust
    try {
      if (typeof window !== 'undefined' && window.__TAURI__?.event?.listen) {
        window.__TAURI__.event.listen('update-status-changed', (event) => {
          if (event && event.payload) {
            this.handleStatusUpdate(event.payload);
          }
        });

        // Dengarkan event live progress unduhan installer
        window.__TAURI__.event.listen('update-download-progress', (event) => {
          if (event && event.payload) {
            this.handleDownloadProgress(event.payload);
          }
        });
      }
    } catch (_) {}

    // Ambil status cache awal dari backend
    try {
      const res = await ApiService.getUpdateSettings();
      if (res && res.success && res.data && res.data.cached_update_info) {
        this.handleStatusUpdate(res.data.cached_update_info);
      } else {
        this.applyVisibility();
      }
    } catch (_) {
      this.applyVisibility();
    }
  }

  /**
   * Pasang listener klik pada tombol update di sidebar & login
   */
  bindClickEvents() {
    const updateButtons = document.querySelectorAll('#btn-sidebar-update, #btn-login-update, .sidebar-update-link, .login-update-link');
    updateButtons.forEach((btn) => {
      if (btn._hasUpdateClickBound) return;
      btn._hasUpdateClickBound = true;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.handleUpdateClick();
      });
    });
  }

  /**
   * Tangani pembaruan data status dari backend Rust
   * @param {{ update_available: boolean, latest_version: string, download_url: string, last_checked?: string }} info 
   */
  handleStatusUpdate(info) {
    if (!info) return;
    this.updateAvailable = Boolean(info.update_available);
    if (info.latest_version) {
      this.latestVersion = info.latest_version;
    }
    if (info.download_url) {
      this.downloadUrl = info.download_url;
    }
    if (info.last_checked) {
      this.lastChecked = info.last_checked;
    }

    this.applyVisibility();
  }

  /**
   * Terapkan visibilitas tombol update di sidebar dan form login secara dinamis
   */
  applyVisibility() {
    const updateWrappers = document.querySelectorAll('.sidebar-update-link-wrapper');
    const updateButtons = document.querySelectorAll('#btn-sidebar-update, #btn-login-update, .sidebar-update-link, .login-update-link');

    const cleanLatest = (this.latestVersion || '').trim();
    const shouldShow = Boolean(
      this.updateAvailable &&
      cleanLatest !== '' &&
      cleanLatest !== APP_VERSION
    );

    if (shouldShow) {
      // Ada pembaruan: Munculkan tombol & update teksnya
      updateWrappers.forEach((w) => {
        w.classList.add('is-visible');
        w.style.setProperty('display', 'flex', 'important');
      });

      updateButtons.forEach((btn) => {
        btn.classList.add('is-visible');
        btn.style.setProperty('display', 'inline-block', 'important');
        btn.textContent = `Update Version ${cleanLatest}`;
        btn.setAttribute('title', `Unduh dan pasang pembaruan versi ${cleanLatest}`);
      });
    } else {
      // Tidak ada pembaruan: Sembunyikan tombol secara total
      updateWrappers.forEach((w) => {
        w.classList.remove('is-visible');
        w.style.setProperty('display', 'none', 'important');
      });

      updateButtons.forEach((btn) => {
        btn.classList.remove('is-visible');
        btn.style.setProperty('display', 'none', 'important');
        btn.textContent = '';
      });
    }
  }

  /**
   * Tampilkan toast ramping di kanan bawah dengan live filled progress bar
   */
  showDownloadProgressToast() {
    Swal.fire({
      toast: true,
      position: 'bottom-end',
      showConfirmButton: false,
      showCloseButton: false,
      timer: false,
      timerProgressBar: false,
      allowOutsideClick: false,
      showClass: {
        popup: 'swal2-toast-slide-in-right'
      },
      hideClass: {
        popup: 'swal2-toast-slide-out-right'
      },
      customClass: {
        popup: 'swal2-toast-download-progress'
      },
      didOpen: (toast) => {
        // Pastikan timer SweetAlert2 benar-benar mati
        if (typeof Swal.stopTimer === 'function') Swal.stopTimer();

        // Paksa bar benar-benar berada di 0% secara instan tanpa transisi mundur
        const bar = toast.querySelector('#dl-toast-bar');
        if (bar) {
          bar.style.transition = 'none';
          bar.style.width = '0%';
          void bar.offsetWidth; // Force synchronous reflow di 0%
          // Aktifkan transisi halus hanya untuk penambahan progres berikutnya
          requestAnimationFrame(() => {
            bar.style.transition = 'width 0.35s cubic-bezier(0.4, 0, 0.2, 1)';
          });
        }
      },
      html: `
        <div class="download-toast-content text-left w-full select-none" style="font-family: inherit;">
          <div class="flex items-center justify-between gap-2 mb-2">
            <div class="flex items-center gap-2">
              <svg class="w-3.5 h-3.5 text-zinc-400 animate-spin flex-shrink-0" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
              </svg>
              <span class="text-xs font-semibold text-zinc-100">Mengunduh Pembaruan</span>
            </div>
            <span id="dl-toast-percent" class="text-xs font-bold text-emerald-400 font-mono">0%</span>
          </div>
          
          <div class="dl-progress-track">
            <div id="dl-toast-bar" class="dl-progress-fill" style="width: 0%;"></div>
          </div>
          
          <div class="flex items-center justify-between mt-2 text-[10px] text-zinc-400 font-medium">
            <span id="dl-toast-bytes">0.0 MB / 0.0 MB</span>
            <span id="dl-toast-status" class="text-zinc-400">Menghubungkan...</span>
          </div>
        </div>
      `
    });
  }

  /**
   * Tangani pembaruan data real-time live progress dari backend Rust
   * @param {{ downloaded: number, total: number, percent: number, finished?: boolean }} payload 
   */
  handleDownloadProgress(payload) {
    if (!payload) return;
    const { downloaded = 0, total = 0, percent = 0, finished = false } = payload;

    const bar = document.getElementById('dl-toast-bar');
    const percentEl = document.getElementById('dl-toast-percent');
    const bytesEl = document.getElementById('dl-toast-bytes');
    const statusEl = document.getElementById('dl-toast-status');

    if (bar) bar.style.width = `${Math.min(100, Math.max(0, percent))}%`;
    if (percentEl) percentEl.textContent = `${percent}%`;

    if (bytesEl) {
      if (total > 0) {
        const dlMb = (downloaded / (1024 * 1024)).toFixed(1);
        const totMb = (total / (1024 * 1024)).toFixed(1);
        bytesEl.textContent = `${dlMb} MB / ${totMb} MB`;
      } else {
        const dlMb = (downloaded / (1024 * 1024)).toFixed(1);
        bytesEl.textContent = `${dlMb} MB`;
      }
    }

    if (statusEl) {
      if (finished || percent >= 100) {
        statusEl.textContent = 'Memulai pemasangan...';
        if (bar) bar.style.width = '100%';
        if (percentEl) percentEl.textContent = '100%';
      } else if (percent > 0) {
        statusEl.textContent = 'Mengunduh berkas...';
      }
    }
  }

  /**
   * Tangani klik tombol update: SweetAlert2 konfirmasi -> Background download -> Toast kanan bawah
   */
  async handleUpdateClick() {
    if (this.isDownloading) {
      UpdateToast.fire({
        title: 'Pembaruan sedang diunduh di latar belakang...',
      });
      return;
    }

    const versionText = this.latestVersion || 'terbaru';
    const result = await Swal.fire({
      title: 'Perbarui Aplikasi?',
      text: `Versi ${versionText} telah tersedia. Unduh dan perbarui sekarang?`,
      showCancelButton: true,
      confirmButtonText: 'Update Sekarang',
      cancelButtonText: 'Batal',
      reverseButtons: true,
      background: '#18181B',
      color: '#FFFFFF',
      confirmButtonColor: '#2563EB',
      cancelButtonColor: '#27272A',
    });

    if (result.isConfirmed) {
      this.isDownloading = true;

      // Munculkan toast filled live progress bar di kanan bawah
      this.showDownloadProgressToast();

      // Simulasi progress untuk lingkungan browser preview
      let mockInterval = null;
      if (typeof window === 'undefined' || !window.__TAURI__) {
        let p = 0;
        mockInterval = setInterval(() => {
          p += 10;
          this.handleDownloadProgress({
            downloaded: p * 392396,
            total: 3923968,
            percent: Math.min(100, p),
            finished: p >= 100
          });
          if (p >= 100) {
            clearInterval(mockInterval);
          }
        }, 200);
      }

      try {
        if (!this.downloadUrl) {
          const checkRes = await ApiService.checkUpdate(false);
          if (checkRes && checkRes.success && checkRes.data && checkRes.data.download_url) {
            this.handleStatusUpdate(checkRes.data);
          }
        }
        const res = await ApiService.downloadAndInstallUpdate(this.downloadUrl);
        if (!res || !res.success) {
          if (mockInterval) clearInterval(mockInterval);
          this.isDownloading = false;
          Swal.close();
          Swal.fire({
            title: 'Gagal Memperbarui',
            text: res?.error || 'Terjadi kesalahan saat mengunduh berkas installer.',
            icon: 'error',
            background: '#18181B',
            color: '#FFFFFF',
          });
        }
      } catch (err) {
        if (mockInterval) clearInterval(mockInterval);
        this.isDownloading = false;
        Swal.close();
        console.error('[UpdaterService] Gagal menjalankan update:', err);
      }
    }
  }

  /**
   * Pengecekan manual dari tombol di Tab Settings
   */
  async checkUpdateManual() {
    try {
      const res = await ApiService.checkUpdate(true);
      if (res && res.success && res.data) {
        this.handleStatusUpdate(res.data);
        return { success: true, data: res.data };
      }
      return { success: false, error: res?.error || 'Gagal memeriksa pembaruan.' };
    } catch (err) {
      return { success: false, error: err?.message || 'Koneksi ke server gagal.' };
    }
  }
}

export const updaterService = new UpdaterService();
if (typeof window !== 'undefined') {
  window.updaterService = updaterService;
}
