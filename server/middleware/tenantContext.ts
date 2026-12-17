import { NextFunction, Request, Response } from 'express';
import {
  DEFAULT_TENANT_ID,
  runWithTenantContext
} from '../utils/tenantRequestContext';
import { PortalResolution, SaasOwnerRecord, saasService } from '../services/saasService';

export interface RequestWithTenant extends Request {
  portalContext?: PortalResolution;
  saasOwner?: SaasOwnerRecord;
}

export function extractSaasOwnerToken(req: Request): string | null {
  if (req.cookies && req.cookies.solarurja_saas_session) {
    const val = String(req.cookies.solarurja_saas_session).trim();
    if (val && val !== 'null' && val !== 'undefined') return val;
  }
  if (req.cookies && req.cookies.solarurja_saas_session_lax) {
    const val = String(req.cookies.solarurja_saas_session_lax).trim();
    if (val && val !== 'null' && val !== 'undefined') return val;
  }
  if (req.headers.cookie) {
    const m1 = req.headers.cookie.match(/(?:^|;\s*)solarurja_saas_session=([^;]*)/);
    if (m1?.[1]) {
      const dec = decodeURIComponent(m1[1].trim());
      if (dec && dec !== 'null' && dec !== 'undefined') return dec;
    }
    const m2 = req.headers.cookie.match(/(?:^|;\s*)solarurja_saas_session_lax=([^;]*)/);
    if (m2?.[1]) {
      const dec = decodeURIComponent(m2[1].trim());
      if (dec && dec !== 'null' && dec !== 'undefined') return dec;
    }
  }
  const authHeader = req.headers.authorization;
  if (authHeader) {
    const h = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
    if (h && h !== 'null' && h !== 'undefined') return h;
  }
  const xSaas = req.headers['x-saas-token'];
  if (typeof xSaas === 'string' && xSaas.trim()) return xSaas.trim();
  return null;
}

export function extractTenantToken(req: Request): string | null {
  const cookieKeys = [
    'solarurja_tenant_session',
    'solarurja_tenant_session_lax',
    'rejoysolar_session',
    'rejoysolar_session_lax'
  ];
  for (const key of cookieKeys) {
    const val = req.cookies?.[key];
    if (val) {
      const clean = String(val).trim();
      if (clean && clean !== 'null' && clean !== 'undefined') return clean;
    }
  }
  if (req.headers.cookie) {
    for (const key of [...cookieKeys, 'rejoysolar_auth_token']) {
      const regex = new RegExp(`(?:^|;\\s*)${key}=([^;]*)`);
      const m = req.headers.cookie.match(regex);
      if (m?.[1]) {
        const dec = decodeURIComponent(m[1].trim());
        if (dec && dec !== 'null' && dec !== 'undefined') return dec;
      }
    }
  }
  const authHeader = req.headers.authorization;
  if (authHeader) {
    const h = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
    if (h && h !== 'null' && h !== 'undefined') return h;
  }
  const xAuth = (req.headers['x-auth-token'] as string) || (req.headers['x-session-token'] as string);
  if (xAuth && typeof xAuth === 'string') {
    const val = xAuth.trim();
    if (val && val !== 'null' && val !== 'undefined') return val;
  }
  return null;
}

/**
 * Resolves the active portal (SAAS_MAIN vs TENANT) from Host subdomain or preview slug,
 * and binds all downstream async operations inside AsyncLocalStorage tenant context.
 */
export async function portalContextMiddleware(req: RequestWithTenant, res: Response, next: NextFunction): Promise<void> {
  try {
    const portalContext = await saasService.resolvePortalContext(req);
    req.portalContext = portalContext;
    res.setHeader('X-SolarUrja-Portal', portalContext.portalMode);

    const boundTenantId = portalContext.portalMode === 'TENANT' && portalContext.found && portalContext.tenantId
      ? portalContext.tenantId
      : DEFAULT_TENANT_ID;

    runWithTenantContext(
      {
        tenantId: boundTenantId,
        subdomain: portalContext.subdomain,
        portalMode: portalContext.portalMode
      },
      () => next()
    );
  } catch (err: any) {
    const url = String(req.originalUrl || req.url || '');
    const isHealthOrSpa =
      url.startsWith('/api/health') ||
      url.startsWith('/api/status') ||
      (!url.startsWith('/api') && !url.startsWith('/auth') && !url.startsWith('/accounting') && !url.startsWith('/uploads'));

    if (isHealthOrSpa) {
      req.portalContext = {
        portalMode: 'SAAS_MAIN',
        found: true,
        mainDomain: saasService.getMainDomain(),
        subdomain: 'saas'
      };
      runWithTenantContext(
        {
          tenantId: DEFAULT_TENANT_ID,
          subdomain: 'saas',
          portalMode: 'SAAS_MAIN'
        },
        () => next()
      );
      return;
    }
    next(err);
  }
}

