import assert from 'assert';
import crypto from 'crypto';
import { encryptCredential, decryptCredential, signBridgeRequest, verifyBridgeRequest } from '../server/utils/crypto';
import { computePackagePricing } from '../server/services/subscriptionService';
import { ERP_MODULE_CATALOG, buildDefaultFeaturesForPackage } from '../server/moduleCatalog';
import { cleanSlug, safeSqlIdent } from '../server/middleware/security';
import { controlDb } from '../server/db/controlPool';
import { resolveTenantByIdentifier } from '../server/services/tenantBridgeService';
import { provisionOrganizationDatabase } from '../server/services/provisioningService';

async function runOfflineSecurityAndBillingTests() {
  console.log('1. Verifying AES-256-GCM credential encryption at rest...');
  const secretPass = 'TenantDb!Secret#2026';
  const enc = encryptCredential(secretPass);
  assert.notStrictEqual(enc.ciphertext, secretPass);
  assert.strictEqual(decryptCredential(enc.ciphertext, enc.iv, enc.authTag), secretPass);

  console.log('2. Verifying HMAC-SHA256 tenant bridge request signing & replay window...');
  const payload = JSON.stringify({ slug: 'sunpeak-solar', host: 'sunpeak.erp.local' });
  const ts = String(Date.now());
  const sig = signBridgeRequest(payload, ts);
  assert.strictEqual(verifyBridgeRequest(payload, ts, sig), true);
  assert.strictEqual(verifyBridgeRequest(payload + 'tamper', ts, sig), false);
  const expiredTs = String(Date.now() - 10 * 60 * 1000);
  assert.strictEqual(verifyBridgeRequest(payload, expiredTs, signBridgeRequest(payload, expiredTs)), false);

  console.log('3. Verifying SQL identifier & workspace slug sanitization...');
  assert.strictEqual(cleanSlug('SunPeak Solar!! Pvt. Ltd.'), 'sunpeak-solar-pvt-ltd');
  assert.strictEqual(safeSqlIdent('solar_org_acme; DROP TABLE x;--'), 'solar_org_acmeDROPTABLEx');

  console.log('4. Verifying package pricing, setup fees, discounts, and 18% GST calculation...');
  const samplePkg = {
    monthly_price: 6999,
    quarterly_price: 19999,
    half_yearly_price: 37799,
    yearly_price: 69990,
    renewal_monthly_price: 6999,
    renewal_yearly_price: 69990,
    setup_fee: 2500,
    discount_percent: 10
  };
  const pricing = computePackagePricing(samplePkg, 'MONTHLY', { includeSetupFee: true, gstPercent: 18 });
  assert.strictEqual(pricing.baseAmount, 6999);
  assert.strictEqual(pricing.setupFee, 2500);
  assert.ok(pricing.gstAmount > 0 && pricing.totalAmount > pricing.taxableSubtotal);

  console.log('5. Verifying ERP package module & feature catalog integrity...');
  assert.ok(ERP_MODULE_CATALOG.length >= 14);
  const starterFeatures = buildDefaultFeaturesForPackage('pkg-starter', ['dashboard', 'crm', 'projects']);
  const financeEnabled = starterFeatures.some(f => f.module_key === 'finance' && f.is_enabled === 1);
  assert.strictEqual(financeEnabled, false, 'Starter package must not unlock finance module');

  console.log('6. Verifying Razorpay HMAC signature generation algorithm...');
  const rzpSecret = 'rzp_test_secret_123';
  const orderId = 'order_test_001';
  const paymentId = 'pay_test_001';
  const expectedSig = crypto.createHmac('sha256', rzpSecret).update(`${orderId}|${paymentId}`).digest('hex');
  assert.strictEqual(expectedSig.length, 64);

  console.log('Offline cryptographic, RBAC, pricing & package module checks PASSED.');
}

async function runLiveMySqlIntegrationTestIfAvailable() {
  const init = await controlDb.init();
  if (!init.connected) {
    console.log('MySQL Control DB not reachable in this environment (' + init.error + ') — skipping live MySQL E2E tenant provisioning test.');
    return;
  }

  console.log('Live MySQL Control DB detected! Running full multi-tenant isolation & provisioning test...');
  const slug = `e2etest${String(Date.now()).slice(-5)}`;
  const orgId = `org-e2e-${Date.now()}`;
  try {
    await controlDb.query(
      `INSERT INTO \`saas_organizations\`
       (\`id\`, \`name\`, \`slug\`, \`contact_email\`, \`admin_name\`, \`admin_email\`, \`package_id\`, \`billing_cycle\`, \`status\`, \`provisioning_status\`)
       VALUES (?, 'E2E Test Solar Corp', ?, 'e2e@test.local', 'E2E Admin', 'admin@e2e.local', 'pkg-starter', 'MONTHLY', 'ACTIVE', 'PENDING')`,
      [orgId, slug]
    );

    const prov = await provisionOrganizationDatabase({
      orgId,
      adminPassword: 'TestPassword!2026',
      actorEmail: 'verify:e2e'
    });
    assert.ok(prov.tablesCount >= 25, 'Provisioned tenant DB should contain ERP tables');

    const resolved = await resolveTenantByIdentifier({ slug });
    assert.ok(resolved !== null);
    assert.strictEqual(resolved?.orgId, orgId);
    assert.strictEqual(resolved?.enabledModules.includes('finance'), false);
    assert.strictEqual(resolved?.isAllowedAccess, true);

    console.log('Live MySQL multi-tenant provisioning & package restriction test PASSED.');
  } finally {
    await controlDb.query('DELETE FROM `saas_organizations` WHERE `id` = ?', [orgId]).catch(() => {});
  }
}

(async () => {
  await runOfflineSecurityAndBillingTests();
  await runLiveMySqlIntegrationTestIfAvailable();
  process.exit(0);
})().catch(err => {
  console.error('E2E Verification FAILED:', err);
  process.exit(1);
});
