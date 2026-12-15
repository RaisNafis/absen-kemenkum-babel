/**
 * Dashboard Tab Module
 * Mengelola kartu statistik admin, 10 riwayat absensi terkini,
 * dan grafik ringkasan beranda admin (7-day trend line & status composition doughnut).
 */

import { ApiService } from '../api.js';
import { formatTimeToAmPm, escapeHtml, getAbsentStatusLabel } from '../modules/utils.js';
import { renderPaginationControls } from '../modules/pagination.js';

const shortWeekdayFormatter = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
const shortMonthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'short' });

export class DashboardTab {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
  }

  /**
   * Perbarui mini stat indicators pada shortcut button Tambah Peserta & Tambah Users di Dashboard
   */
  updateShortcutStats() {
    const elEmp = document.getElementById('shortcut-total-employee-count');
    if (elEmp) {
      const empCount = typeof this.dashboard.adminTotalEmployee === 'number'
        ? this.dashboard.adminTotalEmployee
        : (Array.isArray(this.dashboard.employeeCache) ? this.dashboard.employeeCache.length : 0);
      elEmp.textContent = `${empCount} Pegawai`;
    }
    const elUser = document.getElementById('shortcut-total-users-count');
    if (elUser) {
      const userCount = typeof this.dashboard.adminTotalUsers === 'number'
        ? this.dashboard.adminTotalUsers
        : (Array.isArray(this.dashboard.userCache) ? this.dashboard.userCache.length : 0);
      elUser.textContent = `${userCount} Users`;
    }
  }

  /**
   * Memuat ringkasan statistik 5 kartu admin (selalu berbasis hari ini)
   */
  async loadSummary() {
    const today = this.dashboard.getTodayDateString();
    const res = await ApiService.getDashboardSummary(today);
    if (!res.success || !res.data) return;

    const data = res.data;
    this.dashboard.summaryData = data;

    const absentLabel = getAbsentStatusLabel(today);
    const elTitleTidakPergi = document.getElementById('stat-title-tidak-pergi');
    if (elTitleTidakPergi) elTitleTidakPergi.textContent = absentLabel;

    const elTidakPergi = document.getElementById('stat-tidak-pergi');
    if (elTidakPergi) elTidakPergi.textContent = String(data.tidak_absen_pergi ?? 0);

    const elTidakPulang = document.getElementById('stat-tidak-pulang');
    if (elTidakPulang) elTidakPulang.textContent = String(data.tidak_absen_pulang ?? 0);

    const elBelumPulang = document.getElementById('stat-belum-pulang');
    if (elBelumPulang) elBelumPulang.textContent = String(data.belum_absen_pulang ?? 0);

    const elTelatMasuk = document.getElementById('stat-telat-masuk');
    if (elTelatMasuk) elTelatMasuk.textContent = String(data.telat_masuk ?? data.telat_absen ?? 0);

    const elTotalHadir = document.getElementById('stat-total-hadir');
    if (elTotalHadir) elTotalHadir.textContent = String(data.total_hadir ?? 0);
  }

  /**
   * Memuat data dashboard admin melalui endpoint screen-shaped
   * @param {string} [date]
   */
  async loadDashboardAttendance(date = null) {
    const targetDate = date || this.dashboard.selectedDate || this.dashboard.getTodayDateString();
    this.dashboard.selectedDate = targetDate;
    this.dashboard.dashRecentPage = 1;

    const res = await ApiService.getAdminDashboard(targetDate);
    if (!res.success || !res.data) return;

    const data = res.data;
    this.dashboard.summaryData = data.summary;
    this.dashboard.adminDashboardTrend = data.trend_7_hari || [];
    this.dashboard.adminDashboardKomposisi = data.komposisi_status || null;
    this.dashboard.adminTotalEmployee = data.total_employee;
    this.dashboard.adminTotalUsers = data.total_users;

    this.dashboard.attendanceCache = data.recent_10 || [];
    this.dashboard.dashboardTodayCache = data.recent_10 || [];
    this.dashboard.dashboardAbsentCache = data.absent_records || [];
    this.dashboard.rebuildAttendanceMap();

    const absentLabel = getAbsentStatusLabel(targetDate);
    const elTitleTidakPergi = document.getElementById('stat-title-tidak-pergi');
    if (elTitleTidakPergi) elTitleTidakPergi.textContent = absentLabel;

    const trendAbsentSum = Array.isArray(data.trend_7_hari)
      ? data.trend_7_hari.reduce((acc, pt) => acc + (pt.tidak_hadir ?? 0), 0)
      : 0;

    let tidakHadirVal = data.summary?.tidak_absen_pergi ?? 0;
    if (tidakHadirVal === 0 && trendAbsentSum > 0) {
      tidakHadirVal = trendAbsentSum;
    }

    const elTidakPergi = document.getElementById('stat-tidak-pergi');
    if (elTidakPergi) elTidakPergi.textContent = String(tidakHadirVal);

    const elTidakPulang = document.getElementById('stat-tidak-pulang');
    if (elTidakPulang) elTidakPulang.textContent = String(data.summary?.tidak_absen_pulang ?? 0);

    const elBelumPulangDash = document.getElementById('stat-belum-pulang');
    if (elBelumPulangDash) elBelumPulangDash.textContent = String(data.summary?.belum_absen_pulang ?? 0);

    const elTelatMasuk = document.getElementById('stat-telat-masuk');
    if (elTelatMasuk) elTelatMasuk.textContent = String(data.summary?.telat_masuk ?? data.summary?.telat_absen ?? 0);

    const elTotalHadir = document.getElementById('stat-total-hadir');
    if (elTotalHadir) elTotalHadir.textContent = String(data.summary?.total_hadir ?? 0);

    this.renderDashboardRecentTable();
    this.renderDashboardAbsentTable();
    this.renderCharts(targetDate);
  }

  /**
   * Render tabel riwayat absensi pada beranda dashboard dengan paginasi
   */
  renderDashboardRecentTable() {
    const tbody = document.getElementById('dash-recent-tbody');
    if (!tbody) return;

    const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('dash-date-filter'));
    if (dateInput && this.dashboard.selectedDate) {
      dateInput.value = this.dashboard.selectedDate;
    }

    const isCustomDate = Boolean(this.dashboard.selectedDate && this.dashboard.selectedDate !== this.dashboard.getTodayDateString());
    this.dashboard.setFilterResetVisibility('btn-dash-date-today', isCustomDate);

    const sourceRecords = Array.isArray(this.dashboard.dashboardTodayCache) && this.dashboard.dashboardTodayCache.length > 0
      ? this.dashboard.dashboardTodayCache
      : this.dashboard.attendanceCache;

    const isAbsent = (a) => {
      const status = (a.status_kehadiran || '').toLowerCase();
      if (status === 'tidak hadir' || status === 'tidak_hadir') return true;
      const masuk = (a.jam_absen_masuk || '').trim();
      const pulang = (a.jam_absen_pulang || '').trim();
      return (masuk === '' || masuk === '-') && (pulang === '' || pulang === '-');
    };

    const todayRecords = (sourceRecords || []).filter(a => {
      const dKey = a._dateKey || (a.createdAt ? a.createdAt.slice(0, 10) : '');
      const matchDate = !this.dashboard.selectedDate || dKey === this.dashboard.selectedDate;
      return matchDate && !isAbsent(a);
    });

    const totalRecords = todayRecords.length;
    const limit = this.dashboard.dashRecentLimit || 10;
    const totalPages = Math.ceil(totalRecords / limit) || 1;
    const currentPage = Math.max(1, Math.min(this.dashboard.dashRecentPage || 1, totalPages));
    this.dashboard.dashRecentPage = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 32px; color: var(--text-subtitle);">
            Tidak ada data absensi untuk tanggal yang dipilih
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'dash-recent-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'catatan absensi',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.dashboard.dashRecentLimit = newLimit;
          this.dashboard.dashRecentPage = 1;
          this.renderDashboardRecentTable();
        }
      });
      return;
    }

    const offset = (currentPage - 1) * limit;
    const paginatedList = todayRecords.slice(offset, offset + limit);

    tbody.innerHTML = paginatedList.map((item, idx) => {
      const masukDisplay = item._formattedMasuk || formatTimeToAmPm(item.jam_absen_masuk) || '-';
      const pulangDisplay = item._formattedPulang !== undefined
        ? (item._formattedPulang || '<span style="color: var(--text-subtitle); font-style: normal;">Belum Pulang</span>')
        : (item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang' ? formatTimeToAmPm(item.jam_absen_pulang) : '<span style="color: var(--text-subtitle); font-style: normal;">Belum Pulang</span>');

      return `
      <tr>
        <td style="font-weight: 600; width: 40px;">${offset + idx + 1}</td>
        <td>
          <span style="font-weight: 600; color: var(--text-title);">${escapeHtml(item.employee_name || 'Pegawai')}</span>
        </td>
        <td><span class="td-tabular-sm">${masukDisplay}</span></td>
        <td><span class="td-tabular-sm">${pulangDisplay}</span></td>
        <td>${this.dashboard.renderStatusBadge(item.status_kehadiran)}</td>
        <td class="col-action" style="width: 90px; white-space: nowrap; text-align: center;">
          <div class="action-wrap flex items-center justify-center gap-1.5">
            <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Foto Absen" aria-label="Lihat Foto Absen">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-eye"/></svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-attendance" data-id="${item.id}" type="button" title="Hapus Riwayat Absen" aria-label="Hapus Riwayat Absen">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-trash"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `;
    }).join('');

    renderPaginationControls({
      container: 'dash-recent-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'catatan absensi',
      onPageChange: (newPage) => {
        this.dashboard.dashRecentPage = newPage;
        this.renderDashboardRecentTable();
      },
      onPageSizeChange: (newLimit) => {
        this.dashboard.dashRecentLimit = newLimit;
        this.dashboard.dashRecentPage = 1;
        this.renderDashboardRecentTable();
      }
    });
  }

  /**
   * Render tabel daftar pegawai tidak hadir pada beranda dashboard dengan paginasi
   */
  renderDashboardAbsentTable() {
    const tbody = document.getElementById('dash-absent-tbody');
    if (!tbody) return;

    let absentList = Array.isArray(this.dashboard.dashboardAbsentCache) && this.dashboard.dashboardAbsentCache.length > 0
      ? this.dashboard.dashboardAbsentCache
      : (Array.isArray(this.dashboard.riwayatAbsentCache) ? this.dashboard.riwayatAbsentCache : []);

    if (absentList.length === 0) {
      const sourceRecords = Array.isArray(this.dashboard.dashboardTodayCache) && this.dashboard.dashboardTodayCache.length > 0
        ? this.dashboard.dashboardTodayCache
        : this.dashboard.attendanceCache;

      const isAbsent = (a) => {
        const status = (a.status_kehadiran || '').toLowerCase();
        if (status === 'tidak hadir' || status === 'tidak_hadir') return true;
        const masuk = (a.jam_absen_masuk || '').trim();
        const pulang = (a.jam_absen_pulang || '').trim();
        return (masuk === '' || masuk === '-') && (pulang === '' || pulang === '-');
      };

      absentList = (sourceRecords || []).filter(a => isAbsent(a));
    }

    const totalRecords = absentList.length;
    const limit = this.dashboard.dashAbsentLimit || 10;
    const totalPages = Math.ceil(totalRecords / limit) || 1;
    const currentPage = Math.max(1, Math.min(this.dashboard.dashAbsentPage || 1, totalPages));
    this.dashboard.dashAbsentPage = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 32px; color: var(--text-subtitle);">
            Tidak ada pegawai yang tidak hadir.
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'dash-absent-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'pegawai tidak hadir',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.dashboard.dashAbsentLimit = newLimit;
          this.dashboard.dashAbsentPage = 1;
          this.renderDashboardAbsentTable();
        }
      });
      return;
    }

    const offset = (currentPage - 1) * limit;
    const paginatedList = absentList.slice(offset, offset + limit);

    tbody.innerHTML = paginatedList.map((item, idx) => {
      const dateDisplay = item._formattedDate || (item.createdAt ? item.createdAt.substring(0, 10) : '-');
      return `
      <tr>
        <td style="font-weight: 600; width: 40px;">${offset + idx + 1}</td>
        <td>
          <div class="flex flex-col">
            <span style="font-weight: 600; color: var(--text-title);">${escapeHtml(item.employee_name || 'Pegawai')}</span>
            <span class="text-xs text-zinc-500">${dateDisplay}</span>
          </div>
        </td>
        <td><span class="td-tabular-sm">-</span></td>
        <td><span class="td-tabular-sm">-</span></td>
        <td>${this.dashboard.renderStatusBadge('tidak_hadir')}</td>
        <td class="col-action" style="width: 80px; white-space: nowrap; text-align: center;">
          <div class="action-wrap flex items-center justify-center">
            <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Foto Absen" aria-label="Lihat Foto Absen">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-eye"/></svg>
            </button>
          </div>
        </td>
      </tr>
      `;
    }).join('');

    renderPaginationControls({
      container: 'dash-absent-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'pegawai tidak hadir',
      onPageChange: (newPage) => {
        this.dashboard.dashAbsentPage = newPage;
        this.renderDashboardAbsentTable();
      },
      onPageSizeChange: (newLimit) => {
        this.dashboard.dashAbsentLimit = newLimit;
        this.dashboard.dashAbsentPage = 1;
        this.renderDashboardAbsentTable();
      }
    });
  }

  /**
   * Render Line Chart & Pie Chart pada Dashboard Admin
   * @param {string} [chartDate]
   */
  async renderCharts(chartDate = null) {
    if (typeof window.Chart === 'undefined') {
      const ok = await this.dashboard.ensureChartLoaded();
      if (!ok || typeof window.Chart === 'undefined') return;
    }

    const lineCanvas = document.getElementById('chart-tren-line');
    const pieCanvas = document.getElementById('chart-status-pie');
    if (!lineCanvas || !pieCanvas) return;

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

    const badgeEl = document.getElementById('dash-line-badge');
    if (badgeEl) {
      badgeEl.textContent = chartDate ? `Filter: ${chartDate}` : '7 Hari Terakhir';
    }

    let dateLabels = [];
    let tepatWaktuPerDay = [];
    let telatPerDay = [];
    let tidakHadirPerDay = [];

    let trendPoints = null;
    let filteredKomposisi = null;

    if (chartDate) {
      try {
        const res = await ApiService.getAdminDashboard(chartDate);
        if (res?.success && res.data) {
          if (Array.isArray(res.data.trend_7_hari) && res.data.trend_7_hari.length === 7) {
            trendPoints = res.data.trend_7_hari;
          }
          if (res.data.komposisi_status) {
            filteredKomposisi = res.data.komposisi_status;
          }
        }
      } catch (_) {}
    } else if (Array.isArray(this.dashboard.adminDashboardTrend) && this.dashboard.adminDashboardTrend.length === 7) {
      trendPoints = this.dashboard.adminDashboardTrend;
    }

    if (trendPoints && trendPoints.length === 7) {
      for (let i = 0; i < trendPoints.length; i++) {
        const pt = trendPoints[i];
        const parts = (pt.date || '').split('-');
        let label = pt.date;
        if (parts.length === 3) {
          const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
          const dayName = shortWeekdayFormatter.format(d);
          const dayNum = d.getDate();
          const monthShort = shortMonthFormatter.format(d);
          label = `${dayName}, ${dayNum} ${monthShort}`;
        }
        dateLabels.push(label);
        tepatWaktuPerDay.push(pt.tepat_waktu ?? 0);
        telatPerDay.push(pt.telat ?? 0);
        tidakHadirPerDay.push(pt.tidak_hadir ?? 0);
      }
    } else {
      const dates = [];
      let baseDate = new Date();
      const effectiveDate = chartDate || this.dashboard.getTodayDateString();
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

        const dayName = shortWeekdayFormatter.format(d);
        const dayNum = d.getDate();
        const monthShort = shortMonthFormatter.format(d);
        dateLabels.push(`${dayName}, ${dayNum} ${monthShort}`);
      }

      const attendances = Array.isArray(this.dashboard.attendanceCache) ? this.dashboard.attendanceCache : [];
      const dateBuckets = new Map();

      for (let i = 0; i < attendances.length; i++) {
        const r = attendances[i];
        const key = r._dateKey || (r.createdAt ? r.createdAt.slice(0, 10) : '');
        if (!key) continue;
        let bucket = dateBuckets.get(key);
        if (!bucket) {
          bucket = { tepat: 0, telat: 0, tidakHadir: 0 };
          dateBuckets.set(key, bucket);
        }
        const status = (r.status_kehadiran || '').toLowerCase();
        if (status.includes('tidak hadir') || status === 'tidak_hadir' || ((!r.jam_absen_masuk || r.jam_absen_masuk === '-') && (!r.jam_absen_pulang || r.jam_absen_pulang === '-'))) {
          bucket.tidakHadir++;
        } else if (status.includes('telat')) {
          bucket.telat++;
        } else if (r.jam_absen_masuk && r.jam_absen_masuk !== '-') {
          bucket.tepat++;
        }
      }

      for (let i = 0; i < dates.length; i++) {
        const b = dateBuckets.get(dates[i]);
        tepatWaktuPerDay.push(b ? b.tepat : 0);
        telatPerDay.push(b ? b.telat : 0);
        tidakHadirPerDay.push(b ? b.tidakHadir : 0);
      }
    }

    const lineCtx = /** @type {HTMLCanvasElement} */ (lineCanvas).getContext('2d');
    if (!lineCtx) return;
    const gradWhite = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradWhite.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    gradWhite.addColorStop(1, 'rgba(255, 255, 255, 0.0)');

    const gradMuted = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradMuted.addColorStop(0, 'rgba(107, 114, 128, 0.12)');
    gradMuted.addColorStop(1, 'rgba(107, 114, 128, 0.0)');

    const gradRed = lineCtx.createLinearGradient(0, 0, 0, 240);
    gradRed.addColorStop(0, 'rgba(239, 68, 68, 0.25)');
    gradRed.addColorStop(1, 'rgba(239, 68, 68, 0.0)');

    const chartType = this.dashboard.chartService ? this.dashboard.chartService.getChartType('dash') : 'line';
    const isBarChart = chartType === 'bar';
    const isSwitching = this.dashboard.chartService ? this.dashboard.chartService.isSwitching('dash') : false;

    if (this.dashboard.lineChartInstance && this.dashboard.lineChartInstance.config?.type !== chartType) {
      try { this.dashboard.lineChartInstance.destroy(); } catch (_) {}
      this.dashboard.lineChartInstance = null;
    }

    const barTepatColor = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.9)';
    const barTelatColor = 'rgba(107, 114, 128, 0.85)';
    const barTidakColor = 'rgba(239, 68, 68, 0.88)';

    if (this.dashboard.lineChartInstance) {
      this.dashboard.lineChartInstance.data.labels = dateLabels;
      this.dashboard.lineChartInstance.data.datasets[0].data = tepatWaktuPerDay;
      this.dashboard.lineChartInstance.data.datasets[0].backgroundColor = isBarChart ? barTepatColor : gradWhite;
      if (!isBarChart) {
        this.dashboard.lineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
        this.dashboard.lineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      }
      this.dashboard.lineChartInstance.data.datasets[1].data = telatPerDay;
      this.dashboard.lineChartInstance.data.datasets[1].backgroundColor = isBarChart ? barTelatColor : gradMuted;
      if (!isBarChart) {
        this.dashboard.lineChartInstance.data.datasets[1].borderColor = '#6B7280';
        this.dashboard.lineChartInstance.data.datasets[1].pointBackgroundColor = '#6B7280';
      }

      if (this.dashboard.lineChartInstance.data.datasets.length < 3) {
        this.dashboard.lineChartInstance.data.datasets.push(
          isBarChart
            ? {
                label: 'Tidak Hadir',
                data: tidakHadirPerDay,
                backgroundColor: barTidakColor,
                borderRadius: 5,
                borderSkipped: false,
                barPercentage: 0.72,
                categoryPercentage: 0.72
              }
            : {
                label: 'Tidak Hadir',
                data: tidakHadirPerDay,
                borderColor: '#EF4444',
                backgroundColor: gradRed,
                fill: true,
                tension: 0.38,
                borderWidth: 1.75,
                pointRadius: 3,
                pointHoverRadius: 5,
                pointBackgroundColor: '#EF4444',
                pointBorderColor: cardBgColor,
                pointBorderWidth: 2,
              }
        );
      } else {
        this.dashboard.lineChartInstance.data.datasets[2].data = tidakHadirPerDay;
        this.dashboard.lineChartInstance.data.datasets[2].backgroundColor = isBarChart ? barTidakColor : gradRed;
        if (!isBarChart) {
          this.dashboard.lineChartInstance.data.datasets[2].borderColor = '#EF4444';
          this.dashboard.lineChartInstance.data.datasets[2].pointBackgroundColor = '#EF4444';
        }
      }

      this.dashboard.lineChartInstance.update('none');
      if (!isBarChart && !this.dashboard.lineChartInstance._hasAnimated) {
        if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.lineChartInstance, 1000);
      }
      }
    } else {
      const datasets = isBarChart
        ? [
            {
              label: 'Tepat Waktu',
              data: tepatWaktuPerDay,
              backgroundColor: barTepatColor,
              borderRadius: 5,
              borderSkipped: false,
              barPercentage: 0.72,
              categoryPercentage: 0.72
            },
            {
              label: 'Terlambat',
              data: telatPerDay,
              backgroundColor: barTelatColor,
              borderRadius: 5,
              borderSkipped: false,
              barPercentage: 0.72,
              categoryPercentage: 0.72
            },
            {
              label: 'Tidak Hadir',
              data: tidakHadirPerDay,
              backgroundColor: barTidakColor,
              borderRadius: 5,
              borderSkipped: false,
              barPercentage: 0.72,
              categoryPercentage: 0.72
            }
          ]
        : [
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
            },
            {
              label: 'Tidak Hadir',
              data: tidakHadirPerDay,
              borderColor: '#EF4444',
              backgroundColor: gradRed,
              fill: true,
              tension: 0.38,
              borderWidth: 1.75,
              pointRadius: 3,
              pointHoverRadius: 5,
              pointBackgroundColor: '#EF4444',
              pointBorderColor: cardBgColor,
              pointBorderWidth: 2,
            }
          ];

      this.dashboard.lineChartInstance = new window.Chart(lineCanvas, {
        type: chartType,
        data: {
          labels: dateLabels,
          datasets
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
                  const colors = ['#FFFFFF', '#6B7280', '#EF4444'];
                  const fontColor = isLight ? '#334155' : '#FFFFFF';
                  return original.map((item, idx) => {
                    item.pointStyle = 'circle';
                    item.fillStyle = colors[idx] || item.fillStyle;
                    item.strokeStyle = colors[idx] || item.strokeStyle;
                    item.fontColor = fontColor;
                    item.lineWidth = 0;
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
                  const colors = ['#FFFFFF', '#6B7280', '#EF4444'];
                  const c = colors[ctx.datasetIndex] || '#FFFFFF';
                  return {
                    borderColor: c,
                    backgroundColor: c,
                    borderWidth: 0
                  };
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
              beginAtZero: true,
              grid: { color: gridColor },
              ticks: { color: textColor, font: { family: 'Inter', size: 11 }, precision: 0 }
            }
          }
        }
      });
      if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.lineChartInstance, 1000);
      }
    }

    // 2. PIE / DOUGHNUT CHART (Komposisi Status Absen)
    let tepatWaktu = 0;
    let telat = 0;
    let tidakAbsen = 0;

    if (chartDate) {
      if (this.dashboard.adminDashboardKomposisi) {
        tepatWaktu = this.dashboard.adminDashboardKomposisi.tepat_waktu ?? 0;
        telat = this.dashboard.adminDashboardKomposisi.telat_masuk ?? 0;
        tidakAbsen = this.dashboard.adminDashboardKomposisi.tidak_absen_pergi ?? 0;
      } else {
        const summary = this.dashboard.summaryData || {};
        const totalHadir = summary.total_hadir ?? 0;
        telat = summary.telat_masuk ?? summary.telat_absen ?? 0;
        tepatWaktu = Math.max(0, totalHadir - telat);
        tidakAbsen = summary.tidak_absen_pergi ?? 0;
      }
    } else {
      // Default (7 Hari Terakhir): Agregasi dari data tren yang sedang aktif di grafik
      tepatWaktu = tepatWaktuPerDay.reduce((a, b) => a + (Number(b) || 0), 0);
      telat = telatPerDay.reduce((a, b) => a + (Number(b) || 0), 0);
      tidakAbsen = tidakHadirPerDay.reduce((a, b) => a + (Number(b) || 0), 0);
    }

    const pieBadgeEl = document.getElementById('dash-pie-badge');
    if (pieBadgeEl) {
      pieBadgeEl.textContent = chartDate ? `Filter: ${chartDate}` : '7 Hari Terakhir';
    }
    const pieSubtitleEl = document.getElementById('dash-pie-subtitle');
    if (pieSubtitleEl) {
      pieSubtitleEl.textContent = chartDate
        ? `Distribusi kehadiran pegawai pada ${chartDate}`
        : 'Distribusi kehadiran pegawai 7 hari terakhir';
    }

    const pieLabels = ['Tepat Waktu', 'Telat Masuk', 'Tidak Hadir'];
    const pieData = [tepatWaktu, telat, tidakAbsen];
    const pieColors = ['#FFFFFF', '#71717A', '#EF4444'];
    const pieLegendTextColor = isLight ? '#334155' : '#FFFFFF';

    if (this.dashboard.pieChartInstance) {
      this.dashboard.pieChartInstance.data.labels = pieLabels;
      this.dashboard.pieChartInstance.data.datasets[0].data = pieData;
      this.dashboard.pieChartInstance.data.datasets[0].backgroundColor = pieColors;
      this.dashboard.pieChartInstance.data.datasets[0].borderColor = cardBgColor;
      this.dashboard.pieChartInstance.data.datasets[0].borderRadius = 8;
      this.dashboard.pieChartInstance.data.datasets[0].spacing = 3;
      if (this.dashboard.pieChartInstance.options?.plugins?.legend?.labels) {
        this.dashboard.pieChartInstance.options.plugins.legend.labels.color = pieLegendTextColor;
      }
      this.dashboard.pieChartInstance.update('none');
    } else {
      this.dashboard.pieChartInstance = new window.Chart(pieCanvas, {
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
              labels: {
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                pointStyle: 'circle',
                color: pieLegendTextColor,
                font: { family: 'Inter', size: 11, weight: '500' },
                padding: 12,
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
                  const colors = ['#FFFFFF', '#71717A', '#EF4444'];
                  const c = colors[ctx.dataIndex] || '#FFFFFF';
                  return {
                    borderColor: c,
                    backgroundColor: c,
                    borderWidth: 0
                  };
                },
                label: function(ctx) {
                  const label = ctx.label || '';
                  const val = ctx.parsed || 0;
                  const total = (ctx.dataset.data || []).reduce((a, b) => a + (Number(b) || 0), 0);
                  const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                  return `${label}: ${val} (${pct}%)`;
                }
              }
            }
          }
        }
      });
    }
  }
}
