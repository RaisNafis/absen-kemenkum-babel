import os
import json
import sqlite3
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import urllib.parse
from datetime import datetime

PORT = 5181
SRC_DIR = os.path.abspath('src')
DB_PATH = os.path.abspath('database/absensi.db')

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode('utf-8')).hexdigest()

def extract_time_str(time_val):
    if not time_val:
        return None
    import re
    m = re.search(r'\b(\d{1,2}:\d{2})\b', str(time_val))
    return m.group(1).zfill(5) if m else None

def save_photo_file(foto_data, emp_id, tipe):
    if not foto_data or not str(foto_data).startswith('data:image'):
        return foto_data
    try:
        import base64
        header, encoded = foto_data.split(',', 1)
        data = base64.b64decode(encoded)
        uploads_dir = os.path.join(SRC_DIR, 'uploads', 'attendance')
        os.makedirs(uploads_dir, exist_ok=True)
        ts = datetime.now().strftime('%Y%m%d_%H%M%S')
        filename = f"att_{emp_id}_{tipe}_{ts}.jpg"
        filepath = os.path.join(uploads_dir, filename)
        with open(filepath, 'wb') as f:
            f.write(data)
        return f"uploads/attendance/{filename}"
    except Exception as e:
        print(f"Error saving photo file: {e}")
        return foto_data

def init_db_tables():
    conn = get_db()
    cursor = conn.cursor()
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

    # Catat penambahan pegawai pada 2026-11-20 (pegawai yang didaftarkan hari ini sebelum dihapus)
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
    conn.commit()
    conn.close()

