// In-memory CSRF token strictly held in JS memory (zero localStorage/sessionStorage/IndexedDB)
let inMemoryCsrfToken = '';

export function setCsrfToken(token: string) {
  inMemoryCsrfToken = token || '';
}

export function getCsrfToken(): string {
  return inMemoryCsrfToken;
}

async function request<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {})
  };

  if (method !== 'GET' && method !== 'HEAD' && inMemoryCsrfToken) {
    headers['X-CSRF-Token'] = inMemoryCsrfToken;
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
    credentials: 'include'
  });

  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    const err: any = new Error(data?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }

  return data as T;
}

export const saasApi = {
  getBootstrapStatus: () => request('/auth/bootstrap-status'),
  bootstrapAdmin: (body: { name: string; email: string; password: string }) =>
    request('/auth/bootstrap', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  me: () => request('/auth/me'),
  logout: () => request('/auth/logout', { method: 'POST' }),

  // Dashboard
  getDashboardSummary: () => request('/dashboard/summary'),

  // Packages & Catalog
  getModuleCatalog: () => request('/module-catalog'),
  getPackages: () => request('/packages'),
  createPackage: (body: any) => request('/packages', { method: 'POST', body: JSON.stringify(body) }),
  updatePackage: (id: string, body: any) => request(`/packages/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  duplicatePackage: (id: string) => request(`/packages/${id}/duplicate`, { method: 'POST' }),
  togglePackageStatus: (id: string, isActive: boolean) =>
    request(`/packages/${id}/status`, { method: 'PATCH', body: JSON.stringify({ isActive }) }),
  deletePackage: (id: string) => request(`/packages/${id}`, { method: 'DELETE' }),

  // Organizations
  getOrganizations: (params?: { search?: string; status?: string; includeDeleted?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.status) qs.set('status', params.status);
    if (params?.includeDeleted) qs.set('includeDeleted', '1');
    return request(`/organizations?${qs.toString()}`);
  },
  getOrganizationDetail: (id: string) => request(`/organizations/${id}`),
  createOrganization: (body: any) => request('/organizations', { method: 'POST', body: JSON.stringify(body) }),
  updateOrganization: (id: string, body: any) => request(`/organizations/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  provisionOrganization: (id: string, body: any) =>
    request(`/organizations/${id}/provision`, { method: 'POST', body: JSON.stringify(body) }),
  testOrganizationDb: (id: string) => request(`/organizations/${id}/test-db`, { method: 'POST' }),
  changeOrganizationStatus: (id: string, action: string) =>
    request(`/organizations/${id}/status`, { method: 'PATCH', body: JSON.stringify({ action }) }),
  deleteOrganization: (id: string, purge = false) =>
    request(`/organizations/${id}?purge=${purge ? 'true' : 'false'}`, { method: 'DELETE' }),

  // Subscriptions & Billing
  getSubscriptions: () => request('/subscriptions'),
  createSubscription: (body: any) => request('/subscriptions', { method: 'POST', body: JSON.stringify(body) }),
  convertTrial: (id: string, billingCycle?: string) =>
    request(`/subscriptions/${id}/convert-trial`, { method: 'POST', body: JSON.stringify({ billingCycle }) }),
  changePlan: (id: string, body: { targetPackageId: string; billingCycle?: string; reason?: string }) =>
    request(`/subscriptions/${id}/change-plan`, { method: 'POST', body: JSON.stringify(body) }),
  renewSubscription: (id: string, body?: any) =>
    request(`/subscriptions/${id}/renew`, { method: 'POST', body: JSON.stringify(body || {}) }),
  cancelSubscription: (id: string) => request(`/subscriptions/${id}/cancel`, { method: 'POST' }),
  runExpirySweep: () => request('/subscriptions/run-expiry-sweep', { method: 'POST' }),

  getPayments: () => request('/payments'),
  recordManualPayment: (body: any) => request('/billing/manual', { method: 'POST', body: JSON.stringify(body) }),
  approvePayment: (id: string) => request(`/billing/payments/${id}/approve`, { method: 'POST' }),
  rejectPayment: (id: string, reason: string) =>
    request(`/billing/payments/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  createRazorpayOrder: (body: any) =>
    request('/billing/razorpay/create-order', { method: 'POST', body: JSON.stringify(body) }),
  verifyRazorpayPayment: (body: any) =>
    request('/billing/razorpay/verify', { method: 'POST', body: JSON.stringify(body) }),
  getInvoices: () => request('/invoices'),
  fetchInvoiceHtml: async (id: string): Promise<string> => {
    const res = await fetch(`/api/invoices/${id}/print`, { credentials: 'include' });
    if (!res.ok) throw new Error('Failed to load printable tax invoice');
    return res.text();
  },

  // DB Ops, Backups & Migrations
  getDbHealth: (live = false) => request(`/db-health?live=${live ? '1' : '0'}`),
  getBackups: () => request('/backups'),
  createBackup: (orgId: string) => request(`/organizations/${orgId}/backups`, { method: 'POST' }),
  restoreBackup: (orgId: string, backupId: string) =>
    request(`/organizations/${orgId}/backups/${backupId}/restore`, { method: 'POST' }),
  getMigrationLogs: () => request('/migrations/logs'),
  runMigration: (body: { migrationName: string; sql: string; targetOrgIds?: string[] }) =>
    request('/migrations/run', { method: 'POST', body: JSON.stringify(body) }),

  // Reports, Audit, Admins & Settings
  getReportsOverview: () => request('/reports/overview'),
  getAuditLogs: (params?: { search?: string; action?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.action) qs.set('action', params.action);
    return request(`/audit-logs?${qs.toString()}`);
  },
  getAdmins: () => request('/admins'),
  createAdmin: (body: any) => request('/admins', { method: 'POST', body: JSON.stringify(body) }),
  updateAdmin: (id: string, body: any) => request(`/admins/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdmin: (id: string) => request(`/admins/${id}`, { method: 'DELETE' }),
  getRoles: () => request('/roles'),
  createRole: (body: any) => request('/roles', { method: 'POST', body: JSON.stringify(body) }),
  updateRole: (id: string, body: any) => request(`/roles/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteRole: (id: string) => request(`/roles/${id}`, { method: 'DELETE' }),

  getSettings: () => request('/settings'),
  saveProfileSettings: (body: any) => request('/settings/profile', { method: 'PUT', body: JSON.stringify(body) }),
  saveMaintenanceMode: (body: any) => request('/settings/maintenance', { method: 'PUT', body: JSON.stringify(body) }),
  saveRazorpaySettings: (body: any) => request('/settings/razorpay', { method: 'PUT', body: JSON.stringify(body) }),
  saveSmtpSettings: (body: any) => request('/settings/smtp', { method: 'PUT', body: JSON.stringify(body) }),
  testSmtpSettings: (recipient: string) =>
    request('/settings/smtp/test', { method: 'POST', body: JSON.stringify({ recipient }) })
};
