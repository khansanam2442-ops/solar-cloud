export interface ErpFeatureDef {
  featureKey: string;
  label: string;
  description: string;
}

export interface ErpModuleDef {
  moduleKey: string;
  label: string;
  category: 'Core' | 'Operations' | 'Supply Chain' | 'Finance & HR' | 'Administration';
  description: string;
  features: ErpFeatureDef[];
}

export const ERP_MODULE_CATALOG: ErpModuleDef[] = [
  {
    moduleKey: 'dashboard',
    label: 'Executive & Role Dashboards',
    category: 'Core',
    description: 'KPI analytics, role-specific overviews, and daily solar pipeline metrics.',
    features: [
      { featureKey: 'dashboard.view', label: 'Analytics Dashboard', description: 'Access KPI dashboards across roles' }
    ]
  },
  {
    moduleKey: 'control_center',
    label: 'Customer Control Center',
    category: 'Core',
    description: '360-degree project command center linking CRM, stages, financials, and docs.',
    features: [
      { featureKey: 'control_center.view', label: 'Project 360 Workspace', description: 'Unified customer & project control view' }
    ]
  },
  {
    moduleKey: 'crm',
    label: 'CRM, Leads & Quotations',
    category: 'Operations',
    description: 'Lead capture, customer directory, and kW solar proposal PDF generation.',
    features: [
      { featureKey: 'crm.leads', label: 'Leads Pipeline', description: 'Lead tracking, follow-ups, and conversions' },
      { featureKey: 'crm.customers', label: 'Customer Directory', description: 'Customer master records & site profiles' },
      { featureKey: 'crm.quotations', label: 'Quotations & Proposals', description: 'Solar quotation builder & PDF export' }
    ]
  },
  {
    moduleKey: 'projects',
    label: 'EPC Project Execution',
    category: 'Operations',
    description: 'End-to-end solar EPC stages, team assignment, checklists, and stage photos.',
    features: [
      { featureKey: 'projects.manage', label: 'Project Lifecycle', description: 'Create projects, track kW capacity & timelines' },
      { featureKey: 'projects.stages', label: 'Stage Approvals & Media', description: 'Checklists, photo proof, and stage sign-offs' }
    ]
  },
  {
    moduleKey: 'survey',
    label: 'Technical Site Surveys',
    category: 'Operations',
    description: 'Shadow analysis, roof dimensions, load audit, and feasibility scoring.',
    features: [
      { featureKey: 'survey.manage', label: 'Field Site Surveys', description: 'Submit and approve engineering site surveys' }
    ]
  },
  {
    moduleKey: 'live_tracking',
    label: 'Live Field Workforce GPS',
    category: 'Operations',
    description: 'Real-time field engineer GPS telemetry, presence status, and map monitoring.',
    features: [
      { featureKey: 'live_tracking.view', label: 'GPS Telemetry Map', description: 'Live workforce location & SSE stream' }
    ]
  },
  {
    moduleKey: 'inventory',
    label: 'Sales, Purchase, BOM & Warehouses',
    category: 'Supply Chain',
    description: 'BOM allocation, vendors, POs, multi-warehouse stock, returns, and B2B invoicing.',
    features: [
      { featureKey: 'inventory.products', label: 'Product Catalog & Stock', description: 'SKU inventory, reorder alerts & stock audits' },
      { featureKey: 'inventory.bom', label: 'Bill of Materials (BOM)', description: 'Project material estimation & allocation' },
      { featureKey: 'inventory.purchase_orders', label: 'Vendors & Purchase Orders', description: 'Vendor directory, POs & GRN receipts' },
      { featureKey: 'inventory.warehouses', label: 'Multi-Warehouse Transfers', description: 'Warehouse stock ledgers & inter-site moves' },
      { featureKey: 'inventory.returns', label: 'Sales & Purchase Returns', description: 'Credit/debit return adjustments' },
      { featureKey: 'inventory.vendor_sales_invoices', label: 'Vendor B2B Sales Invoices', description: 'Inter-company & vendor B2B GST invoicing' }
    ]
  },
  {
    moduleKey: 'finance',
    label: 'Accounting, GST & Finance Suite',
    category: 'Finance & HR',
    description: 'Double-entry ledger, customer receipts, vendor bills, banking, TDS, budgets & assets.',
    features: [
      { featureKey: 'finance.invoices', label: 'Customer Sales Invoices', description: 'GST tax invoices & payment milestones' },
      { featureKey: 'finance.ledger', label: 'Double-Entry Ledger & COA', description: 'Chart of accounts, journals & trial balance' },
      { featureKey: 'finance.banking', label: 'Cash, Bank & Reconciliation', description: 'Bank transfers & statement reconciliation' },
      { featureKey: 'finance.gst', label: 'GST, E-Invoice IRN & TDS', description: 'CGST/SGST/IGST filings, IRN & TDS challans' },
      { featureKey: 'finance.assets', label: 'Fixed Assets & Budgets', description: 'Asset depreciation & fiscal budgets' },
      { featureKey: 'finance.tally_sync', label: 'Tally Prime Sync', description: 'Automated Tally voucher integration' }
    ]
  },
  {
    moduleKey: 'hrms',
    label: 'HRMS, Attendance, Leaves & Payroll',
    category: 'Finance & HR',
    description: 'Employee directory, GPS check-in, leave approvals, holidays, and monthly payslips.',
    features: [
      { featureKey: 'hrms.employees', label: 'Employee Directory & Docs', description: 'Staff onboarding, KYC docs & profiles' },
      { featureKey: 'hrms.attendance', label: 'GPS Attendance & Fuel Claims', description: 'Site punch-in/out & fuel reimbursement' },
      { featureKey: 'hrms.leaves', label: 'Leave Management', description: 'Leave balances & approval workflows' },
      { featureKey: 'hrms.payroll', label: 'Payroll & Payslip PDF', description: 'Monthly salary run & bank payslips' }
    ]
  },
  {
    moduleKey: 'service',
    label: 'Service Tickets & AMC Contracts',
    category: 'Operations',
    description: 'O&M fault tickets, technician dispatch, resolution audit, and annual AMC renewals.',
    features: [
      { featureKey: 'service.tickets', label: 'Support & Maintenance Tickets', description: 'Ticket dispatch & technician updates' },
      { featureKey: 'service.amc', label: 'AMC Contract Tracking', description: 'Annual maintenance schedules & renewals' }
    ]
  },
  {
    moduleKey: 'reports',
    label: 'MIS & Compliance Reports',
    category: 'Finance & HR',
    description: 'Sales, purchase, customer/vendor ledgers, stock, payroll, and attendance exports.',
    features: [
      { featureKey: 'reports.view', label: 'Operational & Financial Reports', description: 'Full reporting suite & CSV/PDF exports' }
    ]
  },
  {
    moduleKey: 'customer_portal',
    label: 'Customer Self-Service Portal',
    category: 'Core',
    description: 'Dedicated homeowner/client login for project progress, invoices, and support.',
    features: [
      { featureKey: 'customer_portal.view', label: 'Client Portal Login', description: 'External customer access & ticket raising' }
    ]
  },
  {
    moduleKey: 'users',
    label: 'User Management',
    category: 'Administration',
    description: 'Staff logins, account status controls, and password administration.',
    features: [
      { featureKey: 'users.manage', label: 'ERP User Provisioning', description: 'Create/disable staff & customer logins' }
    ]
  },
  {
    moduleKey: 'settings',
    label: 'System Settings, SMTP & RBAC',
    category: 'Administration',
    description: 'Company profile, role ACL matrix, Gmail SMTP, WhatsApp, and DB controls.',
    features: [
      { featureKey: 'settings.general', label: 'Company Branding & General', description: 'Company profile, logo & tax settings' },
      { featureKey: 'settings.acl', label: 'Role-Based Access Control', description: 'Granular role permission matrix' },
      { featureKey: 'settings.email', label: 'Tenant SMTP Email Engine', description: 'Encrypted Gmail/SMTP dispatch' },
      { featureKey: 'settings.whatsapp', label: 'WhatsApp Notifications', description: 'Customer WhatsApp message templates' }
    ]
  }
];

