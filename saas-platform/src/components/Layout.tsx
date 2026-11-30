import React from 'react';
import {
  LayoutDashboard,
  Building2,
  Package,
  CreditCard,
  Database,
  BarChart3,
  Shield,
  Settings,
  LogOut,
  Sun,
  AlertTriangle,
  Menu,
  X
} from 'lucide-react';
import { SaasAdmin } from '../types/saas';

export type NavSection =
  | 'dashboard'
  | 'organizations'
  | 'packages'
  | 'billing'
  | 'db_ops'
  | 'reports'
  | 'security'
  | 'settings';

interface LayoutProps {
  admin: SaasAdmin;
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  onLogout: () => void;
  maintenanceBanner?: { enabled: boolean; message: string } | null;
  children: React.ReactNode;
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view' },
  { id: 'organizations', label: 'Organizations', icon: Building2, permission: 'organizations.view' },
  { id: 'packages', label: 'Packages & Plans', icon: Package, permission: 'packages.view' },
  { id: 'billing', label: 'Subscriptions & Billing', icon: CreditCard, permission: 'subscriptions.view' },
  { id: 'db_ops', label: 'Database Operations', icon: Database, permission: 'db.health' },
  { id: 'reports', label: 'Revenue & Reports', icon: BarChart3, permission: 'reports.view' },
  { id: 'security', label: 'Admins, RBAC & Audit', icon: Shield, permission: 'audit.view' },
  { id: 'settings', label: 'System Settings', icon: Settings, permission: 'settings.manage' }
];

export function hasPerm(admin: SaasAdmin, perm: string): boolean {
  if (admin.permissions.includes('*') || admin.roleName === 'Super Admin') return true;
  if (admin.permissions.includes(perm)) return true;
  const domain = perm.split('.')[0];
  return admin.permissions.includes(`${domain}.*`);
}

export const Layout: React.FC<LayoutProps> = ({
  admin,
  activeNav,
  onSelectNav,
  onLogout,
  maintenanceBanner,
  children
}) => {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const visibleNav = NAV_ITEMS.filter(item => hasPerm(admin, item.permission) || item.id === 'dashboard');
  const activeItem = NAV_ITEMS.find(n => n.id === activeNav);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 w-64 select-none">
      <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-800">
        <div className="w-8 h-8 rounded bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
          <Sun className="w-4 h-4 stroke-[2.2]" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold text-white truncate">SolarPulse SaaS</div>
          <div className="text-[11px] text-slate-400 font-mono truncate">Control Plane v1.0</div>
        </div>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {visibleNav.map(item => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                onSelectNav(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-slate-800 text-white border border-slate-700'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60 border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 bg-slate-950/40">
        <div className="text-xs font-semibold text-white truncate">{admin.name}</div>
        <div className="text-[11px] text-slate-400 truncate">{admin.email}</div>
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-[10px] font-mono uppercase tracking-wider text-amber-400">
            {admin.roleName}
          </span>
          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-400 transition-colors"
            title="Sign Out"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block shrink-0">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10">{sidebarContent}</div>
          <div className="flex-1 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div>
              <div className="text-sm font-semibold text-slate-900">{activeItem?.label || 'Dashboard'}</div>
              <div className="text-[11px] text-slate-500">Isolated Multi-Tenant Rejoy Solar ERP Control</div>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-4 text-xs text-slate-500 font-mono">
            <span>Control DB: MySQL 8</span>
            <span className="text-slate-300">|</span>
            <span>Session: {admin.roleName}</span>
          </div>
        </header>

        {maintenanceBanner?.enabled && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-8 py-2.5 flex items-center gap-2 text-xs text-amber-900 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Maintenance Mode Active: {maintenanceBanner.message}</span>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
