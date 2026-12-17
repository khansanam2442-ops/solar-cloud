import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DEFAULT_SYSTEM_ACL_CONFIG } from '../src/services/aclDefaults';
import { buildStandardWorkflowStages } from '../src/services/workflowStages';
import { DEFAULT_TENANT_ID, getCurrentTenantId } from './utils/tenantRequestContext';

const nowIso = () => new Date().toISOString();
const todayStr = () => new Date().toISOString().slice(0, 10);
const uid = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function paginate<T>(items: T[], page = 1, limit = 20) {
  const p = Math.max(1, Number(page) || 1);
  const l = Math.max(1, Math.min(200, Number(limit) || 20));
  const totalCount = items.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / l));
  const offset = (p - 1) * l;
  return {
    data: items.slice(offset, offset + l),
    items: items.slice(offset, offset + l),
    pagination: { page: p, limit: l, totalCount, totalPages, total: totalCount }
  };
}

function upsertById<T extends Record<string, any>>(list: T[], item: T, prefix = 'rec'): T {
  const clean: Record<string, any> = { ...item };
  if (!clean.id) clean.id = uid(prefix);
  const idx = list.findIndex((x) => x.id === clean.id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...clean, updatedAt: nowIso() } as T;
    return list[idx];
  }
  const created = { createdAt: nowIso(), ...clean, updatedAt: nowIso() } as unknown as T;
  list.unshift(created);
  return created;
}

function removeById<T extends Record<string, any>>(list: T[], id: string): boolean {
  const idx = list.findIndex((x) => x.id === id);
  if (idx >= 0) {
    list.splice(idx, 1);
    return true;
  }
  return false;
}

const DEFAULT_SETTINGS = {
  companyName: 'SOLAR URJA ERP',
  companyAddress: 'PLOT NO- 14, STREET NO- 14B, PRAGATI NAGAR, RISALI BHILAI, Chhattisgarh 490006',
  companyPhone: '+91 98250 12345',
  companyEmail: 'support@solarurja.com',
  companyGst: '22AAOCR0748K1Z5',
  logoUrl: '/logo-dark.png',
  currencySymbol: '₹',
  taxRatePercent: 18,
  tallyServerUrl: '',
  tallyCompany: 'Solar Urja 2026-27',
  tallyStatus: 'NOT CONFIGURED',
  whatsAppStatus: 'SANDBOX_READY'
};