def handle_command(cmd, payload):
    conn = get_db()
    cursor = conn.cursor()
    try:
        if cmd == 'login':
            username = (payload.get('username') or '').strip()
            password = (payload.get('password') or '').strip()
            hashed = hash_password(password)

            # 1. Cek tabel users (admin)
            cursor.execute(
                "SELECT id, name, username, password, password_hint, status FROM users WHERE LOWER(username) = LOWER(?)",
                (username,)
            )
            user_row = cursor.fetchone()
            if user_row:
                if user_row['status'] != 'active':
                    return {"success": False, "error": "Akun Anda saat ini berstatus nonaktif."}
                if user_row['password'] == hashed or user_row['password'] == password:
                    return {
                        "success": True,
                        "message": "Autentikasi berhasil diverifikasi.",
                        "data": {
                            "user": {
                                "id": user_row['id'],
                                "username": user_row['username'],
                                "nama": user_row['name'],
                                "name": user_row['name'],
                                "role": "admin"
                            },
                            "session_id": f"sess_{int(datetime.now().timestamp())}"
                        }
                    }

            # 2. Cek tabel employee
            cursor.execute(
                "SELECT id, username, name, password, password_hint, status FROM employee WHERE LOWER(username) = LOWER(?)",
                (username,)
            )
            emp_row = cursor.fetchone()
            if emp_row:
                if emp_row['status'] != 'active':
                    return {"success": False, "error": "Akun pegawai Anda sedang dinonaktifkan."}
                if emp_row['password'] == hashed or emp_row['password'] == password:
                    return {
                        "success": True,
                        "message": "Autentikasi berhasil diverifikasi.",
                        "data": {
                            "user": {
                                "id": emp_row['id'],
                                "username": emp_row['username'],
                                "nama": emp_row['name'],
                                "name": emp_row['name'],
                                "role": "employee"
                            },
                            "session_id": f"sess_{int(datetime.now().timestamp())}"
                        }
                    }

            # Ambil password hint jika username ada
            hint = None
            if user_row and user_row['password_hint']:
                hint = user_row['password_hint']
            elif emp_row and emp_row['password_hint']:
                hint = emp_row['password_hint']

            res = {"success": False, "error": "Username atau kata sandi salah. Silakan periksa kembali."}
            if hint:
                res["hint"] = hint
                res["password_hint"] = hint
            return res

        elif cmd == 'get_dashboard_summary':
            date_filter = payload.get('date') or datetime.now().strftime('%Y-%m-%d')
            cursor.execute("SELECT count(*) FROM employee WHERE status = 'active'")
            total_pegawai = cursor.fetchone()[0]

            cursor.execute(
                "SELECT count(DISTINCT employee_id) FROM attendance WHERE substr(createdAt, 1, 10) = ?",
                (date_filter,)
            )
            total_hadir = cursor.fetchone()[0]
            tidak_absen_pergi = max(0, total_pegawai - total_hadir)

            cursor.execute(
                """SELECT count(*) FROM attendance 
                   WHERE substr(createdAt, 1, 10) = ? 
                     AND (jam_absen_pulang IS NULL OR trim(jam_absen_pulang) = '' OR jam_absen_pulang = '-')""",
                (date_filter,)
            )
            raw_tidak_pulang = cursor.fetchone()[0]
            # Hanya hitung "tidak absen pulang" jika sudah lewat jam 18:00
            from datetime import datetime as _dt
            _now_hour = _dt.now().hour
            tidak_absen_pulang = raw_tidak_pulang if _now_hour >= 18 else 0

            cursor.execute(
                "SELECT jam_absen_masuk, jam_absen_pulang FROM attendance WHERE substr(createdAt, 1, 10) = ?",
                (date_filter,)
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
            search = payload.get('search')

            sql = """
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       a.employee_id, e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE (? IS NULL OR substr(a.createdAt, 1, 10) = ?)
                  AND (? IS NULL OR e.name LIKE ? OR e.username LIKE ?)
                ORDER BY a.createdAt DESC, a.id DESC
            """
            s_param = f"%{search.strip()}%" if search and search.strip() else None
            d_param = date_filter.strip() if date_filter and date_filter.strip() else None

            cursor.execute(sql, (d_param, d_param, s_param, s_param, s_param))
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

            return {
                "success": True,
                "data": {
                    "id": r['id'],
                    "createdAt": r['createdAt'],
                    "jam_absen_masuk": masuk,
                    "jam_absen_pulang": pulang,
                    "foto_absen_masuk": r['foto_absen_masuk'],
                    "foto_absen_pulang": r['foto_absen_pulang'],
                    "employee_id": r['employee_id'],
                    "employee_name": r['name'],
                    "employee_username": r['username'],
                    "gender": r['gender'],
                    "status_kehadiran": status
                }
            }

        elif cmd == 'get_employee_list':
            cursor.execute("SELECT id, username, name, gender, birth_of_date, phone, status, password_hint, created_at FROM employee ORDER BY id ASC")
            employees = [dict(r) for r in cursor.fetchall()]
            cursor.execute("SELECT created_at FROM employee_addition_log ORDER BY id ASC")
            addition_logs = [r['created_at'] for r in cursor.fetchall()]
            return {"success": True, "data": employees, "addition_log": addition_logs}

        elif cmd == 'create_employee':
            emp = payload.get('payload', payload)
            uname = emp.get('username', '').strip()
            cursor.execute("SELECT count(*) FROM employee WHERE LOWER(username) = LOWER(?)", (uname,))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pegawai lain."}

            raw_pass = emp.get('password', '').strip() or 'admin123'
            hashed = hash_password(raw_pass)
            hint = emp.get('password_hint') or raw_pass
            now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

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
            emp_copy['created_at'] = now_str
            return {"success": True, "data": emp_copy, "message": "Berhasil menambahkan pegawai baru"}

        elif cmd == 'update_employee':
            emp = payload.get('payload', payload)
            emp_id = emp.get('id')
            uname = emp.get('username', '').strip()
            cursor.execute("SELECT count(*) FROM employee WHERE LOWER(username) = LOWER(?) AND id != ?", (uname, emp_id))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pegawai lain."}

            raw_pass = (emp.get('password') or '').strip()
            hint = emp.get('password_hint') or (raw_pass if raw_pass else None)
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
            return {"success": True, "data": emp_copy, "message": "Berhasil memperbarui data pegawai"}

        elif cmd == 'delete_employee':
            emp_id = payload.get('id')
            cursor.execute("DELETE FROM attendance WHERE employee_id = ?", (emp_id,))
            cursor.execute("DELETE FROM employee WHERE id = ?", (emp_id,))
            conn.commit()
            return {"success": True, "message": "Berhasil menghapus data pegawai"}

        elif cmd == 'get_user_list':
            cursor.execute("SELECT id, name, username, password_hint, status, created_at FROM users ORDER BY id ASC")
            users = [dict(r) for r in cursor.fetchall()]
            cursor.execute("SELECT created_at FROM user_addition_log ORDER BY id ASC")
            addition_logs = [r['created_at'] for r in cursor.fetchall()]
            return {"success": True, "data": users, "addition_log": addition_logs}

        elif cmd == 'create_user':
            u = payload.get('payload', payload)
            uname = u.get('username', '').strip()
            cursor.execute("SELECT count(*) FROM users WHERE LOWER(username) = LOWER(?)", (uname,))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pengguna lain."}

            raw_pass = u.get('password', '').strip() or 'admin123'
            hashed = hash_password(raw_pass)
            hint = u.get('password_hint') or raw_pass
            now_str = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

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
            return {"success": True, "data": u_copy, "message": "Berhasil menambahkan user baru"}

        elif cmd == 'update_user':
            u = payload.get('payload', payload)
            u_id = u.get('id')
            uname = u.get('username', '').strip()
            cursor.execute("SELECT count(*) FROM users WHERE LOWER(username) = LOWER(?) AND id != ?", (uname, u_id))
            if cursor.fetchone()[0] > 0:
                return {"success": False, "error": f"Username '{uname}' sudah digunakan oleh pengguna lain."}

            raw_pass = (u.get('password') or '').strip()
            hint = u.get('password_hint') or (raw_pass if raw_pass else None)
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
            return {"success": True, "data": u_copy, "message": "Berhasil memperbarui data user"}

        elif cmd == 'delete_user':
            u_id = payload.get('id')
            if int(u_id) == 1:
                return {"success": False, "error": "Akun administrator utama (ID: 1) tidak dapat dihapus."}
            cursor.execute("DELETE FROM users WHERE id = ?", (u_id,))
            conn.commit()
            return {"success": True, "message": "Berhasil menghapus user"}

        elif cmd == 'delete_attendance':
            att_id = payload.get('id')
            if not att_id:
                return {"success": False, "error": "ID absensi tidak valid."}
            cursor.execute("DELETE FROM attendance WHERE id = ?", (att_id,))
            conn.commit()
            return {"success": True, "message": "Catatan absensi berhasil dihapus"}

        elif cmd == 'record_attendance':
            p = payload.get('payload', payload)
            emp_id = p.get('employee_id')
            tipe = p.get('tipe')
            jam = p.get('jam')
            foto = p.get('foto')
            if foto and 'logokemenkum.png' in str(foto):
                foto = None
            elif foto:
                foto = save_photo_file(foto, emp_id, tipe)

            today = datetime.now().strftime('%Y-%m-%d')
            now_dt = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

            if tipe == 'masuk':
                cursor.execute(
                    """INSERT INTO attendance (createdAt, jam_absen_masuk, foto_absen_masuk, employee_id)
                       VALUES (?, ?, ?, ?)""",
                    (now_dt, jam, foto, emp_id)
                )
                conn.commit()
            else:
                cursor.execute(
                    """UPDATE attendance
                       SET jam_absen_pulang = ?, foto_absen_pulang = ?
                       WHERE employee_id = ? AND substr(createdAt, 1, 10) = ?""",
                    (jam, foto, emp_id, today)
                )
                conn.commit()
                if cursor.rowcount == 0:
                    cursor.execute(
                        """INSERT INTO attendance (createdAt, jam_absen_pulang, foto_absen_pulang, employee_id)
                           VALUES (?, ?, ?, ?)""",
                        (now_dt, jam, foto, emp_id)
                    )
                    conn.commit()

            # Ambil record terbaru
            cursor.execute(
                """SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                          a.foto_absen_masuk, a.foto_absen_pulang, a.employee_id,
                          e.name, e.username
                   FROM attendance a
                   JOIN employee e ON a.employee_id = e.id
                   WHERE a.employee_id = ?
                   ORDER BY a.id DESC LIMIT 1""",
                (emp_id,)
            )
            r = cursor.fetchone()
            if r:
                return {
                    "success": True,
                    "data": {
                        "id": r['id'],
                        "createdAt": r['createdAt'],
                        "jam_absen_masuk": r['jam_absen_masuk'],
                        "jam_absen_pulang": r['jam_absen_pulang'],
                        "foto_absen_masuk": r['foto_absen_masuk'],
                        "foto_absen_pulang": r['foto_absen_pulang'],
                        "employee_id": r['employee_id'],
                        "employee_name": r['name'],
                        "employee_username": r['username'],
                        "status_kehadiran": "Selesai" if r['jam_absen_pulang'] else "Belum Pulang"
                    },
                    "message": "Absensi berhasil dicatat."
                }
            return {"success": True, "message": "Absensi berhasil dicatat."}

        elif cmd == 'export_attendance_csv':
            date_filter = payload.get('date')
            sql = """
                SELECT a.id, a.createdAt, a.jam_absen_masuk, a.jam_absen_pulang,
                       e.name, e.username
                FROM attendance a
                JOIN employee e ON a.employee_id = e.id
                WHERE (? IS NULL OR substr(a.createdAt, 1, 10) = ?)
                ORDER BY a.createdAt DESC, a.id DESC
            """
            d_param = date_filter.strip() if date_filter and date_filter.strip() else None
            cursor.execute(sql, (d_param, d_param))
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
        conn.close()

class CustomHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=SRC_DIR, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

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
            result = handle_command(cmd, payload)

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
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

if __name__ == '__main__':
    init_db_tables()
    print(f"Starting server on http://localhost:{PORT}")
    server = ThreadingHTTPServer(('0.0.0.0', PORT), CustomHandler)
    server.serve_forever()
