/**
 * Controller untuk Modal Konfirmasi Custom (Native UI App)
 * Menggantikan dialog confirm/alert bawaan browser dengan antarmuka modern serasi tema dark mode.
 */

export class ConfirmModalController {
  constructor() {
    this.modal = null;
    this.titleEl = null;
    this.msgEl = null;
    this.btnCancel = null;
    this.btnClose = null;
    this.btnProceed = null;
    this.btnText = null;
    this.iconWrapper = null;
    this._activeResolver = null;
    this._listenersAttached = false;
  }

  ensureElements() {
    if (!this.modal) {
      this.modal = document.getElementById('confirm-delete-modal');
      this.titleEl = document.getElementById('confirm-delete-title');
      this.msgEl = document.getElementById('confirm-delete-message');
      this.btnCancel = document.getElementById('btn-cancel-confirm-delete');
      this.btnClose = document.getElementById('btn-close-confirm-modal');
      this.btnProceed = document.getElementById('btn-proceed-confirm-delete');
      this.btnText = document.getElementById('confirm-delete-btn-text');
      this.iconWrapper = document.getElementById('confirm-delete-icon-wrapper');

      if (this.modal && !this._listenersAttached) {
        this.btnCancel?.addEventListener('click', () => this.close(false));
        this.btnClose?.addEventListener('click', () => this.close(false));
        this.btnProceed?.addEventListener('click', () => this.close(true));
        this.modal.addEventListener('click', (e) => {
          if (e.target === this.modal) this.close(false);
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && this.modal?.classList.contains('active')) {
            this.close(false);
          }
        });
        this._listenersAttached = true;
      }
    }
  }

  /**
   * Tampilkan dialog konfirmasi custom
   * @param {Object} options
   * @param {string} options.title
   * @param {string} options.message
   * @param {string} [options.confirmText]
   * @param {string} [options.cancelText]
   * @param {'danger'|'warning'|'primary'} [options.type]
   * @returns {Promise<boolean>}
   */
  open({
    title = 'Hapus Data?',
    message = 'Apakah Anda yakin ingin menghapus data ini?',
    confirmText = 'Ya, Hapus',
    cancelText = 'Batal',
    type = 'danger'
  } = {}) {
    return new Promise((resolve) => {
      this.ensureElements();

      if (!this.modal) {
        // Fallback jika modal belum di-render
        resolve(window.confirm(message.replace(/<[^>]*>/g, '')));
        return;
      }

      if (this._activeResolver) {
        this._activeResolver(false);
      }
      this._activeResolver = resolve;

      if (this.titleEl) this.titleEl.textContent = title;
      if (this.msgEl) this.msgEl.innerHTML = message;
      if (this.btnText) this.btnText.textContent = confirmText;
      if (this.btnCancel) this.btnCancel.textContent = cancelText;

      // Styling icon & tombol sesuai tipe
      const trashSvg = `
        <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 6h18"></path>
          <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
          <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
          <line x1="10" y1="11" x2="10" y2="17"></line>
          <line x1="14" y1="11" x2="14" y2="17"></line>
        </svg>
      `;
      const primarySvg = `
        <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <polyline points="12 8 12 12 14 14"></polyline>
        </svg>
      `;

      if (this.iconWrapper) {
        if (type === 'danger') {
          this.iconWrapper.className = 'w-12 h-12 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 flex items-center justify-center shrink-0';
          this.iconWrapper.innerHTML = trashSvg;
        } else {
          this.iconWrapper.className = 'w-12 h-12 rounded-xl bg-[#121214] border border-[#27272A] text-white flex items-center justify-center shrink-0';
          this.iconWrapper.innerHTML = primarySvg;
        }
      }

      if (this.btnProceed) {
        const proceedSvg = this.btnProceed.querySelector('svg');
        if (type === 'danger') {
          this.btnProceed.className = 'h-10 px-6 text-xs font-bold rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center gap-2 shadow-lg shadow-red-900/30 transition-all cursor-pointer';
          if (proceedSvg) {
            proceedSvg.setAttribute('class', 'w-4 h-4 text-white');
            proceedSvg.innerHTML = '<path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>';
          }
        } else if (type === 'warning') {
          this.btnProceed.className = 'h-10 px-6 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-400 text-[#09090B] flex items-center gap-2 shadow-md transition-all cursor-pointer';
          if (proceedSvg) {
            proceedSvg.setAttribute('class', 'w-4 h-4 text-[#09090B]');
            proceedSvg.innerHTML = '<polyline points="20 6 9 17 4 12"></polyline>';
          }
        } else {
          this.btnProceed.className = 'h-10 px-6 text-xs font-bold rounded-xl bg-white hover:bg-zinc-200 text-black flex items-center gap-2 shadow-md transition-all cursor-pointer';
          if (proceedSvg) {
            proceedSvg.setAttribute('class', 'w-4 h-4 text-black');
            proceedSvg.innerHTML = '<polyline points="20 6 9 17 4 12"></polyline>';
          }
        }
      }

      // Pastikan gaya display inline bersih dan aktifkan flex
      this.modal.style.removeProperty('display');
      this.modal.style.display = 'flex';

      // Paksa kalkulasi gaya awal (reflow) sebelum mengaktifkan transisi
      void this.modal.offsetHeight;
      const card = this.modal.querySelector('.modal-card');
      if (card) void card.offsetHeight;

      requestAnimationFrame(() => {
        if (this.modal) this.modal.classList.add('active');
      });
    });
  }

  close(result) {
    if (this.modal) {
      this.modal.classList.remove('active');
      this.modal.style.removeProperty('display');
    }
    if (this._activeResolver) {
      const resolve = this._activeResolver;
      this._activeResolver = null;
      resolve(Boolean(result));
    }
  }
}

export const confirmModalController = new ConfirmModalController();
export const showConfirmModal = (opts) => confirmModalController.open(opts);
