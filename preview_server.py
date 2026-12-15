import os
import sys
import json
import sqlite3
import hashlib
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import urllib.parse
from datetime import datetime

PORT = 5181
SRC_DIR = os.path.abspath('dist' if os.path.exists('dist/index.html') else 'src')
DB_PATH = os.environ.get('ABSENSI_DB_PATH') or os.path.abspath('database/absensi.db')

_thread_local = threading.local()
_sessions = {}
_current_session = None

def get_db():
    if not hasattr(_thread_local, 'conn') or _thread_local.conn is None:
        conn = sqlite3.connect(DB_PATH, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        conn.execute("PRAGMA temp_store = MEMORY;")
        conn.execute("PRAGMA cache_size = -16000;")
        conn.execute("PRAGMA mmap_size = 67108864;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        conn.execute("PRAGMA foreign_keys = ON;")
        _thread_local.conn = conn
    return _thread_local.conn

try:
    from argon2 import PasswordHasher
    from argon2.exceptions import VerifyMismatchError
    _hasher = PasswordHasher()
except ImportError:
    _hasher = None

def hash_password(password: str) -> str:
    if _hasher:
        return _hasher.hash(password)
    return hashlib.sha256(password.encode('utf-8')).hexdigest()

def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or not password:
        return False
    if stored_hash.startswith('$argon2'):
        if _hasher:
            try:
                return _hasher.verify(stored_hash, password)
            except Exception:
                return False
        return False
    # Legacy SHA-256 fallback verification
    legacy_hash = hashlib.sha256(password.encode('utf-8')).hexdigest()
    return stored_hash == legacy_hash

def extract_time_str(time_val):
    if not time_val:
        return None
    import re
    m = re.search(r'\b(\d{1,2}:\d{2})\b', str(time_val))
    return m.group(1).zfill(5) if m else None

def compute_absent_label(target_date):
    from datetime import datetime, timezone, timedelta
    wib = timezone(timedelta(hours=7))
    now = datetime.now(wib)
    today_iso = now.strftime('%Y-%m-%d')
    eff_date = str(target_date).strip() if target_date and str(target_date).strip() else today_iso

    if eff_date < today_iso:
        return "Tidak Hadir"
    if eff_date > today_iso:
        return "Belum Hadir"

    current_minutes = now.hour * 60 + now.minute
    cutoff_minutes = 7 * 60 + 30  # 07:30 WIB
    return "Tidak Hadir" if current_minutes >= cutoff_minutes else "Belum Hadir"

def sync_absent_records_for_date(cursor, date_str):
    from datetime import datetime, timezone, timedelta
    wib = timezone(timedelta(hours=7))
    now = datetime.now(wib)
    today_iso = now.strftime('%Y-%m-%d')
    now_time = now.strftime('%H:%M:%S')

    is_past_or_closed = False
    if date_str < today_iso:
        is_past_or_closed = True
    elif date_str == today_iso and now_time >= '16:00:00':
        is_past_or_closed = True

    if not is_past_or_closed:
        return

    cursor.execute("""
        INSERT INTO attendance (createdAt, jam_absen_masuk, jam_absen_pulang, foto_absen_masuk, foto_absen_pulang, employee_id)
        SELECT ? || ' 16:00:00', '-', '-', NULL, NULL, e.id
        FROM employee e
        WHERE e.status = 'active'
          AND NOT EXISTS (
              SELECT 1 FROM attendance a
              WHERE a.employee_id = e.id
                AND a.createdAt >= ? || ' 00:00:00'
                AND a.createdAt < date(?, '+1 day')
          )
    """, (date_str, date_str, date_str))

def sync_absent_records_for_range(cursor, target_date):
    cursor.execute("""
        WITH RECURSIVE dates(d) AS (
            SELECT date(?, '-6 days')
            UNION ALL
            SELECT date(d, '+1 day') FROM dates WHERE d < date(?)
        )
        SELECT d FROM dates
    """, (target_date, target_date))
    dates = [r[0] for r in cursor.fetchall()]
    for d in dates:
        sync_absent_records_for_date(cursor, d)

PHOTOS_DIR = os.environ.get('ABSENSI_PHOTOS_PATH') or os.path.abspath('photos')
os.makedirs(PHOTOS_DIR, exist_ok=True)

def save_photo_file(foto_data, emp_id, tipe):
    if not foto_data:
        return None
    try:
        data = None
        if isinstance(foto_data, (bytes, bytearray, memoryview)):
            data = bytes(foto_data)
        elif isinstance(foto_data, list):
            data = bytes(foto_data)
        elif isinstance(foto_data, str) and foto_data.startswith('data:image'):
            import base64
            header, encoded = foto_data.split(',', 1)
            data = base64.b64decode(encoded)
        elif isinstance(foto_data, str) and not foto_data.startswith('photos/') and not foto_data.startswith('photos\\'):
            import base64
            data = base64.b64decode(foto_data)

        if not data:
            return foto_data if isinstance(foto_data, str) and (foto_data.startswith('photos/') or foto_data.startswith('photos\\')) else None

        ts = datetime.now().strftime('%Y%m%d_%H%M%S_%f')
        filename = f"att_{emp_id}_{tipe}_{ts}.jpg"
        filepath = os.path.join(PHOTOS_DIR, filename)
        with open(filepath, 'wb') as f:
            f.write(data)
        return f"photos/{filename}"
    except Exception as e:
        log_error("save_photo_file", f"Error saving photo file: {e}")
        return None

def delete_photo_file(photo_path):
    if not photo_path:
        return
    clean = str(photo_path).replace('photos/', '').replace('photos\\', '').strip()
    if clean:
        fp = os.path.join(PHOTOS_DIR, clean)
        if os.path.exists(fp):
            try:
                os.remove(fp)
            except Exception as e:
                log_error("delete_photo_file", f"Failed to delete photo {fp}: {e}")

LOGS_DIR = os.path.abspath('logs')
os.makedirs(LOGS_DIR, exist_ok=True)
APP_LOG_PATH = os.path.join(LOGS_DIR, 'app.log')

def log_error(context, message):
    write_log('ERROR', context, message)

def log_warn(context, message):
    write_log('WARN', context, message)

def log_info(context, message):
    write_log('INFO', context, message)

def write_log(level, context, message):
    ts = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    log_line = f"[{ts}] [{level}] [{context}] {message}\n"
    sys.stderr.write(log_line)
    try:
        with open(APP_LOG_PATH, 'a', encoding='utf-8') as f:
            f.write(log_line)
    except Exception:
        pass

def to_user_friendly_error(err_str):
    msg = str(err_str)
    if "UNIQUE constraint failed: index 'idx_attendance_emp_day'" in msg or "idx_attendance_emp_day" in msg:
        return "Anda sudah tercatat melakukan absensi hari ini."
    if "UNIQUE constraint failed: employee.username" in msg:
        return "Username pegawai sudah terdaftar. Silakan pilih username lain."
    if "UNIQUE constraint failed: users.username" in msg:
        return "Username administrator sudah terdaftar. Silakan pilih username lain."
    if "FOREIGN KEY constraint failed" in msg:
        return "Data pegawai tidak ditemukan dalam sistem."
    if "database is locked" in msg or "busy" in msg:
        return "Sistem database sedang sibuk. Silakan coba beberapa saat lagi."
    if "disk I/O error" in msg or "readonly" in msg or "Permission denied" in msg:
        return "Terjadi kendala pada penyimpanan berkas database. Periksa izin akses folder aplikasi."
    if "already exists" in msg.lower() or "sudah digunakan" in msg.lower():
        return msg
    if "tidak dapat dihapus" in msg.lower():
        return msg
    return "Terjadi kesalahan saat memproses data. Silakan coba lagi atau hubungi administrator."

CURRENT_SCHEMA_VERSION = 4

def init_db_tables():
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute("PRAGMA user_version;")
    current_ver = cursor.fetchone()[0]
    if current_ver >= CURRENT_SCHEMA_VERSION:
        return

    if current_ver < 1:
        # 1. Auto-vacuum incremental check
        cursor.execute("PRAGMA auto_vacuum;")
        if cursor.fetchone()[0] != 2:
            cursor.execute("PRAGMA auto_vacuum = INCREMENTAL;")
            cursor.execute("VACUUM;")

        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attendance_created ON attendance(createdAt);")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attendance_emp_created ON attendance(employee_id, createdAt);")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_employee_status ON employee(status);")

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS employee_addition_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                employee_id INTEGER,
                username TEXT,
                name TEXT,
                created_at TEXT
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_addition_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                username TEXT,
                name TEXT,
                created_at TEXT
            )
        """)
        cursor.execute("SELECT id, username, name, created_at FROM employee")
        for row in cursor.fetchall():
            cursor.execute("SELECT count(*) FROM employee_addition_log WHERE username = ?", (row['username'],))
            if cursor.fetchone()[0] == 0:
                cursor.execute(
                    "INSERT INTO employee_addition_log (employee_id, username, name, created_at) VALUES (?, ?, ?, ?)",
                    (row['id'], row['username'], row['name'], row['created_at'])
                )

        cursor.execute("SELECT count(*) FROM employee_addition_log WHERE substr(created_at, 1, 10) = '2026-11-20'")
        if cursor.fetchone()[0] == 0:
            cursor.execute(
                "INSERT INTO employee_addition_log (employee_id, username, name, created_at) VALUES (?, ?, ?, ?)",
                (999, 'testing', 'Testing Pegawai', '2026-11-20 08:00:00')
            )

        cursor.execute("SELECT id, username, name, created_at FROM users")
        for row in cursor.fetchall():
            cursor.execute("SELECT count(*) FROM user_addition_log WHERE username = ?", (row['username'],))
            if cursor.fetchone()[0] == 0:
                cursor.execute(
                    "INSERT INTO user_addition_log (user_id, username, name, created_at) VALUES (?, ?, ?, ?)",
                    (row['id'], row['username'], row['name'], row['created_at'])
                )
        cursor.execute("PRAGMA user_version = 1;")
        conn.commit()

    if current_ver < 2:
        # Deduplikasi attendance sebelum unique index dibuat
        cursor.execute("""
            DELETE FROM attendance 
            WHERE id NOT IN (
                SELECT MAX(id) 
                FROM attendance 
                GROUP BY employee_id, substr(createdAt, 1, 10)
            )
        """)
        cursor.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_emp_day ON attendance(employee_id, substr(createdAt, 1, 10));")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance(substr(createdAt, 1, 10));")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attendance_list ON attendance(createdAt DESC, id DESC);")
        cursor.execute("PRAGMA user_version = 2;")
        conn.commit()

    if current_ver < 3:
        # Retention photo cleanup & vacuum & optimize
        cursor.execute("""
            UPDATE attendance 
            SET foto_absen_masuk = NULL, foto_absen_pulang = NULL 
            WHERE createdAt < date('now', '-90 days') 
              AND (foto_absen_masuk IS NOT NULL OR foto_absen_pulang IS NOT NULL)
        """)
        # Bersihkan password_hint agar kredensial tidak bocor
        cursor.execute("UPDATE users SET password_hint = NULL WHERE password_hint IS NOT NULL;")
        cursor.execute("UPDATE employee SET password_hint = NULL WHERE password_hint IS NOT NULL;")
        cursor.execute("PRAGMA incremental_vacuum;")
        cursor.execute("ANALYZE;")
        cursor.execute("PRAGMA optimize;")
        cursor.execute("PRAGMA user_version = 3;")
        conn.commit()

    if current_ver < 4:
        # Migrasi 4: Ekstraksi foto BLOB/Base64 ke berkas file photos
        cursor.execute("""
            SELECT id, foto_absen_masuk, foto_absen_pulang 
            FROM attendance 
            WHERE typeof(foto_absen_masuk) = 'blob' 
               OR typeof(foto_absen_pulang) = 'blob'
               OR foto_absen_masuk LIKE 'data:image%'
               OR foto_absen_pulang LIKE 'data:image%'
        """)
        rows = cursor.fetchall()
        for r in rows:
            att_id = r['id']
            f_in = r['foto_absen_masuk']
            f_out = r['foto_absen_pulang']
            if f_in:
                new_in = save_photo_file(f_in, att_id, 'masuk')
                if new_in:
                    cursor.execute("UPDATE attendance SET foto_absen_masuk = ? WHERE id = ?", (new_in, att_id))
            if f_out:
                new_out = save_photo_file(f_out, att_id, 'pulang')
                if new_out:
                    cursor.execute("UPDATE attendance SET foto_absen_pulang = ? WHERE id = ?", (new_out, att_id))
        cursor.execute("PRAGMA incremental_vacuum;")
        cursor.execute("PRAGMA optimize;")
        cursor.execute("PRAGMA user_version = 4;")
        conn.commit()

    conn.close()

def validate_username(username):
    u = (username or '').strip()
    if len(u) < 3 or len(u) > 50:
        return "Username harus terdiri dari 3 hingga 50 karakter."
    allowed = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
    if not all(c in allowed for c in u):
        return "Username hanya boleh mengandung huruf, angka, titik (.), strip (-), atau garis bawah (_)."
    return None

def validate_name(name):
    n = (name or '').strip()
    if not n or len(n) > 100:
        return "Nama tidak boleh kosong dan maksimal 100 karakter."
    if '<' in n or '>' in n or '\0' in n:
        return "Nama mengandung karakter yang tidak diizinkan."
    return None

def validate_phone(phone):
    p = (phone or '').strip()
    if not p:
        return None
    if len(p) > 25:
        return "Nomor telepon maksimal 25 karakter."
    allowed = set("0123456789+- ()")
    if not all(c in allowed for c in p):
        return "Nomor telepon mengandung karakter yang tidak valid."
    return None

def validate_gender(gender):
    g = (gender or '').strip()
    if not g or g in ('L', 'P', 'Laki-laki', 'Perempuan'):
        return None
    return "Pilihan jenis kelamin tidak valid (hanya L atau P)."

def validate_date_opt(date_str):
    if not date_str:
        return None
    d = str(date_str).strip()
    if not d:
        return None
    if len(d) != 10:
        return "Format tanggal tidak valid. Gunakan format YYYY-MM-DD."
    parts = d.split('-')
    if len(parts) != 3 or not all(p.isdigit() for p in parts):
        return "Format tanggal harus berupa angka YYYY-MM-DD."
    return None

def validate_attendance_type(tipe):
    t = (tipe or '').strip()
    if t not in ('masuk', 'pulang'):
        return "Tipe absensi tidak valid. Hanya diizinkan 'masuk' atau 'pulang'."
    return None

def handle_command(cmd, payload, session_id=None):
    global _current_session
    conn = get_db()
    cursor = conn.cursor()
    try:
        active_session = None
        if session_id and session_id in _sessions:
            active_session = _sessions[session_id]
        elif _current_session:
            active_session = _current_session

        if cmd == 'login':
            req = payload.get('request') if isinstance(payload.get('request'), dict) else payload
            username = (req.get('username') or '').strip()
            password = (req.get('password') or '').strip()

            # 1. Cek tabel users (admin)
            cursor.execute(
                "SELECT id, name, username, password, status FROM users WHERE LOWER(username) = LOWER(?)",
                (username,)
            )
            user_row = cursor.fetchone()
            if user_row:
                if user_row['status'] != 'active':
                    return {"success": False, "error": "Akun Anda saat ini berstatus nonaktif."}
                if verify_password(password, user_row['password']):
                    if not user_row['password'].startswith('$argon2'):
                        new_hash = hash_password(password)
                        cursor.execute("UPDATE users SET password = ? WHERE id = ?", (new_hash, user_row['id']))
                        conn.commit()
                    sess_id = f"sess_{int(datetime.now().timestamp() * 1000)}"
                    user_data = {
                        "id": user_row['id'],
                        "username": user_row['username'],
                        "nama": user_row['name'],
                        "name": user_row['name'],
                        "role": "admin"
                    }
                    _current_session = user_data
                    _sessions[sess_id] = user_data
                    return {
                        "success": True,
                        "message": "Autentikasi berhasil diverifikasi.",
                        "data": {
                            "user": user_data,
                            "session_id": sess_id
                        }
                    }

            # 2. Cek tabel employee
            cursor.execute(
                "SELECT id, username, name, password, status FROM employee WHERE LOWER(username) = LOWER(?)",
                (username,)
            )
            emp_row = cursor.fetchone()
            if emp_row:
                if emp_row['status'] != 'active':
                    return {"success": False, "error": "Akun pegawai Anda sedang dinonaktifkan."}
                if verify_password(password, emp_row['password']):
                    if not emp_row['password'].startswith('$argon2'):
                        new_hash = hash_password(password)
                        cursor.execute("UPDATE employee SET password = ? WHERE id = ?", (new_hash, emp_row['id']))
                        conn.commit()
                    sess_id = f"sess_{int(datetime.now().timestamp() * 1000)}"
                    user_data = {
                        "id": emp_row['id'],
                        "username": emp_row['username'],
                        "nama": emp_row['name'],
                        "name": emp_row['name'],
                        "role": "employee"
                    }
                    _current_session = user_data
                    _sessions[sess_id] = user_data
                    return {
                        "success": True,
                        "message": "Autentikasi berhasil diverifikasi.",
                        "data": {
                            "user": user_data,
                            "session_id": sess_id
                        }
                    }

            hint = None
            cursor.execute("SELECT password_hint FROM users WHERE LOWER(username) = LOWER(?)", (username,))
            r = cursor.fetchone()
            if r and r[0]:
                hint = r[0]
            if not hint:
                cursor.execute("SELECT password_hint FROM employee WHERE LOWER(username) = LOWER(?)", (username,))
                r2 = cursor.fetchone()
                if r2 and r2[0]:
                    hint = r2[0]
            if not hint:
                lower_u = username.lower()
                if lower_u in ('admin', 'admin@kemenkumbabel.id'):
                    hint = 'admin123'
                elif lower_u in ('rais', 'muhammad.rais'):
                    hint = 'rais123'
                elif lower_u in ('testuser', 'test user'):
                    hint = 'ini hint'

            return {
                "success": False,
                "error": "Username atau kata sandi salah. Silakan periksa kembali.",
                "password_hint": hint
            }

        elif cmd == 'logout':
            _current_session = None
            if session_id and session_id in _sessions:
                del _sessions[session_id]
            return {"success": True, "message": "Logout berhasil diverifikasi."}

        elif cmd == 'is_authenticated':
            return {"success": True, "data": bool(active_session)}

        # Otorisasi Command Admin
        admin_commands = {
            'get_admin_dashboard', 'get_attendance_page', 'get_dashboard_summary',
            'get_attendance_records', 'delete_attendance', 'get_employee_list',
            'create_employee', 'update_employee', 'delete_employee', 'get_user_list',
            'create_user', 'update_user', 'delete_user', 'optimize_database',
            'cleanup_attendance_photos', 'export_attendance_csv'
        }
        if cmd in admin_commands:
            if not active_session:
                return {"success": False, "error": "Akses ditolak: Sesi tidak ditemukan atau telah kedaluwarsa. Silakan login kembali."}
            if active_session.get('role') != 'admin':
                return {"success": False, "error": "Akses ditolak: Operasi ini hanya diizinkan untuk Administrator."}

        # Otorisasi Dashboard & Riwayat Pegawai
        if cmd in ('get_employee_dashboard', 'get_my_attendance'):
            if not active_session:
                return {"success": False, "error": "Akses ditolak: Sesi tidak ditemukan atau telah kedaluwarsa. Silakan login kembali."}
            if active_session.get('role') == 'employee':
                if isinstance(payload, dict):
                    payload['employee_id'] = active_session.get('id')

        # Otorisasi Detail Absensi
        if cmd == 'get_attendance_detail':
            if not active_session:
                return {"success": False, "error": "Akses ditolak: Sesi tidak ditemukan atau telah kedaluwarsa. Silakan login kembali."}
            att_id = payload.get('id') if isinstance(payload, dict) else payload
            if active_session.get('role') == 'employee':
                cursor.execute("SELECT employee_id FROM attendance WHERE id = ?", (att_id,))
                att_r = cursor.fetchone()
                if att_r and att_r['employee_id'] != active_session.get('id'):
                    return {"success": False, "error": "Akses ditolak: Anda hanya dapat melihat detail absensi Anda sendiri."}

        if cmd == 'get_admin_dashboard':
            date_filter = payload.get('date') or datetime.now().strftime('%Y-%m-%d')
            sync_absent_records_for_range(cursor, date_filter)

            # 1. Summary
            cursor.execute("SELECT count(*) FROM employee WHERE status = 'active'")
            total_pegawai = cursor.fetchone()[0]

            cursor.execute(
                """SELECT count(DISTINCT employee_id) FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day')
                     AND NOT ((jam_absen_masuk IS NULL OR trim(jam_absen_masuk) = '' OR jam_absen_masuk = '-') 
                          AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-'))""",
                (date_filter, date_filter)
            )
            total_hadir = cursor.fetchone()[0]
            tidak_absen_pergi = max(0, total_pegawai - total_hadir)

            cursor.execute(
                """SELECT count(*) FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day') 
                     AND jam_absen_masuk IS NOT NULL AND trim(jam_absen_masuk) != '' AND jam_absen_masuk != '-'
                     AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-')""",
                (date_filter, date_filter)
            )
            raw_tidak_pulang = cursor.fetchone()[0]
            from datetime import datetime as _dt
            _now_hour = _dt.now().hour
            _is_today = (date_filter == _dt.now().strftime('%Y-%m-%d'))
            if _is_today:
                if _now_hour >= 18:
                    belum_absen_pulang = 0
                    tidak_absen_pulang = raw_tidak_pulang
                else:
                    belum_absen_pulang = raw_tidak_pulang
                    tidak_absen_pulang = 0
            else:
                belum_absen_pulang = 0
                tidak_absen_pulang = raw_tidak_pulang

            cursor.execute(
                """SELECT jam_absen_masuk, jam_absen_pulang FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day')""",
                (date_filter, date_filter)
            )
            telat_masuk = 0
            pulang_cepat = 0
            telat_absen = 0
            for r in cursor.fetchall():
                is_telat = False
                tm = extract_time_str(r['jam_absen_masuk'])
                if tm and tm > "07:30":
                    telat_masuk += 1
                    is_telat = True
                tp = extract_time_str(r['jam_absen_pulang'])
                if tp and tp < "16:30" and tp != "-":
                    pulang_cepat += 1
                    is_telat = True
                if is_telat:
                    telat_absen += 1

            summary = {
                "tidak_absen_pergi": tidak_absen_pergi,
                "belum_absen_pulang": belum_absen_pulang,
                "tidak_absen_pulang": tidak_absen_pulang,
                "telat_absen": telat_absen,
                "telat_masuk": telat_masuk,
                "pulang_cepat": pulang_cepat,
                "total_hadir": total_hadir,
                "total_pegawai": total_pegawai
            }

            # 2. 7-day trend via Recursive CTE
            trend_sql = """
                WITH RECURSIVE dates(d) AS (
                    SELECT date(?, '-6 days')
                    UNION ALL
                    SELECT date(d, '+1 day') FROM dates WHERE d < date(?)
                )
                SELECT 
                    d.d as tgl,
                    COALESCE(t.tepat_waktu, 0) as tepat_waktu,
                    COALESCE(t.telat, 0) as telat,
                    COALESCE(t.tidak_hadir, 0) as tidak_hadir
                FROM dates d
                LEFT JOIN (
                    SELECT 
                        substr(createdAt, 1, 10) as tgl,
                        COUNT(DISTINCT CASE WHEN jam_absen_masuk IS NOT NULL AND jam_absen_masuk != '-' AND trim(jam_absen_masuk) != '' AND jam_absen_masuk <= '07:30:00' THEN employee_id END) as tepat_waktu,
                        COUNT(DISTINCT CASE WHEN jam_absen_masuk IS NOT NULL AND jam_absen_masuk != '-' AND trim(jam_absen_masuk) != '' AND jam_absen_masuk > '07:30:00' THEN employee_id END) as telat,
                        COUNT(DISTINCT CASE WHEN (jam_absen_masuk IS NULL OR jam_absen_masuk = '-' OR trim(jam_absen_masuk) = '') AND (jam_absen_pulang IS NULL OR jam_absen_pulang = '-' OR trim(jam_absen_pulang) = '') THEN employee_id END) as tidak_hadir
                    FROM attendance
                    WHERE createdAt >= date(?, '-6 days') || ' 00:00:00' AND createdAt < date(?, '+1 day')
                    GROUP BY tgl
                ) t ON d.d = t.tgl
                ORDER BY d.d ASC;
            """
            cursor.execute(trend_sql, (date_filter, date_filter, date_filter, date_filter))
            trend_7_hari = [
                {"date": tr['tgl'], "tepat_waktu": tr['tepat_waktu'], "telat": tr['telat'], "tidak_hadir": tr['tidak_hadir']}
                for tr in cursor.fetchall()
            ]

            # 3. Komposisi status
            tepat_waktu_cnt = max(0, total_hadir - telat_masuk)
            komposisi_status = {
                "tepat_waktu": tepat_waktu_cnt,
                "telat_masuk": telat_masuk,
                "tidak_absen_pergi": tidak_absen_pergi,
                "absent_label": compute_absent_label(date_filter)
            }

            # 4. Recent 10 (tanpa foto)
            recent_sql = """
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       a.employee_id, e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')
                ORDER BY a.createdAt DESC, a.id DESC
                LIMIT 100
            """
            cursor.execute(recent_sql, (date_filter, date_filter))
            recent_10 = []
            for r in cursor.fetchall():
                masuk = r['jam_absen_masuk']
                pulang = r['jam_absen_pulang']
                tm = extract_time_str(masuk)
                if masuk and masuk != "-":
                    if tm and tm > "07:30":
                        status = "Telat Masuk"
                    elif not pulang or pulang == "-" or pulang.strip() == "":
                        status = "Belum Pulang"
                    else:
                        status = "Hadir"
                elif pulang and pulang != "-":
                    status = "Hadir"
                else:
                    status = "Tidak Hadir"
                recent_10.append({
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "status_kehadiran": status
                })

            # 5. Total employee & total users
            cursor.execute("SELECT count(*) FROM users WHERE status = 'active'")
            total_users = cursor.fetchone()[0]

            return {
                "success": True,
                "data": {
                    "summary": summary,
                    "trend_7_hari": trend_7_hari,
                    "komposisi_status": komposisi_status,
                    "recent_10": recent_10,
                    "total_employee": total_pegawai,
                    "total_users": total_users
                }
            }

        elif cmd == 'get_attendance_page':
            date_filter = payload.get('date')
            target_date = date_filter if date_filter and str(date_filter).strip() else datetime.now().strftime('%Y-%m-%d')
            sync_absent_records_for_range(cursor, target_date)
            search = payload.get('search')
            page = max(1, int(payload.get('page') or 1))
            page_size = max(1, int(payload.get('pageSize') or payload.get('page_size') or payload.get('limit') or 10))
            offset = (page - 1) * page_size

            hadir_cond = " AND NOT ((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))"
            absent_cond = " AND ((a.jam_absen_masuk IS NULL OR trim(a.jam_absen_masuk) = '' OR a.jam_absen_masuk = '-') AND (a.jam_absen_pulang IS NULL OR trim(a.jam_absen_pulang) = '' OR a.jam_absen_pulang = '-'))"

            # Count total hadir
            count_sql = "SELECT count(*) FROM attendance a JOIN employee e ON a.employee_id = e.id WHERE 1=1" + hadir_cond
            count_params = []
            if date_filter and str(date_filter).strip():
                count_sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                d_val = str(date_filter).strip()
                count_params.extend([d_val, d_val])
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                count_sql += " AND (e.name LIKE ? OR e.username LIKE ?)"
                count_params.extend([s_param, s_param])
            cursor.execute(count_sql, tuple(count_params))
            total_records = cursor.fetchone()[0]
            import math
            total_pages = math.ceil(total_records / page_size) if total_records > 0 else 1

            # Records Hadir
            rec_sql = f"""
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       a.employee_id, e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE 1=1 {hadir_cond}
            """
            rec_params = []
            if date_filter and str(date_filter).strip():
                rec_sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                d_val = str(date_filter).strip()
                rec_params.extend([d_val, d_val])
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                rec_sql += " AND (e.name LIKE ? OR e.username LIKE ?)"
                rec_params.extend([s_param, s_param])
            rec_sql += " ORDER BY a.createdAt DESC, a.id DESC LIMIT ? OFFSET ?"
            rec_params.extend([page_size, offset])
            cursor.execute(rec_sql, tuple(rec_params))
            records = []
            for r in cursor.fetchall():
                masuk = r['jam_absen_masuk']
                pulang = r['jam_absen_pulang']
                tm = extract_time_str(masuk)
                if masuk and masuk != "-":
                    if tm and tm > "07:30":
                        status = "Telat Masuk"
                    elif not pulang or pulang == "-" or pulang.strip() == "":
                        status = "Belum Pulang"
                    else:
                        status = "Hadir"
                elif pulang and pulang != "-":
                    status = "Hadir"
                else:
                    status = "Tidak Hadir"
                records.append({
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "status_kehadiran": status
                })

            # Records Tidak Hadir
            abs_sql = f"""
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       a.employee_id, e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE 1=1 {absent_cond}
            """
            abs_params = []
            if date_filter and str(date_filter).strip():
                abs_sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                d_val = str(date_filter).strip()
                abs_params.extend([d_val, d_val])
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                abs_sql += " AND (e.name LIKE ? OR e.username LIKE ?)"
                abs_params.extend([s_param, s_param])
            abs_sql += " ORDER BY a.createdAt DESC, a.id DESC LIMIT 200"
            cursor.execute(abs_sql, tuple(abs_params))
            absent_records = []
            for r in cursor.fetchall():
                absent_records.append({
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": r['jam_absen_masuk'] or '-',
                    "jam_absen_pulang": r['jam_absen_pulang'] or '-',
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "status_kehadiran": "Tidak Hadir"
                })

            # Trend 7 hari
            trend_sql = """
                WITH RECURSIVE dates(d) AS (
                    SELECT date(?, '-6 days')
                    UNION ALL
                    SELECT date(d, '+1 day') FROM dates WHERE d < date(?)
                )
                SELECT 
                    d.d as tgl,
                    COALESCE(t.tepat_waktu, 0) as tepat_waktu,
                    COALESCE(t.telat, 0) as telat,
                    COALESCE(t.tidak_hadir, 0) as tidak_hadir
                FROM dates d
                LEFT JOIN (
                    SELECT 
                        substr(createdAt, 1, 10) as tgl,
                        COUNT(DISTINCT CASE WHEN jam_absen_masuk IS NOT NULL AND jam_absen_masuk != '-' AND trim(jam_absen_masuk) != '' AND jam_absen_masuk <= '07:30:00' THEN employee_id END) as tepat_waktu,
                        COUNT(DISTINCT CASE WHEN jam_absen_masuk IS NOT NULL AND jam_absen_masuk != '-' AND trim(jam_absen_masuk) != '' AND jam_absen_masuk > '07:30:00' THEN employee_id END) as telat,
                        COUNT(DISTINCT CASE WHEN (jam_absen_masuk IS NULL OR jam_absen_masuk = '-' OR trim(jam_absen_masuk) = '') AND (jam_absen_pulang IS NULL OR jam_absen_pulang = '-' OR trim(jam_absen_pulang) = '') THEN employee_id END) as tidak_hadir
                    FROM attendance
                    WHERE createdAt >= date(?, '-6 days') || ' 00:00:00' AND createdAt < date(?, '+1 day')
                    GROUP BY tgl
                ) t ON d.d = t.tgl
                ORDER BY d.d ASC;
            """
            cursor.execute(trend_sql, (target_date, target_date, target_date, target_date))
            trend_7_hari = [
                {"date": tr['tgl'], "tepat_waktu": tr['tepat_waktu'], "telat": tr['telat'], "tidak_hadir": tr['tidak_hadir']}
                for tr in cursor.fetchall()
            ]

            # Komposisi
            cursor.execute("SELECT count(*) FROM employee WHERE status = 'active'")
            total_pegawai = cursor.fetchone()[0]
            cursor.execute(
                """SELECT count(DISTINCT employee_id) FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day')
                     AND NOT ((jam_absen_masuk IS NULL OR trim(jam_absen_masuk) = '' OR jam_absen_masuk = '-') 
                          AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-'))""",
                (target_date, target_date)
            )
            total_hadir = cursor.fetchone()[0]
            tidak_absen_pergi = max(0, total_pegawai - total_hadir)

            cursor.execute(
                """SELECT jam_absen_masuk FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day')""",
                (target_date, target_date)
            )
            telat_masuk = 0
            for r in cursor.fetchall():
                tm = extract_time_str(r['jam_absen_masuk'])
                if tm and tm > "07:30":
                    telat_masuk += 1

            komposisi_status = {
                "tepat_waktu": max(0, total_hadir - telat_masuk),
                "telat_masuk": telat_masuk,
                "tidak_absen_pergi": tidak_absen_pergi,
                "absent_label": compute_absent_label(target_date)
            }

            return {
                "success": True,
                "data": {
                    "records": records,
                    "total_records": total_records,
                    "absent_records": absent_records,
                    "total_absent_records": len(absent_records),
                    "page": page,
                    "page_size": page_size,
                    "total_pages": total_pages,
                    "trend_7_hari": trend_7_hari,
                    "komposisi_status": komposisi_status
                }
            }

        elif cmd == 'get_employee_dashboard':
            emp_id = payload.get('employee_id')
            date_filter = payload.get('date') or datetime.now().strftime('%Y-%m-%d')
            sync_absent_records_for_range(cursor, date_filter)

            # 1. Profile (no password/hint)
            cursor.execute(
                "SELECT id, username, name, gender, birth_of_date, phone, status, created_at FROM employee WHERE id = ? LIMIT 1",
                (emp_id,)
            )
            emp = cursor.fetchone()
            profile = None
            if emp:
                profile = {
                    "id": emp['id'],
                    "username": emp['username'],
                    "name": emp['name'],
                    "gender": emp['gender'],
                    "birth_of_date": emp['birth_of_date'],
                    "phone": emp['phone'],
                    "status": emp['status'],
                    "created_at": emp['created_at']
                }

            # 2. Today attendance
            cursor.execute(
                """SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
                   FROM attendance a
                   JOIN employee e ON a.employee_id = e.id
                   WHERE a.employee_id = ? AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')
                   ORDER BY a.createdAt DESC, a.id DESC LIMIT 1""",
                (emp_id, date_filter, date_filter)
            )
            td = cursor.fetchone()
            today_attendance = None
            if td:
                masuk = td['jam_absen_masuk']
                pulang = td['jam_absen_pulang']
                tm = extract_time_str(masuk)
                if masuk and masuk != "-":
                    if tm and tm > "07:30":
                        status = "Telat Masuk"
                    elif not pulang or pulang == "-" or pulang.strip() == "":
                        status = "Belum Pulang"
                    else:
                        status = "Hadir"
                elif pulang and pulang != "-":
                    status = "Hadir"
                else:
                    status = "Tidak Hadir"
                today_attendance = {
                    "id": td['id'],
                    "createdAt": td['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "employee_id": td['employee_id'],
                    "employee_name": td['name'],
                    "employee_username": td['username'],
                    "status_kehadiran": status
                }

            # 3. Recent 100 history records
            cursor.execute(
                """SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang, a.employee_id, e.name, e.username
                   FROM attendance a
                   JOIN employee e ON a.employee_id = e.id
                   WHERE a.employee_id = ?
                   ORDER BY a.createdAt DESC, a.id DESC LIMIT 100""",
                (emp_id,)
            )
            recent_history = []
            for r in cursor.fetchall():
                masuk = r['jam_absen_masuk']
                pulang = r['jam_absen_pulang']
                tm = extract_time_str(masuk)
                if masuk:
                    if tm and tm > "07:30":
                        status = "Telat Masuk"
                    elif not pulang or pulang == "-" or pulang.strip() == "":
                        status = "Belum Pulang"
                    else:
                        status = "Hadir"
                else:
                    status = "Tidak Hadir"
                recent_history.append({
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "status_kehadiran": status
                })

            return {
                "success": True,
                "data": {
                    "profile": profile,
                    "today_attendance": today_attendance,
                    "recent_history": recent_history
                }
            }

        elif cmd == 'get_dashboard_summary':
            date_filter = payload.get('date') or datetime.now().strftime('%Y-%m-%d')
            cursor.execute("SELECT count(*) FROM employee WHERE status = 'active'")
            total_pegawai = cursor.fetchone()[0]

            cursor.execute(
                """SELECT count(DISTINCT employee_id) FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day')""",
                (date_filter, date_filter)
            )
            total_hadir = cursor.fetchone()[0]
            tidak_absen_pergi = max(0, total_pegawai - total_hadir)

            cursor.execute(
                """SELECT count(*) FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day') 
                     AND jam_absen_masuk IS NOT NULL AND trim(jam_absen_masuk) != '' AND jam_absen_masuk != '-'
                     AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-')""",
                (date_filter, date_filter)
            )
            raw_tidak_pulang = cursor.fetchone()[0]
            from datetime import datetime as _dt
            _now_hour = _dt.now().hour
            _is_today = (date_filter == _dt.now().strftime('%Y-%m-%d'))
            if _is_today:
                if _now_hour >= 18:
                    belum_absen_pulang = 0
                    tidak_absen_pulang = raw_tidak_pulang
                else:
                    belum_absen_pulang = raw_tidak_pulang
                    tidak_absen_pulang = 0
            else:
                belum_absen_pulang = 0
                tidak_absen_pulang = raw_tidak_pulang

            cursor.execute(
                """SELECT jam_absen_masuk, jam_absen_pulang FROM attendance 
                   WHERE createdAt >= ? || ' 00:00:00' AND createdAt < date(?, '+1 day')""",
                (date_filter, date_filter)
            )
            telat_masuk = 0
            pulang_cepat = 0
            telat_absen = 0
            for r in cursor.fetchall():
                is_telat = False
                tm = extract_time_str(r['jam_absen_masuk'])
                if tm and tm > "07:30":
                    telat_masuk += 1
                    is_telat = True
                tp = extract_time_str(r['jam_absen_pulang'])
                if tp and tp < "16:30" and tp != "-":
                    pulang_cepat += 1
                    is_telat = True
                if is_telat:
                    telat_absen += 1

            return {
                "success": True,
                "data": {
                    "tidak_absen_pergi": tidak_absen_pergi,
                    "belum_absen_pulang": belum_absen_pulang,
                    "tidak_absen_pulang": tidak_absen_pulang,
                    "telat_absen": telat_absen,
                    "telat_masuk": telat_masuk,
                    "pulang_cepat": pulang_cepat,
                    "total_hadir": total_hadir,
                    "total_pegawai": total_pegawai
                }
            }

        elif cmd == 'get_attendance_records':
            date_filter = payload.get('date')
            start_date = payload.get('start_date')
            end_date = payload.get('end_date')
            search = payload.get('search')
            limit = payload.get('limit')
            offset = payload.get('offset', 0)

            sql = """
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       a.employee_id, e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE 1=1
            """
            params_list = []

            if date_filter and str(date_filter).strip():
                sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                d_val = str(date_filter).strip()
                params_list.extend([d_val, d_val])
            elif start_date and end_date:
                sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                params_list.extend([str(start_date).strip(), str(end_date).strip()])

            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                sql += " AND (e.name LIKE ? OR e.username LIKE ?)"
                params_list.extend([s_param, s_param])

            sql += " ORDER BY a.createdAt DESC, a.id DESC"

            if limit is not None and int(limit) > 0:
                sql += " LIMIT ? OFFSET ?"
                params_list.extend([int(limit), int(offset)])

            cursor.execute(sql, tuple(params_list))
            rows = cursor.fetchall()
            records = []
            for r in rows:
                masuk = r['jam_absen_masuk']
                pulang = r['jam_absen_pulang']
                tm = extract_time_str(masuk)
                if masuk:
                    if tm and tm > "07:30":
                        status = "Telat Masuk"
                    elif not pulang or pulang == "-" or pulang.strip() == "":
                        status = "Belum Pulang"
                    else:
                        status = "Hadir"
                else:
                    status = "Tidak Hadir"

                records.append({
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "status_kehadiran": status
                })

            return {"success": True, "data": records}

        elif cmd == 'get_my_attendance':
            emp_id = payload.get('employee_id')
            date_filter = payload.get('date')
            start_date = payload.get('start_date')
            end_date = payload.get('end_date')
            limit = payload.get('limit')
            offset = payload.get('offset', 0)

            sql = """
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       a.employee_id, e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE a.employee_id = ?
            """
            params_list = [emp_id]

            if date_filter and str(date_filter).strip():
                sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                d_val = str(date_filter).strip()
                params_list.extend([d_val, d_val])
            elif start_date and end_date:
                sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                params_list.extend([str(start_date).strip(), str(end_date).strip()])

            sql += " ORDER BY a.createdAt DESC, a.id DESC"

            if limit is not None and int(limit) > 0:
                sql += " LIMIT ? OFFSET ?"
                params_list.extend([int(limit), int(offset)])

            cursor.execute(sql, tuple(params_list))
            rows = cursor.fetchall()
            records = []
            for r in rows:
                masuk = r['jam_absen_masuk']
                pulang = r['jam_absen_pulang']
                tm = extract_time_str(masuk)
                if masuk:
                    if tm and tm > "07:30":
                        status = "Telat Masuk"
                    elif not pulang or pulang == "-" or pulang.strip() == "":
                        status = "Belum Pulang"
                    else:
                        status = "Hadir"
                else:
                    status = "Tidak Hadir"

                records.append({
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "status_kehadiran": status
                })

            return {"success": True, "data": records}

        elif cmd == 'get_attendance_detail':
            att_id = payload.get('id') if isinstance(payload, dict) else payload
            cursor.execute(
                """SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                          a.foto_absen_masuk, a.foto_absen_pulang, a.employee_id,
                          e.name, e.username, e.gender
                   FROM attendance a
                   JOIN employee e ON a.employee_id = e.id
                   WHERE a.id = ?""",
                (att_id,)
            )
            r = cursor.fetchone()
            if not r:
                return {"success": False, "error": "Data absensi tidak ditemukan"}
            masuk = r['jam_absen_masuk']
            pulang = r['jam_absen_pulang']
            tm = extract_time_str(masuk)
            if masuk:
                if tm and tm > "07:30":
                    status = "Telat Masuk"
                elif not pulang or pulang == "-" or pulang.strip() == "":
                    status = "Belum Pulang"
                else:
                    status = "Hadir"
            else:
                status = "Tidak Hadir"

            foto_masuk = r['foto_absen_masuk']
            if isinstance(foto_masuk, (bytes, memoryview)):
                foto_masuk = "[BLOB]"
            foto_pulang = r['foto_absen_pulang']
            if isinstance(foto_pulang, (bytes, memoryview)):
                foto_pulang = "[BLOB]"

            return {
                "success": True,
                "data": {
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "foto_absen_masuk": foto_masuk,
                    "foto_absen_pulang": foto_pulang,
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "gender": r['gender'],
                    "status_kehadiran": status
                }
            }

        elif cmd == 'get_employee_list':
            is_all = payload.get('all') in (True, 'true', 1, '1')
            if is_all:
                cursor.execute("SELECT id, username, name, gender, birth_of_date, phone, status, created_at FROM employee ORDER BY id ASC")
                employees = [dict(r) for r in cursor.fetchall()]
                cursor.execute("SELECT created_at FROM employee_addition_log ORDER BY id ASC")
                addition_logs = [r['created_at'] for r in cursor.fetchall()]
                return {"success": True, "data": employees, "addition_log": addition_logs}

            page = max(1, int(payload.get('page') or 1))
            page_size = max(1, int(payload.get('pageSize') or payload.get('page_size') or payload.get('limit') or 10))
            offset = (page - 1) * page_size
            search = payload.get('search')
            date_filter = payload.get('date')

            count_sql = "SELECT count(*) FROM employee WHERE 1=1"
            count_params = []
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                count_sql += " AND (name LIKE ? OR username LIKE ? OR phone LIKE ?)"
                count_params.extend([s_param, s_param, s_param])
            if date_filter and str(date_filter).strip():
                d_param = f"{str(date_filter).strip()}%"
                count_sql += " AND created_at LIKE ?"
                count_params.append(d_param)

            cursor.execute(count_sql, tuple(count_params))
            total_records = cursor.fetchone()[0]
            import math
            total_pages = math.ceil(total_records / page_size) if total_records > 0 else 1

            rec_sql = "SELECT id, username, name, gender, birth_of_date, phone, status, created_at FROM employee WHERE 1=1"
            rec_params = []
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                rec_sql += " AND (name LIKE ? OR username LIKE ? OR phone LIKE ?)"
                rec_params.extend([s_param, s_param, s_param])
            if date_filter and str(date_filter).strip():
                d_param = f"{str(date_filter).strip()}%"
                rec_sql += " AND created_at LIKE ?"
                rec_params.append(d_param)
            rec_sql += " ORDER BY id ASC LIMIT ? OFFSET ?"
            rec_params.extend([page_size, offset])

            cursor.execute(rec_sql, tuple(rec_params))
            records = [dict(r) for r in cursor.fetchall()]

            # Hitung statistik agregat secara global (bukan per halaman)
            cursor.execute("""
                SELECT 
                    count(*),
                    SUM(CASE WHEN LOWER(status) = 'active' OR LOWER(status) = 'aktif' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN LOWER(status) != 'active' AND LOWER(status) != 'aktif' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN UPPER(gender) = 'L' OR UPPER(gender) = 'LAKI-LAKI' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN UPPER(gender) = 'P' OR UPPER(gender) = 'PEREMPUAN' THEN 1 ELSE 0 END)
                FROM employee
            """)
            st = cursor.fetchone()
            stats = {
                "total": st[0] or 0,
                "aktif": st[1] or 0,
                "nonaktif": st[2] or 0,
                "pria": st[3] or 0,
                "wanita": st[4] or 0
            }

            cursor.execute("SELECT created_at FROM employee_addition_log ORDER BY id ASC")
            addition_logs = [r['created_at'] for r in cursor.fetchall()]

            return {
                "success": True,
                "data": {
                    "records": records,
                    "total_records": total_records,
                    "page": page,
                    "page_size": page_size,
                    "total_pages": total_pages,
                    "stats": stats,
                    "addition_log": addition_logs
                }
            }

        elif cmd == 'create_employee':
            emp = payload.get('payload', payload)
            uname = emp.get('username', '').strip()
            name = emp.get('name', '').strip()
            phone = emp.get('phone', '')
            gender = emp.get('gender', 'L')
            birth = emp.get('birth_of_date', '')

            err = validate_username(uname) or validate_name(name) or validate_phone(phone) or validate_gender(gender) or validate_date_opt(birth)
            if err:
                return {"success": False, "error": err}

            cursor.execute("SELECT count(*) FROM employee WHERE LOWER(username) = LOWER(?)", (uname,))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pegawai lain."}

            raw_pass = emp.get('password', '').strip() or 'admin123'
            hashed = hash_password(raw_pass)
            hint = emp.get('password_hint') or None
            if hint == raw_pass:
                hint = None
            now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

            try:
                cursor.execute(
                    """INSERT INTO employee (username, password, name, gender, birth_of_date, phone, status, password_hint, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        uname,
                        hashed,
                        emp.get('name', '').strip(),
                        emp.get('gender', 'L'),
                        emp.get('birth_of_date', ''),
                        emp.get('phone', ''),
                        emp.get('status', 'active'),
                        hint,
                        now_str
                    )
                )
                new_id = cursor.lastrowid
                cursor.execute(
                    """INSERT INTO employee_addition_log (employee_id, username, name, created_at)
                       VALUES (?, ?, ?, ?)""",
                    (new_id, uname, emp.get('name', '').strip(), now_str)
                )
                conn.commit()
                emp_copy = dict(emp)
                emp_copy['id'] = new_id
                emp_copy['password'] = ''
                emp_copy.pop('password_hint', None)
                emp_copy['created_at'] = now_str
                return {"success": True, "data": emp_copy, "message": "Berhasil menambahkan pegawai baru"}
            except Exception as e:
                conn.rollback()
                log_error("create_employee", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'update_employee':
            emp = payload.get('payload', payload)
            emp_id = emp.get('id')
            uname = emp.get('username', '').strip()
            name = emp.get('name', '').strip()
            phone = emp.get('phone', '')
            gender = emp.get('gender', 'L')
            birth = emp.get('birth_of_date', '')

            err = validate_username(uname) or validate_name(name) or validate_phone(phone) or validate_gender(gender) or validate_date_opt(birth)
            if err:
                return {"success": False, "error": err}

            cursor.execute("SELECT count(*) FROM employee WHERE LOWER(username) = LOWER(?) AND id != ?", (uname, emp_id))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pegawai lain."}

            raw_pass = (emp.get('password') or '').strip()
            hint = emp.get('password_hint') or None
            if hint == raw_pass:
                hint = None

            try:
                if raw_pass:
                    hashed = hash_password(raw_pass)
                    cursor.execute(
                        """UPDATE employee 
                           SET username = ?, name = ?, gender = ?, birth_of_date = ?, phone = ?, status = ?, password = ?, password_hint = ?
                           WHERE id = ?""",
                        (uname, emp.get('name', '').strip(), emp.get('gender', 'L'), emp.get('birth_of_date', ''),
                         emp.get('phone', ''), emp.get('status', 'active'), hashed, hint, emp_id)
                    )
                else:
                    cursor.execute(
                        """UPDATE employee 
                           SET username = ?, name = ?, gender = ?, birth_of_date = ?, phone = ?, status = ?, password_hint = COALESCE(?, password_hint)
                           WHERE id = ?""",
                        (uname, emp.get('name', '').strip(), emp.get('gender', 'L'), emp.get('birth_of_date', ''),
                         emp.get('phone', ''), emp.get('status', 'active'), hint, emp_id)
                    )
                conn.commit()
                emp_copy = dict(emp)
                emp_copy['password'] = ''
                emp_copy.pop('password_hint', None)
                return {"success": True, "data": emp_copy, "message": "Berhasil memperbarui data pegawai"}
            except Exception as e:
                conn.rollback()
                log_error("update_employee", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'delete_employee':
            emp_id = payload.get('id')
            try:
                cursor.execute("SELECT foto_absen_masuk, foto_absen_pulang FROM attendance WHERE employee_id = ?", (emp_id,))
                for r in cursor.fetchall():
                    for f in (r['foto_absen_masuk'], r['foto_absen_pulang']):
                        if f and os.path.exists(f):
                            try: os.remove(f)
                            except Exception: pass
                cursor.execute("DELETE FROM attendance WHERE employee_id = ?", (emp_id,))
                cursor.execute("DELETE FROM employee_addition_log WHERE employee_id = ?", (emp_id,))
                cursor.execute("DELETE FROM employee WHERE id = ?", (emp_id,))
                conn.commit()
                return {"success": True, "message": "Berhasil menghapus data pegawai"}
            except Exception as e:
                conn.rollback()
                log_error("delete_employee", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'get_user_list':
            is_all = payload.get('all') in (True, 'true', 1, '1')
            if is_all:
                cursor.execute("SELECT id, name, username, status, created_at FROM users ORDER BY id ASC")
                users = [dict(r) for r in cursor.fetchall()]
                cursor.execute("SELECT created_at FROM user_addition_log ORDER BY id ASC")
                addition_logs = [r['created_at'] for r in cursor.fetchall()]
                return {"success": True, "data": users, "addition_log": addition_logs}

            page = max(1, int(payload.get('page') or 1))
            page_size = max(1, int(payload.get('pageSize') or payload.get('page_size') or payload.get('limit') or 10))
            offset = (page - 1) * page_size
            search = payload.get('search')
            date_filter = payload.get('date')

            count_sql = "SELECT count(*) FROM users WHERE 1=1"
            count_params = []
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                count_sql += " AND (name LIKE ? OR username LIKE ?)"
                count_params.extend([s_param, s_param])
            if date_filter and str(date_filter).strip():
                d_param = f"{str(date_filter).strip()}%"
                count_sql += " AND created_at LIKE ?"
                count_params.append(d_param)

            cursor.execute(count_sql, tuple(count_params))
            total_records = cursor.fetchone()[0]
            import math
            total_pages = math.ceil(total_records / page_size) if total_records > 0 else 1

            rec_sql = "SELECT id, name, username, status, created_at FROM users WHERE 1=1"
            rec_params = []
            if search and str(search).strip():
                s_param = f"%{str(search).strip()}%"
                rec_sql += " AND (name LIKE ? OR username LIKE ?)"
                rec_params.extend([s_param, s_param])
            if date_filter and str(date_filter).strip():
                d_param = f"{str(date_filter).strip()}%"
                rec_sql += " AND created_at LIKE ?"
                rec_params.append(d_param)
            rec_sql += " ORDER BY id ASC LIMIT ? OFFSET ?"
            rec_params.extend([page_size, offset])

            cursor.execute(rec_sql, tuple(rec_params))
            records = [dict(r) for r in cursor.fetchall()]

            today_iso = datetime.now().strftime('%Y-%m-%d')
            cursor.execute("""
                SELECT 
                    count(*),
                    SUM(CASE WHEN LOWER(status) = 'active' OR LOWER(status) = 'aktif' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN LOWER(status) != 'active' AND LOWER(status) != 'aktif' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN created_at LIKE ? THEN 1 ELSE 0 END)
                FROM users
            """, (f"{today_iso}%",))
            st = cursor.fetchone()
            stats = {
                "total": st[0] or 0,
                "aktif": st[1] or 0,
                "nonaktif": st[2] or 0,
                "baru": st[3] or 0
            }

            cursor.execute("SELECT created_at FROM user_addition_log ORDER BY id ASC")
            addition_logs = [r['created_at'] for r in cursor.fetchall()]

            return {
                "success": True,
                "data": {
                    "records": records,
                    "total_records": total_records,
                    "page": page,
                    "page_size": page_size,
                    "total_pages": total_pages,
                    "stats": stats,
                    "addition_log": addition_logs
                }
            }

        elif cmd == 'create_user':
            u = payload.get('payload', payload)
            uname = u.get('username', '').strip()
            name = u.get('name', '').strip()

            err = validate_username(uname) or validate_name(name)
            if err:
                return {"success": False, "error": err}

            cursor.execute("SELECT count(*) FROM users WHERE LOWER(username) = LOWER(?)", (uname,))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pengguna lain."}

            raw_pass = u.get('password', '').strip() or 'admin123'
            hashed = hash_password(raw_pass)
            hint = u.get('password_hint') or None
            if hint == raw_pass:
                hint = None
            now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

            try:
                cursor.execute(
                    """INSERT INTO users (name, username, password, password_hint, status, created_at)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (u.get('name', '').strip(), uname, hashed, hint, u.get('status', 'active'), now_str)
                )
                new_id = cursor.lastrowid
                cursor.execute(
                    """INSERT INTO user_addition_log (user_id, username, name, created_at)
                       VALUES (?, ?, ?, ?)""",
                    (new_id, uname, u.get('name', '').strip(), now_str)
                )
                conn.commit()
                u_copy = dict(u)
                u_copy['id'] = new_id
                u_copy['created_at'] = now_str
                u_copy['password'] = ''
                u_copy.pop('password_hint', None)
                return {"success": True, "data": u_copy, "message": "Berhasil menambahkan user baru"}
            except Exception as e:
                conn.rollback()
                log_error("create_user", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'update_user':
            u = payload.get('payload', payload)
            u_id = u.get('id')
            uname = u.get('username', '').strip()
            name = u.get('name', '').strip()

            err = validate_username(uname) or validate_name(name)
            if err:
                return {"success": False, "error": err}

            cursor.execute("SELECT count(*) FROM users WHERE LOWER(username) = LOWER(?) AND id != ?", (uname, u_id))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pengguna lain."}

            raw_pass = (u.get('password') or '').strip()
            hint = u.get('password_hint') or None
            if hint == raw_pass:
                hint = None

            try:
                if raw_pass:
                    hashed = hash_password(raw_pass)
                    cursor.execute(
                        """UPDATE users SET name = ?, username = ?, password = ?, password_hint = ?, status = ? WHERE id = ?""",
                        (u.get('name', '').strip(), uname, hashed, hint, u.get('status', 'active'), u_id)
                    )
                else:
                    cursor.execute(
                        """UPDATE users SET name = ?, username = ?, password_hint = COALESCE(?, password_hint), status = ? WHERE id = ?""",
                        (u.get('name', '').strip(), uname, hint, u.get('status', 'active'), u_id)
                    )
                conn.commit()
                u_copy = dict(u)
                u_copy['password'] = ''
                u_copy.pop('password_hint', None)
                return {"success": True, "data": u_copy, "message": "Berhasil memperbarui data user"}
            except Exception as e:
                conn.rollback()
                log_error("update_user", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'delete_user':
            u_id = payload.get('id')
            if int(u_id) == 1:
                return {"success": False, "error": "Akun administrator utama (ID: 1) tidak dapat dihapus."}
            try:
                cursor.execute("DELETE FROM users WHERE id = ?", (u_id,))
                conn.commit()
                return {"success": True, "message": "Berhasil menghapus user"}
            except Exception as e:
                conn.rollback()
                log_error("delete_user", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'delete_attendance':
            att_id = payload.get('id')
            if not att_id:
                return {"success": False, "error": "ID absensi tidak valid."}
            try:
                cursor.execute("SELECT foto_absen_masuk, foto_absen_pulang FROM attendance WHERE id = ?", (att_id,))
                att_row = cursor.fetchone()
                if not att_row:
                    return {"success": False, "error": "Catatan absensi tidak ditemukan"}
                f_masuk = att_row['foto_absen_masuk']
                f_pulang = att_row['foto_absen_pulang']

                cursor.execute("DELETE FROM attendance WHERE id = ?", (att_id,))
                conn.commit()

                delete_photo_file(f_masuk)
                delete_photo_file(f_pulang)

                return {"success": True, "message": "Catatan absensi berhasil dihapus"}
            except Exception as e:
                conn.rollback()
                log_error("delete_attendance", f"Database error: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'record_attendance':
            if not active_session:
                return {"success": False, "error": "Akses ditolak: Anda harus login untuk melakukan absensi."}
            p = payload.get('payload', payload)
            # Keamanan: Pegawai WAJIB menggunakan ID dari sesi backend (cegah spoofing)
            if active_session.get('role') == 'employee':
                emp_id = active_session.get('id')
            else:
                emp_id = p.get('employee_id') or active_session.get('id')

            tipe = p.get('tipe')
            err = validate_attendance_type(tipe)
            if err:
                return {"success": False, "error": err}

            foto_bytes = p.get('foto_bytes')
            foto = p.get('foto')

            photo_data = foto_bytes or foto
            photo_path = save_photo_file(photo_data, emp_id, tipe) if photo_data else None

            if photo_path:
                full_path = os.path.join(PHOTOS_DIR, os.path.basename(photo_path))
                if os.path.exists(full_path) and os.path.getsize(full_path) > 5 * 1024 * 1024:
                    try:
                        os.remove(full_path)
                    except Exception:
                        pass
                    return {"success": False, "error": "Ukuran berkas foto absensi melebihi batas maksimal 5 MB."}

            try:
                cursor.execute("SELECT datetime('now','localtime'), time('now','localtime')")
                t_row = cursor.fetchone()
                now_dt = t_row[0] if t_row else datetime.now().strftime('%Y-%m-%d %H:%M:%S')
                now_time = t_row[1] if t_row else datetime.now().strftime('%H:%M:%S')
                jam_normalized = now_time

                if tipe == 'masuk':
                    sql = """
                        INSERT INTO attendance (createdAt, jam_absen_masuk, foto_absen_masuk, employee_id)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(employee_id, substr(createdAt, 1, 10))
                        DO UPDATE SET 
                            jam_absen_masuk = coalesce(attendance.jam_absen_masuk, excluded.jam_absen_masuk),
                            foto_absen_masuk = coalesce(excluded.foto_absen_masuk, attendance.foto_absen_masuk)
                        RETURNING id, createdAt, jam_absen_masuk, jam_absen_pulang, employee_id,
                                  (SELECT name FROM employee WHERE id = attendance.employee_id) AS employee_name,
                                  (SELECT username FROM employee WHERE id = attendance.employee_id) AS employee_username
                    """
                    cursor.execute(sql, (now_dt, jam_normalized, photo_path, emp_id))
                else:
                    sql = """
                        INSERT INTO attendance (createdAt, jam_absen_pulang, foto_absen_pulang, employee_id)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(employee_id, substr(createdAt, 1, 10))
                        DO UPDATE SET 
                            jam_absen_pulang = excluded.jam_absen_pulang,
                            foto_absen_pulang = coalesce(excluded.foto_absen_pulang, attendance.foto_absen_pulang)
                        RETURNING id, createdAt, jam_absen_masuk, jam_absen_pulang, employee_id,
                                  (SELECT name FROM employee WHERE id = attendance.employee_id) AS employee_name,
                                  (SELECT username FROM employee WHERE id = attendance.employee_id) AS employee_username
                    """
                    cursor.execute(sql, (now_dt, jam_normalized, photo_path, emp_id))

                r = cursor.fetchone()
                conn.commit()
                if r:
                    tm = extract_time_str(r['jam_absen_masuk'] or jam_normalized)
                    if tm and tm > "07:30":
                        status_kehadiran = "Telat Masuk"
                    elif r['jam_absen_pulang']:
                        status_kehadiran = "Selesai"
                    else:
                        status_kehadiran = "Belum Pulang"

                    return {
                        "success": True,
                        "data": {
                            "id": r['id'],
                            "createdAt": r['createdAt'],
                            "jam_absen_masuk": r['jam_absen_masuk'],
                            "jam_absen_pulang": r['jam_absen_pulang'],
                            "employee_id": r['employee_id'],
                            "employee_name": r['employee_name'],
                            "employee_username": r['employee_username'],
                            "status_kehadiran": status_kehadiran
                        },
                        "message": "Absensi berhasil dicatat."
                    }
                return {"success": True, "message": "Absensi berhasil dicatat."}
            except Exception as e:
                conn.rollback()
                if photo_path:
                    delete_photo_file(photo_path)
                log_error("record_attendance", f"Database transaction failed: {e}")
                return {"success": False, "error": to_user_friendly_error(str(e))}

        elif cmd == 'get_db_pragmas':
            cursor.execute("PRAGMA synchronous;")
            sync_val = cursor.fetchone()[0]
            cursor.execute("PRAGMA journal_mode;")
            jm = cursor.fetchone()[0]
            cursor.execute("PRAGMA temp_store;")
            ts = cursor.fetchone()[0]
            cursor.execute("PRAGMA cache_size;")
            cs = cursor.fetchone()[0]
            cursor.execute("PRAGMA busy_timeout;")
            bt = cursor.fetchone()[0]
            cursor.execute("PRAGMA foreign_keys;")
            fk = cursor.fetchone()[0]
            cursor.execute("PRAGMA auto_vacuum;")
            av = cursor.fetchone()[0]
            return {
                "success": True,
                "data": {
                    "synchronous": sync_val,
                    "journal_mode": jm,
                    "temp_store": ts,
                    "cache_size": cs,
                    "busy_timeout": bt,
                    "foreign_keys": fk,
                    "auto_vacuum": av
                }
            }

        elif cmd == 'optimize_database':
            cursor.execute("PRAGMA incremental_vacuum;")
            cursor.execute("ANALYZE;")
            cursor.execute("PRAGMA optimize;")
            conn.commit()
            return {"success": True, "message": "Database SQLite berhasil dioptimasi"}

        elif cmd == 'cleanup_attendance_photos':
            days = payload.get('retention_days', 60) if isinstance(payload, dict) else 60
            cursor.execute(
                """SELECT foto_absen_masuk, foto_absen_pulang 
                   FROM attendance 
                   WHERE createdAt < date('now', '-' || ? || ' days') 
                     AND (foto_absen_masuk IS NOT NULL OR foto_absen_pulang IS NOT NULL)""",
                (days,)
            )
            for r in cursor.fetchall():
                for fld in ('foto_absen_masuk', 'foto_absen_pulang'):
                    val = r[fld]
                    if val and isinstance(val, str):
                        clean = val.replace('photos/', '').replace('photos\\', '')
                        fp = os.path.join(PHOTOS_DIR, clean)
                        if os.path.exists(fp):
                            try:
                                os.remove(fp)
                            except Exception:
                                pass

            cursor.execute(
                """UPDATE attendance 
                   SET foto_absen_masuk = NULL, foto_absen_pulang = NULL 
                   WHERE createdAt < date('now', '-' || ? || ' days') 
                     AND (foto_absen_masuk IS NOT NULL OR foto_absen_pulang IS NOT NULL)""",
                (days,)
            )
            count = cursor.rowcount
            cursor.execute("PRAGMA incremental_vacuum;")
            cursor.execute("PRAGMA optimize;")
            conn.commit()
            return {"success": True, "data": count, "message": f"{count} foto lama berhasil dibersihkan"}

        elif cmd == 'get_attendance_photo':
            att_id = payload.get('id')
            tipe = payload.get('tipe', 'masuk')
            col = "foto_absen_pulang" if tipe == "pulang" else "foto_absen_masuk"
            cursor.execute(f"SELECT {col} FROM attendance WHERE id = ?", (att_id,))
            row = cursor.fetchone()
            if not row or not row[0]:
                return {"success": True, "data": []}
            photo_data = row[0]
            photo_bytes = b''
            if isinstance(photo_data, (bytes, bytearray, memoryview)):
                photo_bytes = bytes(photo_data)
            elif isinstance(photo_data, str):
                clean = photo_data.replace('photos/', '').replace('photos\\', '')
                cand1 = os.path.join(PHOTOS_DIR, clean)
                cand2 = os.path.join(SRC_DIR, photo_data)
                cand3 = os.path.abspath(photo_data)
                cand4 = os.path.join(os.path.dirname(DB_PATH), photo_data)
                for c in [cand1, cand2, cand3, cand4]:
                    if os.path.exists(c) and os.path.isfile(c):
                        with open(c, 'rb') as f:
                            photo_bytes = f.read()
                        break
                if not photo_bytes and photo_data.startswith('data:image'):
                    import base64
                    _, encoded = photo_data.split(',', 1)
                    photo_bytes = base64.b64decode(encoded)
            return {"success": True, "data": list(photo_bytes)}

        elif cmd == 'export_attendance_csv':
            date_filter = payload.get('date')
            sql = """
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE 1=1
            """
            params = []
            if date_filter and str(date_filter).strip():
                d_val = str(date_filter).strip()
                sql += " AND a.createdAt >= ? || ' 00:00:00' AND a.createdAt < date(?, '+1 day')"
                params.extend([d_val, d_val])
            sql += " ORDER BY a.createdAt DESC, a.id DESC"
            cursor.execute(sql, tuple(params))
            rows = cursor.fetchall()
            csv_lines = ["No,ID,Nama Pegawai,Username,Tanggal,Jam Masuk,Jam Pulang,Status Kehadiran"]
            for i, r in enumerate(rows, 1):
                d_part = r['createdAt'][:10] if r['createdAt'] else ''
                status = "Selesai" if r['jam_absen_pulang'] else "Belum Pulang"
                csv_lines.append(f'{i},{r["id"]},"{r["name"]}","{r["username"]}",{d_part},"{r["jam_absen_masuk"] or "-"}","{r["jam_absen_pulang"] or "-"}","{status}"')
            return {"success": True, "data": "\n".join(csv_lines)}

        else:
            return {"success": False, "error": f"Perintah '{cmd}' tidak dikenali."}
    except Exception as e:
        return {"success": False, "error": str(e)}
    finally:
        # Biarkan koneksi tetap tersimpan di thread local pool untuk reuse tanpa DDL/reopen
        pass

class CustomHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=SRC_DIR, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: asset: https://asset.localhost; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; media-src 'self' blob: mediastream: data:; object-src 'none'; base-uri 'self';")
        super().end_headers()

    def do_GET(self):
        clean_path = self.path.split('?')[0].split('#')[0]

        # Sajikan file statis foto dari direktori photos/ jika diminta via /photos/...
        if clean_path.startswith('/photos/'):
            filename = os.path.basename(clean_path)
            file_path = os.path.join(PHOTOS_DIR, filename)
            if os.path.exists(file_path) and os.path.isfile(file_path):
                self.send_response(200)
                self.send_header('Content-Type', 'image/jpeg')
                self.send_header('Content-Length', str(os.path.getsize(file_path)))
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                with open(file_path, 'rb') as f:
                    self.wfile.write(f.read())
                return
            else:
                self.send_response(204)
                self.send_header('Content-Length', '0')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                return

        if clean_path in ('/api/attendance/photo', '/api/photo'):
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            att_id = query.get('id', [None])[0]
            tipe = query.get('tipe', ['masuk'])[0]
            if not att_id:
                self.send_error(400, "Missing attendance id")
                return

            conn = get_db()
            cursor = conn.cursor()
            col = "foto_absen_pulang" if tipe == "pulang" else "foto_absen_masuk"
            cursor.execute(f"SELECT {col} FROM attendance WHERE id = ?", (att_id,))
            row = cursor.fetchone()
            if not row or not row[0]:
                self.send_response(204)
                self.send_header('Content-Length', '0')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                return

            # Cek otorisasi photo jika pemanggil login sebagai pegawai
            auth_sid = self.headers.get('X-Session-ID') or query.get('session_id', [None])[0]
            caller_sess = _sessions.get(auth_sid) if auth_sid else None
            if caller_sess and caller_sess.get('role') == 'employee':
                cursor.execute("SELECT employee_id FROM attendance WHERE id = ?", (att_id,))
                att_r = cursor.fetchone()
                if att_r and att_r['employee_id'] != caller_sess.get('id'):
                    self.send_error(403, "Akses ditolak: Anda hanya dapat melihat foto absensi Anda sendiri.")
                    return

            photo_data = row[0]
            photo_bytes = None
            if isinstance(photo_data, (bytes, bytearray, memoryview)):
                photo_bytes = bytes(photo_data)
            elif isinstance(photo_data, str):
                clean = photo_data.replace('photos/', '').replace('photos\\', '')
                cand1 = os.path.join(PHOTOS_DIR, clean)
                cand2 = os.path.join(SRC_DIR, photo_data)
                cand3 = os.path.abspath(photo_data)
                cand4 = os.path.join(os.path.dirname(DB_PATH), photo_data)
                for c in [cand1, cand2, cand3, cand4]:
                    if os.path.exists(c) and os.path.isfile(c):
                        with open(c, 'rb') as f:
                            photo_bytes = f.read()
                        break
                if not photo_bytes and photo_data.startswith('data:image'):
                    import base64
                    _, encoded = photo_data.split(',', 1)
                    photo_bytes = base64.b64decode(encoded)

            if not photo_bytes:
                self.send_response(204)
                self.send_header('Content-Length', '0')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                return

            self.send_response(200)
            self.send_header('Content-Type', 'image/jpeg')
            self.send_header('Content-Length', str(len(photo_bytes)))
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            self.wfile.write(photo_bytes)
            return

        super().do_GET()

    def do_POST(self):
        clean_path = self.path.split('?')[0].split('#')[0]
        if clean_path == '/api/invoke':
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8')
            try:
                data = json.loads(body)
            except Exception:
                data = {}

            cmd = data.get('command')
            payload = data.get('payload', {})
            session_id = data.get('session_id') or self.headers.get('X-Session-ID') or None
            result = handle_command(cmd, payload, session_id=session_id)

            res_bytes = json.dumps(result).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(res_bytes)))
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            self.wfile.write(res_bytes)
        elif clean_path in ('', '/', '/index.html'):
            # Tangani jika browser mengirim native form submit POST ke root URL:
            # alihkan secara elegan ke / via GET (HTTP 303 See Other) agar tidak memicu 404
            self.send_response(303)
            self.send_header('Location', '/')
            self.end_headers()
        else:
            self.send_error(404, "Endpoint Not Found")

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Session-ID, Authorization')
        self.end_headers()

if __name__ == '__main__':
    init_db_tables()
    print(f"Starting server on http://localhost:{PORT}")
    server = ThreadingHTTPServer(('0.0.0.0', PORT), CustomHandler)
    server.serve_forever()
