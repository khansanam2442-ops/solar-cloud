import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  AccountingWorkspace,
  BankAccount,
  Creditor,
  ExpenseClaimAttachment,
  ExpenseRecord,
  SolarProject,
  Employee,
  SystemSettings,
  FinanceMasterOption,
  Vendor
} from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import { generateTallyExpenseXML } from '../../services/tally';
import { formatINR, formatDateIN, round2, resolveAccountTypeClassification } from './accountingUtils';
import { CreateMasterOptionModal } from './CreateMasterOptionModal';
import { SearchableVendorSelect } from '../common/SearchableVendorSelect';
import { SearchableCreditorSelect } from '../common/SearchableCreditorSelect';
import { SearchableBankSelect } from '../common/SearchableBankSelect';
import { QuickCreditorModal } from './QuickCreditorModal';
import {
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Wallet,
  FileCode,
  X,
  Eye,
  Edit2,
  Trash2,
  AlertCircle,
  RotateCcw,
  Paperclip,
  Download,
  Loader2,
  Users
} from 'lucide-react';

const resolveEntryTypeMeta = (
  code: string,
  options?: FinanceMasterOption[]
): { label: string; requiresEmployee: boolean; requireApproval: boolean } => {
  const normalized = String(code || 'DIRECT_EXPENSE').trim().toUpperCase();
  const found = (options || []).find(
    o => o.optionGroup === 'ENTRY_TYPE' && String(o.code || '').toUpperCase() === normalized
  );
  if (found) {
    return {
      label: found.label || normalized.replace(/_/g, ' '),
      requiresEmployee:
        found.metadata?.requiresEmployee !== undefined
          ? Boolean(found.metadata.requiresEmployee)
          : normalized === 'REIMBURSEMENT',
      requireApproval:
        found.metadata?.requireApproval !== undefined
          ? Boolean(found.metadata.requireApproval)
          : normalized === 'REIMBURSEMENT'
    };
  }
  if (normalized === 'REIMBURSEMENT') {
    return { label: 'Employee Reimbursement', requiresEmployee: true, requireApproval: true };
  }
  if (normalized === 'DIRECT_EXPENSE') {
    return { label: 'Direct Expense', requiresEmployee: false, requireApproval: false };
  }
  return { label: normalized.replace(/_/g, ' '), requiresEmployee: false, requireApproval: true };
};

