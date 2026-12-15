/**
 * Attendance Detail Modal Module
 * Menampilkan rincian data pegawai dan foto absensi masuk & pulang dalam format breakdown bersih.
 */

import { formatDateIndo, formatAbsenDateTime, formatTimeToAmPm, renderStatusBadge } from './utils.js';
import { ApiService } from '../api.js';

export class DetailModalController {
  constructor() {
    this.modal = null;
    this.activeObjectURLs = [];
    this.eventsBound = false;
    this._openSeq = 0;
  }

  ensureElements() {
    if (!this.modal) {
      let el = document.getElementById('attendance-modal');
      if (!el) {
        const tmpl = document.getElementById('template-attendance-modal');
        if (tmpl) {
          document.body.appendChild(tmpl.content.cloneNode(true));
          el = document.getElementById('attendance-modal');
          if (el) void el.offsetHeight;
        }
      }
      this.modal = el;
    }

    if (!this.eventsBound && this.modal) {
      this.eventsBound = true;
      const closeBtn = document.getElementById('btn-close-modal');
      const footerCloseBtn = document.getElementById('btn-modal-close-footer');

      closeBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        this.close();
      });
      footerCloseBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        this.close();
      });

      this.modal.addEventListener('click', (e) => {
        if (e.target === this.modal) this.close();
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.modal && this.modal.classList.contains('active')) {
          this.close();
        }
      });
    }
  }

  cleanupObjectURLs() {
    if (Array.isArray(this.activeObjectURLs) && this.activeObjectURLs.length > 0) {
      for (const url of this.activeObjectURLs) {
        try {
          URL.revokeObjectURL(url);
        } catch (e) {}
      }
      this.activeObjectURLs = [];
    }
  }

  registerObjectURL(url) {
    if (url && typeof url === 'string' && url.startsWith('blob:')) {
      this.activeObjectURLs.push(url);
    }
  }

  open(item, employee = null) {
    this.ensureElements();
    if (!this.modal || !item) return;

    const openSeq = ++this._openSeq;

    const nameEl = document.getElementById('modal-emp-name');
    const nipEl = document.getElementById('modal-emp-nip');
    const genderEl = document.getElementById('modal-emp-gender');
    const masukDateEl = document.getElementById('modal-att-masuk-tanggal');
    const pulangDateEl = document.getElementById('modal-att-pulang-tanggal');
    const statusEl = document.getElementById('modal-att-status');
    const jamMasukEl = document.getElementById('modal-jam-masuk');
    const jamPulangEl = document.getElementById('modal-jam-pulang');

    // Prioritaskan data peserta/pegawai milik item absensi (bukan user yang sedang login)
    const displayName = item.employee_name || item.name || employee?.name || 'Pegawai';
    const displayUsername = item.employee_username || item.username || employee?.username || '-';

    let displayGender = 'Laki-laki';
    const rawGender = item.gender || item.employee_gender || employee?.gender;
    if (rawGender === 'P' || rawGender === 'Perempuan') {
      displayGender = 'Perempuan';
    } else if (rawGender === 'L' || rawGender === 'Laki-laki') {
      displayGender = 'Laki-laki';
    }

    if (nameEl) nameEl.textContent = displayName;
    if (nipEl) nipEl.textContent = displayUsername;
    if (genderEl) genderEl.textContent = displayGender;

    // Bersihkan Object URLs sebelumnya
    this.cleanupObjectURLs();

    const isAbsent = (item.status_kehadiran || '').toLowerCase().includes('tidak') ||
      (item.status || '').toLowerCase().includes('tidak') ||
      ((!item.jam_absen_masuk || item.jam_absen_masuk === '-') && (!item.jam_absen_pulang || item.jam_absen_pulang === '-' || item.jam_absen_pulang === 'Belum Pulang'));

    if (isAbsent) {
      if (masukDateEl) masukDateEl.textContent = item.createdAt ? formatDateIndo(item.createdAt) : '-';
      if (pulangDateEl) pulangDateEl.textContent = '-';
      if (statusEl) statusEl.innerHTML = '<span class="status-tidak-hadir" style="color: #EF4444 !important; font-weight: 500;">Tidak Hadir</span>';
      if (jamMasukEl) jamMasukEl.textContent = '--';
      if (jamPulangEl) jamPulangEl.textContent = '--';
      this.renderSinglePhoto('modal-frame-foto-masuk', null, false);
      this.renderSinglePhoto('modal-frame-foto-pulang', null, false);
    } else {
      // Format Datetime untuk Tanggal Absen Masuk & Pulang
      const masukDateTime = formatAbsenDateTime(item.createdAt, item.jam_absen_masuk);
      let pulangDateTime = 'Belum Pulang';
      const hasPulang = Boolean(
        item.jam_absen_pulang &&
        item.jam_absen_pulang !== '-' &&
        item.jam_absen_pulang !== 'Belum' &&
        item.jam_absen_pulang !== 'Belum Pulang'
      );
      if (hasPulang) {
        pulangDateTime = formatAbsenDateTime(item.createdAt, item.jam_absen_pulang);
      }

      if (masukDateEl) masukDateEl.textContent = masukDateTime !== '-' ? masukDateTime : formatDateIndo(item.createdAt);
      if (pulangDateEl) pulangDateEl.textContent = pulangDateTime;
      if (statusEl) statusEl.innerHTML = renderStatusBadge(item.status_kehadiran || item.status);

      // Format Datetime untuk Header Foto
      if (jamMasukEl) jamMasukEl.textContent = masukDateTime !== '-' ? masukDateTime : '--';
      if (jamPulangEl) jamPulangEl.textContent = hasPulang ? pulangDateTime : '--';

      // Render Foto Absen Masuk
      if (item.foto_absen_masuk && (item.foto_absen_masuk.startsWith('blob:') || item.foto_absen_masuk.startsWith('data:image'))) {
        this.renderSinglePhoto('modal-frame-foto-masuk', item.foto_absen_masuk, false);
      } else if (item.id) {
        this.renderSinglePhoto('modal-frame-foto-masuk', null, true);
        ApiService.getAttendancePhoto(item.id, 'masuk')
          .then((blob) => {
            if (openSeq !== this._openSeq || !this.modal) return;
            if (blob && blob.size > 0) {
              const url = URL.createObjectURL(blob);
              this.registerObjectURL(url);
              this.renderSinglePhoto('modal-frame-foto-masuk', url, false);
            } else {
              this.renderSinglePhoto('modal-frame-foto-masuk', null, false);
            }
          })
          .catch(() => {
            if (openSeq !== this._openSeq || !this.modal) return;
            this.renderSinglePhoto('modal-frame-foto-masuk', null, false);
          });
      } else {
        this.renderSinglePhoto('modal-frame-foto-masuk', null, false);
      }

      // Render Foto Absen Pulang
      if (!hasPulang) {
        // Tidak ada absensi pulang, jangan fetch sama sekali
        this.renderSinglePhoto('modal-frame-foto-pulang', null, false);
      } else if (item.foto_absen_pulang && (item.foto_absen_pulang.startsWith('blob:') || item.foto_absen_pulang.startsWith('data:image'))) {
        this.renderSinglePhoto('modal-frame-foto-pulang', item.foto_absen_pulang, false);
      } else if (item.id) {
        this.renderSinglePhoto('modal-frame-foto-pulang', null, true);
        ApiService.getAttendancePhoto(item.id, 'pulang')
          .then((blob) => {
            if (openSeq !== this._openSeq || !this.modal) return;
            if (blob && blob.size > 0) {
              const url = URL.createObjectURL(blob);
              this.registerObjectURL(url);
              this.renderSinglePhoto('modal-frame-foto-pulang', url, false);
            } else {
              this.renderSinglePhoto('modal-frame-foto-pulang', null, false);
            }
          })
          .catch(() => {
            if (openSeq !== this._openSeq || !this.modal) return;
            this.renderSinglePhoto('modal-frame-foto-pulang', null, false);
          });
      } else {
        this.renderSinglePhoto('modal-frame-foto-pulang', null, false);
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
  }

  renderSinglePhoto(frameId, photoSrc, isLoading = false) {
    const frame = document.getElementById(frameId);
    if (!frame) return;

    if (isLoading) {
      frame.innerHTML = `
        <div class="photo-placeholder-loading h-full w-full flex flex-col items-center justify-center gap-2 text-zinc-400">
          <svg class="animate-spin h-6 w-6 text-zinc-400" viewBox="0 0 24 24" fill="none">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
          </svg>
          <span class="text-xs text-zinc-400">Memuat foto...</span>
        </div>
      `;
      return;
    }

    if (photoSrc && photoSrc !== 'assets/img/logokemenkum.png' && !photoSrc.includes('logokemenkum.png')) {
      frame.innerHTML = '';
      const img = document.createElement('img');
      img.decoding = 'async';
      img.src = photoSrc;
      img.alt = 'Foto Absen';
      img.className = 'photo-img w-full h-full object-cover';
      img.onerror = () => {
        frame.innerHTML = `
          <div class="photo-placeholder-empty h-full w-full flex items-center justify-center">
            <span class="text-sm font-medium text-zinc-400">Belum</span>
          </div>
        `;
      };
      frame.appendChild(img);
    } else {
      frame.innerHTML = `
        <div class="photo-placeholder-empty h-full w-full flex items-center justify-center">
          <span class="text-sm font-medium text-zinc-400">Belum</span>
        </div>
      `;
    }
  }

  updatePhotos(fotoMasuk, fotoPulang) {
    this.registerObjectURL(fotoMasuk);
    this.registerObjectURL(fotoPulang);
    this.renderSinglePhoto('modal-frame-foto-masuk', fotoMasuk, false);
    this.renderSinglePhoto('modal-frame-foto-pulang', fotoPulang, false);
  }

  close() {
    this._openSeq++;
    this.ensureElements();
    this.cleanupObjectURLs();
    if (this.modal) {
      this.modal.classList.remove('active');
      this.modal.style.removeProperty('display');
    }

    // Bebaskan memori bitmap dan GPU texture saat modal ditutup
    const frameMasuk = document.getElementById('modal-frame-foto-masuk');
    const framePulang = document.getElementById('modal-frame-foto-pulang');
    if (frameMasuk) {
      const img = frameMasuk.querySelector('img');
      if (img) img.src = '';
      frameMasuk.innerHTML = '';
    }
    if (framePulang) {
      const img = framePulang.querySelector('img');
      if (img) img.src = '';
      framePulang.innerHTML = '';
    }
    const imgMasuk = document.getElementById('modal-img-masuk');
    const imgPulang = document.getElementById('modal-img-pulang');
    if (imgMasuk) imgMasuk.src = '';
    if (imgPulang) imgPulang.src = '';
  }
}

export const detailModalController = new DetailModalController();
