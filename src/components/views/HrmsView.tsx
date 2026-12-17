import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { apiClient, ApiErrorCategory } from '../../services/apiClient';
import { useModuleData } from '../../hooks/useModuleData';
import { Employee, AttendanceRecord, Payslip } from '../../types/solar';
import { attendanceBelongsToEmployee } from '../../utils/employeeMatching';
import { getCurrentGPSPosition } from '../../services/gps';
import { EmployeeModal } from '../hrms/EmployeeModal';
import { AttendanceModal } from '../hrms/AttendanceModal';
import { DeleteConfirmDialog } from '../hrms/DeleteConfirmDialog';
import { PayslipGeneratorModal } from '../hrms/PayslipGeneratorModal';
import { PayslipViewModal } from '../hrms/PayslipViewModal';
import { LeaveManagementView } from '../hrms/LeaveManagementView';
import { EmployeeExpenseClaimsView } from '../hrms/EmployeeExpenseClaimsView';
import { DailyGpsAttendanceTab, invalidateDailyAttendanceCache } from '../hrms/DailyGpsAttendanceTab';
import { TodayAttendanceCard } from '../hrms/TodayAttendanceCard';
import { getCurrentSalaryMonth, getYearGroupedSalaryPeriods } from '../../utils/payrollPeriods';
import {
  MapPin,
  Calendar,
  CalendarPlus,
  Plus,
  FileSpreadsheet,
  Phone,
  Mail,
  Search,
  Pencil,
  Trash2,
  UserPlus,
  UserCheck,
  Building,
  DollarSign,
  FileText,
  Printer,
  Eye,
  Calculator,
  Receipt,
  MinusCircle,
  Sparkles,
  CheckCircle2,
  Key,
  Landmark,
  HeartPulse,
  RefreshCw,
  AlertTriangle,
  WifiOff,
  ShieldAlert,
  Loader2
} from 'lucide-react';

interface EmployeeLoadError {
  category: ApiErrorCategory;
  message: string;
  requestId?: string;
  status?: number;
}

const MAX_AUTO_RETRIES = 3;

const classifyEmployeeLoadError = (err: any): EmployeeLoadError => {
  const status = typeof err?.status === 'number' ? err.status : undefined;
  const category: ApiErrorCategory =
    err?.category ||
    (status === 401 || status === 403
      ? 'AUTH'
      : status === 503
        ? 'DB'
        : status === 504
          ? 'TIMEOUT'
          : status && status >= 500
            ? 'SERVER'
            : 'NETWORK');
  return {
    category,
    message: err?.message || 'Unable to load Employee Directory from MySQL.',
    requestId: err?.requestId,
    status
  };
};

const getLocalDateYYYYMMDD = (d: Date = new Date()): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatINR = (val: number | string | undefined | null): string => {
  if (val === undefined || val === null || val === '') return '0';
  const num = Number(val);
  if (isNaN(num)) return '0';
  return num.toLocaleString('en-IN');
};

