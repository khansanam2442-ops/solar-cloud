import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Employee,
  Payslip,
  AdditionalExpenseItem,
  DeductionItem,
  AttendanceRecord,
  BankAccount,
  ExpenseClaimAttachment,
  ExpenseRecord,
  PayslipExpenseReimbursementItem
} from '../../types/solar';
import { storageService } from '../../services/storage';
import { apiClient } from '../../services/apiClient';
import { attendanceBelongsToEmployee } from '../../utils/employeeMatching';
import {
  X,
  FileText,
  Save,
  Plus,
  Trash2,
  Lock,
  Clock,
  Receipt,
  MinusCircle,
  AlertCircle,
  Sparkles,
  Calculator,
  Calendar,
  Building,
  Briefcase,
  DollarSign,
  CheckCircle2,
  Fuel,
  Gauge,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Image as ImageIcon,
  Paperclip,
  Eye,
  Download,
  Landmark,
  Loader2
} from 'lucide-react';
import {
  MONTH_NAMES,
  getCurrentSalaryMonth,
  getYearGroupedSalaryPeriods,
  getAvailableYears,
  parseSalaryMonth,
  formatSalaryMonth
} from '../../utils/payrollPeriods';

interface PayslipGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (payslip: Payslip) => void | Promise<void>;
  employee: Employee | null;
  existingPayslip?: Payslip | null;
  allEmployees: Employee[];
  initialMonth?: string;
  attendanceLogs?: AttendanceRecord[];
}

interface EditableExpenseItem {
  id: string;
  description: string;
  amount: number | string;
}

interface EditableDeductionItem {
  id: string;
  description: string;
  amount: number | string;
}

const COMMON_EXPENSE_PRESETS = [
  'Sanand Site Allowance',
  'Travel & Fuel Reimbursement',
  'Food & Outstation Allowance',
  'Tools & PPE Safety Reimbursement',
  'Mobile & Internet Reimbursement',
  'Field Performance Incentive'
];

const COMMON_DEDUCTION_PRESETS = [
  'Provident Fund (PF Employee)',
  'TDS Income Tax Withholding',
  'Professional Tax (PT)',
  'Advance Salary Recovery',
  'Unpaid Leave Deduction',
  'Loan Recovery'
];

