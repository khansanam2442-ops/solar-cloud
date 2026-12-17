import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { Request } from 'express';
import { dbManager, DbConnectionError } from '../mysqlDatabase';
import { authService } from './authService';
import { accountingService } from './accountingService';
import {
  isTokenRevoked,
  revokeToken
} from './tokenService';
import {
  DEFAULT_TENANT_ID,
  DEFAULT_TENANT_SUBDOMAIN,
  PortalMode,
  runWithTenantContext
} from '../utils/tenantRequestContext';
import { wrapPoolWithTenantIsolation } from '../utils/tenantSqlProxy';
import { ALL_SOLAR_ERP_TABLES, ensureMultiTenantSchema } from '../migrations/multiTenantMigration';
import { DEFAULT_SYSTEM_ACL_CONFIG } from '../../src/services/aclDefaults';

export const ALL_ERP_MODULES = [
  'dashboard',
  'crm',
  'projects',
  'survey',
  'live_tracking',
  'inventory',
  'finance',
  'hrms',
  'service',
  'reports',
  'users',
  'settings',
  'customer_portal'
] as const;

export type ErpModuleKey = (typeof ALL_ERP_MODULES)[number];

export type BillingCycle = 'TRIAL' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'ANNUAL' | 'CUSTOM';

export interface SaasOwnerRecord {
  id: string;
  name: string;
  email: string;
  role: string;
  phone: string;
  status: string;
  lastLoginAt?: string | null;
  createdAt: string;
}

export interface SubscriptionPlanRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  billingCycle: BillingCycle;
  durationDays: number;
  price: number;
  currency: string;
  maxUsers: number;
  maxStorageMb: number;
  gracePeriodDays: number;
  enabledModules: string[];
  features: string[];
  isActive: boolean;
  isCustom: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantRecord {
  id: string;
  tenantCode: string;
  companyName: string;
  subdomain: string;
  customDomain?: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  address: string;
  city: string;
  state: string;
  gstNumber: string;
  logoUrl: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  suspensionReason?: string | null;
  currentPlanId: string;
  subscriptionStatus: 'TRIAL' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'SUSPENDED';
  subscriptionStartDate: string;
  subscriptionEndDate: string;
  gracePeriodDays: number;
  userLimitOverride?: number | null;
  storageLimitMbOverride?: number | null;
  enabledModulesOverride?: string[] | null;
  storageUsedBytes: number;
  lastActivityAt?: string | null;
  expiryNotifiedAt?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EffectiveSubscriptionInfo {
  planId: string;
  planName: string;
  planCode: string;
  billingCycle: BillingCycle;
  tenantStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  subscriptionStatus: string;
  effectiveStatus: 'TRIAL' | 'ACTIVE' | 'GRACE_PERIOD' | 'EXPIRED' | 'SUSPENDED' | 'CANCELLED' | 'DEACTIVATED';
  accessAllowed: boolean;
  inGracePeriod: boolean;
  gracePeriodDays: number;
  graceDaysRemaining: number;
  daysUntilExpiry: number;
  startDate: string;
  endDate: string;
  blockCode?: string;
  blockMessage?: string;
  limits: {
    maxUsers: number;
    maxStorageMb: number;
    enabledModules: string[];
  };
}

export interface PortalResolution {
  portalMode: PortalMode;
  found: boolean;
  mainDomain: string;
  requestedSubdomain?: string;
  subdomain?: string;
  tenantId?: string;
  tenant?: TenantRecord | null;
  subscription?: EffectiveSubscriptionInfo | null;
  branding?: {
    companyName: string;
    logoUrl: string;
    companyEmail?: string;
    companyPhone?: string;
  };
}

const RESERVED_SUBDOMAINS = new Set([
  'www',
  'app',
  'admin',
  'saas',
  'api',
  'portal',
  'mail',
  'smtp',
  'cdn',
  'static',
  'assets',
  'owner',
  'root',
  'superadmin'
]);

const SUBDOMAIN_REGEX = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

const nowIso = () => new Date().toISOString();
const addDaysIso = (baseDate: Date, days: number) =>
  new Date(baseDate.getTime() + Math.max(0, days) * 86400 * 1000).toISOString();

function safeJsonArray(raw: any, fallback: string[] = []): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {}
  }
  return fallback;
}

function toMysqlDatetime(isoOrDate?: string | Date | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 19).replace('T', ' ');
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

const DEFAULT_PLAN_LIMITS = {
  id: 'plan-monthly',
  code: 'MONTHLY_PRO',
  name: 'Standard Plan',
  billingCycle: 'MONTHLY' as BillingCycle,
  maxUsers: 15,
  maxStorageMb: 2048,
  gracePeriodDays: 7,
  enabledModules: [...ALL_ERP_MODULES]
};

class SaasService {
  private static instance: SaasService;

  public static getInstance(): SaasService {
    if (!SaasService.instance) {
      SaasService.instance = new SaasService();
    }
    return SaasService.instance;
  }

  public getMainDomain(): string {
    return String(process.env.MAIN_DOMAIN || 'solarurja.com').trim().toLowerCase().replace(/:\d+$/, '');
  }

  private async requireRawPool(): Promise<mysql.Pool> {
    await dbManager.ensureConnected();
    const pool = dbManager.getRawPool();
    if (!pool) {
      throw new DbConnectionError(
        'MySQL database is unavailable. SaaS platform operations require an active MySQL connection.'
      );
    }
    return pool;
  }

  private mapPlanRow(row: any): SubscriptionPlanRecord {
    return {
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      description: String(row.description || ''),
      billingCycle: (String(row.billing_cycle || 'MONTHLY').toUpperCase() as BillingCycle),
      durationDays: Number(row.duration_days || 30),
      price: Number(row.price || 0),
      currency: String(row.currency || 'INR'),
      maxUsers: Number(row.max_users || 15),
      maxStorageMb: Number(row.max_storage_mb || 2048),
      gracePeriodDays: Number(row.grace_period_days ?? 7),
      enabledModules: safeJsonArray(row.enabled_modules_json, [...ALL_ERP_MODULES]),
      features: safeJsonArray(row.features_json, []),
      isActive: row.is_active === 1 || row.is_active === true,
      isCustom: row.is_custom === 1 || row.is_custom === true,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : nowIso(),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : nowIso()
    };
  }

  private mapTenantRow(row: any): TenantRecord {
    return {
      id: String(row.id),
      tenantCode: String(row.tenant_code),
      companyName: String(row.company_name),
      subdomain: String(row.subdomain).toLowerCase(),
      customDomain: row.custom_domain || null,
      ownerName: String(row.owner_name || ''),
      ownerEmail: String(row.owner_email || '').toLowerCase(),
      ownerPhone: String(row.owner_phone || ''),
      address: String(row.address || ''),
      city: String(row.city || ''),
      state: String(row.state || ''),
      gstNumber: String(row.gst_number || ''),
      logoUrl: String(row.logo_url || '/logo-dark.png'),
      status: (String(row.status || 'ACTIVE').toUpperCase() as 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'),
      suspensionReason: row.suspension_reason || null,
      currentPlanId: String(row.current_plan_id || 'plan-trial'),
      subscriptionStatus: (String(row.subscription_status || 'ACTIVE').toUpperCase() as any),
      subscriptionStartDate: row.subscription_start_date ? new Date(row.subscription_start_date).toISOString() : nowIso(),
      subscriptionEndDate: row.subscription_end_date ? new Date(row.subscription_end_date).toISOString() : addDaysIso(new Date(), 14),
      gracePeriodDays: Number(row.grace_period_days ?? 7),
      userLimitOverride: row.user_limit_override !== null && row.user_limit_override !== undefined ? Number(row.user_limit_override) : null,
      storageLimitMbOverride: row.storage_limit_mb_override !== null && row.storage_limit_mb_override !== undefined ? Number(row.storage_limit_mb_override) : null,
      enabledModulesOverride: row.enabled_modules_override_json ? safeJsonArray(row.enabled_modules_override_json) : null,
      storageUsedBytes: Number(row.storage_used_bytes || 0),
      lastActivityAt: row.last_activity_at ? new Date(row.last_activity_at).toISOString() : null,
      expiryNotifiedAt: row.expiry_notified_at ? new Date(row.expiry_notified_at).toISOString() : null,
      notes: row.notes || null,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : nowIso(),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : nowIso()
    };
  }

  public evaluateSubscription(tenant: TenantRecord, plan?: SubscriptionPlanRecord | null): EffectiveSubscriptionInfo {
    const resolvedPlan = plan || DEFAULT_PLAN_LIMITS;
    const maxUsers = tenant.userLimitOverride !== null && tenant.userLimitOverride !== undefined
      ? Math.max(1, Number(tenant.userLimitOverride))
      : Math.max(1, Number(resolvedPlan?.maxUsers || 15));
    const maxStorageMb = tenant.storageLimitMbOverride !== null && tenant.storageLimitMbOverride !== undefined
      ? Math.max(50, Number(tenant.storageLimitMbOverride))
      : Math.max(50, Number(resolvedPlan?.maxStorageMb || 2048));
    const enabledModules = Array.isArray(tenant.enabledModulesOverride) && tenant.enabledModulesOverride.length > 0
      ? tenant.enabledModulesOverride
      : (resolvedPlan?.enabledModules || [...ALL_ERP_MODULES]);

    const gracePeriodDays = Math.max(0, Number(tenant.gracePeriodDays ?? resolvedPlan?.gracePeriodDays ?? 7));
    const nowMs = Date.now();
    const endMs = new Date(tenant.subscriptionEndDate).getTime() || nowMs;
    const graceEndMs = endMs + gracePeriodDays * 86400 * 1000;
    const daysUntilExpiry = Math.ceil((endMs - nowMs) / 86400000);
    const graceDaysRemaining = nowMs > endMs && nowMs <= graceEndMs
      ? Math.max(1, Math.ceil((graceEndMs - nowMs) / 86400000))
      : 0;

    let effectiveStatus: EffectiveSubscriptionInfo['effectiveStatus'] = 'ACTIVE';
    let accessAllowed = true;
    let inGracePeriod = false;
    let blockCode: string | undefined;
    let blockMessage: string | undefined;

    if (tenant.status === 'DEACTIVATED') {
      effectiveStatus = 'DEACTIVATED';
      accessAllowed = false;
      blockCode = 'TENANT_DEACTIVATED';
      blockMessage = 'This tenant organization has been deactivated. Contact Solar Urja SaaS Support to restore access.';
    } else if (tenant.status === 'SUSPENDED' || tenant.subscriptionStatus === 'SUSPENDED') {
      effectiveStatus = 'SUSPENDED';
      accessAllowed = false;
      blockCode = 'SUBSCRIPTION_SUSPENDED';
      blockMessage = tenant.suspensionReason
        ? `Workspace suspended: ${tenant.suspensionReason}`
        : 'This tenant workspace is currently suspended. All ERP data is safely preserved. Contact Solar Urja billing to reactivate.';
    } else if (tenant.subscriptionStatus === 'CANCELLED') {
      effectiveStatus = 'CANCELLED';
      accessAllowed = false;
      blockCode = 'SUBSCRIPTION_CANCELLED';
      blockMessage = 'This organization subscription has been cancelled. All ERP records remain preserved; contact billing to renew.';
    } else if (nowMs <= endMs) {
      effectiveStatus = tenant.subscriptionStatus === 'TRIAL' ? 'TRIAL' : 'ACTIVE';
      accessAllowed = true;
    } else if (gracePeriodDays > 0 && nowMs <= graceEndMs) {
      effectiveStatus = 'GRACE_PERIOD';
      accessAllowed = true;
      inGracePeriod = true;
    } else {
      effectiveStatus = 'EXPIRED';
      accessAllowed = false;
      blockCode = 'SUBSCRIPTION_EXPIRED';
      blockMessage = `Your ${resolvedPlan?.name || 'SaaS'} subscription expired on ${new Date(endMs).toISOString().slice(0, 10)} and the ${gracePeriodDays}-day grace period has ended. Please renew via Solar Urja SaaS Admin.`;
    }

    return {
      planId: resolvedPlan?.id || tenant.currentPlanId,
      planName: resolvedPlan?.name || 'Standard Plan',
      planCode: resolvedPlan?.code || 'STANDARD',
      billingCycle: resolvedPlan?.billingCycle || 'MONTHLY',
      tenantStatus: tenant.status,
      subscriptionStatus: tenant.subscriptionStatus,
      effectiveStatus,
      accessAllowed,
      inGracePeriod,
      gracePeriodDays,
      graceDaysRemaining,
      daysUntilExpiry,
      startDate: tenant.subscriptionStartDate,
      endDate: tenant.subscriptionEndDate,
      ...(blockCode ? { blockCode, blockMessage } : {}),
      limits: {
        maxUsers,
        maxStorageMb,
        enabledModules
      }
    };
  }

  // ==========================================================
  // PORTAL / SUBDOMAIN RESOLUTION
  // ==========================================================
  public extractHostSubdomain(req: Request): {
    hostSubdomain: string | null;
    overrideSlug: string | null;
    hostName: string;
    mainDomain: string;
  } {
    const mainDomain = this.getMainDomain();
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, '');

    let hostSubdomain: string | null = null;

    if (rawHost && rawHost !== mainDomain && rawHost.endsWith(`.${mainDomain}`)) {
      const subPart = rawHost.slice(0, -(mainDomain.length + 1));
      const firstLabel = subPart.split('.').filter(Boolean)[0] || '';
      if (firstLabel && !RESERVED_SUBDOMAINS.has(firstLabel)) {
        hostSubdomain = firstLabel;
      }
    } else if (rawHost.endsWith('.localhost')) {
      const subPart = rawHost.slice(0, -'.localhost'.length);
      const firstLabel = subPart.split('.').filter(Boolean)[0] || '';
      if (firstLabel && !RESERVED_SUBDOMAINS.has(firstLabel)) {
        hostSubdomain = firstLabel;
      }
    }

    // Header / Query fallback allowed ONLY when not already bound to a dedicated subdomain host
    let overrideSlug: string | null = null;
    if (!hostSubdomain) {
      const rawHeaderSlug = String(req.headers['x-tenant-slug'] || '').trim().toLowerCase();
      const rawQuerySlug = typeof req.query?.tenant === 'string' ? req.query.tenant.trim().toLowerCase() : '';
      const candidate = rawHeaderSlug || rawQuerySlug;
      if (candidate && /^[a-z0-9][a-z0-9-]{0,62}$/.test(candidate)) {
        overrideSlug = candidate;
      }
    }

    return {
      hostSubdomain,
      overrideSlug,
      hostName: rawHost,
      mainDomain
    };
  }

