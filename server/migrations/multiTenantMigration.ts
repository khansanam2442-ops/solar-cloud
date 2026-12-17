import mysql from 'mysql2/promise';
import { DEFAULT_TENANT_ID } from '../utils/tenantRequestContext';

export const ALL_SOLAR_ERP_TABLES = [
  'solar_users',
  'solar_customers',
  'solar_leads',
  'solar_projects',
  'solar_project_stages',
  'solar_site_surveys',
  'solar_quotations',
  'solar_payments',
  'solar_expenses',
  'solar_expense_attachments',
  'solar_employees',
  'solar_employee',
  'solar_employee_documents',
  'solar_attendance',
  'solar_work_sessions',
  'solar_payslips',
  'solar_holidays',
  'solar_leave_requests',
  'solar_leave_balances',
  'solar_service_tickets',
  'solar_service_ticket_history',
  'solar_amc_contracts',
  'solar_notifications',
  'solar_products',
  'solar_product_packages',
  'solar_product_package_items',
  'solar_vendors',
  'solar_purchase_orders',
  'solar_boms',
  'solar_sales_invoices',
  'solar_sales_returns',
  'solar_sales_return_items',
  'solar_purchase_returns',
  'solar_purchase_return_items',
  'solar_warehouses',
  'solar_stock_movements',
  'solar_stock_audits',
  'solar_acl_config',
  'solar_acl_audit_logs',
  'solar_system_settings',
  'solar_workforce_locations',
  'solar_workforce_location_history',
  'solar_auth_credentials',
  'solar_auth_sessions',
  'solar_email_settings',
  'solar_vendor_sales_invoices',
  'solar_vendor_sales_invoice_items',
  'solar_vendor_sales_payments',
  'solar_acc_accounts',
  'solar_acc_journal_entries',
  'solar_acc_journal_lines',
  'solar_acc_bank_accounts',
  'solar_acc_bank_transfers',
  'solar_acc_bank_reconciliations',
  'solar_acc_vendor_bills',
  'solar_acc_vendor_payments',
  'solar_acc_tds_entries',
  'solar_acc_budgets',
  'solar_acc_fixed_assets',
  'solar_acc_asset_depreciation',
  'solar_acc_settings',
  'solar_acc_audit_logs',
  'solar_acc_master_options',
  'solar_acc_creditors',
  'solar_acc_suspense_entries',
  'solar_acc_suspense_transfers'
];

/**
 * Ensures SaaS platform tables exist and upgrades every existing `solar_*`
 * base table with `tenant_id` + tenant-scoped indexes and composite keys.
 * Preserves 100% of existing production records by backfilling `tenant-default`.
 */
