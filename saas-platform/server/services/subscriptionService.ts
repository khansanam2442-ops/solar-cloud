import { controlDb } from '../db/controlPool';
import { generateId } from '../utils/crypto';
import { writeAuditLog } from '../middleware/security';
import { sendSaasEmail } from './emailService';

export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';

export function getCycleMonths(cycle: BillingCycle): number {
  switch (cycle) {
    case 'QUARTERLY':
      return 3;
    case 'HALF_YEARLY':
      return 6;
    case 'YEARLY':
      return 12;
    default:
      return 1;
  }
}

export function addMonthsSql(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  d.setMonth(d.getMonth() + months);
  return d;
}

export function addDaysSql(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

export function toMysqlDatetime(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export async function getPlatformProfile(): Promise<{
  platformName: string;
  legalCompanyName: string;
  companyAddress: string;
  companyState: string;
  companyGstin: string;
  supportEmail: string;
  erpBaseDomain: string;
  erpPublicUrl: string;
  defaultGstPercent: number;
  invoicePrefix: string;
  sacCode: string;
}> {
  const rows = await controlDb.query<any>(
    "SELECT `setting_value_json` FROM `saas_system_settings` WHERE `setting_key` = 'platform_profile' LIMIT 1"
  );
  let parsed: any = {};
  if (rows[0]?.setting_value_json) {
    try {
      parsed = JSON.parse(rows[0].setting_value_json);
    } catch {}
  }
  return {
    platformName: parsed.platformName || 'SolarPulse SaaS Control',
    legalCompanyName: parsed.legalCompanyName || 'Rejoy Solar Cloud Technologies Pvt. Ltd.',
    companyAddress: parsed.companyAddress || 'Bhilai, Chhattisgarh',
    companyState: parsed.companyState || 'Chhattisgarh',
    companyGstin: parsed.companyGstin || '22AAOCR0748K1Z5',
    supportEmail: parsed.supportEmail || 'support@solarpulse.cloud',
    erpBaseDomain: parsed.erpBaseDomain || 'solarpulse.local',
    erpPublicUrl: parsed.erpPublicUrl || 'http://localhost:3000',
    defaultGstPercent: Number(parsed.defaultGstPercent ?? 18),
    invoicePrefix: parsed.invoicePrefix || 'SAAS-INV-',
    sacCode: parsed.sacCode || '998314'
  };
}

export function computePackagePricing(
  pkg: any,
  cycle: BillingCycle,
  options?: { includeSetupFee?: boolean; isRenewal?: boolean; gstPercent?: number }
) {
  let baseAmount = 0;
  if (cycle === 'MONTHLY') {
    baseAmount = options?.isRenewal && Number(pkg.renewal_monthly_price) > 0
      ? Number(pkg.renewal_monthly_price)
      : Number(pkg.monthly_price);
  } else if (cycle === 'QUARTERLY') {
    baseAmount = Number(pkg.quarterly_price) || Number(pkg.monthly_price) * 3;
  } else if (cycle === 'HALF_YEARLY') {
    baseAmount = Number(pkg.half_yearly_price) || Number(pkg.monthly_price) * 6;
  } else {
    baseAmount = options?.isRenewal && Number(pkg.renewal_yearly_price) > 0
      ? Number(pkg.renewal_yearly_price)
      : (Number(pkg.yearly_price) || Number(pkg.monthly_price) * 12);
  }

  const setupFee = options?.includeSetupFee ? Number(pkg.setup_fee || 0) : 0;
  const discountPercent = Number(pkg.discount_percent || 0);
  const discountAmount = Math.round(((baseAmount * discountPercent) / 100) * 100) / 100;
  const taxableSubtotal = Math.max(0, Math.round((baseAmount + setupFee - discountAmount) * 100) / 100);
  const gstPercent = Number(options?.gstPercent ?? 18);
  const gstAmount = Math.round(((taxableSubtotal * gstPercent) / 100) * 100) / 100;
  const totalAmount = Math.round((taxableSubtotal + gstAmount) * 100) / 100;

  return {
    baseAmount: Math.round(baseAmount * 100) / 100,
    setupFee: Math.round(setupFee * 100) / 100,
    discountAmount,
    taxableSubtotal,
    gstPercent,
    gstAmount,
    totalAmount
  };
}

export async function recordSubHistory(params: {
  orgId: string;
  subscriptionId: string;
  action: string;
  fromPackageId?: string | null;
  toPackageId?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  actorAdminId?: string | null;
  notes?: string;
  metadata?: any;
}) {
  await controlDb.query(
    `INSERT INTO \`saas_subscription_history\`
     (\`id\`, \`org_id\`, \`subscription_id\`, \`action\`, \`from_package_id\`, \`to_package_id\`, \`from_status\`, \`to_status\`, \`actor_admin_id\`, \`notes\`, \`metadata_json\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      generateId('subh'),
      params.orgId,
      params.subscriptionId,
      params.action,
      params.fromPackageId || null,
      params.toPackageId || null,
      params.fromStatus || null,
      params.toStatus || null,
      params.actorAdminId || null,
      params.notes || null,
      params.metadata ? JSON.stringify(params.metadata) : null
    ]
  );
}

export async function createOrganizationSubscription(params: {
  orgId: string;
  packageId: string;
  billingCycle: BillingCycle;
  startAsTrial?: boolean;
  autoRenew?: boolean;
  actorAdminId?: string;
  actorEmail?: string;
  notes?: string;
}): Promise<any> {
  const pkgRows = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ? LIMIT 1', [params.packageId]);
  if (pkgRows.length === 0) throw new Error('Selected package not found.');
  const pkg = pkgRows[0];

  const profile = await getPlatformProfile();
  const pricing = computePackagePricing(pkg, params.billingCycle, {
    includeSetupFee: !params.startAsTrial,
    gstPercent: profile.defaultGstPercent
  });

  const now = new Date();
  const trialDays = Math.max(1, Number(pkg.trial_days || 14));
  const graceDays = Math.max(0, Number(pkg.grace_period_days || 7));
  const isTrial = Boolean(params.startAsTrial);
  const endsAt = isTrial ? addDaysSql(now, trialDays) : addMonthsSql(now, getCycleMonths(params.billingCycle));
  const graceEndsAt = addDaysSql(endsAt, graceDays);
  const status = isTrial ? 'TRIAL' : 'ACTIVE';
  const subId = generateId('sub');

  // Supersede previous active/trial subscriptions for the org
  await controlDb.query(
    "UPDATE `saas_subscriptions` SET `status` = 'CANCELLED', `cancelled_at` = NOW() WHERE `org_id` = ? AND `status` IN ('TRIAL', 'ACTIVE', 'GRACE_PERIOD', 'PAST_DUE')",
    [params.orgId]
  );

  await controlDb.query(
    `INSERT INTO \`saas_subscriptions\`
     (\`id\`, \`org_id\`, \`package_id\`, \`status\`, \`billing_cycle\`, \`base_amount\`, \`setup_fee\`, \`discount_amount\`, \`gst_percent\`, \`total_amount\`, \`auto_renew\`, \`trial_ends_at\`, \`starts_at\`, \`ends_at\`, \`grace_ends_at\`, \`next_billing_at\`, \`notes\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      subId,
      params.orgId,
      pkg.id,
      status,
      params.billingCycle,
      pricing.baseAmount,
      pricing.setupFee,
      pricing.discountAmount,
      pricing.gstPercent,
      pricing.totalAmount,
      params.autoRenew !== false ? 1 : 0,
      isTrial ? toMysqlDatetime(endsAt) : null,
      toMysqlDatetime(now),
      toMysqlDatetime(endsAt),
      toMysqlDatetime(graceEndsAt),
      toMysqlDatetime(endsAt),
      params.notes || null
    ]
  );

  await controlDb.query(
    'UPDATE `saas_organizations` SET `package_id` = ?, `billing_cycle` = ?, `status` = ? WHERE `id` = ?',
    [pkg.id, params.billingCycle, isTrial ? 'TRIAL' : 'ACTIVE', params.orgId]
  );

  await recordSubHistory({
    orgId: params.orgId,
    subscriptionId: subId,
    action: isTrial ? 'TRIAL_STARTED' : 'CREATED',
    toPackageId: pkg.id,
    toStatus: status,
    actorAdminId: params.actorAdminId,
    notes: params.notes || `${isTrial ? 'Trial' : 'Subscription'} created on ${pkg.name} (${params.billingCycle})`
  });

  await writeAuditLog({
    actorAdminId: params.actorAdminId,
    actorEmail: params.actorEmail,
    action: isTrial ? 'SUBSCRIPTION_TRIAL_STARTED' : 'SUBSCRIPTION_CREATED',
    targetType: 'SUBSCRIPTION',
    targetId: subId,
    orgId: params.orgId,
    summary: `Assigned ${pkg.name} (${params.billingCycle}) [${status}] to org ${params.orgId}`
  });

  const [created] = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ?', [subId]);
  return created;
}

export async function generateGstInvoiceForPayment(params: {
  orgId: string;
  subscriptionId: string | null;
  paymentId: string;
  description: string;
  subtotal: number;
  discountAmount?: number;
  gstAmount: number;
  totalAmount: number;
  status?: 'ISSUED' | 'PAID';
}): Promise<any> {
  const orgRows = await controlDb.query<any>('SELECT * FROM `saas_organizations` WHERE `id` = ? LIMIT 1', [params.orgId]);
  const org = orgRows[0];
  if (!org) throw new Error('Organization not found for invoice.');

  const profile = await getPlatformProfile();
  const isIntraState =
    String(org.state || '').trim().toLowerCase() === String(profile.companyState || '').trim().toLowerCase();

  const cgst = isIntraState ? Math.round((params.gstAmount / 2) * 100) / 100 : 0;
  const sgst = isIntraState ? Math.round((params.gstAmount - cgst) * 100) / 100 : 0;
  const igst = isIntraState ? 0 : Math.round(params.gstAmount * 100) / 100;

  const invId = generateId('inv');
  const invNo = `${profile.invoicePrefix}${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
  const lineItems = [
    {
      description: params.description,
      sacCode: profile.sacCode,
      quantity: 1,
      rate: params.subtotal,
      discount: params.discountAmount || 0,
      taxableAmount: params.subtotal,
      gstPercent: profile.defaultGstPercent,
      total: params.totalAmount
    }
  ];

  const invStatus = params.status || 'PAID';
  await controlDb.query(
    `INSERT INTO \`saas_invoices\`
     (\`id\`, \`invoice_number\`, \`org_id\`, \`subscription_id\`, \`payment_id\`, \`billing_name\`, \`billing_address\`, \`billing_state\`, \`billing_gstin\`, \`sac_code\`, \`line_items_json\`, \`subtotal\`, \`discount_amount\`, \`cgst_amount\`, \`sgst_amount\`, \`igst_amount\`, \`total_amount\`, \`status\`, \`issued_at\`, \`due_at\`, \`paid_at\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL 7 DAY), ?)`,
    [
      invId,
      invNo,
      org.id,
      params.subscriptionId,
      params.paymentId,
      org.name,
      [org.address, org.city, org.state, org.pincode].filter(Boolean).join(', '),
      org.state || '',
      org.gstin || '',
      profile.sacCode,
      JSON.stringify(lineItems),
      params.subtotal,
      params.discountAmount || 0,
      cgst,
      sgst,
      igst,
      params.totalAmount,
      invStatus,
      invStatus === 'PAID' ? toMysqlDatetime(new Date()) : null
    ]
  );

  const [inv] = await controlDb.query<any>('SELECT * FROM `saas_invoices` WHERE `id` = ?', [invId]);
  return inv;
}

export async function activateOrRenewOnPaymentSuccess(params: {
  orgId: string;
  subscriptionId: string | null;
  billingCycle?: BillingCycle;
  actorAdminId?: string;
  actorEmail?: string;
  notes?: string;
}): Promise<any> {
  let sub: any = null;
  if (params.subscriptionId) {
    const rows = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ? LIMIT 1', [params.subscriptionId]);
    sub = rows[0] || null;
  }
  if (!sub) {
    const rows = await controlDb.query<any>(
      'SELECT * FROM `saas_subscriptions` WHERE `org_id` = ? ORDER BY `created_at` DESC LIMIT 1',
      [params.orgId]
    );
    sub = rows[0] || null;
  }
  if (!sub) throw new Error('No subscription found to activate or renew.');

  const pkgRows = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ? LIMIT 1', [sub.package_id]);
  const pkg = pkgRows[0];
  const cycle = (params.billingCycle || sub.billing_cycle || 'MONTHLY') as BillingCycle;
  const now = new Date();
  const baseDate = sub.status === 'ACTIVE' && new Date(sub.ends_at) > now ? new Date(sub.ends_at) : now;
  const newEnds = addMonthsSql(baseDate, getCycleMonths(cycle));
  const graceDays = Number(pkg?.grace_period_days ?? 7);
  const newGraceEnds = addDaysSql(newEnds, graceDays);

  const prevStatus = sub.status;
  await controlDb.query(
    `UPDATE \`saas_subscriptions\`
     SET \`status\` = 'ACTIVE', \`billing_cycle\` = ?, \`ends_at\` = ?, \`grace_ends_at\` = ?,
         \`next_billing_at\` = ?, \`suspended_at\` = NULL, \`expiry_notified_at\` = NULL
     WHERE \`id\` = ?`,
    [cycle, toMysqlDatetime(newEnds), toMysqlDatetime(newGraceEnds), toMysqlDatetime(newEnds), sub.id]
  );

  await controlDb.query(
    "UPDATE `saas_organizations` SET `status` = 'ACTIVE', `billing_cycle` = ? WHERE `id` = ? AND `status` != 'DELETED'",
    [cycle, params.orgId]
  );

  await recordSubHistory({
    orgId: params.orgId,
    subscriptionId: sub.id,
    action: prevStatus === 'TRIAL' ? 'CONVERTED' : prevStatus === 'SUSPENDED' || prevStatus === 'EXPIRED' ? 'RESTORED' : 'RENEWED',
    fromPackageId: sub.package_id,
    toPackageId: sub.package_id,
    fromStatus: prevStatus,
    toStatus: 'ACTIVE',
    actorAdminId: params.actorAdminId,
    notes: params.notes || `Subscription renewed/restored until ${newEnds.toISOString().slice(0, 10)}`
  });

  const [updated] = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ?', [sub.id]);
  return updated;
}

export async function changeSubscriptionPackage(params: {
  subscriptionId: string;
  targetPackageId: string;
  targetCycle?: BillingCycle;
  actorAdminId?: string;
  actorEmail?: string;
  reason?: string;
}): Promise<any> {
  const subRows = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ? LIMIT 1', [params.subscriptionId]);
  if (subRows.length === 0) throw new Error('Subscription not found.');
  const sub = subRows[0];

  const [fromPkg] = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ?', [sub.package_id]);
  const [toPkg] = await controlDb.query<any>('SELECT * FROM `saas_packages` WHERE `id` = ?', [params.targetPackageId]);
  if (!toPkg) throw new Error('Target package not found.');

  const cycle = (params.targetCycle || sub.billing_cycle) as BillingCycle;
  const profile = await getPlatformProfile();
  const newPricing = computePackagePricing(toPkg, cycle, { isRenewal: true, gstPercent: profile.defaultGstPercent });

  const isUpgrade = Number(toPkg.monthly_price) >= Number(fromPkg?.monthly_price || 0);
  const rule = isUpgrade ? toPkg.upgrade_rule : toPkg.downgrade_rule;

  await controlDb.query(
    `UPDATE \`saas_subscriptions\`
     SET \`package_id\` = ?, \`billing_cycle\` = ?, \`base_amount\` = ?, \`discount_amount\` = ?, \`total_amount\` = ?
     WHERE \`id\` = ?`,
    [toPkg.id, cycle, newPricing.baseAmount, newPricing.discountAmount, newPricing.totalAmount, sub.id]
  );

  await controlDb.query(
    'UPDATE `saas_organizations` SET `package_id` = ?, `billing_cycle` = ? WHERE `id` = ?',
    [toPkg.id, cycle, sub.org_id]
  );

  await recordSubHistory({
    orgId: sub.org_id,
    subscriptionId: sub.id,
    action: isUpgrade ? 'UPGRADED' : 'DOWNGRADED',
    fromPackageId: sub.package_id,
    toPackageId: toPkg.id,
    fromStatus: sub.status,
    toStatus: sub.status,
    actorAdminId: params.actorAdminId,
    notes: `${isUpgrade ? 'Upgraded' : 'Downgraded'} from ${fromPkg?.name || sub.package_id} to ${toPkg.name} (${rule}). ${params.reason || ''}`
  });

  await writeAuditLog({
    actorAdminId: params.actorAdminId,
    actorEmail: params.actorEmail,
    action: isUpgrade ? 'SUBSCRIPTION_UPGRADED' : 'SUBSCRIPTION_DOWNGRADED',
    targetType: 'SUBSCRIPTION',
    targetId: sub.id,
    orgId: sub.org_id,
    summary: `Changed plan for org ${sub.org_id}: ${fromPkg?.name} -> ${toPkg.name}`
  });

  const [updated] = await controlDb.query<any>('SELECT * FROM `saas_subscriptions` WHERE `id` = ?', [sub.id]);
  return updated;
}

export async function runSubscriptionLifecycleSweep(): Promise<{
  checked: number;
  movedToGrace: number;
  suspended: number;
  remindersSent: number;
}> {
  if (!controlDb.isConnected()) {
    return { checked: 0, movedToGrace: 0, suspended: 0, remindersSent: 0 };
  }

  const subs = await controlDb.query<any>(
    `SELECT s.*, o.name AS org_name, o.admin_email, o.contact_email, o.status AS org_status, p.name AS package_name
     FROM \`saas_subscriptions\` s
     INNER JOIN \`saas_organizations\` o ON o.id = s.org_id
     INNER JOIN \`saas_packages\` p ON p.id = s.package_id
     WHERE s.status IN ('TRIAL', 'ACTIVE', 'GRACE_PERIOD') AND o.status != 'DELETED'`
  );

  const now = new Date();
  let movedToGrace = 0;
  let suspended = 0;
  let remindersSent = 0;

  for (const sub of subs) {
    const endsAt = new Date(sub.ends_at);
    const graceEndsAt = sub.grace_ends_at ? new Date(sub.grace_ends_at) : endsAt;

    if (now > graceEndsAt) {
      // Grace period expired -> automatically suspend ERP access
      await controlDb.query(
        "UPDATE `saas_subscriptions` SET `status` = 'SUSPENDED', `suspended_at` = NOW() WHERE `id` = ?",
        [sub.id]
      );
      await controlDb.query(
        "UPDATE `saas_organizations` SET `status` = 'SUSPENDED' WHERE `id` = ?",
        [sub.org_id]
      );
      await recordSubHistory({
        orgId: sub.org_id,
        subscriptionId: sub.id,
        action: 'SUSPENDED',
        fromStatus: sub.status,
        toStatus: 'SUSPENDED',
        notes: 'Automatically suspended after subscription & grace period expiry.'
      });
      await writeAuditLog({
        action: 'AUTO_SUSPEND_EXPIRED_ORG',
        targetType: 'ORGANIZATION',
        targetId: sub.org_id,
        orgId: sub.org_id,
        summary: `Auto-suspended ${sub.org_name} after subscription expiry (${sub.ends_at})`
      });
      suspended++;
    } else if (now > endsAt && sub.status !== 'GRACE_PERIOD') {
      await controlDb.query(
        "UPDATE `saas_subscriptions` SET `status` = 'GRACE_PERIOD' WHERE `id` = ?",
        [sub.id]
      );
      await controlDb.query(
        "UPDATE `saas_organizations` SET `status` = 'GRACE_PERIOD' WHERE `id` = ?",
        [sub.org_id]
      );
      await recordSubHistory({
        orgId: sub.org_id,
        subscriptionId: sub.id,
        action: 'GRACE_ENTERED',
        fromStatus: sub.status,
        toStatus: 'GRACE_PERIOD',
        notes: 'Entered grace period upon term expiry.'
      });
      movedToGrace++;
    }

    // Expiry reminder within 5 days (only notify once per cycle)
    const daysLeft = Math.ceil((endsAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (daysLeft <= 5 && !sub.expiry_notified_at) {
      const toEmail = sub.admin_email || sub.contact_email;
      if (toEmail) {
        const emailRes = await sendSaasEmail({
          to: toEmail,
          subject: `Action Required: ${sub.org_name} Solar ERP Subscription ${daysLeft <= 0 ? 'Expired' : `Expiring in ${daysLeft} day(s)`}`,
          html: `<p>Hello ${sub.org_name},</p><p>Your <strong>${sub.package_name}</strong> subscription is ${
            daysLeft <= 0 ? 'past due and in grace period' : `scheduled to expire in ${daysLeft} day(s)`
          }. Please complete renewal payment to prevent ERP suspension.</p>`
        }).catch(() => ({ sent: false }));
        if (emailRes.sent) remindersSent++;
      }
      await controlDb.query('UPDATE `saas_subscriptions` SET `expiry_notified_at` = NOW() WHERE `id` = ?', [sub.id]);
    }
  }

  return { checked: subs.length, movedToGrace, suspended, remindersSent };
}
