import React, { useEffect, useState } from 'react';
import { saasApi, setCsrfToken } from './services/saasApi';
import { SaasAdmin } from './types/saas';
import { AuthScreen } from './components/AuthScreen';
import { Layout, NavSection } from './components/Layout';
import { DashboardView } from './components/DashboardView';
import { OrganizationsView } from './components/OrganizationsView';
import { PackagesView } from './components/PackagesView';
import { SubscriptionsBillingView } from './components/SubscriptionsBillingView';
import { DbOperationsView } from './components/DbOperationsView';
import { ReportsView } from './components/ReportsView';
import { AdminSecurityView } from './components/AdminSecurityView';
import { SystemSettingsView } from './components/SystemSettingsView';

const PATH_TO_NAV: Record<string, NavSection> = {
  '/': 'dashboard',
  '/dashboard': 'dashboard',
  '/organizations': 'organizations',
  '/packages': 'packages',
  '/billing': 'billing',
  '/db-ops': 'db_ops',
  '/reports': 'reports',
  '/security': 'security',
  '/settings': 'settings'
};

const NAV_TO_PATH: Record<NavSection, string> = {
  dashboard: '/dashboard',
  organizations: '/organizations',
  packages: '/packages',
  billing: '/billing',
  db_ops: '/db-ops',
  reports: '/reports',
  security: '/security',
  settings: '/settings'
};

function getInitialNavFromPath(): NavSection {
  if (typeof window === 'undefined') return 'dashboard';
  const clean = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  return PATH_TO_NAV[clean] || 'dashboard';
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [admin, setAdmin] = useState<SaasAdmin | null>(null);
  const [dbConnected, setDbConnected] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [activeNav, setActiveNav] = useState<NavSection>(getInitialNavFromPath);
  const [maintenanceBanner, setMaintenanceBanner] = useState<{ enabled: boolean; message: string } | null>(null);

  const checkSession = async () => {
    setBooting(true);
    try {
      const status = await saasApi.getBootstrapStatus();
      setDbConnected(Boolean(status.dbConnected));
      setDbError(status.dbStatus?.lastError || null);
      setNeedsBootstrap(Boolean(status.needsBootstrap));

      if (status.dbConnected && !status.needsBootstrap) {
        try {
          const me = await saasApi.me();
          if (me.csrfToken) setCsrfToken(me.csrfToken);
          setAdmin(me.admin);
        } catch {
          setAdmin(null);
        }
      }
    } catch {
      setAdmin(null);
    } finally {
      setBooting(false);
    }
  };

  const loadMaintenance = async () => {
    try {
      const res = await saasApi.getSettings();
      setMaintenanceBanner(res.maintenanceMode || null);
    } catch {}
  };

  useEffect(() => {
    checkSession();
  }, []);

  useEffect(() => {
    if (booting || typeof window === 'undefined') return;
    const currentPath = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
    if (!admin) {
      if (currentPath !== '/login') {
        window.history.replaceState(null, '', '/login');
      }
      return;
    }
    const target = NAV_TO_PATH[activeNav] || '/dashboard';
    if (currentPath === '/login' || currentPath !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [booting, admin, activeNav]);

  useEffect(() => {
    if (admin) loadMaintenance();
  }, [admin]);

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs text-slate-500 font-medium">
        Connecting to SolarPulse SaaS Control Plane...
      </div>
    );
  }

  if (!admin) {
    return (
      <AuthScreen
        dbConnected={dbConnected}
        dbError={dbError}
        needsBootstrap={needsBootstrap}
        onAuthenticated={a => {
          setAdmin(a);
          setNeedsBootstrap(false);
        }}
        onRetryStatus={checkSession}
      />
    );
  }

  return (
    <Layout
      admin={admin}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      maintenanceBanner={maintenanceBanner}
      onLogout={async () => {
        await saasApi.logout().catch(() => {});
        setCsrfToken('');
        setAdmin(null);
      }}
    >
      {activeNav === 'dashboard' && <DashboardView onNavigate={setActiveNav} />}
      {activeNav === 'organizations' && <OrganizationsView />}
      {activeNav === 'packages' && <PackagesView />}
      {activeNav === 'billing' && <SubscriptionsBillingView />}
      {activeNav === 'db_ops' && <DbOperationsView />}
      {activeNav === 'reports' && <ReportsView />}
      {activeNav === 'security' && <AdminSecurityView currentAdmin={admin} />}
      {activeNav === 'settings' && <SystemSettingsView onMaintenanceUpdated={loadMaintenance} />}
    </Layout>
  );
}

export default App;
