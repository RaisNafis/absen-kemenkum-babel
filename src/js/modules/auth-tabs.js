/**
 * Auth Mode Tabs Module
 * Mengelola tab underline "Login" / "Absen Otomatis" pada halaman login
 * serta preview kamera pada pane Absen Otomatis.
 *
 * Overlay canvas sudah disiapkan sebagai tempat deteksi wajah, tetapi
 * belum menggambar apa pun. Logika deteksi akan ditambahkan nanti.
 */

import { ApiService } from '../api.js';
import { cameraService } from './camera.js';
import { formatAbsenDateTime, formatTimeToAmPm, escapeHtml } from './utils.js';
import Swal from './toast.js';

const AUTO_ABSEN_STORAGE_KEY = 'sedulang_auto_absen_enabled';
const STATUS_CACHE_TTL_MS = 5000;
const AUTO_CAPTURE_SIMILARITY_MIN = 0.65;
const AUTO_CAPTURE_DELAY_MS = 3000;

let activePane = 'login';
let resizeBound = false;
let tabsBound = false;
let detectLoopTimer = null;
let detectInFlight = false;
let offscreenCanvas = null;
let detectedFaces = [];
let pendingAutoCapture = null;
let autoSubmitInFlight = false;
let autoModalOpen = false;
const employeeTodayRecordCache = new Map();
const todayStatusFetchInFlight = new Set();

export function isAutoAbsenTabEnabled() {
  try {
    return localStorage.getItem(AUTO_ABSEN_STORAGE_KEY) !== 'false';
  } catch (_) {
    return true;
  }
}

export function setAutoAbsenTabEnabled(enabled) {
  try {
    localStorage.setItem(AUTO_ABSEN_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch (_) {}
  applyAutoAbsenTabVisibility();
}

export function applyAutoAbsenTabVisibility() {
  const enabled = isAutoAbsenTabEnabled();
  const tabList = document.querySelector('.auth-mode-tabs');
  const autoTabBtn = document.getElementById('auth-tab-auto-absen');
  if (tabList) {
    tabList.style.display = enabled ? 'flex' : 'none';
  }
  if (autoTabBtn) {
    autoTabBtn.style.display = enabled ? '' : 'none';
  }
  if (!enabled) {
    activateAuthPane('login', { instant: true });
  } else {
    requestAnimationFrame(() => updateTabIndicator(true));
  }
}

/**
 * Perbarui posisi & lebar garis indikator tab aktif.
 */
function updateTabIndicator(instant = false) {
  const indicator = document.getElementById('auth-tab-indicator');
  const activeTab = document.querySelector(`.auth-mode-tab[data-auth-pane="${activePane}"]`);
  if (!indicator || !activeTab) return;

  if (instant) {
    indicator.style.transition = 'none';
  }
  indicator.style.width = `${activeTab.offsetWidth}px`;
  indicator.style.transform = `translateX(${activeTab.offsetLeft}px)`;
  if (instant) {
    // Force reflow agar transisi berikutnya berjalan normal
    void indicator.offsetWidth;
    indicator.style.transition = '';
  }
}

/**
 * Inisialisasi tab dan event listener (idempotent).
 */
export function initAuthTabs() {
  const tabs = document.querySelectorAll('.auth-mode-tab');
  if (!tabs.length) return;

  if (!tabsBound) {
    tabsBound = true;
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        activateAuthPane(tab.dataset.authPane || 'login');
      });
    });
  }

  if (!resizeBound) {
    resizeBound = true;
    window.addEventListener('resize', () => {
      updateTabIndicator(true);
      if (activePane === 'auto-absen') sizeOverlayCanvas();
    });
  }

  activateAuthPane('login', { instant: true });
  applyAutoAbsenTabVisibility();
}

/**
 * Mengaktifkan salah satu pane: 'login' atau 'auto-absen'.
 * Hanya garis indikator tab bar yang beranimasi; konten langsung berganti.
 * @param {'login'|'auto-absen'} name
 * @param {{ instant?: boolean }} [options]
 */
