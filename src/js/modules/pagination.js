/**
 * Modern Smooth Pagination Module
 * Menghasilkan susunan tombol halaman elips pintar (cth: 1, 2, '...', 199, 200)
 * dan merender kontrol pagination yang responsif, mulus, dan terstandarisasi di semua tabel,
 * lengkap dengan input dropdown pemilih jumlah data per halaman (page size selector).
 */

/**
 * Menghitung array nomor halaman yang ringkas dengan ellipsis '...'
 * Sesuai pola: 1 ... 199 200 agar tidak membanjiri antarmuka dengan ratusan tombol
 * @param {number} currentPage
 * @param {number} totalPages
 * @returns {Array<number|string>}
 */
export function getPaginationItems(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const set = new Set([1, totalPages]);

  // Window sekitar halaman saat ini (current - 1, current, current + 1)
  for (let i = Math.max(1, currentPage - 1); i <= Math.min(totalPages, currentPage + 1); i++) {
    set.add(i);
  }

  // Jika dekat awal, sertakan halaman 2 dan total - 1
  if (currentPage <= 2) {
    set.add(2);
    set.add(totalPages - 1);
  }

  // Jika dekat akhir, sertakan halaman 2 dan total - 1
  if (currentPage >= totalPages - 1) {
    set.add(2);
    set.add(totalPages - 1);
  }

  const sorted = Array.from(set).sort((a, b) => a - b);
  const result = [];
  let prev = 0;

  for (const page of sorted) {
    if (prev > 0) {
      if (page - prev === 2) {
        result.push(prev + 1);
      } else if (page - prev > 2) {
        result.push('...');
      }
    }
    result.push(page);
    prev = page;
  }

  return result;
}

/**
 * Merender pagination bar lengkap (info teks + dropdown page size + tombol prev/next + nomor halaman elips)
 * @param {Object} options
 * @param {HTMLElement|string} options.container - Elemen kontainer atau ID
 * @param {number} options.currentPage - Halaman aktif (1-based)
 * @param {number} options.totalPages - Total jumlah halaman
 * @param {number} options.totalRecords - Total seluruh baris data
 * @param {number} options.limit - Jumlah baris per halaman
 * @param {string} [options.recordLabel] - Label satuan data (cth: 'data riwayat absensi')
 * @param {number[]} [options.pageSizeOptions] - Opsi jumlah data per halaman (default: [5, 10, 15, 25, 50, 100])
 * @param {(newPage: number) => void} options.onPageChange - Callback saat halaman berubah
 * @param {(newPageSize: number) => void} [options.onPageSizeChange] - Callback saat jumlah data per halaman berubah
 */
