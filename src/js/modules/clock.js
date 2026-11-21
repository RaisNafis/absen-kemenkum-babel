/**
 * Realtime Digital Clock Module with Smooth Rolling Slide-Up Ticker Animation
 * Format: HH:mm:ss AM/PM
 */

export class RealtimeClock {
  constructor() {
    this.instances = [];
    this.timer = null;
  }

  /**
   * Inisialisasi semua elemen clock di halaman
   */
  init() {
    const clockContainers = document.querySelectorAll('.realtime-clock-card');
    if (!clockContainers || clockContainers.length === 0) return;

    this.instances = [];
    clockContainers.forEach((container) => {
      const slots = {};
      const slotElements = container.querySelectorAll('[data-slot]');
      slotElements.forEach((el) => {
        const key = el.getAttribute('data-slot');
        slots[key] = el;
        const initialSpan = el.querySelector('.time-digit');
        if (initialSpan) {
          initialSpan.classList.add('digit-current');
        }
      });
      this.instances.push({ container, slots });
    });

    // Jalankan render awal secara instan (tanpa animasi slide-in pertama)
    this.tick(true);

    // Update interval setiap 200ms agar akurat dan tidak ada lag/drift
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(false), 200);
  }

  tick(immediate = false) {
    if (!this.instances || this.instances.length === 0) return;

    const now = new Date();
    let hours = now.getHours();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12; // '0' menjadi '12'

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

    for (const inst of this.instances) {
      if (!inst.container || !document.body.contains(inst.container)) continue;
      for (const [key, val] of Object.entries(values)) {
        const slotEl = inst.slots[key];
        if (slotEl) {
          this.updateSlot(slotEl, val, immediate);
        }
      }
    }
  }

  updateSlot(slotEl, newChar, immediate = false) {
    const currentSpan = slotEl.querySelector('.digit-current');
    if (currentSpan && currentSpan.textContent === newChar) {
      return;
    }

    if (immediate || !currentSpan) {
      slotEl.innerHTML = `<span class="time-digit digit-current">${newChar}</span>`;
      return;
    }

    // Buat span angka baru dari bawah (translateY 100%)
    const nextSpan = document.createElement('span');
    nextSpan.className = 'time-digit digit-enter';
    nextSpan.textContent = newChar;
    slotEl.appendChild(nextSpan);

    // Paksa browser reflow agar transisi CSS berjalan mulus
    void nextSpan.offsetWidth;

    // Geser angka lama ke atas & keluar (-100%)
    currentSpan.classList.remove('digit-current');
    currentSpan.classList.add('digit-exit');

    // Geser angka baru ke tengah (0%)
    nextSpan.classList.remove('digit-enter');
    nextSpan.classList.add('digit-current');

    // Hapus span lama setelah transisi selesai
    setTimeout(() => {
      if (currentSpan.parentNode === slotEl) {
        slotEl.removeChild(currentSpan);
      }
    }, 450);
  }

  destroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const realtimeClock = new RealtimeClock();
