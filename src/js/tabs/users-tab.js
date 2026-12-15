/**
 * Users Tab Module
 * Mengelola Data Users / Pengelola Sistem (Admin):
 * memuat daftar user, stat cards, grafik rekap penambahan user, filter tabel,
 * serta modal form tambah/edit dan dialog hapus user.
 */

import { ApiService } from '../api.js';
import { sessionManager } from '../session.js';
import { escapeHtml } from '../modules/utils.js';
import { renderPaginationControls } from '../modules/pagination.js';

const shortWeekdayFormatter = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
const shortMonthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'short' });

export class UsersTab {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
  }

  /**
   * Memuat data master user dari SQLite (terpaginasi secara backend)
   * @param {string|null} [search]
   * @param {string|null} [date]
   * @param {number} [page]
   */
  async loadUsers(search = null, date = null, page = 1) {
    this.dashboard.usersPage = page;
    this.dashboard.usersSearchQuery = search;
    this.dashboard.usersDateFilter = date;
    const limit = this.dashboard.usersLimit || 10;

    const res = await ApiService.getUserList(page, limit, search, date);
    if (!res.success || !res.data) return;

    const data = res.data;
    const records = Array.isArray(data) ? data : (data.records || []);
    const totalRecords = typeof data.total_records === 'number' ? data.total_records : records.length;
    const totalPages = typeof data.total_pages === 'number' ? data.total_pages : (Math.ceil(totalRecords / limit) || 1);

    this.dashboard.userCache = records;
    this.dashboard.userTotalRecords = totalRecords;
    this.dashboard.userTotalPages = totalPages;

    if (data.stats) {
      this.dashboard.userStats = data.stats;
      this.dashboard.adminTotalUsers = data.stats.total;
    }

    this.dashboard.rebuildUserMap();
    if (data.addition_log && Array.isArray(data.addition_log)) {
      this.dashboard.userAdditionLog = data.addition_log;
      try {
        localStorage.setItem('user_addition_log', JSON.stringify(this.dashboard.userAdditionLog));
      } catch (e) {}
    } else if (Array.isArray(res.addition_log)) {
      this.dashboard.userAdditionLog = res.addition_log;
      try {
        localStorage.setItem('user_addition_log', JSON.stringify(this.dashboard.userAdditionLog));
      } catch (e) {}
    }

    if (this.dashboard.currentUser && this.dashboard.currentUser.role === 'admin' && Array.isArray(this.dashboard.userCache)) {
      const matchingUser = this.dashboard.userCache.find(u =>
        (this.dashboard.currentUser.username && u.username?.toLowerCase() === this.dashboard.currentUser.username.toLowerCase()) ||
        (this.dashboard.currentUser.id && Number(u.id) === Number(this.dashboard.currentUser.id))
      );
      if (matchingUser) {
        const updated = {
          ...this.dashboard.currentUser,
          nama: matchingUser.name || matchingUser.nama,
          name: matchingUser.name || matchingUser.nama,
          username: matchingUser.username
        };
        this.dashboard.currentUser = updated;
        this.dashboard.updateSidebarProfile(updated);
        sessionManager.updateSessionUser(updated);
      }
    }

    this.dashboard.updateShortcutStats();
    this.renderUsersTable(records);
    this.renderUsersChartsAndStats(records, date);
  }

  /**
   * Hitung & Update 3 Stat Cards Data Users (dari stats backend atau cache)
   */
  updateUsersStatCards() {
    let totalUsers = 0;
    let aktifCount = 0;
    let baruCount = 0;

    if (this.dashboard.userStats) {
      const s = this.dashboard.userStats;
      totalUsers = s.total || 0;
      aktifCount = s.aktif || 0;
      baruCount = s.baru || 0;
    } else {
      const allUsers = Array.isArray(this.dashboard.userCache) ? this.dashboard.userCache : [];
      totalUsers = this.dashboard.userTotalRecords ?? allUsers.length;
      const todayIso = this.dashboard.getTodayDateString();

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
    }

    const elTotal = document.getElementById('users-stat-total');
    const elAktif = document.getElementById('users-stat-aktif');
    const elBaru = document.getElementById('users-stat-baru');

    if (elTotal) elTotal.textContent = String(totalUsers);
    if (elAktif) elAktif.textContent = String(aktifCount);
    if (elBaru) elBaru.textContent = String(baruCount);
  }

  /**
   * Render gabungan stat cards dan grafik penambahan users
   * @param {Array<any>} [records]
   * @param {string} [dateFilter]
   */
  renderUsersChartsAndStats(records = null, dateFilter = null) {
    this.updateUsersStatCards();
    this.renderUsersChart(dateFilter);
  }

  /**
   * Render Line Chart Rekap Penambahan Users di Tab Data Users
   * @param {string} [dateFilter]
   */
  async renderUsersChart(dateFilter = null) {
    if (typeof window.Chart === 'undefined') {
      const ok = await this.dashboard.ensureChartLoaded();
      if (!ok || typeof window.Chart === 'undefined') return;
    }

    const usersTab = document.getElementById('tab-view-users');
    if (usersTab && usersTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('users-chart-tren-line');
    if (!lineCanvas) return;

    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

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

      const dayName = shortWeekdayFormatter.format(d);
      const dayNum = d.getDate();
      const monthShort = shortMonthFormatter.format(d);
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    const additionLog = this.dashboard.getUserAdditionLog();
    const dateCounts = new Map();

    for (let i = 0; i < additionLog.length; i++) {
      const ts = additionLog[i];
      const key = ts ? ts.slice(0, 10) : '';
      if (!key) continue;
      dateCounts.set(key, (dateCounts.get(key) || 0) + 1);
    }

    const penambahanPerDay = [];
    for (let i = 0; i < dates.length; i++) {
      penambahanPerDay.push(dateCounts.get(dates[i]) || 0);
    }

    const lineCtx = /** @type {HTMLCanvasElement} */ (lineCanvas).getContext('2d');
    if (!lineCtx) return;
    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.0)');

    const chartType = this.dashboard.chartService ? this.dashboard.chartService.getChartType('users') : 'line';
    const isBarChart = chartType === 'bar';
    const isSwitching = this.dashboard.chartService ? this.dashboard.chartService.isSwitching('users') : false;

    if (this.dashboard.usersLineChartInstance && this.dashboard.usersLineChartInstance.config?.type !== chartType) {
      try { this.dashboard.usersLineChartInstance.destroy(); } catch (_) {}
      this.dashboard.usersLineChartInstance = null;
    }

    const barPrimaryColor = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.9)';

    if (this.dashboard.usersLineChartInstance) {
      this.dashboard.usersLineChartInstance.data.labels = dateLabels;
      this.dashboard.usersLineChartInstance.data.datasets[0].data = penambahanPerDay;
      this.dashboard.usersLineChartInstance.data.datasets[0].backgroundColor = isBarChart ? barPrimaryColor : gradWhite;
      if (!isBarChart) {
        this.dashboard.usersLineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
        this.dashboard.usersLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      }
      this.dashboard.usersLineChartInstance.update('none');
      if (!isBarChart && !this.dashboard.usersLineChartInstance._hasAnimated) {
        if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.usersLineChartInstance, 1000);
      }
      }
    } else {
      const dataset = isBarChart
        ? {
            label: 'User Ditambahkan',
            data: penambahanPerDay,
            backgroundColor: barPrimaryColor,
            borderRadius: 6,
            borderSkipped: false,
            barPercentage: 0.52,
            categoryPercentage: 0.7
          }
        : {
            label: 'User Ditambahkan',
            data: penambahanPerDay,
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
          };

      this.dashboard.usersLineChartInstance = new window.Chart(lineCanvas, {
        type: chartType,
        data: {
          labels: dateLabels,
          datasets: [dataset]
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
                color: textColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 14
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
              cornerRadius: 8
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: textColor, font: { family: 'Inter', size: 11 } }
            },
            y: {
              beginAtZero: true,
              grid: { color: gridColor },
              ticks: { color: textColor, font: { family: 'Inter', size: 11 }, precision: 0 }
            }
          }
        }
      });
      if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.usersLineChartInstance, 1000);
      }
    }
  }

  /**
   * Render tabel data users (Admin)
   * @param {Array<any>} [users]
   */
  renderUsersTable(users = []) {
    const list = Array.isArray(users) ? users : [];
    const tbody = document.getElementById('users-tbody');
    if (!tbody) return;

    const totalRecords = this.dashboard.userTotalRecords ?? list.length;
    const limit = this.dashboard.usersLimit || 10;
    const totalPages = this.dashboard.userTotalPages ?? (Math.ceil(totalRecords / limit) || 1);
    const currentPage = Math.max(1, Math.min(this.dashboard.usersPage || 1, totalPages));
    this.dashboard.usersPage = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Belum ada data user di sistem.
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'users-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'user',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.dashboard.usersLimit = newLimit;
          this.dashboard.usersPage = 1;
          this.loadUsers(this.dashboard.usersSearchQuery, this.dashboard.usersDateFilter, 1);
        }
      });
      return;
    }

    const offset = (currentPage - 1) * limit;

    tbody.innerHTML = list.map((user, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${offset + idx + 1}</td>
        <td><span style="font-family: monospace; font-weight: 600;">${escapeHtml(user.username)}</span></td>
        <td><span style="color: var(--text-title); font-weight: 400;">${escapeHtml(user.name)}</span></td>
        <td>${user.status === 'active' ? 'Aktif' : 'Nonaktif'}</td>
        <td class="col-action" style="width: 80px; white-space: nowrap; text-align: center;">
          <div class="action-wrap flex items-center justify-center gap-2">
            <button class="btn-action-icon btn-action-edit btn-edit-user" data-id="${user.id}" type="button" title="Edit Data User" aria-label="Edit">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-edit"/></svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-user" data-id="${user.id}" type="button" title="Hapus User" aria-label="Hapus">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-trash"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    renderPaginationControls({
      container: 'users-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'user',
      onPageChange: (newPage) => {
        this.loadUsers(this.dashboard.usersSearchQuery, this.dashboard.usersDateFilter, newPage);
      },
      onPageSizeChange: (newLimit) => {
        this.dashboard.usersLimit = newLimit;
        this.dashboard.usersPage = 1;
        this.loadUsers(this.dashboard.usersSearchQuery, this.dashboard.usersDateFilter, 1);
      }
    });
  }

  /**
   * Hapus Data User
   * @param {number} id
   */
  async handleDeleteUser(id) {
    const { getUserModal } = await import('../dashboard.js');
    const modal = await getUserModal(ApiService, () => this.loadUsers(this.dashboard.usersSearchQuery, this.dashboard.usersDateFilter, this.dashboard.usersPage));
    await modal.handleDelete(id, this.dashboard.userCache, ApiService, async () => {
      this.dashboard.userMap?.delete(Number(id));
      await this.loadUsers(this.dashboard.usersSearchQuery, this.dashboard.usersDateFilter, this.dashboard.usersPage);
      await this.dashboard.loadSummary();
    });
  }

  /**
   * Terapkan filter pencarian & tanggal pada Data Users
   */
  applyUsersFilter() {
    const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('users-search-input'));
    const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('users-date-filter'));
    const q = (searchInput?.value || '').trim();
    const dateFilter = (dateInput?.value || '').trim();

    this.dashboard.setFilterResetVisibility('btn-clear-users-date', Boolean(dateFilter || q));
    this.loadUsers(q || null, dateFilter || null, 1);
  }

  /**
   * Filter tabel users berdasarkan keyword
   * @param {string} [keyword]
   */
  filterUsersTable(keyword = '') {
    this.applyUsersFilter();
  }
}
