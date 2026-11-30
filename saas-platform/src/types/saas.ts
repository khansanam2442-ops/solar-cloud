export interface SaasAdmin {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  permissions: string[];
  status: string;
}

export interface ErpFeatureDef {
  featureKey: string;
  label: string;
  description: string;
}

export interface ErpModuleDef {
  moduleKey: string;
  label: string;
  category: string;
  description: string;
  features: ErpFeatureDef[];
}

export interface PackageFeatureRow {
  id: string;
  package_id: string;
  module_key: string;
  feature_key: string;
  is_enabled: number;
}

export interface SaasPackage {
  id: string;
  code: string;
  name: string;
  description: string;
  monthly_price: number;
  quarterly_price: number;
  half_yearly_price: number;
  yearly_price: number;
  renewal_monthly_price: number;
  renewal_yearly_price: number;
  setup_fee: number;
  discount_percent: number;
  trial_days: number;
  grace_period_days: number;
  max_users: number;
  max_storage_mb: number;
  upgrade_rule: 'IMMEDIATE_PRORATED' | 'IMMEDIATE_FULL' | 'NEXT_CYCLE';
  downgrade_rule: 'END_OF_CYCLE' | 'IMMEDIATE' | 'BLOCKED_IF_OVER_LIMIT';
  is_custom: number;
  custom_org_id: string | null;
  is_active: number;
  sort_order: number;
  org_count?: number;
  features?: PackageFeatureRow[];
}

export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';

export interface SaasOrganization {
  id: string;
  name: string;
  slug: string;
  custom_domain: string | null;
  logo_url: string | null;
  address: string | null;
  city: string;
  state: string;
  pincode: string;
  gstin: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  admin_name: string;
  admin_email: string;
  package_id: string | null;
  package_name?: string;
  package_code?: string;
  max_users?: number;
  max_storage_mb?: number;
  billing_cycle: BillingCycle;
  status: string;
  provisioning_status: string;
  erp_login_url: string;
  settings_json?: string;
  notes?: string;
  db_host?: string;
  db_port?: number;
  db_name?: string;
  db_user?: string;
  connection_status?: string;
  tables_count?: number;
  storage_used_mb?: number;
  schema_version?: string;
  last_tested_at?: string;
  last_error?: string | null;
  latest_subscription_id?: string;
  latest_subscription_status?: string;
  latest_ends_at?: string;
  latest_amount?: number;
  created_at: string;
}

export interface SaasSubscription {
  id: string;
  org_id: string;
  org_name: string;
  org_slug: string;
  org_status: string;
  package_id: string;
  package_name: string;
  package_code: string;
  max_users: number;
  status: string;
  billing_cycle: BillingCycle;
  base_amount: number;
  setup_fee: number;
  discount_amount: number;
  gst_percent: number;
  total_amount: number;
  auto_renew: number;
  starts_at: string;
  ends_at: string;
  grace_ends_at: string | null;
  trial_ends_at: string | null;
}

export interface SaasPayment {
  id: string;
  payment_number: string;
  org_id: string;
  org_name?: string;
  org_slug?: string;
  subscription_id: string | null;
  payment_method: string;
  status: string;
  amount: number;
  gst_amount: number;
  total_amount: number;
  currency: string;
  razorpay_order_id?: string;
  razorpay_payment_id?: string;
  manual_reference?: string;
  proof_notes?: string;
  paid_at?: string;
  created_at: string;
}

export interface SaasInvoice {
  id: string;
  invoice_number: string;
  org_id: string;
  org_slug?: string;
  billing_name: string;
  billing_gstin: string;
  billing_state: string;
  sac_code: string;
  subtotal: number;
  discount_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
  status: string;
  issued_at: string;
  paid_at: string | null;
}

export interface SaasRole {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  is_system: number;
}
