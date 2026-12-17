import { Router, Request, Response } from 'express';
import { authRateLimiter, scrubClientErrorMessage } from '../middleware/security';
import { authService } from '../services/authService';
import { ALL_ERP_MODULES, saasService } from '../services/saasService';
import { extractSaasOwnerToken, RequestWithTenant, requireSaasOwner } from '../middleware/tenantContext';

export const saasRouter = Router();

function sendSaasError(res: Response, err: any, fallback: string) {
  const errCode = String(err?.code || '').toUpperCase();
  const isDbUnavailable =
    errCode === 'DB_UNAVAILABLE' ||
    err?.statusCode === 503 ||
    err?.name === 'DbConnectionError' ||
    ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST'].includes(errCode);

  const status = isDbUnavailable
    ? 503
    : typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 500;
  const safeMsg = isDbUnavailable
    ? 'MySQL database connection is unavailable. Please verify database connectivity and retry.'
    : scrubClientErrorMessage(err, fallback, status);
  res.status(status).json({
    success: false,
    code: isDbUnavailable ? 'DB_UNAVAILABLE' : (err?.code || 'SAAS_ERROR'),
    dbConnected: !isDbUnavailable,
    message: safeMsg,
    error: safeMsg
  });
}

// Restrict SaaS routes away from tenant subdomains (must be accessed on main domain)
saasRouter.use((req: RequestWithTenant, res: Response, next) => {
  if (req.method === 'OPTIONS') return next();
  if (req.portalContext?.portalMode === 'TENANT') {
    res.status(403).json({
      success: false,
      code: 'SAAS_PORTAL_ONLY',
      message: 'Central SaaS Owner endpoints are restricted to the main Solar Urja SaaS domain.'
    });
    return;
  }
  next();
});

// ==========================================================
// SAAS OWNER INITIALIZATION & AUTHENTICATION
// ==========================================================

saasRouter.get(['/init-status', '/auth/registration-status'], async (_req: Request, res: Response) => {
  try {
    const status = await saasService.getInitializationStatus();
    res.json({ success: true, ...status });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to check platform initialization status.');
  }
});

saasRouter.post('/initialize', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { name, email, password, confirmPassword, phone } = req.body || {};
    const { owner, sessionToken } = await saasService.initializeSuperAdmin(
      { name, email, password, confirmPassword, phone },
      { ip: req.ip, userAgent: req.headers['user-agent'] }
    );
    authService.setSaasSessionCookie(res, req, sessionToken);
    res.status(201).json({
      success: true,
      initialized: true,
      owner,
      token: sessionToken,
      message: 'Platform Super Administrator initialized successfully.'
    });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to initialize Platform Super Administrator.');
  }
});

saasRouter.post('/auth/register', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { name, email, password, confirmPassword, phone, role } = req.body || {};
    if (confirmPassword !== undefined && password !== confirmPassword) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: 'Passwords do not match.' });
      return;
    }

    const actorToken = extractSaasOwnerToken(req);
    let callerOwner = null;
    if (actorToken) {
      const check = await saasService.validateOwnerSession(actorToken);
      if (check.valid && check.owner) {
        callerOwner = check.owner;
      }
    }

    const { owner, sessionToken } = await saasService.registerOwner(
      { name, email, password, phone, role },
      callerOwner,
      { ip: req.ip, userAgent: req.headers['user-agent'] }
    );
    if (!callerOwner) {
      authService.setSaasSessionCookie(res, req, sessionToken);
    }
    res.status(201).json({
      success: true,
      initialized: true,
      owner,
      ...(callerOwner ? {} : { token: sessionToken }),
      message: 'Platform administrator account created.'
    });
  } catch (err: any) {
    sendSaasError(res, err, 'SaaS Owner registration failed.');
  }
});

saasRouter.post('/auth/login', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password.trim()) {
      res.status(400).json({ success: false, code: 'MISSING_CREDENTIALS', message: 'Email and password are required.' });
      return;
    }
    const result = await saasService.loginOwner(email, password, {
      ip: req.ip,
      userAgent: req.headers['user-agent']
    });
    if (!result) {
      res.status(401).json({ success: false, code: 'INVALID_CREDENTIALS', message: 'Invalid SaaS Owner email or password.' });
      return;
    }
    authService.setSaasSessionCookie(res, req, result.sessionToken);
    res.json({
      success: true,
      owner: result.owner,
      token: result.sessionToken
    });
  } catch (err: any) {
    sendSaasError(res, err, 'SaaS Owner login failed.');
  }
});