export function activateAuthPane(name, options = {}) {
  const target = name === 'auto-absen' ? 'auto-absen' : 'login';
  const prev = activePane;
  const instant = Boolean(options.instant) || prev === target;
  activePane = target;

  document.querySelectorAll('.auth-mode-tab').forEach((tab) => {
    const isActive = tab.dataset.authPane === target;
    tab.classList.toggle('is-active', isActive);
    tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
    tab.tabIndex = isActive ? 0 : -1;
  });

  requestAnimationFrame(() => updateTabIndicator(instant));

  const paneLogin = document.getElementById('pane-login');
  const paneAuto = document.getElementById('pane-auto-absen');

  if (paneLogin) paneLogin.style.display = target === 'login' ? 'flex' : 'none';
  if (paneAuto) paneAuto.style.display = target === 'auto-absen' ? 'flex' : 'none';

  // Area Absen Otomatis memakai lebar penuh (full screen) dan rata atas
  const authCard = document.getElementById('auth-card');
  if (authCard) authCard.classList.toggle('is-auto-absen', target === 'auto-absen');

  if (target === 'auto-absen') {
    requestAnimationFrame(() => sizeOverlayCanvas());
    startAutoAbsenCamera();
  } else {
    stopAutoAbsenCamera();
  }
}

/**
 * Nyalakan kamera dan mulai deteksi wajah realtime untuk pane Absen Otomatis.
 */
async function startAutoAbsenCamera() {
  const video = document.getElementById('auto-absen-video');
  const fallback = document.getElementById('auto-absen-fallback');
  const fallbackMsg = document.getElementById('auto-absen-fallback-msg');
  if (!video) return;

  const ok = await cameraService.initCamera(video, fallback, fallbackMsg);
  if (!ok) return;

  video.addEventListener('loadedmetadata', () => sizeOverlayCanvas(), { once: true });
  requestAnimationFrame(() => sizeOverlayCanvas());

  detectedFaces = [];
  updateAutoAbsenUI();
  loadAutoAbsenLeaderboard();
  startAutoAbsenDetectLoop();
}

/**
 * Matikan kamera pane Absen Otomatis, hentikan loop deteksi, dan bersihkan overlay.
 */
export function stopAutoAbsenCamera() {
  stopAutoAbsenDetectLoop();
  detectedFaces = [];
  pendingAutoCapture = null;
  updateAutoAbsenUI();

  const video = document.getElementById('auto-absen-video');
  if (video) cameraService.stopCamera(video);

  const fallback = document.getElementById('auto-absen-fallback');
  if (fallback) fallback.style.display = 'none';

  clearOverlayCanvas();
}

function stopAutoAbsenDetectLoop() {
  if (detectLoopTimer) {
    clearTimeout(detectLoopTimer);
    detectLoopTimer = null;
  }
}

function startAutoAbsenDetectLoop() {
  stopAutoAbsenDetectLoop();
  if (activePane !== 'auto-absen') return;

  const tick = async () => {
    if (activePane !== 'auto-absen') return;
    await processAutoAbsenFrame();
    if (activePane === 'auto-absen') {
      detectLoopTimer = setTimeout(tick, 180);
    }
  };
  tick();
}

async function processAutoAbsenFrame() {
  if (detectInFlight || activePane !== 'auto-absen') return;
  const video = /** @type {HTMLVideoElement|null} */ (document.getElementById('auto-absen-video'));
  const overlay = /** @type {HTMLCanvasElement|null} */ (document.getElementById('auto-absen-overlay'));
  if (!video || !overlay || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

  detectInFlight = true;
  try {
    if (!offscreenCanvas) {
      offscreenCanvas = document.createElement('canvas');
    }
    const w = video.videoWidth;
    const h = video.videoHeight;
    offscreenCanvas.width = w;
    offscreenCanvas.height = h;
    const octx = offscreenCanvas.getContext('2d');
    if (!octx) return;

    octx.drawImage(video, 0, 0, w, h);
    const dataUrl = offscreenCanvas.toDataURL('image/jpeg', 0.8);

    const res = await ApiService.detectFaceFrame(dataUrl, 0.45, 0.05);
    if (activePane !== 'auto-absen') return;

    if (res?.success && res.data) {
      detectedFaces = Array.isArray(res.data.faces) ? res.data.faces : [];
      drawAutoAbsenDetections(overlay, res.data);
      updateAutoAbsenUI();
    }
  } finally {
    detectInFlight = false;
  }
}

function drawAutoAbsenDetections(canvas, data) {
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

/**
 * Samakan resolusi internal canvas overlay dengan ukuran tampilannya.
 */
function sizeOverlayCanvas() {
  const canvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('auto-absen-overlay'));
  if (!canvas) return;

  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
  }
}

