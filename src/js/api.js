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

export class ApiService {
  /**
   * Cek ketersediaan core Tauri IPC
   * @returns {boolean}
   */
  static isTauriAvailable() {
    return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
  }

  /**
   * Panggilan ke preview server HTTP SQLite API jika berjalan di browser (non-Tauri)
   */
  static async callServerApi(command, payload = {}) {
    try {
      const res = await fetch('/api/invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command, payload }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('[ApiService] Server API fetch failed, fallback to local mock:', e);
    }
    return null;
  }

  /**
   * Memanggil Tauri command dengan penanganan fallback
   * @param {string} command 
   * @param {Record<string, any>} payload 
   * @returns {Promise<any>}
   */
  static async invoke(command, payload = {}) {
    if (this.isTauriAvailable()) {
      return await window.__TAURI__.core.invoke(command, payload);
    }

    const serverRes = await this.callServerApi(command, payload);
    if (serverRes) return serverRes;

    console.info(`[Tauri Mock] Invoke command: '${command}'`, payload);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { success: true, message: `Mock response for ${command}` };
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
      if (this.isTauriAvailable()) {
        const response = await window.__TAURI__.core.invoke('login', {
          request: { username, password, remember },
        });
        return response;
      }

      const serverRes = await this.callServerApi('login', { username, password, remember });
      if (serverRes) {
        return serverRes;
      }

      // Fallback web preview jika server API tidak merespons
      await new Promise((resolve) => setTimeout(resolve, 450));
      
      const cleanUser = (username || '').trim().toLowerCase();
      const cleanPass = (password || '').trim();

      // Cek admin
      if ((cleanUser === 'admin' || cleanUser === 'admin@kemenkumbabel.id') && cleanPass === MOCK_ADMIN.password) {
        return {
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
      }

      // Cek apakah akun user di tabel users (role admin)
      const userObj = MOCK_USERS.find(u => 
        (u.username.toLowerCase() === cleanUser || u.name.toLowerCase().includes(cleanUser)) &&
        u.password === cleanPass &&
        u.status === 'active'
      );
      if (userObj) {
        return {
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
      }

      // Cek apakah akun pegawai (username, nama, atau hint) dengan status 'active'
      const emp = MOCK_EMPLOYEES.find(e => 
        (e.username.toLowerCase() === cleanUser || 
         e.name.toLowerCase().includes(cleanUser) || 
         (e.password_hint && e.password_hint.toLowerCase() === cleanUser) ||
         (cleanUser === 'muhammad.rais' && e.username === 'rais') ||
         (cleanUser === 'rais' && e.username === 'muhammad.rais')) &&
        (cleanPass === (e.password || 'rais123') || cleanPass === 'rais123') &&
        e.status === 'active'
      );

      if (emp) {
        return {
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
      }

      // Password atau username salah -> sertakan password hint jika username cocok
      let hint = null;
      if (cleanUser === 'admin' || cleanUser === 'admin@kemenkumbabel.id') {
        hint = MOCK_ADMIN.password_hint || 'admin123';
      } else {
        const foundUser = MOCK_USERS.find(u => u.username && u.username.toLowerCase() === cleanUser);
        if (foundUser) {
          hint = foundUser.password_hint || 'admin123';
        } else {
          const foundEmp = MOCK_EMPLOYEES.find(e => 
            (e.username && e.username.toLowerCase() === cleanUser) || 
            (e.name && e.name.toLowerCase().includes(cleanUser)) ||
            (cleanUser === 'muhammad.rais' && e.username === 'rais') ||
            (cleanUser === 'rais' && e.username === 'muhammad.rais')
          );
          if (foundEmp) {
            hint = foundEmp.password_hint || foundEmp.password || 'rais123';
          }
        }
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
   * Ambil ringkasan statistik kartu Admin Dashboard
   * @param {string|null} date YYYY-MM-DD
   */
  static async getDashboardSummary(date = null) {
    try {
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('get_dashboard_summary', { date });
      }

      const serverRes = await this.callServerApi('get_dashboard_summary', { date });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
      const targetDate = date || '2026-11-18';
      const recordsForDate = MOCK_ATTENDANCES.filter(a => a.createdAt.startsWith(targetDate));
      
      const totalPegawai = MOCK_EMPLOYEES.filter(e => e.status === 'active').length;
      const totalHadir = new Set(recordsForDate.map(a => a.employee_id)).size;
      const tidakAbsenPergi = Math.max(0, totalPegawai - totalHadir);
      const tidakAbsenPulangRaw = recordsForDate.filter(a => !a.jam_absen_pulang || a.jam_absen_pulang === '-').length;
      // Hanya hitung jika sudah lewat jam 18:00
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
   * Ambil daftar riwayat absensi dengan opsional filter tanggal & search
   * @param {string|null} date 
   * @param {string|null} search 
   */
  static async getAttendanceRecords(date = null, search = null) {
    try {
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('get_attendance_records', {
          date,
          search,
        });
      }

      const serverRes = await this.callServerApi('get_attendance_records', { date, search });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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

      return {
        success: true,
        // DTO list tanpa field foto berukuran besar
        data: records.map(({ foto_absen_masuk, foto_absen_pulang, ...rest }) => rest),
      };
    } catch (error) {
      console.error('[ApiService] getAttendanceRecords error:', error);
      return { success: false, error: error?.message };
    }
  }

  /**
   * Ambil rincian lengkap satu data absensi beserta foto (On demand untuk modal)
   * @param {number|string} id 
   */
  static async getAttendanceDetail(id) {
    try {
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('get_attendance_detail', { id: Number(id) });
      }

      const serverRes = await this.callServerApi('get_attendance_detail', { id: Number(id) });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 150));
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
   * Ambil daftar seluruh pegawai
   */
  static async getEmployeeList() {
    try {
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('get_employee_list');
      }

      const serverRes = await this.callServerApi('get_employee_list');
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        success: true,
        data: [...MOCK_EMPLOYEES],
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('create_employee', { payload });
      }

      const serverRes = await this.callServerApi('create_employee', { payload });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('update_employee', { payload });
      }

      const serverRes = await this.callServerApi('update_employee', { payload });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('delete_employee', { id: Number(id) });
      }

      const serverRes = await this.callServerApi('delete_employee', { id: Number(id) });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('delete_attendance', { id: Number(id) });
      }

      const serverRes = await this.callServerApi('delete_attendance', { id: Number(id) });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
   * Ambil daftar seluruh user (tabel users)
   */
  static async getUserList() {
    try {
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('get_user_list');
      }

      const serverRes = await this.callServerApi('get_user_list');
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        success: true,
        data: [...MOCK_USERS],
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('create_user', { payload });
      }

      const serverRes = await this.callServerApi('create_user', { payload });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('update_user', { payload });
      }

      const serverRes = await this.callServerApi('update_user', { payload });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('delete_user', { id: Number(id) });
      }

