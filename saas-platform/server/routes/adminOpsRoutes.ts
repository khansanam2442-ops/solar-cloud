import { Router, Request, Response } from 'express';
import { controlDb } from '../db/controlPool';
import { tenantPoolManager } from '../db/tenantPoolManager';
import { requireSaasPermission, SaasAdminPrincipal } from '../middleware/auth';
import { writeAuditLog } from '../middleware/security';
import { verifyBridgeRequest } from '../utils/crypto';
import {
  createTenantDatabaseBackup,
  restoreTenantDatabaseBackup,
  runSqlMigrationAcrossTenants
} from '../services/provisioningService';
import { getRazorpayConfig, saveRazorpayConfig } from '../services/razorpayService';
import { getSmtpConfig, saveSmtpConfig, testSaasSmtp } from '../services/emailService';
import { getPlatformProfile } from '../services/subscriptionService';
import { resolveTenantByIdentifier } from '../services/tenantBridgeService';

export const adminOpsRouter = Router();

// ==================== DB HEALTH, BACKUPS & MIGRATIONS ====================
adminOpsRouter.get('/db-health', requireSaasPermission('db.health'), async (req: Request, res: Response) => {
  try {
    const liveProbe = req.query.live === '1';
    const controlStatus = controlDb.getStatus();

    const rows = await controlDb.query<any>(
      `SELECT o.id AS org_id, o.name AS org_name, o.slug, o.status AS org_status,
              p.max_users, p.max_storage_mb,
              t.db_host, t.db_port, t.db_name, t.db_user, t.connection_status, t.last_tested_at, t.last_error, t.storage_used_mb, t.tables_count, t.schema_version
       FROM \`saas_organizations\` o
       LEFT JOIN \`saas_packages\` p ON p.id = o.package_id
       LEFT JOIN \`saas_tenant_db_configs\` t ON t.org_id = o.id
       WHERE o.status != 'DELETED'
       ORDER BY o.created_at DESC`
    );

    const tenants: any[] = [];
    for (const r of rows) {
      if (liveProbe && r.db_name) {
        const probe = await tenantPoolManager.testTenantConnection(r.org_id);
        tenants.push({
          ...r,
          connection_status: probe.success ? 'HEALTHY' : 'ERROR',
          tables_count: probe.tablesCount,
          storage_used_mb: probe.storageMb,
          active_users: probe.usersCount,
          latency_ms: probe.latencyMs,
          last_error: probe.success ? null : probe.message
        });
      } else {
        tenants.push(r);
      }
    }

    return res.json({ success: true, controlDb: controlStatus, tenants });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'DB health check failed' });
  }
});

adminOpsRouter.get('/backups', requireSaasPermission('db.backups'), async (_req: Request, res: Response) => {
  const backups = await controlDb.query<any>(
    `SELECT b.id, b.org_id, b.backup_name, b.tables_count, b.rows_count, b.size_bytes, b.created_by, b.created_at,
            o.name AS org_name, o.slug AS org_slug
     FROM \`saas_tenant_backups\` b
     INNER JOIN \`saas_organizations\` o ON o.id = b.org_id
     ORDER BY b.created_at DESC
     LIMIT 100`
  );
  return res.json({ success: true, backups });
});

adminOpsRouter.post('/organizations/:id/backups', requireSaasPermission('db.backups'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const backup = await createTenantDatabaseBackup(req.params.id, actor.email, actor.id);
    return res.status(201).json({ success: true, backup });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Backup failed' });
  }
});

adminOpsRouter.get('/backups/:id/download', requireSaasPermission('db.backups'), async (req: Request, res: Response) => {
  const rows = await controlDb.query<any>('SELECT `backup_name`, `sql_content` FROM `saas_tenant_backups` WHERE `id` = ? LIMIT 1', [req.params.id]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Backup not found.' });
  const filename = String(rows[0].backup_name || 'backup.sql').replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(rows[0].sql_content);
});

adminOpsRouter.post('/organizations/:id/backups/:backupId/restore', requireSaasPermission('db.backups'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const result = await restoreTenantDatabaseBackup(req.params.id, req.params.backupId, actor.email, actor.id);
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Restore failed' });
  }
});

