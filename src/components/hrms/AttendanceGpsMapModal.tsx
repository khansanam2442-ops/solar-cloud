import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AttendanceRecord, WorkSessionGps } from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import { X, MapPin, Clock, Navigation, Camera, Loader2, AlertCircle } from 'lucide-react';

interface AttendanceGpsMapModalProps {
  isOpen: boolean;
  record: AttendanceRecord | null;
  onClose: () => void;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeMediaUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return null;
}

function parseCoordsFromRecord(
  record: AttendanceRecord | null,
  kind: 'in' | 'out'
): { lat: number; lng: number; locationName?: string; accuracyMeters?: number } | null {
  if (!record) return null;

  if (kind === 'in') {
    if (
      typeof record.checkInLat === 'number' &&
      Number.isFinite(record.checkInLat) &&
      typeof record.checkInLng === 'number' &&
      Number.isFinite(record.checkInLng)
    ) {
      const gpsObj =
        (typeof record.checkInGps === 'object' && record.checkInGps) ||
        record.gpsCheckIn ||
        record.checkInGPS;
      return {
        lat: record.checkInLat,
        lng: record.checkInLng,
        locationName: gpsObj?.locationName || record.siteLocation,
        accuracyMeters: gpsObj?.accuracyMeters
      };
    }
    const gpsObj: WorkSessionGps | undefined =
      (typeof record.checkInGps === 'object' && record.checkInGps !== null
        ? record.checkInGps
        : undefined) ||
      record.gpsCheckIn ||
      record.checkInGPS;
    if (gpsObj && typeof gpsObj.latitude === 'number' && typeof gpsObj.longitude === 'number') {
      return {
        lat: gpsObj.latitude,
        lng: gpsObj.longitude,
        locationName: gpsObj.locationName || record.siteLocation,
        accuracyMeters: gpsObj.accuracyMeters
      };
    }
    if (typeof record.checkInGps === 'string' && record.checkInGps.includes(',')) {
      const [a, b] = record.checkInGps.split(',').map(v => parseFloat(v.trim()));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        return { lat: a, lng: b, locationName: record.siteLocation };
      }
    }
    return null;
  }

  if (
    typeof record.checkOutLat === 'number' &&
    Number.isFinite(record.checkOutLat) &&
    typeof record.checkOutLng === 'number' &&
    Number.isFinite(record.checkOutLng)
  ) {
    const gpsObj =
      (typeof record.checkOutGps === 'object' && record.checkOutGps) ||
      record.gpsCheckOut ||
      record.checkOutGPS;
    return {
      lat: record.checkOutLat,
      lng: record.checkOutLng,
      locationName: gpsObj?.locationName || record.siteLocation,
      accuracyMeters: gpsObj?.accuracyMeters
    };
  }
  const gpsOut: WorkSessionGps | undefined =
    (typeof record.checkOutGps === 'object' && record.checkOutGps !== null
      ? record.checkOutGps
      : undefined) ||
    record.gpsCheckOut ||
    record.checkOutGPS;
  if (gpsOut && typeof gpsOut.latitude === 'number' && typeof gpsOut.longitude === 'number') {
    return {
      lat: gpsOut.latitude,
      lng: gpsOut.longitude,
      locationName: gpsOut.locationName || record.siteLocation,
      accuracyMeters: gpsOut.accuracyMeters
    };
  }
  if (typeof record.checkOutGps === 'string' && record.checkOutGps.includes(',')) {
    const [a, b] = record.checkOutGps.split(',').map(v => parseFloat(v.trim()));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { lat: a, lng: b, locationName: record.siteLocation };
    }
  }
  return null;
}