export const PayslipGeneratorModal: React.FC<PayslipGeneratorModalProps> = ({
  isOpen,
  onClose,
  onSave,
  employee: initialEmployee,
  existingPayslip,
  allEmployees,
  initialMonth,
  attendanceLogs
}) => {
  const isEditing = Boolean(existingPayslip);
  const defaultCurrentMonth = useMemo(() => getCurrentSalaryMonth(), []);

  // Settings
  const settings = storageService.getSettings();
  const currencySymbol = settings.currencySymbol || '₹';

  // Selected employee state (in case user opened modal directly)
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(
    initialEmployee?.id || existingPayslip?.employeeId || allEmployees[0]?.id || ''
  );

  const currentEmployee = useMemo(() => {
    return allEmployees.find(e => e.id === selectedEmployeeId) || initialEmployee || allEmployees[0];
  }, [allEmployees, selectedEmployeeId, initialEmployee]);

  // Form states: defaults to dynamic current month and year (e.g. October 2026) or existing payslip / initialMonth
  const [salaryMonth, setSalaryMonth] = useState<string>(
    existingPayslip?.month || initialMonth || defaultCurrentMonth
  );
  const [status, setStatus] = useState<Payslip['status']>('GENERATED');
  const [paymentMode, setPaymentMode] = useState<Payslip['paymentMode']>('NEFT/RTGS Bank Transfer');
  const [bankReferenceNo, setBankReferenceNo] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  // Payroll period calculations & multi-year options (all 12 months & previous/current/future years)
  const parsedPeriod = useMemo(() => parseSalaryMonth(salaryMonth), [salaryMonth]);
  const yearGroups = useMemo(() => getYearGroupedSalaryPeriods(), []);
  const availableYears = useMemo(() => getAvailableYears(), []);

  // Overtime states (store as number | string to allow fluid decimal typing)
  const [overtimeType, setOvertimeType] = useState<'CALCULATED' | 'DIRECT'>('CALCULATED');
  const [overtimeHours, setOvertimeHours] = useState<number | string>(0);
  const [overtimeRatePerHour, setOvertimeRatePerHour] = useState<number | string>(0);
  const [isOvertimeRateManuallyEdited, setIsOvertimeRateManuallyEdited] = useState<boolean>(false);
  const [directOvertimeAmount, setDirectOvertimeAmount] = useState<number | string>(0);
  const [allowancesAmount, setAllowancesAmount] = useState<number | string>(0);
  const [tdsAmount, setTdsAmount] = useState<number | string>(0);
  const [bankAccountId, setBankAccountId] = useState<string>('');
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);

  // Employee Expense Claims state (auto-fetched from MySQL)
  const [allExpenseClaims, setAllExpenseClaims] = useState<ExpenseRecord[]>([]);
  const [loadingClaims, setLoadingClaims] = useState(false);
  const [selectedClaimIds, setSelectedClaimIds] = useState<string[]>([]);
  const [claimPreviewState, setClaimPreviewState] = useState<{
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
  const claimBlobRef = useRef<string | null>(null);

  // Additional expenses
  const [additionalExpenses, setAdditionalExpenses] = useState<EditableExpenseItem[]>([]);

  // Deductions
  const [deductions, setDeductions] = useState<EditableDeductionItem[]>([]);

  // Daily Fuel / Mileage Sync state
  const [reimbursementRatePerKm, setReimbursementRatePerKm] = useState<number | string>(5.0);
  const [isViewingFuelBreakdown, setIsViewingFuelBreakdown] = useState<boolean>(false);
  const [fuelPreviewModalImg, setFuelPreviewModalImg] = useState<{ url: string; title: string } | null>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [storageSyncTick, setStorageSyncTick] = useState(0);

  useEffect(() => {
    const handleStorageUpdate = () => setStorageSyncTick(t => t + 1);
    window.addEventListener('solarpulse_storage_updated', handleStorageUpdate);
    return () => window.removeEventListener('solarpulse_storage_updated', handleStorageUpdate);
  }, []);

  useEffect(() => {
    return () => {
      if (claimBlobRef.current && claimBlobRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(claimBlobRef.current);
        claimBlobRef.current = null;
      }
    };
  }, []);

  // Fetch approved expense claims & active bank accounts whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoadingClaims(true);
    Promise.all([
      apiClient.getEmployeeExpenseClaims({ scope: 'all' }).catch(() => []),
      apiClient.getAccountingBankAccounts().catch(() => [])
    ])
      .then(([claimsData, banksData]) => {
        if (!active) return;
        setAllExpenseClaims(Array.isArray(claimsData) ? claimsData : []);
        const activeBanks = Array.isArray(banksData)
          ? banksData.filter((b: BankAccount) => b.isActive !== false)
          : [];
        setBankAccounts(activeBanks);
        setBankAccountId(prev => prev || activeBanks[0]?.id || '');
      })
      .finally(() => {
        if (active) setLoadingClaims(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  // Track modal open/session state to initialize form without resetting on user dropdown selection
  const prevSessionRef = useRef<{
    isOpen: boolean;
    payslipId?: string;
    initialEmpId?: string;
  }>({ isOpen: false });

  // Month attendance logs matching currentEmployee and salaryMonth (robustly matches YYYY-MM across all date formats)
  const monthAttendanceLogs = useMemo(() => {
    if (!currentEmployee || !salaryMonth) return [];
    const prefix = parsedPeriod.prefix; // e.g. "2026-10"

    const allAttendance = (attendanceLogs && attendanceLogs.length > 0)
      ? attendanceLogs
      : storageService.getAttendance();

    return allAttendance.filter(a => {
      const isEmp = attendanceBelongsToEmployee(a, currentEmployee);
      if (!isEmp) return false;
      if (!prefix) return true;

      const rawDate = a.date || (a as any).attendanceDate || (a as any).createdAt || '';
      const iso = String(rawDate).split('T')[0];
      if (iso.startsWith(prefix)) return true;

      try {
        const d = new Date(rawDate);
        if (!isNaN(d.getTime())) {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          if (`${y}-${m}` === prefix) return true;
        }
      } catch {}

      return false;
    });
  }, [currentEmployee, salaryMonth, parsedPeriod.prefix, isOpen, attendanceLogs, storageSyncTick]);

  const fuelAttendanceRecords = useMemo(() => {
    return monthAttendanceLogs.filter(a => {
      if (!a.fuelExpense) return false;
      let km = Number(a.fuelExpense.totalKmDriven);
      if (isNaN(km) || km <= 0) {
        const init = Number(a.fuelExpense.initialOdometerReading);
        const fin = Number(a.fuelExpense.finalOdometerReading);
        if (!isNaN(init) && !isNaN(fin) && fin >= init) {
          km = Math.round((fin - init) * 10) / 10;
        } else {
          return false;
        }
      }
      if (km <= 0) return false;
      // Strictly include ONLY HR-approved fuel claims (Pending & Rejected are excluded)
      return String(a.fuelExpense.approvalStatus || 'PENDING').toUpperCase() === 'APPROVED';
    });
  }, [monthAttendanceLogs]);

  const excludedFuelSummary = useMemo(() => {
    let pendingCount = 0;
    let pendingKm = 0;
    let rejectedCount = 0;
    let rejectedKm = 0;
    monthAttendanceLogs.forEach(a => {
      if (!a.fuelExpense) return;
      let km = Number(a.fuelExpense.totalKmDriven);
      if (isNaN(km) || km <= 0) {
        const init = Number(a.fuelExpense.initialOdometerReading);
        const fin = Number(a.fuelExpense.finalOdometerReading);
        if (!isNaN(init) && !isNaN(fin) && fin >= init) {
          km = Math.round((fin - init) * 10) / 10;
        } else {
          km = 0;
        }
      }
      if (km <= 0) return;
      const st = String(a.fuelExpense.approvalStatus || 'PENDING').toUpperCase();
      if (st === 'REJECTED') {
        rejectedCount += 1;
        rejectedKm += km;
      } else if (st !== 'APPROVED') {
        pendingCount += 1;
        pendingKm += km;
      }
    });
    return {
      pendingCount,
      pendingKm: Math.round(pendingKm * 10) / 10,
      rejectedCount,
      rejectedKm: Math.round(rejectedKm * 10) / 10
    };
  }, [monthAttendanceLogs]);

  const totalFuelKmInMonth = useMemo(() => {
    return Math.round(
      fuelAttendanceRecords.reduce((sum, a) => {
        let km = Number(a.fuelExpense?.totalKmDriven) || 0;
        if (km <= 0) {
          const init = Number(a.fuelExpense?.initialOdometerReading);
          const fin = Number(a.fuelExpense?.finalOdometerReading);
          if (!isNaN(init) && !isNaN(fin) && fin >= init) {
            km = fin - init;
          }
        }
        return sum + km;
      }, 0) * 10
    ) / 10;
  }, [fuelAttendanceRecords]);

  // Duplicate reimbursement detection: check if another payslip for this employee and month already exists and reimbursed fuel
  const duplicateReimbursementInfo = useMemo(() => {
    if (!currentEmployee || !salaryMonth) return null;
    const allPayslips = storageService.getPayslips();
    const otherPayslip = allPayslips.find(p =>
      p &&
      p.id !== existingPayslip?.id &&
      (p.employeeId === currentEmployee.id ||
        (p.employeeCode && currentEmployee.employeeCode && p.employeeCode.trim().toUpperCase() === currentEmployee.employeeCode.trim().toUpperCase())) &&
      (p.month || '').trim().toLowerCase() === salaryMonth.trim().toLowerCase()
    );

    if (otherPayslip) {
      const fuelItem = (otherPayslip.additionalExpenses || []).find(e =>
        e.description.toLowerCase().includes('fuel') || e.description.toLowerCase().includes('mileage')
      );
      return {
        hasOtherPayslip: true,
        alreadyReimbursedInOther: Boolean(fuelItem),
        otherPayslipNumber: otherPayslip.payslipNumber || otherPayslip.id,
        otherPayslipStatus: otherPayslip.status,
        reimbursedAmount: fuelItem ? fuelItem.amount : 0
      };
    }
    return null;
  }, [currentEmployee, salaryMonth, existingPayslip, isOpen, storageSyncTick]);

  // Suggested default hourly rate based on base salary: base / 26 working days / 8 hours
  const suggestedHourlyRate = useMemo(() => {
    if (!currentEmployee) return 200;
    const rate = Math.round((Number(currentEmployee.salaryMonthly) || 0) / (26 * 8));
    return Math.max(rate, 100);
  }, [currentEmployee]);

  // Handle employee change in create mode: update selected employee and suggested overtime rate (if not manually edited)
  const handleEmployeeChange = (newEmpId: string) => {
    setSelectedEmployeeId(newEmpId);

    if (!isEditing && !isOvertimeRateManuallyEdited) {
      const newEmp = allEmployees.find(e => e.id === newEmpId);
      if (newEmp) {
        const newRate = Math.max(Math.round((Number(newEmp.salaryMonthly) || 0) / (26 * 8)), 100);
        setOvertimeRatePerHour(newRate);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) {
      prevSessionRef.current = { isOpen: false };
      return;
    }

    const prev = prevSessionRef.current;
    const isNewlyOpened = !prev.isOpen;
    const isDifferentPayslip = existingPayslip?.id !== prev.payslipId;
    const isDifferentInitialEmp = initialEmployee?.id !== prev.initialEmpId;

    // Only re-initialize if the modal was just opened or opened for a different payslip / initial employee
    if (isNewlyOpened || isDifferentPayslip || isDifferentInitialEmp) {
      prevSessionRef.current = {
        isOpen: true,
        payslipId: existingPayslip?.id,
        initialEmpId: initialEmployee?.id
      };

      if (existingPayslip) {
        setSelectedEmployeeId(existingPayslip.employeeId);
        setSalaryMonth(existingPayslip.month || initialMonth || defaultCurrentMonth);
        setStatus(existingPayslip.status || 'GENERATED');
        setPaymentMode(existingPayslip.paymentMode || 'NEFT/RTGS Bank Transfer');
        setBankReferenceNo(existingPayslip.bankReferenceNo || '');
        setNotes(existingPayslip.notes || '');

        setOvertimeType(existingPayslip.overtimeType || 'CALCULATED');
        setOvertimeHours(existingPayslip.overtimeHours ?? 0);

        const matchedEmp = allEmployees.find(e => e.id === existingPayslip.employeeId);
        const defaultRate = matchedEmp ? Math.max(Math.round((Number(matchedEmp.salaryMonthly) || 0) / (26 * 8)), 100) : 200;
        setOvertimeRatePerHour(existingPayslip.overtimeRatePerHour ?? defaultRate);
        setIsOvertimeRateManuallyEdited(existingPayslip.overtimeRatePerHour !== undefined);
        setDirectOvertimeAmount(existingPayslip.overtimeAmount ?? 0);
        setAllowancesAmount(existingPayslip.allowancesAmount ?? 0);
        setTdsAmount(existingPayslip.tdsAmount ?? 0);
        setBankAccountId(existingPayslip.bankAccountId || '');
        setSelectedClaimIds(
          Array.isArray(existingPayslip.expenseReimbursements)
            ? existingPayslip.expenseReimbursements.map(r => r.claimId)
            : []
        );

        setAdditionalExpenses(
          existingPayslip.additionalExpenses && existingPayslip.additionalExpenses.length > 0
            ? existingPayslip.additionalExpenses.map(item => ({ ...item }))
            : []
        );

        setDeductions(
          existingPayslip.deductions && existingPayslip.deductions.length > 0
            ? existingPayslip.deductions.map(item => ({ ...item }))
            : []
        );
      } else {
        const defaultEmp = initialEmployee || allEmployees[0];
        const targetEmpId = defaultEmp?.id || '';
        setSelectedEmployeeId(targetEmpId);
        setSalaryMonth(initialMonth || defaultCurrentMonth);
        setStatus('GENERATED');
        setPaymentMode('NEFT/RTGS Bank Transfer');
        setBankReferenceNo('');
        setNotes('');

        setOvertimeType('CALCULATED');
        setOvertimeHours(0);

        const matchedEmp = allEmployees.find(e => e.id === targetEmpId);
        const defaultRate = matchedEmp ? Math.max(Math.round((Number(matchedEmp.salaryMonthly) || 0) / (26 * 8)), 100) : 200;
        setOvertimeRatePerHour(defaultRate);
        setIsOvertimeRateManuallyEdited(false);
        setDirectOvertimeAmount(0);
        setAllowancesAmount(0);
        setTdsAmount(0);
        setSelectedClaimIds([]);

        // Clean empty rows by default or 1 starter row
        setAdditionalExpenses([]);
        setDeductions([
          { id: `ded-${Date.now()}-1`, description: 'Provident Fund (PF Employee)', amount: 1800 }
        ]);
      }
      setErrors({});
    }
  }, [isOpen, existingPayslip, initialEmployee, allEmployees]);

  // Keep selectedEmployeeId valid if allEmployees changes while modal is open
  useEffect(() => {
    if (!isOpen || existingPayslip) return;
    if (selectedEmployeeId && !allEmployees.some(e => e.id === selectedEmployeeId)) {
      setSelectedEmployeeId(allEmployees[0]?.id || '');
    }
  }, [isOpen, existingPayslip, allEmployees, selectedEmployeeId]);

  // Automatically sync verified daily fuel logs into additionalExpenses whenever available
  useEffect(() => {
    if (!isOpen || !currentEmployee) return;

    if (totalFuelKmInMonth > 0 && !duplicateReimbursementInfo?.alreadyReimbursedInOther) {
      const rateNum = parseFloat(String(reimbursementRatePerKm)) || 5.0;
      const autoAmount = Math.round(totalFuelKmInMonth * rateNum * 100) / 100;
      const autoDesc = `Daily Fuel & Mileage Reimbursement (${totalFuelKmInMonth} km @ ${currencySymbol}${rateNum}/km)`;

      setAdditionalExpenses(prev => {
        const fuelIdx = prev.findIndex(item =>
          item.description.toLowerCase().includes('fuel') ||
          item.description.toLowerCase().includes('mileage') ||
          item.id.includes('fuel')
        );

        if (fuelIdx >= 0) {
          const existing = prev[fuelIdx];
          if (existing.description !== autoDesc || Number(existing.amount) !== autoAmount) {
            const next = [...prev];
            next[fuelIdx] = {
              ...existing,
              description: autoDesc,
              amount: autoAmount
            };
            return next;
          }
          return prev;
        } else {
          return [
            ...prev,
            {
              id: `exp-fuel-auto-${currentEmployee.id}`,
              description: autoDesc,
              amount: autoAmount
            }
          ];
        }
      });
    } else if (totalFuelKmInMonth === 0 && !existingPayslip) {
      setAdditionalExpenses(prev => prev.filter(item => !item.id.startsWith('exp-fuel-auto-')));
    }
  }, [
    totalFuelKmInMonth,
    reimbursementRatePerKm,
    currentEmployee?.id,
    salaryMonth,
    isOpen,
    existingPayslip,
    duplicateReimbursementInfo?.alreadyReimbursedInOther,
    currencySymbol
  ]);

  // Employee Expense Claims classification for currentEmployee & parsedPeriod.prefix
  const claimsPartition = useMemo(() => {
    if (!currentEmployee) {
      return {
        eligible: [] as ExpenseRecord[],
        currentMonthEligible: [] as ExpenseRecord[],
        otherMonthEligible: [] as ExpenseRecord[],
        blockedSettled: [] as ExpenseRecord[],
        excludedPendingCount: 0,
        excludedPendingAmt: 0,
        excludedRejectedCount: 0,
        excludedRejectedAmt: 0
      };
    }

    const prefix = parsedPeriod.prefix;
    const empAliasSet = new Set(
      [currentEmployee.id, (currentEmployee as any).authUid, currentEmployee.employeeCode]
        .map(v => String(v || '').trim())
        .filter(Boolean)
    );
    const empClaims = allExpenseClaims.filter(c => {
      if (!c) return false;
      const cEmpId = String(c.employeeId || '').trim();
      if (cEmpId && empAliasSet.has(cEmpId)) return true;
      if (
        !cEmpId &&
        c.employeeName &&
        currentEmployee.name &&
        c.employeeName.trim().toLowerCase() === currentEmployee.name.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    });

    const eligible: ExpenseRecord[] = [];
    const currentMonthEligible: ExpenseRecord[] = [];
    const otherMonthEligible: ExpenseRecord[] = [];
    const blockedSettled: ExpenseRecord[] = [];
    let excludedPendingCount = 0;
    let excludedPendingAmt = 0;
    let excludedRejectedCount = 0;
    let excludedRejectedAmt = 0;

    for (const c of empClaims) {
      const st = String(c.status || 'PENDING_APPROVAL').toUpperCase();
      const sm = String(c.settlementMethod || 'NONE').toUpperCase();
      const claimMonth = c.payrollMonth || String(c.expenseDate || c.date || '').slice(0, 7);
      const linkedHere = Boolean(existingPayslip?.id && c.payslipId === existingPayslip.id);
      const linkedElsewhere = Boolean(c.payslipId && c.payslipId !== existingPayslip?.id);

      if (linkedHere) {
        eligible.push(c);
        currentMonthEligible.push(c);
        continue;
      }

      if (st === 'PENDING_APPROVAL') {
        if (!prefix || claimMonth === prefix) {
          excludedPendingCount += 1;
          excludedPendingAmt += Number(c.amount || 0);
        }
        continue;
      }

      if (st === 'REJECTED') {
        if (!prefix || claimMonth === prefix) {
          excludedRejectedCount += 1;
          excludedRejectedAmt += Number(c.amount || 0);
        }
        continue;
      }

      if (sm === 'SEPARATE_PAYMENT' || st === 'PAID' || linkedElsewhere) {
        if (!prefix || claimMonth === prefix || linkedElsewhere) {
          blockedSettled.push(c);
        }
        continue;
      }

      if (st === 'APPROVED') {
        eligible.push(c);
        if (!prefix || claimMonth === prefix) {
          currentMonthEligible.push(c);
        } else {
          otherMonthEligible.push(c);
        }
      }
    }

    return {
      eligible,
      currentMonthEligible,
      otherMonthEligible,
      blockedSettled,
      excludedPendingCount,
      excludedPendingAmt,
      excludedRejectedCount,
      excludedRejectedAmt
    };
  }, [allExpenseClaims, currentEmployee, parsedPeriod.prefix, existingPayslip?.id]);

  // Auto-select APPROVED unsettled claims matching the selected employee & payroll month in create mode
  useEffect(() => {
    if (!isOpen || !currentEmployee) return;
    if (existingPayslip) {
      const linked = claimsPartition.eligible
        .filter(
          c =>
            c.payslipId === existingPayslip.id ||
            (existingPayslip.expenseReimbursements || []).some(r => r.claimId === c.id)
        )
        .map(c => c.id);
      if (linked.length > 0) {
        setSelectedClaimIds(linked);
      }
    } else {
      setSelectedClaimIds(claimsPartition.currentMonthEligible.map(c => c.id));
    }
  }, [
    isOpen,
    currentEmployee?.id,
    parsedPeriod.prefix,
    existingPayslip?.id,
    claimsPartition.eligible.length,
    claimsPartition.currentMonthEligible.length
  ]);

  const selectedExpenseClaims = useMemo(() => {
    const idSet = new Set(selectedClaimIds);
    return claimsPartition.eligible.filter(c => idSet.has(c.id));
  }, [claimsPartition.eligible, selectedClaimIds]);

  const totalExpenseReimbursements = useMemo(() => {
    return (
      Math.round(
        selectedExpenseClaims.reduce((sum, c) => sum + (Number(c.amount) || 0), 0) * 100
      ) / 100
    );
  }, [selectedExpenseClaims]);

  // Real-time calculations with support for exact float / decimal values
  const fixedBaseSalary = currentEmployee ? (Number(currentEmployee.salaryMonthly) || 0) : 0;

  const numOvertimeHours = parseFloat(String(overtimeHours)) || 0;
  const numOvertimeRate = parseFloat(String(overtimeRatePerHour)) || 0;
  const numDirectOvertime = parseFloat(String(directOvertimeAmount)) || 0;
  const numAllowances = Math.max(0, Math.round((parseFloat(String(allowancesAmount)) || 0) * 100) / 100);
  const numTds = Math.max(0, Math.round((parseFloat(String(tdsAmount)) || 0) * 100) / 100);

  const effectiveOvertimeSalary =
    overtimeType === 'CALCULATED'
      ? Math.round(numOvertimeHours * numOvertimeRate * 100) / 100
      : Math.round(numDirectOvertime * 100) / 100;

  const totalAdditionalExpenses = Math.round(
    additionalExpenses.reduce(
      (sum, item) => sum + (parseFloat(String(item.amount)) || 0),
      0
    ) * 100
  ) / 100;

  const customDeductionsTotal = Math.round(
    deductions.reduce(
      (sum, item) => sum + (parseFloat(String(item.amount)) || 0),
      0
    ) * 100
  ) / 100;

  const totalDeductions = Math.round((customDeductionsTotal + numTds) * 100) / 100;

  // Transparent calculation rules:
  // Gross Earnings = Fixed Base Salary + Overtime Salary + Allowances + Total Additional Expenses + Approved Expense Claim Reimbursements
  // Net Pay = Gross Earnings - Total Deductions (Custom Deductions + TDS)
  const grossEarnings =
    Math.round(
      (fixedBaseSalary +
        effectiveOvertimeSalary +
        numAllowances +
        totalAdditionalExpenses +
        totalExpenseReimbursements) *
        100
    ) / 100;
  const netPay = Math.max(0, Math.round((grossEarnings - totalDeductions) * 100) / 100);

  const formatCurrency = (val: number | string | undefined | null) => {
    if (val === undefined || val === null || val === '') return '0';
    const num = Number(val);
    if (isNaN(num)) return '0';
    return num.toLocaleString('en-IN', {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  };

  if (!isOpen || !currentEmployee) return null;

  // Handlers for Additional Expenses
  const handleAddExpense = (presetDesc?: string) => {
    setAdditionalExpenses(prev => [
      ...prev,
      {
        id: `exp-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        description: presetDesc || '',
        amount: ''
      }
    ]);
  };

  const handleUpdateExpense = (id: string, field: 'description' | 'amount', value: string | number) => {
    setAdditionalExpenses(prev =>
      prev.map(item => (item.id === id ? { ...item, [field]: value } : item))
    );
  };

  const handleRemoveExpense = (id: string) => {
    setAdditionalExpenses(prev => prev.filter(item => item.id !== id));
  };

  const handleSyncFuelReimbursement = () => {
    if (totalFuelKmInMonth <= 0) return;

    const rateNum = parseFloat(String(reimbursementRatePerKm)) || 0;
    const amount = Math.round(totalFuelKmInMonth * rateNum * 100) / 100;
    const desc = `Daily Fuel & Mileage Reimbursement (${totalFuelKmInMonth} km @ ${currencySymbol}${rateNum}/km)`;

    setAdditionalExpenses(prev => {
      const existingIndex = prev.findIndex(item =>
        item.description.toLowerCase().includes('fuel') ||
        item.description.toLowerCase().includes('mileage')
      );

      if (existingIndex >= 0) {
        const copy = [...prev];
        copy[existingIndex] = {
          ...copy[existingIndex],
          description: desc,
          amount
        };
        return copy;
      } else {
        return [
          ...prev,
          {
            id: `exp-fuel-${Date.now()}`,
            description: desc,
            amount
          }
        ];
      }
    });
  };

  // Handlers for Deductions
  const handleAddDeduction = (presetDesc?: string) => {
    setDeductions(prev => [
      ...prev,
      {
        id: `ded-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        description: presetDesc || '',
        amount: ''
      }
    ]);
  };

  const handleUpdateDeduction = (id: string, field: 'description' | 'amount', value: string | number) => {
    setDeductions(prev =>
      prev.map(item => (item.id === id ? { ...item, [field]: value } : item))
    );
  };

  const handleRemoveDeduction = (id: string) => {
    setDeductions(prev => prev.filter(item => item.id !== id));
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!salaryMonth.trim()) {
      newErrors.salaryMonth = 'Salary period / month is required.';
    }

    if (overtimeType === 'CALCULATED') {
      if (numOvertimeHours < 0) newErrors.overtimeHours = 'Overtime hours cannot be negative.';
      if (numOvertimeRate < 0) newErrors.overtimeRatePerHour = 'Overtime rate cannot be negative.';
    } else {
      if (numDirectOvertime < 0) newErrors.directOvertimeAmount = 'Overtime amount cannot be negative.';
    }

    // Check that any added expense item has a description
    for (const exp of additionalExpenses) {
      const amt = parseFloat(String(exp.amount)) || 0;
      if (!exp.description.trim() && amt > 0) {
        newErrors.expenses = 'All additional expense line items must have a description.';
        break;
      }
      if (amt < 0) {
        newErrors.expenses = 'Expense amounts must be positive numbers.';
        break;
      }
    }

    // Check that any added deduction has a description
    for (const ded of deductions) {
      const amt = parseFloat(String(ded.amount)) || 0;
      if (!ded.description.trim() && amt > 0) {
        newErrors.deductions = 'All deduction line items must have a description.';
        break;
      }
      if (amt < 0) {
        newErrors.deductions = 'Deduction amounts must be positive numbers.';
        break;
      }
    }

    if (status === 'PAID' && bankAccounts.length > 0 && !bankAccountId) {
      newErrors.bankAccountId = 'Select the Cash/Bank register used to disburse this paid salary.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const toggleClaimSelection = (claimId: string) => {
    setSelectedClaimIds(prev =>
      prev.includes(claimId) ? prev.filter(id => id !== claimId) : [...prev, claimId]
    );
  };

  const loadClaimAttachmentPreview = async (att: ExpenseClaimAttachment) => {
    if (claimBlobRef.current && claimBlobRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(claimBlobRef.current);
      claimBlobRef.current = null;
    }
    setClaimPreviewState(prev => ({ ...prev, loading: true, error: null, blobUrl: null }));
    try {
      const { blobUrl, mimeType } = await apiClient.fetchAuthorizedBlobUrl(att.fileUrl);
      claimBlobRef.current = blobUrl;
      setClaimPreviewState(prev => ({
        ...prev,
        blobUrl,
        mimeType: mimeType || att.mimeType || 'application/octet-stream',
        loading: false,
        error: null
      }));
    } catch (err: any) {
      setClaimPreviewState(prev => ({
        ...prev,
        loading: false,
        error: err?.message || 'Unable to load attachment preview.'
      }));
    }
  };

  const handleOpenClaimAttachments = async (claim: ExpenseRecord) => {
    const atts = Array.isArray(claim.attachments) ? claim.attachments : [];
    if (atts.length === 0) return;
    setClaimPreviewState({
      isOpen: true,
      claimNumber: claim.expenseNumber || claim.id,
      attachments: atts,
      activeIndex: 0,
      blobUrl: null,
      mimeType: atts[0].mimeType || '',
      loading: true,
      error: null
    });
    await loadClaimAttachmentPreview(atts[0]);
  };

  const handleCloseClaimAttachments = () => {
    if (claimBlobRef.current && claimBlobRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(claimBlobRef.current);
      claimBlobRef.current = null;
    }
    setClaimPreviewState({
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !validate()) return;

    setIsSubmitting(true);
    try {
      const payslipId = existingPayslip
        ? existingPayslip.id
        : `pay-${salaryMonth.replace(/\s+/g, '').toLowerCase()}-${currentEmployee.id}`;

      const payslipNum = existingPayslip
        ? existingPayslip.payslipNumber
        : `PAY-${salaryMonth.replace(/\s+/g, '').toUpperCase()}-${currentEmployee.employeeCode}`;

      // Filter out blank empty rows with zero amounts and preserve full float precision
      const cleanExpenses: AdditionalExpenseItem[] = additionalExpenses
        .filter(e => e.description.trim().length > 0 && (parseFloat(String(e.amount)) || 0) > 0)
        .map(e => ({
          id: e.id,
          description: e.description.trim(),
          amount: Math.round((parseFloat(String(e.amount)) || 0) * 100) / 100
        }));

      const cleanDeductions: DeductionItem[] = deductions
        .filter(d => d.description.trim().length > 0 && (parseFloat(String(d.amount)) || 0) > 0)
        .map(d => ({
          id: d.id,
          description: d.description.trim(),
          amount: Math.round((parseFloat(String(d.amount)) || 0) * 100) / 100
        }));

      const cleanReimbursements: PayslipExpenseReimbursementItem[] = selectedExpenseClaims.map(c => ({
        claimId: c.id,
        expenseNumber: c.expenseNumber || c.id,
        expenseDate: c.expenseDate || c.date || '',
        category: c.category || 'Reimbursement',
        description: c.description || c.notes || '',
        amount: Math.round((Number(c.amount) || 0) * 100) / 100,
        attachmentCount: Array.isArray(c.attachments) ? c.attachments.length : 0,
        approvalJournalEntryId: c.approvalJournalEntryId
      }));

      const finalPayslip: Payslip & { expenseClaimIds?: string[] } = {
        id: payslipId,
        payslipNumber: payslipNum,
        employeeId: currentEmployee.id,
        employeeCode: currentEmployee.employeeCode,
        employeeName: currentEmployee.name,
        department: currentEmployee.department,
        designation: currentEmployee.designation,
        month: salaryMonth,
        year: parsedPeriod.year,
        generatedDate: existingPayslip?.generatedDate || new Date().toISOString().slice(0, 10),

        // Fixed base salary from employee - strictly read-only, employee record remains untouched!
        baseSalary: fixedBaseSalary,

        // Variable overtime & allowances
        overtimeType,
        overtimeHours: overtimeType === 'CALCULATED' ? numOvertimeHours : undefined,
        overtimeRatePerHour: overtimeType === 'CALCULATED' ? numOvertimeRate : undefined,
        overtimeAmount: effectiveOvertimeSalary,
        allowancesAmount: numAllowances,

        // Approved employee expense claims & manual additional expenses
        expenseReimbursements: cleanReimbursements,
        totalExpenseReimbursements,
        expenseClaimIds: cleanReimbursements.map(r => r.claimId),
        additionalExpenses: cleanExpenses,
        totalAdditionalExpenses,

        // Deductions & TDS
        deductions: cleanDeductions,
        tdsAmount: numTds,
        totalDeductions,

        // Transparent calculations
        grossEarnings,
        netPay,

        status,
        paymentDate: status === 'PAID' ? existingPayslip?.paymentDate || new Date().toISOString().slice(0, 10) : undefined,
        paymentMode,
        bankAccountId: status === 'PAID' ? bankAccountId || undefined : existingPayslip?.bankAccountId,
        bankReferenceNo: bankReferenceNo.trim() || undefined,
        journalEntryId: existingPayslip?.journalEntryId,
        notes: notes.trim() || undefined
      };

      // Save primary payslip first to confirm MySQL persistence
      await onSave(finalPayslip);

      // Tag eligible attendance fuel records with payslip reimbursement tracking
      if (fuelAttendanceRecords.length > 0) {
        await Promise.all(
          fuelAttendanceRecords.map(att => {
            const init = Number(att.fuelExpense?.initialOdometerReading);
            const fin = Number(att.fuelExpense?.finalOdometerReading);
            const computedKm =
              Number(att.fuelExpense?.totalKmDriven) > 0
                ? Number(att.fuelExpense?.totalKmDriven)
                : !isNaN(init) && !isNaN(fin) && fin >= init
                  ? Math.round((fin - init) * 10) / 10
                  : 0;
            const updatedAtt: AttendanceRecord = {
              ...att,
              reimbursedInPayslipId: payslipId,
              reimbursementStatus: 'REIMBURSED',
              fuelExpense: att.fuelExpense
                ? {
                    ...att.fuelExpense,
                    totalKmDriven: computedKm || att.fuelExpense.totalKmDriven,
                    approvalStatus: att.fuelExpense.approvalStatus || 'APPROVED'
                  }
                : undefined
            };
            return storageService.saveAttendanceRecordAsync(updatedAtt);
          })
        );
      }

      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save payslip to MySQL. Please try again.';
      setErrors(prev => ({ ...prev, form: msg }));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="payslip-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in"
    >
      <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50/90">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800 shadow-2xs">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h2 id="payslip-modal-title" className="font-bold text-base text-slate-900">
                {isEditing ? `Edit Payslip: ${existingPayslip?.payslipNumber}` : 'Generate Monthly Payslip & Salary Voucher'}
              </h2>
              <p className="text-[11px] text-slate-500">
                Configure fixed base earnings, variable overtime, site reimbursements, and statutory deductions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6 overflow-y-auto flex-1">
          {Object.keys(errors).length > 0 && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Please check the required fields:</p>
                <ul className="list-disc list-inside mt-1 space-y-0.5 text-rose-700">
                  {Object.values(errors).map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Section 1: Employee Details & Salary Period */}
          <div className="bg-slate-50/80 rounded-xl p-4 border border-slate-200/80 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Building className="w-4 h-4 text-amber-600" />
                <span>Employee & Payroll Period</span>
              </span>
              <span className="text-[11px] text-slate-500 font-medium">
                Cycle: <strong className="text-slate-800">{salaryMonth}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
              {/* Employee Selection */}
              <div className="lg:col-span-6">
                <label htmlFor="employee-select" className="block text-[11px] font-bold text-slate-700 mb-1">
                  Employee Details
                </label>
                {!isEditing && allEmployees.length > 1 ? (
                  <select
                    id="employee-select"
                    aria-label="Select Employee"
                    value={selectedEmployeeId}
                    onChange={e => handleEmployeeChange(e.target.value)}
                    className="w-full text-xs font-semibold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-amber-500"
                  >
                    {allEmployees.map(emp => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.employeeCode}) — {emp.designation} [{emp.department}]
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex items-center justify-between p-2.5 bg-white border border-slate-200 rounded-xl">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-800 font-bold text-xs flex items-center justify-center shrink-0">
                        {currentEmployee.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-bold text-xs text-slate-900">{currentEmployee.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {currentEmployee.employeeCode} • {currentEmployee.designation} ({currentEmployee.department})
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {currentEmployee.status}
                    </span>
                  </div>
                )}
              </div>

              {/* Salary Period / Month */}
              <div className="lg:col-span-6 space-y-1.5">
                <label htmlFor="salary-period-select" className="block text-[11px] font-bold text-slate-700 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-amber-600" />
                    <span>Select Salary Period / Month <span className="text-rose-500">*</span></span>
                  </span>
                  <span className="text-[10px] font-bold text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-md border border-amber-300">
                    Selected: {salaryMonth}
                  </span>
                </label>

                {/* Primary All-12-Months & Multi-Year Dropdown */}
                <select
                  id="salary-period-select"
                  aria-label="Select Salary Period / Month"
                  value={salaryMonth}
                  onChange={e => setSalaryMonth(e.target.value)}
                  className="w-full text-xs font-bold border border-slate-300 rounded-xl p-2.5 bg-white text-slate-800 focus:ring-2 focus:ring-amber-500 shadow-2xs cursor-pointer"
                >
                  {yearGroups.map(group => (
                    <optgroup key={group.year} label={group.groupLabel}>
                      {group.options.map(opt => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>

                {/* Secondary Quick Month (Jan–Dec) & Year Combinator */}
                <div className="p-2 bg-slate-100/80 rounded-xl border border-slate-200 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label htmlFor="quick-month-select" className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Month (Jan–Dec)
                    </label>
                    <select
                      id="quick-month-select"
                      aria-label="Quick Select Month"
                      value={parsedPeriod.month}
                      onChange={e => setSalaryMonth(formatSalaryMonth(e.target.value, parsedPeriod.year))}
                      className="w-full text-xs font-semibold border border-slate-300 rounded-lg py-1.5 px-2 bg-white text-slate-800 focus:ring-2 focus:ring-amber-500 cursor-pointer"
                    >
                      {MONTH_NAMES.map(m => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="quick-year-select" className="block text-[10px] font-bold text-slate-500 mb-0.5">
                      Year (Previous, Current, Future)
                    </label>
                    <select
                      id="quick-year-select"
                      aria-label="Quick Select Year"
                      value={parsedPeriod.year}
                      onChange={e => setSalaryMonth(formatSalaryMonth(parsedPeriod.month, Number(e.target.value)))}
                      className="w-full text-xs font-semibold border border-slate-300 rounded-lg py-1.5 px-2 bg-white text-slate-800 focus:ring-2 focus:ring-amber-500 cursor-pointer"
                    >
                      {availableYears.map(y => (
                        <option key={y} value={y}>
                          {y}{y === new Date().getFullYear() ? ' (Current)' : y > new Date().getFullYear() ? ' (Future)' : ' (Previous)'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {salaryMonth !== defaultCurrentMonth && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      onClick={() => setSalaryMonth(defaultCurrentMonth)}
                      className="text-[10px] font-semibold text-amber-700 hover:text-amber-800 underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Reset to current month ({defaultCurrentMonth})</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Section 2: Fixed Earnings (Base Monthly Salary) */}
          <div className="bg-white rounded-xl p-4 border border-amber-200/80 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-600" />
                <span>Fixed Earnings (Base Monthly Salary)</span>
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                Read-Only • Fixed Master Rate
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Pre-filled from the employee record. As per company policy, this fixed base salary is non-editable during payslip generation to preserve master employment contracts.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Basic Monthly Pay</span>
                  <p className="text-xs font-bold text-slate-800">{currentEmployee.designation}</p>
                </div>
                <div className="text-right">
                  <span className="text-sm font-black text-slate-900">{currencySymbol}{formatCurrency(fixedBaseSalary)}</span>
                  <p className="text-[10px] text-slate-400">Fixed Base</p>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-medium text-slate-500">Suggested Hourly Rate</span>
                  <p className="text-[10px] text-slate-400">Calculated as Base / 26 days / 8 hrs</p>
                </div>
                <div className="text-right flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700">{currencySymbol}{suggestedHourlyRate} / hr</span>
                  {!isEditing && overtimeType === 'CALCULATED' && (parseFloat(String(overtimeRatePerHour)) || 0) !== suggestedHourlyRate && (
                    <button
                      type="button"
                      onClick={() => {
                        setOvertimeRatePerHour(suggestedHourlyRate);
                        setIsOvertimeRateManuallyEdited(false);
                      }}
                      className="text-[10px] font-semibold text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded cursor-pointer transition-colors"
                      title="Apply suggested rate to overtime calculation"
                    >
                      Apply
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Variable Earnings — Overtime */}
          <div className="bg-white rounded-xl p-4 border border-slate-200/90 shadow-2xs space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-emerald-600" />
                  <span>Variable Earnings — Overtime Amount</span>
                </span>
                <p className="text-[11px] text-slate-500">
                  Choose between automated calculation (Hours × Rate) or direct manual overtime amount. All decimals and fractional hours are supported.
                </p>
              </div>

              {/* Mode Toggle */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setOvertimeType('CALCULATED')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    overtimeType === 'CALCULATED'
                      ? 'bg-white text-emerald-800 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Hours & Hourly Rate
                </button>
                <button
                  type="button"
                  onClick={() => setOvertimeType('DIRECT')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    overtimeType === 'DIRECT'
                      ? 'bg-white text-emerald-800 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Direct Amount
                </button>
              </div>
            </div>

            {/* Overtime Controls */}
            {overtimeType === 'CALCULATED' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 p-3.5 bg-emerald-50/40 rounded-xl border border-emerald-100">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Overtime Hours (hrs)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={overtimeHours}
                    onChange={e => setOvertimeHours(e.target.value)}
                    placeholder="e.g. 15.5"
                    className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Hourly Overtime Rate ({currencySymbol} / hr)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={overtimeRatePerHour}
                    onChange={e => {
                      setIsOvertimeRateManuallyEdited(true);
                      setOvertimeRatePerHour(e.target.value);
                    }}
                    placeholder={String(suggestedHourlyRate)}
                    className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="flex flex-col justify-center p-2.5 bg-white rounded-xl border border-emerald-200 text-right">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Calculated Overtime Salary</span>
                  <span className="text-base font-black text-emerald-800">
                    {currencySymbol}{formatCurrency(effectiveOvertimeSalary)}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    ({overtimeHours || 0} hrs × {currencySymbol}{overtimeRatePerHour || 0})
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-3.5 bg-emerald-50/40 rounded-xl border border-emerald-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="w-full sm:w-1/2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Direct Overtime Amount ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={directOvertimeAmount}
                    onChange={e => setDirectOvertimeAmount(e.target.value)}
                    placeholder="e.g. 5000"
                    className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="w-full sm:w-1/2 p-2.5 bg-white rounded-xl border border-emerald-200 text-right">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Effective Overtime Salary</span>
                  <span className="text-base font-black text-emerald-800 block">
                    {currencySymbol}{formatCurrency(effectiveOvertimeSalary)}
                  </span>
                </div>
              </div>
            )}

            {/* Special / Site Allowances Input */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Special / Fixed Allowances ({currencySymbol})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={allowancesAmount === 0 ? '' : allowancesAmount}
                  onChange={e => setAllowancesAmount(e.target.value)}
                  placeholder="0"
                  className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">OT + Allowances Total</span>
                <span className="font-mono font-bold text-emerald-700">
                  +{currencySymbol}{formatCurrency(effectiveOvertimeSalary + numAllowances)}
                </span>
              </div>
            </div>
          </div>

          {/* Section 4: Approved Employee Expense Claims & Reimbursements */}
          <div className="bg-white rounded-xl p-4 border border-slate-200/90 shadow-2xs space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Receipt className="w-4 h-4 text-sky-600" />
                  <span>Approved Employee Expense Claims & Reimbursements</span>
                </span>
                <p className="text-[11px] text-slate-500">
                  Admin/HR-approved claims for {currentEmployee.name} are auto-loaded below. Pending, rejected, or already-paid claims are excluded to prevent double reimbursement.
                </p>
              </div>

              <button
                type="button"
                onClick={() => handleAddExpense()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-xl transition-colors cursor-pointer self-start sm:self-auto"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Manual Line</span>
              </button>
            </div>

            {/* Approved Employee Expense Claims Auto-Loader */}
            <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-indigo-950">
                    Submitted Expense Claims ({parsedPeriod.prefix})
                  </span>
                  {loadingClaims && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />}
                </div>
                <span className="text-xs font-mono font-bold text-indigo-800">
                  Selected: {selectedExpenseClaims.length} claim(s) · +{currencySymbol}{formatCurrency(totalExpenseReimbursements)}
                </span>
              </div>

              {(claimsPartition.excludedPendingCount > 0 || claimsPartition.excludedRejectedCount > 0) && (
                <div className="p-2 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-700 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    Excluded (not payable):{' '}
                    {claimsPartition.excludedPendingCount > 0 && (
                      <strong className="text-amber-800">
                        {claimsPartition.excludedPendingCount} Pending ({currencySymbol}{formatCurrency(claimsPartition.excludedPendingAmt)})
                      </strong>
                    )}
                    {claimsPartition.excludedPendingCount > 0 && claimsPartition.excludedRejectedCount > 0 && ' · '}
                    {claimsPartition.excludedRejectedCount > 0 && (
                      <strong className="text-rose-700">
                        {claimsPartition.excludedRejectedCount} Rejected ({currencySymbol}{formatCurrency(claimsPartition.excludedRejectedAmt)})
                      </strong>
                    )}
                  </span>
                </div>
              )}

              {claimsPartition.blockedSettled.length > 0 && (
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  <strong className="block">Already Reimbursed / Linked (Duplicate Prevention Active)</strong>
                  <div className="mt-1 space-y-0.5">
                    {claimsPartition.blockedSettled.map(c => (
                      <div key={c.id} className="font-mono text-[10px]">
                        {c.expenseNumber} · {currencySymbol}{formatCurrency(c.amount)} —{' '}
                        {c.settlementMethod === 'SEPARATE_PAYMENT'
                          ? 'Paid directly via Cash/Bank'
                          : `Already linked to ${c.payslipNumber || c.payslipId}`}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {claimsPartition.eligible.length === 0 ? (
                <div className="text-[11px] text-slate-500 italic py-1">
                  No approved unsettled expense claims available for {currentEmployee.name}.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {claimsPartition.eligible.map(claim => {
                    const isChecked = selectedClaimIds.includes(claim.id);
                    const claimMonth = claim.payrollMonth || String(claim.expenseDate || claim.date || '').slice(0, 7);
                    const isOtherMonth = Boolean(parsedPeriod.prefix && claimMonth && claimMonth !== parsedPeriod.prefix);
                    const attCount = Array.isArray(claim.attachments) ? claim.attachments.length : 0;

                    return (
                      <label
                        key={claim.id}
                        className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                          isChecked
                            ? 'bg-white border-indigo-400 shadow-2xs'
                            : 'bg-white/70 border-slate-200 hover:bg-white'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleClaimSelection(claim.id)}
                            className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-900">{claim.expenseNumber}</span>
                              <span className="px-1.5 py-0.2 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-bold">
                                {claim.category}
                              </span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {claim.expenseDate || claim.date}
                              </span>
                              {isOtherMonth && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                  Carry-forward ({claimMonth})
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 truncate mt-0.5">
                              {claim.description || claim.notes}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {attCount > 0 && (
                            <button
                              type="button"
                              onClick={ev => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                void handleOpenClaimAttachments(claim);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                              title="Preview attached bills"
                            >
                              <Paperclip className="w-3 h-3" />
                              <span>{attCount} bill{attCount > 1 ? 's' : ''}</span>
                            </button>
                          )}
                          <span className="font-mono font-black text-slate-900">
                            +{currencySymbol}{formatCurrency(claim.amount)}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Attendance Fuel / Mileage Reimbursement Sync Card */}
            <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/50 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs">
                    <Fuel className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>Approved Fuel & Mileage Reimbursement Sync</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                        {totalFuelKmInMonth} km HR-Approved
                      </span>
                      {totalFuelKmInMonth > 0 && !duplicateReimbursementInfo?.alreadyReimbursedInOther && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-2.5 h-2.5 text-emerald-700" />
                          <span>Auto-Applied</span>
                        </span>
                      )}
                    </h5>
                    <p className="text-[10px] text-slate-500">
                      Calculated strictly from HR-approved fuel claims for {currentEmployee.name} in {salaryMonth}.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  {totalFuelKmInMonth > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsViewingFuelBreakdown(!isViewingFuelBreakdown)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                    >
                      <span>{isViewingFuelBreakdown ? 'Hide Trips' : `View ${fuelAttendanceRecords.length} Trip${fuelAttendanceRecords.length !== 1 ? 's' : ''}`}</span>
                      {isViewingFuelBreakdown ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={totalFuelKmInMonth <= 0}
                    onClick={handleSyncFuelReimbursement}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 disabled:pointer-events-none rounded-xl shadow-2xs transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Re-apply {currencySymbol}{formatCurrency(Math.round(totalFuelKmInMonth * (parseFloat(String(reimbursementRatePerKm)) || 0) * 100) / 100)}</span>
                  </button>
                </div>
              </div>

              {(excludedFuelSummary.pendingCount > 0 || excludedFuelSummary.rejectedCount > 0) && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    Excluded from payroll:{' '}
                    {excludedFuelSummary.pendingCount > 0 && (
                      <strong className="text-amber-800">
                        {excludedFuelSummary.pendingCount} Pending ({excludedFuelSummary.pendingKm} km)
                      </strong>
                    )}
                    {excludedFuelSummary.pendingCount > 0 && excludedFuelSummary.rejectedCount > 0 && ' • '}
                    {excludedFuelSummary.rejectedCount > 0 && (
                      <strong className="text-rose-700">
                        {excludedFuelSummary.rejectedCount} Rejected ({excludedFuelSummary.rejectedKm} km)
                      </strong>
                    )}
                    . Only HR-approved fuel claims are payable.
                  </span>
                </div>
              )}

              {/* Duplicate Reimbursement Warning Banner */}
              {duplicateReimbursementInfo?.alreadyReimbursedInOther && (
                <div className="p-3 bg-amber-100/70 rounded-xl border border-amber-300 flex items-start gap-2.5 text-xs text-amber-950">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <span className="font-bold block">Duplicate Reimbursement Notice</span>
                    <span className="text-[11px]">
                      Fuel expenses ({totalFuelKmInMonth} km) for {currentEmployee.name} in {salaryMonth} were already reimbursed in Payslip #{duplicateReimbursementInfo.otherPayslipNumber} ({duplicateReimbursementInfo.otherPayslipStatus} • {currencySymbol}{formatCurrency(duplicateReimbursementInfo.reimbursedAmount)}). Auto-reimbursement was prevented to avoid double payment.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncFuelReimbursement}
                    className="px-2.5 py-1 text-[11px] font-bold text-amber-900 bg-white hover:bg-amber-50 border border-amber-400 rounded-lg shrink-0 cursor-pointer shadow-2xs"
                  >
                    Add Anyway
                  </button>
                </div>
              )}

              {/* Auto Applied Success Note */}
              {totalFuelKmInMonth > 0 && !duplicateReimbursementInfo?.alreadyReimbursedInOther && (
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 bg-emerald-50 px-2.5 py-1.5 rounded-lg border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    <strong>{totalFuelKmInMonth} km</strong> HR-approved across {fuelAttendanceRecords.length} trip{fuelAttendanceRecords.length !== 1 ? 's' : ''} automatically added as a reimbursement line item below: <strong>{currencySymbol}{formatCurrency(Math.round(totalFuelKmInMonth * (parseFloat(String(reimbursementRatePerKm)) || 0) * 100) / 100)}</strong> ({currencySymbol}{reimbursementRatePerKm}/km).
                  </span>
                </div>
              )}

              {/* Rate Configuration & Quick Metrics */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-amber-200/70 text-xs">
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-bold text-slate-700">
                    Reimbursement Rate:
                  </label>
                  <div className="inline-flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-amber-300">
                    <span className="font-semibold text-slate-500 text-[11px]">{currencySymbol}</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={reimbursementRatePerKm}
                      onChange={e => setReimbursementRatePerKm(e.target.value)}
                      className="w-16 text-xs font-mono font-bold text-slate-900 focus:outline-hidden"
                    />
                    <span className="text-[10px] text-slate-400 font-semibold">/ km</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    ({totalFuelKmInMonth} km × {currencySymbol}{reimbursementRatePerKm || 0} = <strong className="text-amber-900 font-bold">{currencySymbol}{formatCurrency(Math.round(totalFuelKmInMonth * (parseFloat(String(reimbursementRatePerKm)) || 0) * 100) / 100)}</strong>)
                  </span>
                </div>

                {totalFuelKmInMonth === 0 && (
                  <span className="text-[11px] text-slate-400 italic">
                    No HR-approved fuel claims found in attendance records for this month.
                  </span>
                )}
              </div>

              {/* Detailed Day-by-Day Breakdown */}
              {isViewingFuelBreakdown && totalFuelKmInMonth > 0 && (
                <div className="mt-2 pt-2 border-t border-amber-200/60 overflow-x-auto">
                  <table className="w-full text-[11px] text-left">
                    <thead>
                      <tr className="border-b border-amber-200 text-slate-500 font-bold">
                        <th className="pb-1.5 font-bold">Date</th>
                        <th className="pb-1.5 font-bold">Site / Location</th>
                        <th className="pb-1.5 font-bold">Start Odo</th>
                        <th className="pb-1.5 font-bold">End Odo</th>
                        <th className="pb-1.5 font-bold">KM Driven</th>
                        <th className="pb-1.5 font-bold">Status</th>
                        <th className="pb-1.5 font-bold text-right">Fuel Claim</th>
                        <th className="pb-1.5 font-bold text-center">Photos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100/60">
                      {fuelAttendanceRecords.map(rec => {
                        const km = rec.fuelExpense?.totalKmDriven || 0;
                        const dayCost = Math.round(km * (parseFloat(String(reimbursementRatePerKm)) || 0) * 100) / 100;
                        const status = rec.fuelExpense?.approvalStatus || 'PENDING';
                        return (
                          <tr key={rec.id} className="hover:bg-amber-100/30">
                            <td className="py-1.5 font-mono text-slate-700">{rec.date}</td>
                            <td className="py-1.5 text-slate-600 truncate max-w-[150px]">
                              {rec.siteLocation || rec.siteProjectTitle || 'Field Visit'}
                            </td>
                            <td className="py-1.5 font-mono text-slate-700">
                              {rec.fuelExpense?.initialOdometerReading != null && !isNaN(Number(rec.fuelExpense.initialOdometerReading))
                                ? `${Number(rec.fuelExpense.initialOdometerReading).toLocaleString('en-IN')} km`
                                : '-'}
                            </td>
                            <td className="py-1.5 font-mono text-slate-700">
                              {rec.fuelExpense?.finalOdometerReading != null && !isNaN(Number(rec.fuelExpense.finalOdometerReading))
                                ? `${Number(rec.fuelExpense.finalOdometerReading).toLocaleString('en-IN')} km`
                                : '-'}
                            </td>
                            <td className="py-1.5 font-mono font-bold text-emerald-800">
                              {km} km
                            </td>
                            <td className="py-1.5">
                              <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                status === 'APPROVED'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : status === 'REJECTED'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}>
                                {status}
                              </span>
                            </td>
                            <td className="py-1.5 font-mono font-bold text-slate-900 text-right">
                              {currencySymbol}{formatCurrency(dayCost)}
                            </td>
                            <td className="py-1.5 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {rec.fuelExpense?.initialOdometerImageUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setFuelPreviewModalImg({
                                      url: rec.fuelExpense!.initialOdometerImageUrl!,
                                      title: `Start Odometer (${rec.date})`
                                    })}
                                    className="p-1 rounded-md text-amber-700 hover:bg-amber-100 transition-colors cursor-pointer"
                                    title="View Start Odometer Photo"
                                  >
                                    <ImageIcon className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {rec.fuelExpense?.finalOdometerImageUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setFuelPreviewModalImg({
                                      url: rec.fuelExpense!.finalOdometerImageUrl!,
                                      title: `End Odometer (${rec.date})`
                                    })}
                                    className="p-1 rounded-md text-orange-700 hover:bg-orange-100 transition-colors cursor-pointer"
                                    title="View End Odometer Photo"
                                  >
                                    <ImageIcon className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {!rec.fuelExpense?.initialOdometerImageUrl && !rec.fuelExpense?.finalOdometerImageUrl && (
                                  <span className="text-[10px] text-slate-400">None</span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Quick Add Presets */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Quick Suggestions:</span>
              {COMMON_EXPENSE_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleAddExpense(preset)}
                  className="text-[10px] font-semibold text-slate-600 bg-slate-100 hover:bg-sky-50 hover:text-sky-700 border border-slate-200 hover:border-sky-300 px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>

            {/* Expense Rows */}
            {additionalExpenses.length === 0 ? (
              <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-center">
                <p className="text-xs text-slate-500">
                  No additional expense or reimbursement line items added for this cycle.
                </p>
                <button
                  type="button"
                  onClick={() => handleAddExpense()}
                  className="mt-2 text-xs font-bold text-sky-600 hover:text-sky-700 underline cursor-pointer"
                >
                  + Add first expense item
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {additionalExpenses.map((item, index) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 p-2.5 bg-slate-50/70 border border-slate-200 rounded-xl"
                  >
                    <span className="text-[11px] font-bold text-slate-400 w-5 text-center">
                      #{index + 1}
                    </span>
                    <input
                      type="text"
                      value={item.description}
                      onChange={e => handleUpdateExpense(item.id, 'description', e.target.value)}
                      placeholder="e.g. Travel & Fuel Allowance Sanand Site"
                      className="flex-1 text-xs border border-slate-200 rounded-lg p-2 bg-white focus:ring-2 focus:ring-sky-500"
                    />
                    <div className="relative w-36">
                      <span className="absolute left-2.5 top-2 text-xs font-bold text-slate-400">{currencySymbol}</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.amount}
                        onChange={e => handleUpdateExpense(item.id, 'amount', e.target.value)}
                        placeholder="0"
                        className="w-full text-xs font-mono font-bold pl-6 pr-2.5 py-2 border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-sky-500 text-right"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveExpense(item.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                      title="Remove expense row"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}

                <div className="flex items-center justify-between p-2.5 bg-sky-50/50 rounded-xl border border-sky-100 text-xs">
                  <span className="font-bold text-sky-900">Total Additional Expenses:</span>
                  <span className="font-black text-sky-900 text-sm">
                    {currencySymbol}{formatCurrency(totalAdditionalExpenses)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Section 5: Deductions */}
          <div className="bg-white rounded-xl p-4 border border-slate-200/90 shadow-2xs space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <MinusCircle className="w-4 h-4 text-rose-600" />
                  <span>Deductions (Statutory & Adjustments)</span>
                </span>
                <p className="text-[11px] text-slate-500">
                  Optional multiple deduction items (PF/ESI, TDS tax, advance recovery, unpaid leave, loan recovery). Supports decimal amounts.
                </p>
              </div>

              <button
                type="button"
                onClick={() => handleAddDeduction()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer self-start sm:self-auto"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Deduction</span>
              </button>
            </div>

            {/* Quick Deduction Presets */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Quick Suggestions:</span>
              {COMMON_DEDUCTION_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleAddDeduction(preset)}
                  className="text-[10px] font-semibold text-slate-600 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 hover:border-rose-300 px-2 py-0.5 rounded-md transition-colors cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>

            {/* Deduction Rows */}
            {deductions.length === 0 ? (
              <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-center">
                <p className="text-xs text-slate-500">
                  No deductions applied for this cycle (zero deductions).
                </p>
                <button
                  type="button"
                  onClick={() => handleAddDeduction()}
                  className="mt-2 text-xs font-bold text-rose-600 hover:text-rose-700 underline cursor-pointer"
                >
                  + Add deduction row
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {deductions.map((item, index) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 p-2.5 bg-slate-50/70 border border-slate-200 rounded-xl"
                  >
                    <span className="text-[11px] font-bold text-slate-400 w-5 text-center">
                      #{index + 1}
                    </span>
                    <input
                      type="text"
                      value={item.description}
                      onChange={e => handleUpdateDeduction(item.id, 'description', e.target.value)}
                      placeholder="e.g. Provident Fund (PF Contribution)"
                      className="flex-1 text-xs border border-slate-200 rounded-lg p-2 bg-white focus:ring-2 focus:ring-rose-500"
                    />
                    <div className="relative w-36">
                      <span className="absolute left-2.5 top-2 text-xs font-bold text-slate-400">{currencySymbol}</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.amount}
                        onChange={e => handleUpdateDeduction(item.id, 'amount', e.target.value)}
                        placeholder="0"
                        className="w-full text-xs font-mono font-bold pl-6 pr-2.5 py-2 border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-rose-500 text-right"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDeduction(item.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                      title="Remove deduction row"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}

                <div className="flex items-center justify-between p-2.5 bg-rose-50/50 rounded-xl border border-rose-100 text-xs">
                  <span className="font-bold text-rose-900">Custom Deductions Subtotal:</span>
                  <span className="font-black text-rose-900 text-sm">
                    -{currencySymbol}{formatCurrency(customDeductionsTotal)}
                  </span>
                </div>
              </div>
            )}

            {/* Statutory TDS Withholding Input */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  TDS Tax Withholding ({currencySymbol}) — Credited to acc-2150
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={tdsAmount === 0 ? '' : tdsAmount}
                  onChange={e => setTdsAmount(e.target.value)}
                  placeholder="0"
                  className="w-full text-xs font-mono font-bold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-rose-500"
                />
              </div>
              <div className="p-2.5 rounded-xl bg-rose-50/60 border border-rose-200 flex items-center justify-between text-xs">
                <span className="text-rose-900 font-bold">Total Deductions (Lines + TDS)</span>
                <span className="font-mono font-black text-rose-700">
                  -{currencySymbol}{formatCurrency(totalDeductions)}
                </span>
              </div>
            </div>
          </div>

          {/* Section 6: Transparent Salary Summary Card (Calculation Rules) */}
          <div className="p-4 bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-2xl shadow-md space-y-4">
            <div className="flex items-center justify-between border-b border-slate-700/60 pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Transparent Salary Calculation Summary
                </span>
              </div>
              <span className="text-[11px] text-slate-400 font-mono">
                {salaryMonth} • {currentEmployee.employeeCode}
              </span>
            </div>

            {/* Formula Breakdown Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Fixed Base Salary</span>
                <span className="text-base font-bold font-mono text-white">{currencySymbol}{formatCurrency(fixedBaseSalary)}</span>
                <span className="text-[10px] text-emerald-400 block mt-0.5">Master Fixed</span>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">OT & Allowances</span>
                <span className="text-base font-bold font-mono text-emerald-400">
                  +{currencySymbol}{formatCurrency(effectiveOvertimeSalary + numAllowances)}
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  OT {currencySymbol}{formatCurrency(effectiveOvertimeSalary)} · Allow {currencySymbol}{formatCurrency(numAllowances)}
                </span>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Expense Claims & Fuel</span>
                <span className="text-base font-bold font-mono text-sky-400">
                  +{currencySymbol}{formatCurrency(totalExpenseReimbursements + totalAdditionalExpenses)}
                </span>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {selectedExpenseClaims.length} claim(s) + {additionalExpenses.length} line(s)
                </span>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Deductions & TDS</span>
                <span className="text-base font-bold font-mono text-rose-400">-{currencySymbol}{formatCurrency(totalDeductions)}</span>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  Lines {currencySymbol}{formatCurrency(customDeductionsTotal)} · TDS {currencySymbol}{formatCurrency(numTds)}
                </span>
              </div>
            </div>

            {/* Calculation Bottom Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-700/60 bg-black/20 -mx-4 -mb-4 p-4 rounded-b-2xl">
              <div>
                <span className="text-[11px] text-slate-300 block">
                  Gross = Base ({currencySymbol}{formatCurrency(fixedBaseSalary)}) + OT/Allow ({currencySymbol}{formatCurrency(effectiveOvertimeSalary + numAllowances)}) + Claims/Reimb ({currencySymbol}{formatCurrency(totalExpenseReimbursements + totalAdditionalExpenses)})
                </span>
                <span className="text-xs font-bold text-amber-200 font-mono">
                  Gross Earnings: {currencySymbol}{formatCurrency(grossEarnings)}
                </span>
              </div>

              <div className="text-right sm:border-l sm:border-slate-700 sm:pl-5">
                <span className="text-[10px] uppercase tracking-wider font-bold text-emerald-400 block">
                  Net Pay Payable (Gross - Deductions)
                </span>
                <span className="text-2xl font-black font-mono text-emerald-400 tracking-tight">
                  {currencySymbol}{formatCurrency(netPay)}
                </span>
              </div>
            </div>
          </div>

          {/* Section 7: Payment Details & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-1">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Payslip Status
              </label>
              <select
                value={status}
                onChange={e => {
                  const next = e.target.value as Payslip['status'];
                  setStatus(next);
                  if (next === 'PAID' && !bankAccountId && bankAccounts[0]?.id) {
                    setBankAccountId(bankAccounts[0].id);
                  }
                }}
                className="w-full text-xs font-semibold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-amber-500"
              >
                <option value="GENERATED">GENERATED (Approved, Ready to Disburse)</option>
                <option value="PAID">PAID (Disbursed & Post Ledger)</option>
                <option value="DRAFT">DRAFT (Under Review)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Disbursement Mode
              </label>
              <select
                value={paymentMode}
                onChange={e => setPaymentMode(e.target.value as Payslip['paymentMode'])}
                className="w-full text-xs font-semibold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-amber-500"
              >
                <option value="NEFT/RTGS Bank Transfer">NEFT/RTGS Bank Transfer</option>
                <option value="UPI">UPI Direct Corporate</option>
                <option value="Cheque">Company Account Payee Cheque</option>
                <option value="Cash">Cash Voucher</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Landmark className="w-3 h-3 text-slate-500" />
                <span>Bank / Cash Account {status === 'PAID' ? '*' : '(If Paid)'}</span>
              </label>
              <select
                value={bankAccountId}
                onChange={e => setBankAccountId(e.target.value)}
                className="w-full text-xs font-semibold border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-amber-500"
              >
                <option value="">Select Bank / Cash Register</option>
                {bankAccounts.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.accountName} ({b.bankName})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Bank / UTR Reference No.
              </label>
              <input
                type="text"
                value={bankReferenceNo}
                onChange={e => setBankReferenceNo(e.target.value)}
                placeholder="e.g. HDFC2026090812345"
                className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white focus:ring-2 focus:ring-amber-500 font-mono"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl shadow-2xs transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-6 py-2.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-2xs transition-all disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{isSubmitting ? 'Saving...' : isEditing ? 'Update Payslip' : 'Generate Payslip Voucher'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Odometer Photo Verification Preview Modal */}
      {fuelPreviewModalImg && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-amber-600" />
                <span>{fuelPreviewModalImg.title}</span>
              </h4>
              <button
                type="button"
                onClick={() => setFuelPreviewModalImg(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
                aria-label="Close photo preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center bg-slate-900/5 max-h-[70vh] overflow-auto">
              <img
                src={fuelPreviewModalImg.url}
                alt={fuelPreviewModalImg.title}
                className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-sm"
              />
            </div>
            <div className="p-3 bg-white border-t border-slate-100 text-right">
              <button
                type="button"
                onClick={() => setFuelPreviewModalImg(null)}
                className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Expense Claim Bill Preview Modal */}
      {claimPreviewState.isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs"
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <div>
                <h4 className="text-xs font-bold text-slate-900">
                  Claim Bill Preview · {claimPreviewState.claimNumber}
                </h4>
                <p className="text-[11px] text-slate-500 font-mono">
                  {claimPreviewState.attachments[claimPreviewState.activeIndex]?.fileName}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseClaimAttachments}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {claimPreviewState.attachments.length > 1 && (
              <div className="px-4 py-2 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto bg-slate-50">
                {claimPreviewState.attachments.map((att, idx) => (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => {
                      setClaimPreviewState(prev => ({ ...prev, activeIndex: idx }));
                      void loadClaimAttachmentPreview(att);
                    }}
                    className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      idx === claimPreviewState.activeIndex
                        ? 'bg-amber-500 text-white'
                        : 'bg-white border border-slate-200 text-slate-700'
                    }`}
                  >
                    {att.fileName}
                  </button>
                ))}
              </div>
            )}
            <div className="p-4 flex items-center justify-center bg-slate-100 flex-1 overflow-auto min-h-[300px]">
              {claimPreviewState.loading ? (
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                  <span>Loading bill...</span>
                </div>
              ) : claimPreviewState.error ? (
                <p className="text-xs text-rose-700">{claimPreviewState.error}</p>
              ) : claimPreviewState.blobUrl ? (
                claimPreviewState.mimeType.toLowerCase().includes('pdf') ||
                claimPreviewState.attachments[claimPreviewState.activeIndex]?.fileName?.toLowerCase().endsWith('.pdf') ? (
                  <iframe
                    src={claimPreviewState.blobUrl}
                    title="Claim PDF"
                    className="w-full h-[60vh] rounded border border-slate-200 bg-white"
                  />
                ) : (
                  <img
                    src={claimPreviewState.blobUrl}
                    alt="Claim Bill"
                    className="max-w-full max-h-[60vh] object-contain rounded border border-slate-200 bg-white"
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
