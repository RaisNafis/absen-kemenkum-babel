/**
 * Admin & Employee Dashboard Controller
 * Mengelola navigasi sidebar dinamis (Admin & Employee),
 * Menu Absen Kamera Pure Edge-to-Edge, Aturan Jam Sesuai Flowchart (Buka jam 6 masuk, jam 16 pulang),
 * Tabel Absen Masuk & Pulang (Username | Absen Masuk | Absen Pulang | Status Selesai/Tidak),
 * Modal Detail Foto, Filter Tanggal, dan Export CSV.
 * Sesuai database/absensi-flow.txt
 */

import { ApiService } from './api.js';
import { sessionManager } from './session.js';
import {
  getTodayDateString,
  formatDateIndo,
  formatFullIndoDateTime,
  formatAbsenDateTime,
  formatTimeToAmPm,
  renderStatusBadge
} from './modules/utils.js';
import { cameraService } from './modules/camera.js';
import { employeeModalController } from './modules/employee-modal.js';
import { detailModalController } from './modules/detail-modal.js';
import { userModalController } from './modules/user-modal.js';
import { showConfirmModal } from './modules/confirm-modal.js';
import { realtimeClock } from './modules/clock.js';

export class DashboardController {
  constructor() {
    this.currentUser = null;
    this.selectedDate = this.getTodayDateString();
    this.attendanceCache = [];
    this.employeeCache = [];
    this.userCache = [];
    this.employeeAdditionLog = [];
    this.userAdditionLog = [];
    this.clockInterval = null;
    this.cameraStream = null;
    this.simulatedHour = null; // null = realtime system hour
    this.activeTab = 'dashboard';
    this.eventsBound = false;
    this.lineChartInstance = null;
    this.pieChartInstance = null;
    this.riwayatLineChartInstance = null;
    this.riwayatPieChartInstance = null;
    this.pegawaiLineChartInstance = null;
    this.usersLineChartInstance = null;
  }

  /**
   * Mengambil log historis penambahan pegawai
   */
  getEmployeeAdditionLog() {
    if (Array.isArray(this.employeeAdditionLog) && this.employeeAdditionLog.length > 0) {
      return this.employeeAdditionLog;
    }
    try {
      const cached = JSON.parse(localStorage.getItem('employee_addition_log') || '[]');
      if (Array.isArray(cached) && cached.length > 0) {
        this.employeeAdditionLog = cached;
        return cached;
      }
    } catch (e) {}
    return [];
  }

  /**
   * Mengambil log historis penambahan user
   */
  getUserAdditionLog() {
    if (Array.isArray(this.userAdditionLog) && this.userAdditionLog.length > 0) {
      return this.userAdditionLog;
    }
    try {
      const cached = JSON.parse(localStorage.getItem('user_addition_log') || '[]');
      if (Array.isArray(cached) && cached.length > 0) {
        this.userAdditionLog = cached;
        return cached;
      }
    } catch (e) {}
    return [];
  }

  /**
   * Catat penambahan pegawai baru (kumulatif & persisten, tidak berkurang saat dihapus)
   */
  recordEmployeeAddition(isoDate = null) {
    const dateStr = isoDate || this.getTodayDateString();
    if (!this.employeeAdditionLog) this.employeeAdditionLog = [];
    this.employeeAdditionLog.push(`${dateStr} 12:00:00`);
    try {
      const history = JSON.parse(localStorage.getItem('emp_added_history') || '{}');
      history[dateStr] = (history[dateStr] || 0) + 1;
      localStorage.setItem('emp_added_history', JSON.stringify(history));
      localStorage.setItem('employee_addition_log', JSON.stringify(this.employeeAdditionLog));
    } catch (e) {}
    this.renderPegawaiChartsAndStats();
  }

  /**
   * Catat penambahan user baru (kumulatif & persisten, tidak berkurang saat dihapus)
   */
  recordUserAddition(isoDate = null) {
    const dateStr = isoDate || this.getTodayDateString();
    if (!this.userAdditionLog) this.userAdditionLog = [];
    this.userAdditionLog.push(`${dateStr} 12:00:00`);
    try {
      const history = JSON.parse(localStorage.getItem('user_added_history') || '{}');
      history[dateStr] = (history[dateStr] || 0) + 1;
      localStorage.setItem('user_added_history', JSON.stringify(history));
      localStorage.setItem('user_addition_log', JSON.stringify(this.userAdditionLog));
    } catch (e) {}
    this.renderUsersChartsAndStats();
  }

  /**
   * Helper format tanggal YYYY-MM-DD
   */
  getTodayDateString() {
    return getTodayDateString();
  }

  /**
   * Format tanggal lokal Indonesia
   */
  formatDateIndo(dateStr) {
    return formatDateIndo(dateStr);
  }

  /**
   * Ucapan salam dinamis berdasarkan jam lokal (Pagi/Siang/Sore/Malam)
   * @param {string} name
   */
  getGreeting(name) {
    const hour = new Date().getHours();
    let greet = 'Selamat Datang';
    if (hour >= 4 && hour < 11) greet = 'Selamat Pagi';
    else if (hour >= 11 && hour < 15) greet = 'Selamat Siang';
    else if (hour >= 15 && hour < 18) greet = 'Selamat Sore';
    else greet = 'Selamat Malam';
    return `${greet}, ${name || 'Pegawai'}`;
  }

  /**
   * Format hari dan tanggal lengkap bahasa Indonesia (Contoh: Jumat, 20 November 2026)
   */
  getFormattedTodayDate() {
    return new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  /**
   * Menggeser indikator lengkung (#sidebar-merged-tab) ke posisi item aktif secara mulus dan presisi
   * @param {string|null} [targetTabName] Nama tab target spesifik (opsional)
   */
  moveSidebarTab(targetTabName = null) {
    const indicator = document.getElementById('sidebar-merged-tab');
    if (!indicator) return;

    const nav = document.querySelector('.sidebar-nav');
    if (!nav) return;

    const tab = targetTabName || this.activeTab;

    // 1. Prioritaskan mencari tombol aktif dari role saat ini yang sesuai target tab dan TERLIHAT
    let activeItem = null;
    if (tab) {
      const candidates = Array.from(document.querySelectorAll(`.sidebar-nav .sb-item[data-tab="${tab}"]`));
      activeItem = candidates.find(el => el.offsetParent !== null) || candidates[0];
    }

    // 2. Jika belum ditemukan, cari item dengan aria-current="page" atau .active yang visible
    if (!activeItem || activeItem.offsetParent === null) {
      const allActive = Array.from(document.querySelectorAll('.sidebar-nav .sb-item[aria-current="page"], .sidebar-nav .sb-item.active'));
      activeItem = allActive.find(el => el.offsetParent !== null) || allActive[0];
    }

    // 3. Jika tidak ada item yang aktif, sembunyikan indikator
    if (!activeItem || activeItem.offsetParent === null) {
      indicator.style.opacity = '0';
      return;
    }

    // 4. Hitung posisi top presisi
    // Gunakan getBoundingClientRect yang dinormalisasi dengan scrollTop container nav
    const navRect = nav.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    const top = (itemRect.top - navRect.top) + (nav.scrollTop || 0);
    const h = itemRect.height || activeItem.offsetHeight || 48;

    // Hindari perhitungan saat elemen belum selesai dirender (tinggi 0)
    if (h <= 0) return;

    indicator.style.transform = `translateY(${Math.round(top)}px)`;
    indicator.style.height = `${h}px`;
    indicator.style.opacity = '1';

    if (!indicator.classList.contains('ready')) {
      requestAnimationFrame(() => {
        indicator.classList.add('ready');
      });
    }
  }

  /**
   * Toggle ciutkan / perluas sidebar
   * @param {boolean|undefined} force
   */
  toggleSidebarCollapse(force) {
    const sb = document.getElementById('sb');
    const flip = document.getElementById('flip');
    const ov = document.getElementById('ov');
    if (!sb) return;

    const isCurrentlyCollapsed = sb.getAttribute('data-collapsed') === 'true';
    const shouldCollapse = force !== undefined ? Boolean(force) : !isCurrentlyCollapsed;

    sb.setAttribute('data-collapsed', shouldCollapse ? 'true' : 'false');

    if (flip) {
      flip.setAttribute('aria-label', shouldCollapse ? 'Perluas sidebar' : 'Ciutkan sidebar');
    }

    if (ov) {
      if (!shouldCollapse && window.innerWidth < 640) {
        ov.classList.remove('hidden');
      } else {
        ov.classList.add('hidden');
      }
    }

    try {
      localStorage.setItem('sb-collapsed', shouldCollapse ? 'true' : 'false');
    } catch (e) {}

    setTimeout(() => this.moveSidebarTab(), 50);
    setTimeout(() => this.moveSidebarTab(), 280);
  }

  /**
   * Mengatur visibilitas tombol reset filter dengan transisi halus
   * @param {HTMLElement|string} btnEl 
   * @param {boolean} isVisible 
   */
  setFilterResetVisibility(btnEl, isVisible) {
    const btn = typeof btnEl === 'string' ? document.getElementById(btnEl) : btnEl;
    if (!btn) return;

    if (isVisible) {
      btn.classList.remove('is-hidden');
      btn.classList.add('is-visible');
    } else {
      btn.classList.remove('is-visible');
      btn.classList.add('is-hidden');
    }
  }

  /**
   * Perbarui tampilan profil pengguna di sidebar & header
   * @param {Object} [user]
   */
  updateSidebarProfile(user = null) {
    if (user) {
      let resolvedName = user.nama || user.name || user.username || 'Pengguna';
      if (user.role === 'employee' && user.username === 'rais' && resolvedName.toLowerCase().includes('admin')) {
        resolvedName = 'Muhammad Rais Annafis';
      }
      this.currentUser = {
        ...(this.currentUser || {}),
        ...user,
        nama: resolvedName,
        name: resolvedName
      };
    }

    const sidebarUserName = document.getElementById('dash-user-name');
    const sidebarUserRole = document.getElementById('dash-user-role');
    const sidebarUserAvatar = document.getElementById('dash-user-avatar');
    const topbarUserBadge = document.getElementById('topbar-user-badge');

    // Dapatkan Name bersih (prioritaskan nama terbaru dari user)
    let displayName = this.currentUser?.name || this.currentUser?.nama || 'Admin';
    if (this.currentUser?.role === 'employee' && this.currentUser?.username === 'rais' && displayName.toLowerCase().includes('admin')) {
      displayName = 'Muhammad Rais Annafis';
      this.currentUser.name = displayName;
      this.currentUser.nama = displayName;
    }

    // Dapatkan Username murni tanpa domain email
    let cleanUsername = this.currentUser?.username || 'admin';
    if (cleanUsername.includes('@')) {
      cleanUsername = cleanUsername.split('@')[0];
    }

    // Inisial avatar (2 huruf)
    let initialLetters = 'AD';
    if (displayName) {
      const parts = displayName.trim().split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        initialLetters = (parts[0][0] + parts[1][0]).toUpperCase();
      } else if (parts.length === 1 && parts[0].length >= 2) {
        initialLetters = parts[0].substring(0, 2).toUpperCase();
      } else if (parts.length === 1) {
        initialLetters = parts[0][0].toUpperCase();
      }
    }

    if (sidebarUserName) {
      sidebarUserName.textContent = displayName;
      sidebarUserName.title = displayName;
    }
    if (sidebarUserRole) {
      sidebarUserRole.textContent = cleanUsername;
      sidebarUserRole.title = cleanUsername;
    }
    if (sidebarUserAvatar) {
      sidebarUserAvatar.textContent = initialLetters;
      sidebarUserAvatar.title = displayName;
    }
    if (topbarUserBadge) {
      topbarUserBadge.textContent = cleanUsername;
    }
  }

  /**
   * Inisialisasi Dashboard sesuai role (Admin vs Employee) & tab aktif
   * @param {any} user 
   * @param {string|null} initialTab
   */
  async init(user, initialTab = null) {
    const rawUser = user || (typeof sessionManager.getUser === 'function' ? sessionManager.getUser() : null);
    if (rawUser) {
      let resolvedName = rawUser.nama || rawUser.name || rawUser.username || 'Pengguna';
      if (rawUser.role === 'employee' && rawUser.username === 'rais' && resolvedName.toLowerCase().includes('admin')) {
        resolvedName = 'Muhammad Rais Annafis';
      }
      this.currentUser = {
        ...rawUser,
        nama: resolvedName,
        name: resolvedName
      };
    } else {
      this.currentUser = {
        name: 'Admin Kemenkumham Babel',
        nama: 'Admin Kemenkumham Babel',
        username: 'admin@kemenkumbabel.id',
        role: 'admin'
      };
    }

    const isEmployee = this.currentUser.role === 'employee';

    // 1. Setup user profile info di sidebar & header (Name di atas, Username di bawah - bukan email)
    this.updateSidebarProfile(this.currentUser);

    // 2. Tampilkan menu sidebar sesuai Role (Sesuai database/absensi-flow.txt)
    const navEmpGroup = document.getElementById('nav-employee-group');
    const navAdminGroup = document.getElementById('nav-admin-group');

    if (isEmployee) {
      if (navEmpGroup) navEmpGroup.style.display = 'flex';
      if (navAdminGroup) navAdminGroup.style.display = 'none';
    } else {
      if (navEmpGroup) navEmpGroup.style.display = 'none';
      if (navAdminGroup) navAdminGroup.style.display = 'flex';
    }

    // 3. Pastikan sidebar langsung hide / ciutkan (data-collapsed="true") tanpa animasi untuk awal buka dashboard
    const sb = document.getElementById('sb');
    const flip = document.getElementById('flip');
    if (sb) {
      sb.setAttribute('data-collapsed', 'true');
    }
    if (flip) {
      flip.setAttribute('aria-label', 'Perluas sidebar');
    }
    try {
      localStorage.setItem('sb-collapsed', 'true');
    } catch (e) {}

    // 4. Inisialisasi Jam Digital Realtime dengan Animasi Slide-Up
    realtimeClock.init();

    // 5. TENTUKAN TAB DAN PINDAHKAN VIEW SEBELUM MEMBUAT DASHBOARD TERLIHAT
    // Ini krusial agar tidak ada "preview nyangkut" dari tab admin sebelum berpindah ke employee
    const startTab = initialTab || (isEmployee ? 'employee-absen' : 'dashboard');
    this.switchTab(startTab, false);
    setTimeout(() => this.moveSidebarTab(), 80);

    // 6. Bersihkan tabel jika login sebagai employee agar tidak memuat sisa renderan admin lama
    if (isEmployee) {
      const tbody = document.getElementById('emp-today-attendance-tbody');
      if (tbody) {
        let displayName = this.currentUser.nama || this.currentUser.name || this.currentUser.username || 'Pegawai';
        if (this.currentUser.role === 'employee' && this.currentUser.username === 'rais' && displayName.toLowerCase().includes('admin')) {
          displayName = 'Muhammad Rais Annafis';
        }
        tbody.innerHTML = `
          <tr>
            <td style="font-weight: 500; color: var(--text-title);">${displayName}</td>
            <td style="font-variant-numeric: tabular-nums;">-</td>
            <td style="font-variant-numeric: tabular-nums;">-</td>
          </tr>
        `;
      }
    }

    // 7. SEKARANG SETELAH TAB & ROLE TERPASANG DENGAN BENAR, BARU TAMPILKAN DASHBOARD
    this.showDashboardView();

    // 8. Setup jam digital real-time WIB
    this.startLiveClock();

    // 9. Inisialisasi event listeners navigasi & kontrol (hanya sekali)
    if (!this.eventsBound) {
      this.bindEvents();
      this.eventsBound = true;
    }

    // 10. Muat data awal
    const dateInput = document.getElementById('dash-date-filter');
    if (dateInput) dateInput.value = this.selectedDate;

    await this.refreshData();
  }