  public async resolvePortalContext(req: Request): Promise<PortalResolution> {
    const { hostSubdomain, overrideSlug, mainDomain } = this.extractHostSubdomain(req);
    const targetSlug = hostSubdomain || overrideSlug;

    if (!targetSlug) {
      return {
        portalMode: 'SAAS_MAIN',
        found: true,
        mainDomain,
        tenant: null,
        subscription: null,
        branding: {
          companyName: 'Solar Urja ERP — SaaS Control Plane',
          logoUrl: '/logo-dark.png'
        }
      };
    }

    const tenant = await this.getTenantBySubdomainOrId(targetSlug);
    if (!tenant) {
      return {
        portalMode: 'TENANT',
        found: false,
        mainDomain,
        requestedSubdomain: targetSlug,
        tenant: null,
        subscription: null
      };
    }

    const plans = await this.listPlans();
    const plan = plans.find((p) => p.id === tenant.currentPlanId) || null;
    const subscription = this.evaluateSubscription(tenant, plan);

    return {
      portalMode: 'TENANT',
      found: true,
      mainDomain,
      subdomain: tenant.subdomain,
      tenantId: tenant.id,
      tenant,
      subscription,
      branding: {
        companyName: tenant.companyName,
        logoUrl: tenant.logoUrl || '/logo-dark.png',
        companyEmail: tenant.ownerEmail,
        companyPhone: tenant.ownerPhone
      }
    };
  }

  // ==========================================================
  // SAAS OWNER AUTHENTICATION & ATOMIC INITIALIZATION
  // ==========================================================
  public async getInitializationStatus(): Promise<{
    dbConnected: boolean;
    initialized: boolean;
    allowPublicRegistration: boolean;
    ownerCount: number;
  }> {
    const pool = await this.requireRawPool();
    let count = 0;
    try {
      const [rows]: any = await pool.query('SELECT COUNT(*) AS cnt FROM `saas_owners`');
      count = Number(rows?.[0]?.cnt || 0);
    } catch (err: any) {
      if (err?.code === 'ER_NO_SUCH_TABLE') {
        await ensureMultiTenantSchema(pool);
        const [rows]: any = await pool.query('SELECT COUNT(*) AS cnt FROM `saas_owners`');
        count = Number(rows?.[0]?.cnt || 0);
      } else {
        throw err;
      }
    }
    return {
      dbConnected: true,
      initialized: count > 0,
      allowPublicRegistration: count === 0,
      ownerCount: count
    };
  }

  public async getRegistrationStatus(): Promise<{
    dbConnected: boolean;
    initialized: boolean;
    allowPublicRegistration: boolean;
    ownerCount: number;
  }> {
    return this.getInitializationStatus();
  }

  public async listOwners(): Promise<SaasOwnerRecord[]> {
    const pool = await this.requireRawPool();
    const [rows]: any = await pool.query(
      'SELECT `id`, `name`, `email`, `role`, `phone`, `status`, `last_login_at`, `created_at` FROM `saas_owners` ORDER BY `created_at` ASC'
    );
    return (Array.isArray(rows) ? rows : []).map((r: any) => ({
      id: String(r.id),
      name: String(r.name),
      email: String(r.email),
      role: String(r.role || 'SUPER_ADMIN'),
      phone: String(r.phone || ''),
      status: String(r.status || 'ACTIVE'),
      lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : nowIso()
    }));
  }

  public async initializeSuperAdmin(
    data: { name: string; email: string; password: string; confirmPassword?: string; phone?: string },
    clientInfo?: { ip?: string; userAgent?: string }
  ): Promise<{ owner: SaasOwnerRecord; sessionToken: string }> {
    return this.createOwnerInternal(
      { ...data, role: 'SUPER_ADMIN' },
      null,
      true,
      clientInfo
    );
  }

  public async registerOwner(
    data: { name: string; email: string; password: string; confirmPassword?: string; phone?: string; role?: string },
    callerOwner?: SaasOwnerRecord | null,
    clientInfo?: { ip?: string; userAgent?: string }
  ): Promise<{ owner: SaasOwnerRecord; sessionToken: string }> {
    return this.createOwnerInternal(
      data,
      callerOwner || null,
      false,
      clientInfo
    );
  }

