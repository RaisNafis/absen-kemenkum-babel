/**
 * Attendance Detail Modal Module
 * Menampilkan rincian data pegawai dan foto absensi masuk & pulang dalam format breakdown bersih.
 */

import { formatDateIndo, formatAbsenDateTime, formatTimeToAmPm, renderStatusBadge } from './utils.js';

export class DetailModalController {
  constructor() {
    this.modal = null;
  }

  ensureElements() {
    this.modal = document.getElementById('attendance-modal');
  }

  open(item, employee = null) {
    this.ensureElements();
    if (!this.modal || !item) return;

    const nameEl = document.getElementById('modal-emp-name');
    const nipEl = document.getElementById('modal-emp-nip');
    const genderEl = document.getElementById('modal-emp-gender');
    const masukDateEl = document.getElementById('modal-att-masuk-tanggal');
    const pulangDateEl = document.getElementById('modal-att-pulang-tanggal');
    const statusEl = document.getElementById('modal-att-status');

    const displayName = employee?.name || item.employee_name || 'Muhammad Rais Annafis';
    const displayUsername = employee?.username || item.employee_username || 'rais';

    let displayGender = 'Laki-laki';
    const rawGender = employee?.gender || item.gender;
    if (rawGender === 'P' || rawGender === 'Perempuan') {
      displayGender = 'Perempuan';
    } else if (rawGender === 'L' || rawGender === 'Laki-laki') {
      displayGender = 'Laki-laki';
    }

    if (nameEl) nameEl.textContent = displayName;
    if (nipEl) nipEl.textContent = displayUsername;
    if (genderEl) genderEl.textContent = displayGender;

    // Format Datetime untuk Tanggal Absen Masuk & Pulang
    const masukDateTime = formatAbsenDateTime(item.createdAt, item.jam_absen_masuk);
    let pulangDateTime = 'Belum';
    if (item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang') {
      pulangDateTime = formatAbsenDateTime(item.createdAt, item.jam_absen_pulang);
    }

    if (masukDateEl) masukDateEl.textContent = masukDateTime !== '-' ? masukDateTime : formatDateIndo(item.createdAt);
    if (pulangDateEl) pulangDateEl.textContent = pulangDateTime;
    if (statusEl) statusEl.textContent = renderStatusBadge(item.status_kehadiran);

    // Format Datetime untuk Header Foto
    const jamMasukEl = document.getElementById('modal-jam-masuk');
    if (jamMasukEl) jamMasukEl.textContent = masukDateTime !== '-' ? masukDateTime : '--';

    const jamPulangEl = document.getElementById('modal-jam-pulang');
    if (jamPulangEl) jamPulangEl.textContent = pulangDateTime;

    this.renderSinglePhoto('modal-frame-foto-masuk', item.foto_absen_masuk, Boolean(item._loadingPhotos));
    this.renderSinglePhoto('modal-frame-foto-pulang', item.foto_absen_pulang, Boolean(item._loadingPhotos));

    this.modal.classList.add('active');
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
      frame.innerHTML = `<img src="${photoSrc}" alt="Foto Absen" class="photo-img w-full h-full object-cover">`;
    } else {
      frame.innerHTML = `
        <div class="photo-placeholder-empty h-full w-full flex items-center justify-center">
          <span class="text-sm font-medium text-zinc-400">Belum</span>
        </div>
      `;
    }
  }

  updatePhotos(fotoMasuk, fotoPulang) {
    this.renderSinglePhoto('modal-frame-foto-masuk', fotoMasuk, false);
    this.renderSinglePhoto('modal-frame-foto-pulang', fotoPulang, false);
  }

  close() {
    this.ensureElements();
    if (this.modal) this.modal.classList.remove('active');
  }
}

export const detailModalController = new DetailModalController();
