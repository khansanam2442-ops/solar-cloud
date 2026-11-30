-- ==========================================================
-- SolarPulse SaaS Control Plane - MySQL 8 Control Schema
-- Engine: InnoDB | Charset: utf8mb4 | Collation: utf8mb4_unicode_ci
-- ==========================================================

SET FOREIGN_KEY_CHECKS = 0;
SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET time_zone = "+00:00";

-- 1. SaaS Roles (Server-Side RBAC Matrix)
CREATE TABLE IF NOT EXISTS `saas_roles` (
  `id` VARCHAR(64) PRIMARY KEY,
  `name` VARCHAR(64) NOT NULL UNIQUE,
  `description` VARCHAR(255) DEFAULT '',
  `permissions_json` LONGTEXT NOT NULL,
  `is_system` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. SaaS Administrators
CREATE TABLE IF NOT EXISTS `saas_admins` (
  `id` VARCHAR(64) PRIMARY KEY,
  `name` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL,
  `role_id` VARCHAR(64) NOT NULL,
  `phone` VARCHAR(32) DEFAULT '',
  `status` ENUM('ACTIVE', 'DISABLED', 'LOCKED') NOT NULL DEFAULT 'ACTIVE',
  `failed_attempts` INT NOT NULL DEFAULT 0,
  `last_login_at` TIMESTAMP NULL DEFAULT NULL,
  `last_login_ip` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_admins_role` (`role_id`),
  INDEX `idx_saas_admins_status` (`status`),
  CONSTRAINT `fk_saas_admin_role` FOREIGN KEY (`role_id`) REFERENCES `saas_roles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Server-Side MySQL Sessions (HttpOnly Cookie + CSRF Token Bound)
CREATE TABLE IF NOT EXISTS `saas_sessions` (
  `id` VARCHAR(128) PRIMARY KEY,
  `admin_id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `role_id` VARCHAR(64) NOT NULL,
  `csrf_token` VARCHAR(128) NOT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `user_agent` TEXT DEFAULT NULL,
  `expires_at` TIMESTAMP NOT NULL,
  `last_active_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_saas_sess_admin` (`admin_id`),
  INDEX `idx_saas_sess_expires` (`expires_at`),
  CONSTRAINT `fk_saas_sess_admin` FOREIGN KEY (`admin_id`) REFERENCES `saas_admins` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Subscription Packages (Standard + Custom Org-Specific Packages)
CREATE TABLE IF NOT EXISTS `saas_packages` (
  `id` VARCHAR(64) PRIMARY KEY,
  `code` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(128) NOT NULL,
  `description` TEXT DEFAULT NULL,
  `monthly_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `quarterly_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `half_yearly_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `yearly_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `renewal_monthly_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `renewal_yearly_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `setup_fee` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_percent` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `trial_days` INT NOT NULL DEFAULT 14,
  `grace_period_days` INT NOT NULL DEFAULT 7,
  `max_users` INT NOT NULL DEFAULT 10,
  `max_storage_mb` INT NOT NULL DEFAULT 5120,
  `upgrade_rule` ENUM('IMMEDIATE_PRORATED', 'IMMEDIATE_FULL', 'NEXT_CYCLE') NOT NULL DEFAULT 'IMMEDIATE_PRORATED',
  `downgrade_rule` ENUM('END_OF_CYCLE', 'IMMEDIATE', 'BLOCKED_IF_OVER_LIMIT') NOT NULL DEFAULT 'END_OF_CYCLE',
  `is_custom` TINYINT(1) NOT NULL DEFAULT 0,
  `custom_org_id` VARCHAR(64) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_saas_pkg_active` (`is_active`),
  INDEX `idx_saas_pkg_custom_org` (`custom_org_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Package Module & Feature Permissions (Enforced on ERP Backend)
CREATE TABLE IF NOT EXISTS `saas_package_features` (
  `id` VARCHAR(96) PRIMARY KEY,
  `package_id` VARCHAR(64) NOT NULL,
  `module_key` VARCHAR(64) NOT NULL,
  `feature_key` VARCHAR(96) NOT NULL,
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `limit_value` INT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_pkg_feature` (`package_id`, `feature_key`),
  INDEX `idx_pkg_feat_pkg` (`package_id`),
  INDEX `idx_pkg_feat_mod` (`module_key`),
  CONSTRAINT `fk_pkg_feat_pkg` FOREIGN KEY (`package_id`) REFERENCES `saas_packages` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Organizations (Tenants)
CREATE TABLE IF NOT EXISTS `saas_organizations` (
  `id` VARCHAR(64) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `slug` VARCHAR(64) NOT NULL UNIQUE,
  `custom_domain` VARCHAR(191) DEFAULT NULL UNIQUE,
  `logo_url` TEXT DEFAULT NULL,
  `address` TEXT DEFAULT NULL,
  `city` VARCHAR(128) DEFAULT '',
  `state` VARCHAR(128) DEFAULT 'Chhattisgarh',
  `pincode` VARCHAR(16) DEFAULT '',
  `gstin` VARCHAR(32) DEFAULT '',
  `contact_name` VARCHAR(191) DEFAULT '',
  `contact_email` VARCHAR(191) NOT NULL,
  `contact_phone` VARCHAR(32) DEFAULT '',
  `admin_name` VARCHAR(191) NOT NULL,
  `admin_email` VARCHAR(191) NOT NULL,
  `package_id` VARCHAR(64) DEFAULT NULL,
  `billing_cycle` ENUM('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') NOT NULL DEFAULT 'MONTHLY',
  `status` ENUM('PROVISIONING', 'TRIAL', 'ACTIVE', 'GRACE_PERIOD', 'SUSPENDED', 'DEACTIVATED', 'DELETED') NOT NULL DEFAULT 'PROVISIONING',
  `provisioning_status` ENUM('PENDING', 'IN_PROGRESS', 'READY', 'FAILED') NOT NULL DEFAULT 'PENDING',
  `erp_login_url` VARCHAR(255) DEFAULT '',
  `settings_json` LONGTEXT DEFAULT NULL,
  `notes` TEXT DEFAULT NULL,
  `deleted_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_org_status` (`status`),
  INDEX `idx_org_slug` (`slug`),
  INDEX `idx_org_pkg` (`package_id`),
  CONSTRAINT `fk_org_pkg` FOREIGN KEY (`package_id`) REFERENCES `saas_packages` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Encrypted Tenant Database Credentials (Never Exposed to Frontend)
CREATE TABLE IF NOT EXISTS `saas_tenant_db_configs` (
  `id` VARCHAR(64) PRIMARY KEY,
  `org_id` VARCHAR(64) NOT NULL UNIQUE,
  `db_host` VARCHAR(191) NOT NULL DEFAULT '127.0.0.1',
  `db_port` INT NOT NULL DEFAULT 3306,
  `db_name` VARCHAR(128) NOT NULL UNIQUE,
  `db_user` VARCHAR(128) NOT NULL,
  `encrypted_db_password` TEXT NOT NULL,
  `password_iv` VARCHAR(64) NOT NULL,
  `password_auth_tag` VARCHAR(64) NOT NULL,
  `ssl_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `pool_limit` INT NOT NULL DEFAULT 10,
  `connection_status` ENUM('UNKNOWN', 'HEALTHY', 'UNREACHABLE', 'ERROR') NOT NULL DEFAULT 'UNKNOWN',
  `last_tested_at` TIMESTAMP NULL DEFAULT NULL,
  `last_error` TEXT DEFAULT NULL,
  `storage_used_mb` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `tables_count` INT NOT NULL DEFAULT 0,
  `schema_version` VARCHAR(64) DEFAULT 'base',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `fk_tdb_org` FOREIGN KEY (`org_id`) REFERENCES `saas_organizations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Subscriptions
CREATE TABLE IF NOT EXISTS `saas_subscriptions` (
  `id` VARCHAR(64) PRIMARY KEY,
  `org_id` VARCHAR(64) NOT NULL,
  `package_id` VARCHAR(64) NOT NULL,
  `status` ENUM('TRIAL', 'ACTIVE', 'GRACE_PERIOD', 'PAST_DUE', 'EXPIRED', 'SUSPENDED', 'CANCELLED') NOT NULL DEFAULT 'TRIAL',
  `billing_cycle` ENUM('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY') NOT NULL DEFAULT 'MONTHLY',
  `base_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `setup_fee` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `gst_percent` DECIMAL(5,2) NOT NULL DEFAULT 18.00,
  `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `auto_renew` TINYINT(1) NOT NULL DEFAULT 1,
  `trial_ends_at` DATETIME DEFAULT NULL,
  `starts_at` DATETIME NOT NULL,
  `ends_at` DATETIME NOT NULL,
  `grace_ends_at` DATETIME DEFAULT NULL,
  `suspended_at` DATETIME DEFAULT NULL,
  `cancelled_at` DATETIME DEFAULT NULL,
  `next_billing_at` DATETIME DEFAULT NULL,
  `expiry_notified_at` DATETIME DEFAULT NULL,
  `notes` TEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_sub_org` (`org_id`),
  INDEX `idx_sub_status` (`status`),
  INDEX `idx_sub_ends` (`ends_at`),
  CONSTRAINT `fk_sub_org` FOREIGN KEY (`org_id`) REFERENCES `saas_organizations` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_sub_pkg` FOREIGN KEY (`package_id`) REFERENCES `saas_packages` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Subscription History Ledger
CREATE TABLE IF NOT EXISTS `saas_subscription_history` (
  `id` VARCHAR(64) PRIMARY KEY,
  `org_id` VARCHAR(64) NOT NULL,
  `subscription_id` VARCHAR(64) NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `from_package_id` VARCHAR(64) DEFAULT NULL,
  `to_package_id` VARCHAR(64) DEFAULT NULL,
  `from_status` VARCHAR(32) DEFAULT NULL,
  `to_status` VARCHAR(32) DEFAULT NULL,
  `actor_admin_id` VARCHAR(64) DEFAULT NULL,
  `notes` TEXT DEFAULT NULL,
  `metadata_json` LONGTEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_sub_hist_org` (`org_id`),
  INDEX `idx_sub_hist_sub` (`subscription_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Payments (Razorpay + Manual Entries)
CREATE TABLE IF NOT EXISTS `saas_payments` (
  `id` VARCHAR(64) PRIMARY KEY,
  `payment_number` VARCHAR(64) NOT NULL UNIQUE,
  `org_id` VARCHAR(64) NOT NULL,
  `subscription_id` VARCHAR(64) DEFAULT NULL,
  `payment_method` ENUM('RAZORPAY', 'MANUAL_BANK', 'MANUAL_UPI', 'MANUAL_CASH', 'MANUAL_CHEQUE') NOT NULL DEFAULT 'RAZORPAY',
  `status` ENUM('PENDING', 'AWAITING_APPROVAL', 'PAID', 'FAILED', 'REJECTED', 'REFUNDED') NOT NULL DEFAULT 'PENDING',
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `gst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(12) NOT NULL DEFAULT 'INR',
  `razorpay_order_id` VARCHAR(128) DEFAULT NULL,
  `razorpay_payment_id` VARCHAR(128) DEFAULT NULL,
  `razorpay_signature` VARCHAR(255) DEFAULT NULL,
  `manual_reference` VARCHAR(128) DEFAULT NULL,
  `proof_notes` TEXT DEFAULT NULL,
  `approved_by_admin_id` VARCHAR(64) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `paid_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_pay_org` (`org_id`),
  INDEX `idx_pay_status` (`status`),
  INDEX `idx_pay_rzp_order` (`razorpay_order_id`),
  CONSTRAINT `fk_pay_org` FOREIGN KEY (`org_id`) REFERENCES `saas_organizations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. GST Tax Invoices
CREATE TABLE IF NOT EXISTS `saas_invoices` (
  `id` VARCHAR(64) PRIMARY KEY,
  `invoice_number` VARCHAR(64) NOT NULL UNIQUE,
  `org_id` VARCHAR(64) NOT NULL,
  `subscription_id` VARCHAR(64) DEFAULT NULL,
  `payment_id` VARCHAR(64) DEFAULT NULL,
  `billing_name` VARCHAR(255) NOT NULL,
  `billing_address` TEXT DEFAULT NULL,
  `billing_state` VARCHAR(128) DEFAULT '',
  `billing_gstin` VARCHAR(32) DEFAULT '',
  `sac_code` VARCHAR(32) NOT NULL DEFAULT '998314',
  `line_items_json` LONGTEXT NOT NULL,
  `subtotal` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `discount_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `cgst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `sgst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `igst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('DRAFT', 'ISSUED', 'PAID', 'VOID') NOT NULL DEFAULT 'ISSUED',
  `issued_at` DATETIME NOT NULL,
  `due_at` DATETIME DEFAULT NULL,
  `paid_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_inv_org` (`org_id`),
  INDEX `idx_inv_status` (`status`),
  CONSTRAINT `fk_inv_org` FOREIGN KEY (`org_id`) REFERENCES `saas_organizations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Provisioning Logs
CREATE TABLE IF NOT EXISTS `saas_provisioning_logs` (
  `id` VARCHAR(64) PRIMARY KEY,
  `org_id` VARCHAR(64) NOT NULL,
  `operation` VARCHAR(64) NOT NULL,
  `status` ENUM('STARTED', 'SUCCESS', 'FAILED') NOT NULL,
  `duration_ms` INT DEFAULT 0,
  `details` TEXT DEFAULT NULL,
  `error_message` TEXT DEFAULT NULL,
  `actor_admin_id` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_prov_org` (`org_id`),
  INDEX `idx_prov_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. Tenant Schema Migration Logs
CREATE TABLE IF NOT EXISTS `saas_migration_logs` (
  `id` VARCHAR(64) PRIMARY KEY,
  `org_id` VARCHAR(64) NOT NULL,
  `migration_name` VARCHAR(191) NOT NULL,
  `checksum` VARCHAR(64) NOT NULL,
  `status` ENUM('APPLIED', 'FAILED', 'SKIPPED') NOT NULL,
  `execution_ms` INT NOT NULL DEFAULT 0,
  `executed_by` VARCHAR(191) DEFAULT 'system',
  `error_message` TEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_mig_org` (`org_id`),
  INDEX `idx_mig_name` (`migration_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. Tenant Database Backups (Authoritative MySQL Snapshot Storage)
CREATE TABLE IF NOT EXISTS `saas_tenant_backups` (
  `id` VARCHAR(64) PRIMARY KEY,
  `org_id` VARCHAR(64) NOT NULL,
  `backup_name` VARCHAR(191) NOT NULL,
  `tables_count` INT NOT NULL DEFAULT 0,
  `rows_count` INT NOT NULL DEFAULT 0,
  `size_bytes` BIGINT NOT NULL DEFAULT 0,
  `sql_content` LONGTEXT NOT NULL,
  `created_by` VARCHAR(191) DEFAULT 'system',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_bkp_org` (`org_id`),
  INDEX `idx_bkp_created` (`created_at`),
  CONSTRAINT `fk_bkp_org` FOREIGN KEY (`org_id`) REFERENCES `saas_organizations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. SaaS Audit Logs
CREATE TABLE IF NOT EXISTS `saas_audit_logs` (
  `id` VARCHAR(64) PRIMARY KEY,
  `actor_admin_id` VARCHAR(64) DEFAULT NULL,
  `actor_email` VARCHAR(191) DEFAULT 'system',
  `actor_role` VARCHAR(64) DEFAULT 'SYSTEM',
  `action` VARCHAR(96) NOT NULL,
  `target_type` VARCHAR(64) DEFAULT '',
  `target_id` VARCHAR(64) DEFAULT '',
  `org_id` VARCHAR(64) DEFAULT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `summary` TEXT NOT NULL,
  `details_json` LONGTEXT DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_audit_org` (`org_id`),
  INDEX `idx_audit_action` (`action`),
  INDEX `idx_audit_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. System Settings & Encrypted Gateway / SMTP Secrets
CREATE TABLE IF NOT EXISTS `saas_system_settings` (
  `setting_key` VARCHAR(64) PRIMARY KEY,
  `setting_value_json` LONGTEXT NOT NULL,
  `encrypted_secret` LONGTEXT DEFAULT NULL,
  `iv` VARCHAR(64) DEFAULT NULL,
  `auth_tag` VARCHAR(64) DEFAULT NULL,
  `updated_by` VARCHAR(191) DEFAULT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================================
-- BASELINE ROLES & PACKAGES (IDEMPOTENT SEEDING)
-- ==========================================================
INSERT IGNORE INTO `saas_roles` (`id`, `name`, `description`, `permissions_json`, `is_system`) VALUES
('role-super-admin', 'Super Admin', 'Unrestricted platform control plane, billing, DB provisioning, and RBAC administration', '["*"]', 1),
('role-ops-manager', 'Operations Manager', 'Manage organizations, provisioning, packages, backups, migrations, and DB health', '["dashboard.view","organizations.view","organizations.manage","organizations.provision","packages.view","packages.manage","subscriptions.view","db.health","db.backups","db.migrations","reports.view","audit.view"]', 1),
('role-billing-admin', 'Billing Admin', 'Manage subscriptions, invoices, Razorpay payments, manual approvals, and revenue reports', '["dashboard.view","organizations.view","packages.view","subscriptions.view","subscriptions.manage","billing.view","billing.approve","invoices.view","reports.view"]', 1),
('role-support-eng', 'Support Engineer', 'Inspect organizations, test DB connectivity, view provisioning & audit logs', '["dashboard.view","organizations.view","packages.view","subscriptions.view","db.health","audit.view"]', 1),
('role-auditor', 'Read-Only Auditor', 'Read-only compliance access to dashboards, billing, reports, and audit logs', '["dashboard.view","organizations.view","packages.view","subscriptions.view","billing.view","invoices.view","reports.view","audit.view"]', 1);

INSERT IGNORE INTO `saas_packages` (
  `id`, `code`, `name`, `description`, `monthly_price`, `quarterly_price`, `half_yearly_price`, `yearly_price`,
  `renewal_monthly_price`, `renewal_yearly_price`, `setup_fee`, `discount_percent`, `trial_days`, `grace_period_days`,
  `max_users`, `max_storage_mb`, `upgrade_rule`, `downgrade_rule`, `is_custom`, `is_active`, `sort_order`
) VALUES
('pkg-starter', 'STARTER', 'Solar Starter EPC', 'Essential CRM, Site Surveys, and Project Tracking for emerging solar installers.', 2999.00, 8499.00, 16199.00, 29990.00, 2999.00, 29990.00, 0.00, 0.00, 14, 5, 10, 5120, 'IMMEDIATE_PRORATED', 'END_OF_CYCLE', 0, 1, 1),
('pkg-growth', 'GROWTH', 'Solar Growth Pro', 'Full CRM, EPC Workflows, Inventory & BOM, GST Invoicing, Service & Live Field Tracking.', 6999.00, 19999.00, 37799.00, 69990.00, 6999.00, 69990.00, 2500.00, 10.00, 14, 7, 35, 25600, 'IMMEDIATE_PRORATED', 'END_OF_CYCLE', 0, 1, 2),
('pkg-enterprise', 'ENTERPRISE', 'Solar Enterprise Suite', 'Complete multi-branch ERP with Double-Entry Accounting, HRMS Payroll, Vendor B2B Invoicing, and Custom Domain.', 14999.00, 42499.00, 80999.00, 149990.00, 14999.00, 149990.00, 5000.00, 15.00, 14, 14, 250, 102400, 'IMMEDIATE_PRORATED', 'END_OF_CYCLE', 0, 1, 3);

-- Default Platform Settings
INSERT IGNORE INTO `saas_system_settings` (`setting_key`, `setting_value_json`) VALUES
('platform_profile', '{"platformName":"SolarPulse SaaS Control","legalCompanyName":"Rejoy Solar Cloud Technologies Pvt. Ltd.","companyAddress":"Plot No 14, Pragati Nagar, Risali, Bhilai, Chhattisgarh 490006","companyState":"Chhattisgarh","companyGstin":"22AAOCR0748K1Z5","supportEmail":"support@solarpulse.cloud","erpBaseDomain":"erp.solarpulse.cloud","erpPublicUrl":"http://localhost:3000","defaultGstPercent":18,"invoicePrefix":"SAAS-INV-","sacCode":"998314"}'),
('maintenance_mode', '{"enabled":false,"message":"Scheduled platform maintenance in progress. Tenant ERPs remain available."}'),
('automation_policy', '{"autoSuspendExpired":true,"expiryReminderDays":[7,3,1],"autoGenerateRenewalInvoices":true}');

SET FOREIGN_KEY_CHECKS = 1;
