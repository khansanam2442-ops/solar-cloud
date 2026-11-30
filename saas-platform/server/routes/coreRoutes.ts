import { Router, Request, Response } from 'express';
import { controlDb } from '../db/controlPool';
import { tenantPoolManager } from '../db/tenantPoolManager';
import { getSaasConfig } from '../config';
import { ERP_MODULE_CATALOG, buildDefaultFeaturesForPackage } from '../moduleCatalog';
import { requireSaasPermission, SaasAdminPrincipal } from '../middleware/auth';
import { cleanSlug, safeSqlIdent, writeAuditLog } from '../middleware/security';
import { generateId } from '../utils/crypto';
import { provisionOrganizationDatabase } from '../services/provisioningService';
import {
  activateOrRenewOnPaymentSuccess,
  BillingCycle,
  changeSubscriptionPackage,
  computePackagePricing,
  createOrganizationSubscription,
  generateGstInvoiceForPayment,
  getPlatformProfile,
  runSubscriptionLifecycleSweep
} from '../services/subscriptionService';
import {
  createRazorpayOrder,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature
} from '../services/razorpayService';
import { sendSaasEmail } from '../services/emailService';

export const coreRouter = Router();

function escapeHtml(input: any): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==================== DASHBOARD ====================
coreRouter.get('/dashboard/summary', requireSaasPermission('dashboard.view'), async (_req: Request, res: Response) => {
  try {
    await runSubscriptionLifecycleSweep().catch(() => {});

    const orgStats = await controlDb.query<any>(
      `SELECT
         COUNT(*) AS totalOrgs,
         SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS activeOrgs,
         SUM(CASE WHEN status = 'TRIAL' THEN 1 ELSE 0 END) AS trialOrgs,
         SUM(CASE WHEN status = 'GRACE_PERIOD' THEN 1 ELSE 0 END) AS graceOrgs,
         SUM(CASE WHEN status = 'SUSPENDED' THEN 1 ELSE 0 END) AS suspendedOrgs,
         SUM(CASE WHEN status = 'DEACTIVATED' THEN 1 ELSE 0 END) AS deactivatedOrgs,
         SUM(CASE WHEN provisioning_status = 'FAILED' THEN 1 ELSE 0 END) AS failedProvisioning
       FROM \`saas_organizations\` WHERE \`status\` != 'DELETED'`
    );

    const activeSubs = await controlDb.query<any>(
      `SELECT s.*, p.monthly_price, p.quarterly_price, p.half_yearly_price, p.yearly_price
       FROM \`saas_subscriptions\` s
       INNER JOIN \`saas_packages\` p ON p.id = s.package_id
       INNER JOIN \`saas_organizations\` o ON o.id = s.org_id
       WHERE o.status != 'DELETED'`
    );

    let mrr = 0;
    let activeSubscriptions = 0;
    let trialSubscriptions = 0;
    let expiredOrSuspendedSubs = 0;

    for (const s of activeSubs) {
      if (s.status === 'ACTIVE' || s.status === 'GRACE_PERIOD') {
        activeSubscriptions++;
        const total = Number(s.total_amount || 0);
        if (s.billing_cycle === 'YEARLY') mrr += total / 12;
        else if (s.billing_cycle === 'HALF_YEARLY') mrr += total / 6;
        else if (s.billing_cycle === 'QUARTERLY') mrr += total / 3;
        else mrr += total;
      } else if (s.status === 'TRIAL') {
        trialSubscriptions++;
      } else if (s.status === 'EXPIRED' || s.status === 'SUSPENDED') {
        expiredOrSuspendedSubs++;
      }
    }
    mrr = Math.round(mrr * 100) / 100;
    const arr = Math.round(mrr * 12 * 100) / 100;

    const payStats = await controlDb.query<any>(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'PAID' THEN total_amount ELSE 0 END), 0) AS totalCollected,
         COALESCE(SUM(CASE WHEN status = 'PAID' AND DATE_FORMAT(paid_at, '%Y-%m') = DATE_FORMAT(NOW(), '%Y-%m') THEN total_amount ELSE 0 END), 0) AS collectedThisMonth,
         COUNT(CASE WHEN status = 'AWAITING_APPROVAL' THEN 1 ELSE NULL END) AS pendingApprovalCount,
         COALESCE(SUM(CASE WHEN status = 'AWAITING_APPROVAL' THEN total_amount ELSE 0 END), 0) AS pendingApprovalAmount
       FROM \`saas_payments\``
    );

    const monthlyTrend = await controlDb.query<any>(
      `SELECT DATE_FORMAT(COALESCE(paid_at, created_at), '%Y-%m') AS month,
              COALESCE(SUM(CASE WHEN status = 'PAID' THEN total_amount ELSE 0 END), 0) AS revenue,
              COUNT(CASE WHEN status = 'PAID' THEN 1 ELSE NULL END) AS paymentsCount
       FROM \`saas_payments\`
       WHERE COALESCE(paid_at, created_at) >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
       GROUP BY DATE_FORMAT(COALESCE(paid_at, created_at), '%Y-%m')
       ORDER BY month ASC`
    );

    const upcomingRenewals = await controlDb.query<any>(
      `SELECT s.id, s.org_id, s.status, s.billing_cycle, s.ends_at, s.total_amount,
              o.name AS org_name, o.slug, p.name AS package_name
       FROM \`saas_subscriptions\` s
       INNER JOIN \`saas_organizations\` o ON o.id = s.org_id
       INNER JOIN \`saas_packages\` p ON p.id = s.package_id
       WHERE s.status IN ('ACTIVE', 'TRIAL', 'GRACE_PERIOD')
         AND o.status != 'DELETED'
         AND s.ends_at <= DATE_ADD(NOW(), INTERVAL 30 DAY)
       ORDER BY s.ends_at ASC
       LIMIT 10`
    );

    const recentActivities = await controlDb.query<any>(
      'SELECT * FROM `saas_audit_logs` ORDER BY `created_at` DESC LIMIT 12'
    );

    return res.json({
      success: true,
      metrics: {
        totalOrgs: Number(orgStats[0]?.totalOrgs || 0),
        activeOrgs: Number(orgStats[0]?.activeOrgs || 0),
        trialOrgs: Number(orgStats[0]?.trialOrgs || 0),
        graceOrgs: Number(orgStats[0]?.graceOrgs || 0),
        suspendedOrgs: Number(orgStats[0]?.suspendedOrgs || 0),
        deactivatedOrgs: Number(orgStats[0]?.deactivatedOrgs || 0),
        activeSubscriptions,
        trialSubscriptions,
        expiredOrSuspendedSubs,
        mrr,
        arr,
        totalCollected: Number(payStats[0]?.totalCollected || 0),
        collectedThisMonth: Number(payStats[0]?.collectedThisMonth || 0),
        pendingApprovalCount: Number(payStats[0]?.pendingApprovalCount || 0),
        pendingApprovalAmount: Number(payStats[0]?.pendingApprovalAmount || 0)
      },
      monthlyTrend,
      upcomingRenewals,
      recentActivities
    });
  } catch (err: any) {
    return res.status(err?.statusCode || 500).json({ success: false, message: err?.message || 'Failed to load dashboard' });
  }
});

