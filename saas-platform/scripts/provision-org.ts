import { controlDb } from '../server/db/controlPool';
import { cleanSlug } from '../server/middleware/security';
import { generateId } from '../server/utils/crypto';
import { provisionOrganizationDatabase } from '../server/services/provisioningService';
import { createOrganizationSubscription, getPlatformProfile, BillingCycle } from '../server/services/subscriptionService';
import { getSaasConfig } from '../server/config';

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag: string, def = '') => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : def;
  };

  const name = getArg('--name');
  const slug = cleanSlug(getArg('--slug', name));
  const adminEmail = getArg('--admin-email').toLowerCase();
  const adminName = getArg('--admin-name', `${name} Admin`);
  const adminPassword = getArg('--admin-password');
  const packageId = getArg('--package', 'pkg-growth');
  const billingCycle = (getArg('--cycle', 'MONTHLY').toUpperCase()) as BillingCycle;
  const startAsTrial = getArg('--trial', 'true') !== 'false';

  if (!name || !slug || !adminEmail || !adminPassword) {
    console.error('Usage: npm run provision:org -- --name "Acme Solar" --slug acme --admin-email admin@acme.in --admin-password "StrongPassword1!" [--package pkg-growth] [--cycle MONTHLY] [--trial true]');
    process.exit(1);
  }

  const init = await controlDb.init();
  if (!init.connected) {
    console.error('Control DB connection failed:', init.error);
    process.exit(1);
  }

  const existing = await controlDb.query<any>('SELECT `id` FROM `saas_organizations` WHERE `slug` = ? LIMIT 1', [slug]);
  if (existing.length > 0) {
    console.error(`Organization with slug "${slug}" already exists.`);
    process.exit(1);
  }

  const profile = await getPlatformProfile();
  const erpBase = (profile.erpPublicUrl || getSaasConfig().erpPublicUrl).replace(/\/+$/, '');
  const orgId = generateId('org');

  await controlDb.query(
    `INSERT INTO \`saas_organizations\`
     (\`id\`, \`name\`, \`slug\`, \`contact_name\`, \`contact_email\`, \`admin_name\`, \`admin_email\`, \`package_id\`, \`billing_cycle\`, \`status\`, \`provisioning_status\`, \`erp_login_url\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROVISIONING', 'PENDING', ?)`,
    [orgId, name, slug, adminName, adminEmail, adminName, adminEmail, packageId, billingCycle, `${erpBase}/t/${slug}`]
  );

  await createOrganizationSubscription({
    orgId,
    packageId,
    billingCycle,
    startAsTrial,
    actorEmail: 'cli:provision-org'
  });

  const prov = await provisionOrganizationDatabase({
    orgId,
    adminPassword,
    actorEmail: 'cli:provision-org'
  });

  console.log('Organization provisioned successfully:', {
    orgId,
    slug,
    dbName: prov.dbName,
    tablesCount: prov.tablesCount,
    erpLoginUrl: `${erpBase}/t/${slug}`
  });
  process.exit(0);
}

main().catch(err => {
  console.error('[provision:org error]', err?.message || err);
  process.exit(1);
});
