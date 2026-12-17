import React, { useState, useEffect, useMemo } from 'react';
import {
  Sun,
  LayoutDashboard,
  Building2,
  CreditCard,
  Layers,
  Bell,
  ShieldAlert,
  LifeBuoy,
  Plus,
  Search,
  RefreshCw,
  LogOut,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  PauseCircle,
  PlayCircle,
  Ban,
  Edit3,
  Trash2,
  X,
  Users,
  HardDrive,
  FileText,
  Sparkles,
  Eye,
  Clock,
  ArrowUpRight,
  Check,
  Download,
  Upload
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  BillingCycle,
  MODULE_LABELS,
  SaasAuditLog,
  SaasDashboardSummary,
  SaasInvoice,
  SaasNotification,
  SaasOwner,
  SaasPayment,
  SaasSupportTicket,
  SubscriptionPlan,
  TenantRecord
} from './SaasTypes';
import { SaasInvoiceModal } from './SaasInvoiceModal';

interface SaasPortalAppProps {
  owner: SaasOwner;
  mainDomain: string;
  onLogout: () => Promise<void>;
}

type SaasTab = 'OVERVIEW' | 'TENANTS' | 'PLANS' | 'BILLING' | 'OPERATIONS';

const ALL_MODULES = Object.keys(MODULE_LABELS);

const formatInr = (val: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 0
  }).format(Number(val || 0));

