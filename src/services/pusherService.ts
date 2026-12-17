import Pusher, { Channel } from 'pusher-js';
import {
  LocationUpdatePayload,
  PresenceUpdatePayload,
  RealtimeTransportState
} from '../types/tracking';
import { apiClient } from './apiClient';

const DEFAULT_CHANNEL_NAME = 'my-channel';
const DEFAULT_LOCATION_EVENT = 'location.updated';
const DEFAULT_PRESENCE_EVENT = 'presence.updated';
const DEFAULT_SNAPSHOT_EVENT = 'workforce.snapshot';
const LOCAL_BROADCAST_CHANNEL = 'solarpulse_pusher_location_broadcast';

export interface BroadcastResult {
  ok: boolean;
  status?: number;
  error?: string;
  payload?: any;
}

function cleanConfigVal(val?: string | null): string {
  if (!val) return '';
  let str = String(val).trim();
  if ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim();
  }
  if (str.startsWith('${') && str.endsWith('}')) {
    str = str.slice(2, -1).trim();
  }
  if (str === 'undefined' || str === 'null') return '';
  return str;
}

class PusherService {
  private pusher: Pusher | null = null;
  private channel: Channel | null = null;
  private connectionState: RealtimeTransportState = 'pusher-connecting';
  private connectionListeners: Set<(state: RealtimeTransportState) => void> = new Set();
  private locationListeners: Set<(payload: LocationUpdatePayload) => void> = new Set();
  private presenceListeners: Set<(payload: PresenceUpdatePayload) => void> = new Set();
  private snapshotListeners: Set<(records: any[]) => void> = new Set();
  private localBroadcast: BroadcastChannel | null = null;
  private sseAbortController: AbortController | null = null;
  private sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private sseActive = false;
  private sseRetryCount = 0;
  private isInitialized = false;
  private initPromise: Promise<void> | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      // Local broadcast fallback for immediate multi-tab sync on same machine
      try {
        if ('BroadcastChannel' in window) {
          this.localBroadcast = new BroadcastChannel(LOCAL_BROADCAST_CHANNEL);
          this.localBroadcast.onmessage = (event) => {
            if (event.data?.type === 'location.updated' && event.data.payload) {
              this.dispatchLocationUpdate(event.data.payload, false);
            } else if (event.data?.type === 'presence.updated' && event.data.payload) {
              this.dispatchPresenceUpdate(event.data.payload, false);
            }
          };
        }
      } catch (e) {
        console.warn('[Pusher] Local broadcast fallback not initialized:', e);
      }
    }
  }

  public async init(): Promise<void> {
    if (this.isInitialized) {
      // If Pusher is not connected and SSE dropped cleanly, ensure SSE fallback is running
      if (
        (!this.pusher || this.connectionState !== 'pusher-connected') &&
        !this.sseAbortController &&
        !this.sseReconnectTimer
      ) {
        this.initSseFallback();
      }
      return;
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      this.isInitialized = true;

      // 1. Read Vite environment variables (build-time candidate)
      const viteEnv: Record<string, string | undefined> =
        (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env) ||
        {};
      let appKey = cleanConfigVal(viteEnv.VITE_PUSHER_APP_KEY || viteEnv.VITE_PUSHER_KEY);
      let cluster = cleanConfigVal(viteEnv.VITE_PUSHER_APP_CLUSTER || viteEnv.VITE_PUSHER_CLUSTER) || 'ap2';

      // 2. Fetch live runtime config from backend /api/pusher/config
      try {
        const res = await fetch(`${apiClient.getBaseUrl()}/pusher/config`, {
          headers: apiClient.getAuthHeaders(),
          credentials: 'include'
        });
        if (res.ok) {
          const config = await res.json();
          const serverKey = cleanConfigVal(config.key);
          const serverCluster = cleanConfigVal(config.cluster);
          if (config.configured && serverKey) {
            appKey = serverKey;
            cluster = serverCluster || cluster;
          }
        }
      } catch (fetchErr) {
        console.warn('[Pusher] Could not query /api/pusher/config, using local env fallback:', fetchErr);
      }

      if (!appKey) {
        this.updateConnectionState('sse-fallback');
        this.initSseFallback();
        return;
      }

      try {
        this.updateConnectionState('pusher-connecting');

        this.pusher = new Pusher(appKey, {
          cluster,
          forceTLS: true
        });

        this.pusher.connection.bind('state_change', (states: { previous: string; current: string }) => {
          if (states.current === 'connected') {
            this.updateConnectionState('pusher-connected');
            this.stopSseFallback();
          } else if (states.current === 'connecting') {
            this.updateConnectionState('pusher-connecting');
          } else if (states.current === 'unavailable' || states.current === 'failed') {
            this.updateConnectionState('sse-fallback');
            this.initSseFallback();
          } else if (states.current === 'disconnected') {
            if (this.sseActive) {
              this.updateConnectionState('sse-fallback');
            } else {
              this.updateConnectionState('disconnected');
            }
          }
        });

        this.pusher.connection.bind('error', (err: any) => {
          console.warn('[Pusher] WebSocket connection error:', err?.error?.data?.message || err?.message || err);
          this.initSseFallback();
        });

        this.channel = this.pusher.subscribe(DEFAULT_CHANNEL_NAME);

        this.channel.bind('pusher:subscription_error', (status: any) => {
          console.error(`[Pusher] Subscription failed: ${DEFAULT_CHANNEL_NAME}`, status);
          this.initSseFallback();
        });

        this.channel.bind(DEFAULT_LOCATION_EVENT, (data: LocationUpdatePayload) => {
          if (data && data.userId && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
            this.dispatchLocationUpdate(data, false);
          }
        });

        this.channel.bind(DEFAULT_PRESENCE_EVENT, (data: PresenceUpdatePayload) => {
          if (data && data.userId) {
            this.dispatchPresenceUpdate(data, false);
          }
        });
      } catch (err) {
        console.warn('[Pusher] Error initializing Pusher client:', err);
        this.updateConnectionState('sse-fallback');
        this.initSseFallback();
      }
    })();

    return this.initPromise;
  }

  private stopSseFallback() {
    if (this.sseReconnectTimer) {
      clearTimeout(this.sseReconnectTimer);
      this.sseReconnectTimer = null;
    }
    if (this.sseAbortController) {
      this.sseAbortController.abort();
      this.sseAbortController = null;
    }
    this.sseActive = false;
    this.sseRetryCount = 0;
  }

  // Authenticated fetch-based Server-Sent Events stream with automatic reconnect
  private initSseFallback() {
    if (typeof window === 'undefined' || this.sseAbortController || !this.isInitialized) return;
    if (this.pusher && this.connectionState === 'pusher-connected') return;

    const controller = new AbortController();
    this.sseAbortController = controller;

    const connectStream = async () => {
      const sseUrl = `${apiClient.getBaseUrl()}/workforce/stream`;
      try {
        const res = await fetch(sseUrl, {
          method: 'GET',
          headers: apiClient.getAuthHeaders({
            Accept: 'text/event-stream'
          }),
          credentials: 'include',
          signal: controller.signal
        });

        if (controller.signal.aborted) return;

        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }

        this.sseActive = true;
        this.sseRetryCount = 0;
        if (!this.pusher || this.connectionState !== 'pusher-connected') {
          this.updateConnectionState('sse-fallback');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // Process complete SSE frames separated by double newline (\n\n or \r\n\r\n)
          const normalized = buffer.replace(/\r\n/g, '\n');
          const frames = normalized.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            if (!frame.trim() || frame.trimStart().startsWith(':')) continue;
            let eventName = 'message';
            const dataLines: string[] = [];

            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }

            if (dataLines.length === 0) continue;
            const rawData = dataLines.join('\n');
            try {
              const parsed = JSON.parse(rawData);
              if (eventName === DEFAULT_SNAPSHOT_EVENT && Array.isArray(parsed)) {
                this.dispatchSnapshot(parsed);
              } else if (
                eventName === DEFAULT_LOCATION_EVENT &&
                parsed &&
                parsed.userId &&
                typeof parsed.latitude === 'number' &&
                typeof parsed.longitude === 'number'
              ) {
                this.dispatchLocationUpdate(parsed as LocationUpdatePayload, false);
              } else if (eventName === DEFAULT_PRESENCE_EVENT && parsed && parsed.userId) {
                this.dispatchPresenceUpdate(parsed as PresenceUpdatePayload, false);
              }
            } catch {
              // Ignore malformed JSON event frames
            }
          }
        }
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError') {
          return;
        }
        this.sseActive = false;
        this.sseRetryCount += 1;
        if (this.connectionState !== 'pusher-connected' && this.sseRetryCount > 2) {
          this.updateConnectionState('disconnected');
        }
      } finally {
        if (this.sseAbortController === controller) {
          this.sseAbortController = null;
        }
        // Reconnect smoothly if still initialized and Pusher isn't actively connected
        if (!controller.signal.aborted && this.isInitialized && this.connectionState !== 'pusher-connected') {
          const delayMs = this.sseRetryCount === 0 ? 1000 : Math.min(10000, 3000 * this.sseRetryCount);
          if (this.sseReconnectTimer) clearTimeout(this.sseReconnectTimer);
          this.sseReconnectTimer = setTimeout(() => {
            this.sseReconnectTimer = null;
            this.initSseFallback();
          }, delayMs);
        }
      }
    };

    connectStream();
  }

  private updateConnectionState(newState: RealtimeTransportState) {
    this.connectionState = newState;
    this.connectionListeners.forEach((listener) => {
      try {
        listener(newState);
      } catch (e) {
        console.error('[Pusher] Error in connection listener:', e);
      }
    });
  }

  private dispatchSnapshot(records: any[]) {
    this.snapshotListeners.forEach((listener) => {
      try {
        listener(records);
      } catch (e) {
        console.error('[Pusher] Error in snapshot listener:', e);
      }
    });
  }

  private dispatchLocationUpdate(payload: LocationUpdatePayload, broadcastLocal: boolean) {
    if (broadcastLocal && this.localBroadcast) {
      try {
        this.localBroadcast.postMessage({ type: 'location.updated', payload });
      } catch {
        // Broadcast error ignored
      }
    }

    this.locationListeners.forEach((listener) => {
      try {
        listener(payload);
      } catch (e) {
        console.error('[Pusher] Error in location listener:', e);
      }
    });
  }

  private dispatchPresenceUpdate(payload: PresenceUpdatePayload, broadcastLocal: boolean) {
    if (broadcastLocal && this.localBroadcast) {
      try {
        this.localBroadcast.postMessage({ type: 'presence.updated', payload });
      } catch {
        // Broadcast error ignored
      }
    }

    this.presenceListeners.forEach((listener) => {
      try {
        listener(payload);
      } catch (e) {
        console.error('[Pusher] Error in presence listener:', e);
      }
    });
  }

  /**
   * Broadcast location update to authoritative backend API and return full HTTP status/error diagnostics.
   * Only dispatches locally + BroadcastChannel when the backend accepts and persists the update.
   */
  async broadcastLocationDetailed(payload: LocationUpdatePayload): Promise<BroadcastResult> {
    try {
      const url = `${apiClient.getBaseUrl()}/update-location`;
      const res = await fetch(url, {
        method: 'POST',
        headers: apiClient.getAuthHeaders({
          'Content-Type': 'application/json',
          'x-user-id': payload.userId
        }),
        credentials: 'include',
        body: JSON.stringify(payload)
      });

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok || (data && data.success === false)) {
        const errMsg = data?.error || data?.message || `HTTP ${res.status} rejected location update`;
        return { ok: false, status: res.status, error: errMsg };
      }

      const canonicalPayload: LocationUpdatePayload =
        data?.payload && typeof data.payload.latitude === 'number' ? data.payload : payload;

      this.dispatchLocationUpdate(canonicalPayload, true);
      return { ok: true, status: res.status, payload: canonicalPayload };
    } catch (e: any) {
      const errMsg = e?.message || 'Network failure while transmitting GPS update';
      console.warn('[Pusher] Location transmission to backend failed:', errMsg);
      return { ok: false, status: 0, error: errMsg };
    }
  }

  async broadcastLocation(payload: LocationUpdatePayload): Promise<boolean> {
    const res = await this.broadcastLocationDetailed(payload);
    return res.ok;
  }

  async sendHeartbeatDetailed(data: {
    userId: string;
    employeeCode?: string;
    name?: string;
    email?: string;
    role?: string;
    isSharingLocation: boolean;
  }): Promise<BroadcastResult & { tracked?: boolean }> {
    try {
      const url = `${apiClient.getBaseUrl()}/presence/heartbeat`;
      const res = await fetch(url, {
        method: 'POST',
        headers: apiClient.getAuthHeaders({
          'Content-Type': 'application/json',
          'x-user-id': data.userId,
          'x-user-role': data.role || ''
        }),
        credentials: 'include',
        body: JSON.stringify(data)
      });
      let json: any = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: json?.error || json?.message || `Heartbeat failed (HTTP ${res.status})`
        };
      }
      return { ok: true, status: res.status, tracked: json?.tracked !== false, payload: json };
    } catch (e: any) {
      return { ok: false, status: 0, error: e?.message || 'Network error during heartbeat' };
    }
  }

  /**
   * Transmit Presence Heartbeat to backend
   */
  async sendHeartbeat(data: {
    userId: string;
    employeeCode?: string;
    name?: string;
    email?: string;
    role?: string;
    isSharingLocation: boolean;
  }): Promise<boolean> {
    const res = await this.sendHeartbeatDetailed(data);
    return res.ok;
  }

  /**
   * Transmit Offline Presence status to backend (preserves Authorization header via keepalive fetch)
   */
  async sendOffline(userId: string, email?: string, employeeCode?: string): Promise<boolean> {
    try {
      const payload = { userId, email, employeeCode };
      const body = JSON.stringify(payload);
      const url = `${apiClient.getBaseUrl()}/presence/offline`;
      const token = apiClient.getToken();

      // Use fetch with keepalive so Bearer token & cookies are preserved even on unload/logout
      if (token || typeof fetch === 'function') {
        const res = await fetch(url, {
          method: 'POST',
          headers: apiClient.getAuthHeaders({
            'Content-Type': 'application/json',
            'x-user-id': userId
          }),
          credentials: 'include',
          body,
          keepalive: true
        });
        return res.ok;
      }

      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        const blob = new Blob([body], { type: 'application/json' });
        return navigator.sendBeacon(url, blob);
      }

      return false;
    } catch (e) {
      console.warn('[Presence] Offline update failed:', e);
      return false;
    }
  }

  onSnapshot(callback: (records: any[]) => void): () => void {
    this.snapshotListeners.add(callback);
    return () => {
      this.snapshotListeners.delete(callback);
    };
  }

  onLocationUpdate(callback: (payload: LocationUpdatePayload) => void): () => void {
    this.locationListeners.add(callback);
    return () => {
      this.locationListeners.delete(callback);
    };
  }

  onPresenceUpdate(callback: (payload: PresenceUpdatePayload) => void): () => void {
    this.presenceListeners.add(callback);
    return () => {
      this.presenceListeners.delete(callback);
    };
  }

  onConnectionChange(callback: (state: RealtimeTransportState) => void): () => void {
    this.connectionListeners.add(callback);
    callback(this.connectionState);
    return () => {
      this.connectionListeners.delete(callback);
    };
  }

  getConnectionState(): RealtimeTransportState {
    return this.connectionState;
  }

  cleanup(): void {
    this.isInitialized = false;
    this.initPromise = null;
    this.stopSseFallback();
    if (this.channel) {
      this.channel.unbind_all();
      this.pusher?.unsubscribe(DEFAULT_CHANNEL_NAME);
      this.channel = null;
    }
    if (this.pusher) {
      this.pusher.disconnect();
      this.pusher = null;
    }
    this.updateConnectionState('disconnected');
  }
}

export const pusherService = new PusherService();
