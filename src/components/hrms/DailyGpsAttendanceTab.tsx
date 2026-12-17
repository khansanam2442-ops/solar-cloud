import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AttendanceFilterOptionsResponse,
  AttendanceRecord,
  DailyAttendanceQuery,
  DailyAttendanceResponse,
  DailyAttendanceSortBy
} from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import {
  ArrowDownUp,
  Calendar,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  FilterX,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Users
} from 'lucide-react';

const AttendanceGpsMapModal = lazy(() =>
  import('./AttendanceGpsMapModal').then(m => ({ default: m.AttendanceGpsMapModal }))
);

interface FilterState {
  date: string;
  employeeId: string;
  department: string;
  status: string;
  sortBy: DailyAttendanceSortBy;
  sortDir: 'ASC' | 'DESC';
  page: number;
  limit: number;
}

// Strict in-memory session cache (never localStorage/sessionStorage) for instant SPA tab switching
const dailyPageCache = new Map<string, DailyAttendanceResponse>();
let cachedFilterOptions: AttendanceFilterOptionsResponse | null = null;
let cachedFilterOptionsUserKey: string | null = null;
let rememberedFilters: FilterState | null = null;
let rememberedFiltersUserKey: string | null = null;

export function invalidateDailyAttendanceCache(): void {
  dailyPageCache.clear();
}

export function resetDailyAttendanceSessionCache(): void {
  dailyPageCache.clear();
  cachedFilterOptions = null;
  cachedFilterOptionsUserKey = null;
  rememberedFilters = null;
  rememberedFiltersUserKey = null;
}

