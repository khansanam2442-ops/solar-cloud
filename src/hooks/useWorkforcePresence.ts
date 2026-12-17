import { useEffect, useRef } from 'react';
import { UserProfile } from '../types/solar';
import { liveLocationService } from '../services/liveLocationService';

const HEARTBEAT_INTERVAL_MS = 20 * 1000; // 20 seconds interval

export function useWorkforcePresence(currentUser: UserProfile | null, isAuthenticated: boolean) {
  const currentUserRef = useRef<UserProfile | null>(currentUser);
  currentUserRef.current = currentUser;

  useEffect(() => {
    if (!isAuthenticated || !currentUser || currentUser.role === 'Customer') {
      liveLocationService.setTrackingEnabled(false);
      return;
    }

    // Authenticated internal staff (e.g., Admins) can observe live workforce locations
    liveLocationService.setTrackingEnabled(true);

    const canEmitFieldPresence = liveLocationService.isEligibleFieldWorker(
      currentUser.role,
      currentUser.department,
      Boolean(currentUser.isFieldWorker)
    );
    if (!canEmitFieldPresence) {
      if (liveLocationService.isLocationSharingActive()) {
        liveLocationService.stopDeviceSharing(currentUser, 'disqualified');
      }
      return;
    }

    const userId = currentUser.id;
    const employeeCode = currentUser.employeeId || currentUser.id;
    const email = currentUser.email;

    const triggerHeartbeat = async () => {
      const user = currentUserRef.current;
      if (!user) return;
      const activeUserId = user.id;
      const activeCode = user.employeeId || user.id;
      const activeName = user.name;
      const activeEmail = user.email;
      const activeRole = user.role;

      try {
        const success = await liveLocationService.sendHeartbeat({
          userId: activeUserId,
          employeeCode: activeCode,
          name: activeName,
          email: activeEmail,
          role: activeRole,
          isSharingLocation: liveLocationService.isLocationSharingActive()
        });
        if (!success) {
          console.warn('[Presence] heartbeat rejected or skipped for user:', activeUserId);
        }
      } catch (err) {
        console.warn('[Workforce Presence] Automatic heartbeat failed:', err);
      }
    };

    // 1. Immediately broadcast heartbeat upon login for eligible field staff
    triggerHeartbeat();

    // 2. Schedule recurring heartbeat every 20 seconds
    const intervalTimer = setInterval(triggerHeartbeat, HEARTBEAT_INTERVAL_MS);

    // 3. Handle browser close/tab navigation using beforeunload & pagehide
    const handleUnload = () => {
      liveLocationService.stopDeviceSharing(currentUserRef.current, 'unload');
      liveLocationService.sendOffline(userId, email, employeeCode);
    };

    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    return () => {
      clearInterval(intervalTimer);
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      // Do NOT reset trackingEnabled or stop GPS sharing on minor profile updates/navigation;
      // disable/offline is handled explicitly by logout, disqualification, or unload.
    };
  }, [isAuthenticated, currentUser?.id, currentUser?.role, currentUser?.isFieldWorker]);
}
