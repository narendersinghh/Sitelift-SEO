-- Sitelift MySQL Database Schema Migration
-- Compatible with MySQL 5.7+, MySQL 8.0+, MariaDB 10.3+

SET FOREIGN_KEY_CHECKS=0;

-- Users Table
CREATE TABLE IF NOT EXISTS `sl_users` (
  `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(150) NOT NULL,
  `email` VARCHAR(191) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` ENUM('admin', 'editor', 'viewer') NOT NULL DEFAULT 'admin',
  `avatar_url` VARCHAR(500) NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Websites Table
CREATE TABLE IF NOT EXISTS `sl_websites` (
  `id` VARCHAR(50) PRIMARY KEY,
  `name` VARCHAR(200) NOT NULL,
  `domain` VARCHAR(255) NOT NULL,
  `status` ENUM('active', 'paused', 'error') NOT NULL DEFAULT 'active',
  `gsc_connected` TINYINT(1) NOT NULL DEFAULT 0,
  `ga4_connected` TINYINT(1) NOT NULL DEFAULT 0,
  `brightdata_connected` TINYINT(1) NOT NULL DEFAULT 0,
  `tracked_keywords_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `health_score` INT UNSIGNED NOT NULL DEFAULT 95,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NULL,
  INDEX `idx_domain` (`domain`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Keywords Table
CREATE TABLE IF NOT EXISTS `sl_keywords` (
  `id` VARCHAR(50) PRIMARY KEY,
  `website_id` VARCHAR(50) NOT NULL,
  `keyword` VARCHAR(255) NOT NULL,
  `target_url` VARCHAR(1000) NULL,
  `device` ENUM('desktop', 'mobile') NOT NULL DEFAULT 'desktop',
  `location` VARCHAR(10) NOT NULL DEFAULT 'US',
  `current_rank` INT NULL,
  `previous_rank` INT NULL,
  `best_rank` INT NULL,
  `search_volume` INT UNSIGNED NOT NULL DEFAULT 0,
  `cpc` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  `is_tracked` TINYINT(1) NOT NULL DEFAULT 1,
  `last_checked_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL,
  INDEX `idx_web_keyword` (`website_id`, `is_tracked`),
  INDEX `idx_rank` (`current_rank`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Settings Table
CREATE TABLE IF NOT EXISTS `sl_settings` (
  `setting_key` VARCHAR(100) PRIMARY KEY,
  `setting_value` LONGTEXT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS=1;
