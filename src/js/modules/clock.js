/**
 * Realtime Digital Clock Module with Smooth Rolling Slide-Up Ticker Animation
 * Format: HH:mm:ss AM/PM
 * 
 * Teroptimasi:
 * 1. Single Timer 1 detik yang diselaraskan tepat ke pergantian detik berikutnya (zero clock drift).
 * 2. Hanya memperbarui digit yang berubah (slot value memoization).
 * 3. Menghentikan timer otomatis saat document.hidden (Page Visibility API) untuk menghemat CPU & baterai.
 * 4. Animasi CSS transition via requestAnimationFrame tanpa forced synchronous layout reflow (void offsetWidth).
 * 5. Idempotent init (tidak menghancurkan instance saat switchTab).
 * 6. Event listener callback onTick terpusat untuk komponen aplikasi lain.
 */

const dateFormatter = new Intl.DateTimeFormat('id-ID', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export class RealtimeClock {
  constructor() {
    this.instances = new Map(); // containerEl -> { slots, currentValues }
    this.timerId = null;
    this.visibilityBound = false;
    this.listeners = new Set();
  }

  /**
   * Inisialisasi atau temukan elemen clock baru di DOM
   */
  init() {
    this.setupVisibility();
    this.discoverInstances();
    this.tick(true);

    if (!this.timerId && !document.hidden) {
      this.scheduleNextTick();
    }
  }

  /**
   * Pasang listener Page Visibility API (hanya sekali)
   */
  setupVisibility() {
    if (this.visibilityBound || typeof document === 'undefined') return;
    this.visibilityBound = true;

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.timerId) {
          clearTimeout(this.timerId);
          this.timerId = null;
        }
      } else {
        // Tab aktif kembali: sinkronkan waktu saat ini seketika dan lanjutkan loop
        this.tick(true);
        this.scheduleNextTick();
      }
    });
  }

  /**
   * Temukan elemen .realtime-clock-card di DOM secara cerdas tanpa me-reset yang sudah ada
   */
  discoverInstances() {
    const clockContainers = document.querySelectorAll('.realtime-clock-card');
    if (!clockContainers || clockContainers.length === 0) return;

    // Bersihkan kontainer yang sudah lepas dari DOM
    for (const [container] of this.instances) {
      if (!document.body.contains(container)) {
        this.instances.delete(container);
      }
    }

    // Daftarkan kontainer baru
    clockContainers.forEach((container) => {
      if (this.instances.has(container)) return;

      const slots = {};
      const currentValues = {};
      const slotElements = container.querySelectorAll('[data-slot]');

      slotElements.forEach((el) => {
        const key = el.getAttribute('data-slot');
        slots[key] = el;
        const initialSpan = el.querySelector('.time-digit');
        if (initialSpan) {
          initialSpan.classList.add('digit-current');
          currentValues[key] = initialSpan.textContent.trim();
        } else {
          currentValues[key] = '';
        }
      });

      const dateEl = container.querySelector('.realtime-clock-date');
      this.instances.set(container, { slots, currentValues, dateEl, lastDateStr: '' });
    });
  }

  /**
   * Jadwalkan tick berikutnya persis di batas milidetik 000 detik selanjutnya
   */
  scheduleNextTick() {
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }

    if (document.hidden) return;

    const now = Date.now();
    // Hitung sisa milidetik menuju detik berikutnya + 15ms buffer
    const msToNextSecond = 1000 - (now % 1000) + 15;

    this.timerId = setTimeout(() => {
      this.tick(false);
      this.scheduleNextTick();
    }, msToNextSecond);
  }

  /**
   * Eksekusi update digit waktu
   * @param {boolean} immediate - Jika true, perbarui tanpa animasi transisi (render awal / tab resume)
   */
  tick(immediate = false) {
    if (this.instances.size === 0) return;

    const now = new Date();
    let hours = now.getHours();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12; // 0 diubah menjadi 12

    const strHours = String(hours).padStart(2, '0');
    const strMinutes = String(now.getMinutes()).padStart(2, '0');
    const strSeconds = String(now.getSeconds()).padStart(2, '0');

    const values = {
      h1: strHours[0],
      h2: strHours[1],
      m1: strMinutes[0],
      m2: strMinutes[1],
      s1: strSeconds[0],
      s2: strSeconds[1],
      ampm: ampm
    };

    const dateStr = dateFormatter.format(now);

    for (const [container, instData] of this.instances) {
      // Lewati kontainer yang tidak terlihat (misal tab yang sedang disembunyikan)
      if (container.offsetParent === null && !immediate) continue;

      if (instData.dateEl && instData.lastDateStr !== dateStr) {
        instData.lastDateStr = dateStr;
        instData.dateEl.textContent = dateStr;
      }

      for (const [key, val] of Object.entries(values)) {
        // Update hanya jika digit berubah
        if (instData.currentValues[key] !== val || immediate) {
          const slotEl = instData.slots[key];
          if (slotEl) {
            this.updateSlot(slotEl, val, immediate, instData, key);
          }
        }
      }
    }

    // Beritahukan listener eksternal
    for (const listener of this.listeners) {
      try {
        listener(now);
      } catch (err) {
        console.error('Error in clock listener:', err);
      }
    }
  }

  /**
   * Perbarui digit pada slot tertentu dengan CSS transition yang mulus via requestAnimationFrame
   */
  updateSlot(slotEl, newChar, immediate, instData, key) {
    instData.currentValues[key] = newChar;

    const currentSpan = slotEl.querySelector('.digit-current');
    if (immediate || !currentSpan) {
      slotEl.innerHTML = `<span class="time-digit digit-current">${newChar}</span>`;
      return;
    }

    // Buat span angka baru dari bawah (translateY 100%)
    const nextSpan = document.createElement('span');
    nextSpan.className = 'time-digit digit-enter';
    nextSpan.textContent = newChar;
    slotEl.appendChild(nextSpan);

    // Gunakan requestAnimationFrame untuk transisi class tanpa memaksa synchronous reflow
    requestAnimationFrame(() => {
      if (currentSpan.parentNode === slotEl) {
        currentSpan.classList.remove('digit-current');
        currentSpan.classList.add('digit-exit');
      }
      nextSpan.classList.remove('digit-enter');
      nextSpan.classList.add('digit-current');

      // Hapus span lama setelah transisi CSS selesai (durasi 450ms)
      setTimeout(() => {
        if (currentSpan.parentNode === slotEl) {
          slotEl.removeChild(currentSpan);
        }
      }, 450);
    });
  }

  /**
   * Daftarkan listener per-detik untuk komponen aplikasi lain
   * @param {Function} callback 
   * @returns {Function} Unsubscribe function
   */
  onTick(callback) {
    if (typeof callback === 'function') {
      this.listeners.add(callback);
    }
    return () => this.listeners.delete(callback);
  }

  /**
   * Alias untuk onTick (Pub/Sub pattern)
   * @param {Function} callback 
   * @returns {Function} Unsubscribe function
   */
  subscribe(callback) {
    return this.onTick(callback);
  }

  destroy() {
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.instances.clear();
    this.listeners.clear();
  }
}

export const realtimeClock = new RealtimeClock();
