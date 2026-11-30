import crypto from 'crypto';
import { mockStore } from './mockStore';

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
const todaySql = (): string => new Date().toISOString().slice(0, 10);
const toSqlDate = (val: any): string => {
  if (!val) return todaySql();
  const s = String(val).trim();
  if (s.includes('T')) return s.split('T')[0];
  return s.slice(0, 10);
};
const randHex = (bytes = 3) => crypto.randomBytes(bytes).toString('hex').toUpperCase();

const DEFAULT_COA = [
  { id: 'acc-1010', code: '1010', name: 'Cash in Hand (Petty Cash)', accountType: 'ASSET', subType: 'Cash', isSystem: true, description: 'Physical office & site petty cash register' },
  { id: 'acc-1020', code: '1020', name: 'Primary Current Bank Account', accountType: 'ASSET', subType: 'Bank', isSystem: true, description: 'Primary operating corporate bank account' },
  { id: 'acc-1100', code: '1100', name: 'Accounts Receivable (Sundry Debtors)', accountType: 'ASSET', subType: 'Current Asset', isSystem: true, description: 'Customer EPC milestone & sales receivables' },
  { id: 'acc-1150', code: '1150', name: 'Input GST Credit (ITC Receivable)', accountType: 'ASSET', subType: 'Tax Asset', isSystem: true, description: 'Eligible CGST/SGST/IGST Input Tax Credit on purchases' },
  { id: 'acc-1200', code: '1200', name: 'Solar Inventory & Stock-in-Hand', accountType: 'ASSET', subType: 'Inventory', isSystem: true, description: 'Modules, inverters, BOS & warehouse stock valuation' },
  { id: 'acc-1500', code: '1500', name: 'Fixed Assets - Plant, Tools & Vehicles', accountType: 'ASSET', subType: 'Fixed Asset', isSystem: true, description: 'Capitalized tools, site vehicles, office equipment' },
  { id: 'acc-1590', code: '1590', name: 'Accumulated Depreciation', accountType: 'ASSET', subType: 'Contra Asset', isSystem: true, description: 'Cumulative depreciation on capitalized fixed assets' },
  { id: 'acc-2010', code: '2010', name: 'Accounts Payable (Sundry Creditors)', accountType: 'LIABILITY', subType: 'Current Liability', isSystem: true, description: 'Vendor bills & supplier payables' },
  { id: 'acc-2100', code: '2100', name: 'Output GST Payable', accountType: 'LIABILITY', subType: 'Tax Liability', isSystem: true, description: 'CGST/SGST/IGST collected on sales invoices' },
  { id: 'acc-2150', code: '2150', name: 'TDS Payable', accountType: 'LIABILITY', subType: 'Tax Liability', isSystem: true, description: 'Tax deducted at source pending government challan deposit' },
  { id: 'acc-2200', code: '2200', name: 'Payroll & Salary Payable', accountType: 'LIABILITY', subType: 'Current Liability', isSystem: true, description: 'Accrued monthly employee salaries & reimbursements' },
  { id: 'acc-2300', code: '2300', name: 'Customer Advance & Booking Deposits', accountType: 'LIABILITY', subType: 'Current Liability', isSystem: true, description: 'Unbilled milestone advances received from customers' },
  { id: 'acc-3010', code: '3010', name: 'Share Capital / Owner Equity', accountType: 'EQUITY', subType: 'Capital', isSystem: true, description: 'Paid-up share capital and owner equity' },
  { id: 'acc-3020', code: '3020', name: 'Retained Earnings & Reserves', accountType: 'EQUITY', subType: 'Reserves', isSystem: true, description: 'Accumulated prior-period earnings' },
  { id: 'acc-4010', code: '4010', name: 'Solar EPC Installation Revenue', accountType: 'REVENUE', subType: 'Operating Revenue', isSystem: true, description: 'Revenue from rooftop & ground-mount EPC contracts' },
  { id: 'acc-4020', code: '4020', name: 'AMC & Service Maintenance Revenue', accountType: 'REVENUE', subType: 'Operating Revenue', isSystem: true, description: 'Annual maintenance contracts & paid service visits' },
  { id: 'acc-4030', code: '4030', name: 'Vendor Sales & Equipment Trading Revenue', accountType: 'REVENUE', subType: 'Operating Revenue', isSystem: true, description: 'B2B solar equipment sales to vendors/partners' },
  { id: 'acc-4090', code: '4090', name: 'Other Income / Asset Disposal Gain-Loss', accountType: 'REVENUE', subType: 'Other Income', isSystem: true, description: 'Miscellaneous income and fixed asset disposal variance' },
  { id: 'acc-5010', code: '5010', name: 'Cost of Solar Equipment & Materials (COGS)', accountType: 'EXPENSE', subType: 'Direct Cost', isSystem: true, description: 'PV panels, inverters, structures, cables & BOS procurement' },
  { id: 'acc-5020', code: '5020', name: 'Site Execution & Subcontractor Costs', accountType: 'EXPENSE', subType: 'Direct Cost', isSystem: true, description: 'Civil, mounting, electrical labor & net-metering permits' },
  { id: 'acc-5030', code: '5030', name: 'Salaries, Wages & Payroll Expense', accountType: 'EXPENSE', subType: 'Operating Expense', isSystem: true, description: 'Employee monthly salaries, overtime & incentives' },
  { id: 'acc-5040', code: '5040', name: 'Travel, Fuel & Field Operations Expense', accountType: 'EXPENSE', subType: 'Operating Expense', isSystem: true, description: 'Site travel, logistics, fuel & employee reimbursements' },
  { id: 'acc-5050', code: '5050', name: 'Office Rent, Utilities & Admin Overheads', accountType: 'EXPENSE', subType: 'Operating Expense', isSystem: true, description: 'Rent, electricity, software, marketing & general overheads' },
  { id: 'acc-5060', code: '5060', name: 'Depreciation & Amortization Expense', accountType: 'EXPENSE', subType: 'Non-Cash Expense', isSystem: true, description: 'SLM/WDV periodic fixed asset depreciation' },
  { id: 'acc-5090', code: '5090', name: 'Bank Charges & Loss on Asset Disposal', accountType: 'EXPENSE', subType: 'Other Expense', isSystem: true, description: 'Bank transaction fees & write-off losses' }
];

class MockAccountingEngine {
  public accounts: any[] = [];
  public journals: any[] = [];
  public bankAccounts: any[] = [];
  public bankTransfers: any[] = [];
  public bankReconciliations: any[] = [];
  public vendorBills: any[] = [];
  public vendorPayments: any[] = [];
  public tdsEntries: any[] = [];
  public budgets: any[] = [];
  public fixedAssets: any[] = [];
  public assetDepreciationLogs: any[] = [];
  public settings: any = {};
  public auditLogs: any[] = [];
  public salesReturns: any[] = [];
  public purchaseReturns: any[] = [];

