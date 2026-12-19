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

        // Constraint kamera hemat daya: 640x480, frameRate ideal 15fps (menghemat CPU/GPU kamera)
        const constraintTiers = [
          {
            video: {
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 15, max: 20 },
              facingMode: 'user',
            },
            audio: false,
          },
          {
            video: {
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 15, max: 20 },
            },
            audio: false,
          },
          { video: true, audio: false },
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
        return true;
      } else {
        this.showFallback(fallbackEl, fallbackMsgEl, 'Perangkat peramban tidak mendukung WebRTC kamera', videoEl);
        return false;
      }
    } catch (err) {
      console.info('[Camera] Akses webcam fisik tidak tersedia/dibatasi:', err?.message);
      this.showFallback(fallbackEl, fallbackMsgEl, 'Kamera belum aktif. Klik untuk mengizinkan akses kamera.', videoEl);
      return false;
    }
  }

  showFallback(fallbackEl, fallbackMsgEl, msg, videoEl = null) {
    if (fallbackEl) {
      fallbackEl.style.display = 'flex';
      fallbackEl.style.cursor = 'pointer';
      // Pasang listener klik untuk mencoba mengaktifkan kamera kembali jika belum aktif
      if (!fallbackEl._retryBound) {
        fallbackEl._retryBound = true;
        fallbackEl.addEventListener('click', () => {
          const targetVideo = videoEl || document.getElementById('camera-video-stream');
          this.initCamera(targetVideo, fallbackEl, fallbackMsgEl);
        });
      }
    }
    if (fallbackMsgEl) fallbackMsgEl.textContent = msg;
  }

  /**
   * Mengambil snapshot frame gambar dari webcam secara asinkron sebagai binary Blob
   * Menggunakan canvas.toBlob yang berjalan asinkron di browser tanpa memblokir main thread
   * @param {HTMLVideoElement} videoEl
   * @param {HTMLCanvasElement} canvasEl
   * @param {number} quality (default 0.7)
   * @returns {Promise<Blob|null>}
   */
  async captureBlob(videoEl, canvasEl = null, quality = 0.7) {
    if (!videoEl || videoEl.videoWidth <= 0) {
      return null;
    }

    const canvas = canvasEl || document.createElement('canvas');
    canvas.style.display = 'none';

    // Skala resolusi foto absensi: max width 480px untuk efisiensi penyimpanan binary
    const maxWidth = 480;
    const scale = Math.min(1, maxWidth / videoEl.videoWidth);
    const targetWidth = Math.round(videoEl.videoWidth * scale);
    const targetHeight = Math.round(videoEl.videoHeight * scale);

    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.save();
    // Balik cermin agar foto tersimpan normal (tidak terbalik secara horizontal)
    ctx.translate(targetWidth, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
    ctx.restore();

    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
    });
  }

  /**
   * Wrapper kompatibilitas legacy untuk snapshot frame (mengembalikan string data URL jika diperlukan)
   */
  async captureFrame(videoEl, canvasEl = null) {
    const blob = await this.captureBlob(videoEl, canvasEl, 0.7);
    if (!blob) return null;
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  /**
   * Hentikan streaming webcam dan bebaskan resource hardware kamera
   */
  stopCamera(videoEl = null) {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (e) {}
      });
      this.stream = null;
    }
    const targetVideo = videoEl || document.getElementById('camera-video-stream');
    if (targetVideo) {
      targetVideo.srcObject = null;
    }
  }
}

export const cameraService = new CameraService();
