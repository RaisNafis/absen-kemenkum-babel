/**
 * Api Service Module
 * Jembatan komunikasi aman (IPC) antara frontend JavaScript dan backend Rust (Tauri v2).
 * Dilengkapi dengan fallback mock data berbasis SQLite schema database/absensi-flow.txt untuk web preview.
 */

// Helper untuk ekstrak waktu HH:MM dari string datetime absensi
function extractTime(str) {
  if (!str) return null;
  const match = str.match(/\b(\d{2}:\d{2})\b/);
  return match ? match[1] : null;
}

// Mock data identik dengan SQLite database/absensi.db
const MOCK_ADMIN = {
  id: 1,
  name: 'Admin',
  username: 'admin',
  password: 'admin123',
  password_hint: 'admin123',
  status: 'active',
  role: 'admin',
};

const MOCK_USERS = [
  {
    id: 1,
    name: 'Admin',
    username: 'admin',
    password: 'admin123',
    password_hint: 'admin123',
    status: 'active',
    role: 'admin',
    createdAt: '2026-11-17',
  },
];

const MOCK_EMPLOYEES = [
  {
    id: 1,
    username: 'rais',
    name: 'Muhammad Rais Annafis',
    gender: 'L',
    birth_of_date: '1987-03-18',
    phone: '081377889900',
    status: 'active',
    password: 'rais123',
    password_hint: 'rais123',
    created_at: '2026-11-18',
  },
];

const foto_masuk = null;
const foto_pulang = null;

const MOCK_ATTENDANCES = [];

// Helper untuk mengukur dan mencatat ukuran payload per command (requirement #3: Log JSON.stringify(res).length di api.js)
function logPayloadSize(command, res) {
  try {
    const sizeBytes = JSON.stringify(res || {}).length;
    const sizeKb = (sizeBytes / 1024).toFixed(2);
    console.info(`[API Payload] ${command} -> ${sizeKb} KB (${sizeBytes} bytes)`);
  } catch (_) {}
}

import { validateIpcPayload } from './services/ipc-contract.js';

// Cache in-flight requests untuk deduplikasi query identik
const _pendingRequests = new Map();
// AbortController aktif untuk pembatalan request filter terdahulu
const _activeAbortControllers = new Map();

