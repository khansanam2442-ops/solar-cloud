import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';
import mysql from 'mysql2/promise';
import { Request, Response, NextFunction } from 'express';

export interface TenantEntitlements {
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

export interface SanitizedTenantSummary {
  orgId: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  orgStatus: string;
  subscriptionStatus: string;
  billingCycle: string;
  endsAt: string | null;
  daysRemaining: number;
  isAllowedAccess: boolean;
  accessDeniedReason?: string;
  packageCode: string;
  packageName: string;
  maxUsers: number;
  maxStorageMb: number;
  enabledModules: string[];
  enabledFeatures: string[];
}

export interface ActiveTenantStore {
  tenant: TenantEntitlements;
  pool: mysql.Pool;
}

export const TENANT_COOKIE_NAME = 'rejoy_tenant_slug';
export const tenantContextStorage = new AsyncLocalStorage<ActiveTenantStore>();

const resolvedCache = new Map<string, { data: TenantEntitlements; expiresAt: number }>();
const tenantPoolCache = new Map<string, { pool: mysql.Pool; fingerprint: string }>();
let controlPool: mysql.Pool | null = null;

export function isMultiTenantEnabled(): boolean {
  return Boolean(
    (process.env.SAAS_BRIDGE_URL && process.env.SAAS_BRIDGE_URL.trim()) ||
    (process.env.SAAS_CONTROL_DB_NAME && process.env.SAAS_CONTROL_DB_NAME.trim())
  );
}

function getBridgeSecret(): string {
  return (
    process.env.SAAS_BRIDGE_SECRET ||
    process.env.SAAS_ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    'rejoy-saas-control-dev-kms-2026'
  ).trim();
}

function getCookieSecret(): string {
  return (process.env.SESSION_SECRET || getBridgeSecret()).trim();
}

export function sanitizeTenantForClient(t: TenantEntitlements | null): SanitizedTenantSummary | null {
  if (!t) return null;
  return {
    orgId: t.orgId,
    name: t.name,
    slug: t.slug,
    logoUrl: t.logoUrl,
    orgStatus: t.orgStatus,
    subscriptionStatus: t.subscriptionStatus,
    billingCycle: t.billingCycle,
    endsAt: t.endsAt,
    daysRemaining: t.daysRemaining,
    isAllowedAccess: t.isAllowedAccess,
    accessDeniedReason: t.accessDeniedReason,
    packageCode: t.packageCode,
    packageName: t.packageName,
    maxUsers: t.maxUsers,
    maxStorageMb: t.maxStorageMb,
    enabledModules: t.enabledModules,
    enabledFeatures: t.enabledFeatures
  };
}

export function getActiveTenantPool(): mysql.Pool | null {
  return tenantContextStorage.getStore()?.pool || null;
}

export function getActiveTenantEntitlements(): TenantEntitlements | null {
  return tenantContextStorage.getStore()?.tenant || null;
}

function isHttpsReq(req: Request): boolean {
  if (req.secure || req.protocol === 'https') return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (proto.includes('https')) return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  return origin.startsWith('https://');
}

export function signTenantSlugCookie(slug: string): string {
  const clean = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  const sig = crypto.createHmac('sha256', getCookieSecret()).update(`tenant:${clean}`).digest('hex');
  return `${clean}.${sig}`;
}

export function verifyTenantSlugCookie(rawCookie?: string | null): string | null {
  if (!rawCookie) return null;
  const parts = String(rawCookie).trim().split('.');
  if (parts.length !== 2) return null;
  const [slug, sig] = parts;
  if (!slug || !sig) return null;
  const expected = crypto.createHmac('sha256', getCookieSecret()).update(`tenant:${slug}`).digest('hex');
  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) return null;
  return crypto.timingSafeEqual(bufA, bufB) ? slug : null;
}

export function setTenantSlugCookie(res: Response, req: Request, slug: string): void {
  const signed = signTenantSlugCookie(slug);
  const https = isHttpsReq(req);
  res.cookie(TENANT_COOKIE_NAME, signed, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    ...(https ? { partitioned: true } : {})
  } as any);
}

export function clearTenantSlugCookie(res: Response, req: Request): void {
  const https = isHttpsReq(req);
  res.clearCookie(TENANT_COOKIE_NAME, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    path: '/',
    ...(https ? { partitioned: true } : {})
  } as any);
}

