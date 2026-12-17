export type BillingCycle = 'TRIAL' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'ANNUAL' | 'CUSTOM';

export type PortalMode = 'SAAS_MAIN' | 'TENANT';

export interface SaasOwner {
  id: string;
  name: string;
  email: string;
  role: string;
  phone: string;
  status: string;
  lastLoginAt?: string | null;
  createdAt: string;
}

export interface SubscriptionPlan {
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

export interface EffectiveSubscriptionInfo {
  planId: string;
  planName: string;
  planCode: string;
  billingCycle: BillingCycle;
  tenantStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  subscriptionStatus: string;
  effectiveStatus:
    | 'TRIAL'
    | 'ACTIVE'
    | 'GRACE_PERIOD'
    | 'EXPIRED'
    | 'SUSPENDED'
    | 'CANCELLED'
    | 'DEACTIVATED';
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

export interface TenantBranding {
  companyName: string;
  logoUrl: string;
  companyEmail?: string;
  companyPhone?: string;
}

export interface SaasInitStatusResponse {
  success: boolean;
  dbConnected: boolean;
  initialized: boolean;
  allowPublicRegistration: boolean;
  ownerCount: number;
  code?: string;
  message?: string;
}

export interface PortalContextResponse {
  success: boolean;
  dbConnected?: boolean;
  portalMode: PortalMode;
  found: boolean;
  mainDomain: string;
  requestedSubdomain?: string | null;
  subdomain?: string | null;
  tenantId?: string | null;
  branding: TenantBranding;
  subscription?: EffectiveSubscriptionInfo | null;
  saasAuth?: {
    dbConnected: boolean;
    initialized: boolean;
    allowPublicRegistration: boolean;
    ownerCount: number;
  };
}

export interface TenantUsageStats {
  usersCount: number;
  storageUsedMb: number;
  storageUsedBytes?: number;
  customersCount: number;
  projectsCount: number;
  invoicesCount: number;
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
  subscription: EffectiveSubscriptionInfo;
  usage: TenantUsageStats;
}

export interface SaasInvoice {
  id: string;
  invoiceNumber: string;
  tenantId: string;
  companyName?: string;
  subdomain?: string;
  subscriptionId: string;
  planName: string;
  billingCycle: BillingCycle | string;
  subtotal: number;
  gstRate: number;
  gstAmount: number;
  totalAmount: number;
  paidAmount: number;
  currency: string;
  status: 'PAID' | 'UNPAID' | 'PARTIAL';
  issuedAt: string;
  dueDate: string;
  paidAt?: string | null;
  notes?: string;
}

export interface SaasPayment {
  id: string;
  invoiceId: string;
  tenantId: string;
  companyName?: string;
  invoiceNumber?: string;
  amount: number;
  paymentMode: string;
  transactionRef: string;
  paymentDate: string;
  recordedBy: string;
  notes?: string;
}

export interface SaasNotification {
  id: string;
  tenantId: string;
  companyName?: string;
  subdomain?: string;
  notificationType: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL' | string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface SaasAuditLog {
  id: string;
  actorScope: 'SAAS_OWNER' | 'TENANT_USER';
  actorId: string;
  actorEmail: string;
  tenantId?: string | null;
  action: string;
  resource: string;
  details?: any;
  ipAddress?: string | null;
  createdAt: string;
}

export interface SaasSupportTicket {
  id: string;
  ticketCode: string;
  tenantId: string;
  companyName: string;
  raisedByName: string;
  raisedByEmail: string;
  subject: string;
  description: string;
  category: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' | string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' | string;
  adminNotes: string;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaasDashboardSummary {
  metrics: {
    totalTenants: number;
    activeTenants: number;
    trialTenants: number;
    gracePeriodTenants: number;
    suspendedTenants: number;
    expiredTenants: number;
    inactiveTenants: number;
    totalCollectedRevenue: number;
    pendingReceivables: number;
    estimatedMrr: number;
    openSupportTickets: number;
    unreadNotifications: number;
  };
  upcomingRenewals: TenantRecord[];
  recentInvoices: SaasInvoice[];
  recentNotifications: SaasNotification[];
  plansCount: number;
}

export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Executive Dashboard',
  crm: 'CRM, Leads & Quotations',
  projects: 'Solar EPC Projects & Stages',
  survey: 'Site Survey & Feasibility',
  live_tracking: 'Live GPS Workforce Tracking',
  inventory: 'Sales, Purchase, BOM & Warehouse',
  finance: 'Accounting, GST & Banking',
  hrms: 'HRMS, Attendance & Payroll',
  service: 'Service & AMC Tickets',
  reports: 'Analytics & MIS Reports',
  users: 'User & Team Management',
  settings: 'System Settings & Integrations',
  customer_portal: 'Customer Self-Service Portal'
};
