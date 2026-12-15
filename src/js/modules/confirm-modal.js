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
      if (this.btnProceed) {
        if (type === 'danger') {
          this.btnProceed.className = 'h-10 px-6 text-xs font-bold rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center gap-2 shadow-lg shadow-red-900/30 transition-all cursor-pointer';
        } else {
          this.btnProceed.className = 'h-10 px-6 text-xs font-bold rounded-xl bg-white hover:bg-zinc-200 text-black flex items-center gap-2 shadow-md transition-all cursor-pointer';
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
