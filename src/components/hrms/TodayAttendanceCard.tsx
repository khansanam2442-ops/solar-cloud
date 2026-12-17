import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { storageService } from '../../services/storage';
import { apiClient } from '../../services/apiClient';
import {
  AttendanceRecord,
  DailyFuelExpense,
  WorkSession,
  WorkSessionGps,
  WorkStatusResponse
} from '../../types/solar';
import {
  Play,
  Square,
  CheckCircle2,
  MapPin,
  Clock,
  AlertCircle,
  RotateCcw,
  Sun,
  Check,
  Fuel,
  Gauge,
  Camera,
  Trash2,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  ExternalLink,
  X,
  Loader2,
  History
} from 'lucide-react';

interface TodayAttendanceCardProps {
  className?: string;
  onPunchSuccess?: (type: 'CHECK_IN' | 'CHECK_OUT', record: AttendanceRecord) => void;
}

function getLocalDateYYYYMMDD(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLiveElapsedFromTimestamp(startTimestamp?: string | null): string {
  if (!startTimestamp) return '00m 00s';
  const startMs = Date.parse(startTimestamp);
  if (!Number.isFinite(startMs)) return '00m 00s';
  const diffSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

function formatMinutesAsText(totalMinutes: number): string {
  const minsSafe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(minsSafe / 60);
  const m = minsSafe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

const DEFAULT_FALLBACK_GPS: WorkSessionGps = {
  latitude: 22.9868,
  longitude: 72.3789,
  locationName: 'Field / Office Location'
};

async function getQuickGpsPosition(timeoutMs = 3500): Promise<{ gps: WorkSessionGps; verified: boolean }> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { gps: DEFAULT_FALLBACK_GPS, verified: false };
  }

  return new Promise(resolve => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ gps: DEFAULT_FALLBACK_GPS, verified: false });
      }
    }, timeoutMs);

    navigator.geolocation.getCurrentPosition(
      position => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        const lat = parseFloat(position.coords.latitude.toFixed(5));
        const lng = parseFloat(position.coords.longitude.toFixed(5));
        resolve({
          gps: {
            latitude: lat,
            longitude: lng,
            locationName: `Site Lat: ${lat.toFixed(4)}°, Lng: ${lng.toFixed(4)}°`
          },
          verified: true
        });
      },
      () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ gps: DEFAULT_FALLBACK_GPS, verified: false });
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 60000
      }
    );
  });
}