export class ApiService {
  /**
   * Helper untuk mendapatkan fungsi invoke Tauri IPC yang valid
   * Mendukung Tauri v2 (window.__TAURI_INTERNALS__.invoke), Tauri core (window.__TAURI__.core.invoke),
   * dan legacy global (window.__TAURI__.invoke).
   */
  static getTauriInvoke() {
    if (typeof window === 'undefined') return null;
    if (typeof window.__TAURI_INTERNALS__?.invoke === 'function') {
      return window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__);
    }
    if (typeof window.__TAURI__?.core?.invoke === 'function') {
      return window.__TAURI__.core.invoke.bind(window.__TAURI__.core);
    }
    if (typeof window.__TAURI__?.invoke === 'function') {
      return window.__TAURI__.invoke.bind(window.__TAURI__);
    }
    return null;
  }

  /**
   * Cek ketersediaan core Tauri IPC
   * @returns {boolean}
   */
  static isTauriAvailable() {
    try {
      return Boolean(ApiService.getTauriInvoke());
    } catch (_) {
      return false;
    }
  }

  /**
   * Batalkan request aktif untuk command tertentu jika ada
   * @param {string} command
   */
  static abortActiveCommand(command) {
    if (_activeAbortControllers.has(command)) {
      try {
        _activeAbortControllers.get(command).abort();
      } catch (_) {}
      _activeAbortControllers.delete(command);
    }
  }

  /**
   * Panggilan ke preview server HTTP SQLite API jika berjalan di browser (non-Tauri)
   */
  static async callServerApi(command, payload = {}, signal = null) {
    try {
      const session = typeof sessionManager !== 'undefined' ? sessionManager.getSession() : null;
      const headers = { 'Content-Type': 'application/json' };
      if (session?.session_id) {
        headers['X-Session-ID'] = session.session_id;
      }
      const res = await fetch('/api/invoke', {
        method: 'POST',
        headers,
        body: JSON.stringify({ command, payload, session_id: session?.session_id }),
        signal: signal || undefined,
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      if (e.name === 'AbortError') {
        return { success: false, aborted: true, error: 'Query dibatalkan oleh filter baru.' };
      }
      console.warn('[ApiService] Server API fetch failed, fallback to local mock:', e);
    }
    return null;
  }

  /**
   * Eksekusi request dengan deduplikasi promise dan dukungan AbortController
   * @param {string} command 
   * @param {Record<string, any>} payload 
   * @param {boolean} canCancelPrevious 
   * @returns {Promise<any>}
   */
  static async executeRequest(command, payload = {}, canCancelPrevious = false) {
    const validation = validateIpcPayload(command, payload);
    if (!validation.valid) {
      console.warn(`[IPC Contract Check] ${command}: ${validation.error}`, payload);
    }
    const dedupeKey = `${command}:${JSON.stringify(payload || {})}`;
    if (_pendingRequests.has(dedupeKey)) {
      return _pendingRequests.get(dedupeKey);
    }

    let controller = null;
    if (canCancelPrevious) {
      this.abortActiveCommand(command);
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        _activeAbortControllers.set(command, controller);
      }
    }

    const promise = (async () => {
      try {
        let res = null;
        const tauriInvoke = ApiService.getTauriInvoke();
        if (tauriInvoke) {
          res = await tauriInvoke(command, payload);
        } else {
          const serverRes = await this.callServerApi(command, payload, controller?.signal);
          if (serverRes) {
            res = serverRes;
          } else {
            console.info(`[Tauri Mock] Invoke command: '${command}'`, payload);
            await new Promise((resolve) => setTimeout(resolve, 100));
            res = { success: true, message: `Mock response for ${command}` };
          }
        }
        logPayloadSize(command, res);
        return res;
      } finally {
        _pendingRequests.delete(dedupeKey);
        if (controller && _activeAbortControllers.get(command) === controller) {
          _activeAbortControllers.delete(command);
        }
      }
    })();

    _pendingRequests.set(dedupeKey, promise);
    return promise;
  }

  /**
   * Memanggil Tauri command dengan penanganan fallback
   * @param {string} command 
   * @param {Record<string, any>} payload 
   * @returns {Promise<any>}
   */
  static async invoke(command, payload = {}) {
    return await this.executeRequest(command, payload, false);
  }

  /**
   * Autentikasi Login Pengguna (Admin / Pegawai)
   * Dummy Admin: admin@kemenkumbabel.id / admin123
   * @param {string} username 
   * @param {string} password 
   * @param {boolean} remember 
   * @returns {Promise<{success: boolean, data?: any, error?: string}>}
   */
  static async login(username, password, remember = false) {
    try {
      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        const response = await tauriInvoke('login', {
          request: { username, password, remember },
        });
        logPayloadSize('login', response);
        return response;
      }

      const serverRes = await this.callServerApi('login', { username, password, remember });
      if (serverRes) {
        logPayloadSize('login', serverRes);
        return serverRes;
      }

      // Fallback web preview jika server API tidak merespons (zero artificial delay)
      const cleanUser = (username || '').trim().toLowerCase();
      const cleanPass = (password || '').trim();

      // Cek admin
      if ((cleanUser === 'admin' || cleanUser === 'admin@kemenkumbabel.id') && cleanPass === MOCK_ADMIN.password) {
        if (remember) this.saveMockRememberAccount('admin', password);
        const mockRes = {
          success: true,
          message: 'Autentikasi berhasil diverifikasi.',
          data: {
            user: {
              id: MOCK_ADMIN.id,
              username: 'admin',
              nama: 'Admin',
              name: 'Admin',
              role: MOCK_ADMIN.role,
            },
            session_id: 'sess_' + Date.now().toString(16),
          },
        };
        logPayloadSize('login', mockRes);
        return mockRes;
      }

      // Cek user admin
      const userObj = MOCK_USERS.find(u => 
        (u.username.toLowerCase() === cleanUser || u.name.toLowerCase().includes(cleanUser)) &&
        u.password === cleanPass &&
        u.status === 'active'
      );
      if (userObj) {
        if (remember) this.saveMockRememberAccount(userObj.username, password);
        const mockRes = {
          success: true,
          message: 'Autentikasi berhasil diverifikasi.',
          data: {
            user: {
              id: userObj.id,
              username: userObj.username,
              nama: userObj.name,
              name: userObj.name,
              role: userObj.role || 'admin',
            },
            session_id: 'sess_' + Date.now().toString(16),
          },
        };
        logPayloadSize('login', mockRes);
        return mockRes;
      }

      // Cek pegawai
      const emp = MOCK_EMPLOYEES.find(e => 
        (e.username.toLowerCase() === cleanUser || 
         e.name.toLowerCase().includes(cleanUser) || 
         (cleanUser === 'muhammad.rais' && e.username === 'rais') ||
         (cleanUser === 'rais' && e.username === 'muhammad.rais')) &&
        (cleanPass === (e.password || 'rais123') || cleanPass === 'rais123') &&
        e.status === 'active'
      );

      if (emp) {
        if (remember) this.saveMockRememberAccount(emp.username, password);
        const mockRes = {
          success: true,
          message: 'Autentikasi berhasil diverifikasi.',
          data: {
            user: {
              id: emp.id,
              username: emp.username,
              nama: emp.name,
              name: emp.name,
              role: 'employee',
            },
            session_id: 'sess_' + Date.now().toString(16),
          },
        };
        logPayloadSize('login', mockRes);
        return mockRes;
      }

      let hint = null;
      if (cleanUser === 'admin' || cleanUser === 'admin@kemenkumbabel.id') {
        hint = MOCK_ADMIN.password_hint || 'admin123';
      } else if (cleanUser === 'rais' || cleanUser === 'muhammad.rais') {
        hint = 'rais123';
      } else if (cleanUser === 'testuser' || cleanUser === 'test user') {
        hint = 'ini hint';
      }

      return {
        success: false,
        message: 'Request failed',
        error: 'Username atau kata sandi salah. Silakan periksa kembali.',
        password_hint: hint,
      };
    } catch (error) {
      console.error('[ApiService] Login Error:', error);
      return {
        success: false,
        error: error?.message || 'Gagal terhubung ke layanan autentikasi.',
      };
    }
  }

  /**
   * Helper internal untuk menyimpan akun ke localStorage pada mode browser/preview
   */
  static saveMockRememberAccount(username, password) {
    try {
      let saved = JSON.parse(localStorage.getItem('sedulang_remember_passwords') || '[]');
      const clean = (username || '').trim().toLowerCase();
      const idx = saved.findIndex(s => (s.username || '').toLowerCase() === clean);
      if (idx >= 0) {
        saved[idx].password = password;
      } else {
        saved.unshift({ id: Date.now(), username, password });
      }
      localStorage.setItem('sedulang_remember_passwords', JSON.stringify(saved));
    } catch (_) {}
  }

  /**
   * Ambil daftar akun tersimpan dari database (remember_password)
   * @returns {Promise<Array<{id: number, username: string, password: string}>>}
   */
  static async getSavedAccounts() {
    try {
      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        const response = await tauriInvoke('get_saved_accounts');
        if (response && response.success && Array.isArray(response.data)) {
          try {
            localStorage.setItem('sedulang_remember_passwords', JSON.stringify(response.data));
          } catch (_) {}
          return response.data;
        }
      }
      // Fallback web / preview dari localStorage
      const raw = localStorage.getItem('sedulang_remember_passwords');
      if (raw) {
        try {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) return list;
        } catch (_) {}
      }
      return [];
    } catch (err) {
      console.warn('[ApiService] Gagal mengambil saved accounts:', err);
      return [];
    }
  }

  /**
   * Simpan akun ke database (remember_password)
   * @param {string} username
   * @param {string} password
   * @returns {Promise<{success: boolean, message?: string}>}
   */
  static async saveSavedAccount(username, password) {
    try {
      this.saveMockRememberAccount(username, password);
      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        return await tauriInvoke('save_saved_account', { username, password });
      }
      return { success: true };
    } catch (err) {
      console.warn('[ApiService] Gagal menyimpan akun tersimpan:', err);
      return { success: false, error: err?.message };
    }
  }

  /**
   * Hapus akun tersimpan berdasarkan ID
   * @param {number} id
   * @returns {Promise<{success: boolean, message?: string}>}
   */
  static async deleteSavedAccount(id) {
    try {
      const numId = Number(id);
      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        await tauriInvoke('delete_saved_account', { id: numId });
      }
      // Sinkronkan juga ke localStorage
      const raw = localStorage.getItem('sedulang_remember_passwords');
      if (raw) {
        try {
          let list = JSON.parse(raw);
          if (Array.isArray(list)) {
            list = list.filter(item => Number(item.id) !== numId);
            localStorage.setItem('sedulang_remember_passwords', JSON.stringify(list));
          }
        } catch (_) {}
      }
      return { success: true, message: 'Akun dihapus' };
    } catch (err) {
      console.warn('[ApiService] Gagal menghapus saved account:', err);
      return { success: false, error: err?.message };
    }
  }

  /**
   * Logout dan bersihkan sesi di backend Tauri / preview server
   * @returns {Promise<{success: boolean, message?: string}>}
   */
  static async logout() {
    try {
      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        const res = await tauriInvoke('logout');
        logPayloadSize('logout', res);
        return res;
      }
      const serverRes = await this.callServerApi('logout');
      if (serverRes) {
        logPayloadSize('logout', serverRes);
        return serverRes;
      }
      return { success: true, message: 'Logout berhasil diverifikasi.' };
    } catch (e) {
      console.warn('[ApiService] Logout error:', e);
      return { success: true };
    }
  }

  /**
   * Screen-shaped endpoint: Admin Dashboard snapshot (1 IPC call)
   * Mengembalikan: summary, trend_7_hari, komposisi_status, recent_10, total_employee, total_users
   * @param {string|null} date YYYY-MM-DD
   */
  static async getAdminDashboard(date = null) {
    try {
      const res = await this.executeRequest('get_admin_dashboard', { date }, true);
      if (res) return res;

      const summaryRes = await this.getDashboardSummary(date);
      return {
        success: true,
        data: {
          summary: summaryRes.data,
          trend_7_hari: [],
          komposisi_status: { tepat_waktu: 0, telat_masuk: 0, tidak_absen_pergi: 0 },
          recent_10: [],
          total_employee: summaryRes.data?.total_pegawai || 0,
          total_users: 1,
        },
      };
    } catch (error) {
      console.error('[ApiService] getAdminDashboard error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Screen-shaped endpoint: Halaman Riwayat Absensi (tabel terpaginasi + 7 hari tren + komposisi)
   * @param {string|null} date
   * @param {string|null} search
   * @param {number|null} page
   * @param {number|null} pageSize
   */
  static async getAttendancePage(date = null, search = null, page = 1, pageSize = 10) {
    try {
      const sizeNum = Math.max(1, Number(pageSize) || 10);
      const pageNum = Math.max(1, Number(page) || 1);
      const res = await this.executeRequest('get_attendance_page', {
        date,
        search,
        page: pageNum,
        pageSize: sizeNum,
        page_size: sizeNum,
        limit: sizeNum,
      }, true);
      if (res) return res;

      return {
        success: true,
        data: {
          records: [],
          total_records: 0,
          page: pageNum,
          pageSize: sizeNum,
          page_size: sizeNum,
          total_pages: 1,
          trend_7_hari: [],
          komposisi_status: { tepat_waktu: 0, telat_masuk: 0, tidak_absen_pergi: 0 },
        },
      };
    } catch (error) {
      console.error('[ApiService] getAttendancePage error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Screen-shaped endpoint: Employee Dashboard / Layar Absen (profil + absensi hari ini + 30 riwayat pribadi)
   * @param {number} employeeId
   * @param {string|null} date
   */
  static async getEmployeeDashboard(employeeId, date = null) {
    try {
      const empNum = Number(employeeId) || 1;
      const res = await this.executeRequest('get_employee_dashboard', {
        employee_id: empNum,
        employeeId: empNum,
        date,
      }, true);
      if (res) return res;

      return {
        success: true,
        data: {
          profile: null,
          today_attendance: null,
          recent_history: [],
        },
      };
    } catch (error) {
      console.error('[ApiService] getEmployeeDashboard error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil ringkasan statistik kartu Admin Dashboard
   * @param {string|null} date YYYY-MM-DD
   */
  static async getDashboardSummary(date = null) {
    try {
      const res = await this.executeRequest('get_dashboard_summary', { date }, true);
      if (res) return res;

      const targetDate = date || '2026-11-18';
      const recordsForDate = MOCK_ATTENDANCES.filter(a => a.createdAt.startsWith(targetDate));
      
      const totalPegawai = MOCK_EMPLOYEES.filter(e => e.status === 'active').length;
      const totalHadir = new Set(recordsForDate.map(a => a.employee_id)).size;
      const tidakAbsenPergi = Math.max(0, totalPegawai - totalHadir);
      const tidakAbsenPulangRaw = recordsForDate.filter(a => !a.jam_absen_pulang || a.jam_absen_pulang === '-').length;
      const tidakAbsenPulang = new Date().getHours() >= 18 ? tidakAbsenPulangRaw : 0;
      const telatMasuk = recordsForDate.filter(a => {
        const tMasuk = extractTime(a.jam_absen_masuk);
        return tMasuk && tMasuk > '08:00';
      }).length;
      const pulangCepat = recordsForDate.filter(a => {
        const tPulang = extractTime(a.jam_absen_pulang);
        return tPulang && tPulang < '16:30' && tPulang !== '-';
      }).length;
      const telatAbsen = recordsForDate.filter(a => {
        const tMasuk = extractTime(a.jam_absen_masuk);
        const tPulang = extractTime(a.jam_absen_pulang);
        return (tMasuk && tMasuk > '08:00') || (tPulang && tPulang < '16:30' && tPulang !== '-');
      }).length;

      return {
        success: true,
        data: {
          tidak_absen_pergi: tidakAbsenPergi,
          tidak_absen_pulang: tidakAbsenPulang,
          telat_absen: telatAbsen,
          telat_masuk: telatMasuk,
          pulang_cepat: pulangCepat,
          total_hadir: totalHadir,
          total_pegawai: totalPegawai,
        },
      };
    } catch (error) {
      console.error('[ApiService] getDashboardSummary error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil daftar riwayat absensi dengan opsional filter tanggal, search, dan pagination
   * @param {string|null} date 
   * @param {string|null} search 
   * @param {number|null} limit
   * @param {number|null} offset
   */
  static async getAttendanceRecords(date = null, search = null, limit = null, offset = null) {
    try {
      const res = await this.executeRequest('get_attendance_records', { date, search, limit, offset }, true);
      if (res) return res;

      let records = [...MOCK_ATTENDANCES];
      if (date && date.trim() !== '') {
        records = records.filter(r => r.createdAt.startsWith(date.trim()));
      }
      if (search && search.trim() !== '') {
        const q = search.trim().toLowerCase();
        records = records.filter(r => 
          (r.employee_name && r.employee_name.toLowerCase().includes(q)) ||
          (r.employee_username && r.employee_username.toLowerCase().includes(q))
        );
      }
      if (limit && limit > 0) {
        const start = offset || 0;
        records = records.slice(start, start + limit);
      }

      return {
        success: true,
        data: records.map(({ foto_absen_masuk, foto_absen_pulang, ...rest }) => rest),
      };
    } catch (error) {
      console.error('[ApiService] getAttendanceRecords error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil catatan absensi khusus milik pegawai yang sedang login
   * @param {number|string} employeeId 
   * @param {string|null} date 
   * @param {number|null} limit 
   * @param {number|null} offset 
   */
  static async getMyAttendance(employeeId, date = null, limit = null, offset = null) {
    try {
      const empNum = Number(employeeId) || 1;
      const res = await this.executeRequest('get_my_attendance', {
        employee_id: empNum,
        employeeId: empNum,
        date,
        limit,
        offset,
      }, true);
      if (res) return res;

      let records = MOCK_ATTENDANCES.filter(a => Number(a.employee_id) === Number(employeeId));
      if (date && date.trim() !== '') {
        records = records.filter(r => r.createdAt.startsWith(date.trim()));
      }
      if (limit && limit > 0) {
        const start = offset || 0;
        records = records.slice(start, start + limit);
      }

      return {
        success: true,
        data: records.map(({ foto_absen_masuk, foto_absen_pulang, ...rest }) => rest),
      };
    } catch (error) {
      console.error('[ApiService] getMyAttendance error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil rincian lengkap satu data absensi beserta foto (On demand untuk modal)
   * @param {number|string} id 
   */
  static async getAttendanceDetail(id) {
    try {
      const res = await this.executeRequest('get_attendance_detail', { id: Number(id) }, false);
      if (res) return res;

      const record = MOCK_ATTENDANCES.find(r => r.id === Number(id));
      if (!record) {
        return { success: false, error: 'Data absensi tidak ditemukan' };
      }

      return {
        success: true,
        data: { ...record },
      };
    } catch (error) {
      console.error('[ApiService] getAttendanceDetail error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil daftar pegawai terpaginasi (Admin)
   * @param {number} [page]
   * @param {number} [pageSize]
   * @param {string|null} [search]
   * @param {string|null} [date]
   * @param {boolean} [all]
   */
  static async getEmployeeList(page = 1, pageSize = 10, search = null, date = null, all = false) {
    try {
      const sizeNum = Math.max(1, Number(pageSize) || 10);
      const pageNum = Math.max(1, Number(page) || 1);
      const payload = {
        page: pageNum,
        pageSize: sizeNum,
        page_size: sizeNum,
        limit: sizeNum,
        search: search || null,
        date: date || null,
        all: Boolean(all),
      };
      const res = await this.executeRequest('get_employee_list', payload, true);
      if (res) return res;

      return {
        success: true,
        data: {
          records: MOCK_EMPLOYEES.map(({ password, password_hint, ...rest }) => rest),
          total_records: MOCK_EMPLOYEES.length,
          page: pageNum,
          pageSize: sizeNum,
          page_size: sizeNum,
          total_pages: Math.ceil(MOCK_EMPLOYEES.length / sizeNum) || 1,
          stats: { total: MOCK_EMPLOYEES.length, aktif: MOCK_EMPLOYEES.length, nonaktif: 0, pria: 1, wanita: 0 },
          addition_log: []
        },
      };
    } catch (error) {
      console.error('[ApiService] getEmployeeList error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Tambah data pegawai baru
   */
  static async createEmployee(payload) {
    try {
      const res = await this.executeRequest('create_employee', { payload }, false);
      if (res) return res;

      const existing = MOCK_EMPLOYEES.find(e => e.username.toLowerCase() === payload.username.toLowerCase());
      if (existing) {
        return { success: false, error: `Username '${payload.username}' sudah digunakan oleh pegawai lain.` };
      }

      const newId = (MOCK_EMPLOYEES.length > 0 ? Math.max(...MOCK_EMPLOYEES.map(e => e.id || 0)) : 0) + 1;
      const newEmp = {
        id: newId,
        username: payload.username,
        name: payload.name,
        gender: payload.gender || 'L',
        birth_of_date: payload.birth_of_date || '1990-01-01',
        phone: payload.phone || '08123456789',
        status: payload.status || 'active',
        password: payload.password || 'admin123',
        password_hint: payload.password_hint || payload.username,
        created_at: payload.created_at || new Date().toISOString().slice(0, 10)
      };
      MOCK_EMPLOYEES.push(newEmp);
      return { success: true, data: newEmp, message: 'Berhasil menambahkan pegawai baru' };
    } catch (error) {
      console.error('[ApiService] createEmployee error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Perbarui data pegawai yang sudah ada
   */
  static async updateEmployee(payload) {
    try {
      const res = await this.executeRequest('update_employee', { payload }, false);
      if (res) return res;

      const dup = MOCK_EMPLOYEES.find(e => e.id !== Number(payload.id) && e.username.toLowerCase() === payload.username.toLowerCase());
      if (dup) {
        return { success: false, error: `Username '${payload.username}' sudah digunakan oleh pegawai lain.` };
      }

      const idx = MOCK_EMPLOYEES.findIndex(e => e.id === Number(payload.id));
      if (idx !== -1) {
        MOCK_EMPLOYEES[idx] = { ...MOCK_EMPLOYEES[idx], ...payload };
        return { success: true, data: MOCK_EMPLOYEES[idx], message: 'Berhasil memperbarui data pegawai' };
      }
      return { success: false, error: 'Pegawai tidak ditemukan' };
    } catch (error) {
      console.error('[ApiService] updateEmployee error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Hapus pegawai dari database
   */
  static async deleteEmployee(id) {
    try {
      const res = await this.executeRequest('delete_employee', { id: Number(id) }, false);
      if (res) return res;

      const idx = MOCK_EMPLOYEES.findIndex(e => e.id === Number(id));
      if (idx !== -1) {
        MOCK_EMPLOYEES.splice(idx, 1);
        return { success: true, message: 'Berhasil menghapus pegawai' };
      }
      return { success: false, error: 'Pegawai tidak ditemukan' };
    } catch (error) {
      console.error('[ApiService] deleteEmployee error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Hapus catatan absensi dari database
   * @param {number|string} id
   */
  static async deleteAttendance(id) {
    try {
      const res = await this.executeRequest('delete_attendance', { id: Number(id) }, false);
      if (res) return res;

      const idx = MOCK_ATTENDANCES.findIndex(a => a.id === Number(id));
      if (idx !== -1) {
        MOCK_ATTENDANCES.splice(idx, 1);
        return { success: true, message: 'Berhasil menghapus catatan absensi' };
      }
      return { success: false, error: 'Catatan absensi tidak ditemukan' };
    } catch (error) {
      console.error('[ApiService] deleteAttendance error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil daftar seluruh user terpaginasi (tabel users)
   * @param {number} [page]
   * @param {number} [pageSize]
   * @param {string|null} [search]
   * @param {string|null} [date]
   * @param {boolean} [all]
   */
  static async getUserList(page = 1, pageSize = 10, search = null, date = null, all = false) {
    try {
      const sizeNum = Math.max(1, Number(pageSize) || 10);
      const pageNum = Math.max(1, Number(page) || 1);
      const payload = {
        page: pageNum,
        pageSize: sizeNum,
        page_size: sizeNum,
        limit: sizeNum,
        search: search || null,
        date: date || null,
        all: Boolean(all),
      };
      const res = await this.executeRequest('get_user_list', payload, true);
      if (res) return res;

      return {
        success: true,
        data: {
          records: MOCK_USERS.map(({ password, password_hint, ...rest }) => rest),
          total_records: MOCK_USERS.length,
          page: pageNum,
          pageSize: sizeNum,
          page_size: sizeNum,
          total_pages: Math.ceil(MOCK_USERS.length / sizeNum) || 1,
          stats: { total: MOCK_USERS.length, aktif: MOCK_USERS.length, nonaktif: 0, baru: 1 },
          addition_log: []
        },
      };
    } catch (error) {
      console.error('[ApiService] getUserList error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Tambah user baru (tabel users)
   */
  static async createUser(payload) {
    try {
      const res = await this.executeRequest('create_user', { payload }, false);
      if (res) return res;

      const existing = MOCK_USERS.find(u => u.username.toLowerCase() === payload.username.toLowerCase());
      if (existing) {
        return { success: false, error: `Username '${payload.username}' sudah digunakan oleh pengguna lain.` };
      }

      const newId = (MOCK_USERS.length > 0 ? Math.max(...MOCK_USERS.map(u => u.id || 0)) : 0) + 1;
      const newUser = {
        id: newId,
        username: payload.username,
        name: payload.name,
        password: payload.password || 'admin123',
        password_hint: payload.password_hint || payload.username,
        status: payload.status || 'active',
        role: payload.role || 'admin',
        createdAt: new Date().toISOString().slice(0, 10),
      };
      MOCK_USERS.push(newUser);
      return { success: true, data: newUser, message: 'Berhasil menambahkan user baru' };
    } catch (error) {
      console.error('[ApiService] createUser error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Perbarui data user yang sudah ada
   */
  static async updateUser(payload) {
    try {
      const res = await this.executeRequest('update_user', { payload }, false);
      if (res) return res;

      const dup = MOCK_USERS.find(e => e.id !== Number(payload.id) && e.username.toLowerCase() === payload.username.toLowerCase());
      if (dup) {
        return { success: false, error: `Username '${payload.username}' sudah digunakan oleh pengguna lain.` };
      }

      const idx = MOCK_USERS.findIndex(u => u.id === Number(payload.id));
      if (idx !== -1) {
        MOCK_USERS[idx] = { ...MOCK_USERS[idx], ...payload };
        return { success: true, data: MOCK_USERS[idx], message: 'Berhasil memperbarui data user' };
      }
      return { success: false, error: 'User tidak ditemukan' };
    } catch (error) {
      console.error('[ApiService] updateUser error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Hapus user dari database
   */
  static async deleteUser(id) {
    try {
      const res = await this.executeRequest('delete_user', { id: Number(id) }, false);
      if (res) return res;

      if (Number(id) === 1) {
        return { success: false, error: 'Akun administrator utama tidak dapat dihapus.' };
      }
      const idx = MOCK_USERS.findIndex(u => u.id === Number(id));
      if (idx !== -1) {
        MOCK_USERS.splice(idx, 1);
        return { success: true, message: 'Berhasil menghapus user' };
      }
      return { success: false, error: 'User tidak ditemukan' };
    } catch (error) {
      console.error('[ApiService] deleteUser error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Export absensi ke format file CSV
   * @param {string|null} date 
   */
  static async exportAttendanceCsv(date = null) {
    try {
      const res = await this.executeRequest('export_attendance_csv', { date }, false);
      if (res) return res;

      let records = [...MOCK_ATTENDANCES];
      if (date && date.trim() !== '') {
        records = records.filter(r => r.createdAt.startsWith(date.trim()));
      }

      let csv = 'No,ID,Nama Pegawai,Username,Tanggal,Jam Masuk,Jam Pulang,Status Kehadiran\n';
      records.forEach((r, idx) => {
        csv += `${idx + 1},${r.id},"${r.employee_name}","${r.employee_username}",${r.createdAt.slice(0, 10)},"${r.jam_absen_masuk || '-'}","${r.jam_absen_pulang || '-'}","${r.status_kehadiran || 'Hadir'}"\n`;
      });

      return {
        success: true,
        data: csv,
      };
    } catch (error) {
      console.error('[ApiService] exportAttendanceCsv error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Mengambil binary bytes foto absensi secara on-demand via IPC binary Response
   * @param {number} id - Attendance ID
   * @param {'masuk'|'pulang'} tipe - Tipe absen
   * @returns {Promise<Blob|null>}
   */
  static async getAttendancePhoto(id, tipe) {
    try {
      const cacheKey = `${Number(id)}_${String(tipe)}`;
      if (!ApiService._photoBlobCache) ApiService._photoBlobCache = new Map();
      if (ApiService._photoBlobCache.has(cacheKey)) {
        return ApiService._photoBlobCache.get(cacheKey);
      }

      const storeCache = (blob) => {
        if (blob && blob.size > 0) {
          if (ApiService._photoBlobCache.size >= 40) {
            const firstKey = ApiService._photoBlobCache.keys().next().value;
            if (firstKey !== undefined) ApiService._photoBlobCache.delete(firstKey);
          }
          ApiService._photoBlobCache.set(cacheKey, blob);
        }
        return blob;
      };

      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        const responseBytes = await tauriInvoke('get_attendance_photo', {
          id: Number(id),
          tipe: String(tipe),
        });
        if (!responseBytes) return null;
        const u8 = responseBytes instanceof Uint8Array ? responseBytes : new Uint8Array(responseBytes);
        if (u8.length === 0) return null;
        const blob = new Blob([u8], { type: 'image/jpeg' });
        console.info(`[API Payload] get_attendance_photo -> ${(blob.size / 1024).toFixed(2)} KB (${blob.size} bytes)`);
        return storeCache(blob);
      }

      // Preview server (Web)
      const session = typeof sessionManager !== 'undefined' ? sessionManager.getSession() : null;
      const headers = {};
      if (session?.session_id) {
        headers['X-Session-ID'] = session.session_id;
      }
      const res = await fetch(`/api/attendance/photo?id=${id}&tipe=${tipe}`, { headers });
      if (res.ok && res.status !== 204) {
        const blob = await res.blob();
        if (blob && blob.size > 0 && (blob.type.startsWith('image/') || blob.type === 'application/octet-stream')) {
          console.info(`[API Payload] get_attendance_photo -> ${(blob.size / 1024).toFixed(2)} KB (${blob.size} bytes)`);
          return storeCache(blob);
        }
      }
      return null;
    } catch (error) {
      console.warn('[ApiService] getAttendancePhoto error:', error);
      return null;
    }
  }

  /**
   * Merekam absensi baru (masuk / pulang) dengan foto webcam
   * Sesuai alur: "Jam Absen Masuk dan Pulang otomatis berdasarkan waktu sistem"
   * Mendukung binary Blob / foto_bytes tanpa konversi base64 string
   */
  static async recordAttendance(payload) {
    try {
      let fotoBytes = null;
      if (payload.foto_blob instanceof Blob) {
        const buf = await payload.foto_blob.arrayBuffer();
        fotoBytes = Array.from(new Uint8Array(buf));
      } else if (payload.foto_bytes) {
        fotoBytes = Array.from(payload.foto_bytes);
      }

      const reqPayload = {
        employee_id: Number(payload.employee_id),
        tipe: payload.tipe,
        jam: payload.jam,
        foto_bytes: fotoBytes,
        foto: payload.foto || null,
      };

      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        const res = await tauriInvoke('record_attendance', { payload: reqPayload });
        logPayloadSize('record_attendance', res);
        return res;
      }

      const serverRes = await this.callServerApi('record_attendance', reqPayload);
      if (serverRes) {
        logPayloadSize('record_attendance', serverRes);
        return serverRes;
      }

      const emp = MOCK_EMPLOYEES.find(e => e.id === payload.employee_id) || { name: 'Pegawai Kanwil', username: 'pegawai' };
      const nowStr = payload.jam || new Date().toTimeString().slice(0, 8);
      const today = new Date().toISOString().slice(0, 10);

      let record = MOCK_ATTENDANCES.find(a => a.employee_id === payload.employee_id && a.createdAt.startsWith(today));
      if (payload.tipe === 'masuk') {
        if (!record) {
          record = {
            id: MOCK_ATTENDANCES.length + 1,
            createdAt: `${today} ${new Date().toLocaleTimeString('id-ID', { hour12: false })}`,
            jam_absen_masuk: nowStr,
            jam_absen_pulang: null,
            foto_absen_masuk: payload.foto || null,
            foto_absen_pulang: null,
            employee_id: payload.employee_id,
            employee_name: emp.name,
            employee_username: emp.username,
            status_kehadiran: 'Belum Pulang',
          };
          MOCK_ATTENDANCES.unshift(record);
        } else {
          record.jam_absen_masuk = nowStr;
          record.foto_absen_masuk = payload.foto || record.foto_absen_masuk;
        }
      } else {
        if (record) {
          record.jam_absen_pulang = nowStr;
          record.foto_absen_pulang = payload.foto || null;
          record.status_kehadiran = 'Selesai';
        } else {
          record = {
            id: MOCK_ATTENDANCES.length + 1,
            createdAt: `${today} ${new Date().toLocaleTimeString('id-ID', { hour12: false })}`,
            jam_absen_masuk: null,
            jam_absen_pulang: nowStr,
            foto_absen_masuk: null,
            foto_absen_pulang: payload.foto || null,
            employee_id: payload.employee_id,
            employee_name: emp.name,
            employee_username: emp.username,
            status_kehadiran: 'Selesai',
          };
          MOCK_ATTENDANCES.unshift(record);
        }
      }

      const res = {
        success: true,
        data: record,
        message: payload.tipe === 'masuk' ? 'Absen masuk berhasil dicatat!' : 'Absen pulang berhasil dicatat!',
      };
      logPayloadSize('record_attendance', res);
      return res;
    } catch (error) {
      console.error('[ApiService] recordAttendance error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil status absensi hari ini untuk employee pada tab Absen Otomatis
   * @param {number} employeeId
   * @param {string|null} date
   */
  static async getAutoAbsenTodayStatus(employeeId, date = null) {
    try {
      const empNum = Number(employeeId) || 0;
      if (!empNum) return { success: false, error: 'ID pegawai tidak valid.' };
      const res = await this.executeRequest(
        'get_auto_absen_today_status',
        { employeeId: empNum, employee_id: empNum, date },
        false
      );
      if (res) return res;
      const today = date || new Date().toISOString().slice(0, 10);
      const found = MOCK_ATTENDANCES.find(
        (a) => Number(a.employee_id) === empNum && (a.createdAt || '').startsWith(today)
      );
      return { success: true, data: found || null };
    } catch (error) {
      console.error('[ApiService] getAutoAbsenTodayStatus error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil daftar leaderboard absensi hari ini untuk tab Absen Otomatis
   * @param {string|null} date
   */
  static async getAutoAbsenTodayLeaderboard(date = null) {
    try {
      const res = await this.executeRequest(
        'get_auto_absen_today_leaderboard',
        { date },
        false
      );
      if (res) return res;
      const today = date || new Date().toISOString().slice(0, 10);
      const items = MOCK_ATTENDANCES.filter(
        (a) => (a.createdAt || '').startsWith(today) && (a.jam_absen_masuk || a.jam_absen_pulang)
      );
      return { success: true, data: items };
    } catch (error) {
      console.error('[ApiService] getAutoAbsenTodayLeaderboard error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Rekam absensi dari tab Absen Otomatis berdasarkan hasil face detector
   * @param {any} payload
   */
  static async recordAutoAttendance(payload) {
    try {
      let fotoBytes = null;
      if (payload.foto_blob instanceof Blob) {
        const buf = await payload.foto_blob.arrayBuffer();
        fotoBytes = Array.from(new Uint8Array(buf));
      } else if (payload.foto_bytes) {
        fotoBytes = Array.from(payload.foto_bytes);
      }

      const reqPayload = {
        employee_id: Number(payload.employee_id),
        tipe: payload.tipe,
        jam: payload.jam,
        foto_bytes: fotoBytes,
        foto: payload.foto || null,
      };

      const tauriInvoke = ApiService.getTauriInvoke();
      if (tauriInvoke) {
        const res = await tauriInvoke('record_auto_attendance', { payload: reqPayload });
        logPayloadSize('record_auto_attendance', res);
        return res;
      }

      return await this.recordAttendance(payload);
    } catch (error) {
      console.error('[ApiService] recordAutoAttendance error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Reset / hapus absensi hari ini untuk tombol Absen Ulang di tab Absen Otomatis
   * @param {number} employeeId
   * @param {string|null} date
   * @param {boolean} resetPulangOnly
   */
  static async resetAutoAttendance(employeeId, date = null, resetPulangOnly = false) {
    try {
      const empNum = Number(employeeId) || 0;
      if (!empNum) return { success: false, error: 'ID pegawai tidak valid.' };
      const res = await this.executeRequest(
        'reset_auto_attendance',
        {
          employeeId: empNum,
          employee_id: empNum,
          date,
          resetPulangOnly: Boolean(resetPulangOnly),
          reset_pulang_only: Boolean(resetPulangOnly),
        },
        false
      );
      if (res) return res;
      return { success: true, data: true };
    } catch (error) {
      console.error('[ApiService] resetAutoAttendance error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Cadangkan berkas database SQLite (.db)
   */
  static async backupDatabase() {
    try {
      const res = await this.executeRequest('backup_database', {}, false);
      if (res) return res;

      return {
        success: true,
        data: 'absensi_backup_preview.db',
        message: 'Database berhasil dicadangkan',
      };
    } catch (error) {
      console.error('[ApiService] backupDatabase error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Pengecekan pembaruan aplikasi ke server
   * @param {boolean} [manual]
   */
  static async checkUpdate(manual = false) {
    try {
      const res = await this.executeRequest('check_update', { manual }, false);
      if (res) return res;

      return {
        success: true,
        data: {
          update_available: false,
          current_version: '1.1.10',
          latest_version: '1.1.10',
          download_url: '',
          last_checked: new Date().toISOString(),
        },
        message: 'Aplikasi sudah versi terbaru (Mock).',
      };
    } catch (error) {
      console.error('[ApiService] checkUpdate error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil pengaturan auto-update dan status terakhir
   */
  static async getUpdateSettings() {
    try {
      const res = await this.executeRequest('get_update_settings', {}, false);
      if (res) return res;

      return {
        success: true,
        data: {
          check_interval_minutes: 60,
          update_server_url: 'http://localhost:3000/api/check-update',
          supabase_url: 'https://ezfhxwlbsptwkcjvhpgj.supabase.co',
          supabase_secret_key: '',
          last_update_check: null,
          current_version: '1.1.10',
          cached_update_info: null,
        },
      };
    } catch (error) {
      console.error('[ApiService] getUpdateSettings error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Simpan pengaturan auto-update
   * @param {{ check_interval_minutes: number, update_server_url: string, supabase_url?: string, supabase_secret_key?: string }} settings
   */
  static async saveUpdateSettings(settings) {
    try {
      const res = await this.executeRequest('save_update_settings', { req: settings }, false);
      if (res) return res;

      return { success: true, message: 'Pengaturan pembaruan berhasil disimpan (Mock).' };
    } catch (error) {
      console.error('[ApiService] saveUpdateSettings error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil daftar hari libur (Management Hari)
   */
  static async getHolidays() {
    try {
      const res = await this.executeRequest('get_holidays', {}, true);
      if (res) return res;
      const local = JSON.parse(localStorage.getItem('app_holidays_mock') || '[]');
      return { success: true, data: Array.isArray(local) ? local : [] };
    } catch (error) {
      console.error('[ApiService] getHolidays error:', error);
      return { success: false, error: error?.message, data: [] };
    }
  }

  /**
   * Terapkan / perbarui hari libur pada tanggal tertentu
   * @param {string} tanggal YYYY-MM-DD
   * @param {string} description
   */
  static async upsertHoliday(tanggal, description = '') {
    try {
      const res = await this.executeRequest('upsert_holiday', { tanggal, description }, false);
      if (res) return res;
      const list = JSON.parse(localStorage.getItem('app_holidays_mock') || '[]');
      const idx = list.findIndex(x => x.tanggal === tanggal);
      const item = { id: idx >= 0 ? list[idx].id : Date.now(), tanggal, description, created_at: new Date().toISOString() };
      if (idx >= 0) list[idx] = item;
      else list.unshift(item);
      localStorage.setItem('app_holidays_mock', JSON.stringify(list));
      return { success: true, data: item };
    } catch (error) {
      console.error('[ApiService] upsertHoliday error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Hapus hari libur berdasarkan tanggal (YYYY-MM-DD)
   * @param {string} tanggal
   */
  static async deleteHoliday(tanggal) {
    try {
      const res = await this.executeRequest('delete_holiday', { tanggal }, false);
      if (res) return res;
      const list = JSON.parse(localStorage.getItem('app_holidays_mock') || '[]').filter(x => x.tanggal !== tanggal);
      localStorage.setItem('app_holidays_mock', JSON.stringify(list));
      return { success: true, data: true };
    } catch (error) {
      console.error('[ApiService] deleteHoliday error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Unduh dan jalankan installer pembaruan di latar belakang
   * @param {string} downloadUrl
   */
  static async downloadAndInstallUpdate(downloadUrl) {
    try {
      const res = await this.executeRequest('download_and_install_update', { downloadUrl }, false);
      if (res) return res;

      return { success: true, message: 'Installer berhasil diluncurkan (Mock).' };
    } catch (error) {
      console.error('[ApiService] downloadAndInstallUpdate error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil ringkasan Face Detector (Total Employee, Total Photos, dan isi enroll.dat)
   */
  static async getFaceDetectorSummary() {
    try {
      const res = await this.executeRequest('get_face_detector_summary', {}, false);
      if (res) return res;

      return {
        success: true,
        data: {
          total_employees: 0,
          total_photos: 0,
          enrolled_count: 0,
          enrolled_path: 'face_detector.dat',
          photos_dir: 'photos',
          models_ready: false,
          people: [],
        },
      };
    } catch (error) {
      console.error('[ApiService] getFaceDetectorSummary error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Jalankan proses enroll dataset foto ke enroll.dat
   */
  static async enrollFaces() {
    try {
      const res = await this.executeRequest('enroll_faces', {}, false);
      if (res) return res;
      return { success: false, error: 'Fitur enroll hanya tersedia di mode desktop Tauri.' };
    } catch (error) {
      console.error('[ApiService] enrollFaces error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil status & log background job enroll wajah
   */
  static async getEnrollJobStatus() {
    try {
      const res = await this.executeRequest('get_enroll_job_status', {}, false);
      if (res) return res;
      return { success: true, data: { running: false, percent: 0, logs: [], last_error: null } };
    } catch (error) {
      console.error('[ApiService] getEnrollJobStatus error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Bersihkan log background job enroll wajah
   */
  static async clearEnrollLogs() {
    try {
      const res = await this.executeRequest('clear_enroll_logs', {}, false);
      if (res) return res;
      return { success: true, data: true };
    } catch (error) {
      console.error('[ApiService] clearEnrollLogs error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Hentikan proses enroll wajah yang sedang berjalan di latar belakang
   */
  static async stopEnrollFaces() {
    try {
      const res = await this.executeRequest('stop_enroll_faces', {}, false);
      if (res) return res;
      return { success: false, error: 'Stop enroll hanya tersedia di mode desktop Tauri.' };
    } catch (error) {
      console.error('[ApiService] stopEnrollFaces error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Deteksi & cocokkan wajah dari frame kamera (base64 JPEG)
   * @param {string} imageBase64
   * @param {number} [threshold]
   * @param {number} [margin]
   */
  static async detectFaceFrame(imageBase64, threshold = 0.45, margin = 0.05) {
    try {
      const res = await this.executeRequest(
        'detect_face_frame',
        { imageBase64, threshold, margin },
        false
      );
      if (res) return res;
      return { success: false, error: 'Deteksi frame hanya tersedia di mode desktop Tauri.' };
    } catch (error) {
      console.error('[ApiService] detectFaceFrame error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Analisis kualitas foto capture (skor deteksi, kualitas, blur, ukuran wajah, LOLOS)
   * @param {string} imageBase64
   */
  static async analyzeRegisterFace(imageBase64) {
    try {
      const res = await this.executeRequest('analyze_register_face', { imageBase64 }, false);
      if (res) return res;
      return { success: false, error: 'Analisis foto hanya tersedia di mode desktop Tauri.' };
    } catch (error) {
      console.error('[ApiService] analyzeRegisterFace error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Simpan foto register ke folder register_foto dengan nama employee_<id>_XXXX.jpg
   * @param {number} employeeId
   * @param {string} imageBase64
   */
  static async saveRegisterFace(employeeId, imageBase64) {
    try {
      const res = await this.executeRequest(
        'save_register_face',
        { employeeId: Number(employeeId), imageBase64 },
        false
      );
      if (res) return res;
      return { success: false, error: 'Simpan register foto hanya tersedia di mode desktop Tauri.' };
    } catch (error) {
      console.error('[ApiService] saveRegisterFace error:', error);
      return { success: false, error: error?.message };
    }
  }
}

if (typeof window !== 'undefined') {
  window.ApiService = ApiService;
}
