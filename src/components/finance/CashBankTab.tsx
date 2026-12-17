import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  AccountingWorkspace,
  BankAccount,
  ExpenseRecord,
  FinanceMasterOption,
  JournalEntry,
  PaymentRecord,
  PurchaseOrder,
  PurchaseReturn,
  SalesInvoice,
  SalesReturn,
  VendorSalesInvoice
} from '../../types/solar';
import type { AppView, FinanceTab } from '../../context/AppContext';
import { apiClient } from '../../services/apiClient';
import {
  buildBankRegisterLedger,
  BankRegisterResult,
  BankRegisterSourceMaps,
  resolveAccountTypeClassification,
  resolveRegisterTypeBehavior,
  isOverdraftName,
  formatINR,
  formatDateIN,
  round2,
  LedgerRow
} from './accountingUtils';
import { CreateMasterOptionModal } from './CreateMasterOptionModal';
import {
  Plus,
  ArrowLeftRight,
  CheckCircle2,
  X,
  Landmark,
  Wallet,
  Trash2,
  AlertCircle,
  Search,
  ExternalLink,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

interface ResolvedPaymentSource {
  categoryKey: string;
  sourceLabel: string;
  sourceReference: string;
  badgeClass: string;
  isClickable: boolean;
  sourceRecord: any | null;
  journalEntry: JournalEntry | null;
  targetNav?: {
    kind: 'SUBTAB' | 'FINANCE_TAB' | 'APP_VIEW';
    target: string;
    label: string;
  };
}

const resolveRegisterMeta = (
  code: string,
  options?: FinanceMasterOption[]
): {
  label: string;
  baseBehavior: 'CASH' | 'BANK' | 'OVERDRAFT';
  accountGroup: 'ASSET' | 'LIABILITY';
  coaSubType: string;
} => {
  const normalized = String(code || 'BANK').trim().toUpperCase();
  const found = (options || []).find(
    o => o.optionGroup === 'REGISTER_TYPE' && String(o.code || '').toUpperCase() === normalized
  );
  const baseBehavior = resolveRegisterTypeBehavior(normalized, options);
  const label =
    found?.label ||
    (normalized === 'OVERDRAFT'
      ? 'Overdraft / OD Account'
      : normalized === 'CASH'
      ? 'CASH'
      : normalized === 'BANK'
      ? 'BANK'
      : normalized.replace(/_/g, ' '));
  return {
    label,
    baseBehavior,
    accountGroup: baseBehavior === 'OVERDRAFT' ? 'LIABILITY' : 'ASSET',
    coaSubType:
      baseBehavior === 'OVERDRAFT'
        ? String(found?.metadata?.coaSubType || 'Loans & Borrowings')
        : baseBehavior === 'CASH'
        ? 'Cash'
        : 'Bank'
  };
};

interface CashBankTabProps {
  workspace: AccountingWorkspace;
  payments?: PaymentRecord[];
  expenses?: ExpenseRecord[];
  salesInvoices?: SalesInvoice[];
  vendorSalesInvoices?: VendorSalesInvoice[];
  purchaseOrders?: PurchaseOrder[];
  salesReturns?: SalesReturn[];
  purchaseReturns?: PurchaseReturn[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onNavigateFinanceTab?: (tab: FinanceTab) => void;
  onNavigateAppView?: (view: AppView) => void;
  showToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const CashBankTab: React.FC<CashBankTabProps> = ({
  workspace,
  payments = [],
  expenses = [],
  salesInvoices = [],
  vendorSalesInvoices = [],
  purchaseOrders = [],
  salesReturns = [],
  purchaseReturns = [],
  canManage,
  onRefresh,
  onNavigateFinanceTab,
  onNavigateAppView,
  showToast
}) => {
  const [subTab, setSubTab] = useState<'ACCOUNTS' | 'CASH_BOOK' | 'TRANSFERS' | 'RECONCILIATION'>('ACCOUNTS');
  const today = new Date().toISOString().slice(0, 10);

  // Add/Edit Account Modal
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [savingAcc, setSavingAcc] = useState(false);
  const [accError, setAccError] = useState<string | null>(null);
  const [confirmDeleteBankId, setConfirmDeleteBankId] = useState<string | null>(null);
  const [busyBankId, setBusyBankId] = useState<string | null>(null);
  const [accForm, setAccForm] = useState({
    id: '',
    accountName: '',
    accountType: 'BANK' as string,
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    branch: '',
    coaAccountId: 'acc-1020',
    openingBalance: 0,
    openingNature: 'DR' as 'DR' | 'CR',
    isPrimary: false,
    isActive: true
  });
  const [createdRegisterTypes, setCreatedRegisterTypes] = useState<FinanceMasterOption[]>([]);
  const [isCreateRegisterTypeOpen, setIsCreateRegisterTypeOpen] = useState(false);

  const registerTypeOptions = useMemo(() => {
    const defaults: FinanceMasterOption[] = [
      { id: 'mo-reg-bank', optionGroup: 'REGISTER_TYPE', code: 'BANK', label: 'BANK', isSystem: true, isActive: true, metadata: { baseBehavior: 'BANK', accountGroup: 'ASSET', coaSubType: 'Bank' } },
      { id: 'mo-reg-cash', optionGroup: 'REGISTER_TYPE', code: 'CASH', label: 'CASH', isSystem: true, isActive: true, metadata: { baseBehavior: 'CASH', accountGroup: 'ASSET', coaSubType: 'Cash' } },
      {
        id: 'mo-reg-overdraft',
        optionGroup: 'REGISTER_TYPE',
        code: 'OVERDRAFT',
        label: 'Overdraft / OD Account',
        isSystem: true,
        isActive: true,
        metadata: { baseBehavior: 'OVERDRAFT', accountGroup: 'LIABILITY', coaSubType: 'Loans & Borrowings' }
      }
    ];
    const map = new Map<string, FinanceMasterOption>();
    for (const d of defaults) map.set(d.code.toUpperCase(), d);
    for (const opt of [...(workspace.masterOptions || []), ...createdRegisterTypes]) {
      if (opt.optionGroup === 'REGISTER_TYPE' && opt.isActive !== false) {
        map.set(String(opt.code).toUpperCase(), opt);
      }
    }
    for (const b of workspace.bankAccounts || []) {
      const c = String(b.accountType || '').trim().toUpperCase();
      if (c && !map.has(c)) {
        const behav = resolveRegisterTypeBehavior(c);
        map.set(c, {
          id: `mo-reg-${c.toLowerCase()}`,
          optionGroup: 'REGISTER_TYPE',
          code: c,
          label: c.replace(/_/g, ' '),
          isSystem: false,
          isActive: true,
          metadata: {
            baseBehavior: behav,
            accountGroup: behav === 'OVERDRAFT' ? 'LIABILITY' : 'ASSET',
            coaSubType: behav === 'OVERDRAFT' ? 'Loans & Borrowings' : behav === 'CASH' ? 'Cash' : 'Bank'
          }
        });
      }
    }
    return Array.from(map.values());
  }, [workspace.masterOptions, workspace.bankAccounts, createdRegisterTypes]);

  // Contra Transfer Modal
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [savingTransfer, setSavingTransfer] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [confirmDeleteTransferId, setConfirmDeleteTransferId] = useState<string | null>(null);
  const [busyTransferId, setBusyTransferId] = useState<string | null>(null);
  const [transferForm, setTransferForm] = useState({
    transferDate: today,
    fromAccountId: workspace.bankAccounts[0]?.id || '',
    toAccountId: workspace.bankAccounts[1]?.id || workspace.bankAccounts[0]?.id || '',
    amount: 0,
    mode: 'Bank Transfer / Contra',
    referenceNo: '',
    notes: ''
  });

  // Cash Book / Register selection + Search / Filter / Sort / Pagination
  const [selectedBankId, setSelectedBankId] = useState<string>(
    () => workspace.bankAccounts[0]?.id || 'ALL'
  );
  const [backendBankRegister, setBackendBankRegister] = useState<BankRegisterResult | null>(null);
  const registerReqIdRef = useRef(0);
  const [cashBookSearch, setCashBookSearch] = useState('');
  const [cashBookSourceFilter, setCashBookSourceFilter] = useState<string>('ALL');
  const [cashBookSort, setCashBookSort] = useState<'DATE_ASC' | 'DATE_DESC' | 'SOURCE_ASC' | 'AMOUNT_DESC'>('DATE_ASC');
  const [cashBookPage, setCashBookPage] = useState(1);
  const [cashBookPageSize, setCashBookPageSize] = useState(25);
  const [inspectedSource, setInspectedSource] = useState<{
    row: LedgerRow;
    source: ResolvedPaymentSource;
  } | null>(null);

  // Reconciliation State
  const [reconBankId, setReconBankId] = useState<string>(
    () =>
      workspace.bankAccounts.find(b => {
        const behav = resolveRegisterMeta(b.accountType, workspace.masterOptions).baseBehavior;
        return behav === 'BANK' || behav === 'OVERDRAFT';
      })?.id ||
      workspace.bankAccounts[0]?.id ||
      ''
  );
  const [activeReconId, setActiveReconId] = useState<string | null>(null);
  const [statementDate, setStatementDate] = useState(today);
  const [statementBalance, setStatementBalance] = useState<number>(0);
  const [clearedIds, setClearedIds] = useState<string[]>([]);
  const [reconNotes, setReconNotes] = useState('');
  const [savingRecon, setSavingRecon] = useState(false);
  const [confirmDeleteReconId, setConfirmDeleteReconId] = useState<string | null>(null);
  const [busyReconId, setBusyReconId] = useState<string | null>(null);

  const totalCash = useMemo(
    () =>
      round2(
        workspace.bankAccounts
          .filter(b => b.isActive && resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'CASH')
          .reduce((s, b) => s + b.currentBalance, 0)
      ),
    [workspace.bankAccounts, registerTypeOptions]
  );
  const totalBank = useMemo(
    () =>
      round2(
        workspace.bankAccounts
          .filter(b => b.isActive && resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'BANK')
          .reduce((s, b) => s + b.currentBalance, 0)
      ),
    [workspace.bankAccounts, registerTypeOptions]
  );
  const totalOdLiability = useMemo(
    () =>
      round2(
        workspace.bankAccounts
          .filter(b => b.isActive && resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'OVERDRAFT')
          .reduce((s, b) => s + Math.max(0, -Number(b.currentBalance || 0)), 0)
      ),
    [workspace.bankAccounts, registerTypeOptions]
  );
  const totalOdSigned = useMemo(
    () =>
      round2(
        workspace.bankAccounts
          .filter(b => b.isActive && resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'OVERDRAFT')
          .reduce((s, b) => s + Number(b.currentBalance || 0), 0)
      ),
    [workspace.bankAccounts, registerTypeOptions]
  );

  // Keep selectedBankId valid if the selected bank account was deleted, while preserving 'ALL'
  useEffect(() => {
    if (selectedBankId === 'ALL') return;
    if (workspace.bankAccounts.length === 0) {
      setSelectedBankId('ALL');
    } else if (!selectedBankId || !workspace.bankAccounts.some(b => b.id === selectedBankId)) {
      setSelectedBankId(workspace.bankAccounts[0]?.id || 'ALL');
    }
  }, [workspace.bankAccounts, selectedBankId]);

  const isAllBanksSelected = selectedBankId === 'ALL';
  const selectedBank = useMemo(
    () => (!isAllBanksSelected ? workspace.bankAccounts.find(b => b.id === selectedBankId) || null : null),
    [workspace.bankAccounts, selectedBankId, isAllBanksSelected]
  );

  const bankRegisterSourceMaps = useMemo<BankRegisterSourceMaps>(() => {
    const vsiPaymentBankById = new Map<string, string>();
    for (const vsi of vendorSalesInvoices || []) {
      for (const p of vsi.payments || []) {
        if (p.id && p.bankAccountId) vsiPaymentBankById.set(p.id, p.bankAccountId);
      }
    }
    return {
      paymentBankById: new Map((payments || []).filter(p => p.id && p.bankAccountId).map(p => [p.id, p.bankAccountId!])),
      vendorPaymentBankById: new Map((workspace.vendorPayments || []).filter(vp => vp.id && vp.bankAccountId).map(vp => [vp.id, vp.bankAccountId!])),
      expenseBankById: new Map((expenses || []).filter(ex => ex.id && ex.bankAccountId).map(ex => [ex.id, ex.bankAccountId!])),
      vsiPaymentBankById,
      assetPurchaseBankById: new Map(
        (workspace.fixedAssets || [])
          .filter(a => a.id && (a as any).paymentBankAccountId)
          .map(a => [a.id, String((a as any).paymentBankAccountId)])
      ),
      salesReturnBankById: new Map((salesReturns || []).filter(sr => sr.id && sr.bankAccountId).map(sr => [sr.id, sr.bankAccountId!])),
      purchaseReturnBankById: new Map((purchaseReturns || []).filter(pr => pr.id && pr.bankAccountId).map(pr => [pr.id, pr.bankAccountId!])),
      suspenseTransferBankById: new Map(
        (workspace.suspenseEntries || [])
          .flatMap(se => se.transfers || [])
          .filter(t => t.id && t.bankAccountId)
          .map(t => [t.id, t.bankAccountId])
      )
    };
  }, [payments, workspace.vendorPayments, expenses, vendorSalesInvoices, workspace.fixedAssets, salesReturns, purchaseReturns, workspace.suspenseEntries]);

  const localCashBookLedger = useMemo(
    () =>
      buildBankRegisterLedger(
        selectedBankId,
        workspace.bankAccounts,
        workspace.journals,
        workspace.bankTransfers,
        bankRegisterSourceMaps
      ),
    [selectedBankId, workspace.bankAccounts, workspace.journals, workspace.bankTransfers, bankRegisterSourceMaps]
  );

  useEffect(() => {
    if (subTab !== 'CASH_BOOK' || !selectedBankId) return;
    const reqId = ++registerReqIdRef.current;
    let active = true;
    apiClient
      .getAccountingBankRegister({ bankAccountId: selectedBankId })
      .then(data => {
        if (!active || registerReqIdRef.current !== reqId) return;
        if (data && data.bankAccountId === selectedBankId) {
          setBackendBankRegister(data);
        }
      })
      .catch(() => {
        if (!active || registerReqIdRef.current !== reqId) return;
        setBackendBankRegister(null);
      });
    return () => {
      active = false;
    };
  }, [subTab, selectedBankId, workspace.bankAccounts, workspace.journals, workspace.bankTransfers]);

  const cashBookLedger = useMemo(
    () =>
      backendBankRegister && backendBankRegister.bankAccountId === selectedBankId
        ? backendBankRegister
        : localCashBookLedger,
    [backendBankRegister, selectedBankId, localCashBookLedger]
  );

  // Verified database lookup maps (never infer or fabricate links from descriptions)
  const sourceMaps = useMemo(() => {
    const journalById = new Map((workspace.journals || []).map(j => [j.id, j]));
    const paymentById = new Map((payments || []).map(p => [p.id, p]));
    const expenseById = new Map((expenses || []).map(ex => [ex.id, ex]));
    const vendorPaymentById = new Map((workspace.vendorPayments || []).map(vp => [vp.id, vp]));
    const vendorBillById = new Map((workspace.vendorBills || []).map(vb => [vb.id, vb]));
    const transferById = new Map((workspace.bankTransfers || []).map(t => [t.id, t]));
    const assetById = new Map((workspace.fixedAssets || []).map(a => [a.id, a]));
    const tdsById = new Map((workspace.tdsEntries || []).map(t => [t.id, t]));
    const salesInvById = new Map((salesInvoices || []).map(i => [i.id, i]));
    const vsiById = new Map((vendorSalesInvoices || []).map(v => [v.id, v]));
    const vsiByNumber = new Map(
      (vendorSalesInvoices || [])
        .filter(v => Boolean(v.invoiceNumber))
        .map(v => [String(v.invoiceNumber), v])
    );
    const poById = new Map((purchaseOrders || []).map(po => [po.id, po]));
    const srById = new Map((salesReturns || []).map(sr => [sr.id, sr]));
    const prById = new Map((purchaseReturns || []).map(pr => [pr.id, pr]));
    const entryTypeByCode = new Map(
      (workspace.masterOptions || [])
        .filter(m => m.optionGroup === 'ENTRY_TYPE')
        .map(m => [String(m.code || '').toUpperCase(), m])
    );
    const suspenseTransferById = new Map(
      (workspace.suspenseEntries || [])
        .flatMap(se => (se.transfers || []).map(tr => ({ ...tr, suspenseNumber: se.suspenseNumber })))
        .map(tr => [tr.id, tr])
    );
    return {
      journalById,
      paymentById,
      expenseById,
      vendorPaymentById,
      vendorBillById,
      transferById,
      assetById,
      tdsById,
      salesInvById,
      vsiById,
      vsiByNumber,
      poById,
      srById,
      prById,
      entryTypeByCode,
      suspenseTransferById
    };
  }, [
    workspace.journals,
    workspace.vendorPayments,
    workspace.vendorBills,
    workspace.bankTransfers,
    workspace.fixedAssets,
    workspace.tdsEntries,
    workspace.masterOptions,
    workspace.suspenseEntries,
    payments,
    expenses,
    salesInvoices,
    vendorSalesInvoices,
    purchaseOrders,
    salesReturns,
    purchaseReturns
  ]);

  const resolvePaymentSource = useMemo(() => {
    return (row: LedgerRow): ResolvedPaymentSource => {
      const refType = String(row.referenceType || '').trim().toUpperCase();
      const refId = String(row.referenceId || '').trim();
      const journalEntry = sourceMaps.journalById.get(row.journalId) || null;

      if (refType === 'CUSTOMER_RECEIPT') {
        const rec = refId ? sourceMaps.paymentById.get(refId) : undefined;
        return {
          categoryKey: 'CUSTOMER_RECEIPT',
          sourceLabel: 'Customer Receipt',
          sourceReference: rec?.receiptNumber || row.referenceNumber || rec?.invoiceNumber || '',
          badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          isClickable: Boolean(rec),
          sourceRecord: rec || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'receivables', label: 'Open Customer Payments' }
        };
      }

      if (refType === 'VENDOR_SALES_RECEIPT') {
        const refNum = String(row.referenceNumber || '').trim();
        const vsi = refNum ? sourceMaps.vsiByNumber.get(refNum) : undefined;
        return {
          categoryKey: 'VENDOR_SALES_RECEIPT',
          sourceLabel: 'Vendor Sales Receipt',
          sourceReference: row.referenceNumber || vsi?.invoiceNumber || '',
          badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          isClickable: Boolean(vsi),
          sourceRecord: vsi || null,
          journalEntry,
          targetNav: { kind: 'APP_VIEW', target: 'vendor_sales_invoices', label: 'Open Vendor Sales Invoices' }
        };
      }

      if (refType === 'VENDOR_PAYMENT') {
        const vp = refId ? sourceMaps.vendorPaymentById.get(refId) : undefined;
        return {
          categoryKey: 'VENDOR_PAYMENT',
          sourceLabel: 'Vendor Payment',
          sourceReference: vp?.paymentNumber || row.referenceNumber || vp?.billNumber || '',
          badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
          isClickable: Boolean(vp),
          sourceRecord: vp || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'payables', label: 'Open Vendor Payments' }
        };
      }

      if (refType === 'VENDOR_BILL') {
        const vb = refId ? sourceMaps.vendorBillById.get(refId) : undefined;
        return {
          categoryKey: 'VENDOR_BILL',
          sourceLabel: 'Purchase Bill',
          sourceReference: vb?.billNumber || row.referenceNumber || '',
          badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
          isClickable: Boolean(vb),
          sourceRecord: vb || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'payables', label: 'Open Vendor Bills' }
        };
      }

      if (refType === 'EXPENSE_PAYMENT') {
        const exp = refId ? sourceMaps.expenseById.get(refId) : undefined;
        const expTypeCode = String(exp?.expenseType || '').trim().toUpperCase();
        const opt = expTypeCode ? sourceMaps.entryTypeByCode.get(expTypeCode) : undefined;
        const isReimb = Boolean(
          exp &&
            (expTypeCode === 'REIMBURSEMENT' ||
              opt?.metadata?.requiresEmployee === true ||
              Boolean(exp.employeeId))
        );
        return {
          categoryKey: isReimb ? 'REIMBURSEMENT' : 'EXPENSE_PAYMENT',
          sourceLabel: isReimb ? 'Employee Reimbursement' : 'Expense',
          sourceReference: exp?.expenseNumber || row.referenceNumber || '',
          badgeClass: isReimb
            ? 'bg-violet-50 text-violet-700 border-violet-200'
            : 'bg-amber-50 text-amber-800 border-amber-200',
          isClickable: Boolean(exp),
          sourceRecord: exp || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'expenses', label: 'Open Expenses & Reimbursements' }
        };
      }

      if (refType === 'CONTRA_TRANSFER') {
        const tr = refId ? sourceMaps.transferById.get(refId) : undefined;
        return {
          categoryKey: 'CONTRA_TRANSFER',
          sourceLabel: 'Bank Transfer / Contra',
          sourceReference: tr?.transferNumber || row.referenceNumber || '',
          badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
          isClickable: Boolean(tr),
          sourceRecord: tr || null,
          journalEntry,
          targetNav: { kind: 'SUBTAB', target: 'TRANSFERS', label: 'Open Contra Transfers' }
        };
      }

      if (refType === 'SALES_INVOICE') {
        const inv = refId ? sourceMaps.salesInvById.get(refId) : undefined;
        return {
          categoryKey: 'SALES_INVOICE',
          sourceLabel: 'Sales Invoice',
          sourceReference: inv?.invoiceNumber || row.referenceNumber || '',
          badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
          isClickable: Boolean(inv),
          sourceRecord: inv || null,
          journalEntry,
          targetNav: { kind: 'APP_VIEW', target: 'sales_invoices', label: 'Open Sales Invoices' }
        };
      }

      if (refType === 'VENDOR_SALES_INVOICE') {
        const vsi = refId ? sourceMaps.vsiById.get(refId) : undefined;
        return {
          categoryKey: 'VENDOR_SALES_INVOICE',
          sourceLabel: 'Vendor Sales Invoice',
          sourceReference: vsi?.invoiceNumber || row.referenceNumber || '',
          badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
          isClickable: Boolean(vsi),
          sourceRecord: vsi || null,
          journalEntry,
          targetNav: { kind: 'APP_VIEW', target: 'vendor_sales_invoices', label: 'Open Vendor Sales Invoices' }
        };
      }

      if (refType === 'SALES_RETURN' || refType === 'SALES_RETURN_REFUND') {
        const sr = refId ? sourceMaps.srById.get(refId) : undefined;
        return {
          categoryKey: 'SALES_RETURN',
          sourceLabel: refType === 'SALES_RETURN_REFUND' ? 'Sales Return Refund' : 'Sales Return',
          sourceReference: sr?.returnNumber || row.referenceNumber || '',
          badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
          isClickable: Boolean(sr),
          sourceRecord: sr || null,
          journalEntry,
          targetNav: { kind: 'APP_VIEW', target: 'sales_returns', label: 'Open Sales Returns' }
        };
      }

      if (refType === 'PURCHASE_RETURN' || refType === 'PURCHASE_RETURN_REFUND') {
        const pr = refId ? sourceMaps.prById.get(refId) : undefined;
        return {
          categoryKey: 'PURCHASE_RETURN',
          sourceLabel: refType === 'PURCHASE_RETURN_REFUND' ? 'Purchase Return Refund' : 'Purchase Return',
          sourceReference: pr?.returnNumber || row.referenceNumber || '',
          badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
          isClickable: Boolean(pr),
          sourceRecord: pr || null,
          journalEntry,
          targetNav: { kind: 'APP_VIEW', target: 'purchase_returns', label: 'Open Purchase Returns' }
        };
      }

      if (refType === 'ASSET_PURCHASE' || refType === 'ASSET_DISPOSAL' || refType === 'ASSET_DEPRECIATION') {
        const ast = refId ? sourceMaps.assetById.get(refId) : undefined;
        return {
          categoryKey: 'ASSET',
          sourceLabel:
            refType === 'ASSET_PURCHASE'
              ? 'Asset Purchase'
              : refType === 'ASSET_DISPOSAL'
                ? 'Asset Disposal'
                : 'Asset Depreciation',
          sourceReference: ast?.assetCode || row.referenceNumber || '',
          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
          isClickable: Boolean(ast),
          sourceRecord: ast || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'assets', label: 'Open Fixed Assets' }
        };
      }

      if (refType === 'TDS_CHALLAN') {
        const tds = refId ? sourceMaps.tdsById.get(refId) : undefined;
        return {
          categoryKey: 'TDS_CHALLAN',
          sourceLabel: 'TDS Challan Deposit',
          sourceReference: tds?.challanNo || row.referenceNumber || tds?.sourceNumber || '',
          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
          isClickable: Boolean(tds),
          sourceRecord: tds || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'gst', label: 'Open GST & TDS' }
        };
      }

      if (refType === 'PAYROLL') {
        return {
          categoryKey: 'PAYROLL',
          sourceLabel: 'Payroll Disbursement',
          sourceReference: row.referenceNumber || '',
          badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
          isClickable: Boolean(refId && journalEntry),
          sourceRecord: journalEntry ? { payrollId: refId, period: row.referenceNumber, journalEntry } : null,
          journalEntry,
          targetNav: { kind: 'APP_VIEW', target: 'hrms', label: 'Open HRMS & Payroll' }
        };
      }

      if (refType === 'SUSPENSE_TRANSFER') {
        const str = refId ? sourceMaps.suspenseTransferById.get(refId) : undefined;
        return {
          categoryKey: 'SUSPENSE_TRANSFER',
          sourceLabel: 'Suspense Verified Transfer',
          sourceReference: str?.transferNumber || row.referenceNumber || str?.originalReference || '',
          badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
          isClickable: Boolean(str),
          sourceRecord: str || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'ledger', label: 'Open Suspense Register' }
        };
      }

      if (refType === 'REVERSAL') {
        const orig = refId ? sourceMaps.journalById.get(refId) : undefined;
        return {
          categoryKey: 'REVERSAL',
          sourceLabel: 'Journal Reversal',
          sourceReference: orig?.entryNumber || row.referenceNumber || '',
          badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
          isClickable: Boolean(orig),
          sourceRecord: orig || null,
          journalEntry,
          targetNav: { kind: 'FINANCE_TAB', target: 'ledger', label: 'Open Accounts & Ledger' }
        };
      }

      if (!refType || refType === 'MANUAL') {
        return {
          categoryKey: 'MANUAL',
          sourceLabel: 'Manual Entry',
          sourceReference: row.referenceNumber || '',
          badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
          isClickable: false,
          sourceRecord: null,
          journalEntry
        };
      }

      return {
        categoryKey: refType,
        sourceLabel: refType.replace(/_/g, ' '),
        sourceReference: row.referenceNumber || '',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
        isClickable: false,
        sourceRecord: null,
        journalEntry
      };
    };
  }, [sourceMaps]);

  const enrichedCashBookRows = useMemo(() => {
    const raw = cashBookLedger?.rows || [];
    return raw.map((row, idx) => ({
      row,
      chronoIndex: idx,
      source: resolvePaymentSource(row)
    }));
  }, [cashBookLedger, resolvePaymentSource]);

  const availableSourceFilters = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of enrichedCashBookRows) {
      if (!map.has(item.source.categoryKey)) {
        map.set(item.source.categoryKey, item.source.sourceLabel);
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [enrichedCashBookRows]);

  const filteredSortedCashBookRows = useMemo(() => {
    const q = cashBookSearch.trim().toLowerCase();
    const list = enrichedCashBookRows.filter(({ row, source }) => {
      if (cashBookSourceFilter !== 'ALL' && source.categoryKey !== cashBookSourceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.entryNumber.toLowerCase().includes(q) ||
        row.narration.toLowerCase().includes(q) ||
        (row.partyName || '').toLowerCase().includes(q) ||
        (row.projectTitle || '').toLowerCase().includes(q) ||
        (row.bankAccountName || '').toLowerCase().includes(q) ||
        source.sourceLabel.toLowerCase().includes(q) ||
        (source.sourceReference || '').toLowerCase().includes(q)
      );
    });

    const sorted = list.slice();
    if (cashBookSort === 'DATE_DESC') {
      sorted.sort((a, b) => b.chronoIndex - a.chronoIndex);
    } else if (cashBookSort === 'SOURCE_ASC') {
      sorted.sort(
        (a, b) =>
          a.source.sourceLabel.localeCompare(b.source.sourceLabel) ||
          (a.source.sourceReference || '').localeCompare(b.source.sourceReference || '') ||
          a.chronoIndex - b.chronoIndex
      );
    } else if (cashBookSort === 'AMOUNT_DESC') {
      sorted.sort(
        (a, b) =>
          Math.max(b.row.debit, b.row.credit) - Math.max(a.row.debit, a.row.credit) ||
          b.chronoIndex - a.chronoIndex
      );
    } else {
      sorted.sort((a, b) => a.chronoIndex - b.chronoIndex);
    }
    return sorted;
  }, [enrichedCashBookRows, cashBookSearch, cashBookSourceFilter, cashBookSort]);

  const cashBookTotalPages = Math.max(1, Math.ceil(filteredSortedCashBookRows.length / cashBookPageSize));
  const safeCashBookPage = Math.min(cashBookPage, cashBookTotalPages);
  const paginatedCashBookRows = useMemo(() => {
    const start = (safeCashBookPage - 1) * cashBookPageSize;
    return filteredSortedCashBookRows.slice(start, start + cashBookPageSize);
  }, [filteredSortedCashBookRows, safeCashBookPage, cashBookPageSize]);

  useEffect(() => {
    setCashBookPage(1);
  }, [selectedBankId, cashBookSearch, cashBookSourceFilter, cashBookSort, cashBookPageSize]);

  const reconBank = useMemo(
    () => workspace.bankAccounts.find(b => b.id === reconBankId) || workspace.bankAccounts[0] || null,
    [workspace.bankAccounts, reconBankId]
  );

  const reconLedger = useMemo(() => {
    if (!reconBank) return null;
    return buildBankRegisterLedger(
      reconBank.id,
      workspace.bankAccounts,
      workspace.journals,
      workspace.bankTransfers,
      bankRegisterSourceMaps,
      undefined,
      statementDate
    );
  }, [reconBank, workspace.bankAccounts, workspace.journals, workspace.bankTransfers, bankRegisterSourceMaps, statementDate]);

  const clearedLedgerBalance = useMemo(() => {
    if (!reconBank || !reconLedger) return 0;
    let bal = Number(reconBank.openingBalance || 0);
    for (const r of reconLedger.rows) {
      if (clearedIds.includes(r.lineId)) {
        bal = round2(bal + r.debit - r.credit);
      }
    }
    return bal;
  }, [reconBank, reconLedger, clearedIds]);

  const reconDifference = round2(Number(statementBalance || 0) - clearedLedgerBalance);

  const openNewBankModal = () => {
    setAccError(null);
    setAccForm({
      id: '',
      accountName: '',
      accountType: 'BANK',
      bankName: '',
      accountNumber: '',
      ifscCode: '',
      branch: '',
      coaAccountId: 'acc-1020',
      openingBalance: 0,
      openingNature: 'DR',
      isPrimary: false,
      isActive: true
    });
    setIsAccountModalOpen(true);
  };

  const openEditBankModal = (b: BankAccount) => {
    setAccError(null);
    const meta = resolveRegisterMeta(b.accountType, registerTypeOptions);
    const rawOpening = Number(b.openingBalance || 0);
    const isOd = meta.baseBehavior === 'OVERDRAFT';
    const openingNature: 'DR' | 'CR' = isOd ? (rawOpening <= 0 ? 'CR' : 'DR') : 'DR';
    const displayOpening = isOd ? Math.abs(rawOpening) : rawOpening;
    const safeCoaId =
      isOd && (b.coaAccountId === 'acc-1010' || b.coaAccountId === 'acc-1020')
        ? '__CREATE_NEW__'
        : b.coaAccountId || (isOd ? '__CREATE_NEW__' : meta.baseBehavior === 'CASH' ? 'acc-1010' : 'acc-1020');

    setAccForm({
      id: b.id,
      accountName: b.accountName,
      accountType: b.accountType,
      bankName: b.bankName || '',
      accountNumber: b.accountNumber || '',
      ifscCode: b.ifscCode || '',
      branch: b.branch || '',
      coaAccountId: safeCoaId,
      openingBalance: displayOpening,
      openingNature,
      isPrimary: b.isPrimary,
      isActive: b.isActive !== false
    });
    setIsAccountModalOpen(true);
  };

  const handleSaveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAcc) return;
    setAccError(null);

    const regMeta = resolveRegisterMeta(accForm.accountType, registerTypeOptions);
    const isOd = regMeta.baseBehavior === 'OVERDRAFT';
    const trimmedName = accForm.accountName.trim();

    if (!isOd && isOverdraftName(trimmedName)) {
      const msg =
        'Overdraft / OD accounts must use Register Type "Overdraft / OD Account" so they classify under Liabilities → Loans & Borrowings (Credit), not Assets.';
      setAccError(msg);
      showToast(msg, 'error');
      return;
    }

    const createNewCoa = accForm.coaAccountId === '__CREATE_NEW__';
    if (!createNewCoa && accForm.coaAccountId) {
      const chosenCoa = workspace.accounts.find(a => a.id === accForm.coaAccountId);
      const chosenGroup = chosenCoa
        ? resolveAccountTypeClassification(chosenCoa.accountType, workspace.masterOptions).baseGroup
        : regMeta.accountGroup;

      if (isOd && (accForm.coaAccountId === 'acc-1010' || accForm.coaAccountId === 'acc-1020' || chosenGroup !== 'LIABILITY')) {
        const msg =
          'Overdraft / OD accounts cannot be saved under Assets. Link a Liabilities → Loans & Borrowings ledger or create a dedicated OD ledger.';
        setAccError(msg);
        showToast(msg, 'error');
        return;
      }
      if (!isOd && chosenGroup === 'LIABILITY') {
        const msg =
          'Standard Cash and Bank Asset registers cannot be linked to a Liability ledger. Select Overdraft / OD Account for borrowing facilities.';
        setAccError(msg);
        showToast(msg, 'error');
        return;
      }
    }

    const rawAmt = Number(accForm.openingBalance || 0);
    const signedOpening = isOd
      ? accForm.openingNature === 'CR'
        ? round2(-Math.abs(rawAmt))
        : round2(Math.abs(rawAmt))
      : round2(rawAmt);

    const fallbackCoaId = isOd
      ? 'acc-2050'
      : regMeta.baseBehavior === 'CASH'
      ? 'acc-1010'
      : 'acc-1020';

    setSavingAcc(true);
    try {
      await apiClient.saveBankAccount({
        id: accForm.id || undefined,
        accountName: trimmedName,
        accountType: accForm.accountType,
        bankName: accForm.bankName.trim(),
        accountNumber: accForm.accountNumber.trim(),
        ifscCode: accForm.ifscCode.trim().toUpperCase(),
        branch: accForm.branch.trim(),
        coaAccountId: createNewCoa ? fallbackCoaId : accForm.coaAccountId || fallbackCoaId,
        createCoaLedger: createNewCoa,
        openingBalance: signedOpening,
        isPrimary: accForm.isPrimary,
        isActive: accForm.isActive
      });
      setIsAccountModalOpen(false);
      await onRefresh();
      showToast('Cash/Bank/OD register saved.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to save bank account';
      setAccError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleDeleteBankAccount = async (id: string) => {
    if (busyBankId) return;
    setBusyBankId(id);
    try {
      await apiClient.deleteBankAccount(id);
      setConfirmDeleteBankId(null);
      await onRefresh();
      showToast('Bank/Cash register deleted.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete register', 'error');
    } finally {
      setBusyBankId(null);
    }
  };

  const handleRecordTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTransfer) return;
    setTransferError(null);
    if (transferForm.fromAccountId === transferForm.toAccountId) {
      const msg = 'Source and destination accounts must be different.';
      setTransferError(msg);
      showToast(msg, 'error');
      return;
    }
    setSavingTransfer(true);
    try {
      await apiClient.recordBankTransfer({
        transferDate: transferForm.transferDate,
        fromAccountId: transferForm.fromAccountId,
        toAccountId: transferForm.toAccountId,
        amount: round2(Number(transferForm.amount)),
        mode: transferForm.mode,
        referenceNo: transferForm.referenceNo,
        notes: transferForm.notes
      });
      setIsTransferModalOpen(false);
      await onRefresh();
      showToast('Contra fund transfer posted.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Transfer failed';
      setTransferError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingTransfer(false);
    }
  };

  const handleDeleteTransfer = async (id: string) => {
    if (busyTransferId) return;
    setBusyTransferId(id);
    try {
      await apiClient.deleteBankTransfer(id);
      setConfirmDeleteTransferId(null);
      await onRefresh();
      showToast('Contra transfer reversed and balances restored.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to reverse transfer', 'error');
    } finally {
      setBusyTransferId(null);
    }
  };

  const handleSaveReconciliation = async (status: 'DRAFT' | 'RECONCILED') => {
    if (!reconBank || savingRecon) return;
    setSavingRecon(true);
    try {
      await apiClient.saveBankReconciliation({
        id: activeReconId || undefined,
        bankAccountId: reconBank.id,
        statementDate,
        statementBalance: round2(Number(statementBalance)),
        clearedTxnIds: clearedIds,
        status,
        notes: reconNotes
      });
      if (status === 'RECONCILED') setActiveReconId(null);
      await onRefresh();
      showToast(`Bank reconciliation ${status === 'RECONCILED' ? 'completed' : 'saved as draft'}.`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to save reconciliation', 'error');
    } finally {
      setSavingRecon(false);
    }
  };

  const handleDeleteReconciliation = async (id: string) => {
    if (busyReconId) return;
    setBusyReconId(id);
    try {
      await apiClient.deleteBankReconciliation(id);
      if (activeReconId === id) setActiveReconId(null);
      setConfirmDeleteReconId(null);
      await onRefresh();
      showToast('Reconciliation draft deleted.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete reconciliation draft', 'error');
    } finally {
      setBusyReconId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Cash in Hand / Petty Cash</span>
            <Wallet className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{formatINR(totalCash)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {workspace.bankAccounts.filter(b => resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'CASH').length} cash drawer(s) · Asset
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Bank Asset Balances</span>
            <Landmark className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{formatINR(totalBank)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {workspace.bankAccounts.filter(b => resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'BANK').length} bank account(s) · Asset
          </div>
        </div>
        <div className="bg-white border border-rose-200/80 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
            <span>Overdraft / OD Liability</span>
            <AlertCircle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-700 mt-1">{formatINR(totalOdLiability)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {workspace.bankAccounts.filter(b => resolveRegisterMeta(b.accountType, registerTypeOptions).baseBehavior === 'OVERDRAFT').length} OD facility · Loans &amp; Borrowings (Cr)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Net Treasury Position</div>
          <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${round2(totalCash + totalBank + totalOdSigned) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {formatINR(round2(totalCash + totalBank + totalOdSigned))}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {workspace.bankTransfers.length} contra transfers · {workspace.bankReconciliations.length} reconciliations
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ACCOUNTS', label: 'Bank & Cash Accounts' },
              { id: 'CASH_BOOK', label: 'Cash & Bank Book' },
              { id: 'TRANSFERS', label: `Contra Transfers (${workspace.bankTransfers.length})` },
              { id: 'RECONCILIATION', label: 'Bank Reconciliation' }
            ] as const
          ).map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                subTab === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                setTransferError(null);
                setTransferForm(f => ({
                  ...f,
                  fromAccountId: workspace.bankAccounts[0]?.id || '',
                  toAccountId: workspace.bankAccounts[1]?.id || workspace.bankAccounts[0]?.id || ''
                }));
                setIsTransferModalOpen(true);
              }}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" /> Fund Transfer (Contra)
            </button>
            <button
              type="button"
              onClick={openNewBankModal}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Bank / Cash
            </button>
          </div>
        )}
      </div>

      {/* 1. ACCOUNTS GRID */}
      {subTab === 'ACCOUNTS' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {workspace.bankAccounts.map(b => {
            const regMeta = resolveRegisterMeta(b.accountType, registerTypeOptions);
            const isOd = regMeta.baseBehavior === 'OVERDRAFT';
            const linkedCoa = workspace.accounts.find(a => a.id === b.coaAccountId);
            return (
              <div
                key={b.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 ${
                  isOd ? 'border-rose-200' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-500">
                        <span>{regMeta.label}</span>
                        {isOd ? (
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                            LIABILITY · Loans &amp; Borrowings
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                            ASSET
                          </span>
                        )}
                        {b.isPrimary && <span>· PRIMARY</span>}
                        {!b.isActive && <span>· INACTIVE</span>}
                      </div>
                      <h4 className="text-sm font-bold text-slate-900 mt-1">{b.accountName}</h4>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditBankModal(b)}
                          className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Edit
                        </button>
                        {!b.isPrimary && (
                          confirmDeleteBankId === b.id ? (
                            <button
                              type="button"
                              disabled={busyBankId === b.id}
                              onClick={() => handleDeleteBankAccount(b.id)}
                              className="text-xs font-bold text-rose-700 cursor-pointer"
                            >
                              {busyBankId === b.id ? '...' : 'Confirm Del'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBankId(b.id)}
                              title="Delete Account"
                              className="text-rose-600 hover:text-rose-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                  {(regMeta.baseBehavior === 'BANK' || regMeta.baseBehavior === 'OVERDRAFT') && (
                    <div className="text-xs text-slate-500 mt-2 space-y-0.5 font-mono">
                      <div>{b.bankName || (isOd ? 'Overdraft Bank Facility' : 'Bank Account')} {b.branch ? `· ${b.branch}` : ''}</div>
                      <div>A/C: {b.accountNumber || '—'} · IFSC: {b.ifscCode || '—'}</div>
                    </div>
                  )}
                  {linkedCoa && (
                    <div className="text-[11px] text-slate-500 mt-1.5">
                      COA Ledger: <span className="font-mono font-semibold text-slate-700">{linkedCoa.code}</span> · {linkedCoa.name} ({linkedCoa.subType})
                    </div>
                  )}
                </div>
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <span className="text-[11px] text-slate-500 block">
                      {isOd
                        ? b.currentBalance <= 0
                          ? 'Overdraft Utilized (Credit Liability)'
                          : 'Surplus Balance (Debit)'
                        : 'Current Book Balance'}
                    </span>
                    <span className={`text-lg font-bold font-mono tabular-nums ${isOd && b.currentBalance < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                      {isOd
                        ? `${formatINR(Math.abs(b.currentBalance))} ${b.currentBalance <= 0 ? 'Cr' : 'Dr'}`
                        : formatINR(b.currentBalance)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBankId(b.id);
                      setSubTab('CASH_BOOK');
                    }}
                    className="text-xs font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                  >
                    View Book →
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. CASH & BANK BOOK */}
      {subTab === 'CASH_BOOK' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">Cash &amp; Bank Ledger Register</h3>
              <p className="text-xs text-slate-500">Chronological inflows and outflows with verified payment source &amp; running balance</p>
            </div>
            <select
              value={selectedBankId}
              onChange={e => setSelectedBankId(e.target.value)}
              aria-label="Filter Cash & Bank Ledger Register by bank account"
              className="w-full sm:w-auto max-w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
            >
              <option value="ALL">
                All Banks, Cash &amp; OD Accounts — {formatINR(round2(totalCash + totalBank + totalOdSigned))}
              </option>
              {workspace.bankAccounts.map(b => {
                const regMeta = resolveRegisterMeta(b.accountType, registerTypeOptions);
                const balLabel =
                  regMeta.baseBehavior === 'OVERDRAFT'
                    ? `${formatINR(Math.abs(b.currentBalance))} ${b.currentBalance <= 0 ? 'Cr' : 'Dr'}`
                    : formatINR(b.currentBalance);
                return (
                  <option key={b.id} value={b.id}>
                    {b.accountName} ({regMeta.label}) — {balLabel}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Register Totals & Balances Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block">
                {isAllBanksSelected ? 'Combined Opening' : `${selectedBank?.accountName || 'Account'} Opening`}
              </span>
              <span className="font-mono font-bold text-slate-900">
                {formatINR(cashBookLedger?.openingBalance || 0)} {cashBookLedger?.openingOrientation || 'Dr'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Total Receipts (Dr)</span>
              <span className="font-mono font-bold text-emerald-700">
                {formatINR(cashBookLedger?.totalDebit || 0)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Total Payments (Cr)</span>
              <span className="font-mono font-bold text-rose-700">
                {formatINR(cashBookLedger?.totalCredit || 0)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Closing Balance</span>
              <span className="font-mono font-bold text-slate-900">
                {formatINR(cashBookLedger?.closingBalance || 0)} {cashBookLedger?.closingOrientation || 'Dr'}
              </span>
            </div>
          </div>

          {/* Search, Source Filter, Sort & Page Size Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
            <div className="relative lg:col-span-5">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={cashBookSearch}
                onChange={e => setCashBookSearch(e.target.value)}
                placeholder="Search voucher, source ref #, party, particulars..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
            <div className="lg:col-span-3">
              <select
                value={cashBookSourceFilter}
                onChange={e => setCashBookSourceFilter(e.target.value)}
                aria-label="Filter by Payment Source"
                className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                <option value="ALL">All Payment Sources</option>
                {availableSourceFilters.map(opt => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-2">
              <select
                value={cashBookSort}
                onChange={e => setCashBookSort(e.target.value as any)}
                aria-label="Sort register entries"
                className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                <option value="DATE_ASC">Sort: Oldest First</option>
                <option value="DATE_DESC">Sort: Newest First</option>
                <option value="SOURCE_ASC">Sort: Payment Source</option>
                <option value="AMOUNT_DESC">Sort: Highest Amount</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <select
                value={cashBookPageSize}
                onChange={e => setCashBookPageSize(Number(e.target.value) || 25)}
                aria-label="Rows per page"
                className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>
          </div>

          <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {!cashBookLedger || paginatedCashBookRows.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                {cashBookLedger && cashBookLedger.rows.length > 0
                  ? 'No entries match your search or payment source filter.'
                  : 'No cash/bank entries posted to this register yet.'}
              </div>
            ) : (
              paginatedCashBookRows.map(({ row: r, source }) => (
                <div key={r.lineId} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-900">{r.entryNumber}</span>
                      <span className="ml-2 font-mono text-[11px] text-slate-500">{formatDateIN(r.entryDate)}</span>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-slate-900 shrink-0">
                      {formatINR(r.runningBalance)} {r.balanceOrientation}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {source.isClickable ? (
                      <button
                        type="button"
                        onClick={() => setInspectedSource({ row: r, source })}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold hover:opacity-85 cursor-pointer ${source.badgeClass}`}
                        title="View source transaction details"
                      >
                        <span>{source.sourceLabel}</span>
                        {source.sourceReference && (
                          <span className="font-mono">· {source.sourceReference}</span>
                        )}
                        <ExternalLink className="w-2.5 h-2.5 ml-0.5 shrink-0" />
                      </button>
                    ) : (
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${source.badgeClass}`}>
                        <span>{source.sourceLabel}</span>
                        {source.sourceReference && (
                          <span className="font-mono">· {source.sourceReference}</span>
                        )}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-700">
                    {r.narration}
                    {isAllBanksSelected && r.bankAccountName && (
                      <span className="block text-[11px] text-slate-500 mt-0.5">{r.bankAccountName}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500">{r.partyName || '—'}</span>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      {r.debit > 0 && <span className="text-emerald-700 font-semibold">+{formatINR(r.debit)} Dr</span>}
                      {r.credit > 0 && <span className="text-rose-700 font-semibold">-{formatINR(r.credit)} Cr</span>}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Voucher #</th>
                  <th className="py-2.5 px-3">Payment Source</th>
                  <th className="py-2.5 px-3">Particulars</th>
                  <th className="py-2.5 px-3">Party</th>
                  <th className="py-2.5 px-3 text-right">Receipt / Dr (₹)</th>
                  <th className="py-2.5 px-3 text-right">Payment / Cr (₹)</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!cashBookLedger || paginatedCashBookRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      {cashBookLedger && cashBookLedger.rows.length > 0
                        ? 'No entries match your search or payment source filter.'
                        : 'No cash/bank entries posted to this register yet.'}
                    </td>
                  </tr>
                ) : (
                  paginatedCashBookRows.map(({ row: r, source }) => (
                    <tr key={r.lineId} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{formatDateIN(r.entryDate)}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">{r.entryNumber}</td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {source.isClickable ? (
                          <button
                            type="button"
                            onClick={() => setInspectedSource({ row: r, source })}
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold hover:opacity-85 transition-opacity cursor-pointer ${source.badgeClass}`}
                            title="View linked transaction details"
                          >
                            <span>{source.sourceLabel}</span>
                            {source.sourceReference && (
                              <span className="font-mono text-[10px] opacity-90">({source.sourceReference})</span>
                            )}
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </button>
                        ) : (
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${source.badgeClass}`}>
                            <span>{source.sourceLabel}</span>
                            {source.sourceReference && (
                              <span className="font-mono text-[10px] opacity-85">({source.sourceReference})</span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-700">
                        {r.narration}
                        {isAllBanksSelected && r.bankAccountName && (
                          <span className="block text-[11px] text-slate-500 mt-0.5">{r.bankAccountName}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-500">{r.partyName || '—'}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {r.debit > 0 ? formatINR(r.debit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                        {r.credit > 0 ? formatINR(r.credit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {formatINR(r.runningBalance)} {r.balanceOrientation}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredSortedCashBookRows.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
              <div>
                Showing{' '}
                <span className="font-semibold text-slate-900">
                  {(safeCashBookPage - 1) * cashBookPageSize + 1}
                </span>
                –
                <span className="font-semibold text-slate-900">
                  {Math.min(safeCashBookPage * cashBookPageSize, filteredSortedCashBookRows.length)}
                </span>{' '}
                of{' '}
                <span className="font-semibold text-slate-900">{filteredSortedCashBookRows.length}</span> entries
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeCashBookPage <= 1}
                  onClick={() => setCashBookPage(p => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <span className="px-2 font-mono text-[11px]">
                  Page {safeCashBookPage} / {cashBookTotalPages}
                </span>
                <button
                  type="button"
                  disabled={safeCashBookPage >= cashBookTotalPages}
                  onClick={() => setCashBookPage(p => Math.min(cashBookTotalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. CONTRA TRANSFERS */}
      {subTab === 'TRANSFERS' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100">
            {workspace.bankTransfers.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                No contra fund transfers recorded yet.
              </div>
            ) : (
              workspace.bankTransfers.map(t => (
                <div key={t.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-slate-900">{t.transferNumber}</div>
                      <div className="font-mono text-[11px] text-slate-500">{formatDateIN(t.transferDate)}</div>
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 text-sm">
                      {formatINR(t.amount)}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-lg p-2">
                    <div>
                      <div className="text-[10px] text-slate-400">From</div>
                      <div className="text-rose-700 font-medium">{t.fromAccountName || t.fromAccountId}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">To</div>
                      <div className="text-emerald-700 font-medium">{t.toAccountName || t.toAccountId}</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-slate-600">{t.mode}{t.referenceNo ? ` · ${t.referenceNo}` : ''}</span>
                    {canManage && (
                      confirmDeleteTransferId === t.id ? (
                        <button
                          type="button"
                          disabled={busyTransferId === t.id}
                          onClick={() => handleDeleteTransfer(t.id)}
                          className="text-rose-700 font-bold cursor-pointer"
                        >
                          {busyTransferId === t.id ? '...' : 'Confirm Rev'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTransferId(t.id)}
                          title="Reverse / Delete Transfer"
                          className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800 font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Reverse
                        </button>
                      )
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Transfer #</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">From Account</th>
                  <th className="py-2.5 px-4">To Account</th>
                  <th className="py-2.5 px-4">Mode / Ref</th>
                  <th className="py-2.5 px-4 text-right">Amount (₹)</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workspace.bankTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No contra fund transfers recorded yet.
                    </td>
                  </tr>
                ) : (
                  workspace.bankTransfers.map(t => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-900">{t.transferNumber}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">{formatDateIN(t.transferDate)}</td>
                      <td className="py-2.5 px-4 text-rose-700 font-medium">{t.fromAccountName || t.fromAccountId}</td>
                      <td className="py-2.5 px-4 text-emerald-700 font-medium">{t.toAccountName || t.toAccountId}</td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {t.mode}
                        {t.referenceNo ? ` · ${t.referenceNo}` : ''}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {formatINR(t.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {canManage && (
                          confirmDeleteTransferId === t.id ? (
                            <button
                              type="button"
                              disabled={busyTransferId === t.id}
                              onClick={() => handleDeleteTransfer(t.id)}
                              className="text-rose-700 font-bold cursor-pointer"
                            >
                              {busyTransferId === t.id ? '...' : 'Confirm Rev'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTransferId(t.id)}
                              title="Reverse / Delete Transfer"
                              className="text-rose-600 hover:text-rose-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. BANK RECONCILIATION */}
      {subTab === 'RECONCILIATION' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Bank Account</label>
                <select
                  value={reconBankId}
                  onChange={e => {
                    setReconBankId(e.target.value);
                    setActiveReconId(null);
                    setClearedIds([]);
                  }}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                >
                  {workspace.bankAccounts.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.accountName} ({formatINR(b.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Statement Cut-off Date</label>
                <input
                  type="date"
                  value={statementDate}
                  onChange={e => setStatementDate(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Closing Bank Statement Balance (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={statementBalance}
                  onChange={e => setStatementBalance(Number(e.target.value))}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Reconciliation Notes</label>
                <input
                  type="text"
                  value={reconNotes}
                  onChange={e => setReconNotes(e.target.value)}
                  placeholder="Optional remark"
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-3 border-y border-slate-200 text-xs">
              <div>
                <span className="text-slate-500">Cleared Book Balance</span>
                <div className="font-mono font-bold text-slate-900 mt-0.5">
                  {formatINR(Math.abs(clearedLedgerBalance))} {clearedLedgerBalance >= 0 ? 'Dr' : 'Cr'}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Bank Statement Balance</span>
                <div className="font-mono font-bold text-slate-900 mt-0.5">
                  {formatINR(Math.abs(statementBalance))} {statementBalance >= 0 ? 'Dr' : 'Cr'}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Unreconciled Difference</span>
                <div className={`font-mono font-bold mt-0.5 ${Math.abs(reconDifference) < 0.05 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {formatINR(reconDifference)} {Math.abs(reconDifference) < 0.05 ? '· Matched' : ''}
                </div>
              </div>
            </div>

            <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
              {!reconLedger || reconLedger.rows.length === 0 ? (
                <div className="py-6 px-3 text-center text-xs text-slate-500">
                  No ledger transactions in this account up to {formatDateIN(statementDate)}.
                </div>
              ) : (
                reconLedger.rows.map(r => {
                  const checked = clearedIds.includes(r.lineId);
                  return (
                    <label
                      key={r.lineId}
                      className={`flex items-start gap-3 p-3 text-xs cursor-pointer ${checked ? 'bg-amber-50/40' : 'hover:bg-slate-50'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={e =>
                          setClearedIds(prev =>
                            e.target.checked ? [...prev, r.lineId] : prev.filter(id => id !== r.lineId)
                          )
                        }
                        className="mt-0.5 shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-900">{r.entryNumber}</span>
                            <span className="ml-2 font-mono text-[11px] text-slate-500">{formatDateIN(r.entryDate)}</span>
                          </div>
                          <div className="font-mono font-bold tabular-nums shrink-0">
                            {r.debit > 0 ? (
                              <span className="text-emerald-700">+{formatINR(r.debit)}</span>
                            ) : r.credit > 0 ? (
                              <span className="text-rose-700">-{formatINR(r.credit)}</span>
                            ) : (
                              '—'
                            )}
                          </div>
                        </div>
                        <div className="text-slate-700 break-words">{r.narration}</div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[660px] text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                  <tr>
                    <th className="py-2 px-3 w-10">Clear</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Voucher #</th>
                    <th className="py-2 px-3">Narration</th>
                    <th className="py-2 px-3 text-right">Deposit (₹)</th>
                    <th className="py-2 px-3 text-right">Withdrawal (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!reconLedger || reconLedger.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No ledger transactions in this account up to {formatDateIN(statementDate)}.
                      </td>
                    </tr>
                  ) : (
                    reconLedger.rows.map(r => {
                      const checked = clearedIds.includes(r.lineId);
                      return (
                        <tr key={r.lineId} className="hover:bg-slate-50">
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e =>
                                setClearedIds(prev =>
                                  e.target.checked ? [...prev, r.lineId] : prev.filter(id => id !== r.lineId)
                                )
                              }
                            />
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{formatDateIN(r.entryDate)}</td>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">{r.entryNumber}</td>
                          <td className="py-2 px-3 text-slate-700">{r.narration}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                            {r.debit > 0 ? formatINR(r.debit) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                            {r.credit > 0 ? formatINR(r.credit) : '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {canManage && (
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingRecon}
                  onClick={() => handleSaveReconciliation('DRAFT')}
                  className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={savingRecon}
                  onClick={() => handleSaveReconciliation('RECONCILED')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Mark Reconciled
                </button>
              </div>
            )}
          </div>

          {workspace.bankReconciliations.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                Reconciliation History
              </div>
              <div className="md:hidden divide-y divide-slate-100">
                {workspace.bankReconciliations.map(rec => (
                  <div key={rec.id} className="p-4 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">{rec.bankAccountName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{formatDateIN(rec.statementDate)}</div>
                      </div>
                      <span className={`font-semibold ${rec.status === 'RECONCILED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {rec.status}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                      <div><span className="block text-slate-400">Book</span>{formatINR(rec.bookBalance)}</div>
                      <div><span className="block text-slate-400">Statement</span>{formatINR(rec.statementBalance)}</div>
                      <div><span className="block text-slate-400">Diff</span>{formatINR(rec.difference)}</div>
                    </div>
                    {canManage && rec.status !== 'RECONCILED' && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveReconId(rec.id);
                            setReconBankId(rec.bankAccountId);
                            setStatementDate(rec.statementDate);
                            setStatementBalance(rec.statementBalance);
                            setClearedIds(rec.clearedTxnIds || []);
                            setReconNotes(rec.notes || '');
                            showToast('Loaded reconciliation draft into workspace.', 'info');
                          }}
                          className="text-amber-700 hover:text-amber-800 font-semibold cursor-pointer"
                        >
                          Resume
                        </button>
                        {confirmDeleteReconId === rec.id ? (
                          <button
                            type="button"
                            disabled={busyReconId === rec.id}
                            onClick={() => handleDeleteReconciliation(rec.id)}
                            className="text-rose-700 font-bold cursor-pointer"
                          >
                            {busyReconId === rec.id ? '...' : 'Confirm Del'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReconId(rec.id)}
                            className="text-rose-600 hover:text-rose-800 font-semibold cursor-pointer"
                          >
                            Delete Draft
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                    <tr>
                      <th className="py-2 px-4">Statement Date</th>
                      <th className="py-2 px-4">Account</th>
                      <th className="py-2 px-4 text-right">Book Balance</th>
                      <th className="py-2 px-4 text-right">Statement Balance</th>
                      <th className="py-2 px-4 text-right">Difference</th>
                      <th className="py-2 px-4">Status</th>
                      <th className="py-2 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workspace.bankReconciliations.map(rec => (
                      <tr key={rec.id}>
                        <td className="py-2 px-4 font-mono whitespace-nowrap">{formatDateIN(rec.statementDate)}</td>
                        <td className="py-2 px-4 font-semibold text-slate-800">{rec.bankAccountName}</td>
                        <td className="py-2 px-4 text-right font-mono whitespace-nowrap">{formatINR(rec.bookBalance)}</td>
                        <td className="py-2 px-4 text-right font-mono whitespace-nowrap">{formatINR(rec.statementBalance)}</td>
                        <td className="py-2 px-4 text-right font-mono whitespace-nowrap">{formatINR(rec.difference)}</td>
                        <td className={`py-2 px-4 font-semibold ${rec.status === 'RECONCILED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {rec.status}
                        </td>
                        <td className="py-2 px-4 text-right whitespace-nowrap space-x-2">
                          {canManage && rec.status !== 'RECONCILED' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveReconId(rec.id);
                                  setReconBankId(rec.bankAccountId);
                                  setStatementDate(rec.statementDate);
                                  setStatementBalance(rec.statementBalance);
                                  setClearedIds(rec.clearedTxnIds || []);
                                  setReconNotes(rec.notes || '');
                                  showToast('Loaded reconciliation draft into workspace.', 'info');
                                }}
                                className="text-amber-700 hover:text-amber-800 font-semibold cursor-pointer"
                              >
                                Resume
                              </button>
                              {confirmDeleteReconId === rec.id ? (
                                <button
                                  type="button"
                                  disabled={busyReconId === rec.id}
                                  onClick={() => handleDeleteReconciliation(rec.id)}
                                  className="text-rose-700 font-bold cursor-pointer"
                                >
                                  {busyReconId === rec.id ? '...' : 'Confirm Del'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteReconId(rec.id)}
                                  title="Delete Draft"
                                  className="text-rose-600 hover:text-rose-800 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5 inline" />
                                </button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT BANK MODAL */}
      {isAccountModalOpen && (() => {
        const currentRegMeta = resolveRegisterMeta(accForm.accountType, registerTypeOptions);
        const isOdType = currentRegMeta.baseBehavior === 'OVERDRAFT';
        const showBankFields = currentRegMeta.baseBehavior === 'BANK' || isOdType;
        const compatibleCoaAccounts = workspace.accounts
          .filter(a => {
            const grp = resolveAccountTypeClassification(a.accountType, workspace.masterOptions).baseGroup;
            if (isOdType) {
              return grp === 'LIABILITY' && a.id !== 'acc-1010' && a.id !== 'acc-1020';
            }
            return grp === 'ASSET';
          })
          .sort((a, b) => a.code.localeCompare(b.code));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
            <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl">
              <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
                <h3 className="text-sm font-bold text-slate-900">
                  {accForm.id ? 'Edit Register' : 'Add Cash, Bank or Overdraft Register'}
                </h3>
                <button type="button" onClick={() => setIsAccountModalOpen(false)} className="text-slate-400 hover:text-slate-600 p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveBankAccount} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
                {accError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{accError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Register Type *</label>
                    <select
                      value={accForm.accountType}
                      onChange={e => {
                        const val = e.target.value;
                        if (val === '__CREATE_NEW__') {
                          setIsCreateRegisterTypeOpen(true);
                          return;
                        }
                        const meta = resolveRegisterMeta(val, registerTypeOptions);
                        setAccForm(prev => {
                          const nextIsOd = meta.baseBehavior === 'OVERDRAFT';
                          const currentCoa = workspace.accounts.find(a => a.id === prev.coaAccountId);
                          const currentCoaGroup = currentCoa
                            ? resolveAccountTypeClassification(currentCoa.accountType, workspace.masterOptions).baseGroup
                            : null;
                          let nextCoaId = prev.coaAccountId;
                          if (nextIsOd) {
                            if (!prev.coaAccountId || prev.coaAccountId === 'acc-1010' || prev.coaAccountId === 'acc-1020' || currentCoaGroup !== 'LIABILITY') {
                              nextCoaId = '__CREATE_NEW__';
                            }
                          } else {
                            if (!prev.coaAccountId || prev.coaAccountId === '__CREATE_NEW__' || prev.coaAccountId === 'acc-2050' || currentCoaGroup === 'LIABILITY') {
                              nextCoaId = meta.baseBehavior === 'CASH' ? 'acc-1010' : 'acc-1020';
                            } else if (meta.baseBehavior === 'CASH' && prev.coaAccountId === 'acc-1020') {
                              nextCoaId = 'acc-1010';
                            } else if (meta.baseBehavior === 'BANK' && prev.coaAccountId === 'acc-1010') {
                              nextCoaId = 'acc-1020';
                            }
                          }
                          return {
                            ...prev,
                            accountType: val,
                            coaAccountId: nextCoaId,
                            openingNature: nextIsOd ? 'CR' : 'DR'
                          };
                        });
                      }}
                      className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                    >
                      {registerTypeOptions.map(opt => (
                        <option key={opt.code} value={opt.code}>
                          {opt.code === opt.label.toUpperCase() ? opt.label : `${opt.label} (${opt.code})`}
                        </option>
                      ))}
                      <option value="__CREATE_NEW__">+ Add New Register Type</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isOdType ? 'Opening Overdraft Balance (₹)' : 'Opening Balance (₹)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={isOdType ? '0' : undefined}
                      value={accForm.openingBalance}
                      onChange={e => setAccForm({ ...accForm, openingBalance: Number(e.target.value) })}
                      className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                    />
                  </div>
                </div>

                {isOdType ? (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs space-y-2">
                    <div className="font-semibold text-rose-800">
                      Accounting Group: Liabilities → Loans &amp; Borrowings (Normal Balance: Credit)
                    </div>
                    <p className="text-[11px] text-rose-700">
                      Overdraft facilities are automatically classified as Current Liabilities on the Trial Balance and Balance Sheet, never under Asset Bank Accounts.
                    </p>
                    <div>
                      <label className="block text-[11px] font-semibold text-rose-800 mb-1">Opening Balance Nature</label>
                      <select
                        value={accForm.openingNature}
                        onChange={e => setAccForm({ ...accForm, openingNature: e.target.value === 'DR' ? 'DR' : 'CR' })}
                        className="w-full text-xs border border-rose-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-900"
                      >
                        <option value="CR">Cr — Overdraft Utilized / Borrowed Liability (Recommended)</option>
                        <option value="DR">Dr — Positive Surplus in OD Account</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                    Accounting Group: <strong className="text-slate-800">Assets → {currentRegMeta.coaSubType}</strong> (Normal Balance: Debit)
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Account Display Name *</label>
                  <input
                    type="text"
                    required
                    value={accForm.accountName}
                    onChange={e => {
                      const val = e.target.value;
                      setAccForm(prev => {
                        if (!isOdType && !prev.id && isOverdraftName(val)) {
                          const odOpt = registerTypeOptions.find(
                            o => resolveRegisterTypeBehavior(o.code, registerTypeOptions) === 'OVERDRAFT'
                          );
                          return {
                            ...prev,
                            accountName: val,
                            accountType: odOpt?.code || 'OVERDRAFT',
                            coaAccountId: '__CREATE_NEW__',
                            openingNature: 'CR'
                          };
                        }
                        return { ...prev, accountName: val };
                      });
                    }}
                    placeholder={isOdType ? 'e.g. HDFC Overdraft A/C / SBI OD Facility' : 'e.g. HDFC Current Account / Site Petty Cash'}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Linked Chart of Accounts Ledger *
                  </label>
                  <select
                    value={accForm.coaAccountId}
                    onChange={e => setAccForm({ ...accForm, coaAccountId: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    <option value="__CREATE_NEW__">
                      {isOdType
                        ? '+ Create Dedicated Liability Ledger (Liabilities → Loans & Borrowings)'
                        : `+ Create Dedicated Asset Ledger (${currentRegMeta.coaSubType})`}
                    </option>
                    {compatibleCoaAccounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name} ({a.accountType} · {a.subType})
                      </option>
                    ))}
                  </select>
                </div>

                {showBankFields && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Bank Name</label>
                        <input
                          type="text"
                          value={accForm.bankName}
                          onChange={e => setAccForm({ ...accForm, bankName: e.target.value })}
                          className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Branch</label>
                        <input
                          type="text"
                          value={accForm.branch}
                          onChange={e => setAccForm({ ...accForm, branch: e.target.value })}
                          className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Account Number</label>
                        <input
                          type="text"
                          value={accForm.accountNumber}
                          onChange={e => setAccForm({ ...accForm, accountNumber: e.target.value })}
                          className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">IFSC Code</label>
                        <input
                          type="text"
                          value={accForm.ifscCode}
                          onChange={e => setAccForm({ ...accForm, ifscCode: e.target.value })}
                          className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono uppercase"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={accForm.isPrimary}
                      onChange={e => setAccForm({ ...accForm, isPrimary: e.target.checked })}
                    />
                    Set as Primary Account
                  </label>
                  {accForm.id && (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={accForm.isActive}
                        onChange={e => setAccForm({ ...accForm, isActive: e.target.checked })}
                      />
                      Active Register
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsAccountModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingAcc}
                    className="px-4 py-2 text-xs font-semibold text-white bg-amber-500 hover:bg-amber-600 rounded-lg cursor-pointer"
                  >
                    {savingAcc ? 'Saving...' : 'Save Register'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      <CreateMasterOptionModal
        isOpen={isCreateRegisterTypeOpen}
        optionGroup="REGISTER_TYPE"
        onClose={() => setIsCreateRegisterTypeOpen(false)}
        onCreated={created => {
          setCreatedRegisterTypes(prev => [...prev.filter(x => x.code !== created.code), created]);
          const behav = resolveRegisterTypeBehavior(created.code, [...registerTypeOptions, created]);
          setAccForm(prev => ({
            ...prev,
            accountType: created.code,
            coaAccountId:
              behav === 'OVERDRAFT'
                ? '__CREATE_NEW__'
                : behav === 'CASH'
                ? 'acc-1010'
                : 'acc-1020',
            openingNature: behav === 'OVERDRAFT' ? 'CR' : 'DR'
          }));
          showToast(`Register Type "${created.label}" created and selected.`, 'success');
          void onRefresh();
        }}
      />

      {/* CONTRA TRANSFER MODAL */}
      {isTransferModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <h3 className="text-sm font-bold text-slate-900">Contra Fund Transfer</h3>
              <button type="button" onClick={() => setIsTransferModalOpen(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordTransfer} className="p-4 sm:p-5 space-y-3 overflow-y-auto">
              {transferError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{transferError}</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">From Account *</label>
                <select
                  required
                  value={transferForm.fromAccountId}
                  onChange={e => setTransferForm({ ...transferForm, fromAccountId: e.target.value })}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                >
                  {workspace.bankAccounts.filter(b => b.isActive).map(b => (
                    <option key={b.id} value={b.id}>
                      {b.accountName} ({formatINR(b.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">To Account *</label>
                <select
                  required
                  value={transferForm.toAccountId}
                  onChange={e => setTransferForm({ ...transferForm, toAccountId: e.target.value })}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                >
                  {workspace.bankAccounts.filter(b => b.isActive).map(b => (
                    <option key={b.id} value={b.id}>
                      {b.accountName} ({formatINR(b.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={transferForm.amount}
                    onChange={e => setTransferForm({ ...transferForm, amount: Number(e.target.value) })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Transfer Date *</label>
                  <input
                    type="date"
                    required
                    value={transferForm.transferDate}
                    onChange={e => setTransferForm({ ...transferForm, transferDate: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mode</label>
                  <input
                    type="text"
                    value={transferForm.mode}
                    onChange={e => setTransferForm({ ...transferForm, mode: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Reference #</label>
                  <input
                    type="text"
                    value={transferForm.referenceNo}
                    onChange={e => setTransferForm({ ...transferForm, referenceNo: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsTransferModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTransfer}
                  className="px-4 py-2 text-xs font-semibold text-white bg-amber-500 hover:bg-amber-600 rounded-lg cursor-pointer"
                >
                  {savingTransfer ? 'Transferring...' : 'Post Contra Transfer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PAYMENT SOURCE DETAIL MODAL */}
      {inspectedSource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50"
          onClick={e => {
            if (e.target === e.currentTarget) setInspectedSource(null);
          }}
        >
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${inspectedSource.source.badgeClass}`}>
                    {inspectedSource.source.sourceLabel}
                  </span>
                  {inspectedSource.source.sourceReference && (
                    <span className="font-mono text-xs font-bold text-slate-900">
                      {inspectedSource.source.sourceReference}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Voucher {inspectedSource.row.entryNumber} · {formatDateIN(inspectedSource.row.entryDate)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedSource(null)}
                aria-label="Close source details"
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-200/60 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <span className="block text-[10px] uppercase text-slate-400 font-semibold">Transaction Flow</span>
                  <span className={`font-mono font-bold ${inspectedSource.row.debit > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {inspectedSource.row.debit > 0
                      ? `+${formatINR(inspectedSource.row.debit)} (Receipt / Dr)`
                      : `-${formatINR(inspectedSource.row.credit)} (Payment / Cr)`}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase text-slate-400 font-semibold">Party / Counterparty</span>
                  <span className="font-semibold text-slate-800">{inspectedSource.row.partyName || '—'}</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase text-slate-400 font-semibold">Posting Date</span>
                  <span className="font-mono text-slate-800">{formatDateIN(inspectedSource.row.entryDate)}</span>
                </div>
              </div>

              {inspectedSource.source.sourceRecord && (
                <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Source Transaction Summary
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {inspectedSource.source.categoryKey === 'CUSTOMER_RECEIPT' && (
                      <>
                        <div><span className="text-slate-500">Receipt #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.receiptNumber || inspectedSource.source.sourceRecord.id}</span></div>
                        <div><span className="text-slate-500">Customer:</span> <span className="font-semibold">{inspectedSource.source.sourceRecord.customerName || '—'}</span></div>
                        <div><span className="text-slate-500">Milestone / Invoice:</span> <span>{inspectedSource.source.sourceRecord.invoiceNumber || inspectedSource.source.sourceRecord.milestone || '—'}</span></div>
                        <div><span className="text-slate-500">Mode / Ref:</span> <span>{inspectedSource.source.sourceRecord.paymentMode || '—'} {inspectedSource.source.sourceRecord.transactionReference ? `(${inspectedSource.source.sourceRecord.transactionReference})` : ''}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'VENDOR_PAYMENT' && (
                      <>
                        <div><span className="text-slate-500">Payment #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.paymentNumber}</span></div>
                        <div><span className="text-slate-500">Vendor:</span> <span className="font-semibold">{inspectedSource.source.sourceRecord.vendorName}</span></div>
                        <div><span className="text-slate-500">Bill #:</span> <span className="font-mono">{inspectedSource.source.sourceRecord.billNumber || inspectedSource.source.sourceRecord.billId}</span></div>
                        <div><span className="text-slate-500">Net Paid / TDS:</span> <span className="font-mono">{formatINR(inspectedSource.source.sourceRecord.netPaid)} / TDS {formatINR(inspectedSource.source.sourceRecord.tdsDeducted)}</span></div>
                      </>
                    )}
                    {(inspectedSource.source.categoryKey === 'EXPENSE_PAYMENT' || inspectedSource.source.categoryKey === 'REIMBURSEMENT') && (
                      <>
                        <div><span className="text-slate-500">Expense #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.expenseNumber}</span></div>
                        <div><span className="text-slate-500">Category:</span> <span className="font-semibold">{inspectedSource.source.sourceRecord.category}</span></div>
                        <div>
                          <span className="text-slate-500">{inspectedSource.source.categoryKey === 'REIMBURSEMENT' ? 'Employee / Payee:' : 'Vendor / Creditor:'}</span>{' '}
                          <span>
                            {[
                              inspectedSource.source.sourceRecord.employeeName,
                              inspectedSource.source.sourceRecord.vendorName,
                              inspectedSource.source.sourceRecord.creditorName
                            ]
                              .filter((v, idx, arr) => v && arr.indexOf(v) === idx)
                              .join(' · ') || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Status / Amount:</span>{' '}
                          <span className="font-mono">
                            {inspectedSource.source.sourceRecord.status} · Gross {formatINR(inspectedSource.source.sourceRecord.amount)}
                            {Number(inspectedSource.source.sourceRecord.tdsAmount || 0) > 0
                              ? ` (TDS ${formatINR(inspectedSource.source.sourceRecord.tdsAmount)}, Net ${formatINR(inspectedSource.source.sourceRecord.netPayable ?? (inspectedSource.source.sourceRecord.amount - (inspectedSource.source.sourceRecord.tdsAmount || 0)))})`
                              : ''}
                          </span>
                        </div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'CONTRA_TRANSFER' && (
                      <>
                        <div><span className="text-slate-500">Transfer #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.transferNumber}</span></div>
                        <div><span className="text-slate-500">Mode / Ref:</span> <span>{inspectedSource.source.sourceRecord.mode}{inspectedSource.source.sourceRecord.referenceNo ? ` · ${inspectedSource.source.sourceRecord.referenceNo}` : ''}</span></div>
                        <div><span className="text-slate-500">From:</span> <span className="text-rose-700 font-medium">{inspectedSource.source.sourceRecord.fromAccountName}</span></div>
                        <div><span className="text-slate-500">To:</span> <span className="text-emerald-700 font-medium">{inspectedSource.source.sourceRecord.toAccountName}</span></div>
                      </>
                    )}
                    {(inspectedSource.source.categoryKey === 'SALES_INVOICE' || inspectedSource.source.categoryKey === 'VENDOR_SALES_INVOICE' || inspectedSource.source.categoryKey === 'VENDOR_SALES_RECEIPT') && (
                      <>
                        <div><span className="text-slate-500">Invoice #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.invoiceNumber}</span></div>
                        <div><span className="text-slate-500">Party:</span> <span className="font-semibold">{inspectedSource.source.sourceRecord.customerName || inspectedSource.source.sourceRecord.vendorName}</span></div>
                        <div><span className="text-slate-500">Total Amount:</span> <span className="font-mono">{formatINR(inspectedSource.source.sourceRecord.totalAmount)}</span></div>
                        <div><span className="text-slate-500">Status:</span> <span>{inspectedSource.source.sourceRecord.status}</span></div>
                      </>
                    )}
                    {(inspectedSource.source.categoryKey === 'SALES_RETURN' || inspectedSource.source.categoryKey === 'PURCHASE_RETURN') && (
                      <>
                        <div><span className="text-slate-500">Return #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.returnNumber}</span></div>
                        <div><span className="text-slate-500">Document #:</span> <span className="font-mono">{inspectedSource.source.sourceRecord.invoiceNumber || inspectedSource.source.sourceRecord.poNumber || '—'}</span></div>
                        <div><span className="text-slate-500">Settlement:</span> <span>{inspectedSource.source.sourceRecord.settlementMode}</span></div>
                        <div><span className="text-slate-500">Refund / Total:</span> <span className="font-mono">{formatINR(inspectedSource.source.sourceRecord.refundAmount || inspectedSource.source.sourceRecord.totalAmount)}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'ASSET' && (
                      <>
                        <div><span className="text-slate-500">Asset Code:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.assetCode}</span></div>
                        <div><span className="text-slate-500">Asset Name:</span> <span className="font-semibold">{inspectedSource.source.sourceRecord.name}</span></div>
                        <div><span className="text-slate-500">Category:</span> <span>{inspectedSource.source.sourceRecord.category}</span></div>
                        <div><span className="text-slate-500">Cost / Book Value:</span> <span className="font-mono">{formatINR(inspectedSource.source.sourceRecord.purchaseCost)} / {formatINR(inspectedSource.source.sourceRecord.bookValue)}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'VENDOR_BILL' && (
                      <>
                        <div><span className="text-slate-500">Bill #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.billNumber}</span></div>
                        <div><span className="text-slate-500">Vendor:</span> <span className="font-semibold">{inspectedSource.source.sourceRecord.vendorName}</span></div>
                        <div><span className="text-slate-500">Total Amount:</span> <span className="font-mono">{formatINR(inspectedSource.source.sourceRecord.totalAmount)}</span></div>
                        <div><span className="text-slate-500">Status:</span> <span>{inspectedSource.source.sourceRecord.status}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'TDS_CHALLAN' && (
                      <>
                        <div><span className="text-slate-500">Challan #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.challanNo || '—'}</span></div>
                        <div><span className="text-slate-500">Section:</span> <span>{inspectedSource.source.sourceRecord.section}</span></div>
                        <div><span className="text-slate-500">Party:</span> <span>{inspectedSource.source.sourceRecord.partyName}</span></div>
                        <div><span className="text-slate-500">TDS Amount:</span> <span className="font-mono">{formatINR(inspectedSource.source.sourceRecord.tdsAmount)}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'REVERSAL' && (
                      <>
                        <div><span className="text-slate-500">Original Voucher:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.entryNumber}</span></div>
                        <div><span className="text-slate-500">Original Date:</span> <span className="font-mono">{formatDateIN(inspectedSource.source.sourceRecord.entryDate)}</span></div>
                        <div className="sm:col-span-2"><span className="text-slate-500">Narration:</span> <span>{inspectedSource.source.sourceRecord.narration}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'PAYROLL' && (
                      <>
                        <div><span className="text-slate-500">Pay Period:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceReference || '—'}</span></div>
                        <div><span className="text-slate-500">Employee:</span> <span>{inspectedSource.row.partyName || '—'}</span></div>
                      </>
                    )}
                    {inspectedSource.source.categoryKey === 'SUSPENSE_TRANSFER' && (
                      <>
                        <div><span className="text-slate-500">Transfer #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.transferNumber}</span></div>
                        <div><span className="text-slate-500">Suspense #:</span> <span className="font-mono font-semibold">{inspectedSource.source.sourceRecord.suspenseNumber || '—'}</span></div>
                        <div><span className="text-slate-500">Verified Party:</span> <span>{inspectedSource.source.sourceRecord.verifiedPartyName}</span></div>
                        <div><span className="text-slate-500">Orig Reference:</span> <span className="font-mono">{inspectedSource.source.sourceRecord.originalReference || '—'}</span></div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {inspectedSource.source.journalEntry && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Double-Entry Journal Posting ({inspectedSource.source.journalEntry.entryNumber})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50/70 border-b border-slate-100 text-[10px] uppercase text-slate-500">
                        <tr>
                          <th className="py-1.5 px-3">Account</th>
                          <th className="py-1.5 px-3 text-right">Debit (₹)</th>
                          <th className="py-1.5 px-3 text-right">Credit (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(inspectedSource.source.journalEntry.lines || []).map(l => (
                          <tr key={l.id}>
                            <td className="py-1.5 px-3">
                              <span className="font-mono text-slate-500 mr-1.5">{l.accountCode}</span>
                              <span className="font-medium text-slate-800">{l.accountName}</span>
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                              {l.debit > 0 ? formatINR(l.debit) : '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-rose-700">
                              {l.credit > 0 ? formatINR(l.credit) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 px-4 sm:px-5 py-3 border-t border-slate-100 bg-slate-50 shrink-0">
              <button
                type="button"
                onClick={() => setInspectedSource(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              >
                Close
              </button>
              {inspectedSource.source.targetNav && (
                <button
                  type="button"
                  onClick={() => {
                    const nav = inspectedSource.source.targetNav!;
                    setInspectedSource(null);
                    if (nav.kind === 'SUBTAB') {
                      setSubTab(nav.target as any);
                    } else if (nav.kind === 'FINANCE_TAB' && onNavigateFinanceTab) {
                      onNavigateFinanceTab(nav.target as FinanceTab);
                    } else if (nav.kind === 'APP_VIEW' && onNavigateAppView) {
                      onNavigateAppView(nav.target as AppView);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <span>{inspectedSource.source.targetNav.label}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