adminOpsRouter.get('/migrations/logs', requireSaasPermission('db.migrations'), async (_req: Request, res: Response) => {
  const logs = await controlDb.query<any>(
    `SELECT m.*, o.name AS org_name, o.slug AS org_slug
     FROM \`saas_migration_logs\` m
     LEFT JOIN \`saas_organizations\` o ON o.id = m.org_id
     ORDER BY m.created_at DESC
     LIMIT 150`
  );
  return res.json({ success: true, logs });
});

adminOpsRouter.post('/migrations/run', requireSaasPermission('db.migrations'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const migrationName = String(req.body?.migrationName || '').trim();
    const sql = String(req.body?.sql || '').trim();
    const targetOrgIds = Array.isArray(req.body?.targetOrgIds) ? req.body.targetOrgIds.map(String) : undefined;

    if (!migrationName || !sql) {
      return res.status(400).json({ success: false, message: 'Migration name and SQL script are required.' });
    }
    const results = await runSqlMigrationAcrossTenants({
      migrationName,
      sql,
      targetOrgIds,
      executedBy: actor.email,
      actorAdminId: actor.id
    });
    return res.json({ success: true, results });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Migration execution failed' });
  }
});

// ==================== REPORTS & AUDIT LOGS ====================
adminOpsRouter.get('/reports/overview', requireSaasPermission('reports.view'), async (req: Request, res: Response) => {
  try {
    const byPackage = await controlDb.query<any>(
      `SELECT p.name AS package_name, p.code,
              COUNT(DISTINCT o.id) AS org_count,
              COALESCE(SUM(CASE WHEN s.status IN ('ACTIVE','GRACE_PERIOD') THEN s.total_amount ELSE 0 END), 0) AS contracted_value
       FROM \`saas_packages\` p
       LEFT JOIN \`saas_organizations\` o ON o.package_id = p.id AND o.status != 'DELETED'
       LEFT JOIN \`saas_subscriptions\` s ON s.org_id = o.id AND s.status IN ('ACTIVE','TRIAL','GRACE_PERIOD')
       GROUP BY p.id, p.name, p.code
       ORDER BY org_count DESC`
    );

    const byPaymentMethod = await controlDb.query<any>(
      `SELECT payment_method, status, COUNT(*) AS tx_count, COALESCE(SUM(total_amount), 0) AS total_amount
       FROM \`saas_payments\`
       GROUP BY payment_method, status`
    );

    const revenueSeries = await controlDb.query<any>(
      `SELECT DATE_FORMAT(COALESCE(paid_at, created_at), '%Y-%m') AS month,
              COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount ELSE 0 END), 0) AS subtotal,
              COALESCE(SUM(CASE WHEN status = 'PAID' THEN gst_amount ELSE 0 END), 0) AS gst,
              COALESCE(SUM(CASE WHEN status = 'PAID' THEN total_amount ELSE 0 END), 0) AS total
       FROM \`saas_payments\`
       GROUP BY DATE_FORMAT(COALESCE(paid_at, created_at), '%Y-%m')
       ORDER BY month ASC
       LIMIT 12`
    );

    if (req.query.format === 'csv') {
      const payments = await controlDb.query<any>(
        `SELECT pay.payment_number, o.name AS org_name, pay.payment_method, pay.status, pay.amount, pay.gst_amount, pay.total_amount, pay.paid_at, pay.created_at
         FROM \`saas_payments\` pay
         INNER JOIN \`saas_organizations\` o ON o.id = pay.org_id
         ORDER BY pay.created_at DESC`
      );
      const header = 'PaymentNumber,Organization,Method,Status,TaxableAmount,GST,TotalAmount,PaidAt,CreatedAt';
      const lines = payments.map(p =>
        [p.payment_number, `"${String(p.org_name).replace(/"/g, '""')}"`, p.payment_method, p.status, p.amount, p.gst_amount, p.total_amount, p.paid_at || '', p.created_at].join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="solarpulse-saas-payments-report.csv"');
      return res.send([header, ...lines].join('\n'));
    }

    return res.json({ success: true, byPackage, byPaymentMethod, revenueSeries });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Report generation failed' });
  }
});

adminOpsRouter.get('/audit-logs', requireSaasPermission('audit.view'), async (req: Request, res: Response) => {
  const action = String(req.query.action || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();
  let sql = 'SELECT * FROM `saas_audit_logs` WHERE 1=1';
  const params: any[] = [];
  if (action) {
    sql += ' AND `action` = ?';
    params.push(action);
  }
  if (search) {
    sql += ' AND (LOWER(`summary`) LIKE ? OR LOWER(`actor_email`) LIKE ? OR LOWER(`action`) LIKE ?)';
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  sql += ' ORDER BY `created_at` DESC LIMIT 200';
  const logs = await controlDb.query<any>(sql, params);
  return res.json({ success: true, logs });
});

// ==================== SYSTEM SETTINGS (NO SECRETS RETURNED TO FRONTEND) ====================
adminOpsRouter.get('/settings', requireSaasPermission('dashboard.view'), async (_req: Request, res: Response) => {
  try {
    const profile = await getPlatformProfile();
    const maintRows = await controlDb.query<any>(
      "SELECT `setting_value_json` FROM `saas_system_settings` WHERE `setting_key` = 'maintenance_mode' LIMIT 1"
    );
    let maintenanceMode = { enabled: false, message: 'Scheduled maintenance in progress.' };
    try {
      if (maintRows[0]?.setting_value_json) maintenanceMode = JSON.parse(maintRows[0].setting_value_json);
    } catch {}

    const rzp = await getRazorpayConfig(false);
    const smtp = await getSmtpConfig(false);

    return res.json({
      success: true,
      profile,
      maintenanceMode,
      razorpay: rzp.view,
      smtp: smtp.config
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to load settings' });
  }
});

adminOpsRouter.put('/settings/profile', requireSaasPermission('settings.manage'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const current = await getPlatformProfile();
  const next = { ...current, ...(req.body || {}) };
  await controlDb.query(
    `INSERT INTO \`saas_system_settings\` (\`setting_key\`, \`setting_value_json\`, \`updated_by\`)
     VALUES ('platform_profile', ?, ?)
     ON DUPLICATE KEY UPDATE \`setting_value_json\` = VALUES(\`setting_value_json\`), \`updated_by\` = VALUES(\`updated_by\`)`,
    [JSON.stringify(next), actor.email]
  );
  await writeAuditLog({
    actorAdminId: actor.id,
    actorEmail: actor.email,
    action: 'PLATFORM_PROFILE_UPDATED',
    targetType: 'SETTINGS',
    summary: `Updated platform profile & GST billing details`
  });
  return res.json({ success: true, profile: next });
});

adminOpsRouter.put('/settings/maintenance', requireSaasPermission('settings.manage'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const next = {
    enabled: Boolean(req.body?.enabled),
    message: String(req.body?.message || 'Scheduled platform maintenance in progress.')
  };
  await controlDb.query(
    `INSERT INTO \`saas_system_settings\` (\`setting_key\`, \`setting_value_json\`, \`updated_by\`)
     VALUES ('maintenance_mode', ?, ?)
     ON DUPLICATE KEY UPDATE \`setting_value_json\` = VALUES(\`setting_value_json\`), \`updated_by\` = VALUES(\`updated_by\`)`,
    [JSON.stringify(next), actor.email]
  );
  await writeAuditLog({
    actorAdminId: actor.id,
    actorEmail: actor.email,
    action: next.enabled ? 'MAINTENANCE_MODE_ENABLED' : 'MAINTENANCE_MODE_DISABLED',
    targetType: 'SETTINGS',
    summary: `${next.enabled ? 'Enabled' : 'Disabled'} SaaS platform maintenance mode`
  });
  return res.json({ success: true, maintenanceMode: next });
});

adminOpsRouter.put('/settings/razorpay', requireSaasPermission('settings.manage'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const view = await saveRazorpayConfig({
    keyId: String(req.body?.keyId || ''),
    keySecret: req.body?.keySecret ? String(req.body.keySecret) : undefined,
    webhookSecret: req.body?.webhookSecret ? String(req.body.webhookSecret) : undefined,
    enabled: Boolean(req.body?.enabled),
    mode: req.body?.mode === 'LIVE' ? 'LIVE' : 'TEST',
    updatedBy: actor.email
  });
  await writeAuditLog({
    actorAdminId: actor.id,
    actorEmail: actor.email,
    action: 'RAZORPAY_CONFIG_UPDATED',
    targetType: 'SETTINGS',
    summary: `Updated Razorpay configuration (${view.mode}, enabled=${view.enabled})`
  });
  return res.json({ success: true, razorpay: view });
});

adminOpsRouter.put('/settings/smtp', requireSaasPermission('settings.manage'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const smtp = await saveSmtpConfig({
    smtpHost: String(req.body?.smtpHost || 'smtp.gmail.com'),
    smtpPort: Number(req.body?.smtpPort || 587),
    smtpSecurity: req.body?.smtpSecurity === 'SSL' ? 'SSL' : 'TLS',
    smtpUser: String(req.body?.smtpUser || ''),
    smtpPassword: req.body?.smtpPassword ? String(req.body.smtpPassword) : undefined,
    senderName: String(req.body?.senderName || 'SolarPulse SaaS Billing'),
    senderEmail: String(req.body?.senderEmail || ''),
    enabled: Boolean(req.body?.enabled),
    updatedBy: actor.email
  });
  await writeAuditLog({
    actorAdminId: actor.id,
    actorEmail: actor.email,
    action: 'SMTP_CONFIG_UPDATED',
    targetType: 'SETTINGS',
    summary: `Updated platform SMTP email configuration (${smtp.smtpHost})`
  });
  return res.json({ success: true, smtp });
});

adminOpsRouter.post('/settings/smtp/test', requireSaasPermission('settings.manage'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const recipient = String(req.body?.recipient || actor.email).trim();
  const result = await testSaasSmtp(recipient, actor.email);
  return res.json(result);
});

// ==================== INTERNAL SERVER-TO-SERVER ERP TENANT BRIDGE ====================
adminOpsRouter.post('/internal/tenant/resolve', async (req: Request, res: Response) => {
  try {
    const timestamp = String(req.headers['x-saas-bridge-timestamp'] || '');
    const signature = String(req.headers['x-saas-bridge-signature'] || '');
    const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});

    if (!verifyBridgeRequest(rawBody, timestamp, signature)) {
      return res.status(401).json({ success: false, code: 'BRIDGE_AUTH_FAILED', message: 'Invalid bridge signature.' });
    }

    const tenant = await resolveTenantByIdentifier({
      slug: req.body?.slug,
      host: req.body?.host
    });
    if (!tenant) {
      return res.status(404).json({ success: false, code: 'TENANT_NOT_FOUND', message: 'Organization workspace not found.' });
    }
    return res.json({ success: true, tenant });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Tenant resolution error' });
  }
});

adminOpsRouter.get(['/health', '/internal/health'], (_req: Request, res: Response) => {
  return res.json({
    ok: true,
    status: 'ONLINE',
    app: 'SolarPulse SaaS Control Plane',
    controlDbConnected: controlDb.isConnected(),
    timestamp: new Date().toISOString()
  });
});