/**
 * Kosongkan seluruh isi canvas overlay.
 */
function clearOverlayCanvas() {
  const canvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('auto-absen-overlay'));
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isLateMasuk(jamAbsenStr, createdAtStr = null, statusKehadiran = null) {
  if (jamAbsenStr && typeof jamAbsenStr === 'string' && jamAbsenStr.trim() !== '' && jamAbsenStr.trim() !== '-') {
    const cleanStr = jamAbsenStr.trim();
    const ampmMatch = cleanStr.match(/(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(AM|PM)/i);
    if (ampmMatch) {
      let hour = parseInt(ampmMatch[1], 10);
      const min = parseInt(ampmMatch[2], 10);
      const isPM = ampmMatch[3].toUpperCase() === 'PM';
      const isAM = ampmMatch[3].toUpperCase() === 'AM';
      if (isPM && hour < 12) hour += 12;
      if (isAM && hour === 12) hour = 0;
      return hour * 60 + min > 7 * 60 + 30;
    }

    const time24Match = cleanStr.match(/(?:^|\s|T)(\d{1,2})[:.](\d{2})(?::\d{2})?(?:$|\s)/);
    if (time24Match) {
      const hour = parseInt(time24Match[1], 10);
      const min = parseInt(time24Match[2], 10);
      return hour * 60 + min > 7 * 60 + 30;
    }
  }

  if (createdAtStr && typeof createdAtStr === 'string' && createdAtStr.length >= 16) {
    const timePart = createdAtStr.substring(11, 16).replace('.', ':');
    if (/^\d{2}:\d{2}$/.test(timePart)) {
      return timePart > '07:30';
    }
  }

  if (statusKehadiran && typeof statusKehadiran === 'string') {
    const s = statusKehadiran.toLowerCase();
    if (s.includes('telat') || s.includes('terlambat')) return true;
    if (s === 'tepat waktu' || s.includes('tepat')) return false;
  }

  return false;
}

function getAbsenDatangBannerHtml(myRecord, masukTime) {
  const isLate = isLateMasuk(
    myRecord?.jam_absen_masuk || masukTime,
    myRecord?.createdAt || myRecord?.created_at,
    myRecord?.status_kehadiran || myRecord?.status
  );
  const lateSuffix = isLate ? ' <span class="text-red-500 font-medium">(Terlambat)</span>' : '';

  return `
    <div class="flex items-center gap-2 text-xs md:text-sm">
      <svg class="w-4 h-4 text-emerald-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
      <span class="font-normal text-slate-800 dark:text-[#F5F5F5] tracking-normal text-left">Absen Datang - ${masukTime}${lateSuffix}</span>
    </div>
  `;
}

function getAbsenPulangBannerHtml(pulangTime) {
  return `
    <div class="flex items-center gap-2 text-xs md:text-sm">
      <svg class="w-4 h-4 text-emerald-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
      <span class="font-normal text-slate-800 dark:text-[#F5F5F5] tracking-normal text-left">Absen Pulang - ${pulangTime}</span>
    </div>
  `;
}

function getAbsenWarningPulangHtml(isAfter16 = false) {
  if (!isAfter16) return '';
  return `
    <div class="flex items-center gap-2 text-xs md:text-sm">
      <svg class="w-4 h-4 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
      <span class="font-normal text-slate-800 dark:text-white tracking-normal text-left">Waktunya Absen Pulang</span>
    </div>
  `;
}

function getRecognizedSingleFace() {
  if (!Array.isArray(detectedFaces) || detectedFaces.length !== 1) return null;
  const face = detectedFaces[0];
  if (!face || !face.matched || !face.employee_id) return null;
  return face;
}

async function ensureEmployeeTodayStatus(employeeId, force = false) {
  const empId = Number(employeeId);
  if (!empId) return;
  const today = getTodayDateString();
  const cached = employeeTodayRecordCache.get(empId);
  const now = Date.now();

  if (!force && cached && cached.date === today && now - cached.fetchedAt < STATUS_CACHE_TTL_MS) {
    return;
  }
  if (todayStatusFetchInFlight.has(empId)) return;

  todayStatusFetchInFlight.add(empId);
  try {
    const res = await ApiService.getAutoAbsenTodayStatus(empId, today);
    if (res?.success) {
      employeeTodayRecordCache.set(empId, {
        date: today,
        record: res.data || null,
        fetchedAt: Date.now(),
      });
    }
  } finally {
    todayStatusFetchInFlight.delete(empId);
    if (activePane === 'auto-absen') {
      updateAutoAbsenUI();
    }
  }
}

function updateAutoAbsenUI() {
  const statusBanner = document.getElementById('auto-absen-status-banner');
  if (autoSubmitInFlight || autoModalOpen) {
    pendingAutoCapture = null;
    return;
  }

  const currentHour = new Date().getHours();
  const isBefore6 = currentHour < 6;
  const isAfter16 = currentHour >= 16;
  const count = Array.isArray(detectedFaces) ? detectedFaces.length : 0;

  // 1. Tidak ada wajah terdeteksi
  if (count === 0) {
    pendingAutoCapture = null;
    if (statusBanner) {
      statusBanner.style.display = 'flex';
      statusBanner.innerHTML = `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-[#71717A] flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span class="font-normal text-[#A1A1AA] text-left">Tidak ada wajah terdeteksi. Posisikan wajah Anda di depan kamera.</span>
        </div>
      `;
    }
    return;
  }

  // 2. Lebih dari 1 wajah terdeteksi
  if (count > 1) {
    pendingAutoCapture = null;
    if (statusBanner) {
      statusBanner.style.display = 'flex';
      statusBanner.innerHTML = `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
            <line x1="12" y1="9" x2="12" y2="13"></line>
            <line x1="12" y1="17" x2="12.01" y2="17"></line>
          </svg>
          <span class="font-normal text-amber-400 text-left">Terdeteksi ${count} wajah. Pastikan hanya 1 orang berada di depan kamera.</span>
        </div>
      `;
    }
    return;
  }

  // 3. Tepat 1 wajah, namun belum dikenali
  const face = getRecognizedSingleFace();
  if (!face) {
    pendingAutoCapture = null;
    if (statusBanner) {
      statusBanner.style.display = 'flex';
      statusBanner.innerHTML = `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span class="font-normal text-amber-400 text-left">Wajah tidak dikenali. Pastikan wajah sudah terdaftar di Face Detector.</span>
        </div>
      `;
    }
    return;
  }

  // 4. Cek skor deteksi minimal 0.65
  const similarity = Number(face.similarity || 0);
  if (similarity < AUTO_CAPTURE_SIMILARITY_MIN) {
    pendingAutoCapture = null;
    if (statusBanner) {
      statusBanner.style.display = 'flex';
      statusBanner.innerHTML = `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span class="font-normal text-amber-400 text-left">Deteksi kamera kurang jelas, mohon hadapkan wajah lebih dekat dan jelas ke kamera.</span>
        </div>
      `;
    }
    return;
  }

  // 5. Tepat 1 wajah & skor >= 0.65 -> sinkronkan status absensi pegawai tersebut hari ini
  const empId = Number(face.employee_id);
  const empName = escapeHtml(face.name || face.label || 'Pegawai');
  const today = getTodayDateString();
  const cached = employeeTodayRecordCache.get(empId);

  ensureEmployeeTodayStatus(empId);

  if (!cached || cached.date !== today) {
    pendingAutoCapture = null;
    if (statusBanner) {
      statusBanner.style.display = 'none';
      statusBanner.innerHTML = '';
    }
    return;
  }

  const myRecord = cached.record;
  const hasMasuk = Boolean(myRecord && myRecord.jam_absen_masuk && myRecord.jam_absen_masuk !== '-');
  const hasPulang = Boolean(
    myRecord &&
      myRecord.jam_absen_pulang &&
      myRecord.jam_absen_pulang !== '-' &&
      myRecord.jam_absen_pulang !== 'Belum Pulang'
  );

  // KASUS 1: SUDAH ABSEN PULANG (SELESAI)
  if (hasPulang) {
    pendingAutoCapture = null;
    const masukTime = hasMasuk ? formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_masuk) : null;
    const pulangTime = formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_pulang);

    if (statusBanner) {
      statusBanner.style.display = 'flex';
      let bannerHtml = '';
      if (hasMasuk) {
        bannerHtml += getAbsenDatangBannerHtml(myRecord, masukTime);
      } else {
        bannerHtml += `
          <div class="flex items-center gap-2 text-xs md:text-sm">
            <svg class="w-4 h-4 text-red-500 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
            <span class="font-medium text-red-500 tracking-normal text-left">Tidak Absen datang</span>
          </div>
        `;
      }
      bannerHtml += getAbsenPulangBannerHtml(pulangTime);
      statusBanner.innerHTML = bannerHtml;
    }
    return;
  }

  // KASUS 2: SUDAH ABSEN MASUK TAPI BELUM ABSEN PULANG
  if (hasMasuk && !isAfter16) {
    pendingAutoCapture = null;
    const masukTime = formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_masuk);
    if (statusBanner) {
      statusBanner.style.display = 'flex';
      statusBanner.innerHTML = getAbsenDatangBannerHtml(myRecord, masukTime);
    }
    return;
  }

  // KASUS 4: SEBELUM JAM 06:00 DAN BELUM ABSEN MASUK
  if (!hasMasuk && isBefore6) {
    pendingAutoCapture = null;
    if (statusBanner) {
      statusBanner.style.display = 'flex';
      statusBanner.innerHTML = `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-amber-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span class="font-normal text-white tracking-normal text-left">Absen Datang Belum Dibuka <span class="text-amber-400 font-medium">(Dibuka Pukul 06:00)</span></span>
        </div>
      `;
    }
    return;
  }

  // KASUS ELIGIBLE: (06:00-15:59 & belum masuk -> 'masuk') ATAU (>= 16:00 & belum pulang -> 'pulang')
  const tipe = isAfter16 ? 'pulang' : 'masuk';
  const actionLabel = tipe === 'pulang' ? 'Absen Pulang' : 'Absen Datang';

  if (!pendingAutoCapture || pendingAutoCapture.empId !== empId) {
    pendingAutoCapture = { empId, startedAt: Date.now() };
  }

  const elapsed = Date.now() - pendingAutoCapture.startedAt;
  const remainingMs = Math.max(0, AUTO_CAPTURE_DELAY_MS - elapsed);

  if (remainingMs <= 0) {
    pendingAutoCapture = null;
    executeAutoAbsenCapture(face, tipe);
    return;
  }

  const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
  if (statusBanner) {
    statusBanner.style.display = 'flex';
    let bannerHtml = '';
    if (hasMasuk) {
      const masukTime = formatAbsenDateTime(myRecord.createdAt || myRecord.created_at, myRecord.jam_absen_masuk);
      bannerHtml += getAbsenDatangBannerHtml(myRecord, masukTime);
    } else if (isAfter16) {
      bannerHtml += `
        <div class="flex items-center gap-2 text-xs md:text-sm">
          <svg class="w-4 h-4 text-red-500 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
          <span class="font-medium text-red-500 tracking-normal text-left">Tidak Absen datang</span>
        </div>
      `;
    }
    bannerHtml += `
      <div class="flex items-center gap-2 text-xs md:text-sm">
        <svg class="w-4 h-4 text-emerald-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <polyline points="12 6 12 12 16 14"></polyline>
        </svg>
        <span class="font-normal text-[#F5F5F5] text-left">Absen di potret dalam <strong>${remainingSec}</strong> detik</span>
      </div>
    `;
    statusBanner.innerHTML = bannerHtml;
  }
}