export const HrmsView: React.FC = () => {
  const { showToast, openImportExportModal, triggerRefresh, refreshTrigger, activeHrmsTab, setActiveHrmsTab } = useApp();
  const { currentUser, hasPermission, isAuthenticated, loading: authLoading } = useAuth();

  const roleUpper = String(currentUser?.role || '').trim().toUpperCase();
  const currentRoleLower = roleUpper.toLowerCase();
  const isCustomerUser = currentRoleLower === 'customer' || currentRoleLower === 'client';
  const canManageHr = hasPermission('hrms.manage');
  const canViewDirectory = hasPermission('hrms.view') || canManageHr;
  const canViewAllAttendance = ['ADMIN', 'SUPER ADMIN', 'HR MANAGER'].includes(roleUpper) || canManageHr;
  const canAccessPersonalAttendance = Boolean(currentUser && !isCustomerUser);
  const canProcessPayroll = hasPermission('hrms.payroll');
  const canDeleteHr = hasPermission('hrms.delete');
  const canPunchAttendance = hasPermission('hrms.attendance_punch') || canManageHr;
  const canApplyLeave = hasPermission('hrms.leave_apply') || canManageHr || !isCustomerUser;
  const canReviewLeaves = hasPermission('hrms.leave_review') || canManageHr;
  const canAccessExpenseClaims = Boolean(currentUser && !isCustomerUser);
  const canReviewExpenseClaims =
    ['ADMIN', 'SUPER ADMIN', 'HR MANAGER', 'ACCOUNTANT'].includes(roleUpper) ||
    hasPermission('finance.approve') ||
    canManageHr;
  const canApproveFuel =
    currentRoleLower === 'admin' ||
    currentRoleLower === 'super admin' ||
    currentRoleLower === 'hr manager' ||
    hasPermission('hrms.fuel_approve');

  const [activeTab, setActiveTabState] = useState<
    'EMPLOYEES' | 'ATTENDANCE' | 'PAYROLL' | 'LEAVES' | 'EXPENSES'
  >(() => {
    if (activeHrmsTab) return activeHrmsTab;
    return hasPermission('hrms.view') || hasPermission('hrms.manage') ? 'EMPLOYEES' : 'ATTENDANCE';
  });

  const moduleCollections = useMemo(() => {
    switch (activeTab) {
      case 'PAYROLL':
        return ['payslips', 'attendance', 'holidays'];
      case 'EXPENSES':
        return ['expenses'];
      case 'ATTENDANCE':
      case 'EMPLOYEES':
      case 'LEAVES':
      default:
        return [];
    }
  }, [activeTab]);

  const { revision } = useModuleData(moduleCollections);

  const setActiveTab = useCallback(
    (tab: 'EMPLOYEES' | 'ATTENDANCE' | 'PAYROLL' | 'LEAVES' | 'EXPENSES') => {
      setActiveTabState(tab);
      setActiveHrmsTab(tab);
    },
    [setActiveHrmsTab]
  );

  useEffect(() => {
    if (activeHrmsTab && activeHrmsTab !== activeTab) {
      setActiveTabState(activeHrmsTab);
    }
  }, [activeHrmsTab, activeTab]);

  const [searchTerm, setSearchTerm] = useState('');
  const [isPunching, setIsPunching] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [updatingFuelId, setUpdatingFuelId] = useState<string | null>(null);
  const [localUpdateCounter, setLocalUpdateCounter] = useState(0);
  const [attendanceRefreshSignal, setAttendanceRefreshSignal] = useState(0);
  const [attendanceSummaryCount, setAttendanceSummaryCount] = useState<number | null>(null);
  const [scopedPendingClaimsCount, setScopedPendingClaimsCount] = useState<number>(0);
  const [attendanceEmployeeOptions, setAttendanceEmployeeOptions] = useState<Employee[]>([]);
  const [leaveApplySignal, setLeaveApplySignal] = useState(0);
  const [expenseSubmitSignal, setExpenseSubmitSignal] = useState(0);

  // Modal states
  const [isEmployeeModalOpen, setIsEmployeeModalOpen] = useState(false);
  const [employeeToEdit, setEmployeeToEdit] = useState<Employee | null>(null);

  const [isAttendanceModalOpen, setIsAttendanceModalOpen] = useState(false);
  const [attendanceToEdit, setAttendanceToEdit] = useState<AttendanceRecord | null>(null);

  // Payslip states (defaults dynamically to current month and year, e.g. October 2026)
  const [selectedCycle, setSelectedCycle] = useState<string>(() => getCurrentSalaryMonth());
  const payrollYearGroups = useMemo(() => getYearGroupedSalaryPeriods(), []);
  const [payrollStatusFilter, setPayrollStatusFilter] = useState<'ALL' | 'GENERATED' | 'PENDING'>('ALL');
  const [isPayslipModalOpen, setIsPayslipModalOpen] = useState(false);
  const [employeeForPayslip, setEmployeeForPayslip] = useState<Employee | null>(null);
  const [payslipToEdit, setPayslipToEdit] = useState<Payslip | null>(null);
  const [payslipToView, setPayslipToView] = useState<Payslip | null>(null);
  const [fuelRejectModal, setFuelRejectModal] = useState<{
    isOpen: boolean;
    attendanceId: string;
    employeeName: string;
    date: string;
    km: number;
    reason: string;
    error: string | null;
  }>({
    isOpen: false,
    attendanceId: '',
    employeeName: '',
    date: '',
    km: 0,
    reason: '',
    error: null
  });

  // Delete dialog state
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<{
    isOpen: boolean;
    type: 'EMPLOYEE' | 'ATTENDANCE' | 'PAYSLIP';
    id: string;
    title: string;
    description: string;
    details: { label: string; value: string }[];
  }>({
    isOpen: false,
    type: 'EMPLOYEE',
    id: '',
    title: '',
    description: '',
    details: []
  });

  // Authoritative MySQL employee fetch state & lifecycle refs
  const [employeeFetchStatus, setEmployeeFetchStatus] = useState<'idle' | 'loading' | 'retrying' | 'success' | 'error'>('idle');
  const [employeeError, setEmployeeError] = useState<EmployeeLoadError | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [hasAuthoritativeFetch, setHasAuthoritativeFetch] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  const loadEmployees = useCallback(
    async (opts: { manual?: boolean; retryNum?: number } = {}) => {
      if (authLoading || !isAuthenticated || !canViewDirectory) {
        return;
      }

      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }

      const controller = new AbortController();
      activeAbortRef.current = controller;
      const seq = ++fetchSeqRef.current;
      const retryNum = opts.retryNum ?? 0;

      if (opts.manual) {
        setEmployeeError(null);
        setRetryAttempt(0);
      }
      setEmployeeFetchStatus(retryNum > 0 ? 'retrying' : 'loading');

      try {
        const res = await storageService.fetchEmployeesAuthoritativeAsync({
          signal: controller.signal
        });
        if (!isMountedRef.current || seq !== fetchSeqRef.current) {
          return;
        }
        activeAbortRef.current = null;
        setHasAuthoritativeFetch(true);
        setEmployeeFetchStatus('success');
        setEmployeeError(null);
        setRetryAttempt(0);
        setLastSyncedAt(res.timestamp || new Date().toISOString());
        setLocalUpdateCounter(c => c + 1);
      } catch (err: any) {
        if (err?.name === 'AbortError' && err?.category !== 'TIMEOUT') {
          return;
        }
        if (!isMountedRef.current || seq !== fetchSeqRef.current) {
          return;
        }
        activeAbortRef.current = null;
        const classified = classifyEmployeeLoadError(err);
        console.error(
          `[HrmsView][reqId=${classified.requestId || 'n/a'}] Employee fetch failed (${classified.category}, status=${classified.status ?? 'n/a'}):`,
          classified.message
        );

        const isRetryable =
          classified.category !== 'AUTH' &&
          classified.status !== 401 &&
          classified.status !== 403 &&
          retryNum < MAX_AUTO_RETRIES;

        if (isRetryable) {
          const nextRetry = retryNum + 1;
          const baseDelay = 600 * Math.pow(2, retryNum);
          const jitter = Math.floor(Math.random() * 250);
          setRetryAttempt(nextRetry);
          setEmployeeFetchStatus('retrying');
          setEmployeeError(classified);
          retryTimerRef.current = window.setTimeout(() => {
            if (isMountedRef.current && seq === fetchSeqRef.current) {
              void loadEmployees({ retryNum: nextRetry });
            }
          }, baseDelay + jitter);
          return;
        }

        setEmployeeFetchStatus('error');
        setEmployeeError(classified);
      }
    },
    [authLoading, isAuthenticated, canViewDirectory]
  );

  // Clean up timers & active fetches on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
    };
  }, []);

  // Defer full employee directory fetch when landing directly on Daily GPS Attendance tab
  useEffect(() => {
    if (authLoading || !isAuthenticated || !canViewDirectory || activeTab === 'ATTENDANCE') {
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
      return;
    }
    if (!hasAuthoritativeFetch || activeTab === 'EMPLOYEES') {
      void loadEmployees({ manual: false });
    }
  }, [authLoading, isAuthenticated, canViewDirectory, activeTab, hasAuthoritativeFetch, loadEmployees]);

  // Listen for storage and employee updates across tabs or services
  useEffect(() => {
    const handleStorageUpdate = () => {
      setLocalUpdateCounter(prev => prev + 1);
    };
    window.addEventListener('solarpulse_storage_updated', handleStorageUpdate);
    window.addEventListener('solarpulse_employees_updated', handleStorageUpdate);
    return () => {
      window.removeEventListener('solarpulse_storage_updated', handleStorageUpdate);
      window.removeEventListener('solarpulse_employees_updated', handleStorageUpdate);
    };
  }, []);

  const employees = useMemo(() => {
    return storageService.getEmployees();
  }, [refreshTrigger, localUpdateCounter, revision]);

  const attendance = useMemo(() => {
    return activeTab === 'PAYROLL' ? storageService.getAttendance() : [];
  }, [activeTab, refreshTrigger, localUpdateCounter, revision]);

  const payslips = useMemo(() => {
    return storageService.getPayslips();
  }, [refreshTrigger, localUpdateCounter, revision]);

  // Map each employee to their payslip for the selectedCycle
  const employeePayrollRows = useMemo(() => {
    return (employees || []).filter(Boolean).map(emp => {
      const payslip = (payslips || []).find(
        p => p && p.employeeId === emp.id && (p.month || '').toLowerCase() === (selectedCycle || '').toLowerCase()
      );
      // Count attendance days present
      const daysPresent = (attendance || []).filter(
        a => a && attendanceBelongsToEmployee(a, emp) && a.status !== 'ABSENT'
      ).length;

      return {
        employee: emp,
        payslip,
        daysPresent: daysPresent
      };
    });
  }, [employees, payslips, selectedCycle, attendance]);

  // Filter payroll rows
  const filteredPayrollRows = useMemo(() => {
    return employeePayrollRows.filter(row => {
      if (!row || !row.employee) return false;
      const matchesSearch =
        (row.employee.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (row.employee.employeeCode || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (row.employee.department || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (row.employee.designation || '').toLowerCase().includes(searchTerm.toLowerCase());

      if (!matchesSearch) return false;

      if (payrollStatusFilter === 'GENERATED') {
        return Boolean(row.payslip);
      }
      if (payrollStatusFilter === 'PENDING') {
        return !row.payslip;
      }
      return true;
    });
  }, [employeePayrollRows, searchTerm, payrollStatusFilter]);

  // Scoped pending employee expense claims count (strictly personal for non-reviewers)
  useEffect(() => {
    if (authLoading || !isAuthenticated || !canAccessExpenseClaims) {
      setScopedPendingClaimsCount(0);
      return;
    }
    let cancelled = false;
    apiClient
      .getEmployeeExpenseClaimsWorkspace({ scope: canReviewExpenseClaims ? 'all' : 'mine' })
      .then(ws => {
        if (!cancelled) {
          const pending = Number(ws?.summary?.pendingCount ?? 0);
          setScopedPendingClaimsCount(Number.isFinite(pending) ? pending : 0);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authLoading, isAuthenticated, canAccessExpenseClaims, canReviewExpenseClaims, currentUser?.id, refreshTrigger, localUpdateCounter]);

  const pendingExpenseClaimsCount = scopedPendingClaimsCount;

  // Aggregate metrics for selected cycle
  const payrollSummary = useMemo(() => {
    const activeCyclePayslips = (payslips || []).filter(
      p => p && (p.month || '').toLowerCase() === (selectedCycle || '').toLowerCase()
    );

    const totalBaseSalary = (employees || []).reduce((sum, e) => sum + (Number(e?.salaryMonthly) || 0), 0);
    const totalOvertime = activeCyclePayslips.reduce(
      (sum, p) => sum + (Number(p?.overtimeAmount) || 0) + (Number(p?.allowancesAmount) || 0),
      0
    );
    const totalExpenses = activeCyclePayslips.reduce(
      (sum, p) => sum + (Number(p?.totalAdditionalExpenses) || 0) + (Number(p?.totalExpenseReimbursements) || 0),
      0
    );
    const totalDeductions = activeCyclePayslips.reduce((sum, p) => sum + (Number(p?.totalDeductions) || 0), 0);
    const totalNetPay = activeCyclePayslips.reduce((sum, p) => sum + (Number(p?.netPay) || 0), 0);

    return {
      totalEmployees: (employees || []).length,
      generatedCount: activeCyclePayslips.length,
      totalBaseSalary,
      totalOvertime,
      totalExpenses,
      totalDeductions,
      totalNetPay
    };
  }, [employees, payslips, selectedCycle]);

  const filteredEmployees = useMemo(() => {
    return (employees || []).filter(Boolean).filter(e =>
      (e.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (e.employeeCode || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (e.department || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (e.designation || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (e.currentSiteLocation && e.currentSiteLocation.toLowerCase().includes(searchTerm.toLowerCase()))
    );
  }, [employees, searchTerm]);

  // Quick Live GPS Punch (delegates cleanly to multi-session /attendance/start-work endpoint)
  const handlePunchAttendance = async () => {
    if (isPunching) return;
    setIsPunching(true);
    try {
      const gps = await getCurrentGPSPosition();
      const todayStr = getLocalDateYYYYMMDD();
      const res = await apiClient.startWork({
        workDate: todayStr,
        gps: {
          latitude: gps.latitude,
          longitude: gps.longitude,
          locationName: gps.locationName
        },
        siteLocation: gps.locationName
      });

      if (res?.attendance) {
        storageService.upsertLocalAttendanceRecord(res.attendance);
      }

      const timeStr =
        res?.activeSession?.startTime ||
        res?.attendance?.checkInTime ||
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      showToast(
        `Work started at ${timeStr} with GPS (${gps.latitude}°, ${gps.longitude}°)`,
        'success'
      );
      invalidateDailyAttendanceCache();
      setAttendanceRefreshSignal(s => s + 1);
      window.dispatchEvent(new CustomEvent('solarpulse_work_status_changed'));
      setLocalUpdateCounter(c => c + 1);
    } catch (err: unknown) {
      const status = (err as any)?.status;
      const msg =
        status === 409
          ? 'A work session is already running. Click Stop Work on your Today Work Attendance card to end it.'
          : err instanceof Error
            ? err.message
            : 'Failed to start work session in MySQL.';
      showToast(msg, status === 409 ? 'warning' : 'error');
    } finally {
      setIsPunching(false);
    }
  };

  // Employee Handlers
  const handleOpenAddEmployee = () => {
    setEmployeeToEdit(null);
    setIsEmployeeModalOpen(true);
  };

  const handleOpenEditEmployee = (emp: Employee) => {
    setEmployeeToEdit(emp);
    setIsEmployeeModalOpen(true);
  };

  const handleSaveEmployee = async (emp: Employee & { password?: string }) => {
    const isEdit = Boolean(employeeToEdit);
    try {
      // 1. Persist directly to backend MySQL API before reporting success
      const saved = await apiClient.saveEmployee(emp);
      const merged: any = (saved && saved.id) ? { ...emp, ...saved } : { ...emp };
      delete merged.password;
      delete merged.tempPassword;
      const effectiveEmp = merged as Employee;

      // 2. Refresh only employee/user collections from committed MySQL state
      await storageService.refreshCollections(['employees', 'users'], { silent: true });
      await loadEmployees({ manual: true }).catch(() => {});

      const loginMsg = effectiveEmp.loginEnabled
        ? ` (ERP Login: ${effectiveEmp.systemRole || 'Active'})`
        : ' (ERP Login: Disabled)';
      showToast(
        isEdit
          ? `Employee ${effectiveEmp.name} (${effectiveEmp.employeeCode}) updated${loginMsg}`
          : `Employee ${effectiveEmp.name} (${effectiveEmp.employeeCode}) registered${loginMsg}`,
        'success'
      );
      triggerRefresh();
      setLocalUpdateCounter(c => c + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save employee to MySQL';
      showToast(msg, 'error');
      throw err;
    }
  };

  const handleOpenDeleteEmployee = (emp: Employee) => {
    setDeleteError(null);
    setDeleteDialog({
      isOpen: true,
      type: 'EMPLOYEE',
      id: emp.id,
      title: `Delete Employee: ${emp.name || 'Staff'}`,
      description: `Are you sure you want to delete ${emp.name || 'this employee'} (${emp.employeeCode || emp.id}) from the employee directory? This removes them from active operations. Historical field attendance logs will be retained for statutory audit compliance.`,
      details: [
        { label: 'Name', value: emp.name || '-' },
        { label: 'Code', value: emp.employeeCode || '-' },
        { label: 'Department', value: emp.department || '-' },
        { label: 'Designation', value: emp.designation || '-' },
        { label: 'Monthly Salary', value: `₹${formatINR(emp.salaryMonthly)}` }
      ]
    });
  };

  // Attendance Handlers
  const ensureModalEmployeeOptions = useCallback(async () => {
    if (employees.length > 0 || attendanceEmployeeOptions.length > 0) return;
    try {
      const opts = await apiClient.getAttendanceFilterOptions();
      setAttendanceEmployeeOptions(
        (opts.employees || []).map((e): Employee => ({
          id: e.id,
          employeeCode: e.employeeCode,
          name: e.name,
          department: e.department,
          designation: e.designation,
          currentSiteLocation: e.currentSiteLocation,
          isFieldWorker: e.isFieldWorker,
          phone: '',
          email: '',
          salaryMonthly: 0,
          status: 'ACTIVE',
          joiningDate: '',
          loginEnabled: false
        }))
      );
    } catch {
      // Non-blocking fallback
    }
  }, [employees.length, attendanceEmployeeOptions.length]);

  const handleOpenAddAttendance = () => {
    void ensureModalEmployeeOptions();
    setAttendanceToEdit(null);
    setIsAttendanceModalOpen(true);
  };

  const handleOpenEditAttendance = async (rec: AttendanceRecord) => {
    void ensureModalEmployeeOptions();
    const needsFullRecord =
      Boolean(rec.fuelExpense?.hasInitialOdometerImage && !rec.fuelExpense?.initialOdometerImageUrl) ||
      Boolean(rec.fuelExpense?.hasFinalOdometerImage && !rec.fuelExpense?.finalOdometerImageUrl) ||
      ((rec.sessionsCount ?? 0) > 0 && (!rec.sessions || rec.sessions.length === 0));

    if (needsFullRecord) {
      try {
        const fullRec = await apiClient.getAttendanceById(rec.id);
        setAttendanceToEdit(fullRec || rec);
        setIsAttendanceModalOpen(true);
        return;
      } catch {
        // Fallback cleanly to summary record
      }
    }
    setAttendanceToEdit(rec);
    setIsAttendanceModalOpen(true);
  };

  const handleSaveAttendance = async (rec: AttendanceRecord) => {
    const isEdit = Boolean(attendanceToEdit);
    try {
      await storageService.saveAttendanceRecordAsync(rec);
      invalidateDailyAttendanceCache();
      setAttendanceRefreshSignal(s => s + 1);
      showToast(
        isEdit ? `Attendance record for ${rec.employeeName} updated` : `Field check-in recorded for ${rec.employeeName}`,
        'success'
      );
      setLocalUpdateCounter(c => c + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save attendance record to MySQL.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const handleOpenDeleteAttendance = (rec: AttendanceRecord) => {
    setDeleteError(null);
    setDeleteDialog({
      isOpen: true,
      type: 'ATTENDANCE',
      id: rec.id,
      title: 'Delete Attendance Log',
      description: `Are you sure you want to delete the attendance check-in record for ${rec.employeeName} on ${rec.date}?`,
      details: [
        { label: 'Employee', value: rec.employeeName },
        { label: 'Date', value: rec.date },
        { label: 'Check-In Time', value: rec.checkInTime },
        { label: 'Status', value: rec.status },
        { label: 'Site Location', value: rec.siteLocation || 'General Site' }
      ]
    });
  };

  // Confirm Delete Handler
  const handleConfirmDelete = async () => {
    if (isDeleting || !deleteDialog.id) return;
    setDeleteError(null);
    setIsDeleting(true);
    try {
      if (deleteDialog.type === 'EMPLOYEE') {
        const deletedId = deleteDialog.id;
        await storageService.deleteEmployeeAsync(deletedId);
        if (employeeToEdit?.id === deletedId) {
          setEmployeeToEdit(null);
          setIsEmployeeModalOpen(false);
        }
        if (employeeForPayslip?.id === deletedId) {
          setEmployeeForPayslip(null);
        }
        showToast('Employee deleted from directory', 'success');
        void loadEmployees({ manual: true });
      } else if (deleteDialog.type === 'ATTENDANCE') {
        await storageService.deleteAttendanceRecordAsync(deleteDialog.id);
        invalidateDailyAttendanceCache();
        setAttendanceRefreshSignal(s => s + 1);
        showToast('Attendance record deleted successfully', 'success');
      } else if (deleteDialog.type === 'PAYSLIP') {
        await storageService.deletePayslipAsync(deleteDialog.id);
        showToast('Payslip record deleted successfully', 'success');
      }
      setDeleteDialog(prev => ({ ...prev, isOpen: false }));
      if (deleteDialog.type !== 'ATTENDANCE') {
        triggerRefresh();
      }
      setLocalUpdateCounter(c => c + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete record from MySQL.';
      setDeleteError(msg);
      showToast(msg, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Payslip Handlers
  const handleOpenGeneratePayslip = (employee?: Employee) => {
    setEmployeeForPayslip(employee || employees[0] || null);
    setPayslipToEdit(null);
    setIsPayslipModalOpen(true);
  };

  const handleOpenEditPayslip = (payslip: Payslip) => {
    const emp = employees.find(e => e.id === payslip.employeeId) || null;
    setEmployeeForPayslip(emp);
    setPayslipToEdit(payslip);
    setIsPayslipModalOpen(true);
  };

  const handleOpenViewPayslip = (payslip: Payslip) => {
    setPayslipToView(payslip);
  };

  const handleSavePayslip = async (payslip: Payslip) => {
    try {
      await storageService.savePayslipAsync(payslip);
      setLocalUpdateCounter(c => c + 1);
      triggerRefresh();
      showToast(
        payslipToEdit
          ? `Payslip ${payslip.payslipNumber} updated successfully.`
          : `Payslip ${payslip.payslipNumber} generated for ${payslip.employeeName}.`,
        'success'
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save payslip to MySQL.';
      showToast(msg, 'error');
      throw err;
    }
  };

  const handleOpenDeletePayslip = (payslip: Payslip) => {
    setDeleteError(null);
    setDeleteDialog({
      isOpen: true,
      type: 'PAYSLIP',
      id: payslip.id,
      title: `Delete Payslip ${payslip.payslipNumber || payslip.id}?`,
      description: `Are you sure you want to delete the payslip voucher for ${payslip.employeeName || 'employee'} for ${payslip.month || 'selected cycle'}?`,
      details: [
        { label: 'Employee', value: payslip.employeeName || '-' },
        { label: 'Period', value: payslip.month || '-' },
        { label: 'Gross Earnings', value: `₹${formatINR(payslip.grossEarnings)}` },
        { label: 'Net Payable', value: `₹${formatINR(payslip.netPay)}` }
      ]
    });
  };

  const handleUpdateFuelApproval = async (
    attendanceId: string,
    status: 'APPROVED' | 'REJECTED',
    rejectionReason?: string
  ) => {
    if (!canApproveFuel || updatingFuelId === attendanceId) return;
    setUpdatingFuelId(attendanceId);
    try {
      await storageService.updateFuelApprovalAsync(
        attendanceId,
        status,
        currentUser?.name || 'HR Manager',
        rejectionReason
      );
      invalidateDailyAttendanceCache();
      setAttendanceRefreshSignal(s => s + 1);
      showToast(
        status === 'APPROVED'
          ? 'Fuel claim approved for payroll reimbursement.'
          : 'Fuel claim rejected and excluded from payroll.',
        status === 'APPROVED' ? 'success' : 'warning'
      );
      setLocalUpdateCounter(c => c + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update fuel approval status.';
      showToast(msg, 'error');
    } finally {
      setUpdatingFuelId(null);
    }
  };

  const handleConfirmRejectFuel = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReason = fuelRejectModal.reason.trim();
    if (!cleanReason) {
      setFuelRejectModal(prev => ({ ...prev, error: 'Please enter a reason for rejecting this fuel claim.' }));
      return;
    }
    const targetId = fuelRejectModal.attendanceId;
    setFuelRejectModal(prev => ({ ...prev, isOpen: false, error: null }));
    await handleUpdateFuelApproval(targetId, 'REJECTED', cleanReason);
  };

  const getStatusBadge = (status: Employee['status']) => {
    switch (status) {
      case 'ACTIVE':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'IN FIELD':
        return 'bg-sky-50 text-sky-700 border-sky-200';
      case 'ON LEAVE':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'TERMINATED':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6 animate-in fade-in duration-150 min-w-0">
      {/* Top Header */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/80 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
              Human Capital & Field Ops
            </span>
            <span className="text-xs text-slate-400 hidden sm:inline">•</span>
            <span className="text-xs text-slate-500 font-medium">Field Workforce, GPS Punch-in & Attendance</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
            HRMS & Field Operations
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Add Employee Button */}
          {canManageHr && (
            <button
              type="button"
              onClick={handleOpenAddEmployee}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-slate-800 bg-amber-100/80 hover:bg-amber-200/80 border border-amber-300/80 rounded-xl transition-all shadow-2xs cursor-pointer"
            >
              <UserPlus className="w-4 h-4 text-amber-800 shrink-0" />
              <span>Add Employee</span>
            </button>
          )}

          {/* Add Attendance Record Button */}
          {canManageHr && (
            <button
              type="button"
              onClick={handleOpenAddAttendance}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-all shadow-2xs cursor-pointer"
            >
              <UserCheck className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Record Attendance</span>
            </button>
          )}

          {/* Quick GPS Punch In */}
          {canPunchAttendance && (
            <button
              type="button"
              onClick={handlePunchAttendance}
              disabled={isPunching}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
            >
              <MapPin className="w-4 h-4 shrink-0" />
              <span>{isPunching ? 'Verifying GPS...' : 'Start Work (GPS)'}</span>
            </button>
          )}

          {/* Quick Apply Leave CTA */}
          {canApplyLeave && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('LEAVES');
                setLeaveApplySignal(s => s + 1);
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-slate-800 bg-amber-100/80 hover:bg-amber-200/80 border border-amber-300/80 rounded-xl transition-all shadow-2xs cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4 text-amber-800 shrink-0" />
              <span>Apply Leave</span>
            </button>
          )}

          {/* Quick Submit Expense Claim CTA */}
          {canAccessExpenseClaims && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('EXPENSES');
                setExpenseSubmitSignal(s => s + 1);
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl transition-all shadow-2xs cursor-pointer"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>Submit Expense Claim</span>
            </button>
          )}

          {/* Excel Hub (Admin / HR Directory Only) */}
          {(canViewDirectory || canManageHr) && (
            <button
              type="button"
              onClick={() => openImportExportModal(activeTab === 'ATTENDANCE' ? 'Attendance' : 'Employees')}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl shadow-2xs transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>Excel Hub</span>
            </button>
          )}
        </div>
      </div>

      {/* Navigation Tabs and Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 sm:p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs min-w-0">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl overflow-x-auto max-w-full">
          {canViewDirectory && (
            <button
              type="button"
              onClick={() => setActiveTab('EMPLOYEES')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === 'EMPLOYEES' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Team Directory ({employees.length})
            </button>
          )}
          {canAccessPersonalAttendance && (
            <button
              type="button"
              onClick={() => setActiveTab('ATTENDANCE')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === 'ATTENDANCE' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {canViewAllAttendance ? 'Daily GPS Attendance' : 'My Daily Attendance'}
              {attendanceSummaryCount !== null ? ` (${attendanceSummaryCount})` : ''}
            </button>
          )}
          {(canProcessPayroll || canManageHr) && (
            <button
              type="button"
              onClick={() => setActiveTab('PAYROLL')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'PAYROLL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly Salary Register
            </button>
          )}
          {(canApplyLeave || canReviewLeaves) && (
            <button
              type="button"
              onClick={() => setActiveTab('LEAVES')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'LEAVES' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>Leave Management</span>
            </button>
          )}
          {canAccessExpenseClaims && (
            <button
              type="button"
              onClick={() => setActiveTab('EXPENSES')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'EXPENSES' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Receipt className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>Expense Claims</span>
              {pendingExpenseClaimsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-mono font-bold tabular-nums">
                  {pendingExpenseClaimsCount}
                </span>
              )}
            </button>
          )}
        </div>

        {(activeTab === 'EMPLOYEES' || activeTab === 'ATTENDANCE') && (
          <div className="relative w-full sm:w-72 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                activeTab === 'EMPLOYEES'
                  ? 'Search employee, role, code, site...'
                  : 'Search employee, date, location...'
              }
              className="w-full min-h-[44px] sm:min-h-0 text-xs pl-8 pr-3 py-2 border border-slate-200 rounded-xl bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>
        )}
      </div>

      {/* TAB 1: EMPLOYEES */}
      {activeTab === 'EMPLOYEES' && (() => {
        const isInitialWaiting =
          employees.length === 0 &&
          (authLoading ||
            employeeFetchStatus === 'loading' ||
            employeeFetchStatus === 'retrying' ||
            (employeeFetchStatus === 'idle' && !hasAuthoritativeFetch));
        const isBlockingError = employees.length === 0 && employeeFetchStatus === 'error' && Boolean(employeeError);
        const isEmptyAuthoritative =
          !isInitialWaiting &&
          !isBlockingError &&
          !employeeError &&
          hasAuthoritativeFetch &&
          employeeFetchStatus === 'success' &&
          filteredEmployees.length === 0;
        const isRefreshing = employeeFetchStatus === 'loading' || employeeFetchStatus === 'retrying';

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  {isInitialWaiting
                    ? 'Loading team directory from MySQL...'
                    : `Showing ${filteredEmployees.length} of ${employees.length} team members`}
                </span>
                {lastSyncedAt && !isInitialWaiting && (
                  <span className="hidden sm:inline-block text-[11px] text-slate-400">
                    • Synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadEmployees({ manual: true })}
                  disabled={isRefreshing || authLoading}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                  title="Reload employees directly from MySQL"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-600' : 'text-slate-500'}`} />
                  <span>{isRefreshing ? 'Syncing...' : 'Refresh'}</span>
                </button>
                {canManageHr && (
                  <button
                    type="button"
                    onClick={handleOpenAddEmployee}
                    className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Employee</span>
                  </button>
                )}
              </div>
            </div>

            {/* Non-blocking warning banner when records exist but background refresh failed */}
            {employeeError && employees.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Could not refresh latest directory from MySQL ({employeeError.category})</p>
                    <p className="text-amber-800/90 mt-0.5">
                      {employeeError.message}
                      {employeeError.requestId ? ` (Ref: ${employeeError.requestId})` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadEmployees({ manual: true })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Refresh</span>
                </button>
              </div>
            )}

            {isInitialWaiting ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-slate-200/80 shadow-2xs space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 mx-auto">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {employeeFetchStatus === 'retrying'
                      ? `Reconnecting to MySQL Employee Directory (Attempt ${retryAttempt} of ${MAX_AUTO_RETRIES})...`
                      : 'Loading Employee Directory...'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    Verifying session and fetching live team records from the production MySQL database.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-w-3xl mx-auto pt-2">
                  {[0, 1, 2].map(idx => (
                    <div key={idx} className="h-24 rounded-xl bg-slate-100/80 animate-pulse border border-slate-200/60" />
                  ))}
                </div>
              </div>
            ) : isBlockingError && employeeError ? (
              <div className="bg-white rounded-2xl p-10 text-center border border-rose-200 shadow-2xs">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 mx-auto mb-3">
                  {employeeError.category === 'AUTH' ? (
                    <ShieldAlert className="w-6 h-6" />
                  ) : employeeError.category === 'NETWORK' || employeeError.category === 'TIMEOUT' ? (
                    <WifiOff className="w-6 h-6" />
                  ) : (
                    <AlertTriangle className="w-6 h-6" />
                  )}
                </div>
                <h3 className="font-bold text-slate-900 text-sm">
                  {employeeError.category === 'AUTH'
                    ? 'Session or Permission Required'
                    : employeeError.category === 'NETWORK' || employeeError.category === 'TIMEOUT'
                      ? 'Connection Issue Loading Employees'
                      : 'Database Unavailable Loading Employees'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                  {employeeError.message}
                </p>
                {employeeError.requestId && (
                  <p className="text-[11px] font-mono text-slate-400 mt-2">
                    Request ID: {employeeError.requestId}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadEmployees({ manual: true })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl shadow-2xs transition-all cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Loading Employees</span>
                  </button>
                  {employeeError.category === 'AUTH' && employeeError.status === 401 && (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all cursor-pointer"
                    >
                      <span>Reload Session</span>
                    </button>
                  )}
                </div>
              </div>
            ) : isEmptyAuthoritative ? (
              <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/80 shadow-2xs">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 mx-auto mb-3">
                  <UserPlus className="w-6 h-6" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">No Employees Found</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  {searchTerm.trim()
                    ? 'No team members match your current search filter.'
                    : 'Your MySQL team directory currently has 0 employee records.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {searchTerm.trim() ? (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all cursor-pointer"
                    >
                      <span>Clear Search Filter</span>
                    </button>
                  ) : (
                    canManageHr && (
                      <button
                        type="button"
                        onClick={handleOpenAddEmployee}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-2xs transition-all cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Register First Employee</span>
                      </button>
                    )
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredEmployees.map(e => (
                <div
                  key={e.id}
                  className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs hover:border-amber-300 transition-all flex flex-col justify-between group"
                >
                  <div>
                    {/* Top Row: Code, Department, Status, and Action Buttons */}
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono">
                          {e.employeeCode}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                          {e.department}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getStatusBadge(e.status)}`}>
                          {e.status}
                        </span>

                        {/* Edit Employee Action */}
                        {canManageHr && (
                          <button
                            type="button"
                            onClick={() => handleOpenEditEmployee(e)}
                            aria-label={`Edit ${e.name}`}
                            title="Edit Employee"
                            className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-1.5 text-slate-400 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Delete Employee Action */}
                        {canDeleteHr && (
                          <button
                            type="button"
                            onClick={() => handleOpenDeleteEmployee(e)}
                            aria-label={`Delete ${e.name}`}
                            title="Delete Employee"
                            className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Employee Profile Header */}
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-slate-700 text-xs shrink-0 overflow-hidden">
                        {e.photoUrl ? (
                          <img
                            src={e.photoUrl}
                            alt={e.name}
                            className="w-full h-full object-cover"
                            onError={(ev) => {
                              // Fallback on broken images
                              (ev.target as HTMLElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <span>{(e.name || 'EM').slice(0, 2).toUpperCase()}</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-bold text-base text-slate-900 truncate">{e.name || 'Employee'}</h3>
                        <p className="text-xs text-slate-500 font-medium truncate">{e.designation || '-'}</p>
                      </div>
                    </div>

                    {/* Contact & Location Details */}
                    <div className="space-y-1.5 mt-4 text-xs text-slate-600">
                      <p className="flex items-center gap-2 truncate">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{e.phone}</span>
                      </p>
                      <p className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{e.email}</span>
                      </p>
                      <p className="flex items-center gap-2 truncate">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>Joined: {e.joiningDate}</span>
                      </p>
                      {e.currentSiteLocation && (
                        <p className="flex items-center gap-2 truncate text-slate-700 font-medium">
                          <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="truncate">{e.currentSiteLocation}</span>
                        </p>
                      )}
                      {(e.bankName || e.bankAccountNumber || e.esicNumber) && (
                        <p className="flex items-center gap-2 truncate text-[11px] text-slate-600">
                          <Landmark className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">
                            {[
                              e.bankName,
                              e.bankAccountNumber ? `A/c ${e.bankAccountNumber}` : '',
                              e.ifscCode ? `(${e.ifscCode})` : '',
                              e.esicNumber ? `ESIC: ${e.esicNumber}` : ''
                            ].filter(Boolean).join(' • ')}
                          </span>
                        </p>
                      )}
                      {(e.emergencyContactPerson || e.emergencyContactNumber) && (
                        <p className="flex items-center gap-2 truncate text-[11px] text-slate-600">
                          <HeartPulse className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          <span className="truncate">
                            Emergency: {[e.emergencyContactPerson, e.emergencyContactNumber].filter(Boolean).join(' — ')}
                          </span>
                        </p>
                      )}
                      <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                        {e.loginEnabled ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200" title={`ERP Access: ${e.systemRole || 'Active'}`}>
                            <Key className="w-2.5 h-2.5" />
                            <span>ERP: {e.systemRole || 'User'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200" title="No ERP Login account assigned">
                            <span>No ERP Access</span>
                          </span>
                        )}
                        {e.accountStatus === 'DISABLED' && e.loginEnabled && (
                          <span className="inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                            Suspended
                          </span>
                        )}
                        {Boolean(e.isFieldWorker) && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200" title="Enabled for Live GPS Location Sharing">
                            <MapPin className="w-2.5 h-2.5 text-amber-600" />
                            <span>Field GPS</span>
                          </span>
                        )}
                        {Boolean(e.documents && e.documents.length > 0) && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200"
                            title={`${e.documents?.length} HR Document${(e.documents?.length || 0) > 1 ? 's' : ''} attached`}
                          >
                            <FileText className="w-2.5 h-2.5" />
                            <span>{e.documents?.length} Doc{(e.documents?.length || 0) > 1 ? 's' : ''}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Compensation & Edit Footer */}
                  <div className="pt-4 mt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="text-slate-500 flex items-center gap-1">
                      <DollarSign className="w-3.5 h-3.5 text-slate-400" />
                      <span>Monthly Pay</span>
                    </span>
                    <span className="font-bold text-slate-900">₹{formatINR(e.salaryMonthly)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        );
      })()}

      {/* TAB 2: ATTENDANCE */}
      {activeTab === 'ATTENDANCE' && (
        <div className="space-y-4">
          {!canViewAllAttendance && (
            <TodayAttendanceCard
              onPunchSuccess={() => {
                invalidateDailyAttendanceCache();
                setAttendanceRefreshSignal(s => s + 1);
                window.dispatchEvent(new CustomEvent('solarpulse_work_status_changed'));
              }}
            />
          )}
          <DailyGpsAttendanceTab
            canManageHr={canManageHr}
            canViewAllAttendance={canViewAllAttendance}
            canDeleteHr={canDeleteHr}
            canApproveFuel={canApproveFuel}
            currentUserId={currentUser?.id}
            currentUserName={currentUser?.name}
            searchTerm={searchTerm}
            refreshSignal={attendanceRefreshSignal}
            updatingFuelId={updatingFuelId}
            onOpenAddAttendance={handleOpenAddAttendance}
            onOpenEditAttendance={handleOpenEditAttendance}
            onOpenDeleteAttendance={handleOpenDeleteAttendance}
            onApproveFuel={id => void handleUpdateFuelApproval(id, 'APPROVED')}
            onOpenRejectFuel={(rec, fuelKm) =>
              setFuelRejectModal({
                isOpen: true,
                attendanceId: rec.id,
                employeeName: rec.employeeName || 'Employee',
                date: rec.date,
                km: fuelKm,
                reason: '',
                error: null
              })
            }
            onSummaryCountChange={setAttendanceSummaryCount}
          />
        </div>
      )}

      {/* TAB 3: PAYROLL */}
      {activeTab === 'PAYROLL' && (
        <div className="space-y-4">
          {/* Payroll Cycle Control Header */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div>
                <span className="text-xs font-bold text-slate-900 block">
                  Payroll Cycle & Monthly Salary Register
                </span>
                <p className="text-[11px] text-slate-500">
                  Fixed master base salaries, variable overtime, site expense claims, and statutory deductions
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1 sm:pt-0">
                <span className="text-xs font-bold text-slate-500">Period:</span>
                <select
                  aria-label="Filter by Payroll Period"
                  value={selectedCycle}
                  onChange={e => setSelectedCycle(e.target.value)}
                  className="min-h-[44px] sm:min-h-0 text-xs font-bold border border-slate-200 rounded-xl px-3 py-1.5 bg-slate-50 focus:ring-2 focus:ring-amber-500 text-slate-800 cursor-pointer shadow-2xs"
                >
                  {payrollYearGroups.map(group => (
                    <optgroup key={group.year} label={group.groupLabel}>
                      {group.options.map(opt => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Status filter buttons */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => setPayrollStatusFilter('ALL')}
                  className={`min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    payrollStatusFilter === 'ALL'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All ({employeePayrollRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPayrollStatusFilter('GENERATED')}
                  className={`min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    payrollStatusFilter === 'GENERATED'
                      ? 'bg-white text-emerald-800 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Slips Generated ({payrollSummary.generatedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setPayrollStatusFilter('PENDING')}
                  className={`min-h-[40px] sm:min-h-0 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    payrollStatusFilter === 'PENDING'
                      ? 'bg-white text-amber-800 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pending ({employeePayrollRows.length - payrollSummary.generatedCount})
                </button>
              </div>

              {/* Top Generate Button */}
              {canProcessPayroll && (
                <button
                  type="button"
                  onClick={() => handleOpenGeneratePayslip()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-0 px-3.5 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl shadow-2xs transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Generate Payslip</span>
                </button>
              )}
            </div>
          </div>

          {/* Payroll KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Fixed Base Payroll</span>
              <span className="text-sm font-bold text-slate-800 tabular-nums">₹{formatINR(payrollSummary.totalBaseSalary)}</span>
              <span className="text-[10px] text-slate-400 block mt-0.5">Master rates</span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs">
              <span className="text-[10px] uppercase font-bold text-emerald-600 block mb-0.5">Overtime Amount</span>
              <span className="text-sm font-bold text-emerald-700 tabular-nums">+₹{formatINR(payrollSummary.totalOvertime)}</span>
              <span className="text-[10px] text-slate-400 block mt-0.5">Variable earnings</span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs">
              <span className="text-[10px] uppercase font-bold text-sky-600 block mb-0.5">Approved Expenses</span>
              <span className="text-sm font-bold text-sky-700 tabular-nums">+₹{formatINR(payrollSummary.totalExpenses)}</span>
              <span className="text-[10px] text-slate-400 block mt-0.5">Travel & site claims</span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs">
              <span className="text-[10px] uppercase font-bold text-rose-600 block mb-0.5">Total Deductions</span>
              <span className="text-sm font-bold text-rose-700 tabular-nums">-₹{formatINR(payrollSummary.totalDeductions)}</span>
              <span className="text-[10px] text-slate-400 block mt-0.5">PF, TDS & statutory</span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-emerald-200 shadow-2xs bg-emerald-50/30">
              <span className="text-[10px] uppercase font-bold text-emerald-800 block mb-0.5">Total Net Disbursed</span>
              <span className="text-sm font-black text-emerald-800 tabular-nums">₹{formatINR(payrollSummary.totalNetPay)}</span>
              <span className="text-[10px] text-emerald-600 block mt-0.5 tabular-nums">{payrollSummary.generatedCount} vouchers</span>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 shadow-2xs">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">Cycle Completion</span>
              <span className="text-sm font-bold text-slate-900 tabular-nums">
                {payrollSummary.generatedCount} / {payrollSummary.totalEmployees}
              </span>
              <div className="w-full bg-slate-100 rounded-full h-1.5 mt-1.5 overflow-hidden">
                <div
                  className="bg-amber-500 h-1.5 rounded-full"
                  style={{
                    width: `${Math.round((payrollSummary.generatedCount / (payrollSummary.totalEmployees || 1)) * 100)}%`
                  }}
                />
              </div>
            </div>
          </div>

          {/* Comprehensive Payroll Register */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
            {/* Mobile Card Layout (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredPayrollRows.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-400">
                  No employee payroll records found matching your filter for {selectedCycle}.
                </div>
              ) : (
                filteredPayrollRows.map(row => {
                  const emp = row.employee;
                  const slip = row.payslip;
                  const otPlusAllow = slip ? Number(slip.overtimeAmount || 0) + Number(slip.allowancesAmount || 0) : 0;
                  const expTotal = slip ? Number(slip.totalAdditionalExpenses || 0) + Number(slip.totalExpenseReimbursements || 0) : 0;

                  return (
                    <div key={emp.id} className="p-4 space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-800 flex items-center justify-center font-bold text-xs shrink-0">
                            {(emp.name || 'EM').slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <span className="font-bold text-slate-900 block truncate">{emp.name || 'Employee'}</span>
                            <span className="font-mono text-[10px] text-slate-500 block truncate">
                              {emp.employeeCode || emp.id} • {emp.department || '-'}
                            </span>
                          </div>
                        </div>
                        {slip ? (
                          <span
                            className={`inline-block text-[10px] px-2 py-0.5 rounded font-bold border shrink-0 ${
                              slip.status === 'PAID'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {slip.status}
                          </span>
                        ) : (
                          <span className="inline-block text-[10px] px-2 py-0.5 rounded font-bold bg-slate-100 text-slate-500 border border-slate-200 shrink-0">
                            PENDING
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 tabular-nums">
                        <div>
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Base Salary</span>
                          <span className="font-semibold text-slate-800">₹{formatINR(emp.salaryMonthly)}</span>
                        </div>
                        <div>
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Net Payable</span>
                          <span className="font-black text-slate-900">
                            ₹{formatINR(slip ? slip.netPay : emp.salaryMonthly)}
                          </span>
                        </div>
                        {otPlusAllow > 0 && (
                          <div>
                            <span className="text-[10px] uppercase font-bold text-emerald-600 block">OT / Allow.</span>
                            <span className="font-semibold text-emerald-700">+₹{formatINR(otPlusAllow)}</span>
                          </div>
                        )}
                        {expTotal > 0 && (
                          <div>
                            <span className="text-[10px] uppercase font-bold text-sky-600 block">Expenses</span>
                            <span className="font-semibold text-sky-700">+₹{formatINR(expTotal)}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {slip ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenViewPayslip(slip)}
                              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5 text-amber-700" />
                              <span>View Slip</span>
                            </button>
                            {canProcessPayroll && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditPayslip(slip)}
                                className="min-h-[44px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                            )}
                            {canDeleteHr && (
                              <button
                                type="button"
                                onClick={() => handleOpenDeletePayslip(slip)}
                                className="min-h-[44px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        ) : canProcessPayroll ? (
                          <button
                            type="button"
                            onClick={() => handleOpenGeneratePayslip(emp)}
                            className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Generate Slip</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Department & Role</th>
                    <th className="py-3 px-4">Fixed Base Salary</th>
                    <th className="py-3 px-4">Overtime (₹)</th>
                    <th className="py-3 px-4">Expenses (₹)</th>
                    <th className="py-3 px-4">Deductions (₹)</th>
                    <th className="py-3 px-4">Gross Earnings (₹)</th>
                    <th className="py-3 px-4">Net Payable (₹)</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayrollRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-400">
                        No employee payroll records found matching your filter for {selectedCycle}.
                      </td>
                    </tr>
                  ) : (
                    filteredPayrollRows.map(row => {
                      const emp = row.employee;
                      const slip = row.payslip;

                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70 transition-colors">
                          {/* Employee */}
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-800 flex items-center justify-center font-bold text-xs shrink-0">
                                {(emp.name || 'EM').slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <span className="font-bold text-slate-900 block">{emp.name || 'Employee'}</span>
                                <span className="font-mono text-[10px] text-slate-400">{emp.employeeCode || emp.id}</span>
                              </div>
                            </div>
                          </td>

                          {/* Department & Role */}
                          <td className="py-3.5 px-4 text-slate-600">
                            <span className="font-medium text-slate-800 block">{emp.department || '-'}</span>
                            <span className="text-[10px] text-slate-400">{emp.designation || '-'}</span>
                          </td>

                          {/* Fixed Base Salary (Read-only from employee record) */}
                          <td className="py-3.5 px-4">
                            <span className="font-semibold text-slate-800 block">
                              ₹{formatINR(emp.salaryMonthly)}
                            </span>
                            <span className="text-[10px] text-slate-400">Fixed Base</span>
                          </td>

                          {/* Overtime & Allowances */}
                          <td className="py-3.5 px-4">
                            {slip && (Number(slip.overtimeAmount) + Number(slip.allowancesAmount || 0)) > 0 ? (
                              <div>
                                <span className="font-semibold text-emerald-700 font-mono tabular-nums">
                                  +₹{formatINR(Number(slip.overtimeAmount || 0) + Number(slip.allowancesAmount || 0))}
                                </span>
                                <span className="text-[10px] text-slate-400 block">
                                  {Number(slip.overtimeAmount || 0) > 0
                                    ? slip.overtimeType === 'CALCULATED'
                                      ? `${slip.overtimeHours ?? 0}h OT`
                                      : 'OT'
                                    : ''}
                                  {Number(slip.overtimeAmount || 0) > 0 && Number(slip.allowancesAmount || 0) > 0 ? ' + ' : ''}
                                  {Number(slip.allowancesAmount || 0) > 0 ? 'Allowances' : ''}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[11px]">-</span>
                            )}
                          </td>

                          {/* Expense Reimbursements & Claims */}
                          <td className="py-3.5 px-4">
                            {slip && (Number(slip.totalAdditionalExpenses || 0) + Number(slip.totalExpenseReimbursements || 0)) > 0 ? (
                              <div>
                                <span className="font-semibold text-sky-700 font-mono tabular-nums">
                                  +₹{formatINR(Number(slip.totalAdditionalExpenses || 0) + Number(slip.totalExpenseReimbursements || 0))}
                                </span>
                                <span className="text-[10px] text-slate-400 block">
                                  {(slip.expenseReimbursements?.length || 0) > 0
                                    ? `${slip.expenseReimbursements?.length} approved claim(s)`
                                    : `${slip.additionalExpenses?.length || 0} item(s)`}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[11px]">-</span>
                            )}
                          </td>

                          {/* Deductions & TDS */}
                          <td className="py-3.5 px-4">
                            {slip && Number(slip.totalDeductions) > 0 ? (
                              <div>
                                <span className="font-semibold text-rose-700 font-mono tabular-nums">
                                  -₹{formatINR(slip.totalDeductions)}
                                </span>
                                <span className="text-[10px] text-slate-400 block">
                                  {slip.deductions?.length || 0} item(s)
                                  {Number(slip.tdsAmount || 0) > 0 ? ` · TDS ₹${formatINR(slip.tdsAmount)}` : ''}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[11px]">-</span>
                            )}
                          </td>

                          {/* Gross Earnings */}
                          <td className="py-3.5 px-4 font-semibold text-slate-800 font-mono tabular-nums">
                            {slip ? (
                              <span>₹{formatINR(slip.grossEarnings)}</span>
                            ) : (
                              <span className="text-slate-400 text-[11px]">₹{formatINR(emp.salaryMonthly)} (Est.)</span>
                            )}
                          </td>

                          {/* Net Payable */}
                          <td className="py-3.5 px-4 font-mono tabular-nums">
                            {slip ? (
                              <span className="font-black text-slate-900 text-sm">
                                ₹{formatINR(slip.netPay)}
                              </span>
                            ) : (
                              <span className="font-medium text-slate-400 text-xs">
                                ₹{formatINR(emp.salaryMonthly)} (Pending)
                              </span>
                            )}
                          </td>

                          {/* Status */}
                          <td className="py-3.5 px-4">
                            {slip ? (
                              <div className="space-y-1">
                                <span
                                  className={`inline-block text-[10px] px-2 py-0.5 rounded font-bold border ${
                                    slip.status === 'PAID'
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {slip.status}
                                </span>
                                {slip.journalEntryId && (
                                  <span className="block text-[9px] font-mono text-indigo-700">
                                    GL: {slip.journalEntryId}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="inline-block text-[10px] px-2 py-0.5 rounded font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                PENDING
                              </span>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="py-3.5 px-4 text-right">
                            {slip ? (
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenViewPayslip(slip)}
                                  title="View and Print Payslip Voucher"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5 text-amber-700" />
                                  <span>View Slip</span>
                                </button>
                                {canProcessPayroll && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditPayslip(slip)}
                                    title="Edit Payslip Breakdown"
                                    className="p-1.5 text-slate-400 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDeleteHr && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDeletePayslip(slip)}
                                    title="Delete Payslip"
                                    className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ) : canProcessPayroll ? (
                              <button
                                type="button"
                                onClick={() => handleOpenGeneratePayslip(emp)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Generate Slip</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400 italic">Pending</span>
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
        </div>
      )}

      {/* TAB 4: EMPLOYEE LEAVE MANAGEMENT */}
      {activeTab === 'LEAVES' && (
        <LeaveManagementView
          employees={employees}
          searchTerm={searchTerm}
          openApplySignal={leaveApplySignal}
        />
      )}

      {/* TAB 5: EMPLOYEE EXPENSE CLAIMS & APPROVALS */}
      {activeTab === 'EXPENSES' && (
        <EmployeeExpenseClaimsView
          employees={employees}
          openSubmitSignal={expenseSubmitSignal}
          onPendingCountChange={setScopedPendingClaimsCount}
          onClaimsChanged={() => setLocalUpdateCounter(c => c + 1)}
        />
      )}

      {/* Add / Edit Employee Modal */}
      <EmployeeModal
        isOpen={isEmployeeModalOpen}
        onClose={() => setIsEmployeeModalOpen(false)}
        onSave={handleSaveEmployee}
        employeeToEdit={employeeToEdit}
        existingEmployees={employees}
      />

      {/* Add / Edit Attendance Modal */}
      <AttendanceModal
        isOpen={isAttendanceModalOpen}
        onClose={() => setIsAttendanceModalOpen(false)}
        onSave={handleSaveAttendance}
        recordToEdit={attendanceToEdit}
        employees={employees.length > 0 ? employees : attendanceEmployeeOptions}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteConfirmDialog
        isOpen={deleteDialog.isOpen}
        title={deleteDialog.title}
        description={deleteDialog.description}
        details={deleteDialog.details}
        confirmLabel="Delete Permanently"
        isProcessing={isDeleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!isDeleting) {
            setDeleteError(null);
            setDeleteDialog(prev => ({ ...prev, isOpen: false }));
          }
        }}
      />

      {/* Payslip Generator & Editor Modal */}
      {isPayslipModalOpen && (
        <PayslipGeneratorModal
          isOpen={isPayslipModalOpen}
          onClose={() => {
            setIsPayslipModalOpen(false);
            setPayslipToEdit(null);
          }}
          onSave={handleSavePayslip}
          employee={employeeForPayslip}
          existingPayslip={payslipToEdit}
          allEmployees={employees}
          initialMonth={selectedCycle}
          attendanceLogs={attendance}
        />
      )}

      {/* Payslip View & Print Voucher Modal */}
      {payslipToView && (
        <PayslipViewModal
          isOpen={Boolean(payslipToView)}
          onClose={() => setPayslipToView(null)}
          payslip={payslipToView}
          onEdit={(slip) => handleOpenEditPayslip(slip)}
        />
      )}

      {/* Fuel Claim Rejection Reason Modal */}
      {fuelRejectModal.isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="fuel-reject-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-rose-50/70">
              <h3 id="fuel-reject-title" className="text-sm font-bold text-slate-900">
                Reject Fuel Reimbursement Claim
              </h3>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {fuelRejectModal.employeeName} • {fuelRejectModal.date} • {fuelRejectModal.km} km
              </p>
            </div>
            <form onSubmit={handleConfirmRejectFuel} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Rejection Reason <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={fuelRejectModal.reason}
                  onChange={e =>
                    setFuelRejectModal(prev => ({ ...prev, reason: e.target.value, error: null }))
                  }
                  placeholder="Specify why this odometer/fuel claim is rejected (e.g., unclear meter photo, discrepancy in site travel)..."
                  className="w-full text-xs border border-slate-300 rounded-xl p-2.5 bg-white text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-rose-500"
                />
                {fuelRejectModal.error && (
                  <p className="text-[11px] text-rose-600 font-semibold mt-1">{fuelRejectModal.error}</p>
                )}
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setFuelRejectModal(prev => ({ ...prev, isOpen: false, error: null }))}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl cursor-pointer"
                >
                  Confirm Rejection
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
