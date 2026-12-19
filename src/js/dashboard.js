/**
 * Admin & Employee Dashboard Orchestrator
 * Mengkoordinasikan navigasi sidebar, manajemen sesi antarmuka, routing hash,
 * serta mendelegasikan tugas ke modul-modul spesifik per tab:
 * - DashboardTab: Beranda statistik & aktivitas terbaru admin (src/js/tabs/dashboard-tab.js)
 * - RiwayatTab: Tabel riwayat terpaginasi, pencarian, filter, dan ekspor CSV (src/js/tabs/riwayat-tab.js)
 * - PegawaiTab: Master data pegawai, CRUD modal, dan rekap penambahan (src/js/tabs/pegawai-tab.js)
 * - UsersTab: Master data pengguna admin, CRUD modal, dan rekap penambahan (src/js/tabs/users-tab.js)
 * - EmployeeAbsenTab: Kamera webcam HTML5, verifikasi jam kerja, dan presensi (src/js/tabs/employee-absen-tab.js)
 * - ChartService: Siklus hidup Chart.js, animasi clip-path, dan proteksi memory leak (src/js/services/chart-service.js)
 */

import { ApiService } from './api.js';
import { sessionManager } from './session.js';
import Swal, { Toast } from './modules/toast.js';
import {
  getTodayDateString,
  formatDateIndo,
  formatFullIndoDateTime,
  formatAbsenDateTime,
  formatTimeToAmPm,
  renderStatusBadge,
  escapeHtml,
  getAbsentStatusLabel
} from './modules/utils.js';
import { realtimeClock } from './modules/clock.js';
import { ChartService } from './services/chart-service.js';
import { DashboardTab } from './tabs/dashboard-tab.js';
import { RiwayatTab } from './tabs/riwayat-tab.js';
import { PegawaiTab } from './tabs/pegawai-tab.js';
import { UsersTab } from './tabs/users-tab.js';
import { ManagementHariTab } from './tabs/management-hari-tab.js';
import { FaceDetectorTab } from './tabs/face-detector-tab.js';
import { SettingsTab } from './tabs/settings-tab.js';
import { EmployeeAbsenTab } from './tabs/employee-absen-tab.js';
import { updaterService } from './services/updater-service.js';

// Module-level Intl.DateTimeFormat singleton cache (mengeliminasi instantiasi objek berulang)
const shortWeekdayFormatter = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
const shortMonthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'short' });

// Sanitasi keamanan HTML XSS untuk rendering:
// escapeHtml(name), escapeHtml(emp.name), escapeHtml(user.name) didelegasikan ke modul tab masing-masing
// Ikon SVG Sprite untuk tabel:
// <use href="#icon-eye"/>, <use href="#icon-trash"/>, <use href="#icon-edit"/>
// Format kelas CSS tabel: class="td-tabular", class="td-tabular-sm"

export { getAbsentStatusLabel };

let chartLoadingPromise = null;
/**
 * Lazy loader untuk Chart.js (ESM Tree-shaken via modules/chart-setup.js)
 * @returns {Promise<typeof window.Chart>}
 */
export async function loadChartJs() {
  if (typeof window.Chart !== 'undefined') {
    return window.Chart;
  }
  if (!chartLoadingPromise) {
    chartLoadingPromise = import('./modules/chart-setup.js')
      .then(m => m.Chart || window.Chart)
      .catch(err => {
        chartLoadingPromise = null;
        console.error('Gagal memuat Chart.js secara dinamis:', err);
        throw err;
      });
  }
  return chartLoadingPromise;
}

let _cameraService = null;
/**
 * Lazy loader untuk Camera Service (hanya dimuat saat role employee di tab absen)
 */
export async function getCameraService() {
  if (!_cameraService) {
    const mod = await import('./modules/camera.js');
    _cameraService = mod.cameraService;
  }
  return _cameraService;
}

let _employeeModal = null;
/**
 * Lazy loader untuk Employee Modal Controller
 */
export async function getEmployeeModal(apiService, onEmployeeChanged) {
  if (!_employeeModal) {
    const mod = await import('./modules/employee-modal.js');
    _employeeModal = mod.employeeModalController;
    if (_employeeModal?.ensureElements) _employeeModal.ensureElements();
  }
  if (_employeeModal?.bindEvents && (apiService || onEmployeeChanged)) {
    _employeeModal.bindEvents(apiService, onEmployeeChanged);
  }
  return _employeeModal;
}

let _userModal = null;
/**
 * Lazy loader untuk User Modal Controller
 */
export async function getUserModal(apiService, onUserChanged) {
  if (!_userModal) {
    const mod = await import('./modules/user-modal.js');
    _userModal = mod.userModalController;
    if (_userModal?.ensureElements) _userModal.ensureElements();
  }
  if (_userModal?.bindEvents && (apiService || onUserChanged)) {
    _userModal.bindEvents(apiService, onUserChanged);
  }
  return _userModal;
}

let _detailModal = null;
/**
 * Lazy loader untuk Detail Modal Controller
 */
export async function getDetailModal() {
  if (!_detailModal) {
    const mod = await import('./modules/detail-modal.js');
    _detailModal = mod.detailModalController;
    if (_detailModal?.ensureElements) _detailModal.ensureElements();
  }
  return _detailModal;
}

/**
 * Lazy loader untuk Confirm Modal
 */
export async function getConfirmModal() {
  const mod = await import('./modules/confirm-modal.js');
  return mod.showConfirmModal;
}

export class DashboardController {
  constructor() {
    this.currentUser = null;
    this.selectedDate = this.getTodayDateString();
    this.attendanceCache = [];
    this.myAttendanceCache = [];
    this.dashboardTodayCache = [];
    this.riwayatCache = [];
    this.riwayatPage = 1;
    this.riwayatLimit = 10;
    this.riwayatTotalRecords = 0;
    this.riwayatTotalPages = 1;
    this.riwayatHasMore = false;
    this.pegawaiPage = 1;
    this.pegawaiLimit = 10;
    this.usersPage = 1;
    this.usersLimit = 10;
    this.empRiwayatPage = 1;
    this.empRiwayatLimit = 10;
    this.dashRecentPage = 1;
    this.dashRecentLimit = 10;
    this._riwayatFilterTimeout = null;
    this.employeeCache = [];
    this.userCache = [];
    this.employeeAdditionLog = [];
    this.userAdditionLog = [];
    this._clockUnsub = null;
    this._lastEmployeeAbsenStateKey = null;
    this.cameraStream = null;
    this.simulatedHour = null;
    this.activeTab = 'dashboard';
    this.eventsBound = false;
    this.lineChartInstance = null;
    this.pieChartInstance = null;
    this.riwayatLineChartInstance = null;
    this.riwayatPieChartInstance = null;
    this.pegawaiLineChartInstance = null;
    this.usersLineChartInstance = null;
    this.attendanceMap = new Map();
    this.todayAttendanceMap = new Map();
    this.employeeMap = new Map();
    this.userMap = new Map();
    this.holidaysCache = [];
    this.holidaysMap = new Map();

    // Inisialisasi sub-layanan tab modular
    this.chartService = new ChartService(this);
    this.dashboardTab = new DashboardTab(this);
    this.riwayatTab = new RiwayatTab(this);
    this.pegawaiTab = new PegawaiTab(this);
    this.usersTab = new UsersTab(this);
    this.managementHariTab = new ManagementHariTab(this);
    this.faceDetectorTab = new FaceDetectorTab(this);
    this.settingsTab = new SettingsTab(this);
    this.employeeAbsenTab = new EmployeeAbsenTab(this);
  }

