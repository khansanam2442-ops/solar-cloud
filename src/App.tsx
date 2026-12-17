import React, { useState, Suspense, useEffect } from 'react';
import { AuthProvider, useAuth, getRoleDefaultPath } from './context/AuthContext';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { Toast } from './components/common/Toast';
import { GlobalSearchModal } from './components/common/GlobalSearchModal';
import { WhatsAppModal } from './components/common/WhatsAppModal';
import { EmailDispatchModal } from './components/common/EmailDispatchModal';
import { ImportExportModal } from './components/common/ImportExportModal';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { LoginView } from './components/auth/LoginView';
import { SaasLoginView } from './components/saas/SaasLoginView';
import { SaasPortalApp } from './components/saas/SaasPortalApp';
import { useWorkforcePresence } from './hooks/useWorkforcePresence';
import { Sun, AlertTriangle, RefreshCw, X, ShieldAlert, Lock, ArrowLeft, Clock, Database } from 'lucide-react';

const DashboardView = React.lazy(() => import('./components/views/DashboardView').then((m) => ({ default: m.DashboardView })));
const CustomerControlCenterView = React.lazy(() =>
  import('./components/views/CustomerControlCenterView').then((m) => ({ default: m.CustomerControlCenterView }))
);
const CrmView = React.lazy(() => import('./components/views/CrmView').then((m) => ({ default: m.CrmView })));
const ProjectsView = React.lazy(() => import('./components/views/ProjectsView').then((m) => ({ default: m.ProjectsView })));
const FinanceView = React.lazy(() => import('./components/views/FinanceView').then((m) => ({ default: m.FinanceView })));
const HrmsView = React.lazy(() => import('./components/views/HrmsView').then((m) => ({ default: m.HrmsView })));
const ServiceView = React.lazy(() => import('./components/views/ServiceView').then((m) => ({ default: m.ServiceView })));
const ReportsView = React.lazy(() => import('./components/views/ReportsView').then((m) => ({ default: m.ReportsView })));
const SettingsView = React.lazy(() => import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView })));
const CustomerPortalView = React.lazy(() =>
  import('./components/views/CustomerPortalView').then((m) => ({ default: m.CustomerPortalView }))
);
const SalesPurchaseView = React.lazy(() =>
  import('./components/views/SalesPurchaseView').then((m) => ({ default: m.SalesPurchaseView }))
);
const LiveFieldTrackingView = React.lazy(() =>
  import('./components/views/LiveFieldTrackingView').then((m) => ({ default: m.LiveFieldTrackingView }))
);
const UserManagementView = React.lazy(() =>
  import('./components/users/UserManagementView').then((m) => ({ default: m.UserManagementView }))
);

const ViewLoader: React.FC = () => (
  <div className="flex flex-col items-center justify-center min-h-[400px] text-slate-400 gap-3">
    <div className="w-8 h-8 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
    <span className="text-xs font-medium text-slate-500">Loading module...</span>
  </div>
);