  private async createOwnerInternal(
    data: { name: string; email: string; password: string; confirmPassword?: string; phone?: string; role?: string },
    callerOwner: SaasOwnerRecord | null,
    requireInitialSetupOnly: boolean,
    clientInfo?: { ip?: string; userAgent?: string }
  ): Promise<{ owner: SaasOwnerRecord; sessionToken: string }> {
    const cleanName = String(data.name || '').trim();
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    const cleanPass = String(data.password || '').trim();
    const cleanConfirm = data.confirmPassword !== undefined ? String(data.confirmPassword).trim() : undefined;
    const cleanPhone = String(data.phone || '').trim();

    if (!cleanName || cleanName.length < 2 || cleanName.length > 255) {
      throw Object.assign(new Error('Full name is required (minimum 2 characters).'), { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    if (!cleanEmail || cleanEmail.length > 191 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw Object.assign(new Error('A valid email address is required.'), { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    if (!cleanPass || cleanPass.length < 8) {
      throw Object.assign(new Error('Password must be at least 8 characters long.'), { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    if (cleanConfirm !== undefined && cleanConfirm !== cleanPass) {
      throw Object.assign(new Error('Password confirmation does not match.'), { statusCode: 400, code: 'VALIDATION_ERROR' });
    }

    const pool = await this.requireRawPool();
    const conn = await pool.getConnection();
    const lockName = 'solarurja_saas_owner_init';
    let lockAcquired = false;

    try {
      const [lockRows]: any = await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
      lockAcquired = Number(lockRows?.[0]?.acquired || 0) === 1;
      if (!lockAcquired) {
        throw Object.assign(
          new Error('Platform Super Administrator initialization is currently in progress. Please retry in a moment.'),
          { statusCode: 409, code: 'INIT_IN_PROGRESS' }
        );
      }

      await conn.beginTransaction();

      let countRows: any;
      try {
        [countRows] = await conn.query('SELECT COUNT(*) AS cnt FROM `saas_owners` FOR UPDATE');
      } catch (tblErr: any) {
        if (tblErr?.code === 'ER_NO_SUCH_TABLE') {
          await ensureMultiTenantSchema(pool);
          [countRows] = await conn.query('SELECT COUNT(*) AS cnt FROM `saas_owners` FOR UPDATE');
        } else {
          throw tblErr;
        }
      }

      const existingCount = Number(countRows?.[0]?.cnt || 0);
      if (existingCount > 0) {
        if (requireInitialSetupOnly) {
          throw Object.assign(
            new Error('Platform Super Administrator is already initialized. Public initialization is permanently disabled.'),
            { statusCode: 403, code: 'PLATFORM_ALREADY_INITIALIZED' }
          );
        }
        if (!callerOwner || callerOwner.role !== 'SUPER_ADMIN' || callerOwner.status !== 'ACTIVE') {
          throw Object.assign(
            new Error('SaaS Owner setup is already completed. Only an active Platform Super Administrator can add platform administrators.'),
            { statusCode: 403, code: 'PLATFORM_ALREADY_INITIALIZED' }
          );
        }
      }

      const [dup]: any = await conn.query('SELECT `id` FROM `saas_owners` WHERE LOWER(`email`) = ? LIMIT 1', [cleanEmail]);
      if (Array.isArray(dup) && dup.length > 0) {
        throw Object.assign(
          new Error('A SaaS Owner account with this email already exists.'),
          { statusCode: 409, code: 'DUPLICATE_EMAIL' }
        );
      }

      const passwordHash = await bcrypt.hash(cleanPass, 12);
      const id = `saas-own-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const assignedRole = existingCount === 0
        ? 'SUPER_ADMIN'
        : (String(data.role || 'SUPER_ADMIN').toUpperCase() === 'PLATFORM_ADMIN' ? 'PLATFORM_ADMIN' : 'SUPER_ADMIN');

      const owner: SaasOwnerRecord = {
        id,
        name: cleanName,
        email: cleanEmail,
        role: assignedRole,
        phone: cleanPhone,
        status: 'ACTIVE',
        lastLoginAt: nowIso(),
        createdAt: nowIso()
      };

      await conn.query(
        'INSERT INTO `saas_owners` (`id`, `name`, `email`, `password_hash`, `role`, `phone`, `status`, `last_login_at`) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())',
        [owner.id, owner.name, owner.email, passwordHash, owner.role, owner.phone, owner.status]
      );

      const sessionToken = crypto.randomBytes(32).toString('hex');
      await conn.query(
        'INSERT INTO `saas_owner_sessions` (`id`, `owner_id`, `email`, `role`, `ip_address`, `user_agent`, `expires_at`) VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 14 DAY))',
        [sessionToken, owner.id, owner.email, owner.role, clientInfo?.ip || null, clientInfo?.userAgent || null]
      );

      await conn.commit();

      console.log(
        `[SaaS Init] ${existingCount === 0 ? 'Initial Platform Super Administrator created' : 'Additional Platform Admin created'} (id=${owner.id}, role=${owner.role})`
      );

      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: callerOwner?.id || owner.id,
        actorEmail: callerOwner?.email || owner.email,
        action: existingCount === 0 ? 'SAAS_SUPER_ADMIN_INITIALIZED' : 'SAAS_OWNER_CREATED',
        resource: 'saas_owners',
        ipAddress: clientInfo?.ip,
        details: { ownerId: owner.id, role: owner.role }
      }).catch(() => {});

      return { owner, sessionToken };
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      if (lockAcquired) {
        await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
      }
      conn.release();
    }
  }

  public async loginOwner(
    email: string,
    password: string,
    clientInfo?: { ip?: string; userAgent?: string }
  ): Promise<{ owner: SaasOwnerRecord; sessionToken: string } | null> {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '').trim();
    if (!cleanEmail || !cleanPass) return null;

    const pool = await this.requireRawPool();
    const [rows]: any = await pool.query('SELECT * FROM `saas_owners` WHERE LOWER(`email`) = ? LIMIT 1', [cleanEmail]);
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const row = rows[0];
    if (String(row.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') {
      throw Object.assign(new Error('This SaaS Owner account is disabled.'), { statusCode: 403, code: 'ACCOUNT_DISABLED' });
    }

    const match = await bcrypt.compare(cleanPass, String(row.password_hash || ''));
    if (!match) {
      await pool.query(
        'UPDATE `saas_owners` SET `failed_login_attempts` = `failed_login_attempts` + 1 WHERE `id` = ?',
        [row.id]
      ).catch(() => {});
      return null;
    }

    await pool.query(
      'UPDATE `saas_owners` SET `failed_login_attempts` = 0, `last_login_at` = NOW() WHERE `id` = ?',
      [row.id]
    ).catch(() => {});

    const owner: SaasOwnerRecord = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role || 'SUPER_ADMIN',
      phone: row.phone || '',
      status: row.status || 'ACTIVE',
      lastLoginAt: nowIso(),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : nowIso()
    };

    const sessionToken = await this.createOwnerSession(pool, owner, clientInfo);
    await this.appendAuditLog({
      actorScope: 'SAAS_OWNER',
      actorId: owner.id,
      actorEmail: owner.email,
      action: 'SAAS_OWNER_LOGIN',
      resource: 'saas_owner_sessions',
      ipAddress: clientInfo?.ip
    }).catch(() => {});
    return { owner, sessionToken };
  }

  private async createOwnerSession(
    pool: mysql.Pool,
    owner: SaasOwnerRecord,
    clientInfo?: { ip?: string; userAgent?: string }
  ): Promise<string> {
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query(
      'INSERT INTO `saas_owner_sessions` (`id`, `owner_id`, `email`, `role`, `ip_address`, `user_agent`, `expires_at`) VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 14 DAY))',
      [token, owner.id, owner.email, owner.role, clientInfo?.ip || null, clientInfo?.userAgent || null]
    );
    return token;
  }

  public async validateOwnerSession(token: string): Promise<{ valid: boolean; owner?: SaasOwnerRecord; reason?: string }> {
    if (!token || isTokenRevoked(token)) return { valid: false, reason: 'REVOKED' };
    const cleanToken = token.trim();
    const pool = await this.requireRawPool();

    if (await authService.isTokenRevokedInDb(pool, cleanToken).catch(() => false)) {
      return { valid: false, reason: 'REVOKED' };
    }

    const [rows]: any = await pool.query(
      `SELECT s.*, o.name AS owner_name, o.phone AS owner_phone, o.status AS owner_status, o.created_at AS owner_created_at,
              UNIX_TIMESTAMP(s.expires_at) AS expires_unix, UNIX_TIMESTAMP(NOW()) AS now_unix
       FROM \`saas_owner_sessions\` s
       INNER JOIN \`saas_owners\` o ON o.id = s.owner_id
       WHERE s.id = ? LIMIT 1`,
      [cleanToken]
    );

    if (!Array.isArray(rows) || rows.length === 0) return { valid: false, reason: 'NOT_FOUND' };
    const r = rows[0];
    if (Number(r.expires_unix) > 0 && Number(r.now_unix) > Number(r.expires_unix)) {
      await pool.query('DELETE FROM `saas_owner_sessions` WHERE `id` = ?', [cleanToken]).catch(() => {});
      return { valid: false, reason: 'EXPIRED' };
    }
    if (String(r.owner_status || 'ACTIVE').toUpperCase() !== 'ACTIVE') {
      return { valid: false, reason: 'DISABLED' };
    }
    await pool.query('UPDATE `saas_owner_sessions` SET `last_active_at` = NOW() WHERE `id` = ?', [cleanToken]).catch(() => {});
    return {
      valid: true,
      owner: {
        id: r.owner_id,
        name: r.owner_name,
        email: r.email,
        role: r.role,
        phone: r.owner_phone || '',
        status: r.owner_status,
        createdAt: r.owner_created_at ? new Date(r.owner_created_at).toISOString() : nowIso()
      }
    };
  }

  public async logoutOwner(token: string): Promise<void> {
    if (!token) return;
    revokeToken(token);
    const pool = dbManager.getRawPool();
    if (pool) {
      await authService.revokeTokenInDb(pool, token).catch(() => {});
      await pool.query('DELETE FROM `saas_owner_sessions` WHERE `id` = ?', [token.trim()]).catch(() => {});
    }
  }

  // ==========================================================
  // SUBSCRIPTION PLANS
  // ==========================================================
  public async listPlans(): Promise<SubscriptionPlanRecord[]> {
    const pool = await this.requireRawPool();
    const [rows]: any = await pool.query('SELECT * FROM `saas_subscription_plans` ORDER BY `price` ASC, `duration_days` ASC');
    return Array.isArray(rows) ? rows.map((r) => this.mapPlanRow(r)) : [];
  }

  public async savePlan(input: Partial<SubscriptionPlanRecord>, actor?: SaasOwnerRecord): Promise<SubscriptionPlanRecord> {
    const name = String(input.name || '').trim();
    if (!name) throw Object.assign(new Error('Plan name is required.'), { statusCode: 400 });
    const billingCycle = (String(input.billingCycle || 'MONTHLY').toUpperCase() as BillingCycle);
    const code = String(input.code || name).trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_');
    const durationDays = Math.max(1, Number(input.durationDays || 30));
    const price = Math.max(0, Number(input.price || 0));
    const maxUsers = Math.max(1, Number(input.maxUsers || 15));
    const maxStorageMb = Math.max(50, Number(input.maxStorageMb || 2048));
    const gracePeriodDays = Math.max(0, Number(input.gracePeriodDays ?? 7));
    const enabledModules = Array.isArray(input.enabledModules) && input.enabledModules.length > 0
      ? input.enabledModules.filter((m) => (ALL_ERP_MODULES as readonly string[]).includes(m))
      : [...ALL_ERP_MODULES];
    const features = Array.isArray(input.features) ? input.features.map(String) : [];
    const isActive = input.isActive !== undefined ? Boolean(input.isActive) : true;
    const isCustom = billingCycle === 'CUSTOM' || Boolean(input.isCustom);
    const id = input.id ? String(input.id).trim() : `plan-${code.toLowerCase()}-${Date.now().toString(36)}`;

    const pool = await this.requireRawPool();
    await pool.query(
      `INSERT INTO \`saas_subscription_plans\`
       (\`id\`, \`code\`, \`name\`, \`description\`, \`billing_cycle\`, \`duration_days\`, \`price\`, \`currency\`, \`max_users\`, \`max_storage_mb\`, \`grace_period_days\`, \`enabled_modules_json\`, \`features_json\`, \`is_active\`, \`is_custom\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`code\` = VALUES(\`code\`),
         \`name\` = VALUES(\`name\`),
         \`description\` = VALUES(\`description\`),
         \`billing_cycle\` = VALUES(\`billing_cycle\`),
         \`duration_days\` = VALUES(\`duration_days\`),
         \`price\` = VALUES(\`price\`),
         \`max_users\` = VALUES(\`max_users\`),
         \`max_storage_mb\` = VALUES(\`max_storage_mb\`),
         \`grace_period_days\` = VALUES(\`grace_period_days\`),
         \`enabled_modules_json\` = VALUES(\`enabled_modules_json\`),
         \`features_json\` = VALUES(\`features_json\`),
         \`is_active\` = VALUES(\`is_active\`),
         \`is_custom\` = VALUES(\`is_custom\`)`,
      [
        id, code, name, String(input.description || ''), billingCycle, durationDays, price,
        String(input.currency || 'INR'), maxUsers, maxStorageMb, gracePeriodDays,
        JSON.stringify(enabledModules), JSON.stringify(features), isActive ? 1 : 0, isCustom ? 1 : 0
      ]
    );
    const [rows]: any = await pool.query('SELECT * FROM `saas_subscription_plans` WHERE `id` = ? LIMIT 1', [id]);
    const saved = this.mapPlanRow(rows[0]);
    if (actor) {
      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'PLAN_SAVED',
        resource: 'saas_subscription_plans',
        details: { planId: saved.id, code: saved.code, price: saved.price }
      });
    }
    return saved;
  }

  public async deletePlan(planId: string, actor?: SaasOwnerRecord): Promise<boolean> {
    const tenants = await this.listTenants();
    if (tenants.some((t) => t.currentPlanId === planId)) {
      throw Object.assign(new Error('Cannot delete a plan currently assigned to existing tenants. Deactivate it instead.'), { statusCode: 400 });
    }
    const pool = await this.requireRawPool();
    await pool.query('DELETE FROM `saas_subscription_plans` WHERE `id` = ?', [planId]);
    if (actor) {
      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'PLAN_DELETED',
        resource: 'saas_subscription_plans',
        details: { planId }
      });
    }
    return true;
  }

  // ==========================================================
  // TENANTS & ATOMIC PROVISIONING
  // ==========================================================
  public async getTenantBySubdomainOrId(slugOrId: string): Promise<TenantRecord | null> {
    const clean = String(slugOrId || '').trim().toLowerCase();
    if (!clean) return null;
    const pool = await this.requireRawPool();
    const [rows]: any = await pool.query(
      'SELECT * FROM `saas_tenants` WHERE LOWER(`subdomain`) = ? OR LOWER(`id`) = ? OR LOWER(`custom_domain`) = ? LIMIT 1',
      [clean, clean, clean]
    );
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return this.mapTenantRow(rows[0]);
  }

  public async listTenants(): Promise<Array<TenantRecord & { subscription: EffectiveSubscriptionInfo; usage: { usersCount: number; storageUsedMb: number; customersCount: number; projectsCount: number; invoicesCount: number } }>> {
    const pool = await this.requireRawPool();
    const plans = await this.listPlans();
    const [rows]: any = await pool.query('SELECT * FROM `saas_tenants` ORDER BY `created_at` DESC');
    const tenants: TenantRecord[] = Array.isArray(rows) ? rows.map((r) => this.mapTenantRow(r)) : [];

    const enriched = await Promise.all(
      tenants.map(async (t) => {
        const plan = plans.find((p) => p.id === t.currentPlanId) || null;
        const subscription = this.evaluateSubscription(t, plan);
        const usage = await this.getTenantUsageStats(t.id);
        return {
          ...t,
          subscription,
          usage: {
            usersCount: usage.usersCount,
            storageUsedMb: usage.storageUsedMb,
            customersCount: usage.customersCount,
            projectsCount: usage.projectsCount,
            invoicesCount: usage.invoicesCount
          }
        };
      })
    );
    return enriched;
  }

  public async createTenant(
    input: {
      companyName: string;
      subdomain: string;
      ownerName: string;
      ownerEmail: string;
      ownerPhone?: string;
      adminPassword: string;
      planId: string;
      address?: string;
      city?: string;
      state?: string;
      gstNumber?: string;
      logoUrl?: string;
      customPrice?: number;
      customDurationDays?: number;
      userLimitOverride?: number | null;
      storageLimitMbOverride?: number | null;
      enabledModulesOverride?: string[] | null;
      gracePeriodDays?: number;
      markPaid?: boolean;
      paymentMode?: string;
      transactionRef?: string;
      notes?: string;
    },
    actor?: SaasOwnerRecord | null
  ): Promise<{ tenant: TenantRecord; subscription: EffectiveSubscriptionInfo; invoice: any }> {
    const companyName = String(input.companyName || '').trim();
    const subdomain = String(input.subdomain || '').trim().toLowerCase();
    const ownerName = String(input.ownerName || '').trim();
    const ownerEmail = String(input.ownerEmail || '').trim().toLowerCase();
    const adminPassword = String(input.adminPassword || '').trim();

    if (!companyName) throw Object.assign(new Error('Company name is required.'), { statusCode: 400 });
    if (!SUBDOMAIN_REGEX.test(subdomain) || RESERVED_SUBDOMAINS.has(subdomain)) {
      throw Object.assign(new Error('Subdomain must be 3–50 lowercase alphanumeric/hyphen characters and not a reserved prefix.'), { statusCode: 400 });
    }
    if (!ownerName) throw Object.assign(new Error('Tenant owner/admin name is required.'), { statusCode: 400 });
    if (!ownerEmail || !ownerEmail.includes('@')) throw Object.assign(new Error('Valid tenant admin email is required.'), { statusCode: 400 });
    if (!adminPassword || adminPassword.length < 8) {
      throw Object.assign(new Error('Initial Tenant Admin password must be at least 8 characters.'), {
        statusCode: 400,
        code: 'VALIDATION_ERROR'
      });
    }

    const pool = await this.requireRawPool();
    const plans = await this.listPlans();
    const plan = plans.find((p) => p.id === input.planId) || plans[0];
    if (!plan) throw Object.assign(new Error('Selected subscription plan does not exist.'), { statusCode: 400 });

    const tenantId = `ten-${crypto.randomBytes(6).toString('hex')}`;
    const tenantCode = `TEN-${Math.floor(1000 + Math.random() * 9000)}`;
    const startDate = new Date();
    const durationDays = Math.max(1, Number(input.customDurationDays || plan.durationDays || 30));
    const endDate = new Date(startDate.getTime() + durationDays * 86400 * 1000);
    const gracePeriodDays = Math.max(0, Number(input.gracePeriodDays ?? plan.gracePeriodDays ?? 7));
    const subStatus = plan.billingCycle === 'TRIAL' ? 'TRIAL' : 'ACTIVE';

    const tenant: TenantRecord = {
      id: tenantId,
      tenantCode,
      companyName,
      subdomain,
      customDomain: null,
      ownerName,
      ownerEmail,
      ownerPhone: String(input.ownerPhone || ''),
      address: String(input.address || ''),
      city: String(input.city || ''),
      state: String(input.state || ''),
      gstNumber: String(input.gstNumber || ''),
      logoUrl: String(input.logoUrl || '/logo-dark.png'),
      status: 'ACTIVE',
      suspensionReason: null,
      currentPlanId: plan.id,
      subscriptionStatus: subStatus,
      subscriptionStartDate: startDate.toISOString(),
      subscriptionEndDate: endDate.toISOString(),
      gracePeriodDays,
      userLimitOverride: input.userLimitOverride ?? null,
      storageLimitMbOverride: input.storageLimitMbOverride ?? null,
      enabledModulesOverride: Array.isArray(input.enabledModulesOverride) && input.enabledModulesOverride.length > 0
        ? input.enabledModulesOverride
        : null,
      storageUsedBytes: 0,
      lastActivityAt: nowIso(),
      expiryNotifiedAt: null,
      notes: input.notes || null,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };

    const planPrice = input.customPrice !== undefined && input.customPrice !== null
      ? Math.max(0, Number(input.customPrice))
      : Math.max(0, Number(plan.price));
    const gstRate = planPrice > 0 ? 18 : 0;
    const gstAmount = Number(((planPrice * gstRate) / 100).toFixed(2));
    const totalAmount = Number((planPrice + gstAmount).toFixed(2));
    const markPaid = Boolean(input.markPaid) || totalAmount === 0;

    const subId = `tsub-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const invId = `sinv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const invNumber = `SU-INV-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const invoiceStatus = totalAmount === 0 ? 'PAID' : (markPaid ? 'PAID' : 'UNPAID');

    const invoice = {
      id: invId,
      invoiceNumber: invNumber,
      tenantId,
      subscriptionId: subId,
      planName: plan.name,
      billingCycle: plan.billingCycle,
      subtotal: planPrice,
      gstRate,
      gstAmount,
      totalAmount,
      paidAmount: markPaid ? totalAmount : 0,
      currency: plan.currency,
      status: invoiceStatus,
      issuedAt: startDate.toISOString(),
      dueDate: addDaysIso(startDate, 7),
      paidAt: markPaid ? startDate.toISOString() : null,
      notes: `Initial ${plan.name} subscription for ${companyName}`
    };

    const subscriptionRow = {
      id: subId,
      tenantId,
      planId: plan.id,
      planName: plan.name,
      billingCycle: plan.billingCycle,
      actionType: 'NEW',
      amount: totalAmount,
      currency: plan.currency,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      gracePeriodDays,
      maxUsers: tenant.userLimitOverride ?? plan.maxUsers,
      maxStorageMb: tenant.storageLimitMbOverride ?? plan.maxStorageMb,
      enabledModules: tenant.enabledModulesOverride ?? plan.enabledModules,
      status: 'ACTIVE',
      createdBy: actor?.email || 'saas-admin',
      notes: input.notes || 'Initial provisioning'
    };

    const conn = await pool.getConnection();
    let txStarted = false;
    try {
      await conn.beginTransaction();
      txStarted = true;

      const [existingRows]: any = await conn.query(
        'SELECT `id` FROM `saas_tenants` WHERE LOWER(`subdomain`) = ? LIMIT 1 FOR UPDATE',
        [subdomain]
      );
      if (Array.isArray(existingRows) && existingRows.length > 0) {
        throw Object.assign(new Error(`Subdomain "${subdomain}" is already registered to another tenant.`), { statusCode: 409 });
      }

      await conn.query(
        `INSERT INTO \`saas_tenants\`
         (\`id\`, \`tenant_code\`, \`company_name\`, \`subdomain\`, \`owner_name\`, \`owner_email\`, \`owner_phone\`, \`address\`, \`city\`, \`state\`, \`gst_number\`, \`logo_url\`, \`status\`, \`current_plan_id\`, \`subscription_status\`, \`subscription_start_date\`, \`subscription_end_date\`, \`grace_period_days\`, \`user_limit_override\`, \`storage_limit_mb_override\`, \`enabled_modules_override_json\`, \`last_activity_at\`, \`notes\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
        [
          tenant.id, tenant.tenantCode, tenant.companyName, tenant.subdomain, tenant.ownerName,
          tenant.ownerEmail, tenant.ownerPhone, tenant.address, tenant.city, tenant.state,
          tenant.gstNumber, tenant.logoUrl, tenant.currentPlanId, tenant.subscriptionStatus,
          toMysqlDatetime(tenant.subscriptionStartDate), toMysqlDatetime(tenant.subscriptionEndDate),
          tenant.gracePeriodDays, tenant.userLimitOverride, tenant.storageLimitMbOverride,
          tenant.enabledModulesOverride ? JSON.stringify(tenant.enabledModulesOverride) : null,
          tenant.notes
        ]
      );

      await conn.query(
        `INSERT INTO \`saas_tenant_subscriptions\`
         (\`id\`, \`tenant_id\`, \`plan_id\`, \`plan_name\`, \`billing_cycle\`, \`action_type\`, \`amount\`, \`currency\`, \`start_date\`, \`end_date\`, \`grace_period_days\`, \`max_users\`, \`max_storage_mb\`, \`enabled_modules_json\`, \`status\`, \`created_by\`, \`notes\`)
         VALUES (?, ?, ?, ?, ?, 'NEW', ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
        [
          subId, tenantId, plan.id, plan.name, plan.billingCycle, totalAmount, plan.currency,
          toMysqlDatetime(subscriptionRow.startDate), toMysqlDatetime(subscriptionRow.endDate),
          gracePeriodDays, subscriptionRow.maxUsers, subscriptionRow.maxStorageMb,
          JSON.stringify(subscriptionRow.enabledModules), subscriptionRow.createdBy, subscriptionRow.notes
        ]
      );

      await conn.query(
        `INSERT INTO \`saas_subscription_invoices\`
         (\`id\`, \`invoice_number\`, \`tenant_id\`, \`subscription_id\`, \`plan_name\`, \`billing_cycle\`, \`subtotal\`, \`gst_rate\`, \`gst_amount\`, \`total_amount\`, \`paid_amount\`, \`currency\`, \`status\`, \`issued_at\`, \`due_date\`, \`paid_at\`, \`notes\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invId, invNumber, tenantId, subId, plan.name, plan.billingCycle, planPrice, gstRate, gstAmount,
          totalAmount, invoice.paidAmount, plan.currency, invoiceStatus,
          toMysqlDatetime(invoice.issuedAt), toMysqlDatetime(invoice.dueDate),
          invoice.paidAt ? toMysqlDatetime(invoice.paidAt) : null, invoice.notes
        ]
      );

      if (markPaid && totalAmount > 0) {
        await this.recordInvoicePayment({
          invoiceId: invId,
          amount: totalAmount,
          paymentMode: input.paymentMode || 'UPI',
          transactionRef: input.transactionRef || `TXN-${Date.now()}`,
          notes: 'Initial subscription payment'
        }, actor, conn);
      }

      // Provision isolated ERP workspace in MySQL under tenantId inside same transaction
      await this.provisionMysqlTenantWorkspace(conn, tenant, adminPassword);

      await conn.commit();
      txStarted = false;
    } catch (err) {
      if (txStarted) {
        await conn.rollback().catch(() => {});
      }
      throw err;
    } finally {
      conn.release();
    }

    // Run DDL accounting schema verification outside transaction so MySQL doesn't implicitly commit early
    const scopedPool = wrapPoolWithTenantIsolation(pool);
    await runWithTenantContext({ tenantId: tenant.id, subdomain: tenant.subdomain, portalMode: 'TENANT' }, async () => {
      await accountingService.ensureAccountingSchema(scopedPool).catch(() => {});
    });

    await this.appendAuditLog({
      actorScope: 'SAAS_OWNER',
      actorId: actor?.id || 'system',
      actorEmail: actor?.email || 'system@solarurja.com',
      tenantId: tenant.id,
      action: 'TENANT_CREATED',
      resource: 'saas_tenants',
      details: { subdomain: tenant.subdomain, planId: plan.id, companyName: tenant.companyName }
    });

    await this.createSaasNotification({
      tenantId: tenant.id,
      type: 'TENANT_ONBOARDED',
      severity: 'INFO',
      title: `New Tenant Provisioned: ${tenant.companyName}`,
      message: `Subdomain ${tenant.subdomain}.${this.getMainDomain()} provisioned on ${plan.name}.`
    });

    return {
      tenant,
      subscription: this.evaluateSubscription(tenant, plan),
      invoice
    };
  }

  private async provisionMysqlTenantWorkspace(
    db: mysql.Pool | mysql.PoolConnection,
    tenant: TenantRecord,
    adminPassword: string
  ): Promise<void> {
    await runWithTenantContext({ tenantId: tenant.id, subdomain: tenant.subdomain, portalMode: 'TENANT' }, async () => {
      const initialSettings = {
        companyName: tenant.companyName,
        companyAddress: tenant.address || '',
        companyPhone: tenant.ownerPhone || '',
        companyEmail: tenant.ownerEmail,
        companyGst: tenant.gstNumber || '',
        logoUrl: tenant.logoUrl || '/logo-dark.png',
        currencySymbol: '₹',
        taxRatePercent: 18,
        tallyCompany: `${tenant.companyName} 2026-27`
      };
      await db.query(
        `INSERT INTO \`solar_system_settings\` (\`tenant_id\`, \`setting_key\`, \`setting_value\`)
         VALUES (?, 'global_settings', ?)
         ON DUPLICATE KEY UPDATE \`setting_value\` = VALUES(\`setting_value\`)`,
        [tenant.id, JSON.stringify(initialSettings)]
      );

      await db.query(
        `INSERT IGNORE INTO \`solar_acl_config\` (\`tenant_id\`, \`id\`, \`config_json\`) VALUES (?, 'default', ?)`,
        [tenant.id, JSON.stringify(DEFAULT_SYSTEM_ACL_CONFIG)]
      );

      const userId = `usr-admin-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const empCode = `EMP-ADM-${Math.floor(100 + Math.random() * 900)}`;
      const hashedPassword = await bcrypt.hash(adminPassword, 12);

      await db.query(
        `INSERT INTO \`solar_users\` (\`tenant_id\`, \`id\`, \`name\`, \`email\`, \`password\`, \`role\`, \`phone\`, \`department\`, \`designation\`, \`employee_id\`, \`is_field_worker\`, \`status\`)
         VALUES (?, ?, ?, ?, ?, 'Admin', ?, 'Administration', 'Tenant Administrator', ?, 0, 'ACTIVE')`,
        [tenant.id, userId, tenant.ownerName, tenant.ownerEmail, hashedPassword, tenant.ownerPhone || '', empCode]
      );

      await db.query(
        `INSERT INTO \`solar_employee\` (\`tenant_id\`, \`id\`, \`employee_code\`, \`name\`, \`email\`, \`phone\`, \`department\`, \`designation\`, \`system_role\`, \`assigned_role\`, \`login_enabled\`, \`auth_uid\`, \`account_status\`, \`status\`)
         VALUES (?, ?, ?, ?, ?, ?, 'Administration', 'Tenant Administrator', 'Admin', 'Admin', 1, ?, 'ACTIVE', 'ACTIVE')`,
        [tenant.id, userId, empCode, tenant.ownerName, tenant.ownerEmail, tenant.ownerPhone || '', userId]
      ).catch(() => {});

      await authService.setCredential(db as any, {
        tenantId: tenant.id,
        userId,
        email: tenant.ownerEmail,
        password: hashedPassword,
        role: 'Admin',
        accountType: 'ADMIN',
        linkedEntityId: userId,
        status: 'ACTIVE'
      });
    });
  }

  public async updateTenant(
    tenantId: string,
    updates: Partial<TenantRecord>,
    actor?: SaasOwnerRecord | null
  ): Promise<TenantRecord> {
    const pool = await this.requireRawPool();
    const existing = await this.getTenantBySubdomainOrId(tenantId);
    if (!existing) throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });

