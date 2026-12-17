import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../services/apiClient';
import { storageService } from '../../services/storage';
import {
  BankAccount,
  Employee,
  ExpenseClaimAttachment,
  ExpenseRecord,
  SolarProject
} from '../../types/solar';
import {
  Receipt,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Paperclip,
  Eye,
  Download,
  Trash2,
  Pencil,
  Wallet,
  Building2,
  Calendar,
  FileText,
  History,
  AlertCircle,
  RefreshCw,
  Upload,
  Loader2,
  X,
  ArrowRight
} from 'lucide-react';

interface EmployeeExpenseClaimsViewProps {
  employees: Employee[];
  openSubmitSignal?: number;
  onClaimsChanged?: () => void;
  onPendingCountChange?: (pendingCount: number) => void;
}

interface PendingUploadFile {
  localId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileData: string;
}

const CLAIM_CATEGORIES = [
  'Travel & Fuel',
  'Site Conveyance',
  'Site Materials & Tools',
  'Client / Site Lodging',
  'Food & Refreshments',
  'Mobile & Internet',
  'Office & Admin',
  'Medical & Safety',
  'Miscellaneous'
];

const PAYMENT_MODES = ['UPI', 'Cash', 'Personal Card', 'Bank Transfer'];

const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const formatINR = (val: number | string | undefined | null): string => {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
};

const formatFileSize = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const getLocalDateYYYYMMDD = (d: Date = new Date()): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const deriveMonthPrefix = (dateStr: string): string => {
  const s = String(dateStr || '').trim();
  const match = s.match(/^(\d{4}-\d{2})/);
  return match ? match[1] : getLocalDateYYYYMMDD().slice(0, 7);
};