async function executeAutoAbsenCapture(face, tipe) {
  if (autoSubmitInFlight || autoModalOpen || !face || !face.employee_id) return;

  const empId = Number(face.employee_id);
  const empName = face.name || face.label || 'Pegawai';
  const today = getTodayDateString();
  const statusBanner = document.getElementById('auto-absen-status-banner');
  const swalObj = window.Swal || (typeof Swal !== 'undefined' ? Swal : null);
  const isLight = document.documentElement.classList.contains('light');

  autoSubmitInFlight = true;
  if (statusBanner) {
    statusBanner.style.display = 'flex';
    statusBanner.innerHTML = `
      <div class="flex items-center gap-2 text-xs md:text-sm">
        <span class="font-normal text-[#A1A1AA] text-left">Merekam ${tipe === 'pulang' ? 'Absen Pulang' : 'Absen Datang'}...</span>
      </div>
    `;
  }

  try {
    const video = /** @type {HTMLVideoElement|null} */ (document.getElementById('auto-absen-video'));
    if (!video) return;

    const fxStart = Date.now();
    triggerAutoAbsenCaptureEffect(video);

    const fotoBlob = await cameraService.captureBlob(video, null, 0.7);
    if (!fotoBlob) return;

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const formattedJam = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const res = await ApiService.recordAutoAttendance({
      employee_id: empId,
      tipe,
      jam: formattedJam,
      foto_blob: fotoBlob,
    });

    const elapsedFx = Date.now() - fxStart;
    if (elapsedFx < 1000) {
      await new Promise((r) => setTimeout(r, 1000 - elapsedFx));
    }

    if (res?.success) {
      if (res.data) {
        employeeTodayRecordCache.set(empId, {
          date: today,
          record: res.data,
          fetchedAt: Date.now(),
        });
      } else {
        await ensureEmployeeTodayStatus(empId, true);
      }

      loadAutoAbsenLeaderboard();

      if (swalObj) {
        autoModalOpen = true;
        const successTitle = tipe === 'pulang' ? 'Absen Pulang Berhasil' : 'Absen Datang Berhasil';
        try {
          await swalObj.fire({
            icon: 'success',
            title: successTitle,
            text: empName,
            showConfirmButton: false,
            timer: 1000,
            timerProgressBar: true,
            background: isLight ? '#ffffff' : '#08080a',
            color: isLight ? '#0f172a' : '#f5f5f5',
            customClass: {
              popup: 'auto-absen-swal-popup rounded-2xl border border-[#27272A] shadow-2xl overflow-hidden',
            },
          });
        } finally {
          autoModalOpen = false;
        }
      }
    } else if (swalObj) {
      autoModalOpen = true;
      try {
        await swalObj.fire({
          icon: 'error',
          title: 'Gagal Mencatat Absen',
          text: res?.error || 'Terjadi kesalahan sistem saat menyimpan data absen.',
          showConfirmButton: false,
          timer: 3000,
          timerProgressBar: true,
          background: isLight ? '#ffffff' : '#08080a',
          color: isLight ? '#0f172a' : '#f5f5f5',
          customClass: {
            popup: 'auto-absen-swal-popup rounded-2xl border border-[#27272A] shadow-2xl overflow-hidden',
          },
        });
      } finally {
        autoModalOpen = false;
      }
    }
  } catch (err) {
    console.error('[AuthTabs] Error auto absen:', err);
  } finally {
    autoSubmitInFlight = false;
    pendingAutoCapture = null;
    updateAutoAbsenUI();
  }
}