    let nextSubdomain = existing.subdomain;
    if (updates.subdomain && updates.subdomain.trim().toLowerCase() !== existing.subdomain) {
      const cand = updates.subdomain.trim().toLowerCase();
      if (!SUBDOMAIN_REGEX.test(cand) || RESERVED_SUBDOMAINS.has(cand)) {
        throw Object.assign(new Error('Invalid or reserved subdomain.'), { statusCode: 400 });
      }
      const conflict = await this.getTenantBySubdomainOrId(cand);
      if (conflict && conflict.id !== existing.id) {
        throw Object.assign(new Error(`Subdomain "${cand}" is already assigned.`), { statusCode: 409 });
      }
      nextSubdomain = cand;
    }

    const updated: TenantRecord = {
      ...existing,
      companyName: updates.companyName !== undefined ? String(updates.companyName).trim() : existing.companyName,
      subdomain: nextSubdomain,
      customDomain: updates.customDomain !== undefined ? (updates.customDomain ? String(updates.customDomain).trim().toLowerCase() : null) : existing.customDomain,
      ownerName: updates.ownerName !== undefined ? String(updates.ownerName).trim() : existing.ownerName,
      ownerEmail: updates.ownerEmail !== undefined ? String(updates.ownerEmail).trim().toLowerCase() : existing.ownerEmail,
      ownerPhone: updates.ownerPhone !== undefined ? String(updates.ownerPhone).trim() : existing.ownerPhone,
      address: updates.address !== undefined ? String(updates.address) : existing.address,
      city: updates.city !== undefined ? String(updates.city) : existing.city,
      state: updates.state !== undefined ? String(updates.state) : existing.state,
      gstNumber: updates.gstNumber !== undefined ? String(updates.gstNumber) : existing.gstNumber,
      logoUrl: updates.logoUrl !== undefined ? String(updates.logoUrl || '/logo-dark.png') : existing.logoUrl,
      gracePeriodDays: updates.gracePeriodDays !== undefined ? Math.max(0, Number(updates.gracePeriodDays)) : existing.gracePeriodDays,
      userLimitOverride: updates.userLimitOverride !== undefined ? updates.userLimitOverride : existing.userLimitOverride,
      storageLimitMbOverride: updates.storageLimitMbOverride !== undefined ? updates.storageLimitMbOverride : existing.storageLimitMbOverride,
      enabledModulesOverride: updates.enabledModulesOverride !== undefined ? updates.enabledModulesOverride : existing.enabledModulesOverride,
      notes: updates.notes !== undefined ? updates.notes : existing.notes,
      updatedAt: nowIso()
    };

