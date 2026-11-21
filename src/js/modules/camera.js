/**
 * Camera Service Module
 * Mengelola akses webcam via WebRTC getUserMedia, fallback mode simulasi, dan screenshot frame capture.
 */

export class CameraService {
  constructor() {
    this.stream = null;
  }

  /**
   * Inisialisasi video webcam ke elemen HTML video
   */
  async initCamera(videoEl, fallbackEl, fallbackMsgEl) {
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        if (this.stream) {
          this.stream.getTracks().forEach(t => t.stop());
        }

        // Coba constraint bertingkat agar kompatibel dengan seluruh webcam (laptop / USB PC)
        const constraintTiers = [
          { video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false },
          { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
          { video: true, audio: false }
        ];

        let stream = null;
        let lastErr = null;
        for (const constraints of constraintTiers) {
          try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            if (stream) break;
          } catch (e) {
            lastErr = e;
          }
        }

        if (!stream) {
          throw lastErr || new Error('Gagal mengakses kamera');
        }

        this.stream = stream;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.style.display = 'block';
          videoEl.onloadedmetadata = () => {
            videoEl.play().catch(e => console.warn('Video play error:', e));
          };
          videoEl.play().catch(e => console.warn('Video play error:', e));
        }
        if (fallbackEl) fallbackEl.style.display = 'none';
      } else {
        this.showFallback(fallbackEl, fallbackMsgEl, 'Perangkat peramban tidak mendukung WebRTC kamera');
      }
    } catch (err) {
      console.info('[Camera] Akses webcam fisik tidak tersedia/dibatasi:', err?.message);
      this.showFallback(fallbackEl, fallbackMsgEl, 'Kamera belum aktif. Klik untuk mengizinkan akses kamera.');
    }
  }

  showFallback(fallbackEl, fallbackMsgEl, msg) {
    if (fallbackEl) {
      fallbackEl.style.display = 'flex';
      fallbackEl.style.cursor = 'pointer';
      // Pasang listener klik untuk mencoba mengaktifkan kamera kembali jika belum aktif
      if (!fallbackEl._retryBound) {
        fallbackEl._retryBound = true;
        fallbackEl.addEventListener('click', () => {
          const videoEl = document.getElementById('camera-video-stream');
          this.initCamera(videoEl, fallbackEl, fallbackMsgEl);
        });
      }
    }
    if (fallbackMsgEl) fallbackMsgEl.textContent = msg;
  }

  /**
   * Mengambil snapshot frame gambar dari webcam
   */
  captureFrame(videoEl, canvasEl) {
    if (videoEl && videoEl.videoWidth > 0 && canvasEl) {
      // Optimasi ukuran foto absensi: skala max 480px, JPEG quality 0.7
      const maxWidth = 480;
      const scale = Math.min(1, maxWidth / videoEl.videoWidth);
      const targetWidth = Math.round(videoEl.videoWidth * scale);
      const targetHeight = Math.round(videoEl.videoHeight * scale);

      canvasEl.width = targetWidth;
      canvasEl.height = targetHeight;
      const ctx = canvasEl.getContext('2d');
      ctx.save();
      // Balik cermin agar foto tersimpan normal
      ctx.translate(targetWidth, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
      ctx.restore();
      return canvasEl.toDataURL('image/jpeg', 0.7);
    }

    // Kembalikan null jika kamera belum aktif/tidak ada frame (JANGAN gunakan logo dummy)
    return null;
  }

  /**
   * Hentikan streaming webcam
   */
  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }
  }
}

export const cameraService = new CameraService();