const statusBadgeClass = (status: string) => {
  switch (status) {
    case 'ACTIVE':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'TRIAL':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'GRACE_PERIOD':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'EXPIRED':
    case 'SUSPENDED':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'CANCELLED':
    case 'DEACTIVATED':
      return 'bg-slate-200 text-slate-700 border-slate-300';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

export const SaasPortalApp: React.FC<SaasPortalAppProps> = ({ owner, mainDomain, onLogout }) => {
  const [activeTab, setActiveTab] = useState<SaasTab>('OVERVIEW');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  const [dashboard, setDashboard] = useState<SaasDashboardSummary | null>(null);
  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [invoices, setInvoices] = useState<SaasInvoice[]>([]);
  const [payments, setPayments] = useState<SaasPayment[]>([]);
  const [notifications, setNotifications] = useState<SaasNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<SaasAuditLog[]>([]);
  const [tickets, setTickets] = useState<SaasSupportTicket[]>([]);

  const [tenantSearch, setTenantSearch] = useState('');
  const [tenantStatusFilter, setTenantStatusFilter] = useState<string>('ALL');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<string>('ALL');
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>('ALL');
  const [auditTenantFilter, setAuditTenantFilter] = useState<string>('ALL');

  // Modals
  const [showCreateTenantModal, setShowCreateTenantModal] = useState(false);
  const [editingTenant, setEditingTenant] = useState<TenantRecord | null>(null);
  const [subscriptionModalTenant, setSubscriptionModalTenant] = useState<TenantRecord | null>(null);
  const [detailTenantId, setDetailTenantId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [planModalData, setPlanModalData] = useState<Partial<SubscriptionPlan> | null>(null);
  const [viewingInvoice, setViewingInvoice] = useState<SaasInvoice | null>(null);
  const [paymentModalInvoice, setPaymentModalInvoice] = useState<SaasInvoice | null>(null);
  const [editingTicket, setEditingTicket] = useState<SaasSupportTicket | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const notify = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4500);
  };

  const loadAll = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [dashRes, tenantsList, plansRes, invList, pmtList, notifList, logList, ticketList] = await Promise.all([
        apiClient.getSaasDashboard(),
        apiClient.getSaasTenants(),
        apiClient.getSaasPlans(),
        apiClient.getSaasInvoices(),
        apiClient.getSaasPayments(),
        apiClient.getSaasNotifications(),
        apiClient.getSaasAuditLogs(undefined, 150),
        apiClient.getSaasSupportTickets()
      ]);
      setDashboard(dashRes.data);
      setTenants(tenantsList);
      setPlans(plansRes.plans);
      setInvoices(invList);
      setPayments(pmtList);
      setNotifications(notifList);
      setAuditLogs(logList);
      setTickets(ticketList);
    } catch (err: any) {
      notify(err.message || 'Failed to load SaaS Owner portal data.', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const openTenantDetail = async (tenantId: string) => {
    setDetailTenantId(tenantId);
    setDetailLoading(true);
    try {
      const d = await apiClient.getSaasTenantDetails(tenantId);
      setDetailData(d);
    } catch (err: any) {
      notify(err.message || 'Failed to load tenant details.', 'error');
      setDetailTenantId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDownloadTenantBackup = async (tenantId: string, subdomain: string) => {
    setBackupBusy(true);
    try {
      const backup = await apiClient.exportSaasTenantBackup(tenantId);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `solarurja_${subdomain || tenantId}_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify(`Tenant backup exported (${backup.totalRecords || 0} records).`);
      await openTenantDetail(tenantId);
    } catch (err: any) {
      notify(err.message || 'Failed to export tenant backup.', 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreTenantBackup = async (tenantId: string, file: File) => {
    setBackupBusy(true);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const payload = parsed?.data?.format ? parsed.data : parsed;
      const res = await apiClient.restoreSaasTenantBackup(tenantId, payload);
      notify(`Backup restored cleanly (${res.totalRecords} records across ${res.restoredTables} collections).`);
      await openTenantDetail(tenantId);
      await loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Failed to restore tenant backup.', 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const getTenantLaunchUrl = (subdomain: string) => {
    if (typeof window === 'undefined') return `?tenant=${encodeURIComponent(subdomain)}`;
    const host = window.location.hostname.toLowerCase();
    const cleanMain = mainDomain.toLowerCase();
    if (host === cleanMain || host === `www.${cleanMain}`) {
      return `${window.location.protocol}//${subdomain}.${cleanMain}`;
    }
    return `${window.location.pathname}?tenant=${encodeURIComponent(subdomain)}`;
  };

  const handleRunExpiryScan = async () => {
    try {
      const res = await apiClient.scanSaasExpiryNotifications();
      notify(
        `Expiry scan complete: ${res.expiringSoon} expiring soon, ${res.expired} expired/grace, ${res.notificationsCreated} alerts generated.`,
        'info'
      );
      await loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Failed to run expiry scan.', 'error');
    }
  };

  const handleStatusChange = async (tenant: TenantRecord, status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED') => {
    let reason = '';
    if (status === 'SUSPENDED' || status === 'DEACTIVATED') {
      const promptRes = window.prompt(
        `Enter reason to set ${tenant.companyName} (${tenant.subdomain}) to ${status}. Tenant records are strictly preserved:`,
        status === 'SUSPENDED' ? 'Pending subscription renewal' : 'Workspace deactivated by SaaS administrator'
      );
      if (promptRes === null) return;
      reason = promptRes;
    }
    try {
      await apiClient.updateSaasTenantStatus(tenant.id, status, reason);
      notify(`${tenant.companyName} is now ${status}.`);
      await loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Failed to update tenant status.', 'error');
    }
  };

  const handleCancelSubscription = async (tenant: TenantRecord) => {
    const reason = window.prompt(
      `Cancel subscription for ${tenant.companyName}? Client ERP data will be preserved cleanly.`,
      'Cancelled per client request'
    );
    if (reason === null) return;
    try {
      await apiClient.cancelSaasTenantSubscription(tenant.id, reason);
      notify(`Subscription cancelled for ${tenant.companyName}.`);
      await loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Failed to cancel subscription.', 'error');
    }
  };

  const filteredTenants = useMemo(() => {
    return tenants.filter((t) => {
      const q = tenantSearch.trim().toLowerCase();
      const matchesQ =
        !q ||
        t.companyName.toLowerCase().includes(q) ||
        t.subdomain.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.tenantCode.toLowerCase().includes(q);
      const matchesStatus =
        tenantStatusFilter === 'ALL' || t.subscription.effectiveStatus === tenantStatusFilter || t.status === tenantStatusFilter;
      return matchesQ && matchesStatus;
    });
  }, [tenants, tenantSearch, tenantStatusFilter]);

  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => invoiceStatusFilter === 'ALL' || inv.status === invoiceStatusFilter);
  }, [invoices, invoiceStatusFilter]);

  const filteredTickets = useMemo(() => {
    return tickets.filter((tk) => ticketStatusFilter === 'ALL' || tk.status === ticketStatusFilter);
  }, [tickets, ticketStatusFilter]);

  const filteredLogs = useMemo(() => {
    return auditLogs.filter((l) => auditTenantFilter === 'ALL' || l.tenantId === auditTenantFilter);
  }, [auditLogs, auditTenantFilter]);

  const unreadAlertsCount = notifications.filter((n) => !n.isRead).length;
  const openTicketsCount = tickets.filter((t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS').length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-slate-950 text-white border-b border-slate-800 px-4 sm:px-6 h-16 flex items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-amber-500 to-amber-400 text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/20 shrink-0">
            <Sun className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-black tracking-tight truncate">Solar Urja ERP SaaS</h1>
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[10px] font-bold uppercase">
                Owner Control Plane
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Main Domain: {mainDomain} • Multi-Tenant Subscription Engine
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRunExpiryScan}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 text-amber-400" />
            <span>Run Expiry Scan</span>
          </button>

          <button
            type="button"
            onClick={() => loadAll()}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            title="Refresh SaaS data"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs">
            <div className="w-6 h-6 rounded-lg bg-amber-500 text-slate-950 font-black flex items-center justify-center text-[11px]">
              {owner.name.charAt(0).toUpperCase()}
            </div>
            <div className="leading-tight">
              <p className="font-bold text-white text-[11px]">{owner.name}</p>
              <p className="text-[10px] text-slate-400">{owner.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-bold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="bg-white border-b border-slate-200 px-4 sm:px-6 overflow-x-auto no-scrollbar print:hidden">
        <div className="flex items-center gap-1 max-w-7xl mx-auto">
          {(
            [
              { id: 'OVERVIEW', label: 'Dashboard Overview', icon: LayoutDashboard },
              { id: 'TENANTS', label: `Tenants & Subdomains (${tenants.length})`, icon: Building2 },
              { id: 'PLANS', label: `Plans (${plans.length})`, icon: Layers },
              { id: 'BILLING', label: `Billing & Invoices (${invoices.length})`, icon: CreditCard },
              {
                id: 'OPERATIONS',
                label: `Alerts, Audit & Support (${unreadAlertsCount + openTicketsCount})`,
                icon: LifeBuoy
              }
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-3.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-amber-500 text-amber-700 bg-amber-50/40'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-2.5 text-xs font-semibold print:hidden">
          {toast.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 print:hidden">
        {loading && !dashboard ? (
          <div className="py-24 flex flex-col items-center justify-center text-slate-500 gap-3">
            <div className="w-8 h-8 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-semibold">Loading SaaS Platform Telemetry...</p>
          </div>
        ) : (
          <>
            {/* TAB 1: OVERVIEW */}
            {activeTab === 'OVERVIEW' && dashboard && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-black text-slate-900 tracking-tight">SaaS Executive Overview</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Real-time tenant subscriptions, MRR, receivables, and renewal health across all client subdomains.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('TENANTS');
                      setShowCreateTenantModal(true);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-sm cursor-pointer self-start sm:self-auto"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Provision New Tenant</span>
                  </button>
                </div>

                {/* KPI Grid */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs">
                    <p className="text-[11px] font-bold text-slate-500 uppercase">Total Client Tenants</p>
                    <p className="text-2xl font-black text-slate-900 mt-1">{dashboard.metrics.totalTenants}</p>
                    <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                      {dashboard.metrics.activeTenants} Active • {dashboard.metrics.trialTenants} Trial
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs">
                    <p className="text-[11px] font-bold text-slate-500 uppercase">Collected Revenue</p>
                    <p className="text-2xl font-black text-emerald-700 mt-1">
                      {formatInr(dashboard.metrics.totalCollectedRevenue)}
                    </p>
                    <p className="text-[11px] text-slate-500 font-medium mt-1">
                      Est. MRR: <span className="font-bold text-slate-800">{formatInr(dashboard.metrics.estimatedMrr)}</span>
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs">
                    <p className="text-[11px] font-bold text-slate-500 uppercase">Pending Receivables</p>
                    <p className="text-2xl font-black text-amber-700 mt-1">
                      {formatInr(dashboard.metrics.pendingReceivables)}
                    </p>
                    <p className="text-[11px] text-slate-500 font-medium mt-1">
                      {dashboard.metrics.gracePeriodTenants} Grace • {dashboard.metrics.inactiveTenants} Suspended/Expired
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-2xs">
                    <p className="text-[11px] font-bold text-slate-500 uppercase">Alerts & Support</p>
                    <p className="text-2xl font-black text-slate-900 mt-1">{dashboard.metrics.openSupportTickets}</p>
                    <p className="text-[11px] text-slate-500 font-medium mt-1">
                      Open Tickets • {dashboard.metrics.unreadNotifications} Unread Alerts
                    </p>
                  </div>
                </div>

                {/* Upcoming Renewals & Recent Invoices */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-500" />
                        <span>Upcoming & Recent Renewals</span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('TENANTS')}
                        className="text-xs font-bold text-amber-700 hover:underline cursor-pointer"
                      >
                        Manage Tenants
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {dashboard.upcomingRenewals.length === 0 ? (
                        <p className="p-6 text-xs text-slate-400 text-center">No tenants expiring within 15 days.</p>
                      ) : (
                        dashboard.upcomingRenewals.map((t) => (
                          <div key={t.id} className="px-5 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{t.companyName}</p>
                              <p className="text-[11px] text-slate-500 font-mono truncate">
                                {t.subdomain}.{mainDomain} • {t.subscription.planName}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass(
                                  t.subscription.effectiveStatus
                                )}`}
                              >
                                {t.subscription.effectiveStatus}
                              </span>
                              <p className="text-[10px] text-slate-500 mt-1">
                                {t.subscription.daysUntilExpiry >= 0
                                  ? `${t.subscription.daysUntilExpiry}d left`
                                  : `Expired ${Math.abs(t.subscription.daysUntilExpiry)}d ago`}
                              </p>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-emerald-600" />
                        <span>Recent SaaS Invoices</span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('BILLING')}
                        className="text-xs font-bold text-amber-700 hover:underline cursor-pointer"
                      >
                        View All Billing
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {dashboard.recentInvoices.length === 0 ? (
                        <p className="p-6 text-xs text-slate-400 text-center">No subscription invoices yet.</p>
                      ) : (
                        dashboard.recentInvoices.map((inv) => (
                          <div key={inv.id} className="px-5 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {inv.invoiceNumber} — {inv.companyName || inv.tenantId}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {inv.planName} • Issued {inv.issuedAt.slice(0, 10)}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs font-black text-slate-900">
                                {formatInr(inv.totalAmount, inv.currency)}
                              </span>
                              <button
                                type="button"
                                onClick={() => setViewingInvoice(inv)}
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                title="View / Print Invoice"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: TENANTS & SUBDOMAINS */}
            {activeTab === 'TENANTS' && (
              <div className="space-y-4">
                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-1 flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
                      <input
                        type="text"
                        value={tenantSearch}
                        onChange={(e) => setTenantSearch(e.target.value)}
                        placeholder="Search company, subdomain, tenant code, email..."
                        className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      />
                    </div>
                    <select
                      value={tenantStatusFilter}
                      onChange={(e) => setTenantStatusFilter(e.target.value)}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="ACTIVE">Active</option>
                      <option value="TRIAL">Trial</option>
                      <option value="GRACE_PERIOD">Grace Period</option>
                      <option value="SUSPENDED">Suspended</option>
                      <option value="EXPIRED">Expired</option>
                      <option value="DEACTIVATED">Deactivated</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCreateTenantModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-xs cursor-pointer shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Provision Tenant</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4">
                  {filteredTenants.map((tenant) => {
                    const sub = tenant.subscription;
                    const userPct = Math.min(100, Math.round((tenant.usage.usersCount / Math.max(1, sub.limits.maxUsers)) * 100));
                    const storagePct = Math.min(100, Math.round((tenant.usage.storageUsedMb / Math.max(1, sub.limits.maxStorageMb)) * 100));
                    return (
                      <div
                        key={tenant.id}
                        className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                              {tenant.tenantCode}
                            </span>
                            <h3 className="text-sm sm:text-base font-black text-slate-900 truncate">
                              {tenant.companyName}
                            </h3>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass(
                                sub.effectiveStatus
                              )}`}
                            >
                              {sub.effectiveStatus}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                            <a
                              href={getTenantLaunchUrl(tenant.subdomain)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono font-bold text-amber-700 hover:underline"
                            >
                              <span>
                                {tenant.subdomain}.{mainDomain}
                              </span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                            <span>Owner: {tenant.ownerName} ({tenant.ownerEmail})</span>
                            <span>
                              Plan: <strong className="text-slate-900">{sub.planName}</strong> • Ends{' '}
                              {tenant.subscriptionEndDate.slice(0, 10)}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 max-w-2xl">
                            <div className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
                              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                                <span className="flex items-center gap-1">
                                  <Users className="w-3.5 h-3.5 text-indigo-500" /> Users
                                </span>
                                <span>
                                  {tenant.usage.usersCount} / {sub.limits.maxUsers}
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${userPct}%` }} />
                              </div>
                            </div>
                            <div className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
                              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                                <span className="flex items-center gap-1">
                                  <HardDrive className="w-3.5 h-3.5 text-amber-500" /> Storage
                                </span>
                                <span>
                                  {tenant.usage.storageUsedMb.toFixed(1)} / {sub.limits.maxStorageMb} MB
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                <div className="h-full bg-amber-500 rounded-full" style={{ width: `${storagePct}%` }} />
                              </div>
                            </div>
                            <div className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                              <span>Customers / Projects</span>
                              <span className="font-bold text-slate-900">
                                {tenant.usage.customersCount} / {tenant.usage.projectsCount}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <a
                            href={getTenantLaunchUrl(tenant.subdomain)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                          >
                            <span>Open ERP</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => openTenantDetail(tenant.id)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubscriptionModalTenant(tenant)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Plan / Renew</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTenant(tenant)}
                            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            title="Edit Tenant Profile"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {tenant.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(tenant, 'SUSPENDED')}
                              className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              title="Suspend Tenant Access"
                            >
                              <PauseCircle className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(tenant, 'ACTIVE')}
                              className="p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer"
                              title="Reactivate Tenant Access"
                            >
                              <PlayCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCancelSubscription(tenant)}
                            className="p-2 rounded-xl bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer"
                            title="Cancel Subscription"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: SUBSCRIPTION PLANS */}
            {activeTab === 'PLANS' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-black text-slate-900">SaaS Subscription Plans</h2>
                    <p className="text-xs text-slate-500">
                      Configure pricing, billing cycles, user quotas, storage caps, grace windows, and module entitlements.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPlanModalData({
                        name: '',
                        code: '',
                        description: '',
                        billingCycle: 'CUSTOM',
                        durationDays: 30,
                        price: 4999,
                        currency: 'INR',
                        maxUsers: 15,
                        maxStorageMb: 2048,
                        gracePeriodDays: 7,
                        enabledModules: [...ALL_MODULES],
                        isActive: true,
                        isCustom: true
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Custom Plan</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {plans.map((plan) => (
                    <div
                      key={plan.id}
                      className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              {plan.billingCycle}
                            </span>
                            <h3 className="text-base font-black text-slate-900 mt-1.5">{plan.name}</h3>
                            <p className="text-[11px] font-mono text-slate-400">{plan.code}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-xl font-black text-slate-950">{formatInr(plan.price, plan.currency)}</p>
                            <p className="text-[11px] text-slate-500">{plan.durationDays} days</p>
                          </div>
                        </div>

                        <p className="text-xs text-slate-600">{plan.description}</p>

                        <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2.5 border border-slate-100 text-[11px]">
                          <div>
                            <p className="text-slate-400 font-semibold">Users</p>
                            <p className="font-black text-slate-900">{plan.maxUsers}</p>
                          </div>
                          <div>
                            <p className="text-slate-400 font-semibold">Storage</p>
                            <p className="font-black text-slate-900">{plan.maxStorageMb} MB</p>
                          </div>
                          <div>
                            <p className="text-slate-400 font-semibold">Grace</p>
                            <p className="font-black text-slate-900">{plan.gracePeriodDays}d</p>
                          </div>
                        </div>

                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                            Enabled Modules ({plan.enabledModules.length})
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {plan.enabledModules.map((mod) => (
                              <span
                                key={mod}
                                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-semibold"
                              >
                                {mod}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => setPlanModalData(plan)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`Delete plan "${plan.name}"?`)) return;
                            try {
                              await apiClient.deleteSaasPlan(plan.id);
                              notify(`Plan "${plan.name}" deleted.`);
                              await loadAll(true);
                            } catch (err: any) {
                              notify(err.message || 'Cannot delete assigned plan.', 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 4: BILLING & INVOICES */}
            {activeTab === 'BILLING' && (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-black text-slate-900">SaaS Subscription Invoices</h2>
                      <p className="text-xs text-slate-500">Track plan invoices, GST tax breakdowns, and record collections.</p>
                    </div>
                    <select
                      value={invoiceStatusFilter}
                      onChange={(e) => setInvoiceStatusFilter(e.target.value)}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                    >
                      <option value="ALL">All Invoices</option>
                      <option value="PAID">Paid</option>
                      <option value="UNPAID">Unpaid</option>
                      <option value="PARTIAL">Partial</option>
                    </select>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4">Invoice #</th>
                          <th className="py-3 px-4">Tenant</th>
                          <th className="py-3 px-4">Plan & Cycle</th>
                          <th className="py-3 px-4">Total (incl. GST)</th>
                          <th className="py-3 px-4">Paid</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredInvoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono font-bold text-slate-900">{inv.invoiceNumber}</td>
                            <td className="py-3 px-4 font-semibold text-slate-800">{inv.companyName || inv.tenantId}</td>
                            <td className="py-3 px-4 text-slate-600">
                              {inv.planName} ({inv.billingCycle})
                            </td>
                            <td className="py-3 px-4 font-bold text-slate-900">
                              {formatInr(inv.totalAmount, inv.currency)}
                            </td>
                            <td className="py-3 px-4 font-semibold text-emerald-700">
                              {formatInr(inv.paidAmount, inv.currency)}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  inv.status === 'PAID'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : inv.status === 'PARTIAL'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {inv.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => setViewingInvoice(inv)}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer"
                              >
                                View / Print
                              </button>
                              {inv.status !== 'PAID' && (
                                <button
                                  type="button"
                                  onClick={() => setPaymentModalInvoice(inv)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                                >
                                  Record Payment
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Payments History */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100">
                    <h3 className="text-sm font-black text-slate-900">Subscription Payment Receipts</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4">Date</th>
                          <th className="py-3 px-4">Tenant</th>
                          <th className="py-3 px-4">Invoice #</th>
                          <th className="py-3 px-4">Mode & Reference</th>
                          <th className="py-3 px-4 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {payments.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-slate-400">
                              No payments recorded yet.
                            </td>
                          </tr>
                        ) : (
                          payments.map((p) => (
                            <tr key={p.id}>
                              <td className="py-3 px-4 text-slate-500">{p.paymentDate.slice(0, 10)}</td>
                              <td className="py-3 px-4 font-semibold text-slate-800">{p.companyName || p.tenantId}</td>
                              <td className="py-3 px-4 font-mono">{p.invoiceNumber || p.invoiceId}</td>
                              <td className="py-3 px-4 text-slate-600">
                                {p.paymentMode} • <span className="font-mono">{p.transactionRef}</span>
                              </td>
                              <td className="py-3 px-4 text-right font-black text-emerald-700">
                                {formatInr(p.amount)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: ALERTS, AUDIT & SUPPORT */}
            {activeTab === 'OPERATIONS' && (
              <div className="space-y-6">
                {/* Expiry Notifications */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 text-amber-500" />
                      <h3 className="text-sm font-black text-slate-900">Expiry Alerts & Platform Notifications</h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleRunExpiryScan}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Run Expiry Scan
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="p-6 text-xs text-slate-400 text-center">No notifications generated yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`px-5 py-3 flex items-center justify-between gap-4 ${
                            !n.isRead ? 'bg-amber-50/40' : ''
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  n.severity === 'CRITICAL'
                                    ? 'bg-rose-100 text-rose-800'
                                    : n.severity === 'WARNING'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-blue-100 text-blue-800'
                                }`}
                              >
                                {n.severity}
                              </span>
                              <span className="text-xs font-bold text-slate-900">{n.title}</span>
                              <span className="text-[11px] text-slate-400">{n.createdAt.slice(0, 16).replace('T', ' ')}</span>
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                          </div>
                          {!n.isRead && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiClient.markSaasNotificationRead(n.id);
                                await loadAll(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold cursor-pointer shrink-0"
                            >
                              Mark Read
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Support Desk */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <LifeBuoy className="w-4 h-4 text-indigo-600" />
                      <h3 className="text-sm font-black text-slate-900">Centralized Client Support Tickets</h3>
                    </div>
                    <select
                      value={ticketStatusFilter}
                      onChange={(e) => setTicketStatusFilter(e.target.value)}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="OPEN">Open</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="RESOLVED">Resolved</option>
                      <option value="CLOSED">Closed</option>
                    </select>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {filteredTickets.length === 0 ? (
                      <p className="p-6 text-xs text-slate-400 text-center">No client support tickets found.</p>
                    ) : (
                      filteredTickets.map((tk) => (
                        <div key={tk.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[11px] font-bold text-slate-500">{tk.ticketCode}</span>
                              <span className="text-xs font-bold text-slate-900">{tk.subject}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700">
                                {tk.status}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                                {tk.priority}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600">{tk.description}</p>
                            <p className="text-[11px] text-slate-400">
                              Tenant: {tk.companyName || tk.tenantId} • Raised by {tk.raisedByName} ({tk.raisedByEmail})
                            </p>
                            {tk.adminNotes && (
                              <p className="text-[11px] text-emerald-700 font-semibold">
                                SaaS Desk Note: {tk.adminNotes}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setEditingTicket(tk)}
                            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer shrink-0 self-start sm:self-center"
                          >
                            Respond / Update
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Audit Logs */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-slate-700" />
                      <h3 className="text-sm font-black text-slate-900">SaaS & Tenant Activity Audit Log</h3>
                    </div>
                    <select
                      value={auditTenantFilter}
                      onChange={(e) => setAuditTenantFilter(e.target.value)}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
                    >
                      <option value="ALL">All Tenants</option>
                      {tenants.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.companyName} ({t.subdomain})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="overflow-x-auto max-h-96">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-4">Timestamp</th>
                          <th className="py-2.5 px-4">Actor</th>
                          <th className="py-2.5 px-4">Action</th>
                          <th className="py-2.5 px-4">Tenant</th>
                          <th className="py-2.5 px-4">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="py-2.5 px-4 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                              {log.createdAt.slice(0, 19).replace('T', ' ')}
                            </td>
                            <td className="py-2.5 px-4">
                              <span className="font-semibold text-slate-800">{log.actorEmail}</span>
                              <span className="ml-1.5 text-[10px] text-slate-400">({log.actorScope})</span>
                            </td>
                            <td className="py-2.5 px-4 font-mono font-bold text-slate-900">{log.action}</td>
                            <td className="py-2.5 px-4 font-mono text-slate-600">{log.tenantId || 'PLATFORM'}</td>
                            <td className="py-2.5 px-4 text-[11px] text-slate-500 max-w-xs truncate">
                              {log.details ? JSON.stringify(log.details) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* MODAL: Create Tenant */}
      {showCreateTenantModal && (
        <CreateTenantModal
          plans={plans}
          mainDomain={mainDomain}
          onClose={() => setShowCreateTenantModal(false)}
          onCreated={async (msg) => {
            setShowCreateTenantModal(false);
            notify(msg);
            await loadAll(true);
          }}
          onError={(msg) => notify(msg, 'error')}
        />
      )}

      {/* MODAL: Edit Tenant */}
      {editingTenant && (
        <EditTenantModal
          tenant={editingTenant}
          onClose={() => setEditingTenant(null)}
          onSaved={async () => {
            setEditingTenant(null);
            notify('Tenant workspace updated.');
            await loadAll(true);
          }}
          onError={(msg) => notify(msg, 'error')}
        />
      )}

      {/* MODAL: Subscription Plan / Renew / Upgrade */}
      {subscriptionModalTenant && (
        <ManageSubscriptionModal
          tenant={subscriptionModalTenant}
          plans={plans}
          onClose={() => setSubscriptionModalTenant(null)}
          onSaved={async (msg) => {
            setSubscriptionModalTenant(null);
            notify(msg);
            await loadAll(true);
          }}
          onError={(msg) => notify(msg, 'error')}
        />
      )}

      {/* MODAL: Plan Editor */}
      {planModalData && (
        <PlanEditorModal
          initialPlan={planModalData}
          onClose={() => setPlanModalData(null)}
          onSaved={async () => {
            setPlanModalData(null);
            notify('Subscription plan saved.');
            await loadAll(true);
          }}
          onError={(msg) => notify(msg, 'error')}
        />
      )}

      {/* MODAL: Record Invoice Payment */}
      {paymentModalInvoice && (
        <RecordPaymentModal
          invoice={paymentModalInvoice}
          onClose={() => setPaymentModalInvoice(null)}
          onRecorded={async () => {
            setPaymentModalInvoice(null);
            notify('Payment recorded and invoice updated.');
            await loadAll(true);
          }}
          onError={(msg) => notify(msg, 'error')}
        />
      )}

      {/* MODAL: View / Print Invoice */}
      {viewingInvoice && (
        <SaasInvoiceModal
          invoice={viewingInvoice}
          tenant={tenants.find((t) => t.id === viewingInvoice.tenantId) || null}
          mainDomain={mainDomain}
          onClose={() => setViewingInvoice(null)}
          onRecordPayment={(inv) => {
            setViewingInvoice(null);
            setPaymentModalInvoice(inv);
          }}
        />
      )}

      {/* MODAL: Tenant Inspector */}
      {detailTenantId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto print:hidden">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-black text-slate-900">
                {detailData?.companyName || 'Tenant Workspace Details'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setDetailTenantId(null);
                  setDetailData(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {detailLoading || !detailData ? (
              <div className="py-12 text-center text-xs text-slate-400">Loading tenant workspace telemetry...</div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <p className="text-slate-400 font-semibold">Tenant ID</p>
                    <p className="font-mono font-bold text-slate-900 mt-0.5">{detailData.id}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <p className="text-slate-400 font-semibold">Users Active</p>
                    <p className="font-black text-slate-900 mt-0.5">{detailData.usage?.usersCount || 0}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <p className="text-slate-400 font-semibold">Customers / Projects</p>
                    <p className="font-black text-slate-900 mt-0.5">
                      {detailData.usage?.customersCount || 0} / {detailData.usage?.projectsCount || 0}
                    </p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <p className="text-slate-400 font-semibold">ERP Invoices</p>
                    <p className="font-black text-slate-900 mt-0.5">{detailData.usage?.invoicesCount || 0}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div>
                    <p className="font-bold text-slate-800">Tenant Point-in-Time Backup & Recovery</p>
                    <p className="text-[11px] text-slate-500">
                      Download isolated JSON backup or restore this tenant workspace without affecting other tenants.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => handleDownloadTenantBackup(detailData.id, detailData.subdomain)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Backup</span>
                    </button>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-bold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{backupBusy ? 'Working...' : 'Restore JSON'}</span>
                      <input
                        type="file"
                        accept="application/json,.json"
                        disabled={backupBusy}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void handleRestoreTenantBackup(detailData.id, f);
                        }}
                      />
                    </label>
                  </div>
                </div>

                <div>
                  <h4 className="font-bold text-slate-800 mb-2">Subscription Billing Invoices</h4>
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {(detailData.invoices || []).length === 0 ? (
                      <p className="p-3 text-slate-400">No invoices yet.</p>
                    ) : (
                      detailData.invoices.map((inv: SaasInvoice) => (
                        <div key={inv.id} className="p-3 flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold">{inv.invoiceNumber}</span> • {inv.planName}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold">{formatInr(inv.totalAmount, inv.currency)}</span>
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold">{inv.status}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <h4 className="font-bold text-slate-800 mb-2">Recent Tenant Audit Events</h4>
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {(detailData.auditLogs || []).length === 0 ? (
                      <p className="p-3 text-slate-400">No audit events recorded.</p>
                    ) : (
                      detailData.auditLogs.map((l: SaasAuditLog) => (
                        <div key={l.id} className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono font-bold text-slate-800">{l.action}</span>
                          <span className="text-slate-500">{l.actorEmail}</span>
                          <span className="text-slate-400 font-mono">{l.createdAt.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: Update Support Ticket */}
      {editingTicket && (
        <SupportTicketModal
          ticket={editingTicket}
          onClose={() => setEditingTicket(null)}
          onSaved={async () => {
            setEditingTicket(null);
            notify('Support ticket updated.');
            await loadAll(true);
          }}
          onError={(msg) => notify(msg, 'error')}
        />
      )}
    </div>
  );
};

/* ---------- Sub-Modals ---------- */

const CreateTenantModal: React.FC<{
  plans: SubscriptionPlan[];
  mainDomain: string;
  onClose: () => void;
  onCreated: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ plans, mainDomain, onClose, onCreated, onError }) => {
  const [companyName, setCompanyName] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [address, setAddress] = useState('');
  const [planId, setPlanId] = useState(plans[1]?.id || plans[0]?.id || 'plan-monthly');
  const [markPaid, setMarkPaid] = useState(true);
  const [paymentMode, setPaymentMode] = useState('UPI');
  const [submitting, setSubmitting] = useState(false);

  const selectedPlan = plans.find((p) => p.id === planId) || plans[0];

  const handleCompanyChange = (val: string) => {
    setCompanyName(val);
    if (!subdomain) {
      const slug = val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28);
      setSubdomain(slug);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiClient.createSaasTenant({
        companyName,
        subdomain,
        ownerName,
        ownerEmail,
        ownerPhone,
        adminPassword,
        gstNumber,
        address,
        planId,
        markPaid,
        paymentMode
      });
      onCreated(res.message || `Provisioned ${companyName} at ${subdomain}.${mainDomain}`);
    } catch (err: any) {
      onError(err.message || 'Failed to provision tenant.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 my-6"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-black text-slate-900">Provision New Solar Client Tenant</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Client Company Name *</label>
            <input
              required
              value={companyName}
              onChange={(e) => handleCompanyChange(e.target.value)}
              placeholder="e.g. SunPower EPC Solutions"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">ERP Subdomain *</label>
            <input
              required
              value={subdomain}
              onChange={(e) => setSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              placeholder="sunpower"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
            />
            <p className="text-[10px] text-amber-700 mt-0.5 font-mono">
              https://{subdomain || 'client'}.{mainDomain}
            </p>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Tenant Admin Name *</label>
            <input
              required
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="e.g. Amit Verma"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Tenant Admin Email *</label>
            <input
              type="email"
              required
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder="admin@sunpower.com"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">Initial Admin Password *</label>
            <input
              type="password"
              required
              minLength={6}
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Phone</label>
            <input
              value={ownerPhone}
              onChange={(e) => setOwnerPhone(e.target.value)}
              placeholder="+91 98250 12345"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">GSTIN (Optional)</label>
            <input
              value={gstNumber}
              onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
              placeholder="22AAAAA0000A1Z5"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Subscription Plan *</label>
            <select
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {formatInr(p.price, p.currency)} / {p.durationDays}d
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-xs">
          <label className="block font-bold text-slate-700 mb-1">Office Address</label>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Registered solar EPC office address"
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>

        {selectedPlan && selectedPlan.price > 0 && (
          <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <label className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
              <input type="checkbox" checked={markPaid} onChange={(e) => setMarkPaid(e.target.checked)} />
              <span>Mark Initial Invoice Paid ({formatInr(selectedPlan.price * 1.18)} incl. 18% GST)</span>
            </label>
            {markPaid && (
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-semibold"
              >
                <option value="UPI">UPI</option>
                <option value="NEFT">NEFT / RTGS</option>
                <option value="RAZORPAY">Razorpay / Card</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
              </select>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Provisioning...' : 'Provision Tenant Workspace'}
          </button>
        </div>
      </form>
    </div>
  );
};

const EditTenantModal: React.FC<{
  tenant: TenantRecord;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}> = ({ tenant, onClose, onSaved, onError }) => {
  const [companyName, setCompanyName] = useState(tenant.companyName);
  const [ownerName, setOwnerName] = useState(tenant.ownerName);
  const [ownerPhone, setOwnerPhone] = useState(tenant.ownerPhone);
  const [gstNumber, setGstNumber] = useState(tenant.gstNumber);
  const [address, setAddress] = useState(tenant.address);
  const [userLimitOverride, setUserLimitOverride] = useState(
    tenant.userLimitOverride !== null && tenant.userLimitOverride !== undefined ? String(tenant.userLimitOverride) : ''
  );
  const [storageLimitMbOverride, setStorageLimitMbOverride] = useState(
    tenant.storageLimitMbOverride !== null && tenant.storageLimitMbOverride !== undefined
      ? String(tenant.storageLimitMbOverride)
      : ''
  );
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiClient.updateSaasTenant(tenant.id, {
        companyName,
        ownerName,
        ownerPhone,
        gstNumber,
        address,
        userLimitOverride: userLimitOverride ? Number(userLimitOverride) : null,
        storageLimitMbOverride: storageLimitMbOverride ? Number(storageLimitMbOverride) : null
      });
      onSaved();
    } catch (err: any) {
      onError(err.message || 'Failed to update tenant.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <form onSubmit={handleSubmit} className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-black text-slate-900">Edit Tenant: {tenant.subdomain}</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Company Name</label>
            <input
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Owner Name</label>
            <input
              required
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Phone</label>
            <input
              value={ownerPhone}
              onChange={(e) => setOwnerPhone(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">GSTIN</label>
            <input
              value={gstNumber}
              onChange={(e) => setGstNumber(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">User Limit Override</label>
            <input
              type="number"
              min={1}
              value={userLimitOverride}
              onChange={(e) => setUserLimitOverride(e.target.value)}
              placeholder="Inherit from plan"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Storage MB Override</label>
            <input
              type="number"
              min={50}
              value={storageLimitMbOverride}
              onChange={(e) => setStorageLimitMbOverride(e.target.value)}
              placeholder="Inherit from plan"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">Registered Address</label>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 font-bold cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Tenant Changes'}
          </button>
        </div>
      </form>
    </div>
  );
};

const ManageSubscriptionModal: React.FC<{
  tenant: TenantRecord;
  plans: SubscriptionPlan[];
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ tenant, plans, onClose, onSaved, onError }) => {
  const [planId, setPlanId] = useState(tenant.currentPlanId);
  const [actionType, setActionType] = useState<'RENEWAL' | 'UPGRADE' | 'DOWNGRADE' | 'CUSTOM_OVERRIDE'>('RENEWAL');
  const [customDurationDays, setCustomDurationDays] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [gracePeriodDays, setGracePeriodDays] = useState(String(tenant.gracePeriodDays ?? 7));
  const [markPaid, setMarkPaid] = useState(true);
  const [paymentMode, setPaymentMode] = useState('UPI');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiClient.changeSaasTenantSubscription(tenant.id, {
        planId,
        actionType,
        customDurationDays: customDurationDays ? Number(customDurationDays) : undefined,
        customPrice: customPrice ? Number(customPrice) : undefined,
        gracePeriodDays: Number(gracePeriodDays || 7),
        markPaid,
        paymentMode
      });
      onSaved(`Subscription updated (${actionType}) for ${tenant.companyName}.`);
    } catch (err: any) {
      onError(err.message || 'Failed to update tenant subscription.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <form onSubmit={handleSubmit} className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-black text-slate-900">Manage Subscription — {tenant.companyName}</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Action Type</label>
            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as any)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
            >
              <option value="RENEWAL">Renew Subscription</option>
              <option value="UPGRADE">Upgrade Plan</option>
              <option value="DOWNGRADE">Downgrade Plan</option>
              <option value="CUSTOM_OVERRIDE">Custom Override</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Target Plan</label>
            <select
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({formatInr(p.price, p.currency)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Custom Duration (Days)</label>
            <input
              type="number"
              min={1}
              value={customDurationDays}
              onChange={(e) => setCustomDurationDays(e.target.value)}
              placeholder="Default from plan"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Custom Price Override (INR)</label>
            <input
              type="number"
              min={0}
              value={customPrice}
              onChange={(e) => setCustomPrice(e.target.value)}
              placeholder="Default from plan"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Grace Period (Days)</label>
            <input
              type="number"
              min={0}
              value={gracePeriodDays}
              onChange={(e) => setGracePeriodDays(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Payment Mode</label>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="UPI">UPI</option>
              <option value="NEFT">NEFT / RTGS</option>
              <option value="RAZORPAY">Razorpay / Card</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
            </select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
          <input type="checkbox" checked={markPaid} onChange={(e) => setMarkPaid(e.target.checked)} />
          <span>Mark newly generated invoice as Paid immediately</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 font-bold cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer"
          >
            {saving ? 'Applying...' : 'Apply Subscription Update'}
          </button>
        </div>
      </form>
    </div>
  );
};

const PlanEditorModal: React.FC<{
  initialPlan: Partial<SubscriptionPlan>;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}> = ({ initialPlan, onClose, onSaved, onError }) => {
  const [name, setName] = useState(initialPlan.name || '');
  const [code, setCode] = useState(initialPlan.code || '');
  const [description, setDescription] = useState(initialPlan.description || '');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(initialPlan.billingCycle || 'MONTHLY');
  const [durationDays, setDurationDays] = useState(String(initialPlan.durationDays || 30));
  const [price, setPrice] = useState(String(initialPlan.price ?? 4999));
  const [maxUsers, setMaxUsers] = useState(String(initialPlan.maxUsers || 15));
  const [maxStorageMb, setMaxStorageMb] = useState(String(initialPlan.maxStorageMb || 2048));
  const [gracePeriodDays, setGracePeriodDays] = useState(String(initialPlan.gracePeriodDays ?? 7));
  const [enabledModules, setEnabledModules] = useState<string[]>(initialPlan.enabledModules || [...ALL_MODULES]);
  const [saving, setSaving] = useState(false);

  const toggleModule = (mod: string) => {
    setEnabledModules((prev) => (prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiClient.saveSaasPlan({
        id: initialPlan.id,
        name,
        code,
        description,
        billingCycle,
        durationDays: Number(durationDays || 30),
        price: Number(price || 0),
        maxUsers: Number(maxUsers || 10),
        maxStorageMb: Number(maxStorageMb || 1024),
        gracePeriodDays: Number(gracePeriodDays ?? 7),
        enabledModules,
        isCustom: billingCycle === 'CUSTOM'
      });
      onSaved();
    } catch (err: any) {
      onError(err.message || 'Failed to save plan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
      <form onSubmit={handleSubmit} className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-4 text-xs my-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-black text-slate-900">
            {initialPlan.id ? `Edit Plan: ${initialPlan.name}` : 'Create Subscription Plan'}
          </h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Plan Name *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Plan Code</label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Billing Cycle</label>
            <select
              value={billingCycle}
              onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
            >
              <option value="TRIAL">TRIAL</option>
              <option value="MONTHLY">MONTHLY</option>
              <option value="QUARTERLY">QUARTERLY</option>
              <option value="HALF_YEARLY">HALF_YEARLY</option>
              <option value="ANNUAL">ANNUAL</option>
              <option value="CUSTOM">CUSTOM</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Price (INR)</label>
            <input
              type="number"
              min={0}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Duration (Days)</label>
            <input
              type="number"
              min={1}
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Grace Period (Days)</label>
            <input
              type="number"
              min={0}
              value={gracePeriodDays}
              onChange={(e) => setGracePeriodDays(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Max Users</label>
            <input
              type="number"
              min={1}
              value={maxUsers}
              onChange={(e) => setMaxUsers(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-bold text-slate-700 mb-1">Storage Limit (MB)</label>
            <input
              type="number"
              min={50}
              value={maxStorageMb}
              onChange={(e) => setMaxStorageMb(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
        </div>

        <div>
          <label className="block font-bold text-slate-700 mb-1">Description</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>

        <div>
          <p className="font-bold text-slate-700 mb-2">Enabled ERP Modules ({enabledModules.length} selected)</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto bg-slate-50 p-3 rounded-2xl border border-slate-200">
            {ALL_MODULES.map((mod) => {
              const checked = enabledModules.includes(mod);
              return (
                <button
                  key={mod}
                  type="button"
                  onClick={() => toggleModule(mod)}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl border text-left font-semibold cursor-pointer ${
                    checked
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-white border-slate-200 text-slate-500'
                  }`}
                >
                  <span>{MODULE_LABELS[mod]}</span>
                  {checked && <Check className="w-3.5 h-3.5 text-amber-600" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 font-bold cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Plan'}
          </button>
        </div>
      </form>
    </div>
  );
};

const RecordPaymentModal: React.FC<{
  invoice: SaasInvoice;
  onClose: () => void;
  onRecorded: () => void;
  onError: (msg: string) => void;
}> = ({ invoice, onClose, onRecorded, onError }) => {
  const remaining = Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.paidAmount || 0));
  const [amount, setAmount] = useState(String(remaining));
  const [paymentMode, setPaymentMode] = useState('UPI');
  const [transactionRef, setTransactionRef] = useState(`TXN-${Date.now().toString().slice(-6)}`);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiClient.recordSaasInvoicePayment(invoice.id, {
        amount: Number(amount || 0),
        paymentMode,
        transactionRef,
        notes
      });
      onRecorded();
    } catch (err: any) {
      onError(err.message || 'Failed to record invoice payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <form onSubmit={handleSubmit} className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-black text-slate-900">Record Payment — {invoice.invoiceNumber}</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Amount Received ({invoice.currency})</label>
            <input
              type="number"
              min={1}
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Payment Mode</label>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="UPI">UPI</option>
              <option value="NEFT">NEFT / RTGS</option>
              <option value="RAZORPAY">Razorpay / Card</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CASH">Cash</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Transaction Reference / UTR</label>
            <input
              required
              value={transactionRef}
              onChange={(e) => setTransactionRef(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Notes</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional payment remarks"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 font-bold cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
          >
            {saving ? 'Recording...' : 'Confirm Payment'}
          </button>
        </div>
      </form>
    </div>
  );
};

const SupportTicketModal: React.FC<{
  ticket: SaasSupportTicket;
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}> = ({ ticket, onClose, onSaved, onError }) => {
  const [status, setStatus] = useState(ticket.status);
  const [priority, setPriority] = useState(ticket.priority);
  const [adminNotes, setAdminNotes] = useState(ticket.adminNotes || '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiClient.updateSaasSupportTicket(ticket.id, { status, priority, adminNotes });
      onSaved();
    } catch (err: any) {
      onError(err.message || 'Failed to update support ticket.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <form onSubmit={handleSubmit} className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-black text-slate-900">
            {ticket.ticketCode} — {ticket.companyName}
          </h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="font-bold text-slate-900">{ticket.subject}</p>
        <p className="text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100">{ticket.description}</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="OPEN">OPEN</option>
              <option value="IN_PROGRESS">IN_PROGRESS</option>
              <option value="RESOLVED">RESOLVED</option>
              <option value="CLOSED">CLOSED</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH">HIGH</option>
              <option value="URGENT">URGENT</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">SaaS Desk Response Notes</label>
          <textarea
            rows={3}
            value={adminNotes}
            onChange={(e) => setAdminNotes(e.target.value)}
            placeholder="Response visible to tenant administrator..."
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-100 font-bold cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer"
          >
            {saving ? 'Updating...' : 'Update Ticket'}
          </button>
        </div>
      </form>
    </div>
  );
};