    await pool.query(
      `UPDATE \`saas_tenants\`
       SET \`company_name\` = ?, \`subdomain\` = ?, \`custom_domain\` = ?, \`owner_name\` = ?, \`owner_email\` = ?, \`owner_phone\` = ?,
           \`address\` = ?, \`city\` = ?, \`state\` = ?, \`gst_number\` = ?, \`logo_url\` = ?, \`grace_period_days\` = ?,
           \`user_limit_override\` = ?, \`storage_limit_mb_override\` = ?, \`enabled_modules_override_json\` = ?, \`notes\` = ?
       WHERE \`id\` = ?`,
      [
        updated.companyName, updated.subdomain, updated.customDomain, updated.ownerName, updated.ownerEmail, updated.ownerPhone,
        updated.address, updated.city, updated.state, updated.gstNumber, updated.logoUrl, updated.gracePeriodDays,
        updated.userLimitOverride, updated.storageLimitMbOverride,
        updated.enabledModulesOverride ? JSON.stringify(updated.enabledModulesOverride) : null,
        updated.notes, updated.id
      ]
    );
    try {
      const [sRows]: any = await pool.query(
        `SELECT \`setting_value\` FROM \`solar_system_settings\` WHERE \`tenant_id\` = ? AND \`setting_key\` = 'global_settings' LIMIT 1`,
        [updated.id]
      );
      let curSettings: Record<string, any> = {};
      if (Array.isArray(sRows) && sRows.length > 0 && sRows[0].setting_value) {
        try {
          curSettings = JSON.parse(sRows[0].setting_value) || {};
        } catch {}
      }
      const nextSettings = {
        ...curSettings,
        companyName: updated.companyName,
        companyEmail: updated.ownerEmail,
        companyPhone: updated.ownerPhone,
        companyAddress: updated.address,
        companyGst: updated.gstNumber,
        logoUrl: updated.logoUrl
      };
      await pool.query(
        `INSERT INTO \`solar_system_settings\` (\`tenant_id\`, \`setting_key\`, \`setting_value\`)
         VALUES (?, 'global_settings', ?)
         ON DUPLICATE KEY UPDATE \`setting_value\` = VALUES(\`setting_value\`)`,
        [updated.id, JSON.stringify(nextSettings)]
      );
    } catch {}

