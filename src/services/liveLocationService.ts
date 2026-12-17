import { storageService } from './storage';
import { safeStorage, safeSessionStorage } from './safeStorage';
import { pusherService, BroadcastResult } from './pusherService';
import { apiClient } from './apiClient';
import {
  LiveEmployeeLocation,
  LocationUpdatePayload,
  PresenceUpdatePayload,
  PRESENCE_TIMEOUT_MS,
  STALE_SIGNAL_MS,
  SignalState
} from '../types/tracking';

const REAL_LOCATIONS_STORAGE_KEY = 'solarpulse_real_employee_locations_v1';
const PERIODIC_GPS_PUSH_MS = 10 * 1000;

export interface SharerUserMeta {
  id: string;
  employeeId?: string;
  name?: string;
  email?: string;
  role?: string;
  isFieldWorker?: boolean;
}

export interface SharerState {
  isSharing: boolean;
  userId: string | null;
  permissionState: 'prompt' | 'granted' | 'denied' | 'unsupported';
  errorMessage: string | null;
  sessionExpired: boolean;
  lastCoords: {
    lat: number;
    lng: number;
    accuracy: number;
    speed: number;
    time: string;
    synced: boolean;
  } | null;
  batteryLevel?: number;
  lastSyncedAt: string | null;
}

// Haversine formula to calculate accurate distance between coordinates (in km)
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distance = R * c;
  return Math.round(distance * 10) / 10;
}