  /**
   * Jalankan jam digital real-time WIB
   */
  startLiveClock() {
    if (this.clockInterval) clearInterval(this.clockInterval);

    const clockEl = document.getElementById('live-clock-text');

    const updateTime = () => {
      const now = new Date();
      let hours = now.getHours();
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      const hh = String(hours).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      if (clockEl) clockEl.textContent = `${hh}:${mm} ${ampm}`;

      // Periksa status tombol setiap detik jika di halaman absen employee
      if (this.activeTab === 'employee-absen') {
        this.updateEmployeeAbsenStatus();
      }
    };

    updateTime();
    this.clockInterval = setInterval(updateTime, 1000);
  }

  /**
   * Pasang semua event listener komponen dashboard
   */
  bindEvents() {
    // Menu Sidebar Navigasi
    const navItems = document.querySelectorAll('.sidebar-nav .sb-item[data-tab]');
    navItems.forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const tab = item.getAttribute('data-tab');
        this.switchTab(tab);
      });
    });

    // Tombol Ciutkan / Perluas (#flip)
    const btnFlip = document.getElementById('flip');
    if (btnFlip) {
      btnFlip.addEventListener('click', (e) => {
        e.preventDefault();
        this.toggleSidebarCollapse();
      });
    }

    // Backdrop overlay mobile (#ov)
    const ov = document.getElementById('ov');
    if (ov) {
      ov.addEventListener('click', () => {
        this.toggleSidebarCollapse(true);
      });
    }

    // Keyboard shortcut: Ctrl + B untuk toggle sidebar, Escape untuk tutup di mobile
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        this.toggleSidebarCollapse();
      } else if (e.key === 'Escape' && window.innerWidth < 640) {
        const sb = document.getElementById('sb');
        if (sb && sb.getAttribute('data-collapsed') === 'false') {
          this.toggleSidebarCollapse(true);
        }
      }
    });

    // Window resize untuk memperbarui posisi tab merged
    window.addEventListener('resize', () => {
      this.moveSidebarTab();
    });

    // Tombol Logout
    const btnLogout = document.getElementById('btn-dash-logout');
    if (btnLogout) {
      btnLogout.addEventListener('click', () => this.handleLogout());
    }

    // Tombol Absen Sekarang (Employee Camera View)
    const btnAbsen = document.getElementById('btn-absen-sekarang');
    if (btnAbsen) {
      btnAbsen.addEventListener('click', () => this.handleAbsenSekarangClick());
    }

    // Filter Tanggal Dashboard Admin
    const dateInput = document.getElementById('dash-date-filter');
    if (dateInput) {
      dateInput.addEventListener('change', (e) => {
        this.selectedDate = e.target.value;
        this.refreshData();
      });
    }

    // Tombol Hari Ini
    const btnToday = document.getElementById('btn-filter-today');
    if (btnToday) {
      btnToday.addEventListener('click', () => {
        this.selectedDate = this.getTodayDateString();
        if (dateInput) dateInput.value = this.selectedDate;
        this.refreshData();
      });
    }

    // Filter Tanggal di Tabel Riwayat Absensi Saya (Employee)
    const empRiwayatDateInput = document.getElementById('emp-riwayat-date-filter');
    const btnClearEmpRiwayatDate = document.getElementById('btn-clear-emp-riwayat-date');

    const syncEmpRiwayatResetBtn = () => {
      const hasVal = Boolean(empRiwayatDateInput && empRiwayatDateInput.value);
      this.setFilterResetVisibility(btnClearEmpRiwayatDate, hasVal);
    };

    if (empRiwayatDateInput) {
      syncEmpRiwayatResetBtn();
      empRiwayatDateInput.addEventListener('change', (e) => {
        syncEmpRiwayatResetBtn();
        this.renderEmpPersonalRiwayatTable(e.target.value);
      });
      empRiwayatDateInput.addEventListener('input', () => {
        syncEmpRiwayatResetBtn();
        if (!empRiwayatDateInput.value) {
          this.renderEmpPersonalRiwayatTable(null);
        }
      });
    }
    if (btnClearEmpRiwayatDate) {
      btnClearEmpRiwayatDate.addEventListener('click', () => {
        if (empRiwayatDateInput) empRiwayatDateInput.value = '';
        syncEmpRiwayatResetBtn();
        this.renderEmpPersonalRiwayatTable(null);
      });
    }

    // Filter Tanggal pada Line Chart Dashboard Admin
    const dashChartDateFilter = document.getElementById('dash-chart-date-filter');
    const btnClearDashChartDate = document.getElementById('btn-clear-dash-chart-date');
    if (dashChartDateFilter) {
      const syncDashChartReset = () => {
        this.setFilterResetVisibility(btnClearDashChartDate, Boolean(dashChartDateFilter.value));
      };
      syncDashChartReset();
      dashChartDateFilter.addEventListener('change', (e) => {
        syncDashChartReset();
        this.renderCharts(e.target.value);
      });
      dashChartDateFilter.addEventListener('input', (e) => {
        syncDashChartReset();
        this.renderCharts(e.target.value);
      });
    }
    if (btnClearDashChartDate) {
      btnClearDashChartDate.addEventListener('click', () => {
        if (dashChartDateFilter) dashChartDateFilter.value = '';
        this.setFilterResetVisibility(btnClearDashChartDate, false);
        this.renderCharts(null);
      });
    }

    // Filter Tanggal di Tabel Aktivitas Absensi Pegawai (Dashboard Admin)
    const dashDateFilter = document.getElementById('dash-date-filter');
    const btnDashDateToday = document.getElementById('btn-dash-date-today');

    const syncDashDateResetBtn = () => {
      const todayStr = this.getTodayDateString();
      const isCustom = Boolean(dashDateFilter && dashDateFilter.value && dashDateFilter.value !== todayStr);
      this.setFilterResetVisibility(btnDashDateToday, isCustom);
    };

    if (dashDateFilter) {
      dashDateFilter.value = this.selectedDate;
      syncDashDateResetBtn();
      dashDateFilter.addEventListener('change', (e) => {
        syncDashDateResetBtn();
        this.selectedDate = e.target.value || this.getTodayDateString();
        this.renderDashboardRecentTable();
      });
      dashDateFilter.addEventListener('input', () => {
        syncDashDateResetBtn();
      });
    }
    if (btnDashDateToday) {
      btnDashDateToday.addEventListener('click', () => {
        this.selectedDate = this.getTodayDateString();
        if (dashDateFilter) dashDateFilter.value = this.selectedDate;
        syncDashDateResetBtn();
        this.renderDashboardRecentTable();
      });
    }

    // Filter Tanggal pada Line Chart Tab Riwayat Absen (Admin)
    const riwayatChartDateFilter = document.getElementById('riwayat-chart-date-filter');
    const btnClearRiwayatChartDate = document.getElementById('btn-clear-riwayat-chart-date');
    if (riwayatChartDateFilter) {
      const syncRiwayatChartReset = () => {
        this.setFilterResetVisibility(btnClearRiwayatChartDate, Boolean(riwayatChartDateFilter.value));
      };
      syncRiwayatChartReset();
      riwayatChartDateFilter.addEventListener('change', (e) => {
        syncRiwayatChartReset();
        this.renderRiwayatCharts(e.target.value);
      });
      riwayatChartDateFilter.addEventListener('input', (e) => {
        syncRiwayatChartReset();
        this.renderRiwayatCharts(e.target.value);
      });
    }
    if (btnClearRiwayatChartDate) {
      btnClearRiwayatChartDate.addEventListener('click', () => {
        if (riwayatChartDateFilter) riwayatChartDateFilter.value = '';
        this.setFilterResetVisibility(btnClearRiwayatChartDate, false);
        this.renderRiwayatCharts(null);
      });
    }

    // Search & Filter Tanggal di Tabel Riwayat Absensi Semua Pegawai (Admin)
    const searchRiwayat = document.getElementById('riwayat-search-input');
    const riwayatDateFilter = document.getElementById('riwayat-date-filter');
    const btnClearRiwayatDate = document.getElementById('btn-clear-riwayat-date');

    const syncRiwayatResetBtn = () => {
      const isFiltered = Boolean((riwayatDateFilter && riwayatDateFilter.value) || (searchRiwayat && searchRiwayat.value.trim()));
      this.setFilterResetVisibility(btnClearRiwayatDate, isFiltered);
    };

    if (searchRiwayat) {
      searchRiwayat.addEventListener('input', () => {
        syncRiwayatResetBtn();
        this.applyRiwayatFilter();
      });
    }
    if (riwayatDateFilter) {
      syncRiwayatResetBtn();
      riwayatDateFilter.addEventListener('change', () => {
        syncRiwayatResetBtn();
        this.applyRiwayatFilter();
      });
      riwayatDateFilter.addEventListener('input', () => {
        syncRiwayatResetBtn();
        this.applyRiwayatFilter();
      });
    }
    if (btnClearRiwayatDate) {
      btnClearRiwayatDate.addEventListener('click', () => {
        if (riwayatDateFilter) riwayatDateFilter.value = '';
        if (searchRiwayat) searchRiwayat.value = '';
        syncRiwayatResetBtn();
        this.applyRiwayatFilter();
      });
    }

    // Filter Tanggal pada Line Chart Tab Data Employee (Admin)
    const pegawaiChartDateFilter = document.getElementById('pegawai-chart-date-filter');
    const btnClearPegawaiChartDate = document.getElementById('btn-clear-pegawai-chart-date');
    if (pegawaiChartDateFilter) {
      const syncPegawaiChartReset = () => {
        this.setFilterResetVisibility(btnClearPegawaiChartDate, Boolean(pegawaiChartDateFilter.value));
      };
      syncPegawaiChartReset();
      pegawaiChartDateFilter.addEventListener('change', (e) => {
        syncPegawaiChartReset();
        this.renderPegawaiChart(e.target.value);
      });
      pegawaiChartDateFilter.addEventListener('input', (e) => {
        syncPegawaiChartReset();
        this.renderPegawaiChart(e.target.value);
      });
    }
    if (btnClearPegawaiChartDate) {
      btnClearPegawaiChartDate.addEventListener('click', () => {
        if (pegawaiChartDateFilter) pegawaiChartDateFilter.value = '';
        this.setFilterResetVisibility(btnClearPegawaiChartDate, false);
        this.renderPegawaiChart(null);
      });
    }

    // Search & Filter Tanggal di Tabel Data Employee (Admin)
    const searchPegawai = document.getElementById('pegawai-search-input');
    const pegawaiDateFilter = document.getElementById('pegawai-date-filter');
    const btnClearPegawaiDate = document.getElementById('btn-clear-pegawai-date');

    const syncPegawaiTableReset = () => {
      const isFiltered = Boolean((pegawaiDateFilter && pegawaiDateFilter.value) || (searchPegawai && searchPegawai.value.trim()));
      this.setFilterResetVisibility(btnClearPegawaiDate, isFiltered);
    };

    if (searchPegawai) {
      searchPegawai.addEventListener('input', () => {
        syncPegawaiTableReset();
        this.applyPegawaiFilter();
      });
    }
    if (pegawaiDateFilter) {
      syncPegawaiTableReset();
      pegawaiDateFilter.addEventListener('change', () => {
        syncPegawaiTableReset();
        this.applyPegawaiFilter();
      });
      pegawaiDateFilter.addEventListener('input', () => {
        syncPegawaiTableReset();
        this.applyPegawaiFilter();
      });
    }
    if (btnClearPegawaiDate) {
      btnClearPegawaiDate.addEventListener('click', () => {
        if (pegawaiDateFilter) pegawaiDateFilter.value = '';
        if (searchPegawai) searchPegawai.value = '';
        syncPegawaiTableReset();
        this.applyPegawaiFilter();
      });
    }

    // Filter Tanggal pada Line Chart Tab Data Users (Admin)
    const usersChartDateFilter = document.getElementById('users-chart-date-filter');
    const btnClearUsersChartDate = document.getElementById('btn-clear-users-chart-date');
    if (usersChartDateFilter) {
      const syncUsersChartReset = () => {
        this.setFilterResetVisibility(btnClearUsersChartDate, Boolean(usersChartDateFilter.value));
      };
      syncUsersChartReset();
      usersChartDateFilter.addEventListener('change', (e) => {
        syncUsersChartReset();
        this.renderUsersChart(e.target.value);
      });
      usersChartDateFilter.addEventListener('input', (e) => {
        syncUsersChartReset();
        this.renderUsersChart(e.target.value);
      });
    }
    if (btnClearUsersChartDate) {
      btnClearUsersChartDate.addEventListener('click', () => {
        if (usersChartDateFilter) usersChartDateFilter.value = '';
        this.setFilterResetVisibility(btnClearUsersChartDate, false);
        this.renderUsersChart(null);
      });
    }

    // Search & Filter Tanggal di Tabel Data Users (Admin)
    const searchUsers = document.getElementById('users-search-input');
    const usersDateFilter = document.getElementById('users-date-filter');
    const btnClearUsersDate = document.getElementById('btn-clear-users-date');

    const syncUsersTableReset = () => {
      const isFiltered = Boolean((usersDateFilter && usersDateFilter.value) || (searchUsers && searchUsers.value.trim()));
      this.setFilterResetVisibility(btnClearUsersDate, isFiltered);
    };

    if (searchUsers) {
      searchUsers.addEventListener('input', () => {
        syncUsersTableReset();
        this.applyUsersFilter();
      });
    }
    if (usersDateFilter) {
      syncUsersTableReset();
      usersDateFilter.addEventListener('change', () => {
        syncUsersTableReset();
        this.applyUsersFilter();
      });
      usersDateFilter.addEventListener('input', () => {
        syncUsersTableReset();
        this.applyUsersFilter();
      });
    }
    if (btnClearUsersDate) {
      btnClearUsersDate.addEventListener('click', () => {
        if (usersDateFilter) usersDateFilter.value = '';
        if (searchUsers) searchUsers.value = '';
        syncUsersTableReset();
        this.applyUsersFilter();
      });
    }
    const btnAddUser = document.getElementById('btn-add-user');
    if (btnAddUser) {
      btnAddUser.addEventListener('click', () => userModalController.open(null));
    }
    userModalController.bindEvents(ApiService, () => this.loadUsers());

    // Tombol Export CSV di Tabel Riwayat Absensi
    const btnExportRiwayat = document.getElementById('btn-export-riwayat-csv');
    if (btnExportRiwayat) {
      btnExportRiwayat.addEventListener('click', async () => {
        const origContent = btnExportRiwayat.innerHTML;
        btnExportRiwayat.disabled = true;
        try {
          await this.handleExportCsv(null);
        } finally {
          btnExportRiwayat.disabled = false;
          btnExportRiwayat.innerHTML = origContent;
        }
      });
    }

    const btnExportToday = document.getElementById('btn-export-today-csv');
    if (btnExportToday) {
      btnExportToday.addEventListener('click', () => this.handleExportCsv(this.selectedDate));
    }

    const btnExportAll = document.getElementById('btn-export-all-csv');
    if (btnExportAll) {
      btnExportAll.addEventListener('click', () => this.handleExportCsv(null));
    }

    // Tombol Tambah Pegawai Baru
    const btnAddPegawai = document.getElementById('btn-add-pegawai');
    if (btnAddPegawai) {
      btnAddPegawai.addEventListener('click', () => this.openEmployeeModal(null));
    }

    // Shortcut Button Cards di Dashboard Admin (Navigasi Langsung ke Tab Terkait, Bukan Buka Modal)
    const btnShortcutPeserta = document.getElementById('btn-shortcut-add-peserta');
    if (btnShortcutPeserta) {
      btnShortcutPeserta.addEventListener('click', (e) => {
        e.preventDefault();
        this.switchTab('pegawai');
      });
    }

    const btnShortcutUser = document.getElementById('btn-shortcut-add-user');
    if (btnShortcutUser) {
      btnShortcutUser.addEventListener('click', (e) => {
        e.preventDefault();
        this.switchTab('users');
      });
    }

    // Modal Form Pegawai Close
    const btnCloseEmpModal = document.getElementById('btn-close-emp-modal');
    const btnCancelEmpModal = document.getElementById('btn-cancel-emp-modal');
    const empModalBackdrop = document.getElementById('employee-modal');

    if (btnCloseEmpModal) btnCloseEmpModal.addEventListener('click', () => this.closeEmployeeModal());
    if (btnCancelEmpModal) btnCancelEmpModal.addEventListener('click', () => this.closeEmployeeModal());
    if (empModalBackdrop) {
      empModalBackdrop.addEventListener('click', (e) => {
        if (e.target === empModalBackdrop) this.closeEmployeeModal();
      });
    }

    // Submit Form Pegawai
    const formEmp = document.getElementById('form-employee');
    if (formEmp) {
      formEmp.addEventListener('submit', (e) => this.handleSaveEmployee(e));
    }

    // Modal Close
    const btnCloseModal = document.getElementById('btn-close-modal');
    const btnModalCloseFooter = document.getElementById('btn-modal-close-footer');
    const modalBackdrop = document.getElementById('attendance-modal');

    if (btnCloseModal) btnCloseModal.addEventListener('click', () => this.closeDetailModal());
    if (btnModalCloseFooter) btnModalCloseFooter.addEventListener('click', () => this.closeDetailModal());
    if (modalBackdrop) {
      modalBackdrop.addEventListener('click', (e) => {
        if (e.target === modalBackdrop) this.closeDetailModal();
      });
    }
  }

  /**
   * Inisialisasi streaming kamera webcam HTML5
   */
  async initCamera() {
    await cameraService.initCamera(
      document.getElementById('camera-video-stream'),
      document.getElementById('camera-fallback'),
      document.getElementById('camera-fallback-msg')
    );
    this.cameraStream = cameraService.stream;
  }

  /**
   * Tampilkan fallback jika webcam tidak tersedia
   */
  showCameraFallback(msg) {
    cameraService.showFallback(
      document.getElementById('camera-fallback'),
      document.getElementById('camera-fallback-msg'),
      msg
    );
  }

  /**
   * Hentikan streaming kamera webcam
   */
  stopCamera() {
    cameraService.stopCamera();
    this.cameraStream = null;
  }

  /**
   * Tampilkan kontainer dashboard dan sembunyikan auth view (dengan transisi halus)
   */
  showDashboardView() {
    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');
    const dashboardView = document.getElementById('admin-dashboard');

    if (authWrapper) authWrapper.style.display = 'none';
    if (ambientBg) ambientBg.style.display = 'none';
    if (dashboardView) {
      dashboardView.style.display = 'flex';
      dashboardView.classList.remove('view-transition-fade-out');
      dashboardView.classList.add('view-transition-fade-in');
      setTimeout(() => {
        dashboardView.classList.remove('view-transition-fade-in');
      }, 350);
    }
  }

  /**
   * Sembunyikan kontainer dashboard
   */
  hideDashboardView() {
    const dashboardView = document.getElementById('admin-dashboard');
    if (dashboardView) dashboardView.style.display = 'none';
  }

  /**
   * Berpindah antar Tab View
   * @param {string} tabName 
   * @param {boolean} updateHash
   */
  switchTab(tabName, updateHash = true) {
    if (tabName === 'export') {
      tabName = 'riwayat';
    }
    if (tabName === 'absen') {
      tabName = 'employee-absen';
    }
    if (tabName === 'riwayat-pribadi') {
      tabName = 'employee-riwayat';
    }

    const previousTab = this.activeTab;
    this.activeTab = tabName;

    // Perbarui sesi aktif di storage
    sessionManager.updateActiveTab(tabName);

    // Sinkronkan rute URL hash jika diperlukan
    if (updateHash) {
      const targetHash = sessionManager.getHashForTab(tabName);
      if (window.location.hash !== targetHash) {
        history.replaceState(null, '', targetHash);
      }
    }

    // 1. Update status active pada nav item sidebar
    const navItems = document.querySelectorAll('.sidebar-nav .sb-item[data-tab]');
    navItems.forEach(item => {
      if (item.getAttribute('data-tab') === tabName) {
        item.classList.add('active');
        item.setAttribute('aria-current', 'page');
      } else {
        item.classList.remove('active');
        item.removeAttribute('aria-current');
      }
    });

    // Geser indikator tab merged melengkung secara instan dan sinkron
    this.moveSidebarTab(tabName);
    requestAnimationFrame(() => this.moveSidebarTab(tabName));
    setTimeout(() => this.moveSidebarTab(tabName), 60);
    setTimeout(() => this.moveSidebarTab(tabName), 180);

    // 2. Tampilkan view section yang bersesuaian dengan transisi smooth
    const views = {
      'employee-absen': document.getElementById('tab-view-employee-absen'),
      'employee-riwayat': document.getElementById('tab-view-employee-riwayat'),
      'dashboard': document.getElementById('tab-view-dashboard'),
      'riwayat': document.getElementById('tab-view-riwayat'),
      'pegawai': document.getElementById('tab-view-pegawai'),
      'users': document.getElementById('tab-view-users'),
    };

    Object.keys(views).forEach(key => {
      if (views[key]) {
        if (key === tabName) {
          views[key].style.display = 'flex';
          views[key].style.opacity = '1';
          // Trigger ulang animasi tabFadeSlideIn yang mulus
          views[key].classList.remove('tab-content-section');
          void views[key].offsetWidth; // reflow trigger
          views[key].classList.add('tab-content-section');
        } else {
          views[key].style.display = 'none';
          views[key].classList.remove('tab-content-section');
        }
      }
    });

    // 3. Update header hero dinamis (Salam Sapaan & Tanggal Terkini)
    if (tabName === 'employee-absen') {
      const empTitle = document.getElementById('emp-greeting-title');
      const empSub = document.getElementById('emp-greeting-subtitle');
      const user = this.currentUser || (typeof sessionManager.getEmployee === 'function' ? sessionManager.getEmployee() : null) || (typeof sessionManager.getUser === 'function' ? sessionManager.getUser() : null);
      let empName = user?.nama || user?.name || user?.username || 'Pegawai';
      if (user?.role === 'employee' && user?.username === 'rais' && empName.toLowerCase().includes('admin')) {
        empName = 'Muhammad Rais Annafis';
      }
      if (empTitle) empTitle.textContent = this.getGreeting(empName);
      if (empSub) empSub.textContent = `Silakan lakukan pencatatan absensi kehadiran magang hari ini, ${this.getFormattedTodayDate()}`;
    } else if (tabName === 'dashboard') {
      const dashSub = document.getElementById('dash-hero-subtitle');
      if (dashSub) dashSub.textContent = `Ringkasan kehadiran magang, ${this.getFormattedTodayDate()}`;
    }

    // Pastikan jam digital realtime terpasang & aktif
    realtimeClock.init();

    // Geser indikator tab merged melengkung
    this.moveSidebarTab(tabName);
    setTimeout(() => this.moveSidebarTab(tabName), 60);

    // Kontrol kamera webcam: aktifkan saat di menu absen, matikan jika pindah tab
    if (tabName === 'employee-absen') {
      this.initCamera();
      this.updateEmployeeAbsenStatus();
      this.renderEmpTodayTable();
    } else {
      if (previousTab === 'employee-absen') {
        this.stopCamera();
      }
      if (tabName === 'employee-riwayat') {
        this.renderEmpPersonalRiwayatTable();
      }
      if (tabName === 'users') {
        if (this.usersLineChartInstance) {
          try { this.usersLineChartInstance.destroy(); } catch (e) {}
          this.usersLineChartInstance = null;
        }
        this.loadUsers();
        this.renderUsersChartsAndStats();
      }
      if (tabName === 'dashboard') {
        if (this.lineChartInstance) {
          try { this.lineChartInstance.destroy(); } catch (e) {}
          this.lineChartInstance = null;
        }
        if (this.pieChartInstance) {
          try { this.pieChartInstance.destroy(); } catch (e) {}
          this.pieChartInstance = null;
        }
        this.renderCharts();
      }
      if (tabName === 'riwayat') {
        if (this.riwayatLineChartInstance) {
          try { this.riwayatLineChartInstance.destroy(); } catch (e) {}
          this.riwayatLineChartInstance = null;
        }
        if (this.riwayatPieChartInstance) {
          try { this.riwayatPieChartInstance.destroy(); } catch (e) {}
          this.riwayatPieChartInstance = null;
        }
        this.renderRiwayatChartsAndStats();
      }
      if (tabName === 'pegawai') {
        if (this.pegawaiLineChartInstance) {
          try { this.pegawaiLineChartInstance.destroy(); } catch (e) {}
          this.pegawaiLineChartInstance = null;
        }
        this.renderPegawaiChartsAndStats();
      }
    }
  }

  /**
   * Segarkan seluruh data dari backend SQLite
   */
  async refreshData() {
    await Promise.all([
      this.loadSummary(),
      this.loadAttendance(),
      this.loadEmployees(),
      this.loadUsers(),
    ]);

    if (this.currentUser && this.currentUser.role === 'employee') {
      this.updateEmployeeAbsenStatus();
      this.renderEmpTodayTable();
      this.renderEmpPersonalRiwayatTable();
    } else {
      this.updateShortcutStats();
      this.renderCharts();
    }
  }

  /**
   * Perbarui mini stat indicators pada shortcut button Tambah Peserta & Tambah Users di Dashboard
   */
  updateShortcutStats() {
    const elEmp = document.getElementById('shortcut-total-employee-count');
    if (elEmp) {
      const empCount = Array.isArray(this.employeeCache) ? this.employeeCache.length : 0;
      elEmp.textContent = `${empCount} Pegawai`;
    }
    const elUser = document.getElementById('shortcut-total-users-count');
    if (elUser) {
      const userCount = Array.isArray(this.userCache) ? this.userCache.length : 0;
      elUser.textContent = `${userCount} Users`;
    }
  }

  /**
   * Memuat ringkasan statistik 5 kartu admin (selalu berbasis hari ini agar stat card tidak berubah karena filter)
   */
  async loadSummary() {
    const today = this.getTodayDateString();
    const res = await ApiService.getDashboardSummary(today);
    if (!res.success || !res.data) return;

    const data = res.data;
    this.summaryData = data;

    // 1. Yang Tidak Absen (Pergi)
    const elTidakPergi = document.getElementById('stat-tidak-pergi');
    if (elTidakPergi) elTidakPergi.textContent = data.tidak_absen_pergi ?? 0;

    // 2. Yang Tidak Absen Pulang (hanya dihitung setelah jam 18:00)
    const elTidakPulang = document.getElementById('stat-tidak-pulang');
    if (elTidakPulang) elTidakPulang.textContent = data.tidak_absen_pulang ?? 0;

    // 3. Yang Telat Absen (Pergi)
    const elTelatMasuk = document.getElementById('stat-telat-masuk');
    if (elTelatMasuk) elTelatMasuk.textContent = data.telat_masuk ?? data.telat_absen ?? 0;

    // 4. Total Kehadiran
    const elTotalHadir = document.getElementById('stat-total-hadir');
    if (elTotalHadir) elTotalHadir.textContent = data.total_hadir ?? 0;
  }

  /**
   * Plugin Chart.js untuk menampilkan teks di tengah pie chart (dinonaktifkan)
   * @param {string} subtitle
   */
  getCenterTextPlugin(subtitle = 'magang') {
    return {
      id: 'centerText_' + subtitle,
      beforeDraw(chart) {
        // Teks di tengah pie chart dinonaktifkan sesuai permintaan pengguna
      }
    };
  }

  /**
   * Plugin Chart.js untuk animasi penggambaran Line Chart yang mulus dari kiri ke kanan (Left-to-Right Progressive Trace)
   * Menggunakan horizontal clip-path reveal dengan kurva cubic-bezier (easeInOutCubic)
   * Menghilangkan glitch NaN, garis putus-putus, atau titik melompat pada category scale.
   */
  getLineTracePlugin() {
    return {
      id: 'smoothLineTracePlugin',
      beforeDatasetsDraw(chart) {
        if (typeof chart._traceProgress !== 'number' || chart._traceProgress >= 1) return;
        const { ctx, chartArea } = chart;
        if (!chartArea) return;

        ctx.save();
        ctx.beginPath();
        // Beri margin horizontal dan vertikal agar titik/garis tidak terpotong di tepi
        const clipX = chartArea.left - 4;
        const clipY = 0;
        const clipW = (chartArea.width + 8) * Math.max(0, chart._traceProgress);
        const clipH = chart.height;

        ctx.rect(clipX, clipY, Math.max(0, clipW), clipH);
        ctx.clip();
        chart._isTraceClipped = true;
      },
      afterDatasetsDraw(chart) {
        if (chart._isTraceClipped) {
          chart.ctx.restore();
          chart._isTraceClipped = false;
        }
      },
      beforeDestroy(chart) {
        if (chart._traceAnimId) {
          cancelAnimationFrame(chart._traceAnimId);
          chart._traceAnimId = null;
        }
      }
    };
  }

  /**
   * Jalankan animasi penggambaran line chart dari kiri ke kanan secara mulus
   * @param {Chart} chart - Instance Chart.js
   * @param {number} duration - Durasi animasi dalam milidetik (default 1250ms)
   */
  startLineTraceAnimation(chart, duration = 1250) {
    if (!chart) return;

    if (chart._traceAnimId) {
      cancelAnimationFrame(chart._traceAnimId);
      chart._traceAnimId = null;
    }

    const startTime = performance.now();
    chart._traceProgress = 0;

    const animate = (now) => {
      // Pastikan chart belum dihancurkan dan canvas masih aktif
      if (!chart || !chart.ctx || !chart.canvas) {
        if (chart && chart._traceAnimId) {
          cancelAnimationFrame(chart._traceAnimId);
          chart._traceAnimId = null;
        }
        return;
      }

      // Jika area chart belum terhitung (misal saat tab transisi), tunggu frame berikutnya
      if (!chart.chartArea || chart.chartArea.width <= 0) {
        chart._traceAnimId = requestAnimationFrame(animate);
        return;
      }

      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);

      // Kurva cubic-bezier easeInOutCubic yang sangat halus & natural:
      // f(t) = t < 0.5 ? 4*t^3 : 1 - Math.pow(-2*t + 2, 3) / 2
      chart._traceProgress = t < 0.5 
        ? 4 * t * t * t 
        : 1 - Math.pow(-2 * t + 2, 3) / 2;

      chart.draw();

      if (t < 1) {
        chart._traceAnimId = requestAnimationFrame(animate);
      } else {
        chart._traceProgress = 1;
        chart._traceAnimId = null;
        chart.draw();
      }
    };

    chart._traceAnimId = requestAnimationFrame(animate);
  }

  /**
   * Inisialisasi atau perbarui Line Chart & Pie Chart pada Dashboard Admin
   * UI Dark Modern AMOLED dengan animasi halus (smooth transitions)
   * Hanya grafik yang berubah berdasarkan chartDate, stat cards tetap stabil.
   */
  renderCharts(chartDate = null) {
    if (typeof window.Chart === 'undefined') {
      return;
    }

    const lineCanvas = document.getElementById('chart-tren-line');
    const pieCanvas = document.getElementById('chart-status-pie');
    if (!lineCanvas || !pieCanvas) return;

    // Cek apakah tab dashboard sedang aktif atau terlihat
    const dashTab = document.getElementById('tab-view-dashboard');
    if (dashTab && dashTab.style.display === 'none') {
      return;
    }

    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.05)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : '#050505';
    const tooltipTitleColor = isLight ? '#0F172A' : '#FFFFFF';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

    // -------------------------------------------------------------
    // 1. DATA LINE CHART (Tren Absen 7 Hari Terakhir)
    // -------------------------------------------------------------
    const badgeEl = document.getElementById('dash-line-badge');
    if (badgeEl) {
      badgeEl.textContent = chartDate ? `Filter: ${chartDate}` : '7 Hari Terakhir';
    }

    const dates = [];
    const dateLabels = [];

    let baseDate = new Date();
    const effectiveDate = chartDate || this.getTodayDateString();
    if (effectiveDate) {
      const parts = effectiveDate.split('-');
      if (parts.length === 3) {
        baseDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
    }
    if (isNaN(baseDate.getTime())) baseDate = new Date();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dates.push(iso);

      const dayName = d.toLocaleDateString('id-ID', { weekday: 'short' });
      const dayNum = d.getDate();
      const monthShort = d.toLocaleDateString('id-ID', { month: 'short' });
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    const tepatWaktuPerDay = [];
    const telatPerDay = [];
    const attendances = Array.isArray(this.attendanceCache) ? this.attendanceCache : [];

    dates.forEach(isoDate => {
      const dayRecords = attendances.filter(r => {
        if (!r.createdAt) return false;
        return r.createdAt.slice(0, 10) === isoDate;
      });

      let tepat = 0;
      let telat = 0;

      dayRecords.forEach(r => {
        const status = (r.status_kehadiran || '').toLowerCase();
        if (status.includes('telat')) {
          telat++;
        } else if (r.jam_absen_masuk && r.jam_absen_masuk !== '-') {
          tepat++;
        }
      });

      tepatWaktuPerDay.push(tepat);
      telatPerDay.push(telat);
    });

    // Helper gradient untuk Line Chart (Monochrome Luxury Theme)
    const lineCtx = lineCanvas.getContext('2d');
    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.0)');

    const gradMuted = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradMuted.addColorStop(0, 'rgba(107, 114, 128, 0.12)');
    gradMuted.addColorStop(1, 'rgba(107, 114, 128, 0.0)');

    if (this.lineChartInstance) {
      this.lineChartInstance.resize();
      this.lineChartInstance.data.labels = dateLabels;
      this.lineChartInstance.data.datasets[0].data = tepatWaktuPerDay;
      this.lineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
      this.lineChartInstance.data.datasets[0].backgroundColor = gradWhite;
      this.lineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      this.lineChartInstance.data.datasets[1].data = telatPerDay;
      this.lineChartInstance.data.datasets[1].borderColor = '#6B7280';
      this.lineChartInstance.data.datasets[1].backgroundColor = gradMuted;
      this.lineChartInstance.data.datasets[1].pointBackgroundColor = '#6B7280';
      if (this.lineChartInstance.options.plugins?.legend) {
        this.lineChartInstance.options.plugins.legend.position = 'bottom';
        this.lineChartInstance.options.plugins.legend.align = 'center';
      }
      this.lineChartInstance.update('none');
      this.startLineTraceAnimation(this.lineChartInstance, 1250);
    } else {
      this.lineChartInstance = new window.Chart(lineCanvas, {
        type: 'line',
        data: {
          labels: dateLabels,
          datasets: [
            {
              label: 'Tepat Waktu',
              data: tepatWaktuPerDay,
              borderColor: '#FFFFFF',
              backgroundColor: gradWhite,
              fill: true,
              tension: 0.38,
              borderWidth: 2.25,
              pointRadius: 3,
              pointHoverRadius: 6,
              pointBackgroundColor: '#FFFFFF',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            },
            {
              label: 'Terlambat',
              data: telatPerDay,
              borderColor: '#6B7280',
              backgroundColor: gradMuted,
              fill: true,
              tension: 0.38,
              borderWidth: 1.75,
              pointRadius: 3,
              pointHoverRadius: 5,
              pointBackgroundColor: '#6B7280',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            }
          ]
        },
        plugins: [this.getLineTracePlugin()],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: 'index',
            intersect: false,
          },
          animation: {
            duration: 0
          },
          transitions: {
            active: {
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              }
            }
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
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14
              }
            },
            tooltip: {
              enabled: true,
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              },
              animations: {
                numbers: {
                  type: 'number',
                  properties: ['x', 'y', 'width', 'height', 'caretX', 'caretY'],
                  duration: 280,
                  easing: 'easeOutCubic'
                },
                opacity: {
                  duration: 200,
                  easing: 'easeOutCubic'
                }
              },
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              titleFont: { family: 'Inter', size: 12, weight: '600' },
              bodyFont: { family: 'Inter', size: 11 },
              usePointStyle: true,
              boxWidth: 6,
              boxHeight: 6
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { family: 'Inter', size: 10 } }
            },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              border: { dash: [4, 4] },
              ticks: {
                color: textColor,
                font: { family: 'Inter', size: 10 },
                stepSize: 1,
                precision: 0
              }
            }
          }
        }
      });
      this.startLineTraceAnimation(this.lineChartInstance, 1250);
    }

    // -------------------------------------------------------------
    // 2. DATA PIE / DOUGHNUT CHART (Komposisi Status Absen Hari Ini)
    // -------------------------------------------------------------
    const totalHadir = this.summaryData?.total_hadir ?? Number(document.getElementById('stat-total-hadir')?.textContent || 0);
    const telatMasuk = this.summaryData?.telat_masuk ?? Number(document.getElementById('stat-telat-masuk')?.textContent || 0);
    const tidakPergi = this.summaryData?.tidak_absen_pergi ?? Number(document.getElementById('stat-tidak-pergi')?.textContent || 0);

    const tepatWaktu = Math.max(0, totalHadir - telatMasuk);
    const isAllZero = (tepatWaktu + telatMasuk + tidakPergi) === 0;

    let pieLabels, pieData, pieColors, pieHoverColors;

    if (isAllZero) {
      pieLabels = ['Belum Ada Data'];
      pieData = [1];
      pieColors = [isLight ? '#E2E8F0' : '#27272A'];
      pieHoverColors = [isLight ? '#CBD5E1' : '#3F3F46'];
    } else {
      pieLabels = ['Tepat Waktu', 'Telat Masuk', 'Tidak Hadir'];
      pieData = [tepatWaktu, telatMasuk, tidakPergi];
      pieColors = ['#FFFFFF', '#A1A1AA', '#3F3F46'];
      pieHoverColors = ['#F4F4F5', '#D4D4D8', '#52525B'];
    }

    if (this.pieChartInstance) {
      this.pieChartInstance.resize();
      this.pieChartInstance.data.labels = pieLabels;
      this.pieChartInstance.data.datasets[0].data = pieData;
      this.pieChartInstance.data.datasets[0].backgroundColor = pieColors;
      this.pieChartInstance.data.datasets[0].hoverBackgroundColor = pieHoverColors;
      this.pieChartInstance.data.datasets[0].borderColor = cardBgColor;
      this.pieChartInstance.data.datasets[0].borderRadius = 6;
      this.pieChartInstance.data.datasets[0].spacing = 3;
      this.pieChartInstance.update();
    } else {
      this.pieChartInstance = new window.Chart(pieCanvas, {
        type: 'doughnut',
        data: {
          labels: pieLabels,
          datasets: [{
            data: pieData,
            backgroundColor: pieColors,
            hoverBackgroundColor: pieHoverColors,
            borderColor: cardBgColor,
            borderWidth: 3,
            borderRadius: 6,
            spacing: 3,
            hoverOffset: 6
          }]
        },
        plugins: [],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '74%',
          animation: {
            animateRotate: true,
            animateScale: false,
            duration: 1350,
            easing: 'easeOutQuart'
          },
          plugins: {
            legend: {
              display: true,
              position: 'right',
              labels: {
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                pointStyle: 'circle',
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 12
              }
            },
            tooltip: {
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              titleFont: { family: 'Inter', size: 12, weight: '600' },
              bodyFont: { family: 'Inter', size: 11 },
              usePointStyle: true,
              callbacks: {
                label: function(context) {
                  if (isAllZero) return ' Belum ada data absensi';
                  const label = context.label || '';
                  const val = context.parsed || 0;
                  const total = context.dataset.data.reduce((a, b) => a + b, 0);
                  const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                  return ` ${label}: ${val} orang (${pct}%)`;
                }
              }
            }
          }
        }
      });
    }
  }

  /**
   * Hitung & Update 3 Stat Cards Data Users
   * Selalu dihitung dari master userCache (unfiltered) agar stat card tidak berubah saat filter chart/tabel digunakan
   */
  updateUsersStatCards() {
    const allUsers = Array.isArray(this.userCache) ? this.userCache : [];
    const totalUsers = allUsers.length;
    let aktifCount = 0;
    let baruCount = 0;
    const todayIso = this.getTodayDateString();

    allUsers.forEach(u => {
      const status = (u.status || '').toLowerCase();
      if (status === 'active' || status === 'aktif') {
        aktifCount++;
      }
      const createdDate = (u.created_at || u.createdAt || '').slice(0, 10);
      if (createdDate === todayIso) {
        baruCount++;
      }
    });

    if (baruCount === 0 && allUsers.length > 0) {
      baruCount = allUsers.filter(u => Boolean(u.created_at || u.createdAt)).length;
    }

    const elTotal = document.getElementById('users-stat-total');
    const elAktif = document.getElementById('users-stat-aktif');
    const elBaru = document.getElementById('users-stat-baru');

    if (elTotal) elTotal.textContent = totalUsers;
    if (elAktif) elAktif.textContent = aktifCount;
    if (elBaru) elBaru.textContent = baruCount;
  }

  /**
   * Render Line Chart Rekap Penambahan Users di Tab Data Users
   * UI Dark Modern AMOLED dengan animasi halus (smooth transitions)
   * Hanya grafik yang berubah berdasarkan dateFilter, stat cards tidak terpengaruh
   */
  renderUsersChart(dateFilter = null) {
    if (typeof window.Chart === 'undefined') return;

    const usersTab = document.getElementById('tab-view-users');
    if (usersTab && usersTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('users-chart-tren-line');
    if (!lineCanvas) return;

    const allUsers = Array.isArray(this.userCache) ? this.userCache : [];

    // Theme Colors
    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

    // Badge
    const badgeEl = document.getElementById('users-line-badge');
    if (badgeEl) {
      badgeEl.textContent = dateFilter ? `Filter: ${dateFilter}` : '7 Hari Terakhir';
    }

    const dates = [];
    const dateLabels = [];

    let baseDate = new Date();
    if (dateFilter) {
      const parts = dateFilter.split('-');
      if (parts.length === 3) {
        baseDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
    }
    if (isNaN(baseDate.getTime())) baseDate = new Date();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dates.push(iso);

      const dayName = d.toLocaleDateString('id-ID', { weekday: 'short' });
      const dayNum = d.getDate();
      const monthShort = d.toLocaleDateString('id-ID', { month: 'short' });
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    const addedPerDay = [];
    const logDates = this.getUserAdditionLog();
    let localHistory = {};
    try {
      localHistory = JSON.parse(localStorage.getItem('user_added_history') || '{}');
    } catch (e) {}

    dates.forEach(isoDate => {
      const activeCount = allUsers.filter(u => {
        const cDate = (u.created_at || u.createdAt || '').slice(0, 10);
        return cDate === isoDate;
      }).length;

      const logCount = logDates.filter(d => (d || '').slice(0, 10) === isoDate).length;
      const localCount = localHistory[isoDate] || 0;

      // Ambil nilai terbesar kumulatif agar tidak berkurang saat user dihapus
      const count = Math.max(activeCount, logCount, localCount);
      addedPerDay.push(count);
    });

    const lineCtx = lineCanvas.getContext('2d');
    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.0)');

    if (this.usersLineChartInstance) {
      this.usersLineChartInstance.resize();
      this.usersLineChartInstance.data.labels = dateLabels;
      this.usersLineChartInstance.data.datasets[0].data = addedPerDay;
      this.usersLineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
      this.usersLineChartInstance.data.datasets[0].backgroundColor = gradWhite;
      this.usersLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      if (this.usersLineChartInstance.options.plugins?.legend) {
        this.usersLineChartInstance.options.plugins.legend.position = 'bottom';
        this.usersLineChartInstance.options.plugins.legend.align = 'center';
      }
      this.usersLineChartInstance.update('none');
      this.startLineTraceAnimation(this.usersLineChartInstance, 1250);
    } else {
      this.usersLineChartInstance = new window.Chart(lineCanvas, {
        type: 'line',
        data: {
          labels: dateLabels,
          datasets: [
            {
              label: 'Users Ditambahkan',
              data: addedPerDay,
              borderColor: '#FFFFFF',
              backgroundColor: gradWhite,
              fill: true,
              tension: 0.38,
              borderWidth: 2.25,
              pointRadius: 3.5,
              pointHoverRadius: 6,
              pointBackgroundColor: '#FFFFFF',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            }
          ]
        },
        plugins: [this.getLineTracePlugin()],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          animation: {
            duration: 0
          },
          transitions: {
            active: {
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              }
            }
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
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14
              }
            },
            tooltip: {
              enabled: true,
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              },
              animations: {
                numbers: {
                  type: 'number',
                  properties: ['x', 'y', 'width', 'height', 'caretX', 'caretY'],
                  duration: 280,
                  easing: 'easeOutCubic'
                },
                opacity: {
                  duration: 200,
                  easing: 'easeOutCubic'
                }
              },
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              titleFont: { family: 'Inter', size: 12, weight: '600' },
              bodyFont: { family: 'Inter', size: 11 },
              usePointStyle: true,
              boxWidth: 6,
              boxHeight: 6,
              callbacks: {
                label: function(context) {
                  const val = context.parsed.y || 0;
                  return ` ${val} user didaftarkan`;
                }
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { family: 'Inter', size: 10 } }
            },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              border: { dash: [4, 4] },
              ticks: {
                color: textColor,
                font: { family: 'Inter', size: 10 },
                stepSize: 1,
                precision: 0
              }
            }
          }
        }
      });
      this.startLineTraceAnimation(this.usersLineChartInstance, 1250);
    }
  }

  /**
   * Render dan perbarui 3 Stat Cards serta Line Chart Rekap Penambahan Users di Tab Data Users
   */
  renderUsersChartsAndStats(records = null, dateFilter = null) {
    this.updateUsersStatCards();
    const effectiveDate = typeof records === 'string' ? records : (dateFilter || null);
    this.renderUsersChart(effectiveDate);
  }

  /**
   * Hitung & Update 5 Stat Cards Riwayat Absen
   * Selalu dihitung dari master attendanceCache (unfiltered) agar stat card tidak berubah saat filter chart/tabel digunakan
   */
  updateRiwayatStatCards() {
    const allAttendances = Array.isArray(this.attendanceCache) ? this.attendanceCache : [];
    const totalHadir = allAttendances.length;
    let telatMasuk = 0;
    let tidakPulangRaw = 0;
    let pulangCepat = 0;

    allAttendances.forEach(r => {
      const status = (r.status_kehadiran || '').toLowerCase();
      if (status.includes('telat')) {
        telatMasuk++;
      }
      if (!r.jam_absen_pulang || r.jam_absen_pulang === '-' || status.includes('belum') || status.includes('tidak')) {
        tidakPulangRaw++;
      }
      if (status.includes('cepat') || (r.jam_absen_pulang && r.jam_absen_pulang !== '-' && r.jam_absen_pulang < '16:30')) {
        pulangCepat++;
      }
    });

    // Hanya tampilkan "tidak absen pulang" jika sudah lewat jam 18:00
    const tidakPulang = new Date().getHours() >= 18 ? tidakPulangRaw : 0;

    const totalEmployees = Array.isArray(this.employeeCache) ? this.employeeCache.length : 1;
    const tidakPergi = this.summaryData?.tidak_absen_pergi ?? Math.max(0, totalEmployees - totalHadir);

    const elTotalHadir = document.getElementById('riwayat-stat-total-hadir');
    const elTelatMasuk = document.getElementById('riwayat-stat-telat-masuk');
    const elTidakPulang = document.getElementById('riwayat-stat-tidak-pulang');
    const elTidakPergi = document.getElementById('riwayat-stat-tidak-pergi');

    if (elTotalHadir) elTotalHadir.textContent = totalHadir;
    if (elTelatMasuk) elTelatMasuk.textContent = telatMasuk;
    if (elTidakPulang) elTidakPulang.textContent = tidakPulang;
    if (elTidakPergi) elTidakPergi.textContent = tidakPergi;
  }

  /**
   * Render Line Chart dan Pie Chart di Tab Riwayat Absen
   * UI Dark Modern AMOLED dengan animasi halus (smooth transitions)
   * Hanya grafik yang berubah berdasarkan dateFilter, stat cards tidak terpengaruh
   */
  renderRiwayatCharts(dateFilter = null) {
    if (typeof window.Chart === 'undefined') return;

    // Pastikan tab riwayat terlihat sebelum render canvas
    const riwayatTab = document.getElementById('tab-view-riwayat');
    if (riwayatTab && riwayatTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('riwayat-chart-tren-line');
    const pieCanvas = document.getElementById('riwayat-chart-status-pie');
    if (!lineCanvas || !pieCanvas) return;

    const allAttendances = Array.isArray(this.attendanceCache) ? this.attendanceCache : [];

    // --- Theme Colors ---
    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

    // --- 1. Line Chart (7 Hari Terakhir dari baseDate) ---
    const lineBadgeEl = document.getElementById('riwayat-line-badge');
    if (lineBadgeEl) {
      lineBadgeEl.textContent = dateFilter ? `Filter: ${dateFilter}` : '7 Hari Terakhir';
    }

    const dates = [];
    const dateLabels = [];

    let baseDate = new Date();
    if (dateFilter) {
      const parts = dateFilter.split('-');
      if (parts.length === 3) {
        baseDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
    }
    if (isNaN(baseDate.getTime())) baseDate = new Date();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dates.push(iso);

      const dayName = d.toLocaleDateString('id-ID', { weekday: 'short' });
      const dayNum = d.getDate();
      const monthShort = d.toLocaleDateString('id-ID', { month: 'short' });
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    const tepatWaktuPerDay = [];
    const telatPerDay = [];

    dates.forEach(isoDate => {
      const dayRecords = allAttendances.filter(r => r.createdAt && r.createdAt.slice(0, 10) === isoDate);
      let tepat = 0;
      let telat = 0;

      dayRecords.forEach(r => {
        const status = (r.status_kehadiran || '').toLowerCase();
        if (status.includes('telat')) {
          telat++;
        } else if (r.jam_absen_masuk && r.jam_absen_masuk !== '-') {
          tepat++;
        }
      });

      tepatWaktuPerDay.push(tepat);
      telatPerDay.push(telat);
    });

    const lineCtx = lineCanvas.getContext('2d');
    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.0)');

    const gradMuted = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradMuted.addColorStop(0, 'rgba(107, 114, 128, 0.12)');
    gradMuted.addColorStop(1, 'rgba(107, 114, 128, 0.0)');

    if (this.riwayatLineChartInstance) {
      this.riwayatLineChartInstance.resize();
      this.riwayatLineChartInstance.data.labels = dateLabels;
      this.riwayatLineChartInstance.data.datasets[0].data = tepatWaktuPerDay;
      this.riwayatLineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
      this.riwayatLineChartInstance.data.datasets[0].backgroundColor = gradWhite;
      this.riwayatLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      this.riwayatLineChartInstance.data.datasets[1].data = telatPerDay;
      this.riwayatLineChartInstance.data.datasets[1].borderColor = '#6B7280';
      this.riwayatLineChartInstance.data.datasets[1].backgroundColor = gradMuted;
      this.riwayatLineChartInstance.data.datasets[1].pointBackgroundColor = '#6B7280';
      if (this.riwayatLineChartInstance.options.plugins?.legend) {
        this.riwayatLineChartInstance.options.plugins.legend.position = 'bottom';
        this.riwayatLineChartInstance.options.plugins.legend.align = 'center';
      }
      this.riwayatLineChartInstance.update('none');
      this.startLineTraceAnimation(this.riwayatLineChartInstance, 1250);
    } else {
      this.riwayatLineChartInstance = new window.Chart(lineCanvas, {
        type: 'line',
        data: {
          labels: dateLabels,
          datasets: [
            {
              label: 'Tepat Waktu',
              data: tepatWaktuPerDay,
              borderColor: '#FFFFFF',
              backgroundColor: gradWhite,
              fill: true,
              tension: 0.38,
              borderWidth: 2.25,
              pointRadius: 3,
              pointHoverRadius: 6,
              pointBackgroundColor: '#FFFFFF',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            },
            {
              label: 'Terlambat',
              data: telatPerDay,
              borderColor: '#6B7280',
              backgroundColor: gradMuted,
              fill: true,
              tension: 0.38,
              borderWidth: 1.75,
              pointRadius: 3,
              pointHoverRadius: 5,
              pointBackgroundColor: '#6B7280',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            }
          ]
        },
        plugins: [this.getLineTracePlugin()],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          animation: {
            duration: 0
          },
          transitions: {
            active: {
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              }
            }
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
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14
              }
            },
            tooltip: {
              enabled: true,
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              },
              animations: {
                numbers: {
                  type: 'number',
                  properties: ['x', 'y', 'width', 'height', 'caretX', 'caretY'],
                  duration: 280,
                  easing: 'easeOutCubic'
                },
                opacity: {
                  duration: 200,
                  easing: 'easeOutCubic'
                }
              },
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              titleFont: { family: 'Inter', size: 12, weight: '600' },
              bodyFont: { family: 'Inter', size: 11 },
              usePointStyle: true,
              boxWidth: 6,
              boxHeight: 6
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { family: 'Inter', size: 10 } }
            },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              border: { dash: [4, 4] },
              ticks: {
                color: textColor,
                font: { family: 'Inter', size: 10 },
                stepSize: 1,
                precision: 0
              }
            }
          }
        }
      });
      this.startLineTraceAnimation(this.riwayatLineChartInstance, 1250);
    }

    // --- 4. Pie / Doughnut Chart (Komposisi Status Absen) ---
    const badgeEl = document.getElementById('riwayat-pie-badge');
    if (badgeEl) {
      badgeEl.textContent = dateFilter ? dateFilter : 'Semua Data';
    }

    const pieSourceRecords = dateFilter 
      ? allAttendances.filter(r => r.createdAt && r.createdAt.slice(0, 10) === dateFilter)
      : allAttendances;

    const pieTotalHadir = pieSourceRecords.length;
    let pieTelat = 0;
    let pieTidakPulang = 0;
    let piePulangCepat = 0;

    pieSourceRecords.forEach(r => {
      const status = (r.status_kehadiran || '').toLowerCase();
      if (status.includes('telat')) pieTelat++;
      if (!r.jam_absen_pulang || r.jam_absen_pulang === '-' || status.includes('belum') || status.includes('tidak')) pieTidakPulang++;
      if (status.includes('cepat') || (r.jam_absen_pulang && r.jam_absen_pulang !== '-' && r.jam_absen_pulang < '16:30')) piePulangCepat++;
    });

    const totalEmployees = Array.isArray(this.employeeCache) ? this.employeeCache.length : 1;
    const pieTidakPergi = dateFilter 
      ? Math.max(0, totalEmployees - pieTotalHadir)
      : (this.summaryData?.tidak_absen_pergi ?? Math.max(0, totalEmployees - pieTotalHadir));

    const tepatWaktu = Math.max(0, pieTotalHadir - pieTelat);
    const isAllZero = (tepatWaktu + pieTelat + pieTidakPulang + pieTidakPergi) === 0;

    let pieLabels, pieData, pieColors, pieHoverColors;

    if (isAllZero) {
      pieLabels = ['Belum Ada Data'];
      pieData = [1];
      pieColors = [isLight ? '#E2E8F0' : '#27272A'];
      pieHoverColors = [isLight ? '#CBD5E1' : '#3F3F46'];
    } else {
      pieLabels = ['Tepat Waktu', 'Telat Masuk', 'Belum Pulang', 'Tidak Hadir'];
      pieData = [tepatWaktu, pieTelat, pieTidakPulang, pieTidakPergi];
      pieColors = ['#FFFFFF', '#D4D4D8', '#71717A', '#3F3F46'];
      pieHoverColors = ['#F4F4F5', '#E4E4E7', '#A1A1AA', '#52525B'];
    }

    if (this.riwayatPieChartInstance) {
      this.riwayatPieChartInstance.resize();
      this.riwayatPieChartInstance.data.labels = pieLabels;
      this.riwayatPieChartInstance.data.datasets[0].data = pieData;
      this.riwayatPieChartInstance.data.datasets[0].backgroundColor = pieColors;
      this.riwayatPieChartInstance.data.datasets[0].hoverBackgroundColor = pieHoverColors;
      this.riwayatPieChartInstance.data.datasets[0].borderColor = cardBgColor;
      this.riwayatPieChartInstance.data.datasets[0].borderRadius = 6;
      this.riwayatPieChartInstance.data.datasets[0].spacing = 3;
      this.riwayatPieChartInstance.update();
    } else {
      this.riwayatPieChartInstance = new window.Chart(pieCanvas, {
        type: 'doughnut',
        data: {
          labels: pieLabels,
          datasets: [{
            data: pieData,
            backgroundColor: pieColors,
            hoverBackgroundColor: pieHoverColors,
            borderColor: cardBgColor,
            borderWidth: 3,
            borderRadius: 6,
            spacing: 3,
            hoverOffset: 6
          }]
        },
        plugins: [],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '74%',
          animation: {
            animateRotate: true,
            animateScale: false,
            duration: 1350,
            easing: 'easeOutQuart'
          },
          plugins: {
            legend: {
              display: true,
              position: 'right',
              labels: {
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                pointStyle: 'circle',
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 12
              }
            },
            tooltip: {
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              titleFont: { family: 'Inter', size: 12, weight: '600' },
              bodyFont: { family: 'Inter', size: 11 },
              usePointStyle: true,
              callbacks: {
                label: function(context) {
                  if (isAllZero) return ' Belum ada data absensi';
                  const label = context.label || '';
                  const val = context.parsed || 0;
                  const total = context.dataset.data.reduce((a, b) => a + b, 0);
                  const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                  return ` ${label}: ${val} orang (${pct}%)`;
                }
              }
            }
          }
        }
      });
    }
  }

  /**
   * Render dan perbarui 5 Stat Cards serta Line Chart dan Pie Chart di Tab Riwayat Absen
   */
  renderRiwayatChartsAndStats(records = null, dateFilter = null) {
    this.updateRiwayatStatCards();
    const effectiveDate = typeof records === 'string' ? records : (dateFilter || null);
    this.renderRiwayatCharts(effectiveDate);
  }

  /**
   * Hitung & Update 5 Stat Cards Data Employee
   * Selalu dihitung dari master employeeCache (unfiltered) agar stat card tidak berubah saat filter chart/tabel digunakan
   */
  updatePegawaiStatCards() {
    const allEmployees = Array.isArray(this.employeeCache) ? this.employeeCache : [];
    const totalPegawai = allEmployees.length;
    let aktifCount = 0;
    let nonaktifCount = 0;
    let priaCount = 0;
    let wanitaCount = 0;

    allEmployees.forEach(emp => {
      const status = (emp.status || '').toLowerCase();
      if (status === 'active' || status === 'aktif') {
        aktifCount++;
      } else {
        nonaktifCount++;
      }
      const gender = (emp.gender || '').toUpperCase();
      if (gender === 'L' || gender === 'LAKI-LAKI') {
        priaCount++;
      } else if (gender === 'P' || gender === 'PEREMPUAN') {
        wanitaCount++;
      }
    });

    const elTotal = document.getElementById('pegawai-stat-total');
    const elAktif = document.getElementById('pegawai-stat-aktif');
    const elNonaktif = document.getElementById('pegawai-stat-nonaktif');
    const elPria = document.getElementById('pegawai-stat-pria');
    const elWanita = document.getElementById('pegawai-stat-wanita');

    if (elTotal) elTotal.textContent = totalPegawai;
    if (elAktif) elAktif.textContent = aktifCount;
    if (elNonaktif) elNonaktif.textContent = nonaktifCount;
    if (elPria) elPria.textContent = priaCount;
    if (elWanita) elWanita.textContent = wanitaCount;
  }

  /**
   * Render Line Chart Rekap Penambahan Pegawai di Tab Data Employee
   * UI Dark Modern AMOLED dengan animasi halus (smooth transitions)
   * Hanya grafik yang berubah berdasarkan dateFilter, stat cards tidak terpengaruh
   */
  renderPegawaiChart(dateFilter = null) {
    if (typeof window.Chart === 'undefined') return;

    // Pastikan tab pegawai terlihat sebelum render canvas
    const pegawaiTab = document.getElementById('tab-view-pegawai');
    if (pegawaiTab && pegawaiTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('pegawai-chart-tren-line');
    if (!lineCanvas) return;

    const allEmployees = Array.isArray(this.employeeCache) ? this.employeeCache : [];

    // --- Theme Colors ---
    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

    // --- Line Chart Rekap Penambahan Employee ---
    const badgeEl = document.getElementById('pegawai-line-badge');
    if (badgeEl) {
      badgeEl.textContent = dateFilter ? `Filter: ${dateFilter}` : '7 Hari Terakhir';
    }

    const dates = [];
    const dateLabels = [];

    let baseDate = new Date();
    if (dateFilter) {
      const parts = dateFilter.split('-');
      if (parts.length === 3) {
        baseDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      }
    }
    if (isNaN(baseDate.getTime())) baseDate = new Date();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dates.push(iso);

      const dayName = d.toLocaleDateString('id-ID', { weekday: 'short' });
      const dayNum = d.getDate();
      const monthShort = d.toLocaleDateString('id-ID', { month: 'short' });
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    const addedPerDay = [];
    const logDates = this.getEmployeeAdditionLog();

    dates.forEach(isoDate => {
      // Hitung pegawai yang created_at pada tanggal ini dari addition log (database)
      // Jika employee dihapus, addition_log dari DB tidak menyertakannya lagi
      const logCount = logDates.filter(d => (d || '').slice(0, 10) === isoDate).length;

      // Fallback: hitung dari employeeCache yang masih aktif di DB
      const activeCount = allEmployees.filter(e => {
        if (!e.created_at) return false;
        return e.created_at.slice(0, 10) === isoDate;
      }).length;

      // Gunakan logCount dari DB sebagai sumber utama, fallback ke activeCount
      const count = logCount > 0 ? logCount : activeCount;
      addedPerDay.push(count);
    });

    const lineCtx = lineCanvas.getContext('2d');
    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.0)');

    if (this.pegawaiLineChartInstance) {
      this.pegawaiLineChartInstance.resize();
      this.pegawaiLineChartInstance.data.labels = dateLabels;
      this.pegawaiLineChartInstance.data.datasets[0].data = addedPerDay;
      this.pegawaiLineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
      this.pegawaiLineChartInstance.data.datasets[0].backgroundColor = gradWhite;
      this.pegawaiLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      if (this.pegawaiLineChartInstance.options.plugins?.legend) {
        this.pegawaiLineChartInstance.options.plugins.legend.position = 'bottom';
        this.pegawaiLineChartInstance.options.plugins.legend.align = 'center';
      }
      this.pegawaiLineChartInstance.update('none');
      this.startLineTraceAnimation(this.pegawaiLineChartInstance, 1250);
    } else {
      this.pegawaiLineChartInstance = new window.Chart(lineCanvas, {
        type: 'line',
        data: {
          labels: dateLabels,
          datasets: [
            {
              label: 'Employee Ditambahkan',
              data: addedPerDay,
              borderColor: '#FFFFFF',
              backgroundColor: gradWhite,
              fill: true,
              tension: 0.38,
              borderWidth: 2.25,
              pointRadius: 3.5,
              pointHoverRadius: 6,
              pointBackgroundColor: '#FFFFFF',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            }
          ]
        },
        plugins: [this.getLineTracePlugin()],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          animation: {
            duration: 0
          },
          transitions: {
            active: {
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              }
            }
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
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14
              }
            },
            tooltip: {
              enabled: true,
              animation: {
                duration: 280,
                easing: 'easeOutCubic'
              },
              animations: {
                numbers: {
                  type: 'number',
                  properties: ['x', 'y', 'width', 'height', 'caretX', 'caretY'],
                  duration: 280,
                  easing: 'easeOutCubic'
                },
                opacity: {
                  duration: 200,
                  easing: 'easeOutCubic'
                }
              },
              backgroundColor: tooltipBg,
              titleColor: tooltipTitleColor,
              bodyColor: tooltipBodyColor,
              borderColor: tooltipBorderColor,
              borderWidth: 1,
              padding: 10,
              cornerRadius: 8,
              titleFont: { family: 'Inter', size: 12, weight: '600' },
              bodyFont: { family: 'Inter', size: 11 },
              usePointStyle: true,
              boxWidth: 6,
              boxHeight: 6,
              callbacks: {
                label: function(context) {
                  const val = context.parsed.y || 0;
                  return ` ${val} pegawai didaftarkan`;
                }
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { family: 'Inter', size: 10 } }
            },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              border: { dash: [4, 4] },
              ticks: {
                color: textColor,
                font: { family: 'Inter', size: 10 },
                stepSize: 1,
                precision: 0
              }
            }
          }
        }
      });
      this.startLineTraceAnimation(this.pegawaiLineChartInstance, 1250);
    }
  }

  /**
   * Render dan perbarui 5 Stat Cards serta Line Chart Rekap Penambahan Pegawai di Tab Data Employee
   */
  renderPegawaiChartsAndStats(records = null, dateFilter = null) {
    this.updatePegawaiStatCards();
    const effectiveDate = typeof records === 'string' ? records : (dateFilter || null);
    this.renderPegawaiChart(effectiveDate);
  }

  /**
   * Memuat data riwayat absensi semua pegawai
   */
  async loadAttendance() {
    const res = await ApiService.getAttendanceRecords(null, null);
    if (!res.success || !res.data) return;

    this.attendanceCache = res.data;

    // Render tabel spesifik sesuai role pengguna yang sedang login
    if (this.currentUser && this.currentUser.role === 'employee') {
      this.renderEmpTodayTable();
      this.renderEmpPersonalRiwayatTable();
      this.updateEmployeeAbsenStatus();
    } else {
      this.renderDashboardRecentTable();
      this.renderRiwayatTable(this.attendanceCache);
      this.renderRiwayatChartsAndStats();
    }
  }

  /**
   * Cek apakah waktu absen masuk melebihi batas jam 07:30 WIB (Terlambat)
   * @param {string} jamAbsenStr
   * @param {string|null} createdAtStr
   * @returns {boolean}
   */
  isLateMasuk(jamAbsenStr, createdAtStr = null) {
    if (createdAtStr && typeof createdAtStr === 'string' && createdAtStr.length >= 16) {
      const timePart = createdAtStr.substring(11, 16).replace('.', ':');
      if (/^\d{2}:\d{2}$/.test(timePart)) {
        return timePart > '07:30';
      }
    }

    if (!jamAbsenStr || typeof jamAbsenStr !== 'string') return false;

    const match = jamAbsenStr.match(/(\d{1,2})[:.](\d{2})/);
    if (!match) return false;

    let hour = parseInt(match[1], 10);
    const min = parseInt(match[2], 10);
    const isPM = /\bPM\b/i.test(jamAbsenStr);
    const isAM = /\bAM\b/i.test(jamAbsenStr);

    if (isPM && hour < 12) hour += 12;
    if (isAM && hour === 12) hour = 0;

    const totalMinutes = hour * 60 + min;
    const thresholdMinutes = 7 * 60 + 30; // Batas jam 07:30 WIB = 450 menit

    return totalMinutes > thresholdMinutes;
  }

  /**
   * Render HTML item status Absen Datang pada banner status
   */
  getAbsenDatangBannerHtml(myRecord, masukTime) {
    const isLate = this.isLateMasuk(myRecord?.jam_absen_masuk || masukTime, myRecord?.createdAt);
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
   * Periksa aturan jam dan status tombol Absen Sekarang
   * Sesuai flowchart:
   * - Absensi Datang: Mulai 06:00 WIB.
   * - Absensi Pulang: Mulai 16:00 - 18:00 WIB.
   * Button teks murni tanpa icon: hanya "Absensi Datang" & "Absensi Pulang"
   * Aturan Waktu:
   * 1. Jika sudah jam 16:00 (jam 4 sore ke atas):
   *    User HANYA bisa absen pulang. Jika belum absen datang, absen datang dilewati (skip).
   * 2. Jika sebelum jam 16:00 (misalnya 07:30 pagi):
   *    User HANYA bisa absen datang. Absen pulang belum dibuka sebelum pukul 16:00.
   */
  updateEmployeeAbsenStatus() {
    if (!this.currentUser) return;

    const btnAbsen = document.getElementById('btn-absen-sekarang');
    const btnText = document.getElementById('btn-absen-text');
    const phaseTitle = document.getElementById('absen-phase-title');
    const phaseDesc = document.getElementById('absen-phase-desc');
    const statusIcon = document.getElementById('absen-status-icon');
    const statusBanner = document.getElementById('absen-status-banner');

    if (!btnAbsen) return;

    // Dapatkan jam sistem saat ini (atau simulasi jika diset)
    const currentHour = this.simulatedHour !== null ? this.simulatedHour : new Date().getHours();

    // Temukan catatan absensi pegawai ini untuk hari ini
    const today = this.selectedDate || this.getTodayDateString();
    const myRecord = this.attendanceCache.find(a => 
      (a.employee_id === this.currentUser.id || a.employee_username === this.currentUser.username) &&
      a.createdAt.startsWith(today)
    );

    const hasMasuk = Boolean(myRecord && myRecord.jam_absen_masuk && myRecord.jam_absen_masuk !== '-');
    const hasPulang = Boolean(myRecord && myRecord.jam_absen_pulang && myRecord.jam_absen_pulang !== '-');

    btnAbsen.classList.remove('btn-pulang-mode');

    // =========================================================================
    // KASUS 1: SUDAH ABSEN PULANG (SELESAI) -> Button Disabled "Absen Selesai"
    // =========================================================================
    if (hasPulang) {
      const masukTime = hasMasuk ? formatAbsenDateTime(myRecord.createdAt, myRecord.jam_absen_masuk) : null;
      const pulangTime = formatAbsenDateTime(myRecord.createdAt, myRecord.jam_absen_pulang);

      if (statusBanner) {
        statusBanner.style.display = 'flex';
        let bannerHtml = '';
        if (hasMasuk) {
          bannerHtml += this.getAbsenDatangBannerHtml(myRecord, masukTime);
        } else {
          bannerHtml += `
            <div class="flex items-center gap-2 text-xs md:text-sm">
              <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
              <span class="font-normal text-amber-400/90 tracking-normal text-left">Absen Datang Dilewati (Melewati Pukul 16:00)</span>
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

    // =========================================================================
    // KASUS 2: SUDAH JAM 4 SORE KE ATAS (>= 16:00) DAN BELUM PULANG
    // Aturan: Jika belum absen datang, skip tombolnya langsung ke Absen Pulang
    //         karena user hanya bisa absen pulang jika sudah jam 4 sore.
    // =========================================================================
    if (currentHour >= 16) {
      if (statusBanner) {
        if (hasMasuk) {
          const masukTime = formatAbsenDateTime(myRecord.createdAt, myRecord.jam_absen_masuk);
          statusBanner.style.display = 'flex';
          statusBanner.innerHTML = this.getAbsenDatangBannerHtml(myRecord, masukTime);
        } else {
          statusBanner.style.display = 'flex';
          statusBanner.innerHTML = `
            <div class="flex items-center gap-2 text-xs md:text-sm">
              <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
              <span class="font-normal text-amber-400/90 tracking-normal text-left">Absen Datang Dilewati (Melewati Pukul 16:00)</span>
            </div>
          `;
        }
      }

      btnAbsen.style.display = 'flex';
      btnAbsen.classList.add('btn-pulang-mode');
      btnAbsen.classList.remove('btn-absen-disabled');
      btnAbsen.disabled = false;
      if (btnText) btnText.textContent = 'Absen Pulang';

      if (phaseTitle) {
        phaseTitle.textContent = hasMasuk ? 'Absen Pulang Dibuka' : 'Absen Pulang Dibuka (Absen Datang Dilewati)';
      }
      if (phaseDesc) {
        phaseDesc.textContent = hasMasuk
          ? 'Waktu kepulangan kerja telah tiba. Posisikan wajah Anda di depan kamera lalu klik Absen Pulang.'
          : 'Waktu telah melewati pukul 16:00 sore. Silakan langsung melakukan pencatatan Absen Pulang.';
      }
      if (statusIcon) {
        statusIcon.innerHTML = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M16 17l5-5-5-5"></path>
            <path d="M21 12H9"></path>
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
          </svg>
        `;
      }
      return;
    }

    // =========================================================================
    // KASUS 3: SEBELUM JAM 4 SORE (< 16:00, misal jam 07:30 pagi)
    // Aturan: User HANYA bisa absen datang. Belum bisa absen pulang.
    // =========================================================================
    if (!hasMasuk) {
      // 3.A: Belum absen datang -> Tombol Absen Datang AKTIF
      if (statusBanner) {
        statusBanner.style.display = 'none';
        statusBanner.innerHTML = '';
      }
      btnAbsen.style.display = 'flex';
      btnAbsen.disabled = false;
      btnAbsen.classList.remove('btn-absen-disabled');
      btnAbsen.classList.remove('btn-pulang-mode');
      if (btnText) btnText.textContent = 'Absen Datang';

      if (phaseTitle) phaseTitle.textContent = 'Absen Datang Dibuka';
      if (phaseDesc) phaseDesc.textContent = 'Silakan posisikan wajah Anda di depan kamera lalu klik tombol Absen Datang.';
      if (statusIcon) {
        statusIcon.innerHTML = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
            <polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
        `;
      }
    } else {
      // 3.B: Sudah absen datang, tapi BELUM jam 16:00
      //      -> Absen pulang BELUM dibuka, tombol disabled
      const masukTime = formatAbsenDateTime(myRecord.createdAt, myRecord.jam_absen_masuk);
      if (statusBanner) {
        statusBanner.style.display = 'flex';
        statusBanner.innerHTML = this.getAbsenDatangBannerHtml(myRecord, masukTime);
      }

      btnAbsen.style.display = 'flex';
      btnAbsen.disabled = true;
      btnAbsen.classList.add('btn-absen-disabled');
      btnAbsen.classList.remove('btn-pulang-mode');
      if (btnText) btnText.textContent = 'Absen Pulang (Dibuka Pukul 16:00)';

      if (phaseTitle) phaseTitle.textContent = 'Absen Datang Telah Tercatat';
      if (phaseDesc) phaseDesc.textContent = `Absen kedatangan Anda telah berhasil dicatat (${formatTimeToAmPm(myRecord.jam_absen_masuk)}). Sesuai ketentuan, absen pulang baru dibuka mulai pukul 16:00 (04:00 PM).`;
      if (statusIcon) {
        statusIcon.innerHTML = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
            <polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
        `;
      }
    }
  }

  /**
   * Menangani klik tombol "Absensi Datang" / "Absensi Pulang" dengan SweetAlert2 Modal
   */
  async handleAbsenSekarangClick() {
    const btn = document.getElementById('btn-absen-sekarang');
    const btnText = document.getElementById('btn-absen-text');
    if (!btn) return;

    if (!btn || btn.disabled || btn.classList.contains('btn-absen-disabled') || btn.dataset.processing === 'true') return;

    // Tentukan catatan absensi pegawai ini untuk hari ini
    const today = this.selectedDate || this.getTodayDateString();
    const myRecord = this.attendanceCache.find(a => 
      (a.employee_id === this.currentUser.id || a.employee_username === this.currentUser.username) &&
      a.createdAt.startsWith(today)
    );

    const hasMasuk = Boolean(myRecord && myRecord.jam_absen_masuk && myRecord.jam_absen_masuk !== '-');
    const hasPulang = Boolean(myRecord && myRecord.jam_absen_pulang && myRecord.jam_absen_pulang !== '-');

    const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);

    // Jika sudah absen pulang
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

    // Dapatkan jam sistem saat ini (atau simulasi jika diset)
    const currentHour = this.simulatedHour !== null ? this.simulatedHour : new Date().getHours();

    // Aturan Waktu Absen:
    // 1. Jika sudah jam 16:00 sore ke atas:
    //    User HANYA bisa absen pulang. Jika belum absen datang, absen datang dilewati (skip).
    // 2. Jika sebelum jam 16:00 sore (misal 07:30 pagi):
    //    User HANYA bisa absen datang. Absen pulang belum dibuka.
    let tipe;
    if (currentHour >= 16) {
      tipe = 'pulang';
    } else {
      // currentHour < 16
      if (hasMasuk) {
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
      tipe = 'masuk';
    }

    const actionLabel = tipe === 'pulang' ? 'Absen Pulang' : 'Absen Datang';

    btn.dataset.processing = 'true';
    btn.disabled = true;
    const originalText = btnText ? btnText.textContent : actionLabel;
    if (btnText) btnText.textContent = 'Merekam Absen...';

    try {
      // 1. Tangkap foto dari preview kamera (atau coba inisialisasi jika belum aktif)
      let fotoBase64 = this.captureCameraFrame();
      if (!fotoBase64 && !this.cameraStream) {
        await this.initCamera();
        fotoBase64 = this.captureCameraFrame();
      }

      // Jika kamera belum aktif / izin diblokir, tanyakan konfirmasi ke pengguna
      if (!fotoBase64) {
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

      // 2. Format waktu lokal sekarang
      const now = new Date();
      const formattedJam = formatFullIndoDateTime(now);
      const currentHour = now.getHours();

      // 3. Kirim ke backend (Tauri SQLite / API Service)
      const payload = {
        employee_id: this.currentUser.id || 1,
        tipe: tipe,
        jam: formattedJam,
        foto: fotoBase64 || null
      };

      const res = await ApiService.recordAttendance(payload);

      if (res.success) {
        if (btnText) btnText.textContent = 'Berhasil';

        await this.loadAttendance();
        this.updateEmployeeAbsenStatus();

        // 4. Tampilkan Modal SweetAlert2 Sukses (Hanya Teks Judul Singkat)
        if (swalObj) {
          const isLight = document.documentElement.classList.contains('light');
          const successTitle = tipe === 'pulang' ? 'Absen Pulang Berhasil' : 'Absen Datang Berhasil';

          await swalObj.fire({
            icon: 'success',
            title: successTitle,
            confirmButtonText: 'Selesai',
            confirmButtonColor: '#16a34a',
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'rounded-2xl border border-[#27272A] shadow-2xl',
              confirmButton: 'rounded-xl px-7 py-2.5 font-bold text-white'
            }
          });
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
      console.error('[Absen] Error capturing attendance:', err);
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
   * Menangkap snapshot foto dari elemen video kamera
   */
  captureCameraFrame() {
    return cameraService.captureFrame(
      document.getElementById('camera-video-stream'),
      document.getElementById('camera-snapshot-canvas')
    );
  }

  /**
   * Render Tabel Absensi Hari Ini khusus user session sendiri
   * Sesuai request user:
   * Menampilkan hanya absensi akun yang sedang login, bukan user lain.
   */
  renderEmpTodayTable() {
    const tbody = document.getElementById('emp-today-attendance-tbody');
    if (!tbody || !this.currentUser) return;

    const todayStr = this.getTodayDateString();

    const dateLabel = document.getElementById('emp-today-date-label');
    if (dateLabel) {
      dateLabel.textContent = this.formatDateIndo(todayStr);
    }

    // Filter KHUSUS catatan absensi milik user yang sedang login untuk hari ini
    const myTodayRecords = this.attendanceCache.filter(a => 
      (a.employee_id === this.currentUser.id || a.employee_username === this.currentUser.username) &&
      a.createdAt && a.createdAt.startsWith(todayStr)
    );

    let displayName = this.currentUser.nama || this.currentUser.name || this.currentUser.username || 'Pegawai';
    if (this.currentUser.role === 'employee' && this.currentUser.username === 'rais' && displayName.toLowerCase().includes('admin')) {
      displayName = 'Muhammad Rais Annafis';
    }

    if (myTodayRecords.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td style="font-weight: 500; color: var(--text-title);">${displayName}</td>
          <td style="font-variant-numeric: tabular-nums;">-</td>
          <td style="font-variant-numeric: tabular-nums;">-</td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = myTodayRecords.map(item => {
      let name = item.employee_name || this.currentUser.nama || this.currentUser.name || item.employee_username || this.currentUser.username || 'Pegawai';
      if (this.currentUser.role === 'employee' && this.currentUser.username === 'rais' && name.toLowerCase().includes('admin')) {
        name = 'Muhammad Rais Annafis';
      }
      const masukTime = this.formatAbsenDateTime(item.createdAt, item.jam_absen_masuk);
      const pulangTime = this.formatAbsenDateTime(item.createdAt, item.jam_absen_pulang);

      return `
        <tr>
          <td style="font-weight: 500; color: var(--text-title);">${name}</td>
          <td style="font-variant-numeric: tabular-nums;">${masukTime}</td>
          <td style="font-variant-numeric: tabular-nums;">${pulangTime}</td>
        </tr>
      `;
    }).join('');
  }

  /**
   * Render tabel riwayat absensi khusus milik pegawai yang sedang login
   * Sesuai alur: "Riwayat absen hanya punya die sendiri"
   */
  renderEmpPersonalRiwayatTable(filterDate = null) {
    const tbody = document.getElementById('emp-personal-riwayat-tbody');
    const countLabel = document.getElementById('emp-riwayat-count-label');
    if (!tbody || !this.currentUser) return;

    this.setFilterResetVisibility('btn-clear-emp-riwayat-date', Boolean(filterDate));

    // Filter catatan milik diri sendiri
    let myRecords = this.attendanceCache.filter(a => 
      a.employee_id === this.currentUser.id || a.employee_username === this.currentUser.username
    );

    if (filterDate) {
      myRecords = myRecords.filter(a => a.createdAt && a.createdAt.startsWith(filterDate));
    }

    if (countLabel) {
      countLabel.textContent = `Menampilkan ${myRecords.length} catatan absen Anda${filterDate ? ` (${filterDate})` : ''}`;
    }

    if (myRecords.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Anda belum memiliki riwayat absen yang tersimpan.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = myRecords.map((item, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${idx + 1}</td>
        <td style="font-variant-numeric: tabular-nums;">${item.createdAt ? item.createdAt.substring(0, 10) : '-'}</td>
        <td style="font-variant-numeric: tabular-nums; font-size: 0.82rem;">${formatTimeToAmPm(item.jam_absen_masuk) || '-'}</td>
        <td style="font-variant-numeric: tabular-nums; font-size: 0.82rem;">${item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang' ? formatTimeToAmPm(item.jam_absen_pulang) : '<em style="color: var(--text-subtitle);">Belum Pulang</em>'}</td>
        <td>${this.renderStatusBadge(item.status_kehadiran)}</td>
        <td style="white-space: nowrap; text-align: center;">
          <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Foto Absen" aria-label="Lihat Foto Absen">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
              <circle cx="12" cy="12" r="3"></circle>
            </svg>
          </button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-detail-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-detail-id'));
        const item = this.attendanceCache.find(a => a.id === id);
        if (item) this.openDetailModal(item);
      });
    });
  }

  /**
   * Render preview absensi di tab Dashboard utama admin
   */
  renderDashboardRecentTable() {
    const tbody = document.getElementById('dash-recent-tbody');
    if (!tbody) return;

    const isCustomDate = Boolean(this.selectedDate && this.selectedDate !== this.getTodayDateString());
    this.setFilterResetVisibility('btn-dash-date-today', isCustomDate);

    const todayRecords = this.attendanceCache.filter(a => a.createdAt.startsWith(this.selectedDate));

    if (todayRecords.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 32px; color: var(--text-subtitle);">
            Tidak ada
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = todayRecords.map((item, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${idx + 1}</td>
        <td>
          <span style="font-weight: 600; color: var(--text-title);">${item.employee_name || 'Muhammad Rais Annafis'}</span>
        </td>
        <td><span style="font-variant-numeric: tabular-nums; font-size: 0.82rem;">${formatTimeToAmPm(item.jam_absen_masuk) || '-'}</span></td>
        <td><span style="font-variant-numeric: tabular-nums; font-size: 0.82rem;">${item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang' ? formatTimeToAmPm(item.jam_absen_pulang) : '<em style="color: var(--text-subtitle);">Belum Pulang</em>'}</span></td>
        <td>${this.renderStatusBadge(item.status_kehadiran)}</td>
        <td style="white-space: nowrap; text-align: center;">
          <div class="flex items-center justify-center gap-1.5">
            <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Foto Absen" aria-label="Lihat Foto Absen">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-attendance" data-id="${item.id}" type="button" title="Hapus Riwayat Absen" aria-label="Hapus Riwayat Absen">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-detail-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-detail-id'));
        const item = this.attendanceCache.find(a => a.id === id);
        if (item) this.openDetailModal(item);
      });
    });

    tbody.querySelectorAll('.btn-delete-attendance').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = Number(btn.getAttribute('data-id'));
        this.handleDeleteAttendance(id);
      });
    });
  }

  /**
   * Render tabel penuh riwayat absensi admin
   */
  renderRiwayatTable(records = []) {
    const list = Array.isArray(records) ? records : [];
    const tbody = document.getElementById('riwayat-tbody');
    if (!tbody) return;

    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Tidak ada riwayat absen yang sesuai dengan kriteria pencarian.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = list.map((item, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${idx + 1}</td>
        <td>
          <span style="font-weight: 600; color: var(--text-title);">${item.employee_name || 'Muhammad Rais Annafis'}</span>
        </td>
        <td style="font-variant-numeric: tabular-nums;">${item.createdAt.substring(0, 10)}</td>
        <td style="font-variant-numeric: tabular-nums; font-size: 0.82rem;">${formatTimeToAmPm(item.jam_absen_masuk) || '-'}</td>
        <td style="font-variant-numeric: tabular-nums; font-size: 0.82rem;">${item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang' ? formatTimeToAmPm(item.jam_absen_pulang) : '<em style="color: var(--text-subtitle);">Belum Pulang</em>'}</td>
        <td>${this.renderStatusBadge(item.status_kehadiran)}</td>
        <td style="white-space: nowrap; text-align: center;">
          <div class="flex items-center justify-center gap-1.5">
            <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Detail & Foto" aria-label="Lihat Detail & Foto">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-attendance" data-id="${item.id}" type="button" title="Hapus Riwayat Absen" aria-label="Hapus Riwayat Absen">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-detail-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-detail-id'));
        const item = this.attendanceCache.find(a => a.id === id);
        if (item) this.openDetailModal(item);
      });
    });

    tbody.querySelectorAll('.btn-delete-attendance').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = Number(btn.getAttribute('data-id'));
        this.handleDeleteAttendance(id);
      });
    });
  }

  /**
   * Hapus catatan riwayat absensi oleh Admin
   * @param {number} id
   */
  async handleDeleteAttendance(id) {
    const item = (this.attendanceCache || []).find(a => Number(a.id) === Number(id));
    const empName = item?.employee_name || 'Pegawai';
    const dateStr = item?.createdAt ? item.createdAt.substring(0, 10) : 'Hari ini';

    const confirmed = await showConfirmModal({
      title: 'Hapus Riwayat Absen?',
      message: `Apakah Anda yakin ingin menghapus catatan absensi pegawai <strong class="text-white">"${empName}"</strong> tanggal <strong class="text-white">${dateStr}</strong>?`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      type: 'danger'
    });

    if (!confirmed) return;

    const res = await ApiService.deleteAttendance(id);
    if (!res.success) {
      if (window.Swal) {
        const isLight = document.documentElement.classList.contains('light');
        Swal.fire({
          icon: 'error',
          title: 'Gagal Menghapus',
          text: res.error || 'Gagal menghapus catatan absensi.',
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          confirmButtonColor: '#ef4444'
        });
      } else {
        alert(res.error || 'Gagal menghapus catatan absensi.');
      }
      return;
    }

    if (window.Swal) {
      const isLight = document.documentElement.classList.contains('light');
      Swal.fire({
        icon: 'success',
        title: 'Berhasil Dihapus',
        text: 'Catatan absensi telah berhasil dihapus.',
        background: isLight ? '#ffffff' : '#08080a',
        color: isLight ? '#0f172a' : '#f5f5f5',
        confirmButtonColor: '#16a34a',
        confirmButtonText: 'Selesai'
      });
    }

    await this.loadAttendance();
    await this.loadSummary();
    this.renderDashboardRecentTable();
    this.applyRiwayatFilter();
    this.renderRiwayatChartsAndStats();
  }

  /**
   * Terapkan filter pencarian & filter tanggal pada Tabel Riwayat Absensi Semua Pegawai (Admin)
   */
  applyRiwayatFilter() {
    const searchInput = document.getElementById('riwayat-search-input');
    const dateInput = document.getElementById('riwayat-date-filter');
    const q = (searchInput?.value || '').toLowerCase().trim();
    const dateFilter = (dateInput?.value || '').trim();

    this.setFilterResetVisibility('btn-clear-riwayat-date', Boolean(dateFilter || q));

    let filtered = [...this.attendanceCache];

    if (dateFilter) {
      filtered = filtered.filter(item => {
        return (item.createdAt && item.createdAt.startsWith(dateFilter)) ||
               (item.jam_absen_masuk && item.jam_absen_masuk.startsWith(dateFilter));
      });
    }

    if (q) {
      filtered = filtered.filter(item =>
        (item.employee_name && item.employee_name.toLowerCase().includes(q)) ||
        (item.employee_username && item.employee_username.toLowerCase().includes(q)) ||
        (item.createdAt && item.createdAt.includes(q)) ||
        (item.status_kehadiran && item.status_kehadiran.toLowerCase().includes(q))
      );
    }

    this.renderRiwayatTable(filtered);
    this.updateRiwayatStatCards();
  }

  /**
   * Filter tabel riwayat berdasarkan teks pencarian
   */
  filterRiwayatTable(keyword) {
    this.applyRiwayatFilter();
  }

  /**
   * Memuat data master pegawai dari SQLite
   */
  async loadEmployees() {
    const res = await ApiService.getEmployeeList();
    if (!res.success || !res.data) return;

    this.employeeCache = res.data;
    if (Array.isArray(res.addition_log)) {
      this.employeeAdditionLog = res.addition_log;
      try {
        localStorage.setItem('employee_addition_log', JSON.stringify(this.employeeAdditionLog));
      } catch (e) {}
    }

    // Sinkronisasi data currentUser HANYA jika pengguna yang login adalah employee
    if (this.currentUser && this.currentUser.role === 'employee' && Array.isArray(this.employeeCache)) {
      const matchingEmp = this.employeeCache.find(e => 
        (this.currentUser.username && e.username?.toLowerCase() === this.currentUser.username.toLowerCase()) ||
        (this.currentUser.id && Number(e.id) === Number(this.currentUser.id))
      );
      if (matchingEmp) {
        const updated = {
          ...this.currentUser,
          nama: matchingEmp.name || matchingEmp.nama,
          name: matchingEmp.name || matchingEmp.nama,
          username: matchingEmp.username,
          gender: matchingEmp.gender,
          phone: matchingEmp.phone
        };
        this.currentUser = updated;
        this.updateSidebarProfile(updated);
        sessionManager.updateSessionUser(updated);
      }
    }

    this.updateShortcutStats();
    this.renderPegawaiTable(this.employeeCache);
    this.renderPegawaiChartsAndStats();
  }

  /**
   * Render tabel data pegawai
   */
  renderPegawaiTable(employees = []) {
    const list = Array.isArray(employees) ? employees : [];
    const tbody = document.getElementById('pegawai-tbody');
    if (!tbody) return;

    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Belum ada data pegawai di database.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = list.map((emp, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${idx + 1}</td>
        <td><span style="font-family: monospace; font-weight: 600;">${emp.username}</span></td>
        <td><strong style="color: var(--text-title);">${emp.name}</strong></td>
        <td>${emp.gender === 'P' ? 'Perempuan' : 'Laki-laki'}</td>
        <td style="font-variant-numeric: tabular-nums;">${emp.birth_of_date || '-'}</td>
        <td style="font-variant-numeric: tabular-nums;">${emp.phone || '-'}</td>
        <td>${emp.status === 'active' ? 'Aktif' : 'Nonaktif'}</td>
        <td style="white-space: nowrap; text-align: center;">
          <div style="display: inline-flex; align-items: center; gap: 8px;">
            <button class="btn-action-icon btn-action-edit btn-edit-emp" data-id="${emp.id}" type="button" title="Edit Data Pegawai" aria-label="Edit">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-emp" data-id="${emp.id}" type="button" title="Hapus Pegawai" aria-label="Hapus">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    // Pasang listener aksi Edit & Delete
    tbody.querySelectorAll('.btn-edit-emp').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-id'));
        const emp = this.employeeCache.find(e => e.id === id);
        if (emp) this.openEmployeeModal(emp);
      });
    });

    tbody.querySelectorAll('.btn-delete-emp').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-id'));
        this.handleDeleteEmployee(id);
      });
    });
  }

  /**
   * Buka Modal Form Pegawai (Tambah / Edit)
   */
  openEmployeeModal(emp = null) {
    employeeModalController.open(emp);
  }

  /**
   * Tutup Modal Form Pegawai
   */
  closeEmployeeModal() {
    employeeModalController.close();
  }

  /**
   * Simpan Data Pegawai (Create / Update)
   */
  async handleSaveEmployee(e) {
    await employeeModalController.handleSave(e, ApiService, this.employeeCache, async () => {
      await this.loadEmployees();
      await this.loadSummary();
    });
  }

  /**
   * Hapus Data Pegawai
   */
  async handleDeleteEmployee(id) {
    await employeeModalController.handleDelete(id, this.employeeCache, ApiService, async () => {
      await this.loadEmployees();
      await this.loadSummary();
      await this.loadAttendance();
    });
  }

  /**
   * Terapkan filter pencarian & filter tanggal pada Tabel Data Employee (Admin)
   * Hanya memfilter baris tabel, stat cards tetap stabil berbasis master data
   */
  applyPegawaiFilter() {
    const searchInput = document.getElementById('pegawai-search-input');
    const dateInput = document.getElementById('pegawai-date-filter');
    const q = (searchInput?.value || '').toLowerCase().trim();
    const dateFilter = (dateInput?.value || '').trim();

    this.setFilterResetVisibility('btn-clear-pegawai-date', Boolean(dateFilter || q));

    let filtered = [...this.employeeCache];

    if (dateFilter) {
      filtered = filtered.filter(emp => {
        return (emp.birth_of_date && emp.birth_of_date.includes(dateFilter)) ||
               (emp.created_at && emp.created_at.includes(dateFilter));
      });
    }

    if (q) {
      filtered = filtered.filter(emp =>
        (emp.name && emp.name.toLowerCase().includes(q)) ||
        (emp.username && emp.username.toLowerCase().includes(q)) ||
        (emp.phone && emp.phone.includes(q))
      );
    }

    this.renderPegawaiTable(filtered);
    this.updatePegawaiStatCards();
  }

  /**
   * Filter tabel pegawai berdasarkan teks pencarian
   */
  filterPegawaiTable(keyword) {
    this.applyPegawaiFilter();
  }

  /**
   * Memuat data user dari SQLite (tabel users)
   */
  async loadUsers() {
    const res = await ApiService.getUserList();
    if (!res.success || !res.data) return;

    this.userCache = res.data;
    if (Array.isArray(res.addition_log)) {
      this.userAdditionLog = res.addition_log;
      try {
        localStorage.setItem('user_addition_log', JSON.stringify(this.userAdditionLog));
      } catch (e) {}
    }

    // Sinkronisasi data currentUser HANYA jika pengguna yang login adalah Admin (tabel users)
    if (this.currentUser && this.currentUser.role === 'admin' && Array.isArray(this.userCache)) {
      const matchingUser = this.userCache.find(u => 
        (this.currentUser.username && u.username?.toLowerCase() === this.currentUser.username.toLowerCase()) ||
        (this.currentUser.id && Number(u.id) === Number(this.currentUser.id))
      );
      if (matchingUser) {
        const updated = {
          ...this.currentUser,
          nama: matchingUser.name || matchingUser.nama,
          name: matchingUser.name || matchingUser.nama,
          username: matchingUser.username
        };
        this.currentUser = updated;
        this.updateSidebarProfile(updated);
        sessionManager.updateSessionUser(updated);
      }
    }

    this.updateShortcutStats();
    this.applyUsersFilter();
    this.renderUsersChartsAndStats();
  }

  /**
   * Render tabel data users (Admin)
   */
  renderUsersTable(users = []) {
    const list = Array.isArray(users) ? users : [];
    const tbody = document.getElementById('users-tbody');
    if (!tbody) return;

    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Belum ada data user di sistem.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = list.map((user, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${idx + 1}</td>
        <td><span style="font-family: monospace; font-weight: 600;">${user.username}</span></td>
        <td><strong style="color: var(--text-title);">${user.name}</strong></td>
        <td><span style="font-family: monospace; color: #a1a1aa;">${user.password_hint || '-'}</span></td>
        <td>${user.status === 'active' ? 'Aktif' : 'Nonaktif'}</td>
        <td style="white-space: nowrap; text-align: center;">
          <div style="display: inline-flex; align-items: center; gap: 8px;">
            <button class="btn-action-icon btn-action-edit btn-edit-user" data-id="${user.id}" type="button" title="Edit Data User" aria-label="Edit">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
              </svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-user" data-id="${user.id}" type="button" title="Hapus User" aria-label="Hapus">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    // Pasang listener aksi Edit & Delete
    tbody.querySelectorAll('.btn-edit-user').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-id'));
        const u = this.userCache.find(x => x.id === id);
        if (u) userModalController.open(u);
      });
    });

    tbody.querySelectorAll('.btn-delete-user').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-id'));
        this.handleDeleteUser(id);
      });
    });
  }

  /**
   * Hapus Data User
   */
  async handleDeleteUser(id) {
    await userModalController.handleDelete(id, this.userCache, ApiService, async () => {
      await this.loadUsers();
    });
  }

  /**
   * Terapkan filter pencarian & tanggal pada Data Users
   * Hanya memfilter baris tabel, stat cards tetap stabil berbasis master data
   */
  applyUsersFilter() {
    const searchInput = document.getElementById('users-search-input');
    const dateInput = document.getElementById('users-date-filter');
    const q = (searchInput?.value || '').toLowerCase().trim();
    const dateFilter = (dateInput?.value || '').trim();

    this.setFilterResetVisibility('btn-clear-users-date', Boolean(dateFilter || q));

    let filtered = [...this.userCache];

    if (dateFilter) {
      filtered = filtered.filter(u => {
        return (u.createdAt && u.createdAt.includes(dateFilter)) ||
               (u.created_at && u.created_at.includes(dateFilter));
      });
    }

    if (q) {
      filtered = filtered.filter(u =>
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.username && u.username.toLowerCase().includes(q)) ||
        (u.password_hint && u.password_hint.toLowerCase().includes(q))
      );
    }

    this.renderUsersTable(filtered);
    this.updateUsersStatCards();
  }

  filterUsersTable(keyword) {
    this.applyUsersFilter();
  }

  /**
   * Teks status kehadiran (plain text sesuai tema dark/light tanpa badge pill/circle)
   */
  renderStatusBadge(status) {
    const s = (status || '').toLowerCase();
    if (s.includes('hadir') || s.includes('selesai')) {
      return 'Hadir';
    }
    if (s.includes('telat')) {
      return 'Telat Masuk';
    }
    if (s.includes('belum') || s.includes('tidak')) {
      return 'Belum Pulang';
    }
    return status || 'Tidak Hadir';
  }

  /**
   * Format tanggal & waktu khusus preview foto modal (contoh: 11/19/2026 07:30 WIB)
   */
  formatAbsenDateTime(recordDate, jamAbsenStr) {
    if (!jamAbsenStr || jamAbsenStr === '-' || jamAbsenStr === 'Belum Pulang') {
      return '-';
    }

    let yyyy = '', mm = '', dd = '';
    const isoMatch = (recordDate || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      yyyy = isoMatch[1];
      mm = String(isoMatch[2]).padStart(2, '0');
      dd = String(isoMatch[3]).padStart(2, '0');
    } else {
      const indoMatch = (jamAbsenStr || recordDate || '').match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
      if (indoMatch) {
        dd = String(indoMatch[1]).padStart(2, '0');
        yyyy = indoMatch[3];
        const months = { 
          januari: '01', februari: '02', maret: '03', april: '04', mei: '05', juni: '06', 
          juli: '07', agustus: '08', september: '09', oktober: '10', november: '11', desember: '12' 
        };
        mm = months[indoMatch[2].toLowerCase()] || '01';
      }
    }

    let time = '';
    const timeMatch = (jamAbsenStr || '').match(/(\d{1,2}):(\d{2})/);
    if (timeMatch) {
      let h = parseInt(timeMatch[1], 10);
      const ampmExisting = jamAbsenStr.match(/\b(AM|PM)\b/i);
      let ampm = 'AM';
      if (ampmExisting) {
        ampm = ampmExisting[1].toUpperCase();
      } else {
        ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12;
        h = h ? h : 12;
      }
      time = `${String(h).padStart(2, '0')}:${timeMatch[2]} ${ampm}`;
    }

    if (mm && dd && yyyy && time) {
      return `${mm}/${dd}/${yyyy} ${time}`;
    }
    if (mm && dd && yyyy) {
      return `${mm}/${dd}/${yyyy}`;
    }
    return jamAbsenStr;
  }

  /**
   * Buka Modal Detail Absensi (Foto Absen Masuk & Foto Absen Pulang)
   * Load foto on-demand via getAttendanceDetail agar list tidak membawa beban MB foto
   */
  async openDetailModal(item) {
    if (!item) return;
    const emp = this.employeeCache.find(e => e.id === item.employee_id || e.username === item.employee_username);

    // Jika foto sudah pernah diambil sebelumnya, tampilkan langsung
    if (item.foto_absen_masuk !== undefined && item.foto_absen_pulang !== undefined) {
      detailModalController.open(item, emp);
      return;
    }

    // Tampilkan modal terlebih dahulu dengan skeleton/spinner loading foto
    detailModalController.open({ ...item, _loadingPhotos: true }, emp);

    try {
      const res = await ApiService.getAttendanceDetail(item.id);
      if (res && res.success && res.data) {
        item.foto_absen_masuk = res.data.foto_absen_masuk;
        item.foto_absen_pulang = res.data.foto_absen_pulang;
        detailModalController.updatePhotos(item.foto_absen_masuk, item.foto_absen_pulang);
      } else {
        detailModalController.updatePhotos(null, null);
      }
    } catch (e) {
      console.error('Gagal mengambil rincian foto absensi:', e);
      detailModalController.updatePhotos(null, null);
    }
  }

  /**
   * Tutup Modal Detail
   */
  closeDetailModal() {
    detailModalController.close();
  }

  /**
   * Unduh berkas CSV dari data absensi
   */
  async handleExportCsv(date = null) {
    const res = await ApiService.exportAttendanceCsv(date);
    if (!res.success || !res.data) {
      alert('Gagal mengekspor data absen.');
      return;
    }

    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = date ? `Absen_Kemenkumham_${date}.csv` : 'Absen_Kemenkumham_Seluruh_Data.csv';

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  /**
   * Logout dari akun & bersihkan sesi (dengan transisi halus)
   */
  async handleLogout() {
    this.stopCamera();

    if (this.clockInterval) {
      clearInterval(this.clockInterval);
      this.clockInterval = null;
    }

    this.currentUser = null;

    // Tutup seluruh modal jika ada yang sedang terbuka agar tidak menghalangi pointer-events
    const modals = document.querySelectorAll('.modal-backdrop');
    modals.forEach(m => {
      m.classList.add('opacity-0', 'pointer-events-none');
      m.classList.remove('opacity-100', 'pointer-events-auto');
    });
    if (window.Swal && typeof window.Swal.close === 'function') {
      try { window.Swal.close(); } catch (e) {}
    }

    // Bersihkan sesi di storage
    sessionManager.clearSession();

    // Bersihkan residu tampilan DOM antar-role agar tidak ada preview nyangkut saat login akun lain
    const empTbody = document.getElementById('emp-today-attendance-tbody');
    if (empTbody) empTbody.innerHTML = '';
    const empRiwayatTbody = document.getElementById('emp-personal-riwayat-tbody');
    if (empRiwayatTbody) empRiwayatTbody.innerHTML = '';

    const allTabs = [
      'tab-view-employee-absen',
      'tab-view-employee-riwayat',
      'tab-view-dashboard',
      'tab-view-riwayat',
      'tab-view-pegawai',
      'tab-view-users'
    ];
    allTabs.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });

    const navEmpGroup = document.getElementById('nav-employee-group');
    const navAdminGroup = document.getElementById('nav-admin-group');
    if (navEmpGroup) navEmpGroup.style.display = 'none';
    if (navAdminGroup) navAdminGroup.style.display = 'none';

    this.attendanceCache = [];
    this.activeTab = null;
    this.currentUser = null;

    // Animasi transisi keluar dashboard yang mulus
    const dashboardView = document.getElementById('admin-dashboard');
    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');

    if (dashboardView) {
      dashboardView.classList.remove('view-transition-fade-in');
      dashboardView.classList.add('view-transition-fade-out');
      await new Promise(r => setTimeout(r, 200));
    }

    this.hideDashboardView();
    if (dashboardView) {
      dashboardView.classList.remove('view-transition-fade-out');
    }

    // Tampilkan login view dengan animasi fade in & pastikan pointer-events aktif
    if (authWrapper) {
      authWrapper.style.display = 'flex';
      authWrapper.style.pointerEvents = 'auto';
      authWrapper.classList.remove('view-transition-fade-out');
      authWrapper.classList.add('view-transition-fade-in');
      setTimeout(() => authWrapper.classList.remove('view-transition-fade-in'), 350);
    }
    if (ambientBg) {
      ambientBg.style.display = 'block';
      ambientBg.classList.remove('view-transition-fade-out');
      ambientBg.classList.add('view-transition-fade-in');
      setTimeout(() => ambientBg.classList.remove('view-transition-fade-in'), 350);
    }

    // Reset tombol submit form login agar tidak stuck di circle loading & bisa diklik kembali
    const btnSubmit = document.getElementById('btn-submit');
    const btnSpinner = document.getElementById('btn-spinner');
    const btnText = document.getElementById('btn-text');
    const passInput = document.getElementById('password');
    const userInput = document.getElementById('username');
    const rememberInput = document.getElementById('remember');

    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.classList.remove('is-loading');
      btnSubmit.style.opacity = '1';
      btnSubmit.style.cursor = 'pointer';
      btnSubmit.style.pointerEvents = 'auto';
      btnSubmit.style.backgroundColor = '';
    }
    if (btnSpinner) {
      btnSpinner.style.display = 'none';
    }
    if (btnText) {
      btnText.style.display = 'inline';
      btnText.textContent = 'Masuk';
    }

    // Bersihkan seluruh input login (username, kata sandi, dan remember me) saat logout
    if (userInput) {
      userInput.value = '';
    }
    if (passInput) {
      passInput.value = '';
    }
    if (rememberInput) {
      rememberInput.checked = false;
    }
    try {
      localStorage.removeItem('sedulang_remembered_username');
    } catch (e) {}

    // Cegah silent autofill credential browser saat logout
    if (window.navigator && navigator.credentials && navigator.credentials.preventSilentAccess) {
      try {
        navigator.credentials.preventSilentAccess().catch(() => {});
      } catch (e) {}
    }

    // Reset state authController dengan clearUsername = true
    if (window.authController && typeof window.authController.resetState === 'function') {
      window.authController.resetState(true);
    }

    // Penjaga delay untuk memastikan browser tidak menimpa ulang input form
    setTimeout(() => {
      const u = document.getElementById('username');
      const p = document.getElementById('password');
      const r = document.getElementById('remember');
      if (u) u.value = '';
      if (p) p.value = '';
      if (r) r.checked = false;
    }, 50);

    // Bersihkan error label jika ada
    const alertBox = document.getElementById('alert-error');
    if (alertBox) alertBox.style.display = 'none';
    const errorUser = document.getElementById('error-username');
    if (errorUser) errorUser.style.display = 'none';
    const errorPass = document.getElementById('error-password');
    if (errorPass) errorPass.style.display = 'none';

    // Arahkan ke rute publik #/login, atau picu ulang hashchange jika sudah di #/login
    if (window.location.hash !== '#/login') {
      window.location.hash = '#/login';
    } else {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  }
}

export const dashboardController = new DashboardController();
window.dashboardController = dashboardController;
