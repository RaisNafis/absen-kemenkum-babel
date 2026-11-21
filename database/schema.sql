-- ============================================================================
-- Skema Database Sistem Aplikasi Absensi
-- Berdasarkan Spesifikasi Entitas & Alur Bisnis di database/absensi-flow.txt
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `db_absen` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `db_absen`;

-- 1. Tabel Karyawan / Pegawai (`employee`)
CREATE TABLE IF NOT EXISTS `employee` (
    `id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    `username` VARCHAR(100) NOT NULL UNIQUE,
    `password` VARCHAR(255) NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `gender` VARCHAR(20) NOT NULL DEFAULT 'L',
    `birth_of_date` DATE NOT NULL,
    `phone` VARCHAR(30) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    `password_hint` VARCHAR(255) NULL,
    `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_employee_username` (`username`),
    INDEX `idx_employee_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Tabel Absensi / Kehadiran (`attendance`)
CREATE TABLE IF NOT EXISTS `attendance` (
    `id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    `createdAt` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `jam_absen_masuk` TIME NULL,
    `jam_absen_pulang` TIME NULL,
    `foto_absen_masuk` LONGTEXT NULL,
    `foto_absen_pulang` LONGTEXT NULL,
    `employee_id` BIGINT UNSIGNED NOT NULL,
    INDEX `idx_attendance_created` (`createdAt`),
    INDEX `idx_attendance_employee` (`employee_id`),
    CONSTRAINT `fk_attendance_employee` FOREIGN KEY (`employee_id`)
        REFERENCES `employee` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Tabel Pengguna Sistem / Admin (`users`)
CREATE TABLE IF NOT EXISTS `users` (
    `id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    `name` VARCHAR(150) NOT NULL,
    `username` VARCHAR(100) NOT NULL UNIQUE,
    `password` VARCHAR(255) NOT NULL,
    `password_hint` VARCHAR(255) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Akun admin awal (password: admin123)
INSERT INTO `users` (`name`, `username`, `password`, `password_hint`, `status`)
VALUES ('Administrator', 'admin', '$2a$12$K.0QW6.gD0gX0j.fD1/mxe6j8J07eS8G0z3B5S8z3B5S8z3B5S8z3', 'admin biasa', 'active')
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`);
