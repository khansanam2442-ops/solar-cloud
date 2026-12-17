import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { liveLocationService, SharerState, formatRelativeTime } from '../../services/liveLocationService';
import {
  Navigation,
  AlertCircle,
  Pause,
  Play,
  Battery,
  RotateCw,
  CheckCircle2
} from 'lucide-react';

export const FieldLocationSharer: React.FC = () => {
  const { currentUser, isFieldStaff } = useAuth();
  const [sharerState, setSharerState] = useState<SharerState>(() => liveLocationService.getSharerState());
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsub = liveLocationService.subscribeSharerState((state) => {
      setSharerState(state);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!sharerState.lastSyncedAt) return;
    const timer = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(timer);
  }, [sharerState.lastSyncedAt]);

  // Automatically halt GPS tracking if employee is unmarked as Field Worker
  useEffect(() => {
    if (!isFieldStaff && sharerState.isSharing) {
      liveLocationService.stopDeviceSharing(currentUser, 'disqualified');
    }
  }, [isFieldStaff, sharerState.isSharing, currentUser]);

  if (!currentUser || !isFieldStaff) {
    return null;
  }

  const handleStartSharing = () => {
    liveLocationService.startDeviceSharing({
      id: currentUser.id,
      employeeId: currentUser.employeeId,
      name: currentUser.name,
      email: currentUser.email,
      role: currentUser.role,
      isFieldWorker: currentUser.isFieldWorker
    });
  };

  const handleStopSharing = () => {
    liveLocationService.stopDeviceSharing(
      {
        id: currentUser.id,
        employeeId: currentUser.employeeId,
        name: currentUser.name,
        email: currentUser.email,
        role: currentUser.role,
        isFieldWorker: currentUser.isFieldWorker
      },
      'manual'
    );
  };

  const { isSharing, permissionState, errorMessage, sessionExpired, lastCoords, batteryLevel, lastSyncedAt } =
    sharerState;

  let badgeText = 'Standby';
  let badgeClass = 'bg-slate-100 text-slate-600';
  if (sessionExpired) {
    badgeText = 'Session Expired';
    badgeClass = 'bg-rose-100 text-rose-800';
  } else if (permissionState === 'denied') {
    badgeText = 'GPS Blocked';
    badgeClass = 'bg-rose-100 text-rose-800';
  } else if (permissionState === 'unsupported') {
    badgeText = 'GPS Unsupported';
    badgeClass = 'bg-slate-200 text-slate-700';
  } else if (isSharing) {
    badgeText = '● Live Sharing Active';
    badgeClass = 'bg-emerald-100 text-emerald-800';
  }

  return (
    <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border border-amber-300/60 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div
          className={`p-2.5 rounded-xl shrink-0 ${
            isSharing ? 'bg-emerald-500 text-white animate-pulse' : 'bg-amber-500 text-white'
          }`}
        >
          <Navigation className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-xs font-bold text-slate-900">Field Worker Live GPS Dispatch</h4>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeClass}`}>
              {badgeText}
            </span>
            {batteryLevel !== undefined && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 bg-white/80 border border-slate-200 px-1.5 py-0.5 rounded-md">
                <Battery className="w-3 h-3 text-slate-400" />
                {batteryLevel}%
              </span>
            )}
          </div>

          <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
            {isSharing && lastCoords ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span className="font-mono font-semibold text-slate-800">
                  {lastCoords.lat.toFixed(5)}°, {lastCoords.lng.toFixed(5)}°
                </span>
                <span>(±{lastCoords.accuracy}m • {lastCoords.speed} km/h)</span>
                {lastCoords.synced && lastSyncedAt && (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                    <CheckCircle2 className="w-3 h-3" />
                    Synced {formatRelativeTime(lastSyncedAt)} ({lastCoords.time})
                  </span>
                )}
              </span>
            ) : isSharing ? (
              'Requesting GPS satellite lock and transmitting live updates every 10 seconds...'
            ) : (
              'Enable location sharing to transmit your live GPS coordinates to the Admin Dashboard & Tracking Map.'
            )}
          </p>

          {errorMessage && (
            <p
              className={`text-[11px] font-semibold mt-1 flex items-center gap-1 ${
                sessionExpired || permissionState === 'denied' ? 'text-rose-700' : 'text-amber-700'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{errorMessage}</span>
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isSharing ? (
          <button
            type="button"
            onClick={handleStopSharing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl transition-all shadow-2xs cursor-pointer"
          >
            <Pause className="w-3.5 h-3.5 text-amber-600" />
            <span>Pause Sharing</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStartSharing}
            disabled={permissionState === 'unsupported'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 disabled:opacity-50 rounded-xl transition-all shadow-2xs cursor-pointer"
          >
            {permissionState === 'denied' ? (
              <RotateCw className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{permissionState === 'denied' ? 'Retry GPS Permission' : 'Share My Location'}</span>
          </button>
        )}
      </div>
    </div>
  );
};
