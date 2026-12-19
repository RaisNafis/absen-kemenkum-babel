/**
 * Face Detector Tab Module
 * Mengelola stat card (Total Employee, Total Photos), proses Enroll dataset foto -> enroll.dat
 * dengan progress bar realtime + circle spinner, tabel isi enroll.dat + modal plain text embedding,
 * serta modal Coba Deteksi Muka (live kamera + overlay SCRFD & EdgeFace).
 */

import { ApiService } from '../api.js';
import { isAutoAbsenTabEnabled, setAutoAbsenTabEnabled } from '../modules/auth-tabs.js';
import { cameraService } from '../modules/camera.js';
import { showConfirmModal } from '../modules/confirm-modal.js';
import { renderPaginationControls } from '../modules/pagination.js';
import { escapeHtml } from '../modules/utils.js';

export class FaceDetectorTab {
  constructor(dashboard) {
    this.dashboard = dashboard;
    this.people = [];
    this.page = 1;
    this.limit = 10;
    this.employees = [];
    this.isEnrolling = false;
    this.isDetectingModalOpen = false;
    this.detectLoopTimer = null;
    this.detectInFlight = false;
    this.isRegisterModalOpen = false;
    this.registerLoopTimer = null;
    this.registerInFlight = false;
    this.capturedRegisterDataUrl = null;
    this.capturedRegisterReview = null;
    this.offscreenCanvas = null;
    this.unlistenProgress = null;
    this.bound = false;
  }

