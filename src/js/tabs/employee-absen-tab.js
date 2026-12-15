/**
 * Employee Absen Tab Module
 * Mengelola antarmuka presensi pegawai (Employee):
 * webcam HTML5 video stream, capture snapshot (Blob), aturan jam buka masuk (06:00) & pulang (16:00),
 * deteksi keterlambatan (> 07:30), banner notifikasi, pencatatan absensi via IPC,
 * tabel kehadiran hari ini, dan tabel riwayat pribadi 30 hari terakhir.
 */

import { ApiService } from '../api.js';
import { formatAbsenDateTime, formatTimeToAmPm, escapeHtml } from '../modules/utils.js';
import { renderPaginationControls } from '../modules/pagination.js';
import Swal, { Toast } from '../modules/toast.js';

const shortWeekdayFormatter = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
const shortMonthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'short' });

export class EmployeeAbsenTab {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
    const now = new Date();
    this.calendarYear = now.getFullYear();
    this.calendarMonth = now.getMonth();
    this._calendarEventsBound = false;
  }

  /**
   * Inisialisasi streaming kamera webcam HTML5 (Lazy Loaded)
   */
  async initCamera() {
    const { getCameraService } = await import('../dashboard.js');
    const cam = await getCameraService();
    await cam.initCamera(
      document.getElementById('camera-video-stream'),
      document.getElementById('camera-fallback'),
      document.getElementById('camera-fallback-msg')
    );
    this.dashboard.cameraStream = cam.stream;
  }

  /**
   * Tampilkan fallback jika webcam tidak tersedia
   * @param {string} msg
   */
  async showCameraFallback(msg) {
    const { getCameraService } = await import('../dashboard.js');
    const cam = await getCameraService();
    cam.showFallback(
      document.getElementById('camera-fallback'),
      document.getElementById('camera-fallback-msg'),
      msg
    );
  }

  /**
   * Hentikan streaming kamera webcam
   */
  async stopCamera() {
    const { getCameraService } = await import('../dashboard.js');
    const cam = await getCameraService();
    if (cam) {
      cam.stopCamera();
    }
    this.dashboard.cameraStream = null;
  }

  /**
   * Menangkap snapshot foto kamera secara asinkron sebagai binary Blob
   */
  async captureCameraBlob() {
    const { getCameraService } = await import('../dashboard.js');
    const cam = await getCameraService();
    return await cam.captureBlob(
      document.getElementById('camera-video-stream'),
      document.getElementById('camera-snapshot-canvas'),
      0.7
    );
  }

  /**
   * Menangkap snapshot foto dari elemen video kamera (Wrapper kompatibilitas)
   */
  async captureCameraFrame() {
    const { getCameraService } = await import('../dashboard.js');
    const cam = await getCameraService();
    return await cam.captureFrame(
      document.getElementById('camera-video-stream'),
      document.getElementById('camera-snapshot-canvas')
    );
  }

  /**
   * Memeriksa keterlambatan absensi datang (hanya terlambat jika waktu absen > 07:30)
   * Sesuai ketentuan: jam 07:30 atau sebelumnya adalah Tepat Waktu; lewat dari 07:30 baru Terlambat.
   * @param {string} jamAbsenStr
   * @param {string} [createdAtStr]
   * @param {string} [statusKehadiran]
   * @returns {boolean}
   */
  isLateMasuk(jamAbsenStr, createdAtStr = null, statusKehadiran = null) {
    // 1. Prioritas Utama: Evaluasi dari jamAbsenStr aktual (misal: "07:25:00", "07:25", "11/21/2026 07:25 AM", "09:22 AM")
    if (jamAbsenStr && typeof jamAbsenStr === 'string' && jamAbsenStr.trim() !== '' && jamAbsenStr.trim() !== '-') {
      const cleanStr = jamAbsenStr.trim();

      // Cek apakah ada waktu dengan AM/PM (misal: "09:22 AM", "11/22/2026 09:22 AM")
      const ampmMatch = cleanStr.match(/(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(AM|PM)/i);
      if (ampmMatch) {
        let hour = parseInt(ampmMatch[1], 10);
        const min = parseInt(ampmMatch[2], 10);
        const isPM = ampmMatch[3].toUpperCase() === 'PM';
        const isAM = ampmMatch[3].toUpperCase() === 'AM';

        if (isPM && hour < 12) hour += 12;
        if (isAM && hour === 12) hour = 0;

        const totalMinutes = hour * 60 + min;
        const thresholdMinutes = 7 * 60 + 30; // Batas jam 07:30 = 450 menit

        return totalMinutes > thresholdMinutes;
      }

      // Cek format 24 jam (misal: "07:25:00", "07:25", "2026-11-21 07:25:00", "09:22:15")
      const time24Match = cleanStr.match(/(?:^|\s|T)(\d{1,2})[:.](\d{2})(?::\d{2})?(?:$|\s)/);
      if (time24Match) {
        const hour = parseInt(time24Match[1], 10);
        const min = parseInt(time24Match[2], 10);
        const totalMinutes = hour * 60 + min;
        const thresholdMinutes = 7 * 60 + 30; // Batas jam 07:30 = 450 menit

        return totalMinutes > thresholdMinutes;
      }
    }

    // 2. Evaluasi dari createdAtStr jika jamAbsenStr tidak dapat diparsing
    if (createdAtStr && typeof createdAtStr === 'string' && createdAtStr.length >= 16) {
      const timePart = createdAtStr.substring(11, 16).replace('.', ':');
      if (/^\d{2}:\d{2}$/.test(timePart)) {
        return timePart > '07:30';
      }
    }

    // 3. Fallback: jika format waktu tidak ditemukan, cek apakah status eksplisit menyebut telat/terlambat
    if (statusKehadiran && typeof statusKehadiran === 'string') {
      const s = statusKehadiran.toLowerCase();
      if (s.includes('telat') || s.includes('terlambat')) return true;
      if (s === 'tepat waktu' || s.includes('tepat')) return false;
    }

    return false;
  }

  /**
   * Render HTML item status Absen Datang pada banner status
   * @param {any} myRecord
   * @param {string} masukTime
   */
  getAbsenDatangBannerHtml(myRecord, masukTime) {
    const isLate = this.isLateMasuk(
      myRecord?.jam_absen_masuk || masukTime,
      myRecord?.createdAt,
      myRecord?.status_kehadiran || myRecord?.status
    );
    const lateSuffix = isLate ? ' <span class="text-red-500 font-medium">(Terlambat)</span>' : '';

    return `
      <div class="flex items-center gap-2 text-xs md:text-sm">
        <svg class="w-4 h-4 text-emerald-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span class="font-normal text-slate-800 dark:text-[#F5F5F5] tracking-normal text-left">Absen Datang - ${masukTime}${lateSuffix}</span>
      </div>
    `;
  }

  /**
   * Render HTML item status Absen Pulang pada banner status
   * @param {string} pulangTime
   */
  getAbsenPulangBannerHtml(pulangTime) {
    return `
      <div class="flex items-center gap-2 text-xs md:text-sm">
        <svg class="w-4 h-4 text-emerald-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span class="font-normal text-slate-800 dark:text-[#F5F5F5] tracking-normal text-left">Absen Pulang - ${pulangTime}</span>
      </div>
    `;
  }

  /**
   * Render HTML warning text untuk Absen Pulang
   * @param {boolean} isAfter16
   */
  getAbsenWarningPulangHtml(isAfter16 = false) {
    if (isAfter16) {
      return `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span class="font-normal text-slate-800 dark:text-white tracking-normal text-left">Waktunya Absen Pulang</span>
        </div>
      `;
    }
    return '';
  }

  /**
   * Mengambil record absensi hari ini milik user yang sedang aktif secara aman & konsisten
   * @returns {any|null}
   */
  getTodayMyRecord() {
    if (!this.dashboard.currentUser) return null;
    const today = this.dashboard.selectedDate || this.dashboard.getTodayDateString();
    const empId = Number(this.dashboard.currentUser.id || 1);
    const username = String(this.dashboard.currentUser.username || '').toLowerCase().trim();

    // 1. Cek myAttendanceCache (sumber data definitif dari database untuk sesi pegawai)
    if (Array.isArray(this.dashboard.myAttendanceCache)) {
      const found = this.dashboard.myAttendanceCache.find(a => {
        if (!a) return false;
        const aId = Number(a.employee_id || a.employeeId);
        const aUser = String(a.employee_username || a.username || '').toLowerCase().trim();
        const matchUser = (empId && aId === empId) || (username && aUser === username);
        const aDate = (a._dateKey || a.createdAt || a.created_at || a.tanggal || '').slice(0, 10).replace(/\//g, '-');
        return matchUser && aDate === today;
      });
      // Jika myAttendanceCache sudah di-load dari server, hasilnya adalah status aktual di database
      return found || null;
    }

    // 2. Cek todayAttendanceMap jika myAttendanceCache belum di-load
    if (this.dashboard.todayAttendanceMap && this.dashboard.todayAttendanceMap.has(empId)) {
      const rec = this.dashboard.todayAttendanceMap.get(empId);
      const rDate = (rec?._dateKey || rec?.createdAt || rec?.created_at || rec?.tanggal || '').slice(0, 10).replace(/\//g, '-');
      if (rDate === today) {
        return rec;
      }
    }

    // 3. Fallback ke attendanceCache umum jika tersedia
    if (Array.isArray(this.dashboard.attendanceCache) && this.dashboard.attendanceCache.length > 0) {
      const foundInGeneral = this.dashboard.attendanceCache.find(a => {
        if (!a) return false;
        const aId = Number(a.employee_id || a.employeeId);
        const aUser = String(a.employee_username || a.username || '').toLowerCase().trim();
        const matchUser = (empId && aId === empId) || (username && aUser === username);
        const aDate = (a._dateKey || a.createdAt || a.created_at || a.tanggal || '').slice(0, 10).replace(/\//g, '-');
        return matchUser && aDate === today;
      });
      if (foundInGeneral) return foundInGeneral;
    }

    return null;
  }

  /**
   * Periksa aturan jam dan status tombol Absen Sekarang
   * @param {boolean} [force]
   */
  updateEmployeeAbsenStatus(force = false) {
    if (!this.dashboard.currentUser) return;

    const btnAbsen = document.getElementById('btn-absen-sekarang');
    if (!btnAbsen) return;

    const currentHour = this.dashboard.simulatedHour !== null ? this.dashboard.simulatedHour : new Date().getHours();
    const isBefore6 = currentHour < 6;
    const isAfter16 = currentHour >= 16;
    const today = this.dashboard.selectedDate || this.dashboard.getTodayDateString();

    if (this._lastEmployeeTodayDate && this._lastEmployeeTodayDate !== today) {
      this.renderEmpTodayTable();
    }
    this._lastEmployeeTodayDate = today;

    const myRecord = this.getTodayMyRecord();

    const hasMasuk = Boolean(myRecord && myRecord.jam_absen_masuk && myRecord.jam_absen_masuk !== '-');
    const hasPulang = Boolean(myRecord && myRecord.jam_absen_pulang && myRecord.jam_absen_pulang !== '-' && myRecord.jam_absen_pulang !== 'Belum Pulang');

    const stateKey = `${this.dashboard.currentUser.id || ''}|${today}|${hasMasuk}|${hasPulang}|${isBefore6}|${isAfter16}|${myRecord?.jam_absen_masuk || ''}|${myRecord?.jam_absen_pulang || ''}|${myRecord?.status || ''}`;

    if (!force && this.dashboard._lastEmployeeAbsenStateKey === stateKey) {
      return;
    }
    this.dashboard._lastEmployeeAbsenStateKey = stateKey;

    const btnText = document.getElementById('btn-absen-text');
    const phaseTitle = document.getElementById('absen-phase-title');
    const phaseDesc = document.getElementById('absen-phase-desc');
    const statusIcon = document.getElementById('absen-status-icon');
    const statusBanner = document.getElementById('absen-status-banner');

    btnAbsen.classList.remove('btn-pulang-mode');

    // KASUS 1: SUDAH ABSEN PULANG (SELESAI)
    if (hasPulang) {
      const masukTime = hasMasuk ? formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_masuk) : null;
      const pulangTime = formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_pulang);

      if (statusBanner) {
        statusBanner.style.display = 'flex';
        let bannerHtml = '';
        if (hasMasuk) {
          bannerHtml += this.getAbsenDatangBannerHtml(myRecord, masukTime);
        } else {
          bannerHtml += `
            <div class="flex items-center gap-2 text-xs md:text-sm">
              <svg class="w-4 h-4 text-red-500 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
              <span class="font-medium text-red-500 tracking-normal text-left">Tidak Absen datang</span>
            </div>
          `;
        }
        bannerHtml += this.getAbsenPulangBannerHtml(pulangTime);
        statusBanner.innerHTML = bannerHtml;
      }

      btnAbsen.style.display = 'flex';
      btnAbsen.disabled = true;
      btnAbsen.classList.add('btn-absen-disabled');
      if (btnText) btnText.textContent = 'Absen Selesai';

      if (phaseTitle) phaseTitle.textContent = 'Absen Hari Ini Lengkap & Selesai';
      if (phaseDesc) phaseDesc.textContent = `Anda telah mencatat kepulangan (${myRecord.jam_absen_pulang}). Terima kasih!`;
      if (statusIcon) {
        statusIcon.innerHTML = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
            <polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
        `;
      }
      return;
    }

    // KASUS 2: SUDAH ABSEN MASUK TAPI BELUM ABSEN PULANG
    if (hasMasuk) {
      const masukTime = formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_masuk);
      if (statusBanner) {
        statusBanner.style.display = 'flex';
        let bannerHtml = this.getAbsenDatangBannerHtml(myRecord, masukTime);
        bannerHtml += this.getAbsenWarningPulangHtml(isAfter16);
        statusBanner.innerHTML = bannerHtml;
      }

      btnAbsen.style.display = 'flex';
      if (isAfter16) {
        btnAbsen.disabled = false;
        btnAbsen.classList.remove('btn-absen-disabled');
        btnAbsen.classList.add('btn-pulang-mode');
        if (btnText) btnText.textContent = 'Absen Pulang';

        if (phaseTitle) phaseTitle.textContent = 'Waktunya Absensi Pulang';
        if (phaseDesc) phaseDesc.textContent = 'Waktu kerja telah berakhir. Silakan rekam foto kepulangan Anda.';
        if (statusIcon) {
          statusIcon.innerHTML = `
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
              <polyline points="16 17 21 12 16 7"></polyline>
              <line x1="21" y1="12" x2="9" y2="12"></line>
            </svg>
          `;
        }
      } else {
        btnAbsen.disabled = true;
        btnAbsen.classList.add('btn-absen-disabled');
        btnAbsen.classList.remove('btn-pulang-mode');
        if (btnText) btnText.textContent = 'Absen Pulang (16:00 WIB)';

        if (phaseTitle) phaseTitle.textContent = 'Absensi Masuk Berhasil Dicatat';
        if (phaseDesc) phaseDesc.textContent = `Anda telah absen masuk (${myRecord.jam_absen_masuk}). Absen pulang dibuka pukul 16:00 WIB.`;
        if (statusIcon) {
          statusIcon.innerHTML = `
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          `;
        }
      }
      return;
    }

    // KASUS 3: BELUM ABSEN MASUK DAN SUDAH JAM 4 SORE KE ATAS (>= 16:00)
    if (isAfter16) {
      if (statusBanner) {
        statusBanner.style.display = 'flex';
        statusBanner.innerHTML = `
          <div class="flex items-center gap-2 text-xs md:text-sm">
            <svg class="w-4 h-4 text-red-500 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
            <span class="font-medium text-red-500 tracking-normal text-left">Tidak Absen datang</span>
          </div>
        `;
      }

      btnAbsen.style.display = 'flex';
      btnAbsen.disabled = false;
      btnAbsen.classList.remove('btn-absen-disabled');
      btnAbsen.classList.add('btn-pulang-mode');
      if (btnText) btnText.textContent = 'Absen Pulang';

      if (phaseTitle) phaseTitle.textContent = 'Waktunya Absensi Pulang';
      if (phaseDesc) phaseDesc.textContent = 'Waktu kerja telah berakhir. Silakan rekam foto kepulangan Anda.';
      if (statusIcon) {
        statusIcon.innerHTML = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
            <polyline points="16 17 21 12 16 7"></polyline>
            <line x1="21" y1="12" x2="9" y2="12"></line>
          </svg>
        `;
      }
      return;
    }

    // KASUS 4: SEBELUM JAM 6 PAGI (< 06:00, misal jam 00:00 - 05:59) DAN BELUM ABSEN MASUK
    if (currentHour < 6) {
      if (statusBanner) {
        statusBanner.style.display = 'flex';
        statusBanner.innerHTML = `
          <div class="flex items-center gap-2 text-xs md:text-sm">
            <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="8" x2="12" y2="12"></line>
              <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
            <span class="font-normal text-slate-800 dark:text-white tracking-normal text-left">Absen Datang Belum Dibuka <span class="text-amber-400 font-medium">(Dibuka Pukul 06:00)</span></span>
          </div>
        `;
      }

      btnAbsen.style.display = 'flex';
      btnAbsen.disabled = true;
      btnAbsen.classList.add('btn-absen-disabled');
      btnAbsen.classList.remove('btn-pulang-mode');
      if (btnText) btnText.textContent = 'Absen Datang';

      if (phaseTitle) phaseTitle.textContent = 'Absen Datang Belum Dibuka';
      if (phaseDesc) phaseDesc.textContent = 'Perekaman kehadiran masuk baru dibuka pukul 06:00 WIB.';
      if (statusIcon) {
        statusIcon.innerHTML = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>
        `;
      }
      return;
    }

    // KASUS 5: JAM 06:00 - 15:59 DAN BELUM ABSEN MASUK
    if (statusBanner) {
      statusBanner.style.display = 'none';
      statusBanner.innerHTML = '';
    }

    btnAbsen.style.display = 'flex';
    btnAbsen.disabled = false;
    btnAbsen.classList.remove('btn-absen-disabled');
    btnAbsen.classList.remove('btn-pulang-mode');
    if (btnText) btnText.textContent = 'Absen Datang';

    if (phaseTitle) phaseTitle.textContent = 'Waktunya Absensi Datang';
    if (phaseDesc) phaseDesc.textContent = 'Posisikan wajah Anda tepat di dalam bingkai kamera.';
    if (statusIcon) {
      statusIcon.innerHTML = `
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path>
          <polyline points="10 17 15 12 10 7"></polyline>
          <line x1="15" y1="12" x2="3" y2="12"></line>
        </svg>
      `;
    }
  }

  /**
   * Menangani klik tombol "Absensi Datang" / "Absensi Pulang"
   */
  async handleAbsenSekarangClick() {
    const btn = document.getElementById('btn-absen-sekarang');
    const btnText = document.getElementById('btn-absen-text');
    if (!btn) return;

    if (btn.disabled || btn.classList.contains('btn-absen-disabled') || btn.dataset.processing === 'true') return;

    const today = this.dashboard.selectedDate || this.dashboard.getTodayDateString();
    const empId = Number(this.dashboard.currentUser.id || 1);
    const myRecord = this.getTodayMyRecord();

    const hasMasuk = Boolean(myRecord && myRecord.jam_absen_masuk && myRecord.jam_absen_masuk !== '-');
    const hasPulang = Boolean(myRecord && myRecord.jam_absen_pulang && myRecord.jam_absen_pulang !== '-' && myRecord.jam_absen_pulang !== 'Belum Pulang');

    const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);

    if (hasPulang) {
      if (swalObj) {
        const isLight = document.documentElement.classList.contains('light');
        await swalObj.fire({
          icon: 'info',
          title: 'Absen Hari Ini Selesai',
          text: 'Anda telah mencatat kehadiran masuk dan kepulangan untuk hari ini. Terima kasih!',
          confirmButtonText: 'Selesai',
          confirmButtonColor: '#3b82f6',
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
            confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
          }
        });
      } else {
        alert('Anda telah menyelesaikan absen hari ini.');
      }
      return;
    }

    const currentHour = this.dashboard.simulatedHour !== null ? this.dashboard.simulatedHour : new Date().getHours();

    let tipe;
    if (hasMasuk) {
      if (currentHour < 16) {
        if (swalObj) {
          const isLight = document.documentElement.classList.contains('light');
          await swalObj.fire({
            icon: 'info',
            title: 'Absen Pulang Belum Dibuka',
            text: 'Absen pulang hanya dapat dilakukan mulai pukul 16:00 WIB (04:00 PM).',
            confirmButtonText: 'Mengerti',
            confirmButtonColor: '#3b82f6',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        }
        return;
      }
      tipe = 'pulang';
    } else {
      if (currentHour >= 16) {
        tipe = 'pulang';
      } else if (currentHour < 6) {
        if (swalObj) {
          const isLight = document.documentElement.classList.contains('light');
          await swalObj.fire({
            icon: 'info',
            title: 'Absen Belum Dibuka',
            text: 'Perekaman kehadiran magang baru dibuka pukul 06:00 WIB.',
            confirmButtonText: 'Mengerti',
            confirmButtonColor: '#3b82f6',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        }
        return;
      } else {
        tipe = 'masuk';
      }
    }

    const actionLabel = tipe === 'pulang' ? 'Absen Pulang' : 'Absen Datang';

    btn.dataset.processing = 'true';
    btn.disabled = true;
    const originalText = btnText ? btnText.textContent : actionLabel;
    if (btnText) btnText.textContent = 'Merekam Absen...';

    try {
      let fotoBlob = await this.captureCameraBlob();
      if (!fotoBlob && !this.dashboard.cameraStream) {
        await this.initCamera();
        fotoBlob = await this.captureCameraBlob();
      }

      if (!fotoBlob) {
        if (swalObj) {
          const isLight = document.documentElement.classList.contains('light');
          const confirmRes = await swalObj.fire({
            icon: 'warning',
            title: 'Kamera Belum Aktif',
            text: 'Webcam belum aktif atau izin kamera belum diberikan. Apakah Anda ingin merekam absensi tanpa foto?',
            showCancelButton: true,
            confirmButtonText: 'Lanjutkan Tanpa Foto',
            cancelButtonText: 'Coba Nyalakan Kamera',
            confirmButtonColor: '#16a34a',
            cancelButtonColor: '#6b7280',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-5 py-2.5 font-bold text-white',
              cancelButton: 'rounded-xl px-5 py-2.5 font-medium'
            }
          });

          if (!confirmRes.isConfirmed) {
            btn.disabled = false;
            if (btnText) btnText.textContent = originalText;
            btn.dataset.processing = 'false';
            await this.initCamera();
            return;
          }
        }
      }

      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const formattedJam = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

      const payload = {
        employee_id: this.dashboard.currentUser.id || 1,
        tipe: tipe,
        jam: formattedJam,
        foto_blob: fotoBlob || null
      };

      const res = await ApiService.recordAttendance(payload);

      if (res.success) {
        if (btnText) btnText.textContent = 'Berhasil';

        if (res.data) {
          const newRec = this.dashboard._normalizeAttendanceRecord(res.data);
          const idx = (this.dashboard.myAttendanceCache || []).findIndex(a => a.id === newRec.id);
          if (idx >= 0) {
            this.dashboard.myAttendanceCache[idx] = { ...this.dashboard.myAttendanceCache[idx], ...newRec };
          } else {
            this.dashboard.myAttendanceCache = [newRec, ...(this.dashboard.myAttendanceCache || [])];
          }
          this.dashboard.attendanceCache = this.dashboard.myAttendanceCache;
          this.dashboard.rebuildAttendanceMap();

          try {
            const savedTodayRec = this.dashboard.myAttendanceCache[idx >= 0 ? idx : 0];
            localStorage.setItem(`today_attendance_${empId}_${today}`, JSON.stringify(savedTodayRec));
          } catch (_) {}
        } else {
          await this.loadMyAttendance();
        }

        this.updateEmployeeAbsenStatus(true);
        this.renderEmpTodayTable();
        this.renderEmpPersonalRiwayatTable();

        if (swalObj) {
          const isLight = document.documentElement.classList.contains('light');
          const successTitle = tipe === 'pulang' ? 'Absen Pulang Berhasil' : 'Absen Datang Berhasil';

          const swalResult = await swalObj.fire({
            icon: 'success',
            title: successTitle,
            showDenyButton: true,
            denyButtonText: 'Logout',
            denyButtonColor: '#dc2626',
            confirmButtonText: 'Selesai',
            confirmButtonColor: '#16a34a',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              actions: 'flex items-center justify-center gap-3',
              denyButton: 'rounded-xl px-7 py-2.5 font-bold text-white order-1 !shadow-none !outline-none !border-none',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white order-2 !shadow-none !outline-none !border-none'
            }
          });

          if (swalResult.isDenied) {
            if (this.dashboard && typeof this.dashboard.handleLogout === 'function') {
              await this.dashboard.handleLogout();
            }
          }
        }
      } else {
        if (swalObj) {
          const isLight = document.documentElement.classList.contains('light');
          await swalObj.fire({
            icon: 'error',
            title: 'Gagal Mencatat Absen',
            text: res.error || 'Terjadi kesalahan sistem saat menyimpan data absen.',
            confirmButtonText: 'Tutup',
            confirmButtonColor: '#ef4444',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
        } else {
          alert(res.error || 'Gagal merekam absen.');
        }
        if (btnText) btnText.textContent = originalText;
        btn.disabled = false;
      }
    } catch (err) {
      console.error('[EmployeeAbsenTab] Error capturing attendance:', err);
      if (swalObj) {
        const isLight = document.documentElement.classList.contains('light');
        await swalObj.fire({
          icon: 'error',
          title: 'Kesalahan Sistem',
          text: 'Terjadi kesalahan saat memproses absen Anda.',
          confirmButtonText: 'Tutup',
          confirmButtonColor: '#ef4444',
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5'
        });
      } else {
        alert('Terjadi kesalahan saat mencatat absen.');
      }
      if (btnText) btnText.textContent = originalText;
      btn.disabled = false;
    } finally {
      delete btn.dataset.processing;
    }
  }

  /**
   * Memuat data absensi pegawai sendiri (screen-shaped get_employee_dashboard)
   * @param {string} [date]
   */
  async loadMyAttendance(date = null) {
    if (!this.dashboard.currentUser) return;
    const empId = Number(this.dashboard.currentUser.id || 1);
    const targetDate = date || this.dashboard.selectedDate || this.dashboard.getTodayDateString();

    const [res, holRes] = await Promise.all([
      ApiService.getEmployeeDashboard(empId, targetDate),
      ApiService.getHolidays()
    ]);
    if (holRes && holRes.success && Array.isArray(holRes.data)) {
      this.dashboard.holidaysCache = holRes.data;
      this.dashboard.holidaysMap = new Map(holRes.data.map(h => [String(h.tanggal).slice(0, 10), h]));
    }
    if (!res.success || !res.data) {
      try {
        const fallbackRes = await ApiService.getMyAttendance(empId, targetDate, 30);
        if (fallbackRes.success && Array.isArray(fallbackRes.data)) {
          this.dashboard.myAttendanceCache = fallbackRes.data;
          this.dashboard.attendanceCache = fallbackRes.data;
          this.dashboard.rebuildAttendanceMap();

          const hasTodayInFallback = fallbackRes.data.some(a => {
            const aDate = (a._dateKey || a.createdAt || a.created_at || '').slice(0, 10).replace(/\//g, '-');
            return aDate === targetDate;
          });
          if (!hasTodayInFallback) {
            try {
              localStorage.removeItem(`today_attendance_${empId}_${targetDate}`);
              localStorage.removeItem(`today_attendance_${empId}_${this.dashboard.getTodayDateString()}`);
            } catch (_) {}
            if (this.dashboard.todayAttendanceMap) {
              this.dashboard.todayAttendanceMap.delete(empId);
            }
          }

          this.updateEmployeeAbsenStatus(true);
          this.renderEmpTodayTable();
          this.renderEmpPersonalRiwayatTable();
          this.updateEmpRiwayatStatCards();
          this.renderEmpRiwayatCharts();
        }
      } catch (_) {}
      return;
    }

    const data = res.data;
    if (data.profile) {
      this.dashboard.currentUserProfile = data.profile;
      if (data.profile.created_at) {
        const createdKey = this.normalizeCalDateKey(data.profile.created_at);
        if (createdKey) {
          if (!this._accountCreatedAtMap) this._accountCreatedAtMap = new Map();
          this._accountCreatedAtMap.set(empId, createdKey);
          try {
            localStorage.setItem(`emp_created_at_${empId}`, createdKey);
          } catch (_) {}
        }
      }
    }
    const combined = [];
    if (data.today_attendance) {
      combined.push(data.today_attendance);
      try {
        localStorage.setItem(`today_attendance_${empId}_${targetDate}`, JSON.stringify(data.today_attendance));
      } catch (_) {}
      if (this.dashboard.todayAttendanceMap) {
        this.dashboard.todayAttendanceMap.set(empId, data.today_attendance);
      }
    } else {
      // Data absensi hari ini tidak ada / telah dihapus di database
      try {
        localStorage.removeItem(`today_attendance_${empId}_${targetDate}`);
        localStorage.removeItem(`today_attendance_${empId}_${this.dashboard.getTodayDateString()}`);
      } catch (_) {}
      if (this.dashboard.todayAttendanceMap) {
        this.dashboard.todayAttendanceMap.delete(empId);
      }
    }
    if (Array.isArray(data.recent_history)) {
      for (const item of data.recent_history) {
        if (!combined.some(x => x.id === item.id)) {
          combined.push(item);
        }
      }
    }

    this.dashboard.myAttendanceCache = combined;
    this.dashboard.attendanceCache = combined;
    this.dashboard.rebuildAttendanceMap();

    this.updateEmployeeAbsenStatus(true);
    this.renderEmpTodayTable();
    this.renderEmpPersonalRiwayatTable();
    this.updateEmpRiwayatStatCards();
    this.renderEmpRiwayatCharts();
  }

  /**
   * Render Tabel Absensi Hari Ini khusus user session sendiri
   */
  renderEmpTodayTable() {
    const tbody = document.getElementById('emp-today-attendance-tbody');
    const user = this.dashboard.currentUser;
    if (!tbody || !user) return;

    const todayStr = this.dashboard.getTodayDateString();

    const dateLabel = document.getElementById('emp-today-date-label');
    if (dateLabel) {
      dateLabel.textContent = this.dashboard.formatDateIndo(todayStr);
    }

    let displayName = user.nama || user.name || user.username || 'Pegawai';
    if (user.role === 'employee' && user.username === 'rais' && displayName.toLowerCase().includes('admin')) {
      displayName = 'Muhammad Rais Annafis';
    }

    const myRecord = this.getTodayMyRecord();

    if (!myRecord) {
      tbody.innerHTML = `
        <tr>
          <td class="col-emp-nama" style="font-weight: 500; color: var(--text-title);">${escapeHtml(displayName)}</td>
          <td class="col-emp-masuk td-tabular" style="color: var(--text-subtitle);">-</td>
          <td class="col-emp-pulang td-tabular" style="color: var(--text-subtitle);">-</td>
        </tr>
      `;
      this.renderEmpCalendar();
      return;
    }

    let name = myRecord.employee_name || displayName;
    if (user.role === 'employee' && user.username === 'rais' && name.toLowerCase().includes('admin')) {
      name = 'Muhammad Rais Annafis';
    }

    const hasMasuk = Boolean(myRecord.jam_absen_masuk && myRecord.jam_absen_masuk !== '-');
    const hasPulang = Boolean(myRecord.jam_absen_pulang && myRecord.jam_absen_pulang !== '-' && myRecord.jam_absen_pulang !== 'Belum Pulang');

    const masukTime = hasMasuk
      ? (myRecord._formattedEmpMasuk || formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_masuk))
      : '-';
    const pulangTime = hasPulang
      ? (myRecord._formattedEmpPulang || formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_pulang))
      : '-';

    const isLate = this.isLateMasuk(
      myRecord.jam_absen_masuk || masukTime,
      myRecord.createdAt || myRecord.created_at,
      myRecord.status_kehadiran || myRecord.status
    );

    tbody.innerHTML = `
      <tr>
        <td class="col-emp-nama" style="font-weight: 500; color: var(--text-title);">${escapeHtml(name)}</td>
        <td class="col-emp-masuk td-tabular">
          <div class="flex items-center flex-wrap gap-1.5">
            <span class="whitespace-nowrap">${masukTime}</span>
            ${(isLate && masukTime !== '-') ? '<span class="text-red-500 font-medium whitespace-nowrap">(Terlambat)</span>' : ''}
          </div>
        </td>
        <td class="col-emp-pulang td-tabular">
          <span class="whitespace-nowrap">${pulangTime}</span>
        </td>
      </tr>
    `;

    this.renderEmpCalendar();
  }

  /**
   * Pasang event listener untuk navigasi bulan pada Card Kalender
   */
  bindCalendarEvents() {
    if (this._calendarEventsBound) return;
    this._calendarEventsBound = true;

    const btnPrev = document.getElementById('btn-emp-cal-prev');
    const btnNext = document.getElementById('btn-emp-cal-next');
    const btnToday = document.getElementById('btn-emp-cal-today');

    if (btnPrev) {
      btnPrev.addEventListener('click', (e) => {
        e.preventDefault();
        this.calendarMonth--;
        if (this.calendarMonth < 0) {
          this.calendarMonth = 11;
          this.calendarYear--;
        }
        this.renderEmpCalendar();
      });
    }

    if (btnNext) {
      btnNext.addEventListener('click', (e) => {
        e.preventDefault();
        this.calendarMonth++;
        if (this.calendarMonth > 11) {
          this.calendarMonth = 0;
          this.calendarYear++;
        }
        this.renderEmpCalendar();
      });
    }

    if (btnToday) {
      btnToday.addEventListener('click', (e) => {
        e.preventDefault();
        const now = new Date();
        this.calendarYear = now.getFullYear();
        this.calendarMonth = now.getMonth();
        this.renderEmpCalendar();
      });
    }
  }

  /**
   * Normalisasi berbagai format tanggal menjadi YYYY-MM-DD
   * @param {string} raw
   * @returns {string}
   */
  normalizeCalDateKey(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    // Format YYYY-MM-DD or YYYY/MM/DD
    const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
    // Format DD-MM-YYYY or DD/MM/YYYY
    const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmyMatch) {
      return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    }
    return '';
  }

  /**
   * Cek apakah suatu record absensi terhitung Hadir penuh (memiliki jam pulang yang valid),
   * atau baru absen masuk (Belum Pulang), atau Tidak Hadir.
   * @param {any} rec
   * @returns {'hadir'|'belum_pulang'|'tidak_hadir'}
   */
  getCalAttendanceState(rec) {
    if (!rec) return 'tidak_hadir';
    const jm = rec.jam_absen_masuk ? String(rec.jam_absen_masuk).trim() : '';
    const jp = rec.jam_absen_pulang ? String(rec.jam_absen_pulang).trim() : '';
    const hasMasuk = Boolean(jm && jm !== '-' && jm.toLowerCase() !== 'null');
    const hasPulang = Boolean(jp && jp !== '-' && jp !== 'Belum Pulang' && jp.toLowerCase() !== 'null');

    if (hasPulang) return 'hadir';
    if (hasMasuk) return 'belum_pulang';
    return 'tidak_hadir';
  }

  /**
   * Skor prioritas record untuk tanggal yang sama (Hadir > Belum Pulang > Tidak Hadir)
   * @param {any} rec
   * @returns {number}
   */
  getCalRecordScore(rec) {
    const state = this.getCalAttendanceState(rec);
    if (state === 'hadir') return 2;
    if (state === 'belum_pulang') return 1;
    return 0;
  }

  /**
   * Cek apakah suatu record absensi memiliki aktivitas hadir (masuk atau pulang)
   * @param {any} rec
   * @returns {boolean}
   */
  isRecordHadir(rec) {
    return this.getCalRecordScore(rec) > 0;
  }

  /**
   * Mengambil tanggal pembuatan akun pegawai (YYYY-MM-DD) per employee ID
   * Digunakan untuk memastikan tanggal sebelum akun terdaftar tidak dianggap "Tidak Hadir" (merah),
   * melainkan berstatus netral default dan tidak dihitung ke summary bulanan.
   * @returns {string|null}
   */
  getAccountCreatedAt() {
    const empId = Number(this.dashboard?.currentUser?.id || 0);
    if (!this._accountCreatedAtMap) this._accountCreatedAtMap = new Map();

    if (empId && this._accountCreatedAtMap.has(empId)) {
      return this._accountCreatedAtMap.get(empId);
    }

    // 1. Cek dari profile yang telah dimuat (paling akurat jika sesuai user aktif)
    const profile = this.dashboard?.currentUserProfile;
    if (profile && profile.created_at && (!empId || Number(profile.id) === empId)) {
      const normalized = this.normalizeCalDateKey(profile.created_at);
      if (normalized) {
        if (empId) this._accountCreatedAtMap.set(empId, normalized);
        try {
          if (empId) localStorage.setItem(`emp_created_at_${empId}`, normalized);
        } catch (_) {}
        return normalized;
      }
    }

    // 2. Cek dari localStorage
    if (empId) {
      try {
        const stored = localStorage.getItem(`emp_created_at_${empId}`);
        if (stored && /^\d{4}-\d{2}-\d{2}$/.test(stored)) {
          this._accountCreatedAtMap.set(empId, stored);
          return stored;
        }
      } catch (_) {}
    }

    // 3. Cek dari currentUser jika ada
    const user = this.dashboard?.currentUser;
    const rawUserDate = user?.created_at || user?.createdAt || user?.tanggal_bergabung;
    if (rawUserDate) {
      const normalized = this.normalizeCalDateKey(rawUserDate);
      if (normalized) {
        if (empId) this._accountCreatedAtMap.set(empId, normalized);
        try {
          if (empId) localStorage.setItem(`emp_created_at_${empId}`, normalized);
        } catch (_) {}
        return normalized;
      }
    }

    // 4. Fallback dari record absensi tertua milik user di cache
    if (Array.isArray(this.dashboard?.myAttendanceCache) && this.dashboard.myAttendanceCache.length > 0) {
      const dates = this.dashboard.myAttendanceCache
        .filter(a => !empId || a.employee_id == null || Number(a.employee_id) === empId)
        .map(a => this.normalizeCalDateKey(a._dateKey || a.createdAt || a.created_at || a.tanggal || ''))
        .filter(Boolean);
      if (dates.length > 0) {
        dates.sort();
        if (empId) this._accountCreatedAtMap.set(empId, dates[0]);
        return dates[0];
      }
    }

    // 5. Jika belum pernah dimuat sama sekali, trigger fetch di background
    if (!this._fetchingProfileCreatedAt && empId) {
      this._fetchingProfileCreatedAt = true;
      ApiService.getEmployeeDashboard(empId).then(res => {
        this._fetchingProfileCreatedAt = false;
        if (res?.success && res?.data?.profile?.created_at) {
          const normalized = this.normalizeCalDateKey(res.data.profile.created_at);
          if (normalized) {
            this._accountCreatedAtMap.set(empId, normalized);
            try {
              localStorage.setItem(`emp_created_at_${empId}`, normalized);
            } catch (_) {}
            this.renderEmpCalendar();
          }
        }
      }).catch(() => {
        this._fetchingProfileCreatedAt = false;
      });
    }

    return null;
  }

  /**
   * Render Card Kalender Kehadiran Pegawai
   * Menampilkan grid tanggal dalam bulan aktif:
   * - Hadir: background putih, teks hitam
   * - Tidak Hadir: background merah, teks putih (dihitung sejak tanggal akun dibuat)
   * - Sebelum Akun Dibuat / Mendatang / Weekend: teks netral default
   * - Hari Ini (belum absen): ring outline
   */
  renderEmpCalendar() {
    const monthLabelEl = document.getElementById('emp-calendar-month-label');
    const gridEl = document.getElementById('emp-calendar-days-grid');
    const summaryEl = document.getElementById('emp-calendar-month-summary');

    if (!gridEl) return;
    this.bindCalendarEvents();

    const MONTH_NAMES = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

    if (monthLabelEl) {
      monthLabelEl.textContent = `${MONTH_NAMES[this.calendarMonth]} ${this.calendarYear}`;
    }

    // 1. Kumpulkan semua rekaman absensi milik user session ke Map (key: YYYY-MM-DD)
    const attendanceMap = new Map();
    const currentEmpId = Number(this.dashboard?.currentUser?.id || 0);
    const sourceRecords = Array.isArray(this.dashboard.myAttendanceCache) && this.dashboard.myAttendanceCache.length > 0
      ? this.dashboard.myAttendanceCache
      : [];

    for (const item of sourceRecords) {
      if (!item) continue;
      if (currentEmpId && item.employee_id != null && Number(item.employee_id) !== currentEmpId) {
        continue;
      }
      const rawDate = item._dateKey || item.createdAt || item.created_at || item.tanggal || '';
      const dateKey = this.normalizeCalDateKey(rawDate);
      if (!dateKey) continue;

      if (!attendanceMap.has(dateKey)) {
        attendanceMap.set(dateKey, item);
      } else {
        // Prioritaskan record dengan status lebih lengkap (Hadir > Belum Pulang > Tidak Hadir)
        const existing = attendanceMap.get(dateKey);
        if (this.getCalRecordScore(item) > this.getCalRecordScore(existing)) {
          attendanceMap.set(dateKey, item);
        }
      }
    }

    // Periksa juga record hari ini dari getTodayMyRecord() jika ada
    const myTodayRec = this.getTodayMyRecord();
    if (myTodayRec) {
      const rawTodayDate = myTodayRec._dateKey || myTodayRec.createdAt || myTodayRec.created_at || myTodayRec.tanggal || '';
      const todayKey = this.normalizeCalDateKey(rawTodayDate);
      if (todayKey) {
        const existingToday = attendanceMap.get(todayKey);
        if (!existingToday || this.getCalRecordScore(myTodayRec) >= this.getCalRecordScore(existingToday)) {
          attendanceMap.set(todayKey, myTodayRec);
        }
      }
    }

    // Ambil tanggal pendaftaran akun (YYYY-MM-DD)
    const accountCreatedDate = this.getAccountCreatedAt();

    // 2. Hitung jumlah hari & padding tanggal
    const firstDayDate = new Date(this.calendarYear, this.calendarMonth, 1);
    const totalDaysInMonth = new Date(this.calendarYear, this.calendarMonth + 1, 0).getDate();
    const totalDaysInPrevMonth = new Date(this.calendarYear, this.calendarMonth, 0).getDate();

    // Senin = index 0, ..., Minggu = index 6
    const firstDayOfWeek = firstDayDate.getDay();
    const startOffset = (firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1);

    const todayStr = this.dashboard.getTodayDateString ? this.dashboard.getTodayDateString() : new Date().toISOString().slice(0, 10);

    let cellsHtml = '';

    // Slot kosong sebelum tanggal 1 agar posisi hari tetap sejajar sempurna tanpa memunculkan angka bulan lalu
    for (let i = 0; i < startOffset; i++) {
      cellsHtml += `<div class="cal-day-cell cal-day-empty w-full aspect-square pointer-events-none" aria-hidden="true"></div>`;
    }

    let totalHadirMonth = 0;
    let totalLiburMonth = 0;
    let totalTidakHadirMonth = 0;

    // Hari-hari pada bulan yang sedang ditampilkan
    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dStr = String(d).padStart(2, '0');
      const mStr = String(this.calendarMonth + 1).padStart(2, '0');
      const dateKey = `${this.calendarYear}-${mStr}-${dStr}`;

      const dayDate = new Date(this.calendarYear, this.calendarMonth, d);
      const dayOfWeek = dayDate.getDay();
      const isWeekend = (dayOfWeek === 0 || dayOfWeek === 6);
      const dayName = DAY_NAMES[dayOfWeek];

      const isToday = (dateKey === todayStr);
      const isPast = (dateKey < todayStr);
      const isFuture = (dateKey > todayStr);
      const isBeforeAccountCreated = accountCreatedDate ? (dateKey < accountCreatedDate) : false;
      const holidayInfo = this.dashboard.holidaysMap ? this.dashboard.holidaysMap.get(dateKey) : null;

      let cellClass = 'cal-day-neutral';
      let tooltipTitle = `${dayName}, ${d} ${MONTH_NAMES[this.calendarMonth]} ${this.calendarYear}`;

      if (holidayInfo) {
        // Tanggal ditetapkan sebagai Hari Libur di Management Hari (prioritas tertinggi)
        cellClass = 'cal-day-libur';
        tooltipTitle += ` • Libur${holidayInfo.description ? `: ${holidayInfo.description}` : ''}`;
        totalLiburMonth++;
      } else if (attendanceMap.has(dateKey)) {
        const rec = attendanceMap.get(dateKey);
        const calState = this.getCalAttendanceState(rec);

        if (calState === 'hadir') {
          cellClass = 'cal-day-hadir';
          const jm = rec.jam_absen_masuk || '-';
          const jp = rec.jam_absen_pulang || '-';
          tooltipTitle += ` • Hadir (Masuk: ${jm}, Pulang: ${jp})`;
          totalHadirMonth++;
        } else if (calState === 'belum_pulang') {
          // Sudah absen masuk, tapi belum absen pulang -> jangan di-colorin putih/merah dulu
          cellClass = isToday ? 'cal-day-today' : 'cal-day-neutral';
          const jm = rec.jam_absen_masuk || '-';
          tooltipTitle += ` • Masuk: ${jm} (Belum Absen Pulang)`;
        } else if (isBeforeAccountCreated) {
          cellClass = 'cal-day-neutral';
          tooltipTitle += ' • Sebelum Akun Terdaftar';
        } else if (isFuture) {
          cellClass = 'cal-day-neutral';
          tooltipTitle += ' • Mendatang';
        } else if (isWeekend) {
          cellClass = 'cal-day-neutral';
          tooltipTitle += ' • Akhir Pekan';
        } else if (isToday) {
          cellClass = 'cal-day-today';
          tooltipTitle += ' • Hari Ini (Belum Absen)';
        } else {
          cellClass = 'cal-day-tidak-hadir';
          tooltipTitle += ' • Tidak Hadir';
          totalTidakHadirMonth++;
        }
      } else if (isBeforeAccountCreated) {
        cellClass = 'cal-day-neutral';
        tooltipTitle += ' • Sebelum Akun Terdaftar';
      } else if (isFuture) {
        cellClass = 'cal-day-neutral';
        tooltipTitle += isWeekend ? ' • Akhir Pekan' : ' • Mendatang';
      } else if (isWeekend) {
        cellClass = 'cal-day-neutral';
        tooltipTitle += ' • Akhir Pekan';
      } else if (isPast) {
        cellClass = 'cal-day-tidak-hadir';
        tooltipTitle += ' • Tidak Hadir';
        totalTidakHadirMonth++;
      } else if (isToday) {
        cellClass = 'cal-day-today';
        tooltipTitle += ' • Hari Ini (Belum Absen)';
      } else {
        cellClass = 'cal-day-neutral';
        tooltipTitle += ' • Mendatang';
      }

      const holidayDescAttr = (cellClass === 'cal-day-libur' && holidayInfo)
        ? `data-holiday-desc="${escapeHtml(holidayInfo.description || 'Hari Libur')}"`
        : '';
      const titleAttr = holidayDescAttr ? '' : `title="${tooltipTitle}"`;

      cellsHtml += `
        <div class="cal-day-cell ${cellClass} w-full aspect-square rounded-xl flex items-center justify-center text-xs cursor-default" ${holidayDescAttr} ${titleAttr}>
          <span>${d}</span>
        </div>
      `;
    }

    // Slot kosong setelah tanggal akhir bulan agar baris terakhir tetap rapi tanpa memunculkan angka bulan berikutnya
    const remainingCells = (7 - ((startOffset + totalDaysInMonth) % 7)) % 7;
    for (let n = 0; n < remainingCells; n++) {
      cellsHtml += `<div class="cal-day-cell cal-day-empty w-full aspect-square pointer-events-none" aria-hidden="true"></div>`;
    }

    gridEl.innerHTML = cellsHtml;

    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 rounded-sm bg-white border border-white"></span>
          <span>Hadir</span>
        </div>
        <span class="text-zinc-600 select-none">|</span>
        <div class="flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 rounded-sm bg-yellow-400 border border-yellow-400"></span>
          <span>Libur</span>
        </div>
        <span class="text-zinc-600 select-none">|</span>
        <div class="flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 rounded-sm bg-red-500 border border-red-500"></span>
          <span>Tidak Hadir</span>
        </div>
      `;
    }
  }

  /**
   * Render tabel riwayat absensi khusus milik pegawai yang sedang login
   * @param {string} [filterDate]
   */
  renderEmpPersonalRiwayatTable(filterDate = null) {
    const tbody = document.getElementById('emp-personal-riwayat-tbody');
    const countLabel = document.getElementById('emp-riwayat-count-label');
    const user = this.dashboard.currentUser;
    if (!tbody || !user) return;

    this.dashboard.setFilterResetVisibility('btn-clear-emp-riwayat-date', Boolean(filterDate));

    // Sinkronkan input date filter
    const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('emp-riwayat-date-filter'));
    if (dateInput && dateInput.value !== (filterDate || '')) dateInput.value = filterDate || '';

    const sourceRecords = Array.isArray(this.dashboard.myAttendanceCache) && this.dashboard.myAttendanceCache.length > 0
      ? this.dashboard.myAttendanceCache
      : (Array.isArray(this.dashboard.attendanceCache) ? this.dashboard.attendanceCache : []);

    const empId = Number(user.id || 1);
    const username = String(user.username || '').toLowerCase().trim();
    const empCreatedDate = this.getAccountCreatedAt() || (user.created_at || user.createdAt ? String(user.created_at || user.createdAt).slice(0, 10) : null);

    let myRecords = sourceRecords.filter(a => {
      if (!a) return false;
      const aId = Number(a.employee_id || a.employeeId);
      const aUser = String(a.employee_username || a.username || '').toLowerCase().trim();
      const isMine = (empId && aId === empId) || (username && aUser === username);
      if (!isMine) return false;

      // Filter: Hanya hitung sejak tanggal akun pegawai dibuat
      const recDate = a._dateKey || (a.createdAt ? a.createdAt.slice(0, 10) : (a.created_at ? a.created_at.slice(0, 10) : null));
      if (empCreatedDate && recDate && recDate < empCreatedDate) {
        return false;
      }
      return true;
    });

    if (filterDate) {
      myRecords = myRecords.filter(a => {
        const dk = this.normalizeCalDateKey(a._dateKey || a.createdAt || a.created_at || a.tanggal || '');
        return dk === filterDate;
      });
    }

    // Tambahkan baris status "Libur" hanya untuk tanggal yang ditetapkan Admin di Management Hari
    const existingDateSet = new Set(
      myRecords
        .map(a => this.normalizeCalDateKey(a._dateKey || a.createdAt || a.created_at || a.tanggal || ''))
        .filter(Boolean)
    );
    const todayStr = this.dashboard.getTodayDateString ? this.dashboard.getTodayDateString() : new Date().toISOString().slice(0, 10);
    const holidaysMap = this.dashboard.holidaysMap || new Map();

    holidaysMap.forEach((hol, dateStr) => {
      if (!dateStr || existingDateSet.has(dateStr)) return;
      if (filterDate && dateStr !== filterDate) return;
      if (empCreatedDate && dateStr < empCreatedDate) return;
      if (dateStr > todayStr) return;
      existingDateSet.add(dateStr);
      myRecords.push({
        id: `libur_${dateStr}`,
        _dateKey: dateStr,
        _formattedDate: dateStr,
        createdAt: `${dateStr} 00:00:00`,
        created_at: `${dateStr} 00:00:00`,
        jam_absen_masuk: '-',
        jam_absen_pulang: '-',
        status_kehadiran: 'Libur',
        employee_id: empId,
        _holidayDescription: hol.description || '',
        _isVirtualLibur: true
      });
    });

    // Urutkan terbaru ke terlama berdasarkan tanggal
    myRecords.sort((a, b) => {
      const da = this.normalizeCalDateKey(a._dateKey || a.createdAt || a.created_at || a.tanggal || '') || '';
      const db = this.normalizeCalDateKey(b._dateKey || b.createdAt || b.created_at || b.tanggal || '') || '';
      if (da !== db) return db.localeCompare(da);
      return Number(b.id || 0) - Number(a.id || 0);
    });

    const countText = `Menampilkan ${myRecords.length} catatan absen Anda${filterDate ? ` (${filterDate})` : ''}`;
    if (countLabel) {
      countLabel.textContent = countText;
    }

    const totalRecords = myRecords.length;
    const limit = this.dashboard.empRiwayatLimit || 15;
    const totalPages = Math.ceil(totalRecords / limit) || 1;
    const currentPage = Math.max(1, Math.min(this.dashboard.empRiwayatPage || 1, totalPages));
    this.dashboard.empRiwayatPage = currentPage;

    if (totalRecords === 0) {
      const emptyHtml = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Anda belum memiliki riwayat absen yang tersimpan.
          </td>
        </tr>
      `;
      tbody.innerHTML = emptyHtml;
      if (document.getElementById('emp-riwayat-pagination')) {
        renderPaginationControls({
          container: 'emp-riwayat-pagination',
          currentPage: 1,
          totalPages: 1,
          totalRecords: 0,
          limit,
          recordLabel: 'catatan riwayat absen',
          onPageChange: () => {},
          onPageSizeChange: (newLimit) => {
            this.dashboard.empRiwayatLimit = newLimit;
            this.dashboard.empRiwayatPage = 1;
            this.renderEmpPersonalRiwayatTable(filterDate);
          }
        });
      }
      return;
    }

    const offset = (currentPage - 1) * limit;
    const paginatedList = myRecords.slice(offset, offset + limit);

    const rowsHtml = paginatedList.map((item, idx) => {
      const dateKey = this.normalizeCalDateKey(item._dateKey || item.createdAt || item.created_at || item.tanggal || '');
      const holidayInfo = this.dashboard.holidaysMap ? this.dashboard.holidaysMap.get(dateKey) : null;

      const hasActivity = this.isRecordHadir(item);
      const isLibur = !hasActivity && (Boolean(holidayInfo) || (item.status_kehadiran && item.status_kehadiran.toLowerCase() === 'libur'));
      const isTidakHadir = !hasActivity && !isLibur;

      const isLate = !isTidakHadir && !isLibur && this.isLateMasuk(
        item.jam_absen_masuk,
        item.createdAt || item.created_at,
        item.status_kehadiran || item.status
      );

      const dateDisplay = item._formattedDate || (item.createdAt ? item.createdAt.substring(0, 10) : '-');
      let masukDisplay = '-';
      let pulangDisplay = '-';
      let statusHtml = '';
      let actionHtml = '';

      if (isLibur) {
        masukDisplay = '-';
        pulangDisplay = '-';
        statusHtml = '<span class="status-libur" style="color: #FACC15 !important; font-weight: 600;">Libur</span>';
        actionHtml = '<span class="text-zinc-600 text-xs">-</span>';
      } else if (isTidakHadir) {
        masukDisplay = '-';
        pulangDisplay = '-';
        statusHtml = '<span class="status-tidak-hadir" style="color: #EF4444 !important; font-weight: 500;">Tidak Hadir</span>';
        actionHtml = '<span class="text-zinc-600 text-xs">-</span>';
      } else {
        masukDisplay = item._formattedMasuk || formatTimeToAmPm(item.jam_absen_masuk) || '-';
        pulangDisplay = item._formattedPulang !== undefined
          ? (item._formattedPulang || '<span style="color: var(--text-subtitle); font-style: normal;">Belum Pulang</span>')
          : (item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang' ? formatTimeToAmPm(item.jam_absen_pulang) : '<span style="color: var(--text-subtitle); font-style: normal;">Belum Pulang</span>');

        if (isLate) {
          statusHtml = '<span class="text-rose-400 font-semibold text-xs">Telat Masuk</span>';
        } else {
          statusHtml = '<span class="text-zinc-300 font-semibold text-xs">Hadir</span>';
        }

        actionHtml = `
          <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Foto Absen" aria-label="Lihat Foto Absen">
            <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-eye"/></svg>
          </button>
        `;
      }

      return `
      <tr>
        <td style="font-weight: 600; width: 40px;">${offset + idx + 1}</td>
        <td class="td-tabular">${dateDisplay}</td>
        <td class="td-tabular-sm">${masukDisplay}</td>
        <td class="td-tabular-sm">${pulangDisplay}</td>
        <td>${statusHtml}</td>
        <td class="col-action" style="width: 90px; text-align: center; white-space: nowrap;">
          <div class="action-wrap flex items-center justify-center">
            ${actionHtml}
          </div>
        </td>
      </tr>
    `;
    }).join('');

    tbody.innerHTML = rowsHtml;

    if (document.getElementById('emp-riwayat-pagination')) {
      renderPaginationControls({
        container: 'emp-riwayat-pagination',
        currentPage,
        totalPages,
        totalRecords,
        limit,
        recordLabel: 'catatan riwayat absen',
        onPageChange: (newPage) => {
          this.dashboard.empRiwayatPage = newPage;
          this.renderEmpPersonalRiwayatTable(filterDate);
        },
        onPageSizeChange: (newLimit) => {
          this.dashboard.empRiwayatLimit = newLimit;
          this.dashboard.empRiwayatPage = 1;
          this.renderEmpPersonalRiwayatTable(filterDate);
        }
      });
    }
  }

  /**
   * Konversi string jam (misal "07:27:00", "07:27 AM", "03:47 PM") ke desimal jam (misal 7.45)
   * @param {string} timeStr
   * @returns {number|null}
   */
  parseTimeToDecimalHour(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return null;
    const cleanStr = timeStr.trim();
    if (cleanStr === '' || cleanStr === '-') return null;

    // Evaluasi format AM/PM (misal: "07:27 AM", "03:47 PM", "11/23/2026 07:27 AM")
    const ampmMatch = cleanStr.match(/(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(AM|PM)/i);
    if (ampmMatch) {
      let hour = parseInt(ampmMatch[1], 10);
      const min = parseInt(ampmMatch[2], 10);
      const isPM = ampmMatch[3].toUpperCase() === 'PM';
      const isAM = ampmMatch[3].toUpperCase() === 'AM';
      if (isPM && hour < 12) hour += 12;
      if (isAM && hour === 12) hour = 0;
      return Math.round((hour + min / 60) * 100) / 100;
    }

    // Evaluasi format 24 jam (misal: "07:27:00", "07:27", "15:47:00")
    const time24Match = cleanStr.match(/(?:^|\s|T)(\d{1,2})[:.](\d{2})(?::\d{2})?(?:$|\s)/);
    if (time24Match) {
      const hour = parseInt(time24Match[1], 10);
      const min = parseInt(time24Match[2], 10);
      return Math.round((hour + min / 60) * 100) / 100;
    }

    return null;
  }

  /**
   * Update 3 kartu statistik kehadiran riwayat pegawai: Hadir, Terlambat, dan Tidak Hadir
   */
  updateEmpRiwayatStatCards() {
    const user = this.dashboard.currentUser;
    if (!user) return;

    const sourceRecords = Array.isArray(this.dashboard.myAttendanceCache) && this.dashboard.myAttendanceCache.length > 0
      ? this.dashboard.myAttendanceCache
      : (Array.isArray(this.dashboard.attendanceCache) ? this.dashboard.attendanceCache : []);

    const empId = Number(user.id || 1);
    const username = String(user.username || '').toLowerCase().trim();
    const empCreatedDate = this.getAccountCreatedAt() || (user.created_at || user.createdAt ? String(user.created_at || user.createdAt).slice(0, 10) : null);

    const myRecords = sourceRecords.filter(a => {
      if (!a) return false;
      const aId = Number(a.employee_id || a.employeeId);
      const aUser = String(a.employee_username || a.username || '').toLowerCase().trim();
      const isMine = (empId && aId === empId) || (username && aUser === username);
      if (!isMine) return false;

      // Filter: Hanya hitung sejak tanggal akun pegawai dibuat
      const recDate = a._dateKey || (a.createdAt ? a.createdAt.slice(0, 10) : (a.created_at ? a.created_at.slice(0, 10) : null));
      if (empCreatedDate && recDate && recDate < empCreatedDate) {
        return false;
      }
      return true;
    });

    let hadirCount = 0;
    let telatCount = 0;
    let tidakHadirCount = 0;

    for (const item of myRecords) {
      const dateKey = this.normalizeCalDateKey(item._dateKey || item.createdAt || item.created_at || item.tanggal || '');
      const holidayInfo = this.dashboard.holidaysMap ? this.dashboard.holidaysMap.get(dateKey) : null;

      const hasActivity = this.isRecordHadir(item);
      const isLibur = !hasActivity && (Boolean(holidayInfo) || (item.status_kehadiran && item.status_kehadiran.toLowerCase() === 'libur'));

      if (isLibur) {
        continue;
      }

      if (!hasActivity) {
        tidakHadirCount++;
      } else {
        const isLate = this.isLateMasuk(
          item.jam_absen_masuk,
          item.createdAt || item.created_at,
          item.status_kehadiran || item.status
        );
        if (isLate) {
          telatCount++;
        } else {
          hadirCount++;
        }
      }
    }

    const hadirEl = document.getElementById('emp-stat-hadir');
    const telatEl = document.getElementById('emp-stat-telat');
    const tidakHadirEl = document.getElementById('emp-stat-tidak-hadir');

    if (hadirEl) hadirEl.textContent = String(hadirCount);
    if (telatEl) telatEl.textContent = String(telatCount);
    if (tidakHadirEl) tidakHadirEl.textContent = String(tidakHadirCount);
  }

  /**
   * Render Line Chart rekap jam masuk dan Pie Chart komposisi status kehadiran
   * @param {string} [dateFilter]
   */
  async renderEmpRiwayatCharts(dateFilter = null) {
    const empRiwayatTab = document.getElementById('tab-view-employee-riwayat');
    if (empRiwayatTab && empRiwayatTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('emp-chart-jam-masuk-line');
    const pieCanvas = document.getElementById('emp-chart-komposisi-pie');
    if (!lineCanvas || !pieCanvas) return;

    if (typeof window.Chart === 'undefined') {
      const ok = await this.dashboard.ensureChartLoaded();
      if (!ok || typeof window.Chart === 'undefined') return;
    }

    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

    const lineBadgeEl = document.getElementById('emp-chart-line-badge');
    if (lineBadgeEl) {
      lineBadgeEl.textContent = dateFilter ? `Filter: ${dateFilter}` : '7 Hari Terakhir';
    }

    const user = this.dashboard.currentUser;
    const sourceRecords = Array.isArray(this.dashboard.myAttendanceCache) && this.dashboard.myAttendanceCache.length > 0
      ? this.dashboard.myAttendanceCache
      : (Array.isArray(this.dashboard.attendanceCache) ? this.dashboard.attendanceCache : []);

    const empId = Number(user?.id || 1);
    const username = String(user?.username || '').toLowerCase().trim();
    const empCreatedDate = this.getAccountCreatedAt() || (user?.created_at || user?.createdAt ? String(user?.created_at || user?.createdAt).slice(0, 10) : null);

    const myRecords = sourceRecords.filter(a => {
      if (!a) return false;
      const aId = Number(a.employee_id || a.employeeId);
      const aUser = String(a.employee_username || a.username || '').toLowerCase().trim();
      const isMine = (empId && aId === empId) || (username && aUser === username);
      if (!isMine) return false;

      // Filter: Hanya hitung sejak tanggal akun pegawai dibuat
      const recDate = a._dateKey || (a.createdAt ? a.createdAt.slice(0, 10) : (a.created_at ? a.created_at.slice(0, 10) : null));
      if (empCreatedDate && recDate && recDate < empCreatedDate) {
        return false;
      }
      return true;
    });

    // 1. DATA UNTUK LINE CHART (7 Hari Terakhir sampai dateFilter atau hari ini)
    let baseDate = new Date();
    if (dateFilter) {
      const parts = dateFilter.split('-');
      if (parts.length === 3) {
        baseDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
    }
    if (isNaN(baseDate.getTime())) baseDate = new Date();

    const dates = [];
    const dateLabels = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dates.push(iso);

      const dayName = shortWeekdayFormatter.format(d);
      const dayNum = d.getDate();
      const monthShort = shortMonthFormatter.format(d);
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    // Map tanggal ke record kehadiran pegawai
    const recordByDate = new Map();
    for (const r of myRecords) {
      const dateKey = r._dateKey || (r.createdAt ? r.createdAt.slice(0, 10) : '');
      if (dateKey) {
        const existing = recordByDate.get(dateKey);
        if (!existing || (!existing.jam_absen_masuk && r.jam_absen_masuk)) {
          recordByDate.set(dateKey, r);
        }
      }
    }

    // Kumpulkan titik valid absensi masuk pegawai
    const validEntries = [];
    let minHour = 7;
    let maxHour = 8;

    for (let i = 0; i < dates.length; i++) {
      const d = dates[i];
      const rec = recordByDate.get(d);
      if (rec && rec.jam_absen_masuk && rec.jam_absen_masuk !== '-') {
        const dec = this.parseTimeToDecimalHour(rec.jam_absen_masuk);
        if (dec !== null) {
          validEntries.push({ index: i, date: d, value: dec, record: rec });
          if (dec < minHour) minHour = dec;
          if (dec > maxHour) maxHour = dec;
        }
      }
    }

    const jamMasukValues = [];
    const pointRadii = [];
    const pointHoverRadii = [];

    if (validEntries.length === 0) {
      // Tidak ada data absensi sama sekali dalam 7 hari
      for (let i = 0; i < dates.length; i++) {
        jamMasukValues.push(null);
        pointRadii.push(0);
        pointHoverRadii.push(0);
      }
    } else if (validEntries.length === 1) {
      // HANYA 1 DATA (misal baru absen hari ini):
      // Garis putih ditarik penuh melintasi 7 hari pada ketinggian jam masuk tersebut agar garis putih tetap tampil rapi,
      // tetapi titik circle point putih solid (radius 5) HANYA ditampilkan di hari absensi sebenarnya!
      const single = validEntries[0];
      for (let i = 0; i < dates.length; i++) {
        jamMasukValues.push(single.value);
        pointRadii.push(i === single.index ? 5 : 0);
        pointHoverRadii.push(i === single.index ? 7 : 0);
      }
    } else {
      // 2 data atau lebih: Hubungkan seluruh rentang secara kontinu
      const firstEntry = validEntries[0];
      const lastEntry = validEntries[validEntries.length - 1];

      for (let i = 0; i < dates.length; i++) {
        const entry = validEntries.find(e => e.index === i);
        if (entry) {
          jamMasukValues.push(entry.value);
          pointRadii.push(5);
          pointHoverRadii.push(7);
        } else if (i < firstEntry.index) {
          jamMasukValues.push(firstEntry.value);
          pointRadii.push(0);
          pointHoverRadii.push(0);
        } else if (i > lastEntry.index) {
          jamMasukValues.push(lastEntry.value);
          pointRadii.push(0);
          pointHoverRadii.push(0);
        } else {
          let prev = firstEntry;
          let next = lastEntry;
          for (const ve of validEntries) {
            if (ve.index < i) prev = ve;
            if (ve.index > i && (next === lastEntry || ve.index < next.index)) next = ve;
          }
          const ratio = (i - prev.index) / (next.index - prev.index);
          const interp = prev.value + ratio * (next.value - prev.value);
          jamMasukValues.push(interp);
          pointRadii.push(0);
          pointHoverRadii.push(0);
        }
      }
    }

    const yMin = Math.max(0, Math.floor(Math.min(minHour, 7)) - 1);
    const yMax = Math.min(24, Math.ceil(Math.max(maxHour, 8)) + 1);

    const lineCtx = /** @type {HTMLCanvasElement} */ (lineCanvas).getContext('2d');
    if (!lineCtx) return;

    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.00)');

    const batasMasukLine = dates.map(() => 7.5); // Batas jam 07:30 WIB
    const chartType = this.dashboard.chartService ? this.dashboard.chartService.getChartType('emp') : 'line';
    const isBarChart = chartType === 'bar';
    const isSwitching = this.dashboard.chartService ? this.dashboard.chartService.isSwitching('emp') : false;

    if (this.dashboard.empLineChartInstance && this.dashboard.empLineChartInstance.config?.type !== chartType) {
      try { this.dashboard.empLineChartInstance.destroy(); } catch (_) {}
      this.dashboard.empLineChartInstance = null;
    }

    const barPrimaryColor = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.9)';
    const barHoverColor = isLight ? '#0F172A' : '#FFFFFF';
    const empDataValues = isBarChart ? rawValues : jamMasukValues;

    if (this.dashboard.empLineChartInstance) {
      this.dashboard.empLineChartInstance.data.labels = dateLabels;
      this.dashboard.empLineChartInstance.data.datasets[0].label = 'Jam Masuk';
      this.dashboard.empLineChartInstance.data.datasets[0].data = empDataValues;
      if (!isBarChart) {
        this.dashboard.empLineChartInstance.data.datasets[0].pointRadius = pointRadii;
        this.dashboard.empLineChartInstance.data.datasets[0].pointHoverRadius = pointHoverRadii;
        this.dashboard.empLineChartInstance.data.datasets[0].spanGaps = true;
        this.dashboard.empLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
        this.dashboard.empLineChartInstance.data.datasets[0].pointBorderColor = '#FFFFFF';
        this.dashboard.empLineChartInstance.data.datasets[0].pointBorderWidth = 0;
        this.dashboard.empLineChartInstance.data.datasets[0].pointHoverBackgroundColor = '#FFFFFF';
        this.dashboard.empLineChartInstance.data.datasets[0].pointHoverBorderColor = '#FFFFFF';
        this.dashboard.empLineChartInstance.data.datasets[0].pointHoverBorderWidth = 0;
      } else {
        this.dashboard.empLineChartInstance.data.datasets[0].backgroundColor = barPrimaryColor;
        this.dashboard.empLineChartInstance.data.datasets[0].hoverBackgroundColor = barHoverColor;
      }
      this.dashboard.empLineChartInstance.data.datasets[1].label = 'Batas Masuk (07:30 WIB)';
      this.dashboard.empLineChartInstance.data.datasets[1].data = batasMasukLine;
      this.dashboard.empLineChartInstance.data.datasets[1].pointRadius = 0;
      this.dashboard.empLineChartInstance.data.datasets[1].pointHoverRadius = 0;
      this.dashboard.empLineChartInstance.data.datasets[1].backgroundColor = '#EF4444';
      this.dashboard.empLineChartInstance.data.datasets[1].pointBackgroundColor = '#EF4444';
      this.dashboard.empLineChartInstance.data.datasets[1].pointBorderColor = '#EF4444';
      this.dashboard.empLineChartInstance.data.datasets[1].pointHoverBackgroundColor = '#EF4444';
      this.dashboard.empLineChartInstance.data.datasets[1].pointHoverBorderColor = '#EF4444';
      this.dashboard.empLineChartInstance.data.datasets[1].pointHoverBorderWidth = 0;
      this.dashboard.empLineChartInstance.options.scales.y.min = yMin;
      this.dashboard.empLineChartInstance.options.scales.y.max = yMax;
      this.dashboard.empLineChartInstance.update('none');
    } else {
      const primaryDataset = isBarChart
        ? {
            label: 'Jam Masuk',
            data: empDataValues,
            backgroundColor: barPrimaryColor,
            hoverBackgroundColor: barHoverColor,
            borderRadius: 6,
            borderSkipped: false,
            barPercentage: 0.52,
            categoryPercentage: 0.7,
            order: 2
          }
        : {
            label: 'Jam Masuk',
            data: empDataValues,
            borderColor: '#FFFFFF',
            backgroundColor: gradWhite,
            fill: true,
            tension: 0.35,
            borderWidth: 2.2,
            pointRadius: pointRadii,
            pointHoverRadius: pointHoverRadii,
            pointBackgroundColor: '#FFFFFF',
            pointBorderColor: '#FFFFFF',
            pointBorderWidth: 0,
            pointHoverBackgroundColor: '#FFFFFF',
            pointHoverBorderColor: '#FFFFFF',
            pointHoverBorderWidth: 0,
            spanGaps: true
          };

      this.dashboard.empLineChartInstance = new window.Chart(lineCanvas, {
        type: chartType,
        data: {
          labels: dateLabels,
          datasets: [
            primaryDataset,
            {
              type: 'line',
              label: 'Batas Masuk (07:30 WIB)',
              data: batasMasukLine,
              borderColor: '#EF4444',
              backgroundColor: '#EF4444',
              borderDash: [5, 5],
              borderWidth: 1.5,
              pointRadius: 0,
              pointHoverRadius: 0,
              pointBackgroundColor: '#EF4444',
              pointBorderColor: '#EF4444',
              pointHoverBackgroundColor: '#EF4444',
              pointHoverBorderColor: '#EF4444',
              pointHoverBorderWidth: 0,
              fill: false,
              tension: 0,
              order: 1
            }
          ]
        },
        plugins: isBarChart ? [] : [this.dashboard.getLineTracePlugin()],
        options: {
          devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          animation: isBarChart || isSwitching ? { duration: 420, easing: 'easeOutQuart' } : { duration: 0 },
          transitions: {
            active: { animation: { duration: 280, easing: 'easeOutCubic' } }
          },
          plugins: {
            legend: {
              display: true,
              position: 'bottom',
              align: 'center',
              labels: {
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                pointStyle: 'circle',
                color: isLight ? '#334155' : '#FFFFFF',
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14,
                generateLabels: function(chart) {
                  const original = window.Chart.defaults.plugins.legend.labels.generateLabels(chart);
                  const fontColor = isLight ? '#334155' : '#FFFFFF';
                  return original.map((item, idx) => {
                    item.pointStyle = 'circle';
                    item.fontColor = fontColor;
                    if (idx === 0) {
                      item.fillStyle = '#FFFFFF';
                      item.strokeStyle = '#FFFFFF';
                      item.lineWidth = 0;
                    } else if (idx === 1) {
                      item.fillStyle = '#EF4444';
                      item.strokeStyle = '#EF4444';
                      item.lineWidth = 0;
                    }
                    return item;
                  });
                }
              }
            },
            tooltip: {
              enabled: true,
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              boxPadding: 4,
              usePointStyle: true,
              cornerRadius: 8,
              callbacks: {
                labelColor: function(ctx) {
                  if (ctx.datasetIndex === 1) {
                    return {
                      borderColor: '#EF4444',
                      backgroundColor: '#EF4444',
                      borderWidth: 0
                    };
                  }
                  return {
                    borderColor: '#FFFFFF',
                    backgroundColor: '#FFFFFF',
                    borderWidth: 0
                  };
                },
                label: function(ctx) {
                  if (ctx.dataset.label && ctx.dataset.label.startsWith('Batas Masuk')) {
                    return 'Batas Waktu Masuk: 07:30 WIB';
                  }
                  const d = dates[ctx.dataIndex];
                  const rec = recordByDate.get(d);
                  if (!rec || !rec.jam_absen_masuk || rec.jam_absen_masuk === '-') {
                    return 'Jam Masuk: - (Tidak Hadir)';
                  }
                  const val = ctx.parsed.y;
                  if (val === null || isNaN(val)) {
                    return 'Jam Masuk: - (Tidak Hadir)';
                  }
                  const h = Math.floor(val);
                  const m = Math.round((val - h) * 60);
                  const isLate = val > 7.5;
                  const timeFormatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} WIB`;
                  return `Jam Masuk: ${timeFormatted} (${isLate ? 'Terlambat' : 'Tepat Waktu'})`;
                },
                afterBody: function() {
                  return [];
                }
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { family: 'Inter', size: 11 } }
            },
            y: {
              min: yMin,
              max: yMax,
              grid: { color: gridColor },
              ticks: {
                color: textColor,
                font: { family: 'Inter', size: 11 },
                stepSize: 1,
                callback: function(val) {
                  const num = Number(val);
                  const h = Math.floor(num);
                  const m = Math.round((num - h) * 60);
                  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} WIB`;
                }
              }
            }
          }
        }
      });
      if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.empLineChartInstance, 1000);
      }
    }

    // 2. DATA UNTUK PIE / DOUGHNUT CHART (Komposisi Hadir, Terlambat, Tidak Hadir)
    let hadirCount = 0;
    let telatCount = 0;
    let tidakHadirCount = 0;

    for (const item of myRecords) {
      const dateKey = this.normalizeCalDateKey(item._dateKey || item.createdAt || item.created_at || item.tanggal || '');
      const holidayInfo = this.dashboard.holidaysMap ? this.dashboard.holidaysMap.get(dateKey) : null;

      const hasActivity = this.isRecordHadir(item);
      const isLibur = !hasActivity && (Boolean(holidayInfo) || (item.status_kehadiran && item.status_kehadiran.toLowerCase() === 'libur'));

      if (isLibur) {
        continue;
      }

      if (!hasActivity) {
        tidakHadirCount++;
      } else {
        const isLate = this.isLateMasuk(
          item.jam_absen_masuk,
          item.createdAt || item.created_at,
          item.status_kehadiran || item.status
        );
        if (isLate) {
          telatCount++;
        } else {
          hadirCount++;
        }
      }
    }

    const pieLabels = ['Hadir', 'Terlambat', 'Tidak Hadir'];
    const pieData = [hadirCount, telatCount, tidakHadirCount];
    const pieColors = ['#FFFFFF', '#71717A', '#EF4444'];
    const pieLegendTextColor = isLight ? '#334155' : '#FFFFFF';

    if (this.dashboard.empPieChartInstance) {
      this.dashboard.empPieChartInstance.data.labels = pieLabels;
      this.dashboard.empPieChartInstance.data.datasets[0].data = pieData;
      this.dashboard.empPieChartInstance.data.datasets[0].borderColor = cardBgColor;
      this.dashboard.empPieChartInstance.data.datasets[0].borderRadius = 8;
      this.dashboard.empPieChartInstance.data.datasets[0].spacing = 3;
      if (this.dashboard.empPieChartInstance.options?.plugins?.legend?.labels) {
        this.dashboard.empPieChartInstance.options.plugins.legend.labels.color = pieLegendTextColor;
      }
      this.dashboard.empPieChartInstance.update('none');
    } else {
      this.dashboard.empPieChartInstance = new window.Chart(pieCanvas, {
        type: 'doughnut',
        data: {
          labels: pieLabels,
          datasets: [{
            data: pieData,
            backgroundColor: pieColors,
            borderColor: cardBgColor,
            borderWidth: 2,
            borderRadius: 8,
            spacing: 3,
            hoverOffset: 4
          }]
        },
        options: {
          devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          responsive: true,
          maintainAspectRatio: false,
          cutout: '72%',
          animation: { animateRotate: true, duration: 1000 },
          plugins: {
            legend: {
              display: true,
              position: 'bottom',
              align: 'center',
              labels: {
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                pointStyle: 'circle',
                color: pieLegendTextColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14,
                generateLabels: function(chart) {
                  const data = chart.data;
                  if (!data.labels || !data.labels.length) return [];
                  const dataset = data.datasets && data.datasets[0];
                  const bgColors = dataset ? dataset.backgroundColor : [];
                  return data.labels.map((label, i) => {
                    const meta = chart.getDatasetMeta(0);
                    const hidden = meta && meta.data[i] ? !chart.getDataVisibility(i) : false;
                    const color = Array.isArray(bgColors) ? bgColors[i] : (bgColors || '#FFFFFF');
                    return {
                      text: label,
                      fillStyle: color,
                      strokeStyle: color,
                      fontColor: pieLegendTextColor,
                      lineWidth: 0,
                      pointStyle: 'circle',
                      hidden: hidden,
                      index: i
                    };
                  });
                }
              }
            },
            tooltip: {
              enabled: true,
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              boxPadding: 4,
              usePointStyle: true,
              cornerRadius: 8,
              callbacks: {
                label: function(ctx) {
                  const label = ctx.label || '';
                  const val = ctx.parsed || 0;
                  const total = (ctx.dataset.data || []).reduce((a, b) => a + (Number(b) || 0), 0);
                  const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                  return `${label}: ${val} kali (${pct}%)`;
                }
              }
            }
          }
        }
      });
    }
  }
}
