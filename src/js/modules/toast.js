/**
 * Official SweetAlert2 Integration with Dark Mode & Toast Notifications
 * Memberikan animasi otentik SweetAlert2 (bounce spring, stroke checkmark, pulsing error)
 * dengan palette tema gelap yang elegan dan responsif.
 */
import Swal from 'sweetalert2';
import '@sweetalert2/theme-dark/dark.css';

/**
 * Toast notification mixin (kanan bawah, ramping, responsif & compact, animasi slide right & left)
 */
export const Toast = Swal.mixin({
  toast: true,
  position: 'bottom-end',
  showConfirmButton: false,
  timer: 3000,
  timerProgressBar: false,
  showClass: {
    popup: 'swal2-toast-slide-in-right'
  },
  hideClass: {
    popup: 'swal2-toast-slide-out-right'
  },
  customClass: {
    popup: 'swal2-toast-compact',
    title: 'swal2-toast-compact-title'
  },
  didOpen: (toast) => {
    toast.onmouseenter = Swal.stopTimer;
    toast.onmouseleave = Swal.resumeTimer;
  }
});

/**
 * Toast khusus pembaruan latar belakang (ujung kanan bawah, tanpa badge, durasi 3 detik, animasi slide right & left)
 */
export const UpdateToast = Swal.mixin({
  toast: true,
  position: 'bottom-end',
  showConfirmButton: false,
  timer: 3000,
  timerProgressBar: false,
  showClass: {
    popup: 'swal2-toast-slide-in-right'
  },
  hideClass: {
    popup: 'swal2-toast-slide-out-right'
  },
  customClass: {
    popup: 'custom-update-toast',
    title: 'custom-update-toast-title'
  }
});

/**
 * Helper kompatibilitas notifikasi
 */
export const nativeNotify = {
  toast: (message, type = 'success', duration = 3500) => {
    return Toast.fire({
      icon: type,
      title: message,
      timer: duration
    });
  },
  fire: (options) => Swal.fire(options),
  close: () => Swal.close()
};

// Pastikan window.Swal dan globalThis.Swal selalu mengarah ke instance resmi SweetAlert2
if (typeof window !== 'undefined') {
  window.Swal = Swal;
  window.Toast = Toast;
  window.nativeNotify = nativeNotify;
}
if (typeof globalThis !== 'undefined') {
  globalThis.Swal = Swal;
  globalThis.Toast = Toast;
  globalThis.nativeNotify = nativeNotify;
}

export { Swal };
export default Swal;