export function extractSignedTenantSlugFromReq(req: Request): string | null {
  const cookieVal = req.cookies?.[TENANT_COOKIE_NAME];
  if (cookieVal) return verifyTenantSlugCookie(cookieVal);
  if (req.headers.cookie) {
    const m = req.headers.cookie.match(/(?:^|;\s*)rejoy_tenant_slug=([^;]+)/);
    if (m?.[1]) return verifyTenantSlugCookie(decodeURIComponent(m[1]));
  }
  return null;
}

function extractSubdomainSlug(hostHeader?: string): string | null {
  const rawHost = String(hostHeader || '').trim().toLowerCase().split(':')[0];
  if (!rawHost || rawHost === 'localhost' || rawHost === '127.0.0.1') return null;
  const baseDomain = (process.env.ERP_BASE_DOMAIN || '').trim().toLowerCase();
  if (baseDomain && rawHost.endsWith(`.${baseDomain}`)) {
    const sub = rawHost.slice(0, -(baseDomain.length + 1)).split('.')[0];
    if (sub && !['www', 'app', 'erp', 'api', 'admin'].includes(sub)) {
      return sub.replace(/[^a-z0-9-]/g, '');
    }
  }
  const parts = rawHost.split('.');
  if (parts.length >= 3 && !['www', 'app', 'erp', 'api', 'admin'].includes(parts[0])) {
    return parts[0].replace(/[^a-z0-9-]/g, '');
  }
  return null;
}

