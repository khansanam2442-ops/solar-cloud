import { Request, Response, NextFunction } from 'express';
import mysql from 'mysql2/promise';
import {
  getActiveTenantEntitlements,
  isMultiTenantEnabled,
  TenantEntitlements
} from './tenantContext';

const PATH_MODULE_RULES: Array<{ prefix: string; moduleKey: string; featureKey?: string }> = [
  { prefix: '/customers', moduleKey: 'crm' },
  { prefix: '/leads', moduleKey: 'crm' },
  { prefix: '/quotations', moduleKey: 'crm' },
  { prefix: '/projects', moduleKey: 'projects' },
  { prefix: '/stages', moduleKey: 'projects' },
  { prefix: '/project-assignments', moduleKey: 'projects' },
  { prefix: '/surveys', moduleKey: 'survey' },
  { prefix: '/workforce', moduleKey: 'live_tracking' },
  { prefix: '/vendor-sales-invoices', moduleKey: 'inventory', featureKey: 'inventory.vendor_sales_invoices' },
  { prefix: '/products', moduleKey: 'inventory' },
  { prefix: '/vendors', moduleKey: 'inventory' },
  { prefix: '/purchase-orders', moduleKey: 'inventory' },
  { prefix: '/boms', moduleKey: 'inventory' },
  { prefix: '/sales-invoices', moduleKey: 'inventory' },
  { prefix: '/sales-returns', moduleKey: 'inventory' },
  { prefix: '/purchase-returns', moduleKey: 'inventory' },
  { prefix: '/warehouses', moduleKey: 'inventory' },
  { prefix: '/stock', moduleKey: 'inventory' },
  { prefix: '/payments', moduleKey: 'finance' },
  { prefix: '/expenses', moduleKey: 'finance' },
  { prefix: '/accounting', moduleKey: 'finance' },
  { prefix: '/tally', moduleKey: 'finance' },
  { prefix: '/employees', moduleKey: 'hrms' },
  { prefix: '/employee', moduleKey: 'hrms' },
  { prefix: '/attendance', moduleKey: 'hrms' },
  { prefix: '/leaves', moduleKey: 'hrms' },
  { prefix: '/holidays', moduleKey: 'hrms' },
  { prefix: '/payslips', moduleKey: 'hrms' },
  { prefix: '/service', moduleKey: 'service' },
  { prefix: '/amc', moduleKey: 'service' },
  { prefix: '/reports', moduleKey: 'reports' },
  { prefix: '/users', moduleKey: 'users' },
  { prefix: '/settings', moduleKey: 'settings' },
  { prefix: '/acl', moduleKey: 'settings' },
  { prefix: '/email', moduleKey: 'settings' }
];

const COLLECTION_TO_MODULE: Record<string, { moduleKey: string; featureKey?: string }> = {
  leads: { moduleKey: 'crm' },
  solar_leads: { moduleKey: 'crm' },
  customers: { moduleKey: 'crm' },
  solar_customers: { moduleKey: 'crm' },
  quotations: { moduleKey: 'crm' },
  solar_quotations: { moduleKey: 'crm' },
  projects: { moduleKey: 'projects' },
  solar_projects: { moduleKey: 'projects' },
  stages: { moduleKey: 'projects' },
  solar_project_stages: { moduleKey: 'projects' },
  surveys: { moduleKey: 'survey' },
  solar_site_surveys: { moduleKey: 'survey' },
  payments: { moduleKey: 'finance' },
  solar_payments: { moduleKey: 'finance' },
  expenses: { moduleKey: 'finance' },
  solar_expenses: { moduleKey: 'finance' },
  employees: { moduleKey: 'hrms' },
  employee: { moduleKey: 'hrms' },
  solar_employees: { moduleKey: 'hrms' },
  solar_employee: { moduleKey: 'hrms' },
  attendance: { moduleKey: 'hrms' },
  solar_attendance: { moduleKey: 'hrms' },
  payslips: { moduleKey: 'hrms' },
  solar_payslips: { moduleKey: 'hrms' },
  holidays: { moduleKey: 'hrms' },
  solar_holidays: { moduleKey: 'hrms' },
  products: { moduleKey: 'inventory' },
  solar_products: { moduleKey: 'inventory' },
  vendors: { moduleKey: 'inventory' },
  solar_vendors: { moduleKey: 'inventory' },
  purchase_orders: { moduleKey: 'inventory' },
  solar_purchase_orders: { moduleKey: 'inventory' },
  boms: { moduleKey: 'inventory' },
  solar_boms: { moduleKey: 'inventory' },
  sales_invoices: { moduleKey: 'inventory' },
  solar_sales_invoices: { moduleKey: 'inventory' },
  vendor_sales_invoices: { moduleKey: 'inventory', featureKey: 'inventory.vendor_sales_invoices' },
  solar_vendor_sales_invoices: { moduleKey: 'inventory', featureKey: 'inventory.vendor_sales_invoices' },
  warehouses: { moduleKey: 'inventory' },
  solar_warehouses: { moduleKey: 'inventory' },
  service_tickets: { moduleKey: 'service' },
  solar_service_tickets: { moduleKey: 'service' },
  amc_contracts: { moduleKey: 'service' },
  solar_amc_contracts: { moduleKey: 'service' },
  users: { moduleKey: 'users' },
  solar_users: { moduleKey: 'users' },
  settings: { moduleKey: 'settings' },
  acl_config: { moduleKey: 'settings' },
  solar_acl_config: { moduleKey: 'settings' },
  solar_system_settings: { moduleKey: 'settings' }
};