function triggerAutoAbsenCaptureEffect(video) {
  const flashEl = document.getElementById('auto-absen-flash');
  if (flashEl) {
    flashEl.classList.remove('is-flashing');
    void flashEl.offsetWidth;
    flashEl.classList.add('is-flashing');
  }

  const cameraCard = document.getElementById('auto-absen-camera-card');
  if (!video || !cameraCard || !video.videoWidth || !video.videoHeight) return;

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = vw;
  fullCanvas.height = vh;
  const cctx = fullCanvas.getContext('2d');
  if (!cctx) return;

  // Gambar full frame mirror horizontal agar sesuai tampilan kamera
  cctx.translate(vw, 0);
  cctx.scale(-1, 1);
  cctx.drawImage(video, 0, 0, vw, vh);

  let dataUrl = '';
  try {
    dataUrl = fullCanvas.toDataURL('image/jpeg', 0.85);
  } catch (_) {
    return;
  }

  const cardRect = cameraCard.getBoundingClientRect();
  const thumb = document.createElement('img');
  thumb.src = dataUrl;
  thumb.alt = 'Hasil Capture Kamera';
  thumb.className = 'auto-absen-fly-thumb';
  thumb.style.left = '0px';
  thumb.style.top = '0px';
  thumb.style.width = `${cardRect.width}px`;
  thumb.style.height = `${cardRect.height}px`;
  thumb.style.borderRadius = '0px';
  thumb.style.opacity = '1';
  cameraCard.appendChild(thumb);

  const targetW = 116;
  const targetH = Math.round(targetW * (cardRect.height / Math.max(1, cardRect.width)));
  const targetLeft = Math.max(12, cardRect.width - targetW - 14);
  const targetTop = Math.max(12, cardRect.height - targetH - 14);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      thumb.style.left = `${targetLeft}px`;
      thumb.style.top = `${targetTop}px`;
      thumb.style.width = `${targetW}px`;
      thumb.style.height = `${targetH}px`;
      thumb.style.borderRadius = '0.5rem';
    });
  });

  setTimeout(() => {
    thumb.style.opacity = '0';
    setTimeout(() => {
      thumb.remove();
    }, 380);
  }, 1800);
}