const DEFAULT_COA = [
  { id: 'acc-1010', code: '1010', name: 'Cash in Hand (Petty Cash)', accountType: 'ASSET', subType: 'Cash', openingBalance: 50000, currentBalance: 50000, isSystem: true, isActive: true },
  { id: 'acc-1020', code: '1020', name: 'Primary Current Bank Account', accountType: 'ASSET', subType: 'Bank', openingBalance: 1250000, currentBalance: 1250000, isSystem: true, isActive: true },
  { id: 'acc-1090', code: '1090', name: 'Unidentified Funds Clearing', accountType: 'ASSET', subType: 'Current Asset', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-1100', code: '1100', name: 'Accounts Receivable (Sundry Debtors)', accountType: 'ASSET', subType: 'Current Asset', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-1150', code: '1150', name: 'Input GST Credit (ITC Receivable)', accountType: 'ASSET', subType: 'Tax Asset', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-1200', code: '1200', name: 'Solar Inventory & Stock-in-Hand', accountType: 'ASSET', subType: 'Inventory', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-1500', code: '1500', name: 'Fixed Assets - Plant, Tools & Vehicles', accountType: 'ASSET', subType: 'Fixed Asset', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-1590', code: '1590', name: 'Accumulated Depreciation', accountType: 'ASSET', subType: 'Contra Asset', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2010', code: '2010', name: 'Accounts Payable (Sundry Creditors)', accountType: 'LIABILITY', subType: 'Current Liability', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2050', code: '2050', name: 'Bank Overdraft & OD Facilities', accountType: 'LIABILITY', subType: 'Loans & Borrowings', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2100', code: '2100', name: 'Output GST Payable', accountType: 'LIABILITY', subType: 'Tax Liability', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2150', code: '2150', name: 'TDS Payable', accountType: 'LIABILITY', subType: 'Tax Liability', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2200', code: '2200', name: 'Payroll & Salary Payable', accountType: 'LIABILITY', subType: 'Current Liability', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2300', code: '2300', name: 'Customer Advance & Booking Deposits', accountType: 'LIABILITY', subType: 'Current Liability', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-2400', code: '2400', name: 'Suspense Account', accountType: 'LIABILITY', subType: 'Current Liability', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-3010', code: '3010', name: 'Share Capital / Owner Equity', accountType: 'EQUITY', subType: 'Capital', openingBalance: 1300000, currentBalance: 1300000, isSystem: true, isActive: true },
  { id: 'acc-3020', code: '3020', name: 'Retained Earnings & Reserves', accountType: 'EQUITY', subType: 'Reserves', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-4010', code: '4010', name: 'Solar EPC Installation Revenue', accountType: 'REVENUE', subType: 'Operating Revenue', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-4020', code: '4020', name: 'AMC & Service Maintenance Revenue', accountType: 'REVENUE', subType: 'Operating Revenue', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-4030', code: '4030', name: 'Vendor Sales & Equipment Trading Revenue', accountType: 'REVENUE', subType: 'Operating Revenue', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-4090', code: '4090', name: 'Other Income / Asset Disposal Gain-Loss', accountType: 'REVENUE', subType: 'Other Income', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5010', code: '5010', name: 'Cost of Solar Equipment & Materials (COGS)', accountType: 'EXPENSE', subType: 'Direct Cost', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5020', code: '5020', name: 'Site Execution & Subcontractor Costs', accountType: 'EXPENSE', subType: 'Direct Cost', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5030', code: '5030', name: 'Salaries, Wages & Payroll Expense', accountType: 'EXPENSE', subType: 'Operating Expense', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5040', code: '5040', name: 'Travel, Fuel & Field Operations Expense', accountType: 'EXPENSE', subType: 'Operating Expense', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5050', code: '5050', name: 'Office Rent, Utilities & Admin Overheads', accountType: 'EXPENSE', subType: 'Operating Expense', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5060', code: '5060', name: 'Depreciation & Amortization Expense', accountType: 'EXPENSE', subType: 'Non-Cash Expense', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true },
  { id: 'acc-5090', code: '5090', name: 'Bank Charges & Loss on Asset Disposal', accountType: 'EXPENSE', subType: 'Other Expense', openingBalance: 0, currentBalance: 0, isSystem: true, isActive: true }
];

const DEFAULT_MASTER_OPTIONS = [
  { id: 'mo-acc-asset', optionGroup: 'ACCOUNT_TYPE', code: 'ASSET', label: 'Asset', metadata: { baseGroup: 'ASSET', normalBalance: 'DEBIT' }, isSystem: true, isActive: true },
  { id: 'mo-acc-liability', optionGroup: 'ACCOUNT_TYPE', code: 'LIABILITY', label: 'Liability', metadata: { baseGroup: 'LIABILITY', normalBalance: 'CREDIT' }, isSystem: true, isActive: true },
  { id: 'mo-acc-equity', optionGroup: 'ACCOUNT_TYPE', code: 'EQUITY', label: 'Equity', metadata: { baseGroup: 'EQUITY', normalBalance: 'CREDIT' }, isSystem: true, isActive: true },
  { id: 'mo-acc-revenue', optionGroup: 'ACCOUNT_TYPE', code: 'REVENUE', label: 'Revenue', metadata: { baseGroup: 'REVENUE', normalBalance: 'CREDIT' }, isSystem: true, isActive: true },
  { id: 'mo-acc-expense', optionGroup: 'ACCOUNT_TYPE', code: 'EXPENSE', label: 'Expense', metadata: { baseGroup: 'EXPENSE', normalBalance: 'DEBIT' }, isSystem: true, isActive: true },
  { id: 'mo-reg-bank', optionGroup: 'REGISTER_TYPE', code: 'BANK', label: 'Bank Account', metadata: { baseBehavior: 'BANK', accountGroup: 'ASSET' }, isSystem: true, isActive: true },
  { id: 'mo-reg-cash', optionGroup: 'REGISTER_TYPE', code: 'CASH', label: 'Cash Register', metadata: { baseBehavior: 'CASH', accountGroup: 'ASSET' }, isSystem: true, isActive: true },
  { id: 'mo-reg-overdraft', optionGroup: 'REGISTER_TYPE', code: 'OVERDRAFT', label: 'Overdraft / OD Account', metadata: { baseBehavior: 'OVERDRAFT', accountGroup: 'LIABILITY', coaSubType: 'Loans & Borrowings' }, isSystem: true, isActive: true },
  { id: 'mo-ent-direct', optionGroup: 'ENTRY_TYPE', code: 'DIRECT_EXPENSE', label: 'Direct Expense', metadata: { requiresEmployee: false, requireApproval: false }, isSystem: true, isActive: true },
  { id: 'mo-ent-reimb', optionGroup: 'ENTRY_TYPE', code: 'REIMBURSEMENT', label: 'Employee Reimbursement', metadata: { requiresEmployee: true, requireApproval: true }, isSystem: true, isActive: true },
  { id: 'mo-ast-tools', optionGroup: 'ASSET_CATEGORY', code: 'TOOLS_TESTING_EQUIPMENT', label: 'Tools & Testing Equipment', metadata: {}, isSystem: true, isActive: true },
  { id: 'mo-ast-vehicles', optionGroup: 'ASSET_CATEGORY', code: 'VEHICLES_LOGISTICS', label: 'Vehicles & Logistics', metadata: {}, isSystem: true, isActive: true },
  { id: 'mo-ast-it', optionGroup: 'ASSET_CATEGORY', code: 'IT_COMPUTERS', label: 'IT & Computers', metadata: {}, isSystem: true, isActive: true },
  { id: 'mo-ast-machinery', optionGroup: 'ASSET_CATEGORY', code: 'MACHINERY_PLANT', label: 'Machinery & Plant', metadata: {}, isSystem: true, isActive: true },
  { id: 'mo-ast-furniture', optionGroup: 'ASSET_CATEGORY', code: 'OFFICE_FURNITURE_FIXTURES', label: 'Office Furniture & Fixtures', metadata: {}, isSystem: true, isActive: true }
];

export interface TenantWorkspace {
  tenantId: string;
  users: any[];
  employees: any[];
  customers: any[];
  leads: any[];
  projects: any[];
  payments: any[];
  expenses: any[];
  products: any[];
  product_packages: any[];
  vendors: any[];
  purchase_orders: any[];
  sales_invoices: any[];
  vendor_sales_invoices: any[];
  sales_returns: any[];
  purchase_returns: any[];
  attendance: any[];
  payslips: any[];
  holidays: any[];
  quotations: any[];
  surveys: any[];
  boms: any[];
  warehouses: any[];
  stock_movements: any[];
  stock_audits: any[];
  service_tickets: any[];
  service_ticket_history: any[];
  amc_contracts: any[];
  notifications: any[];
  settings: Record<string, any>;
  acl_config: any;
  acl_audit_logs: any[];
  leaves: any[];
  leaveBalances: Map<string, any>;
  work_sessions: any[];
  workforce_locations: any[];
  workforce_history: any[];
  employee_documents: any[];
  email_settings: any;
  accAccounts: any[];
  accJournals: any[];
  accBankAccounts: any[];
  accBankTransfers: any[];
  accBankReconciliations: any[];
  accVendorBills: any[];
  accVendorPayments: any[];
  accTdsEntries: any[];
  accBudgets: any[];
  accFixedAssets: any[];
  accDepLogs: any[];
  accAuditLogs: any[];
  accMasterOptions: any[];
  accCreditors: any[];
  accSuspenseEntries: any[];
  accSettings: Record<string, any>;
}

function createCleanWorkspace(
  tenantId: string,
  branding?: {
    companyName?: string;
    companyEmail?: string;
    companyPhone?: string;
    companyAddress?: string;
    companyGst?: string;
    logoUrl?: string;
  }
): TenantWorkspace {
  const companyName = branding?.companyName || (tenantId === DEFAULT_TENANT_ID ? DEFAULT_SETTINGS.companyName : 'Solar Urja Tenant ERP');
  const isDefault = tenantId === DEFAULT_TENANT_ID;
  return {
    tenantId,
    users: [],
    employees: [],
    customers: [],
    leads: [],
    projects: [],
    payments: [],
    expenses: [],
    products: [],
    product_packages: [],
    vendors: [],
    purchase_orders: [],
    sales_invoices: [],
    vendor_sales_invoices: [],
    sales_returns: [],
    purchase_returns: [],
    attendance: [],
    payslips: [],
    holidays: [],
    quotations: [],
    surveys: [],
    boms: [],
    warehouses: [],
    stock_movements: [],
    stock_audits: [],
    service_tickets: [],
    service_ticket_history: [],
    amc_contracts: [],
    notifications: [],
    settings: {
      ...DEFAULT_SETTINGS,
      companyName,
      companyEmail: branding?.companyEmail || DEFAULT_SETTINGS.companyEmail,
      companyPhone: branding?.companyPhone || DEFAULT_SETTINGS.companyPhone,
      companyAddress: branding?.companyAddress || '',
      companyGst: branding?.companyGst || '',
      logoUrl: branding?.logoUrl || '/logo-dark.png',
      tallyCompany: `${companyName} 2026-27`
    },
    acl_config: JSON.parse(JSON.stringify(DEFAULT_SYSTEM_ACL_CONFIG)),
    acl_audit_logs: [],
    leaves: [],
    leaveBalances: new Map(),
    work_sessions: [],
    workforce_locations: [],
    workforce_history: [],
    employee_documents: [],
    email_settings: null,
    accAccounts: JSON.parse(JSON.stringify(DEFAULT_COA)).map((a: any) =>
      isDefault ? a : { ...a, openingBalance: 0, currentBalance: 0 }
    ),
    accJournals: [],
    accBankAccounts: [
      {
        id: isDefault ? 'bank-primary-hdfc' : `bank-primary-${tenantId}`,
        accountName: `${companyName} Primary Current A/C`,
        accountType: 'BANK',
        bankName: 'Primary Bank',
        accountNumber: isDefault ? '50200084910234' : '',
        ifscCode: isDefault ? 'HDFC0001234' : '',
        branch: isDefault ? 'Bhilai Civic Center' : 'Main Branch',
        coaAccountId: 'acc-1020',
        openingBalance: isDefault ? 1250000 : 0,
        currentBalance: isDefault ? 1250000 : 0,
        isPrimary: true,
        isActive: true,
        createdAt: nowIso()
      },
      {
        id: isDefault ? 'bank-petty-cash' : `bank-cash-${tenantId}`,
        accountName: 'Office Petty Cash Vault',
        accountType: 'CASH',
        bankName: 'Cash Register',
        accountNumber: '',
        ifscCode: '',
        branch: 'Head Office',
        coaAccountId: 'acc-1010',
        openingBalance: isDefault ? 50000 : 0,
        currentBalance: isDefault ? 50000 : 0,
        isPrimary: false,
        isActive: true,
        createdAt: nowIso()
      }
    ],
    accBankTransfers: [],
    accBankReconciliations: [],
    accVendorBills: [],
    accVendorPayments: [],
    accTdsEntries: [],
    accBudgets: [],
    accFixedAssets: [],
    accDepLogs: [],
    accAuditLogs: [],
    accMasterOptions: JSON.parse(JSON.stringify(DEFAULT_MASTER_OPTIONS)),
    accCreditors: [],
    accSuspenseEntries: [],
    accSettings: {
      id: 'default',
      fiscalYearStartMonth: 4,
      activeFiscalYear: '2026-27',
      lockDate: null,
      currency: 'INR',
      approvalThreshold: 10000,
      requireExpenseApproval: true,
      autoPostErpVouchers: true,
      journalPrefix: 'JV-',
      billPrefix: 'BILL-',
      voucherPrefix: 'VOU-',
      defaultCashAccountId: 'acc-1010',
      defaultBankAccountId: 'acc-1020',
      defaultArAccountId: 'acc-1100',
      defaultApAccountId: 'acc-2010',
      defaultSalesAccountId: 'acc-4010',
      defaultCogsAccountId: 'acc-5010',
      defaultOutputGstAccountId: 'acc-2100',
      defaultInputGstAccountId: 'acc-1150',
      defaultTdsAccountId: 'acc-2150',
      defaultPayrollAccountId: 'acc-5030',
      defaultDepExpenseAccountId: 'acc-5060',
      defaultDisposalGainLossAccountId: 'acc-4090',
      defaultSuspenseAccountId: 'acc-2400',
      defaultSuspenseClearingAccountId: 'acc-1090'
    }
  };
}

class MockStore {
  private workspaces: Map<string, TenantWorkspace> = new Map();

  public getWorkspace(tenantId?: string): TenantWorkspace {
    const tid = String(tenantId || getCurrentTenantId() || DEFAULT_TENANT_ID).trim() || DEFAULT_TENANT_ID;
    let ws = this.workspaces.get(tid);
    if (!ws) {
      ws = createCleanWorkspace(tid);
      this.workspaces.set(tid, ws);
    }
    return ws;
  }

  public hasWorkspace(tenantId: string): boolean {
    return this.workspaces.has(tenantId);
  }

  public provisionTenantWorkspace(
    tenantId: string,
    branding?: {
      companyName?: string;
      companyEmail?: string;
      companyPhone?: string;
      companyAddress?: string;
      companyGst?: string;
      logoUrl?: string;
    }
  ): TenantWorkspace {
    const existing = this.workspaces.get(tenantId);
    if (existing) {
      if (branding) {
        existing.settings = {
          ...existing.settings,
          ...(branding.companyName ? { companyName: branding.companyName } : {}),
          ...(branding.companyEmail ? { companyEmail: branding.companyEmail } : {}),
          ...(branding.companyPhone ? { companyPhone: branding.companyPhone } : {}),
          ...(branding.companyAddress !== undefined ? { companyAddress: branding.companyAddress } : {}),
          ...(branding.companyGst !== undefined ? { companyGst: branding.companyGst } : {}),
          ...(branding.logoUrl ? { logoUrl: branding.logoUrl } : {})
        };
      }
      return existing;
    }
    const ws = createCleanWorkspace(tenantId, branding);
    this.workspaces.set(tenantId, ws);
    return ws;
  }

  public getTenantUsageMetrics(tenantId: string): {
    usersCount: number;
    employeesCount: number;
    customersCount: number;
    projectsCount: number;
    leadsCount: number;
    invoicesCount: number;
    estimatedRecordBytes: number;
  } {
    const ws = this.getWorkspace(tenantId);
    const activeUsers = ws.users.filter((u) => !['DISABLED', 'INACTIVE', 'TERMINATED', 'SUSPENDED'].includes(String(u.status || 'ACTIVE').toUpperCase()));
    const rawJson = JSON.stringify({
      customers: ws.customers.length,
      leads: ws.leads.length,
      projects: ws.projects.length,
      invoices: ws.sales_invoices.length,
      documents: ws.employee_documents
    });
    const docsBytes = ws.employee_documents.reduce((acc, d) => acc + (Number(d.fileSize || d.file_size) || 0), 0);
    const totalRows = ws.customers.length + ws.leads.length + ws.projects.length + ws.employees.length + ws.sales_invoices.length + ws.quotations.length + ws.service_tickets.length;
    return {
      usersCount: activeUsers.length,
      employeesCount: ws.employees.length,
      customersCount: ws.customers.length,
      projectsCount: ws.projects.length,
      leadsCount: ws.leads.length,
      invoicesCount: ws.sales_invoices.length + ws.vendor_sales_invoices.length,
      estimatedRecordBytes: docsBytes + Buffer.byteLength(rawJson, 'utf8') + totalRows * 2048
    };
  }

  public get users() { return this.getWorkspace().users; }
  public set users(v: any[]) { this.getWorkspace().users = v; }
  public get employees() { return this.getWorkspace().employees; }
  public set employees(v: any[]) { this.getWorkspace().employees = v; }
  public get customers() { return this.getWorkspace().customers; }
  public set customers(v: any[]) { this.getWorkspace().customers = v; }
  public get leads() { return this.getWorkspace().leads; }
  public set leads(v: any[]) { this.getWorkspace().leads = v; }
  public get projects() { return this.getWorkspace().projects; }
  public set projects(v: any[]) { this.getWorkspace().projects = v; }
  public get payments() { return this.getWorkspace().payments; }
  public set payments(v: any[]) { this.getWorkspace().payments = v; }
  public get expenses() { return this.getWorkspace().expenses; }
  public set expenses(v: any[]) { this.getWorkspace().expenses = v; }
  public get products() { return this.getWorkspace().products; }
  public set products(v: any[]) { this.getWorkspace().products = v; }
  public get product_packages() { return this.getWorkspace().product_packages; }
  public set product_packages(v: any[]) { this.getWorkspace().product_packages = v; }
  public get vendors() { return this.getWorkspace().vendors; }
  public set vendors(v: any[]) { this.getWorkspace().vendors = v; }
  public get purchase_orders() { return this.getWorkspace().purchase_orders; }
  public set purchase_orders(v: any[]) { this.getWorkspace().purchase_orders = v; }
  public get sales_invoices() { return this.getWorkspace().sales_invoices; }
  public set sales_invoices(v: any[]) { this.getWorkspace().sales_invoices = v; }
  public get vendor_sales_invoices() { return this.getWorkspace().vendor_sales_invoices; }
  public set vendor_sales_invoices(v: any[]) { this.getWorkspace().vendor_sales_invoices = v; }
  public get sales_returns() { return this.getWorkspace().sales_returns; }
  public set sales_returns(v: any[]) { this.getWorkspace().sales_returns = v; }
  public get purchase_returns() { return this.getWorkspace().purchase_returns; }
  public set purchase_returns(v: any[]) { this.getWorkspace().purchase_returns = v; }
  public get attendance() { return this.getWorkspace().attendance; }
  public set attendance(v: any[]) { this.getWorkspace().attendance = v; }
  public get payslips() { return this.getWorkspace().payslips; }
  public set payslips(v: any[]) { this.getWorkspace().payslips = v; }
  public get holidays() { return this.getWorkspace().holidays; }
  public set holidays(v: any[]) { this.getWorkspace().holidays = v; }
  public get quotations() { return this.getWorkspace().quotations; }
  public set quotations(v: any[]) { this.getWorkspace().quotations = v; }
  public get surveys() { return this.getWorkspace().surveys; }
  public set surveys(v: any[]) { this.getWorkspace().surveys = v; }
  public get boms() { return this.getWorkspace().boms; }
  public set boms(v: any[]) { this.getWorkspace().boms = v; }
  public get warehouses() { return this.getWorkspace().warehouses; }
  public set warehouses(v: any[]) { this.getWorkspace().warehouses = v; }
  public get stock_movements() { return this.getWorkspace().stock_movements; }
  public set stock_movements(v: any[]) { this.getWorkspace().stock_movements = v; }
  public get stock_audits() { return this.getWorkspace().stock_audits; }
  public set stock_audits(v: any[]) { this.getWorkspace().stock_audits = v; }
  public get service_tickets() { return this.getWorkspace().service_tickets; }
  public set service_tickets(v: any[]) { this.getWorkspace().service_tickets = v; }
  public get service_ticket_history() { return this.getWorkspace().service_ticket_history; }
  public set service_ticket_history(v: any[]) { this.getWorkspace().service_ticket_history = v; }
  public get amc_contracts() { return this.getWorkspace().amc_contracts; }
  public set amc_contracts(v: any[]) { this.getWorkspace().amc_contracts = v; }
  public get notifications() { return this.getWorkspace().notifications; }
  public set notifications(v: any[]) { this.getWorkspace().notifications = v; }
  public get settings() { return this.getWorkspace().settings; }
  public set settings(v: Record<string, any>) { this.getWorkspace().settings = v; }
  public get acl_config() { return this.getWorkspace().acl_config; }
  public set acl_config(v: any) { this.getWorkspace().acl_config = v; }
  public get acl_audit_logs() { return this.getWorkspace().acl_audit_logs; }
  public set acl_audit_logs(v: any[]) { this.getWorkspace().acl_audit_logs = v; }
  public get leaves() { return this.getWorkspace().leaves; }
  public set leaves(v: any[]) { this.getWorkspace().leaves = v; }
  public get leaveBalances() { return this.getWorkspace().leaveBalances; }
  public set leaveBalances(v: Map<string, any>) { this.getWorkspace().leaveBalances = v; }
  public get work_sessions() { return this.getWorkspace().work_sessions; }
  public set work_sessions(v: any[]) { this.getWorkspace().work_sessions = v; }
  public get workforce_locations() { return this.getWorkspace().workforce_locations; }
  public set workforce_locations(v: any[]) { this.getWorkspace().workforce_locations = v; }
  public get workforce_history() { return this.getWorkspace().workforce_history; }
  public set workforce_history(v: any[]) { this.getWorkspace().workforce_history = v; }
  public get employee_documents() { return this.getWorkspace().employee_documents; }
  public set employee_documents(v: any[]) { this.getWorkspace().employee_documents = v; }
  public get email_settings() { return this.getWorkspace().email_settings; }
  public set email_settings(v: any) { this.getWorkspace().email_settings = v; }

  public get accAccounts() { return this.getWorkspace().accAccounts; }
  public set accAccounts(v: any[]) { this.getWorkspace().accAccounts = v; }
  public get accJournals() { return this.getWorkspace().accJournals; }
  public set accJournals(v: any[]) { this.getWorkspace().accJournals = v; }
  public get accBankAccounts() { return this.getWorkspace().accBankAccounts; }
  public set accBankAccounts(v: any[]) { this.getWorkspace().accBankAccounts = v; }
  public get accBankTransfers() { return this.getWorkspace().accBankTransfers; }
  public set accBankTransfers(v: any[]) { this.getWorkspace().accBankTransfers = v; }
  public get accBankReconciliations() { return this.getWorkspace().accBankReconciliations; }
  public set accBankReconciliations(v: any[]) { this.getWorkspace().accBankReconciliations = v; }
  public get accVendorBills() { return this.getWorkspace().accVendorBills; }
  public set accVendorBills(v: any[]) { this.getWorkspace().accVendorBills = v; }
  public get accVendorPayments() { return this.getWorkspace().accVendorPayments; }
  public set accVendorPayments(v: any[]) { this.getWorkspace().accVendorPayments = v; }
  public get accTdsEntries() { return this.getWorkspace().accTdsEntries; }
  public set accTdsEntries(v: any[]) { this.getWorkspace().accTdsEntries = v; }
  public get accBudgets() { return this.getWorkspace().accBudgets; }
  public set accBudgets(v: any[]) { this.getWorkspace().accBudgets = v; }
  public get accFixedAssets() { return this.getWorkspace().accFixedAssets; }
  public set accFixedAssets(v: any[]) { this.getWorkspace().accFixedAssets = v; }
  public get accDepLogs() { return this.getWorkspace().accDepLogs; }
  public set accDepLogs(v: any[]) { this.getWorkspace().accDepLogs = v; }
  public get accAuditLogs() { return this.getWorkspace().accAuditLogs; }
  public set accAuditLogs(v: any[]) { this.getWorkspace().accAuditLogs = v; }
  public get accMasterOptions() { return this.getWorkspace().accMasterOptions; }
  public set accMasterOptions(v: any[]) { this.getWorkspace().accMasterOptions = v; }
  public get accCreditors() { return this.getWorkspace().accCreditors; }
  public set accCreditors(v: any[]) { this.getWorkspace().accCreditors = v; }
  public get accSuspenseEntries() { return this.getWorkspace().accSuspenseEntries; }
  public set accSuspenseEntries(v: any[]) { this.getWorkspace().accSuspenseEntries = v; }
  public get accSettings() { return this.getWorkspace().accSettings; }
  public set accSettings(v: Record<string, any>) { this.getWorkspace().accSettings = v; }

  constructor() {
    this.workspaces.set(DEFAULT_TENANT_ID, createCleanWorkspace(DEFAULT_TENANT_ID));
    this.seedSampleWorkspace();
  }

  private seedSampleWorkspace() {
    const t = todayStr();
    this.warehouses = [
      {
        id: 'wh-bhilai-main',
        name: 'Bhilai Central Solar Depot',
        code: 'WH-BHL-01',
        city: 'Bhilai',
        state: 'Chhattisgarh',
        address: 'Plot 14, Pragati Nagar, Risali, Bhilai',
        managerName: 'Operations Desk',
        phone: '+91 98250 12345',
        capacitySqFt: 15000,
        status: 'ACTIVE',
        isDefault: true,
        createdAt: nowIso()
      }
    ];

    this.products = [
      {
        id: 'prod-panel-550',
        sku: 'PV-WAAREE-550W',
        name: 'Waaree 550Wp Mono-PERC Bifacial Solar Module',
        category: 'Solar Panels',
        brand: 'Waaree',
        hsnCode: '85414300',
        unit: 'NOS',
        baseUnit: 'NOS',
        purchasePrice: 13200,
        sellingPrice: 16500,
        gstRate: 12,
        currentStock: 120,
        reorderLevel: 20,
        warehouseId: 'wh-bhilai-main',
        warehouseName: 'Bhilai Central Solar Depot',
        status: 'ACTIVE'
      },
      {
        id: 'prod-inv-5kw',
        sku: 'INV-SOLIS-5KW',
        name: 'Solis 5kW Three-Phase On-Grid String Inverter',
        category: 'Inverters',
        brand: 'Solis',
        hsnCode: '85044090',
        unit: 'NOS',
        baseUnit: 'NOS',
        purchasePrice: 44000,
        sellingPrice: 54000,
        gstRate: 12,
        currentStock: 14,
        reorderLevel: 4,
        warehouseId: 'wh-bhilai-main',
        warehouseName: 'Bhilai Central Solar Depot',
        status: 'ACTIVE'
      },
      {
        id: 'prod-cable-dc',
        sku: 'CBL-DC-4SQMM',
        name: 'Polycab 4 sq.mm UV-Resistant Solar DC Cable',
        category: 'Cables & Wires',
        brand: 'Polycab',
        hsnCode: '85444999',
        unit: 'MTR',
        baseUnit: 'MTR',
        purchasePrice: 42,
        sellingPrice: 58,
        gstRate: 18,
        currentStock: 2500,
        reorderLevel: 500,
        warehouseId: 'wh-bhilai-main',
        warehouseName: 'Bhilai Central Solar Depot',
        status: 'ACTIVE'
      }
    ];

    this.vendors = [
      {
        id: 'vnd-waaree-dist',
        vendorCode: 'VND-001',
        name: 'SunGrid Renewables Distributors',
        companyName: 'SunGrid Renewables Pvt. Ltd.',
        phone: '+91 98251 44556',
        email: 'supply@sungrid.example.com',
        city: 'Ahmedabad',
        state: 'Gujarat',
        gstNumber: '24AABCS1234F1Z2',
        paymentTerms: '30 Days Net',
        vendorType: 'PV Module & Inverter OEM',
        status: 'ACTIVE'
      }
    ];

    this.customers = [
      {
        id: 'cust-rameshwar-01',
        customerCode: 'CUST-2026-001',
        name: 'Rameshwar Patel',
        companyName: 'Patel Agro Industries',
        customerType: 'Commercial',
        phone: '+91 98261 77889',
        email: 'rameshwar.patel@example.com',
        siteAddress: 'Sector 6, Civic Center, Bhilai',
        city: 'Bhilai',
        state: 'Chhattisgarh',
        pincode: '490006',
        gstNumber: '22AAACP5544K1Z9',
        electricityConsumerNo: '1004589231',
        sanctionedLoadKw: 10,
        status: 'ACTIVE',
        activeProjectId: 'proj-patel-5kw'
      }
    ];

    this.leads = [
      {
        id: 'lead-demo-1',
        customerName: 'Ananya Deshmukh',
        companyName: 'Deshmukh Cold Storage',
        phone: '+91 98930 11224',
        email: 'ananya@deshmukhcold.example.com',
        address: 'Industrial Area, Urla, Raipur',
        city: 'Raipur',
        solarCapacityKw: 25,
        estimatedValue: 1125000,
        source: 'Referral',
        status: 'SITE SURVEY',
        nextFollowUpDate: t,
        notes: 'High daytime cold-room tariff; ideal for 25 kW on-grid plant.',
        createdAt: nowIso()
      },
      {
        id: 'lead-demo-2',
        customerName: 'Vikramjit Verma',
        companyName: '',
        phone: '+91 94252 66778',
        email: 'vikram.verma@example.com',
        address: 'Nehru Nagar East, Bhilai',
        city: 'Bhilai',
        solarCapacityKw: 5,
        estimatedValue: 265000,
        source: 'Website',
        status: 'QUOTATION SENT',
        nextFollowUpDate: t,
        notes: 'PM Surya Ghar subsidy residential rooftop inquiry.',
        createdAt: nowIso()
      }
    ];

    this.projects = [
      {
        id: 'proj-patel-5kw',
        projectCode: 'PRJ-2026-001',
        customerId: 'cust-rameshwar-01',
        customerName: 'Rameshwar Patel',
        title: '5 kW On-Grid Rooftop Solar System — Bhilai',
        capacityKw: 5,
        totalValue: 275000,
        receivedInflow: 110000,
        status: 'IN PROGRESS',
        currentStageKey: 'material_dispatch',
        completionPercentage: 36,
        siteAddress: 'Sector 6, Civic Center, Bhilai',
        city: 'Bhilai',
        inverterModel: 'Solis 5kW 3-Phase',
        panelModel: 'Waaree 550Wp Bifacial (10 Nos)',
        structureType: 'Elevated GI Structure',
        startDate: t,
        stages: buildStandardWorkflowStages('proj-patel-5kw', 'INITIAL_WORKFLOW' as any)
      }
    ];
  }

  public getStatus() {
    return {
      connected: true,
      host: 'in-memory',
      database: 'solarurja_tenant_store',
      port: 3306,
      user: 'saas_runtime',
      mode: 'IN_MEMORY_TENANT_STORE',
      dumpAvailable: fs.existsSync(path.join(process.cwd(), 'database.sql')),
      dumpPath: '/database.sql'
    };
  }

  // Auth & Users
  public async getAdminRegistrationStatus() {
    const admins = this.users.filter((u) => {
      const r = String(u.role || '').trim().toUpperCase();
      return (r === 'ADMIN' || r === 'SUPER ADMIN') && String(u.status || 'ACTIVE').toUpperCase() === 'ACTIVE';
    });
    return { allowPublicRegistration: admins.length === 0, adminCount: admins.length };
  }

  public async registerAdmin(data: any, isAuthorizedByAdmin = false) {
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    const cleanName = String(data.name || '').trim();
    const cleanPass = String(data.password || '').trim();
    if (!cleanName) throw new Error('Full name is required for administrator registration.');
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('A valid email address is required.');
    if (!cleanPass || cleanPass.length < 6) throw new Error('Password must be at least 6 characters in length.');

    const regStatus = await this.getAdminRegistrationStatus();
    if (!regStatus.allowPublicRegistration && !isAuthorizedByAdmin) {
      throw new Error('Public administrator registration is closed. Additional administrators must be created by an existing authorized Administrator.');
    }
    if (this.users.some((u) => String(u.email || '').toLowerCase() === cleanEmail)) {
      throw new Error('An account with this email address already exists.');
    }

    const passwordHash = await bcrypt.hash(cleanPass, 10);
    const userId = uid('usr-admin');
    const empCode = `EMP-ADM-${Math.floor(100 + Math.random() * 900)}`;
    const userObj = {
      id: userId,
      userId,
      name: cleanName,
      email: cleanEmail,
      passwordHash,
      role: 'Admin',
      phone: (data.phone || '+91 98250 11223').trim(),
      department: (data.department || 'Administration').trim(),
      designation: (data.designation || 'Lead Administrator').trim(),
      employeeId: empCode,
      employee_id: empCode,
      isFieldWorker: false,
      accountType: 'ADMIN',
      status: 'ACTIVE',
      createdAt: nowIso()
    };
    this.users.push(userObj);
    this.employees.push({
      id: userId,
      authUid: userId,
      employeeCode: empCode,
      name: cleanName,
      email: cleanEmail,
      phone: userObj.phone,
      department: userObj.department,
      designation: userObj.designation,
      systemRole: 'Admin',
      assignedRole: 'Admin',
      loginEnabled: true,
      isFieldWorker: false,
      status: 'ACTIVE',
      accountStatus: 'ACTIVE',
      joiningDate: todayStr(),
      salaryMonthly: 0
    });
    const { passwordHash: _ph, ...safe } = userObj;
    return safe;
  }

  public async authenticateUser(email: string, pass: string) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(pass || '').trim();
    const user = this.users.find((u) => String(u.email || '').trim().toLowerCase() === cleanEmail);
    if (user) {
      if (['DISABLED', 'INACTIVE', 'TERMINATED', 'SUSPENDED'].includes(String(user.status || 'ACTIVE').toUpperCase())) {
        throw new Error('This account has been disabled. Please contact system administrator.');
      }
      const ok = user.passwordHash
        ? (user.passwordHash.startsWith('$2') ? await bcrypt.compare(cleanPass, user.passwordHash) : user.passwordHash === cleanPass)
        : false;
      if (!ok) return null;
      const { passwordHash: _ph, ...safe } = user;
      return safe;
    }
    const cust = this.customers.find((c) => String(c.email || '').trim().toLowerCase() === cleanEmail && c.passwordHash);
    if (cust) {
      const ok = await bcrypt.compare(cleanPass, cust.passwordHash);
      if (!ok) return null;
      return {
        id: `usr-${cust.id}`,
        userId: `usr-${cust.id}`,
        customerId: cust.id,
        name: cust.name,
        email: cust.email,
        role: 'Customer',
        phone: cust.phone || '',
        department: 'Client Portal',
        designation: 'Customer',
        isFieldWorker: false,
        accountType: 'CUSTOMER',
        status: cust.status || 'ACTIVE'
      };
    }
    return null;
  }

  public async findUserByIdOrEmail(idOrEmail: string) {
    const q = String(idOrEmail || '').trim().toLowerCase();
    if (!q) return null;
    const u = this.users.find((x) => String(x.id).toLowerCase() === q || String(x.email || '').toLowerCase() === q);
    if (u) {
      const { passwordHash: _ph, ...safe } = u;
      return safe;
    }
    const cust = this.customers.find((c) => `usr-${c.id}`.toLowerCase() === q || String(c.id).toLowerCase() === q || String(c.email || '').toLowerCase() === q);
    if (cust) {
      return {
        id: `usr-${cust.id}`,
        userId: `usr-${cust.id}`,
        customerId: cust.id,
        name: cust.name,
        email: cust.email,
        role: 'Customer',
        phone: cust.phone || '',
        department: 'Client Portal',
        designation: 'Customer',
        isFieldWorker: false,
        accountType: 'CUSTOMER',
        status: cust.status || 'ACTIVE'
      };
    }
    return null;
  }

  public async getUsers() {
    return this.users.map(({ passwordHash: _ph, ...u }) => u);
  }

  public async saveUser(item: any, options?: { updateOnly?: boolean; actor?: any }) {
    const cleanEmail = item.email ? String(item.email).trim().toLowerCase() : '';
    let existing = this.users.find((u) => (item.id && u.id === item.id) || (cleanEmail && String(u.email || '').toLowerCase() === cleanEmail));
    if (options?.updateOnly && !existing) {
      const err: any = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing) {
      if (item.password && String(item.password).trim().length >= 6) {
        existing.passwordHash = await bcrypt.hash(String(item.password).trim(), 10);
      }
      Object.assign(existing, {
        ...(item.name ? { name: item.name } : {}),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        ...(item.role ? { role: item.role } : {}),
        ...(item.phone !== undefined ? { phone: item.phone } : {}),
        ...(item.department !== undefined ? { department: item.department } : {}),
        ...(item.designation !== undefined ? { designation: item.designation } : {}),
        ...(item.employee_id || item.employeeId ? { employeeId: item.employee_id || item.employeeId, employee_id: item.employee_id || item.employeeId } : {}),
        ...(item.isFieldWorker !== undefined ? { isFieldWorker: Boolean(item.isFieldWorker) } : {}),
        ...(item.status ? { status: item.status } : {})
      });
      const { passwordHash: _ph, ...safe } = existing;
      return safe;
    }
    const passwordHash = item.password ? await bcrypt.hash(String(item.password).trim(), 10) : await bcrypt.hash(crypto.randomBytes(12).toString('hex'), 10);
    const created = {
      id: item.id || uid('usr'),
      userId: item.id || uid('usr'),
      name: item.name || 'Solar Team Member',
      email: cleanEmail,
      passwordHash,
      role: item.role || 'Technician',
      phone: item.phone || '',
      department: item.department || 'Operations',
      designation: item.designation || item.role || 'Technician',
      employeeId: item.employee_id || item.employeeId || '',
      employee_id: item.employee_id || item.employeeId || '',
      isFieldWorker: Boolean(item.isFieldWorker),
      accountType: String(item.role || '').toUpperCase().includes('ADMIN') ? 'ADMIN' : 'EMPLOYEE',
      status: item.status || 'ACTIVE',
      createdAt: nowIso()
    };
    this.users.push(created);
    const { passwordHash: _ph, ...safe } = created;
    return safe;
  }

  public async deleteUser(id: string) {
    return removeById(this.users, id);
  }

  public async updateUserPassword(id: string, newPass: string) {
    const u = this.users.find((x) => x.id === id || String(x.email || '').toLowerCase() === String(id).toLowerCase());
    if (!u) return false;
    u.passwordHash = await bcrypt.hash(String(newPass).trim(), 10);
    return true;
  }

  public async changeUserPassword(userId: string, oldPass: string, newPass: string) {
    const u = this.users.find((x) => x.id === userId);
    if (!u) return { success: false, message: 'User not found.' };
    const ok = await bcrypt.compare(String(oldPass).trim(), u.passwordHash || '');
    if (!ok) return { success: false, message: 'Current password is incorrect.' };
    u.passwordHash = await bcrypt.hash(String(newPass).trim(), 10);
    return { success: true, message: 'Password updated successfully.' };
  }

  public async resetUserPassword(email: string, newPass: string) {
    const u = this.users.find((x) => String(x.email || '').toLowerCase() === String(email).trim().toLowerCase());
    if (!u) return { success: false, message: 'User not found.' };
    u.passwordHash = await bcrypt.hash(String(newPass).trim(), 10);
    return { success: true, message: 'Password reset successfully.' };
  }

  // Settings & ACL
  public async getSettings() {
    return { ...this.settings };
  }
  public async saveSettings(s: any) {
    this.settings = { ...this.settings, ...s };
    return this.settings;
  }
  public async getAclConfig() {
    return this.acl_config;
  }
  public async saveAclConfig(cfg: any) {
    this.acl_config = cfg;
    return this.acl_config;
  }
  public async getAclAuditLogs() {
    return this.acl_audit_logs;
  }
  public async addAclAuditLog(log: any) {
    return upsertById(this.acl_audit_logs, log, 'acl');
  }
  public async saveACLAuditLog(log: any) {
    return this.addAclAuditLog(log);
  }
  public async ensureHashedPasswords(): Promise<void> {}
  public async verifyCredentials(email: string, pass: string) {
    return this.authenticateUser(email, pass);
  }
  public async hasAclPermission(role: string, perm: string | string[], fallbackRoles: string[] = []): Promise<boolean> {
    const rUpper = String(role || '').trim().toUpperCase();
    if (rUpper === 'ADMIN' || rUpper === 'SUPER ADMIN') return true;
    const perms = Array.isArray(perm) ? perm : [perm];
    const roleMap =
      this.acl_config?.[role] ||
      this.acl_config?.roles?.[role] ||
      this.acl_config?.rolePermissions?.[role];
    if (roleMap) {
      if (Array.isArray(roleMap) && perms.some((p) => roleMap.includes(p))) return true;
      if (typeof roleMap === 'object' && perms.some((p) => Boolean(roleMap[p]))) return true;
    }
    return fallbackRoles.some((fr) => fr.toUpperCase() === rUpper);
  }
  public async hasCustomerPermission(role: string, perm: string) {
    return this.hasAclPermission(role, [perm, 'crm.customers.manage'], ['Admin', 'Super Admin', 'Sales Manager', 'Sales Executive', 'Project Manager', 'Accountant']);
  }
  public async hasCustomerCreateFromFinancePermission(role: string) {
    return this.hasAclPermission(role, ['finance.invoices', 'finance.receipts'], ['Admin', 'Super Admin', 'Accountant']);
  }

  // Generic collection helpers
  public getCustomers = async () => this.customers.map(({ passwordHash: _ph, ...c }) => c);
  public searchCustomers = async ({ q = '', page = 1, limit = 20 }: any) => {
    const ql = String(q).trim().toLowerCase();
    const filtered = ql ? this.customers.filter((c) => `${c.name} ${c.companyName} ${c.phone} ${c.city}`.toLowerCase().includes(ql)) : this.customers;
    return paginate(filtered, page, limit);
  };
  public getCustomerDependencies = async (id: string) => ({
    projects: this.projects.filter((p) => p.customerId === id).length,
    quotations: this.quotations.filter((q) => q.customerId === id).length,
    invoices: this.sales_invoices.filter((i) => i.customerId === id).length,
    payments: this.payments.filter((p) => p.customerId === id).length,
    tickets: this.service_tickets.filter((t) => t.customerId === id).length
  });
  public saveCustomer = async (item: any) => {
    const saved = upsertById(this.customers, { customerCode: item.customerCode || `CUST-${Math.floor(1000 + Math.random() * 9000)}`, status: 'ACTIVE', ...item }, 'cust');
    if (item.password) saved.passwordHash = await bcrypt.hash(String(item.password), 10);
    return saved;
  };
  public importCustomers = async (items: any[]) => {
    const importedRecords = [];
    for (const it of items) importedRecords.push(await this.saveCustomer(it));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public updateCustomerPassword = async (id: string, pass: string) => {
    const c = this.customers.find((x) => x.id === id);
    if (c) c.passwordHash = await bcrypt.hash(String(pass), 10);
    return true;
  };
  public updateCustomerStatus = async (id: string, status: string) => {
    const c = this.customers.find((x) => x.id === id);
    if (c) c.status = status;
    return c || null;
  };
  public deleteCustomer = async (id: string) => removeById(this.customers, id);

  public getLeads = async () => this.leads;
  public getLeadById = async (id: string) => this.leads.find((l) => l.id === id) || null;
  public saveLead = async (item: any) => upsertById(this.leads, item, 'lead');
  public importLeads = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.leads, it, 'lead'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public deleteLead = async (id: string) => removeById(this.leads, id);

  public getProjects = async () => this.projects;
  public searchProjects = async ({ q = '', page = 1, limit = 20 }: any) => {
    const ql = String(q).trim().toLowerCase();
    const filtered = ql ? this.projects.filter((p) => `${p.title} ${p.projectCode} ${p.customerName} ${p.city}`.toLowerCase().includes(ql)) : this.projects;
    return paginate(filtered, page, limit);
  };
  public getProjectById = async (id: string) => this.projects.find((p) => p.id === id) || null;
  public saveProject = async (item: any) => {
    const id = item.id || uid('proj');
    const stages = Array.isArray(item.stages) && item.stages.length > 0 ? item.stages : buildStandardWorkflowStages(id, 'INITIAL_WORKFLOW' as any);
    return upsertById(this.projects, { projectCode: item.projectCode || `PRJ-${Math.floor(1000 + Math.random() * 9000)}`, stages, ...item, id }, 'proj');
  };
  public importProjects = async (items: any[]) => {
    const importedRecords = [];
    for (const it of items) importedRecords.push(await this.saveProject(it));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public updateProjectControlCenter = async (id: string, body: any) => upsertById(this.projects, { ...body, id }, 'proj');
  public updateProjectProgress = async (id: string, body: any) => upsertById(this.projects, { ...body, id }, 'proj');
  public updateStageInProject = async (projectId: string, stageKey: string, updates: any) => {
    const p = this.projects.find((x) => x.id === projectId);
    if (!p) return null;
    p.stages = (p.stages || []).map((s: any) => (s.stageKey === stageKey ? { ...s, ...updates } : s));
    return p;
  };
  public addStagePhotoToProject = async (projectId: string, stageKey: string, photo: any) => {
    const p = this.projects.find((x) => x.id === projectId);
    if (!p) return null;
    p.stages = (p.stages || []).map((s: any) => (s.stageKey === stageKey ? { ...s, photos: [...(s.photos || []), photo] } : s));
    return p;
  };
  public removeStagePhotoFromProject = async (projectId: string, stageKey: string, photoId: string) => {
    const p = this.projects.find((x) => x.id === projectId);
    if (!p) return null;
    p.stages = (p.stages || []).map((s: any) => (s.stageKey === stageKey ? { ...s, photos: (s.photos || []).filter((ph: any) => ph.id !== photoId) } : s));
    return p;
  };
  public deleteProject = async (id: string) => removeById(this.projects, id);

  public getEmployees = async () => this.employees;
  public saveEmployee = async (item: any, _actor?: any) => upsertById(this.employees, { employeeCode: item.employeeCode || `EMP-${Math.floor(100 + Math.random() * 900)}`, status: 'ACTIVE', ...item }, 'emp');
  public importEmployees = async (items: any[], actor?: any) => {
    const importedRecords = [];
    for (const it of items) importedRecords.push(await this.saveEmployee(it, actor));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public deleteEmployee = async (id: string) => removeById(this.employees, id);
  public getEmployeeDocuments = async (id: string) => this.employee_documents.filter((d) => d.employeeId === id);
  public saveEmployeeDocument = async (doc: any) => upsertById(this.employee_documents, doc, 'edoc');
  public deleteEmployeeDocument = async (id: string) => removeById(this.employee_documents, id);
  public updateEmployeePhoto = async (id: string, photoUrl: string) => upsertById(this.employees, { id, photoUrl }, 'emp');

  public getAttendance = async () => this.attendance;
  public getAttendanceById = async (id: string) => this.attendance.find((a) => a.id === id) || null;
  public getAttendanceFilterOptions = async () => ({
    employees: this.employees.map((e) => ({ id: e.id, name: e.name, department: e.department })),
    departments: Array.from(new Set(this.employees.map((e) => e.department).filter(Boolean)))
  });
  public getDailyAttendancePage = async (query: any) => {
    const date = query?.date || todayStr();
    const list = this.attendance.filter((a) => !query?.date || a.date === date);
    const paged = paginate(list, query?.page || 1, query?.limit || 25);
    return {
      items: paged.items,
      pagination: paged.pagination,
      summary: {
        totalForFilter: list.length,
        presentCount: list.filter((x) => x.status === 'PRESENT').length,
        fieldVisitCount: list.filter((x) => x.status === 'FIELD VISIT').length,
        lateCount: list.filter((x) => x.status === 'LATE').length,
        halfDayCount: list.filter((x) => x.status === 'HALF DAY').length,
        absentCount: list.filter((x) => x.status === 'ABSENT').length,
        activeInFieldCount: 0,
        verifiedGpsCount: 0,
        fuelClaimsCount: 0,
        latestAttendanceDate: date
      },
      appliedFilters: query || {},
      queryTimeMs: 1
    };
  };
  public saveAttendance = async (item: any) => upsertById(this.attendance, item, 'att');
  public importAttendance = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.attendance, it, 'att'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public updateAttendanceFuelApproval = async (id: string, data: any) => upsertById(this.attendance, { ...data, id }, 'att');
  public deleteAttendance = async (id: string) => removeById(this.attendance, id);
  public resolveCanonicalAttendanceEmployee = async (actor: any) => {
    const emp = this.employees.find((e) => e.id === actor?.id || e.email === actor?.email);
    return {
      employeeId: emp?.id || actor?.id || 'emp-self',
      authUid: actor?.id || '',
      employeeCode: emp?.employeeCode || actor?.employeeId || '',
      employeeEmail: emp?.email || actor?.email || '',
      employeeName: emp?.name || actor?.name || 'Staff Member',
      department: emp?.department || actor?.department || 'Operations',
      designation: emp?.designation || actor?.designation || ''
    };
  };
  public attendanceRecordMatchesCanonical = (rec: any, emp: any) => rec?.employeeId === emp?.employeeId;
  public getMyWorkStatus = async (actor: any, requestedDate?: string) => {
    const workDate = requestedDate || todayStr();
    const employee = await this.resolveCanonicalAttendanceEmployee(actor);
    const sessions = this.work_sessions.filter((s) => s.employeeId === employee.employeeId && s.workDate === workDate);
    const activeSession = sessions.find((s) => s.status === 'WORKING') || null;
    return {
      workDate,
      employee,
      isWorking: Boolean(activeSession),
      activeSession,
      sessions,
      totalHours: sessions.reduce((acc, s) => acc + (Number(s.durationHours) || 0), 0),
      attendance: this.attendance.find((a) => a.employeeId === employee.employeeId && a.date === workDate) || null
    };
  };
  public startWorkSession = async (actor: any, payload: any = {}) => {
    const employee = await this.resolveCanonicalAttendanceEmployee(actor);
    const workDate = payload.workDate || todayStr();
    const now = nowIso();
    const session = upsertById(this.work_sessions, {
      attendanceId: uid('att'),
      employeeId: employee.employeeId,
      employeeCode: employee.employeeCode,
      employeeEmail: employee.employeeEmail,
      employeeName: employee.employeeName,
      workDate,
      sessionNumber: 1,
      status: 'WORKING',
      startTime: new Date().toTimeString().slice(0, 8),
      startTimestamp: now,
      durationMinutes: 0,
      durationHours: 0,
      siteLocation: payload.siteLocation || 'Office / Field'
    }, 'ws');
    upsertById(this.attendance, {
      id: session.attendanceId,
      employeeId: employee.employeeId,
      employeeName: employee.employeeName,
      date: workDate,
      status: 'PRESENT',
      checkInTime: session.startTime,
      siteLocation: session.siteLocation
    }, 'att');
    return this.getMyWorkStatus(actor, workDate);
  };
  public stopWorkSession = async (actor: any, payload: any = {}) => {
    const employee = await this.resolveCanonicalAttendanceEmployee(actor);
    const workDate = payload.workDate || todayStr();
    const active = this.work_sessions.find((s) => s.employeeId === employee.employeeId && s.workDate === workDate && s.status === 'WORKING');
    if (active) {
      active.status = 'COMPLETED';
      active.endTime = new Date().toTimeString().slice(0, 8);
      active.endTimestamp = nowIso();
      active.durationMinutes = Math.max(1, Math.round((Date.now() - new Date(active.startTimestamp).getTime()) / 60000));
      active.durationHours = Number((active.durationMinutes / 60).toFixed(2));
    }
    return this.getMyWorkStatus(actor, workDate);
  };

  public getPayslips = async () => this.payslips;
  public savePayslip = async (item: any) => upsertById(this.payslips, item, 'pay');
  public deletePayslip = async (id: string) => removeById(this.payslips, id);
  public getHolidays = async () => this.holidays;
  public saveHoliday = async (item: any) => upsertById(this.holidays, item, 'hol');
  public deleteHoliday = async (id: string) => removeById(this.holidays, id);

  public getLeaveData = async (actor: any, year?: number) => {
    const leaveYear = year || new Date().getFullYear();
    const roleUpper = String(actor?.role || '').toUpperCase();
    const canReview = ['ADMIN', 'SUPER ADMIN', 'HR MANAGER'].includes(roleUpper);
    const balances = this.employees.map((e) => ({
      id: `lbal-${e.id}-${leaveYear}`,
      employeeId: e.id,
      employeeCode: e.employeeCode || '',
      employeeName: e.name,
      department: e.department || '',
      designation: e.designation || '',
      leaveYear,
      casualTotal: 12,
      casualUsed: 0,
      casualPending: 0,
      casualRemaining: 12,
      sickTotal: 8,
      sickUsed: 0,
      sickPending: 0,
      sickRemaining: 8,
      earnedTotal: 15,
      earnedUsed: 0,
      earnedPending: 0,
      earnedRemaining: 15,
      unpaidUsed: 0,
      totalAllocated: 35,
      totalUsed: 0,
      totalRemaining: 35
    }));
    return {
      leaveYear,
      canReview,
      myEmployee: this.employees.find((e) => e.id === actor?.id || e.email === actor?.email) || null,
      leaves: this.leaves.filter((l) => l.leaveYear === leaveYear),
      balances
    };
  };
  public applyLeave = async (actor: any, payload: any) => {
    const emp = await this.resolveCanonicalAttendanceEmployee(actor);
    return upsertById(this.leaves, {
      employeeId: emp.employeeId,
      employeeName: emp.employeeName,
      leaveYear: new Date().getFullYear(),
      status: 'PENDING',
      totalDays: 1,
      ...payload
    }, 'lv');
  };
  public reviewLeave = async (actor: any, leaveId: string, action: string, remarks?: string) =>
    upsertById(this.leaves, { id: leaveId, status: action, reviewRemarks: remarks || '', reviewedBy: actor?.name || 'Admin', reviewedAt: nowIso() }, 'lv');
  public cancelLeave = async (_actor: any, leaveId: string, remarks?: string) =>
    upsertById(this.leaves, { id: leaveId, status: 'CANCELLED', reviewRemarks: remarks || '' }, 'lv');

  public getQuotations = async () => this.quotations;
  public saveQuotation = async (item: any) => upsertById(this.quotations, item, 'qtn');
  public deleteQuotation = async (id: string) => removeById(this.quotations, id);
  public getSurveys = async () => this.surveys;
  public saveSurvey = async (item: any) => upsertById(this.surveys, item, 'srv');
  public deleteSurvey = async (id: string) => removeById(this.surveys, id);

  public getProducts = async () => this.products;
  public searchProducts = async ({ q = '', page = 1, limit = 20 }: any) => {
    const ql = String(q).trim().toLowerCase();
    const filtered = ql ? this.products.filter((p) => `${p.name} ${p.sku} ${p.category} ${p.brand}`.toLowerCase().includes(ql)) : this.products;
    return paginate(filtered, page, limit);
  };
  public saveProduct = async (item: any) => upsertById(this.products, item, 'prod');
  public importProducts = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.products, it, 'prod'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public deleteProduct = async (id: string) => removeById(this.products, id);
  public getProductPackages = async () => this.product_packages;
  public saveProductPackage = async (item: any) => upsertById(this.product_packages, { isActive: true, ...item }, 'pkg');
  public toggleProductPackageStatus = async (id: string, isActive: boolean) => upsertById(this.product_packages, { id, isActive }, 'pkg');
  public deleteProductPackage = async (id: string) => removeById(this.product_packages, id);

  public getVendors = async () => this.vendors;
  public searchVendors = async ({ q = '', page = 1, limit = 20 }: any) => {
    const ql = String(q).trim().toLowerCase();
    const filtered = ql ? this.vendors.filter((v) => `${v.name} ${v.companyName} ${v.city}`.toLowerCase().includes(ql)) : this.vendors;
    return paginate(filtered, page, limit);
  };
  public saveVendor = async (item: any) => upsertById(this.vendors, item, 'vnd');
  public importVendors = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.vendors, it, 'vnd'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public deleteVendor = async (id: string) => removeById(this.vendors, id);

  public getPurchaseOrders = async () => this.purchase_orders;
  public getPurchaseOrdersPaginated = async (params: any) => paginate(this.purchase_orders, params?.page, params?.limit);
  public savePurchaseOrder = async (item: any) => upsertById(this.purchase_orders, item, 'po');
  public attachBillToPurchaseOrder = async (poId: string, bill: any) => {
    const po = this.purchase_orders.find((p) => p.id === poId);
    if (!po) return [];
    po.vendorBills = [...(po.vendorBills || []), bill];
    return po.vendorBills;
  };
  public removeBillFromPurchaseOrder = async (poId: string, billId: string) => {
    const po = this.purchase_orders.find((p) => p.id === poId);
    if (!po) return { removedBill: null, vendorBills: [] };
    const removedBill = (po.vendorBills || []).find((b: any) => b.id === billId) || null;
    po.vendorBills = (po.vendorBills || []).filter((b: any) => b.id !== billId);
    return { removedBill, vendorBills: po.vendorBills };
  };
  public deletePurchaseOrder = async (id: string) => removeById(this.purchase_orders, id);

  public getBOMs = async () => this.boms;
  public saveBOM = async (item: any) => upsertById(this.boms, item, 'bom');
  public deleteBOM = async (id: string) => removeById(this.boms, id);
  public resolveCustomerInvoiceBom = async () => ({ found: false, bom: null, items: [] });

  public getSalesInvoices = async () => this.sales_invoices;
  public getSalesInvoicesPaginated = async (params: any) => paginate(this.sales_invoices, params?.page, params?.limit);
  public saveSalesInvoice = async (item: any) => upsertById(this.sales_invoices, item, 'inv');
  public deleteSalesInvoice = async (id: string) => removeById(this.sales_invoices, id);

  public getNextVendorSalesInvoiceNumber = async () => `VSI-2026-${String(this.vendor_sales_invoices.length + 1).padStart(4, '0')}`;
  public getVendorSalesInvoices = async () => this.vendor_sales_invoices;
  public getVendorSalesInvoicesPaginated = async (params: any) => paginate(this.vendor_sales_invoices, params?.page, params?.limit);
  public getVendorSalesInvoiceById = async (id: string) => this.vendor_sales_invoices.find((v) => v.id === id) || null;
  public saveVendorSalesInvoice = async (item: any) => upsertById(this.vendor_sales_invoices, item, 'vsi');
  public recordVendorSalesPayment = async (id: string, body: any) => {
    const inv = this.vendor_sales_invoices.find((v) => v.id === id);
    if (!inv) return null;
    inv.paidAmount = (Number(inv.paidAmount) || 0) + (Number(body.amount) || 0);
    inv.balanceAmount = Math.max(0, (Number(inv.totalAmount) || 0) - inv.paidAmount);
    return inv;
  };
  public deleteVendorSalesInvoice = async (id: string) => removeById(this.vendor_sales_invoices, id);

  public getWarehouses = async () => this.warehouses;
  public saveWarehouse = async (item: any) => upsertById(this.warehouses, item, 'wh');
  public deleteWarehouse = async (id: string) => removeById(this.warehouses, id);
  public getStockMovements = async () => this.stock_movements;
  public saveStockMovement = async (item: any) => upsertById(this.stock_movements, item, 'sm');
  public deleteStockMovement = async (id: string) => removeById(this.stock_movements, id);
  public getStockAudits = async () => this.stock_audits;
  public saveStockAudit = async (item: any) => upsertById(this.stock_audits, item, 'sa');
  public deleteStockAudit = async (id: string) => removeById(this.stock_audits, id);

  public getServiceTickets = async () => this.service_tickets;
  public getServiceTicketRowByIdOrCode = async (idOrCode: string) => this.service_tickets.find((t) => t.id === idOrCode || t.ticketCode === idOrCode) || null;
  public getServiceTicketDetails = async (idOrCode: string) => {
    const t = await this.getServiceTicketRowByIdOrCode(idOrCode);
    return t ? { ...t, history: this.service_ticket_history.filter((h) => h.ticketRecordId === t.id) } : null;
  };
  public getEligibleServiceTechnicians = async () => this.employees.filter((e) => e.status !== 'INACTIVE');
  public saveServiceTicket = async (item: any) => upsertById(this.service_tickets, item, 'tkt');
  public importServiceTickets = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.service_tickets, it, 'tkt'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public assignServiceTicketTechnician = async (id: string, body: any) => upsertById(this.service_tickets, { ...body, id }, 'tkt');
  public adminUpdateServiceTicket = async (id: string, body: any) => upsertById(this.service_tickets, { ...body, id }, 'tkt');
  public deleteServiceTicket = async (id: string) => removeById(this.service_tickets, id);
  public getAMCContracts = async () => this.amc_contracts;
  public saveAMCContract = async (item: any) => upsertById(this.amc_contracts, item, 'amc');
  public deleteAMCContract = async (id: string) => removeById(this.amc_contracts, id);

  public getNotifications = async () => this.notifications;
  public saveNotification = async (item: any) => upsertById(this.notifications, item, 'ntf');
  public deleteNotification = async (id: string) => removeById(this.notifications, id);
  public getPayments = async () => this.payments;
  public savePayment = async (item: any) => upsertById(this.payments, item, 'pmt');
  public importPayments = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.payments, it, 'pmt'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public deletePayment = async (id: string) => removeById(this.payments, id);
  public getExpenses = async () => this.expenses;
  public saveExpense = async (item: any) => upsertById(this.expenses, item, 'exp');
  public importExpenses = async (items: any[]) => {
    const importedRecords = items.map((it) => upsertById(this.expenses, it, 'exp'));
    return { success: true, total: items.length, imported: importedRecords.length, skipped: 0, failed: 0, importedRecords };
  };
  public deleteExpense = async (id: string) => removeById(this.expenses, id);

  public getSalesReturns = async () => this.sales_returns;
  public getPurchaseReturns = async () => this.purchase_returns;

  public getEmailSettingsInternal = async () => this.email_settings;
  public getSanitizedEmailSettings = async () => ({ configured: Boolean(this.email_settings), enabled: false, gmailAddress: '', smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpSecurity: 'TLS', senderName: 'Solar Urja ERP' });
  public saveEmailSettings = async (input: any) => { this.email_settings = input; return this.getSanitizedEmailSettings(); };
  public updateEmailTestStatus = async () => {};
  public deleteEmailSettings = async () => { this.email_settings = null; };

  // Workforce tracking
  public resolveVerifiedFieldStaff = async (userId?: string, email?: string, employeeCode?: string) => {
    const emp = this.employees.find((e) => e.id === userId || (email && e.email === email) || (employeeCode && e.employeeCode === employeeCode));
    if (!emp || !emp.isFieldWorker) return null;
    return emp;
  };
  public getWorkforceLocations = async () => this.workforce_locations;
  public getWorkforceLocationHistory = async (id: string, limit = 50) => this.workforce_history.filter((h) => h.userId === id).slice(0, limit);
  public saveWorkforceLocation = async (data: any) => {
    upsertById(this.workforce_locations, { ...data, id: data.userId, isOnline: true, isSharingLocation: true, lastSeenAt: nowIso(), updatedAt: nowIso() }, 'wf');
    this.workforce_history.unshift({ ...data, timestamp: nowIso() });
  };
  public saveWorkforceHeartbeat = async (data: any) => {
    upsertById(this.workforce_locations, { ...data, id: data.userId, isOnline: true, lastSeenAt: nowIso(), updatedAt: nowIso() }, 'wf');
  };
  public setWorkforceOffline = async (userId: string) => {
    const rec = this.workforce_locations.find((w) => w.userId === userId || w.id === userId);
    if (rec) { rec.isOnline = false; rec.isSharingLocation = false; rec.status = 'offline'; }
    return true;
  };

  // Generic sync endpoints
  public saveItem = async (collection: string, item: any) => {
    const key = collection.replace(/^solar_/, '').toLowerCase();
    if (key === 'settings' || key === 'system_settings') return this.saveSettings(item);
    if (key === 'acl_config') return this.saveAclConfig(item);
    const map: Record<string, any[]> = {
      customers: this.customers, leads: this.leads, projects: this.projects, employees: this.employees, employee: this.employees,
      payments: this.payments, expenses: this.expenses, products: this.products, product_packages: this.product_packages,
      vendors: this.vendors, purchase_orders: this.purchase_orders, sales_invoices: this.sales_invoices,
      vendor_sales_invoices: this.vendor_sales_invoices, attendance: this.attendance, payslips: this.payslips,
      holidays: this.holidays, quotations: this.quotations, surveys: this.surveys, boms: this.boms,
      warehouses: this.warehouses, stock_movements: this.stock_movements, stock_audits: this.stock_audits,
      service_tickets: this.service_tickets, amc_contracts: this.amc_contracts, notifications: this.notifications
    };
    const arr = map[key];
    return arr ? upsertById(arr, item, key.slice(0, 4)) : item;
  };
  public deleteItem = async (collection: string, id: string) => {
    const key = collection.replace(/^solar_/, '').toLowerCase();
    const map: Record<string, any[]> = {
      customers: this.customers, leads: this.leads, projects: this.projects, employees: this.employees, employee: this.employees,
      payments: this.payments, expenses: this.expenses, products: this.products, product_packages: this.product_packages,
      vendors: this.vendors, purchase_orders: this.purchase_orders, sales_invoices: this.sales_invoices,
      vendor_sales_invoices: this.vendor_sales_invoices, attendance: this.attendance, payslips: this.payslips,
      holidays: this.holidays, quotations: this.quotations, surveys: this.surveys, boms: this.boms,
      warehouses: this.warehouses, stock_movements: this.stock_movements, stock_audits: this.stock_audits,
      service_tickets: this.service_tickets, amc_contracts: this.amc_contracts, notifications: this.notifications
    };
    const arr = map[key];
    return arr ? removeById(arr, id) : true;
  };

  public getAllData = async (options?: { collections?: string[]; scope?: string; user?: any; role?: string }) => {
    const actor = options?.user;
    const roleUpper = String(options?.role || actor?.role || '').trim().toUpperCase();
    const isCustomer = roleUpper === 'CUSTOMER' || roleUpper === 'CLIENT' || String(options?.scope || '').toUpperCase() === 'CUSTOMER';

    const all: Record<string, any> = {
      customers: await this.getCustomers(),
      leads: this.leads,
      projects: this.projects,
      employees: this.employees,
      payments: this.payments,
      expenses: this.expenses,
      products: this.products,
      product_packages: this.product_packages,
      vendors: this.vendors,
      purchase_orders: this.purchase_orders,
      sales_invoices: this.sales_invoices,
      vendor_sales_invoices: this.vendor_sales_invoices,
      sales_returns: this.sales_returns,
      purchase_returns: this.purchase_returns,
      attendance: this.attendance,
      payslips: this.payslips,
      holidays: this.holidays,
      quotations: this.quotations,
      surveys: this.surveys,
      boms: this.boms,
      warehouses: this.warehouses,
      stock_movements: this.stock_movements,
      stock_audits: this.stock_audits,
      service_tickets: this.service_tickets,
      amc_contracts: this.amc_contracts,
      notifications: this.notifications,
      users: await this.getUsers(),
      settings: this.settings,
      acl_config: this.acl_config,
      acl_audit_logs: this.acl_audit_logs
    };

    if (isCustomer && actor) {
      const actorCustId = String(actor?.customerId || actor?.linkedEntityId || '').trim();
      const actorEmail = String(actor?.email || '').trim().toLowerCase();
      const actorUserId = String(actor?.id || '').trim();
      const matchedCustomers = (all.customers || []).filter((c: any) =>
        (actorCustId && String(c.id || '').trim() === actorCustId) ||
        (!actorCustId && actorEmail && String(c.email || '').trim().toLowerCase() === actorEmail)
      );
      const ownedCustomerIds = new Set<string>(matchedCustomers.map((c: any) => String(c.id || '').trim()).filter(Boolean));
      if (actorCustId) ownedCustomerIds.add(actorCustId);
      const ownedProjects = (all.projects || []).filter((p: any) => ownedCustomerIds.has(String(p?.customerId || p?.customer_id || '').trim()));
      const ownedProjectIds = new Set<string>(ownedProjects.map((p: any) => String(p.id || '').trim()).filter(Boolean));
      const matchOwned = (rec: any) =>
        ownedCustomerIds.has(String(rec?.customerId || rec?.customer_id || '').trim()) ||
        ownedProjectIds.has(String(rec?.projectId || rec?.project_id || '').trim());
      all.customers = matchedCustomers;
      all.projects = ownedProjects;
      all.payments = (all.payments || []).filter(matchOwned);
      all.quotations = (all.quotations || []).filter(matchOwned);
      all.surveys = (all.surveys || []).filter(matchOwned);
      all.boms = (all.boms || []).filter(matchOwned);
      all.service_tickets = (all.service_tickets || []).filter(matchOwned);
      all.amc_contracts = (all.amc_contracts || []).filter(matchOwned);
      all.sales_invoices = (all.sales_invoices || []).filter(matchOwned);
      all.notifications = (all.notifications || []).filter((n: any) => (actorUserId && String(n?.userId || '').trim() === actorUserId) || matchOwned(n));
    }

    if (Array.isArray(options?.collections) && options.collections.length > 0) {
      const out: Record<string, any> = {};
      for (const c of options.collections) {
        if (c in all) out[c] = all[c];
      }
      return out;
    }
    return all;
  };

  public exportWorkspaceBackup = (tenantId: string): Record<string, any> => {
    const ws = this.getWorkspace(tenantId);
    const serialized: Record<string, any> = {};
    for (const [key, val] of Object.entries(ws)) {
      if (val instanceof Map) {
        serialized[key] = Object.fromEntries(val.entries());
      } else {
        serialized[key] = JSON.parse(JSON.stringify(val));
      }
    }
    return serialized;
  };

  public restoreWorkspaceBackup = (tenantId: string, snapshot: Record<string, any>): { restoredCollections: number; totalRecords: number } => {
    if (!snapshot || typeof snapshot !== 'object') {
      throw Object.assign(new Error('Invalid workspace backup payload.'), { statusCode: 400 });
    }
    const ws = this.getWorkspace(tenantId);
    let restoredCollections = 0;
    let totalRecords = 0;
    const preservedKeys = new Set(['tenantId']);

    for (const [key, currentVal] of Object.entries(ws)) {
      if (preservedKeys.has(key) || !(key in snapshot)) continue;
      const incoming = snapshot[key];
      if (currentVal instanceof Map && incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
        (ws as any)[key] = new Map(Object.entries(incoming));
        restoredCollections++;
        totalRecords += Object.keys(incoming).length;
      } else if (Array.isArray(currentVal) && Array.isArray(incoming)) {
        (ws as any)[key] = JSON.parse(JSON.stringify(incoming));
        restoredCollections++;
        totalRecords += incoming.length;
      } else if (currentVal && typeof currentVal === 'object' && incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
        (ws as any)[key] = JSON.parse(JSON.stringify(incoming));
        restoredCollections++;
        totalRecords += 1;
      }
    }
    return { restoredCollections, totalRecords };
  };

  public backupAndWipeData = async (confirmation: string) => {
    if (confirmation !== 'CONFIRM_WIPE_ERP_DATA') {
      throw new Error('Explicit confirmation code "CONFIRM_WIPE_ERP_DATA" is required to proceed.');
    }
    const ws = this.getWorkspace();
    const wipeKeys: Array<keyof TenantWorkspace> = [
      'customers', 'leads', 'projects', 'payments', 'expenses',
      'products', 'product_packages', 'vendors', 'purchase_orders',
      'sales_invoices', 'vendor_sales_invoices', 'sales_returns', 'purchase_returns',
      'attendance', 'payslips', 'holidays', 'quotations', 'surveys', 'boms',
      'warehouses', 'stock_movements', 'stock_audits', 'service_tickets',
      'service_ticket_history', 'amc_contracts', 'notifications', 'leaves',
      'work_sessions', 'workforce_locations', 'workforce_history', 'acl_audit_logs',
      'accJournals', 'accBankTransfers', 'accBankReconciliations',
      'accVendorBills', 'accVendorPayments', 'accTdsEntries', 'accBudgets',
      'accFixedAssets', 'accDepLogs', 'accAuditLogs', 'accCreditors', 'accSuspenseEntries'
    ];
    let recordsWiped = 0;
    for (const k of wipeKeys) {
      const arr = ws[k];
      if (Array.isArray(arr)) {
        recordsWiped += arr.length;
        (ws as any)[k] = [];
      }
    }
    return {
      success: true,
      backupFile: `memory://${ws.tenantId}_${Date.now()}.json`,
      affectedTables: wipeKeys as string[],
      affectedBrowserKeys: [],
      preservedTables: ['users', 'employees', 'settings', 'acl_config'],
      recordsWiped,
      message: `Cleared ${recordsWiped} business records for tenant "${ws.tenantId}". Administrative users and settings preserved; other tenants unaffected.`
    };
  };
  public runFullMigration = async () => ({ success: true, message: 'In-memory mock mode active (no MySQL migration needed).', tablesCount: 28 });

  // Accounting service mock handlers
  public accounting = {
    ensureAccountingSchema: async () => {},
    getWorkspace: async () => ({
      accounts: this.accAccounts,
      journals: this.accJournals,
      bankAccounts: this.accBankAccounts,
      bankTransfers: this.accBankTransfers,
      bankReconciliations: this.accBankReconciliations,
      vendorBills: this.accVendorBills,
      vendorPayments: this.accVendorPayments,
      tdsEntries: this.accTdsEntries,
      budgets: this.accBudgets,
      fixedAssets: this.accFixedAssets,
      assetDepreciationLogs: this.accDepLogs,
      settings: this.accSettings,
      auditLogs: this.accAuditLogs,
      masterOptions: this.accMasterOptions,
      creditors: this.accCreditors,
      suspenseEntries: this.accSuspenseEntries
    }),
    getBankAccounts: async () => this.accBankAccounts,
    searchBankAccounts: async (_pool: any, { q = '', page = 1, limit = 20 }: any) => {
      const ql = String(q).trim().toLowerCase();
      const filtered = ql ? this.accBankAccounts.filter((b) => `${b.accountName} ${b.bankName}`.toLowerCase().includes(ql)) : this.accBankAccounts;
      return paginate(filtered, page, limit);
    },
    getBankRegister: async (_pool: any, params?: any) => {
      const bankId = String(params?.bankAccountId || 'ALL').trim() || 'ALL';
      const target = bankId === 'ALL' ? null : (this.accBankAccounts.find((b) => b.id === bankId) || null);
      const opening = target
        ? Number(target.openingBalance) || 0
        : this.accBankAccounts.reduce((s, b) => s + (Number(b.openingBalance) || 0), 0);
      const closing = target
        ? Number(target.currentBalance) || 0
        : this.accBankAccounts.reduce((s, b) => s + (Number(b.currentBalance) || 0), 0);
      return {
        bankAccountId: bankId,
        bankAccount: target,
        accountCount: target ? 1 : this.accBankAccounts.length,
        openingBalance: opening,
        openingOrientation: 'Dr',
        rows: [],
        totalDebit: 0,
        totalCredit: 0,
        closingBalance: closing,
        closingOrientation: 'Dr',
        entries: [],
        summary: { totalInflow: 0, totalOutflow: 0, netChange: 0 },
        accounts: this.accBankAccounts
      };
    },
    resolveBankAccountIdOrPrimary: async (_pool: any, bankAccountId?: string, paymentMode?: string) => {
      if (bankAccountId) return bankAccountId;
      const isCash = String(paymentMode || '').trim().toUpperCase() === 'CASH';
      const match = this.accBankAccounts.find((b) => (isCash ? b.accountType === 'CASH' : b.isPrimary)) || this.accBankAccounts[0];
      return match?.id || 'bank-primary-hdfc';
    },
    recalculateAccountBalances: async () => {},
    ensureSalesInvoiceJournal: async () => null,
    ensureVendorSalesInvoiceJournal: async () => null,
    linkAndFinalizePayslipExpensesTx: async () => ({ linkedCount: 0, totalReimbursed: 0 }),
    getMasterOptions: async (_pool: any, group?: string) => group ? this.accMasterOptions.filter((o) => o.optionGroup === group) : this.accMasterOptions,
    createMasterOption: async (_pool: any, body: any) => upsertById(this.accMasterOptions, { isSystem: false, isActive: true, ...body }, 'mo'),
    saveAccount: async (_pool: any, body: any) => upsertById(this.accAccounts, { isSystem: false, isActive: true, openingBalance: 0, currentBalance: 0, ...body }, 'acc'),
    deleteAccount: async (_pool: any, id: string) => removeById(this.accAccounts, id),
    saveJournalEntry: async (_pool: any, body: any) => upsertById(this.accJournals, { entryNumber: `JV-${this.accJournals.length + 1}`, status: 'POSTED', lines: [], ...body }, 'jv'),
    postJournalEntry: async (_pool: any, id: string) => upsertById(this.accJournals, { id, status: 'POSTED', postedAt: nowIso() }, 'jv'),
    reverseJournalEntry: async (_pool: any, id: string) => upsertById(this.accJournals, { id, status: 'REVERSED' }, 'jv'),
    deleteJournalEntry: async (_pool: any, id: string) => removeById(this.accJournals, id),
    recordCustomerReceipt: async (_pool: any, body: any) => upsertById(this.payments, body, 'pmt'),
    deleteCustomerReceipt: async (_pool: any, id: string) => removeById(this.payments, id),
    saveVendorBill: async (_pool: any, body: any) => upsertById(this.accVendorBills, body, 'bill'),
    deleteVendorBill: async (_pool: any, id: string) => removeById(this.accVendorBills, id),
    recordVendorPayment: async (_pool: any, body: any) => upsertById(this.accVendorPayments, body, 'vp'),
    deleteVendorPayment: async (_pool: any, id: string) => removeById(this.accVendorPayments, id),
    saveBankAccount: async (_pool: any, body: any) => upsertById(this.accBankAccounts, { isActive: true, ...body }, 'bank'),
    deleteBankAccount: async (_pool: any, id: string) => removeById(this.accBankAccounts, id),
    recordBankTransfer: async (_pool: any, body: any) => upsertById(this.accBankTransfers, body, 'bt'),
    deleteBankTransfer: async (_pool: any, id: string) => removeById(this.accBankTransfers, id),
    getSuspenseEntries: async () => this.accSuspenseEntries,
    recordSuspenseReceipt: async (_pool: any, body: any) => upsertById(this.accSuspenseEntries, { status: 'OPEN', ...body }, 'susp'),
    transferSuspenseToBank: async (_pool: any, id: string, body: any) => upsertById(this.accSuspenseEntries, { id, status: 'ALLOCATED', ...body }, 'susp'),
    saveBankReconciliation: async (_pool: any, body: any) => upsertById(this.accBankReconciliations, body, 'rec'),
    deleteBankReconciliation: async (_pool: any, id: string) => removeById(this.accBankReconciliations, id),
    searchCreditors: async (_pool: any, { q = '', page = 1, limit = 20 }: any) => {
      const ql = String(q).trim().toLowerCase();
      const filtered = ql ? this.accCreditors.filter((c) => `${c.name} ${c.companyName}`.toLowerCase().includes(ql)) : this.accCreditors;
      return paginate(filtered, page, limit);
    },
    getCreditors: async () => this.accCreditors,
    createCreditor: async (_pool: any, body: any) => upsertById(this.accCreditors, { isActive: true, ...body }, 'cred'),
    saveExpenseWithWorkflow: async (_pool: any, body: any) => upsertById(this.expenses, body, 'exp'),
    deleteExpense: async (_pool: any, id: string) => removeById(this.expenses, id),
    approveOrRejectExpense: async (_pool: any, id: string, status: string, reason: string) => upsertById(this.expenses, { id, status, rejectionReason: reason }, 'exp'),
    payExpense: async (_pool: any, id: string, body: any) => upsertById(this.expenses, { id, status: 'PAID', ...body }, 'exp'),
    depositTdsEntry: async (_pool: any, id: string, body: any) => upsertById(this.accTdsEntries, { id, status: 'DEPOSITED', ...body }, 'tds'),
    generateEinvoiceIrn: async (_pool: any, id: string) => upsertById(this.sales_invoices, { id, einvoiceStatus: 'GENERATED', einvoiceIrn: `IRN-${Date.now()}` }, 'inv'),
    saveBudget: async (_pool: any, body: any) => upsertById(this.accBudgets, body, 'bdg'),
    deleteBudget: async (_pool: any, id: string) => removeById(this.accBudgets, id),
    saveFixedAsset: async (_pool: any, body: any) => upsertById(this.accFixedAssets, body, 'ast'),
    deleteFixedAsset: async (_pool: any, id: string) => removeById(this.accFixedAssets, id),
    runAssetDepreciation: async (_pool: any, id: string) => upsertById(this.accFixedAssets, { id, lastDepreciationDate: todayStr() }, 'ast'),
    disposeAsset: async (_pool: any, id: string) => upsertById(this.accFixedAssets, { id, status: 'DISPOSED', disposalDate: todayStr() }, 'ast'),
    updateSettings: async (_pool: any, body: any) => { this.accSettings = { ...this.accSettings, ...body }; return this.accSettings; },
    syncErpVouchers: async () => ({ synced: 0, message: 'ERP vouchers synchronized in mock mode.' }),
    getEmployeeExpenseClaims: async () => ({ claims: this.expenses.filter((e) => e.isEmployeeClaim), summary: { total: 0, pending: 0, approved: 0, paid: 0 } }),
    saveEmployeeExpenseClaim: async (_pool: any, body: any, _actor: any, attachments: any[] = []) => upsertById(this.expenses, { isEmployeeClaim: true, status: 'PENDING', attachments, ...body }, 'exp'),
    addAttachmentToExpenseClaim: async () => [],
    removeAttachmentFromExpenseClaim: async () => ({ removed: null, attachments: [] }),
    assertCanAccessExpenseClaim: async () => {},
    recordPurchaseOrderPayment: async (_pool: any, poId: string, body: any) => {
      const po = this.purchase_orders.find((p) => p.id === poId);
      if (po) po.paidAmount = (Number(po.paidAmount) || 0) + (Number(body.amount) || 0);
      return po || {};
    },
    recordSalesInvoicePayment: async (_pool: any, invId: string, body: any) => {
      const inv = this.sales_invoices.find((i) => i.id === invId);
      if (inv) inv.paidAmount = (Number(inv.paidAmount) || 0) + (Number(body.amount) || 0);
      return inv || {};
    },
    recordVendorSalesInvoicePayment: async (_pool: any, invId: string, body: any) => {
      const inv = this.vendor_sales_invoices.find((i) => i.id === invId);
      if (inv) {
        inv.paidAmount = (Number(inv.paidAmount) || 0) + (Number(body.amount) || 0);
        inv.balanceAmount = Math.max(0, (Number(inv.totalAmount) || 0) - inv.paidAmount);
      }
      return inv || {};
    },
    getSalesReturns: async () => this.sales_returns,
    createSalesReturn: async (_pool: any, body: any) => upsertById(this.sales_returns, body, 'sr'),
    deleteSalesReturn: async (_pool: any, id: string) => removeById(this.sales_returns, id),
    getPurchaseReturns: async () => this.purchase_returns,
    createPurchaseReturn: async (_pool: any, body: any) => upsertById(this.purchase_returns, body, 'pr'),
    deletePurchaseReturn: async (_pool: any, id: string) => removeById(this.purchase_returns, id)
  };
}

export const mockStore = new MockStore();