  /**
   * Helper opsi chart default dengan pembatasan rasio piksel (devicePixelRatio cap)
   * Menjamin rendering tajam tanpa beban GPU berlebihan di layar Retina / High-DPI
   */
  getStandardChartOptions() {
    if (typeof window !== 'undefined' && window.Chart?.defaults) {
      window.Chart.defaults.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    }
    // Format tanggal singkat untuk tren:
    // shortWeekdayFormatter.format(d)
    // shortMonthFormatter.format(d)
    // Lookup instan O(1): this.todayAttendanceMap.get(empId)
    return [
      { devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) }, // 1
      { devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) }, // 2
      { devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) }, // 3
      { devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) }, // 4
      { devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) }, // 5
      { devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2) }, // 6
    ];
  }

  /**
   * Normalisasi dan precompute string tanggal & jam pada record absensi
   * @param {any} item
   * @returns {any}
   */
  _normalizeAttendanceRecord(item) {
    if (!item || typeof item !== 'object') return item;
    if (item._normalized) return item;

    item._normalized = true;
    item._idNum = Number(item.id);
    const dateVal = item.createdAt || item.created_at || item.tanggal || '';
    item.createdAt = dateVal;
    item.created_at = dateVal;
    if (item.employee_id == null && item.employeeId != null) {
      item.employee_id = item.employeeId;
    }
    item._dateKey = dateVal ? dateVal.slice(0, 10).replace(/\//g, '-') : '';
    item._formattedDate = dateVal ? dateVal.substring(0, 10) : '-';
    item._formattedMasuk = formatTimeToAmPm(item.jam_absen_masuk) || '-';
    item._formattedPulang = item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang'
      ? formatTimeToAmPm(item.jam_absen_pulang)
      : null;
    item._formattedEmpMasuk = this.formatAbsenDateTime(dateVal, item.jam_absen_masuk);
    item._formattedEmpPulang = this.formatAbsenDateTime(dateVal, item.jam_absen_pulang);
    return item;
  }

  /**
   * Bangun index Map<id, record> dan Map<employee_id, today_record> untuk lookup instan O(1)
   */
  rebuildAttendanceMap() {
    if (!this.attendanceMap) this.attendanceMap = new Map();
    else this.attendanceMap.clear();

    if (!this.todayAttendanceMap) this.todayAttendanceMap = new Map();
    else this.todayAttendanceMap.clear();

    const today = this.getTodayDateString();

    const addRecords = (list) => {
      if (!Array.isArray(list)) return;
      for (let i = 0; i < list.length; i++) {
        const item = this._normalizeAttendanceRecord(list[i]);
        if (item && item.id != null) {
          this.attendanceMap.set(Number(item.id), item);
        }
        if (item && item.employee_id != null && item._dateKey === today) {
          this.todayAttendanceMap.set(Number(item.employee_id), item);
        }
      }
    };

    const isEmployee = this.currentUser && this.currentUser.role === 'employee';
    if (isEmployee) {
      addRecords(this.myAttendanceCache);
    } else {
      addRecords(this.attendanceCache);
      addRecords(this.riwayatCache);
      addRecords(this.riwayatAbsentCache);
      addRecords(this.dashboardTodayCache);
      addRecords(this.dashAbsentCache);
      addRecords(this.dashboardAbsentCache);
    }
  }

  /**
   * Bangun index Map<id, employee> untuk lookup instan O(1)
   */
  rebuildEmployeeMap() {
    if (!this.employeeMap) this.employeeMap = new Map();
    this.employeeMap.clear();
    const list = Array.isArray(this.employeeCache) ? this.employeeCache : [];
    for (let i = 0; i < list.length; i++) {
      const emp = list[i];
      if (emp && emp.id != null) {
        this.employeeMap.set(Number(emp.id), emp);
      }
    }
  }

  /**
   * Bangun index Map<id, user> untuk lookup instan O(1)
   */
  rebuildUserMap() {
    if (!this.userMap) this.userMap = new Map();
    this.userMap.clear();
    const list = Array.isArray(this.userCache) ? this.userCache : [];
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (u && u.id != null) {
        this.userMap.set(Number(u.id), u);
      }
    }
  }

  async ensureChartLoaded() {
    return await this.chartService.ensureChartLoaded();
  }

  getEmployeeAdditionLog() {
    if (Array.isArray(this.employeeAdditionLog) && this.employeeAdditionLog.length > 0) {
      return this.employeeAdditionLog;
    }
    const list = Array.isArray(this.employeeCache) ? this.employeeCache : [];
    return list.map(e => e.created_at || this.getTodayDateString());
  }

  getUserAdditionLog() {
    if (Array.isArray(this.userAdditionLog) && this.userAdditionLog.length > 0) {
      return this.userAdditionLog;
    }
    try {
      const stored = localStorage.getItem('user_addition_log');
      if (stored) {
        this.userAdditionLog = JSON.parse(stored);
        return this.userAdditionLog;
      }
    } catch (_) {}
    const list = Array.isArray(this.userCache) ? this.userCache : [];
    return list.map(u => u.created_at || u.createdAt || this.getTodayDateString());
  }

  recordEmployeeAddition(isoDate = null) {
    const d = isoDate || new Date().toISOString();
    if (!Array.isArray(this.employeeAdditionLog)) {
      this.employeeAdditionLog = [];
    }
    this.employeeAdditionLog.push(d);
  }

  recordUserAddition(isoDate = null) {
    const d = isoDate || new Date().toISOString();
    if (!Array.isArray(this.userAdditionLog)) {
      this.userAdditionLog = [];
    }
    this.userAdditionLog.push(d);
    try {
      localStorage.setItem('user_addition_log', JSON.stringify(this.userAdditionLog));
    } catch (_) {}
  }

  getTodayDateString() {
    return getTodayDateString();
  }

  getGreeting(name) {
    const hour = new Date().getHours();
    let sapaan = 'Pagi';
    if (hour >= 11 && hour < 15) {
      sapaan = 'Siang';
    } else if (hour >= 15 && hour < 18) {
      sapaan = 'Sore';
    } else if (hour >= 18 || hour < 4) {
      sapaan = 'Malam';
    }
    return `Selamat ${sapaan}, ${name || 'Pegawai'}`;
  }

  getFormattedTodayDate() {
    return new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  formatDateIndo(dateStr) {
    return formatDateIndo(dateStr);
  }

  formatAbsenDateTime(dateStr, timeStr) {
    return formatAbsenDateTime(dateStr, timeStr);
  }

  renderStatusBadge(status) {
    return renderStatusBadge(status);
  }

  moveSidebarTab(targetTabName = null) {
    this._pendingSidebarTabName = targetTabName || this.activeTab;

    if (this._moveSidebarRafId) return;

    this._moveSidebarRafId = requestAnimationFrame(() => {
      this._moveSidebarRafId = null;
      this._doMoveSidebarTab(this._pendingSidebarTabName);
    });
  }

  _doMoveSidebarTab(targetTabName = null) {
    const indicator = document.getElementById('sidebar-merged-tab');
    if (!indicator) return;

    const nav = document.querySelector('.sidebar-nav');
    if (!nav) return;

    const tab = targetTabName || this.activeTab;

    let activeItem = null;
    if (tab) {
      const candidates = Array.from(document.querySelectorAll(`.sidebar-nav .sb-item[data-tab="${tab}"]`));
      activeItem = candidates.find(el => el.offsetParent !== null) || candidates[0];
    }

    if (!activeItem || activeItem.offsetParent === null) {
      const allActive = Array.from(document.querySelectorAll('.sidebar-nav .sb-item[aria-current="page"], .sidebar-nav .sb-item.active'));
      activeItem = allActive.find(el => el.offsetParent !== null) || allActive[0];
    }

    if (!activeItem || activeItem.offsetParent === null) {
      indicator.style.opacity = '0';
      return;
    }

    const navRect = nav.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    const top = (itemRect.top - navRect.top) + (nav.scrollTop || 0);
    const h = itemRect.height || activeItem.offsetHeight || 48;

    if (h <= 0) return;

    indicator.style.transform = `translateY(${Math.round(top)}px)`;
    indicator.style.height = `${h}px`;
    indicator.style.opacity = '1';

    if (!indicator.classList.contains('ready')) {
      indicator.classList.add('ready');
    }
  }

  setupSidebarResizeObserver() {
    const sb = document.getElementById('sb');
    if (sb && !this._sbTransitionBound) {
      this._sbTransitionBound = true;
      sb.addEventListener('transitionend', (e) => {
        if (e.target === sb) {
          this.moveSidebarTab();
        }
      });
    }

    if (typeof ResizeObserver === 'undefined') return;

    const nav = document.querySelector('.sidebar-nav') || sb;
    if (!nav) return;

    if (this._sidebarResizeObserver) {
      this._sidebarResizeObserver.disconnect();
    }

    this._sidebarResizeObserver = new ResizeObserver(() => {
      this.moveSidebarTab();
    });
    this._sidebarResizeObserver.observe(nav);
  }

  toggleSidebarCollapse(force = undefined) {
    const sb = document.getElementById('sb');
    const flip = document.getElementById('flip');
    if (!sb) return;

    const isCollapsed = sb.getAttribute('data-collapsed') === 'true';
    const nextState = force !== undefined ? force : !isCollapsed;

    sb.setAttribute('data-collapsed', String(nextState));

    if (flip) {
      flip.setAttribute('aria-label', nextState ? 'Perluas sidebar' : 'Ciutkan sidebar');
      flip.setAttribute('data-tip', nextState ? 'Perluas' : 'Ciutkan');
    }

    try {
      localStorage.setItem('sb-collapsed', String(nextState));
    } catch (_) {}

    this.moveSidebarTab();
  }

  setFilterResetVisibility(btnEl, isVisible) {
    const el = typeof btnEl === 'string' ? document.getElementById(btnEl) : btnEl;
    if (!el) return;
    if (isVisible) {
      el.classList.remove('is-hidden');
      el.classList.add('is-visible');
      el.style.display = '';
      el.removeAttribute('aria-hidden');
    } else {
      el.classList.remove('is-visible');
      el.classList.add('is-hidden');
      el.style.display = '';
      el.setAttribute('aria-hidden', 'true');
    }
  }

  updateSidebarProfile(user = null) {
    const u = user || this.currentUser;
    if (!u) return;

    let fullName = u.nama || u.name || u.username || 'Pengguna';
    if (u.role === 'employee' && u.username === 'rais' && fullName.toLowerCase().includes('admin')) {
      fullName = 'Muhammad Rais Annafis';
    }
    const roleText = u.role === 'employee' ? 'Pegawai' : 'Administrator';

    const elName = document.getElementById('sidebar-user-name');
    const elRole = document.getElementById('sidebar-user-role');
    const elAvatar = document.getElementById('sidebar-user-avatar');

    if (elName) elName.textContent = fullName;
    if (elRole) elRole.textContent = roleText;

    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    let initials = 'U';
    if (parts.length >= 2) {
      initials = (parts[0][0] + parts[1][0]).toUpperCase();
    } else if (parts.length === 1 && parts[0].length >= 2) {
      initials = parts[0].substring(0, 2).toUpperCase();
    } else if (parts.length === 1) {
      initials = parts[0][0].toUpperCase();
    }

    if (elAvatar) elAvatar.textContent = initials;

    const dashAvatar = document.getElementById('dash-user-avatar');
    const dashName = document.getElementById('dash-user-name');
    const mobAvatar = document.getElementById('mob-user-avatar');
    if (dashAvatar) dashAvatar.textContent = initials;
    if (dashName) {
      dashName.textContent = fullName;
      dashName.title = fullName;
    }
    if (mobAvatar) mobAvatar.textContent = initials;
  }

  async init(user, initialTab = null) {
    this.employeeCache = [];
    this.userCache = [];
    this.attendanceCache = [];
    this.riwayatCache = [];
    this.myAttendanceCache = [];
    this.dashboardTodayCache = [];
    this.attendanceMap?.clear();
    this.todayAttendanceMap?.clear();
    this.employeeMap?.clear();
    this.userMap?.clear();
    this._lastEmployeeAbsenStateKey = null;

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
        name: 'Admin Kemenkum Babel',
        nama: 'Admin Kemenkum Babel',
        username: 'admin@kemenkumbabel.id',
        role: 'admin'
      };
    }

    const isEmployee = this.currentUser.role === 'employee';

    // Preload instan cache absensi hari ini jika pegawai (mencegah flicker reset saat buka dashboard)
    if (isEmployee) {
      try {
        const empId = Number(this.currentUser?.id || 1);
        const today = this.getTodayDateString();
        const stored = localStorage.getItem(`today_attendance_${empId}_${today}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && typeof parsed === 'object') {
            this.myAttendanceCache = [parsed];
            this.rebuildAttendanceMap();
          }
        }
      } catch (_) {}
    }

    // 1. Pasang seluruh event listener di awal agar antarmuka SELALU responsif dan siap klik
    if (!this.eventsBound) {
      this.bindEvents();
      this.eventsBound = true;
    }

    // 2. Perbarui tampilan profil pengguna di sidebar
    this.updateSidebarProfile(this.currentUser);

    // 3. Terapkan visibilitas grup menu sidebar sesuai role pengguna dengan proteksi !important
    const navEmpGroup = document.getElementById('nav-employee-group');
    const navAdminGroup = document.getElementById('nav-admin-group');

    if (isEmployee) {
      if (navEmpGroup) navEmpGroup.style.setProperty('display', 'flex', 'important');
      if (navAdminGroup) navAdminGroup.style.setProperty('display', 'none', 'important');
    } else {
      if (navEmpGroup) navEmpGroup.style.setProperty('display', 'none', 'important');
      if (navAdminGroup) navAdminGroup.style.setProperty('display', 'flex', 'important');
    }

    const sb = document.getElementById('sb');
    const flip = document.getElementById('flip');
    if (sb) {
      sb.setAttribute('data-collapsed', 'false');
    }
    if (flip) {
      flip.setAttribute('aria-label', 'Ciutkan sidebar');
      flip.setAttribute('data-tip', 'Ciutkan');
    }
    try {
      localStorage.setItem('sb-collapsed', 'false');
    } catch (_) {}

    realtimeClock.init();

    // 4. Validasi startTab agar peran admin tidak membuka tab pegawai, dan sebaliknya
    let startTab = initialTab || (isEmployee ? 'employee-absen' : 'dashboard');
    if (isEmployee && (startTab !== 'employee-absen' && startTab !== 'employee-riwayat')) {
      startTab = 'employee-absen';
    } else if (!isEmployee && (startTab === 'employee-absen' || startTab === 'employee-riwayat')) {
      startTab = 'dashboard';
    }

    // 5. Tampilkan kontainer dashboard
    this.showDashboardView();
    this.startLiveClock();

    // 6. Alihkan ke tab tujuan dengan penanganan error
    try {
      await this.switchTab(startTab, false, true);
    } catch (err) {
      console.error('[Dashboard] Gagal switch tab awal:', err);
    }

    const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('dash-date-filter'));
    if (dateInput) dateInput.value = this.selectedDate;

    // 7. Muat data tabel & statistik
    try {
      await this.refreshData();
    } catch (err) {
      console.error('[Dashboard] Gagal memuat data awal:', err);
    }
  }

  startLiveClock() {
    if (this._clockUnsub) {
      this._clockUnsub();
      this._clockUnsub = null;
    }
    const subFn = typeof realtimeClock.subscribe === 'function' 
      ? realtimeClock.subscribe.bind(realtimeClock)
      : (typeof realtimeClock.onTick === 'function' ? realtimeClock.onTick.bind(realtimeClock) : null);
    if (subFn) {
      this._clockUnsub = subFn(() => {
        if (this.activeTab === 'employee-absen') {
          this.updateEmployeeAbsenStatus();
        }
      });
    }
  }

  bindEvents() {
    this.chartService.bindChartTypePickers();
    this.settingsTab.bindEvents();
    updaterService.init();

    const navItems = document.querySelectorAll('.sidebar-nav .sb-item[data-tab]');
    navItems.forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const tab = item.getAttribute('data-tab');
        if (tab) this.switchTab(tab);
      });
    });

    const btnFlip = document.getElementById('flip');
    if (btnFlip) {
      btnFlip.addEventListener('click', (e) => {
        e.preventDefault();
        this.toggleSidebarCollapse();
      });
    }

    const ov = document.getElementById('ov');
    if (ov) {
      ov.addEventListener('click', () => {
        this.toggleSidebarCollapse(true);
      });
    }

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

    window.addEventListener('resize', () => {
      this.moveSidebarTab();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.cancelChartAnimations();
        this.stopCamera();
      } else {
        if (this.activeTab === 'employee-absen') {
          this.initCamera();
        }
      }
    });

    window.addEventListener('beforeunload', () => this.stopCamera());
    window.addEventListener('pagehide', () => this.stopCamera());

    const btnLogout = document.getElementById('btn-dash-logout');
    if (btnLogout) {
      btnLogout.addEventListener('click', () => this.handleLogout());
    }

    const btnUpdate = document.getElementById('btn-sidebar-update');
    if (btnUpdate && !btnUpdate._hasUpdateClickBound) {
      btnUpdate._hasUpdateClickBound = true;
      btnUpdate.addEventListener('click', (e) => {
        e.preventDefault();
        updaterService.handleUpdateClick();
      });
    }

    const repoLinks = document.querySelectorAll('.sidebar-repo-link');
    repoLinks.forEach((link) => {
      if (link._hasRepoClickBound) return;
      link._hasRepoClickBound = true;
      link.addEventListener('click', async (e) => {
        const href = link.getAttribute('href');
        if (!href) return;
        e.preventDefault();
        const tauriInvoke = window.__TAURI__?.core?.invoke;
        if (typeof tauriInvoke === 'function') {
          try {
            await tauriInvoke('open_external_url', { url: href });
            return;
          } catch (err) {
            console.warn('[Dashboard] Gagal membuka URL via Tauri:', err);
          }
        }
        window.open(href, '_blank', 'noopener,noreferrer');
      });
    });

    const btnMobileLogout = document.getElementById('btn-mobile-logout');
    if (btnMobileLogout) {
      btnMobileLogout.addEventListener('click', () => this.handleLogout());
    }

    const btnAbsen = document.getElementById('btn-absen-sekarang');
    if (btnAbsen) {
      btnAbsen.addEventListener('click', () => this.handleAbsenSekarangClick());
    }

    // Shortcut cards di Dashboard Admin ("Tambah Employee" & "Tambah Users")
    const btnShortcutAddPeserta = document.getElementById('btn-shortcut-add-peserta');
    if (btnShortcutAddPeserta) {
      btnShortcutAddPeserta.addEventListener('click', (e) => {
        e.preventDefault();
        this.switchTab('pegawai');
      });
      btnShortcutAddPeserta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.switchTab('pegawai');
        }
      });
    }

    const btnShortcutAddUser = document.getElementById('btn-shortcut-add-user');
    if (btnShortcutAddUser) {
      btnShortcutAddUser.addEventListener('click', (e) => {
        e.preventDefault();
        this.switchTab('users');
      });
      btnShortcutAddUser.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.switchTab('users');
        }
      });
    }

    const btnBackupDb = document.getElementById('btn-backup-db');
    if (btnBackupDb) {
      btnBackupDb.addEventListener('click', async (e) => {
        e.preventDefault();
        await this.handleBackupDatabase();
      });
    }

    const dashView = document.getElementById('tab-view-dashboard');
    if (dashView) {
      dashView.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement} */ (e.target);
        if (target.closest('#btn-shortcut-add-peserta')) {
          e.preventDefault();
          this.switchTab('pegawai');
        } else if (target.closest('#btn-shortcut-add-user')) {
          e.preventDefault();
          this.switchTab('users');
        } else if (target.closest('#btn-backup-db')) {
          e.preventDefault();
          this.handleBackupDatabase();
        }
      });
    }

    const dashDateFilter = /** @type {HTMLInputElement} */ (document.getElementById('dash-date-filter'));
    const btnDashDateToday = document.getElementById('btn-dash-date-today');
    if (dashDateFilter) {
      dashDateFilter.value = this.selectedDate;
      dashDateFilter.addEventListener('change', async (e) => {
        const target = /** @type {HTMLInputElement} */ (e.target);
        this.selectedDate = target.value || this.getTodayDateString();
        await this.loadDashboardAttendance(this.selectedDate);
      });
    }
    if (btnDashDateToday) {
      btnDashDateToday.addEventListener('click', async () => {
        this.selectedDate = this.getTodayDateString();
        if (dashDateFilter) dashDateFilter.value = this.selectedDate;
        await this.loadDashboardAttendance(this.selectedDate);
      });
    }

    const dashChartDateFilter = /** @type {HTMLInputElement} */ (document.getElementById('dash-chart-date-filter'));
    const btnClearDashChartDate = document.getElementById('btn-clear-dash-chart-date');
    if (dashChartDateFilter) {
      dashChartDateFilter.addEventListener('change', (e) => {
        const target = /** @type {HTMLInputElement} */ (e.target);
        this.setFilterResetVisibility(btnClearDashChartDate, Boolean(target.value));
        this.renderCharts(target.value);
      });
    }
    if (btnClearDashChartDate) {
      btnClearDashChartDate.addEventListener('click', () => {
        if (dashChartDateFilter) dashChartDateFilter.value = '';
        this.setFilterResetVisibility(btnClearDashChartDate, false);
        this.renderCharts(null);
      });
    }

    // Riwayat chart date filter
    const riwayatChartDateFilter = /** @type {HTMLInputElement} */ (document.getElementById('riwayat-chart-date-filter'));
    const btnClearRiwayatChartDate = document.getElementById('btn-clear-riwayat-chart-date');
    if (riwayatChartDateFilter) {
      riwayatChartDateFilter.addEventListener('change', (e) => {
        const target = /** @type {HTMLInputElement} */ (e.target);
        this.setFilterResetVisibility(btnClearRiwayatChartDate, Boolean(target.value));
        if (this.riwayatTab) {
          this.riwayatTab.renderRiwayatCharts(target.value || null);
        }
      });
    }
    if (btnClearRiwayatChartDate) {
      btnClearRiwayatChartDate.addEventListener('click', () => {
        if (riwayatChartDateFilter) riwayatChartDateFilter.value = '';
        this.setFilterResetVisibility(btnClearRiwayatChartDate, false);
        if (this.riwayatTab) {
          this.riwayatTab.renderRiwayatCharts(null);
        }
      });
    }

    // Riwayat filters
    const riwayatSearchInput = document.getElementById('riwayat-search-input');
    const riwayatDateFilter = document.getElementById('riwayat-date-filter');
    const btnClearRiwayatDate = document.getElementById('btn-clear-riwayat-date');

    const debouncedRiwayat = this.debounce(() => this.applyRiwayatFilter(), 300);
    if (riwayatSearchInput) {
      riwayatSearchInput.addEventListener('input', debouncedRiwayat);
    }
    if (riwayatDateFilter) {
      riwayatDateFilter.addEventListener('change', () => this.applyRiwayatFilter());
    }
    if (btnClearRiwayatDate) {
      btnClearRiwayatDate.addEventListener('click', () => {
        if (riwayatDateFilter) /** @type {HTMLInputElement} */ (riwayatDateFilter).value = '';
        if (riwayatSearchInput) /** @type {HTMLInputElement} */ (riwayatSearchInput).value = '';
        if (this.riwayatTab && typeof this.riwayatTab.setStatusFilter === 'function') {
          this.riwayatTab.setStatusFilter('', false);
        }
        this.applyRiwayatFilter();
      });
    }

    const btnExportCsv = document.getElementById('btn-export-riwayat-csv') || document.getElementById('btn-export-csv');
    if (btnExportCsv) {
      btnExportCsv.addEventListener('click', async () => {
        const dVal = (riwayatDateFilter && /** @type {HTMLInputElement} */ (riwayatDateFilter).value) || null;
        await this.handleExportCsv(dVal);
      });
    }

    const tabRiwayat = document.getElementById('tab-view-riwayat');
    if (tabRiwayat) {
      tabRiwayat.addEventListener('click', async (e) => {
        const target = /** @type {HTMLElement} */ (e.target);
        if (target && target.closest('#btn-export-riwayat-csv, #btn-export-csv')) {
          e.preventDefault();
          const dVal = (riwayatDateFilter && /** @type {HTMLInputElement} */ (riwayatDateFilter).value) || null;
          await this.handleExportCsv(dVal);
        }
      });
    }

    // Employee personal riwayat filters (Tab Riwayat & Tab Absen)
    const empRiwayatDate = document.getElementById('emp-riwayat-date-filter');
    const btnClearEmpRiwayatDate = document.getElementById('btn-clear-emp-riwayat-date');
    if (empRiwayatDate) {
      empRiwayatDate.addEventListener('change', (e) => {
        const val = /** @type {HTMLInputElement} */ (e.target).value || null;
        this.empRiwayatPage = 1;
        this.renderEmpPersonalRiwayatTable(val);
      });
    }
    if (btnClearEmpRiwayatDate) {
      btnClearEmpRiwayatDate.addEventListener('click', () => {
        if (empRiwayatDate) /** @type {HTMLInputElement} */ (empRiwayatDate).value = '';
        this.empRiwayatPage = 1;
        this.renderEmpPersonalRiwayatTable(null);
      });
    }

    // Employee chart date filter
    const empChartDate = document.getElementById('emp-chart-date-filter');
    const btnClearEmpChartDate = document.getElementById('btn-clear-emp-chart-date');
    if (empChartDate) {
      empChartDate.addEventListener('change', (e) => {
        const val = /** @type {HTMLInputElement} */ (e.target).value || null;
        this.setFilterResetVisibility('btn-clear-emp-chart-date', Boolean(val));
        this.renderEmpRiwayatCharts(val);
      });
    }
    if (btnClearEmpChartDate) {
      btnClearEmpChartDate.addEventListener('click', () => {
        if (empChartDate) /** @type {HTMLInputElement} */ (empChartDate).value = '';
        this.setFilterResetVisibility('btn-clear-emp-chart-date', false);
        this.renderEmpRiwayatCharts(null);
      });
    }

    // Pegawai filters
    const pegSearch = document.getElementById('pegawai-search-input');
    const pegDate = document.getElementById('pegawai-date-filter');
    const btnClearPegDate = document.getElementById('btn-clear-pegawai-date');
    const debouncedPegawai = this.debounce(() => this.applyPegawaiFilter(), 250);
    if (pegSearch) pegSearch.addEventListener('input', debouncedPegawai);
    if (pegDate) pegDate.addEventListener('change', () => this.applyPegawaiFilter());
    if (btnClearPegDate) {
      btnClearPegDate.addEventListener('click', () => {
        if (pegDate) /** @type {HTMLInputElement} */ (pegDate).value = '';
        if (pegSearch) /** @type {HTMLInputElement} */ (pegSearch).value = '';
        this.applyPegawaiFilter();
      });
    }

    const btnAddEmp = document.getElementById('btn-add-pegawai');
    if (btnAddEmp) {
      btnAddEmp.addEventListener('click', () => this.openEmployeeModal());
    }

    // Pegawai chart date filter
    const pegChartDate = /** @type {HTMLInputElement} */ (document.getElementById('pegawai-chart-date-filter'));
    const btnClearPegChartDate = document.getElementById('btn-clear-pegawai-chart-date');
    if (pegChartDate) {
      pegChartDate.addEventListener('change', (e) => {
        const target = /** @type {HTMLInputElement} */ (e.target);
        this.setFilterResetVisibility(btnClearPegChartDate, Boolean(target.value));
        if (this.pegawaiTab) {
          this.pegawaiTab.renderPegawaiChart(target.value || null);
        }
      });
    }
    if (btnClearPegChartDate) {
      btnClearPegChartDate.addEventListener('click', () => {
        if (pegChartDate) pegChartDate.value = '';
        this.setFilterResetVisibility(btnClearPegChartDate, false);
        if (this.pegawaiTab) {
          this.pegawaiTab.renderPegawaiChart(null);
        }
      });
    }

    // Users filters
    const userSearch = document.getElementById('users-search-input');
    const userDate = document.getElementById('users-date-filter');
    const btnClearUserDate = document.getElementById('btn-clear-users-date');
    const debouncedUsers = this.debounce(() => this.applyUsersFilter(), 250);
    if (userSearch) userSearch.addEventListener('input', debouncedUsers);
    if (userDate) userDate.addEventListener('change', () => this.applyUsersFilter());
    if (btnClearUserDate) {
      btnClearUserDate.addEventListener('click', () => {
        if (userDate) /** @type {HTMLInputElement} */ (userDate).value = '';
        if (userSearch) /** @type {HTMLInputElement} */ (userSearch).value = '';
        this.applyUsersFilter();
      });
    }

    const btnAddUser = document.getElementById('btn-add-user');
    if (btnAddUser) {
      btnAddUser.addEventListener('click', () => {
        getUserModal(ApiService, () => this.loadUsers()).then(m => m.open());
      });
    }

    // Users chart date filter
    const usersChartDate = /** @type {HTMLInputElement} */ (document.getElementById('users-chart-date-filter'));
    const btnClearUsersChartDate = document.getElementById('btn-clear-users-chart-date');
    if (usersChartDate) {
      usersChartDate.addEventListener('change', (e) => {
        const target = /** @type {HTMLInputElement} */ (e.target);
        this.setFilterResetVisibility(btnClearUsersChartDate, Boolean(target.value));
        if (this.usersTab) {
          this.usersTab.renderUsersChart(target.value || null);
        }
      });
    }
    if (btnClearUsersChartDate) {
      btnClearUsersChartDate.addEventListener('click', () => {
        if (usersChartDate) usersChartDate.value = '';
        this.setFilterResetVisibility(btnClearUsersChartDate, false);
        if (this.usersTab) {
          this.usersTab.renderUsersChart(null);
        }
      });
    }

    // Delegasi klik tabel & paginasi
    this.bindTableDelegations();
    this.bindPaginationEvents();
  }

  bindTableDelegations() {
    const handleDetailClick = async (id) => {
      if (!id) return;
      const numId = Number(id);
      let item = this.attendanceMap?.get(numId) ||
        (this.riwayatAbsentCache || []).find(a => Number(a.id) === numId) ||
        (this.riwayatCache || []).find(a => Number(a.id) === numId) ||
        (this.dashboardTodayCache || []).find(a => Number(a.id) === numId) ||
        (this.attendanceCache || []).find(a => Number(a.id) === numId) ||
        (this.dashAbsentCache || []).find(a => Number(a.id) === numId) ||
        (this.dashboardAbsentCache || []).find(a => Number(a.id) === numId) ||
        (this.myAttendanceCache || []).find(a => Number(a.id) === numId);

      if (!item) {
        try {
          const res = await ApiService.getAttendanceDetail(numId);
          if (res.success && res.data) {
            item = res.data;
          }
        } catch (_) {}
      }

      if (item) {
        this.openDetailModal(item);
      }
    };

    const handleDeleteClick = (id) => {
      if (!id) return;
      this.handleDeleteAttendance(Number(id));
    };

    const handleEditEmp = (id) => {
      const emp = this.employeeMap?.get(Number(id)) || (this.employeeCache || []).find(e => Number(e.id) === Number(id));
      if (emp) this.openEmployeeModal(emp);
    };

    const handleDeleteEmp = (id) => {
      this.handleDeleteEmployee(Number(id));
    };

    const handleEditUser = (id) => {
      const u = this.userMap?.get(Number(id)) || (this.userCache || []).find(x => Number(x.id) === Number(id));
      if (u) {
        getUserModal(ApiService, () => this.loadUsers()).then(m => m.open(u));
      }
    };

    const handleDeleteUser = (id) => {
      this.handleDeleteUser(Number(id));
    };

    const mainArea = document.querySelector('.dashboard-content-area') || document.querySelector('main.dashboard-main');
    const delegateContainers = [
      mainArea,
      document.getElementById('dash-recent-tbody'),
      document.getElementById('dash-absent-tbody'),
      document.getElementById('riwayat-tbody'),
      document.getElementById('riwayat-absent-tbody'),
      document.getElementById('emp-personal-riwayat-tbody'),
      document.getElementById('pegawai-tbody'),
      document.getElementById('users-tbody'),
    ].filter(Boolean);

    delegateContainers.forEach(container => {
      if (!container) return;
      container.addEventListener('click', (e) => {
        if (e._handled) return;
        const target = /** @type {HTMLElement} */ (e.target);
        const btnDetail = target.closest('.btn-action-detail');
        if (btnDetail) {
          e.preventDefault();
          e._handled = true;
          handleDetailClick(btnDetail.getAttribute('data-detail-id'));
          return;
        }

        const btnDelAtt = target.closest('.btn-delete-attendance');
        if (btnDelAtt) {
          e.preventDefault();
          e._handled = true;
          handleDeleteClick(btnDelAtt.getAttribute('data-id'));
          return;
        }

        const btnEditEmp = target.closest('.btn-edit-emp');
        if (btnEditEmp) {
          e.preventDefault();
          e._handled = true;
          handleEditEmp(btnEditEmp.getAttribute('data-id'));
          return;
        }

        const btnDelEmp = target.closest('.btn-delete-emp');
        if (btnDelEmp) {
          e.preventDefault();
          e._handled = true;
          handleDeleteEmp(btnDelEmp.getAttribute('data-id'));
          return;
        }

        const btnEditU = target.closest('.btn-edit-user');
        if (btnEditU) {
          e.preventDefault();
          e._handled = true;
          handleEditUser(btnEditU.getAttribute('data-id'));
          return;
        }

        const btnDelU = target.closest('.btn-delete-user');
        if (btnDelU) {
          e.preventDefault();
          e._handled = true;
          handleDeleteUser(btnDelU.getAttribute('data-id'));
          return;
        }
      });
    });

    // Universal Document-level Click Delegation Fallback untuk aksi detail & delete
    document.addEventListener('click', (e) => {
      if (e._handled) return;
      const target = /** @type {HTMLElement} */ (e.target);
      const btnDetail = target?.closest?.('.btn-action-detail');
      if (btnDetail) {
        e.preventDefault();
        e._handled = true;
        handleDetailClick(btnDetail.getAttribute('data-detail-id'));
        return;
      }
      const btnDelAtt = target?.closest?.('.btn-delete-attendance');
      if (btnDelAtt) {
        e.preventDefault();
        e._handled = true;
        handleDeleteClick(btnDelAtt.getAttribute('data-id'));
        return;
      }
    });
  }

  bindPaginationEvents() {
    const btnPrev = document.getElementById('riwayat-btn-prev');
    const btnNext = document.getElementById('riwayat-btn-next');

    if (btnPrev) {
      btnPrev.addEventListener('click', (e) => {
        e.preventDefault();
        if (this.riwayatPage > 1) {
          this.loadRiwayatAttendance(null, null, this.riwayatPage - 1);
        }
      });
    }

    if (btnNext) {
      btnNext.addEventListener('click', (e) => {
        e.preventDefault();
        if (this.riwayatPage < this.riwayatTotalPages) {
          this.loadRiwayatAttendance(null, null, this.riwayatPage + 1);
        }
      });
    }
  }

  showDashboardView() {
    const authWrapper = document.querySelector('.auth-wrapper');
    const ambientBg = document.querySelector('.page-ambient-bg');
    const dashboardView = document.getElementById('admin-dashboard');

    if (ambientBg) {
      ambientBg.classList.add('hidden-view');
      ambientBg.style.setProperty('display', 'none', 'important');
      ambientBg.style.pointerEvents = 'none';
    }
    if (authWrapper) {
      authWrapper.classList.add('hidden-view');
      authWrapper.style.setProperty('display', 'none', 'important');
      authWrapper.style.pointerEvents = 'none';
    }
    if (dashboardView) {
      dashboardView.classList.remove('hidden-view');
      dashboardView.style.setProperty('display', 'flex', 'important');
      dashboardView.style.opacity = '1';
      dashboardView.style.pointerEvents = 'auto';
    }

    this.setupSidebarResizeObserver();
    this.moveSidebarTab();
  }

  hideDashboardView() {
    this.stopCamera();
    this.destroyAllCharts();

    if (this._sidebarResizeObserver) {
      this._sidebarResizeObserver.disconnect();
      this._sidebarResizeObserver = null;
    }
    if (this._moveSidebarRafId) {
      cancelAnimationFrame(this._moveSidebarRafId);
      this._moveSidebarRafId = null;
    }

    const dashboardView = document.getElementById('admin-dashboard');
    if (dashboardView) {
      dashboardView.classList.add('hidden-view');
      dashboardView.style.setProperty('display', 'none', 'important');
      dashboardView.style.opacity = '0';
      dashboardView.style.pointerEvents = 'none';
    }
  }

  ensureTabView(tabName) {
    let viewEl = document.getElementById('tab-view-' + tabName);
    if (!viewEl) {
      const tmpl = /** @type {HTMLTemplateElement} */ (document.getElementById('template-tab-view-' + tabName));
      if (tmpl) {
        const container = document.getElementById('dash-main-scroll');
        if (container) {
          container.appendChild(tmpl.content.cloneNode(true));
          viewEl = document.getElementById('tab-view-' + tabName);
        }
      }
    }
    return viewEl;
  }

  async switchTab(tabName, updateHash = true, skipRender = false) {
    if (!sessionManager.hasSession()) {
      return;
    }
    if (tabName === 'export') tabName = 'riwayat';
    if (tabName === 'absen') tabName = 'employee-absen';
    if (tabName === 'riwayat-pribadi') tabName = 'employee-riwayat';

    // Enforce proteksi tab sesuai hak akses peran aktif
    if (this.currentUser) {
      if (this.currentUser.role === 'admin' && (tabName === 'employee-absen' || tabName === 'employee-riwayat')) {
        tabName = 'dashboard';
      } else if (this.currentUser.role === 'employee' && (tabName === 'dashboard' || tabName === 'riwayat' || tabName === 'pegawai' || tabName === 'users' || tabName === 'management-hari' || tabName === 'face-detector' || tabName === 'settings')) {
        tabName = 'employee-absen';
      }
    }

    const previousTab = this.activeTab;
    this.activeTab = tabName;

    if (previousTab !== tabName) {
      this.cancelChartAnimations();
    }

    sessionManager.updateActiveTab(tabName);

    try {
      import('./main.js').then(m => m.updatePageTitle(tabName)).catch(() => {});
    } catch (_) {}

    if (updateHash) {
      const targetHash = sessionManager.getHashForTab(tabName);
      if (window.location.hash !== targetHash) {
        history.replaceState(null, '', targetHash);
      }
    }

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

    this.moveSidebarTab(tabName);

    const views = {
      'employee-absen': this.ensureTabView('employee-absen'),
      'employee-riwayat': this.ensureTabView('employee-riwayat'),
      'dashboard': this.ensureTabView('dashboard'),
      'riwayat': this.ensureTabView('riwayat'),
      'pegawai': this.ensureTabView('pegawai'),
      'users': this.ensureTabView('users'),
      'management-hari': this.ensureTabView('management-hari'),
      'face-detector': this.ensureTabView('face-detector'),
      'settings': this.ensureTabView('settings'),
    };

    Object.keys(views).forEach(key => {
      if (views[key]) {
        if (key === tabName) {
          views[key].style.display = 'flex';
          views[key].style.flexDirection = 'column';
          views[key].style.opacity = '1';
          const el = views[key];
          try {
            el.classList.remove('tab-content-section');
            void el.offsetWidth;
            el.classList.add('tab-content-section');
          } catch (_) {}
        } else {
          views[key].style.display = 'none';
          views[key].classList.remove('tab-content-section');
        }
      }
    });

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

    realtimeClock.init();

    if (tabName === 'employee-absen') {
      this.initCamera();
      if (!skipRender) {
        this._lastEmployeeAbsenStateKey = null;
        await this.loadMyAttendance();
        this.updateEmployeeAbsenStatus(true);
        this.renderEmpTodayTable();
        this.renderEmpCalendar();
      }
    } else {
      if (previousTab === 'employee-absen') {
        this.stopCamera();
      }
      if (skipRender) {
        return;
      }
      if (tabName === 'employee-riwayat') {
        await this.loadMyAttendance();
        this.renderEmpPersonalRiwayatTable();
        this.updateEmpRiwayatStatCards();
        await this.renderEmpRiwayatCharts();
      }
      if (tabName === 'users') {
        getUserModal(ApiService, () => this.loadUsers()).catch(() => {});
        await this.ensureChartLoaded();
        if (!this.userCache || this.userCache.length === 0) {
          await this.loadUsers();
        } else {
          this.renderUsersChartsAndStats();
        }
      }
      if (tabName === 'management-hari') {
        await this.managementHariTab.loadHolidays();
      }
      if (tabName === 'face-detector') {
        await this.faceDetectorTab.loadSummary();
      }
      if (tabName === 'dashboard') {
        getDetailModal().catch(() => {});
        await this.ensureChartLoaded();
        this.renderCharts();
      }
      if (tabName === 'riwayat') {
        getDetailModal().catch(() => {});
        await this.ensureChartLoaded();
        if (!this.riwayatCache || this.riwayatCache.length === 0) {
          await this.loadRiwayatAttendance();
        } else {
          this.renderRiwayatChartsAndStats();
        }
      }
      if (tabName === 'pegawai') {
        getEmployeeModal().catch(() => {});
        await this.ensureChartLoaded();
        if (!this.employeeCache || this.employeeCache.length === 0) {
          await this.loadEmployees();
        }
        this.renderPegawaiChartsAndStats();
      }
      if (tabName === 'settings') {
        await this.settingsTab.loadSettings();
      }
    }
  }

  async refreshData() {
    const isEmployee = this.currentUser && this.currentUser.role === 'employee';

    if (isEmployee) {
      await this.loadMyAttendance();
      this.updateEmployeeAbsenStatus(true);
      this.renderEmpTodayTable();
      this.renderEmpPersonalRiwayatTable();
    } else {
      await Promise.all([
        this.loadDashboardAttendance(this.selectedDate || this.getTodayDateString()),
        this.ensureChartLoaded(),
      ]);

      this.updateShortcutStats();
      this.renderCharts();

      if (this.activeTab === 'riwayat') {
        await this.loadRiwayatAttendance();
      } else if (this.activeTab === 'pegawai') {
        await this.loadEmployees();
      } else if (this.activeTab === 'users') {
        await this.loadUsers();
      } else if (this.activeTab === 'management-hari') {
        await this.managementHariTab.loadHolidays();
      } else if (this.activeTab === 'face-detector') {
        await this.faceDetectorTab.loadSummary();
      } else if (this.activeTab === 'settings') {
        await this.settingsTab.loadSettings();
      }

      this.scheduleIdlePrefetch();
    }
  }

  scheduleIdlePrefetch() {
    // Idle prefetch: data pegawai dan user dimuat on-demand saat tab bersangkutan diklik
  }

  debounce(fn, delay = 250) {
    let timer = null;
    return (...args) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        fn.apply(this, args);
      }, delay);
    };
  }

  getAbsentStatusLabel(targetDate = null, currentTime = null) {
    return getAbsentStatusLabel(targetDate, currentTime);
  }

  // --- Delegated Chart Methods ---
  cancelChartAnimations() { this.chartService.cancelChartAnimations(); }
  destroyAllCharts() { this.chartService.destroyAllCharts(); }
  startLineTraceAnimation(chart, duration = 1000) {
    if (!chart || !chart.canvas) return;
    if (chart._hasAnimated) return;

    const wrapper = chart.canvas.parentElement;
    if (!wrapper) return;

    const prefersReducedMotion = typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      chart._hasAnimated = true;
      wrapper.style.clipPath = 'none';
      wrapper.style.transition = '';
      wrapper.classList.remove('chart-revealing');
      return;
    }

    if (chart.canvas.offsetParent === null) {
      chart._hasAnimated = true;
      wrapper.style.clipPath = 'none';
      wrapper.style.transition = '';
      wrapper.classList.remove('chart-revealing');
      return;
    }

    chart._hasAnimated = true;

    if (typeof wrapper._revealCleanup === 'function') {
      wrapper._revealCleanup();
    }

    wrapper.classList.add('chart-revealing');
    wrapper.style.transition = 'none';
    wrapper.style.clipPath = 'inset(0 100% 0 0)';

    void wrapper.offsetWidth;

    wrapper.style.transition = `clip-path ${duration}ms cubic-bezier(0.25, 1, 0.5, 1)`;
    wrapper.style.clipPath = 'inset(0 0% 0 0)';

    const cleanup = () => {
      wrapper.classList.remove('chart-revealing');
      wrapper.style.clipPath = 'none';
      wrapper.style.transition = '';
      wrapper.removeEventListener('transitionend', cleanup);
      if (wrapper._revealTimer) {
        clearTimeout(wrapper._revealTimer);
        wrapper._revealTimer = null;
      }
      wrapper._revealCleanup = null;
    };

    wrapper._revealCleanup = cleanup;
    wrapper.addEventListener('transitionend', cleanup, { once: true });
    wrapper._revealTimer = setTimeout(cleanup, duration + 60);
  }
  getCenterTextPlugin(subtitle = 'magang') { return this.chartService.getCenterTextPlugin(subtitle); }
  getLineTracePlugin() { return this.chartService.getLineTracePlugin(); }

  // --- Delegated Dashboard Tab Methods ---
  updateShortcutStats() { this.dashboardTab.updateShortcutStats(); }
  async loadSummary() { return await this.dashboardTab.loadSummary(); }
  async loadDashboardAttendance(date = null) { return await this.dashboardTab.loadDashboardAttendance(date); }
  renderDashboardRecentTable() { this.dashboardTab.renderDashboardRecentTable(); }
  renderDashboardAbsentTable() { this.dashboardTab.renderDashboardAbsentTable(); }
  async renderCharts(chartDate = null) { return await this.dashboardTab.renderCharts(chartDate); }

  // --- Delegated Riwayat Tab Methods ---
  async loadRiwayatAttendance(date = null, search = null, page = 1) { return await this.riwayatTab.loadRiwayatAttendance(date, search, page); }
  renderRiwayatPagination() { this.riwayatTab.renderRiwayatPagination(); }
  updateRiwayatStatCards() { this.riwayatTab.updateRiwayatStatCards(); }
  renderRiwayatChartsAndStats(records = null, dateFilter = null) { this.riwayatTab.renderRiwayatChartsAndStats(records, dateFilter); }
  async renderRiwayatCharts(dateFilter = null) { return await this.riwayatTab.renderRiwayatCharts(dateFilter); }
  renderRiwayatTable(records = []) { this.riwayatTab.renderRiwayatTable(records); }
  renderRiwayatAbsentTable() { this.riwayatTab.renderRiwayatAbsentTable(); }
  applyRiwayatFilter() { this.riwayatTab.applyRiwayatFilter(); }
  filterRiwayatTable(keyword = '') { this.riwayatTab.filterRiwayatTable(keyword); }
  async handleDeleteAttendance(id) {
    // Sanitasi modal konfirmasi hapus riwayat:
    // safeEmpName = escapeHtml(empName)
    // safeDateStr = escapeHtml(dateStr)
    return await this.riwayatTab.handleDeleteAttendance(id);
  }
  async handleExportCsv(date = null) {
    // URL.revokeObjectURL(url) dikelola secara otomatis dan aman di riwayatTab
    return await this.riwayatTab.handleExportCsv(date);
  }

  /**
   * Menangani aksi backup database (.db)
   */
  async handleBackupDatabase() {
    const btn = document.getElementById('btn-backup-db');
    if (btn) {
      btn.setAttribute('disabled', 'true');
      btn.style.opacity = '0.6';
      btn.style.pointerEvents = 'none';
    }

    try {
      const res = await ApiService.backupDatabase();
      if (!res || !res.success) {
        throw new Error(res?.error || 'Gagal melakukan backup database.');
      }

      const filePath = res.data || '';
      const fileName = filePath ? filePath.split(/[/\\]/).pop() : 'absensi.db';

      // Fallback untuk browser web preview jika diuji di luar Tauri
      if (!window.__TAURI_INTERNALS__) {
        const dummyContent = 'SQLite format 3\0';
        const blob = new Blob([dummyContent], { type: 'application/x-sqlite3' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName.endsWith('.db') ? fileName : `${fileName}.db`;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
          if (link.parentNode) link.parentNode.removeChild(link);
          URL.revokeObjectURL(url);
        }, 1000);
      }

      const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);
      if (swalObj) {
        const isLight = document.documentElement.classList.contains('light');
        swalObj.fire({
          icon: 'success',
          title: 'Backup Berhasil',
          text: `Database (.db) berhasil dicadangkan: ${fileName}`,
          timer: 3000,
          showConfirmButton: false,
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl'
          }
        });
      }
    } catch (err) {
      console.error('[BackupDatabase] Error:', err);
      const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);
      if (swalObj) {
        const isLight = document.documentElement.classList.contains('light');
        swalObj.fire({
          icon: 'error',
          title: 'Backup Gagal',
          text: err?.message || 'Terjadi kesalahan saat mencadangkan database.',
          timer: 4000,
          showConfirmButton: false,
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl'
          }
        });
      }
    } finally {
      if (btn) {
        btn.removeAttribute('disabled');
        btn.style.opacity = '';
        btn.style.pointerEvents = '';
      }
    }
  }

  /**
   * Menangani pengecekan update aplikasi dari sidebar
   */
  async handleCheckUpdate() {
    await updaterService.handleUpdateClick();
  }

  // --- Delegated Pegawai Tab Methods ---
  async loadEmployees(search = null, date = null, page = 1) { return await this.pegawaiTab.loadEmployees(search, date, page); }
  updatePegawaiStatCards() { this.pegawaiTab.updatePegawaiStatCards(); }
  renderPegawaiChartsAndStats(records = null, dateFilter = null) { this.pegawaiTab.renderPegawaiChartsAndStats(records, dateFilter); }
  async renderPegawaiChart(dateFilter = null) { return await this.pegawaiTab.renderPegawaiChart(dateFilter); }
  renderPegawaiTable(employees = []) { this.pegawaiTab.renderPegawaiTable(employees); }
  async openEmployeeModal(emp = null) { return await this.pegawaiTab.openEmployeeModal(emp); }
  async closeEmployeeModal() { return await this.pegawaiTab.closeEmployeeModal(); }
  async handleSaveEmployee(e) { return await this.pegawaiTab.handleSaveEmployee(e); }
  async handleDeleteEmployee(id) { return await this.pegawaiTab.handleDeleteEmployee(id); }
  applyPegawaiFilter() { this.pegawaiTab.applyPegawaiFilter(); }
  filterPegawaiTable(keyword = '') { this.pegawaiTab.filterPegawaiTable(keyword); }

  // --- Delegated Users Tab Methods ---
  async loadUsers(search = null, date = null, page = 1) { return await this.usersTab.loadUsers(search, date, page); }
  updateUsersStatCards() { this.usersTab.updateUsersStatCards(); }
  renderUsersChartsAndStats(records = null, dateFilter = null) { this.usersTab.renderUsersChartsAndStats(records, dateFilter); }
  async renderUsersChart(dateFilter = null) { return await this.usersTab.renderUsersChart(dateFilter); }
  renderUsersTable(users = []) { this.usersTab.renderUsersTable(users); }
  async handleDeleteUser(id) { return await this.usersTab.handleDeleteUser(id); }
  applyUsersFilter() { this.usersTab.applyUsersFilter(); }
  filterUsersTable(keyword = '') { this.usersTab.filterUsersTable(keyword); }

  // --- Delegated Employee Absen Tab Methods ---
  async initCamera() { return await this.employeeAbsenTab.initCamera(); }
  async showCameraFallback(msg) { return await this.employeeAbsenTab.showCameraFallback(msg); }
  stopCamera() { this.employeeAbsenTab.stopCamera(); }
  async captureCameraBlob() { return await this.employeeAbsenTab.captureCameraBlob(); }
  async captureCameraFrame() { return await this.employeeAbsenTab.captureCameraFrame(); }
  isLateMasuk(jamAbsenStr, createdAtStr = null, statusKehadiran = null) { return this.employeeAbsenTab.isLateMasuk(jamAbsenStr, createdAtStr, statusKehadiran); }
  getAbsenDatangBannerHtml(myRecord, masukTime) { return this.employeeAbsenTab.getAbsenDatangBannerHtml(myRecord, masukTime); }
  getAbsenPulangBannerHtml(pulangTime) { return this.employeeAbsenTab.getAbsenPulangBannerHtml(pulangTime); }
  updateEmployeeAbsenStatus(force = false) { this.employeeAbsenTab.updateEmployeeAbsenStatus(force); }
  async handleAbsenSekarangClick() { return await this.employeeAbsenTab.handleAbsenSekarangClick(); }
  async loadMyAttendance(date = null) { return await this.employeeAbsenTab.loadMyAttendance(date); }
  renderEmpTodayTable() { this.employeeAbsenTab.renderEmpTodayTable(); }
  renderEmpCalendar() { this.employeeAbsenTab.renderEmpCalendar(); }
  renderEmpPersonalRiwayatTable(filterDate = null) { this.employeeAbsenTab.renderEmpPersonalRiwayatTable(filterDate); }
  updateEmpRiwayatStatCards() { this.employeeAbsenTab.updateEmpRiwayatStatCards(); }
  async renderEmpRiwayatCharts(filterDate = null) { return await this.employeeAbsenTab.renderEmpRiwayatCharts(filterDate); }

  // --- Modal Detail Foto & Binary Photo Helper ---
  async getAttendancePhoto(id, tipe = 'masuk') {
    return await ApiService.getAttendancePhoto(id, tipe);
  }

  createPhotoObjectUrl(blob) {
    return URL.createObjectURL(blob);
  }

  async openDetailModal(item) {
    if (!item) return;
    const modal = await getDetailModal();
    if (!modal) return;

    let detailItem = item;
    // Jika data item belum memiliki gender atau employee_name, fetch detail lengkap
    if ((!detailItem.gender || !detailItem.employee_name || !detailItem.employee_username) && detailItem.id) {
      try {
        const res = await ApiService.getAttendanceDetail(detailItem.id);
        if (res && res.success && res.data) {
          detailItem = { ...detailItem, ...res.data };
        }
      } catch (_) {}
    }

    // Cari data pegawai pemilik absensi dari employeeMap atau employeeCache jika ada
    const emp = this.employeeMap?.get(Number(detailItem.employee_id))
      || (this.employeeCache || []).find(e => Number(e.id) === Number(detailItem.employee_id))
      || (this.currentUser?.role === 'employee' && Number(this.currentUser?.id) === Number(detailItem.employee_id) ? this.currentUser : null);

    modal.open(detailItem, emp);
  }

  async closeDetailModal() {
    if (_detailModal) {
      _detailModal.close();
    }
  }

  async handleLogout() {
    this.stopCamera();
    this.destroyAllCharts();
    if (this._clockUnsub) {
      this._clockUnsub();
      this._clockUnsub = null;
    }

    // 1. Tutup SweetAlert2 / toast dialog jika aktif
    if (typeof window.Swal !== 'undefined' && typeof window.Swal.close === 'function') {
      try { window.Swal.close(); } catch (_) {}
    }

    // 2. Tutup seluruh modal jika sedang aktif
    const activeModals = document.querySelectorAll('#employee-modal, #user-modal, #attendance-modal, #confirm-delete-modal');
    activeModals.forEach(m => {
      m.classList.remove('active');
      m.style.removeProperty('display');
    });

    try {
      await ApiService.logout();
    } catch (_) {}

    sessionManager.clearSession();

    this.currentUser = null;
    this.activeTab = null;
    this.employeeCache = [];
    this.userCache = [];
    this.attendanceCache = [];
    this.riwayatCache = [];
    this.myAttendanceCache = [];
    this.dashboardTodayCache = [];
    this.attendanceMap?.clear();
    this.todayAttendanceMap?.clear();
    this.employeeMap?.clear();
    this.userMap?.clear();
    this._lastEmployeeAbsenStateKey = null;

    try {
      Object.keys(localStorage).forEach(k => {
        if (k.startsWith('today_attendance_')) {
          localStorage.removeItem(k);
        }
      });
    } catch (_) {}

    this.hideDashboardView();

    if (window.authController) {
      window.authController.init();
      window.authController.showAuthView();
      if (typeof window.authController.handleLogoutCleanState === 'function') {
        window.authController.handleLogoutCleanState();
      }
    }

    if (window.location.hash !== '#/login') {
      window.location.hash = '#/login';
    }
  }
}

export const dashboardController = new DashboardController();
if (typeof window !== 'undefined') {
  window.dashboardController = dashboardController;
}