export function renderPaginationControls({
  container,
  currentPage,
  totalPages,
  totalRecords,
  limit,
  recordLabel = 'data',
  pageSizeOptions = [5, 10, 15, 25, 50, 100],
  onPageChange,
  onPageSizeChange,
  onLimitChange
}) {
  const el = typeof container === 'string' ? document.getElementById(container) : container;
  if (!el) return;

  const validLimit = Math.max(1, Number(limit) || 10);
  const validCurrentPage = Math.max(1, Math.min(currentPage || 1, Math.max(1, totalPages || 1)));
  const validTotalPages = Math.max(1, totalPages || 1);
  const handlePageSizeChange = typeof onPageSizeChange === 'function' ? onPageSizeChange : (typeof onLimitChange === 'function' ? onLimitChange : null);

  // Buat HTML dropdown pemilih jumlah data per halaman (misal: 5, 10, 15, 25, 50, 100)
  let pageSizeHtml = '';
  if (handlePageSizeChange) {
    const allSizes = Array.from(new Set([...pageSizeOptions, validLimit])).sort((a, b) => a - b);
    const optionsHtml = allSizes.map(size => {
      const isSelected = size === validLimit;
      return `<option value="${size}" ${isSelected ? 'selected' : ''}>${size}</option>`;
    }).join('');

    pageSizeHtml = `
      <div class="pagination-size-wrap flex items-center gap-1.5 text-xs text-[#A1A1AA] select-none">
        <span>Tampilkan</span>
        <select class="pagination-size-select" aria-label="Pilih jumlah baris per halaman">
          ${optionsHtml}
        </select>
        <span>per halaman</span>
      </div>
    `;
  }

  // Helper untuk memasang event listener dropdown select
  const attachSizeListener = () => {
    const sizeSelect = el.querySelector('.pagination-size-select');
    if (sizeSelect && handlePageSizeChange) {
      sizeSelect.addEventListener('change', (e) => {
        const target = /** @type {HTMLSelectElement} */ (e.target);
        const newSize = Number(target.value);
        if (newSize && newSize !== validLimit) {
          handlePageSizeChange(newSize);
        }
      });
    }
  };

  if (totalRecords === 0) {
    el.innerHTML = `
      <div class="pagination-left flex items-center gap-3 flex-wrap">
        ${pageSizeHtml}
        ${pageSizeHtml ? '<span class="pagination-divider hidden sm:inline text-[#27272A] select-none">•</span>' : ''}
        <div class="pagination-info text-xs text-[#A1A1AA] font-medium">
          Menampilkan 0 dari 0 ${recordLabel}
        </div>
      </div>
      <div class="pagination-nav flex items-center gap-1.5 flex-wrap"></div>
    `;
    attachSizeListener();
    return;
  }

  const from = (validCurrentPage - 1) * validLimit + 1;
  const to = Math.min(validCurrentPage * validLimit, totalRecords);
  const items = getPaginationItems(validCurrentPage, validTotalPages);

  const prevDisabled = validCurrentPage <= 1;
  const nextDisabled = validCurrentPage >= validTotalPages;

  let buttonsHtml = `
    <button type="button" class="btn-page-nav btn-page-prev" ${prevDisabled ? 'disabled' : ''} aria-label="Halaman Sebelumnya">
      &larr; <span class="hidden sm:inline">Sebelumnya</span>
    </button>
    <div class="pagination-numbers flex items-center gap-1">
  `;

  for (const item of items) {
    if (item === '...') {
      buttonsHtml += `<span class="pagination-ellipsis select-none" aria-hidden="true">&hellip;</span>`;
    } else {
      const isCurrent = item === validCurrentPage;
      buttonsHtml += `
        <button type="button" class="btn-page-num ${isCurrent ? 'active' : ''}" data-page="${item}" ${isCurrent ? 'aria-current="page"' : ''}>
          ${item}
        </button>
      `;
    }
  }

  buttonsHtml += `
    </div>
    <button type="button" class="btn-page-nav btn-page-next" ${nextDisabled ? 'disabled' : ''} aria-label="Halaman Berikutnya">
      <span class="hidden sm:inline">Berikutnya</span> &rarr;
    </button>
  `;

  el.innerHTML = `
    <div class="pagination-left flex items-center gap-3 flex-wrap">
      ${pageSizeHtml}
      ${pageSizeHtml ? '<span class="pagination-divider hidden sm:inline text-[#27272A] select-none">•</span>' : ''}
      <div class="pagination-info text-xs text-[#A1A1AA] font-medium">
        Menampilkan ${from}-${to} dari ${totalRecords} ${recordLabel}
      </div>
    </div>
    <div class="pagination-nav flex items-center gap-1.5 flex-wrap">
      ${buttonsHtml}
    </div>
  `;

  attachSizeListener();

  // Pasang event listener tombol Previous & Next
  const btnPrev = el.querySelector('.btn-page-prev');
  if (btnPrev && !prevDisabled) {
    btnPrev.addEventListener('click', (e) => {
      e.preventDefault();
      onPageChange(validCurrentPage - 1);
    });
  }

  const btnNext = el.querySelector('.btn-page-next');
  if (btnNext && !nextDisabled) {
    btnNext.addEventListener('click', (e) => {
      e.preventDefault();
      onPageChange(validCurrentPage + 1);
    });
  }

  // Pasang event listener nomor halaman
  const numBtns = el.querySelectorAll('.btn-page-num:not(.active)');
  numBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const p = Number(btn.getAttribute('data-page'));
      if (p && p !== validCurrentPage) {
        onPageChange(p);
      }
    });
  });
}