const MainLayout: React.FC = () => {
  const { activeView, bootstrapStatus, bootstrapError, syncError, clearSyncError, retrySync, openSettingsTab } = useApp();
  const { isCustomer, isAdmin, canAccessModule, tenantSubscription } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isRetryingSync, setIsRetryingSync] = useState(false);

  const handleRetrySync = async () => {
    setIsRetryingSync(true);
    try {
      await retrySync();
    } finally {
      setIsRetryingSync(false);
    }
  };

  const renderActiveView = () => {
    if (isCustomer && (activeView === 'dashboard' || activeView === 'customer_portal')) {
      return <CustomerPortalView />;
    }

    const renderFallbackView = () => {
      if (isCustomer) return <CustomerPortalView />;
      if (canAccessModule('dashboard')) return <DashboardView />;
      if (canAccessModule('projects')) return <ProjectsView />;
      if (canAccessModule('service')) return <ServiceView />;
      if (canAccessModule('settings')) return <SettingsView />;
      return <DashboardView />;
    };

    switch (activeView) {
      case 'dashboard':
        if (!canAccessModule('dashboard')) return renderFallbackView();
        return <DashboardView />;
      case 'live_tracking':
        if (!canAccessModule('live_tracking')) return renderFallbackView();
        return <LiveFieldTrackingView />;
      case 'customer_control_center':
        if (!canAccessModule('customer_control_center') && !canAccessModule('projects')) {
          return renderFallbackView();
        }
        return <CustomerControlCenterView />;
      case 'crm_leads':
        if (!canAccessModule('crm_leads')) return renderFallbackView();
        return <CrmView key="crm_leads" defaultTab="LEADS" />;
      case 'crm_customers':
        if (!canAccessModule('crm_customers')) return renderFallbackView();
        return <CrmView key="crm_customers" defaultTab="CUSTOMERS" />;
      case 'crm_quotations':
        if (!canAccessModule('crm_quotations')) return renderFallbackView();
        return <CrmView key="crm_quotations" defaultTab="QUOTATIONS" />;
      case 'projects_all':
        if (!canAccessModule('projects_all')) return renderFallbackView();
        return <ProjectsView />;
      case 'projects_stage_filtered':
        if (!canAccessModule('projects_stage_filtered')) return renderFallbackView();
        return <ProjectsView />;
      case 'finance':
        if (!canAccessModule('finance')) return renderFallbackView();
        return <FinanceView />;
      case 'hrms':
        if (!canAccessModule('hrms')) return renderFallbackView();
        return <HrmsView />;
      case 'service':
        if (!canAccessModule('service')) return renderFallbackView();
        return <ServiceView />;
      case 'reports':
        if (!canAccessModule('reports')) return renderFallbackView();
        return <ReportsView />;
      case 'settings':
        if (!canAccessModule('settings')) return renderFallbackView();
        return <SettingsView />;
      case 'customer_portal':
        if (!canAccessModule('customer_portal') && !isCustomer) return renderFallbackView();
        return <CustomerPortalView />;
      case 'users':
        if (!canAccessModule('users')) return renderFallbackView();
        return <UserManagementView />;
      case 'sales_purchase':
      case 'sales_bom':
      case 'sales_invoices':
      case 'vendor_sales_invoices':
      case 'sales_returns':
      case 'purchase_vendors':
      case 'purchase_orders':
      case 'purchase_returns':
      case 'inventory_products':
      case 'inventory_stock':
      case 'warehouse_management':
        if (!canAccessModule(activeView)) return renderFallbackView();
        return <SalesPurchaseView />;
      default:
        return renderFallbackView();
    }
  };

  return (
    <div className="min-h-screen bg-slate-50/60 text-slate-900 flex flex-col font-sans antialiased selection:bg-amber-100 selection:text-amber-900 overflow-x-clip">
      <Header onToggleMobileMenu={() => setIsMobileMenuOpen((prev) => !prev)} />

      <div className="flex flex-1 min-w-0 pt-16">
        <Sidebar isOpen={isMobileMenuOpen} onCloseMobile={() => setIsMobileMenuOpen(false)} />

        <main className="flex-1 min-w-0 overflow-y-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 pb-24 lg:pb-8 lg:ml-64">
          {tenantSubscription?.inGracePeriod && (
            <div className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs min-w-0">
                <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-bold text-amber-950">
                    Subscription Grace Period Active ({tenantSubscription.graceDaysRemaining} day(s) remaining)
                  </p>
                  <p className="text-amber-800 mt-0.5">
                    Your {tenantSubscription.planName} subscription ended on {tenantSubscription.endDate.slice(0, 10)}. Please renew before the grace window closes to prevent access suspension.
                  </p>
                </div>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openSettingsTab('subscription')}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shrink-0 self-start sm:self-auto"
                >
                  View Plan & Billing
                </button>
              )}
            </div>
          )}

          {bootstrapStatus === 'error' && (
            <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-bold text-rose-950">Database Connection Issue</p>
                  <p className="text-rose-800 mt-0.5 break-words">
                    {bootstrapError || syncError || 'Unable to connect to the production MySQL database.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleRetrySync}
                  disabled={isRetryingSync}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRetryingSync ? 'animate-spin' : ''}`} />
                  <span>{isRetryingSync ? 'Retrying...' : 'Retry Connection'}</span>
                </button>
                {syncError && (
                  <button
                    type="button"
                    onClick={clearSyncError}
                    className="p-2 text-rose-500 hover:text-rose-800 rounded-lg cursor-pointer"
                    title="Dismiss alert"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="w-full min-w-0">
            <Suspense fallback={<ViewLoader />}>{renderActiveView()}</Suspense>
          </div>
        </main>
      </div>

      <MobileBottomNav />

      <GlobalSearchModal />
      <WhatsAppModal />
      <EmailDispatchModal />
      <ImportExportModal />
      <Toast />
    </div>
  );
};

const ProtectedApp: React.FC = () => {
  const {
    currentUser,
    isAuthenticated,
    loading,
    portalMode,
    portalContext,
    portalError,
    retryPortalInit,
    tenantBranding,
    tenantSubscription,
    saasOwner,
    setSaasAuthenticated,
    logoutSaasOwner
  } = useAuth();

  useWorkforcePresence(currentUser, isAuthenticated);

  useEffect(() => {
    if (typeof window === 'undefined' || loading) return;
    if (portalError) return;
    if (portalMode !== 'TENANT') return;
    if (portalContext && (!portalContext.found || (tenantSubscription && !tenantSubscription.accessAllowed))) return;

    const path = window.location.pathname.toLowerCase();
    const search = window.location.search || '';
    if (isAuthenticated && currentUser) {
      if (path === '/login' || path.endsWith('/login')) {
        const targetPath = getRoleDefaultPath(currentUser.role);
        window.history.replaceState(null, '', `${targetPath}${search}`);
      }
    } else if (!isAuthenticated) {
      if (path !== '/login' && !path.endsWith('/login')) {
        window.history.replaceState(null, '', `/login${search}`);
      }
    }
  }, [isAuthenticated, currentUser, loading, portalError, portalMode, portalContext, tenantSubscription]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center text-white gap-4">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-400 text-white flex items-center justify-center shadow-lg shadow-amber-500/20 animate-pulse">
          <Sun className="w-6 h-6" />
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-400 font-medium tracking-wide">Verifying Solar Urja ERP session...</p>
        </div>
      </div>
    );
  }

  // 0. Backend API or MySQL Initialization Failure (Never silently fall back to Login screen)
  if (portalError) {
    const diag = portalError.diagnostics;
    const isRoutingError =
      Boolean(diag?.nonJsonRoutingError) || portalError.code === 'NON_JSON_API_RESPONSE';
    const isBackendDown =
      !isRoutingError &&
      (diag?.backendReachable === false ||
        portalError.code === 'BACKEND_UNREACHABLE' ||
        portalError.code === 'TIMEOUT' ||
        portalError.status === 0 ||
        portalError.status === 504);

    const heading = isRoutingError
      ? 'API Proxy Routing Error (HTML/PHP Returned)'
      : isBackendDown
        ? 'Backend API Server Unreachable'
        : 'MySQL Database Connection Unavailable';

    const nodeLabel = isRoutingError
      ? 'Misrouted (HTML/PHP)'
      : diag?.backendReachable
        ? `Online (HTTP ${diag.backendStatus || 200})`
        : isBackendDown
          ? 'Unreachable'
          : 'Unknown';

    const dbLabel = diag?.dbConnected
      ? 'Connected'
      : diag?.dbErrorCode
        ? `Unavailable (${diag.dbErrorCode})`
        : 'Unavailable';

    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center justify-center mx-auto">
            <Database className="w-7 h-7" />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-bold uppercase tracking-wider">
            {portalError.code || 'SERVICE_UNAVAILABLE'}
          </span>
          <h1 className="text-xl font-black">{heading}</h1>
          <p className="text-xs text-slate-300 leading-relaxed break-words">
            {portalError.message}
          </p>

          <div className="grid grid-cols-2 gap-2.5 text-left text-[11px]">
            <div className="bg-slate-950/70 rounded-xl p-3 border border-slate-800">
              <p className="text-slate-500 uppercase tracking-wider text-[10px] font-semibold">Node.js API (/api/health)</p>
              <p className={`mt-1 font-bold ${diag?.backendReachable ? 'text-emerald-400' : 'text-rose-400'}`}>
                {nodeLabel}
              </p>
            </div>
            <div className="bg-slate-950/70 rounded-xl p-3 border border-slate-800">
              <p className="text-slate-500 uppercase tracking-wider text-[10px] font-semibold">MySQL (/api/health/db)</p>
              <p className={`mt-1 font-bold ${diag?.dbConnected ? 'text-emerald-400' : 'text-rose-400'}`}>
                {dbLabel}
              </p>
            </div>
          </div>

          {(portalError.url || diag?.failingEndpoint) && (
            <p className="text-[11px] text-slate-400 font-mono break-all bg-slate-950/60 px-3 py-2 rounded-xl border border-slate-800/80">
              Endpoint: {portalError.url || diag?.failingEndpoint}
            </p>
          )}

          <div className="bg-slate-950/70 rounded-2xl p-4 border border-slate-800 text-left text-[11px] text-slate-400 space-y-1.5">
            <p className="font-semibold text-slate-200">Production Checklist:</p>
            <p>1. Verify <span className="font-mono text-slate-300">DB_HOST</span>, <span className="font-mono text-slate-300">DB_PORT</span>, <span className="font-mono text-slate-300">DB_NAME</span>, <span className="font-mono text-slate-300">DB_USER</span>, and <span className="font-mono text-slate-300">DB_PASS</span> / <span className="font-mono text-slate-300">DB_PASSWORD</span> in server <span className="font-mono text-slate-300">.env</span>.</p>
            <p>2. Confirm the Node.js backend (<span className="font-mono text-slate-300">npm run build && npm start</span>) is running and listening on <span className="font-mono text-slate-300">PORT</span>.</p>
            <p>3. Confirm Apache/LiteSpeed/Nginx routes <span className="font-mono text-slate-300">/api/*</span> to Node.js rather than <span className="font-mono text-slate-300">index.html</span> or PHP.</p>
          </div>

          <button
            type="button"
            onClick={() => void retryPortalInit()}
            className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    );
  }

  // 1. Main Domain -> Isolated SaaS Owner Super Administrator Portal
  if (portalMode === 'SAAS_MAIN') {
    const mainDomain = portalContext?.mainDomain || 'solarurja.com';
    if (!saasOwner) {
      return (
        <SaasLoginView
          mainDomain={mainDomain}
          initialized={portalContext?.saasAuth?.initialized}
          allowPublicRegistration={Boolean(portalContext?.saasAuth?.allowPublicRegistration)}
          onAuthenticated={(owner, token) => setSaasAuthenticated(owner, token)}
          onRetryInit={retryPortalInit}
        />
      );
    }
    return <SaasPortalApp owner={saasOwner} mainDomain={mainDomain} onLogout={logoutSaasOwner} />;
  }

  // 2. Unregistered Client Subdomain
  if (portalContext && !portalContext.found) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-black">Workspace Subdomain Not Found</h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            No registered Solar Urja ERP tenant workspace exists for{' '}
            <span className="font-mono text-amber-400">
              {portalContext.requestedSubdomain || 'this subdomain'}
            </span>
            . Contact your SaaS administrator to provision this workspace.
          </p>
          <a
            href={window.location.pathname}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Main SaaS Portal</span>
          </a>
        </div>
      </div>
    );
  }

  // 3. Suspended / Expired / Deactivated Client Tenant Access Lock (Non-destructive)
  if (tenantSubscription && !tenantSubscription.accessAllowed) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-bold uppercase tracking-wider">
            {tenantSubscription.effectiveStatus}
          </span>
          <h1 className="text-xl font-black">{tenantBranding.companyName || 'Solar Urja Workspace'}</h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            {tenantSubscription.blockMessage ||
              'Access to this Solar Urja ERP workspace is currently paused pending subscription renewal or administrator reactivation.'}
          </p>
          <div className="bg-slate-950/70 rounded-2xl p-4 border border-slate-800 text-left text-xs space-y-1 text-slate-400">
            <p>
              Plan: <strong className="text-white">{tenantSubscription.planName}</strong>
            </p>
            <p>
              Billing Expiry: <strong className="text-white">{tenantSubscription.endDate.slice(0, 10)}</strong>
            </p>
            <p className="text-emerald-400 font-semibold pt-1">
              All client customers, projects, invoices, and accounting records are safely preserved.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 4. Tenant Login or Authenticated Client ERP
  if (!isAuthenticated || !currentUser) {
    return <LoginView />;
  }

  return (
    <AppProvider>
      <MainLayout />
    </AppProvider>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ProtectedApp />
      </AuthProvider>
    </ErrorBoundary>
  );
}
