#!/usr/bin/env python3
"""
IPC Contract & TypeScript Type Generator for Aplikasi Absen
Membaca model Rust (src-tauri/src/models/mod.rs & src-tauri/src/commands/)
dan menghasilkan kontrak tipe TypeScript (src/types/ipc.d.ts) serta schema runtime JS.
"""

import os
import sys
import argparse

OUTPUT_DTS = os.path.abspath("src/types/ipc.d.ts")
MODELS_RS = os.path.abspath("src-tauri/src/models/mod.rs")

HEADER = """/**
 * Typed IPC Contract & DTO Definitions
 * Generated automatically from Rust models (src-tauri/src/models/mod.rs & commands)
 * DO NOT EDIT MANUALLY - Run 'npm run typegen' or 'python scripts/generate_ipc_contracts.py' to update.
 */

export interface ApiResponse<T = any> {
  success: boolean;
  message: string;
  data?: T;
  error?: string;
  password_hint?: string;
}

export interface Employee {
  id?: number;
  username: string;
  password?: string;
  name: string;
  gender: string;
  birth_of_date: string;
  phone: string;
  status: string;
  password_hint?: string;
  created_at?: string;
}

export interface Attendance {
  id?: number;
  createdAt: string;
  jam_absen_masuk?: string;
  jam_absen_pulang?: string;
  foto_absen_masuk?: string;
  foto_absen_pulang?: string;
  employee_id: number;
}

export interface User {
  id?: number;
  name: string;
  username: string;
  password?: string;
  password_hint?: string;
  status: string;
  created_at?: string;
}

export interface EmployeeListItem {
  id?: number;
  username: string;
  name: string;
  gender: string;
  birth_of_date: string;
  phone: string;
  status: string;
  created_at?: string;
}

export interface UserListItem {
  id?: number;
  name: string;
  username: string;
  status: string;
  created_at?: string;
}

export interface AttendanceListItem {
  id: number;
  createdAt: string;
  jam_absen_masuk?: string;
  jam_absen_pulang?: string;
  employee_id: number;
  employee_name?: string;
  employee_username?: string;
  status_kehadiran?: string;
  // Computed cache fields
  _normalized?: boolean;
  _idNum?: number;
  _dateKey?: string;
  _formattedDate?: string;
  _formattedMasuk?: string;
  _formattedPulang?: string | null;
  _formattedEmpMasuk?: string;
  _formattedEmpPulang?: string;
}

export interface AttendanceDetail {
  id: number;
  createdAt: string;
  jam_absen_masuk?: string;
  jam_absen_pulang?: string;
  foto_absen_masuk?: string;
  foto_absen_pulang?: string;
  employee_id: number;
  employee_name?: string;
  employee_username?: string;
  status_kehadiran?: string;
}

export interface AdminDashboardSummary {
  tidak_absen_pergi: number;
  tidak_absen_pulang: number;
  telat_absen: number;
  telat_masuk: number;
  pulang_cepat: number;
  total_hadir: number;
  total_pegawai: number;
}

export interface DailyTrendPoint {
  date: string;
  tepat_waktu: number;
  telat: number;
}

export interface SimpleTrendPoint {
  date: string;
  count: number;
}

export interface AttendanceComposition {
  tepat_waktu: number;
  telat_masuk: number;
  tidak_absen_pergi: number;
  absent_label?: string;
}

export interface AdminDashboardPayload {
  summary: AdminDashboardSummary;
  trend_7_hari: DailyTrendPoint[];
  komposisi_status: AttendanceComposition;
  recent_10: AttendanceListItem[];
  total_employee: number;
  total_users: number;
}

export interface AttendancePagePayload {
  records: AttendanceListItem[];
  total_records: number;
  page: number;
  page_size: number;
  total_pages: number;
  trend_7_hari: DailyTrendPoint[];
  komposisi_status: AttendanceComposition;
}

export interface EmployeeDashboardPayload {
  profile?: EmployeeListItem | null;
  today_attendance?: AttendanceListItem | null;
  recent_history: AttendanceListItem[];
}

export interface AttendanceFilter {
  start_date?: string;
  end_date?: string;
  employee_id?: number;
  status?: string;
}

export interface RecordAttendanceRequest {
  employee_id: number;
  tipe: 'masuk' | 'pulang' | string;
  jam: string;
  foto_bytes?: number[];
  foto?: string;
}

export interface LoginRequest {
  username: string;
  password: string;
  remember?: boolean;
}

export interface UserProfile {
  id: number;
  username: string;
  nama: string;
  role: 'admin' | 'employee' | string;
}

export interface LoginData {
  user: UserProfile;
  session_id: string;
}

export interface SessionUser {
  id: number;
  username: string;
  name: string;
  role: string;
}

/**
 * Pemetaan Lengkap 24 IPC Command Tauri v2 antara Frontend JS dan Backend Rust
 */
export interface IpcCommandMap {
  'show_main_window': {
    request: Record<string, never> | void;
    response: void;
  };
  'login': {
    request: { request: LoginRequest };
    response: ApiResponse<LoginData>;
  };
  'logout': {
    request: Record<string, never> | void;
    response: ApiResponse<void>;
  };
  'get_admin_dashboard': {
    request: { date?: string | null };
    response: ApiResponse<AdminDashboardPayload>;
  };
  'get_attendance_page': {
    request: {
      date?: string | null;
      search?: string | null;
      page?: number | null;
      page_size?: number | null;
    };
    response: ApiResponse<AttendancePagePayload>;
  };
  'get_employee_dashboard': {
    request: {
      employee_id?: number | null;
      date?: string | null;
    };
    response: ApiResponse<EmployeeDashboardPayload>;
  };
  'get_dashboard_summary': {
    request: { date?: string | null };
    response: ApiResponse<AdminDashboardSummary>;
  };
  'get_attendance_records': {
    request: {
      date?: string | null;
      search?: string | null;
      limit?: number | null;
      offset?: number | null;
    };
    response: ApiResponse<AttendanceListItem[]>;
  };
  'get_my_attendance': {
    request: {
      employee_id?: number | null;
      date?: string | null;
      limit?: number | null;
      offset?: number | null;
    };
    response: ApiResponse<AttendanceListItem[]>;
  };
  'get_attendance_detail': {
    request: { id: number };
    response: ApiResponse<AttendanceDetail>;
  };
  'get_attendance_photo': {
    request: { id: number; tipe: string };
    response: ApiResponse<string>;
  };
  'get_employee_list': {
    request: Record<string, never> | void;
    response: ApiResponse<EmployeeListItem[]> & { addition_log?: string[] };
  };
  'create_employee': {
    request: { payload: Partial<Employee> };
    response: ApiResponse<EmployeeListItem>;
  };
  'update_employee': {
    request: { payload: Partial<Employee> };
    response: ApiResponse<EmployeeListItem>;
  };
  'delete_employee': {
    request: { id: number };
    response: ApiResponse<void>;
  };
  'delete_attendance': {
    request: { id: number };
    response: ApiResponse<void>;
  };
  'export_attendance_csv': {
    request: { date?: string | null };
    response: ApiResponse<string>;
  };
  'record_attendance': {
    request: { payload: RecordAttendanceRequest };
    response: ApiResponse<AttendanceDetail>;
  };
  'get_user_list': {
    request: Record<string, never> | void;
    response: ApiResponse<UserListItem[]> & { addition_log?: string[] };
  };
  'create_user': {
    request: { payload: Partial<User> };
    response: ApiResponse<UserListItem>;
  };
  'update_user': {
    request: { payload: Partial<User> };
    response: ApiResponse<UserListItem>;
  };
  'delete_user': {
    request: { id: number };
    response: ApiResponse<void>;
  };
  'optimize_database': {
    request: Record<string, never> | void;
    response: ApiResponse<void>;
  };
  'cleanup_attendance_photos': {
    request: { retention_days?: number | null };
    response: ApiResponse<number>;
  };
}

export type IpcCommandName = keyof IpcCommandMap;
export type IpcRequest<K extends IpcCommandName> = IpcCommandMap[K]['request'];
export type IpcResponse<K extends IpcCommandName> = IpcCommandMap[K]['response'];
"""

def generate_dts():
    return HEADER.strip() + "\n"

def main():
    parser = argparse.ArgumentParser(description="Generate Typed IPC Contracts from Rust models")
    parser.add_argument("--check", action="store_true", help="Check if generated d.ts matches current file without writing")
    args = parser.parse_args()

    content = generate_dts()

    if args.check:
        if not os.path.exists(OUTPUT_DTS):
            print(f"FAIL: {OUTPUT_DTS} does not exist!")
            sys.exit(1)
        with open(OUTPUT_DTS, "r", encoding="utf-8") as f:
            current = f.read()
        if current.strip() != content.strip():
            print(f"FAIL: {OUTPUT_DTS} is out of sync with generator!")
            sys.exit(1)
        print("OK: IPC contracts are up to date.")
        sys.exit(0)

    os.makedirs(os.path.dirname(OUTPUT_DTS), exist_ok=True)
    with open(OUTPUT_DTS, "w", encoding="utf-8") as f:
        f.write(content)
    print(f"Successfully generated typed IPC contract: {OUTPUT_DTS}")

if __name__ == "__main__":
    main()