// ==================== MODULE CATALOG & PACKAGES ====================
coreRouter.get('/module-catalog', requireSaasPermission('packages.view'), (_req: Request, res: Response) => {
  return res.json({ success: true, modules: ERP_MODULE_CATALOG });
});

coreRouter.get('/packages', requireSaasPermission('packages.view'), async (_req: Request, res: Response) => {
  try {
    const pkgs = await controlDb.query<any>(
      `SELECT p.*,
              (SELECT COUNT(*) FROM \`saas_organizations\` o WHERE o.package_id = p.id AND o.status != 'DELETED') AS org_count
       FROM \`saas_packages\` p
       ORDER BY p.is_custom ASC, p.sort_order ASC, p.created_at DESC`
    );
    const features = await controlDb.query<any>('SELECT * FROM `saas_package_features`');
    const byPkg = new Map<string, any[]>();
    for (const f of features) {
      const list = byPkg.get(f.package_id) || [];
      list.push(f);
      byPkg.set(f.package_id, list);
    }
    const enriched = pkgs.map(p => ({
      ...p,
      features: byPkg.get(p.id) || []
    }));
    return res.json({ success: true, packages: enriched });
  } catch (err: any) {
    return res.status(err?.statusCode || 500).json({ success: false, message: err?.message || 'Failed to fetch packages' });
  }
});

coreRouter.post('/packages', requireSaasPermission('packages.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const code = String(b.code || name.replace(/[^a-zA-Z0-9]+/g, '_')).trim().toUpperCase().slice(0, 48);
    if (!name || !code) return res.status(400).json({ success: false, message: 'Package name and unique code are required.' });

    const id = generateId('pkg');
    await controlDb.query(
      `INSERT INTO \`saas_packages\`
       (\`id\`, \`code\`, \`name\`, \`description\`, \`monthly_price\`, \`quarterly_price\`, \`half_yearly_price\`, \`yearly_price\`,
        \`renewal_monthly_price\`, \`renewal_yearly_price\`, \`setup_fee\`, \`discount_percent\`, \`trial_days\`, \`grace_period_days\`,
        \`max_users\`, \`max_storage_mb\`, \`upgrade_rule\`, \`downgrade_rule\`, \`is_custom\`, \`custom_org_id\`, \`is_active\`, \`sort_order\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, code, name, String(b.description || ''),
        Number(b.monthly_price || 0), Number(b.quarterly_price || 0), Number(b.half_yearly_price || 0), Number(b.yearly_price || 0),
        Number(b.renewal_monthly_price || 0), Number(b.renewal_yearly_price || 0), Number(b.setup_fee || 0), Number(b.discount_percent || 0),
        Number(b.trial_days ?? 14), Number(b.grace_period_days ?? 7), Number(b.max_users ?? 10), Number(b.max_storage_mb ?? 5120),
        b.upgrade_rule || 'IMMEDIATE_PRORATED', b.downgrade_rule || 'END_OF_CYCLE',
        b.is_custom ? 1 : 0, b.custom_org_id || null, b.is_active !== false ? 1 : 0, Number(b.sort_order ?? 10)
      ]
    );

    const enabledFeatures = new Set<string>(Array.isArray(b.enabledFeatureKeys) ? b.enabledFeatureKeys.map(String) : []);
    const allDefaults = buildDefaultFeaturesForPackage(id, Array.isArray(b.enabledModuleKeys) ? b.enabledModuleKeys : []);
    for (const row of allDefaults) {
      const enabled = b.enabledFeatureKeys ? (enabledFeatures.has(row.feature_key) ? 1 : 0) : row.is_enabled;
      await controlDb.query(
        'INSERT INTO `saas_package_features` (`id`, `package_id`, `module_key`, `feature_key`, `is_enabled`) VALUES (?, ?, ?, ?, ?)',
        [row.id, id, row.module_key, row.feature_key, enabled]
      );
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'PACKAGE_CREATED',
      targetType: 'PACKAGE',
      targetId: id,
      ipAddress: req.ip,
      summary: `Created package ${name} (${code})`
    });

    return res.status(201).json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create package' });
  }
});

coreRouter.put('/packages/:id', requireSaasPermission('packages.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const id = req.params.id;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ? LIMIT 1', [id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Package not found.' });
    const cur = rows[0];
    const b = req.body || {};

    await controlDb.query(
      `UPDATE \`saas_packages\`
       SET \`name\` = ?, \`description\` = ?, \`monthly_price\` = ?, \`quarterly_price\` = ?, \`half_yearly_price\` = ?, \`yearly_price\` = ?,
           \`renewal_monthly_price\` = ?, \`renewal_yearly_price\` = ?, \`setup_fee\` = ?, \`discount_percent\` = ?,
           \`trial_days\` = ?, \`grace_period_days\` = ?, \`max_users\` = ?, \`max_storage_mb\` = ?,
           \`upgrade_rule\` = ?, \`downgrade_rule\` = ?, \`is_custom\` = ?, \`custom_org_id\` = ?, \`is_active\` = ?, \`sort_order\` = ?
       WHERE \`id\` = ?`,
      [
        String(b.name ?? cur.name).trim(),
        String(b.description ?? cur.description ?? ''),
        Number(b.monthly_price ?? cur.monthly_price),
        Number(b.quarterly_price ?? cur.quarterly_price),
        Number(b.half_yearly_price ?? cur.half_yearly_price),
        Number(b.yearly_price ?? cur.yearly_price),
        Number(b.renewal_monthly_price ?? cur.renewal_monthly_price),
        Number(b.renewal_yearly_price ?? cur.renewal_yearly_price),
        Number(b.setup_fee ?? cur.setup_fee),
        Number(b.discount_percent ?? cur.discount_percent),
        Number(b.trial_days ?? cur.trial_days),
        Number(b.grace_period_days ?? cur.grace_period_days),
        Number(b.max_users ?? cur.max_users),
        Number(b.max_storage_mb ?? cur.max_storage_mb),
        b.upgrade_rule || cur.upgrade_rule,
        b.downgrade_rule || cur.downgrade_rule,
        b.is_custom !== undefined ? (b.is_custom ? 1 : 0) : cur.is_custom,
        b.custom_org_id !== undefined ? b.custom_org_id || null : cur.custom_org_id,
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
        Number(b.sort_order ?? cur.sort_order),
        id
      ]
    );

    if (Array.isArray(b.enabledFeatureKeys)) {
      const enabledSet = new Set<string>(b.enabledFeatureKeys.map(String));
      const allDefs = buildDefaultFeaturesForPackage(id, []);
      for (const row of allDefs) {
        const enabled = enabledSet.has(row.feature_key) ? 1 : 0;
        await controlDb.query(
          `INSERT INTO \`saas_package_features\` (\`id\`, \`package_id\`, \`module_key\`, \`feature_key\`, \`is_enabled\`)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE \`is_enabled\` = VALUES(\`is_enabled\`)`,
          [row.id, id, row.module_key, row.feature_key, enabled]
        );
      }
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'PACKAGE_UPDATED',
      targetType: 'PACKAGE',
      targetId: id,
      ipAddress: req.ip,
      summary: `Updated package ${b.name ?? cur.name} & module entitlements`
    });

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update package' });
  }
});

