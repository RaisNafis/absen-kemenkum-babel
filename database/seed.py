import sqlite3
import os
import hashlib

def sha256_hash(text: str) -> str:
    return hashlib.sha256(text.encode('utf-8')).hexdigest()

db_path = os.path.join(os.path.dirname(__file__), 'absensi.db')
con = sqlite3.connect(db_path)
cur = con.cursor()

# Enable foreign keys
cur.execute("PRAGMA foreign_keys = ON;")

# Recreate tables to ensure completely clean state
cur.execute("DROP TABLE IF EXISTS attendance;")
cur.execute("DROP TABLE IF EXISTS employee;")
cur.execute("DROP TABLE IF EXISTS users;")

cur.execute("""
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    password_hint TEXT,
    status TEXT NOT NULL DEFAULT 'active'
);
""")

cur.execute("""
CREATE TABLE IF NOT EXISTS employee (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    gender TEXT,
    birth_of_date TEXT,
    phone TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    password_hint TEXT
);
""")

cur.execute("""
CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    jam_absen_masuk TEXT,
    jam_absen_pulang TEXT,
    foto_absen_masuk TEXT,
    foto_absen_pulang TEXT,
    employee_id INTEGER NOT NULL,
    FOREIGN KEY (employee_id) REFERENCES employee(id) ON DELETE CASCADE
);
""")

# 1. Seed admin user: admin / admin123
admin_password_hash = sha256_hash("admin123")
cur.execute("""
INSERT INTO users (id, name, username, password, password_hint, status)
VALUES (1, 'Admin', 'admin', ?, 'admin123', 'active')
""", (admin_password_hash,))

# 2. Seed single employee: rais / rais123
rais_password_hash = sha256_hash("rais123")
cur.execute("""
INSERT INTO employee (id, username, password, name, gender, birth_of_date, phone, status, password_hint)
VALUES (1, 'rais', ?, 'Muhammad Rais, S.H.', 'L', '1987-03-18', '081377889900', 'active', 'rais123')
""", (rais_password_hash,))

# 3. Attendance: Bersih (0 records)

con.commit()
con.close()
print("Database absensi.db successfully cleared and reset: users (admin|admin123), employee (rais|rais123), attendance (empty)!")
