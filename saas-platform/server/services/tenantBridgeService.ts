import { controlDb } from '../db/controlPool';
import { tenantPoolManager } from '../db/tenantPoolManager';
import { decryptCredential } from '../utils/crypto';
import { runSubscriptionLifecycleSweep } from './subscriptionService';

export interface ResolvedTenantEntitlements {
  orgId: string;
  name: string;
  slug: string;
  customDomain: string | null;
  logoUrl: string | null;
  orgStatus: string;
  subscriptionId: string | null;
  subscriptionStatus: string;
  billingCycle: string;
  endsAt: string | null;
  graceEndsAt: string | null;
  daysRemaining: number;
  isAllowedAccess: boolean;
  accessDeniedReason?: string;
  packageId: string | null;
  packageCode: string;
  packageName: string;
  maxUsers: number;
  maxStorageMb: number;
  enabledModules: string[];
  enabledFeatures: string[];
  dbConfig: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    ssl: boolean;
  };
}

export async function resolveTenantByIdentifier(params: {
  slug?: string;
  host?: string;
}): Promise<ResolvedTenantEntitlements | null> {
  // Keep expiry & suspension states accurate on resolution
  await runSubscriptionLifecycleSweep().catch(() => {});

  const cleanSlug = String(params.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  const rawHost = String(params.host || '').trim().toLowerCase().split(':')[0];

  let orgRow: any = null;
  if (cleanSlug) {
    const rows = await controlDb.query<any>(
      "SELECT * FROM `saas_organizations` WHERE LOWER(`slug`) = ? AND `status` != 'DELETED' LIMIT 1",
      [cleanSlug]
    );
    orgRow = rows[0] || null;
  }

  if (!orgRow && rawHost && rawHost !== 'localhost' && rawHost !== '127.0.0.1') {
    // 1. Exact custom domain match
    const customRows = await controlDb.query<any>(
      "SELECT * FROM `saas_organizations` WHERE LOWER(`custom_domain`) = ? AND `status` != 'DELETED' LIMIT 1",
      [rawHost]
    );
    orgRow = customRows[0] || null;

    // 2. Subdomain prefix match (e.g., acme.erp.solarpulse.cloud -> acme)
    if (!orgRow) {
      const subSlug = rawHost.split('.')[0];
      if (subSlug && !['www', 'erp', 'app', 'admin', 'saas'].includes(subSlug)) {
        const subRows = await controlDb.query<any>(
          "SELECT * FROM `saas_organizations` WHERE LOWER(`slug`) = ? AND `status` != 'DELETED' LIMIT 1",
          [subSlug]
        );
        orgRow = subRows[0] || null;
      }
    }
  }

  if (!orgRow) return null;

  const dbCfg = await tenantPoolManager.getTenantDbConfig(orgRow.id);
  if (!dbCfg) return null;

  const subRows = await controlDb.query<any>(
    `SELECT s.*, p.code AS pkg_code, p.name AS pkg_name, p.max_users, p.max_storage_mb
     FROM \`saas_subscriptions\` s
     INNER JOIN \`saas_packages\` p ON p.id = s.package_id
     WHERE s.org_id = ?
     ORDER BY FIELD(s.status, 'ACTIVE', 'TRIAL', 'GRACE_PERIOD', 'PAST_DUE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'), s.created_at DESC
     LIMIT 1`,
    [orgRow.id]
  );

  let sub = subRows[0] || null;
  let pkgId = sub?.package_id || orgRow.package_id;
  let pkgCode = sub?.pkg_code || 'STARTER';
  let pkgName = sub?.pkg_name || 'Standard Plan';
  let maxUsers = Number(sub?.max_users || 10);
  let maxStorageMb = Number(sub?.max_storage_mb || 5120);

  if (!sub && orgRow.package_id) {
    const pRows = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ? LIMIT 1', [orgRow.package_id]);
    if (pRows[0]) {
      pkgId = pRows[0].id;
      pkgCode = pRows[0].code;
      pkgName = pRows[0].name;
      maxUsers = Number(pRows[0].max_users || 10);
      maxStorageMb = Number(pRows[0].max_storage_mb || 5120);
    }
  }

  const featureRows = pkgId
    ? await controlDb.query<any>(
        'SELECT `module_key`, `feature_key`, `is_enabled` FROM `saas_package_features` WHERE `package_id` = ? AND `is_enabled` = 1',
        [pkgId]
      )
    : [];

  const enabledModules = Array.from(new Set(featureRows.map(f => String(f.module_key))));
  const enabledFeatures = featureRows.map(f => String(f.feature_key));

  const subStatus = String(sub?.status || (orgRow.status === 'ACTIVE' || orgRow.status === 'TRIAL' ? orgRow.status : 'EXPIRED'));
  const blockedOrgStatuses = ['SUSPENDED', 'DEACTIVATED', 'DELETED', 'PROVISIONING'];
  const blockedSubStatuses = ['SUSPENDED', 'EXPIRED', 'CANCELLED'];

  let isAllowedAccess = true;
  let accessDeniedReason: string | undefined;

  if (blockedOrgStatuses.includes(orgRow.status)) {
    isAllowedAccess = false;
    accessDeniedReason =
      orgRow.status === 'PROVISIONING'
        ? 'Organization workspace provisioning is still in progress.'
        : `Organization account is ${orgRow.status.toLowerCase()}. Please contact your platform administrator.`;
  } else if (blockedSubStatuses.includes(subStatus)) {
    isAllowedAccess = false;
    accessDeniedReason = `Subscription is ${subStatus.toLowerCase().replace('_', ' ')}. Please renew your subscription to restore ERP access.`;
  }

  const endsAtDate = sub?.ends_at ? new Date(sub.ends_at) : null;
  const daysRemaining = endsAtDate
    ? Math.ceil((endsAtDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : 0;

  return {
    orgId: orgRow.id,
    name: orgRow.name,
    slug: orgRow.slug,
    customDomain: orgRow.custom_domain || null,
    logoUrl: orgRow.logo_url || null,
    orgStatus: orgRow.status,
    subscriptionId: sub?.id || null,
    subscriptionStatus: subStatus,
    billingCycle: sub?.billing_cycle || orgRow.billing_cycle || 'MONTHLY',
    endsAt: sub?.ends_at ? new Date(sub.ends_at).toISOString() : null,
    graceEndsAt: sub?.grace_ends_at ? new Date(sub.grace_ends_at).toISOString() : null,
    daysRemaining,
    isAllowedAccess,
    accessDeniedReason,
    packageId: pkgId || null,
    packageCode: pkgCode,
    packageName: pkgName,
    maxUsers,
    maxStorageMb,
    enabledModules,
    enabledFeatures,
    dbConfig: {
      host: dbCfg.db_host,
      port: Number(dbCfg.db_port),
      database: dbCfg.db_name,
      user: dbCfg.db_user,
      password: decryptCredential(dbCfg.encrypted_db_password, dbCfg.password_iv, dbCfg.password_auth_tag),
      ssl: Boolean(dbCfg.ssl_enabled)
    }
  };
}