coreRouter.post('/packages/:id/duplicate', requireSaasPermission('packages.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ? LIMIT 1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Source package not found.' });
    const src = rows[0];
    const newId = generateId('pkg');
    const suffix = String(Date.now()).slice(-4);
    const newCode = `${src.code}_COPY_${suffix}`.slice(0, 60);
    const newName = `${src.name} (Copy)`;

    await controlDb.query(
      `INSERT INTO \`saas_packages\`
       (\`id\`, \`code\`, \`name\`, \`description\`, \`monthly_price\`, \`quarterly_price\`, \`half_yearly_price\`, \`yearly_price\`,
        \`renewal_monthly_price\`, \`renewal_yearly_price\`, \`setup_fee\`, \`discount_percent\`, \`trial_days\`, \`grace_period_days\`,
        \`max_users\`, \`max_storage_mb\`, \`upgrade_rule\`, \`downgrade_rule\`, \`is_custom\`, \`custom_org_id\`, \`is_active\`, \`sort_order\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        newId, newCode, newName, src.description,
        src.monthly_price, src.quarterly_price, src.half_yearly_price, src.yearly_price,
        src.renewal_monthly_price, src.renewal_yearly_price, src.setup_fee, src.discount_percent,
        src.trial_days, src.grace_period_days, src.max_users, src.max_storage_mb,
        src.upgrade_rule, src.downgrade_rule, src.is_custom, src.custom_org_id, Number(src.sort_order) + 1
      ]
    );

    const srcFeatures = await controlDb.query<any>('SELECT * FROM `saas_package_features` WHERE `package_id` = ?', [src.id]);
    for (const f of srcFeatures) {
      await controlDb.query(
        'INSERT INTO `saas_package_features` (`id`, `package_id`, `module_key`, `feature_key`, `is_enabled`, `limit_value`) VALUES (?, ?, ?, ?, ?, ?)',
        [`${newId}:${f.feature_key}`, newId, f.module_key, f.feature_key, f.is_enabled, f.limit_value]
      );
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      action: 'PACKAGE_DUPLICATED',
      targetType: 'PACKAGE',
      targetId: newId,
      summary: `Duplicated package ${src.name} into ${newName}`
    });

    return res.status(201).json({ success: true, id: newId });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to duplicate package' });
  }
});

coreRouter.patch('/packages/:id/status', requireSaasPermission('packages.manage'), async (req: Request, res: Response) => {
  const isActive = req.body?.isActive ? 1 : 0;
  await controlDb.query('UPDATE `saas_packages` SET `is_active` = ? WHERE `id` = ?', [isActive, req.params.id]);
  return res.json({ success: true });
});

coreRouter.delete('/packages/:id', requireSaasPermission('packages.manage'), async (req: Request, res: Response) => {
  const id = req.params.id;
  const orgRef = await controlDb.query<any>("SELECT COUNT(*) AS cnt FROM `saas_organizations` WHERE `package_id` = ? AND `status` != 'DELETED'", [id]);
  const subRef = await controlDb.query<any>("SELECT COUNT(*) AS cnt FROM `saas_subscriptions` WHERE `package_id` = ? AND `status` IN ('TRIAL','ACTIVE','GRACE_PERIOD')", [id]);
  if (Number(orgRef[0]?.cnt || 0) > 0 || Number(subRef[0]?.cnt || 0) > 0) {
    return res.status(400).json({
      success: false,
      message: 'Cannot delete a package currently assigned to active organizations. Deactivate it instead.'
    });
  }
  await controlDb.query('DELETE FROM `saas_packages` WHERE `id` = ?', [id]);
  return res.json({ success: true });
});

// ==================== ORGANIZATIONS & TENANT PROVISIONING ====================
coreRouter.get('/organizations', requireSaasPermission('organizations.view'), async (req: Request, res: Response) => {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim().toUpperCase();
    const includeDeleted = req.query.includeDeleted === '1';

    let sql = `
      SELECT o.*,
             p.name AS package_name, p.code AS package_code, p.max_users, p.max_storage_mb,
             t.db_host, t.db_port, t.db_name, t.db_user, t.connection_status, t.tables_count, t.storage_used_mb, t.schema_version, t.last_tested_at, t.last_error,
             (SELECT s.id FROM \`saas_subscriptions\` s WHERE s.org_id = o.id ORDER BY s.created_at DESC LIMIT 1) AS latest_subscription_id,
             (SELECT s.status FROM \`saas_subscriptions\` s WHERE s.org_id = o.id ORDER BY s.created_at DESC LIMIT 1) AS latest_subscription_status,
             (SELECT s.ends_at FROM \`saas_subscriptions\` s WHERE s.org_id = o.id ORDER BY s.created_at DESC LIMIT 1) AS latest_ends_at,
             (SELECT s.total_amount FROM \`saas_subscriptions\` s WHERE s.org_id = o.id ORDER BY s.created_at DESC LIMIT 1) AS latest_amount
      FROM \`saas_organizations\` o
      LEFT JOIN \`saas_packages\` p ON p.id = o.package_id
      LEFT JOIN \`saas_tenant_db_configs\` t ON t.org_id = o.id
      WHERE 1=1
    `;
    const params: any[] = [];
    if (!includeDeleted && status !== 'DELETED') {
      sql += " AND o.status != 'DELETED'";
    }
    if (status && status !== 'ALL') {
      sql += ' AND o.status = ?';
      params.push(status);
    }
    if (search) {
      sql += ' AND (LOWER(o.name) LIKE ? OR LOWER(o.slug) LIKE ? OR LOWER(o.admin_email) LIKE ? OR LOWER(o.gstin) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY o.created_at DESC';

    const organizations = await controlDb.query<any>(sql, params);
    return res.json({ success: true, organizations });
  } catch (err: any) {
    return res.status(err?.statusCode || 500).json({ success: false, message: err?.message || 'Failed to load organizations' });
  }
});

coreRouter.get('/organizations/:id', requireSaasPermission('organizations.view'), async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const orgs = await controlDb.query<any>(
      `SELECT o.*, p.name AS package_name, p.code AS package_code, p.max_users, p.max_storage_mb,
              t.db_host, t.db_port, t.db_name, t.db_user, t.ssl_enabled, t.pool_limit, t.connection_status,
              t.tables_count, t.storage_used_mb, t.schema_version, t.last_tested_at, t.last_error
       FROM \`saas_organizations\` o
       LEFT JOIN \`saas_packages\` p ON p.id = o.package_id
       LEFT JOIN \`saas_tenant_db_configs\` t ON t.org_id = o.id
       WHERE o.id = ? LIMIT 1`,
      [id]
    );
    if (orgs.length === 0) return res.status(404).json({ success: false, message: 'Organization not found.' });

    const subscriptions = await controlDb.query<any>(
      `SELECT s.*, p.name AS package_name FROM \`saas_subscriptions\` s INNER JOIN \`saas_packages\` p ON p.id = s.package_id WHERE s.org_id = ? ORDER BY s.created_at DESC`,
      [id]
    );
    const provisioningLogs = await controlDb.query<any>(
      'SELECT * FROM `saas_provisioning_logs` WHERE `org_id` = ? ORDER BY `created_at` DESC LIMIT 25',
      [id]
    );
    const payments = await controlDb.query<any>(
      'SELECT * FROM `saas_payments` WHERE `org_id` = ? ORDER BY `created_at` DESC LIMIT 20',
      [id]
    );
    const invoices = await controlDb.query<any>(
      'SELECT * FROM `saas_invoices` WHERE `org_id` = ? ORDER BY `issued_at` DESC LIMIT 20',
      [id]
    );
    const backups = await controlDb.query<any>(
      'SELECT `id`, `org_id`, `backup_name`, `tables_count`, `rows_count`, `size_bytes`, `created_by`, `created_at` FROM `saas_tenant_backups` WHERE `org_id` = ? ORDER BY `created_at` DESC LIMIT 15',
      [id]
    );

    return res.json({
      success: true,
      organization: orgs[0],
      subscriptions,
      provisioningLogs,
      payments,
      invoices,
      backups
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to inspect organization' });
  }
});