export async function requireSaasOwner(req: RequestWithTenant, res: Response, next: NextFunction): Promise<void> {
  try {
    if (req.portalContext?.portalMode === 'TENANT') {
      res.status(403).json({
        success: false,
        code: 'SAAS_PORTAL_ONLY',
        message: 'Central SaaS administration APIs are restricted to the main Solar Urja SaaS domain.'
      });
      return;
    }

    const token = extractSaasOwnerToken(req);
    if (!token) {
      res.status(401).json({
        success: false,
        code: 'SAAS_AUTH_REQUIRED',
        message: 'SaaS Owner authentication required.'
      });
      return;
    }

    const check = await saasService.validateOwnerSession(token);
    if (!check.valid || !check.owner) {
      res.status(401).json({
        success: false,
        code: 'SAAS_SESSION_INVALID',
        message: 'SaaS Owner session expired or invalid.'
      });
      return;
    }

    req.saasOwner = check.owner;
    next();
  } catch (err: any) {
    const errCode = String(err?.code || '').toUpperCase();
    const isUnavailable =
      errCode === 'DB_UNAVAILABLE' ||
      err?.statusCode === 503 ||
      err?.name === 'DbConnectionError' ||
      ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST'].includes(errCode);
    res.status(isUnavailable ? 503 : 500).json({
      success: false,
      code: isUnavailable ? 'DB_UNAVAILABLE' : 'SAAS_AUTH_ERROR',
      message: isUnavailable
        ? 'MySQL database connection is unavailable.'
        : 'Failed to validate SaaS Owner session.'
    });
  }
}

export function assertValidTenantPortal(req: RequestWithTenant, res: Response): boolean {
  const ctx = req.portalContext;
  if (!ctx || ctx.portalMode !== 'TENANT') {
    res.status(403).json({
      success: false,
      code: 'TENANT_SUBDOMAIN_REQUIRED',
      message: 'This ERP endpoint must be accessed from an active tenant subdomain workspace.'
    });
    return false;
  }
  if (!ctx.found || !ctx.tenant) {
    res.status(404).json({
      success: false,
      code: 'TENANT_NOT_FOUND',
      message: `No Solar Urja ERP workspace exists for "${ctx.requestedSubdomain || 'unknown'}".`
    });
    return false;
  }
  return true;
}

export function assertActiveTenantSubscription(req: RequestWithTenant, res: Response): boolean {
  if (!assertValidTenantPortal(req, res)) return false;
  const sub = req.portalContext?.subscription;
  if (!sub || !sub.accessAllowed) {
    res.status(403).json({
      success: false,
      code: sub?.blockCode || 'SUBSCRIPTION_INACTIVE',
      message: sub?.blockMessage || 'Tenant subscription is inactive or expired.',
      subscription: sub || null
    });
    return false;
  }
  return true;
}

export function requireActiveTenantSubscription(req: RequestWithTenant, res: Response, next: NextFunction): void {
  if (!assertActiveTenantSubscription(req, res)) return;
  next();
}

export function requireModuleAccess(moduleKey: string) {
  return (req: RequestWithTenant, res: Response, next: NextFunction): void => {
    const sub = req.portalContext?.subscription;
    if (!sub || !sub.accessAllowed) {
      res.status(403).json({
        success: false,
        code: sub?.blockCode || 'SUBSCRIPTION_INACTIVE',
        message: sub?.blockMessage || 'Subscription inactive.'
      });
      return;
    }
    const enabled = sub.limits?.enabledModules || [];
    if (!enabled.includes(moduleKey)) {
      res.status(403).json({
        success: false,
        code: 'MODULE_NOT_IN_PLAN',
        module: moduleKey,
        message: `The "${moduleKey}" ERP module is not included in your active "${sub.planName}" subscription plan.`
      });
      return;
    }
    next();
  };
}

export async function enforceTenantUserLimit(req: RequestWithTenant, res: Response, next: NextFunction): Promise<void> {
  try {
    const ctx = req.portalContext;
    if (!ctx || ctx.portalMode !== 'TENANT' || !ctx.tenantId || !ctx.subscription) {
      next();
      return;
    }
    // Updates to existing users in this tenant do not consume a new seat
    let isCreate = req.method === 'POST';
    if (req.method !== 'POST' && req.body?.id) {
      isCreate = false;
    } else if (req.body?.id) {
      const alreadyExists = await saasService.tenantHasUser(ctx.tenantId, String(req.body.id), req.body?.email ? String(req.body.email) : undefined);
      if (alreadyExists) isCreate = false;
    }
    if (!isCreate) {
      next();
      return;
    }
    const maxUsers = Math.max(1, Number(ctx.subscription.limits.maxUsers || 15));
    const stats = await saasService.getTenantUsageStats(ctx.tenantId);
    if (stats.usersCount >= maxUsers) {
      res.status(403).json({
        success: false,
        code: 'PLAN_USER_LIMIT_REACHED',
        currentUsers: stats.usersCount,
        maxUsers,
        message: `User limit reached (${stats.usersCount}/${maxUsers}) on your "${ctx.subscription.planName}" plan. Upgrade your subscription to add more users.`
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function assertTenantStorageLimit(tenantId: string, additionalBytes = 0): Promise<void> {
  const tenant = await saasService.getTenantBySubdomainOrId(tenantId);
  if (!tenant) return;
  const plans = await saasService.listPlans();
  const plan = plans.find((p) => p.id === tenant.currentPlanId) || null;
  const sub = saasService.evaluateSubscription(tenant, plan);
  const maxBytes = Math.max(50, Number(sub.limits.maxStorageMb || 2048)) * 1024 * 1024;
  const usage = await saasService.getTenantUsageStats(tenantId);
  if (usage.storageUsedBytes + Math.max(0, additionalBytes) > maxBytes) {
    throw Object.assign(
      new Error(`Tenant storage quota exceeded (${usage.storageUsedMb} MB / ${sub.limits.maxStorageMb} MB on ${sub.planName}). Upgrade your plan to upload more files.`),
      { statusCode: 403, code: 'PLAN_STORAGE_LIMIT_REACHED' }
    );
  }
}
