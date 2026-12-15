/**
 * Management Hari Tab Module
 * Mengelola hari libur nasional / instansi pada database SQLite:
 * - 1 Stat Card (Total Hari Libur)
 * - Preview UI Kalender interaktif (klik tanggal -> popover dropdown terapkan/hapus hari libur + input deskripsi)
 * - Tabel daftar hari libur (No, Tanggal, Description, Aksi)
 */

import { ApiService } from '../api.js';
import { escapeHtml } from '../modules/utils.js';
import { renderPaginationControls } from '../modules/pagination.js';
import { Toast } from '../modules/toast.js';

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export class ManagementHariTab {
  /**
   * @param {any} dashboardController
   */
  constructor(dashboardController) {
    this.dashboard = dashboardController;
    const now = new Date();
    this.calendarYear = now.getFullYear();
    this.calendarMonth = now.getMonth();
    this.page = 1;
    this.limit = 10;
    this.selectedDateKey = null;
    this.selectedAction = 'apply';
    this._eventsBound = false;
  }

  /**
   * Muat seluruh data hari libur dari SQLite
   */
  async loadHolidays() {
    this.bindEvents();
    const res = await ApiService.getHolidays();
    const list = (res && res.success && Array.isArray(res.data)) ? res.data : [];
    this.dashboard.holidaysCache = list;
    this.dashboard.holidaysMap = new Map(list.map(item => [String(item.tanggal).slice(0, 10), item]));

    this.updateStatCard();
    this.renderCalendar();
    this.renderTable();
  }

  /**
   * Perbarui 1 Stat Card: Total Hari Libur
   */
  updateStatCard() {
    const el = document.getElementById('mgmt-stat-total-libur');
    if (el) {
      const total = Array.isArray(this.dashboard.holidaysCache) ? this.dashboard.holidaysCache.length : 0;
      el.textContent = String(total);
    }
  }

  /**
   * Pasang event listener untuk kalender, popover, dan tabel
   */
  bindEvents() {
    if (this._eventsBound) return;
    this._eventsBound = true;

    const btnPrev = document.getElementById('btn-mgmt-cal-prev');
    const btnNext = document.getElementById('btn-mgmt-cal-next');
    const btnToday = document.getElementById('btn-mgmt-cal-today');
    const gridEl = document.getElementById('mgmt-calendar-days-grid');
    const popover = document.getElementById('mgmt-cal-popover');
    const btnSave = document.getElementById('btn-mgmt-popover-save');
    const btnCancel = document.getElementById('btn-mgmt-popover-cancel');
    const tbody = document.getElementById('mgmt-hari-tbody');

    if (btnPrev) {
      btnPrev.addEventListener('click', (e) => {
        e.preventDefault();
        this.closePopover();
        this.calendarMonth--;
        if (this.calendarMonth < 0) {
          this.calendarMonth = 11;
          this.calendarYear--;
        }
        this.renderCalendar();
      });
    }

    if (btnNext) {
      btnNext.addEventListener('click', (e) => {
        e.preventDefault();
        this.closePopover();
        this.calendarMonth++;
        if (this.calendarMonth > 11) {
          this.calendarMonth = 0;
          this.calendarYear++;
        }
        this.renderCalendar();
      });
    }

    if (btnToday) {
      btnToday.addEventListener('click', (e) => {
        e.preventDefault();
        this.closePopover();
        const now = new Date();
        this.calendarYear = now.getFullYear();
        this.calendarMonth = now.getMonth();
        this.renderCalendar();
      });
    }

    if (gridEl) {
      gridEl.addEventListener('click', (e) => {
        const cell = /** @type {HTMLElement|null} */ (e.target)?.closest('.mgmt-cal-day-btn');
        if (!cell) return;
        e.preventDefault();
        e.stopPropagation();
        const dateKey = cell.getAttribute('data-date');
        if (!dateKey) return;
        this.openPopoverForDate(dateKey, cell);
      });
    }

    if (popover) {
      popover.addEventListener('click', (e) => {
        e.stopPropagation();
        const opt = /** @type {HTMLElement|null} */ (e.target)?.closest('.mgmt-popover-action-opt');
        if (opt) {
          const action = opt.getAttribute('data-action') || 'apply';
          this.setPopoverAction(action);
        }
      });
    }

    if (btnCancel) {
      btnCancel.addEventListener('click', (e) => {
        e.preventDefault();
        this.closePopover();
      });
    }

    if (btnSave) {
      btnSave.addEventListener('click', async (e) => {
        e.preventDefault();
        await this.handleSavePopover();
      });
    }

    const descInput = document.getElementById('mgmt-popover-desc-input');
    if (descInput) {
      descInput.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          await this.handleSavePopover();
        }
      });
    }

    if (tbody) {
      tbody.addEventListener('click', async (e) => {
        const editBtn = /** @type {HTMLElement|null} */ (e.target)?.closest('.btn-edit-holiday');
        if (editBtn) {
          e.preventDefault();
          e.stopPropagation();
          const tanggal = editBtn.getAttribute('data-tanggal');
          if (tanggal) {
            const [y, m] = tanggal.split('-').map(Number);
            if (y && m) {
              this.calendarYear = y;
              this.calendarMonth = m - 1;
              this.renderCalendar();
            }
            const cell = document.querySelector(`.mgmt-cal-day-btn[data-date="${tanggal}"]`);
            if (cell) {
              this.openPopoverForDate(tanggal, /** @type {HTMLElement} */ (cell));
            }
          }
          return;
        }

        const delBtn = /** @type {HTMLElement|null} */ (e.target)?.closest('.btn-delete-holiday');
        if (!delBtn) return;
        e.preventDefault();
        const tanggal = delBtn.getAttribute('data-tanggal');
        if (tanggal) {
          await this.handleDeleteHoliday(tanggal);
        }
      });
    }

    document.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement|null} */ (e.target);
      if (target && !target.closest('#mgmt-cal-popover') && !target.closest('.mgmt-cal-day-btn')) {
        this.closePopover();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closePopover();
      }
    });
  }

  /**
   * Set mode popover ('apply' jika belum libur, 'remove' jika sudah libur)
   * @param {string} action
   */
  setPopoverAction(action = 'apply') {
    this.selectedAction = action === 'remove' ? 'remove' : 'apply';
    const descGroup = document.getElementById('mgmt-popover-desc-group');
    const saveBtn = document.getElementById('btn-mgmt-popover-save');
    if (descGroup) {
      descGroup.style.display = this.selectedAction === 'remove' ? 'none' : 'flex';
    }
    if (saveBtn) {
      if (this.selectedAction === 'remove') {
        saveBtn.textContent = 'Hapus Libur';
        saveBtn.className = 'h-7 px-3 rounded-lg bg-red-500 hover:bg-red-600 text-white text-[11px] font-bold cursor-pointer transition-colors';
        saveBtn.style.backgroundColor = '#EF4444';
        saveBtn.style.color = '#FFFFFF';
      } else {
        saveBtn.textContent = 'Terapkan';
        saveBtn.className = 'h-7 px-3 rounded-lg bg-white hover:bg-zinc-200 text-black text-[11px] font-bold cursor-pointer transition-colors';
        saveBtn.style.backgroundColor = '';
        saveBtn.style.color = '';
      }
    }
  }

  /**
   * Buka popover dropdown pada tanggal kalender yang diklik
   * @param {string} dateKey YYYY-MM-DD
   * @param {HTMLElement} anchorEl
   */
  openPopoverForDate(dateKey, anchorEl) {
    const popover = document.getElementById('mgmt-cal-popover');
    const dateLabel = document.getElementById('mgmt-popover-date-label');
    const descInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mgmt-popover-desc-input'));
    const cardEl = document.querySelector('.mgmt-calendar-card');
    if (!popover || !cardEl) return;

    this.selectedDateKey = dateKey;
    const existing = this.dashboard.holidaysMap?.get(dateKey) || null;

    if (dateLabel) {
      const [y, m, d] = dateKey.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      dateLabel.textContent = `${DAY_NAMES[dt.getDay()]}, ${d} ${MONTH_NAMES[m - 1]} ${y}`;
    }

    if (descInput) {
      descInput.value = existing?.description || '';
    }

    // Jika tanggal sudah libur -> langsung mode 'Hapus Libur' (merah), jika belum -> mode 'Terapkan'
    this.setPopoverAction(existing ? 'remove' : 'apply');

    // Posisikan popover tepat di dekat sel tanggal yang diklik di dalam card
    const cardRect = cardEl.getBoundingClientRect();
    const cellRect = anchorEl.getBoundingClientRect();
    const popWidth = 264;
    let left = cellRect.left - cardRect.left + (cellRect.width / 2) - (popWidth / 2);
    left = Math.max(12, Math.min(left, cardRect.width - popWidth - 12));
    let top = cellRect.bottom - cardRect.top + 8;

    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
    popover.classList.add('is-open');

    if (descInput && !existing) {
      setTimeout(() => descInput.focus(), 60);
    }
  }

  closePopover() {
    const popover = document.getElementById('mgmt-cal-popover');
    if (popover) {
      popover.classList.remove('is-open');
    }
    this.selectedDateKey = null;
  }

  async handleSavePopover() {
    if (!this.selectedDateKey) return;
    const dateKey = this.selectedDateKey;
    const descInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mgmt-popover-desc-input'));
    const description = (descInput?.value || '').trim();

    if (this.selectedAction === 'remove') {
      await this.handleDeleteHoliday(dateKey);
      this.closePopover();
      return;
    }

    if (!description) {
      Toast.fire({ icon: 'warning', title: 'Masukkan deskripsi hari libur terlebih dahulu.' });
      descInput?.focus();
      return;
    }

    const res = await ApiService.upsertHoliday(dateKey, description);
    if (res && res.success) {
      this.closePopover();
      await this.loadHolidays();
      Toast.fire({ icon: 'success', title: `Hari libur ${dateKey} berhasil diterapkan.` });
    } else {
      Toast.fire({ icon: 'error', title: res?.error || 'Gagal menyimpan hari libur.' });
    }
  }

  async handleDeleteHoliday(tanggal) {
    const res = await ApiService.deleteHoliday(tanggal);
    if (res && res.success) {
      await this.loadHolidays();
      Toast.fire({ icon: 'success', title: `Hari libur ${tanggal} dihapus.` });
    } else {
      Toast.fire({ icon: 'error', title: res?.error || 'Gagal menghapus hari libur.' });
    }
  }

  /**
   * Render preview kalender Management Hari
   */
  renderCalendar() {
    const monthLabelEl = document.getElementById('mgmt-calendar-month-label');
    const gridEl = document.getElementById('mgmt-calendar-days-grid');
    if (!gridEl) return;

    if (monthLabelEl) {
      monthLabelEl.textContent = `${MONTH_NAMES[this.calendarMonth]} ${this.calendarYear}`;
    }

    const holidaysMap = this.dashboard.holidaysMap || new Map();
    const firstDayDate = new Date(this.calendarYear, this.calendarMonth, 1);
    const totalDaysInMonth = new Date(this.calendarYear, this.calendarMonth + 1, 0).getDate();
    const firstDayOfWeek = firstDayDate.getDay();
    const startOffset = (firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1);
    const todayStr = this.dashboard.getTodayDateString ? this.dashboard.getTodayDateString() : new Date().toISOString().slice(0, 10);

    let cellsHtml = '';
    for (let i = 0; i < startOffset; i++) {
      cellsHtml += `<div class="cal-day-cell cal-day-empty w-full aspect-square pointer-events-none" aria-hidden="true"></div>`;
    }

    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dStr = String(d).padStart(2, '0');
      const mStr = String(this.calendarMonth + 1).padStart(2, '0');
      const dateKey = `${this.calendarYear}-${mStr}-${dStr}`;
      const holiday = holidaysMap.get(dateKey);
      const isToday = dateKey === todayStr;

      let cellClass = 'cal-day-neutral hover:bg-white/10';
      let tooltip = `${d} ${MONTH_NAMES[this.calendarMonth]} ${this.calendarYear}`;
      if (holiday) {
        cellClass = 'cal-day-libur';
        tooltip += ` • Libur: ${holiday.description || '-'}`;
      } else if (isToday) {
        cellClass = 'cal-day-today';
        tooltip += ' • Hari Ini (Klik untuk atur libur)';
      } else {
        tooltip += ' • Klik untuk atur hari libur';
      }

      const holidayDescAttr = holiday
        ? `data-holiday-desc="${escapeHtml(holiday.description || 'Hari Libur')}"`
        : '';
      const titleAttr = holiday ? '' : `title="${escapeHtml(tooltip)}"`;

      cellsHtml += `
        <button type="button" data-date="${dateKey}" class="mgmt-cal-day-btn cal-day-cell ${cellClass} w-full aspect-square rounded-xl flex items-center justify-center text-xs cursor-pointer" ${holidayDescAttr} ${titleAttr}>
          <span>${d}</span>
        </button>
      `;
    }

    const remainingCells = (7 - ((startOffset + totalDaysInMonth) % 7)) % 7;
    for (let n = 0; n < remainingCells; n++) {
      cellsHtml += `<div class="cal-day-cell cal-day-empty w-full aspect-square pointer-events-none" aria-hidden="true"></div>`;
    }

    gridEl.innerHTML = cellsHtml;
  }

  /**
   * Render tabel daftar hari libur (No, Tanggal, Description, Aksi) dengan pagination
   */
  renderTable() {
    const tbody = document.getElementById('mgmt-hari-tbody');
    if (!tbody) return;

    const list = Array.isArray(this.dashboard.holidaysCache) ? this.dashboard.holidaysCache : [];
    const totalRecords = list.length;
    const limit = this.limit || 10;
    const totalPages = Math.max(1, Math.ceil(totalRecords / limit));
    const currentPage = Math.max(1, Math.min(this.page || 1, totalPages));
    this.page = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="4" style="text-align: center; padding: 36px; color: var(--text-subtitle);">
            Belum ada hari libur yang diterapkan. Klik tanggal pada kalender di atas untuk menambahkan hari libur.
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'mgmt-hari-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'hari libur',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.limit = newLimit;
          this.page = 1;
          this.renderTable();
        }
      });
      return;
    }

    const offset = (currentPage - 1) * limit;
    const paginatedList = list.slice(offset, offset + limit);

    tbody.innerHTML = paginatedList.map((item, idx) => `
      <tr>
        <td style="font-weight: 600; width: 56px; text-align: center;">${offset + idx + 1}</td>
        <td><span class="td-tabular-sm font-semibold" style="color: var(--text-title);">${escapeHtml(item.tanggal)}</span></td>
        <td><span style="color: var(--text-title);">${escapeHtml(item.description || '-')}</span></td>
        <td class="col-action" style="width: 100px; text-align: center;">
          <div class="action-wrap flex items-center justify-center gap-1.5">
            <button type="button" class="btn-action-icon btn-edit-holiday" data-tanggal="${escapeHtml(item.tanggal)}" title="Edit Hari Libur" aria-label="Edit Hari Libur">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-edit"/></svg>
            </button>
            <button type="button" class="btn-action-icon btn-action-delete btn-delete-holiday" data-tanggal="${escapeHtml(item.tanggal)}" title="Hapus Hari Libur" aria-label="Hapus Hari Libur">
              <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-trash"/></svg>
            </button>
          </div>
        </td>
      </tr>
    `).join('');

    renderPaginationControls({
      container: 'mgmt-hari-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'hari libur',
      onPageChange: (newPage) => {
        this.page = newPage;
        this.renderTable();
      },
      onPageSizeChange: (newLimit) => {
        this.limit = newLimit;
        this.page = 1;
        this.renderTable();
      }
    });
  }
}