export async function ensureMultiTenantSchema(rawPool: mysql.Pool): Promise<void> {
  if (!rawPool) return;

  // 1. Create SaaS core tables
  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_owners\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`name\` VARCHAR(255) NOT NULL,
      \`email\` VARCHAR(191) NOT NULL UNIQUE,
      \`password_hash\` VARCHAR(255) NOT NULL,
      \`role\` VARCHAR(64) NOT NULL DEFAULT 'SUPER_ADMIN',
      \`phone\` VARCHAR(32) DEFAULT '',
      \`status\` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
      \`failed_login_attempts\` INT DEFAULT 0,
      \`last_login_at\` TIMESTAMP NULL DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX \`idx_saas_owners_status\` (\`status\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_owner_sessions\` (
      \`id\` VARCHAR(128) PRIMARY KEY,
      \`owner_id\` VARCHAR(64) NOT NULL,
      \`email\` VARCHAR(191) NOT NULL,
      \`role\` VARCHAR(64) NOT NULL,
      \`ip_address\` VARCHAR(64) DEFAULT NULL,
      \`user_agent\` TEXT DEFAULT NULL,
      \`expires_at\` TIMESTAMP NOT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      \`last_active_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX \`idx_saas_sess_owner\` (\`owner_id\`),
      INDEX \`idx_saas_sess_expires\` (\`expires_at\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_subscription_plans\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`code\` VARCHAR(64) NOT NULL UNIQUE,
      \`name\` VARCHAR(128) NOT NULL,
      \`description\` TEXT,
      \`billing_cycle\` VARCHAR(32) NOT NULL DEFAULT 'MONTHLY',
      \`duration_days\` INT NOT NULL DEFAULT 30,
      \`price\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`currency\` VARCHAR(16) NOT NULL DEFAULT 'INR',
      \`max_users\` INT NOT NULL DEFAULT 15,
      \`max_storage_mb\` INT NOT NULL DEFAULT 2048,
      \`grace_period_days\` INT NOT NULL DEFAULT 7,
      \`enabled_modules_json\` LONGTEXT NOT NULL,
      \`features_json\` LONGTEXT DEFAULT NULL,
      \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
      \`is_custom\` TINYINT(1) NOT NULL DEFAULT 0,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX \`idx_saas_plans_cycle\` (\`billing_cycle\`),
      INDEX \`idx_saas_plans_active\` (\`is_active\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_tenants\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`tenant_code\` VARCHAR(32) NOT NULL UNIQUE,
      \`company_name\` VARCHAR(255) NOT NULL,
      \`subdomain\` VARCHAR(64) NOT NULL UNIQUE,
      \`custom_domain\` VARCHAR(191) DEFAULT NULL,
      \`owner_name\` VARCHAR(255) NOT NULL,
      \`owner_email\` VARCHAR(191) NOT NULL,
      \`owner_phone\` VARCHAR(32) DEFAULT '',
      \`address\` TEXT,
      \`city\` VARCHAR(128) DEFAULT '',
      \`state\` VARCHAR(128) DEFAULT '',
      \`gst_number\` VARCHAR(32) DEFAULT '',
      \`logo_url\` TEXT DEFAULT NULL,
      \`status\` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
      \`suspension_reason\` TEXT DEFAULT NULL,
      \`current_plan_id\` VARCHAR(64) NOT NULL,
      \`subscription_status\` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
      \`subscription_start_date\` DATETIME NOT NULL,
      \`subscription_end_date\` DATETIME NOT NULL,
      \`grace_period_days\` INT NOT NULL DEFAULT 7,
      \`user_limit_override\` INT DEFAULT NULL,
      \`storage_limit_mb_override\` INT DEFAULT NULL,
      \`enabled_modules_override_json\` LONGTEXT DEFAULT NULL,
      \`storage_used_bytes\` BIGINT NOT NULL DEFAULT 0,
      \`last_activity_at\` DATETIME DEFAULT NULL,
      \`expiry_notified_at\` DATETIME DEFAULT NULL,
      \`notes\` TEXT DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX \`idx_saas_tenants_status\` (\`status\`),
      INDEX \`idx_saas_tenants_sub_status\` (\`subscription_status\`),
      INDEX \`idx_saas_tenants_end_date\` (\`subscription_end_date\`),
      INDEX \`idx_saas_tenants_plan\` (\`current_plan_id\`),
      INDEX \`idx_saas_tenants_custom_domain\` (\`custom_domain\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_tenant_subscriptions\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`tenant_id\` VARCHAR(64) NOT NULL,
      \`plan_id\` VARCHAR(64) NOT NULL,
      \`plan_name\` VARCHAR(128) NOT NULL,
      \`billing_cycle\` VARCHAR(32) NOT NULL,
      \`action_type\` VARCHAR(32) NOT NULL DEFAULT 'NEW',
      \`amount\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`currency\` VARCHAR(16) NOT NULL DEFAULT 'INR',
      \`start_date\` DATETIME NOT NULL,
      \`end_date\` DATETIME NOT NULL,
      \`grace_period_days\` INT NOT NULL DEFAULT 7,
      \`max_users\` INT NOT NULL DEFAULT 15,
      \`max_storage_mb\` INT NOT NULL DEFAULT 2048,
      \`enabled_modules_json\` LONGTEXT NOT NULL,
      \`status\` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
      \`created_by\` VARCHAR(191) DEFAULT '',
      \`notes\` TEXT DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX \`idx_saas_tsub_tenant\` (\`tenant_id\`),
      INDEX \`idx_saas_tsub_status\` (\`status\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_subscription_invoices\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`invoice_number\` VARCHAR(64) NOT NULL UNIQUE,
      \`tenant_id\` VARCHAR(64) NOT NULL,
      \`subscription_id\` VARCHAR(64) DEFAULT NULL,
      \`plan_name\` VARCHAR(128) NOT NULL,
      \`billing_cycle\` VARCHAR(32) NOT NULL,
      \`subtotal\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`gst_rate\` DECIMAL(5,2) NOT NULL DEFAULT 18.00,
      \`gst_amount\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`total_amount\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`paid_amount\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`currency\` VARCHAR(16) NOT NULL DEFAULT 'INR',
      \`status\` VARCHAR(32) NOT NULL DEFAULT 'UNPAID',
      \`issued_at\` DATETIME NOT NULL,
      \`due_date\` DATETIME NOT NULL,
      \`paid_at\` DATETIME DEFAULT NULL,
      \`notes\` TEXT DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX \`idx_saas_inv_tenant\` (\`tenant_id\`),
      INDEX \`idx_saas_inv_status\` (\`status\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_subscription_payments\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`invoice_id\` VARCHAR(64) NOT NULL,
      \`tenant_id\` VARCHAR(64) NOT NULL,
      \`amount\` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      \`payment_mode\` VARCHAR(64) NOT NULL DEFAULT 'UPI',
      \`transaction_ref\` VARCHAR(128) DEFAULT '',
      \`payment_date\` DATETIME NOT NULL,
      \`recorded_by\` VARCHAR(191) DEFAULT '',
      \`notes\` TEXT DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX \`idx_saas_pmt_tenant\` (\`tenant_id\`),
      INDEX \`idx_saas_pmt_invoice\` (\`invoice_id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_tenant_audit_logs\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`actor_scope\` VARCHAR(32) NOT NULL,
      \`actor_id\` VARCHAR(64) NOT NULL,
      \`actor_email\` VARCHAR(191) NOT NULL,
      \`tenant_id\` VARCHAR(64) DEFAULT NULL,
      \`action\` VARCHAR(128) NOT NULL,
      \`resource\` VARCHAR(128) NOT NULL,
      \`details_json\` LONGTEXT DEFAULT NULL,
      \`ip_address\` VARCHAR(64) DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX \`idx_saas_audit_tenant\` (\`tenant_id\`),
      INDEX \`idx_saas_audit_created\` (\`created_at\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_notifications\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`tenant_id\` VARCHAR(64) NOT NULL,
      \`notification_type\` VARCHAR(64) NOT NULL,
      \`severity\` VARCHAR(32) NOT NULL DEFAULT 'WARNING',
      \`title\` VARCHAR(255) NOT NULL,
      \`message\` TEXT NOT NULL,
      \`is_read\` TINYINT(1) NOT NULL DEFAULT 0,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX \`idx_saas_notif_tenant\` (\`tenant_id\`),
      INDEX \`idx_saas_notif_read\` (\`is_read\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await rawPool.query(`
    CREATE TABLE IF NOT EXISTS \`saas_support_tickets\` (
      \`id\` VARCHAR(64) PRIMARY KEY,
      \`ticket_code\` VARCHAR(32) NOT NULL UNIQUE,
      \`tenant_id\` VARCHAR(64) NOT NULL,
      \`company_name\` VARCHAR(255) DEFAULT '',
      \`raised_by_name\` VARCHAR(255) NOT NULL,
      \`raised_by_email\` VARCHAR(191) NOT NULL,
      \`subject\` VARCHAR(255) NOT NULL,
      \`description\` TEXT NOT NULL,
      \`category\` VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
      \`priority\` VARCHAR(32) NOT NULL DEFAULT 'MEDIUM',
      \`status\` VARCHAR(32) NOT NULL DEFAULT 'OPEN',
      \`admin_notes\` TEXT DEFAULT NULL,
      \`resolved_at\` DATETIME DEFAULT NULL,
      \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX \`idx_saas_support_tenant\` (\`tenant_id\`),
      INDEX \`idx_saas_support_status\` (\`status\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  // 2. Seed baseline plans & default tenant non-destructively
  await rawPool.query(`
    INSERT IGNORE INTO \`saas_subscription_plans\`
    (\`id\`, \`code\`, \`name\`, \`description\`, \`billing_cycle\`, \`duration_days\`, \`price\`, \`currency\`, \`max_users\`, \`max_storage_mb\`, \`grace_period_days\`, \`enabled_modules_json\`, \`features_json\`, \`is_active\`, \`is_custom\`)
    VALUES
    ('plan-trial', 'FREE_TRIAL', 'Free Trial (14 Days)', 'Full-featured 14-day evaluation plan for solar EPC evaluation', 'TRIAL', 14, 0.00, 'INR', 5, 512, 3, '["dashboard","crm","projects","survey","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 5 team users","512 MB document storage","All core Solar EPC modules","3-day grace window"]', 1, 0),
    ('plan-monthly', 'MONTHLY_PRO', 'Monthly Standard', 'Monthly SaaS plan for growing solar EPC contractors', 'MONTHLY', 30, 4999.00, 'INR', 15, 2048, 7, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 15 team users","2 GB document storage","Live GPS field tracking","Full Accounting & GST"]', 1, 0),
    ('plan-quarterly', 'QUARTERLY_GROWTH', 'Quarterly Growth', 'Quarterly billing with 10% savings and expanded capacity', 'QUARTERLY', 90, 13499.00, 'INR', 25, 5120, 7, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 25 team users","5 GB storage","Priority ticket support","All ERP modules"]', 1, 0),
    ('plan-half-yearly', 'HALF_YEARLY_SCALE', 'Half-Yearly Scale', '6-month subscription for multi-branch EPC organizations', 'HALF_YEARLY', 180, 24999.00, 'INR', 50, 10240, 10, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 50 team users","10 GB storage","10-day grace period","Dedicated onboarding"]', 1, 0),
    ('plan-annual', 'ANNUAL_ENTERPRISE', 'Annual Enterprise', 'Annual plan with maximum savings, highest limits and priority SLA', 'ANNUAL', 365, 44999.00, 'INR', 100, 25600, 14, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Up to 100 team users","25 GB storage","14-day grace period","Full Enterprise ERP"]', 1, 0),
    ('plan-custom', 'CUSTOM_ENTERPRISE', 'Custom Enterprise', 'Tailored pricing, limits, and module entitlement bundle', 'CUSTOM', 365, 0.00, 'INR', 250, 51200, 15, '["dashboard","crm","projects","survey","live_tracking","inventory","finance","hrms","service","reports","users","settings","customer_portal"]', '["Custom user & storage quotas","Custom contract duration","Custom enabled modules"]', 1, 1)
  `);

  await rawPool.query(`
    INSERT IGNORE INTO \`saas_tenants\`
    (\`id\`, \`tenant_code\`, \`company_name\`, \`subdomain\`, \`owner_name\`, \`owner_email\`, \`owner_phone\`, \`address\`, \`city\`, \`state\`, \`gst_number\`, \`logo_url\`, \`status\`, \`current_plan_id\`, \`subscription_status\`, \`subscription_start_date\`, \`subscription_end_date\`, \`grace_period_days\`)
    VALUES
    (?, 'TEN-0001', 'Solar Urja ERP', 'default', 'Primary Organization Admin', 'admin@solarurja.com', '+91 98250 12345', 'Primary Operations Center', 'Bhilai', 'Chhattisgarh', '', '/logo-dark.png', 'ACTIVE', 'plan-annual', 'ACTIVE', NOW(), DATE_ADD(NOW(), INTERVAL 365 DAY), 14)
  `, [DEFAULT_TENANT_ID]);

  // 3. Add tenant_id column and index to all existing solar_* base tables
  const [tableRows]: any = await rawPool.query(
    `SELECT TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'solar\\_%'`
  );
  const existingBaseTables = new Set<string>(
    (tableRows || [])
      .filter((r: any) => String(r.TABLE_TYPE).toUpperCase() === 'BASE TABLE')
      .map((r: any) => String(r.TABLE_NAME))
  );

  for (const tbl of ALL_SOLAR_ERP_TABLES) {
    if (!existingBaseTables.has(tbl)) continue;
    const [colRows]: any = await rawPool.query(
      `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'tenant_id' LIMIT 1`,
      [tbl]
    );
    if (!Array.isArray(colRows) || colRows.length === 0) {
      await rawPool.query(
        `ALTER TABLE \`${tbl}\` ADD COLUMN \`tenant_id\` VARCHAR(64) NOT NULL DEFAULT '${DEFAULT_TENANT_ID}' FIRST`
      ).catch(() => {});
    }
    const idxName = `idx_${tbl}_tenant`;
    const [idxRows]: any = await rawPool.query(
      `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
      [tbl, idxName]
    );
    if (!Array.isArray(idxRows) || idxRows.length === 0) {
      await rawPool.query(`CREATE INDEX \`${idxName}\` ON \`${tbl}\` (\`tenant_id\`)`).catch(() => {});
    }
  }

  // 4. Refresh solar_employees view if it is a VIEW over solar_employee
  const isView = (tableRows || []).some(
    (r: any) => String(r.TABLE_NAME) === 'solar_employees' && String(r.TABLE_TYPE).toUpperCase() === 'VIEW'
  );
  if (isView && existingBaseTables.has('solar_employee')) {
    await rawPool.query('CREATE OR REPLACE SQL SECURITY INVOKER VIEW `solar_employees` AS SELECT * FROM `solar_employee`').catch(() => {});
  }

  // 5. Upgrade singleton/seeded PRIMARY KEY tables to composite (tenant_id, pk_col) so every tenant gets isolated default IDs
  const compositePks: Array<{ table: string; pkCol: string }> = [
    { table: 'solar_system_settings', pkCol: 'setting_key' },
    { table: 'solar_acl_config', pkCol: 'id' },
    { table: 'solar_acc_settings', pkCol: 'id' },
    { table: 'solar_email_settings', pkCol: 'id' },
    { table: 'solar_acc_accounts', pkCol: 'id' },
    { table: 'solar_acc_bank_accounts', pkCol: 'id' },
    { table: 'solar_acc_master_options', pkCol: 'id' }
  ];

  await rawPool.query('SET FOREIGN_KEY_CHECKS = 0').catch(() => {});
  for (const spec of compositePks) {
    if (!existingBaseTables.has(spec.table)) continue;
    try {
      const [pkCols]: any = await rawPool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
         ORDER BY ORDINAL_POSITION`,
        [spec.table]
      );
      const colNames = Array.isArray(pkCols) ? pkCols.map((r: any) => String(r.COLUMN_NAME)) : [];
      if (!(colNames.length === 2 && colNames[0] === 'tenant_id' && colNames[1] === spec.pkCol)) {
        await rawPool.query(
          `ALTER TABLE \`${spec.table}\` DROP PRIMARY KEY, ADD PRIMARY KEY (\`tenant_id\`, \`${spec.pkCol}\`)`
        ).catch(() => {});
      }
    } catch {
      // Non-fatal PK upgrade notice
    }
  }
  await rawPool.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});

  // 6. Relax single-column global UNIQUE indexes into composite (tenant_id, col) indexes so multi-tenant rows never collide
  const compositeUniques: Array<{ table: string; dropIndex: string; newIndex: string; cols: string }> = [
    { table: 'solar_users', dropIndex: 'email', newIndex: 'uq_solar_users_tenant_email', cols: '`tenant_id`, `email`' },
    { table: 'solar_auth_credentials', dropIndex: 'email', newIndex: 'uq_auth_cred_tenant_email', cols: '`tenant_id`, `email`' },
    { table: 'solar_auth_credentials', dropIndex: 'user_id', newIndex: 'uq_auth_cred_tenant_uid', cols: '`tenant_id`, `user_id`' },
    { table: 'solar_customers', dropIndex: 'customer_code', newIndex: 'uq_cust_tenant_code', cols: '`tenant_id`, `customer_code`' },
    { table: 'solar_projects', dropIndex: 'project_code', newIndex: 'uq_proj_tenant_code', cols: '`tenant_id`, `project_code`' },
    { table: 'solar_employees', dropIndex: 'employee_code', newIndex: 'uq_emps_tenant_code', cols: '`tenant_id`, `employee_code`' },
    { table: 'solar_employee', dropIndex: 'employee_code', newIndex: 'uq_emp_tenant_code', cols: '`tenant_id`, `employee_code`' },
    { table: 'solar_acc_accounts', dropIndex: 'code', newIndex: 'uq_acc_coa_tenant_code', cols: '`tenant_id`, `code`' },
    { table: 'solar_acc_master_options', dropIndex: 'uq_acc_master_group_code', newIndex: 'uq_acc_mo_tenant_grp_code', cols: '`tenant_id`, `option_group`, `code`' },
    { table: 'solar_acc_vendor_bills', dropIndex: 'bill_number', newIndex: 'uq_acc_vb_tenant_num', cols: '`tenant_id`, `bill_number`' },
    { table: 'solar_acc_journal_entries', dropIndex: 'entry_number', newIndex: 'uq_acc_je_tenant_num', cols: '`tenant_id`, `entry_number`' },
    { table: 'solar_acc_bank_transfers', dropIndex: 'transfer_number', newIndex: 'uq_acc_bt_tenant_num', cols: '`tenant_id`, `transfer_number`' },
    { table: 'solar_acc_suspense_entries', dropIndex: 'suspense_number', newIndex: 'uq_acc_susp_tenant_num', cols: '`tenant_id`, `suspense_number`' },
    { table: 'solar_acc_suspense_transfers', dropIndex: 'transfer_number', newIndex: 'uq_acc_st_tenant_num', cols: '`tenant_id`, `transfer_number`' }
  ];

  for (const spec of compositeUniques) {
    if (!existingBaseTables.has(spec.table)) continue;
    try {
      const [hasNew]: any = await rawPool.query(
        `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [spec.table, spec.newIndex]
      );
      if (!Array.isArray(hasNew) || hasNew.length === 0) {
        const [hasOld]: any = await rawPool.query(
          `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
          [spec.table, spec.dropIndex]
        );
        if (Array.isArray(hasOld) && hasOld.length > 0) {
          await rawPool.query(`ALTER TABLE \`${spec.table}\` DROP INDEX \`${spec.dropIndex}\``).catch(() => {});
        }
        await rawPool.query(`CREATE UNIQUE INDEX \`${spec.newIndex}\` ON \`${spec.table}\` (${spec.cols})`).catch(() => {});
      }
    } catch {
      // Non-fatal index upgrade notice
    }
  }
}