const formatPayrollMonthLabel = (yyyyMm: string): string => {
  const match = String(yyyyMm || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return yyyyMm || '—';
  const d = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
};

const formatSubmittedDate = (iso?: string | null): string => {
  const s = String(iso || '').trim();
  if (!s) return '';
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s.slice(0, 10);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const getClaimAttachments = (claim: ExpenseRecord): ExpenseClaimAttachment[] => {
  const list = Array.isArray(claim.attachments)
    ? claim.attachments.filter(a => a && a.fileUrl)
    : [];
  if (list.length > 0) return list;
  const legacyUrl = String(claim.receiptUrl || '').trim();
  if (!legacyUrl) return [];
  return [
    {
      id: `legacy-${claim.id}`,
      expenseId: claim.id,
      fileName: legacyUrl.split('/').pop()?.split('?')[0] || 'Bill Receipt',
      fileUrl: legacyUrl,
      mimeType: legacyUrl.toLowerCase().includes('.pdf') ? 'application/pdf' : 'image/jpeg',
      fileSize: 0,
      uploadedAt: claim.submittedAt || '',
      uploadedBy: claim.submittedBy || claim.employeeName || ''
    }
  ];
};

const statusBadgeConfig = (status?: string) => {
  const s = String(status || 'PENDING_APPROVAL').toUpperCase();
  if (s === 'PAID') {
    return {
      label: 'PAID',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
  }
  if (s === 'APPROVED') {
    return {
      label: 'APPROVED',
      cls: 'bg-sky-50 text-sky-700 border-sky-200'
    };
  }
  if (s === 'REJECTED') {
    return {
      label: 'REJECTED',
      cls: 'bg-rose-50 text-rose-700 border-rose-200'
    };
  }
  return {
    label: 'PENDING APPROVAL',
    cls: 'bg-amber-50 text-amber-800 border-amber-200'
  };
};

const settlementBadgeConfig = (claim: ExpenseRecord) => {
  const method = String(claim.settlementMethod || 'NONE').toUpperCase();
  if (method === 'PAYROLL') {
    return {
      label: claim.payslipNumber ? `Payroll · ${claim.payslipNumber}` : 'Payroll Settlement',
      cls: 'bg-indigo-50 text-indigo-700 border-indigo-200'
    };
  }
  if (method === 'SEPARATE_PAYMENT') {
    return {
      label: 'Paid Separately',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
  }
  if (String(claim.status || '').toUpperCase() === 'APPROVED') {
    return {
      label: 'Payable (acc-2200)',
      cls: 'bg-slate-100 text-slate-700 border-slate-200'
    };
  }
  return null;
};

export const EmployeeExpenseClaimsView: React.FC<EmployeeExpenseClaimsViewProps> = ({
  employees,
  openSubmitSignal = 0,
  onClaimsChanged,
  onPendingCountChange
}) => {
  const { showToast, triggerRefresh } = useApp();
  const { currentUser, hasPermission } = useAuth();

  const roleUpper = String(currentUser?.role || '').trim().toUpperCase();
  const canReviewClaims =
    ['ADMIN', 'SUPER ADMIN', 'HR MANAGER', 'ACCOUNTANT'].includes(roleUpper) ||
    hasPermission('finance.approve') ||
    hasPermission('hrms.manage');

  const canDisburseDirect =
    ['ADMIN', 'SUPER ADMIN', 'ACCOUNTANT'].includes(roleUpper) ||
    hasPermission('finance.expenses') ||
    hasPermission('finance.approve');

  const [serverMyEmployee, setServerMyEmployee] = useState<{
    employeeId: string;
    authUid?: string;
    employeeCode?: string;
    employeeName?: string;
    department?: string;
    designation?: string;
    email?: string;
    aliasIds?: string[];
  } | null>(null);

  const currentEmployee = useMemo(() => {
    if (!currentUser) return null;
    const uEmail = String(currentUser.email || '').trim().toLowerCase();
    const uName = String(currentUser.name || '').trim().toLowerCase();
    return (
      (serverMyEmployee?.employeeId
        ? employees.find(e => e.id === serverMyEmployee.employeeId)
        : null) ||
      employees.find(e => e.id === currentUser.id || (e as any).authUid === currentUser.id) ||
      employees.find(e => uEmail && String(e.email || '').trim().toLowerCase() === uEmail) ||
      employees.find(e => uName && String(e.name || '').trim().toLowerCase() === uName) ||
      null
    );
  }, [employees, currentUser, serverMyEmployee]);

  const [subTab, setSubTab] = useState<'MY_CLAIMS' | 'APPROVAL_QUEUE' | 'EMPLOYEE_LEDGER'>(() =>
    canReviewClaims ? 'APPROVAL_QUEUE' : 'MY_CLAIMS'
  );
  const [claims, setClaims] = useState<ExpenseRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [projects, setProjects] = useState<SolarProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [employeeFilter, setEmployeeFilter] = useState<string>('');

  // Claim Form Modal State
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingClaim, setEditingClaim] = useState<ExpenseRecord | null>(null);
  const [isSavingClaim, setIsSavingClaim] = useState(false);
  const saveLockRef = useRef(false);
  const [pendingFiles, setPendingFiles] = useState<PendingUploadFile[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<ExpenseClaimAttachment[]>([]);
  const [deletingAttId, setDeletingAttId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [formState, setFormState] = useState({
    employeeId: '',
    expenseDate: getLocalDateYYYYMMDD(),
    category: CLAIM_CATEGORIES[0],
    amount: '',
    paymentMode: 'UPI',
    referenceNo: '',
    projectId: '',
    description: '',
    notes: ''
  });

  // Attachment Preview Modal State
  const [previewState, setPreviewState] = useState<{
    isOpen: boolean;
    claimNumber: string;
    attachments: ExpenseClaimAttachment[];
    activeIndex: number;
    blobUrl: string | null;
    mimeType: string;
    loading: boolean;
    error: string | null;
  }>({
    isOpen: false,
    claimNumber: '',
    attachments: [],
    activeIndex: 0,
    blobUrl: null,
    mimeType: '',
    loading: false,
    error: null
  });
  const activeBlobUrlRef = useRef<string | null>(null);

  // Approve / Reject / Direct Pay / History Modals
  const [approveTarget, setApproveTarget] = useState<{ claim: ExpenseRecord; remarks: string } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<{ claim: ExpenseRecord; reason: string; error: string | null } | null>(null);
  const [payTarget, setPayTarget] = useState<{
    claim: ExpenseRecord;
    bankAccountId: string;
    paidDate: string;
    remarks: string;
    error: string | null;
  } | null>(null);
  const [historyClaim, setHistoryClaim] = useState<ExpenseRecord | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [workspace, banks] = await Promise.all([
        apiClient.getEmployeeExpenseClaimsWorkspace({ scope: canReviewClaims ? 'all' : 'mine' }),
        canDisburseDirect ? apiClient.getAccountingBankAccounts().catch(() => []) : Promise.resolve([])
      ]);
      const fetchedClaims = Array.isArray(workspace.claims) ? workspace.claims : [];
      setClaims(fetchedClaims);
      setServerMyEmployee(workspace.myEmployee || null);
      const pendingCount = Number(
        workspace.summary?.pendingCount ??
          fetchedClaims.filter(c => String(c.status || '').toUpperCase() === 'PENDING_APPROVAL').length
      );
      onPendingCountChange?.(Number.isFinite(pendingCount) ? pendingCount : 0);
      if (Array.isArray(banks)) {
        setBankAccounts(banks.filter((b: BankAccount) => b.isActive !== false));
      }
      setProjects(storageService.getProjects());
    } catch (err: any) {
      setError(err?.message || 'Failed to load employee expense claims from MySQL.');
    } finally {
      setLoading(false);
    }
  }, [canReviewClaims, canDisburseDirect, onPendingCountChange]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Open submit modal when triggered from parent header CTA
  const lastSignalRef = useRef(openSubmitSignal);
  useEffect(() => {
    if (openSubmitSignal > lastSignalRef.current) {
      lastSignalRef.current = openSubmitSignal;
      handleOpenCreateModal();
    }
  }, [openSubmitSignal]);

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (activeBlobUrlRef.current && activeBlobUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

  const syncAfterMutation = async () => {
    await Promise.all([
      loadData(),
      storageService.refreshCollections(['expenses'], { silent: true }).catch(() => {})
    ]);
    triggerRefresh();
    onClaimsChanged?.();
  };

  const handleOpenCreateModal = () => {
    setEditingClaim(null);
    setPendingFiles([]);
    setExistingAttachments([]);
    setFormState({
      employeeId: serverMyEmployee?.employeeId || currentEmployee?.id || currentUser?.id || '',
      expenseDate: getLocalDateYYYYMMDD(),
      category: CLAIM_CATEGORIES[0],
      amount: '',
      paymentMode: 'UPI',
      referenceNo: '',
      projectId: '',
      description: '',
      notes: ''
    });
    setIsFormOpen(true);
  };

  const handleOpenEditModal = (claim: ExpenseRecord) => {
    setEditingClaim(claim);
    setPendingFiles([]);
    setExistingAttachments(getClaimAttachments(claim));
    setFormState({
      employeeId: claim.employeeId || serverMyEmployee?.employeeId || currentEmployee?.id || '',
      expenseDate: claim.expenseDate || claim.date || getLocalDateYYYYMMDD(),
      category: claim.category || CLAIM_CATEGORIES[0],
      amount: claim.amount ? String(claim.amount) : '',
      paymentMode: claim.paymentMode || 'UPI',
      referenceNo: claim.referenceNo || '',
      projectId: claim.projectId || '',
      description: claim.description || claim.notes || '',
      notes: claim.notes && claim.notes !== claim.description ? claim.notes : ''
    });
    setIsFormOpen(true);
  };

  const handleFileSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const accepted: PendingUploadFile[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      const lowerName = file.name.toLowerCase();
      const hasValidExt = ALLOWED_EXTENSIONS.some(ext => lowerName.endsWith(ext));
      const hasValidMime = !file.type || ALLOWED_MIME_TYPES.includes(file.type.toLowerCase());
      if (!hasValidExt || !hasValidMime) {
        showToast(`${file.name}: Only PDF, JPG, and PNG bill receipts are allowed.`, 'error');
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        showToast(`${file.name}: File exceeds maximum 10 MB size limit.`, 'error');
        continue;
      }

      const fileData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
        reader.readAsDataURL(file);
      });

      accepted.push({
        localId: `tmp-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        mimeType: file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
        fileSize: file.size,
        fileData
      });
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    if (accepted.length === 0) return;

    // If editing an existing claim, upload immediately or keep in staged list
    if (editingClaim?.id) {
      setIsSavingClaim(true);
      try {
        let updatedList = existingAttachments;
        for (const item of accepted) {
          const res = await apiClient.uploadExpenseClaimAttachment(editingClaim.id, {
            fileName: item.fileName,
            fileData: item.fileData,
            mimeType: item.mimeType
          });
          updatedList = res.attachments;
        }
        setExistingAttachments(updatedList);
        showToast(`Uploaded ${accepted.length} bill attachment(s).`, 'success');
        await loadData();
      } catch (err: any) {
        showToast(err?.message || 'Failed to upload bill attachment.', 'error');
      } finally {
        setIsSavingClaim(false);
      }
    } else {
      setPendingFiles(prev => [...prev, ...accepted]);
    }
  };

  const handleRemoveExistingAttachment = async (attachmentId: string) => {
    if (!editingClaim?.id) return;
    setDeletingAttId(attachmentId);
    try {
      const res = await apiClient.deleteExpenseClaimAttachment(editingClaim.id, attachmentId);
      setExistingAttachments(res.attachments);
      showToast('Attachment removed.', 'info');
      await loadData();
    } catch (err: any) {
      showToast(err?.message || 'Unable to remove attachment.', 'error');
    } finally {
      setDeletingAttId(null);
    }
  };

  const handleSaveClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current || isSavingClaim) return;
    const numAmount = Number(formState.amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      showToast('Please enter a valid expense amount greater than ₹0.', 'error');
      return;
    }
    if (!formState.description.trim()) {
      showToast('Please enter a clear expense description.', 'error');
      return;
    }

    const chosenEmp =
      employees.find(emp => emp.id === formState.employeeId) ||
      currentEmployee;

    const selectedProject = projects.find(p => p.id === formState.projectId);

    saveLockRef.current = true;
    setIsSavingClaim(true);
    try {
      const payload: any = {
        ...(editingClaim?.id ? { id: editingClaim.id, expenseNumber: editingClaim.expenseNumber } : {}),
        employeeId: chosenEmp?.id || formState.employeeId || serverMyEmployee?.employeeId || currentUser?.id,
        employeeName: chosenEmp?.name || serverMyEmployee?.employeeName || currentUser?.name || '',
        expenseDate: formState.expenseDate,
        date: formState.expenseDate,
        payrollMonth: deriveMonthPrefix(formState.expenseDate),
        category: formState.category.trim() || 'Miscellaneous',
        amount: numAmount,
        paymentMode: formState.paymentMode,
        referenceNo: formState.referenceNo.trim(),
        projectId: formState.projectId || undefined,
        projectCode: selectedProject?.projectCode || undefined,
        description: formState.description.trim(),
        notes: formState.notes.trim() || formState.description.trim(),
        isEmployeeClaim: true,
        expenseType: 'REIMBURSEMENT',
        resubmit: editingClaim?.status === 'REJECTED'
      };

      const savedClaim = await apiClient.saveEmployeeExpenseClaim(payload);
      const savedId = savedClaim?.id || editingClaim?.id;

      if (savedId && pendingFiles.length > 0) {
        for (const f of pendingFiles) {
          await apiClient.uploadExpenseClaimAttachment(savedId, {
            fileName: f.fileName,
            fileData: f.fileData,
            mimeType: f.mimeType
          });
        }
      }

      showToast(
        editingClaim?.status === 'REJECTED'
          ? 'Expense claim updated and resubmitted for approval.'
          : editingClaim
            ? 'Expense claim updated.'
            : 'Expense claim submitted for approval.',
        'success'
      );
      setIsFormOpen(false);
      await syncAfterMutation();
    } catch (err: any) {
      showToast(err?.message || 'Failed to save expense claim.', 'error');
    } finally {
      saveLockRef.current = false;
      setIsSavingClaim(false);
    }
  };

  const loadPreviewAttachment = useCallback(async (att: ExpenseClaimAttachment) => {
    if (activeBlobUrlRef.current && activeBlobUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    setPreviewState(prev => ({ ...prev, loading: true, error: null, blobUrl: null }));
    try {
      const { blobUrl, mimeType } = await apiClient.fetchAuthorizedBlobUrl(att.fileUrl);
      activeBlobUrlRef.current = blobUrl;
      setPreviewState(prev => ({
        ...prev,
        blobUrl,
        mimeType: mimeType || att.mimeType || 'application/octet-stream',
        loading: false,
        error: null
      }));
    } catch (err: any) {
      setPreviewState(prev => ({
        ...prev,
        loading: false,
        error: err?.message || 'Unable to load attachment preview.'
      }));
    }
  }, []);

  const handleOpenAttachmentViewer = async (claim: ExpenseRecord, startIndex = 0) => {
    const attachments = getClaimAttachments(claim);
    if (attachments.length === 0) return;
    const idx = Math.max(0, Math.min(startIndex, attachments.length - 1));
    setPreviewState({
      isOpen: true,
      claimNumber: claim.expenseNumber || claim.id,
      attachments,
      activeIndex: idx,
      blobUrl: null,
      mimeType: attachments[idx].mimeType || '',
      loading: true,
      error: null
    });
    await loadPreviewAttachment(attachments[idx]);
  };

  const handleCloseAttachmentViewer = () => {
    if (activeBlobUrlRef.current && activeBlobUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    setPreviewState({
      isOpen: false,
      claimNumber: '',
      attachments: [],
      activeIndex: 0,
      blobUrl: null,
      mimeType: '',
      loading: false,
      error: null
    });
  };

  const handleSwitchAttachment = async (idx: number) => {
    const att = previewState.attachments[idx];
    if (!att) return;
    setPreviewState(prev => ({ ...prev, activeIndex: idx }));
    await loadPreviewAttachment(att);
  };

  const handleDownloadAttachment = async (att: ExpenseClaimAttachment) => {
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

  const handleConfirmApprove = async () => {
    if (!approveTarget) return;
    setActionBusyId(approveTarget.claim.id);
    try {
      await apiClient.approveEmployeeExpenseClaim(approveTarget.claim.id, approveTarget.remarks.trim());
      showToast(
        `Approved ${approveTarget.claim.expenseNumber || 'expense claim'} and accrued reimbursement liability.`,
        'success'
      );
      setApproveTarget(null);
      await syncAfterMutation();
    } catch (err: any) {
      showToast(err?.message || 'Failed to approve expense claim.', 'error');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    if (!rejectTarget.reason.trim()) {
      setRejectTarget({ ...rejectTarget, error: 'Rejection remarks are mandatory.' });
      return;
    }
    setActionBusyId(rejectTarget.claim.id);
    try {
      await apiClient.rejectEmployeeExpenseClaim(rejectTarget.claim.id, rejectTarget.reason.trim());
      showToast(`Rejected ${rejectTarget.claim.expenseNumber || 'expense claim'}.`, 'info');
      setRejectTarget(null);
      await syncAfterMutation();
    } catch (err: any) {
      setRejectTarget({ ...rejectTarget, error: err?.message || 'Failed to reject expense claim.' });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleOpenPayModal = (claim: ExpenseRecord) => {
    if (String(claim.settlementMethod || '').toUpperCase() === 'PAYROLL') {
      showToast('This claim is linked to monthly payroll and cannot be paid directly.', 'warning');
      return;
    }
    setPayTarget({
      claim,
      bankAccountId: bankAccounts[0]?.id || '',
      paidDate: getLocalDateYYYYMMDD(),
      remarks: `Reimbursement payout for ${claim.expenseNumber}`,
      error: null
    });
  };

  const handleConfirmDirectPay = async () => {
    if (!payTarget) return;
    if (!payTarget.bankAccountId) {
      setPayTarget({ ...payTarget, error: 'Please select a Cash or Bank register for payout.' });
      return;
    }
    setActionBusyId(payTarget.claim.id);
    try {
      await apiClient.payEmployeeExpenseClaim(payTarget.claim.id, {
        bankAccountId: payTarget.bankAccountId,
        paidDate: payTarget.paidDate,
        remarks: payTarget.remarks.trim()
      });
      showToast(`Direct reimbursement recorded for ${payTarget.claim.expenseNumber}.`, 'success');
      setPayTarget(null);
      await syncAfterMutation();
    } catch (err: any) {
      setPayTarget({ ...payTarget, error: err?.message || 'Failed to record reimbursement payment.' });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDeleteClaim = async (claim: ExpenseRecord) => {
    setActionBusyId(claim.id);
    try {
      await apiClient.deleteEmployeeExpenseClaim(claim.id);
      showToast(`Deleted claim ${claim.expenseNumber}.`, 'info');
      await syncAfterMutation();
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete expense claim.', 'error');
    } finally {
      setActionBusyId(null);
    }
  };

  const myAliasIds = useMemo(() => {
    const ids = new Set<string>();
    const add = (val?: string | null) => {
      const s = String(val || '').trim();
      if (s) ids.add(s);
    };
    add(serverMyEmployee?.employeeId);
    add(serverMyEmployee?.authUid);
    add(serverMyEmployee?.employeeCode);
    (serverMyEmployee?.aliasIds || []).forEach(add);
    add(currentEmployee?.id);
    add((currentEmployee as any)?.authUid);
    add(currentEmployee?.employeeCode);
    add(currentUser?.id);
    add(currentUser?.employeeId);
    return ids;
  }, [serverMyEmployee, currentEmployee, currentUser]);

  const isClaimMine = useCallback(
    (c: ExpenseRecord) => {
      if (!currentUser) return false;
      const empId = String(c.employeeId || '').trim();
      if (empId && myAliasIds.has(empId)) return true;
      const subId = String((c as any).submittedById || '').trim();
      if (subId && myAliasIds.has(subId)) return true;
      if (!canReviewClaims) return true; // Backend already strictly isolates GET /expense-claims for self
      return false;
    },
    [currentUser, myAliasIds, canReviewClaims]
  );

  const myClaims = useMemo(() => claims.filter(isClaimMine), [claims, isClaimMine]);

  const scopedClaims = useMemo(() => {
    return subTab === 'MY_CLAIMS' ? myClaims : claims;
  }, [subTab, myClaims, claims]);

  const stats = useMemo(() => {
    const source = subTab === 'MY_CLAIMS' ? myClaims : claims;
    let pendingCount = 0;
    let pendingAmt = 0;
    let approvedUnpaidCount = 0;
    let approvedUnpaidAmt = 0;
    let payrollPaidCount = 0;
    let payrollPaidAmt = 0;
    let separatePaidCount = 0;
    let separatePaidAmt = 0;

    for (const c of source) {
      const amt = Number(c.amount || 0);
      const st = String(c.status || 'PENDING_APPROVAL').toUpperCase();
      const sm = String(c.settlementMethod || 'NONE').toUpperCase();
      if (st === 'PENDING_APPROVAL') {
        pendingCount += 1;
        pendingAmt += amt;
      } else if (st === 'APPROVED') {
        approvedUnpaidCount += 1;
        approvedUnpaidAmt += amt;
      } else if (st === 'PAID') {
        if (sm === 'PAYROLL') {
          payrollPaidCount += 1;
          payrollPaidAmt += amt;
        } else {
          separatePaidCount += 1;
          separatePaidAmt += amt;
        }
      }
    }

    return {
      pendingCount,
      pendingAmt,
      approvedUnpaidCount,
      approvedUnpaidAmt,
      payrollPaidCount,
      payrollPaidAmt,
      separatePaidCount,
      separatePaidAmt
    };
  }, [subTab, myClaims, claims]);

  const globalPendingCount = useMemo(
    () => claims.filter(c => String(c.status || '').toUpperCase() === 'PENDING_APPROVAL').length,
    [claims]
  );

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    claims.forEach(c => {
      const m = c.payrollMonth || deriveMonthPrefix(c.expenseDate || c.date);
      if (m) set.add(m);
    });
    return Array.from(set).sort().reverse();
  }, [claims]);

  const filteredClaims = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return scopedClaims
      .filter(c => {
        if (statusFilter !== 'ALL' && String(c.status || '').toUpperCase() !== statusFilter) {
          return false;
        }
        if (monthFilter) {
          const m = c.payrollMonth || deriveMonthPrefix(c.expenseDate || c.date);
          if (m !== monthFilter) return false;
        }
        if (subTab === 'APPROVAL_QUEUE' && employeeFilter && c.employeeId !== employeeFilter) {
          return false;
        }
        if (q) {
          const hay = [
            c.expenseNumber,
            c.employeeName,
            c.category,
            c.description,
            c.notes,
            c.referenceNo,
            c.payslipNumber
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Pending approval first on approval queue, then newest date
        if (subTab === 'APPROVAL_QUEUE') {
          const ap = String(a.status || '').toUpperCase() === 'PENDING_APPROVAL' ? 0 : 1;
          const bp = String(b.status || '').toUpperCase() === 'PENDING_APPROVAL' ? 0 : 1;
          if (ap !== bp) return ap - bp;
        }
        const da = String(b.expenseDate || b.date || '');
        const db = String(a.expenseDate || a.date || '');
        if (da !== db) return da.localeCompare(db);
        return String(b.submittedAt || '').localeCompare(String(a.submittedAt || ''));
      });
  }, [scopedClaims, statusFilter, monthFilter, employeeFilter, searchTerm, subTab]);

  // Employee-wise ledger summary
  const employeeLedgerRows = useMemo(() => {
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

    for (const c of claims) {
      const empId = c.employeeId || 'UNKNOWN';
      const emp = employees.find(e => e.id === empId || (e as any).authUid === empId || e.employeeCode === empId);
      const existing = map.get(empId) || {
        employeeId: empId,
        employeeName: emp?.name || c.employeeName || 'Employee',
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
      const amt = Number(c.amount || 0);
      const st = String(c.status || 'PENDING_APPROVAL').toUpperCase();
      const sm = String(c.settlementMethod || 'NONE').toUpperCase();
      existing.claimCount += 1;
      existing.submittedTotal += amt;
      if (st === 'PENDING_APPROVAL') existing.pendingAmount += amt;
      else if (st === 'APPROVED') existing.approvedUnpaidAmount += amt;
      else if (st === 'REJECTED') existing.rejectedAmount += amt;
      else if (st === 'PAID') {
        if (sm === 'PAYROLL') existing.paidViaPayrollAmount += amt;
        else existing.paidSeparatelyAmount += amt;
      }
      map.set(empId, existing);
    }

    return Array.from(map.values()).sort((a, b) => b.approvedUnpaidAmount - a.approvedUnpaidAmount || b.submittedTotal - a.submittedTotal);
  }, [claims, employees]);

  const activeAttachment = previewState.attachments[previewState.activeIndex];
  const isActivePdf =
    previewState.mimeType.toLowerCase().includes('pdf') ||
    Boolean(activeAttachment?.fileName?.toLowerCase().endsWith('.pdf'));

  return (
    <div className="space-y-4">
      {/* Summary Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Pending Approval</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-xl font-black text-slate-900 font-mono tabular-nums">
            ₹{formatINR(stats.pendingAmt)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {stats.pendingCount} claim{stats.pendingCount === 1 ? '' : 's'} awaiting review
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Approved Unpaid Liability</span>
            <Wallet className="w-4 h-4 text-sky-600" />
          </div>
          <div className="mt-1.5 text-xl font-black text-sky-700 font-mono tabular-nums">
            ₹{formatINR(stats.approvedUnpaidAmt)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {stats.approvedUnpaidCount} claim{stats.approvedUnpaidCount === 1 ? '' : 's'} accrued in acc-2200
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Paid via Payroll</span>
            <Building2 className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-1.5 text-xl font-black text-indigo-700 font-mono tabular-nums">
            ₹{formatINR(stats.payrollPaidAmt)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {stats.payrollPaidCount} claim{stats.payrollPaidCount === 1 ? '' : 's'} settled in payslips
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Paid Separately</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-xl font-black text-emerald-700 font-mono tabular-nums">
            ₹{formatINR(stats.separatePaidAmt)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {stats.separatePaidCount} direct cash/bank payout{stats.separatePaidCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Sub-view Bar & Primary Action */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 md:pb-0">
          {canReviewClaims && (
            <button
              type="button"
              onClick={() => setSubTab('APPROVAL_QUEUE')}
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                subTab === 'APPROVAL_QUEUE'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>Approval Queue</span>
              {globalPendingCount > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold tabular-nums ${
                    subTab === 'APPROVAL_QUEUE' ? 'bg-amber-500 text-white' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {globalPendingCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setEmployeeFilter('');
              setSubTab('MY_CLAIMS');
            }}
            className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'MY_CLAIMS'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <span>My Submitted Claims</span>
            <span
              className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                subTab === 'MY_CLAIMS' ? 'bg-slate-700 text-slate-100' : 'bg-white text-slate-600'
              }`}
            >
              {myClaims.length}
            </span>
          </button>

          {canReviewClaims && (
            <button
              type="button"
              onClick={() => setSubTab('EMPLOYEE_LEDGER')}
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                subTab === 'EMPLOYEE_LEDGER'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Employee-wise Ledger
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-2 text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer shrink-0"
            title="Refresh expense claims"
            aria-label="Refresh expense claims"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg shadow-2xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Submit Expense Claim</span>
          </button>
        </div>
      </div>

      {/* Filters Bar (for claims tables) */}
      {subTab !== 'EMPLOYEE_LEDGER' && (
        <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search voucher #, employee, category, description, or reference..."
              className="w-full min-h-[44px] sm:min-h-0 pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-amber-500"
            />
          </div>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-0 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING_APPROVAL">Pending Approval</option>
            <option value="APPROVED">Approved (Unpaid)</option>
            <option value="PAID">Paid / Reimbursed</option>
            <option value="REJECTED">Rejected</option>
          </select>

          <select
            value={monthFilter}
            onChange={e => setMonthFilter(e.target.value)}
            className="min-h-[44px] sm:min-h-0 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
          >
            <option value="">All Months</option>
            {availableMonths.map(m => (
              <option key={m} value={m}>
                {formatPayrollMonthLabel(m)} ({m})
              </option>
            ))}
          </select>

          {subTab === 'APPROVAL_QUEUE' && (
            <select
              value={employeeFilter}
              onChange={e => setEmployeeFilter(e.target.value)}
              className="min-h-[44px] sm:min-h-0 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700 w-full sm:max-w-[200px]"
            >
              <option value="">All Employees</option>
              {employees.map(emp => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-rose-800 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="min-h-[44px] sm:min-h-0 px-3 py-1.5 bg-rose-600 text-white text-xs font-bold rounded-lg cursor-pointer self-end sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {/* Employee-wise Ledger Sub-view */}
      {subTab === 'EMPLOYEE_LEDGER' ? (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Employee-wise Reimbursement & Liability Ledger
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Tap any employee to inspect itemized claims, bills, and payroll/bank settlement vouchers.
              </p>
            </div>
          </div>

          {/* Mobile Card List (< md) */}
          <div className="md:hidden divide-y divide-slate-100">
            {employeeLedgerRows.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                No employee expense claims recorded yet.
              </div>
            ) : (
              employeeLedgerRows.map(row => (
                <button
                  key={row.employeeId}
                  type="button"
                  onClick={() => {
                    setEmployeeFilter(row.employeeId);
                    setSubTab('APPROVAL_QUEUE');
                  }}
                  className="w-full text-left p-4 hover:bg-amber-50/40 transition-colors space-y-2.5 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-xs text-slate-900 truncate">{row.employeeName}</div>
                      <div className="text-[11px] text-slate-500 font-mono truncate">
                        {row.employeeCode || row.employeeId}
                        {row.department ? ` · ${row.department}` : ''}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold font-mono tabular-nums shrink-0">
                      {row.claimCount} claim{row.claimCount === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="text-[10px] font-sans uppercase font-bold text-slate-400 block">Submitted</span>
                      <span className="font-bold text-slate-900">₹{formatINR(row.submittedTotal)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-sans uppercase font-bold text-sky-600 block">Approved Unpaid</span>
                      <span className="font-bold text-sky-700">₹{formatINR(row.approvedUnpaidAmount)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-sans uppercase font-bold text-amber-600 block">Pending</span>
                      <span className="text-amber-700">₹{formatINR(row.pendingAmount)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-sans uppercase font-bold text-emerald-600 block">Settled</span>
                      <span className="text-emerald-700">
                        ₹{formatINR(row.paidViaPayrollAmount + row.paidSeparatelyAmount)}
                      </span>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-3 text-center">Claims</th>
                  <th className="py-2.5 px-3 text-right">Total Submitted</th>
                  <th className="py-2.5 px-3 text-right">Pending Approval</th>
                  <th className="py-2.5 px-3 text-right">Approved Unpaid (acc-2200)</th>
                  <th className="py-2.5 px-3 text-right">Paid via Payroll</th>
                  <th className="py-2.5 px-3 text-right">Paid Separately</th>
                  <th className="py-2.5 px-4 text-right">Rejected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {employeeLedgerRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No employee expense claims recorded yet.
                    </td>
                  </tr>
                ) : (
                  employeeLedgerRows.map(row => (
                    <tr
                      key={row.employeeId}
                      onClick={() => {
                        setEmployeeFilter(row.employeeId);
                        setSubTab('APPROVAL_QUEUE');
                      }}
                      className="hover:bg-amber-50/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{row.employeeName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {row.employeeCode || row.employeeId}
                          {row.department ? ` · ${row.department}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-700">
                        {row.claimCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        ₹{formatINR(row.submittedTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                        ₹{formatINR(row.pendingAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-sky-700">
                        ₹{formatINR(row.approvedUnpaidAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                        ₹{formatINR(row.paidViaPayrollAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                        ₹{formatINR(row.paidSeparatelyAmount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600">
                        ₹{formatINR(row.rejectedAmount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Claims Table (Approval Queue / My Claims) */
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
              <span>Loading expense claims...</span>
            </div>
          ) : filteredClaims.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <Receipt className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <div className="text-sm font-bold text-slate-700">No Expense Claims Found</div>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                {subTab === 'MY_CLAIMS'
                  ? 'Submit your travel, fuel, or site reimbursement bills with PDF/JPG/PNG receipts to start the approval workflow.'
                  : 'No expense claims match your active filters.'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (< md) */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredClaims.map(claim => {
                  const stBadge = statusBadgeConfig(claim.status);
                  const smBadge = settlementBadgeConfig(claim);
                  const statusUpper = String(claim.status || 'PENDING_APPROVAL').toUpperCase();
                  const settlementUpper = String(claim.settlementMethod || 'NONE').toUpperCase();
                  const attList = getClaimAttachments(claim);
                  const submittedLabel = formatSubmittedDate(claim.submittedAt || claim.createdAt);
                  const isMine = isClaimMine(claim);
                  const canEditThis =
                    (statusUpper === 'PENDING_APPROVAL' || statusUpper === 'REJECTED') &&
                    (isMine || canReviewClaims) &&
                    settlementUpper !== 'PAYROLL';
                  const canDeleteThis =
                    statusUpper !== 'PAID' &&
                    settlementUpper !== 'PAYROLL' &&
                    (isMine || canReviewClaims);
                  const busy = actionBusyId === claim.id;

                  return (
                    <div key={claim.id} className="p-4 space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-slate-900 truncate">
                            {claim.expenseNumber || claim.id}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                            Exp: {claim.expenseDate || claim.date} · {formatPayrollMonthLabel(claim.payrollMonth || deriveMonthPrefix(claim.expenseDate || claim.date))}
                          </div>
                          {submittedLabel && (
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              Submitted: {submittedLabel}
                            </div>
                          )}
                          {subTab === 'APPROVAL_QUEUE' && (
                            <div className="text-[11px] font-semibold text-slate-800 mt-1">
                              {claim.employeeName || 'Employee'}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono tabular-nums text-sm font-black text-slate-900">
                            ₹{formatINR(claim.amount)}
                          </div>
                          <span className={`inline-block mt-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${stBadge.cls}`}>
                            {stBadge.label}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="font-semibold text-slate-800">{claim.category}</div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {claim.description || claim.notes}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 font-mono">
                          <span>{claim.paymentMode || 'UPI'}</span>
                          {claim.referenceNo && <span>Ref: {claim.referenceNo}</span>}
                          {claim.projectCode && <span>Proj: {claim.projectCode}</span>}
                        </div>
                        {smBadge && (
                          <div className="pt-0.5">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${smBadge.cls}`}>
                              {smBadge.label}
                            </span>
                          </div>
                        )}
                        {statusUpper === 'REJECTED' && claim.rejectionReason && (
                          <div className="mt-1 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
                            <span className="font-bold">Rejected:</span> {claim.rejectionReason}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {attList.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleOpenAttachmentViewer(claim, 0)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer tabular-nums"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>{attList.length} Bill{attList.length > 1 ? 's' : ''}</span>
                          </button>
                        )}

                        {canReviewClaims && statusUpper === 'PENDING_APPROVAL' && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setApproveTarget({ claim, remarks: '' })}
                              className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setRejectTarget({ claim, reason: '', error: null })}
                              className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </>
                        )}

                        {canDisburseDirect &&
                          statusUpper === 'APPROVED' &&
                          settlementUpper !== 'PAYROLL' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleOpenPayModal(claim)}
                              className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Pay Now
                            </button>
                          )}

                        <button
                          type="button"
                          onClick={() => setHistoryClaim(claim)}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                          aria-label="View approval history"
                        >
                          <History className="w-4 h-4" />
                        </button>

                        {canEditThis && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleOpenEditModal(claim)}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                            aria-label="Edit claim"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        )}

                        {canDeleteThis && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteClaim(claim)}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                            aria-label="Delete claim"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (>= md) */}
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-2.5 px-4">Voucher & Date</th>
                    {subTab === 'APPROVAL_QUEUE' && <th className="py-2.5 px-3">Employee</th>}
                    <th className="py-2.5 px-3">Category & Details</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 text-center">Bills</th>
                    <th className="py-2.5 px-3">Status & Settlement</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredClaims.map(claim => {
                    const stBadge = statusBadgeConfig(claim.status);
                    const smBadge = settlementBadgeConfig(claim);
                    const statusUpper = String(claim.status || 'PENDING_APPROVAL').toUpperCase();
                    const settlementUpper = String(claim.settlementMethod || 'NONE').toUpperCase();
                    const attList = getClaimAttachments(claim);
                    const submittedLabel = formatSubmittedDate(claim.submittedAt || claim.createdAt);
                    const isMine = isClaimMine(claim);
                    const canEditThis =
                      (statusUpper === 'PENDING_APPROVAL' || statusUpper === 'REJECTED') &&
                      (isMine || canReviewClaims) &&
                      settlementUpper !== 'PAYROLL';
                    const canDeleteThis =
                      statusUpper !== 'PAID' &&
                      settlementUpper !== 'PAYROLL' &&
                      (isMine || canReviewClaims);
                    const busy = actionBusyId === claim.id;

                    return (
                      <tr key={claim.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900">
                            {claim.expenseNumber || claim.id}
                          </div>
                          <div className="text-[11px] text-slate-600 font-mono mt-0.5">
                            Exp: {claim.expenseDate || claim.date}
                          </div>
                          {submittedLabel && (
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              Submitted: {submittedLabel}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Cycle: {formatPayrollMonthLabel(claim.payrollMonth || deriveMonthPrefix(claim.expenseDate || claim.date))}
                          </div>
                        </td>

                        {subTab === 'APPROVAL_QUEUE' && (
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">
                              {claim.employeeName || 'Employee'}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {employees.find(e => e.id === claim.employeeId)?.employeeCode || claim.employeeId || '—'}
                            </div>
                          </td>
                        )}

                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-semibold text-slate-800">{claim.category}</div>
                          <div className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">
                            {claim.description || claim.notes}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-slate-500 font-mono">
                            <span>{claim.paymentMode || 'UPI'}</span>
                            {claim.referenceNo && <span>Ref: {claim.referenceNo}</span>}
                            {claim.projectCode && <span>Proj: {claim.projectCode}</span>}
                          </div>
                          {statusUpper === 'REJECTED' && claim.rejectionReason && (
                            <div className="mt-1.5 px-2 py-1 rounded bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
                              <span className="font-bold">Rejected:</span> {claim.rejectionReason}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="font-mono tabular-nums font-bold text-slate-900">
                            ₹{formatINR(claim.amount)}
                          </div>
                          {(claim.approvalJournalEntryId || claim.journalEntryId) && (
                            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                              {claim.journalEntryId || claim.approvalJournalEntryId}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {attList.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => handleOpenAttachmentViewer(claim, 0)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                              title="Preview uploaded bill attachments"
                            >
                              <Paperclip className="w-3 h-3" />
                              <span className="font-mono">{attList.length}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">None</span>
                          )}
                        </td>

                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wider ${stBadge.cls}`}
                          >
                            {stBadge.label}
                          </span>
                          {smBadge && (
                            <div className="mt-1">
                              <span
                                className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${smBadge.cls}`}
                              >
                                {smBadge.label}
                              </span>
                            </div>
                          )}
                          {claim.reviewedBy && (
                            <div className="text-[10px] text-slate-400 mt-1">
                              By {claim.reviewedBy}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            {canReviewClaims && statusUpper === 'PENDING_APPROVAL' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setApproveTarget({ claim, remarks: '' })}
                                  className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  title="Approve claim & accrue liability"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setRejectTarget({ claim, reason: '', error: null })}
                                  className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  title="Reject claim with remarks"
                                >
                                  Reject
                                </button>
                              </>
                            )}

                            {canDisburseDirect &&
                              statusUpper === 'APPROVED' &&
                              settlementUpper !== 'PAYROLL' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleOpenPayModal(claim)}
                                  className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  title="Reimburse directly via Cash / Bank"
                                >
                                  Pay Now
                                </button>
                              )}

                            <button
                              type="button"
                              onClick={() => setHistoryClaim(claim)}
                              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              title="View approval history & journal timeline"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>

                            {canEditThis && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleOpenEditModal(claim)}
                                className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                title={statusUpper === 'REJECTED' ? 'Edit & Resubmit' : 'Edit Claim'}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {canDeleteThis && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteClaim(claim)}
                                className="p-1.5 rounded border border-slate-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Delete Claim"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Submit / Edit / Resubmit Expense Claim Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {editingClaim
                    ? editingClaim.status === 'REJECTED'
                      ? `Edit & Resubmit Claim (${editingClaim.expenseNumber})`
                      : `Edit Expense Claim (${editingClaim.expenseNumber})`
                    : 'Submit Employee Expense Claim'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Attach supporting PDF/JPG/PNG bills. Approved claims accrue for payroll or direct payout.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveClaim} className="p-5 overflow-y-auto space-y-4">
              {editingClaim?.status === 'REJECTED' && editingClaim.rejectionReason && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  <div className="font-bold">Previous Rejection Reason</div>
                  <div className="mt-0.5">{editingClaim.rejectionReason}</div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Employee *</label>
                  {canReviewClaims && !editingClaim ? (
                    <select
                      required
                      value={formState.employeeId}
                      onChange={e => setFormState(prev => ({ ...prev, employeeId: e.target.value }))}
                      className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                    >
                      <option value="">Select Employee</option>
                      {employees.map(emp => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name} ({emp.employeeCode})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      readOnly
                      value={
                        employees.find(e => e.id === formState.employeeId)?.name ||
                        serverMyEmployee?.employeeName ||
                        currentEmployee?.name ||
                        currentUser?.name ||
                        'Current Employee'
                      }
                      className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-slate-700 font-semibold"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Expense Date *{' '}
                    <span className="font-normal text-slate-500">
                      (Payroll Cycle: {formatPayrollMonthLabel(deriveMonthPrefix(formState.expenseDate))})
                    </span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formState.expenseDate}
                    onChange={e => setFormState(prev => ({ ...prev, expenseDate: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Expense Category *</label>
                  <select
                    value={formState.category}
                    onChange={e => setFormState(prev => ({ ...prev, category: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    {CLAIM_CATEGORIES.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Claim Amount (₹) *</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={formState.amount}
                    onChange={e => setFormState(prev => ({ ...prev, amount: e.target.value }))}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Payment Mode *</label>
                  <select
                    value={formState.paymentMode}
                    onChange={e => setFormState(prev => ({ ...prev, paymentMode: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    {PAYMENT_MODES.map(pm => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    UPI / Transaction Reference
                  </label>
                  <input
                    type="text"
                    value={formState.referenceNo}
                    onChange={e => setFormState(prev => ({ ...prev, referenceNo: e.target.value }))}
                    placeholder="e.g. UPI/UTR/Receipt #..."
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Project Allocation (Optional)
                  </label>
                  <select
                    value={formState.projectId}
                    onChange={e => setFormState(prev => ({ ...prev, projectId: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    <option value="">General / Overhead (No Project)</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.projectCode} — {p.customerName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Expense Description *</label>
                <textarea
                  rows={2}
                  required
                  value={formState.description}
                  onChange={e => setFormState(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="Describe purpose, site visit location, or purchased items..."
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Additional Remarks</label>
                <input
                  type="text"
                  value={formState.notes}
                  onChange={e => setFormState(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="Optional notes for HR / Finance verification..."
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              {/* Multi-file Bill / Receipt Upload */}
              <div className="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-800">
                      Supporting Bills / Receipts (PDF, JPG, PNG)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Attach multiple bills or invoices up to 10 MB per file.
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Add Bills</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={handleFileSelection}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* Existing uploaded attachments (edit mode) */}
                {existingAttachments.length > 0 && (
                  <div className="space-y-1.5">
                    {existingAttachments.map((att, idx) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="truncate font-medium text-slate-800">{att.fileName}</span>
                          <span className="text-[10px] text-slate-400 font-mono shrink-0">
                            {formatFileSize(att.fileSize)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {editingClaim && (
                            <button
                              type="button"
                              onClick={() => handleOpenAttachmentViewer({ ...editingClaim, attachments: existingAttachments }, idx)}
                              className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                              title="Preview"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={deletingAttId === att.id}
                            onClick={() => handleRemoveExistingAttachment(att.id)}
                            className="p-1 text-rose-600 hover:text-rose-700 cursor-pointer"
                            title="Delete attachment"
                          >
                            {deletingAttId === att.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Pending files staged before submit */}
                {pendingFiles.length > 0 && (
                  <div className="space-y-1.5">
                    {pendingFiles.map(file => (
                      <div
                        key={file.localId}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-amber-50/70 border border-amber-200 rounded-lg text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Paperclip className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span className="truncate font-medium text-slate-800">{file.fileName}</span>
                          <span className="text-[10px] text-slate-500 font-mono shrink-0">
                            {formatFileSize(file.fileSize)} · ready to upload
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingFiles(prev => prev.filter(p => p.localId !== file.localId))
                          }
                          className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingClaim}
                  className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg shadow-2xs cursor-pointer disabled:opacity-50"
                >
                  {isSavingClaim && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingClaim?.status === 'REJECTED'
                      ? 'Save & Resubmit for Approval'
                      : editingClaim
                        ? 'Save Changes'
                        : 'Submit Expense Claim'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bill / Attachment Preview Modal */}
      {previewState.isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Bill Attachments · {previewState.claimNumber}
                </h3>
                {activeAttachment && (
                  <p className="text-[11px] text-slate-500 font-mono">
                    {activeAttachment.fileName} ({formatFileSize(activeAttachment.fileSize)})
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {activeAttachment && (
                  <button
                    type="button"
                    onClick={() => handleDownloadAttachment(activeAttachment)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCloseAttachmentViewer}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {previewState.attachments.length > 1 && (
              <div className="px-4 py-2 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto bg-slate-50/50">
                {previewState.attachments.map((att, idx) => (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => handleSwitchAttachment(idx)}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                      idx === previewState.activeIndex
                        ? 'bg-amber-500 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {att.fileName}
                  </button>
                ))}
              </div>
            )}

            <div className="p-4 flex-1 overflow-auto bg-slate-100 flex items-center justify-center min-h-[360px]">
              {previewState.loading ? (
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                  <span>Loading secure bill preview...</span>
                </div>
              ) : previewState.error ? (
                <div className="text-center text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-4">
                  {previewState.error}
                </div>
              ) : previewState.blobUrl ? (
                isActivePdf ? (
                  <iframe
                    src={previewState.blobUrl}
                    title={activeAttachment?.fileName || 'PDF Bill Preview'}
                    className="w-full h-[65vh] rounded-lg border border-slate-200 bg-white"
                  />
                ) : (
                  <img
                    src={previewState.blobUrl}
                    alt={activeAttachment?.fileName || 'Expense Receipt'}
                    className="max-w-full max-h-[65vh] object-contain rounded-lg border border-slate-200 bg-white shadow-xs"
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Approve Confirmation Modal */}
      {approveTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">
                Approve Expense Claim ({approveTarget.claim.expenseNumber})
              </h3>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Employee</span>
                  <span className="font-bold text-slate-900">{approveTarget.claim.employeeName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Category</span>
                  <span className="font-semibold text-slate-800">{approveTarget.claim.category}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Approved Amount</span>
                  <span className="font-mono font-black text-emerald-700">
                    ₹{formatINR(approveTarget.claim.amount)}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-600">
                Approving posts an expense accrual entry (Dr Expense Ledger / Cr Employee Reimbursement Payable acc-2200) and makes this claim eligible for Payroll or Direct Payout.
              </p>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Approval Remarks (Optional)</label>
                <textarea
                  rows={2}
                  value={approveTarget.remarks}
                  onChange={e => setApproveTarget({ ...approveTarget, remarks: e.target.value })}
                  placeholder="Verified against attached bill..."
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>
              <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setApproveTarget(null)}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusyId === approveTarget.claim.id}
                  onClick={handleConfirmApprove}
                  className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {actionBusyId === approveTarget.claim.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Confirm Approval</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal (Mandatory Remarks) */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-black text-rose-700">
                Reject Expense Claim ({rejectTarget.claim.expenseNumber})
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Rejected claims are excluded from payroll and ledger postings. The employee can edit and resubmit with updated bills.
              </p>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Rejection Reason / Remarks *
                </label>
                <textarea
                  rows={3}
                  required
                  value={rejectTarget.reason}
                  onChange={e => setRejectTarget({ ...rejectTarget, reason: e.target.value, error: null })}
                  placeholder="Specify why the claim is rejected (e.g. missing GST bill, duplicate receipt)..."
                  className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
                {rejectTarget.error && (
                  <p className="text-[11px] text-rose-600 font-semibold mt-1">{rejectTarget.error}</p>
                )}
              </div>
              <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusyId === rejectTarget.claim.id || !rejectTarget.reason.trim()}
                  onClick={handleConfirmReject}
                  className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {actionBusyId === rejectTarget.claim.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Confirm Rejection</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Direct Payout Modal */}
      {payTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">
                Direct Reimbursement Payout ({payTarget.claim.expenseNumber})
              </h3>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs overflow-y-auto">
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between">
                <span className="font-semibold text-sky-900">{payTarget.claim.employeeName}</span>
                <span className="font-mono font-black text-sky-800 tabular-nums">
                  ₹{formatINR(payTarget.claim.amount)}
                </span>
              </div>
              <p className="text-[11px] text-slate-600">
                Clears Employee Reimbursement Liability (Dr acc-2200) against the selected Cash/Bank register and excludes this claim from future payroll runs.
              </p>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Cash / Bank Account *</label>
                <select
                  value={payTarget.bankAccountId}
                  onChange={e => setPayTarget({ ...payTarget, bankAccountId: e.target.value, error: null })}
                  className="w-full min-h-[44px] sm:min-h-0 text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">Select Bank / Cash Register</option>
                  {bankAccounts.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.accountName} ({b.bankName}) · Bal ₹{formatINR(b.currentBalance)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Payout Date *</label>
                <input
                  type="date"
                  value={payTarget.paidDate}
                  onChange={e => setPayTarget({ ...payTarget, paidDate: e.target.value })}
                  className="w-full min-h-[44px] sm:min-h-0 text-xs border border-slate-200 rounded-lg px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Payment Reference / Notes</label>
                <input
                  type="text"
                  value={payTarget.remarks}
                  onChange={e => setPayTarget({ ...payTarget, remarks: e.target.value })}
                  className="w-full min-h-[44px] sm:min-h-0 text-xs border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              {payTarget.error && (
                <div className="text-[11px] text-rose-600 font-semibold">{payTarget.error}</div>
              )}

              <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusyId === payTarget.claim.id}
                  onClick={handleConfirmDirectPay}
                  className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {actionBusyId === payTarget.claim.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Record Payout</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Audit & Approval History Modal */}
      {historyClaim && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-2xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Audit & Settlement Trail · {historyClaim.expenseNumber}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {historyClaim.employeeName} · ₹{formatINR(historyClaim.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryClaim(null)}
                className="p-1 text-slate-500 hover:bg-slate-200 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px]">
                <div>
                  <span className="text-slate-500 block">Accrual Journal (acc-2200)</span>
                  <span className="font-bold text-slate-900">
                    {historyClaim.approvalJournalEntryId || 'Not accrued yet'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Settlement Voucher</span>
                  <span className="font-bold text-slate-900">
                    {historyClaim.payslipNumber
                      ? `Payroll ${historyClaim.payslipNumber}`
                      : historyClaim.journalEntryId || 'Unsettled'}
                  </span>
                </div>
              </div>

              {(historyClaim.approvalHistory || []).length === 0 ? (
                <div className="text-center py-6 text-slate-500">
                  No timeline events recorded yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(historyClaim.approvalHistory || []).map((ev, idx) => (
                    <div
                      key={`${ev.timestamp}-${idx}`}
                      className="p-3 rounded-xl border border-slate-200 bg-white space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-bold uppercase tracking-wider">
                          {ev.action}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {ev.timestamp ? new Date(ev.timestamp).toLocaleString('en-IN') : ''}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-800">
                        {ev.actorName}
                        {ev.actorRole ? ` (${ev.actorRole})` : ''}
                      </div>
                      {ev.remarks && <div className="text-[11px] text-slate-600">{ev.remarks}</div>}
                      {ev.journalEntryId && (
                        <div className="text-[10px] font-mono text-indigo-700">
                          Journal Ref: {ev.journalEntryId}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