export function formatRelativeTime(isoDate?: string): string {
  if (!isoDate) return 'No updates';
  try {
    const diffMs = Date.now() - new Date(isoDate).getTime();
    if (isNaN(diffMs)) return 'Recently';
    const diffSec = Math.max(0, Math.floor(diffMs / 1000));
    if (diffSec < 5) return 'Just now';
    if (diffSec < 60) return `${diffSec} sec ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} min ago`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour} hr ago`;
    const diffDay = Math.floor(diffHour / 24);
    return `${diffDay} day${diffDay > 1 ? 's' : ''} ago`;
  } catch {
    return 'Recently';
  }
}

class LiveLocationService {
  private employeeLocations: Map<string, LiveEmployeeLocation> = new Map();
  private alternateIdMap: Map<string, string> = new Map();
  private serverVerifiedIds: Set<string> = new Set();
  private listeners: Set<(locations: LiveEmployeeLocation[]) => void> = new Set();
  private errorListeners: Set<(error: string | null) => void> = new Set();
  private sharerListeners: Set<(state: SharerState) => void> = new Set();
  private lastFetchError: string | null = null;
  private unsubscribeLocationPusher: (() => void) | null = null;
  private unsubscribePresencePusher: (() => void) | null = null;
  private unsubscribeSnapshotPusher: (() => void) | null = null;
  private staleCheckTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private trackingEnabled = false;
  private isLocationSharing = false;
  private lastImmediateFetchAt = 0;

  // Persistent device GPS sharing state (survives route/view navigation inside the ERP)
  private sharerWatchId: number | null = null;
  private sharerIntervalTimer: ReturnType<typeof setInterval> | null = null;
  private sharerUser: SharerUserMeta | null = null;
  private lastRawPosition: GeolocationPosition | null = null;
  private lastSentGpsAt = 0;
  private sharerState: SharerState = {
    isSharing: false,
    userId: null,
    permissionState: 'prompt',
    errorMessage: null,
    sessionExpired: false,
    lastCoords: null,
    batteryLevel: undefined,
    lastSyncedAt: null
  };

  private handleStorageUpdated = () => {
    if (this.trackingEnabled) {
      this.initializeFieldWorkers();
    }
  };

  private handleEmployeesUpdated = (event: Event) => {
    const detail = (event as CustomEvent)?.detail;
    const removedIds: string[] = Array.isArray(detail?.removedIds)
      ? detail.removedIds
      : detail?.deletedId
      ? [detail.deletedId]
      : [];
    if (removedIds.length > 0) {
      removedIds.forEach((rawId) => {
        const cleanId = String(rawId || '').trim();
        if (!cleanId) return;
        this.employeeLocations.delete(cleanId);
        this.serverVerifiedIds.delete(cleanId);
        this.alternateIdMap.delete(cleanId.toLowerCase());
      });
      this.notifyListeners();
    }
    if (this.trackingEnabled) {
      this.initializeFieldWorkers();
    }
  };

  constructor() {
    try {
      safeStorage.removeItem(REAL_LOCATIONS_STORAGE_KEY);
      safeSessionStorage.removeItem(REAL_LOCATIONS_STORAGE_KEY);
    } catch {}

    this.unsubscribeLocationPusher = pusherService.onLocationUpdate((payload) => {
      this.handleIncomingLocation(payload);
    });

    this.unsubscribePresencePusher = pusherService.onPresenceUpdate((payload) => {
      this.handleIncomingPresence(payload);
    });

    this.unsubscribeSnapshotPusher = pusherService.onSnapshot((records) => {
      this.reconcileServerSnapshot(records);
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('solarpulse_storage_updated', this.handleStorageUpdated);
      window.addEventListener('solarpulse_employees_updated', this.handleEmployeesUpdated);
      this.probeEnvironmentCapabilities();
    }
  }

  private probeEnvironmentCapabilities(): void {
    if (typeof navigator === 'undefined') return;
    if (!navigator.geolocation) {
      this.updateSharerState({ permissionState: 'unsupported' });
    } else if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          this.updateSharerState({ permissionState: status.state as 'prompt' | 'granted' | 'denied' });
          status.onchange = () => {
            this.updateSharerState({ permissionState: status.state as 'prompt' | 'granted' | 'denied' });
          };
        })
        .catch(() => {});
    }

    if ('getBattery' in navigator) {
      (navigator as any)
        .getBattery?.()
        .then((bat: any) => {
          if (bat) {
            this.updateSharerState({ batteryLevel: Math.round(bat.level * 100) });
            bat.addEventListener('levelchange', () => {
              this.updateSharerState({ batteryLevel: Math.round(bat.level * 100) });
            });
          }
        })
        .catch(() => {});
    }
  }

  private updateSharerState(partial: Partial<SharerState>): void {
    this.sharerState = { ...this.sharerState, ...partial };
    this.sharerListeners.forEach((cb) => {
      try {
        cb(this.sharerState);
      } catch (e) {
        console.error('[Workforce] Error in sharer subscriber:', e);
      }
    });
  }

  public getSharerState(): SharerState {
    return this.sharerState;
  }

  public subscribeSharerState(callback: (state: SharerState) => void): () => void {
    this.sharerListeners.add(callback);
    callback(this.sharerState);
    return () => {
      this.sharerListeners.delete(callback);
    };
  }

  private async transmitPositionToBackend(position: GeolocationPosition, user: SharerUserMeta): Promise<void> {
    const { latitude, longitude, accuracy, speed, heading } = position.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    const speedKmh = speed !== null && !isNaN(speed) ? Math.round(speed * 3.6) : 0;
    const roundedAcc = accuracy !== null && !isNaN(accuracy) ? Math.round(accuracy) : 0;

    this.lastRawPosition = position;
    this.lastSentGpsAt = Date.now();
    this.updateSharerState({
      permissionState: 'granted',
      lastCoords: {
        lat: parseFloat(latitude.toFixed(6)),
        lng: parseFloat(longitude.toFixed(6)),
        accuracy: roundedAcc,
        speed: speedKmh,
        time: new Date().toLocaleTimeString(),
        synced: this.sharerState.lastCoords?.synced ?? false
      }
    });

    const result = await this.updateEmployeeLocationDetailed(user.id, {
      latitude,
      longitude,
      accuracy: accuracy ?? undefined,
      speed: speed !== null && !isNaN(speed) ? speedKmh : undefined,
      heading: heading !== null && !isNaN(heading) ? heading : undefined,
      batteryLevel: this.sharerState.batteryLevel,
      employeeCode: user.employeeId,
      name: user.name,
      email: user.email,
      role: user.role
    });

    if (result.ok) {
      this.updateSharerState({
        errorMessage: null,
        sessionExpired: false,
        lastSyncedAt: new Date().toISOString(),
        lastCoords: {
          lat: parseFloat(latitude.toFixed(6)),
          lng: parseFloat(longitude.toFixed(6)),
          accuracy: roundedAcc,
          speed: speedKmh,
          time: new Date().toLocaleTimeString(),
          synced: true
        }
      });
      return;
    }

    if (result.status === 401) {
      await this.stopDeviceSharing(user, 'session_expired');
      this.updateSharerState({
        sessionExpired: true,
        errorMessage: 'Session expired — please log in again to resume live location sharing.'
      });
      return;
    }

    if (result.status === 403) {
      await this.stopDeviceSharing(user, 'disqualified');
      this.updateSharerState({
        errorMessage: result.error || 'Field Worker location sharing permission is not enabled for this account.'
      });
      return;
    }

    // Transient network or 5xx error: keep watching & retry on next tick
    this.updateSharerState({
      errorMessage: `Unable to sync GPS to server (${result.error || 'Network error'}) — retrying automatically...`,
      lastCoords: {
        lat: parseFloat(latitude.toFixed(6)),
        lng: parseFloat(longitude.toFixed(6)),
        accuracy: roundedAcc,
        speed: speedKmh,
        time: new Date().toLocaleTimeString(),
        synced: false
      }
    });
  }

  /**
   * Starts persistent geolocation watching + 10s periodic server updates.
   * Survives ERP view/route changes until explicitly paused, disqualified, or logged out.
   */
  public startDeviceSharing(user: SharerUserMeta): void {
    if (!user?.id) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.updateSharerState({
        permissionState: 'unsupported',
        isSharing: false,
        errorMessage: 'Geolocation is not supported in this browser/device.'
      });
      return;
    }

    // Prevent duplicate watchers if already sharing for the same user
    if (this.sharerWatchId !== null && this.sharerUser?.id === user.id && this.sharerState.isSharing) {
      return;
    }

    this.clearDeviceTimers();
    this.sharerUser = { ...user };
    this.isLocationSharing = true;
    this.updateSharerState({
      isSharing: true,
      userId: user.id,
      errorMessage: null,
      sessionExpired: false
    });

    // Immediately inform backend that sharing started
    pusherService
      .sendHeartbeatDetailed({
        userId: user.id,
        employeeCode: user.employeeId,
        name: user.name,
        email: user.email,
        role: user.role,
        isSharingLocation: true
      })
      .then((res) => {
        if (!res.ok && res.status === 401) {
          this.stopDeviceSharing(user, 'session_expired');
          this.updateSharerState({
            sessionExpired: true,
            errorMessage: 'Session expired — please log in again to share your location.'
          });
        }
      });

    const onSuccess = (position: GeolocationPosition) => {
      if (!this.sharerState.isSharing || !this.sharerUser) return;
      this.transmitPositionToBackend(position, this.sharerUser);
    };

    const onError = (error: GeolocationPositionError) => {
      if (!this.sharerUser) return;
      if (error.code === error.PERMISSION_DENIED) {
        this.clearDeviceTimers();
        this.isLocationSharing = false;
        this.updateSharerState({
          permissionState: 'denied',
          isSharing: false,
          errorMessage: 'Location permission denied. Please allow GPS access in your browser site settings.'
        });
        this.sendHeartbeat({
          userId: this.sharerUser.id,
          employeeCode: this.sharerUser.employeeId,
          name: this.sharerUser.name,
          email: this.sharerUser.email,
          role: this.sharerUser.role,
          isSharingLocation: false
        });
      } else if (error.code === error.POSITION_UNAVAILABLE) {
        this.updateSharerState({
          errorMessage: 'Acquiring GPS fix... (Device is searching for satellite or Wi-Fi signal)'
        });
      } else if (error.code === error.TIMEOUT) {
        this.updateSharerState({
          errorMessage: 'GPS signal timed out; retrying satellite lock automatically...'
        });
      }
    };

    // Request an immediate fix as well as continuous updates
    navigator.geolocation.getCurrentPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 5000
    });

    this.sharerWatchId = navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 5000
    });

    // Ensure regular periodic transmissions every 10s even while stationary
    this.sharerIntervalTimer = setInterval(() => {
      if (!this.sharerState.isSharing || !this.sharerUser) return;
      const elapsedSinceSend = Date.now() - this.lastSentGpsAt;
      if (elapsedSinceSend < PERIODIC_GPS_PUSH_MS - 1500) return;

      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (this.sharerState.isSharing && this.sharerUser) {
              this.transmitPositionToBackend(pos, this.sharerUser);
            }
          },
          () => {
            // If fresh GPS read temporarily fails while stationary, push last valid GPS fix if < 45s old
            if (
              this.lastRawPosition &&
              this.sharerState.isSharing &&
              this.sharerUser &&
              Date.now() - this.lastRawPosition.timestamp < STALE_SIGNAL_MS
            ) {
              this.transmitPositionToBackend(this.lastRawPosition, this.sharerUser);
            }
          },
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 8000 }
        );
      }
    }, PERIODIC_GPS_PUSH_MS);
  }

  private clearDeviceTimers(): void {
    if (this.sharerWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.sharerWatchId);
      this.sharerWatchId = null;
    }
    if (this.sharerIntervalTimer) {
      clearInterval(this.sharerIntervalTimer);
      this.sharerIntervalTimer = null;
    }
  }

  public async stopDeviceSharing(
    user?: SharerUserMeta | null,
    reason: 'manual' | 'logout' | 'disqualified' | 'unload' | 'session_expired' = 'manual'
  ): Promise<void> {
    const activeUser = user || this.sharerUser;
    this.clearDeviceTimers();
    this.isLocationSharing = false;
    this.lastRawPosition = null;
    this.updateSharerState({
      isSharing: false,
      errorMessage: reason === 'manual' ? null : this.sharerState.errorMessage
    });

    if (!activeUser?.id || reason === 'session_expired') return;

    if (reason === 'logout' || reason === 'unload') {
      await this.sendOffline(activeUser.id, activeUser.email, activeUser.employeeId).catch(() => {});
    } else {
      await this.sendHeartbeat({
        userId: activeUser.id,
        employeeCode: activeUser.employeeId,
        name: activeUser.name,
        email: activeUser.email,
        role: activeUser.role,
        isSharingLocation: false
      }).catch(() => {});
    }
  }

  private setFetchError(error: string | null): void {
    if (this.lastFetchError === error) return;
    this.lastFetchError = error;
    this.errorListeners.forEach((listener) => {
      try {
        listener(error);
      } catch (e) {
        console.error('[Workforce] Error in error subscriber:', e);
      }
    });
  }

  public getFetchError(): string | null {
    return this.lastFetchError;
  }

  public subscribeError(callback: (error: string | null) => void): () => void {
    this.errorListeners.add(callback);
    callback(this.lastFetchError);
    return () => {
      this.errorListeners.delete(callback);
    };
  }

  public setTrackingEnabled(enabled: boolean): void {
    if (this.trackingEnabled === enabled) {
      if (enabled && typeof window !== 'undefined') {
        this.initializeFieldWorkers();
        this.fetchServerLocations();
      }
      return;
    }

    this.trackingEnabled = enabled;

    if (!enabled) {
      this.clearDeviceTimers();
      this.isLocationSharing = false;
      this.sharerUser = null;
      this.updateSharerState({ isSharing: false, userId: null });
      this.serverVerifiedIds.clear();
      this.setFetchError(null);
      if (this.staleCheckTimer) {
        clearInterval(this.staleCheckTimer);
        this.staleCheckTimer = null;
      }
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      this.employeeLocations.clear();
      this.alternateIdMap.clear();
      this.notifyListeners();
      return;
    }

    if (typeof window !== 'undefined') {
      pusherService.init();
      this.initializeFieldWorkers();

      if (!this.staleCheckTimer) {
        this.staleCheckTimer = setInterval(() => {
          this.checkStaleLocations();
        }, 15000);
      }

      this.fetchServerLocations();

      if (!this.pollTimer) {
        this.pollTimer = setInterval(() => {
          this.fetchServerLocations();
        }, 8000);
      }
    }
  }

  isEligibleFieldWorker(role: string, _department?: string, isFieldWorkerFlag?: boolean): boolean {
    const normalizedRole = (role || '').toLowerCase().trim();
    if (normalizedRole === 'customer' || normalizedRole === 'client' || normalizedRole.includes('customer')) {
      return false;
    }
    return Boolean(isFieldWorkerFlag);
  }

  public setLocationSharingActive(active: boolean) {
    this.isLocationSharing = active;
    this.updateSharerState({ isSharing: active });
  }

  public isLocationSharingActive(): boolean {
    return this.isLocationSharing;
  }

  private getVerifiedActiveFieldEmployees(): any[] {
    try {
      const rawEmployees = [...storageService.getEmployees()];
      const rawUsers = storageService.getUsers();

      const userByIdOrEmail = new Map<string, any>();
      rawUsers.forEach((u: any) => {
        if (u.id) userByIdOrEmail.set(String(u.id).toLowerCase(), u);
        if (u.email) userByIdOrEmail.set(String(u.email).trim().toLowerCase(), u);
      });

      const merged: any[] = [];
      const seenIds = new Set<string>();
      const seenEmails = new Set<string>();

      rawEmployees.forEach((emp: any) => {
        if (!emp || !emp.id) return;
        const emailKey = (emp.email || '').trim().toLowerCase();
        const linkedUser =
          userByIdOrEmail.get(String(emp.id).toLowerCase()) ||
          (emailKey ? userByIdOrEmail.get(emailKey) : undefined);

        const empStatus = String(emp.status || 'ACTIVE').toUpperCase();
        const acctStatus = String(emp.accountStatus || 'ACTIVE').toUpperCase();
        const userStatus = linkedUser ? String(linkedUser.status || 'ACTIVE').toUpperCase() : 'ACTIVE';
        const isActive =
          empStatus !== 'DISABLED' &&
          empStatus !== 'INACTIVE' &&
          empStatus !== 'TERMINATED' &&
          acctStatus !== 'DISABLED' &&
          userStatus !== 'DISABLED' &&
          userStatus !== 'INACTIVE' &&
          emp.loginEnabled !== false &&
          (linkedUser ? linkedUser.active !== false : true);

        if (!isActive) return;

        const role = emp.systemRole || emp.designation || linkedUser?.role || '';
        const dept = emp.department || linkedUser?.department || '';
        const isFieldFlag = Boolean(emp.isFieldWorker ?? linkedUser?.isFieldWorker);

        if (!this.isEligibleFieldWorker(role, dept, isFieldFlag)) return;

        seenIds.add(String(emp.id).toLowerCase());
        if (emailKey) seenEmails.add(emailKey);
        merged.push({
          ...emp,
          role,
          department: dept || 'Operations',
          isFieldWorker: isFieldFlag
        });
      });

      rawUsers.forEach((u: any) => {
        if (!u || !u.id) return;
        const idKey = String(u.id).toLowerCase();
        const emailKey = (u.email || '').trim().toLowerCase();
        if (seenIds.has(idKey) || (emailKey && seenEmails.has(emailKey))) return;

        const uStatus = String(u.status || 'ACTIVE').toUpperCase();
        const isActive =
          uStatus !== 'DISABLED' &&
          uStatus !== 'INACTIVE' &&
          u.active !== false &&
          u.role !== 'Customer';
        if (!isActive) return;

        const role = u.role || u.designation || '';
        const dept = u.department || '';
        const isFieldFlag = Boolean(u.isFieldWorker);
        if (!this.isEligibleFieldWorker(role, dept, isFieldFlag)) return;

        seenIds.add(idKey);
        if (emailKey) seenEmails.add(emailKey);
        merged.push({
          id: u.id,
          employeeCode: u.employeeId || u.id,
          name: u.name,
          email: u.email,
          phone: u.phone || '',
          department: dept || 'Operations',
          designation: u.designation || u.role,
          systemRole: u.role,
          role,
          status: 'ACTIVE',
          isFieldWorker: isFieldFlag
        });
      });

      return merged;
    } catch {
      return [];
    }
  }

  public resolveCanonicalId(rawId: string, email?: string, employeeCode?: string, alternateUserId?: string): string {
    const cleanId = rawId ? rawId.trim().toLowerCase() : '';
    const cleanAlt = alternateUserId ? alternateUserId.trim().toLowerCase() : '';
    const cleanEmail = email ? email.trim().toLowerCase() : '';
    const cleanCode = employeeCode ? employeeCode.trim().toLowerCase() : '';

    if (!cleanId && !cleanEmail && !cleanCode && !cleanAlt) return rawId || '';

    if (rawId && this.employeeLocations.has(rawId)) return rawId;
    if (alternateUserId && this.employeeLocations.has(alternateUserId)) return alternateUserId;

    if (cleanId && this.alternateIdMap.has(cleanId)) return this.alternateIdMap.get(cleanId)!;
    if (cleanAlt && this.alternateIdMap.has(cleanAlt)) return this.alternateIdMap.get(cleanAlt)!;
    if (cleanEmail && this.alternateIdMap.has(cleanEmail)) return this.alternateIdMap.get(cleanEmail)!;
    if (cleanCode && this.alternateIdMap.has(cleanCode)) return this.alternateIdMap.get(cleanCode)!;

    for (const [id, emp] of this.employeeLocations.entries()) {
      if (cleanEmail && emp.email && emp.email.trim().toLowerCase() === cleanEmail) {
        if (cleanId) this.alternateIdMap.set(cleanId, id);
        if (cleanAlt) this.alternateIdMap.set(cleanAlt, id);
        return id;
      }
      if (cleanCode && emp.employeeCode && emp.employeeCode.trim().toLowerCase() === cleanCode) {
        if (cleanId) this.alternateIdMap.set(cleanId, id);
        if (cleanAlt) this.alternateIdMap.set(cleanAlt, id);
        return id;
      }
    }

    const verifiedFieldStaff = this.getVerifiedActiveFieldEmployees();
    for (const emp of verifiedFieldStaff) {
      const empId = emp.id;
      const matchEmail = cleanEmail && emp.email && emp.email.trim().toLowerCase() === cleanEmail;
      const matchCode = cleanCode && emp.employeeCode && emp.employeeCode.trim().toLowerCase() === cleanCode;
      const matchAuth =
        (cleanId && emp.authUid && emp.authUid.trim().toLowerCase() === cleanId) ||
        (cleanAlt && emp.authUid && emp.authUid.trim().toLowerCase() === cleanAlt);
      const matchId =
        (cleanId && emp.id && emp.id.trim().toLowerCase() === cleanId) ||
        (cleanAlt && emp.id && emp.id.trim().toLowerCase() === cleanAlt);

      if (matchEmail || matchCode || matchAuth || matchId) {
        if (cleanId) this.alternateIdMap.set(cleanId, empId);
        if (cleanAlt) this.alternateIdMap.set(cleanAlt, empId);
        if (cleanEmail) this.alternateIdMap.set(cleanEmail, empId);
        if (cleanCode) this.alternateIdMap.set(cleanCode, empId);
        return empId;
      }
    }

    return rawId;
  }

  private initializeFieldWorkers() {
    if (!this.trackingEnabled) return;

    const allFieldEmployees = this.getVerifiedActiveFieldEmployees();
    const allProjects = storageService.getProjects();
    const verifiedIds = new Set<string>();

    this.alternateIdMap.clear();
    allFieldEmployees.forEach((emp) => {
      verifiedIds.add(emp.id);
      if (emp.id) this.alternateIdMap.set(String(emp.id).toLowerCase(), emp.id);
      if (emp.employeeCode) this.alternateIdMap.set(String(emp.employeeCode).toLowerCase(), emp.id);
      if (emp.email) this.alternateIdMap.set(String(emp.email).trim().toLowerCase(), emp.id);
      if (emp.authUid) this.alternateIdMap.set(String(emp.authUid).toLowerCase(), emp.id);
    });

    const disqualifiedIds = new Set<string>();
    try {
      storageService.getEmployees().forEach((emp: any) => {
        if (emp?.id && !verifiedIds.has(emp.id)) disqualifiedIds.add(emp.id);
      });
      storageService.getUsers().forEach((u: any) => {
        if (u?.id && !verifiedIds.has(u.id)) disqualifiedIds.add(u.id);
      });
    } catch {}

    for (const key of Array.from(this.employeeLocations.keys())) {
      const shouldRemove =
        disqualifiedIds.has(key) ||
        (storageService.isHydrated && !verifiedIds.has(key)) ||
        (!verifiedIds.has(key) && !this.serverVerifiedIds.has(key));
      if (shouldRemove) {
        this.employeeLocations.delete(key);
        this.serverVerifiedIds.delete(key);
      }
    }

    allFieldEmployees.forEach((emp) => {
      const assignedProject = allProjects.find(
        (p) =>
          p.projectManagerId === emp.id ||
          (p.assignedUsers && p.assignedUsers.some((u) => u.userId === emp.id))
      );

      const cached = this.employeeLocations.get(emp.id);
      const hasRealCoordinates = Boolean(
        cached &&
          typeof cached.latitude === 'number' &&
          typeof cached.longitude === 'number' &&
          Number.isFinite(cached.latitude) &&
          Number.isFinite(cached.longitude)
      );
      const isOnline = cached?.isOnline ?? false;

      const record: LiveEmployeeLocation = {
        userId: emp.id,
        employeeId: emp.id,
        employeeCode: emp.employeeCode || emp.id,
        name: emp.name,
        email: emp.email,
        role: emp.role || emp.systemRole || emp.designation || 'Field Engineer',
        avatar: emp.photoUrl,
        phone: emp.phone || '',
        department: emp.department || 'Operations',
        designation: emp.designation,

        isOnline,
        isSharingLocation: cached?.isSharingLocation ?? false,
        signalState: cached?.signalState || (isOnline ? 'live' : 'offline'),
        secondsSinceSeen: cached?.secondsSinceSeen,
        lastSeenAt: cached?.lastSeenAt,

        latitude: hasRealCoordinates ? cached!.latitude : undefined,
        longitude: hasRealCoordinates ? cached!.longitude : undefined,
        hasLocation: hasRealCoordinates,

        accuracy: hasRealCoordinates ? cached!.accuracy : undefined,
        heading: hasRealCoordinates ? cached!.heading : undefined,
        speed: hasRealCoordinates ? cached!.speed : undefined,
        updatedAt: cached?.updatedAt || new Date().toISOString(),

        status: !isOnline
          ? 'offline'
          : hasRealCoordinates
          ? (cached?.speed || 0) > 3
            ? 'moving'
            : 'idle'
          : 'online',

        batteryLevel: cached?.batteryLevel,
        currentActivity: !hasRealCoordinates
          ? isOnline
            ? 'Online • Location Standby'
            : 'Location unavailable'
          : cached?.currentActivity || 'Field Operations',
        lastLocationAddress: cached?.lastLocationAddress
      };

      if (assignedProject) {
        record.assignedProjectId = assignedProject.id;
        record.assignedProjectCode = assignedProject.projectCode;
        record.assignedProjectTitle = `${assignedProject.capacityKw} kW ${assignedProject.systemType || 'Solar EPC'} - ${assignedProject.customerName}`;
        record.assignedCustomerName = assignedProject.customerName;
        record.assignedSiteAddress = assignedProject.siteAddress || assignedProject.city;

        if (assignedProject.latitude && assignedProject.longitude) {
          record.assignedSiteCoordinates = {
            latitude: assignedProject.latitude,
            longitude: assignedProject.longitude
          };
          if (record.hasLocation && record.latitude !== undefined && record.longitude !== undefined) {
            record.distanceToSiteKm = calculateDistanceKm(
              record.latitude,
              record.longitude,
              assignedProject.latitude,
              assignedProject.longitude
            );
          }
        }
      }

      this.employeeLocations.set(emp.id, record);
    });

    this.notifyListeners();
  }

  private reconcileServerSnapshot(serverList: any[]): void {
    if (!this.trackingEnabled || !Array.isArray(serverList)) return;

    this.setFetchError(null);
    const now = Date.now();
    const verifiedFieldEmployees = this.getVerifiedActiveFieldEmployees();
    const verifiedLocalIds = new Set(verifiedFieldEmployees.map((e) => e.id));
    const nextServerVerifiedIds = new Set<string>();

    this.initializeFieldWorkers();

    serverList.forEach((srv: any) => {
      if (!srv || !srv.userId || srv.verified === false) return;
      const role = srv.role || '';
      const dept = srv.department || '';
      const isFieldFlag = srv.isFieldWorker !== undefined ? Boolean(srv.isFieldWorker) : true;
      if (!this.isEligibleFieldWorker(role, dept, isFieldFlag)) {
        return;
      }

      const targetId = this.resolveCanonicalId(
        srv.employeeId || srv.userId,
        srv.email,
        srv.employeeCode,
        srv.userId
      );
      nextServerVerifiedIds.add(targetId);

      const existing = this.employeeLocations.get(targetId);
      const hasCoords =
        typeof srv.latitude === 'number' &&
        typeof srv.longitude === 'number' &&
        Number.isFinite(srv.latitude) &&
        Number.isFinite(srv.longitude);
      const lastSeenMs = srv.lastSeenAt ? new Date(srv.lastSeenAt).getTime() : 0;
      const existingLastSeenMs = existing?.lastSeenAt ? new Date(existing.lastSeenAt).getTime() : 0;

      if (existing && existing.isOnline && srv.lastSeenAt && lastSeenMs < existingLastSeenMs && !srv.isOnline) {
        return;
      }

      const isOnline =
        typeof srv.isOnline === 'boolean'
          ? Boolean(srv.isOnline)
          : lastSeenMs > 0 && Math.abs(now - lastSeenMs) <= PRESENCE_TIMEOUT_MS;
      const effectiveLastSeen = srv.lastSeenAt || existing?.lastSeenAt || new Date().toISOString();
      const computedElapsed = lastSeenMs > 0 ? Math.max(0, Math.round((now - lastSeenMs) / 1000)) : undefined;
      const secondsSinceSeen =
        typeof srv.secondsSinceSeen === 'number' ? srv.secondsSinceSeen : computedElapsed;
      const signalState: SignalState = !isOnline
        ? 'offline'
        : srv.signalState === 'stale' || (lastSeenMs > 0 && now - lastSeenMs > STALE_SIGNAL_MS)
        ? 'stale'
        : 'live';

      if (existing) {
        existing.employeeId = srv.employeeId || targetId;
        existing.isOnline = isOnline;
        existing.signalState = signalState;
        existing.secondsSinceSeen = secondsSinceSeen;
        existing.lastSeenAt = effectiveLastSeen;
        if (typeof srv.isSharingLocation === 'boolean') {
          existing.isSharingLocation = isOnline && srv.isSharingLocation;
        }
        if (srv.name) existing.name = srv.name;
        if (srv.role) existing.role = srv.role;
        if (srv.employeeCode) existing.employeeCode = srv.employeeCode;
        if (srv.email) existing.email = srv.email;
        if (srv.department) existing.department = srv.department;
        if (srv.phone) existing.phone = srv.phone;

        if (hasCoords) {
          existing.latitude = srv.latitude;
          existing.longitude = srv.longitude;
          existing.hasLocation = true;
          existing.accuracy = srv.accuracy ?? existing.accuracy;
          existing.heading = srv.heading ?? existing.heading;
          existing.speed = srv.speed ?? existing.speed;
          existing.batteryLevel = srv.batteryLevel ?? existing.batteryLevel;
          existing.currentActivity = srv.activity || existing.currentActivity;
          existing.updatedAt = srv.updatedAt || effectiveLastSeen;

          if (existing.assignedSiteCoordinates) {
            existing.distanceToSiteKm = calculateDistanceKm(
              srv.latitude,
              srv.longitude,
              existing.assignedSiteCoordinates.latitude,
              existing.assignedSiteCoordinates.longitude
            );
          }
        }

        existing.status = !isOnline
          ? 'offline'
          : existing.hasLocation && typeof existing.latitude === 'number'
          ? (existing.speed || 0) > 3
            ? 'moving'
            : 'idle'
          : 'online';

        if (!existing.hasLocation && isOnline) {
          existing.currentActivity = existing.isSharingLocation ? 'Online • Awaiting GPS fix' : 'Online • Standby';
        }

        this.employeeLocations.set(targetId, { ...existing });
      } else {
        const newRecord: LiveEmployeeLocation = {
          userId: targetId,
          employeeId: srv.employeeId || targetId,
          employeeCode: srv.employeeCode || targetId,
          name: srv.name || 'Field Engineer',
          email: srv.email,
          role: srv.role || 'Field Engineer',
          phone: srv.phone || '',
          department: srv.department || 'Operations',
          isOnline,
          isSharingLocation: isOnline && Boolean(srv.isSharingLocation ?? hasCoords),
          signalState,
          secondsSinceSeen,
          lastSeenAt: effectiveLastSeen,
          latitude: hasCoords ? srv.latitude : undefined,
          longitude: hasCoords ? srv.longitude : undefined,
          hasLocation: hasCoords,
          accuracy: srv.accuracy,
          heading: srv.heading,
          speed: srv.speed,
          batteryLevel: srv.batteryLevel,
          currentActivity: !isOnline
            ? 'Offline'
            : hasCoords
            ? srv.speed && srv.speed > 3
              ? 'In Transit / Moving'
              : 'On Site / Active'
            : srv.isSharingLocation
            ? 'Online • Awaiting GPS fix'
            : 'Online • Standby',
          updatedAt: srv.updatedAt || effectiveLastSeen,
          status: !isOnline ? 'offline' : hasCoords ? ((srv.speed || 0) > 3 ? 'moving' : 'idle') : 'online'
        };
        this.employeeLocations.set(targetId, newRecord);
        this.alternateIdMap.set(targetId.toLowerCase(), targetId);
        if (srv.userId && srv.userId !== targetId) {
          this.alternateIdMap.set(String(srv.userId).toLowerCase(), targetId);
        }
        if (srv.email) this.alternateIdMap.set(String(srv.email).trim().toLowerCase(), targetId);
        if (srv.employeeCode) this.alternateIdMap.set(String(srv.employeeCode).toLowerCase(), targetId);
      }
    });

    this.serverVerifiedIds = nextServerVerifiedIds;

    for (const key of Array.from(this.employeeLocations.keys())) {
      if (!nextServerVerifiedIds.has(key) && !verifiedLocalIds.has(key)) {
        this.employeeLocations.delete(key);
      }
    }

    this.notifyListeners();
  }

  async fetchServerLocations(): Promise<void> {
    if (!this.trackingEnabled) return;
    try {
      const url = `${apiClient.getBaseUrl()}/workforce/locations`;
      const res = await apiClient.request(url);
      if (!res.ok) {
        let message = `Unable to load field workforce telemetry (HTTP ${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson?.message || errJson?.error) {
            message = errJson.message || errJson.error;
          }
        } catch {}
        this.setFetchError(message);
        return;
      }

      const data = await res.json();
      if (!data.success || !Array.isArray(data.locations)) {
        this.setFetchError(data?.message || data?.error || 'Unexpected response from workforce tracking API');
        return;
      }

      this.reconcileServerSnapshot(data.locations);
    } catch (err: any) {
      const msg = err?.message || 'Network error reaching workforce tracking endpoint';
      console.warn('[Workforce] Could not fetch server locations:', err);
      this.setFetchError(msg);
    }
  }

  private triggerThrottledServerFetch(): void {
    const now = Date.now();
    if (now - this.lastImmediateFetchAt < 2500) return;
    this.lastImmediateFetchAt = now;
    this.fetchServerLocations();
  }

  private handleIncomingLocation(payload: LocationUpdatePayload) {
    if (!this.trackingEnabled) return;
    if (
      !payload ||
      !payload.userId ||
      typeof payload.latitude !== 'number' ||
      typeof payload.longitude !== 'number' ||
      !Number.isFinite(payload.latitude) ||
      !Number.isFinite(payload.longitude)
    ) {
      return;
    }

    const canonicalId = this.resolveCanonicalId(
      payload.employeeId || payload.userId,
      payload.email,
      payload.employeeCode,
      payload.userId
    );
    let existing = this.employeeLocations.get(canonicalId);
    if (!existing) {
      // Refresh local bootstrap roster first in case storageService synced in background
      this.initializeFieldWorkers();
      existing = this.employeeLocations.get(canonicalId);
    }

    if (!existing) {
      // Pull authoritative record from MySQL /api/workforce/locations immediately rather than dropping
      if (payload.isFieldWorker !== false) {
        this.triggerThrottledServerFetch();
      }
      return;
    }

    const speed = payload.speed !== undefined ? payload.speed : 0;
    const isMoving = speed > 3;
    const timestamp = payload.timestamp || new Date().toISOString();

    const updated: LiveEmployeeLocation = {
      ...existing,
      employeeId: payload.employeeId || existing.employeeId || canonicalId,
      latitude: payload.latitude,
      longitude: payload.longitude,
      hasLocation: true,
      isOnline: true,
      isSharingLocation: payload.isSharingLocation ?? true,
      signalState: payload.signalState || 'live',
      secondsSinceSeen: 0,
      accuracy: payload.accuracy ?? existing.accuracy,
      heading: payload.heading ?? existing.heading,
      speed: payload.speed,
      batteryLevel: payload.batteryLevel ?? existing.batteryLevel,
      currentActivity: payload.activity || (isMoving ? 'In Transit / Moving' : 'On Site / Active'),
      updatedAt: timestamp,
      lastSeenAt: timestamp,
      status: isMoving ? 'moving' : 'idle'
    };

    if (updated.assignedSiteCoordinates) {
      updated.distanceToSiteKm = calculateDistanceKm(
        payload.latitude,
        payload.longitude,
        updated.assignedSiteCoordinates.latitude,
        updated.assignedSiteCoordinates.longitude
      );
    }

    this.employeeLocations.set(canonicalId, updated);
    this.notifyListeners();
  }

  private handleIncomingPresence(payload: PresenceUpdatePayload) {
    if (!this.trackingEnabled) return;
    if (!payload || !payload.userId) return;

    const canonicalId = this.resolveCanonicalId(
      payload.employeeId || payload.userId,
      payload.email,
      payload.employeeCode,
      payload.alternateUserId || payload.userId
    );
    let existing = this.employeeLocations.get(canonicalId);
    if (!existing) {
      this.initializeFieldWorkers();
      existing = this.employeeLocations.get(canonicalId);
    }
    if (!existing) {
      if (payload.isFieldWorker !== false) {
        this.triggerThrottledServerFetch();
      }
      return;
    }

    const isOnline = Boolean(payload.isOnline);
    const timestamp = payload.lastSeenAt || new Date().toISOString();
    const payloadTime = new Date(timestamp).getTime();
    const existingTime = existing.lastSeenAt ? new Date(existing.lastSeenAt).getTime() : 0;

    if (existing.isOnline && payloadTime < existingTime && !isOnline) {
      return;
    }

    const hasPayloadCoords =
      typeof payload.latitude === 'number' &&
      typeof payload.longitude === 'number' &&
      Number.isFinite(payload.latitude) &&
      Number.isFinite(payload.longitude);

    existing.isOnline = isOnline;
    existing.signalState = payload.signalState || (isOnline ? 'live' : 'offline');
    existing.secondsSinceSeen = isOnline ? (existing.signalState === 'stale' ? 46 : 0) : existing.secondsSinceSeen;
    existing.lastSeenAt = timestamp;
    existing.updatedAt = timestamp;
    if (typeof payload.isSharingLocation === 'boolean') {
      existing.isSharingLocation = isOnline && payload.isSharingLocation;
    } else if (!isOnline) {
      existing.isSharingLocation = false;
    }

    if (hasPayloadCoords) {
      existing.latitude = payload.latitude;
      existing.longitude = payload.longitude;
      existing.hasLocation = true;
      if (payload.accuracy !== undefined) existing.accuracy = payload.accuracy;
      if (payload.speed !== undefined) existing.speed = payload.speed;
      if (payload.batteryLevel !== undefined) existing.batteryLevel = payload.batteryLevel;
    }

    const hasCoords = Boolean(
      existing.hasLocation &&
        typeof existing.latitude === 'number' &&
        typeof existing.longitude === 'number'
    );

    if (!isOnline) {
      existing.status = 'offline';
      existing.currentActivity = 'Offline';
    } else if (hasCoords) {
      existing.status = existing.speed && existing.speed > 3 ? 'moving' : 'idle';
      existing.currentActivity =
        payload.activity || (existing.speed && existing.speed > 3 ? 'In Transit / Moving' : 'On Site / Active');
    } else {
      existing.status = 'online';
      existing.currentActivity = existing.isSharingLocation ? 'Online • Awaiting GPS fix' : 'Online • Standby';
    }

    this.employeeLocations.set(canonicalId, { ...existing });
    this.notifyListeners();
  }

  private checkStaleLocations() {
    let hasChanges = false;
    const now = Date.now();

    this.employeeLocations.forEach((emp) => {
      if (emp.isOnline) {
        const lastSeenMs = emp.lastSeenAt ? new Date(emp.lastSeenAt).getTime() : 0;
        if (lastSeenMs <= 0) return;
        const elapsed = now - lastSeenMs;
        if (elapsed > PRESENCE_TIMEOUT_MS) {
          emp.isOnline = false;
          emp.isSharingLocation = false;
          emp.status = 'offline';
          emp.signalState = 'offline';
          emp.secondsSinceSeen = Math.round(elapsed / 1000);
          emp.currentActivity = 'Signal lost (offline)';
          hasChanges = true;
        } else if (elapsed > STALE_SIGNAL_MS && emp.signalState !== 'stale') {
          emp.signalState = 'stale';
          emp.secondsSinceSeen = Math.round(elapsed / 1000);
          hasChanges = true;
        }
      }
    });

    if (hasChanges) {
      this.notifyListeners();
    }
  }

  async updateEmployeeLocationDetailed(
    userId: string,
    coords: {
      latitude: number;
      longitude: number;
      accuracy?: number;
      speed?: number;
      heading?: number;
      batteryLevel?: number;
      activity?: string;
      employeeCode?: string;
      name?: string;
      email?: string;
      role?: string;
    }
  ): Promise<BroadcastResult> {
    const payload: LocationUpdatePayload = {
      userId,
      employeeCode: coords.employeeCode,
      name: coords.name,
      email: coords.email,
      role: coords.role,
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: coords.accuracy,
      speed: coords.speed,
      heading: coords.heading,
      batteryLevel: coords.batteryLevel,
      activity: coords.activity,
      timestamp: new Date().toISOString()
    };

    return pusherService.broadcastLocationDetailed(payload);
  }

  async updateEmployeeLocation(
    userId: string,
    coords: {
      latitude: number;
      longitude: number;
      accuracy?: number;
      speed?: number;
      heading?: number;
      batteryLevel?: number;
      activity?: string;
      employeeCode?: string;
      name?: string;
      email?: string;
      role?: string;
    }
  ): Promise<boolean> {
    const res = await this.updateEmployeeLocationDetailed(userId, coords);
    return res.ok;
  }

  async sendHeartbeat(data: {
    userId: string;
    employeeCode?: string;
    name?: string;
    email?: string;
    role?: string;
    isSharingLocation: boolean;
  }): Promise<boolean> {
    return pusherService.sendHeartbeat(data);
  }

  async sendOffline(userId: string, email?: string, employeeCode?: string): Promise<boolean> {
    return pusherService.sendOffline(userId, email, employeeCode);
  }

  getLocations(): LiveEmployeeLocation[] {
    return Array.from(this.employeeLocations.values());
  }

  getEmployeeLocation(userId: string): LiveEmployeeLocation | undefined {
    const canonical = this.resolveCanonicalId(userId);
    return this.employeeLocations.get(canonical);
  }

  subscribe(callback: (locations: LiveEmployeeLocation[]) => void): () => void {
    this.listeners.add(callback);
    callback(this.getLocations());
    return () => {
      this.listeners.delete(callback);
    };
  }

  private notifyListeners() {
    const list = this.getLocations();
    this.listeners.forEach((listener) => {
      try {
        listener(list);
      } catch (e) {
        console.error('Error in location subscriber:', e);
      }
    });
  }

  destroy() {
    this.clearDeviceTimers();
    if (this.unsubscribeLocationPusher) {
      this.unsubscribeLocationPusher();
      this.unsubscribeLocationPusher = null;
    }
    if (this.unsubscribePresencePusher) {
      this.unsubscribePresencePusher();
      this.unsubscribePresencePusher = null;
    }
    if (this.unsubscribeSnapshotPusher) {
      this.unsubscribeSnapshotPusher();
      this.unsubscribeSnapshotPusher = null;
    }
    if (this.staleCheckTimer) {
      clearInterval(this.staleCheckTimer);
      this.staleCheckTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('solarpulse_storage_updated', this.handleStorageUpdated);
      window.removeEventListener('solarpulse_employees_updated', this.handleEmployeesUpdated);
    }
    this.trackingEnabled = false;
    this.listeners.clear();
    this.errorListeners.clear();
    this.sharerListeners.clear();
  }
}

export const liveLocationService = new LiveLocationService();
