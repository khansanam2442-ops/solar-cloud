-- ============================================================================
-- Migration: 2026_12_16_multi_tenant_saas.sql
-- Purpose: Transform Solar Urja ERP into a multi-tenant SaaS platform.
--          1. Creates central SaaS owner, subscription plan, tenant, billing,
--             invoice, payment, notification, audit log & support ticket tables.
--          2. Adds `tenant_id` and tenant-aware indexes to all ERP tables.
--          3. Safely migrates existing business records into `tenant-default`
--             without deleting or overwriting existing production data.
-- Safe & Idempotent: Can run repeatedly on MySQL 8+ / MariaDB 10.4+.
-- ============================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- 1. Central SaaS Owner / Super Administrator Accounts
CREATE TABLE IF NOT EXISTS `saas_owners` (
  `id` VARCHAR(64) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `email` VARCHAR(191) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` VARCHAR(64) NOT NULL DEFAULT 'SUPER_ADMIN',
  `phone` VARCHAR(32) DEFAULT '',
  `status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  `failed_login_attempts` INT DEFAULT 0,
  `last_login_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_owners_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `saas_owner_sessions` (
  `id` VARCHAR(128) PRIMARY KEY,
  `owner_id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `role` VARCHAR(64) NOT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `user_agent` TEXT DEFAULT NULL,
  `expires_at` TIMESTAMP NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `last_active_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_sess_owner` (`owner_id`),
  INDEX `idx_saas_sess_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Subscription Plans
CREATE TABLE IF NOT EXISTS `saas_subscription_plans` (
  `id` VARCHAR(64) PRIMARY KEY,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `description` TEXT,
  `billing_cycle` VARCHAR(32) NOT NULL DEFAULT 'MONTHLY',
  `duration_days` INT NOT NULL DEFAULT 30,
  `price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(16) NOT NULL DEFAULT 'INR',
  `max_users` INT NOT NULL DEFAULT 15,
  `max_storage_mb` INT NOT NULL DEFAULT 2048,
  `grace_period_days` INT NOT NULL DEFAULT 7,
  `enabled_modules_json` LONGTEXT NOT NULL,
  `features_json` LONGTEXT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `is_custom` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_plans_cycle` (`billing_cycle`),
  INDEX `idx_saas_plans_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Tenants Registry
CREATE TABLE IF NOT EXISTS `saas_tenants` (
  `id` VARCHAR(64) PRIMARY KEY,
  `tenant_code` VARCHAR(32) NOT NULL UNIQUE,
  `company_name` VARCHAR(255) NOT NULL,
  `subdomain` VARCHAR(64) NOT NULL UNIQUE,
  `custom_domain` VARCHAR(191) DEFAULT NULL,
  `owner_name` VARCHAR(255) NOT NULL,
  `owner_email` VARCHAR(191) NOT NULL,
  `owner_phone` VARCHAR(32) DEFAULT '',
  `address` TEXT,
  `city` VARCHAR(128) DEFAULT '',
  `state` VARCHAR(128) DEFAULT '',
  `gst_number` VARCHAR(32) DEFAULT '',
  `logo_url` TEXT DEFAULT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  `suspension_reason` TEXT DEFAULT NULL,
  `current_plan_id` VARCHAR(64) NOT NULL,
  `subscription_status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  `subscription_start_date` DATETIME NOT NULL,
  `subscription_end_date` DATETIME NOT NULL,
  `grace_period_days` INT NOT NULL DEFAULT 7,
  `user_limit_override` INT DEFAULT NULL,
  `storage_limit_mb_override` INT DEFAULT NULL,
  `enabled_modules_override_json` LONGTEXT DEFAULT NULL,
  `storage_used_bytes` BIGINT NOT NULL DEFAULT 0,
  `last_activity_at` DATETIME DEFAULT NULL,
  `expiry_notified_at` DATETIME DEFAULT NULL,
  `notes` TEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_tenants_status` (`status`),
  INDEX `idx_saas_tenants_sub_status` (`subscription_status`),
  INDEX `idx_saas_tenants_end_date` (`subscription_end_date`),
  INDEX `idx_saas_tenants_plan` (`current_plan_id`),
  INDEX `idx_saas_tenants_custom_domain` (`custom_domain`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Tenant Subscription History
CREATE TABLE IF NOT EXISTS `saas_tenant_subscriptions` (
  `id` VARCHAR(64) PRIMARY KEY,
  `tenant_id` VARCHAR(64) NOT NULL,
  `plan_id` VARCHAR(64) NOT NULL,
  `plan_name` VARCHAR(128) NOT NULL,
  `billing_cycle` VARCHAR(32) NOT NULL,
  `action_type` VARCHAR(32) NOT NULL DEFAULT 'NEW',
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(16) NOT NULL DEFAULT 'INR',
  `start_date` DATETIME NOT NULL,
  `end_date` DATETIME NOT NULL,
  `grace_period_days` INT NOT NULL DEFAULT 7,
  `max_users` INT NOT NULL DEFAULT 15,
  `max_storage_mb` INT NOT NULL DEFAULT 2048,
  `enabled_modules_json` LONGTEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  `created_by` VARCHAR(191) DEFAULT '',
  `notes` TEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_saas_tsub_tenant` (`tenant_id`),
  INDEX `idx_saas_tsub_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. SaaS Subscription Invoices
CREATE TABLE IF NOT EXISTS `saas_subscription_invoices` (
  `id` VARCHAR(64) PRIMARY KEY,
  `invoice_number` VARCHAR(64) NOT NULL UNIQUE,
  `tenant_id` VARCHAR(64) NOT NULL,
  `subscription_id` VARCHAR(64) DEFAULT NULL,
  `plan_name` VARCHAR(128) NOT NULL,
  `billing_cycle` VARCHAR(32) NOT NULL,
  `subtotal` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `gst_rate` DECIMAL(5,2) NOT NULL DEFAULT 18.00,
  `gst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `paid_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(16) NOT NULL DEFAULT 'INR',
  `status` VARCHAR(32) NOT NULL DEFAULT 'UNPAID',
  `issued_at` DATETIME NOT NULL,
  `due_date` DATETIME NOT NULL,
  `paid_at` DATETIME DEFAULT NULL,
  `notes` TEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_saas_inv_tenant` (`tenant_id`),
  INDEX `idx_saas_inv_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. SaaS Subscription Payments
CREATE TABLE IF NOT EXISTS `saas_subscription_payments` (
  `id` VARCHAR(64) PRIMARY KEY,
  `invoice_id` VARCHAR(64) NOT NULL,
  `tenant_id` VARCHAR(64) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `payment_mode` VARCHAR(64) NOT NULL DEFAULT 'UPI',
  `transaction_ref` VARCHAR(128) DEFAULT '',
  `payment_date` DATETIME NOT NULL,
  `recorded_by` VARCHAR(191) DEFAULT '',
  `notes` TEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_saas_pmt_tenant` (`tenant_id`),
  INDEX `idx_saas_pmt_invoice` (`invoice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Cross-Tenant & SaaS Audit Logs
CREATE TABLE IF NOT EXISTS `saas_tenant_audit_logs` (
  `id` VARCHAR(64) PRIMARY KEY,
  `actor_scope` VARCHAR(32) NOT NULL,
  `actor_id` VARCHAR(64) NOT NULL,
  `actor_email` VARCHAR(191) NOT NULL,
  `tenant_id` VARCHAR(64) DEFAULT NULL,
  `action` VARCHAR(128) NOT NULL,
  `resource` VARCHAR(128) NOT NULL,
  `details_json` LONGTEXT DEFAULT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_saas_audit_tenant` (`tenant_id`),
  INDEX `idx_saas_audit_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. SaaS Expiry & Billing Notifications
CREATE TABLE IF NOT EXISTS `saas_notifications` (
  `id` VARCHAR(64) PRIMARY KEY,
  `tenant_id` VARCHAR(64) NOT NULL,
  `notification_type` VARCHAR(64) NOT NULL,
  `severity` VARCHAR(32) NOT NULL DEFAULT 'WARNING',
  `title` VARCHAR(255) NOT NULL,
  `message` TEXT NOT NULL,
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_saas_notif_tenant` (`tenant_id`),
  INDEX `idx_saas_notif_read` (`is_read`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Centralized Tenant Support Tickets
CREATE TABLE IF NOT EXISTS `saas_support_tickets` (
  `id` VARCHAR(64) PRIMARY KEY,
  `ticket_code` VARCHAR(32) NOT NULL UNIQUE,
  `tenant_id` VARCHAR(64) NOT NULL,
  `company_name` VARCHAR(255) DEFAULT '',
  `raised_by_name` VARCHAR(255) NOT NULL,
  `raised_by_email` VARCHAR(191) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `description` TEXT NOT NULL,
  `category` VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
  `priority` VARCHAR(32) NOT NULL DEFAULT 'MEDIUM',
  `status` VARCHAR(32) NOT NULL DEFAULT 'OPEN',
  `admin_notes` TEXT DEFAULT NULL,
  `resolved_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_support_tenant` (`tenant_id`),
  INDEX `idx_saas_support_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Seed Standard Subscription Plans (non-destructive)
INSERT IGNORE INTO `saas_subscription_plans`
(`id`, `code`, `name`, `description`, `billing_cycle`, `duration_days`, `price`, `currency`, `max_users`, `max_storage_mb`, `grace_period_days`, `enabled_modules_json`, `features_json`, `is_active`, `is_custom`)
VALUES
('plan-trial', 'FREE_TRIAL', 'Free Trial (14 Days)', 'Full-featured 14-day evaluation plan for solar EPC evaluation', 'TRIAL', 14, 0.00, 'INR', 5, 512, 3, '["dashboard","crm","projects","survey","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 5 team users","512 MB document storage","All core Solar EPC modules","3-day grace window"]', 1, 0),
('plan-monthly', 'MONTHLY_PRO', 'Monthly Standard', 'Monthly SaaS plan for growing solar EPC contractors', 'MONTHLY', 30, 4999.00, 'INR', 15, 2048, 7, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 15 team users","2 GB document storage","Live GPS field tracking","Full Accounting & GST"]', 1, 0),
('plan-quarterly', 'QUARTERLY_GROWTH', 'Quarterly Growth', 'Quarterly billing with 10% savings and expanded capacity', 'QUARTERLY', 90, 13499.00, 'INR', 25, 5120, 7, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 25 team users","5 GB storage","Priority ticket support","All ERP modules"]', 1, 0),
('plan-half-yearly', 'HALF_YEARLY_SCALE', 'Half-Yearly Scale', '6-month subscription for multi-branch EPC organizations', 'HALF_YEARLY', 180, 24999.00, 'INR', 50, 10240, 10, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 50 team users","10 GB storage","10-day grace period","Dedicated onboarding"]', 1, 0),
('plan-annual', 'ANNUAL_ENTERPRISE', 'Annual Enterprise', 'Annual plan with maximum savings, highest limits and priority SLA', 'ANNUAL', 365, 44999.00, 'INR', 100, 25600, 14, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 100 team users","25 GB storage","14-day grace period","Full Enterprise ERP"]', 1, 0),
('plan-custom', 'CUSTOM_ENTERPRISE', 'Custom Enterprise', 'Tailored pricing, limits, and module entitlement bundle', 'CUSTOM', 365, 0.00, 'INR', 250, 51200, 15, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Custom user & storage quotas","Custom contract duration","Custom enabled modules"]', 1, 1);

-- 11. Provision Initial Default Tenant for Existing Business Data (non-destructive)
INSERT IGNORE INTO `saas_tenants`
(`id`, `tenant_code`, `company_name`, `subdomain`, `owner_name`, `owner_email`, `owner_phone`, `address`, `city`, `state`, `gst_number`, `logo_url`, `status`, `current_plan_id`, `subscription_status`, `subscription_start_date`, `subscription_end_date`, `grace_period_days`)
VALUES
('tenant-default', 'TEN-0001', 'Solar Urja ERP', 'default', 'Primary Organization Admin', 'admin@solarurja.com', '+91 98250 12345', 'Primary Operations Center', 'Bhilai', 'Chhattisgarh', '', '/logo-dark.png', 'ACTIVE', 'plan-annual', 'ACTIVE', NOW(), DATE_ADD(NOW(), INTERVAL 365 DAY), 14);

-- Note: Per-table `tenant_id` column additions, index creation, and composite
-- unique key updates across all `solar_*` tables are applied idempotently by
-- `server/migrations/multiTenantMigration.ts` during server startup & /api/db/migrate.

SET FOREIGN_KEY_CHECKS = 1;