export const TodayAttendanceCard: React.FC<TodayAttendanceCardProps> = ({
  className = '',
  onPunchSuccess
}) => {
  const { currentUser, isAdmin, isAuthenticated } = useAuth();
  const { showToast, refreshTrigger } = useApp();

  const [todayStr, setTodayStr] = useState<string>(() => getLocalDateYYYYMMDD());
  const [workStatus, setWorkStatus] = useState<WorkStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [submittingAction, setSubmittingAction] = useState<'START' | 'STOP' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [liveElapsedText, setLiveElapsedText] = useState<string>('00m 00s');

  // Fuel / Mileage state
  const [isSavingFuel, setIsSavingFuel] = useState(false);
  const [initialOdo, setInitialOdo] = useState<string>('');
  const [finalOdo, setFinalOdo] = useState<string>('');
  const [initialOdoImg, setInitialOdoImg] = useState<string>('');
  const [initialOdoImgName, setInitialOdoImgName] = useState<string>('');
  const [finalOdoImg, setFinalOdoImg] = useState<string>('');
  const [finalOdoImgName, setFinalOdoImgName] = useState<string>('');
  const [isFuelSectionOpen, setIsFuelSectionOpen] = useState<boolean>(true);
  const [isSessionsExpanded, setIsSessionsExpanded] = useState<boolean>(true);
  const [previewModalImg, setPreviewModalImg] = useState<{ url: string; title: string } | null>(null);
  const [fuelError, setFuelError] = useState<string | null>(null);

  // Synchronous locks to prevent duplicate start/stop or status fetch races
  const actionLockRef = useRef<boolean>(false);
  const statusFetchInFlightRef = useRef<Promise<WorkStatusResponse | null> | null>(null);
  const fuelDirtyRef = useRef<boolean>(false);
  const lastSyncedFuelKeyRef = useRef<string | null>(null);

  // Midnight local date rollover watcher
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getLocalDateYYYYMMDD();
      setTodayStr(prev => (prev !== next ? next : prev));
    }, 60000);
    return () => window.clearInterval(id);
  }, []);

  const todayReadable = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric'
    });
  }, [todayStr]);

  const applyWorkStatus = useCallback((next: WorkStatusResponse | null) => {
    setWorkStatus(next);
    if (next?.attendanceRecord) {
      storageService.upsertLocalAttendanceRecord(next.attendanceRecord);
    }
  }, []);

  const fetchMyStatus = useCallback(
    async (opts: { silent?: boolean } = {}): Promise<WorkStatusResponse | null> => {
      if (!isAuthenticated || !currentUser?.id || isAdmin) {
        setIsLoadingStatus(false);
        return null;
      }
      if (statusFetchInFlightRef.current) {
        return statusFetchInFlightRef.current;
      }

      if (!opts.silent) {
        setIsLoadingStatus(prev => (workStatus ? prev : true));
      }

      const reqPromise = (async () => {
        try {
          const data = await apiClient.getMyWorkStatus(todayStr);
          setStatusError(null);
          applyWorkStatus(data);
          return data;
        } catch (err: any) {
          const msg = err?.message || 'Unable to load current work status from MySQL.';
          setStatusError(msg);
          return null;
        } finally {
          setIsLoadingStatus(false);
          statusFetchInFlightRef.current = null;
        }
      })();

      statusFetchInFlightRef.current = reqPromise;
      return reqPromise;
    },
    [isAuthenticated, currentUser?.id, isAdmin, todayStr, applyWorkStatus, workStatus]
  );

  useEffect(() => {
    void fetchMyStatus();
  }, [currentUser?.id, todayStr, refreshTrigger]);

  const todayRecord: AttendanceRecord | null = workStatus?.attendanceRecord || null;
  const sessions: WorkSession[] = workStatus?.sessions || [];
  const activeSession: WorkSession | null = workStatus?.activeSession || null;
  const attendanceState: 'NOT_STARTED' | 'WORKING' | 'READY_FOR_NEXT' = workStatus?.state || 'NOT_STARTED';
  const completedCount = workStatus?.completedSessionsCount ?? sessions.filter(s => s.status === 'COMPLETED').length;
  const totalMinutesToday = workStatus?.totalMinutesToday ?? 0;

  // Live 1-second timer whenever WORKING
  useEffect(() => {
    if (attendanceState !== 'WORKING') {
      setLiveElapsedText('00m 00s');
      return;
    }
    const tick = () => {
      const startRef = activeSession?.startTimestamp || todayRecord?.workStartAt || null;
      setLiveElapsedText(formatLiveElapsedFromTimestamp(startRef));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [attendanceState, activeSession?.startTimestamp, todayRecord?.workStartAt]);

  // Sync fuel fields cleanly without overwriting unsaved edits
  useEffect(() => {
    const syncKey = `${todayRecord?.id || 'none'}:${todayRecord?.fuelExpense?.updatedAt || todayRecord?.fuelExpense?.submittedAt || ''}`;
    if (fuelDirtyRef.current && lastSyncedFuelKeyRef.current !== null) {
      return;
    }
    if (lastSyncedFuelKeyRef.current === syncKey) {
      return;
    }
    lastSyncedFuelKeyRef.current = syncKey;

    if (todayRecord?.fuelExpense) {
      const fe = todayRecord.fuelExpense;
      setInitialOdo(fe.initialOdometerReading !== undefined ? String(fe.initialOdometerReading) : '');
      setFinalOdo(fe.finalOdometerReading !== undefined ? String(fe.finalOdometerReading) : '');
      setInitialOdoImg(fe.initialOdometerImageUrl || '');
      setInitialOdoImgName(fe.initialOdometerImageName || '');
      setFinalOdoImg(fe.finalOdometerImageUrl || '');
      setFinalOdoImgName(fe.finalOdometerImageName || '');
    } else {
      setInitialOdo('');
      setFinalOdo('');
      setInitialOdoImg('');
      setInitialOdoImgName('');
      setFinalOdoImg('');
      setFinalOdoImgName('');
    }
    setFuelError(null);
  }, [todayRecord]);

  const calculatedKm = useMemo(() => {
    const init = parseFloat(initialOdo);
    const fin = parseFloat(finalOdo);
    if (!isNaN(init) && !isNaN(fin) && fin >= init) {
      return parseFloat((fin - init).toFixed(1));
    }
    return null;
  }, [initialOdo, finalOdo]);

  // Start Work (persists to solar_work_sessions + solar_attendance in MySQL)
  const handleStartWork = async () => {
    if (actionLockRef.current || attendanceState === 'WORKING') return;
    actionLockRef.current = true;
    setSubmittingAction('START');
    setActionError(null);
    setStatusError(null);

    try {
      const { gps, verified } = await getQuickGpsPosition(3500);
      setGpsNotice(verified ? `GPS verified (${gps.locationName})` : 'Location captured (device GPS unavailable)');

      const init = initialOdo.trim() ? parseFloat(initialOdo) : undefined;
      const fuelPayload: DailyFuelExpense | undefined =
        !todayRecord?.fuelExpense && (init !== undefined || initialOdoImg)
          ? {
              initialOdometerReading: init,
              initialOdometerImageUrl: initialOdoImg || undefined,
              initialOdometerImageName: initialOdoImgName || undefined,
              approvalStatus: 'PENDING',
              submittedAt: new Date().toISOString()
            }
          : undefined;

      const result = await apiClient.startWork({
        workDate: todayStr,
        gps,
        siteLocation: gps.locationName,
        fuelExpense: fuelPayload
      });

      applyWorkStatus(result);
      fuelDirtyRef.current = false;
      lastSyncedFuelKeyRef.current = null;

      const startedLabel = result.activeSession?.startTime || 'now';
      showToast(`Work started at ${startedLabel}.`, 'success');
      if (onPunchSuccess && result.attendanceRecord) {
        onPunchSuccess('CHECK_IN', result.attendanceRecord);
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to start work session. Please retry.';
      if (err?.status === 409) {
        // State changed on another device/tab — reconcile immediately from MySQL
        await fetchMyStatus({ silent: true });
        showToast('Work status synchronized with your active session.', 'info');
      } else {
        setActionError(msg);
        showToast(msg, 'error');
      }
    } finally {
      actionLockRef.current = false;
      setSubmittingAction(null);
    }
  };

  // Stop Work (persists end timestamp & duration to MySQL, restores Start Work button)
  const handleStopWork = async () => {
    if (actionLockRef.current || attendanceState !== 'WORKING') return;
    actionLockRef.current = true;
    setSubmittingAction('STOP');
    setActionError(null);
    setStatusError(null);

    try {
      const { gps, verified } = await getQuickGpsPosition(3500);
      setGpsNotice(verified ? `GPS verified (${gps.locationName})` : 'Location captured (device GPS unavailable)');

      let fuelPayload: DailyFuelExpense | undefined = undefined;
      if (fuelDirtyRef.current && todayRecord?.fuelExpense?.approvalStatus !== 'APPROVED') {
        const init = initialOdo.trim() ? parseFloat(initialOdo) : todayRecord?.fuelExpense?.initialOdometerReading;
        const fin = finalOdo.trim() ? parseFloat(finalOdo) : undefined;
        const kmDriven =
          init !== undefined && fin !== undefined && fin >= init
            ? parseFloat((fin - init).toFixed(1))
            : todayRecord?.fuelExpense?.totalKmDriven;
        if (init !== undefined || fin !== undefined || initialOdoImg || finalOdoImg) {
          fuelPayload = {
            ...todayRecord?.fuelExpense,
            initialOdometerReading: init,
            initialOdometerImageUrl: initialOdoImg || todayRecord?.fuelExpense?.initialOdometerImageUrl,
            initialOdometerImageName: initialOdoImgName || todayRecord?.fuelExpense?.initialOdometerImageName,
            finalOdometerReading: fin,
            finalOdometerImageUrl: finalOdoImg || todayRecord?.fuelExpense?.finalOdometerImageUrl,
            finalOdometerImageName: finalOdoImgName || todayRecord?.fuelExpense?.finalOdometerImageName,
            totalKmDriven: kmDriven,
            approvalStatus: 'PENDING',
            updatedAt: new Date().toISOString()
          };
        }
      }

      const result = await apiClient.stopWork({
        workDate: todayStr,
        sessionId: activeSession?.id,
        gps,
        fuelExpense: fuelPayload
      });

      applyWorkStatus(result);
      fuelDirtyRef.current = false;
      lastSyncedFuelKeyRef.current = null;

      const sessionDur = result.session?.durationText || '';
      const totalToday = result.totalDurationText || '';
      showToast(
        sessionDur
          ? `Work stopped (${sessionDur}). Today total: ${totalToday}.`
          : `Work stopped. Today total: ${totalToday}.`,
        'success'
      );
      if (onPunchSuccess && result.attendanceRecord) {
        onPunchSuccess('CHECK_OUT', result.attendanceRecord);
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to stop work session. Please retry.';
      if (err?.status === 409) {
        await fetchMyStatus({ silent: true });
        showToast('Work status synchronized with server.', 'info');
      } else {
        setActionError(msg);
        showToast(msg, 'error');
      }
    } finally {
      actionLockRef.current = false;
      setSubmittingAction(null);
    }
  };

  // Handle uploading / capturing odometer photo
  const handleUploadOdoPhoto = (e: React.ChangeEvent<HTMLInputElement>, type: 'INITIAL' | 'FINAL') => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setFuelError('Photo exceeds the 5 MB limit. Please select a smaller photo.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      fuelDirtyRef.current = true;
      if (type === 'INITIAL') {
        setInitialOdoImg(dataUrl);
        setInitialOdoImgName(file.name);
      } else {
        setFinalOdoImg(dataUrl);
        setFinalOdoImgName(file.name);
      }
      setFuelError(null);
    };
    reader.onerror = () => {
      setFuelError('Failed to read image file.');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Direct save/update for daily fuel log
  const handleSaveFuelLog = async () => {
    if (isSavingFuel) return;
    if (!todayRecord) {
      showToast('Please start work first before logging fuel readings.', 'info');
      return;
    }

    const init = initialOdo.trim() ? parseFloat(initialOdo) : undefined;
    const fin = finalOdo.trim() ? parseFloat(finalOdo) : undefined;

    if (init !== undefined && fin !== undefined && fin < init) {
      setFuelError('Final odometer reading cannot be less than initial reading.');
      return;
    }

    const kmDriven =
      init !== undefined && fin !== undefined && fin >= init
        ? parseFloat((fin - init).toFixed(1))
        : undefined;

    if (todayRecord.fuelExpense?.approvalStatus === 'APPROVED') {
      const msg = 'Approved fuel claims are locked for payroll reimbursement and cannot be modified.';
      setFuelError(msg);
      showToast(msg, 'warning');
      return;
    }

    const nowIso = new Date().toISOString();
    const fuelExpense: DailyFuelExpense = {
      initialOdometerReading: init,
      finalOdometerReading: fin,
      totalKmDriven: kmDriven,
      initialOdometerImageUrl: initialOdoImg || undefined,
      initialOdometerImageName: initialOdoImgName || undefined,
      finalOdometerImageUrl: finalOdoImg || undefined,
      finalOdometerImageName: finalOdoImgName || undefined,
      approvalStatus: 'PENDING',
      submittedAt: todayRecord.fuelExpense?.submittedAt || nowIso,
      updatedAt: nowIso
    };

    const empInfo = workStatus?.employee;
    const updated: AttendanceRecord = {
      ...todayRecord,
      employeeId: empInfo?.employeeId || todayRecord.employeeId || currentUser?.id || 'emp-user',
      employeeName: empInfo?.employeeName || todayRecord.employeeName || currentUser?.name || 'Solar Team Member',
      authUid: empInfo?.authUid || todayRecord.authUid || currentUser?.id,
      employeeCode: empInfo?.employeeCode || todayRecord.employeeCode || currentUser?.employeeId,
      employeeEmail: empInfo?.employeeEmail || todayRecord.employeeEmail || currentUser?.email,
      fuelExpense
    };

    setIsSavingFuel(true);
    setFuelError(null);
    try {
      const saved = await storageService.saveAttendanceRecordAsync(updated);
      fuelDirtyRef.current = false;
      lastSyncedFuelKeyRef.current = null;
      storageService.upsertLocalAttendanceRecord(saved);
      setWorkStatus(prev => (prev ? { ...prev, attendanceRecord: saved } : prev));
      showToast(
        kmDriven !== undefined
          ? `Fuel claim (${kmDriven} km) submitted with status Pending for HR review.`
          : 'Daily odometer readings saved (Pending HR review).',
        'success'
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save fuel log to MySQL.';
      setFuelError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSavingFuel(false);
    }
  };

  if (isAdmin) {
    return null;
  }

  const lastCompletedSession = [...sessions].reverse().find(s => s.status === 'COMPLETED') || null;
  const totalTodayLabel =
    workStatus?.totalDurationText && workStatus.totalDurationText !== '0m'
      ? workStatus.totalDurationText
      : formatMinutesAsText(totalMinutesToday);

  return (
    <div
      className={`bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-slate-200 shadow-sm transition-all relative overflow-hidden ${className}`}
    >
      {/* Top status accent bar */}
      <div
        className={`absolute top-0 left-0 right-0 h-1.5 ${
          attendanceState === 'WORKING'
            ? 'bg-orange-500'
            : attendanceState === 'READY_FOR_NEXT'
              ? 'bg-emerald-600'
              : 'bg-emerald-500'
        }`}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="p-2 rounded-xl bg-amber-50 text-amber-600 shrink-0">
            <Sun className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-bold text-slate-900 tracking-tight truncate">
              Today&apos;s Work Tracker
            </h2>
            <p className="text-xs text-slate-500 font-medium truncate">{todayReadable}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {attendanceState === 'NOT_STARTED' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>Ready to Start</span>
            </span>
          )}
          {attendanceState === 'WORKING' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-orange-50 text-orange-800 border border-orange-300">
              <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
              <span>Working Now</span>
            </span>
          )}
          {attendanceState === 'READY_FOR_NEXT' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-300 tabular-nums">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Today: {totalTodayLabel}</span>
            </span>
          )}
        </div>
      </div>

      {/* 2-Step Workflow Indicator: 1. Start Work -> 2. Stop Work */}
      <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200 mb-4 select-none">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <div
              className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 transition-colors ${
                attendanceState === 'WORKING'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              }`}
            >
              {attendanceState === 'WORKING' ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '1'}
            </div>
            <span
              className={`text-xs sm:text-sm font-bold truncate ${
                attendanceState !== 'WORKING' ? 'text-emerald-700' : 'text-slate-700'
              }`}
            >
              Start Work
            </span>
          </div>

          <div className="px-1.5 text-slate-400 shrink-0 font-bold text-xs sm:text-sm">→</div>

          <div className="flex items-center gap-2 flex-1 min-w-0 justify-end sm:justify-start">
            <div
              className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 transition-colors ${
                attendanceState === 'WORKING'
                  ? 'bg-orange-500 text-white animate-pulse'
                  : attendanceState === 'READY_FOR_NEXT'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-500'
              }`}
            >
              {attendanceState === 'READY_FOR_NEXT' ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '2'}
            </div>
            <span
              className={`text-xs sm:text-sm font-bold truncate ${
                attendanceState === 'WORKING'
                  ? 'text-orange-700'
                  : attendanceState === 'READY_FOR_NEXT'
                    ? 'text-slate-700'
                    : 'text-slate-400'
              }`}
            >
              Stop Work
            </span>
          </div>
        </div>
      </div>

      {/* Initial loading skeleton */}
      {isLoadingStatus && !workStatus && (
        <div className="p-6 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-center gap-3 text-sm font-semibold text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-amber-600" />
          <span>Loading your today&apos;s work status...</span>
        </div>
      )}

      {/* Connection / API error strip (localized — never blocks the page globally) */}
      {(statusError || actionError) && (
        <div className="mb-4 p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5 text-xs text-rose-900 font-medium">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{actionError || statusError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              void fetchMyStatus();
            }}
            className="min-h-[44px] sm:min-h-[36px] px-3.5 py-2 bg-white hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Refresh Status</span>
          </button>
        </div>
      )}

      {/* Main Work Control Area */}
      {(!isLoadingStatus || workStatus) && (
        <div className="space-y-3.5">
          {/* STATE: NOT_STARTED or READY_FOR_NEXT -> Show START WORK */}
          {attendanceState !== 'WORKING' && (
            <>
              {attendanceState === 'READY_FOR_NEXT' && (
                <div className="p-3.5 sm:p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-emerald-950 truncate tabular-nums">
                        Today Completed: {totalTodayLabel} ({completedCount} {completedCount === 1 ? 'session' : 'sessions'})
                      </div>
                      <div className="text-xs text-emerald-700 truncate">
                        {lastCompletedSession?.endTime
                          ? `Last session stopped at ${lastCompletedSession.endTime} (${lastCompletedSession.durationText || '1m'}) • Ready for next work session`
                          : 'Ready for your next work session'}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={submittingAction !== null}
                onClick={handleStartWork}
                className="w-full min-h-[56px] sm:min-h-[64px] px-5 bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-70 disabled:cursor-wait text-white font-black text-lg sm:text-2xl rounded-2xl shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-3 transition-all cursor-pointer border-2 border-emerald-500"
              >
                {submittingAction === 'START' ? (
                  <>
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span>Starting Work...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-6 h-6 sm:w-7 sm:h-7 fill-current translate-x-0.5" />
                    <span>Start Work</span>
                  </>
                )}
              </button>
            </>
          )}

          {/* STATE: WORKING -> Show live timer & STOP WORK button */}
          {attendanceState === 'WORKING' && (
            <>
              <div className="p-4 bg-orange-50/90 border-2 border-orange-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-orange-700">
                    Active Session {activeSession?.sessionNumber ? `#${activeSession.sessionNumber}` : ''}
                  </div>
                  <div className="text-base sm:text-xl font-black text-slate-900 tracking-tight tabular-nums">
                    Started at{' '}
                    <span className="text-orange-600 font-mono">
                      {activeSession?.startTime || todayRecord?.checkInTime}
                    </span>
                  </div>
                  {(activeSession?.siteLocation || todayRecord?.siteLocation) && (
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-600 truncate">
                      <MapPin className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                      <span className="truncate">{activeSession?.siteLocation || todayRecord?.siteLocation}</span>
                    </div>
                  )}
                </div>

                <div className="bg-white px-3.5 py-2 rounded-xl border border-orange-200 flex sm:flex-col items-center sm:items-end justify-between shrink-0">
                  <span className="text-[11px] font-semibold text-slate-500">Elapsed</span>
                  <span className="text-lg sm:text-xl font-black text-orange-600 font-mono tabular-nums">
                    {liveElapsedText}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={submittingAction !== null}
                onClick={handleStopWork}
                className="w-full min-h-[56px] sm:min-h-[64px] px-5 bg-orange-600 hover:bg-orange-500 active:scale-[0.99] disabled:opacity-70 disabled:cursor-wait text-white font-black text-lg sm:text-2xl rounded-2xl shadow-lg shadow-orange-600/25 flex items-center justify-center gap-3 transition-all cursor-pointer border-2 border-orange-500"
              >
                {submittingAction === 'STOP' ? (
                  <>
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <span>Stopping Work...</span>
                  </>
                ) : (
                  <>
                    <Square className="w-5 h-5 sm:w-6 sm:h-6 fill-current" />
                    <span>Stop Work</span>
                  </>
                )}
              </button>
            </>
          )}

          {gpsNotice && (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 px-1">
              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
              <span className="truncate">{gpsNotice}</span>
            </div>
          )}

          {/* Today's Sessions Breakdown */}
          {sessions.length > 0 && (
            <div className="mt-2 bg-slate-50/90 border border-slate-200 rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setIsSessionsExpanded(v => !v)}
                className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-slate-100/80 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <History className="w-4 h-4 text-slate-600 shrink-0" />
                  <span className="text-xs font-bold text-slate-800 truncate">
                    Today&apos;s Work Sessions ({sessions.length})
                  </span>
                  {totalMinutesToday > 0 && (
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md tabular-nums shrink-0">
                      Total {totalTodayLabel}
                    </span>
                  )}
                </div>
                {isSessionsExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </button>

              {isSessionsExpanded && (
                <div className="divide-y divide-slate-200/80 border-t border-slate-200">
                  {sessions.map((sess, idx) => (
                    <div
                      key={sess.id}
                      className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs bg-white/70"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-slate-500 shrink-0">
                          #{sess.sessionNumber || idx + 1}
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums truncate">
                          {sess.startTime} → {sess.endTime || 'In Progress'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2">
                        {sess.siteLocation && (
                          <span className="text-[11px] text-slate-500 truncate max-w-[180px]">
                            {sess.siteLocation}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold tabular-nums shrink-0 ${
                            sess.status === 'WORKING'
                              ? 'bg-orange-100 text-orange-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {sess.status === 'WORKING' ? 'Active' : sess.durationText || '1m'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Daily Fuel Expenses & Mileage Reimbursement Log */}
      <div className="mt-5 pt-5 border-t border-slate-200 select-none">
        <div className="bg-linear-to-b from-amber-50/50 to-orange-50/20 rounded-2xl border border-amber-200/90 p-3.5 sm:p-5 shadow-2xs space-y-4">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-2xs mt-0.5">
                <Fuel className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                  <span>Daily Fuel &amp; Mileage Log</span>
                  {calculatedKm !== null && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 tabular-nums">
                      {calculatedKm} km driven
                    </span>
                  )}
                  {todayRecord?.fuelExpense?.totalKmDriven && calculatedKm === null && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 tabular-nums">
                      {todayRecord.fuelExpense.totalKmDriven} km recorded
                    </span>
                  )}
                  {(todayRecord?.fuelExpense || calculatedKm !== null) && (() => {
                    const feStatus = todayRecord?.fuelExpense?.approvalStatus || 'PENDING';
                    const badgeCls =
                      feStatus === 'APPROVED'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : feStatus === 'REJECTED'
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : 'bg-amber-100 text-amber-800 border-amber-300';
                    const label =
                      feStatus === 'APPROVED'
                        ? 'HR Approved'
                        : feStatus === 'REJECTED'
                          ? 'Rejected'
                          : 'Pending HR Approval';
                    return (
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badgeCls}`}>
                        {label}
                      </span>
                    );
                  })()}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Record vehicle odometer readings with photo verification for HR approval.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsFuelSectionOpen(!isFuelSectionOpen)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-amber-100/50 rounded-xl transition-colors cursor-pointer shrink-0"
              aria-label={isFuelSectionOpen ? 'Collapse Fuel Log' : 'Expand Fuel Log'}
            >
              {isFuelSectionOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>

          {isFuelSectionOpen && (
            <div className="space-y-4 pt-1">
              {todayRecord?.fuelExpense?.approvalStatus === 'APPROVED' && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Approved by <strong>{todayRecord.fuelExpense.approvedBy || 'HR Manager'}</strong>
                    {todayRecord.fuelExpense.approvedAt ? ` on ${new Date(todayRecord.fuelExpense.approvedAt).toLocaleString()}` : ''}. Locked for payroll reimbursement.
                  </span>
                </div>
              )}

              {todayRecord?.fuelExpense?.approvalStatus === 'REJECTED' && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>
                      Fuel Claim Rejected by {todayRecord.fuelExpense.approvedBy || 'HR Manager'}
                    </span>
                  </div>
                  {(todayRecord.fuelExpense.rejectionReason || todayRecord.fuelExpense.approvalNotes) && (
                    <p className="text-[11px] text-rose-800 pl-6">
                      Reason: {todayRecord.fuelExpense.rejectionReason || todayRecord.fuelExpense.approvalNotes}
                    </p>
                  )}
                </div>
              )}

              {/* Odometer Inputs Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Initial Odometer Card */}
                <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5 text-amber-600" />
                      <span>Start of Shift</span>
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Start Odo</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Initial Reading (km)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="1"
                      disabled={todayRecord?.fuelExpense?.approvalStatus === 'APPROVED'}
                      value={initialOdo}
                      onChange={e => {
                        fuelDirtyRef.current = true;
                        setInitialOdo(e.target.value);
                        setFuelError(null);
                      }}
                      placeholder="e.g. 14210"
                      className="w-full min-h-[44px] text-sm font-mono font-bold border border-slate-200 rounded-xl px-3 py-2 bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-hidden focus:ring-2 focus:ring-amber-500 tabular-nums"
                    />
                  </div>

                  <div>
                    <span className="block text-[11px] font-medium text-slate-600 mb-1">
                      Start Odometer Photo
                    </span>
                    {initialOdoImg ? (
                      <div className="flex items-center justify-between gap-2 p-2 bg-slate-50 border border-slate-200 rounded-xl min-h-[48px]">
                        <button
                          type="button"
                          onClick={() => setPreviewModalImg({ url: initialOdoImg, title: 'Start Odometer Photo' })}
                          className="flex items-center gap-2 text-left min-w-0 group cursor-pointer"
                        >
                          <img
                            src={initialOdoImg}
                            alt="Start Odometer"
                            className="w-10 h-10 object-cover rounded-lg border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <span className="text-[11px] font-bold text-slate-800 truncate block">
                              {initialOdoImgName || 'start_odometer.jpg'}
                            </span>
                            <span className="text-[10px] text-amber-600 font-semibold flex items-center gap-1">
                              <ExternalLink className="w-2.5 h-2.5" />
                              <span>View Photo</span>
                            </span>
                          </div>
                        </button>
                        {todayRecord?.fuelExpense?.approvalStatus !== 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => {
                              fuelDirtyRef.current = true;
                              setInitialOdoImg('');
                              setInitialOdoImgName('');
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer shrink-0"
                            aria-label="Remove start photo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <label className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-300 hover:border-amber-400 bg-slate-50 hover:bg-amber-50/50 rounded-xl text-xs font-semibold text-slate-600 hover:text-amber-800 transition-colors cursor-pointer">
                        <Camera className="w-4 h-4 text-amber-600" />
                        <span>Capture / Upload Start Photo</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={todayRecord?.fuelExpense?.approvalStatus === 'APPROVED'}
                          onChange={e => handleUploadOdoPhoto(e, 'INITIAL')}
                          className="sr-only"
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Final Odometer Card */}
                <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5 text-orange-600" />
                      <span>End of Shift</span>
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">End Odo</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Final Reading (km)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="1"
                      disabled={todayRecord?.fuelExpense?.approvalStatus === 'APPROVED'}
                      value={finalOdo}
                      onChange={e => {
                        fuelDirtyRef.current = true;
                        setFinalOdo(e.target.value);
                        setFuelError(null);
                      }}
                      placeholder="e.g. 14258"
                      className="w-full min-h-[44px] text-sm font-mono font-bold border border-slate-200 rounded-xl px-3 py-2 bg-white disabled:bg-slate-50 disabled:text-slate-500 focus:outline-hidden focus:ring-2 focus:ring-amber-500 tabular-nums"
                    />
                  </div>

                  <div>
                    <span className="block text-[11px] font-medium text-slate-600 mb-1">
                      End Odometer Photo
                    </span>
                    {finalOdoImg ? (
                      <div className="flex items-center justify-between gap-2 p-2 bg-slate-50 border border-slate-200 rounded-xl min-h-[48px]">
                        <button
                          type="button"
                          onClick={() => setPreviewModalImg({ url: finalOdoImg, title: 'End Odometer Photo' })}
                          className="flex items-center gap-2 text-left min-w-0 group cursor-pointer"
                        >
                          <img
                            src={finalOdoImg}
                            alt="End Odometer"
                            className="w-10 h-10 object-cover rounded-lg border border-slate-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <span className="text-[11px] font-bold text-slate-800 truncate block">
                              {finalOdoImgName || 'end_odometer.jpg'}
                            </span>
                            <span className="text-[10px] text-amber-600 font-semibold flex items-center gap-1">
                              <ExternalLink className="w-2.5 h-2.5" />
                              <span>View Photo</span>
                            </span>
                          </div>
                        </button>
                        {todayRecord?.fuelExpense?.approvalStatus !== 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => {
                              fuelDirtyRef.current = true;
                              setFinalOdoImg('');
                              setFinalOdoImgName('');
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer shrink-0"
                            aria-label="Remove end photo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <label className="min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-300 hover:border-orange-400 bg-slate-50 hover:bg-orange-50/50 rounded-xl text-xs font-semibold text-slate-600 hover:text-orange-800 transition-colors cursor-pointer">
                        <Camera className="w-4 h-4 text-orange-600" />
                        <span>Capture / Upload End Photo</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={todayRecord?.fuelExpense?.approvalStatus === 'APPROVED'}
                          onChange={e => handleUploadOdoPhoto(e, 'FINAL')}
                          className="sr-only"
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {fuelError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-800 font-medium">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{fuelError}</span>
                </div>
              )}

              {/* Distance summary & save button */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-white rounded-xl border border-amber-200">
                <div className="text-xs text-slate-600">
                  {calculatedKm !== null ? (
                    <span className="text-slate-900 font-medium tabular-nums">
                      Total Distance: <strong className="font-mono text-emerald-700 text-sm">{calculatedKm} km</strong>
                      <span className="text-slate-400 ml-2">(~₹{Math.round(calculatedKm * 5)})</span>
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      Enter initial and final odometer readings to calculate daily mileage.
                    </span>
                  )}
                </div>

                {todayRecord && todayRecord.fuelExpense?.approvalStatus !== 'APPROVED' && (
                  <button
                    type="button"
                    disabled={isSavingFuel}
                    onClick={handleSaveFuelLog}
                    className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl shadow-2xs transition-colors cursor-pointer shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {isSavingFuel
                        ? 'Saving...'
                        : todayRecord.fuelExpense?.approvalStatus === 'REJECTED'
                          ? 'Resubmit Fuel Claim'
                          : 'Save Fuel Log'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Odometer Photo Preview Modal */}
      {previewModalImg && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-amber-600" />
                <span>{previewModalImg.title}</span>
              </h4>
              <button
                type="button"
                onClick={() => setPreviewModalImg(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
                aria-label="Close photo preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center bg-slate-900/5 max-h-[70vh] overflow-auto">
              <img
                src={previewModalImg.url}
                alt={previewModalImg.title}
                className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-sm"
              />
            </div>
            <div className="p-3 bg-white border-t border-slate-100 text-right">
              <button
                type="button"
                onClick={() => setPreviewModalImg(null)}
                className="min-h-[44px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