saasRouter.get('/auth/me', async (req: Request, res: Response) => {
  try {
    const token = extractSaasOwnerToken(req);
    if (!token) {
      res.status(401).json({ success: false, code: 'SAAS_AUTH_REQUIRED', message: 'SaaS Owner authentication required.' });
      return;
    }
    const check = await saasService.validateOwnerSession(token);
    if (!check.valid || !check.owner) {
      res.status(401).json({ success: false, code: 'SAAS_SESSION_INVALID', message: 'SaaS Owner session expired or invalid.' });
      return;
    }
    authService.setSaasSessionCookie(res, req, token);
    res.json({ success: true, owner: check.owner, token });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to verify SaaS Owner session.');
  }
});

saasRouter.post('/auth/logout', async (req: Request, res: Response) => {
  try {
    const token = extractSaasOwnerToken(req);
    if (token) {
      await saasService.logoutOwner(token);
    }
    authService.clearSaasSessionCookie(res, req);
    res.json({ success: true, message: 'SaaS Owner logged out successfully.' });
  } catch (err: any) {
    authService.clearSaasSessionCookie(res, req);
    const errCode = String(err?.code || '').toUpperCase();
    if (errCode === 'DB_UNAVAILABLE' || err?.statusCode === 503) {
      sendSaasError(res, err, 'Database unavailable during logout.');
      return;
    }
    res.json({ success: true, message: 'SaaS Owner session cleared.' });
  }
});

// ==========================================================
// PROTECTED SAAS OWNER PORTAL ROUTES
// ==========================================================

saasRouter.use(requireSaasOwner);

saasRouter.get('/owners', async (req: RequestWithTenant, res: Response) => {
  try {
    if (String(req.saasOwner?.role || '').toUpperCase() !== 'SUPER_ADMIN') {
      res.status(403).json({
        success: false,
        code: 'SUPER_ADMIN_REQUIRED',
        message: 'Only a Platform Super Administrator may view or manage platform administrators.'
      });
      return;
    }
    const owners = await saasService.listOwners();
    res.json({ success: true, data: owners });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load platform administrators.');
  }
});

saasRouter.post('/owners', async (req: RequestWithTenant, res: Response) => {
  try {
    if (String(req.saasOwner?.role || '').toUpperCase() !== 'SUPER_ADMIN') {
      res.status(403).json({
        success: false,
        code: 'SUPER_ADMIN_REQUIRED',
        message: 'Only a Platform Super Administrator may create additional platform administrators.'
      });
      return;
    }
    const { name, email, password, confirmPassword, phone, role } = req.body || {};
    if (confirmPassword !== undefined && password !== confirmPassword) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: 'Passwords do not match.' });
      return;
    }
    const { owner } = await saasService.registerOwner(
      { name, email, password, phone, role },
      req.saasOwner,
      { ip: req.ip, userAgent: req.headers['user-agent'] }
    );
    res.status(201).json({
      success: true,
      owner,
      message: 'Additional platform administrator created.'
    });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to create platform administrator.');
  }
});

saasRouter.get('/dashboard', async (_req: Request, res: Response) => {
  try {
    const summary = await saasService.getDashboardSummary();
    res.json({ success: true, data: summary, availableModules: ALL_ERP_MODULES });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load SaaS Owner dashboard.');
  }
});

// Subscription Plans CRUD
saasRouter.get('/plans', async (_req: Request, res: Response) => {
  try {
    const plans = await saasService.listPlans();
    res.json({ success: true, data: plans, availableModules: ALL_ERP_MODULES });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to list subscription plans.');
  }
});