interface ExpensesFinanceTabProps {
  workspace: AccountingWorkspace;
  expenses: ExpenseRecord[];
  projects: SolarProject[];
  vendors?: Vendor[];
  employees: Employee[];
  settings: SystemSettings;
  canEdit: boolean;
  canApprove: boolean;
  onRefresh: () => Promise<void>;
  onOpenXml: (xml: string) => void;
  showToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const ExpensesFinanceTab: React.FC<ExpensesFinanceTabProps> = ({
  workspace,
  expenses,
  projects,
  vendors = [],
  employees,
  settings,
  canEdit,
  canApprove,
  onRefresh,
  onOpenXml,
  showToast
}) => {
  const [subView, setSubView] = useState<'REGISTER' | 'EMPLOYEE_LEDGER'>('REGISTER');
  const [filterType, setFilterType] = useState<'ALL' | 'DIRECT_EXPENSE' | 'REIMBURSEMENT' | 'PENDING_APPROVAL'>('ALL');
  const [employeeFilterId, setEmployeeFilterId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [viewExpense, setViewExpense] = useState<ExpenseRecord | null>(null);
  const [deleteModalExpense, setDeleteModalExpense] = useState<ExpenseRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editingIsPaid, setEditingIsPaid] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bankError, setBankError] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payModalExpense, setPayModalExpense] = useState<ExpenseRecord | null>(null);
  const [payBankId, setPayBankId] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  const [billPreview, setBillPreview] = useState<{
    isOpen: boolean;
    voucherNo: string;
    attachments: ExpenseClaimAttachment[];
    activeIndex: number;
    blobUrl: string | null;
    mimeType: string;
    loading: boolean;
    error: string | null;
  }>({
    isOpen: false,
    voucherNo: '',
    attachments: [],
    activeIndex: 0,
    blobUrl: null,
    mimeType: '',
    loading: false,
    error: null
  });
  const billBlobRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (billBlobRef.current && billBlobRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(billBlobRef.current);
        billBlobRef.current = null;
      }
    };
  }, []);

  const today = new Date().toISOString().slice(0, 10);

  const [form, setForm] = useState({
    id: '',
    expenseDate: today,
    paidDate: today,
    expenseType: 'DIRECT_EXPENSE' as string,
    vendorId: '',
    vendorName: '',
    creditorId: '',
    creditorName: '',
    employeeId: '',
    projectId: '',
    amount: 0,
    tdsPercentage: 0,
    tdsAmount: 0,
    gstAmount: 0,
    itcEligible: false,
    bankAccountId: '',
    markAsPaid: false,
    referenceNo: '',
    expenseAccountId: 'acc-5020',
    notes: ''
  });
  const [tdsManuallyOverridden, setTdsManuallyOverridden] = useState(false);
  const [createdEntryTypes, setCreatedEntryTypes] = useState<FinanceMasterOption[]>([]);
  const [isCreateEntryTypeOpen, setIsCreateEntryTypeOpen] = useState(false);
  const [createdCreditors, setCreatedCreditors] = useState<Creditor[]>([]);
  const [isCreateCreditorOpen, setIsCreateCreditorOpen] = useState(false);
  const [createCreditorPrefill, setCreateCreditorPrefill] = useState('');

  const accountById = useMemo(() => {
    const map = new Map<string, { code: string; name: string }>();
    for (const acc of workspace.accounts || []) {
      if (acc?.id) {
        map.set(acc.id, { code: acc.code || '', name: acc.name || acc.id });
      }
    }
    return map;
  }, [workspace.accounts]);

  const bankById = useMemo(() => {
    const map = new Map<string, BankAccount>();
    for (const b of workspace.bankAccounts || []) {
      if (b?.id) map.set(b.id, b);
    }
    return map;
  }, [workspace.bankAccounts]);

  const hydratedVendors = useMemo(() => {
    if (!form.vendorId || vendors.some(v => v.id === form.vendorId)) return vendors;
    const fallback: Vendor = {
      id: form.vendorId,
      vendorCode: form.vendorId,
      name: form.vendorName || form.vendorId,
      companyName: form.vendorName || form.vendorId,
      contactPerson: '',
      email: '',
      phone: '',
      category: 'Other',
      gstNumber: '',
      address: '',
      city: '',
      state: '',
      paymentTerms: '',
      rating: 5,
      status: 'ACTIVE',
      createdAt: '',
      updatedAt: ''
    };
    return [fallback, ...vendors];
  }, [vendors, form.vendorId, form.vendorName]);

  const hydratedCreditors = useMemo(() => {
    const map = new Map<string, Creditor>();
    for (const c of [...(workspace.creditors || []), ...createdCreditors]) {
      if (c?.id) map.set(c.id, c);
    }
    if (form.creditorId && !map.has(form.creditorId)) {
      map.set(form.creditorId, {
        id: form.creditorId,
        name: form.creditorName || form.vendorName || form.creditorId,
        isActive: true
      });
    }
    return Array.from(map.values());
  }, [workspace.creditors, createdCreditors, form.creditorId, form.creditorName, form.vendorName]);

  const entryTypeOptions = useMemo(() => {
    const defaults: FinanceMasterOption[] = [
      {
        id: 'mo-ent-direct',
        optionGroup: 'ENTRY_TYPE',
        code: 'DIRECT_EXPENSE',
        label: 'Direct Expense',
        isSystem: true,
        isActive: true,
        metadata: { requiresEmployee: false, requireApproval: false }
      },
      {
        id: 'mo-ent-reimb',
        optionGroup: 'ENTRY_TYPE',
        code: 'REIMBURSEMENT',
        label: 'Employee Reimbursement',
        isSystem: true,
        isActive: true,
        metadata: { requiresEmployee: true, requireApproval: true }
      }
    ];
    const map = new Map<string, FinanceMasterOption>();
    for (const d of defaults) map.set(d.code.toUpperCase(), d);
    for (const opt of [...(workspace.masterOptions || []), ...createdEntryTypes]) {
      if (opt.optionGroup === 'ENTRY_TYPE' && opt.isActive !== false) {
        map.set(String(opt.code).toUpperCase(), opt);
      }
    }
    for (const exp of expenses || []) {
      const c = String(exp.expenseType || '').trim().toUpperCase();
      if (c && !map.has(c)) {
        map.set(c, {
          id: `mo-ent-${c.toLowerCase()}`,
          optionGroup: 'ENTRY_TYPE',
          code: c,
          label: c.replace(/_/g, ' '),
          isSystem: false,
          isActive: true,
          metadata: { requiresEmployee: Boolean(exp.employeeId), requireApproval: true }
        });
      }
    }
    return Array.from(map.values());
  }, [workspace.masterOptions, expenses, createdEntryTypes]);

  const activeEntryMeta = useMemo(
    () => resolveEntryTypeMeta(form.expenseType, entryTypeOptions),
    [form.expenseType, entryTypeOptions]
  );

  const totals = useMemo(() => {
    const approvedPaid = round2(
      expenses
        .filter(e => e.status === 'APPROVED' || e.status === 'PAID')
        .reduce((s, e) => s + Number(e.amount || 0), 0)
    );
    const pendingList = expenses.filter(e => e.status === 'PENDING_APPROVAL');
    const pendingCount = pendingList.length;
    const pendingAmt = round2(pendingList.reduce((s, e) => s + Number(e.amount || 0), 0));
    const approvedLiability = round2(
      expenses
        .filter(e => e.status === 'APPROVED')
        .reduce((s, e) => s + Number(e.amount || 0), 0)
    );
    return { approvedPaid, pendingCount, pendingAmt, approvedLiability };
  }, [expenses]);

  const employeeLedger = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        employeeName: string;
        employeeCode: string;
        department: string;
        claimCount: number;
        submittedTotal: number;
        pendingAmount: number;
        approvedUnpaidAmount: number;
        paidViaPayrollAmount: number;
        paidSeparatelyAmount: number;
        rejectedAmount: number;
      }
    >();

    for (const exp of expenses) {
      const isEmpReimb =
        Boolean(exp.isEmployeeClaim) ||
        resolveEntryTypeMeta(exp.expenseType, entryTypeOptions).requiresEmployee ||
        Boolean(exp.employeeId);
      if (!isEmpReimb) continue;
      const empId = exp.employeeId || `EMP-NAME:${exp.employeeName || 'UNKNOWN'}`;
      const emp = employees.find(e => e.id === exp.employeeId);
      const row = map.get(empId) || {
        employeeId: empId,
        employeeName: emp?.name || exp.employeeName || 'Employee',
        employeeCode: emp?.employeeCode || '',
        department: emp?.department || '',
        claimCount: 0,
        submittedTotal: 0,
        pendingAmount: 0,
        approvedUnpaidAmount: 0,
        paidViaPayrollAmount: 0,
        paidSeparatelyAmount: 0,
        rejectedAmount: 0
      };
      const amt = round2(Number(exp.amount || 0));
      const st = String(exp.status || 'APPROVED').toUpperCase();
      const sm = String(exp.settlementMethod || 'NONE').toUpperCase();
      row.claimCount += 1;
      row.submittedTotal = round2(row.submittedTotal + amt);
      if (st === 'PENDING_APPROVAL') row.pendingAmount = round2(row.pendingAmount + amt);
      else if (st === 'APPROVED') row.approvedUnpaidAmount = round2(row.approvedUnpaidAmount + amt);
      else if (st === 'REJECTED') row.rejectedAmount = round2(row.rejectedAmount + amt);
      else if (st === 'PAID') {
        if (sm === 'PAYROLL') row.paidViaPayrollAmount = round2(row.paidViaPayrollAmount + amt);
        else row.paidSeparatelyAmount = round2(row.paidSeparatelyAmount + amt);
      }
      map.set(empId, row);
    }

    const rows = Array.from(map.values()).sort(
      (a, b) => b.approvedUnpaidAmount - a.approvedUnpaidAmount || b.submittedTotal - a.submittedTotal
    );

    const summary = rows.reduce(
      (acc, r) => ({
        claimCount: acc.claimCount + r.claimCount,
        submittedTotal: round2(acc.submittedTotal + r.submittedTotal),
        pendingAmount: round2(acc.pendingAmount + r.pendingAmount),
        approvedUnpaidAmount: round2(acc.approvedUnpaidAmount + r.approvedUnpaidAmount),
        paidViaPayrollAmount: round2(acc.paidViaPayrollAmount + r.paidViaPayrollAmount),
        paidSeparatelyAmount: round2(acc.paidSeparatelyAmount + r.paidSeparatelyAmount),
        rejectedAmount: round2(acc.rejectedAmount + r.rejectedAmount)
      }),
      {
        claimCount: 0,
        submittedTotal: 0,
        pendingAmount: 0,
        approvedUnpaidAmount: 0,
        paidViaPayrollAmount: 0,
        paidSeparatelyAmount: 0,
        rejectedAmount: 0
      }
    );

    return { rows, summary };
  }, [expenses, employees, entryTypeOptions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses
      .filter(e => {
        const isReimb =
          Boolean(e.isEmployeeClaim) ||
          resolveEntryTypeMeta(e.expenseType, entryTypeOptions).requiresEmployee;
        if (filterType === 'PENDING_APPROVAL' && e.status !== 'PENDING_APPROVAL') return false;
        if (filterType === 'REIMBURSEMENT' && !isReimb) return false;
        if (filterType === 'DIRECT_EXPENSE' && isReimb) return false;
        if (employeeFilterId) {
          const rowKey = e.employeeId || `EMP-NAME:${e.employeeName || 'UNKNOWN'}`;
          if (rowKey !== employeeFilterId) return false;
        }
        return true;
      })
      .filter(e => {
        if (!q) return true;
        const accName = e.expenseAccountId ? (accountById.get(e.expenseAccountId)?.name || '') : '';
        return (
          e.expenseNumber.toLowerCase().includes(q) ||
          (e.vendorName || '').toLowerCase().includes(q) ||
          (e.creditorName || '').toLowerCase().includes(q) ||
          (e.employeeName || '').toLowerCase().includes(q) ||
          accName.toLowerCase().includes(q) ||
          (e.projectCode || '').toLowerCase().includes(q) ||
          (e.notes || '').toLowerCase().includes(q) ||
          (e.category || '').toLowerCase().includes(q) ||
          (e.payslipNumber || '').toLowerCase().includes(q)
        );
      });
  }, [expenses, filterType, employeeFilterId, search, entryTypeOptions, accountById]);

  const grossAmount = round2(Number(form.amount || 0));
  const tdsPct = round2(Number(form.tdsPercentage || 0));
  const tdsAmt = round2(Number(form.tdsAmount || 0));
  const netPayable = round2(grossAmount - tdsAmt);

  const openCreateModal = () => {
    setFormError(null);
    setBankError(null);
    setEditingIsPaid(false);
    setTdsManuallyOverridden(false);
    setForm({
      id: '',
      expenseDate: today,
      paidDate: today,
      expenseType: 'DIRECT_EXPENSE',
      vendorId: '',
      vendorName: '',
      creditorId: '',
      creditorName: '',
      employeeId: '',
      projectId: '',
      amount: 0,
      tdsPercentage: 0,
      tdsAmount: 0,
      gstAmount: 0,
      itcEligible: false,
      bankAccountId: '',
      markAsPaid: false,
      referenceNo: '',
      expenseAccountId: 'acc-5020',
      notes: ''
    });
    setIsModalOpen(true);
  };

  const openEditModal = (exp: ExpenseRecord) => {
    setFormError(null);
    setBankError(null);
    const isAlreadyPaid = Boolean(exp.status === 'PAID' || exp.journalEntryId);
    setEditingIsPaid(isAlreadyPaid);
    const amt = round2(Number(exp.amount || 0));
    const pct = round2(Number(exp.tdsPercentage || 0));
    const tds = round2(Number(exp.tdsAmount || 0));
    const autoTds = round2((amt * pct) / 100);
    setTdsManuallyOverridden(tds > 0 && Math.abs(tds - autoTds) > 0.01);
    const hasLegacyVendorText =
      !exp.vendorId && !exp.creditorId && exp.vendorName && exp.vendorName !== 'General Expense';
    const expDateNorm = (exp.expenseDate || exp.date || today).slice(0, 10);
    setForm({
      id: exp.id,
      expenseDate: expDateNorm,
      paidDate: (exp.paidAt ? String(exp.paidAt).slice(0, 10) : '') || expDateNorm,
      expenseType: exp.expenseType || 'DIRECT_EXPENSE',
      vendorId: exp.vendorId || '',
      vendorName: exp.vendorId ? (exp.vendorName || '') : (hasLegacyVendorText ? exp.vendorName : ''),
      creditorId: exp.creditorId || '',
      creditorName: exp.creditorName || '',
      employeeId: exp.employeeId || '',
      projectId: exp.projectId || '',
      amount: amt,
      tdsPercentage: pct,
      tdsAmount: tds,
      gstAmount: round2(Number(exp.gstAmount || 0)),
      itcEligible: Boolean(exp.itcEligible),
      bankAccountId: exp.bankAccountId || '',
      markAsPaid: isAlreadyPaid,
      referenceNo: exp.referenceNo || '',
      expenseAccountId: exp.expenseAccountId || 'acc-5020',
      notes: exp.notes || ''
    });
    setIsModalOpen(true);
  };

  const openPayModal = (exp: ExpenseRecord) => {
    setPayError(null);
    setPayBankId(exp.bankAccountId || '');
    setPayDate(today);
    setPayModalExpense(exp);
  };

  const handleAmountChange = (rawVal: string) => {
    const nextAmount = rawVal === '' ? 0 : Number(rawVal);
    setForm(prev => {
      const safePct = Math.max(0, Math.min(100, Number(prev.tdsPercentage || 0)));
      const nextTds = tdsManuallyOverridden
        ? prev.tdsAmount
        : round2((Math.max(0, Number.isFinite(nextAmount) ? nextAmount : 0) * safePct) / 100);
      return {
        ...prev,
        amount: Number.isFinite(nextAmount) ? nextAmount : 0,
        tdsAmount: nextTds
      };
    });
  };

  const handleTdsPercentageChange = (rawVal: string) => {
    const nextPct = rawVal === '' ? 0 : Number(rawVal);
    const cleanPct = Number.isFinite(nextPct) ? nextPct : 0;
    setTdsManuallyOverridden(false);
    setForm(prev => {
      const clampedPct = Math.max(0, Math.min(100, cleanPct));
      const nextTds = round2((Math.max(0, Number(prev.amount || 0)) * clampedPct) / 100);
      return {
        ...prev,
        tdsPercentage: cleanPct,
        tdsAmount: nextTds
      };
    });
  };

  const handleTdsAmountChange = (rawVal: string) => {
    const nextTds = rawVal === '' ? 0 : Number(rawVal);
    setTdsManuallyOverridden(true);
    setForm(prev => ({
      ...prev,
      tdsAmount: Number.isFinite(nextTds) ? nextTds : 0
    }));
  };

  const handleResetAutoTds = () => {
    setTdsManuallyOverridden(false);
    setForm(prev => {
      const clampedPct = Math.max(0, Math.min(100, Number(prev.tdsPercentage || 0)));
      return {
        ...prev,
        tdsAmount: round2((Math.max(0, Number(prev.amount || 0)) * clampedPct) / 100)
      };
    });
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    setBankError(null);

    const emp = employees.find(em => em.id === form.employeeId);
    const proj = projects.find(p => p.id === form.projectId);
    const requiresEmp = activeEntryMeta.requiresEmployee;

    if (requiresEmp && !emp) {
      setFormError('Please select an employee for this reimbursement entry.');
      return;
    }
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
      setFormError('Total Expense Amount must be greater than ₹0.');
      return;
    }
    if (Number(form.gstAmount || 0) < 0) {
      setFormError('Included GST cannot be negative.');
      return;
    }
    if (!Number.isFinite(tdsPct) || tdsPct < 0 || tdsPct > 100) {
      setFormError('TDS Percentage must be between 0% and 100%.');
      return;
    }
    if (!Number.isFinite(tdsAmt) || tdsAmt < 0) {
      setFormError('TDS Amount cannot be negative.');
      return;
    }
    if (tdsAmt > grossAmount) {
      setFormError('TDS Amount cannot exceed the Total Expense Amount.');
      return;
    }
    if (form.markAsPaid && !form.bankAccountId) {
      const msg = 'Please select a Bank or Cash Account to record this expense payment.';
      setBankError(msg);
      setFormError(msg);
      return;
    }

    setSaving(true);
    try {
      const selectedVendor = form.vendorId
        ? hydratedVendors.find(v => v.id === form.vendorId)
        : undefined;
      const selectedCreditor = form.creditorId
        ? hydratedCreditors.find(c => c.id === form.creditorId)
        : undefined;
      const selectedBank = form.bankAccountId
        ? bankById.get(form.bankAccountId)
        : undefined;

      const resolvedVendorName =
        requiresEmp && emp
          ? emp.name
          : selectedVendor?.name || selectedCreditor?.name || form.vendorName.trim();

      await apiClient.saveAccountingExpense({
        id: form.id || undefined,
        expenseDate: form.expenseDate,
        paidDate: form.markAsPaid ? (form.paidDate || form.expenseDate) : undefined,
        expenseType: form.expenseType,
        vendorId: selectedVendor?.id || undefined,
        vendorName: resolvedVendorName || undefined,
        creditorId: selectedCreditor?.id || undefined,
        creditorName: selectedCreditor?.name || undefined,
        employeeId: requiresEmp ? emp?.id : undefined,
        employeeName: requiresEmp ? emp?.name : undefined,
        projectId: proj?.id,
        projectCode: proj?.projectCode,
        amount: grossAmount,
        tdsPercentage: tdsPct,
        tdsAmount: tdsAmt,
        netPayable: round2(Math.max(0, grossAmount - tdsAmt)),
        gstAmount: round2(Number(form.gstAmount || 0)),
        itcEligible: form.itcEligible,
        bankAccountId: form.bankAccountId || '',
        markAsPaid: form.markAsPaid,
        paymentMode: form.markAsPaid && selectedBank ? selectedBank.accountName : undefined,
        referenceNo: form.referenceNo,
        expenseAccountId: form.expenseAccountId,
        notes: form.notes
      });
      setIsModalOpen(false);
      await onRefresh();
      showToast(
        form.id
          ? (form.markAsPaid ? 'Expense saved, paid, and ledger balances updated.' : 'Expense updated in finance workflow.')
          : (form.markAsPaid ? 'Expense recorded, paid, and posted to General Ledger & Bank Register.' : 'Expense entry submitted as unpaid/pending.'),
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to save expense';
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const openDeleteModal = (exp: ExpenseRecord) => {
    setDeleteError(null);
    setDeleteModalExpense(exp);
  };

  const handleDeleteExpense = async (id: string) => {
    if (busyId) return;
    setDeleteError(null);
    setBusyId(id);
    try {
      await apiClient.deleteAccountingExpense(id);
      setDeleteModalExpense(null);
      if (viewExpense?.id === id) setViewExpense(null);
      await onRefresh();
      showToast('Expense deleted and accounting balances updated.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to delete expense';
      setDeleteError(msg);
      showToast(msg, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const loadBillAttachmentBlob = async (att: ExpenseClaimAttachment) => {
    if (billBlobRef.current && billBlobRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(billBlobRef.current);
      billBlobRef.current = null;
    }
    setBillPreview(prev => ({ ...prev, loading: true, error: null, blobUrl: null }));
    try {
      const { blobUrl, mimeType } = await apiClient.fetchAuthorizedBlobUrl(att.fileUrl);
      billBlobRef.current = blobUrl;
      setBillPreview(prev => ({
        ...prev,
        blobUrl,
        mimeType: mimeType || att.mimeType || 'application/octet-stream',
        loading: false,
        error: null
      }));
    } catch (err: any) {
      setBillPreview(prev => ({
        ...prev,
        loading: false,
        error: err?.message || 'Unable to load attachment preview.'
      }));
    }
  };

  const openBillPreviewModal = async (exp: ExpenseRecord, startIndex = 0) => {
    const atts = Array.isArray(exp.attachments) ? exp.attachments : [];
    if (atts.length === 0) return;
    const idx = Math.max(0, Math.min(startIndex, atts.length - 1));
    setBillPreview({
      isOpen: true,
      voucherNo: exp.expenseNumber,
      attachments: atts,
      activeIndex: idx,
      blobUrl: null,
      mimeType: atts[idx].mimeType || '',
      loading: true,
      error: null
    });
    await loadBillAttachmentBlob(atts[idx]);
  };

  const closeBillPreviewModal = () => {
    if (billBlobRef.current && billBlobRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(billBlobRef.current);
      billBlobRef.current = null;
    }
    setBillPreview({
      isOpen: false,
      voucherNo: '',
      attachments: [],
      activeIndex: 0,
      blobUrl: null,
      mimeType: '',
      loading: false,
      error: null
    });
  };

  const handleDownloadBillAttachment = async (att: ExpenseClaimAttachment) => {
    try {
      const { blobUrl } = await apiClient.fetchAuthorizedBlobUrl(att.fileUrl);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = att.fileName || 'expense-bill';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (blobUrl.startsWith('blob:')) {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to download attachment.', 'error');
    }
  };

  const handleDecision = async (id: string, decision: 'APPROVED' | 'REJECTED', reason?: string) => {
    if (decision === 'REJECTED' && !String(reason || '').trim()) {
      setRejectError('Rejection remarks are mandatory.');
      return;
    }
    setRejectError(null);
    setBusyId(id);
    try {
      await apiClient.approveAccountingExpense(id, decision, reason);
      setRejectTargetId(null);
      setRejectReason('');
      await onRefresh();
      showToast(`Expense ${decision.toLowerCase()}.`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Action failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handlePayExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalExpense || busyId) return;
    if (String(payModalExpense.settlementMethod || '').toUpperCase() === 'PAYROLL') {
      setPayError('This claim is linked to Payroll settlement and cannot be disbursed separately.');
      return;
    }
    if (!payBankId) {
      setPayError('Please select a Cash or Bank Account to disburse this expense.');
      return;
    }
    setPayError(null);
    setBusyId(payModalExpense.id);
    try {
      await apiClient.payAccountingExpense(payModalExpense.id, {
        bankAccountId: payBankId,
        paidDate: payDate || today
      });
      setPayModalExpense(null);
      await onRefresh();
      showToast('Expense disbursed & posted to General Ledger and Bank Register.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to pay expense';
      setPayError(msg);
      showToast(msg, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-view Switcher: Expense Register vs Employee Reimbursement Ledger */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setSubView('REGISTER')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              subView === 'REGISTER' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Expense & Claim Register
          </button>
          <button
            type="button"
            onClick={() => setSubView('EMPLOYEE_LEDGER')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 ${
              subView === 'EMPLOYEE_LEDGER' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-indigo-600" />
            <span>Employee Reimbursement Ledger ({employeeLedger.rows.length})</span>
          </button>
        </div>

        {employeeFilterId && subView === 'REGISTER' && (
          <button
            type="button"
            onClick={() => setEmployeeFilterId('')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-bold cursor-pointer"
          >
            <span>Filtered by Employee</span>
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Approved & Disbursed Expenses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{formatINR(totals.approvedPaid)}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            Excludes pending & rejected · Threshold: {formatINR(workspace.settings.approvalThreshold)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Pending Approval Queue</div>
          <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${totals.pendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {totals.pendingCount} <span className="text-xs font-semibold text-slate-500">({formatINR(totals.pendingAmt)})</span>
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Excluded from ledger until approved</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Approved Unpaid Liability (acc-2200)</div>
          <div className="text-xl font-bold font-mono tabular-nums text-sky-700 mt-1">{formatINR(totals.approvedLiability)}</div>
          <div className="text-xs text-slate-500 mt-0.5">Accrued payable via Payroll or Direct Payout</div>
        </div>
      </div>

      {subView === 'EMPLOYEE_LEDGER' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Employee-wise Expense & Reimbursement Ledger
              </h4>
              <p className="text-[11px] text-slate-500">
                Click any employee row to view itemized vouchers, attached receipts, and payroll/bank settlement status.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-3 text-center">Claims</th>
                  <th className="py-2.5 px-3 text-right">Submitted</th>
                  <th className="py-2.5 px-3 text-right">Pending Approval</th>
                  <th className="py-2.5 px-3 text-right">Approved Unpaid (acc-2200)</th>
                  <th className="py-2.5 px-3 text-right">Paid via Payroll</th>
                  <th className="py-2.5 px-3 text-right">Paid Separately</th>
                  <th className="py-2.5 px-4 text-right">Rejected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employeeLedger.rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No employee reimbursement claims recorded yet.
                    </td>
                  </tr>
                ) : (
                  <>
                    {employeeLedger.rows.map(row => (
                      <tr
                        key={row.employeeId}
                        onClick={() => {
                          setEmployeeFilterId(row.employeeId);
                          setFilterType('REIMBURSEMENT');
                          setSubView('REGISTER');
                        }}
                        className="hover:bg-amber-50/40 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{row.employeeName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {row.employeeCode || row.employeeId}
                            {row.department ? ` · ${row.department}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-700">
                          {row.claimCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(row.submittedTotal)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                          {formatINR(row.pendingAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sky-700">
                          {formatINR(row.approvedUnpaidAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                          {formatINR(row.paidViaPayrollAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {formatINR(row.paidSeparatelyAmount)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600">
                          {formatINR(row.rejectedAmount)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold border-t-2 border-slate-200">
                      <td className="py-2.5 px-4 text-slate-900 uppercase text-[11px]">Total</td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums">{employeeLedger.summary.claimCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(employeeLedger.summary.submittedTotal)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">{formatINR(employeeLedger.summary.pendingAmount)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-700">{formatINR(employeeLedger.summary.approvedUnpaidAmount)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">{formatINR(employeeLedger.summary.paidViaPayrollAmount)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">{formatINR(employeeLedger.summary.paidSeparatelyAmount)}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600">{formatINR(employeeLedger.summary.rejectedAmount)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {/* Controls */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${expenses.length})` },
                  { id: 'DIRECT_EXPENSE', label: 'Direct Expenses' },
                  { id: 'REIMBURSEMENT', label: 'Employee Reimbursements' },
                  { id: 'PENDING_APPROVAL', label: `Pending Approval (${totals.pendingCount})` }
                ] as const
              ).map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilterType(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    filterType === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-none min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search voucher, payee, ledger..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg w-full sm:w-52"
                />
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Record Expense / Claim
                </button>
              )}
            </div>
          </div>

      {/* Mobile Cards + Desktop Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="md:hidden divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs text-slate-500">
              No expenses or reimbursements match the selected filter.
            </div>
          ) : (
            filtered.map(exp => {
              const st = exp.status || 'APPROVED';
              const expTds = round2(Number(exp.tdsAmount || 0));
              const expNet = exp.netPayable !== undefined ? round2(Number(exp.netPayable)) : round2(Math.max(0, Number(exp.amount || 0) - expTds));
              const payeeSummary = [exp.employeeName, exp.vendorName, exp.creditorName]
                .filter((v, idx, arr) => v && v !== 'General Expense' && arr.indexOf(v) === idx)
                .join(' · ') || 'General Expense';
              return (
                <div key={exp.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900">{exp.expenseNumber}</div>
                      <div className="font-semibold text-slate-800 truncate">{payeeSummary}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono tabular-nums font-bold text-slate-900 text-sm">{formatINR(exp.amount)}</div>
                      {expTds > 0 && (
                        <div className="text-[10px] font-mono text-amber-700">
                          TDS {formatINR(expTds)} · Net {formatINR(expNet)}
                        </div>
                      )}
                      <span
                        className={`text-[11px] font-semibold ${
                          st === 'PAID' || st === 'APPROVED'
                            ? 'text-emerald-700'
                            : st === 'REJECTED'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {st}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {resolveEntryTypeMeta(exp.expenseType, entryTypeOptions).label} · {formatDateIN(exp.expenseDate || exp.date)}
                    </span>
                    <span>
                      {(exp.expenseAccountId ? accountById.get(exp.expenseAccountId)?.name : '') || (exp.category && exp.category !== 'General Expense' ? exp.category : 'General Expense')}
                      {exp.projectCode ? ` · ${exp.projectCode}` : ''}
                    </span>
                  </div>
                  {exp.bankAccountId && (
                    <div className="text-[11px] text-slate-600">
                      {st === 'PAID' ? 'Paid via ' : 'Preferred Account: '}
                      <strong className="text-slate-800">
                        {bankById.get(exp.bankAccountId)?.accountName || exp.bankAccountName || exp.paymentMode || exp.bankAccountId}
                      </strong>
                    </div>
                  )}
                  {exp.itcEligible && Number(exp.gstAmount) > 0 && (
                    <div className="text-[11px] text-emerald-700 font-mono">ITC {formatINR(exp.gstAmount || 0)}</div>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewExpense(exp)}
                      className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-semibold cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> View
                    </button>
                    {canEdit && String(exp.settlementMethod || '').toUpperCase() !== 'PAYROLL' && (
                      <button
                        type="button"
                        onClick={() => openEditModal(exp)}
                        className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-semibold cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Edit
                      </button>
                    )}
                    {canApprove && st === 'PENDING_APPROVAL' && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === exp.id}
                          onClick={() => handleDecision(exp.id, 'APPROVED')}
                          className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyId === exp.id}
                          onClick={() => setRejectTargetId(exp.id)}
                          className="inline-flex items-center gap-1 text-rose-700 hover:text-rose-800 font-semibold cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Reject
                        </button>
                      </>
                    )}
                    {canApprove && st === 'APPROVED' && String(exp.settlementMethod || '').toUpperCase() !== 'PAYROLL' && (
                      <button
                        type="button"
                        onClick={() => openPayModal(exp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded text-xs font-semibold cursor-pointer"
                      >
                        <Wallet className="w-3 h-3" /> Pay
                      </button>
                    )}
                    {Array.isArray(exp.attachments) && exp.attachments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void openBillPreviewModal(exp, 0)}
                        className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-900 font-semibold cursor-pointer"
                      >
                        <Paperclip className="w-3.5 h-3.5" /> Bills ({exp.attachments.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenXml(generateTallyExpenseXML(exp, settings))}
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                    >
                      <FileCode className="w-3.5 h-3.5" /> XML
                    </button>
                    {canApprove && String(exp.settlementMethod || '').toUpperCase() !== 'PAYROLL' && (
                      <button
                        type="button"
                        disabled={busyId === exp.id}
                        onClick={() => openDeleteModal(exp)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800 font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
              <tr>
                <th className="py-2.5 px-4">Voucher #</th>
                <th className="py-2.5 px-4">Type / Date</th>
                <th className="py-2.5 px-4">Payee / Employee</th>
                <th className="py-2.5 px-4">Expense Ledger / Project</th>
                <th className="py-2.5 px-4 text-right">Amount (₹)</th>
                <th className="py-2.5 px-4">Workflow & Settlement</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No expenses or reimbursements match the selected filter.
                  </td>
                </tr>
              ) : (
                filtered.map(exp => {
                  const st = exp.status || 'APPROVED';
                  const sm = String(exp.settlementMethod || 'NONE').toUpperCase();
                  const attCount = Array.isArray(exp.attachments) ? exp.attachments.length : 0;
                  const expTds = round2(Number(exp.tdsAmount || 0));
                  const expNet = exp.netPayable !== undefined ? round2(Number(exp.netPayable)) : round2(Math.max(0, Number(exp.amount || 0) - expTds));
                  const primaryPayee =
                    exp.employeeName ||
                    (exp.vendorName && exp.vendorName !== 'General Expense' ? exp.vendorName : '') ||
                    exp.creditorName ||
                    'General Expense';
                  const secondaryCreditor =
                    exp.creditorName && exp.creditorName !== primaryPayee ? exp.creditorName : '';
                  const ledgerLabel =
                    (exp.expenseAccountId ? accountById.get(exp.expenseAccountId)?.name : '') ||
                    (exp.category && exp.category !== 'General Expense' ? exp.category : 'General Expense');
                  return (
                    <tr key={exp.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div>{exp.expenseNumber}</div>
                        {attCount > 0 && (
                          <button
                            type="button"
                            onClick={() => void openBillPreviewModal(exp, 0)}
                            className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-700 text-[10px] font-semibold cursor-pointer"
                            title="Preview uploaded bill attachments"
                          >
                            <Paperclip className="w-2.5 h-2.5" />
                            <span>{attCount} bill{attCount > 1 ? 's' : ''}</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-800">
                          {resolveEntryTypeMeta(exp.expenseType, entryTypeOptions).label}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{formatDateIN(exp.expenseDate || exp.date)}</div>
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-800">
                        <div>{primaryPayee}</div>
                        {secondaryCreditor && (
                          <div className="text-[11px] font-normal text-slate-500">Creditor: {secondaryCreditor}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        <div>{ledgerLabel}</div>
                        {exp.projectCode && <div className="font-mono text-[11px] text-slate-400">Project {exp.projectCode}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        <div>{formatINR(exp.amount)}</div>
                        {expTds > 0 && (
                          <div className="text-[10px] font-normal text-amber-700">
                            TDS {formatINR(expTds)} · Net {formatINR(expNet)}
                          </div>
                        )}
                        {exp.itcEligible && Number(exp.gstAmount) > 0 && (
                          <div className="text-[10px] text-emerald-700 font-normal">ITC {formatINR(exp.gstAmount || 0)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                            st === 'PAID'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : st === 'APPROVED'
                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                : st === 'REJECTED'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {st}
                        </span>
                        {sm === 'PAYROLL' && (
                          <div className="text-[10px] font-mono text-indigo-700 mt-1">
                            Payroll · {exp.payslipNumber || 'Linked'}
                          </div>
                        )}
                        {sm === 'SEPARATE_PAYMENT' && (
                          <div className="text-[10px] font-mono text-emerald-700 mt-1">
                            {exp.bankAccountId
                              ? `Paid · ${bankById.get(exp.bankAccountId)?.accountName || exp.bankAccountName || exp.paymentMode || 'Cash/Bank'}`
                              : 'Paid Separately'}
                          </div>
                        )}
                        {sm !== 'SEPARATE_PAYMENT' && sm !== 'PAYROLL' && exp.bankAccountId && (
                          <div className="text-[10px] text-slate-500 mt-1">
                            Acct: {bankById.get(exp.bankAccountId)?.accountName || exp.bankAccountName || exp.bankAccountId}
                          </div>
                        )}
                        {sm === 'NONE' && st === 'APPROVED' && (exp.isEmployeeClaim || exp.expenseType === 'REIMBURSEMENT') && (
                          <div className="text-[10px] font-mono text-slate-500 mt-1">Payable (acc-2200)</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => setViewExpense(exp)}
                          title="View Details"
                          className="inline-flex items-center text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canEdit && sm !== 'PAYROLL' && (
                          <button
                            type="button"
                            onClick={() => openEditModal(exp)}
                            title={st === 'REJECTED' ? 'Edit & Resubmit' : 'Edit Expense'}
                            className="inline-flex items-center text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canApprove && st === 'PENDING_APPROVAL' && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === exp.id}
                              onClick={() => handleDecision(exp.id, 'APPROVED')}
                              className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              disabled={busyId === exp.id}
                              onClick={() => {
                                setRejectError(null);
                                setRejectReason('');
                                setRejectTargetId(exp.id);
                              }}
                              className="inline-flex items-center gap-1 text-rose-700 hover:text-rose-800 font-semibold cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Reject
                            </button>
                          </>
                        )}
                        {canApprove && st === 'APPROVED' && (
                          sm === 'PAYROLL' ? (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold"
                              title="Settled via monthly Payroll; direct payout disabled to prevent duplicate payment."
                            >
                              In Payroll
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openPayModal(exp)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded text-xs font-semibold cursor-pointer"
                            >
                              <Wallet className="w-3 h-3" /> Pay
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenXml(generateTallyExpenseXML(exp, settings))}
                          className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                        >
                          <FileCode className="w-3.5 h-3.5" /> XML
                        </button>
                        {canApprove && sm !== 'PAYROLL' && (
                          <button
                            type="button"
                            disabled={busyId === exp.id}
                            onClick={() => openDeleteModal(exp)}
                            title="Delete Expense"
                            className="inline-flex items-center text-rose-600 hover:text-rose-800 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Reject Reason Modal */}
      {rejectTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto bg-white rounded-xl border border-slate-200 shadow-xl p-4 sm:p-5 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Reject Expense Claim</h4>
            <p className="text-[11px] text-slate-500">
              Rejection remarks are mandatory and visible to the submitting employee.
            </p>
            <textarea
              rows={2}
              value={rejectReason}
              onChange={e => {
                setRejectReason(e.target.value);
                setRejectError(null);
              }}
              placeholder="Mandatory reason for rejection..."
              className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
            />
            {rejectError && <p className="text-[11px] text-rose-600 font-semibold">{rejectError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTargetId(null);
                  setRejectReason('');
                  setRejectError(null);
                }}
                className="px-3 py-1.5 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!rejectReason.trim() || busyId === rejectTargetId}
                onClick={() => handleDecision(rejectTargetId, 'REJECTED', rejectReason)}
                className="px-4 py-1.5 bg-rose-600 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pay Expense Modal */}
      {payModalExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">Disburse {payModalExpense.expenseNumber}</h3>
              <button type="button" onClick={() => setPayModalExpense(null)} className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePayExpense} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
              {payError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{payError}</span>
                </div>
              )}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-1">
                <div className="flex justify-between gap-2">
                  <span>Payee:</span>
                  <strong className="text-slate-900">
                    {[payModalExpense.employeeName, payModalExpense.vendorName, payModalExpense.creditorName]
                      .filter((v, idx, arr) => v && v !== 'General Expense' && arr.indexOf(v) === idx)
                      .join(' · ') || 'General Expense'}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Gross Expense:</span>
                  <strong className="font-mono tabular-nums text-slate-900">{formatINR(payModalExpense.amount)}</strong>
                </div>
                {Number(payModalExpense.tdsAmount || 0) > 0 && (
                  <div className="flex justify-between gap-2 text-amber-800">
                    <span>Less TDS ({round2(Number(payModalExpense.tdsPercentage || 0))}%):</span>
                    <strong className="font-mono tabular-nums">- {formatINR(payModalExpense.tdsAmount || 0)}</strong>
                  </div>
                )}
                <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 text-emerald-800 font-semibold">
                  <span>Net Bank/Cash Payout:</span>
                  <strong className="font-mono tabular-nums">
                    {formatINR(
                      payModalExpense.netPayable !== undefined
                        ? payModalExpense.netPayable
                        : Math.max(0, Number(payModalExpense.amount || 0) - Number(payModalExpense.tdsAmount || 0))
                    )}
                  </strong>
                </div>
              </div>
              <div>
                <SearchableBankSelect
                  id="pay-expense-bank-select"
                  label="Disburse From Bank / Cash Account"
                  value={payBankId}
                  bankAccounts={workspace.bankAccounts}
                  onChange={b => {
                    setPayError(null);
                    setPayBankId(b?.id || '');
                  }}
                  placeholder="Search bank or cash account (e.g. Petty Cash)..."
                  required={true}
                  showClear={false}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Date *</label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={e => setPayDate(e.target.value)}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModalExpense(null)}
                  className="px-3 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === payModalExpense.id}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {busyId === payModalExpense.id ? 'Disbursing...' : 'Disburse & Post Ledger'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New / Edit Expense Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <h3 className="text-sm font-bold text-slate-900">
                {form.id ? 'Edit Expense / Reimbursement Claim' : 'Record Expense or Employee Reimbursement'}
              </h3>
              <button type="button" onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveExpense} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
              {formError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
              {form.id && editingIsPaid && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
                  <span>
                    This expense is already disbursed. Saving changes will atomically update the Cash &amp; Bank ledger entry, bank balance, and TDS deduction.
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Entry Type</label>
                  <select
                    value={form.expenseType}
                    onChange={e => {
                      const val = e.target.value;
                      if (val === '__CREATE_NEW__') {
                        setIsCreateEntryTypeOpen(true);
                        return;
                      }
                      setForm(prev => ({ ...prev, expenseType: val }));
                    }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    {entryTypeOptions.map(opt => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="__CREATE_NEW__">+ Add New Entry Type</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Expense Date *</label>
                  <input
                    type="date"
                    required
                    value={form.expenseDate}
                    onChange={e => setForm({ ...form, expenseDate: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              {activeEntryMeta.requiresEmployee && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Employee *</label>
                  <select
                    required
                    value={form.employeeId}
                    onChange={e => setForm({ ...form, employeeId: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  >
                    <option value="">Select Employee</option>
                    {employees.map(emp => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.employeeCode})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Optional Vendor & Payee / Creditor Autocomplete Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <SearchableVendorSelect
                    id="expense-vendor-select"
                    label="Vendor (Optional)"
                    value={form.vendorId}
                    vendors={hydratedVendors}
                    onChange={v => {
                      setForm(prev => ({
                        ...prev,
                        vendorId: v?.id || '',
                        vendorName: v?.name || ''
                      }));
                    }}
                    placeholder="Search existing vendor (optional)..."
                    required={false}
                    showClear={true}
                  />
                </div>

                <div>
                  <SearchableCreditorSelect
                    id="expense-creditor-select"
                    label="Payee / Creditor (Optional)"
                    value={form.creditorId}
                    creditors={hydratedCreditors}
                    onChange={c => {
                      setForm(prev => ({
                        ...prev,
                        creditorId: c?.id || '',
                        creditorName: c?.name || ''
                      }));
                    }}
                    onOpenAddModal={prefill => {
                      setCreateCreditorPrefill(prefill || '');
                      setIsCreateCreditorOpen(true);
                    }}
                    placeholder="Search creditor or + create new..."
                    required={false}
                    showClear={true}
                  />
                </div>
              </div>

              {!form.vendorId && !form.creditorId && form.vendorName && form.vendorName !== 'General Expense' && (
                <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2">
                  <span>
                    Legacy payee text: <strong className="text-slate-700">{form.vendorName}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setForm(prev => ({ ...prev, vendorName: '' }))}
                    className="text-rose-600 hover:text-rose-700 font-semibold cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}


              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Total Expense Amount (₹) *</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={form.amount || ''}
                    onChange={e => handleAmountChange(e.target.value)}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Included GST (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.gstAmount || ''}
                    onChange={e => setForm({ ...form, gstAmount: e.target.value === '' ? 0 : Number(e.target.value) })}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
              </div>

              {/* TDS Calculation Block */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">TDS Deduction (Optional)</span>
                  {tdsManuallyOverridden && (
                    <button
                      type="button"
                      onClick={handleResetAutoTds}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Recalculate from TDS %
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      TDS Percentage (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={form.tdsPercentage === 0 ? '' : form.tdsPercentage}
                      onChange={e => handleTdsPercentageChange(e.target.value)}
                      placeholder="0"
                      className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        TDS Amount (₹)
                      </label>
                      {tdsManuallyOverridden && (
                        <span className="text-[10px] font-medium text-amber-700">Manual</span>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.tdsAmount === 0 ? '' : form.tdsAmount}
                      onChange={e => handleTdsAmountChange(e.target.value)}
                      placeholder="0.00"
                      className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono"
                    />
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg px-3 py-1.5">
                    <div className="text-[10px] font-semibold text-slate-500 uppercase">Net Payable</div>
                    <div
                      className={`text-sm font-mono font-bold tabular-nums ${
                        netPayable < 0 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {formatINR(netPayable)}
                    </div>
                  </div>
                </div>

                {tdsAmt > grossAmount && grossAmount > 0 && (
                  <p className="text-[11px] text-rose-600 font-medium">
                    TDS Amount cannot exceed Total Expense Amount ({formatINR(grossAmount)}).
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Expense Ledger</label>
                  <select
                    value={form.expenseAccountId}
                    onChange={e => setForm({ ...form, expenseAccountId: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  >
                    {workspace.accounts
                      .filter(a => resolveAccountTypeClassification(a.accountType, workspace.masterOptions).baseGroup === 'EXPENSE')
                      .map(a => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Project (Optional)</label>
                  <select
                    value={form.projectId}
                    onChange={e => setForm({ ...form, projectId: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  >
                    <option value="">— General Overhead —</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.projectCode} · {p.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Reference / Bill # (Optional)</label>
                <input
                  type="text"
                  value={form.referenceNo}
                  onChange={e => setForm({ ...form, referenceNo: e.target.value })}
                  placeholder="UTR / Cheque / Receipt No."
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              {/* Payment Status & Bank / Cash Account Selection */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">Payment &amp; Bank / Cash Account</span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {form.markAsPaid ? 'Required for payment posting' : 'Optional while pending / unpaid'}
                  </span>
                </div>

                {(canApprove || editingIsPaid) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={editingIsPaid}
                      onClick={() => {
                        setBankError(null);
                        setFormError(null);
                        setForm(prev => ({ ...prev, markAsPaid: false }));
                      }}
                      className={`text-left px-3 py-2.5 rounded-lg border text-xs transition-colors ${
                        editingIsPaid
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : !form.markAsPaid
                            ? 'bg-white border-amber-500 ring-2 ring-amber-500/20 text-slate-900 cursor-pointer'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 cursor-pointer'
                      }`}
                    >
                      <div className="font-bold">Save as Unpaid / Pending</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Bank balance stays unchanged until paid
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBankError(null);
                        setFormError(null);
                        setForm(prev => ({
                          ...prev,
                          markAsPaid: true,
                          paidDate: prev.paidDate || prev.expenseDate || today
                        }));
                      }}
                      className={`text-left px-3 py-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                        form.markAsPaid
                          ? 'bg-white border-emerald-600 ring-2 ring-emerald-500/20 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <div className="font-bold text-emerald-800">Pay Now &amp; Post to Ledger</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Updates Bank/Cash balance &amp; GL immediately
                      </div>
                    </button>
                  </div>
                )}

                <div className={`grid grid-cols-1 ${form.markAsPaid && !editingIsPaid ? 'sm:grid-cols-3' : ''} gap-3`}>
                  <div className={form.markAsPaid && !editingIsPaid ? 'sm:col-span-2' : ''}>
                    <SearchableBankSelect
                      id="expense-bank-select"
                      label={
                        form.markAsPaid
                          ? 'Bank / Cash Account'
                          : 'Bank / Cash Account (Optional)'
                      }
                      value={form.bankAccountId}
                      bankAccounts={workspace.bankAccounts}
                      onChange={b => {
                        setBankError(null);
                        setFormError(null);
                        setForm(prev => ({ ...prev, bankAccountId: b?.id || '' }));
                      }}
                      placeholder="Search bank or cash account (e.g. Petty Cash)..."
                      required={form.markAsPaid}
                      showClear={!form.markAsPaid}
                      error={bankError || undefined}
                    />
                  </div>
                  {form.markAsPaid && !editingIsPaid && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Date *</label>
                      <input
                        type="date"
                        required={form.markAsPaid}
                        value={form.paidDate}
                        onChange={e => setForm(prev => ({ ...prev, paidDate: e.target.value }))}
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg px-3 py-2"
                      />
                    </div>
                  )}
                </div>

                {(() => {
                  const chosenBank = form.bankAccountId ? bankById.get(form.bankAccountId) : undefined;
                  if (form.markAsPaid && chosenBank) {
                    return (
                      <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        Net payout of <strong className="font-mono tabular-nums">{formatINR(Math.max(0, netPayable))}</strong> will be credited from{' '}
                        <strong>{chosenBank.accountName}</strong> ({chosenBank.accountType}) and posted to General Ledger &amp; Cash/Bank Register.
                      </div>
                    );
                  }
                  if (form.markAsPaid) {
                    return (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        Select a Bank Account or Cash Account above to record and post this expense payment.
                      </div>
                    );
                  }
                  return (
                    <div className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-1.5">
                      Unpaid / pending expense: no bank or cash balance will be reduced until disbursed.
                    </div>
                  );
                })()}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.itcEligible}
                  onChange={e => setForm({ ...form, itcEligible: e.target.checked })}
                />
                GST Input Tax Credit (ITC) Eligible
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes / Justification</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={e => setForm({ ...form, notes: e.target.value })}
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? (form.markAsPaid ? 'Posting Payment...' : 'Submitting...')
                    : form.id
                      ? (form.markAsPaid ? 'Save & Post Ledger' : 'Save Changes')
                      : (form.markAsPaid ? 'Record & Pay Expense' : 'Submit Expense')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Expense Detail Modal */}
      {viewExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <h3 className="text-sm font-bold text-slate-900 font-mono truncate">{viewExpense.expenseNumber}</h3>
              <button type="button" onClick={() => setViewExpense(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-2.5 text-xs overflow-y-auto">
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">Type & Date:</span>
                <span className="font-medium text-slate-800">
                  {resolveEntryTypeMeta(viewExpense.expenseType, entryTypeOptions).label} · {formatDateIN(viewExpense.expenseDate || viewExpense.date)}
                </span>
              </div>
              {viewExpense.employeeName && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Employee:</span>
                  <strong className="text-slate-900">{viewExpense.employeeName}</strong>
                </div>
              )}
              {viewExpense.vendorName && viewExpense.vendorName !== 'General Expense' && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Vendor:</span>
                  <strong className="text-slate-900">{viewExpense.vendorName}</strong>
                </div>
              )}
              {viewExpense.creditorName && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Creditor / Payee:</span>
                  <strong className="text-slate-900">{viewExpense.creditorName}</strong>
                </div>
              )}
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">Expense Ledger:</span>
                <span className="text-slate-800">
                  {viewExpense.expenseAccountId && accountById.get(viewExpense.expenseAccountId)
                    ? `${accountById.get(viewExpense.expenseAccountId)!.code} — ${accountById.get(viewExpense.expenseAccountId)!.name}`
                    : viewExpense.category || 'General Expense'}
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">Total Amount:</span>
                <strong className="font-mono text-slate-900 text-sm">{formatINR(viewExpense.amount)}</strong>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">TDS ({round2(Number(viewExpense.tdsPercentage || 0))}%):</span>
                <span className="font-mono text-amber-800">{formatINR(viewExpense.tdsAmount || 0)}</span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">Net Payable:</span>
                <strong className="font-mono text-emerald-700 text-sm">
                  {formatINR(
                    viewExpense.netPayable !== undefined
                      ? viewExpense.netPayable
                      : Math.max(0, Number(viewExpense.amount || 0) - Number(viewExpense.tdsAmount || 0))
                  )}
                </strong>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">GST / ITC:</span>
                <span className="font-mono text-slate-800">
                  {formatINR(viewExpense.gstAmount || 0)} ({viewExpense.itcEligible ? 'ITC Eligible' : 'Non-ITC'})
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-slate-500">Workflow Status:</span>
                <strong className="text-slate-900">{viewExpense.status || 'APPROVED'}</strong>
              </div>
              {viewExpense.approvedBy && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Reviewed By:</span>
                  <span className="text-slate-800">{viewExpense.approvedBy}</span>
                </div>
              )}
              {viewExpense.paidBy && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Disbursed By:</span>
                  <span className="text-slate-800">{viewExpense.paidBy}</span>
                </div>
              )}
              {viewExpense.approvalJournalEntryId && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Accrual Journal (acc-2200):</span>
                  <span className="font-mono text-sky-700 break-all">{viewExpense.approvalJournalEntryId}</span>
                </div>
              )}
              {viewExpense.journalEntryId && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Settlement Journal:</span>
                  <span className="font-mono text-slate-700 break-all">{viewExpense.journalEntryId}</span>
                </div>
              )}
              {viewExpense.bankAccountId && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">
                    {viewExpense.status === 'PAID' ? 'Paid From Account:' : 'Preferred Account:'}
                  </span>
                  <strong className="text-slate-900">
                    {bankById.get(viewExpense.bankAccountId)?.accountName || viewExpense.bankAccountName || viewExpense.paymentMode || viewExpense.bankAccountId}
                  </strong>
                </div>
              )}
              {viewExpense.settlementMethod && viewExpense.settlementMethod !== 'NONE' && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">Settlement Channel:</span>
                  <span className="font-mono text-indigo-700">
                    {viewExpense.settlementMethod === 'PAYROLL'
                      ? `Payroll (${viewExpense.payslipNumber || viewExpense.payslipId})`
                      : 'Direct Cash / Bank Payout'}
                  </span>
                </div>
              )}
              {Array.isArray(viewExpense.attachments) && viewExpense.attachments.length > 0 && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                  <span className="font-semibold text-slate-600 block">
                    Attached Bills ({viewExpense.attachments.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {viewExpense.attachments.map((att, idx) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => void openBillPreviewModal(viewExpense, idx)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                      >
                        <Paperclip className="w-3 h-3 text-amber-600" />
                        <span className="truncate max-w-[160px]">{att.fileName}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {Array.isArray(viewExpense.approvalHistory) && viewExpense.approvalHistory.length > 0 && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                  <span className="font-semibold text-slate-600 block">Approval & Audit Trail</span>
                  <div className="space-y-1">
                    {viewExpense.approvalHistory.map((h, idx) => (
                      <div key={idx} className="text-[11px] text-slate-600 border-b border-slate-200/70 pb-1 last:border-b-0 last:pb-0">
                        <span className="font-bold text-slate-800">{h.action}</span> · {h.actorName}
                        {h.remarks ? ` — ${h.remarks}` : ''}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {viewExpense.rejectionReason && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-800">
                  <span className="font-semibold block mb-0.5">Rejection Reason</span>
                  {viewExpense.rejectionReason}
                </div>
              )}
              {viewExpense.notes && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-slate-700">
                  <span className="font-semibold text-slate-500 block mb-0.5">Notes</span>
                  {viewExpense.notes}
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
                {canApprove && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewExpense;
                      setViewExpense(null);
                      openDeleteModal(target);
                    }}
                    className="px-3.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg font-semibold cursor-pointer"
                  >
                    Delete
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewExpense;
                      setViewExpense(null);
                      openEditModal(target);
                    }}
                    className="px-3.5 py-1.5 bg-slate-900 text-white rounded-lg font-semibold cursor-pointer"
                  >
                    Edit Expense
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewExpense(null)}
                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Expense Confirmation Modal */}
      {deleteModalExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-rose-50 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  Delete Expense {deleteModalExpense.expenseNumber}
                </h3>
              </div>
              <button
                type="button"
                disabled={busyId === deleteModalExpense.id}
                onClick={() => setDeleteModalExpense(null)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-3 text-xs overflow-y-auto">
              {deleteError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{deleteError}</span>
                </div>
              )}

              <p className="text-slate-700 leading-relaxed">
                {deleteModalExpense.status === 'PAID' || deleteModalExpense.journalEntryId
                  ? 'This expense has already been disbursed and posted to the General Ledger. Deleting it will permanently reverse the Cash & Bank ledger entry, restore the bank balance, and remove any un-deposited TDS deduction.'
                  : 'Are you sure you want to permanently delete this expense record? This action cannot be undone.'}
              </p>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Payee:</span>
                  <strong className="text-slate-900 text-right">
                    {[deleteModalExpense.employeeName, deleteModalExpense.vendorName, deleteModalExpense.creditorName]
                      .filter((v, idx, arr) => v && v !== 'General Expense' && arr.indexOf(v) === idx)
                      .join(' · ') || 'General Expense'}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Date &amp; Status:</span>
                  <span className="font-semibold text-slate-800">
                    {formatDateIN(deleteModalExpense.expenseDate || deleteModalExpense.date)} · {deleteModalExpense.status || 'APPROVED'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Gross Amount:</span>
                  <strong className="font-mono text-slate-900">{formatINR(deleteModalExpense.amount)}</strong>
                </div>
                {Number(deleteModalExpense.tdsAmount || 0) > 0 && (
                  <>
                    <div className="flex justify-between gap-2 text-amber-800">
                      <span>TDS ({round2(Number(deleteModalExpense.tdsPercentage || 0))}%):</span>
                      <span className="font-mono">{formatINR(deleteModalExpense.tdsAmount || 0)}</span>
                    </div>
                    <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 text-emerald-800 font-semibold">
                      <span>Net Payout:</span>
                      <strong className="font-mono">
                        {formatINR(
                          deleteModalExpense.netPayable !== undefined
                            ? deleteModalExpense.netPayable
                            : Math.max(0, Number(deleteModalExpense.amount || 0) - Number(deleteModalExpense.tdsAmount || 0))
                        )}
                      </strong>
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busyId === deleteModalExpense.id}
                  onClick={() => setDeleteModalExpense(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyId === deleteModalExpense.id}
                  onClick={() => handleDeleteExpense(deleteModalExpense.id)}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {busyId === deleteModalExpense.id ? 'Deleting...' : 'Delete Expense'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <CreateMasterOptionModal
        isOpen={isCreateEntryTypeOpen}
        optionGroup="ENTRY_TYPE"
        onClose={() => setIsCreateEntryTypeOpen(false)}
        onCreated={created => {
          setCreatedEntryTypes(prev => [...prev.filter(x => x.code !== created.code), created]);
          setForm(prev => ({ ...prev, expenseType: created.code }));
          showToast(`Entry Type "${created.label}" created and selected.`, 'success');
          void onRefresh();
        }}
      />

      <QuickCreditorModal
        isOpen={isCreateCreditorOpen}
        initialQuery={createCreditorPrefill}
        onClose={() => setIsCreateCreditorOpen(false)}
        onCreated={created => {
          setCreatedCreditors(prev => [created, ...prev.filter(c => c.id !== created.id)]);
          setForm(prev => ({
            ...prev,
            creditorId: created.id,
            creditorName: created.name
          }));
          showToast(`Creditor "${created.name}" created and selected.`, 'success');
          void onRefresh();
        }}
      />

      {/* Authenticated Bill Attachment Preview Modal */}
      {billPreview.isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Bill Attachments · {billPreview.voucherNo}
                </h4>
                <p className="text-[11px] text-slate-500 font-mono">
                  {billPreview.attachments[billPreview.activeIndex]?.fileName}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {billPreview.attachments[billPreview.activeIndex] && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadBillAttachment(billPreview.attachments[billPreview.activeIndex])}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeBillPreviewModal}
                  className="p-1.5 text-slate-500 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {billPreview.attachments.length > 1 && (
              <div className="px-4 py-2 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto bg-slate-50">
                {billPreview.attachments.map((att, idx) => (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => {
                      setBillPreview(prev => ({ ...prev, activeIndex: idx }));
                      void loadBillAttachmentBlob(att);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      idx === billPreview.activeIndex
                        ? 'bg-amber-500 text-white'
                        : 'bg-white border border-slate-200 text-slate-700'
                    }`}
                  >
                    {att.fileName}
                  </button>
                ))}
              </div>
            )}

            <div className="p-4 flex-1 overflow-auto bg-slate-100 flex items-center justify-center min-h-[340px]">
              {billPreview.loading ? (
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                  <span>Loading bill preview...</span>
                </div>
              ) : billPreview.error ? (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
                  {billPreview.error}
                </div>
              ) : billPreview.blobUrl ? (
                billPreview.mimeType.toLowerCase().includes('pdf') ||
                billPreview.attachments[billPreview.activeIndex]?.fileName?.toLowerCase().endsWith('.pdf') ? (
                  <iframe
                    src={billPreview.blobUrl}
                    title="Expense Bill PDF"
                    className="w-full h-[65vh] rounded-lg border border-slate-200 bg-white"
                  />
                ) : (
                  <img
                    src={billPreview.blobUrl}
                    alt="Expense Bill"
                    className="max-w-full max-h-[65vh] object-contain rounded-lg border border-slate-200 bg-white"
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