    if (actor) {
      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: actor.id,
        actorEmail: actor.email,
        tenantId: updated.id,
        action: 'TENANT_UPDATED',
        resource: 'saas_tenants',
        details: { companyName: updated.companyName, subdomain: updated.subdomain }
      });
    }
    return updated;
  }

  public async updateTenantStatus(
    tenantId: string,
    status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED',
    reason?: string,
    actor?: SaasOwnerRecord | null
  ): Promise<TenantRecord> {
    const pool = await this.requireRawPool();
    const existing = await this.getTenantBySubdomainOrId(tenantId);
    if (!existing) throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });

    const nextSubStatus = status === 'SUSPENDED'
      ? 'SUSPENDED'
      : (status === 'ACTIVE' && existing.subscriptionStatus === 'SUSPENDED' ? 'ACTIVE' : existing.subscriptionStatus);

    const updated: TenantRecord = {
      ...existing,
      status,
      subscriptionStatus: nextSubStatus,
      suspensionReason: status === 'ACTIVE' ? null : (reason || existing.suspensionReason || 'Administrative action'),
      updatedAt: nowIso()
    };

    await pool.query(
      'UPDATE `saas_tenants` SET `status` = ?, `subscription_status` = ?, `suspension_reason` = ? WHERE `id` = ?',
      [updated.status, updated.subscriptionStatus, updated.suspensionReason, updated.id]
    );

    await this.appendAuditLog({
      actorScope: 'SAAS_OWNER',
      actorId: actor?.id || 'system',
      actorEmail: actor?.email || 'system@solarurja.com',
      tenantId: updated.id,
      action: `TENANT_${status}`,
      resource: 'saas_tenants',
      details: { status, reason: updated.suspensionReason || null }
    });

    return updated;
  }

  // ==========================================================
  // SUBSCRIPTION CHANGES (RENEW, UPGRADE, DOWNGRADE, CANCEL)
  // ==========================================================
  public async changeTenantSubscription(
    tenantId: string,
    params: {
      planId: string;
      actionType?: 'RENEWAL' | 'UPGRADE' | 'DOWNGRADE' | 'CUSTOM';
      customDurationDays?: number;
      customPrice?: number;
      gracePeriodDays?: number;
      userLimitOverride?: number | null;
      storageLimitMbOverride?: number | null;
      enabledModulesOverride?: string[] | null;
      markPaid?: boolean;
      paymentMode?: string;
      transactionRef?: string;
      notes?: string;
    },
    actor?: SaasOwnerRecord | null
  ): Promise<{ tenant: TenantRecord; subscription: EffectiveSubscriptionInfo; invoice: any }> {
    const pool = await this.requireRawPool();
    const tenant = await this.getTenantBySubdomainOrId(tenantId);
    if (!tenant) throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });

    const plans = await this.listPlans();
    const plan = plans.find((p) => p.id === params.planId);
    if (!plan) throw Object.assign(new Error('Target subscription plan not found.'), { statusCode: 404 });

    const actionType = params.actionType || (plan.id === tenant.currentPlanId ? 'RENEWAL' : 'UPGRADE');
    const now = new Date();
    const currentEnd = new Date(tenant.subscriptionEndDate);
    const startBase = actionType === 'RENEWAL' && currentEnd.getTime() > now.getTime() ? currentEnd : now;
    const durationDays = Math.max(1, Number(params.customDurationDays || plan.durationDays || 30));
    const nextEnd = new Date(startBase.getTime() + durationDays * 86400 * 1000);
    const nextStart = actionType === 'RENEWAL' ? tenant.subscriptionStartDate : now.toISOString();
    const nextGrace = params.gracePeriodDays !== undefined ? Math.max(0, Number(params.gracePeriodDays)) : plan.gracePeriodDays;

    const updatedTenant: TenantRecord = {
      ...tenant,
      status: 'ACTIVE',
      suspensionReason: null,
      currentPlanId: plan.id,
      subscriptionStatus: plan.billingCycle === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
      subscriptionStartDate: nextStart,
      subscriptionEndDate: nextEnd.toISOString(),
      gracePeriodDays: nextGrace,
      userLimitOverride: params.userLimitOverride !== undefined ? params.userLimitOverride : tenant.userLimitOverride,
      storageLimitMbOverride: params.storageLimitMbOverride !== undefined ? params.storageLimitMbOverride : tenant.storageLimitMbOverride,
      enabledModulesOverride: params.enabledModulesOverride !== undefined ? params.enabledModulesOverride : tenant.enabledModulesOverride,
      updatedAt: nowIso()
    };

    const basePrice = params.customPrice !== undefined && params.customPrice !== null ? Math.max(0, Number(params.customPrice)) : Number(plan.price || 0);
    const gstRate = basePrice > 0 ? 18 : 0;
    const gstAmount = Number(((basePrice * gstRate) / 100).toFixed(2));
    const totalAmount = Number((basePrice + gstAmount).toFixed(2));
    const markPaid = Boolean(params.markPaid) || totalAmount === 0;

    const subId = `tsub-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const invId = `sinv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const invNumber = `SU-INV-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;

    const invoice = {
      id: invId,
      invoiceNumber: invNumber,
      tenantId: tenant.id,
      subscriptionId: subId,
      planName: plan.name,
      billingCycle: plan.billingCycle,
      subtotal: basePrice,
      gstRate,
      gstAmount,
      totalAmount,
      paidAmount: markPaid ? totalAmount : 0,
      currency: plan.currency,
      status: totalAmount === 0 || markPaid ? 'PAID' : 'UNPAID',
      issuedAt: now.toISOString(),
      dueDate: addDaysIso(now, 7),
      paidAt: markPaid ? now.toISOString() : null,
      notes: params.notes || `${actionType} to ${plan.name}`
    };

    const subRecord = {
      id: subId,
      tenantId: tenant.id,
      planId: plan.id,
      planName: plan.name,
      billingCycle: plan.billingCycle,
      actionType,
      amount: totalAmount,
      currency: plan.currency,
      startDate: nextStart,
      endDate: nextEnd.toISOString(),
      gracePeriodDays: nextGrace,
      maxUsers: updatedTenant.userLimitOverride ?? plan.maxUsers,
      maxStorageMb: updatedTenant.storageLimitMbOverride ?? plan.maxStorageMb,
      enabledModules: updatedTenant.enabledModulesOverride ?? plan.enabledModules,
      status: 'ACTIVE',
      createdBy: actor?.email || 'saas-admin',
      notes: params.notes || `${actionType} applied`,
      createdAt: nowIso()
    };

    const conn = await pool.getConnection();
    let txStarted = false;
    try {
      await conn.beginTransaction();
      txStarted = true;

      await conn.query(
        `UPDATE \`saas_tenants\`
         SET \`status\` = 'ACTIVE', \`suspension_reason\` = NULL, \`current_plan_id\` = ?, \`subscription_status\` = ?,
             \`subscription_start_date\` = ?, \`subscription_end_date\` = ?, \`grace_period_days\` = ?,
             \`user_limit_override\` = ?, \`storage_limit_mb_override\` = ?, \`enabled_modules_override_json\` = ?
         WHERE \`id\` = ?`,
        [
          updatedTenant.currentPlanId, updatedTenant.subscriptionStatus,
          toMysqlDatetime(updatedTenant.subscriptionStartDate), toMysqlDatetime(updatedTenant.subscriptionEndDate),
          updatedTenant.gracePeriodDays, updatedTenant.userLimitOverride, updatedTenant.storageLimitMbOverride,
          updatedTenant.enabledModulesOverride ? JSON.stringify(updatedTenant.enabledModulesOverride) : null,
          updatedTenant.id
        ]
      );
      await conn.query(
        `INSERT INTO \`saas_tenant_subscriptions\`
         (\`id\`, \`tenant_id\`, \`plan_id\`, \`plan_name\`, \`billing_cycle\`, \`action_type\`, \`amount\`, \`currency\`, \`start_date\`, \`end_date\`, \`grace_period_days\`, \`max_users\`, \`max_storage_mb\`, \`enabled_modules_json\`, \`status\`, \`created_by\`, \`notes\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
        [
          subId, tenant.id, plan.id, plan.name, plan.billingCycle, actionType, totalAmount, plan.currency,
          toMysqlDatetime(subRecord.startDate), toMysqlDatetime(subRecord.endDate), nextGrace,
          subRecord.maxUsers, subRecord.maxStorageMb, JSON.stringify(subRecord.enabledModules),
          subRecord.createdBy, subRecord.notes
        ]
      );
      await conn.query(
        `INSERT INTO \`saas_subscription_invoices\`
         (\`id\`, \`invoice_number\`, \`tenant_id\`, \`subscription_id\`, \`plan_name\`, \`billing_cycle\`, \`subtotal\`, \`gst_rate\`, \`gst_amount\`, \`total_amount\`, \`paid_amount\`, \`currency\`, \`status\`, \`issued_at\`, \`due_date\`, \`paid_at\`, \`notes\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invId, invNumber, tenant.id, subId, plan.name, plan.billingCycle, basePrice, gstRate, gstAmount,
          totalAmount, invoice.paidAmount, plan.currency, invoice.status,
          toMysqlDatetime(invoice.issuedAt), toMysqlDatetime(invoice.dueDate),
          invoice.paidAt ? toMysqlDatetime(invoice.paidAt) : null, invoice.notes
        ]
      );
      if (markPaid && totalAmount > 0) {
        await this.recordInvoicePayment({
          invoiceId: invId,
          amount: totalAmount,
          paymentMode: params.paymentMode || 'UPI',
          transactionRef: params.transactionRef || `TXN-${Date.now()}`,
          notes: `${actionType} payment`
        }, actor, conn);
      }

      await conn.commit();
      txStarted = false;
    } catch (err) {
      if (txStarted) {
        await conn.rollback().catch(() => {});
      }
      throw err;
    } finally {
      conn.release();
    }

    await this.appendAuditLog({
      actorScope: 'SAAS_OWNER',
      actorId: actor?.id || 'system',
      actorEmail: actor?.email || 'system@solarurja.com',
      tenantId: tenant.id,
      action: `SUBSCRIPTION_${actionType}`,
      resource: 'saas_tenant_subscriptions',
      details: { planId: plan.id, planName: plan.name, endDate: updatedTenant.subscriptionEndDate, totalAmount }
    });

    return { tenant: updatedTenant, subscription: this.evaluateSubscription(updatedTenant, plan), invoice };
  }

  public async cancelTenantSubscription(tenantId: string, reason?: string, actor?: SaasOwnerRecord | null): Promise<TenantRecord> {
    const pool = await this.requireRawPool();
    const existing = await this.getTenantBySubdomainOrId(tenantId);
    if (!existing) throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });

    const updated: TenantRecord = {
      ...existing,
      subscriptionStatus: 'CANCELLED',
      suspensionReason: reason || 'Subscription cancelled by SaaS Administrator',
      updatedAt: nowIso()
    };

    await pool.query(
      `UPDATE \`saas_tenants\` SET \`subscription_status\` = 'CANCELLED', \`suspension_reason\` = ? WHERE \`id\` = ?`,
      [updated.suspensionReason, updated.id]
    );

    await this.appendAuditLog({
      actorScope: 'SAAS_OWNER',
      actorId: actor?.id || 'system',
      actorEmail: actor?.email || 'system@solarurja.com',
      tenantId: updated.id,
      action: 'SUBSCRIPTION_CANCELLED',
      resource: 'saas_tenants',
      details: { reason: updated.suspensionReason }
    });
    return updated;
  }

  // ==========================================================
  // INVOICES, PAYMENTS, NOTIFICATIONS & DASHBOARD ANALYTICS
  // ==========================================================
  public async listInvoices(tenantId?: string): Promise<any[]> {
    const pool = await this.requireRawPool();
    const sql = tenantId
      ? `SELECT i.*, t.company_name, t.subdomain FROM \`saas_subscription_invoices\` i LEFT JOIN \`saas_tenants\` t ON t.id = i.tenant_id WHERE i.tenant_id = ? ORDER BY i.issued_at DESC`
      : `SELECT i.*, t.company_name, t.subdomain FROM \`saas_subscription_invoices\` i LEFT JOIN \`saas_tenants\` t ON t.id = i.tenant_id ORDER BY i.issued_at DESC`;
    const [rows]: any = await pool.query(sql, tenantId ? [tenantId] : []);
    return (rows || []).map((r: any) => ({
      id: r.id,
      invoiceNumber: r.invoice_number,
      tenantId: r.tenant_id,
      companyName: r.company_name || '',
      subdomain: r.subdomain || '',
      subscriptionId: r.subscription_id,
      planName: r.plan_name,
      billingCycle: r.billing_cycle,
      subtotal: Number(r.subtotal || 0),
      gstRate: Number(r.gst_rate || 0),
      gstAmount: Number(r.gst_amount || 0),
      totalAmount: Number(r.total_amount || 0),
      paidAmount: Number(r.paid_amount || 0),
      currency: r.currency || 'INR',
      status: r.status,
      issuedAt: r.issued_at ? new Date(r.issued_at).toISOString() : nowIso(),
      dueDate: r.due_date ? new Date(r.due_date).toISOString() : nowIso(),
      paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
      notes: r.notes || ''
    }));
  }

  public async listPayments(tenantId?: string): Promise<any[]> {
    const pool = await this.requireRawPool();
    const sql = tenantId
      ? `SELECT p.*, t.company_name, i.invoice_number FROM \`saas_subscription_payments\` p LEFT JOIN \`saas_tenants\` t ON t.id = p.tenant_id LEFT JOIN \`saas_subscription_invoices\` i ON i.id = p.invoice_id WHERE p.tenant_id = ? ORDER BY p.payment_date DESC`
      : `SELECT p.*, t.company_name, i.invoice_number FROM \`saas_subscription_payments\` p LEFT JOIN \`saas_tenants\` t ON t.id = p.tenant_id LEFT JOIN \`saas_subscription_invoices\` i ON i.id = p.invoice_id ORDER BY p.payment_date DESC`;
    const [rows]: any = await pool.query(sql, tenantId ? [tenantId] : []);
    return (rows || []).map((r: any) => ({
      id: r.id,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number || '',
      tenantId: r.tenant_id,
      companyName: r.company_name || '',
      amount: Number(r.amount || 0),
      paymentMode: r.payment_mode,
      transactionRef: r.transaction_ref || '',
      paymentDate: r.payment_date ? new Date(r.payment_date).toISOString() : nowIso(),
      recordedBy: r.recorded_by || '',
      notes: r.notes || ''
    }));
  }

  public async recordInvoicePayment(
    input: { invoiceId: string; amount: number; paymentMode?: string; transactionRef?: string; notes?: string },
    actor?: SaasOwnerRecord | null,
    existingConn?: mysql.PoolConnection
  ): Promise<{ invoice: any; payment: any }> {
    const amount = Number(input.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw Object.assign(new Error('Valid positive payment amount is required.'), { statusCode: 400 });
    }
    const pool = await this.requireRawPool();
    const conn = existingConn || await pool.getConnection();
    const ownTx = !existingConn;
    let txStarted = false;
    let payment: any;
    let tenantIdForInv = '';

    try {
      if (ownTx) {
        await conn.beginTransaction();
        txStarted = true;
      }

      const [invRows]: any = await conn.query(
        'SELECT * FROM `saas_subscription_invoices` WHERE `id` = ? LIMIT 1 FOR UPDATE',
        [input.invoiceId]
      );
      const inv = Array.isArray(invRows) && invRows.length > 0 ? invRows[0] : null;
      if (!inv) {
        throw Object.assign(new Error('SaaS invoice not found.'), { statusCode: 404 });
      }
      tenantIdForInv = inv.tenant_id;

      const paymentId = `spmt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      payment = {
        id: paymentId,
        invoiceId: inv.id,
        tenantId: inv.tenant_id,
        amount,
        paymentMode: String(input.paymentMode || 'UPI'),
        transactionRef: String(input.transactionRef || ''),
        paymentDate: nowIso(),
        recordedBy: actor?.email || 'saas-admin',
        notes: String(input.notes || '')
      };

      const nextPaid = Number((Number(inv.paid_amount || 0) + amount).toFixed(2));
      const nextStatus = nextPaid >= Number(inv.total_amount || 0) ? 'PAID' : 'PARTIAL';

      await conn.query(
        `INSERT INTO \`saas_subscription_payments\` (\`id\`, \`invoice_id\`, \`tenant_id\`, \`amount\`, \`payment_mode\`, \`transaction_ref\`, \`payment_date\`, \`recorded_by\`, \`notes\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [payment.id, payment.invoiceId, payment.tenantId, payment.amount, payment.paymentMode, payment.transactionRef, toMysqlDatetime(payment.paymentDate), payment.recordedBy, payment.notes]
      );
      await conn.query(
        `UPDATE \`saas_subscription_invoices\` SET \`paid_amount\` = ?, \`status\` = ?, \`paid_at\` = ? WHERE \`id\` = ?`,
        [nextPaid, nextStatus, nextStatus === 'PAID' ? toMysqlDatetime() : null, inv.id]
      );

      if (ownTx) {
        await conn.commit();
        txStarted = false;
      }
    } catch (err) {
      if (ownTx && txStarted) {
        await conn.rollback().catch(() => {});
      }
      throw err;
    } finally {
      if (ownTx) {
        conn.release();
      }
    }

    if (!existingConn) {
      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: actor?.id || 'system',
        actorEmail: actor?.email || 'system@solarurja.com',
        tenantId: tenantIdForInv,
        action: 'SUBSCRIPTION_PAYMENT_RECORDED',
        resource: 'saas_subscription_payments',
        details: { invoiceId: input.invoiceId, amount, paymentMode: payment.paymentMode }
      });
    }

    if (existingConn) {
      return { invoice: { id: input.invoiceId, tenantId: tenantIdForInv }, payment };
    }
    const updatedInvoices = await this.listInvoices(tenantIdForInv);
    return { invoice: updatedInvoices.find((i) => i.id === input.invoiceId) || { id: input.invoiceId, tenantId: tenantIdForInv }, payment };
  }

  public async getTenantUsageStats(tenantId: string): Promise<{
    usersCount: number;
    employeesCount: number;
    customersCount: number;
    projectsCount: number;
    leadsCount: number;
    invoicesCount: number;
    storageUsedBytes: number;
    storageUsedMb: number;
  }> {
    const uploadsBase = path.resolve(process.cwd(), 'uploads', 'tenants', tenantId);
    let uploadBytes = 0;
    try {
      if (fs.existsSync(uploadsBase)) {
        const walk = (dir: string) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(p);
            else uploadBytes += fs.statSync(p).size;
          }
        };
        walk(uploadsBase);
      }
    } catch {}

    const pool = await this.requireRawPool();
    const countQuery = async (table: string, extraWhere = ''): Promise<number> => {
      try {
        const [rows]: any = await pool.query(
          `SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE \`tenant_id\` = ? ${extraWhere}`,
          [tenantId]
        );
        return Number(rows?.[0]?.cnt || 0);
      } catch (err: any) {
        if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_BAD_FIELD_ERROR') {
          return 0;
        }
        throw err;
      }
    };

    const [usersCount, employeesCount, customersCount, projectsCount, leadsCount, invoicesCount] = await Promise.all([
      countQuery('solar_users', "AND `status` = 'ACTIVE'"),
      countQuery('solar_employee'),
      countQuery('solar_customers'),
      countQuery('solar_projects'),
      countQuery('solar_leads'),
      countQuery('solar_sales_invoices')
    ]);

    const totalRecords = usersCount + employeesCount + customersCount + projectsCount + leadsCount + invoicesCount;
    const estimatedBytes = uploadBytes + totalRecords * 4096;
    return {
      usersCount,
      employeesCount,
      customersCount,
      projectsCount,
      leadsCount,
      invoicesCount,
      storageUsedBytes: estimatedBytes,
      storageUsedMb: Number((estimatedBytes / (1024 * 1024)).toFixed(2))
    };
  }

  public async tenantHasUser(tenantId: string, userId?: string, email?: string): Promise<boolean> {
    const cleanId = String(userId || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanId && !cleanEmail) return false;
    const pool = await this.requireRawPool();
    const [rows]: any = await pool.query(
      'SELECT `id` FROM `solar_users` WHERE `tenant_id` = ? AND (`id` = ? OR LOWER(`email`) = ?) LIMIT 1',
      [tenantId, cleanId || '__none__', cleanEmail || '__none__']
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  public async runExpiryNotificationScan(): Promise<{ notificationsCreated: number; expiringSoon: number; expired: number }> {
    const pool = await this.requireRawPool();
    const tenants = await this.listTenants();
    const existingNotifications = await this.listNotifications();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const seenToday = new Set(
      existingNotifications
        .filter((n) => String(n.createdAt || '').slice(0, 10) === todayPrefix)
        .map((n) => `${n.tenantId}:${n.notificationType}`)
    );

    let notificationsCreated = 0;
    let expiringSoon = 0;
    let expired = 0;

    for (const t of tenants) {
      if (t.status === 'DEACTIVATED') continue;
      if (t.subscription.effectiveStatus === 'EXPIRED' || t.subscription.effectiveStatus === 'GRACE_PERIOD') {
        expired++;
        const notifType = t.subscription.effectiveStatus === 'GRACE_PERIOD' ? 'GRACE_PERIOD_ALERT' : 'SUBSCRIPTION_EXPIRED';
        const dedupKey = `${t.id}:${notifType}`;
        if (!seenToday.has(dedupKey)) {
          await this.createSaasNotification({
            tenantId: t.id,
            type: notifType,
            severity: t.subscription.effectiveStatus === 'EXPIRED' ? 'CRITICAL' : 'WARNING',
            title: t.subscription.effectiveStatus === 'GRACE_PERIOD'
              ? `Grace Period Active: ${t.companyName}`
              : `Subscription Expired: ${t.companyName}`,
            message: t.subscription.effectiveStatus === 'GRACE_PERIOD'
              ? `${t.companyName} (${t.subdomain}) is in grace period (${t.subscription.graceDaysRemaining} day(s) remaining).`
              : `${t.companyName} (${t.subdomain}) subscription expired and ERP access is now suspended pending renewal.`
          });
          seenToday.add(dedupKey);
          notificationsCreated++;
          await pool.query('UPDATE `saas_tenants` SET `expiry_notified_at` = NOW() WHERE `id` = ?', [t.id]).catch(() => {});
        }
      } else if (t.subscription.daysUntilExpiry <= 7 && t.subscription.daysUntilExpiry >= 0) {
        expiringSoon++;
        const dedupKey = `${t.id}:EXPIRY_REMINDER`;
        if (!seenToday.has(dedupKey)) {
          await this.createSaasNotification({
            tenantId: t.id,
            type: 'EXPIRY_REMINDER',
            severity: 'WARNING',
            title: `Renewal Due in ${t.subscription.daysUntilExpiry} Day(s): ${t.companyName}`,
            message: `${t.companyName} (${t.subscription.planName}) renews on ${t.subscriptionEndDate.slice(0, 10)}.`
          });
          seenToday.add(dedupKey);
          notificationsCreated++;
          await pool.query('UPDATE `saas_tenants` SET `expiry_notified_at` = NOW() WHERE `id` = ?', [t.id]).catch(() => {});
        }
      }
    }
    return { notificationsCreated, expiringSoon, expired };
  }

  public async exportTenantBackup(
    tenantId: string,
    actor?: SaasOwnerRecord | null
  ): Promise<Record<string, any>> {
    const pool = await this.requireRawPool();
    const tenant = await this.getTenantBySubdomainOrId(tenantId);
    if (!tenant) {
      throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });
    }

    const tables: Record<string, any[]> = {};
    const tableCounts: Record<string, number> = {};
    let totalRecords = 0;

    for (const tableName of ALL_SOLAR_ERP_TABLES) {
      if (tableName === 'solar_auth_sessions') continue;
      try {
        const [rows]: any = await pool.query(
          `SELECT * FROM \`${tableName}\` WHERE \`tenant_id\` = ?`,
          [tenant.id]
        );
        const list = Array.isArray(rows) ? rows : [];
        tables[tableName] = list;
        tableCounts[tableName] = list.length;
        totalRecords += list.length;
      } catch (err: any) {
        if (err?.code !== 'ER_NO_SUCH_TABLE' && err?.code !== 'ER_BAD_FIELD_ERROR') {
          throw err;
        }
      }
    }

    if (actor) {
      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: actor.id,
        actorEmail: actor.email,
        tenantId: tenant.id,
        action: 'TENANT_BACKUP_EXPORTED',
        resource: 'tenant_backups',
        details: { totalRecords, tablesExported: Object.keys(tables).length }
      });
    }

    return {
      format: 'solar-urja-tenant-backup-v1',
      engine: 'mysql',
      exportedAt: nowIso(),
      tenant: {
        id: tenant.id,
        tenantCode: tenant.tenantCode,
        companyName: tenant.companyName,
        subdomain: tenant.subdomain
      },
      tableCounts,
      totalRecords,
      tables
    };
  }

  public async restoreTenantBackup(
    tenantId: string,
    payload: any,
    actor?: SaasOwnerRecord | null
  ): Promise<{ restoredTables: number; totalRecords: number }> {
    const pool = await this.requireRawPool();
    const tenant = await this.getTenantBySubdomainOrId(tenantId);
    if (!tenant) {
      throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });
    }
    if (!payload || payload.format !== 'solar-urja-tenant-backup-v1' || !payload.tables || typeof payload.tables !== 'object') {
      throw Object.assign(new Error('Invalid backup format. Expected solar-urja-tenant-backup-v1 JSON with tables map.'), { statusCode: 400 });
    }

    let restoredTables = 0;
    let totalRecords = 0;
    const allowedSet = new Set(ALL_SOLAR_ERP_TABLES);
    const colRegex = /^[a-zA-Z0-9_]+$/;

    const conn = await pool.getConnection();
    let txStarted = false;
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      await conn.beginTransaction();
      txStarted = true;

      for (const tableName of ALL_SOLAR_ERP_TABLES) {
        if (tableName === 'solar_auth_sessions' || !allowedSet.has(tableName)) continue;
        const rows = payload.tables[tableName];
        if (!Array.isArray(rows)) continue;

        await conn.query(`DELETE FROM \`${tableName}\` WHERE \`tenant_id\` = ?`, [tenant.id]).catch(() => {});
        restoredTables++;

        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== 'object') continue;
          const forcedRow: Record<string, any> = { ...rawRow, tenant_id: tenant.id };
          const cols = Object.keys(forcedRow).filter((c) => colRegex.test(c));
          if (cols.length === 0) continue;

          const placeholders = cols.map(() => '?').join(', ');
          const colSql = cols.map((c) => `\`${c}\``).join(', ');
          const vals = cols.map((c) => {
            const v = forcedRow[c];
            if (v === undefined) return null;
            if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
              return toMysqlDatetime(v);
            }
            if (v && typeof v === 'object' && !Buffer.isBuffer(v)) {
              return JSON.stringify(v);
            }
            return v;
          });

          await conn.query(
            `INSERT INTO \`${tableName}\` (${colSql}) VALUES (${placeholders})`,
            vals
          );
          totalRecords++;
        }
      }

      await conn.commit();
      txStarted = false;
    } catch (err) {
      if (txStarted) {
        await conn.rollback().catch(() => {});
      }
      throw err;
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
      conn.release();
    }

    await this.appendAuditLog({
      actorScope: 'SAAS_OWNER',
      actorId: actor?.id || 'system',
      actorEmail: actor?.email || 'system@solarurja.com',
      tenantId: tenant.id,
      action: 'TENANT_BACKUP_RESTORED',
      resource: 'tenant_backups',
      details: { restoredTables, totalRecords }
    });

    return { restoredTables, totalRecords };
  }

  public async getDashboardSummary(): Promise<any> {
    const [tenants, plans, invoices, payments, notifications, tickets] = await Promise.all([
      this.listTenants(),
      this.listPlans(),
      this.listInvoices(),
      this.listPayments(),
      this.listNotifications(),
      this.listSupportTickets()
    ]);

    const totalRevenue = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const pendingReceivables = invoices
      .filter((i) => i.status !== 'PAID')
      .reduce((sum, i) => sum + Math.max(0, Number(i.totalAmount || 0) - Number(i.paidAmount || 0)), 0);

    let estimatedMrr = 0;
    for (const t of tenants) {
      if (!t.subscription.accessAllowed) continue;
      const plan = plans.find((p) => p.id === t.currentPlanId);
      if (!plan || plan.price <= 0) continue;
      const months = Math.max(1, Math.round(plan.durationDays / 30));
      estimatedMrr += plan.price / months;
    }

    const activeCount = tenants.filter((t) => t.subscription.effectiveStatus === 'ACTIVE').length;
    const trialCount = tenants.filter((t) => t.subscription.effectiveStatus === 'TRIAL').length;
    const graceCount = tenants.filter((t) => t.subscription.effectiveStatus === 'GRACE_PERIOD').length;
    const suspendedCount = tenants.filter((t) => ['SUSPENDED', 'DEACTIVATED', 'CANCELLED'].includes(t.subscription.effectiveStatus)).length;
    const expiredCount = tenants.filter((t) => t.subscription.effectiveStatus === 'EXPIRED').length;
    const upcomingRenewals = tenants
      .filter((t) => t.subscription.daysUntilExpiry <= 15 && t.subscription.daysUntilExpiry >= -7)
      .slice(0, 10);

    return {
      metrics: {
        totalTenants: tenants.length,
        activeTenants: activeCount,
        trialTenants: trialCount,
        gracePeriodTenants: graceCount,
        suspendedTenants: suspendedCount,
        expiredTenants: expiredCount,
        inactiveTenants: suspendedCount + expiredCount,
        totalCollectedRevenue: Number(totalRevenue.toFixed(2)),
        pendingReceivables: Number(pendingReceivables.toFixed(2)),
        estimatedMrr: Number(estimatedMrr.toFixed(2)),
        openSupportTickets: tickets.filter((tk) => tk.status !== 'RESOLVED' && tk.status !== 'CLOSED').length,
        unreadNotifications: notifications.filter((n) => !n.isRead).length
      },
      upcomingRenewals,
      recentInvoices: invoices.slice(0, 8),
      recentNotifications: notifications.slice(0, 10),
      plansCount: plans.length
    };
  }

  public async appendAuditLog(entry: {
    actorScope: 'SAAS_OWNER' | 'TENANT_USER';
    actorId: string;
    actorEmail: string;
    tenantId?: string | null;
    action: string;
    resource: string;
    details?: any;
    ipAddress?: string;
  }): Promise<void> {
    const id = `aud-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const detailsJson = entry.details ? JSON.stringify(entry.details) : null;
    const pool = dbManager.getRawPool();
    if (!pool) return;
    await pool.query(
      `INSERT INTO \`saas_tenant_audit_logs\` (\`id\`, \`actor_scope\`, \`actor_id\`, \`actor_email\`, \`tenant_id\`, \`action\`, \`resource\`, \`details_json\`, \`ip_address\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, entry.actorScope, entry.actorId, entry.actorEmail, entry.tenantId || null, entry.action, entry.resource, detailsJson, entry.ipAddress || null]
    ).catch(() => {});
  }

  public async listAuditLogs(tenantId?: string, limit = 100): Promise<any[]> {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const pool = await this.requireRawPool();
    const sql = tenantId
      ? 'SELECT * FROM `saas_tenant_audit_logs` WHERE `tenant_id` = ? ORDER BY `created_at` DESC LIMIT ?'
      : 'SELECT * FROM `saas_tenant_audit_logs` ORDER BY `created_at` DESC LIMIT ?';
    const [rows]: any = await pool.query(sql, tenantId ? [tenantId, safeLimit] : [safeLimit]);
    return (rows || []).map((r: any) => ({
      id: r.id,
      actorScope: r.actor_scope,
      actorId: r.actor_id,
      actorEmail: r.actor_email,
      tenantId: r.tenant_id,
      action: r.action,
      resource: r.resource,
      details: r.details_json ? (() => { try { return JSON.parse(r.details_json); } catch { return r.details_json; } })() : null,
      ipAddress: r.ip_address,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : nowIso()
    }));
  }

  public async createSaasNotification(input: { tenantId: string; type: string; severity?: string; title: string; message: string }): Promise<any> {
    const pool = await this.requireRawPool();
    const notif = {
      id: `sntf-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      tenantId: input.tenantId,
      notificationType: input.type,
      severity: input.severity || 'INFO',
      title: input.title,
      message: input.message,
      isRead: false,
      createdAt: nowIso()
    };
    await pool.query(
      'INSERT INTO `saas_notifications` (`id`, `tenant_id`, `notification_type`, `severity`, `title`, `message`, `is_read`) VALUES (?, ?, ?, ?, ?, ?, 0)',
      [notif.id, notif.tenantId, notif.notificationType, notif.severity, notif.title, notif.message]
    ).catch(() => {});
    return notif;
  }

  public async listNotifications(): Promise<any[]> {
    const pool = await this.requireRawPool();
    const [rows]: any = await pool.query(
      'SELECT n.*, t.company_name, t.subdomain FROM `saas_notifications` n LEFT JOIN `saas_tenants` t ON t.id = n.tenant_id ORDER BY n.created_at DESC LIMIT 100'
    );
    return (rows || []).map((r: any) => ({
      id: r.id,
      tenantId: r.tenant_id,
      companyName: r.company_name || '',
      subdomain: r.subdomain || '',
      notificationType: r.notification_type,
      severity: r.severity,
      title: r.title,
      message: r.message,
      isRead: r.is_read === 1 || r.is_read === true,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : nowIso()
    }));
  }

  public async markNotificationRead(id: string): Promise<void> {
    const pool = await this.requireRawPool();
    await pool.query('UPDATE `saas_notifications` SET `is_read` = 1 WHERE `id` = ?', [id]);
  }

  // ==========================================================
  // CENTRALIZED SUPPORT TICKETS (TENANT <-> SAAS OWNER)
  // ==========================================================
  public async listSupportTickets(tenantId?: string): Promise<any[]> {
    const pool = await this.requireRawPool();
    const sql = tenantId
      ? 'SELECT * FROM `saas_support_tickets` WHERE `tenant_id` = ? ORDER BY `created_at` DESC'
      : 'SELECT * FROM `saas_support_tickets` ORDER BY `created_at` DESC';
    const [rows]: any = await pool.query(sql, tenantId ? [tenantId] : []);
    return (rows || []).map((r: any) => ({
      id: r.id,
      ticketCode: r.ticket_code,
      tenantId: r.tenant_id,
      companyName: r.company_name,
      raisedByName: r.raised_by_name,
      raisedByEmail: r.raised_by_email,
      subject: r.subject,
      description: r.description,
      category: r.category,
      priority: r.priority,
      status: r.status,
      adminNotes: r.admin_notes || '',
      resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : nowIso(),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : nowIso()
    }));
  }

  public async createSupportTicket(input: {
    tenantId: string;
    raisedByName: string;
    raisedByEmail: string;
    subject: string;
    description: string;
    category?: string;
    priority?: string;
  }): Promise<any> {
    const pool = await this.requireRawPool();
    const subject = String(input.subject || '').trim();
    const description = String(input.description || '').trim();
    if (!subject || !description) {
      throw Object.assign(new Error('Ticket subject and description are required.'), { statusCode: 400 });
    }
    const tenant = await this.getTenantBySubdomainOrId(input.tenantId);
    const ticket = {
      id: `stkt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      ticketCode: `SUP-${Math.floor(10000 + Math.random() * 90000)}`,
      tenantId: input.tenantId,
      companyName: tenant?.companyName || '',
      raisedByName: String(input.raisedByName || 'Tenant Admin'),
      raisedByEmail: String(input.raisedByEmail || ''),
      subject,
      description,
      category: String(input.category || 'GENERAL').toUpperCase(),
      priority: String(input.priority || 'MEDIUM').toUpperCase(),
      status: 'OPEN',
      adminNotes: '',
      resolvedAt: null,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };

    await pool.query(
      `INSERT INTO \`saas_support_tickets\` (\`id\`, \`ticket_code\`, \`tenant_id\`, \`company_name\`, \`raised_by_name\`, \`raised_by_email\`, \`subject\`, \`description\`, \`category\`, \`priority\`, \`status\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
      [ticket.id, ticket.ticketCode, ticket.tenantId, ticket.companyName, ticket.raisedByName, ticket.raisedByEmail, ticket.subject, ticket.description, ticket.category, ticket.priority]
    );
    return ticket;
  }

  public async updateSupportTicket(id: string, updates: { status?: string; adminNotes?: string; priority?: string }, actor?: SaasOwnerRecord): Promise<any> {
    const pool = await this.requireRawPool();
    const tickets = await this.listSupportTickets();
    const existing = tickets.find((t) => t.id === id);
    if (!existing) throw Object.assign(new Error('Support ticket not found.'), { statusCode: 404 });

    const nextStatus = updates.status ? String(updates.status).toUpperCase() : existing.status;
    const resolvedAt = nextStatus === 'RESOLVED' || nextStatus === 'CLOSED' ? nowIso() : existing.resolvedAt;
    const updated = {
      ...existing,
      status: nextStatus,
      priority: updates.priority ? String(updates.priority).toUpperCase() : existing.priority,
      adminNotes: updates.adminNotes !== undefined ? String(updates.adminNotes) : existing.adminNotes,
      resolvedAt,
      updatedAt: nowIso()
    };

    await pool.query(
      'UPDATE `saas_support_tickets` SET `status` = ?, `priority` = ?, `admin_notes` = ?, `resolved_at` = ? WHERE `id` = ?',
      [updated.status, updated.priority, updated.adminNotes, updated.resolvedAt ? toMysqlDatetime(updated.resolvedAt) : null, updated.id]
    );

    if (actor) {
      await this.appendAuditLog({
        actorScope: 'SAAS_OWNER',
        actorId: actor.id,
        actorEmail: actor.email,
        tenantId: updated.tenantId,
        action: 'SUPPORT_TICKET_UPDATED',
        resource: 'saas_support_tickets',
        details: { ticketCode: updated.ticketCode, status: updated.status }
      });
    }
    return updated;
  }

  public async listSubscriptionsHistory(tenantId?: string): Promise<any[]> {
    const pool = await this.requireRawPool();
    const sql = tenantId
      ? 'SELECT * FROM `saas_tenant_subscriptions` WHERE `tenant_id` = ? ORDER BY `created_at` DESC'
      : 'SELECT * FROM `saas_tenant_subscriptions` ORDER BY `created_at` DESC LIMIT 200';
    const [rows]: any = await pool.query(sql, tenantId ? [tenantId] : []);
    return (rows || []).map((r: any) => ({
      id: r.id,
      tenantId: r.tenant_id,
      planId: r.plan_id,
      planName: r.plan_name,
      billingCycle: r.billing_cycle,
      actionType: r.action_type,
      amount: Number(r.amount || 0),
      currency: r.currency || 'INR',
      startDate: r.start_date ? new Date(r.start_date).toISOString() : nowIso(),
      endDate: r.end_date ? new Date(r.end_date).toISOString() : nowIso(),
      gracePeriodDays: Number(r.grace_period_days ?? 7),
      maxUsers: Number(r.max_users || 15),
      maxStorageMb: Number(r.max_storage_mb || 2048),
      enabledModules: safeJsonArray(r.enabled_modules_json, [...ALL_ERP_MODULES]),
      status: r.status,
      createdBy: r.created_by || '',
      notes: r.notes || '',
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : nowIso()
    }));
  }
}

export const saasService = SaasService.getInstance();