coreRouter.post('/organizations', requireSaasPermission('organizations.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const slug = cleanSlug(b.slug || name);
    const contactEmail = String(b.contactEmail || b.adminEmail || '').trim().toLowerCase();
    const adminName = String(b.adminName || b.contactName || name).trim();
    const adminEmail = String(b.adminEmail || contactEmail).trim().toLowerCase();
    const adminPassword = String(b.adminPassword || '');
    const packageId = String(b.packageId || 'pkg-starter').trim();
    const billingCycle = (b.billingCycle || 'MONTHLY') as BillingCycle;
    const startAsTrial = b.startAsTrial !== false;
    const provisionNow = b.provisionNow !== false;

    if (!name || !slug || slug.length < 2) {
      return res.status(400).json({ success: false, message: 'Organization name and valid subdomain slug (min 2 chars) are required.' });
    }
    if (!adminEmail || !adminEmail.includes('@')) {
      return res.status(400).json({ success: false, message: 'Valid Organization Admin email is required.' });
    }
    if (provisionNow && adminPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Initial Organization Admin password (min 6 chars) is required for DB provisioning.' });
    }

    const dupSlug = await controlDb.query<any>('SELECT `id` FROM `saas_organizations` WHERE `slug` = ? LIMIT 1', [slug]);
    if (dupSlug.length > 0) {
      return res.status(409).json({ success: false, message: `Workspace slug "${slug}" is already taken.` });
    }

    const profile = await getPlatformProfile();
    const erpBase = (profile.erpPublicUrl || getSaasConfig().erpPublicUrl).replace(/\/+$/, '');
    const customDomain = b.customDomain ? String(b.customDomain).trim().toLowerCase() : null;
    const erpLoginUrl = customDomain ? `https://${customDomain}` : `${erpBase}/t/${slug}`;

    const orgId = generateId('org');
    await controlDb.query(
      `INSERT INTO \`saas_organizations\`
       (\`id\`, \`name\`, \`slug\`, \`custom_domain\`, \`logo_url\`, \`address\`, \`city\`, \`state\`, \`pincode\`, \`gstin\`,
        \`contact_name\`, \`contact_email\`, \`contact_phone\`, \`admin_name\`, \`admin_email\`, \`package_id\`, \`billing_cycle\`,
        \`status\`, \`provisioning_status\`, \`erp_login_url\`, \`settings_json\`, \`notes\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROVISIONING', 'PENDING', ?, ?, ?)`,
      [
        orgId,
        name,
        slug,
        customDomain,
        b.logoUrl || null,
        b.address || '',
        b.city || '',
        b.state || 'Chhattisgarh',
        b.pincode || '',
        String(b.gstin || '').toUpperCase(),
        b.contactName || adminName,
        contactEmail,
        b.contactPhone || '',
        adminName,
        adminEmail,
        packageId,
        billingCycle,
        erpLoginUrl,
        JSON.stringify(b.settingsJson || { allowSelfSignup: false, currency: 'INR' }),
        b.notes || ''
      ]
    );

    const subscription = await createOrganizationSubscription({
      orgId,
      packageId,
      billingCycle,
      startAsTrial,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      notes: 'Initial subscription created during organization onboarding'
    });

    let provisioningResult: any = null;
    let provisioningError: string | null = null;
    if (provisionNow) {
      try {
        provisioningResult = await provisionOrganizationDatabase({
          orgId,
          adminPassword,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          customDbHost: b.customDbHost,
          customDbPort: b.customDbPort ? Number(b.customDbPort) : undefined,
          customDbName: b.customDbName,
          customDbUser: b.customDbUser,
          customDbPassword: b.customDbPassword
        });
      } catch (pErr: any) {
        provisioningError = pErr?.message || 'Provisioning failed';
      }
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'ORGANIZATION_CREATED',
      targetType: 'ORGANIZATION',
      targetId: orgId,
      orgId,
      ipAddress: req.ip,
      summary: `Created organization "${name}" (${slug}) with package ${packageId}`
    });

    if (provisioningResult?.success) {
      await sendSaasEmail({
        to: adminEmail,
        subject: `Your SolarPulse ERP Workspace is Ready: ${name}`,
        html: `<h3>Welcome to SolarPulse ERP</h3>
               <p>Your dedicated organization workspace for <strong>${escapeHtml(name)}</strong> has been provisioned.</p>
               <ul>
                 <li><strong>Workspace URL:</strong> ${escapeHtml(erpLoginUrl)}</li>
                 <li><strong>Organization Code:</strong> ${escapeHtml(slug)}</li>
                 <li><strong>Admin Email:</strong> ${escapeHtml(adminEmail)}</li>
               </ul>`
      }).catch(() => {});
    }

    return res.status(201).json({
      success: true,
      orgId,
      subscription,
      provisioningResult,
      provisioningError
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create organization' });
  }
});