function decryptTenantSecret(ciphertext: string, ivHex: string, authTagHex: string): string {
  const encKey = (process.env.SAAS_ENCRYPTION_KEY || getBridgeSecret()).trim();
  const key = crypto.createHash('sha256').update(encKey, 'utf8').digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

async function resolveViaDirectControlDb(params: { slug?: string; host?: string }): Promise<TenantEntitlements | null> {
  const dbName = (process.env.SAAS_CONTROL_DB_NAME || '').trim();
  if (!dbName) return null;

  if (!controlPool) {
    controlPool = mysql.createPool({
      host: (process.env.SAAS_CONTROL_DB_HOST || process.env.DB_HOST || '127.0.0.1').trim(),
      port: Number(process.env.SAAS_CONTROL_DB_PORT || process.env.DB_PORT || 3306),
      user: (process.env.SAAS_CONTROL_DB_USER || process.env.DB_USER || '').trim(),
      password: process.env.SAAS_CONTROL_DB_PASS ?? process.env.DB_PASS ?? process.env.DB_PASSWORD ?? '',
      database: dbName,
      charset: 'utf8mb4_unicode_ci',
      waitForConnections: true,
      connectionLimit: 5,
      connectTimeout: 5000
    });
  }

  const cleanSlug = String(params.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cleanHost = String(params.host || '').trim().toLowerCase().split(':')[0];

  let orgRow: any = null;
  if (cleanSlug) {
    const [rows]: any = await controlPool.query(
      "SELECT * FROM `saas_organizations` WHERE LOWER(`slug`) = ? AND `status` != 'DELETED' LIMIT 1",
      [cleanSlug]
    );
    orgRow = rows?.[0] || null;
  }
  if (!orgRow && cleanHost && cleanHost !== 'localhost' && cleanHost !== '127.0.0.1') {
    const [cRows]: any = await controlPool.query(
      "SELECT * FROM `saas_organizations` WHERE LOWER(`custom_domain`) = ? AND `status` != 'DELETED' LIMIT 1",
      [cleanHost]
    );
    orgRow = cRows?.[0] || null;
    if (!orgRow) {
      const subSlug = extractSubdomainSlug(cleanHost);
      if (subSlug) {
        const [sRows]: any = await controlPool.query(
          "SELECT * FROM `saas_organizations` WHERE LOWER(`slug`) = ? AND `status` != 'DELETED' LIMIT 1",
          [subSlug]
        );
        orgRow = sRows?.[0] || null;
      }
    }
  }
  if (!orgRow) return null;

  const [dbRows]: any = await controlPool.query(
    'SELECT * FROM `saas_tenant_db_configs` WHERE `org_id` = ? LIMIT 1',
    [orgRow.id]
  );
  const dbCfg = dbRows?.[0];
  if (!dbCfg) return null;

  const [subRows]: any = await controlPool.query(
    `SELECT s.*, p.code AS pkg_code, p.name AS pkg_name, p.max_users, p.max_storage_mb
     FROM \`saas_subscriptions\` s
     INNER JOIN \`saas_packages\` p ON p.id = s.package_id
     WHERE s.org_id = ?
     ORDER BY FIELD(s.status, 'ACTIVE', 'TRIAL', 'GRACE_PERIOD', 'PAST_DUE', 'SUSPENDED', 'EXPIRED', 'CANCELLED'), s.created_at DESC
     LIMIT 1`,
    [orgRow.id]
  );
  const sub = subRows?.[0] || null;
  const pkgId = sub?.package_id || orgRow.package_id;

  const [featRows]: any = pkgId
    ? await controlPool.query(
        'SELECT `module_key`, `feature_key` FROM `saas_package_features` WHERE `package_id` = ? AND `is_enabled` = 1',
        [pkgId]
      )
    : [[]];

  const enabledModules: string[] = Array.from(new Set<string>((featRows || []).map((f: any) => String(f.module_key))));
  const enabledFeatures: string[] = (featRows || []).map((f: any) => String(f.feature_key));

  const subStatus = String(sub?.status || (orgRow.status === 'ACTIVE' || orgRow.status === 'TRIAL' ? orgRow.status : 'EXPIRED'));
  const now = new Date();
  const graceEnds = sub?.grace_ends_at ? new Date(sub.grace_ends_at) : (sub?.ends_at ? new Date(sub.ends_at) : null);
  const isExpiredByClock = Boolean(graceEnds && now > graceEnds && !['SUSPENDED', 'EXPIRED', 'CANCELLED'].includes(subStatus));

  const effectiveSubStatus = isExpiredByClock ? 'SUSPENDED' : subStatus;
  const isAllowedAccess =
    !['SUSPENDED', 'DEACTIVATED', 'DELETED', 'PROVISIONING'].includes(orgRow.status) &&
    !['SUSPENDED', 'EXPIRED', 'CANCELLED'].includes(effectiveSubStatus);

  const endsAtDate = sub?.ends_at ? new Date(sub.ends_at) : null;
  const daysRemaining = endsAtDate ? Math.ceil((endsAtDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : 0;

  return {
    orgId: orgRow.id,
    name: orgRow.name,
    slug: orgRow.slug,
    customDomain: orgRow.custom_domain || null,
    logoUrl: orgRow.logo_url || null,
    orgStatus: orgRow.status,
    subscriptionId: sub?.id || null,
    subscriptionStatus: effectiveSubStatus,
    billingCycle: sub?.billing_cycle || orgRow.billing_cycle || 'MONTHLY',
    endsAt: sub?.ends_at ? new Date(sub.ends_at).toISOString() : null,
    graceEndsAt: sub?.grace_ends_at ? new Date(sub.grace_ends_at).toISOString() : null,
    daysRemaining,
    isAllowedAccess,
    accessDeniedReason: !isAllowedAccess
      ? `Workspace access suspended (${effectiveSubStatus}). Please renew your subscription.`
      : undefined,
    packageId: pkgId || null,
    packageCode: sub?.pkg_code || 'STARTER',
    packageName: sub?.pkg_name || 'Standard Plan',
    maxUsers: Number(sub?.max_users || 10),
    maxStorageMb: Number(sub?.max_storage_mb || 5120),
    enabledModules,
    enabledFeatures,
    dbConfig: {
      host: dbCfg.db_host,
      port: Number(dbCfg.db_port),
      database: dbCfg.db_name,
      user: dbCfg.db_user,
      password: decryptTenantSecret(dbCfg.encrypted_db_password, dbCfg.password_iv, dbCfg.password_auth_tag),
      ssl: Boolean(dbCfg.ssl_enabled)
    }
  };
}

export async function resolveTenantFromSaaS(
  params: { slug?: string; host?: string },
  bypassCache = false
): Promise<TenantEntitlements | null> {
  const cacheKey = `${(params.slug || '').toLowerCase()}|${(params.host || '').toLowerCase()}`;
  if (!bypassCache) {
    const hit = resolvedCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) {
      return hit.data;
    }
  }

  let resolved: TenantEntitlements | null = null;
  const bridgeUrl = (process.env.SAAS_BRIDGE_URL || '').trim().replace(/\/+$/, '');

  if (bridgeUrl) {
    const bodyStr = JSON.stringify({ slug: params.slug || '', host: params.host || '' });
    const ts = String(Date.now());
    const sig = crypto.createHmac('sha256', getBridgeSecret()).update(`${ts}.${bodyStr}`).digest('hex');

    const res = await fetch(`${bridgeUrl}/api/internal/tenant/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-saas-bridge-timestamp': ts,
        'x-saas-bridge-signature': sig
      },
      body: bodyStr
    });
    if (res.ok) {
      const json: any = await res.json();
      if (json?.success && json?.tenant) {
        resolved = json.tenant as TenantEntitlements;
      }
    } else if (res.status !== 404) {
      throw new Error(`SaaS Bridge returned HTTP ${res.status}`);
    }
  } else {
    resolved = await resolveViaDirectControlDb(params);
  }

  if (resolved) {
    resolvedCache.set(cacheKey, { data: resolved, expiresAt: Date.now() + 15_000 });
  }
  return resolved;
}

export function getOrCreatePoolForTenant(tenant: TenantEntitlements): mysql.Pool {
  const cfg = tenant.dbConfig;
  const fingerprint = `${cfg.host}:${cfg.port}:${cfg.database}:${cfg.user}:${cfg.ssl}`;
  const cached = tenantPoolCache.get(tenant.orgId);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.pool;
  }
  if (cached) {
    cached.pool.end().catch(() => {});
  }
  const pool = mysql.createPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    charset: 'utf8mb4_unicode_ci',
    waitForConnections: true,
    connectionLimit: 12,
    queueLimit: 0,
    multipleStatements: true,
    connectTimeout: 6000,
    ...(cfg.ssl ? { ssl: { rejectUnauthorized: false } } : {})
  });
  tenantPoolCache.set(tenant.orgId, { pool, fingerprint });
  return pool;
}

export function evictTenantPool(orgId: string): void {
  const cached = tenantPoolCache.get(orgId);
  if (cached) {
    tenantPoolCache.delete(orgId);
    cached.pool.end().catch(() => {});
  }
}

export async function runWithTenantContextMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!isMultiTenantEnabled()) {
    return next();
  }

  // Health & explicit tenant context endpoint can run without throwing if no tenant yet
  try {
    const cookieSlug = extractSignedTenantSlugFromReq(req);
    const hostHeader = String(req.headers.host || '');
    const hostSubSlug = extractSubdomainSlug(hostHeader);

    // Prevent cross-tenant cookie reuse against a different organization's subdomain
    if (cookieSlug && hostSubSlug && cookieSlug !== hostSubSlug) {
      return res.status(403).json({
        success: false,
        code: 'CROSS_TENANT_FORBIDDEN',
        message: 'Cross-organization session mismatch detected. Please re-authenticate on this workspace domain.'
      });
    }

    const cleanReqPath = req.path.replace(/^\/api(?=\/|$)/i, '') || '/';
    const explicitLoginSlug =
      (cleanReqPath === '/auth/login' || cleanReqPath === '/auth/register' || cleanReqPath === '/tenant/context') &&
      (req.body?.orgSlug || req.query?.slug)
        ? String(req.body?.orgSlug || req.query?.slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
        : '';

    const effectiveSlug = explicitLoginSlug || hostSubSlug || cookieSlug || '';
    if (!effectiveSlug && !hostHeader) {
      return next();
    }

    const tenant = await resolveTenantFromSaaS({ slug: effectiveSlug, host: hostHeader });
    if (!tenant) {
      return next();
    }

    if (!tenant.isAllowedAccess) {
      evictTenantPool(tenant.orgId);
      // Still attach tenant info inside AsyncLocalStorage WITHOUT pool? No — pass store with pool? Better attach (req as any).resolvedTenant for error messaging and stop access in middleware!
      (req as any).resolvedTenant = tenant;
      return next();
    }

    const pool = getOrCreatePoolForTenant(tenant);
    (req as any).resolvedTenant = tenant;

    return tenantContextStorage.run({ tenant, pool }, () => next());
  } catch (err: any) {
    console.error('[Tenant Context Middleware Error]:', err?.message || err);
    return res.status(503).json({
      success: false,
      code: 'SAAS_RESOLUTION_UNAVAILABLE',
      message: 'Unable to verify organization workspace with SaaS Control Plane.'
    });
  }
}