function getLocalTodayYYYYMMDD(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLocalYesterdayYYYYMMDD(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildCacheKey(
  filters: FilterState,
  search: string,
  userKey: string,
  canViewAll: boolean
): string {
  return JSON.stringify({
    userKey,
    canViewAll,
    date: filters.date,
    employeeId: canViewAll ? filters.employeeId : 'SELF',
    department: canViewAll ? filters.department : 'SELF',
    status: filters.status,
    search: search.trim().toLowerCase(),
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
    page: filters.page,
    limit: filters.limit
  });
}

function formatGpsDisplay(record: AttendanceRecord): string {
  if (
    typeof record.checkInLat === 'number' &&
    Number.isFinite(record.checkInLat) &&
    typeof record.checkInLng === 'number' &&
    Number.isFinite(record.checkInLng)
  ) {
    return `${record.checkInLat.toFixed(4)}°, ${record.checkInLng.toFixed(4)}°`;
  }
  if (
    typeof record.checkInGps === 'object' &&
    record.checkInGps !== null &&
    typeof record.checkInGps.latitude === 'number' &&
    typeof record.checkInGps.longitude === 'number'
  ) {
    return `${record.checkInGps.latitude.toFixed(4)}°, ${record.checkInGps.longitude.toFixed(4)}°`;
  }
  if (typeof record.checkInGps === 'string' && record.checkInGps.trim()) {
    return record.checkInGps;
  }
  return '-';
}

function getAttendanceStatusBadge(status: AttendanceRecord['status']): string {
  switch (status) {
    case 'PRESENT':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'FIELD VISIT':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'LATE':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'HALF DAY':
      return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    case 'ABSENT':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-800 border-slate-200';
  }
}

interface DailyGpsAttendanceTabProps {
  canManageHr: boolean;
  canViewAllAttendance: boolean;
  canDeleteHr: boolean;
  canApproveFuel: boolean;
  currentUserId?: string;
  currentUserName?: string;
  searchTerm: string;
  refreshSignal: number;
  updatingFuelId: string | null;
  onOpenAddAttendance: () => void;
  onOpenEditAttendance: (rec: AttendanceRecord) => void;
  onOpenDeleteAttendance: (rec: AttendanceRecord) => void;
  onApproveFuel: (attendanceId: string) => void;
  onOpenRejectFuel: (rec: AttendanceRecord, fuelKm: number) => void;
  onSummaryCountChange?: (count: number) => void;
}

export const DailyGpsAttendanceTab: React.FC<DailyGpsAttendanceTabProps> = ({
  canManageHr,
  canViewAllAttendance,
  canDeleteHr,
  canApproveFuel,
  currentUserId,
  currentUserName,
  searchTerm,
  refreshSignal,
  updatingFuelId,
  onOpenAddAttendance,
  onOpenEditAttendance,
  onOpenDeleteAttendance,
  onApproveFuel,
  onOpenRejectFuel,
  onSummaryCountChange
}) => {
  const todayStr = useMemo(() => getLocalTodayYYYYMMDD(), []);
  const yesterdayStr = useMemo(() => getLocalYesterdayYYYYMMDD(), []);
  const sessionUserKey = `${currentUserId || 'anon'}:${canViewAllAttendance ? 'all' : 'self'}`;

  const [filters, setFilters] = useState<FilterState>(() => {
    if (rememberedFilters && rememberedFiltersUserKey === sessionUserKey) {
      return canViewAllAttendance
        ? rememberedFilters
        : { ...rememberedFilters, employeeId: 'ALL', department: 'ALL' };
    }
    return {
      date: todayStr,
      employeeId: 'ALL',
      department: 'ALL',
      status: 'ALL',
      sortBy: 'check_in_time',
      sortDir: 'DESC',
      page: 1,
      limit: 20
    };
  });

  const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(prev => {
        if (prev !== searchTerm) {
          setFilters(f => (f.page === 1 ? f : { ...f, page: 1 }));
        }
        return searchTerm;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  const lastSessionUserKeyRef = useRef<string>(sessionUserKey);
  useEffect(() => {
    if (lastSessionUserKeyRef.current !== sessionUserKey) {
      lastSessionUserKeyRef.current = sessionUserKey;
      resetDailyAttendanceSessionCache();
      setPageData(null);
      setIsInitialLoading(true);
      setFilterOptions({ employees: [], departments: [] });
      setFilters({
        date: todayStr,
        employeeId: 'ALL',
        department: 'ALL',
        status: 'ALL',
        sortBy: 'check_in_time',
        sortDir: 'DESC',
        page: 1,
        limit: 20
      });
    }
  }, [sessionUserKey, todayStr]);

  useEffect(() => {
    rememberedFilters = filters;
    rememberedFiltersUserKey = sessionUserKey;
  }, [filters, sessionUserKey]);

  const [filterOptions, setFilterOptions] = useState<AttendanceFilterOptionsResponse>(() =>
    cachedFilterOptions && cachedFilterOptionsUserKey === sessionUserKey
      ? cachedFilterOptions
      : { employees: [], departments: [] }
  );

  const initialCacheKey = buildCacheKey(filters, debouncedSearch, sessionUserKey, canViewAllAttendance);
  const [pageData, setPageData] = useState<DailyAttendanceResponse | null>(
    () => dailyPageCache.get(initialCacheKey) || null
  );
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(
    () => !dailyPageCache.has(initialCacheKey)
  );
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [mapModalRecord, setMapModalRecord] = useState<AttendanceRecord | null>(null);

  const activeRequestAbortRef = useRef<AbortController | null>(null);
  const lastRefreshSignalRef = useRef<number>(refreshSignal);

  // Fetch lightweight dropdown options once per session user
  useEffect(() => {
    if (cachedFilterOptions && cachedFilterOptionsUserKey === sessionUserKey) {
      setFilterOptions(cachedFilterOptions);
      return;
    }
    const controller = new AbortController();
    apiClient
      .getAttendanceFilterOptions(controller.signal)
      .then(opts => {
        if (!controller.signal.aborted) {
          cachedFilterOptions = opts;
          cachedFilterOptionsUserKey = sessionUserKey;
          setFilterOptions(opts);
        }
      })
      .catch(() => {
        // Non-blocking: attendance table still works even if filter dropdown list fails
      });
    return () => controller.abort();
  }, [sessionUserKey]);

  const fetchAttendancePage = useCallback(
    async (opts: { forceNetwork?: boolean } = {}) => {
      const key = buildCacheKey(filters, debouncedSearch, sessionUserKey, canViewAllAttendance);
      const cached = !opts.forceNetwork ? dailyPageCache.get(key) : undefined;

      if (cached) {
        setPageData(cached);
        setIsInitialLoading(false);
        setErrorMessage(null);
        onSummaryCountChange?.(cached.summary.totalForFilter);
      } else if (!pageData) {
        setIsInitialLoading(true);
      }

      if (activeRequestAbortRef.current) {
        activeRequestAbortRef.current.abort();
      }
      const controller = new AbortController();
      activeRequestAbortRef.current = controller;

      setIsRefreshing(true);
      setErrorMessage(null);

      try {
        const query: DailyAttendanceQuery = {
          date: filters.date,
          employeeId: canViewAllAttendance ? filters.employeeId : undefined,
          department: canViewAllAttendance ? filters.department : undefined,
          status: filters.status,
          search: debouncedSearch.trim() || undefined,
          sortBy: filters.sortBy,
          sortDir: filters.sortDir,
          page: filters.page,
          limit: filters.limit
        };
        const response = await apiClient.getDailyAttendance(query, controller.signal);
        if (controller.signal.aborted) return;

        dailyPageCache.set(key, response);
        setPageData(response);
        onSummaryCountChange?.(response.summary.totalForFilter);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Failed to load daily attendance logs.';
        setErrorMessage(msg);
      } finally {
        if (!controller.signal.aborted) {
          setIsInitialLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [filters, debouncedSearch, sessionUserKey, canViewAllAttendance, onSummaryCountChange]
  );

  // Fetch when filters/search change, or invalidate & force-fetch on external refreshSignal
  useEffect(() => {
    const force = refreshSignal !== lastRefreshSignalRef.current;
    if (force) {
      lastRefreshSignalRef.current = refreshSignal;
      dailyPageCache.clear();
    }
    void fetchAttendancePage({ forceNetwork: force });
  }, [fetchAttendancePage, refreshSignal]);

  // Refresh cleanly when employee work status changes inside the portal
  useEffect(() => {
    const handleWorkChanged = () => {
      dailyPageCache.clear();
      void fetchAttendancePage({ forceNetwork: true });
    };
    window.addEventListener('solarpulse_work_status_changed', handleWorkChanged);
    return () => window.removeEventListener('solarpulse_work_status_changed', handleWorkChanged);
  }, [fetchAttendancePage]);

  useEffect(() => {
    return () => {
      if (activeRequestAbortRef.current) {
        activeRequestAbortRef.current.abort();
      }
    };
  }, []);

  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters(prev => ({
      ...prev,
      [key]: value,
      page: key === 'page' ? (value as number) : 1
    }));
  };

  const resetAllFilters = () => {
    setFilters({
      date: todayStr,
      employeeId: 'ALL',
      department: 'ALL',
      status: 'ALL',
      sortBy: 'check_in_time',
      sortDir: 'DESC',
      page: 1,
      limit: filters.limit
    });
  };

  const hasCustomFilters =
    filters.date !== todayStr ||
    (canViewAllAttendance && filters.employeeId !== 'ALL') ||
    (canViewAllAttendance && filters.department !== 'ALL') ||
    filters.status !== 'ALL' ||
    Boolean(debouncedSearch.trim());

  const items = pageData?.items || [];
  const pagination = pageData?.pagination || {
    page: filters.page,
    limit: filters.limit,
    totalCount: 0,
    totalPages: 1
  };
  const summary = pageData?.summary || {
    totalForFilter: 0,
    presentCount: 0,
    fieldVisitCount: 0,
    lateCount: 0,
    halfDayCount: 0,
    absentCount: 0,
    activeInFieldCount: 0,
    verifiedGpsCount: 0,
    fuelClaimsCount: 0,
    latestAttendanceDate: null
  };

  const rangeStart = pagination.totalCount === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const rangeEnd = Math.min(pagination.totalCount, pagination.page * pagination.limit);

  return (
    <div className="space-y-4">
      {/* Compact KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            {filters.date === 'ALL' ? 'All Matching Logs' : `Logs (${filters.date})`}
          </span>
          <span className="text-lg font-black text-slate-900 tabular-nums mt-0.5 block">
            {summary.totalForFilter}
          </span>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 block">
            Present & Field
          </span>
          <span className="text-lg font-black text-emerald-700 tabular-nums mt-0.5 block">
            {summary.presentCount + summary.fieldVisitCount}
          </span>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-sky-600 block">
            Active In Field
          </span>
          <span className="text-lg font-black text-sky-700 tabular-nums mt-0.5 block">
            {summary.activeInFieldCount}
          </span>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
            GPS Verified
          </span>
          <span className="text-lg font-black text-slate-900 tabular-nums mt-0.5 block">
            {summary.verifiedGpsCount}
          </span>
        </div>
        <div className="col-span-2 sm:col-span-1 bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">
            Fuel Claims
          </span>
          <span className="text-lg font-black text-amber-700 tabular-nums mt-0.5 block">
            {summary.fuelClaimsCount}
          </span>
        </div>
      </div>

      {/* Main Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        {/* Card Header + Quick Date Actions */}
        <div className="p-4 bg-slate-50/80 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <span className="text-xs font-bold text-slate-900">
              {canViewAllAttendance ? 'GPS & Field Attendance Logs' : 'My Daily Attendance & GPS Logs'}
            </span>
            <p className="text-[11px] text-slate-500">
              {canViewAllAttendance
                ? filters.date === 'ALL'
                  ? 'Showing paginated attendance across all dates'
                  : `Showing attendance records for ${filters.date}`
                : filters.date === 'ALL'
                  ? 'Showing your personal attendance, GPS geotags, and work sessions across all dates'
                  : `Showing only your personal attendance and GPS records for ${filters.date}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => updateFilter('date', todayStr)}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                filters.date === todayStr
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => updateFilter('date', yesterdayStr)}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                filters.date === yesterdayStr
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => updateFilter('date', 'ALL')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                filters.date === 'ALL'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              All Dates
            </button>
            <button
              type="button"
              onClick={() => {
                dailyPageCache.clear();
                void fetchAttendancePage({ forceNetwork: true });
              }}
              disabled={isRefreshing}
              title="Refresh attendance from MySQL"
              className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-600' : ''}`} />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            {canManageHr && (
              <button
                type="button"
                onClick={onOpenAddAttendance}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Record Field Check-In</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter & Sorting Toolbar */}
        <div className="p-3 sm:p-4 border-b border-slate-200/80 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          {/* Date Picker */}
          <div className="relative">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Date
            </label>
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                value={filters.date === 'ALL' ? '' : filters.date}
                onChange={e => updateFilter('date', e.target.value || 'ALL')}
                aria-label="Filter attendance by date"
                className="w-full min-h-[44px] sm:min-h-[36px] text-xs pl-8 pr-2.5 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-amber-500 tabular-nums"
              />
            </div>
          </div>

          {/* Employee Filter (Admin/HR only) or Personal Scope Indicator */}
          {canViewAllAttendance ? (
            <>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Employee
                </label>
                <select
                  value={filters.employeeId}
                  onChange={e => updateFilter('employeeId', e.target.value)}
                  aria-label="Filter by employee"
                  className="w-full min-h-[44px] sm:min-h-[36px] text-xs px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                >
                  <option value="ALL">All Employees ({filterOptions.employees.length})</option>
                  {filterOptions.employees.map(emp => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
              </div>

              {/* Department Filter */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Department
                </label>
                <select
                  value={filters.department}
                  onChange={e => updateFilter('department', e.target.value)}
                  aria-label="Filter by department"
                  className="w-full min-h-[44px] sm:min-h-[36px] text-xs px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                >
                  <option value="ALL">All Departments</option>
                  {filterOptions.departments.map(dept => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Attendance Scope
              </label>
              <div className="w-full min-h-[44px] sm:min-h-[36px] px-3 py-1.5 border border-emerald-200 rounded-xl bg-emerald-50/70 text-emerald-900 text-xs font-semibold flex items-center justify-between gap-2">
                <span className="truncate">
                  {filterOptions.employees[0]?.name || currentUserName || 'My Attendance Records'}
                  {filterOptions.employees[0]?.employeeCode ? ` (${filterOptions.employees[0].employeeCode})` : ''}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-white text-emerald-700 border border-emerald-200 shrink-0">
                  Personal Only
                </span>
              </div>
            </div>
          )}

          {/* Status Filter */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Status
            </label>
            <select
              value={filters.status}
              onChange={e => updateFilter('status', e.target.value)}
              aria-label="Filter by attendance status"
              className="w-full min-h-[44px] sm:min-h-[36px] text-xs px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="PRESENT">Present</option>
              <option value="FIELD VISIT">Field Visit</option>
              <option value="ACTIVE_IN_FIELD">Currently In Field</option>
              <option value="LATE">Late</option>
              <option value="HALF DAY">Half Day</option>
              <option value="ABSENT">Absent</option>
            </select>
          </div>

          {/* Sort By */}
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Sort By
            </label>
            <div className="flex items-center gap-1.5">
              <select
                value={filters.sortBy}
                onChange={e => updateFilter('sortBy', e.target.value as DailyAttendanceSortBy)}
                aria-label="Sort attendance records by"
                className="flex-1 min-w-0 min-h-[44px] sm:min-h-[36px] text-xs px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              >
                <option value="check_in_time">Check-In Time</option>
                <option value="attendance_date">Date</option>
                <option value="employee_name">Employee Name</option>
                <option value="department">Department</option>
                <option value="status">Status</option>
                <option value="total_hours">Worked Hours</option>
              </select>
              <button
                type="button"
                onClick={() => updateFilter('sortDir', filters.sortDir === 'DESC' ? 'ASC' : 'DESC')}
                title={`Sort order: ${filters.sortDir === 'DESC' ? 'Descending' : 'Ascending'}`}
                className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center border border-slate-200 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Reset Filters */}
          <div className="flex items-end">
            <button
              type="button"
              onClick={resetAllFilters}
              disabled={!hasCustomFilters}
              className="w-full min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 disabled:opacity-45 cursor-pointer"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          </div>
        </div>

        {/* Inline Error Banner */}
        {errorMessage && (
          <div className="m-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-800">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => void fetchAttendancePage({ forceNetwork: true })}
              className="min-h-[40px] sm:min-h-0 px-3 py-1.5 font-bold bg-rose-600 text-white rounded-lg hover:bg-rose-700 cursor-pointer self-start sm:self-auto"
            >
              Retry
            </button>
          </div>
        )}

        {/* Localized Skeleton Loader (only when no cached data is present yet) */}
        {isInitialLoading ? (
          <div className="p-4 space-y-3" aria-busy="true" aria-label="Loading daily attendance records">
            {[0, 1, 2, 3, 4].map(row => (
              <div
                key={row}
                className="h-14 rounded-xl bg-slate-100 animate-pulse border border-slate-200/50"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <Users className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-800">
                {filters.date === 'ALL'
                  ? 'No attendance records found matching your filters.'
                  : `No GPS attendance logs recorded for ${filters.date}.`}
              </p>
              <p className="text-[11px] text-slate-500">
                Adjust the date or filters above, or jump directly to the most recent attendance logs.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {summary.latestAttendanceDate && filters.date !== summary.latestAttendanceDate && (
                <button
                  type="button"
                  onClick={() => updateFilter('date', summary.latestAttendanceDate!)}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl cursor-pointer tabular-nums"
                >
                  Jump to Latest ({summary.latestAttendanceDate})
                </button>
              )}
              {filters.date !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => updateFilter('date', 'ALL')}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                >
                  Show All Dates
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Card Layout (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {items.map(a => {
                const fuelKm = a.fuelExpense
                  ? a.fuelExpense.totalKmDriven ||
                    Math.max(
                      0,
                      Number(a.fuelExpense.finalOdometerReading || 0) -
                        Number(a.fuelExpense.initialOdometerReading || 0)
                    )
                  : 0;
                const hasFuel = Boolean(a.fuelExpense) && fuelKm > 0;
                const fuelStatus = a.fuelExpense?.approvalStatus || 'PENDING';
                const gpsDisplay = formatGpsDisplay(a);
                const hasOdometerPhotos = Boolean(
                  a.fuelExpense?.hasInitialOdometerImage ||
                    a.fuelExpense?.hasFinalOdometerImage ||
                    a.fuelExpense?.initialOdometerImageUrl ||
                    a.fuelExpense?.finalOdometerImageUrl
                );

                return (
                  <div key={a.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-xs shrink-0">
                          {(a.employeeName || 'EM').slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{a.employeeName || 'Staff Member'}</p>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
                            {a.date}
                            {a.department ? ` • ${a.department}` : ''}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-md font-bold border shrink-0 ${getAttendanceStatusBadge(
                          a.status
                        )}`}
                      >
                        {a.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 tabular-nums">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Check-In</span>
                        <span className="font-semibold text-slate-800">{a.checkInTime || '-'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Check-Out</span>
                        <span className={a.checkOutTime ? 'font-semibold text-slate-800' : 'text-slate-400 italic'}>
                          {a.checkOutTime || 'In Field'}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1 text-[11px] text-slate-600">
                      <p className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate font-medium text-slate-800">{a.siteLocation || 'General Site'}</span>
                        {gpsDisplay !== '-' && (
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                            ({gpsDisplay})
                          </span>
                        )}
                      </p>
                      {(a.totalDurationText || (a.sessionsCount ?? 0) > 1) && (
                        <p className="text-[11px] text-emerald-700 font-semibold tabular-nums">
                          {a.totalDurationText ? `Worked Duration: ${a.totalDurationText}` : ''}
                          {(a.sessionsCount ?? 0) > 1 ? ` • ${a.sessionsCount} sessions` : ''}
                        </p>
                      )}
                    </div>

                    {hasFuel && (
                      <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-amber-900 tabular-nums">
                            🚗 Fuel Claim: {fuelKm} km
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              fuelStatus === 'APPROVED'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : fuelStatus === 'REJECTED'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-amber-100 text-amber-800 border-amber-300'
                            }`}
                          >
                            {fuelStatus}
                          </span>
                        </div>
                        {canApproveFuel && fuelStatus !== 'APPROVED' && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={updatingFuelId === a.id}
                              onClick={() => onApproveFuel(a.id)}
                              className="flex-1 min-h-[44px] px-3 py-2 text-xs font-bold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                            >
                              {updatingFuelId === a.id ? 'Saving...' : 'Approve Fuel'}
                            </button>
                            {fuelStatus !== 'REJECTED' && (
                              <button
                                type="button"
                                disabled={updatingFuelId === a.id}
                                onClick={() => onOpenRejectFuel(a, fuelKm)}
                                className="flex-1 min-h-[44px] px-3 py-2 text-xs font-bold rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 cursor-pointer"
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {(gpsDisplay !== '-' || hasOdometerPhotos || (a.sessionsCount ?? 0) > 0) && (
                        <button
                          type="button"
                          onClick={() => setMapModalRecord(a)}
                          className="min-h-[44px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg cursor-pointer"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          <span>{hasOdometerPhotos ? 'Map & Photos' : 'GPS Map'}</span>
                        </button>
                      )}
                      {canManageHr && (
                        <button
                          type="button"
                          onClick={() => onOpenEditAttendance(a)}
                          className="min-h-[44px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-amber-50 hover:text-amber-800 rounded-lg cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                      )}
                      {canDeleteHr && (
                        <button
                          type="button"
                          onClick={() => onOpenDeleteAttendance(a)}
                          className="min-h-[44px] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Check-In</th>
                    <th className="py-3 px-4">Check-Out</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">GPS Geotag</th>
                    <th className="py-3 px-4">Site Location & Fuel</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map(a => {
                    const gpsDisplay = formatGpsDisplay(a);
                    const fuelKm = a.fuelExpense
                      ? a.fuelExpense.totalKmDriven ||
                        Math.max(
                          0,
                          Number(a.fuelExpense.finalOdometerReading || 0) -
                            Number(a.fuelExpense.initialOdometerReading || 0)
                        )
                      : 0;
                    const hasFuel = Boolean(a.fuelExpense) && fuelKm > 0;
                    const fuelStatus = a.fuelExpense?.approvalStatus || 'PENDING';
                    const hasOdometerPhotos = Boolean(
                      a.fuelExpense?.hasInitialOdometerImage ||
                        a.fuelExpense?.hasFinalOdometerImage ||
                        a.fuelExpense?.initialOdometerImageUrl ||
                        a.fuelExpense?.finalOdometerImageUrl
                    );

                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4 font-bold text-slate-900">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0">
                              {(a.employeeName || 'EM').slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <span className="block truncate">{a.employeeName || 'Staff Member'}</span>
                              {(a.department || a.employeeCode) && (
                                <span className="block text-[10px] font-medium text-slate-500 truncate">
                                  {a.employeeCode ? `${a.employeeCode} • ` : ''}
                                  {a.department || ''}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 tabular-nums whitespace-nowrap">{a.date}</td>
                        <td className="py-3.5 px-4 font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{a.checkInTime}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-500 tabular-nums whitespace-nowrap">
                          {a.checkOutTime ? (
                            <div className="flex items-center gap-1.5">
                              <Clock className="w-3 h-3 text-slate-400" />
                              <span>{a.checkOutTime}</span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-sky-700 font-semibold">In Field</span>
                          )}
                          {a.totalDurationText && (
                            <span className="block text-[10px] text-emerald-700 font-medium mt-0.5">
                              {a.totalDurationText}
                              {(a.sessionsCount ?? 0) > 1 ? ` (${a.sessionsCount} sessions)` : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-md font-bold border whitespace-nowrap ${getAttendanceStatusBadge(
                              a.status
                            )}`}
                          >
                            {a.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="w-3 h-3 text-emerald-600 shrink-0" />
                            <span>{gpsDisplay}</span>
                          </div>
                          {gpsDisplay !== '-' && (
                            <button
                              type="button"
                              onClick={() => setMapModalRecord(a)}
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-sans font-bold text-sky-700 hover:text-sky-900 cursor-pointer"
                            >
                              <Navigation className="w-2.5 h-2.5" />
                              <span>View Map</span>
                            </button>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 font-medium">
                          <div>
                            <span>{a.siteLocation || 'General Site'}</span>
                            {a.siteProjectTitle && (
                              <p className="text-[10px] text-slate-500 truncate">{a.siteProjectTitle}</p>
                            )}
                            {hasFuel && (
                              <div className="pt-1.5 space-y-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                                    <span>🚗 {fuelKm} km</span>
                                  </span>
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                      fuelStatus === 'APPROVED'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : fuelStatus === 'REJECTED'
                                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                                          : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}
                                  >
                                    {fuelStatus}
                                  </span>
                                  {hasOdometerPhotos && (
                                    <button
                                      type="button"
                                      onClick={() => setMapModalRecord(a)}
                                      className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.5 font-bold rounded bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                                    >
                                      <Camera className="w-2.5 h-2.5" />
                                      <span>Photos</span>
                                    </button>
                                  )}
                                  {canApproveFuel && fuelStatus !== 'APPROVED' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={updatingFuelId === a.id}
                                        onClick={() => onApproveFuel(a.id)}
                                        title="Approve Fuel Expense for Payroll"
                                        className="text-[9px] px-1.5 py-0.5 font-bold rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                                      >
                                        {updatingFuelId === a.id ? 'Saving...' : 'Approve'}
                                      </button>
                                      {fuelStatus !== 'REJECTED' && (
                                        <button
                                          type="button"
                                          disabled={updatingFuelId === a.id}
                                          onClick={() => onOpenRejectFuel(a, fuelKm)}
                                          title="Reject Fuel Expense"
                                          className="text-[9px] px-1.5 py-0.5 font-bold rounded bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 cursor-pointer"
                                        >
                                          Reject
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                                {(a.fuelExpense?.approvedBy ||
                                  a.fuelExpense?.rejectionReason ||
                                  a.fuelExpense?.approvalNotes) && (
                                  <div className="text-[10px] text-slate-500">
                                    {a.fuelExpense?.approvedBy && (
                                      <span>
                                        {fuelStatus === 'APPROVED' ? 'Approved' : 'Reviewed'} by{' '}
                                        <strong className="text-slate-700">{a.fuelExpense.approvedBy}</strong>
                                        {a.fuelExpense.approvedAt
                                          ? ` • ${new Date(a.fuelExpense.approvedAt).toLocaleDateString()}`
                                          : ''}
                                      </span>
                                    )}
                                    {fuelStatus === 'REJECTED' &&
                                      (a.fuelExpense?.rejectionReason || a.fuelExpense?.approvalNotes) && (
                                        <span className="block text-rose-700">
                                          Reason: {a.fuelExpense.rejectionReason || a.fuelExpense.approvalNotes}
                                        </span>
                                      )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {canManageHr && (
                              <button
                                type="button"
                                onClick={() => onOpenEditAttendance(a)}
                                aria-label={`Edit attendance for ${a.employeeName}`}
                                title="Edit Attendance Record"
                                className="p-1.5 text-slate-400 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDeleteHr && (
                              <button
                                type="button"
                                onClick={() => onOpenDeleteAttendance(a)}
                                aria-label={`Delete attendance for ${a.employeeName}`}
                                title="Delete Attendance Record"
                                className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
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

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 tabular-nums">
            <span>
              Showing <strong>{rangeStart}</strong>–<strong>{rangeEnd}</strong> of{' '}
              <strong>{pagination.totalCount}</strong> records
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Rows:</span>
              <select
                value={filters.limit}
                onChange={e => updateFilter('limit', Number(e.target.value) || 20)}
                aria-label="Rows per page"
                className="min-h-[36px] text-xs px-2 py-1 border border-slate-200 rounded-lg bg-white text-slate-800"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 tabular-nums">
            <button
              type="button"
              disabled={pagination.page <= 1 || isRefreshing}
              onClick={() => updateFilter('page', Math.max(1, pagination.page - 1))}
              className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl disabled:opacity-45 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>
            <span className="px-2 text-[11px] font-bold text-slate-700">
              Page {pagination.page} / {pagination.totalPages}
            </span>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages || isRefreshing}
              onClick={() => updateFilter('page', Math.min(pagination.totalPages, pagination.page + 1))}
              className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 inline-flex items-center gap-1 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl disabled:opacity-45 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Lazy-Loaded GPS Map & Odometer Modal */}
      {mapModalRecord && (
        <Suspense fallback={null}>
          <AttendanceGpsMapModal
            isOpen={Boolean(mapModalRecord)}
            record={mapModalRecord}
            onClose={() => setMapModalRecord(null)}
          />
        </Suspense>
      )}
    </div>
  );
};