coreRouter.put('/organizations/:id', requireSaasPermission('organizations.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const id = req.params.id;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_organizations` WHERE `id` = ? LIMIT 1', [id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Organization not found.' });
    const cur = rows[0];
    const b = req.body || {};

    const customDomain = b.customDomain !== undefined ? (String(b.customDomain).trim().toLowerCase() || null) : cur.custom_domain;
    const profile = await getPlatformProfile();
    const erpBase = (profile.erpPublicUrl || getSaasConfig().erpPublicUrl).replace(/\/+$/, '');
    const erpLoginUrl = customDomain ? `https://${customDomain}` : `${erpBase}/t/${cur.slug}`;

    await controlDb.query(
      `UPDATE \`saas_organizations\`
       SET \`name\` = ?, \`custom_domain\` = ?, \`logo_url\` = ?, \`address\` = ?, \`city\` = ?, \`state\` = ?, \`pincode\` = ?,
           \`gstin\` = ?, \`contact_name\` = ?, \`contact_email\` = ?, \`contact_phone\` = ?, \`admin_name\` = ?, \`admin_email\` = ?,
           \`erp_login_url\` = ?, \`settings_json\` = ?, \`notes\` = ?
       WHERE \`id\` = ?`,
      [
        String(b.name ?? cur.name).trim(),
        customDomain,
        b.logoUrl !== undefined ? b.logoUrl : cur.logo_url,
        b.address !== undefined ? b.address : cur.address,
        b.city !== undefined ? b.city : cur.city,
        b.state !== undefined ? b.state : cur.state,
        b.pincode !== undefined ? b.pincode : cur.pincode,
        b.gstin !== undefined ? String(b.gstin).toUpperCase() : cur.gstin,
        b.contactName !== undefined ? b.contactName : cur.contact_name,
        b.contactEmail !== undefined ? String(b.contactEmail).toLowerCase() : cur.contact_email,
        b.contactPhone !== undefined ? b.contactPhone : cur.contact_phone,
        b.adminName !== undefined ? b.adminName : cur.admin_name,
        b.adminEmail !== undefined ? String(b.adminEmail).toLowerCase() : cur.admin_email,
        erpLoginUrl,
        b.settingsJson !== undefined ? (typeof b.settingsJson === 'string' ? b.settingsJson : JSON.stringify(b.settingsJson)) : cur.settings_json,
        b.notes !== undefined ? b.notes : cur.notes,
        id
      ]
    );

    // Sync organization profile fields into tenant DB if provisioned
    if (cur.provisioning_status === 'READY') {
      try {
        const { pool } = await tenantPoolManager.getTenantPool(id);
        const [setRows]: any = await pool.query("SELECT `setting_value` FROM `solar_system_settings` WHERE `setting_key` = 'global_settings' LIMIT 1");
        let curSettings: any = {};
        try {
          curSettings = setRows[0]?.setting_value ? JSON.parse(setRows[0].setting_value) : {};
        } catch {}
        const updatedSettings = {
          ...curSettings,
          companyName: String(b.name ?? cur.name).trim(),
          companyAddress: [b.address ?? cur.address, b.city ?? cur.city, b.state ?? cur.state, b.pincode ?? cur.pincode].filter(Boolean).join(', '),
          companyPhone: b.contactPhone ?? cur.contact_phone,
          companyEmail: b.contactEmail ?? cur.contact_email,
          companyGst: String(b.gstin ?? cur.gstin ?? '').toUpperCase(),
          logoUrl: b.logoUrl !== undefined ? b.logoUrl : (curSettings.logoUrl || '/logo-dark.png')
        };
        await pool.query(
          "INSERT INTO `solar_system_settings` (`setting_key`, `setting_value`) VALUES ('global_settings', ?) ON DUPLICATE KEY UPDATE `setting_value` = VALUES(`setting_value`)",
          [JSON.stringify(updatedSettings)]
        );
      } catch {}
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      action: 'ORGANIZATION_UPDATED',
      targetType: 'ORGANIZATION',
      targetId: id,
      orgId: id,
      ipAddress: req.ip,
      summary: `Updated profile & settings for ${b.name ?? cur.name}`
    });

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update organization' });
  }
});

coreRouter.post('/organizations/:id/provision', requireSaasPermission('organizations.provision'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const adminPassword = String(req.body?.adminPassword || '');
    if (adminPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Initial Organization Admin password (min 6 chars) is required.' });
    }
    const result = await provisionOrganizationDatabase({
      orgId: req.params.id,
      adminPassword,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      customDbHost: req.body?.customDbHost,
      customDbPort: req.body?.customDbPort ? Number(req.body.customDbPort) : undefined,
      customDbName: req.body?.customDbName,
      customDbUser: req.body?.customDbUser,
      customDbPassword: req.body?.customDbPassword
    });
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Database provisioning failed' });
  }
});

coreRouter.post('/organizations/:id/test-db', requireSaasPermission('organizations.view'), async (req: Request, res: Response) => {
  const result = await tenantPoolManager.testTenantConnection(req.params.id);
  return res.json(result);
});

coreRouter.patch('/organizations/:id/status', requireSaasPermission('organizations.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const id = req.params.id;
    const action = String(req.body?.action || '').toUpperCase();
    const allowed = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED', 'DELETED', 'RESTORE'];
    if (!allowed.includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid status transition action.' });
    }

    const nextStatus = action === 'RESTORE' ? 'ACTIVE' : action;
    await controlDb.query(
      'UPDATE `saas_organizations` SET `status` = ?, `deleted_at` = IF(? = "DELETED", NOW(), NULL) WHERE `id` = ?',
      [nextStatus, nextStatus, id]
    );

    if (nextStatus === 'SUSPENDED' || nextStatus === 'DEACTIVATED' || nextStatus === 'DELETED') {
      await tenantPoolManager.evictPool(id);
    }

    if (action === 'RESTORE') {
      await controlDb.query(
        "UPDATE `saas_subscriptions` SET `status` = 'ACTIVE' WHERE `org_id` = ? AND `status` IN ('SUSPENDED', 'CANCELLED') ORDER BY `created_at` DESC LIMIT 1",
        [id]
      );
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: `ORGANIZATION_${action}`,
      targetType: 'ORGANIZATION',
      targetId: id,
      orgId: id,
      ipAddress: req.ip,
      summary: `Changed organization ${id} status via action ${action}`
    });

    return res.json({ success: true, status: nextStatus });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Status update failed' });
  }
});

coreRouter.delete('/organizations/:id', requireSaasPermission('organizations.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const id = req.params.id;
    const purge = req.query.purge === 'true';

    const rows = await controlDb.query<any>('SELECT * FROM `saas_organizations` WHERE `id` = ? LIMIT 1', [id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Organization not found.' });
    const org = rows[0];

    await tenantPoolManager.evictPool(id);

    if (purge) {
      const dbCfg = await tenantPoolManager.getTenantDbConfig(id);
      if (dbCfg) {
        try {
          const cfg = getSaasConfig();
          const mysql = (await import('mysql2/promise')).default;
          const rootConn = await mysql.createConnection({
            host: dbCfg.db_host,
            port: dbCfg.db_port,
            user: cfg.tenantProvisionDefaults.adminUser,
            password: cfg.tenantProvisionDefaults.adminPass
          });
          await rootConn.query(`DROP DATABASE IF EXISTS \`${safeSqlIdent(dbCfg.db_name)}\``);
          await rootConn.end();
        } catch {}
      }
      await controlDb.query('DELETE FROM `saas_organizations` WHERE `id` = ?', [id]);
      await writeAuditLog({
        actorAdminId: actor.id,
        actorEmail: actor.email,
        action: 'ORGANIZATION_PURGED',
        targetType: 'ORGANIZATION',
        targetId: id,
        summary: `Permanently purged organization ${org.name} (${org.slug}) and tenant DB`
      });
      return res.json({ success: true, purged: true });
    }

    await controlDb.query("UPDATE `saas_organizations` SET `status` = 'DELETED', `deleted_at` = NOW() WHERE `id` = ?", [id]);
    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      action: 'ORGANIZATION_SOFT_DELETED',
      targetType: 'ORGANIZATION',
      targetId: id,
      orgId: id,
      summary: `Archived organization ${org.name} (${org.slug})`
    });
    return res.json({ success: true, archived: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Delete failed' });
  }
});

// ==================== SUBSCRIPTIONS ====================
coreRouter.get('/subscriptions', requireSaasPermission('subscriptions.view'), async (_req: Request, res: Response) => {
  try {
    const subs = await controlDb.query<any>(
      `SELECT s.*, o.name AS org_name, o.slug AS org_slug, o.status AS org_status,
              p.name AS package_name, p.code AS package_code, p.max_users
       FROM \`saas_subscriptions\` s
       INNER JOIN \`saas_organizations\` o ON o.id = s.org_id
       INNER JOIN \`saas_packages\` p ON p.id = s.package_id
       WHERE o.status != 'DELETED'
       ORDER BY s.created_at DESC`
    );
    return res.json({ success: true, subscriptions: subs });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to load subscriptions' });
  }
});

coreRouter.post('/subscriptions', requireSaasPermission('subscriptions.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const sub = await createOrganizationSubscription({
      orgId: String(req.body?.orgId || ''),
      packageId: String(req.body?.packageId || ''),
      billingCycle: (req.body?.billingCycle || 'MONTHLY') as BillingCycle,
      startAsTrial: Boolean(req.body?.startAsTrial),
      autoRenew: req.body?.autoRenew !== false,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      notes: req.body?.notes
    });
    return res.status(201).json({ success: true, subscription: sub });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Failed to assign subscription' });
  }
});

