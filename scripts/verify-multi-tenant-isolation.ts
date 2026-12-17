/**
 * End-to-End Multi-Tenant SaaS Security & Isolation Verification Suite
 *
 * Tests against the live Solar Urja ERP backend server:
 * 1. Portal mode detection (Main SaaS Domain vs Tenant Subdomain vs Unknown Tenant 404)
 * 2. Wildcard CORS enforcement (allows *.solarurja.com, blocks untrusted origins)
 * 3. SaaS Owner authentication isolation & public registration lockout
 * 4. Tenant provisioning, invoice generation & payment recording
 * 5. Cross-tenant isolation, anti-IDOR, token-scope isolation, and DB route restrictions
 * 6. Subscription enforcement (module gating, user seat caps, suspension, reactivation)
 * 7. Tenant-scoped wipe, point-in-time backup export & restore, and expiry scan deduplication
 *
 * Usage:
 *   npx tsx scripts/verify-multi-tenant-isolation.ts
 */

const BASE_URL = (process.env.VERIFY_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

interface TestResult {
  id: string;
  category: string;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

function record(id: string, category: string, name: string, passed: boolean, detail: string) {
  results.push({ id, category, name, passed, detail });
  const badge = passed ? 'PASS' : 'FAIL';
  console.log(`[${badge}] ${id} | ${category} | ${name} -> ${detail}`);
}

async function reqJson(
  path: string,
  options: RequestInit & { headers?: Record<string, string> } = {}
): Promise<{ status: number; headers: Headers; json: any; text: string }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Accept': 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function run() {
  const ts = Date.now().toString(36);
  const saasEmail = `owner.${ts}@solarurja.com`;
  const saasPass = `SaasOwner#${ts}!`;
  const alphaSub = `alpha-${ts}`;
  const betaSub = `beta-${ts}`;
  const alphaAdminEmail = `admin@${alphaSub}.com`;
  const betaAdminEmail = `admin@${betaSub}.com`;
  const tenantAdminPass = `TenantPass#${ts}!`;

  console.log(`\n=============================================================`);
  console.log(`SOLAR URJA ERP — MULTI-TENANT SECURITY & ISOLATION TEST SUITE`);
  console.log(`Target: ${BASE_URL}`);
  console.log(`=============================================================\n`);

  // 1. Health & Portal Context Checks
  const health = await reqJson('/api/health');
  record(
    'SEC-01',
    'Infrastructure',
    'Server Health & Service Up',
    health.status === 200 && health.json?.status === 'ONLINE',
    `HTTP ${health.status}, status=${health.json?.status}`
  );

  const mainCtx = await reqJson('/api/public/portal-context');
  record(
    'MT-01',
    'Portal Routing',
    'Main domain resolves to SAAS_MAIN portal mode',
    mainCtx.status === 200 && mainCtx.json?.portalMode === 'SAAS_MAIN',
    `portalMode=${mainCtx.json?.portalMode}`
  );

  const defaultCtx = await reqJson('/api/public/portal-context?tenant=default');
  record(
    'MT-02',
    'Portal Routing',
    'Default migrated tenant resolves cleanly in TENANT mode',
    defaultCtx.status === 200 && defaultCtx.json?.portalMode === 'TENANT' && defaultCtx.json?.found === true && defaultCtx.json?.tenantId === 'tenant-default',
    `portalMode=${defaultCtx.json?.portalMode}, tenantId=${defaultCtx.json?.tenantId}`
  );

  const unknownCtx = await reqJson(`/api/public/portal-context?tenant=nonexistent-${ts}`);
  record(
    'MT-03',
    'Portal Routing',
    'Unknown tenant subdomain returns found=false',
    unknownCtx.status === 200 && unknownCtx.json?.portalMode === 'TENANT' && unknownCtx.json?.found === false,
    `found=${unknownCtx.json?.found}`
  );

  // 2. Wildcard CORS Checks
  const mainDomain = mainCtx.json?.mainDomain || 'solarurja.com';
  const corsAllowed = await fetch(`${BASE_URL}/api/public/portal-context`, {
    method: 'OPTIONS',
    headers: { Origin: `https://${alphaSub}.${mainDomain}` }
  });
  record(
    'CORS-01',
    'Network Security',
    'Wildcard tenant subdomain CORS preflight allowed',
    corsAllowed.status === 204 && corsAllowed.headers.get('access-control-allow-origin') === `https://${alphaSub}.${mainDomain}`,
    `HTTP ${corsAllowed.status}, ACAO=${corsAllowed.headers.get('access-control-allow-origin')}`
  );

  const corsBlocked = await fetch(`${BASE_URL}/api/public/portal-context`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://untrusted-attacker.example.com' }
  });
  record(
    'CORS-02',
    'Network Security',
    'Untrusted external CORS origin rejected with 403',
    corsBlocked.status === 403,
    `HTTP ${corsBlocked.status}`
  );

  // 3. SaaS Owner Registration, Lockout & Login
  let saasToken = '';
  const regStatusBefore = await reqJson('/api/saas/auth/registration-status');
  if (regStatusBefore.json?.allowPublicRegistration) {
    const regOwner = await reqJson('/api/saas/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Solar Urja SaaS Owner',
        email: saasEmail,
        password: saasPass,
        confirmPassword: saasPass,
        phone: '+919999999999'
      })
    });
    saasToken = regOwner.json?.token || '';
    record(
      'SAAS-01',
      'SaaS Auth',
      'Initial SaaS Owner registration succeeds on SAAS_MAIN',
      regOwner.status === 201 && Boolean(saasToken),
      `HTTP ${regOwner.status}`
    );

    const secondReg = await reqJson('/api/saas/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Rogue Owner',
        email: `rogue.${ts}@evil.com`,
        password: saasPass,
        confirmPassword: saasPass
      })
    });
    record(
      'SAAS-02',
      'SaaS Auth',
      'Second unauthenticated SaaS Owner public registration locked out (403)',
      secondReg.status === 403,
      `HTTP ${secondReg.status}`
    );

    const loginOwner = await reqJson('/api/saas/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: saasEmail, password: saasPass })
    });
    saasToken = loginOwner.json?.token || saasToken;
    record(
      'SAAS-03',
      'SaaS Auth',
      'SaaS Owner login issues scoped control-plane session',
      loginOwner.status === 200 && Boolean(loginOwner.json?.token),
      `HTTP ${loginOwner.status}`
    );
  } else {
    record(
      'SAAS-01',
      'SaaS Auth',
      'Public SaaS registration already locked in persistent environment',
      false,
      'allowPublicRegistration=false; restart server in fresh sandbox to run full SaaS owner bootstrap test.'
    );
  }

  // Unauthenticated access blocked
  const unauthSaas = await reqJson('/api/saas/tenants');
  record(
    'AUTH-01',
    'Access Control',
    'Unauthenticated /api/saas/tenants returns 401',
    unauthSaas.status === 401,
    `HTTP ${unauthSaas.status}`
  );

  const unauthTenant = await reqJson('/api/customers?tenant=default');
  record(
    'AUTH-02',
    'Access Control',
    'Unauthenticated tenant /api/customers returns 401',
    unauthTenant.status === 401,
    `HTTP ${unauthTenant.status}`
  );

  // 4. Provision Tenant Alpha (with restricted modules & userLimit=2) & Tenant Beta
  const saasHeaders = { Authorization: `Bearer ${saasToken}` };

  const plansRes = await reqJson('/api/saas/plans', { headers: saasHeaders });
  record(
    'SAAS-04',
    'Subscription Plans',
    'All 6 subscription tiers present (Trial, Monthly, Quarterly, Half-Yearly, Annual, Custom)',
    plansRes.status === 200 && Array.isArray(plansRes.json?.data) && plansRes.json.data.length >= 6,
    `HTTP ${plansRes.status}, plans=${plansRes.json?.data?.length || 0}`
  );

  const createAlpha = await reqJson('/api/saas/tenants', {
    method: 'POST',
    headers: saasHeaders,
    body: JSON.stringify({
      companyName: `Alpha Solar EPC ${ts}`,
      subdomain: alphaSub,
      ownerName: 'Alpha Admin',
      ownerEmail: alphaAdminEmail,
      ownerPhone: '+919800000001',
      adminPassword: tenantAdminPass,
      planId: 'plan-monthly',
      userLimitOverride: 2,
      enabledModulesOverride: ['dashboard', 'crm', 'projects', 'finance', 'users', 'settings'],
      markPaid: true
    })
  });
  const alphaId = createAlpha.json?.data?.id || '';
  const alphaInvId = createAlpha.json?.invoice?.id || '';
  record(
    'PROV-01',
    'Tenant Provisioning',
    'Tenant Alpha provisioned with custom seat cap & module bundle',
    createAlpha.status === 201 && Boolean(alphaId),
    `HTTP ${createAlpha.status}, id=${alphaId}, subdomain=${alphaSub}`
  );

  const createBeta = await reqJson('/api/saas/tenants', {
    method: 'POST',
    headers: saasHeaders,
    body: JSON.stringify({
      companyName: `Beta Solar Systems ${ts}`,
      subdomain: betaSub,
      ownerName: 'Beta Admin',
      ownerEmail: betaAdminEmail,
      ownerPhone: '+919800000002',
      adminPassword: tenantAdminPass,
      planId: 'plan-annual',
      markPaid: false
    })
  });
  const betaId = createBeta.json?.data?.id || '';
  const betaInvId = createBeta.json?.invoice?.id || '';
  record(
    'PROV-02',
    'Tenant Provisioning',
    'Tenant Beta provisioned independently with unpaid invoice',
    createBeta.status === 201 && Boolean(betaId),
    `HTTP ${createBeta.status}, id=${betaId}, subdomain=${betaSub}`
  );

  // Record invoice payment for Beta
  if (betaInvId) {
    const pmtRes = await reqJson(`/api/saas/invoices/${encodeURIComponent(betaInvId)}/payments`, {
      method: 'POST',
      headers: saasHeaders,
      body: JSON.stringify({
        amount: createBeta.json?.invoice?.totalAmount || 53098.82,
        paymentMode: 'NEFT',
        transactionRef: `NEFT-${ts}`
      })
    });
    record(
      'BILL-01',
      'Billing & Invoices',
      'Subscription invoice payment recorded and invoice marked PAID',
      pmtRes.status === 201 && pmtRes.json?.data?.invoice?.status === 'PAID',
      `HTTP ${pmtRes.status}, status=${pmtRes.json?.data?.invoice?.status}`
    );
  }

  // 5. Subdomain Login & Token Scope Separation
  const saasOnTenantLogin = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${saasToken}`, 'X-Tenant-Slug': alphaSub }
  });
  record(
    'SCOPE-01',
    'Token Isolation',
    'SaaS Owner token rejected on Tenant ERP APIs (403 SAAS_TOKEN_ON_TENANT)',
    saasOnTenantLogin.status === 403 && saasOnTenantLogin.json?.code === 'SAAS_TOKEN_ON_TENANT',
    `HTTP ${saasOnTenantLogin.status} (${saasOnTenantLogin.json?.code || saasOnTenantLogin.json?.message})`
  );

  const alphaLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    headers: { 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({ email: alphaAdminEmail, password: tenantAdminPass })
  });
  const alphaToken = alphaLogin.json?.token || '';
  record(
    'AUTH-03',
    'Tenant Auth',
    'Alpha Admin authenticates cleanly on Alpha subdomain',
    alphaLogin.status === 200 && Boolean(alphaToken) && alphaLogin.json?.user?.tenantId === alphaId,
    `HTTP ${alphaLogin.status}, tenantId=${alphaLogin.json?.user?.tenantId}`
  );

  const betaLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    headers: { 'X-Tenant-Slug': betaSub },
    body: JSON.stringify({ email: betaAdminEmail, password: tenantAdminPass })
  });
  const betaToken = betaLogin.json?.token || '';
  record(
    'AUTH-04',
    'Tenant Auth',
    'Beta Admin authenticates cleanly on Beta subdomain',
    betaLogin.status === 200 && Boolean(betaToken) && betaLogin.json?.user?.tenantId === betaId,
    `HTTP ${betaLogin.status}, tenantId=${betaLogin.json?.user?.tenantId}`
  );

  const tenantOnSaas = await reqJson('/api/saas/tenants', {
    headers: { Authorization: `Bearer ${alphaToken}` }
  });
  record(
    'SCOPE-02',
    'Token Isolation',
    'Tenant Admin token rejected on SaaS Owner Control Plane',
    tenantOnSaas.status === 401 || tenantOnSaas.status === 403,
    `HTTP ${tenantOnSaas.status}`
  );

  const tenantOnSaasViaSubdomain = await reqJson('/api/saas/tenants', {
    headers: { Authorization: `Bearer ${saasToken}`, 'X-Tenant-Slug': alphaSub }
  });
  record(
    'SCOPE-03',
    'Portal Isolation',
    'SaaS endpoints blocked when accessed via Tenant subdomain (403 SAAS_PORTAL_ONLY)',
    tenantOnSaasViaSubdomain.status === 403 && tenantOnSaasViaSubdomain.json?.code === 'SAAS_PORTAL_ONLY',
    `HTTP ${tenantOnSaasViaSubdomain.status}, code=${tenantOnSaasViaSubdomain.json?.code}`
  );

  // 6. Cross-Tenant Data Isolation & Anti-IDOR
  const alphaCustId = `cust-alpha-${ts}`;
  const createAlphaCust = await reqJson('/api/customers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({
      id: alphaCustId,
      name: `Alpha Confidential Solar Client ${ts}`,
      phone: '+919111111111',
      email: `client.${ts}@alpha-solar.test`,
      address: 'Raipur CG'
    })
  });
  record(
    'ISO-01',
    'Data Isolation',
    'Alpha creates customer inside isolated Alpha workspace',
    createAlphaCust.status === 201 && createAlphaCust.json?.data?.id === alphaCustId,
    `HTTP ${createAlphaCust.status}`
  );

  const betaListCust = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${betaToken}`, 'X-Tenant-Slug': betaSub }
  });
  const betaContainsAlpha = Array.isArray(betaListCust.json?.data)
    ? betaListCust.json.data.some((c: any) => c.id === alphaCustId)
    : true;
  record(
    'ISO-02',
    'Data Isolation',
    'Beta /api/customers returns ZERO records created by Alpha',
    betaListCust.status === 200 && !betaContainsAlpha,
    `HTTP ${betaListCust.status}, betaCount=${betaListCust.json?.count}`
  );

  const betaIdorAlpha = await reqJson(`/api/customers/${encodeURIComponent(alphaCustId)}/dependencies`, {
    headers: { Authorization: `Bearer ${betaToken}`, 'X-Tenant-Slug': betaSub }
  });
  record(
    'ISO-03',
    'Anti-IDOR',
    'Beta cannot probe Alpha customer ID via /dependencies (404)',
    betaIdorAlpha.status === 404,
    `HTTP ${betaIdorAlpha.status}`
  );

  const crossTenantTokenReplay = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': betaSub }
  });
  record(
    'ISO-04',
    'Anti-IDOR',
    'Replaying Alpha session token against Beta subdomain blocked (403 TENANT_MISMATCH)',
    crossTenantTokenReplay.status === 403 && crossTenantTokenReplay.json?.code === 'TENANT_MISMATCH',
    `HTTP ${crossTenantTokenReplay.status}, code=${crossTenantTokenReplay.json?.code}`
  );

  const dbStatusAlpha = await reqJson('/api/db/status', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  const dbTestAlpha = await reqJson('/api/db/test-connection', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({ host: '127.0.0.1' })
  });
  const dbDumpAlpha = await reqJson('/api/db/dump.sql', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  record(
    'ISO-05',
    'Infrastructure Security',
    'Client tenant blocked from DB probe/dump & /db/status masks host details',
    dbStatusAlpha.status === 200 &&
      dbStatusAlpha.json?.host === 'managed-multi-tenant-cluster' &&
      dbTestAlpha.status === 403 &&
      dbDumpAlpha.status === 403,
    `statusHost=${dbStatusAlpha.json?.host}, testConn=${dbTestAlpha.status}, dump=${dbDumpAlpha.status}`
  );

  // 7. Subscription Enforcement: Module Gating & User Limit
  const gatedModuleRes = await reqJson('/api/service-tickets', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  record(
    'SUB-01',
    'Plan Enforcement',
    'Disabled ERP module ("service") blocked with 403 MODULE_NOT_IN_PLAN',
    gatedModuleRes.status === 403 && gatedModuleRes.json?.code === 'MODULE_NOT_IN_PLAN',
    `HTTP ${gatedModuleRes.status}, code=${gatedModuleRes.json?.code}`
  );

  // Alpha currently has 1 user (Alpha Admin), maxUsers=2 -> 2nd succeeds, 3rd fails
  const secondUser = await reqJson('/api/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({
      id: `usr-alpha-2-${ts}`,
      name: 'Alpha Engineer',
      email: `eng2@${alphaSub}.com`,
      role: 'Sales Executive',
      status: 'ACTIVE'
    })
  });
  const thirdUser = await reqJson('/api/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({
      id: `usr-alpha-3-${ts}`,
      name: 'Alpha Excess User',
      email: `eng3@${alphaSub}.com`,
      role: 'Sales Executive',
      status: 'ACTIVE'
    })
  });
  const updateExistingUser = await reqJson('/api/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({
      id: `usr-alpha-2-${ts}`,
      name: 'Alpha Engineer Updated',
      email: `eng2@${alphaSub}.com`,
      role: 'Sales Executive',
      status: 'ACTIVE'
    })
  });
  record(
    'SUB-02',
    'Plan Enforcement',
    'User seat cap enforces 403 PLAN_USER_LIMIT_REACHED on 3rd user while allowing existing user updates',
    secondUser.status === 201 &&
      thirdUser.status === 403 &&
      thirdUser.json?.code === 'PLAN_USER_LIMIT_REACHED' &&
      updateExistingUser.status === 201,
    `2nd=${secondUser.status}, 3rd=${thirdUser.status} (${thirdUser.json?.code}), updateExisting=${updateExistingUser.status}`
  );

  // 8. Suspension & Non-Destructive Reactivation
  const suspendRes = await reqJson(`/api/saas/tenants/${encodeURIComponent(alphaId)}/status`, {
    method: 'POST',
    headers: saasHeaders,
    body: JSON.stringify({ status: 'SUSPENDED', reason: 'Overdue invoice test' })
  });
  const suspendedAccess = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  const suspendedLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    headers: { 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({ email: alphaAdminEmail, password: tenantAdminPass })
  });
  const reactivateRes = await reqJson(`/api/saas/tenants/${encodeURIComponent(alphaId)}/status`, {
    method: 'POST',
    headers: saasHeaders,
    body: JSON.stringify({ status: 'ACTIVE' })
  });
  const afterReactivateList = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  const alphaDataPreserved = Array.isArray(afterReactivateList.json?.data)
    && afterReactivateList.json.data.some((c: any) => c.id === alphaCustId);
  record(
    'SUB-03',
    'Lifecycle & Preservation',
    'Suspended tenant blocked (403 SUBSCRIPTION_SUSPENDED); reactivation preserves all client data',
    suspendRes.status === 200 &&
      suspendedAccess.status === 403 &&
      suspendedAccess.json?.code === 'SUBSCRIPTION_SUSPENDED' &&
      suspendedLogin.status === 403 &&
      reactivateRes.status === 200 &&
      alphaDataPreserved,
    `blocked=${suspendedAccess.status}/${suspendedLogin.status}, preservedAfterReactivate=${alphaDataPreserved}`
  );

  // 9. Backup Export, Tenant-Scoped Wipe & Backup Restore
  const backupRes = await reqJson(`/api/saas/tenants/${encodeURIComponent(alphaId)}/backup`, {
    headers: saasHeaders
  });
  const backupData = backupRes.json?.data;
  const betaCustId = `cust-beta-${ts}`;
  await reqJson('/api/customers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${betaToken}`, 'X-Tenant-Slug': betaSub },
    body: JSON.stringify({ id: betaCustId, name: `Beta Client ${ts}`, phone: '+919222222222' })
  });

  const wipeAlphaRes = await reqJson('/api/db/wipe', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub },
    body: JSON.stringify({ confirmation: 'CONFIRM_WIPE_ERP_DATA' })
  });
  const alphaAfterWipe = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  const betaAfterAlphaWipe = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${betaToken}`, 'X-Tenant-Slug': betaSub }
  });
  const betaIntact = Array.isArray(betaAfterAlphaWipe.json?.data)
    && betaAfterAlphaWipe.json.data.some((c: any) => c.id === betaCustId);

  record(
    'ISO-06',
    'Tenant Wipe Isolation',
    '/api/db/wipe clears Alpha only while keeping Beta records intact',
    wipeAlphaRes.status === 200 &&
      Array.isArray(alphaAfterWipe.json?.data) &&
      alphaAfterWipe.json.data.length === 0 &&
      betaIntact,
    `alphaCountAfterWipe=${alphaAfterWipe.json?.data?.length}, betaIntact=${betaIntact}`
  );

  const restoreRes = await reqJson(`/api/saas/tenants/${encodeURIComponent(alphaId)}/restore`, {
    method: 'POST',
    headers: saasHeaders,
    body: JSON.stringify({ backup: backupData })
  });
  const alphaAfterRestore = await reqJson('/api/customers', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  const alphaRestoredOk = Array.isArray(alphaAfterRestore.json?.data)
    && alphaAfterRestore.json.data.some((c: any) => c.id === alphaCustId);
  record(
    'BCK-01',
    'Backup & Recovery',
    'Tenant backup export & point-in-time restore recovers Alpha customer cleanly',
    backupRes.status === 200 &&
      backupData?.format === 'solar-urja-tenant-backup-v1' &&
      restoreRes.status === 200 &&
      alphaRestoredOk,
    `export=${backupRes.status}, restore=${restoreRes.status}, recovered=${alphaRestoredOk}`
  );

  // 10. Plan Upgrade + Expiry Scan Deduplication
  const upgradeAlpha = await reqJson(`/api/saas/tenants/${encodeURIComponent(alphaId)}/subscription`, {
    method: 'POST',
    headers: saasHeaders,
    body: JSON.stringify({
      planId: 'plan-annual',
      actionType: 'UPGRADE',
      enabledModulesOverride: ['dashboard', 'crm', 'projects', 'finance', 'service', 'users', 'settings'],
      markPaid: true
    })
  });
  const serviceAfterUpgrade = await reqJson('/api/service-tickets', {
    headers: { Authorization: `Bearer ${alphaToken}`, 'X-Tenant-Slug': alphaSub }
  });
  const scan1 = await reqJson('/api/saas/notifications/scan', { method: 'POST', headers: saasHeaders });
  const scan2 = await reqJson('/api/saas/notifications/scan', { method: 'POST', headers: saasHeaders });
  record(
    'SUB-04',
    'Upgrade & Scheduler',
    'Plan upgrade unlocks newly enabled modules & repeated expiry scans deduplicate alerts',
    upgradeAlpha.status === 200 &&
      serviceAfterUpgrade.status === 200 &&
      scan1.status === 200 &&
      scan2.status === 200 &&
      scan2.json?.data?.notificationsCreated === 0,
    `upgrade=${upgradeAlpha.status}, serviceNow=${serviceAfterUpgrade.status}, scan2NewAlerts=${scan2.json?.data?.notificationsCreated}`
  );

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;

  console.log(`\n=============================================================`);
  console.log(`SUMMARY: ${passedCount}/${results.length} PASSED | ${failedCount} FAILED`);
  console.log(`=============================================================\n`);

  if (failedCount > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Verification suite crashed:', err);
  process.exit(1);
});