  constructor() {
    this.seedInitialData();
  }

  public seedInitialData(): void {
    const now = new Date().toISOString();
    const today = todaySql();

    this.accounts = DEFAULT_COA.map(a => ({
      ...a,
      parentId: null,
      openingBalance: a.id === 'acc-1020' ? 1250000 : a.id === 'acc-1010' ? 45000 : a.id === 'acc-3010' ? 1295000 : 0,
      currentBalance: a.id === 'acc-1020' ? 1250000 : a.id === 'acc-1010' ? 45000 : a.id === 'acc-3010' ? 1295000 : 0,
      isActive: true,
      createdAt: now,
      updatedAt: now
    }));

    this.bankAccounts = [
      {
        id: 'bank-primary',
        accountName: 'HDFC Corporate Current A/c',
        accountType: 'BANK',
        bankName: 'HDFC Bank',
        accountNumber: '50200048192011',
        ifscCode: 'HDFC0001234',
        branch: 'Civic Centre, Bhilai',
        coaAccountId: 'acc-1020',
        openingBalance: 1250000,
        currentBalance: 1485500,
        isPrimary: true,
        isActive: true,
        createdAt: now
      },
      {
        id: 'cash-petty',
        accountName: 'Head Office Petty Cash',
        accountType: 'CASH',
        bankName: 'Office Cash Drawer',
        accountNumber: '',
        ifscCode: '',
        branch: 'Risali Bhilai HQ',
        coaAccountId: 'acc-1010',
        openingBalance: 45000,
        currentBalance: 45000,
        isPrimary: false,
        isActive: true,
        createdAt: now
      }
    ];

    this.vendorBills = [
      {
        id: 'vbill-1',
        billNumber: 'BILL-2026-001',
        vendorId: 'vend-1',
        vendorName: 'Surya Renewable Distributors',
        vendorGst: '22AAICS9876B1Z2',
        poId: 'po-1',
        poNumber: 'PO-2026-001',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        billDate: today,
        dueDate: today,
        category: 'Material Purchase',
        subtotal: 1320000,
        cgstAmount: 79200,
        sgstAmount: 79200,
        igstAmount: 0,
        gstAmount: 158400,
        tdsSection: '194C',
        tdsRate: 0,
        tdsAmount: 0,
        totalAmount: 1478400,
        paidAmount: 700000,
        returnedAmount: 0,
        refundedAmount: 0,
        balanceAmount: 778400,
        itcEligible: true,
        status: 'PARTIAL',
        expenseAccountId: 'acc-5010',
        journalEntryId: 'jv-seed-2',
        notes: 'Module & inverter batch bill for 50kW project',
        items: [],
        createdBy: 'Sneha Kulkarni',
        createdAt: now
      }
    ];

    this.journals = [
      {
        id: 'jv-seed-1',
        entryNumber: 'JV-2026-001',
        entryDate: today,
        referenceType: 'SALES_INVOICE',
        referenceId: 'inv-1',
        referenceNumber: 'RSP/2026-27/001',
        narration: 'Milestone invoice & receipt recorded for ABC Industries 50 kW Rooftop',
        totalDebit: 1400000,
        totalCredit: 1400000,
        status: 'POSTED',
        postedBy: 'Sneha Kulkarni',
        postedAt: now,
        createdBy: 'Sneha Kulkarni',
        lines: [
          { id: 'jl-1', journalId: 'jv-seed-1', lineOrder: 0, accountId: 'acc-1100', accountCode: '1100', accountName: 'Accounts Receivable (Sundry Debtors)', partyType: 'CUSTOMER', partyId: 'cust-1', partyName: 'ABC Industries Ltd.', projectId: 'proj-1', projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop', debit: 1400000, credit: 0 },
          { id: 'jl-2', journalId: 'jv-seed-1', lineOrder: 1, accountId: 'acc-4010', accountCode: '4010', accountName: 'Solar EPC Installation Revenue', projectId: 'proj-1', projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop', debit: 0, credit: 1250000 },
          { id: 'jl-3', journalId: 'jv-seed-1', lineOrder: 2, accountId: 'acc-2100', accountCode: '2100', accountName: 'Output GST Payable', debit: 0, credit: 150000 }
        ],
        createdAt: now
      },
      {
        id: 'jv-seed-2',
        entryNumber: 'JV-2026-002',
        entryDate: today,
        referenceType: 'VENDOR_BILL',
        referenceId: 'vbill-1',
        referenceNumber: 'BILL-2026-001',
        narration: 'Vendor Bill BILL-2026-001 from Surya Renewable Distributors',
        totalDebit: 1478400,
        totalCredit: 1478400,
        status: 'POSTED',
        postedBy: 'Sneha Kulkarni',
        postedAt: now,
        createdBy: 'Sneha Kulkarni',
        lines: [
          { id: 'jl-4', journalId: 'jv-seed-2', lineOrder: 0, accountId: 'acc-5010', accountCode: '5010', accountName: 'Cost of Solar Equipment & Materials (COGS)', partyType: 'VENDOR', partyId: 'vend-1', partyName: 'Surya Renewable Distributors', projectId: 'proj-1', debit: 1320000, credit: 0 },
          { id: 'jl-5', journalId: 'jv-seed-2', lineOrder: 1, accountId: 'acc-1150', accountCode: '1150', accountName: 'Input GST Credit (ITC Receivable)', debit: 158400, credit: 0 },
          { id: 'jl-6', journalId: 'jv-seed-2', lineOrder: 2, accountId: 'acc-2010', accountCode: '2010', accountName: 'Accounts Payable (Sundry Creditors)', partyType: 'VENDOR', partyId: 'vend-1', partyName: 'Surya Renewable Distributors', debit: 0, credit: 1478400 }
        ],
        createdAt: now
      }
    ];

    this.budgets = [
      {
        id: 'bgt-1',
        name: 'Q3 Solar EPC Operations & Procurement',
        fiscalYear: '2026-27',
        periodType: 'QUARTERLY',
        periodLabel: 'Q3 FY 2026-27',
        department: 'Operations',
        category: 'Material & Execution',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        accountId: 'acc-5010',
        allocatedAmount: 2000000,
        status: 'ACTIVE',
        createdBy: 'Sneha Kulkarni',
        createdAt: now
      }
    ];

    this.fixedAssets = [
      {
        id: 'asset-1',
        assetCode: 'FA-2026-001',
        name: 'Fluke Clamp Meter & Solar Thermal Imager Kit',
        category: 'Testing & Commissioning Equipment',
        purchaseDate: '2026-01-15',
        vendorName: 'Fluke India Instruments',
        purchaseCost: 145000,
        salvageValue: 15000,
        usefulLifeYears: 5,
        depreciationMethod: 'SLM',
        depreciationRate: 20,
        accumulatedDepreciation: 0,
        bookValue: 145000,
        lastDepreciationDate: null,
        assetAccountId: 'acc-1500',
        depExpenseAccountId: 'acc-5060',
        location: 'Bhilai HQ Engineering Lab',
        custodian: 'Ankit Joshi',
        status: 'ACTIVE',
        createdAt: now
      }
    ];

    this.settings = {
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
      updatedBy: 'System',
      updatedAt: now
    };

    this.recalculateBalances();
  }

  private addAudit(actor: any, module: string, action: string, entityId: string, entityRef: string, summary: string, details?: any) {
    this.auditLogs.unshift({
      id: `aud-${Date.now()}-${randHex(2)}`,
      actorId: String(actor?.id || actor?.userId || 'system'),
      actorName: String(actor?.name || actor?.email || 'Admin'),
      actorRole: String(actor?.role || 'Admin'),
      module,
      action,
      entityId,
      entityRef,
      summary,
      details,
      createdAt: new Date().toISOString()
    });
    if (this.auditLogs.length > 200) this.auditLogs.length = 200;
  }

  public recalculateBalances(): void {
    const totals = new Map<string, { d: number; c: number }>();
    for (const j of this.journals) {
      if (j.status !== 'POSTED') continue;
      for (const l of j.lines || []) {
        const cur = totals.get(l.accountId) || { d: 0, c: 0 };
        cur.d += Number(l.debit) || 0;
        cur.c += Number(l.credit) || 0;
        totals.set(l.accountId, cur);
      }
    }
    for (const acc of this.accounts) {
      const t = totals.get(acc.id) || { d: 0, c: 0 };
      const open = Number(acc.openingBalance) || 0;
      const isDebitNormal = acc.accountType === 'ASSET' || acc.accountType === 'EXPENSE';
      acc.currentBalance = round2(isDebitNormal ? open + t.d - t.c : open + t.c - t.d);
    }
  }

  public async getWorkspace() {
    return {
      accounts: [...this.accounts],
      journals: [...this.journals],
      bankAccounts: [...this.bankAccounts],
      bankTransfers: [...this.bankTransfers],
      bankReconciliations: [...this.bankReconciliations],
      vendorBills: [...this.vendorBills],
      vendorPayments: [...this.vendorPayments],
      tdsEntries: [...this.tdsEntries],
      budgets: [...this.budgets],
      fixedAssets: [...this.fixedAssets],
      assetDepreciationLogs: [...this.assetDepreciationLogs],
      settings: { ...this.settings },
      auditLogs: [...this.auditLogs]
    };
  }

  public async getBankAccounts() {
    return this.bankAccounts.filter(b => b.isActive !== false);
  }

  public async resolveBankAccountIdOrPrimary(preferredId?: string, paymentMode?: string): Promise<string> {
    if (preferredId && this.bankAccounts.some(b => b.id === preferredId && b.isActive !== false)) {
      return preferredId;
    }
    const isCash = String(paymentMode || '').toLowerCase().includes('cash');
    const match = this.bankAccounts.find(b => b.isActive !== false && (isCash ? b.accountType === 'CASH' : b.isPrimary || b.accountType === 'BANK'));
    return match?.id || this.bankAccounts[0]?.id || 'bank-primary';
  }

  public async saveAccount(data: any, actor: any) {
    const id = data.id || `acc-${Date.now()}`;
    const idx = this.accounts.findIndex(a => a.id === id);
    const rec = {
      id,
      code: String(data.code || '').trim(),
      name: String(data.name || '').trim(),
      accountType: data.accountType || 'EXPENSE',
      subType: data.subType || '',
      parentId: data.parentId || null,
      description: data.description || '',
      openingBalance: round2(Number(data.openingBalance) || 0),
      currentBalance: idx >= 0 ? this.accounts[idx].currentBalance : round2(Number(data.openingBalance) || 0),
      isSystem: idx >= 0 ? this.accounts[idx].isSystem : false,
      isActive: data.isActive !== false,
      updatedAt: new Date().toISOString()
    };
    if (!rec.code || !rec.name) throw Object.assign(new Error('Account code and name are required.'), { statusCode: 400 });
    if (idx >= 0) this.accounts[idx] = rec;
    else this.accounts.push(rec);
    this.recalculateBalances();
    this.addAudit(actor, 'COA', idx >= 0 ? 'UPDATED' : 'CREATED', rec.id, rec.code, `Ledger account "${rec.code} - ${rec.name}" saved.`);
    return rec;
  }

  public async deleteAccount(id: string, actor: any) {
    const acc = this.accounts.find(a => a.id === id);
    if (!acc) throw Object.assign(new Error('Ledger account not found.'), { statusCode: 404 });
    if (acc.isSystem) throw Object.assign(new Error('System accounts cannot be deleted.'), { statusCode: 400 });
    this.accounts = this.accounts.filter(a => a.id !== id);
    this.addAudit(actor, 'COA', 'DELETED', id, acc.code, `Deleted ledger account "${acc.name}".`);
  }

  public async saveJournalEntry(data: any, actor: any) {
    const lines = Array.isArray(data.lines) ? data.lines : [];
    if (lines.length < 2) throw Object.assign(new Error('Journal entry requires at least 2 lines.'), { statusCode: 400 });
    const totalDebit = round2(lines.reduce((s: number, l: any) => s + (Number(l.debit) || 0), 0));
    const totalCredit = round2(lines.reduce((s: number, l: any) => s + (Number(l.credit) || 0), 0));
    if (Math.abs(totalDebit - totalCredit) > 0.01) throw Object.assign(new Error('Journal entry debits must equal credits.'), { statusCode: 400 });
    const id = data.id || `jv-${Date.now()}-${randHex(2)}`;
    const status = data.status === 'POSTED' || data.autoPost ? 'POSTED' : 'DRAFT';
    const entry = {
      id,
      entryNumber: data.entryNumber || `${this.settings.journalPrefix || 'JV-'}${Date.now().toString().slice(-6)}`,
      entryDate: toSqlDate(data.entryDate),
      referenceType: data.referenceType || 'MANUAL',
      referenceId: data.referenceId || '',
      referenceNumber: data.referenceNumber || '',
      narration: String(data.narration || '').trim() || 'Manual Journal Entry',
      totalDebit,
      totalCredit,
      status,
      reversedEntryId: null,
      postedBy: status === 'POSTED' ? (actor?.name || 'Admin') : '',
      postedAt: status === 'POSTED' ? new Date().toISOString() : null,
      createdBy: actor?.name || 'Admin',
      lines: lines.map((l: any, idx: number) => {
        const acc = this.accounts.find(a => a.id === l.accountId);
        return {
          id: l.id || `jl-${id}-${idx}`,
          journalId: id,
          lineOrder: idx,
          accountId: l.accountId,
          accountCode: l.accountCode || acc?.code || '',
          accountName: l.accountName || acc?.name || '',
          description: l.description || '',
          projectId: l.projectId || '',
          projectTitle: l.projectTitle || '',
          partyType: l.partyType || 'NONE',
          partyId: l.partyId || '',
          partyName: l.partyName || '',
          debit: round2(Number(l.debit) || 0),
          credit: round2(Number(l.credit) || 0)
        };
      }),
      createdAt: new Date().toISOString()
    };
    const idx = this.journals.findIndex(j => j.id === id);
    if (idx >= 0) this.journals[idx] = entry;
    else this.journals.unshift(entry);
    this.recalculateBalances();
    this.addAudit(actor, 'JOURNAL', 'SAVED', entry.id, entry.entryNumber, `${entry.entryNumber} (${status}): ${entry.narration}`);
    return entry;
  }

  public async postJournalEntry(id: string, actor: any) {
    const j = this.journals.find(x => x.id === id);
    if (!j) throw Object.assign(new Error('Journal entry not found.'), { statusCode: 404 });
    j.status = 'POSTED';
    j.postedBy = actor?.name || 'Admin';
    j.postedAt = new Date().toISOString();
    this.recalculateBalances();
    this.addAudit(actor, 'JOURNAL', 'POSTED', j.id, j.entryNumber, `Posted journal ${j.entryNumber}.`);
    return j;
  }

  public async reverseJournalEntry(id: string, actor: any, reason?: string) {
    const j = this.journals.find(x => x.id === id);
    if (!j) throw Object.assign(new Error('Journal entry not found.'), { statusCode: 404 });
    j.status = 'REVERSED';
    const rev = await this.saveJournalEntry({
      entryDate: todaySql(),
      referenceType: 'REVERSAL',
      referenceId: j.id,
      referenceNumber: j.entryNumber,
      narration: `Reversal of ${j.entryNumber}${reason ? ` — ${reason}` : ''}`,
      status: 'POSTED',
      lines: (j.lines || []).map((l: any) => ({ ...l, id: undefined, debit: l.credit, credit: l.debit }))
    }, actor);
    rev.reversedEntryId = j.id;
    this.recalculateBalances();
    return rev;
  }

  public async deleteJournalEntry(id: string, actor: any) {
    const j = this.journals.find(x => x.id === id);
    if (j && j.status === 'POSTED') throw Object.assign(new Error('Posted journals cannot be deleted; reverse them instead.'), { statusCode: 400 });
    this.journals = this.journals.filter(x => x.id !== id);
    this.recalculateBalances();
    this.addAudit(actor, 'JOURNAL', 'DELETED', id, j?.entryNumber || id, 'Deleted draft journal entry.');
  }

  public async recordCustomerReceipt(data: any, actor: any) {
    const amount = round2(Number(data.amount) || 0);
    if (amount <= 0) throw Object.assign(new Error('Receipt amount must be greater than zero.'), { statusCode: 400 });
    const bankId = await this.resolveBankAccountIdOrPrimary(data.bankAccountId, data.paymentMode);
    const bank = this.bankAccounts.find(b => b.id === bankId);
    const id = data.id || `pay-${Date.now()}`;
    const payment = await mockStore.savePayment({
      ...data,
      id,
      receiptNumber: data.receiptNumber || `REC-${Date.now().toString().slice(-6)}`,
      amount,
      status: 'PAID',
      paidDate: toSqlDate(data.paidDate || data.paymentDate),
      paymentMode: data.paymentMode || 'Bank NEFT/RTGS',
      bankAccountId: bankId
    });
    if (bank) bank.currentBalance = round2(bank.currentBalance + amount);
    await this.saveJournalEntry({
      entryDate: payment.paidDate,
      referenceType: 'CUSTOMER_RECEIPT',
      referenceId: payment.id,
      referenceNumber: payment.receiptNumber,
      narration: `Customer receipt ${payment.receiptNumber} from ${payment.customerName || 'Customer'}`,
      status: 'POSTED',
      lines: [
        { accountId: bank?.coaAccountId || 'acc-1020', partyType: 'CUSTOMER', partyId: payment.customerId, partyName: payment.customerName, debit: amount, credit: 0 },
        { accountId: 'acc-1100', partyType: 'CUSTOMER', partyId: payment.customerId, partyName: payment.customerName, debit: 0, credit: amount }
      ]
    }, actor);
    return payment;
  }

  public async deleteCustomerReceipt(id: string, actor: any) {
    const p = mockStore.payments.find(x => x.id === id);
    if (p && p.bankAccountId) {
      const bank = this.bankAccounts.find(b => b.id === p.bankAccountId);
      if (bank) bank.currentBalance = round2(bank.currentBalance - (Number(p.amount) || 0));
    }
    await mockStore.deletePayment(id);
    this.journals = this.journals.filter(j => !(j.referenceType === 'CUSTOMER_RECEIPT' && j.referenceId === id));
    this.recalculateBalances();
    this.addAudit(actor, 'RECEIPT', 'DELETED', id, p?.receiptNumber || id, 'Deleted customer receipt.');
  }

  public async saveVendorBill(data: any, actor: any) {
    const id = data.id || `vbill-${Date.now()}`;
    const subtotal = round2(Number(data.subtotal) || 0);
    const cgstAmount = round2(Number(data.cgstAmount) || 0);
    const sgstAmount = round2(Number(data.sgstAmount) || 0);
    const igstAmount = round2(Number(data.igstAmount) || 0);
    const gstAmount = round2(Number(data.gstAmount ?? cgstAmount + sgstAmount + igstAmount) || 0);
    const totalAmount = round2(Number(data.totalAmount ?? subtotal + gstAmount) || 0);
    const existing = this.vendorBills.find(v => v.id === id);
    const paidAmount = round2(Number(existing?.paidAmount ?? data.paidAmount) || 0);
    const balanceAmount = round2(Math.max(0, totalAmount - paidAmount));
    const bill = {
      ...(existing || {}),
      ...data,
      id,
      billNumber: data.billNumber || existing?.billNumber || `BILL-${Date.now().toString().slice(-6)}`,
      billDate: toSqlDate(data.billDate),
      dueDate: toSqlDate(data.dueDate || data.billDate),
      subtotal, cgstAmount, sgstAmount, igstAmount, gstAmount, totalAmount, paidAmount, balanceAmount,
      status: balanceAmount <= 0 ? 'PAID' : (paidAmount > 0 ? 'PARTIAL' : 'OPEN'),
      updatedAt: new Date().toISOString()
    };
    const idx = this.vendorBills.findIndex(v => v.id === id);
    if (idx >= 0) this.vendorBills[idx] = bill;
    else this.vendorBills.unshift(bill);
    this.addAudit(actor, 'VENDOR_BILL', 'SAVED', bill.id, bill.billNumber, `Saved vendor bill ${bill.billNumber}`);
    return bill;
  }

  public async deleteVendorBill(id: string, actor: any) {
    this.vendorBills = this.vendorBills.filter(v => v.id !== id);
    this.addAudit(actor, 'VENDOR_BILL', 'DELETED', id, id, 'Deleted vendor bill.');
  }

  public async recordVendorPayment(data: any, actor: any) {
    const amount = round2(Number(data.amount) || 0);
    if (amount <= 0) throw Object.assign(new Error('Payment amount must be > 0.'), { statusCode: 400 });
    const bill = this.vendorBills.find(v => v.id === data.billId);
    const bankId = await this.resolveBankAccountIdOrPrimary(data.bankAccountId, data.paymentMode);
    const bank = this.bankAccounts.find(b => b.id === bankId);
    const tdsDeducted = round2(Number(data.tdsDeducted) || 0);
    const netPaid = round2(Math.max(0, amount - tdsDeducted));
    const vp = {
      id: `vpay-${Date.now()}`,
      paymentNumber: `VPAY-${Date.now().toString().slice(-6)}`,
      billId: data.billId || '',
      billNumber: bill?.billNumber || '',
      vendorId: data.vendorId || bill?.vendorId || '',
      vendorName: data.vendorName || bill?.vendorName || 'Vendor',
      paymentDate: toSqlDate(data.paymentDate),
      amount,
      tdsDeducted,
      netPaid,
      bankAccountId: bankId,
      bankAccountName: bank?.accountName || '',
      paymentMode: data.paymentMode || 'Bank NEFT/RTGS',
      referenceNo: data.referenceNo || '',
      notes: data.notes || '',
      recordedBy: actor?.name || 'Admin',
      createdAt: new Date().toISOString()
    };
    this.vendorPayments.unshift(vp);
    if (bill) {
      bill.paidAmount = round2((Number(bill.paidAmount) || 0) + amount);
      bill.balanceAmount = round2(Math.max(0, bill.totalAmount - bill.paidAmount));
      bill.status = bill.balanceAmount <= 0 ? 'PAID' : 'PARTIAL';
    }
    if (bank) bank.currentBalance = round2(bank.currentBalance - netPaid);
    this.addAudit(actor, 'VENDOR_PAYMENT', 'CREATED', vp.id, vp.paymentNumber, `Paid ₹${netPaid} to ${vp.vendorName}`);
    return vp;
  }

  public async deleteVendorPayment(id: string, actor: any) {
    const vp = this.vendorPayments.find(x => x.id === id);
    if (vp) {
      const bank = this.bankAccounts.find(b => b.id === vp.bankAccountId);
      if (bank) bank.currentBalance = round2(bank.currentBalance + (Number(vp.netPaid) || 0));
      const bill = this.vendorBills.find(b => b.id === vp.billId);
      if (bill) {
        bill.paidAmount = round2(Math.max(0, (Number(bill.paidAmount) || 0) - (Number(vp.amount) || 0)));
        bill.balanceAmount = round2(Math.max(0, bill.totalAmount - bill.paidAmount));
        bill.status = bill.paidAmount > 0 ? 'PARTIAL' : 'OPEN';
      }
    }
    this.vendorPayments = this.vendorPayments.filter(x => x.id !== id);
    this.addAudit(actor, 'VENDOR_PAYMENT', 'DELETED', id, vp?.paymentNumber || id, 'Reversed vendor payment.');
  }

  public async saveBankAccount(data: any, actor: any) {
    const id = data.id || `bank-${Date.now()}`;
    const idx = this.bankAccounts.findIndex(b => b.id === id);
    const rec = {
      id,
      accountName: data.accountName || 'New Account',
      accountType: data.accountType === 'CASH' ? 'CASH' : 'BANK',
      bankName: data.bankName || '',
      accountNumber: data.accountNumber || '',
      ifscCode: data.ifscCode || '',
      branch: data.branch || '',
      coaAccountId: data.coaAccountId || (data.accountType === 'CASH' ? 'acc-1010' : 'acc-1020'),
      openingBalance: round2(Number(data.openingBalance) || 0),
      currentBalance: idx >= 0 ? this.bankAccounts[idx].currentBalance : round2(Number(data.openingBalance) || 0),
      isPrimary: Boolean(data.isPrimary),
      isActive: data.isActive !== false,
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) this.bankAccounts[idx] = rec;
    else this.bankAccounts.push(rec);
    this.addAudit(actor, 'BANK', 'SAVED', rec.id, rec.accountName, `Saved bank/cash account "${rec.accountName}".`);
    return rec;
  }

  public async deleteBankAccount(id: string, actor: any) {
    this.bankAccounts = this.bankAccounts.filter(b => b.id !== id);
    this.addAudit(actor, 'BANK', 'DELETED', id, id, 'Deleted bank/cash account.');
  }

  public async recordBankTransfer(data: any, actor: any) {
    const amount = round2(Number(data.amount) || 0);
    if (amount <= 0) throw Object.assign(new Error('Transfer amount must be > 0.'), { statusCode: 400 });
    const from = this.bankAccounts.find(b => b.id === data.fromAccountId);
    const to = this.bankAccounts.find(b => b.id === data.toAccountId);
    if (!from || !to) throw Object.assign(new Error('Source and destination accounts required.'), { statusCode: 400 });
    from.currentBalance = round2(from.currentBalance - amount);
    to.currentBalance = round2(to.currentBalance + amount);
    const tr = {
      id: `tr-${Date.now()}`,
      transferNumber: `CON-${Date.now().toString().slice(-6)}`,
      transferDate: toSqlDate(data.transferDate),
      fromAccountId: from.id,
      fromAccountName: from.accountName,
      toAccountId: to.id,
      toAccountName: to.accountName,
      amount,
      mode: data.mode || 'Bank Transfer',
      referenceNo: data.referenceNo || '',
      notes: data.notes || '',
      createdBy: actor?.name || 'Admin',
      createdAt: new Date().toISOString()
    };
    this.bankTransfers.unshift(tr);
    return tr;
  }

  public async deleteBankTransfer(id: string, actor: any) {
    const tr = this.bankTransfers.find(x => x.id === id);
    if (tr) {
      const from = this.bankAccounts.find(b => b.id === tr.fromAccountId);
      const to = this.bankAccounts.find(b => b.id === tr.toAccountId);
      if (from) from.currentBalance = round2(from.currentBalance + tr.amount);
      if (to) to.currentBalance = round2(to.currentBalance - tr.amount);
    }
    this.bankTransfers = this.bankTransfers.filter(x => x.id !== id);
    this.addAudit(actor, 'BANK', 'TRANSFER_DELETED', id, tr?.transferNumber || id, 'Reversed contra transfer.');
  }

  public async saveBankReconciliation(data: any, actor: any) {
    const id = data.id || `rec-${Date.now()}`;
    const bank = this.bankAccounts.find(b => b.id === data.bankAccountId);
    const rec = {
      id,
      bankAccountId: data.bankAccountId,
      bankAccountName: bank?.accountName || '',
      statementDate: toSqlDate(data.statementDate),
      bookBalance: round2(Number(data.bookBalance ?? bank?.currentBalance) || 0),
      statementBalance: round2(Number(data.statementBalance) || 0),
      clearedTxnIds: Array.isArray(data.clearedTxnIds) ? data.clearedTxnIds : [],
      difference: round2((Number(data.statementBalance) || 0) - (Number(data.bookBalance ?? bank?.currentBalance) || 0)),
      status: data.status === 'RECONCILED' ? 'RECONCILED' : 'DRAFT',
      notes: data.notes || '',
      reconciledBy: actor?.name || 'Admin',
      reconciledAt: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    const idx = this.bankReconciliations.findIndex(r => r.id === id);
    if (idx >= 0) this.bankReconciliations[idx] = rec;
    else this.bankReconciliations.unshift(rec);
    return rec;
  }

  public async deleteBankReconciliation(id: string, _actor: any) {
    this.bankReconciliations = this.bankReconciliations.filter(r => r.id !== id);
  }

  public async saveExpenseWithWorkflow(data: any, actor: any) {
    const amount = round2(Number(data.amount) || 0);
    const threshold = Number(this.settings.approvalThreshold ?? 10000);
    const needsApproval = this.settings.requireExpenseApproval && amount > threshold;
    const saved = await mockStore.saveExpense({
      ...data,
      id: data.id || `exp-${Date.now()}`,
      voucherNumber: data.voucherNumber || `EXP-${Date.now().toString().slice(-6)}`,
      approvalStatus: data.approvalStatus || (needsApproval ? 'PENDING_APPROVAL' : 'APPROVED'),
      submittedBy: actor?.name || 'Staff'
    });
    return saved;
  }

  public async deleteExpense(id: string, actor: any) {
    await mockStore.deleteExpense(id);
    this.addAudit(actor, 'EXPENSE', 'DELETED', id, id, 'Deleted expense voucher.');
  }

  public async approveOrRejectExpense(id: string, decision: 'APPROVED' | 'REJECTED', reason: string, actor: any) {
    const exp = mockStore.expenses.find(e => e.id === id);
    if (!exp) throw Object.assign(new Error('Expense not found.'), { statusCode: 404 });
    exp.approvalStatus = decision;
    exp.approvedBy = actor?.name || 'Admin';
    if (reason) exp.rejectionReason = reason;
    return exp;
  }

  public async payExpense(id: string, payload: any, actor: any) {
    const exp = mockStore.expenses.find(e => e.id === id);
    if (!exp) throw Object.assign(new Error('Expense not found.'), { statusCode: 404 });
    const bankId = await this.resolveBankAccountIdOrPrimary(payload?.bankAccountId, payload?.paymentMode);
    const bank = this.bankAccounts.find(b => b.id === bankId);
    if (bank) bank.currentBalance = round2(bank.currentBalance - (Number(exp.amount) || 0));
    exp.approvalStatus = 'PAID';
    exp.paidDate = toSqlDate(payload?.paymentDate);
    exp.bankAccountId = bankId;
    this.addAudit(actor, 'EXPENSE', 'PAID', exp.id, exp.voucherNumber || exp.id, `Paid expense ₹${exp.amount}`);
    return exp;
  }

  public async depositTdsEntry(id: string, payload: any, _actor: any) {
    const t = this.tdsEntries.find(x => x.id === id);
    if (!t) throw Object.assign(new Error('TDS entry not found.'), { statusCode: 404 });
    t.status = 'DEPOSITED';
    t.challanNo = payload?.challanNo || '';
    t.bsrCode = payload?.bsrCode || '';
    t.depositDate = toSqlDate(payload?.depositDate);
    return t;
  }

  public async generateEinvoiceIrn(invoiceId: string, actor: any) {
    const inv = mockStore.salesInvoices.find(i => i.id === invoiceId);
    if (!inv) throw Object.assign(new Error('Sales invoice not found.'), { statusCode: 404 });
    const irn = crypto.createHash('sha256').update(`${invoiceId}-${Date.now()}`).digest('hex');
    inv.irn = irn;
    inv.ackNo = String(Date.now()).slice(-12);
    inv.ackDate = new Date().toISOString();
    this.addAudit(actor, 'EINVOICE', 'IRN_GENERATED', invoiceId, inv.invoiceNumber, `Generated E-Invoice IRN ${irn.slice(0, 12)}...`);
    return { invoiceId, irn, ackNo: inv.ackNo, ackDate: inv.ackDate };
  }

  public async saveBudget(data: any, actor: any) {
    const id = data.id || `bgt-${Date.now()}`;
    const idx = this.budgets.findIndex(b => b.id === id);
    const rec = {
      ...(idx >= 0 ? this.budgets[idx] : {}),
      ...data,
      id,
      allocatedAmount: round2(Number(data.allocatedAmount) || 0),
      status: data.status || 'ACTIVE',
      createdBy: actor?.name || 'Admin',
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) this.budgets[idx] = rec;
    else this.budgets.unshift(rec);
    return rec;
  }

  public async deleteBudget(id: string, _actor: any) {
    this.budgets = this.budgets.filter(b => b.id !== id);
  }

  public async saveFixedAsset(data: any, _actor: any) {
    const id = data.id || `asset-${Date.now()}`;
    const idx = this.fixedAssets.findIndex(a => a.id === id);
    const cost = round2(Number(data.purchaseCost) || 0);
    const rec = {
      ...(idx >= 0 ? this.fixedAssets[idx] : {}),
      ...data,
      id,
      purchaseCost: cost,
      salvageValue: round2(Number(data.salvageValue) || 0),
      usefulLifeYears: Number(data.usefulLifeYears) || 5,
      depreciationMethod: data.depreciationMethod || 'SLM',
      depreciationRate: Number(data.depreciationRate) || 20,
      accumulatedDepreciation: idx >= 0 ? this.fixedAssets[idx].accumulatedDepreciation : 0,
      bookValue: idx >= 0 ? this.fixedAssets[idx].bookValue : cost,
      status: data.status || 'ACTIVE',
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) this.fixedAssets[idx] = rec;
    else this.fixedAssets.unshift(rec);
    return rec;
  }

  public async deleteFixedAsset(id: string, _actor: any) {
    this.fixedAssets = this.fixedAssets.filter(a => a.id !== id);
  }

  public async runAssetDepreciation(assetId: string, payload: any, actor: any) {
    const a = this.fixedAssets.find(x => x.id === assetId);
    if (!a) throw Object.assign(new Error('Fixed asset not found.'), { statusCode: 404 });
    const opening = Number(a.bookValue) || 0;
    const annual = a.depreciationMethod === 'WDV' ? opening * (a.depreciationRate / 100) : (a.purchaseCost - a.salvageValue) / Math.max(1, a.usefulLifeYears);
    const depAmount = round2(Math.min(Math.max(0, opening - a.salvageValue), Number(payload?.amount ?? annual / 12)));
    a.accumulatedDepreciation = round2((Number(a.accumulatedDepreciation) || 0) + depAmount);
    a.bookValue = round2(Math.max(0, opening - depAmount));
    a.lastDepreciationDate = todaySql();
    const log = {
      id: `dep-${Date.now()}`,
      assetId: a.id,
      assetCode: a.assetCode,
      assetName: a.name,
      periodLabel: payload?.periodLabel || todaySql().slice(0, 7),
      runDate: todaySql(),
      openingBookValue: opening,
      depreciationAmount: depAmount,
      closingBookValue: a.bookValue,
      runBy: actor?.name || 'Admin',
      createdAt: new Date().toISOString()
    };
    this.assetDepreciationLogs.unshift(log);
    return { asset: a, log };
  }

  public async disposeAsset(assetId: string, payload: any, _actor: any) {
    const a = this.fixedAssets.find(x => x.id === assetId);
    if (!a) throw Object.assign(new Error('Fixed asset not found.'), { statusCode: 404 });
    const proceeds = round2(Number(payload?.disposalProceeds) || 0);
    a.status = 'DISPOSED';
    a.disposalDate = toSqlDate(payload?.disposalDate);
    a.disposalProceeds = proceeds;
    a.disposalGainLoss = round2(proceeds - (Number(a.bookValue) || 0));
    return a;
  }

  public async updateSettings(data: any, actor: any) {
    this.settings = { ...this.settings, ...(data || {}), id: 'default', updatedBy: actor?.name || 'Admin', updatedAt: new Date().toISOString() };
    return { ...this.settings };
  }

  public async syncErpVouchers(actor: any) {
    let syncedCount = 0;
    for (const inv of mockStore.salesInvoices) {
      if (!this.journals.some(j => j.referenceType === 'SALES_INVOICE' && j.referenceId === inv.id)) {
        await this.ensureSalesInvoiceJournal(inv.id, actor);
        syncedCount++;
      }
    }
    return { syncedCount, breakdown: { salesInvoices: syncedCount } };
  }

  public async ensureSalesInvoiceJournal(invoiceId: string, actor: any) {
    const inv = mockStore.salesInvoices.find(i => i.id === invoiceId);
    if (!inv || inv.status === 'DRAFT') return null;
    const total = round2(Number(inv.totalAmount) || 0);
    const tax = round2(Number(inv.gstAmount) || 0);
    const sub = round2(total - tax);
    const j = await this.saveJournalEntry({
      entryDate: inv.invoiceDate,
      referenceType: 'SALES_INVOICE',
      referenceId: inv.id,
      referenceNumber: inv.invoiceNumber,
      narration: `Sales Invoice ${inv.invoiceNumber}`,
      status: 'POSTED',
      lines: [
        { accountId: 'acc-1100', debit: total, credit: 0 },
        { accountId: 'acc-4010', debit: 0, credit: sub },
        ...(tax > 0 ? [{ accountId: 'acc-2100', debit: 0, credit: tax }] : [])
      ]
    }, actor);
    return j.id;
  }

  public async ensureVendorSalesInvoiceJournal(invoiceId: string, actor: any) {
    const inv = mockStore.vendorSalesInvoices.find(i => i.id === invoiceId);
    if (!inv || inv.status === 'DRAFT') return null;
    const total = round2(Number(inv.totalAmount) || 0);
    const tax = round2(Number(inv.taxAmount) || 0);
    const sub = round2(total - tax);
    const j = await this.saveJournalEntry({
      entryDate: inv.invoiceDate,
      referenceType: 'VENDOR_SALES_INVOICE',
      referenceId: inv.id,
      referenceNumber: inv.invoiceNumber,
      narration: `Vendor Sales Invoice ${inv.invoiceNumber}`,
      status: 'POSTED',
      lines: [
        { accountId: 'acc-1100', debit: total, credit: 0 },
        { accountId: 'acc-4030', debit: 0, credit: sub },
        ...(tax > 0 ? [{ accountId: 'acc-2100', debit: 0, credit: tax }] : [])
      ]
    }, actor);
    return j.id;
  }

  public async recordSalesInvoicePayment(invoiceId: string, payload: any, actor: any) {
    const inv = mockStore.salesInvoices.find(i => i.id === invoiceId);
    if (!inv) throw Object.assign(new Error('Sales invoice not found.'), { statusCode: 404 });
    const amount = round2(Number(payload?.amount) || 0);
    if (amount <= 0) throw Object.assign(new Error('Payment amount must be > 0.'), { statusCode: 400 });
    const bankId = await this.resolveBankAccountIdOrPrimary(payload?.bankAccountId, payload?.paymentMode);
    const bank = this.bankAccounts.find(b => b.id === bankId);
    if (bank) bank.currentBalance = round2(bank.currentBalance + amount);
    inv.paidAmount = round2((Number(inv.paidAmount) || 0) + amount);
    inv.balanceAmount = round2(Math.max(0, (Number(inv.totalAmount) || 0) - (Number(inv.returnedAmount) || 0) - inv.paidAmount));
    inv.status = inv.balanceAmount <= 0 ? 'PAID' : 'PARTIAL';
    this.addAudit(actor, 'SALES_INVOICE', 'PAYMENT', inv.id, inv.invoiceNumber, `Received ₹${amount} against ${inv.invoiceNumber}`);
    return inv;
  }

  public async recordVendorSalesInvoicePayment(invoiceId: string, payload: any, actor: any) {
    const inv = mockStore.vendorSalesInvoices.find(i => i.id === invoiceId);
    if (!inv) throw Object.assign(new Error('Vendor sales invoice not found.'), { statusCode: 404 });
    const amount = round2(Number(payload?.amount) || 0);
    if (amount <= 0) throw Object.assign(new Error('Payment amount must be > 0.'), { statusCode: 400 });
    const bankId = await this.resolveBankAccountIdOrPrimary(payload?.bankAccountId, payload?.paymentMode);
    const bank = this.bankAccounts.find(b => b.id === bankId);
    if (bank) bank.currentBalance = round2(bank.currentBalance + amount);
    const payRec = {
      id: `vsp-${Date.now()}`,
      invoiceId,
      amount,
      paymentDate: toSqlDate(payload?.paymentDate),
      paymentMode: payload?.paymentMode || 'Bank NEFT/RTGS',
      referenceNo: payload?.referenceNo || '',
      notes: payload?.notes || '',
      bankAccountId: bankId,
      bankAccountName: bank?.accountName || '',
      recordedBy: actor?.name || 'Admin'
    };
    inv.payments = Array.isArray(inv.payments) ? [payRec, ...inv.payments] : [payRec];
    inv.paidAmount = round2((Number(inv.paidAmount) || 0) + amount);
    inv.balanceAmount = round2(Math.max(0, (Number(inv.totalAmount) || 0) - (Number(inv.returnedAmount) || 0) - inv.paidAmount));
    inv.status = inv.balanceAmount <= 0 ? 'PAID' : 'PARTIAL';
    return inv;
  }

  public async recordPurchaseOrderPayment(poId: string, payload: any, actor: any) {
    const po = mockStore.purchaseOrders.find(p => p.id === poId);
    if (!po) throw Object.assign(new Error('Purchase order not found.'), { statusCode: 404 });
    const amount = round2(Number(payload?.amount) || 0);
    if (amount <= 0) throw Object.assign(new Error('Payment amount must be > 0.'), { statusCode: 400 });
    const bankId = await this.resolveBankAccountIdOrPrimary(payload?.bankAccountId, payload?.paymentMode);
    const bank = this.bankAccounts.find(b => b.id === bankId);
    if (bank) bank.currentBalance = round2(bank.currentBalance - amount);
    po.paidAmount = round2((Number(po.paidAmount) || 0) + amount);
    po.balanceAmount = round2(Math.max(0, (Number(po.totalAmount) || 0) - (Number(po.returnedAmount) || 0) - po.paidAmount));
    po.paymentStatus = po.balanceAmount <= 0 ? 'PAID' : 'PARTIAL';
    this.addAudit(actor, 'PURCHASE_ORDER', 'PAYMENT', po.id, po.poNumber, `Paid ₹${amount} on PO ${po.poNumber}`);
    return po;
  }

  public async getSalesReturns() { return [...this.salesReturns]; }
  public async createSalesReturn(payload: any, actor: any) {
    const sr = {
      id: `sr-${Date.now()}`,
      returnNumber: `CN-${Date.now().toString().slice(-6)}`,
      returnDate: toSqlDate(payload?.returnDate),
      targetType: payload?.targetType === 'VENDOR_INVOICE' ? 'VENDOR_INVOICE' : 'CUSTOMER_INVOICE',
      invoiceId: payload?.invoiceId || '',
      invoiceNumber: payload?.invoiceNumber || '',
      partyId: payload?.partyId || '',
      partyName: payload?.partyName || 'Party',
      reason: payload?.reason || '',
      notes: payload?.notes || '',
      items: Array.isArray(payload?.items) ? payload.items : [],
      subtotal: round2(Number(payload?.subtotal) || 0),
      taxAmount: round2(Number(payload?.taxAmount) || 0),
      totalAmount: round2(Number(payload?.totalAmount) || 0),
      settlementMode: payload?.settlementMode || 'CREDIT_NOTE',
      status: 'POSTED',
      createdBy: actor?.name || 'Admin',
      createdAt: new Date().toISOString()
    };
    this.salesReturns.unshift(sr);
    return sr;
  }
  public async deleteSalesReturn(id: string, _actor: any) {
    this.salesReturns = this.salesReturns.filter(r => r.id !== id);
  }

  public async getPurchaseReturns() { return [...this.purchaseReturns]; }
  public async createPurchaseReturn(payload: any, actor: any) {
    const pr = {
      id: `pr-${Date.now()}`,
      returnNumber: `DN-${Date.now().toString().slice(-6)}`,
      returnDate: toSqlDate(payload?.returnDate),
      purchaseOrderId: payload?.purchaseOrderId || '',
      poNumber: payload?.poNumber || '',
      vendorId: payload?.vendorId || '',
      vendorName: payload?.vendorName || 'Vendor',
      reason: payload?.reason || '',
      notes: payload?.notes || '',
      items: Array.isArray(payload?.items) ? payload.items : [],
      subtotal: round2(Number(payload?.subtotal) || 0),
      taxAmount: round2(Number(payload?.taxAmount) || 0),
      totalAmount: round2(Number(payload?.totalAmount) || 0),
      settlementMode: payload?.settlementMode || 'DEBIT_NOTE',
      status: 'POSTED',
      createdBy: actor?.name || 'Admin',
      createdAt: new Date().toISOString()
    };
    this.purchaseReturns.unshift(pr);
    return pr;
  }
  public async deletePurchaseReturn(id: string, _actor: any) {
    this.purchaseReturns = this.purchaseReturns.filter(r => r.id !== id);
  }

  public wipeAll(): number {
    const count =
      this.journals.length + this.bankTransfers.length + this.bankReconciliations.length +
      this.vendorBills.length + this.vendorPayments.length + this.tdsEntries.length +
      this.budgets.length + this.fixedAssets.length + this.assetDepreciationLogs.length +
      this.auditLogs.length + this.salesReturns.length + this.purchaseReturns.length;
    this.journals.length = 0;
    this.bankTransfers.length = 0;
    this.bankReconciliations.length = 0;
    this.vendorBills.length = 0;
    this.vendorPayments.length = 0;
    this.tdsEntries.length = 0;
    this.budgets.length = 0;
    this.fixedAssets.length = 0;
    this.assetDepreciationLogs.length = 0;
    this.auditLogs.length = 0;
    this.salesReturns.length = 0;
    this.purchaseReturns.length = 0;
    this.recalculateBalances();
    return count;
  }
}

export const mockAccounting = new MockAccountingEngine();