  bindEvents() {
    if (this.bound) return;
    this.bound = true;

    const btnEnroll = document.getElementById('btn-face-enroll');
    if (btnEnroll) {
      btnEnroll.addEventListener('click', () => this.handleEnrollClick());
    }

    const btnTest = document.getElementById('btn-face-test-detect');
    if (btnTest) {
      btnTest.addEventListener('click', () => this.openTestDetectModal());
    }

    const btnCloseEmb = document.getElementById('btn-close-face-embedding-modal');
    const btnDoneEmb = document.getElementById('btn-done-face-embedding');
    const btnCopyEmb = document.getElementById('btn-copy-face-embedding');
    const embModal = document.getElementById('face-embedding-modal');

    if (btnCloseEmb) btnCloseEmb.addEventListener('click', () => this.closeEmbeddingModal());
    if (btnDoneEmb) btnDoneEmb.addEventListener('click', () => this.closeEmbeddingModal());
    if (embModal) {
      embModal.addEventListener('click', (e) => {
        if (e.target === embModal) this.closeEmbeddingModal();
      });
    }
    if (btnCopyEmb) {
      btnCopyEmb.addEventListener('click', async () => {
        const ta = document.getElementById('face-embedding-plaintext');
        if (!ta) return;
        try {
          await navigator.clipboard.writeText(ta.value);
          this.setCopyEmbeddingFeedback(btnCopyEmb, true);
        } catch (_) {
          ta.select();
        }
      });
    }

    const btnCloseDetect = document.getElementById('btn-close-face-detect-modal');
    const btnDoneDetect = document.getElementById('btn-done-face-detect-modal');
    const detectModal = document.getElementById('face-detect-test-modal');

    if (btnCloseDetect) btnCloseDetect.addEventListener('click', () => this.closeTestDetectModal());
    if (btnDoneDetect) btnDoneDetect.addEventListener('click', () => this.closeTestDetectModal());
    if (detectModal) {
      detectModal.addEventListener('click', (e) => {
        if (e.target === detectModal) this.closeTestDetectModal();
      });
    }

    const btnRegisterPhoto = document.getElementById('btn-face-register-photo');
    const btnCloseReg = document.getElementById('btn-close-face-register-modal');
    const regModal = document.getElementById('face-register-photo-modal');
    const pickerTrigger = document.getElementById('face-emp-picker-trigger');
    const pickerSearch = document.getElementById('face-emp-search-input');
    const btnRegCapture = document.getElementById('btn-face-register-capture');
    const btnRegRetake = document.getElementById('btn-face-register-retake');
    const btnRegSave = document.getElementById('btn-face-register-save');

    if (btnRegisterPhoto) btnRegisterPhoto.addEventListener('click', () => this.openRegisterPhotoModal());
    if (btnCloseReg) btnCloseReg.addEventListener('click', () => this.closeRegisterPhotoModal());
    if (regModal) {
      regModal.addEventListener('click', (e) => {
        if (e.target === regModal) this.closeRegisterPhotoModal();
      });
    }
    if (pickerTrigger) {
      pickerTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleEmployeePicker();
      });
    }
    if (pickerSearch) {
      pickerSearch.addEventListener('input', () => {
        this.renderEmployeePickerList(pickerSearch.value);
      });
      pickerSearch.addEventListener('click', (e) => e.stopPropagation());
    }
    document.addEventListener('click', (e) => {
      const picker = document.getElementById('face-emp-picker');
      if (picker && !picker.contains(e.target)) {
        this.closeEmployeePicker();
      }
    });
    if (btnRegCapture) btnRegCapture.addEventListener('click', () => this.captureRegisterPhoto());
    if (btnRegRetake) btnRegRetake.addEventListener('click', () => this.resetRegisterCaptureState());
    if (btnRegSave) btnRegSave.addEventListener('click', () => this.saveRegisterPhoto());

    const btnClearTerm = document.getElementById('btn-face-terminal-clear');
    if (btnClearTerm) {
      btnClearTerm.addEventListener('click', () => this.clearTerminalLogs());
    }

    const toggleAutoAbsen = document.getElementById('face-toggle-auto-absen');
    if (toggleAutoAbsen) {
      toggleAutoAbsen.checked = isAutoAbsenTabEnabled();
      toggleAutoAbsen.addEventListener('change', () => {
        setAutoAbsenTabEnabled(toggleAutoAbsen.checked);
      });
    }
  }

  async loadSummary() {
    this.bindEvents();
    const toggleAutoAbsen = document.getElementById('face-toggle-auto-absen');
    if (toggleAutoAbsen) {
      toggleAutoAbsen.checked = isAutoAbsenTabEnabled();
    }
    await this.ensureEnrollListeners();
    const [res, jobRes] = await Promise.all([
      ApiService.getFaceDetectorSummary(),
      ApiService.getEnrollJobStatus(),
    ]);
    if (!res?.success || !res.data) {
      this.renderTable([]);
    } else {
      this.applySummary(res.data);
    }
    if (jobRes?.success && jobRes.data) {
      this.syncEnrollJobState(jobRes.data);
    }
  }

  async ensureEnrollListeners() {
    const tauriListen = window.__TAURI__?.event?.listen;
    if (typeof tauriListen !== 'function') return;

    if (!this.unlistenProgress) {
      try {
        this.unlistenProgress = await tauriListen('face-enroll-progress', (event) => {
          const p = event?.payload || {};
          const msg = p.filename ? `${p.status} (${p.filename})` : p.status;
          this.updateEnrollProgress(p.percent ?? 0);
          if (msg) this.appendTerminalLog(msg);
        });
      } catch (err) {
        console.warn('[FaceDetectorTab] Gagal listen progress:', err);
      }
    }

    if (!this.unlistenFinished) {
      try {
        this.unlistenFinished = await tauriListen('face-enroll-finished', (event) => {
          const payload = event?.payload || {};
          this.isEnrolling = false;
          this.setEnrollButtonLoading(false);
          this.hideEnrollProgress();

          if (payload.success && payload.summary) {
            this.applySummary(payload.summary);
            window.Swal?.fire({
              toast: true,
              position: 'bottom-end',
              icon: 'success',
              title: `Enroll selesai (${payload.summary.enrolled_count} pegawai)`,
              showConfirmButton: false,
              timer: 2600,
            });
          } else if (payload.cancelled) {
            this.appendTerminalLog('STOP: Proses enroll dihentikan.');
            window.Swal?.fire({
              toast: true,
              position: 'bottom-end',
              icon: 'info',
              title: 'Proses enroll dihentikan.',
              showConfirmButton: false,
              timer: 2200,
            });
          } else {
            window.Swal?.fire({
              icon: 'error',
              title: 'Gagal Enroll',
              text: payload.error || 'Terjadi kesalahan saat memproses dataset foto.',
            });
          }
        });
      } catch (err) {
        console.warn('[FaceDetectorTab] Gagal listen finished:', err);
      }
    }
  }

  syncEnrollJobState(job) {
    const logsEl = document.getElementById('face-enroll-terminal-logs');
    if (logsEl && Array.isArray(job.logs) && job.logs.length > 0) {
      logsEl.innerHTML = '';
      for (const rawLine of job.logs) {
        const line = document.createElement('div');
        line.className = 'text-zinc-300';
        line.textContent = String(rawLine).replace(/^>\s*/, '');
        logsEl.appendChild(line);
      }
      logsEl.scrollTop = logsEl.scrollHeight;
    }

    this.isEnrolling = Boolean(job.running);
    this.setEnrollButtonLoading(this.isEnrolling);
    if (this.isEnrolling) {
      this.updateEnrollProgress(job.percent ?? 0);
    } else {
      this.hideEnrollProgress();
    }
  }

  applySummary(data) {
    const elEmp = document.getElementById('face-stat-total-employees');
    const elPhotos = document.getElementById('face-stat-total-photos');
    const elDetector = document.getElementById('face-stat-detector-model');
    const elEmbedder = document.getElementById('face-stat-embedder-model');
    const elPathInfo = document.getElementById('face-enroll-path-info');

    if (elEmp) elEmp.textContent = String(data.total_employees ?? 0);
    if (elPhotos) elPhotos.textContent = String(data.total_photos ?? 0);
    if (elDetector && data.detector_model) {
      elDetector.textContent = data.detector_model;
      elDetector.title = data.detector_model;
    }
    if (elEmbedder && data.embedder_model) {
      elEmbedder.textContent = data.embedder_model;
      elEmbedder.title = data.embedder_model;
    }
    if (elPathInfo) {
      elPathInfo.textContent = 'Daftar identitas wajah yang tersimpan di face_detector.dat';
    }

    this.employees = Array.isArray(data.employees) ? data.employees : [];
    this.populateEmployeeSelect();
    this.people = Array.isArray(data.people) ? data.people : [];
    this.renderTable(this.people);
  }

  populateEmployeeSelect() {
    const hiddenInput = document.getElementById('face-register-employee-select');
    if (!hiddenInput) return;

    const currentVal = hiddenInput.value;
    const exists = currentVal && this.employees.some((e) => String(e.id) === String(currentVal));
    if (!exists) {
      hiddenInput.value = this.employees.length > 0 ? String(this.employees[0].id) : '';
    }

    this.updateEmployeePickerLabel();
    this.renderEmployeePickerList('');
    this.updateRegisterFilePreview();
  }

  updateEmployeePickerLabel() {
    const hiddenInput = document.getElementById('face-register-employee-select');
    const labelEl = document.getElementById('face-emp-picker-label');
    if (!hiddenInput || !labelEl) return;

    const emp = this.employees.find((e) => String(e.id) === String(hiddenInput.value));
    if (!emp) {
      labelEl.textContent = '-- Pilih Employee --';
      return;
    }
    const namePart = emp.name || emp.username || `Employee ${emp.id}`;
    labelEl.textContent = `${namePart} (#${emp.id})`;
  }

  renderEmployeePickerList(query = '') {
    const listEl = document.getElementById('face-emp-option-list');
    const hiddenInput = document.getElementById('face-register-employee-select');
    if (!listEl || !hiddenInput) return;

    const q = String(query || '').trim().toLowerCase();
    const filtered = this.employees.filter((emp) => {
      if (!q) return true;
      const idHash = `#${emp.id}`;
      return (
        idHash.includes(q) ||
        String(emp.id).includes(q) ||
        (emp.name || '').toLowerCase().includes(q) ||
        (emp.username || '').toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="px-3 py-4 text-center text-[11px] text-[#A1A1AA]">Tidak ada employee ditemukan.</div>';
      return;
    }

    const selectedId = String(hiddenInput.value || '');
    listEl.innerHTML = filtered
      .map((emp) => {
        const isSelected = String(emp.id) === selectedId;
        const namePart = emp.name || emp.username || `Employee ${emp.id}`;
        return `
          <button
            type="button"
            role="option"
            aria-selected="${isSelected ? 'true' : 'false'}"
            data-emp-id="${emp.id}"
            class="face-emp-option w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
              isSelected ? 'bg-[#18181B] text-white' : 'text-zinc-300 hover:bg-[#141418] hover:text-white'
            }"
          >
            <div class="flex flex-col min-w-0">
              <span class="text-xs font-semibold truncate">${escapeHtml(namePart)}</span>
              <span class="text-[11px] font-mono text-[#A1A1AA] truncate">#${emp.id}</span>
            </div>
            ${
              isSelected
                ? '<svg class="w-4 h-4 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>'
                : ''
            }
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('.face-emp-option').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const empId = btn.getAttribute('data-emp-id') || '';
        hiddenInput.value = empId;
        this.updateEmployeePickerLabel();
        this.updateRegisterFilePreview();
        this.closeEmployeePicker();
      });
    });
  }

  toggleEmployeePicker() {
    const popover = document.getElementById('face-emp-picker-popover');
    if (!popover) return;
    if (popover.classList.contains('hidden')) {
      this.openEmployeePicker();
    } else {
      this.closeEmployeePicker();
    }
  }

  openEmployeePicker() {
    const popover = document.getElementById('face-emp-picker-popover');
    const trigger = document.getElementById('face-emp-picker-trigger');
    const searchInput = document.getElementById('face-emp-search-input');
    if (!popover) return;
    popover.classList.remove('hidden');
    popover.style.display = 'flex';
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    if (searchInput) {
      searchInput.value = '';
      this.renderEmployeePickerList('');
      setTimeout(() => searchInput.focus(), 20);
    }
  }

  closeEmployeePicker() {
    const popover = document.getElementById('face-emp-picker-popover');
    const trigger = document.getElementById('face-emp-picker-trigger');
    if (!popover) return;
    popover.classList.add('hidden');
    popover.style.display = '';
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  }

  updateRegisterFilePreview() {
    const select = document.getElementById('face-register-employee-select');
    const previewEl = document.getElementById('face-register-file-preview');
    const btnSave = document.getElementById('btn-face-register-save');
    const empId = select?.value;
    if (previewEl) {
      previewEl.textContent = empId
        ? `Nama file: face_detector/register_photo/employee_${empId}_0001.jpg`
        : 'Nama file: -';
    }
    if (btnSave) {
      btnSave.disabled = !(this.capturedRegisterDataUrl && empId);
    }
  }

  renderTable(people = this.people) {
    const tbody = document.getElementById('face-enroll-tbody');
    if (!tbody) return;

    const list = Array.isArray(people) ? people : [];
    const totalRecords = list.length;
    const limit = this.limit || 10;
    const totalPages = Math.max(1, Math.ceil(totalRecords / limit));
    const currentPage = Math.max(1, Math.min(this.page || 1, totalPages));
    this.page = currentPage;

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="px-4 py-8 text-center text-xs text-[#A1A1AA]">
            Belum ada data di face_detector.dat. Klik tombol <strong>Enroll</strong> untuk memproses foto dataset.
          </td>
        </tr>
      `;
      renderPaginationControls({
        container: 'face-enroll-pagination',
        currentPage: 1,
        totalPages: 1,
        totalRecords: 0,
        limit,
        recordLabel: 'identitas',
        onPageChange: () => {},
        onPageSizeChange: (newLimit) => {
          this.limit = newLimit;
          this.page = 1;
          this.renderTable();
        },
      });
      return;
    }

    const offset = (currentPage - 1) * limit;
    const paginatedList = list.slice(offset, offset + limit);
    const maxPhotosPerId = 15;

    tbody.innerHTML = paginatedList
      .map((p, idx) => {
        const realIdx = offset + idx;
        const countNum = Number.isFinite(Number(p.count)) ? Number(p.count) : 0;
        const pct = Math.max(0, Math.min(100, Math.round((countNum / maxPhotosPerId) * 100)));
        const barColorClass =
          countNum >= maxPhotosPerId
            ? 'bg-red-500'
            : countNum >= 11
              ? 'bg-yellow-400'
              : 'bg-emerald-500';
        return `
          <tr class="border-b border-[#1E1E22] hover:bg-[#121214]/70 transition-colors">
            <td class="px-4 py-3 text-xs font-mono text-[#F5F5F5] whitespace-nowrap">${escapeHtml(String(p.employee_id))}</td>
            <td class="px-4 py-3 text-xs text-[#A1A1AA] whitespace-nowrap">${escapeHtml(p.username || '-')}</td>
            <td class="px-4 py-3 text-xs font-semibold text-[#F5F5F5] whitespace-nowrap">${escapeHtml(p.name || '-')}</td>
            <td class="px-4 py-3 text-center whitespace-nowrap">
              <div class="flex flex-col items-end gap-1.5 w-20 mx-auto">
                <span class="w-full text-right text-[10px] font-medium text-[#A1A1AA] tabular-nums leading-none">${countNum}/${maxPhotosPerId}</span>
                <div class="w-full h-1.5 bg-zinc-800 overflow-hidden" style="border-radius: 0;" title="${countNum}/${maxPhotosPerId} (${pct}%)">
                  <div class="h-full ${barColorClass} transition-all duration-300" style="width: ${pct}%; border-radius: 0;"></div>
                </div>
              </div>
            </td>
            <td class="px-4 py-3 text-center whitespace-nowrap">
              <button
                type="button"
                class="btn-view-embedding inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#121214] hover:bg-[#1E1E22] border border-[#27272A] text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
                data-person-idx="${realIdx}"
                title="Lihat Embedding"
                aria-label="Lihat Embedding"
              >
                <svg class="w-4 h-4 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.btn-view-embedding').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-person-idx'));
        const person = this.people[idx];
        if (person) this.openEmbeddingModal(person);
      });
    });

    renderPaginationControls({
      container: 'face-enroll-pagination',
      currentPage,
      totalPages,
      totalRecords,
      limit,
      recordLabel: 'identitas',
      onPageChange: (newPage) => {
        this.page = newPage;
        this.renderTable();
      },
      onPageSizeChange: (newLimit) => {
        this.limit = newLimit;
        this.page = 1;
        this.renderTable();
      },
    });
  }

  setCopyEmbeddingFeedback(btn, copied) {
    if (!btn) return;
    if (this._copyResetTimer) {
      clearTimeout(this._copyResetTimer);
      this._copyResetTimer = null;
    }
    if (copied) {
      btn.classList.remove('text-[#A1A1AA]', 'hover:text-white');
      btn.classList.add('text-emerald-400');
      btn.innerHTML = `
        <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span>Tersalin</span>
      `;
      this._copyResetTimer = setTimeout(() => {
        this.setCopyEmbeddingFeedback(btn, false);
      }, 1800);
    } else {
      btn.classList.remove('text-emerald-400');
      btn.classList.add('text-[#A1A1AA]', 'hover:text-white');
      btn.innerHTML = `
        <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
        </svg>
        <span>Salin</span>
      `;
    }
  }

  openEmbeddingModal(person) {
    const modal = document.getElementById('face-embedding-modal');
    const title = document.getElementById('face-embedding-modal-title');
    const ta = document.getElementById('face-embedding-plaintext');
    const btnCopy = document.getElementById('btn-copy-face-embedding');
    if (!modal || !ta) return;

    this.setCopyEmbeddingFeedback(btnCopy, false);

    const emb = Array.isArray(person.embedding) ? person.embedding : [];
    if (title) {
      const displayName = person.name || person.username || `ID ${person.employee_id}`;
      title.textContent = `${displayName} Embedding`;
    }
    ta.value = emb.map((v) => Number(v).toFixed(6)).join(', ');

    modal.classList.remove('opacity-0', 'pointer-events-none');
    modal.classList.add('active');
  }

  closeEmbeddingModal() {
    const modal = document.getElementById('face-embedding-modal');
    if (modal) {
      modal.classList.remove('active');
      modal.classList.add('opacity-0', 'pointer-events-none');
    }
  }

  setEnrollButtonLoading(loading) {
    const btn = document.getElementById('btn-face-enroll');
    if (!btn) return;
    const icon = btn.querySelector('.enroll-btn-icon');
    const spinner = btn.querySelector('.enroll-btn-spinner');
    const label = btn.querySelector('.enroll-btn-label');

    btn.disabled = false;
    if (loading) {
      btn.classList.remove('bg-white', 'hover:bg-[#EDEDED]', 'text-black');
      btn.classList.add('bg-red-600', 'hover:bg-red-500', 'text-white');
      if (spinner) {
        spinner.classList.remove('border-black/25', 'border-t-black');
        spinner.classList.add('border-white/30', 'border-t-white');
      }
    } else {
      btn.classList.remove('bg-red-600', 'hover:bg-red-500', 'text-white');
      btn.classList.add('bg-white', 'hover:bg-[#EDEDED]', 'text-black');
      if (spinner) {
        spinner.classList.remove('border-white/30', 'border-t-white');
        spinner.classList.add('border-black/25', 'border-t-black');
      }
    }
    if (icon) icon.classList.toggle('hidden', loading);
    if (spinner) spinner.classList.toggle('hidden', !loading);
    if (label) label.textContent = loading ? 'Stop' : 'Enroll';
  }

  async clearTerminalLogs() {
    await ApiService.clearEnrollLogs();
    const logsEl = document.getElementById('face-enroll-terminal-logs');
    const progEl = document.getElementById('face-enroll-cmd-progress');
    if (logsEl) {
      logsEl.innerHTML = '<div><span class="text-zinc-400">siap menjalankan enroll (scrfd_500m + edgeface_s_gamma_05)</span></div>';
    }
    if (progEl && !this.isEnrolling) progEl.classList.add('hidden');
  }

  appendTerminalLog(message) {
    const logsEl = document.getElementById('face-enroll-terminal-logs');
    if (!logsEl) return;
    const line = document.createElement('div');
    line.className = 'text-zinc-300';
    line.textContent = String(message).replace(/^>\s*/, '');
    logsEl.appendChild(line);
    logsEl.scrollTop = logsEl.scrollHeight;
  }

  hideEnrollProgress() {
    const progEl = document.getElementById('face-enroll-cmd-progress');
    if (progEl) progEl.classList.add('hidden');
  }

  updateEnrollProgress(percent) {
    const progEl = document.getElementById('face-enroll-cmd-progress');
    if (!progEl) return;

    progEl.classList.remove('hidden');
    const clamped = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const width = 20;
    const filled = Math.round((clamped / 100) * width);
    const bar = `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
    const pctStr = String(clamped).padStart(3, ' ');
    progEl.textContent = `[${bar}] ${pctStr}%`;
  }

  async handleEnrollClick() {
    if (this.isEnrolling) {
      const btn = document.getElementById('btn-face-enroll');
      if (btn) btn.disabled = true;
      this.appendTerminalLog('Menghentikan proses enroll...');
      await ApiService.stopEnrollFaces();
      return;
    }

    const confirmed = await showConfirmModal({
      title: 'Mulai Proses Enroll?',
      message: 'Proses ini akan memindai foto dataset dan memperbarui file face_detector.dat.',
      confirmText: 'Ya, Mulai Enroll',
      cancelText: 'Batal',
      type: 'primary',
    });
    if (!confirmed) return;

    this.isEnrolling = true;

    await this.ensureEnrollListeners();
    this.setEnrollButtonLoading(true);
    this.appendTerminalLog('enroll --detector scrfd_500m.onnx --embedder edgeface_s_gamma_05.onnx');
    this.updateEnrollProgress(0);

    const res = await ApiService.enrollFaces();
    if (!res?.success) {
      this.isEnrolling = false;
      this.setEnrollButtonLoading(false);
      this.hideEnrollProgress();
      this.appendTerminalLog(`ERR: ${res?.error || 'Gagal memulai enroll.'}`);
      window.Swal?.fire({
        icon: 'error',
        title: 'Gagal Enroll',
        text: res?.error || 'Terjadi kesalahan saat memulai proses enroll.',
      });
    }
  }

  async openTestDetectModal() {
    const modal = document.getElementById('face-detect-test-modal');
    const video = document.getElementById('face-detect-test-video');
    const fallback = document.getElementById('face-detect-test-fallback');
    const fallbackMsg = document.getElementById('face-detect-test-fallback-msg');
    const statusEl = document.getElementById('face-detect-test-status');
    if (!modal || !video) return;

    this.isDetectingModalOpen = true;
    modal.classList.remove('opacity-0', 'pointer-events-none');
    modal.classList.add('active');
    if (statusEl) statusEl.textContent = 'Mengaktifkan kamera...';

    const ok = await cameraService.initCamera(video, fallback, fallbackMsg);
    if (!ok) {
      if (statusEl) statusEl.textContent = 'Kamera tidak tersedia.';
      return;
    }

    if (statusEl) statusEl.textContent = 'Mendeteksi wajah secara realtime...';
    this.startDetectLoop();
  }

  closeTestDetectModal() {
    this.isDetectingModalOpen = false;
    if (this.detectLoopTimer) {
      clearTimeout(this.detectLoopTimer);
      this.detectLoopTimer = null;
    }
    const video = document.getElementById('face-detect-test-video');
    if (video) cameraService.stopCamera(video);

    const canvas = document.getElementById('face-detect-test-overlay');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    const modal = document.getElementById('face-detect-test-modal');
    if (modal) {
      modal.classList.remove('active');
      modal.classList.add('opacity-0', 'pointer-events-none');
    }
  }

  startDetectLoop() {
    if (!this.isDetectingModalOpen) return;

    const tick = async () => {
      if (!this.isDetectingModalOpen) return;
      await this.processCurrentFrame();
      if (this.isDetectingModalOpen) {
        this.detectLoopTimer = setTimeout(tick, 180);
      }
    };
    tick();
  }

  async processCurrentFrame() {
    if (this.detectInFlight) return;
    const video = document.getElementById('face-detect-test-video');
    const overlay = document.getElementById('face-detect-test-overlay');
    const statusEl = document.getElementById('face-detect-test-status');
    if (!video || !overlay || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

    this.detectInFlight = true;
    try {
      if (!this.offscreenCanvas) {
        this.offscreenCanvas = document.createElement('canvas');
      }
      const w = video.videoWidth;
      const h = video.videoHeight;
      this.offscreenCanvas.width = w;
      this.offscreenCanvas.height = h;
      const octx = this.offscreenCanvas.getContext('2d');
      if (!octx) return;

      octx.drawImage(video, 0, 0, w, h);
      const dataUrl = this.offscreenCanvas.toDataURL('image/jpeg', 0.8);

      const res = await ApiService.detectFaceFrame(dataUrl, 0.45, 0.05);
      if (!this.isDetectingModalOpen) return;

      if (res?.success && res.data) {
        this.drawDetections(overlay, res.data);
        const count = res.data.faces?.length || 0;
        if (statusEl) {
          statusEl.textContent = count > 0
            ? `${count} wajah terdeteksi`
            : 'Tidak ada wajah terdeteksi';
        }
      }
    } finally {
      this.detectInFlight = false;
    }
  }

  drawDetections(canvas, data) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const srcW = data.width || 1;
    const srcH = data.height || 1;
    const scaleX = rect.width / srcW;
    const scaleY = rect.height / srcH;

    for (const face of data.faces || []) {
      const [x1, y1, x2, y2] = face.bbox || [0, 0, 0, 0];
      // Video di-mirror secara CSS (scaleX(-1)), jadi koordinat x ikut di-mirror agar sejajar
      const mx1 = (srcW - x2) * scaleX;
      const mx2 = (srcW - x1) * scaleX;
      const my1 = y1 * scaleY;
      const bw = Math.max(0, mx2 - mx1);
      const bh = Math.max(0, (y2 - y1) * scaleY);

      const color = face.matched ? '#10B981' : '#F59E0B';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.strokeRect(mx1, my1, bw, bh);

      const label = face.label || 'Tidak Dikenal';
      ctx.font = '600 12px Inter, sans-serif';
      const padX = 8;
      const textW = ctx.measureText(label).width;
      const boxW = textW + padX * 2;
      const boxH = 22;
      const labelY = Math.max(0, my1 - boxH - 4);

      ctx.fillStyle = color;
      ctx.fillRect(mx1, labelY, boxW, boxH);

      ctx.fillStyle = '#09090B';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, mx1 + padX, labelY + boxH / 2);
    }
  }

  async openRegisterPhotoModal() {
    const modal = document.getElementById('face-register-photo-modal');
    const video = document.getElementById('face-register-video');
    const fallback = document.getElementById('face-register-fallback');
    const fallbackMsg = document.getElementById('face-register-fallback-msg');
    if (!modal || !video) return;

    this.closeEmployeePicker();
    this.populateEmployeeSelect();
    this.resetRegisterCaptureState();
    this.isRegisterModalOpen = true;
    modal.classList.remove('opacity-0', 'pointer-events-none');
    modal.classList.add('active');

    const ok = await cameraService.initCamera(video, fallback, fallbackMsg);
    if (!ok) return;

    this.startRegisterLiveLoop();
  }

  closeRegisterPhotoModal() {
    this.isRegisterModalOpen = false;
    if (this.registerLoopTimer) {
      clearTimeout(this.registerLoopTimer);
      this.registerLoopTimer = null;
    }
    const video = document.getElementById('face-register-video');
    if (video) cameraService.stopCamera(video);

    const overlay = document.getElementById('face-register-overlay');
    if (overlay) {
      const ctx = overlay.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
    }

    const modal = document.getElementById('face-register-photo-modal');
    if (modal) {
      modal.classList.remove('active');
      modal.classList.add('opacity-0', 'pointer-events-none');
    }
  }

  resetRegisterCaptureState() {
    this.capturedRegisterDataUrl = null;
    this.capturedRegisterReview = null;

    const previewCanvas = document.getElementById('face-register-preview-canvas');
    const video = document.getElementById('face-register-video');
    const btnCapture = document.getElementById('btn-face-register-capture');
    const btnRetake = document.getElementById('btn-face-register-retake');
    const btnSave = document.getElementById('btn-face-register-save');

    if (previewCanvas) previewCanvas.classList.add('hidden');
    if (video) video.classList.remove('hidden');
    if (btnCapture) btnCapture.classList.remove('hidden');
    if (btnRetake) btnRetake.classList.add('hidden');
    if (btnSave) btnSave.disabled = true;

    this.renderRegisterReview(null);

    if (this.isRegisterModalOpen && !this.registerLoopTimer) {
      this.startRegisterLiveLoop();
    }
  }

  startRegisterLiveLoop() {
    if (!this.isRegisterModalOpen || this.capturedRegisterDataUrl) return;

    const tick = async () => {
      if (!this.isRegisterModalOpen || this.capturedRegisterDataUrl) return;
      await this.processRegisterLiveFrame();
      if (this.isRegisterModalOpen && !this.capturedRegisterDataUrl) {
        this.registerLoopTimer = setTimeout(tick, 220);
      }
    };
    tick();
  }

  async processRegisterLiveFrame() {
    if (this.registerInFlight || this.capturedRegisterDataUrl) return;
    const video = document.getElementById('face-register-video');
    const overlay = document.getElementById('face-register-overlay');
    if (!video || !overlay || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

    this.registerInFlight = true;
    try {
      if (!this.offscreenCanvas) {
        this.offscreenCanvas = document.createElement('canvas');
      }
      const w = video.videoWidth;
      const h = video.videoHeight;
      this.offscreenCanvas.width = w;
      this.offscreenCanvas.height = h;
      const octx = this.offscreenCanvas.getContext('2d');
      if (!octx) return;

      octx.drawImage(video, 0, 0, w, h);
      const dataUrl = this.offscreenCanvas.toDataURL('image/jpeg', 0.75);
      const res = await ApiService.analyzeRegisterFace(dataUrl);
      if (!this.isRegisterModalOpen || this.capturedRegisterDataUrl) return;

      if (res?.success && res.data) {
        this.drawRegisterBbox(overlay, res.data);
      }
    } finally {
      this.registerInFlight = false;
    }
  }

  drawRegisterBbox(canvas, review) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    if (!review?.bbox) return;
    const srcW = review.width || 1;
    const srcH = review.height || 1;
    const scaleX = rect.width / srcW;
    const scaleY = rect.height / srcH;
    const [x1, y1, x2, y2] = review.bbox;

    // Mirror X agar sesuai video scaleX(-1)
    const mx1 = (srcW - x2) * scaleX;
    const mx2 = (srcW - x1) * scaleX;
    const my1 = y1 * scaleY;
    const bw = Math.max(0, mx2 - mx1);
    const bh = Math.max(0, (y2 - y1) * scaleY);

    ctx.strokeStyle = review.lolos ? '#10B981' : '#F59E0B';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(mx1, my1, bw, bh);
  }

  async captureRegisterPhoto() {
    const video = document.getElementById('face-register-video');
    const previewCanvas = document.getElementById('face-register-preview-canvas');
    const overlay = document.getElementById('face-register-overlay');
    const btnCapture = document.getElementById('btn-face-register-capture');
    const btnRetake = document.getElementById('btn-face-register-retake');
    if (!video || !previewCanvas || video.readyState < 2 || !video.videoWidth) return;

    if (this.registerLoopTimer) {
      clearTimeout(this.registerLoopTimer);
      this.registerLoopTimer = null;
    }

    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
    }
    this.offscreenCanvas.width = w;
    this.offscreenCanvas.height = h;
    const octx = this.offscreenCanvas.getContext('2d');
    if (!octx) return;

    octx.drawImage(video, 0, 0, w, h);
    const dataUrl = this.offscreenCanvas.toDataURL('image/jpeg', 0.92);
    this.capturedRegisterDataUrl = dataUrl;

    // Tampilkan hasil freeze di previewCanvas (di-mirror agar sama dengan live video)
    previewCanvas.width = w;
    previewCanvas.height = h;
    const pctx = previewCanvas.getContext('2d');
    if (pctx) {
      pctx.save();
      pctx.translate(w, 0);
      pctx.scale(-1, 1);
      pctx.drawImage(video, 0, 0, w, h);
      pctx.restore();
    }
    previewCanvas.classList.remove('hidden');
    video.classList.add('hidden');
    if (btnCapture) btnCapture.classList.add('hidden');
    if (btnRetake) btnRetake.classList.remove('hidden');

    const statusEl = document.getElementById('face-reg-status');
    if (statusEl) {
      statusEl.textContent = 'Menganalisis kualitas...';
      statusEl.className = 'text-xs font-bold text-[#A1A1AA]';
    }

    const res = await ApiService.analyzeRegisterFace(dataUrl);
    if (res?.success && res.data) {
      this.capturedRegisterReview = res.data;
      this.renderRegisterReview(res.data);
      if (overlay) this.drawRegisterBbox(overlay, res.data);
    }

    this.updateRegisterFilePreview();
  }

  renderRegisterReview(review) {
    const elScore = document.getElementById('face-reg-score');
    const elQuality = document.getElementById('face-reg-quality');
    const elBlur = document.getElementById('face-reg-blur');
    const elSize = document.getElementById('face-reg-size');
    const elStatus = document.getElementById('face-reg-status');

    if (!review) {
      if (elScore) elScore.textContent = '-';
      if (elQuality) elQuality.textContent = '-';
      if (elBlur) elBlur.textContent = '-';
      if (elSize) elSize.textContent = '-';
      if (elStatus) {
        elStatus.textContent = 'Belum di-capture';
        elStatus.className = 'text-xs font-bold text-[#A1A1AA]';
      }
      return;
    }

    if (elScore) elScore.textContent = review.score != null ? Number(review.score).toFixed(3) : '-';
    if (elQuality) elQuality.textContent = review.quality != null ? Number(review.quality).toFixed(3) : '-';
    if (elBlur) elBlur.textContent = review.blur != null ? Math.round(Number(review.blur)).toString() : '-';
    if (elSize) elSize.textContent = review.face_px != null ? `${Math.round(Number(review.face_px))} px` : '-';

    if (elStatus) {
      if (review.lolos) {
        elStatus.textContent = 'LOLOS';
        elStatus.className = 'text-xs font-bold text-emerald-400';
      } else {
        elStatus.textContent = `TIDAK LOLOS (${review.reason || 'tidak memenuhi syarat'})`;
        elStatus.className = 'text-xs font-bold text-red-400';
      }
    }
  }

  async saveRegisterPhoto() {
    const select = document.getElementById('face-register-employee-select');
    const employeeId = Number(select?.value);
    if (!employeeId || !this.capturedRegisterDataUrl) return;

    const btnSave = document.getElementById('btn-face-register-save');
    if (btnSave) btnSave.disabled = true;

    try {
      const res = await ApiService.saveRegisterFace(employeeId, this.capturedRegisterDataUrl);
      if (res?.success && res.data) {
        const elPhotos = document.getElementById('face-stat-total-photos');
        if (elPhotos && res.data.total_photos != null) {
          elPhotos.textContent = String(res.data.total_photos);
        }
        window.Swal?.fire({
          toast: true,
          position: 'top-end',
          icon: 'success',
          title: `Tersimpan: ${res.data.filename}`,
          showConfirmButton: false,
          timer: 2400,
        });
        this.resetRegisterCaptureState();
      } else {
        window.Swal?.fire({
          icon: 'error',
          title: 'Gagal Menyimpan Foto',
          text: res?.error || 'Terjadi kesalahan saat menyimpan ke register_foto.',
        });
      }
    } finally {
      this.updateRegisterFilePreview();
    }
  }
}
