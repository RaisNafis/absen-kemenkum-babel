/**
 * Riwayat Tab Module
 * Mengelola riwayat absensi terpaginasi (Admin), pencarian debounced, filter tanggal,
 * stat cards riwayat, grafik tren & status komposisi riwayat, dialog hapus, dan ekspor CSV.
 */

import { ApiService } from '../api.js';
import { formatTimeToAmPm, escapeHtml, getAbsentStatusLabel } from '../modules/utils.js';
import { renderPaginationControls } from '../modules/pagination.js';
import Swal, { Toast } from '../modules/toast.js';

const shortWeekdayFormatter = new Intl.DateTimeFormat('id-ID', { weekday: 'short' });
const shortMonthFormatter = new Intl.DateTimeFormat('id-ID', { month: 'short' });

export class RiwayatTab {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
    this.statusFilter = '';
    this._statusPopoverBound = false;
  }

  /**
   * Pasang event listener untuk popover filter Status Kehadiran (Semua / Hadir / Terlambat / Libur)
   */
  bindStatusFilterEvents() {
    if (this._statusPopoverBound) return;
    this._statusPopoverBound = true;

    const btn = document.getElementById('btn-riwayat-status-filter');
    const popover = document.getElementById('riwayat-status-popover');
    if (!btn || !popover) return;

    const closePopover = () => {
      popover.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    };

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const willOpen = !popover.classList.contains('is-open');
      this.dashboard.chartService?.closeAllChartPopovers?.();
      if (willOpen) {
        popover.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');
      } else {
        closePopover();
      }
    });

    popover.addEventListener('click', (e) => {
      const opt = /** @type {HTMLElement|null} */ (e.target)?.closest('.riwayat-status-option');
      if (!opt) return;
      e.preventDefault();
      e.stopPropagation();
      const val = opt.getAttribute('data-status-value') || '';
      this.setStatusFilter(val);
      closePopover();
    });

    document.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement|null} */ (e.target);
      if (target && !target.closest('.status-filter-wrap')) {
        closePopover();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closePopover();
    });
  }

  /**
   * Set nilai filter status dan perbarui UI tombol + tabel
   * @param {string} val
   * @param {boolean} [triggerReload=true]
   */
  setStatusFilter(val = '', triggerReload = true) {
    this.statusFilter = val;
    const labelEl = document.getElementById('riwayat-status-filter-label');
    const popover = document.getElementById('riwayat-status-popover');
    const labels = {
      '': 'Semua Status',
      hadir: 'Hadir',
      terlambat: 'Terlambat',
      libur: 'Libur'
    };
    if (labelEl) labelEl.textContent = labels[val] || 'Semua Status';
    if (popover) {
      popover.querySelectorAll('.riwayat-status-option').forEach(opt => {
        const match = (opt.getAttribute('data-status-value') || '') === val;
        opt.classList.toggle('is-selected', match);
        opt.setAttribute('aria-checked', match ? 'true' : 'false');
      });
    }
    if (triggerReload) {
      this.applyRiwayatFilter();
    }
  }

  /**
   * Memuat data riwayat absensi admin dengan screen-shaped get_attendance_page
   * @param {string} [date]
   * @param {string} [search]
   * @param {number} [page]
   */
  async loadRiwayatAttendance(date = null, search = null, page = 1) {
    this.bindStatusFilterEvents();
    this.dashboard.riwayatPage = page;
    this.dashboard.riwayatFilterDate = date;
    this.dashboard.riwayatSearchQuery = search;
    const fetchLimit = this.statusFilter ? 500 : this.dashboard.riwayatLimit;
    const fetchPage = this.statusFilter ? 1 : page;
    const [res, holRes] = await Promise.all([
      ApiService.getAttendancePage(date, search, fetchPage, fetchLimit),
      ApiService.getHolidays()
    ]);
    if (holRes && holRes.success && Array.isArray(holRes.data)) {
      this.dashboard.holidaysCache = holRes.data;
      this.dashboard.holidaysMap = new Map(holRes.data.map(h => [String(h.tanggal).slice(0, 10), h]));
    }
    if (!res.success || !res.data) return;

    const data = res.data;
    const holidaysMap = this.dashboard.holidaysMap || new Map();
    let records = (data.records || []).map(item => {
      const dk = String(item._dateKey || item.createdAt || item.created_at || '').slice(0, 10);
      const hasMasuk = item.jam_absen_masuk && item.jam_absen_masuk !== '-';
      const hasPulang = item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang';
      if (dk && holidaysMap.has(dk) && !hasMasuk && !hasPulang) {
        return { ...item, status_kehadiran: 'Libur' };
      }
      return item;
    });

    if (this.statusFilter) {
      const targetStatus = this.statusFilter;
      const filtered = records.filter(item => {
        const s = String(item.status_kehadiran || item.status || '').toLowerCase().trim();
        if (targetStatus === 'terlambat') {
          return s.includes('telat') || s.includes('terlambat');
        }
        if (targetStatus === 'hadir') {
          return s === 'hadir' || s === 'belum pulang';
        }
        if (targetStatus === 'libur') {
          return s === 'libur';
        }
        return true;
      });

      const limit = this.dashboard.riwayatLimit || 10;
      const totalFiltered = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
      const safePage = Math.max(1, Math.min(page, totalPages));
      const startIdx = (safePage - 1) * limit;

      this.dashboard.riwayatPage = safePage;
      this.dashboard.riwayatCache = filtered.slice(startIdx, startIdx + limit);
      this.dashboard.riwayatTotalRecords = totalFiltered;
      this.dashboard.riwayatTotalPages = totalPages;
    } else {
      this.dashboard.riwayatCache = records;
      this.dashboard.riwayatTotalRecords = data.total_records || 0;
      this.dashboard.riwayatTotalPages = data.total_pages || 1;
    }

    this.dashboard.riwayatAbsentCache = data.absent_records || [];
    this.dashboard.riwayatAbsentTotal = data.total_absent_records || 0;
    this.dashboard.riwayatTrend7Hari = data.trend_7_hari || [];
    this.dashboard.riwayatKomposisi = data.komposisi_status || null;

    this.dashboard.rebuildAttendanceMap();
    this.renderRiwayatTable(this.dashboard.riwayatCache);
    this.renderRiwayatAbsentTable();
    this.renderRiwayatPagination();
    this.renderRiwayatChartsAndStats(records, date);
  }

  /**
   * Render navigasi tombol halaman (pagination controls) untuk tab riwayat
   */
  renderRiwayatPagination() {
    renderPaginationControls({
      container: 'riwayat-pagination',
      currentPage: this.dashboard.riwayatPage || 1,
      totalPages: this.dashboard.riwayatTotalPages || 1,
      totalRecords: this.dashboard.riwayatTotalRecords || 0,
      limit: this.dashboard.riwayatLimit || 10,
      recordLabel: 'data riwayat absensi',
      onPageChange: (newPage) => {
        this.loadRiwayatAttendance(this.dashboard.riwayatFilterDate, this.dashboard.riwayatSearchQuery, newPage);
      },
      onPageSizeChange: (newLimit) => {
        this.dashboard.riwayatLimit = newLimit;
        this.dashboard.riwayatPage = 1;
        this.loadRiwayatAttendance(this.dashboard.riwayatFilterDate, this.dashboard.riwayatSearchQuery, 1);
      }
    });
  }

  /**
   * Perbarui kartu ringkasan 4 status pada Tab Riwayat Absensi
   */
  updateRiwayatStatCards() {
    const allAttendances = Array.isArray(this.dashboard.riwayatCache) ? this.dashboard.riwayatCache : [];
    const totalEmployees = typeof this.dashboard.adminTotalEmployee === 'number'
      ? this.dashboard.adminTotalEmployee
      : (Array.isArray(this.dashboard.employeeCache) ? this.dashboard.employeeCache.length : 1);

    let totalHadir = this.dashboard.summaryData?.total_hadir;
    let telatMasuk = this.dashboard.summaryData?.telat_masuk;
    let tidakPulang = this.dashboard.summaryData?.tidak_absen_pulang;
    let tidakPergi = this.dashboard.summaryData?.tidak_absen_pergi;
    let belumPulang = this.dashboard.summaryData?.belum_absen_pulang;

    if (this.dashboard.riwayatKomposisi) {
      if (typeof totalHadir !== 'number') {
        totalHadir = (this.dashboard.riwayatKomposisi.tepat_waktu || 0) + (this.dashboard.riwayatKomposisi.telat_masuk || 0);
      }
      if (typeof telatMasuk !== 'number') {
        telatMasuk = this.dashboard.riwayatKomposisi.telat_masuk || 0;
      }
      if (typeof tidakPergi !== 'number') {
        tidakPergi = this.dashboard.riwayatKomposisi.tidak_absen_pergi || 0;
      }
    }

    if (typeof totalHadir !== 'number') {
      totalHadir = allAttendances.length;
    }
    if (typeof telatMasuk !== 'number') {
      telatMasuk = allAttendances.filter(r => (r.status_kehadiran || '').toLowerCase().includes('telat')).length;
    }
    if (typeof tidakPulang !== 'number' || typeof belumPulang !== 'number') {
      const raw = allAttendances.filter(r => (!r.jam_absen_pulang || r.jam_absen_pulang === '-') && r.jam_absen_masuk && r.jam_absen_masuk !== '-').length;
      const isPast18 = new Date().getHours() >= 18;
      if (typeof tidakPulang !== 'number') {
        tidakPulang = isPast18 ? raw : 0;
      }
      if (typeof belumPulang !== 'number') {
        belumPulang = isPast18 ? 0 : raw;
      }
    }
    if (typeof tidakPergi !== 'number') {
      tidakPergi = Math.max(0, totalEmployees - totalHadir);
    }

    const elTotalHadir = document.getElementById('riwayat-stat-total-hadir');
    const elTelatMasuk = document.getElementById('riwayat-stat-telat-masuk');
    const elTidakPulang = document.getElementById('riwayat-stat-tidak-pulang');
    const elBelumPulang = document.getElementById('riwayat-stat-belum-pulang');
    const elTidakPergi = document.getElementById('riwayat-stat-tidak-pergi');

    const effectiveDate = this.dashboard.riwayatFilterDate || this.dashboard.getTodayDateString();
    const absentLabel = getAbsentStatusLabel(effectiveDate);
    const elTitleTidakPergi = document.getElementById('riwayat-stat-title-tidak-pergi');
    if (elTitleTidakPergi) elTitleTidakPergi.textContent = absentLabel;

    const absentTotal = Number(this.dashboard.riwayatAbsentTotal || (Array.isArray(this.dashboard.riwayatAbsentCache) ? this.dashboard.riwayatAbsentCache.length : 0));
    const finalTidakHadir = absentTotal > 0 ? absentTotal : (tidakPergi || 0);

    if (elTotalHadir) elTotalHadir.textContent = String(totalHadir);
    if (elTelatMasuk) elTelatMasuk.textContent = String(telatMasuk);
    if (elTidakPulang) elTidakPulang.textContent = String(tidakPulang);
    if (elBelumPulang) elBelumPulang.textContent = String(belumPulang ?? 0);
    if (elTidakPergi) elTidakPergi.textContent = String(finalTidakHadir);
  }

  /**
   * Render gabungan grafik dan stat cards riwayat
   * @param {Array<any>} [records]
   * @param {string} [dateFilter]
   */
  renderRiwayatChartsAndStats(records = null, dateFilter = null) {
    this.updateRiwayatStatCards();
    this.renderRiwayatCharts(dateFilter);
  }

  /**
   * Render Line Chart dan Pie Chart di Tab Riwayat Absen
   * @param {string} [dateFilter]
   */
  async renderRiwayatCharts(dateFilter = null) {
    if (typeof window.Chart === 'undefined') {
      const ok = await this.dashboard.ensureChartLoaded();
      if (!ok || typeof window.Chart === 'undefined') return;
    }

    const riwayatTab = document.getElementById('tab-view-riwayat');
    if (riwayatTab && riwayatTab.style.display === 'none') {
      return;
    }

    const lineCanvas = document.getElementById('riwayat-chart-tren-line');
    const pieCanvas = document.getElementById('riwayat-chart-status-pie');
    if (!lineCanvas || !pieCanvas) return;

    const isLight = document.documentElement.classList.contains('light');
    const textColor = isLight ? '#475569' : '#A1A1AA';
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)';
    const cardBgColor = isLight ? '#FFFFFF' : '#08080A';
    const tooltipBg = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(12, 12, 14, 0.95)';
    const tooltipTitleColor = isLight ? '#0F172A' : '#F5F5F5';
    const tooltipBodyColor = isLight ? '#334155' : '#D4D4D8';
    const tooltipBorderColor = isLight ? '#E2E8F0' : '#27272A';

    const lineBadgeEl = document.getElementById('riwayat-line-badge');
    if (lineBadgeEl) {
      lineBadgeEl.textContent = dateFilter ? `Filter: ${dateFilter}` : '7 Hari Terakhir';
    }

    let dateLabels = [];
    let tepatWaktuPerDay = [];
    let telatPerDay = [];
    let tidakHadirPerDay = [];

    let trendPoints = null;
    let filteredKomposisi = null;

    if (dateFilter) {
      try {
        const res = await ApiService.getAttendancePage(dateFilter, null, 1, 1);
        if (res?.success && res.data) {
          if (Array.isArray(res.data.trend_7_hari) && res.data.trend_7_hari.length === 7) {
            trendPoints = res.data.trend_7_hari;
          }
          if (res.data.komposisi_status) {
            filteredKomposisi = res.data.komposisi_status;
          }
        }
      } catch (_) {}
    } else if (Array.isArray(this.dashboard.riwayatTrend7Hari) && this.dashboard.riwayatTrend7Hari.length === 7) {
      trendPoints = this.dashboard.riwayatTrend7Hari;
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

      const allAttendances = Array.isArray(this.dashboard.attendanceCache) ? this.dashboard.attendanceCache : [];
      const dateBuckets = new Map();

      for (let i = 0; i < allAttendances.length; i++) {
        const r = allAttendances[i];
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

    const chartType = this.dashboard.chartService ? this.dashboard.chartService.getChartType('riwayat') : 'line';
    const isBarChart = chartType === 'bar';
    const isSwitching = this.dashboard.chartService ? this.dashboard.chartService.isSwitching('riwayat') : false;

    if (this.dashboard.riwayatLineChartInstance && this.dashboard.riwayatLineChartInstance.config?.type !== chartType) {
      try { this.dashboard.riwayatLineChartInstance.destroy(); } catch (_) {}
      this.dashboard.riwayatLineChartInstance = null;
    }

    const barTepatColor = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.9)';
    const barTelatColor = 'rgba(107, 114, 128, 0.85)';
    const barTidakColor = 'rgba(239, 68, 68, 0.88)';

    if (this.dashboard.riwayatLineChartInstance) {
      this.dashboard.riwayatLineChartInstance.data.labels = dateLabels;
      this.dashboard.riwayatLineChartInstance.data.datasets[0].data = tepatWaktuPerDay;
      this.dashboard.riwayatLineChartInstance.data.datasets[0].backgroundColor = isBarChart ? barTepatColor : gradWhite;
      if (!isBarChart) {
        this.dashboard.riwayatLineChartInstance.data.datasets[0].borderColor = '#FFFFFF';
        this.dashboard.riwayatLineChartInstance.data.datasets[0].pointBackgroundColor = '#FFFFFF';
      }
      this.dashboard.riwayatLineChartInstance.data.datasets[1].data = telatPerDay;
      this.dashboard.riwayatLineChartInstance.data.datasets[1].backgroundColor = isBarChart ? barTelatColor : gradMuted;
      if (!isBarChart) {
        this.dashboard.riwayatLineChartInstance.data.datasets[1].borderColor = '#6B7280';
        this.dashboard.riwayatLineChartInstance.data.datasets[1].pointBackgroundColor = '#6B7280';
      }

      if (this.dashboard.riwayatLineChartInstance.data.datasets.length < 3) {
        this.dashboard.riwayatLineChartInstance.data.datasets.push(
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
        this.dashboard.riwayatLineChartInstance.data.datasets[2].data = tidakHadirPerDay;
        this.dashboard.riwayatLineChartInstance.data.datasets[2].backgroundColor = isBarChart ? barTidakColor : gradRed;
        if (!isBarChart) {
          this.dashboard.riwayatLineChartInstance.data.datasets[2].borderColor = '#EF4444';
          this.dashboard.riwayatLineChartInstance.data.datasets[2].pointBackgroundColor = '#EF4444';
        }
      }

      this.dashboard.riwayatLineChartInstance.update('none');
      if (!isBarChart && !this.dashboard.riwayatLineChartInstance._hasAnimated) {
        if (!isBarChart && !isSwitching) {
        this.dashboard.startLineTraceAnimation(this.dashboard.riwayatLineChartInstance, 1000);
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

      this.dashboard.riwayatLineChartInstance = new window.Chart(lineCanvas, {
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
        this.dashboard.startLineTraceAnimation(this.dashboard.riwayatLineChartInstance, 1000);
      }
    }

    // 2. PIE / DOUGHNUT CHART RIWAYAT
    let tepatWaktu = 0;
    let telat = 0;
    let tidakAbsen = 0;

    if (dateFilter && filteredKomposisi) {
      tepatWaktu = filteredKomposisi.tepat_waktu ?? 0;
      telat = filteredKomposisi.telat_masuk ?? 0;
      tidakAbsen = filteredKomposisi.tidak_absen_pergi ?? 0;
    } else {
      const absentTotal = Number(this.dashboard.riwayatAbsentTotal || (Array.isArray(this.dashboard.riwayatAbsentCache) ? this.dashboard.riwayatAbsentCache.length : 0));
      const totalRecords = Number(this.dashboard.riwayatTotalRecords || (Array.isArray(this.dashboard.riwayatCache) ? this.dashboard.riwayatCache.length : 0));
      const cachedList = Array.isArray(this.dashboard.riwayatCache) ? this.dashboard.riwayatCache : [];
      telat = cachedList.filter(r => (r.status_kehadiran || '').toLowerCase().includes('telat')).length;
      tepatWaktu = Math.max(0, totalRecords - telat);
      tidakAbsen = absentTotal;
    }

    const pieBadgeEl = document.getElementById('riwayat-pie-badge');
    if (pieBadgeEl) {
      pieBadgeEl.textContent = dateFilter ? `Filter: ${dateFilter}` : 'Semua Data';
    }

    const pieLabels = ['Tepat Waktu', 'Telat Masuk', 'Tidak Hadir'];
    const pieData = [tepatWaktu, telat, tidakAbsen];
    const pieColors = ['#FFFFFF', '#71717A', '#EF4444'];
    const pieLegendTextColor = isLight ? '#334155' : '#FFFFFF';

    if (this.dashboard.riwayatPieChartInstance) {
      this.dashboard.riwayatPieChartInstance.data.labels = pieLabels;
      this.dashboard.riwayatPieChartInstance.data.datasets[0].data = pieData;
      this.dashboard.riwayatPieChartInstance.data.datasets[0].backgroundColor = pieColors;
      this.dashboard.riwayatPieChartInstance.data.datasets[0].borderColor = cardBgColor;
      this.dashboard.riwayatPieChartInstance.data.datasets[0].borderRadius = 8;
      this.dashboard.riwayatPieChartInstance.data.datasets[0].spacing = 3;
      if (this.dashboard.riwayatPieChartInstance.options?.plugins?.legend?.labels) {
        this.dashboard.riwayatPieChartInstance.options.plugins.legend.labels.color = pieLegendTextColor;
      }
      this.dashboard.riwayatPieChartInstance.update('none');
    } else {
      this.dashboard.riwayatPieChartInstance = new window.Chart(pieCanvas, {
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

  /**
   * Render baris tabel riwayat absensi admin
   * @param {Array<any>} [records]
   */
  renderRiwayatTable(records = []) {
    const tbody = document.getElementById('riwayat-tbody');
    if (!tbody) return;

    const list = Array.isArray(records) ? records : [];

    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 40px; color: var(--text-subtitle);">
            Tidak ada data riwayat absensi yang ditemukan.
          </td>
        </tr>
      `;
      return;
    }

    const currentPage = this.dashboard.riwayatPage || 1;
    const baseIndex = (currentPage - 1) * this.dashboard.riwayatLimit;

    tbody.innerHTML = list.map((item, idx) => {
      const dateDisplay = item._formattedDate || (item.createdAt ? item.createdAt.substring(0, 10) : '-');
      const masukDisplay = item._formattedMasuk || formatTimeToAmPm(item.jam_absen_masuk) || '-';
      const pulangDisplay = item._formattedPulang !== undefined
        ? (item._formattedPulang || '<span style="color: var(--text-subtitle); font-style: normal;">Belum Pulang</span>')
        : (item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang' ? formatTimeToAmPm(item.jam_absen_pulang) : '<span style="color: var(--text-subtitle); font-style: normal;">Belum Pulang</span>');

      return `
      <tr>
        <td style="font-weight: 600; width: 44px; text-align: center;">${baseIndex + idx + 1}</td>
        <td>
          <span style="font-weight: 600; color: var(--text-title);">${escapeHtml(item.employee_name || 'Pegawai')}</span>
        </td>
        <td><span class="td-tabular-sm">${dateDisplay}</span></td>
        <td><span class="td-tabular-sm">${masukDisplay}</span></td>
        <td><span class="td-tabular-sm">${pulangDisplay}</span></td>
        <td>${this.dashboard.renderStatusBadge(item.status_kehadiran)}</td>
        <td class="col-action-wide" style="width: 100px; white-space: nowrap; text-align: center;">
          <div class="action-wrap flex items-center justify-center gap-1.5">
            <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Foto Absen" aria-label="Lihat Foto Absen">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-eye"/></svg>
            </button>
            <button class="btn-action-icon btn-action-delete btn-delete-attendance" data-id="${item.id}" type="button" title="Hapus Catatan Absensi" aria-label="Hapus Catatan Absensi">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-trash"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `;
    }).join('');
  }

  /**
   * Render tabel riwayat pegawai tidak hadir
   */
  renderRiwayatAbsentTable() {
    const tbody = document.getElementById('riwayat-absent-tbody');
    if (!tbody) return;

    const list = Array.isArray(this.dashboard.riwayatAbsentCache) ? this.dashboard.riwayatAbsentCache : [];
    const totalRecords = list.length;
    const limit = this.dashboard.riwayatAbsentLimit || 10;
    const totalPages = Math.ceil(totalRecords / limit) || 1;
    const currentPage = Math.max(1, Math.min(this.dashboard.riwayatAbsentPage || 1, totalPages));
    this.dashboard.riwayatAbsentPage = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 40px; color: var(--text-subtitle);">
            Tidak ada riwayat pegawai tidak hadir yang ditemukan.
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'riwayat-absent-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'data tidak hadir',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.dashboard.riwayatAbsentLimit = newLimit;
          this.dashboard.riwayatAbsentPage = 1;
          this.renderRiwayatAbsentTable();
        }
      });
      return;
    }

    const offset = (currentPage - 1) * limit;
    const paginatedList = list.slice(offset, offset + limit);

    tbody.innerHTML = paginatedList.map((item, idx) => {
      const dateDisplay = item._formattedDate || (item.createdAt ? item.createdAt.substring(0, 10) : '-');

      return `
      <tr>
        <td style="font-weight: 600; width: 44px; text-align: center;">${offset + idx + 1}</td>
        <td>
          <span style="font-weight: 600; color: var(--text-title);">${escapeHtml(item.employee_name || 'Pegawai')}</span>
        </td>
        <td><span class="td-tabular-sm">${dateDisplay}</span></td>
        <td><span class="td-tabular-sm">-</span></td>
        <td><span class="td-tabular-sm">-</span></td>
        <td>${this.dashboard.renderStatusBadge('tidak_hadir')}</td>
        <td class="col-action" style="width: 80px; white-space: nowrap; text-align: center;">
          <div class="action-wrap flex items-center justify-center">
            <button class="btn-action-icon btn-action-detail" data-detail-id="${item.id}" type="button" title="Lihat Detail Absen" aria-label="Lihat Detail Absen">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-eye"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `;
    }).join('');

    renderPaginationControls({
      container: 'riwayat-absent-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'data tidak hadir',
      onPageChange: (newPage) => {
        this.dashboard.riwayatAbsentPage = newPage;
        this.renderRiwayatAbsentTable();
      },
      onPageSizeChange: (newLimit) => {
        this.dashboard.riwayatAbsentLimit = newLimit;
        this.dashboard.riwayatAbsentPage = 1;
        this.renderRiwayatAbsentTable();
      }
    });
  }

  /**
   * Terapkan filter pencarian & filter tanggal pada Tabel Riwayat Absensi
   */
  applyRiwayatFilter() {
    const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('riwayat-search-input'));
    const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('riwayat-date-filter'));
    const q = (searchInput?.value || '').toLowerCase().trim();
    const dateFilter = (dateInput?.value || '').trim();

    this.dashboard.setFilterResetVisibility('btn-clear-riwayat-date', Boolean(dateFilter || q || this.statusFilter));
    this.loadRiwayatAttendance(dateFilter || null, q || null, 1);
  }

  /**
   * Filter tabel riwayat berdasarkan teks pencarian
   * @param {string} [keyword]
   */
  filterRiwayatTable(keyword = '') {
    this.applyRiwayatFilter();
  }

  /**
   * Hapus catatan riwayat absensi oleh Admin
   * @param {number} id
   */
  async handleDeleteAttendance(id) {
    const numId = Number(id);
    const item = this.dashboard.attendanceMap?.get(numId) ||
      (this.dashboard.riwayatAbsentCache || []).find(a => Number(a.id) === numId) ||
      (this.dashboard.dashboardTodayCache || []).find(a => Number(a.id) === numId) ||
      (this.dashboard.attendanceCache || []).find(a => Number(a.id) === numId) ||
      (this.dashboard.riwayatCache || []).find(a => Number(a.id) === numId);
    const empName = item?.employee_name || 'Pegawai';
    const dateStr = item?.createdAt ? item.createdAt.substring(0, 10) : 'Hari ini';
    const safeEmpName = escapeHtml(empName);
    const safeDateStr = escapeHtml(dateStr);

    const { getConfirmModal } = await import('../dashboard.js');
    const confirmFn = await getConfirmModal();
    const confirmed = await confirmFn({
      title: 'Hapus Riwayat Absen?',
      message: `Apakah Anda yakin ingin menghapus catatan absensi pegawai <strong class="text-white">"${safeEmpName}"</strong> tanggal <strong class="text-white">${safeDateStr}</strong>?`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      type: 'danger'
    });

    if (!confirmed) return;

    const res = await ApiService.deleteAttendance(id);
    if (!res.success) {
      if (window.Swal) {
        const isLight = document.documentElement.classList.contains('light');
        window.Swal.fire({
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
      window.Swal.fire({
        icon: 'success',
        title: 'Berhasil Dihapus',
        text: 'Catatan absensi telah berhasil dihapus.',
        background: isLight ? '#ffffff' : '#08080a',
        color: isLight ? '#0f172a' : '#f5f5f5',
        confirmButtonColor: '#16a34a',
        confirmButtonText: 'Selesai'
      });
    }

    this.dashboard.attendanceCache = (this.dashboard.attendanceCache || []).filter(a => Number(a.id) !== numId);
    if (this.dashboard.riwayatCache) {
      this.dashboard.riwayatCache = this.dashboard.riwayatCache.filter(a => Number(a.id) !== numId);
    }
    if (this.dashboard.riwayatAbsentCache) {
      this.dashboard.riwayatAbsentCache = this.dashboard.riwayatAbsentCache.filter(a => Number(a.id) !== numId);
    }
    if (this.dashboard.dashboardTodayCache) {
      this.dashboard.dashboardTodayCache = this.dashboard.dashboardTodayCache.filter(a => Number(a.id) !== numId);
    }
    if (this.dashboard.dashboardAbsentCache) {
      this.dashboard.dashboardAbsentCache = this.dashboard.dashboardAbsentCache.filter(a => Number(a.id) !== numId);
    }
    if (this.dashboard.myAttendanceCache) {
      this.dashboard.myAttendanceCache = this.dashboard.myAttendanceCache.filter(a => Number(a.id) !== numId);
    }
    this.dashboard.attendanceMap?.delete(numId);
    this.dashboard.rebuildAttendanceMap();

    const targetEmpId = Number(item?.employee_id || item?.employeeId);
    const targetDate = (item?.createdAt || item?.created_at || '').slice(0, 10);
    if (targetEmpId) {
      if (this.dashboard.todayAttendanceMap) {
        this.dashboard.todayAttendanceMap.delete(targetEmpId);
      }
      try {
        localStorage.removeItem(`today_attendance_${targetEmpId}_${targetDate}`);
        localStorage.removeItem(`today_attendance_${targetEmpId}_${this.dashboard.getTodayDateString()}`);
      } catch (_) {}
    }
    this.dashboard._lastEmployeeAbsenStateKey = null;
    if (this.dashboard.employeeAbsenTab) {
      this.dashboard.employeeAbsenTab.updateEmployeeAbsenStatus(true);
      this.dashboard.employeeAbsenTab.renderEmpTodayTable();
    }

    this.dashboard.renderDashboardRecentTable();
    this.dashboard.renderDashboardAbsentTable?.();
    await this.loadRiwayatAttendance(this.dashboard.riwayatFilterDate, this.dashboard.riwayatSearchQuery, this.dashboard.riwayatPage || 1);
    await this.dashboard.loadSummary();
  }

  /**
   * Ekspor data riwayat absensi ke format berkas CSV dengan sanitasi URL
   * @param {string} [date]
   */
  async handleExportCsv(date = null) {
    const btn = document.getElementById('btn-export-riwayat-csv') || document.getElementById('btn-export-csv');
    if (btn) {
      btn.setAttribute('disabled', 'true');
      btn.style.opacity = '0.6';
      btn.style.cursor = 'not-allowed';
    }

    try {
      const res = await ApiService.exportAttendanceCsv(date);
      if (!res.success || !res.data) {
        throw new Error(res.error || 'Gagal mengekspor data absensi');
      }

      // Gunakan UTF-8 BOM (\uFEFF) agar simbol dan karakter terbuka sempurna di Microsoft Excel
      const csvContent = '\uFEFF' + res.data;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const datePart = (date && String(date).trim()) || this.dashboard.getTodayDateString() || new Date().toISOString().slice(0, 10);
      const filename = `rekap_absensi_${datePart}.csv`;
      link.setAttribute('download', filename);
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();

      // Delay pembatalan Object URL untuk kompatibilitas browser & WebView2
      setTimeout(() => {
        if (link.parentNode) link.parentNode.removeChild(link);
        URL.revokeObjectURL(url);
      }, 1000);

      const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);
      if (swalObj) {
        const isLight = document.documentElement.classList.contains('light');
        swalObj.fire({
          icon: 'success',
          title: 'Export CSV Berhasil',
          text: `Data riwayat absensi (${filename}) telah berhasil diunduh.`,
          timer: 2500,
          showConfirmButton: false,
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          customClass: {
            popup: 'rounded-2xl border border-[#27272A] shadow-2xl'
          }
        });
      }
    } catch (e) {
      console.error('[RiwayatTab] Export CSV error:', e);
      const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);
      if (swalObj) {
        const isLight = document.documentElement.classList.contains('light');
        swalObj.fire({
          icon: 'error',
          title: 'Gagal Export CSV',
          text: e?.message || 'Terjadi kesalahan saat mengekspor data ke format CSV.',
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
        alert(e?.message || 'Gagal mengekspor data absensi ke CSV');
      }
    } finally {
      if (btn) {
        btn.removeAttribute('disabled');
        btn.style.opacity = '';
        btn.style.cursor = '';
      }
    }
  }
}
