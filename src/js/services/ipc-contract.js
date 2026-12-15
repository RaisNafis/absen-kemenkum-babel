/**
 * Runtime IPC Contract & Payload Validator
 * Memastikan payload yang dikirim dari JS ke Rust sesuai dengan kontrak yang didefinisikan di src/types/ipc.d.ts
 */

/** @typedef {import('../../types/ipc').IpcCommandName} IpcCommandName */

export const IPC_COMMANDS = /** @type {const} */ ([
  'show_main_window',
  'login',
  'logout',
  'get_admin_dashboard',
  'get_attendance_page',
  'get_employee_dashboard',
  'get_dashboard_summary',
  'get_attendance_records',
  'get_my_attendance',
  'get_attendance_detail',
  'get_attendance_photo',
  'get_employee_list',
  'create_employee',
  'update_employee',
  'delete_employee',
  'delete_attendance',
  'export_attendance_csv',
  'record_attendance',
  'get_user_list',
  'create_user',
  'update_user',
  'delete_user',
  'optimize_database',
  'cleanup_attendance_photos',
  'backup_database'
]);

/**
 * Validasi payload pemanggilan command Tauri sebelum dikirim ke backend
 * @param {string} command 
 * @param {Record<string, any>} payload 
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateIpcPayload(command, payload = {}) {
  if (!command || typeof command !== 'string') {
    return { valid: false, error: 'Nama command IPC tidak boleh kosong.' };
  }

  // Cek apakah command terdaftar di kontrak
  if (!IPC_COMMANDS.includes(/** @type {any} */ (command))) {
    return { valid: false, error: `Command '${command}' tidak terdaftar dalam kontrak IPC backend.` };
  }

  // Validasi parameter spesifik
  switch (command) {
    case 'login': {
      const req = payload?.request || payload;
      if (!req || typeof req !== 'object') {
        return { valid: false, error: "Command 'login' membutuhkan object request." };
      }
      if (!req.username || typeof req.username !== 'string' || !req.username.trim()) {
        return { valid: false, error: "Field 'username' pada login wajib diisi." };
      }
      if (!req.password || typeof req.password !== 'string' || !req.password.trim()) {
        return { valid: false, error: "Field 'password' pada login wajib diisi." };
      }
      break;
    }

    case 'record_attendance': {
      const req = payload?.payload || payload;
      if (!req || typeof req !== 'object') {
        return { valid: false, error: "Command 'record_attendance' membutuhkan payload absensi." };
      }
      if (!req.tipe || (req.tipe !== 'masuk' && req.tipe !== 'pulang')) {
        return { valid: false, error: "Tipe absensi harus 'masuk' atau 'pulang'." };
      }
      if (req.employee_id != null && isNaN(Number(req.employee_id))) {
        return { valid: false, error: "employee_id harus berupa angka valid." };
      }
      break;
    }

    case 'delete_attendance':
    case 'delete_employee':
    case 'delete_user': {
      const id = payload?.id;
      if (id == null || isNaN(Number(id)) || Number(id) <= 0) {
        return { valid: false, error: `Command '${command}' membutuhkan field 'id' numerik positif.` };
      }
      break;
    }

    case 'create_employee':
    case 'update_employee': {
      const emp = payload?.payload || payload;
      if (!emp || typeof emp !== 'object') {
        return { valid: false, error: `Command '${command}' membutuhkan object data pegawai.` };
      }
      if (!emp.name || !String(emp.name).trim()) {
        return { valid: false, error: 'Nama pegawai tidak boleh kosong.' };
      }
      if (!emp.username || !String(emp.username).trim()) {
        return { valid: false, error: 'Username pegawai tidak boleh kosong.' };
      }
      break;
    }

    case 'create_user':
    case 'update_user': {
      const user = payload?.payload || payload;
      if (!user || typeof user !== 'object') {
        return { valid: false, error: `Command '${command}' membutuhkan object data user.` };
      }
      if (!user.name || !String(user.name).trim()) {
        return { valid: false, error: 'Nama user tidak boleh kosong.' };
      }
      if (!user.username || !String(user.username).trim()) {
        return { valid: false, error: 'Username user tidak boleh kosong.' };
      }
      break;
    }

    case 'get_attendance_photo': {
      if (payload.id == null || !payload.tipe) {
        return { valid: false, error: "Command 'get_attendance_photo' membutuhkan parameter 'id' dan 'tipe'." };
      }
      break;
    }
  }

  return { valid: true };
}

/**
 * Memvalidasi payload dan melempar Error jika kontrak dilanggar
 * @param {string} command 
 * @param {Record<string, any>} payload 
 * @throws {Error}
 */
export function assertValidIpcPayload(command, payload = {}) {
  const result = validateIpcPayload(command, payload);
  if (!result.valid) {
    throw new Error(`[IPC Contract Violation] ${result.error}`);
  }
  return true;
}