export const DEFAULT_PACKAGE_MODULES: Record<string, string[]> = {
  'pkg-starter': ['dashboard', 'control_center', 'crm', 'projects', 'survey', 'service', 'users', 'settings'],
  'pkg-growth': ['dashboard', 'control_center', 'crm', 'projects', 'survey', 'live_tracking', 'inventory', 'service', 'reports', 'customer_portal', 'users', 'settings'],
  'pkg-enterprise': ERP_MODULE_CATALOG.map(m => m.moduleKey)
};

export function buildDefaultFeaturesForPackage(pkgId: string, enabledModuleKeys: string[]): Array<{
  id: string;
  package_id: string;
  module_key: string;
  feature_key: string;
  is_enabled: number;
}> {
  const modSet = new Set(enabledModuleKeys);
  const rows: Array<{ id: string; package_id: string; module_key: string; feature_key: string; is_enabled: number }> = [];
  for (const mod of ERP_MODULE_CATALOG) {
    const modEnabled = modSet.has(mod.moduleKey) ? 1 : 0;
    for (const feat of mod.features) {
      // Starter skips vendor B2B invoicing even if inventory added later, Enterprise includes all
      let isEnabled = modEnabled;
      if (pkgId === 'pkg-growth' && feat.featureKey === 'inventory.vendor_sales_invoices') {
        isEnabled = 0;
      }
      rows.push({
        id: `${pkgId}:${feat.featureKey}`,
        package_id: pkgId,
        module_key: mod.moduleKey,
        feature_key: feat.featureKey,
        is_enabled: isEnabled
      });
    }
  }
  return rows;
}