export const AttendanceGpsMapModal: React.FC<AttendanceGpsMapModalProps> = ({
  isOpen,
  record,
  onClose
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [fullRecord, setFullRecord] = useState<AttendanceRecord | null>(record);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !record) {
      setFullRecord(null);
      setDetailsError(null);
      setIsLoadingDetails(false);
      return;
    }

    setFullRecord(record);
    setDetailsError(null);

    const needsHydration =
      Boolean(record.fuelExpense?.hasInitialOdometerImage && !record.fuelExpense?.initialOdometerImageUrl) ||
      Boolean(record.fuelExpense?.hasFinalOdometerImage && !record.fuelExpense?.finalOdometerImageUrl) ||
      ((record.sessionsCount ?? 0) > 0 && (!record.sessions || record.sessions.length === 0));

    if (!needsHydration) return;

    const controller = new AbortController();
    setIsLoadingDetails(true);
    apiClient
      .getAttendanceById(record.id, controller.signal)
      .then(hydrated => {
        if (!controller.signal.aborted && hydrated) {
          setFullRecord(hydrated);
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) {
          setDetailsError(err instanceof Error ? err.message : 'Could not load odometer attachments.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingDetails(false);
        }
      });

    return () => controller.abort();
  }, [isOpen, record]);

  const activeRec = fullRecord || record;
  const checkInCoords = parseCoordsFromRecord(activeRec, 'in');
  const checkOutCoords = parseCoordsFromRecord(activeRec, 'out');

  useEffect(() => {
    if (!isOpen || !mapContainerRef.current) return;

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const centerLat = checkInCoords?.lat ?? checkOutCoords?.lat ?? 22.9868;
    const centerLng = checkInCoords?.lng ?? checkOutCoords?.lng ?? 72.3789;

    const map = L.map(mapContainerRef.current, {
      center: [centerLat, centerLng],
      zoom: checkInCoords || checkOutCoords ? 15 : 6,
      zoomControl: true
    });
    mapRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19
    }).addTo(map);

    const bounds: L.LatLngExpression[] = [];

    if (checkInCoords) {
      bounds.push([checkInCoords.lat, checkInCoords.lng]);
      const checkInIcon = L.divIcon({
        className: 'attendance-gps-pin',
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:#059669;color:#fff;border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:11px;">IN</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      const marker = L.marker([checkInCoords.lat, checkInCoords.lng], { icon: checkInIcon }).addTo(map);
      marker.bindPopup(
        `<div style="font-family:sans-serif;font-size:12px;line-height:1.4">
          <div style="font-weight:700;color:#065f46;margin-bottom:2px">Check-In Point</div>
          <div>${escapeHtml(activeRec?.employeeName || 'Staff')}</div>
          <div style="color:#475569">${escapeHtml(activeRec?.checkInTime || '')}</div>
          <div style="color:#64748b;font-size:11px;margin-top:2px">${escapeHtml(checkInCoords.locationName || activeRec?.siteLocation || 'Site')}</div>
        </div>`
      );
    }

    if (checkOutCoords) {
      bounds.push([checkOutCoords.lat, checkOutCoords.lng]);
      const checkOutIcon = L.divIcon({
        className: 'attendance-gps-pin',
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:#d97706;color:#fff;border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:10px;">OUT</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      const markerOut = L.marker([checkOutCoords.lat, checkOutCoords.lng], { icon: checkOutIcon }).addTo(map);
      markerOut.bindPopup(
        `<div style="font-family:sans-serif;font-size:12px;line-height:1.4">
          <div style="font-weight:700;color:#92400e;margin-bottom:2px">Check-Out Point</div>
          <div>${escapeHtml(activeRec?.employeeName || 'Staff')}</div>
          <div style="color:#475569">${escapeHtml(activeRec?.checkOutTime || '')}</div>
          <div style="color:#64748b;font-size:11px;margin-top:2px">${escapeHtml(checkOutCoords.locationName || activeRec?.siteLocation || 'Site')}</div>
        </div>`
      );
    }

    if (checkInCoords && checkOutCoords) {
      L.polyline(
        [
          [checkInCoords.lat, checkInCoords.lng],
          [checkOutCoords.lat, checkOutCoords.lng]
        ],
        { color: '#0ea5e9', weight: 3, dashArray: '6 6', opacity: 0.8 }
      ).addTo(map);
    }

    if (bounds.length > 1) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [48, 48], maxZoom: 16 });
    }

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
    };
  }, [
    isOpen,
    activeRec?.id,
    activeRec?.employeeName,
    activeRec?.checkInTime,
    activeRec?.checkOutTime,
    activeRec?.siteLocation,
    checkInCoords?.lat,
    checkInCoords?.lng,
    checkOutCoords?.lat,
    checkOutCoords?.lng
  ]);

  if (!isOpen || !activeRec) return null;

  const initialPhoto = safeMediaUrl(activeRec.fuelExpense?.initialOdometerImageUrl);
  const finalPhoto = safeMediaUrl(activeRec.fuelExpense?.finalOdometerImageUrl);
  const fuelKm = activeRec.fuelExpense
    ? activeRec.fuelExpense.totalKmDriven ||
      Math.max(
        0,
        Number(activeRec.fuelExpense.finalOdometerReading || 0) -
          Number(activeRec.fuelExpense.initialOdometerReading || 0)
      )
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-gps-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in"
    >
      <div className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 id="attendance-gps-modal-title" className="text-sm font-bold text-slate-900 truncate">
              GPS Verification & Attendance Details — {activeRec.employeeName}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums truncate">
              {activeRec.date} • {activeRec.department || 'Operations'}
              {activeRec.siteProjectTitle ? ` • ${activeRec.siteProjectTitle}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GPS map dialog"
            className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Coordinate Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-900 inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                  Check-In Location
                </span>
                <span className="font-mono font-semibold text-emerald-800 tabular-nums">
                  {activeRec.checkInTime || '-'}
                </span>
              </div>
              <p className="text-[11px] text-slate-700 font-medium">
                {checkInCoords?.locationName || activeRec.siteLocation || 'Site check-in'}
              </p>
              <p className="font-mono text-[11px] text-emerald-800 tabular-nums">
                {checkInCoords
                  ? `${checkInCoords.lat.toFixed(6)}°, ${checkInCoords.lng.toFixed(6)}°`
                  : 'GPS coordinates unavailable'}
                {typeof checkInCoords?.accuracyMeters === 'number'
                  ? ` (±${Math.round(checkInCoords.accuracyMeters)}m)`
                  : ''}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-900 inline-flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-amber-600" />
                  Check-Out Location
                </span>
                <span className="font-mono font-semibold text-amber-800 tabular-nums">
                  {activeRec.checkOutTime || 'In Field'}
                </span>
              </div>
              <p className="text-[11px] text-slate-700 font-medium">
                {checkOutCoords?.locationName ||
                  (activeRec.checkOutTime ? activeRec.siteLocation || 'Field sign-off' : 'Active shift in progress')}
              </p>
              <p className="font-mono text-[11px] text-amber-800 tabular-nums">
                {checkOutCoords
                  ? `${checkOutCoords.lat.toFixed(6)}°, ${checkOutCoords.lng.toFixed(6)}°`
                  : 'No check-out GPS recorded'}
              </p>
            </div>
          </div>

          {/* Interactive Map */}
          {checkInCoords || checkOutCoords ? (
            <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
              <div ref={mapContainerRef} className="w-full h-64 sm:h-72 z-0" />
            </div>
          ) : (
            <div className="p-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
              No numeric GPS coordinates were captured for this attendance entry.
            </div>
          )}

          {/* Worked Sessions */}
          {(activeRec.totalDurationText || (activeRec.sessions && activeRec.sessions.length > 0)) && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  Work Sessions
                </span>
                {activeRec.totalDurationText && (
                  <span className="font-semibold text-emerald-700 tabular-nums">
                    Total: {activeRec.totalDurationText}
                  </span>
                )}
              </div>
              {activeRec.sessions && activeRec.sessions.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeRec.sessions.map((s, idx) => (
                    <div
                      key={s.id || idx}
                      className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] flex items-center justify-between gap-2 tabular-nums"
                    >
                      <div>
                        <p className="font-bold text-slate-800">
                          Session #{s.sessionNumber || idx + 1}
                        </p>
                        <p className="text-slate-500">
                          {s.startTime} — {s.endTime || 'Running'}
                        </p>
                      </div>
                      <span className="font-semibold text-slate-700">
                        {s.durationText || `${s.durationMinutes || 0}m`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* On-demand Odometer Photos & Fuel Info */}
          {(activeRec.fuelExpense || isLoadingDetails) && (
            <div className="p-3.5 rounded-xl bg-amber-50/50 border border-amber-200/80 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-amber-950 inline-flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-amber-700" />
                  Fuel & Odometer Evidence
                </span>
                {fuelKm > 0 && (
                  <span className="font-mono font-bold text-amber-900 tabular-nums">
                    {fuelKm} km ({activeRec.fuelExpense?.approvalStatus || 'PENDING'})
                  </span>
                )}
              </div>

              {isLoadingDetails && (
                <div className="flex items-center gap-2 text-xs text-slate-600 py-2">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                  <span>Loading full odometer attachments...</span>
                </div>
              )}

              {detailsError && (
                <div className="flex items-center gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{detailsError}</span>
                </div>
              )}

              {(initialPhoto || finalPhoto) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {initialPhoto && (
                    <div className="bg-white p-2 rounded-xl border border-slate-200 space-y-1.5">
                      <p className="text-[11px] font-bold text-slate-700 tabular-nums">
                        Start Odometer: {activeRec.fuelExpense?.initialOdometerReading ?? '-'} km
                      </p>
                      <img
                        src={initialPhoto}
                        alt="Initial odometer reading"
                        className="w-full h-40 object-cover rounded-lg border border-slate-100"
                      />
                    </div>
                  )}
                  {finalPhoto && (
                    <div className="bg-white p-2 rounded-xl border border-slate-200 space-y-1.5">
                      <p className="text-[11px] font-bold text-slate-700 tabular-nums">
                        End Odometer: {activeRec.fuelExpense?.finalOdometerReading ?? '-'} km
                      </p>
                      <img
                        src={finalPhoto}
                        alt="Final odometer reading"
                        className="w-full h-40 object-cover rounded-lg border border-slate-100"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