async function loadAutoAbsenLeaderboard() {
  const tbody = document.getElementById('auto-absen-leaderboard-tbody');
  const countEl = document.getElementById('auto-absen-leaderboard-count');
  if (!tbody) return;

  const today = getTodayDateString();
  const res = await ApiService.getAutoAbsenTodayLeaderboard(today);
  if (!res?.success || !Array.isArray(res.data)) return;

  const items = res.data;
  const nowTs = Date.now();
  for (const item of items) {
    const eId = Number(item.employee_id || item.employeeId);
    if (eId) {
      employeeTodayRecordCache.set(eId, {
        date: today,
        record: item,
        fetchedAt: nowTs,
      });
    }
  }
  if (activePane === 'auto-absen') {
    updateAutoAbsenUI();
  }
  if (countEl) countEl.textContent = `${items.length} pegawai`;

  if (items.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="4" class="px-3 py-6 text-center text-[#71717A] text-xs">Belum ada yang absen hari ini.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = items
    .map((item, idx) => {
      const name = escapeHtml(item.employee_name || item.name || item.employee_username || '-');
      const rawMasuk = item.jam_absen_masuk && item.jam_absen_masuk !== '-' ? item.jam_absen_masuk : '';
      const rawPulang =
        item.jam_absen_pulang && item.jam_absen_pulang !== '-' && item.jam_absen_pulang !== 'Belum Pulang'
          ? item.jam_absen_pulang
          : '';
      const masukDisplay = rawMasuk ? formatTimeToAmPm(rawMasuk) : '-';
      const pulangDisplay = rawPulang ? formatTimeToAmPm(rawPulang) : '-';
      const late = rawMasuk ? isLateMasuk(rawMasuk, item.createdAt || item.created_at) : false;
      const masukClass = rawMasuk ? 'text-[#F5F5F5] font-medium' : 'text-[#71717A]';
      const masukHtml = rawMasuk
        ? `${escapeHtml(masukDisplay)}${late ? ' <span class="text-red-500 font-medium">(Terlambat)</span>' : ''}`
        : '-';
      const pulangClass = rawPulang ? 'text-[#F5F5F5] font-medium' : 'text-[#71717A]';

      return `
        <tr class="border-b border-[#18181B] last:border-b-0 hover:bg-[#111114] transition-colors">
          <td class="px-3 py-2 text-center text-[#A1A1AA] tabular-nums">${idx + 1}</td>
          <td class="px-3 py-2 text-[#F5F5F5] font-medium" title="${name}">${name}</td>
          <td class="px-3 py-2 whitespace-nowrap tabular-nums ${masukClass}">${masukHtml}</td>
          <td class="px-3 py-2 whitespace-nowrap tabular-nums ${pulangClass}">${escapeHtml(pulangDisplay)}</td>
        </tr>
      `;
    })
    .join('');
}