      const serverRes = await this.callServerApi('delete_user', { id: Number(id) });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 300));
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
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('export_attendance_csv', { date });
      }

      const serverRes = await this.callServerApi('export_attendance_csv', { date });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 350));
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
   * Merekam absensi baru (masuk / pulang) dengan foto webcam
   * Sesuai alur: "Jam Absen Masuk dan Pulang otomatis berdasarkan waktu sistem"
   */
  static async recordAttendance(payload) {
    try {
      if (this.isTauriAvailable()) {
        return await window.__TAURI__.core.invoke('record_attendance', { payload });
      }

      const serverRes = await this.callServerApi('record_attendance', { payload });
      if (serverRes) return serverRes;

      await new Promise((resolve) => setTimeout(resolve, 400));
      const emp = MOCK_EMPLOYEES.find(e => e.id === payload.employee_id) || { name: 'Pegawai Kanwil', username: 'pegawai' };
      const nowStr = payload.jam || new Date().toISOString();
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

      return {
        success: true,
        data: record,
        message: payload.tipe === 'masuk' ? 'Absen masuk berhasil dicatat!' : 'Absen pulang berhasil dicatat!',
      };
    } catch (error) {
      console.error('[ApiService] recordAttendance error:', error);
      return { success: false, error: error?.message };
    }
  }
}
