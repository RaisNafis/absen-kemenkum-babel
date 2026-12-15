/**
 * Pegawai Tab Module
 * Mengelola Data Pegawai / Employee (Admin): memuat daftar pegawai,
 * stat cards (total, aktif, nonaktif, pria, wanita), grafik rekap penambahan pegawai,
 * filter tabel, serta modal form tambah/edit dan dialog hapus pegawai.
 */

import { ApiService } from '../api.js';
import { escapeHtml } from '../modules/utils.js';
import { renderPaginationControls } from '../modules/pagination.js';

const shortWeekdayFormatter = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
const shortMonthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'short' });

export class PegawaiTab {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
  }

  /**
   * Memuat data master pegawai dari SQLite (terpaginasi secara backend)
   * @param {string|null} [search]
   * @param {string|null} [date]
   * @param {number} [page]
   */
  async loadEmployees(search = null, date = null, page = 1) {
    this.dashboard.pegawaiPage = page;
    this.dashboard.pegawaiSearchQuery = search;
    this.dashboard.pegawaiDateFilter = date;
    const limit = this.dashboard.pegawaiLimit || 10;

    const res = await ApiService.getEmployeeList(page, limit, search, date);
    if (!res.success || !res.data) return;

    const data = res.data;
    const records = Array.isArray(data) ? data : (data.records || []);
    const totalRecords = typeof data.total_records === 'number' ? data.total_records : records.length;
    const totalPages = typeof data.total_pages === 'number' ? data.total_pages : (Math.ceil(totalRecords / limit) || 1);

    this.dashboard.employeeCache = records;
    this.dashboard.employeeTotalRecords = totalRecords;
    this.dashboard.employeeTotalPages = totalPages;

    if (data.stats) {
      this.dashboard.employeeStats = data.stats;
      this.dashboard.adminTotalEmployee = data.stats.total;
    }
    if (data.addition_log && Array.isArray(data.addition_log)) {
      this.dashboard.employeeAdditionLog = data.addition_log;
    } else if (res.addition_log && Array.isArray(res.addition_log)) {
      this.dashboard.employeeAdditionLog = res.addition_log;
    }

    this.dashboard.rebuildEmployeeMap();
    this.renderPegawaiTable(records);
    this.dashboard.updateShortcutStats();
    this.renderPegawaiChartsAndStats(records, date);
  }

  /**
   * Perbarui kartu statistik pada Tab Data Pegawai (dari stats backend atau cache)
   */
  updatePegawaiStatCards() {
    let totalPegawai = 0;
    let aktifCount = 0;
    let nonaktifCount = 0;
    let priaCount = 0;
    let wanitaCount = 0;

    if (this.dashboard.employeeStats) {
      const s = this.dashboard.employeeStats;
      totalPegawai = s.total || 0;
      aktifCount = s.aktif || 0;
      nonaktifCount = s.nonaktif || 0;
      priaCount = s.pria || 0;
      wanitaCount = s.wanita || 0;
    } else {
      const allEmployees = Array.isArray(this.dashboard.employeeCache) ? this.dashboard.employeeCache : [];
      totalPegawai = this.dashboard.employeeTotalRecords ?? allEmployees.length;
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
    }

    const elTotal = document.getElementById('pegawai-stat-total');
    const elAktif = document.getElementById('pegawai-stat-aktif');
    const elNonaktif = document.getElementById('pegawai-stat-nonaktif');
    const elPria = document.getElementById('pegawai-stat-pria');
    const elWanita = document.getElementById('pegawai-stat-wanita');

    if (elTotal) elTotal.textContent = String(totalPegawai);
    if (elAktif) elAktif.textContent = String(aktifCount);
    if (elNonaktif) elNonaktif.textContent = String(nonaktifCount);
    if (elPria) elPria.textContent = String(priaCount);
    if (elWanita) elWanita.textContent = String(wanitaCount);
  }

  /**
   * Render gabungan stat cards dan grafik penambahan pegawai
   * @param {Array<any>} [records]
   * @param {string} [dateFilter]
   */
  renderPegawaiChartsAndStats(records = null, dateFilter = null) {
    this.updatePegawaiStatCards();
    this.renderPegawaiChart(dateFilter);
  }

  /**
   * Render Line Chart Rekap Penambahan Pegawai di Tab Data Employee
   * @param {string} [dateFilter]
   */
  async renderPegawaiChart(dateFilter = null) {
    if (typeof window.Chart === 'undefined') {
      const ok = await this.dashboard.ensureChartLoaded();
      if (!ok || typeof window.Chart === 'undefined') return;
    }

    const pegawaiTab = document.getElementById('tab-view-pegawai');
    if (pegawaiTab && pegawaiTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('pegawai-chart-tren-line');
    if (!lineCanvas) return;

    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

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

      const dayName = shortWeekdayFormatter.format(d);
      const dayNum = d.getDate();
      const monthShort = shortMonthFormatter.format(d);
      dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
    }

    const additionLog = this.dashboard.getEmployeeAdditionLog();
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

    const chartType = this.dashboard.chartService ? this.dashboard.chartService.getChartType('pegawai') : 'line';
    const isBarChart = chartType === 'bar';
    const isSwitching = this.dashboard.chartService ? this.dashboard.chartService.isSwitching('pegawai') : false;

    if (this.dashboard.pegawaiLineChartInstance && this.dashboard.pegawaiLineChartInstance.config?.type !== chartType) {
      try { this.dashboard.pegawaiLineChartInstance.destroy(); } catch (_) {}
      this.dashboard.pegawaiLineChartInstance = null;
    }

    const barPrimaryColor = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.9)';

    if (this.dashboard.pegawaiLineChartInstance) {
      this.dashboard.pegawaiLineChartInstance.data.labels = dateLabels;
      this.dashboard.pegawaiLineChartInstance.data.datasets[0].data = penambahanPerDay;
      this.dashboard.pegawaiLineChartInstance.data.datasets[0].backgroundColor = isBarChart ? barPrimaryColor : gradWhite;
      if (!isBarChart) {
        this.dashboard.pegawaiLineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
        this.dashboard.pegawaiLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      }
      this.dashboard.pegawaiLineChartInstance.update('none');
      if (!isBarChart && !this.dashboard.pegawaiLineChartInstance._hasAnimated) {
        if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.pegawaiLineChartInstance, 1000);
      }
      }
    } else {
      const dataset = isBarChart
        ? {
            label: 'Pegawai Ditambahkan',
            data: penambahanPerDay,
            backgroundColor: barPrimaryColor,
            borderRadius: 6,
            borderSkipped: false,
            barPercentage: 0.52,
            categoryPercentage: 0.7
          }
        : {
            label: 'Pegawai Ditambahkan',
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

      this.dashboard.pegawaiLineChartInstance = new window.Chart(lineCanvas, {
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
        this.dashboard.startLineTraceAnimation(this.dashboard.pegawaiLineChartInstance, 1000);
      }
    }
  }

  /**
   * Render daftar baris tabel data pegawai
   * @param {Array<any>} [employees]
   */
  renderPegawaiTable(employees = []) {
    const list = Array.isArray(employees) ? employees : [];
    const tbody = document.getElementById('pegawai-tbody');
    if (!tbody) return;

    const totalRecords = this.dashboard.employeeTotalRecords ?? list.length;
    const limit = this.dashboard.pegawaiLimit || 10;
    const totalPages = this.dashboard.employeeTotalPages ?? (Math.ceil(totalRecords / limit) || 1);
    const currentPage = Math.max(1, Math.min(this.dashboard.pegawaiPage || 1, totalPages));
    this.dashboard.pegawaiPage = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Belum ada data pegawai di database.
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'pegawai-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'pegawai',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.dashboard.pegawaiLimit = newLimit;
          this.dashboard.pegawaiPage = 1;
          this.loadEmployees(this.dashboard.pegawaiSearchQuery, this.dashboard.pegawaiDateFilter, 1);
        }
      });
      return;
    }

    const offset = (currentPage - 1) * limit;

    tbody.innerHTML = list.map((emp, idx) => `
      <tr>
        <td style="font-weight: 600; width: 40px;">${offset + idx + 1}</td>
        <td><span style="font-family: monospace; font-weight: 600;">${escapeHtml(emp.username)}</span></td>
        <td><span style="color: var(--text-title); font-weight: 400;">${escapeHtml(emp.name)}</span></td>
        <td>${emp.gender === 'P' ? 'Perempuan' : 'Laki-laki'}</td>
        <td class="td-tabular">${escapeHtml(emp.birth_of_date || '-')}</td>
        <td class="td-tabular">${escapeHtml(emp.phone || '-')}</td>
        <td>${emp.status === 'active' ? 'Aktif' : 'Nonaktif'}</td>
        <td class="col-action" style="width: 80px; white-space: nowrap; text-align: center;">
          <div class="action-wrap flex items-center justify-center gap-2">
            <button class="btn-action-icon btn-action-edit btn-edit-emp" data-id="${emp.id}" type="button" title="Edit Data Pegawai" aria-label="Edit">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-edit"/></svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-emp" data-id="${emp.id}" type="button" title="Hapus Pegawai" aria-label="Hapus">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-trash"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    renderPaginationControls({
      container: 'pegawai-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'pegawai',
      onPageChange: (newPage) => {
        this.loadEmployees(this.dashboard.pegawaiSearchQuery, this.dashboard.pegawaiDateFilter, newPage);
      },
      onPageSizeChange: (newLimit) => {
        this.dashboard.pegawaiLimit = newLimit;
        this.dashboard.pegawaiPage = 1;
        this.loadEmployees(this.dashboard.pegawaiSearchQuery, this.dashboard.pegawaiDateFilter, 1);
      }
    });
  }

  /**
   * Buka Modal Form Pegawai (Tambah / Edit) - Lazy Loaded
   * @param {any} [emp]
   */
  async openEmployeeModal(emp = null) {
    const { getEmployeeModal } = await import('../dashboard.js');
    const modal = await getEmployeeModal(ApiService, async () => {
      await this.loadEmployees(this.dashboard.pegawaiSearchQuery, this.dashboard.pegawaiDateFilter, this.dashboard.pegawaiPage);
      await this.dashboard.loadSummary();
    });
    modal.open(emp);
  }

  /**
   * Tutup Modal Form Pegawai
   */
  async closeEmployeeModal() {
    const { getEmployeeModal } = await import('../dashboard.js');
    const modal = await getEmployeeModal();
    if (modal) modal.close();
  }

  /**
   * Simpan Data Pegawai (Create / Update)
   * @param {Event} e
   */
  async handleSaveEmployee(e) {
    const { getEmployeeModal } = await import('../dashboard.js');
    const modal = await getEmployeeModal();
    await modal.handleSave(e, ApiService, this.dashboard.employeeCache, async () => {
      await this.loadEmployees(this.dashboard.pegawaiSearchQuery, this.dashboard.pegawaiDateFilter, this.dashboard.pegawaiPage);
      await this.dashboard.loadSummary();
    });
  }

  /**
   * Hapus Data Pegawai
   * @param {number} id
   */
  async handleDeleteEmployee(id) {
    const numId = Number(id);
    const { getEmployeeModal } = await import('../dashboard.js');
    const modal = await getEmployeeModal();
    await modal.handleDelete(numId, this.dashboard.employeeCache, ApiService, async () => {
      // 1. Bersihkan referensi employee dari map & cache
      this.dashboard.employeeMap?.delete(numId);
      this.dashboard.employeeCache = (this.dashboard.employeeCache || []).filter(e => Number(e.id) !== numId);

      // 2. Bersihkan seluruh catatan absensi pegawai ini dari seluruh cache memori di dashboard
      this.dashboard.attendanceCache = (this.dashboard.attendanceCache || []).filter(a => Number(a.employee_id || a.employeeId) !== numId);
      if (this.dashboard.riwayatCache) {
        this.dashboard.riwayatCache = this.dashboard.riwayatCache.filter(a => Number(a.employee_id || a.employeeId) !== numId);
      }
      if (this.dashboard.riwayatAbsentCache) {
        this.dashboard.riwayatAbsentCache = this.dashboard.riwayatAbsentCache.filter(a => Number(a.employee_id || a.employeeId) !== numId);
      }
      if (this.dashboard.dashboardTodayCache) {
        this.dashboard.dashboardTodayCache = this.dashboard.dashboardTodayCache.filter(a => Number(a.employee_id || a.employeeId) !== numId);
      }
      if (this.dashboard.dashboardAbsentCache) {
        this.dashboard.dashboardAbsentCache = this.dashboard.dashboardAbsentCache.filter(a => Number(a.employee_id || a.employeeId) !== numId);
      }
      if (this.dashboard.myAttendanceCache) {
        this.dashboard.myAttendanceCache = this.dashboard.myAttendanceCache.filter(a => Number(a.employee_id || a.employeeId) !== numId);
      }
      if (this.dashboard.todayAttendanceMap) {
        this.dashboard.todayAttendanceMap.delete(numId);
      }
      this.dashboard.rebuildAttendanceMap?.();

      // 3. Muat ulang tabel pegawai
      await this.loadEmployees(this.dashboard.pegawaiSearchQuery, this.dashboard.pegawaiDateFilter, this.dashboard.pegawaiPage);

      // 4. Muat ulang seluruh data dashboard (ringkasan, tabel hari ini, tabel tidak hadir, grafik)
      if (typeof this.dashboard.loadDashboardAttendance === 'function') {
        await this.dashboard.loadDashboardAttendance();
      } else {
        await this.dashboard.loadSummary();
        this.dashboard.renderDashboardRecentTable?.();
        this.dashboard.renderDashboardAbsentTable?.();
      }

      // 5. Muat ulang seluruh riwayat absensi jika tab riwayat tersedia
      if (this.dashboard.riwayatTab) {
        await this.dashboard.riwayatTab.loadRiwayatAttendance(
          this.dashboard.riwayatFilterDate,
          this.dashboard.riwayatSearchQuery,
          this.dashboard.riwayatPage || 1
        );
      }

      // 6. Muat ulang status jika sedang di tab employee absen
      if (this.dashboard.employeeAbsenTab) {
        this.dashboard.employeeAbsenTab.renderEmpTodayTable?.();
        this.dashboard.employeeAbsenTab.updateEmployeeAbsenStatus?.(true);
      }
    });
  }

  /**
   * Terapkan filter pencarian & filter tanggal pada Tabel Data Employee (Admin)
   */
  applyPegawaiFilter() {
    const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('pegawai-search-input'));
    const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('pegawai-date-filter'));
    const q = (searchInput?.value || '').trim();
    const dateFilter = (dateInput?.value || '').trim();

    this.dashboard.setFilterResetVisibility('btn-clear-pegawai-date', Boolean(dateFilter || q));
    this.loadEmployees(q || null, dateFilter || null, 1);
  }

  /**
   * Filter tabel pegawai berdasarkan keyword
   * @param {string} [keyword]
   */
  filterPegawaiTable(keyword = '') {
    this.applyPegawaiFilter();
  }
}
