import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { AdminDashboard } from '../dashboards/AdminDashboard';
import { SalesDashboard } from '../dashboards/SalesDashboard';
import { ProjectDashboard } from '../dashboards/ProjectDashboard';
import { FieldDashboard } from '../dashboards/FieldDashboard';
import { ServiceDashboard } from '../dashboards/ServiceDashboard';
import { FinanceDashboard } from '../dashboards/FinanceDashboard';
import { HrDashboard } from '../dashboards/HrDashboard';
import { CustomerPortalView } from './CustomerPortalView';
import { FieldLocationSharer } from '../tracking/FieldLocationSharer';

export const DashboardView: React.FC = () => {
  const { currentRole, isCustomer } = useAuth();

  if (isCustomer || currentRole === 'Customer') {
    return <CustomerPortalView />;
  }

  let dashboardContent: React.ReactNode;
  switch (currentRole) {
    case 'Admin':
      dashboardContent = <AdminDashboard />;
      break;

    case 'Sales Manager':
    case 'Sales Executive':
      dashboardContent = <SalesDashboard />;
      break;

    case 'Project Manager':
      dashboardContent = <ProjectDashboard />;
      break;

    case 'Site Survey Engineer':
    case 'Site Inspector':
    case 'Civil Team':
    case 'Structure Team':
    case 'Installation Team':
    case 'Electrical Team':
      dashboardContent = <FieldDashboard />;
      break;

    case 'Service Manager':
    case 'Technician':
      dashboardContent = <ServiceDashboard />;
      break;

    case 'Accountant':
      dashboardContent = <FinanceDashboard />;
      break;

    case 'HR Manager':
      dashboardContent = <HrDashboard />;
      break;

    default:
      dashboardContent = <AdminDashboard />;
      break;
  }

  return (
    <div className="space-y-6">
      <FieldLocationSharer />
      {dashboardContent}
    </div>
  );
};
