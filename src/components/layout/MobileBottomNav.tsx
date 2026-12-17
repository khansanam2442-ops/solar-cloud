import React from 'react';
import { useApp, AppView, HrmsTab } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import {
  LayoutDashboard,
  Users,
  SunMedium,
  Layers,
  CreditCard,
  Wrench,
  ShoppingCart,
  UserSquare2,
  Receipt,
  Calendar
} from 'lucide-react';

interface NavCandidate {
  key: string;
  label: string;
  isActive: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  isCenterAccent?: boolean;
}

export const MobileBottomNav: React.FC = () => {
  const { activeView, setActiveView, activeHrmsTab, openHrmsTab } = useApp();
  const { isCustomer, canAccessModule, hasPermission } = useAuth();

  const buttonClass = (isActive: boolean) =>
    `flex-1 min-w-0 flex flex-col items-center justify-center py-2 px-1 text-[11px] font-semibold transition-colors select-none min-h-[48px] ${
      isActive ? 'text-amber-600 font-bold' : 'text-slate-500 hover:text-slate-800'
    }`;

  if (isCustomer) {
    return (
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 flex items-center justify-around px-2 pb-[env(safe-area-inset-bottom)] shadow-lg">
        {canAccessModule('customer_portal') && (
          <button
            type="button"
            onClick={() => setActiveView('customer_portal')}
            className={buttonClass(activeView === 'customer_portal')}
          >
            <SunMedium className="w-5 h-5 mb-0.5 shrink-0" />
            <span className="truncate max-w-full">My Project</span>
          </button>
        )}
        {canAccessModule('customer_control_center') && (
          <button
            type="button"
            onClick={() => setActiveView('customer_control_center')}
            className={buttonClass(activeView === 'customer_control_center')}
          >
            <Layers className="w-5 h-5 mb-0.5 shrink-0" />
            <span className="truncate max-w-full">Timeline</span>
          </button>
        )}
        {canAccessModule('service') && (
          <button
            type="button"
            onClick={() => setActiveView('service')}
            className={buttonClass(activeView === 'service')}
          >
            <Wrench className="w-5 h-5 mb-0.5 shrink-0" />
            <span className="truncate max-w-full">Support</span>
          </button>
        )}
      </nav>
    );
  }

  const goHrms = (tab: HrmsTab) => {
    openHrmsTab(tab);
  };

  const isEmployeeFocusedRole = !canAccessModule('finance') && !canAccessModule('sales_purchase');
  const defaultWorkTab: HrmsTab = 'ATTENDANCE';

  const candidates: NavCandidate[] = [];

  if (canAccessModule('dashboard')) {
    candidates.push({
      key: 'dashboard',
      label: 'Overview',
      isActive: activeView === 'dashboard',
      onClick: () => setActiveView('dashboard' as AppView),
      icon: <LayoutDashboard className="w-5 h-5 mb-0.5 shrink-0" />
    });
  }

  if (isEmployeeFocusedRole && canAccessModule('hrms')) {
    if (canAccessModule('projects_all')) {
      candidates.push({
        key: 'projects_all',
        label: 'Projects',
        isActive: activeView === 'projects_all',
        onClick: () => setActiveView('projects_all'),
        icon: <SunMedium className="w-5 h-5 mb-0.5 shrink-0" />
      });
    }

    candidates.push({
      key: 'hrms_work',
      label: 'Work / HR',
      isActive: activeView === 'hrms' && activeHrmsTab !== 'EXPENSES' && activeHrmsTab !== 'LEAVES',
      onClick: () => goHrms(defaultWorkTab),
      icon: <UserSquare2 className="w-5 h-5 mb-0.5 shrink-0" />
    });

    candidates.push({
      key: 'hrms_leaves',
      label: 'Leaves',
      isActive: activeView === 'hrms' && activeHrmsTab === 'LEAVES',
      onClick: () => goHrms('LEAVES'),
      icon: <Calendar className="w-5 h-5 mb-0.5 shrink-0" />
    });

    candidates.push({
      key: 'hrms_expenses',
      label: 'Claims',
      isActive: activeView === 'hrms' && activeHrmsTab === 'EXPENSES',
      onClick: () => goHrms('EXPENSES'),
      icon: <Receipt className="w-5 h-5 mb-0.5 shrink-0" />
    });
  } else {
    if (canAccessModule('crm_leads')) {
      candidates.push({
        key: 'crm_leads',
        label: 'Leads',
        isActive: activeView === 'crm_leads',
        onClick: () => setActiveView('crm_leads'),
        icon: <Users className="w-5 h-5 mb-0.5 shrink-0" />
      });
    }

    if (canAccessModule('sales_purchase')) {
      candidates.push({
        key: 'sales_purchase',
        label: 'Sales/PO',
        isActive:
          activeView.startsWith('sales_') ||
          activeView.startsWith('purchase_') ||
          activeView.startsWith('inventory_') ||
          activeView === 'sales_purchase',
        onClick: () => setActiveView('sales_purchase'),
        icon: <ShoppingCart className="w-5 h-5 mb-0.5 shrink-0" />
      });
    }

    if (canAccessModule('customer_control_center')) {
      candidates.push({
        key: 'customer_control_center',
        label: 'Control Hub',
        isActive: activeView === 'customer_control_center',
        onClick: () => setActiveView('customer_control_center'),
        icon: <Layers className="w-5 h-5" />,
        isCenterAccent: true
      });
    }

    if (canAccessModule('projects_all')) {
      candidates.push({
        key: 'projects_all',
        label: 'Projects',
        isActive: activeView === 'projects_all',
        onClick: () => setActiveView('projects_all'),
        icon: <SunMedium className="w-5 h-5 mb-0.5 shrink-0" />
      });
    }

    if (canAccessModule('finance')) {
      candidates.push({
        key: 'finance',
        label: 'Finance',
        isActive: activeView === 'finance',
        onClick: () => setActiveView('finance'),
        icon: <CreditCard className="w-5 h-5 mb-0.5 shrink-0" />
      });
    } else if (canAccessModule('hrms')) {
      candidates.push({
        key: 'hrms',
        label: 'Work / HR',
        isActive: activeView === 'hrms',
        onClick: () => goHrms(defaultWorkTab),
        icon: <UserSquare2 className="w-5 h-5 mb-0.5 shrink-0" />
      });
    }
  }

  // Strictly enforce max 5 items on the sticky bottom bar
  const visibleItems = candidates.slice(0, 5);

  return (
    <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 flex items-center justify-around px-1.5 pb-[env(safe-area-inset-bottom)] shadow-lg">
      {visibleItems.map(item =>
        item.isCenterAccent ? (
          <button
            key={item.key}
            type="button"
            onClick={item.onClick}
            className={`flex-1 min-w-0 min-h-[48px] flex flex-col items-center justify-center py-1.5 px-1 transition-transform active:scale-95 ${
              item.isActive ? 'text-amber-600' : 'text-slate-600'
            }`}
          >
            <div
              className={`p-1.5 rounded-xl shadow-2xs ${
                item.isActive ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {item.icon}
            </div>
            <span className="text-[10px] font-bold mt-0.5 truncate max-w-full whitespace-nowrap">
              {item.label}
            </span>
          </button>
        ) : (
          <button
            key={item.key}
            type="button"
            onClick={item.onClick}
            className={buttonClass(item.isActive)}
          >
            {item.icon}
            <span className="truncate max-w-full whitespace-nowrap">{item.label}</span>
          </button>
        )
      )}
    </nav>
  );
};