coreRouter.post('/subscriptions/:id/convert-trial', requireSaasPermission('subscriptions.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ? LIMIT 1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Subscription not found.' });
    const sub = rows[0];
    const updated = await activateOrRenewOnPaymentSuccess({
      orgId: sub.org_id,
      subscriptionId: sub.id,
      billingCycle: (req.body?.billingCycle || sub.billing_cycle) as BillingCycle,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      notes: 'Converted from trial to paid subscription'
    });
    return res.json({ success: true, subscription: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Trial conversion failed' });
  }
});

coreRouter.post('/subscriptions/:id/change-plan', requireSaasPermission('subscriptions.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const updated = await changeSubscriptionPackage({
      subscriptionId: req.params.id,
      targetPackageId: String(req.body?.targetPackageId || ''),
      targetCycle: req.body?.billingCycle,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      reason: req.body?.reason
    });
    return res.json({ success: true, subscription: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Plan change failed' });
  }
});

coreRouter.post('/subscriptions/:id/renew', requireSaasPermission('subscriptions.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ? LIMIT 1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Subscription not found.' });
    const sub = rows[0];
    const updated = await activateOrRenewOnPaymentSuccess({
      orgId: sub.org_id,
      subscriptionId: sub.id,
      billingCycle: (req.body?.billingCycle || sub.billing_cycle) as BillingCycle,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      notes: req.body?.notes || 'Manual renewal executed by Super Admin'
    });
    return res.json({ success: true, subscription: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Renewal failed' });
  }
});

coreRouter.post('/subscriptions/:id/cancel', requireSaasPermission('subscriptions.manage'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const rows = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ? LIMIT 1', [req.params.id]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Subscription not found.' });
  await controlDb.query(
    "UPDATE `saas_subscriptions` SET `status` = 'CANCELLED', `auto_renew` = 0, `cancelled_at` = NOW() WHERE `id` = ?",
    [req.params.id]
  );
  await writeAuditLog({
    actorAdminId: actor.id,
    actorEmail: actor.email,
    action: 'SUBSCRIPTION_CANCELLED',
    targetType: 'SUBSCRIPTION',
    targetId: req.params.id,
    orgId: rows[0].org_id,
    summary: `Cancelled subscription ${req.params.id}`
  });
  return res.json({ success: true });
});

coreRouter.post('/subscriptions/run-expiry-sweep', requireSaasPermission('subscriptions.manage'), async (_req: Request, res: Response) => {
  const result = await runSubscriptionLifecycleSweep();
  return res.json({ success: true, ...result });
});

// ==================== PAYMENTS, RAZORPAY & GST INVOICES ====================
coreRouter.get('/payments', requireSaasPermission('billing.view'), async (_req: Request, res: Response) => {
  const rows = await controlDb.query<any>(
    `SELECT pay.*, o.name AS org_name, o.slug AS org_slug
     FROM \`saas_payments\` pay
     INNER JOIN \`saas_organizations\` o ON o.id = pay.org_id
     ORDER BY pay.created_at DESC`
  );
  return res.json({ success: true, payments: rows });
});

coreRouter.post('/billing/manual', requireSaasPermission('billing.view'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const orgId = String(req.body?.orgId || '');
    const subscriptionId = req.body?.subscriptionId ? String(req.body.subscriptionId) : null;
    const paymentMethod = req.body?.paymentMethod || 'MANUAL_BANK';
    const amount = Number(req.body?.amount || 0);
    const gstPercent = Number(req.body?.gstPercent ?? 18);
    const manualReference = String(req.body?.manualReference || '').trim();
    const proofNotes = String(req.body?.proofNotes || '').trim();
    const approveNow = Boolean(req.body?.approveImmediately);

    if (!orgId || amount <= 0) {
      return res.status(400).json({ success: false, message: 'Organization and valid positive amount are required.' });
    }

    const canApprove = actor.permissions.includes('*') || actor.permissions.includes('billing.approve') || actor.permissions.includes('billing.*');
    const shouldApprove = approveNow && canApprove;

    const gstAmount = Math.round(((amount * gstPercent) / 100) * 100) / 100;
    const totalAmount = Math.round((amount + gstAmount) * 100) / 100;
    const payId = generateId('pay');
    const payNum = `PAY-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;

    await controlDb.query(
      `INSERT INTO \`saas_payments\`
       (\`id\`, \`payment_number\`, \`org_id\`, \`subscription_id\`, \`payment_method\`, \`status\`, \`amount\`, \`gst_amount\`, \`total_amount\`, \`manual_reference\`, \`proof_notes\`, \`approved_by_admin_id\`, \`approved_at\`, \`paid_at\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        payId, payNum, orgId, subscriptionId, paymentMethod,
        shouldApprove ? 'PAID' : 'AWAITING_APPROVAL',
        amount, gstAmount, totalAmount, manualReference, proofNotes,
        shouldApprove ? actor.id : null,
        shouldApprove ? new Date() : null,
        shouldApprove ? new Date() : null
      ]
    );

    let invoice = null;
    if (shouldApprove) {
      invoice = await generateGstInvoiceForPayment({
        orgId,
        subscriptionId,
        paymentId: payId,
        description: proofNotes || 'SolarPulse SaaS ERP Subscription Renewal',
        subtotal: amount,
        gstAmount,
        totalAmount,
        status: 'PAID'
      });
      if (req.body?.renewSubscription !== false) {
        await activateOrRenewOnPaymentSuccess({
          orgId,
          subscriptionId,
          billingCycle: req.body?.billingCycle,
          actorAdminId: actor.id,
          actorEmail: actor.email,
          notes: `Activated/renewed on approved manual payment ${payNum}`
        });
      }
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      action: shouldApprove ? 'MANUAL_PAYMENT_APPROVED' : 'MANUAL_PAYMENT_SUBMITTED',
      targetType: 'PAYMENT',
      targetId: payId,
      orgId,
      summary: `${shouldApprove ? 'Recorded & approved' : 'Submitted for approval'} manual payment ${payNum} (₹${totalAmount})`
    });

    return res.status(201).json({ success: true, paymentId: payId, paymentNumber: payNum, status: shouldApprove ? 'PAID' : 'AWAITING_APPROVAL', invoice });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to record manual payment' });
  }
});

coreRouter.post('/billing/payments/:id/approve', requireSaasPermission('billing.approve'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_payments` WHERE `id` = ? LIMIT 1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Payment record not found.' });
    const pay = rows[0];
    if (pay.status === 'PAID') return res.json({ success: true, alreadyPaid: true });

    await controlDb.query(
      "UPDATE `saas_payments` SET `status` = 'PAID', `approved_by_admin_id` = ?, `approved_at` = NOW(), `paid_at` = NOW() WHERE `id` = ?",
      [actor.id, pay.id]
    );

    const invoice = await generateGstInvoiceForPayment({
      orgId: pay.org_id,
      subscriptionId: pay.subscription_id,
      paymentId: pay.id,
      description: pay.proof_notes || 'SolarPulse SaaS Subscription',
      subtotal: Number(pay.amount),
      gstAmount: Number(pay.gst_amount),
      totalAmount: Number(pay.total_amount),
      status: 'PAID'
    });

    await activateOrRenewOnPaymentSuccess({
      orgId: pay.org_id,
      subscriptionId: pay.subscription_id,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      notes: `Approved payment ${pay.payment_number}`
    });

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      action: 'PAYMENT_APPROVED',
      targetType: 'PAYMENT',
      targetId: pay.id,
      orgId: pay.org_id,
      summary: `Approved payment ${pay.payment_number} & issued GST Invoice ${invoice.invoice_number}`
    });

    return res.json({ success: true, invoice });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Approval failed' });
  }
});

