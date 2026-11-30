import mysql from 'mysql2/promise';
import fs from 'fs';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { getSaasConfig } from '../config';
import { controlDb } from '../db/controlPool';
import { tenantPoolManager } from '../db/tenantPoolManager';
import { encryptCredential, generateId, generateSecureToken } from '../utils/crypto';
import { safeSqlIdent, writeAuditLog } from '../middleware/security';

export interface ProvisionTenantOptions {
  orgId: string;
  adminPassword: string;
  actorAdminId?: string;
  actorEmail?: string;
  customDbHost?: string;
  customDbPort?: number;
  customDbName?: string;
  customDbUser?: string;
  customDbPassword?: string;
}

async function logProvisionStep(params: {
  orgId: string;
  operation: string;
  status: 'STARTED' | 'SUCCESS' | 'FAILED';
  durationMs?: number;
  details?: string;
  errorMessage?: string;
  actorAdminId?: string;
}) {
  await controlDb.query(
    `INSERT INTO \`saas_provisioning_logs\`
     (\`id\`, \`org_id\`, \`operation\`, \`status\`, \`duration_ms\`, \`details\`, \`error_message\`, \`actor_admin_id\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      generateId('prov'),
      params.orgId,
      params.operation,
      params.status,
      params.durationMs || 0,
      params.details || null,
      params.errorMessage || null,
      params.actorAdminId || null
    ]
  ).catch(() => {});
}

export async function provisionOrganizationDatabase(opts: ProvisionTenantOptions): Promise<{
  success: boolean;
  dbName: string;
  tablesCount: number;
  adminUserId: string;
}> {
  const startedAll = Date.now();
  const cfg = getSaasConfig();
  const orgRows = await controlDb.query<any>(
    'SELECT * FROM `saas_organizations` WHERE `id` = ? LIMIT 1',
    [opts.orgId]
  );
  if (orgRows.length === 0) {
    throw new Error('Organization not found.');
  }
  const org = orgRows[0];

  await controlDb.query(
    "UPDATE `saas_organizations` SET `provisioning_status` = 'IN_PROGRESS' WHERE `id` = ?",
    [org.id]
  );

  const dbHost = (opts.customDbHost || cfg.tenantProvisionDefaults.host).trim();
  const dbPort = Number(opts.customDbPort || cfg.tenantProvisionDefaults.port || 3306);
  const rawDbName = opts.customDbName || `${cfg.tenantProvisionDefaults.dbPrefix}${safeSqlIdent(org.slug)}`;
  const dbName = safeSqlIdent(rawDbName);
  if (!dbName) throw new Error('Invalid generated database name.');

  // Determine tenant DB user & password
  const useDedicatedUser = Boolean(!cfg.tenantProvisionDefaults.useSharedCred && !opts.customDbUser);
  const dbUser = safeSqlIdent(
    opts.customDbUser ||
      (useDedicatedUser ? `u_${safeSqlIdent(org.slug).slice(0, 22)}` : cfg.tenantProvisionDefaults.adminUser)
  );
  const dbPassword = opts.customDbPassword ||
    (useDedicatedUser ? generateSecureToken(16) : cfg.tenantProvisionDefaults.adminPass);

  let rootConn: mysql.Connection | null = null;
  let tenantConn: mysql.Connection | null = null;

  try {
    // Step 1: Create dedicated MySQL database (& scoped MySQL user when supported)
    const step1Start = Date.now();
    await logProvisionStep({
      orgId: org.id,
      operation: 'CREATE_DB',
      status: 'STARTED',
      details: `Creating dedicated database "${dbName}" on ${dbHost}:${dbPort}`,
      actorAdminId: opts.actorAdminId
    });

    rootConn = await mysql.createConnection({
      host: dbHost,
      port: dbPort,
      user: cfg.tenantProvisionDefaults.adminUser,
      password: cfg.tenantProvisionDefaults.adminPass,
      charset: 'utf8mb4_unicode_ci',
      connectTimeout: 8000,
      multipleStatements: true
    });

    await rootConn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);

    let finalDbUser = dbUser;
    let finalDbPass = dbPassword;
    if (useDedicatedUser) {
      try {
        await rootConn.query(`CREATE USER IF NOT EXISTS '${dbUser}'@'%' IDENTIFIED BY ?`, [dbPassword]);
        await rootConn.query(`CREATE USER IF NOT EXISTS '${dbUser}'@'localhost' IDENTIFIED BY ?`, [dbPassword]);
        await rootConn.query(`CREATE USER IF NOT EXISTS '${dbUser}'@'127.0.0.1' IDENTIFIED BY ?`, [dbPassword]);
        await rootConn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'%'`);
        await rootConn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'localhost'`);
        await rootConn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'127.0.0.1'`);
        await rootConn.query('FLUSH PRIVILEGES');
      } catch (grantErr: any) {
        // On shared hosting (e.g., Hostinger) where CREATE USER privilege is restricted, fallback cleanly to configured admin credential
        console.warn('[Provisioning] Scoped MySQL user creation fell back to admin DB user:', grantErr?.message || grantErr);
        finalDbUser = cfg.tenantProvisionDefaults.adminUser;
        finalDbPass = cfg.tenantProvisionDefaults.adminPass;
      }
    }
    await rootConn.end();
    rootConn = null;

    await logProvisionStep({
      orgId: org.id,
      operation: 'CREATE_DB',
      status: 'SUCCESS',
      durationMs: Date.now() - step1Start,
      details: `Database "${dbName}" provisioned for user "${finalDbUser}"`,
      actorAdminId: opts.actorAdminId
    });

    // Save AES-256-GCM encrypted credentials into Control DB immediately
    const enc = encryptCredential(finalDbPass);
    await controlDb.query(
      `INSERT INTO \`saas_tenant_db_configs\`
       (\`id\`, \`org_id\`, \`db_host\`, \`db_port\`, \`db_name\`, \`db_user\`, \`encrypted_db_password\`, \`password_iv\`, \`password_auth_tag\`, \`connection_status\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNKNOWN')
       ON DUPLICATE KEY UPDATE
         \`db_host\` = VALUES(\`db_host\`),
         \`db_port\` = VALUES(\`db_port\`),
         \`db_name\` = VALUES(\`db_name\`),
         \`db_user\` = VALUES(\`db_user\`),
         \`encrypted_db_password\` = VALUES(\`encrypted_db_password\`),
         \`password_iv\` = VALUES(\`password_iv\`),
         \`password_auth_tag\` = VALUES(\`password_auth_tag\`)`,
      [generateId('tdb'), org.id, dbHost, dbPort, dbName, finalDbUser, enc.ciphertext, enc.iv, enc.authTag]
    );

    // Step 2: Import ERP database.sql schema into the new tenant database
    const step2Start = Date.now();
    const sqlPath = cfg.tenantProvisionDefaults.erpSqlPath;
    if (!fs.existsSync(sqlPath)) {
      throw new Error(`ERP schema file not found at ${sqlPath}`);
    }
    const erpSchemaSql = fs.readFileSync(sqlPath, 'utf8');

    tenantConn = await mysql.createConnection({
      host: dbHost,
      port: dbPort,
      user: finalDbUser,
      password: finalDbPass,
      database: dbName,
      charset: 'utf8mb4_unicode_ci',
      multipleStatements: true,
      connectTimeout: 8000
    });

    await tenantConn.query(erpSchemaSql);

    // Also ensure authoritative solar_employee view / base alignment and leave tables exist
    await tenantConn.query(`
      CREATE TABLE IF NOT EXISTS \`solar_leave_requests\` (
        \`id\` VARCHAR(64) PRIMARY KEY,
        \`employee_id\` VARCHAR(64) NOT NULL,
        \`employee_name\` VARCHAR(255) NOT NULL,
        \`employee_code\` VARCHAR(64) DEFAULT '',
        \`department\` VARCHAR(128) DEFAULT 'Operations',
        \`leave_type\` VARCHAR(32) NOT NULL,
        \`start_date\` DATE NOT NULL,
        \`end_date\` DATE NOT NULL,
        \`days\` DECIMAL(5,2) NOT NULL DEFAULT 1.00,
        \`is_half_day\` TINYINT(1) DEFAULT 0,
        \`reason\` TEXT NOT NULL,
        \`status\` VARCHAR(32) NOT NULL DEFAULT 'PENDING',
        \`leave_year\` INT NOT NULL,
        \`applied_at\` DATETIME DEFAULT CURRENT_TIMESTAMP,
        \`reviewed_by\` VARCHAR(255) DEFAULT NULL,
        \`reviewer_id\` VARCHAR(64) DEFAULT NULL,
        \`reviewed_at\` DATETIME DEFAULT NULL,
        \`admin_remarks\` TEXT DEFAULT NULL,
        \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await tenantConn.query(`
      CREATE TABLE IF NOT EXISTS \`solar_leave_balances\` (
        \`id\` VARCHAR(96) PRIMARY KEY,
        \`employee_id\` VARCHAR(64) NOT NULL,
        \`leave_year\` INT NOT NULL,
        \`casual_total\` DECIMAL(5,2) NOT NULL DEFAULT 12.00,
        \`casual_used\` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        \`sick_total\` DECIMAL(5,2) NOT NULL DEFAULT 8.00,
        \`sick_used\` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        \`earned_total\` DECIMAL(5,2) NOT NULL DEFAULT 15.00,
        \`earned_used\` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        \`unpaid_used\` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
        \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY \`uq_emp_leave_year\` (\`employee_id\`, \`leave_year\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [tables]: any = await tenantConn.query('SHOW TABLES');
    const tablesCount = Array.isArray(tables) ? tables.length : 0;

    await logProvisionStep({
      orgId: org.id,
      operation: 'IMPORT_SCHEMA',
      status: 'SUCCESS',
      durationMs: Date.now() - step2Start,
      details: `Imported ERP database.sql (${tablesCount} tables) into "${dbName}"`,
      actorAdminId: opts.actorAdminId
    });

    // Step 3: Seed initial Organization Admin account + company profile into tenant DB
    const step3Start = Date.now();
    const adminUserId = generateId('usr-adm');
    const empCode = 'EMP-ADM-001';
    const cleanAdminEmail = String(org.admin_email).trim().toLowerCase();
    const cleanAdminName = String(org.admin_name).trim();
    const passwordHash = await bcrypt.hash(opts.adminPassword.trim(), 10);

    await tenantConn.query(
      `INSERT IGNORE INTO \`solar_users\`
       (\`id\`, \`name\`, \`email\`, \`password\`, \`role\`, \`phone\`, \`department\`, \`designation\`, \`employee_id\`, \`is_field_worker\`, \`status\`)
       VALUES (?, ?, ?, ?, 'Admin', ?, 'Administration', 'Organization Administrator', ?, 0, 'ACTIVE')`,
      [adminUserId, cleanAdminName, cleanAdminEmail, passwordHash, org.contact_phone || '', empCode]
    );

    await tenantConn.query(
      `INSERT IGNORE INTO \`solar_auth_credentials\`
       (\`id\`, \`user_id\`, \`email\`, \`password_hash\`, \`role\`, \`account_type\`, \`linked_entity_id\`, \`status\`)
       VALUES (?, ?, ?, ?, 'Admin', 'ADMIN', ?, 'ACTIVE')`,
      [`cred-${adminUserId}`, adminUserId, cleanAdminEmail, passwordHash, adminUserId]
    );

    await tenantConn.query(
      `INSERT IGNORE INTO \`solar_employees\`
       (\`id\`, \`employee_code\`, \`name\`, \`department\`, \`designation\`, \`phone\`, \`email\`, \`joining_date\`, \`salary_monthly\`, \`status\`, \`login_enabled\`, \`auth_uid\`, \`system_role\`, \`assigned_role\`, \`is_field_worker\`, \`account_status\`)
       VALUES (?, ?, ?, 'Administration', 'Organization Administrator', ?, ?, CURDATE(), 0.00, 'ACTIVE', 1, ?, 'Admin', 'Admin', 0, 'ACTIVE')`,
      [adminUserId, empCode, cleanAdminName, org.contact_phone || '', cleanAdminEmail, adminUserId]
    ).catch(() => {});

    // Customize tenant solar_system_settings with org company details
    const orgSettings = {
      companyName: org.name,
      companyAddress: [org.address, org.city, org.state, org.pincode].filter(Boolean).join(', '),
      companyPhone: org.contact_phone || '',
      companyEmail: org.contact_email || cleanAdminEmail,
      companyGst: org.gstin || '',
      logoUrl: org.logo_url || '/logo-dark.png',
      currencySymbol: '₹',
      taxRatePercent: 18,
      tallyServerUrl: '',
      tallyCompany: `${org.name} 2026-27`,
      tallyStatus: 'NOT CONFIGURED',
      whatsAppStatus: 'SANDBOX_READY',
      tenantSlug: org.slug
    };
    await tenantConn.query(
      `INSERT INTO \`solar_system_settings\` (\`setting_key\`, \`setting_value\`)
       VALUES ('global_settings', ?)
       ON DUPLICATE KEY UPDATE \`setting_value\` = VALUES(\`setting_value\`)`,
      [JSON.stringify(orgSettings)]
    );

    await tenantConn.end();
    tenantConn = null;

    await logProvisionStep({
      orgId: org.id,
      operation: 'SEED_ADMIN',
      status: 'SUCCESS',
      durationMs: Date.now() - step3Start,
      details: `Created Organization Admin ${cleanAdminEmail} and seeded company profile`,
      actorAdminId: opts.actorAdminId
    });

    await controlDb.query(
      "UPDATE `saas_organizations` SET `provisioning_status` = 'READY' WHERE `id` = ?",
      [org.id]
    );

    await tenantPoolManager.testTenantConnection(org.id);

    await writeAuditLog({
      actorAdminId: opts.actorAdminId,
      actorEmail: opts.actorEmail,
      action: 'ORG_PROVISIONED',
      targetType: 'ORGANIZATION',
      targetId: org.id,
      orgId: org.id,
      summary: `Provisioned isolated MySQL DB "${dbName}" (${tablesCount} tables) for ${org.name}`,
      details: { dbName, tablesCount, durationMs: Date.now() - startedAll }
    });

    return { success: true, dbName, tablesCount, adminUserId };
  } catch (err: any) {
    if (rootConn) await rootConn.end().catch(() => {});
    if (tenantConn) await tenantConn.end().catch(() => {});
    await controlDb.query(
      "UPDATE `saas_organizations` SET `provisioning_status` = 'FAILED' WHERE `id` = ?",
      [org.id]
    ).catch(() => {});
    await logProvisionStep({
      orgId: org.id,
      operation: 'PROVISION_FAILED',
      status: 'FAILED',
      durationMs: Date.now() - startedAll,
      errorMessage: err?.message || 'Provisioning failed',
      actorAdminId: opts.actorAdminId
    });
    throw err;
  }
}

