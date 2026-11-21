/**
 * Date, Time, and UI Formatting Utilities
 */

export function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateIndo(dateStr) {
  if (!dateStr) return '-';
  try {
    const parts = dateStr.substring(0, 10).split('-');
    if (parts.length === 3) {
      const d = new Date(parts[0], parts[1] - 1, parts[2]);
      return d.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      });
    }
    return dateStr;
  } catch {
    return dateStr;
  }
}

export function formatFullIndoDateTime(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return '-';
  const hariArr = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const bulanArr = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const hari = hariArr[dateObj.getDay()];
  const tgl = dateObj.getDate();
  const bln = bulanArr[dateObj.getMonth()];
  const thn = dateObj.getFullYear();

  let hours = dateObj.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;

  const hh = String(hours).padStart(2, '0');
  const mm = String(dateObj.getMinutes()).padStart(2, '0');

  return `${hari}, ${tgl} ${bln} ${thn} ${hh}:${mm} ${ampm}`;
}

export function formatTimeToAmPm(str) {
  if (!str || str === '-' || str === 'Belum Pulang' || str === 'Belum') return str;
  const match = str.match(/(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(?:AM|PM|WIB))*/i);
  if (!match) return str;

  let hour = parseInt(match[1], 10);
  const ampmExisting = match[0].match(/(AM|PM)/i);
  let ampm = 'AM';
  if (ampmExisting) {
    ampm = ampmExisting[1].toUpperCase();
    if (hour > 12) hour = hour % 12 || 12;
    else if (hour === 0) hour = 12;
  } else {
    ampm = hour >= 12 ? 'PM' : 'AM';
    hour = hour % 12 || 12;
  }

  const hStr = String(hour).padStart(2, '0');
  const mStr = String(match[2]).padStart(2, '0');
  return `${hStr}:${mStr} ${ampm}`;
}

export function formatAbsenDateTime(recordDate, jamAbsenStr) {
  if (!jamAbsenStr || jamAbsenStr === '-' || jamAbsenStr === 'Belum Pulang' || jamAbsenStr.trim() === '') return '-';

  try {
    let year = 2026, month = 11, day = 19;
    if (recordDate && recordDate.length >= 10) {
      const parts = recordDate.substring(0, 10).split('-');
      if (parts.length === 3) {
        year = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10);
        day = parseInt(parts[2], 10);
      }
    } else {
      const now = new Date();
      year = now.getFullYear();
      month = now.getMonth() + 1;
      day = now.getDate();
    }

    const timeMatch = jamAbsenStr.match(/(\d{1,2}):(\d{2})/);
    if (!timeMatch) return jamAbsenStr;

    let hour = parseInt(timeMatch[1], 10);
    const ampmExisting = jamAbsenStr.match(/\b(AM|PM)\b/i);
    let ampm = 'AM';
    if (ampmExisting) {
      ampm = ampmExisting[1].toUpperCase();
    } else {
      ampm = hour >= 12 ? 'PM' : 'AM';
      hour = hour % 12;
      hour = hour ? hour : 12;
    }

    const hh = String(hour).padStart(2, '0');
    const mm = timeMatch[2].padStart(2, '0');

    const mmStr = String(month).padStart(2, '0');
    const ddStr = String(day).padStart(2, '0');

    return `${mmStr}/${ddStr}/${year} ${hh}:${mm} ${ampm}`;
  } catch (err) {
    console.warn('[formatAbsenDateTime] Format error:', err);
    return jamAbsenStr;
  }
}

export function renderStatusBadge(status) {
  const s = (status || '').toLowerCase();
  if (s === 'hadir') {
    return 'Hadir';
  }
  if (s === 'terlambat' || s === 'telat') {
    return 'Terlambat';
  }
  if (s === 'pulang_cepat') {
    return 'Pulang Cepat';
  }
  return status || '-';
}
