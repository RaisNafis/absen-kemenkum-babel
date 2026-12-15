/**
 * Chart Service
 * Mengelola siklus hidup Chart.js, lazy-loading, caching plugin, animasi CSS reveal clip-path,
 * dan pencegahan memory leak saat pergantian tab dan destroy chart.
 */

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
    chartLoadingPromise = import('../modules/chart-setup.js')
      .then(m => m.Chart || window.Chart)
      .catch(err => {
        chartLoadingPromise = null;
        console.error('Gagal memuat Chart.js secara dinamis:', err);
        throw err;
      });
  }
  return chartLoadingPromise;
}

export class ChartService {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
    this._pickersBound = false;
    this._switchingSet = new Set();
    this.chartTypes = {
      emp: this._loadSavedChartType('emp'),
      dash: this._loadSavedChartType('dash'),
      riwayat: this._loadSavedChartType('riwayat'),
      pegawai: this._loadSavedChartType('pegawai'),
      users: this._loadSavedChartType('users')
    };
  }

  _loadSavedChartType(key) {
    try {
      const saved = localStorage.getItem(`chart_type_${key}`);
      if (saved === 'bar' || saved === 'line') return saved;
    } catch (_) {}
    return 'line';
  }

  /**
   * Ambil tipe grafik aktif ('line' | 'bar') untuk kunci tertentu
   * @param {'emp'|'dash'|'riwayat'|'pegawai'|'users'} key
   * @returns {'line'|'bar'}
   */
  getChartType(key) {
    return this.chartTypes[key] === 'bar' ? 'bar' : 'line';
  }

  /**
   * Cek apakah chart sedang dalam proses transisi pergantian tipe
   * @param {string} key
   * @returns {boolean}
   */
  isSwitching(key) {
    return this._switchingSet.has(key);
  }

  /**
   * Sinkronkan tampilan seluruh tombol & popover checkbox sesuai state saat ini
   */
  syncAllPickerButtons() {
    Object.keys(this.chartTypes).forEach(key => {
      this._updatePickerUI(key, this.getChartType(key));
    });
  }

  _updatePickerUI(key, type) {
    const btn = document.querySelector(`.chart-type-picker-btn[data-chart-target="${key}"]`);
    const popover = document.querySelector(`.chart-type-popover[data-chart-popover="${key}"]`);
    if (btn) {
      const label = btn.querySelector('.chart-picker-label');
      const icon = btn.querySelector('.chart-picker-icon');
      if (label) label.textContent = type === 'bar' ? 'Bar' : 'Line';
      if (icon) {
        icon.innerHTML = type === 'bar'
          ? '<line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line>'
          : '<path d="M3 3v18h18"></path><path d="m19 9-5 5-4-4-3 3"></path>';
      }
    }
    if (popover) {
      popover.querySelectorAll('.chart-type-option').forEach(opt => {
        const isMatch = opt.dataset.chartType === type;
        opt.classList.toggle('is-selected', isMatch);
        opt.setAttribute('aria-checked', isMatch ? 'true' : 'false');
      });
    }
  }

  closeAllChartPopovers() {
    document.querySelectorAll('.chart-type-popover.is-open').forEach(p => p.classList.remove('is-open'));
    document.querySelectorAll('.chart-type-picker-btn[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }

  /**
   * Pasang event listener delegasi untuk tombol & popover pilihan Bar / Line Chart
   */
  bindChartTypePickers() {
    this.syncAllPickerButtons();
    if (this._pickersBound) return;
    this._pickersBound = true;

    document.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement|null} */ (e.target);
      if (!target) return;

      const btn = target.closest('.chart-type-picker-btn');
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        const key = btn.getAttribute('data-chart-target');
        const popover = key ? document.querySelector(`.chart-type-popover[data-chart-popover="${key}"]`) : null;
        if (!popover) return;
        const wasOpen = popover.classList.contains('is-open');
        this.closeAllChartPopovers();
        if (!wasOpen) {
          popover.classList.add('is-open');
          btn.setAttribute('aria-expanded', 'true');
        }
        return;
      }

      const opt = target.closest('.chart-type-option');
      if (opt) {
        e.preventDefault();
        e.stopPropagation();
        const popover = opt.closest('.chart-type-popover');
        const key = popover ? popover.getAttribute('data-chart-popover') : null;
        const newType = opt.getAttribute('data-chart-type');
        this.closeAllChartPopovers();
        if (key && (newType === 'line' || newType === 'bar')) {
          this.switchChartType(key, newType);
        }
        return;
      }

      if (!target.closest('.chart-type-picker-wrap')) {
        this.closeAllChartPopovers();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAllChartPopovers();
      }
    });
  }

  /**
   * Ganti tipe grafik ('line' <-> 'bar') dengan transisi halus & bersih pada canvas wrapper
   * @param {'emp'|'dash'|'riwayat'|'pegawai'|'users'} key
   * @param {'line'|'bar'} newType
   */
  async switchChartType(key, newType) {
    const prevType = this.getChartType(key);
    this._updatePickerUI(key, newType);
    if (prevType === newType) return;

    this.chartTypes[key] = newType;
    try {
      localStorage.setItem(`chart_type_${key}`, newType);
    } catch (_) {}

    const configMap = {
      emp: {
        instanceKey: 'empLineChartInstance',
        canvasId: 'emp-chart-jam-masuk-line',
        renderFn: () => {
          const dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('emp-chart-date-filter'));
          return this.dashboard.employeeAbsenTab?.renderEmpRiwayatCharts(dateInput?.value || null);
        }
      },
      dash: {
        instanceKey: 'lineChartInstance',
        canvasId: 'chart-tren-line',
        renderFn: () => {
          const dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('dash-chart-date-filter'));
          return this.dashboard.dashboardTab?.renderCharts(dateInput?.value || null);
        }
      },
      riwayat: {
        instanceKey: 'riwayatLineChartInstance',
        canvasId: 'riwayat-chart-tren-line',
        renderFn: () => {
          const dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('riwayat-chart-date-filter'));
          return this.dashboard.riwayatTab?.renderRiwayatCharts(dateInput?.value || null);
        }
      },
      pegawai: {
        instanceKey: 'pegawaiLineChartInstance',
        canvasId: 'pegawai-chart-tren-line',
        renderFn: () => {
          const dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('pegawai-chart-date-filter'));
          return this.dashboard.pegawaiTab?.renderPegawaiChart(dateInput?.value || null);
        }
      },
      users: {
        instanceKey: 'usersLineChartInstance',
        canvasId: 'users-chart-tren-line',
        renderFn: () => {
          const dateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('users-chart-date-filter'));
          return this.dashboard.usersTab?.renderUsersChart(dateInput?.value || null);
        }
      }
    };

    const cfg = configMap[key];
    if (!cfg) return;

    const canvas = document.getElementById(cfg.canvasId);
    const wrapper = canvas?.parentElement;

    this._switchingSet.add(key);

    if (wrapper) {
      wrapper.classList.add('is-switching');
      await new Promise(resolve => setTimeout(resolve, 160));
    }

    // Hancurkan instance chart lama agar Chart.js dapat membuat tipe baru ('bar' <-> 'line')
    if (this.dashboard[cfg.instanceKey]) {
      try {
        this.dashboard[cfg.instanceKey].destroy();
      } catch (_) {}
      this.dashboard[cfg.instanceKey] = null;
    }

    try {
      await cfg.renderFn();
    } finally {
      if (wrapper) {
        requestAnimationFrame(() => {
          wrapper.classList.remove('is-switching');
        });
      }
      setTimeout(() => {
        this._switchingSet.delete(key);
      }, 520);
    }
  }

  /**
   * Pastikan Chart.js sudah siap sebelum render grafik
   * @returns {Promise<boolean>}
   */
  async ensureChartLoaded() {
    if (typeof window.Chart !== 'undefined') {
      return true;
    }
    try {
      await loadChartJs();
      if (typeof window.Chart !== 'undefined') {
        window.Chart.defaults.font.family = 'Inter, sans-serif';
        window.Chart.defaults.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        window.Chart.defaults.color = '#FFFFFF';
        if (window.Chart.defaults.plugins?.legend?.labels) {
          window.Chart.defaults.plugins.legend.labels.color = '#FFFFFF';
        }
        return true;
      }
    } catch (e) {
      console.error('[ChartService] Gagal memuat Chart.js:', e);
    }
    return false;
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
   */
  getLineTracePlugin() {
    return {
      id: 'smoothLineTracePlugin'
    };
  }

  /**
   * Batalkan semua transisi CSS reveal chart yang sedang berjalan
   * @param {Array<any>} [chartList]
   */
  cancelChartAnimations(chartList = null) {
    const charts = chartList || [
      this.dashboard.lineChartInstance,
      this.dashboard.pieChartInstance,
      this.dashboard.riwayatLineChartInstance,
      this.dashboard.riwayatPieChartInstance,
      this.dashboard.pegawaiLineChartInstance,
      this.dashboard.usersLineChartInstance,
      this.dashboard.empLineChartInstance,
      this.dashboard.empPieChartInstance
    ];
    charts.forEach(chart => {
      if (chart?.canvas?.parentElement) {
        const wrapper = chart.canvas.parentElement;
        if (typeof wrapper._revealCleanup === 'function') {
          wrapper._revealCleanup();
        }
      }
    });
  }

  /**
   * Hancurkan seluruh instance Chart.js saat logout atau pembersihan sesi total
   * @param {Array<string>} [keys]
   */
  destroyAllCharts(keys = null) {
    this.cancelChartAnimations();
    const chartKeys = keys || [
      'lineChartInstance',
      'pieChartInstance',
      'riwayatLineChartInstance',
      'riwayatPieChartInstance',
      'pegawaiLineChartInstance',
      'usersLineChartInstance',
      'empLineChartInstance',
      'empPieChartInstance'
    ];
    chartKeys.forEach(key => {
      if (this.dashboard[key]) {
        try {
          if (this.dashboard[key].canvas?.parentElement) {
            const wrapper = this.dashboard[key].canvas.parentElement;
            if (typeof wrapper._revealCleanup === 'function') {
              wrapper._revealCleanup();
            }
          }
          this.dashboard[key].destroy();
        } catch (e) {}
        this.dashboard[key] = null;
      }
    });
  }

  /**
   * Jalankan animasi reveal line chart dari kiri ke kanan yang digerakkan oleh GPU compositor
   * menggunakan CSS clip-path transition pada wrapper canvas (zero per-frame CPU canvas drawing).
   * @param {any} chart - Instance Chart.js
   * @param {number} duration - Durasi transisi dalam milidetik (default 1000ms)
   */
  startLineTraceAnimation(chart, duration = 1000) {
    if (!chart || !chart.canvas) return;

    if (chart._hasAnimated) {
      return;
    }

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
}