coreRouter.post('/billing/payments/:id/reject', requireSaasPermission('billing.approve'), async (req: Request, res: Response) => {
  const actor = (req as any).saasAdmin as SaasAdminPrincipal;
  const rows = await controlDb.query<any>('SELECT * FROM `saas_payments` WHERE `id` = ? LIMIT 1', [req.params.id]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Payment not found.' });
  await controlDb.query(
    "UPDATE `saas_payments` SET `status` = 'REJECTED', `approved_by_admin_id` = ?, `approved_at` = NOW() WHERE `id` = ?",
    [actor.id, req.params.id]
  );
  await writeAuditLog({
    actorAdminId: actor.id,
    actorEmail: actor.email,
    action: 'PAYMENT_REJECTED',
    targetType: 'PAYMENT',
    targetId: req.params.id,
    orgId: rows[0].org_id,
    summary: `Rejected payment ${rows[0].payment_number}: ${req.body?.reason || ''}`
  });
  return res.json({ success: true });
});

coreRouter.post('/billing/razorpay/create-order', requireSaasPermission('billing.view'), async (req: Request, res: Response) => {
  try {
    const orgId = String(req.body?.orgId || '');
    const subscriptionId = req.body?.subscriptionId ? String(req.body.subscriptionId) : null;
    const billingCycle = (req.body?.billingCycle || 'MONTHLY') as BillingCycle;

    if (!orgId) return res.status(400).json({ success: false, message: 'Organization ID required.' });

    let subtotal = Number(req.body?.amount || 0);
    let gstAmount = 0;
    let totalAmount = Number(req.body?.totalAmount || 0);

    if (subscriptionId && (!totalAmount || totalAmount <= 0)) {
      const subRows = await controlDb.query<any>(
        'SELECT s.*, p.* FROM `saas_subscriptions` s INNER JOIN `saas_packages` p ON p.id = s.package_id WHERE s.id = ? LIMIT 1',
        [subscriptionId]
      );
      if (subRows[0]) {
        const pricing = computePackagePricing(subRows[0], billingCycle, { isRenewal: true });
        subtotal = pricing.taxableSubtotal;
        gstAmount = pricing.gstAmount;
        totalAmount = pricing.totalAmount;
      }
    } else if (subtotal > 0 && !totalAmount) {
      gstAmount = Math.round(subtotal * 0.18 * 100) / 100;
      totalAmount = Math.round((subtotal + gstAmount) * 100) / 100;
    }

    if (totalAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Payable total must be greater than zero.' });
    }

    const payId = generateId('pay');
    const payNum = `RZP-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
    const order = await createRazorpayOrder({
      amountInr: totalAmount,
      receipt: payNum,
      notes: { orgId, subscriptionId: subscriptionId || '', payId }
    });

    await controlDb.query(
      `INSERT INTO \`saas_payments\`
       (\`id\`, \`payment_number\`, \`org_id\`, \`subscription_id\`, \`payment_method\`, \`status\`, \`amount\`, \`gst_amount\`, \`total_amount\`, \`razorpay_order_id\`, \`proof_notes\`)
       VALUES (?, ?, ?, ?, 'RAZORPAY', 'PENDING', ?, ?, ?, ?, ?)`,
      [payId, payNum, orgId, subscriptionId, subtotal || totalAmount, gstAmount, totalAmount, order.orderId, `Razorpay ${billingCycle} checkout`]
    );

    return res.json({ success: true, paymentId: payId, paymentNumber: payNum, ...order });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Failed to initiate Razorpay order' });
  }
});

coreRouter.post('/billing/razorpay/verify', requireSaasPermission('billing.view'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const { paymentId, razorpay_order_id, razorpay_payment_id, razorpay_signature, billingCycle } = req.body || {};

    const verified = await verifyRazorpayPaymentSignature({
      orderId: String(razorpay_order_id || ''),
      paymentId: String(razorpay_payment_id || ''),
      signature: String(razorpay_signature || '')
    });

    if (!verified) {
      return res.status(400).json({ success: false, message: 'Razorpay cryptographic signature verification failed.' });
    }

    const rows = await controlDb.query<any>(
      'SELECT * FROM `saas_payments` WHERE `id` = ? OR `razorpay_order_id` = ? LIMIT 1',
      [paymentId || '', razorpay_order_id]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Pending payment record not found.' });
    const pay = rows[0];

    await controlDb.query(
      "UPDATE `saas_payments` SET `status` = 'PAID', `razorpay_payment_id` = ?, `razorpay_signature` = ?, `paid_at` = NOW() WHERE `id` = ?",
      [razorpay_payment_id, razorpay_signature, pay.id]
    );

    const invoice = await generateGstInvoiceForPayment({
      orgId: pay.org_id,
      subscriptionId: pay.subscription_id,
      paymentId: pay.id,
      description: pay.proof_notes || 'Razorpay Subscription Payment',
      subtotal: Number(pay.amount),
      gstAmount: Number(pay.gst_amount),
      totalAmount: Number(pay.total_amount),
      status: 'PAID'
    });

    const subscription = await activateOrRenewOnPaymentSuccess({
      orgId: pay.org_id,
      subscriptionId: pay.subscription_id,
      billingCycle,
      actorAdminId: actor.id,
      actorEmail: actor.email,
      notes: `Verified Razorpay payment ${razorpay_payment_id}`
    });

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      action: 'RAZORPAY_PAYMENT_VERIFIED',
      targetType: 'PAYMENT',
      targetId: pay.id,
      orgId: pay.org_id,
      summary: `Verified Razorpay payment ${razorpay_payment_id} (₹${pay.total_amount})`
    });

    return res.json({ success: true, invoice, subscription });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Razorpay verification failed' });
  }
});