function isPublicOrControlRoute(path: string): boolean {
  const clean = path.toLowerCase();
  return (
    clean === '/health' ||
    clean === '/status' ||
    clean === '/status.php' ||
    clean === '/tenant/context' ||
    clean.startsWith('/auth/me') ||
    clean.startsWith('/auth/verify') ||
    clean.startsWith('/auth/logout') ||
    clean.startsWith('/auth/login') ||
    clean.startsWith('/auth/registration-status')
  );
}

export function enforceTenantAccessMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!isMultiTenantEnabled()) {
    return next();
  }

  const resolvedTenant = (req as any).resolvedTenant as TenantEntitlements | undefined;
  const activeTenant = getActiveTenantEntitlements();

  if (resolvedTenant && !resolvedTenant.isAllowedAccess) {
    return res.status(402).json({
      success: false,
      code: 'SUBSCRIPTION_SUSPENDED',
      subscriptionStatus: resolvedTenant.subscriptionStatus,
      message: resolvedTenant.accessDeniedReason || 'Organization subscription has expired or is suspended. Please renew to restore ERP access.'
    });
  }

  if (isPublicOrControlRoute(req.path)) {
    return next();
  }

  if (!activeTenant) {
    return res.status(400).json({
      success: false,
      code: 'TENANT_WORKSPACE_REQUIRED',
      message: 'Organization workspace could not be resolved. Sign in using your Organization Workspace Code or custom domain.'
    });
  }

  return next();
}

export function enforcePackageModuleMiddleware(req: Request, res: Response, next: NextFunction) {
  const tenant = getActiveTenantEntitlements();
  if (!tenant) return next();

  const reqPath = req.path.toLowerCase();

  // Check /sync/push collection target
  if (reqPath === '/sync/push' && req.body?.collection) {
    const colKey = String(req.body.collection).trim().toLowerCase();
    const mapping = COLLECTION_TO_MODULE[colKey];
    if (mapping) {
      if (!tenant.enabledModules.includes(mapping.moduleKey)) {
        return res.status(403).json({
          success: false,
          code: 'PACKAGE_MODULE_RESTRICTED',
          module: mapping.moduleKey,
          message: `The "${mapping.moduleKey}" module is not included in your current ${tenant.packageName} subscription plan.`
        });
      }
      if (mapping.featureKey && tenant.enabledFeatures.length > 0 && !tenant.enabledFeatures.includes(mapping.featureKey)) {
        return res.status(403).json({
          success: false,
          code: 'PACKAGE_FEATURE_RESTRICTED',
          feature: mapping.featureKey,
          message: `This feature (${mapping.featureKey}) requires a higher subscription package.`
        });
      }
    }
    return next();
  }

  for (const rule of PATH_MODULE_RULES) {
    if (reqPath === rule.prefix || reqPath.startsWith(`${rule.prefix}/`)) {
      if (!tenant.enabledModules.includes(rule.moduleKey)) {
        return res.status(403).json({
          success: false,
          code: 'PACKAGE_MODULE_RESTRICTED',
          module: rule.moduleKey,
          message: `The "${rule.moduleKey}" module is disabled for your current ${tenant.packageName} plan.`
        });
      }
      if (rule.featureKey && tenant.enabledFeatures.length > 0 && !tenant.enabledFeatures.includes(rule.featureKey)) {
        return res.status(403).json({
          success: false,
          code: 'PACKAGE_FEATURE_RESTRICTED',
          feature: rule.featureKey,
          message: `The requested feature is not enabled in your ${tenant.packageName} subscription.`
        });
      }
      break;
    }
  }

  return next();
}

export async function checkTenantUserQuota(pool: mysql.Pool | null, existingUserId?: string): Promise<{ allowed: boolean; currentUsers: number; maxUsers: number; message?: string }> {
  const tenant = getActiveTenantEntitlements();
  if (!tenant || !pool) {
    return { allowed: true, currentUsers: 0, maxUsers: 99999 };
  }

  // If updating an existing active user, do not block
  if (existingUserId) {
    try {
      const [existing]: any = await pool.query("SELECT id FROM `solar_users` WHERE id = ? AND status = 'ACTIVE' LIMIT 1", [existingUserId]);
      if (Array.isArray(existing) && existing.length > 0) {
        return { allowed: true, currentUsers: 0, maxUsers: tenant.maxUsers };
      }
    } catch {}
  }

  const [rows]: any = await pool.query("SELECT COUNT(*) AS cnt FROM `solar_users` WHERE `status` = 'ACTIVE'");
  const currentUsers = Number(rows?.[0]?.cnt || 0);
  if (currentUsers >= tenant.maxUsers) {
    return {
      allowed: false,
      currentUsers,
      maxUsers: tenant.maxUsers,
      message: `User quota reached (${currentUsers}/${tenant.maxUsers} active users allowed on ${tenant.packageName}). Upgrade your subscription package to add more users.`
    };
  }
  return { allowed: true, currentUsers, maxUsers: tenant.maxUsers };
}