saasRouter.post('/plans', async (req: RequestWithTenant, res: Response) => {
  try {
    const saved = await saasService.savePlan(req.body || {}, req.saasOwner);
    res.status(201).json({ success: true, data: saved, message: 'Subscription plan saved.' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to save subscription plan.');
  }
});

saasRouter.put('/plans/:id', async (req: RequestWithTenant, res: Response) => {
  try {
    const saved = await saasService.savePlan({ ...(req.body || {}), id: req.params.id }, req.saasOwner);
    res.json({ success: true, data: saved, message: 'Subscription plan updated.' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to update subscription plan.');
  }
});

saasRouter.delete('/plans/:id', async (req: RequestWithTenant, res: Response) => {
  try {
    await saasService.deletePlan(req.params.id, req.saasOwner);
    res.json({ success: true, message: 'Subscription plan deleted.' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to delete subscription plan.');
  }
});

// Tenants & Provisioning
saasRouter.get('/tenants', async (_req: Request, res: Response) => {
  try {
    const tenants = await saasService.listTenants();
    res.json({ success: true, data: tenants, count: tenants.length });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to fetch tenants.');
  }
});

saasRouter.get('/tenants/:id', async (req: Request, res: Response) => {
  try {
    const tenant = await saasService.getTenantBySubdomainOrId(req.params.id);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'Tenant not found.' });
      return;
    }
    const [plans, usage, invoices, payments, history, auditLogs, tickets] = await Promise.all([
      saasService.listPlans(),
      saasService.getTenantUsageStats(tenant.id),
      saasService.listInvoices(tenant.id),
      saasService.listPayments(tenant.id),
      saasService.listSubscriptionsHistory(tenant.id),
      saasService.listAuditLogs(tenant.id, 50),
      saasService.listSupportTickets(tenant.id)
    ]);
    const plan = plans.find((p) => p.id === tenant.currentPlanId) || null;
    res.json({
      success: true,
      data: {
        ...tenant,
        subscription: saasService.evaluateSubscription(tenant, plan),
        usage,
        invoices,
        payments,
        history,
        auditLogs,
        tickets
      }
    });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load tenant details.');
  }
});

saasRouter.post('/tenants', async (req: RequestWithTenant, res: Response) => {
  try {
    const result = await saasService.createTenant(req.body || {}, req.saasOwner);
    res.status(201).json({
      success: true,
      data: result.tenant,
      subscription: result.subscription,
      invoice: result.invoice,
      message: `Tenant "${result.tenant.companyName}" provisioned at ${result.tenant.subdomain}.${saasService.getMainDomain()}.`
    });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to provision tenant.');
  }
});

saasRouter.put('/tenants/:id', async (req: RequestWithTenant, res: Response) => {
  try {
    const updated = await saasService.updateTenant(req.params.id, req.body || {}, req.saasOwner);
    res.json({ success: true, data: updated, message: 'Tenant account updated.' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to update tenant account.');
  }
});

saasRouter.post('/tenants/:id/status', async (req: RequestWithTenant, res: Response) => {
  try {
    const status = String(req.body?.status || '').trim().toUpperCase();
    if (!['ACTIVE', 'SUSPENDED', 'DEACTIVATED'].includes(status)) {
      res.status(400).json({ success: false, message: 'Valid status required: ACTIVE, SUSPENDED, or DEACTIVATED.' });
      return;
    }
    const updated = await saasService.updateTenantStatus(
      req.params.id,
      status as 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED',
      req.body?.reason,
      req.saasOwner
    );
    res.json({ success: true, data: updated, message: `Tenant status updated to ${status}.` });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to update tenant status.');
  }
});

saasRouter.post('/tenants/:id/subscription', async (req: RequestWithTenant, res: Response) => {
  try {
    const result = await saasService.changeTenantSubscription(req.params.id, req.body || {}, req.saasOwner);
    res.json({
      success: true,
      data: result.tenant,
      subscription: result.subscription,
      invoice: result.invoice,
      message: 'Tenant subscription updated and invoice generated.'
    });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to update tenant subscription.');
  }
});

saasRouter.post('/tenants/:id/cancel', async (req: RequestWithTenant, res: Response) => {
  try {
    const updated = await saasService.cancelTenantSubscription(req.params.id, req.body?.reason, req.saasOwner);
    res.json({ success: true, data: updated, message: 'Tenant subscription cancelled (client records preserved).' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to cancel tenant subscription.');
  }
});

saasRouter.get('/tenants/:id/usage', async (req: Request, res: Response) => {
  try {
    const tenant = await saasService.getTenantBySubdomainOrId(req.params.id);
    if (!tenant) {
      res.status(404).json({ success: false, message: 'Tenant not found.' });
      return;
    }
    const usage = await saasService.getTenantUsageStats(tenant.id);
    res.json({ success: true, data: usage });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to calculate tenant usage.');
  }
});

saasRouter.get('/tenants/:id/backup', async (req: RequestWithTenant, res: Response) => {
  try {
    const backup = await saasService.exportTenantBackup(req.params.id, req.saasOwner);
    const filename = `solarurja_${backup.tenant.subdomain || backup.tenant.id}_backup_${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.json({ success: true, data: backup });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to export tenant backup.');
  }
});

saasRouter.post('/tenants/:id/restore', async (req: RequestWithTenant, res: Response) => {
  try {
    const backupPayload = req.body?.backup || req.body?.data || req.body;
    const result = await saasService.restoreTenantBackup(req.params.id, backupPayload, req.saasOwner);
    res.json({
      success: true,
      data: result,
      message: `Restored ${result.totalRecords} records across ${result.restoredTables} collections cleanly.`
    });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to restore tenant backup.');
  }
});

// Invoices & Payments
saasRouter.get('/invoices', async (req: Request, res: Response) => {
  try {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    const invoices = await saasService.listInvoices(tenantId);
    res.json({ success: true, data: invoices });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load SaaS invoices.');
  }
});

saasRouter.post('/invoices/:id/payments', async (req: RequestWithTenant, res: Response) => {
  try {
    const result = await saasService.recordInvoicePayment(
      {
        invoiceId: req.params.id,
        amount: Number(req.body?.amount || 0),
        paymentMode: req.body?.paymentMode,
        transactionRef: req.body?.transactionRef,
        notes: req.body?.notes
      },
      req.saasOwner
    );
    res.status(201).json({ success: true, data: result, message: 'Subscription payment recorded.' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to record subscription payment.');
  }
});

saasRouter.get('/payments', async (req: Request, res: Response) => {
  try {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    const payments = await saasService.listPayments(tenantId);
    res.json({ success: true, data: payments });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load subscription payments.');
  }
});

saasRouter.get('/subscriptions-history', async (req: Request, res: Response) => {
  try {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    const list = await saasService.listSubscriptionsHistory(tenantId);
    res.json({ success: true, data: list });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load subscription history.');
  }
});

// Expiry Alerts, Notifications & Audit Logs
saasRouter.post('/notifications/scan', async (_req: Request, res: Response) => {
  try {
    const scan = await saasService.runExpiryNotificationScan();
    res.json({ success: true, data: scan, message: `Expiry scan completed (${scan.notificationsCreated} new alerts).` });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to run expiry notification scan.');
  }
});

saasRouter.get('/notifications', async (_req: Request, res: Response) => {
  try {
    const list = await saasService.listNotifications();
    res.json({ success: true, data: list });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load SaaS notifications.');
  }
});

saasRouter.post('/notifications/:id/read', async (req: Request, res: Response) => {
  try {
    await saasService.markNotificationRead(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to mark notification read.');
  }
});

saasRouter.get('/audit-logs', async (req: Request, res: Response) => {
  try {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    const limit = Math.min(500, Math.max(10, Number(req.query.limit || 150)));
    const logs = await saasService.listAuditLogs(tenantId, limit);
    res.json({ success: true, data: logs });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load audit logs.');
  }
});

// Support Tickets
saasRouter.get('/support-tickets', async (req: Request, res: Response) => {
  try {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    const list = await saasService.listSupportTickets(tenantId);
    res.json({ success: true, data: list });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to load support tickets.');
  }
});

saasRouter.patch('/support-tickets/:id', async (req: RequestWithTenant, res: Response) => {
  try {
    const updated = await saasService.updateSupportTicket(req.params.id, req.body || {}, req.saasOwner);
    res.json({ success: true, data: updated, message: 'Support ticket updated.' });
  } catch (err: any) {
    sendSaasError(res, err, 'Failed to update support ticket.');
  }
});