function escapeSqlLiteral(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (val instanceof Date) return `'${val.toISOString().slice(0, 19).replace('T', ' ')}'`;
  const s = String(val)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
  return `'${s}'`;
}

export async function createTenantDatabaseBackup(orgId: string, actorEmail: string, actorAdminId?: string): Promise<any> {
  const started = Date.now();
  const { pool, config } = await tenantPoolManager.getTenantPool(orgId);
  const orgRows = await controlDb.query<any>('SELECT `name`, `slug` FROM `saas_organizations` WHERE `id` = ?', [orgId]);
  const orgSlug = orgRows[0]?.slug || orgId;

  const [tableRows]: any = await pool.query('SHOW FULL TABLES');
  const lines: string[] = [
    `-- SolarPulse Tenant Backup for ${orgSlug} (${config.db_name})`,
    `-- Generated at ${new Date().toISOString()} by ${actorEmail}`,
    'SET FOREIGN_KEY_CHECKS = 0;',
    'SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";',
    ''
  ];

  let totalTables = 0;
  let totalRows = 0;

  for (const trow of tableRows) {
    const vals = Object.values(trow);
    const tableName = String(vals[0]);
    const tableType = String(vals[1] || 'BASE TABLE').toUpperCase();
    if (tableType !== 'BASE TABLE') continue;

    totalTables++;
    const [createRows]: any = await pool.query(`SHOW CREATE TABLE \`${tableName}\``);
    const createSql = createRows?.[0]?.['Create Table'];
    if (createSql) {
      lines.push(`DROP TABLE IF EXISTS \`${tableName}\`;`);
      lines.push(`${createSql};`);
    }

    const [rows]: any = await pool.query(`SELECT * FROM \`${tableName}\``);
    if (Array.isArray(rows) && rows.length > 0) {
      totalRows += rows.length;
      const cols = Object.keys(rows[0]).map(c => `\`${c}\``).join(', ');
      for (const r of rows) {
        const valuesSql = Object.values(r).map(escapeSqlLiteral).join(', ');
        lines.push(`INSERT INTO \`${tableName}\` (${cols}) VALUES (${valuesSql});`);
      }
    }
    lines.push('');
  }

  lines.push('SET FOREIGN_KEY_CHECKS = 1;');
  const sqlContent = lines.join('\n');
  const sizeBytes = Buffer.byteLength(sqlContent, 'utf8');
  const backupId = generateId('bkp');
  const backupName = `${orgSlug}_${new Date().toISOString().replace(/[:.]/g, '-')}.sql`;

  await controlDb.query(
    `INSERT INTO \`saas_tenant_backups\`
     (\`id\`, \`org_id\`, \`backup_name\`, \`tables_count\`, \`rows_count\`, \`size_bytes\`, \`sql_content\`, \`created_by\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [backupId, orgId, backupName, totalTables, totalRows, sizeBytes, sqlContent, actorEmail]
  );

  await logProvisionStep({
    orgId,
    operation: 'BACKUP',
    status: 'SUCCESS',
    durationMs: Date.now() - started,
    details: `Created MySQL backup ${backupName} (${totalTables} tables, ${totalRows} rows)`,
    actorAdminId
  });

  await writeAuditLog({
    actorAdminId,
    actorEmail,
    action: 'TENANT_DB_BACKUP',
    targetType: 'BACKUP',
    targetId: backupId,
    orgId,
    summary: `Backed up tenant DB ${config.db_name} (${totalTables} tables, ${totalRows} rows)`
  });

  return { id: backupId, orgId, backupName, tablesCount: totalTables, rowsCount: totalRows, sizeBytes };
}

export async function restoreTenantDatabaseBackup(orgId: string, backupId: string, actorEmail: string, actorAdminId?: string): Promise<{ success: boolean; durationMs: number }> {
  const started = Date.now();
  const rows = await controlDb.query<any>(
    'SELECT * FROM `saas_tenant_backups` WHERE `id` = ? AND `org_id` = ? LIMIT 1',
    [backupId, orgId]
  );
  if (rows.length === 0) throw new Error('Backup snapshot not found for this organization.');
  const backup = rows[0];

  const { pool, config } = await tenantPoolManager.getTenantPool(orgId);
  await pool.query(backup.sql_content);

  const durationMs = Date.now() - started;
  await logProvisionStep({
    orgId,
    operation: 'RESTORE',
    status: 'SUCCESS',
    durationMs,
    details: `Restored backup ${backup.backup_name} into ${config.db_name}`,
    actorAdminId
  });

  await writeAuditLog({
    actorAdminId,
    actorEmail,
    action: 'TENANT_DB_RESTORE',
    targetType: 'BACKUP',
    targetId: backupId,
    orgId,
    summary: `Restored tenant DB ${config.db_name} from snapshot ${backup.backup_name}`
  });

  return { success: true, durationMs };
}

export async function runSqlMigrationAcrossTenants(params: {
  migrationName: string;
  sql: string;
  targetOrgIds?: string[];
  executedBy: string;
  actorAdminId?: string;
}): Promise<Array<{ orgId: string; orgName: string; status: 'APPLIED' | 'FAILED'; executionMs: number; error?: string }>> {
  const checksum = crypto.createHash('sha256').update(params.sql).digest('hex').slice(0, 16);
  const orgs = params.targetOrgIds && params.targetOrgIds.length > 0
    ? await controlDb.query<any>(
        `SELECT o.id, o.name FROM \`saas_organizations\` o INNER JOIN \`saas_tenant_db_configs\` t ON t.org_id = o.id WHERE o.id IN (${params.targetOrgIds.map(() => '?').join(',')}) AND o.status != 'DELETED'`,
        params.targetOrgIds
      )
    : await controlDb.query<any>(
        "SELECT o.id, o.name FROM `saas_organizations` o INNER JOIN `saas_tenant_db_configs` t ON t.org_id = o.id WHERE o.status != 'DELETED'"
      );

  const results: Array<{ orgId: string; orgName: string; status: 'APPLIED' | 'FAILED'; executionMs: number; error?: string }> = [];

  for (const org of orgs) {
    const start = Date.now();
    try {
      const { pool } = await tenantPoolManager.getTenantPool(org.id);
      await pool.query(params.sql);
      const executionMs = Date.now() - start;

      await controlDb.query(
        `INSERT INTO \`saas_migration_logs\` (\`id\`, \`org_id\`, \`migration_name\`, \`checksum\`, \`status\`, \`execution_ms\`, \`executed_by\`)
         VALUES (?, ?, ?, ?, 'APPLIED', ?, ?)`,
        [generateId('mig'), org.id, params.migrationName, checksum, executionMs, params.executedBy]
      );
      await controlDb.query(
        'UPDATE `saas_tenant_db_configs` SET `schema_version` = ? WHERE `org_id` = ?',
        [params.migrationName, org.id]
      );
      results.push({ orgId: org.id, orgName: org.name, status: 'APPLIED', executionMs });
    } catch (err: any) {
      const executionMs = Date.now() - start;
      const errMsg = err?.message || 'SQL execution failed';
      await controlDb.query(
        `INSERT INTO \`saas_migration_logs\` (\`id\`, \`org_id\`, \`migration_name\`, \`checksum\`, \`status\`, \`execution_ms\`, \`executed_by\`, \`error_message\`)
         VALUES (?, ?, ?, ?, 'FAILED', ?, ?, ?)`,
        [generateId('mig'), org.id, params.migrationName, checksum, executionMs, params.executedBy, errMsg.slice(0, 1000)]
      );
      results.push({ orgId: org.id, orgName: org.name, status: 'FAILED', executionMs, error: errMsg });
    }
  }

  await writeAuditLog({
    actorAdminId: params.actorAdminId,
    actorEmail: params.executedBy,
    action: 'TENANT_SCHEMA_MIGRATION',
    targetType: 'MIGRATION',
    summary: `Executed migration "${params.migrationName}" across ${results.length} tenants (${results.filter(r => r.status === 'APPLIED').length} applied)`,
    details: { migrationName: params.migrationName, checksum, results }
  });

  return results;
}