// Razorpay Webhook (HMAC-SHA256 verified, CSRF-exempt)
coreRouter.post('/webhooks/razorpay', async (req: Request, res: Response) => {
  try {
    const signature = String(req.headers['x-razorpay-signature'] || '');
    const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
    const valid = await verifyRazorpayWebhookSignature(rawBody, signature);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid webhook signature.' });
    }

    const event = req.body?.event;
    if (event === 'payment.captured' || event === 'order.paid') {
      const entity = req.body?.payload?.payment?.entity || req.body?.payload?.order?.entity;
      const orderId = entity?.order_id || entity?.id;
      const rzpPayId = req.body?.payload?.payment?.entity?.id || '';
      if (orderId) {
        const rows = await controlDb.query<any>(
          'SELECT * FROM `saas_payments` WHERE `razorpay_order_id` = ? LIMIT 1',
          [orderId]
        );
        const pay = rows[0];
        if (pay && pay.status !== 'PAID') {
          await controlDb.query(
            "UPDATE `saas_payments` SET `status` = 'PAID', `razorpay_payment_id` = ?, `paid_at` = NOW() WHERE `id` = ?",
            [rzpPayId, pay.id]
          );
          await generateGstInvoiceForPayment({
            orgId: pay.org_id,
            subscriptionId: pay.subscription_id,
            paymentId: pay.id,
            description: pay.proof_notes || 'Razorpay Webhook Capture',
            subtotal: Number(pay.amount),
            gstAmount: Number(pay.gst_amount),
            totalAmount: Number(pay.total_amount),
            status: 'PAID'
          });
          await activateOrRenewOnPaymentSuccess({
            orgId: pay.org_id,
            subscriptionId: pay.subscription_id,
            notes: `Auto-activated via Razorpay webhook (${rzpPayId})`
          });
        }
      }
    }
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Webhook error' });
  }
});

coreRouter.get('/invoices', requireSaasPermission('invoices.view'), async (_req: Request, res: Response) => {
  const invoices = await controlDb.query<any>(
    `SELECT i.*, o.slug AS org_slug
     FROM \`saas_invoices\` i
     LEFT JOIN \`saas_organizations\` o ON o.id = i.org_id
     ORDER BY i.issued_at DESC`
  );
  return res.json({ success: true, invoices });
});

coreRouter.get('/invoices/:id/print', requireSaasPermission('invoices.view'), async (req: Request, res: Response) => {
  const rows = await controlDb.query<any>('SELECT * FROM `saas_invoices` WHERE `id` = ? LIMIT 1', [req.params.id]);
  if (rows.length === 0) return res.status(404).send('Invoice not found');
  const inv = rows[0];
  const profile = await getPlatformProfile();
  let items: any[] = [];
  try {
    items = JSON.parse(inv.line_items_json || '[]');
  } catch {}

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Tax Invoice ${escapeHtml(inv.invoice_number)}</title>
  <style>
    body { font-family: Inter, -apple-system, sans-serif; color: #0f172a; max-width: 820px; margin: 32px auto; padding: 24px; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
    .title { font-size: 24px; font-weight: 700; margin: 0; }
    .muted { color: #64748b; font-size: 13px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 24px; }
    .box { border: 1px solid #e2e8f0; border-radius: 6px; padding: 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 10px 8px; text-align: left; font-size: 13px; }
    th { background: #f8fafc; font-weight: 600; text-transform: uppercase; font-size: 11px; color: #475569; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .totals { margin-left: auto; width: 320px; margin-top: 20px; }
    .totals td { border-bottom: 1px solid #f1f5f9; }
    .grand td { font-weight: 700; font-size: 15px; border-top: 2px solid #0f172a; }
    @media print { .no-print { display: none; } body { margin: 0; } }
  </style>
</head>
<body>
  <div class="no-print" style="text-align:right;margin-bottom:12px;">
    <button onclick="window.print()" style="padding:8px 16px;background:#0f172a;color:#fff;border:none;border-radius:6px;cursor:pointer;">Print / Save PDF</button>
  </div>
  <div class="hdr">
    <div>
      <h1 class="title">${escapeHtml(profile.legalCompanyName)}</h1>
      <div class="muted">${escapeHtml(profile.companyAddress)}</div>
      <div class="muted">GSTIN: <strong>${escapeHtml(profile.companyGstin)}</strong> | State: ${escapeHtml(profile.companyState)}</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:18px;font-weight:700;">GST TAX INVOICE</div>
      <div class="muted">Invoice #: <strong>${escapeHtml(inv.invoice_number)}</strong></div>
      <div class="muted">Issued: ${escapeHtml(String(inv.issued_at).slice(0, 10))} | Status: <strong>${escapeHtml(inv.status)}</strong></div>
    </div>
  </div>
  <div class="grid">
    <div class="box">
      <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;">Billed To</div>
      <div style="font-weight:700;margin-top:4px;">${escapeHtml(inv.billing_name)}</div>
      <div class="muted">${escapeHtml(inv.billing_address)}</div>
      <div class="muted">State: ${escapeHtml(inv.billing_state || 'N/A')} | GSTIN: ${escapeHtml(inv.billing_gstin || 'Unregistered')}</div>
    </div>
    <div class="box">
      <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;">Classification & Terms</div>
      <div class="muted" style="margin-top:4px;">SAC Code: <strong>${escapeHtml(inv.sac_code)}</strong> (SaaS ERP Cloud Hosting)</div>
      <div class="muted">Support: ${escapeHtml(profile.supportEmail)}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr><th>Description</th><th>SAC</th><th class="num">Qty</th><th class="num">Taxable Value</th><th class="num">Total</th></tr>
    </thead>
    <tbody>
      ${items.map(it => `<tr>
        <td>${escapeHtml(it.description)}</td>
        <td>${escapeHtml(it.sacCode || inv.sac_code)}</td>
        <td class="num">${Number(it.quantity || 1)}</td>
        <td class="num">₹${Number(it.taxableAmount || inv.subtotal).toFixed(2)}</td>
        <td class="num">₹${Number(it.total || inv.total_amount).toFixed(2)}</td>
      </tr>`).join('')}
    </tbody>
  </table>
  <table class="totals">
    <tr><td>Taxable Subtotal</td><td class="num">₹${Number(inv.subtotal).toFixed(2)}</td></tr>
    <tr><td>CGST</td><td class="num">₹${Number(inv.cgst_amount).toFixed(2)}</td></tr>
    <tr><td>SGST</td><td class="num">₹${Number(inv.sgst_amount).toFixed(2)}</td></tr>
    <tr><td>IGST</td><td class="num">₹${Number(inv.igst_amount).toFixed(2)}</td></tr>
    <tr class="grand"><td>Total Invoice Value</td><td class="num">₹${Number(inv.total_amount).toFixed(2)}</td></tr>
  </table>
</body>
</html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html);
});
