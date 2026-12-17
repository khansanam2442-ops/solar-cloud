import React, { useMemo, useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { useModuleData } from '../../hooks/useModuleData';
import { liveLocationService, formatRelativeTime } from '../../services/liveLocationService';
import { pusherService } from '../../services/pusherService';
import { LiveEmployeeLocation, PusherConnectionState } from '../../types/tracking';
import { LiveFieldMap } from '../tracking/LiveFieldMap';
import { FieldEmployeeDetailsModal } from '../tracking/FieldEmployeeDetailsModal';
import { getProjectReceivedInflow } from '../finance/accountingUtils';
import {
  SunMedium,
  Zap,
  TrendingUp,
  CreditCard,
  Layers,
  Wrench,
  AlertTriangle,
  ArrowUpRight,
  Clock,
  Plus,
  FileSpreadsheet,
  CheckCircle2,
  Calendar,
  Sparkles,
  Navigation,
  Users,
  Shield,
  Briefcase,
  FileText,
  DollarSign,
  Activity,
  ChevronRight,
  RefreshCw
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend
} from 'recharts';

const LiveRelativeTime: React.FC<{ timestamp?: string | number | null }> = React.memo(({ timestamp }) => {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!timestamp) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), 10000);
    return () => window.clearInterval(timer);
  }, [timestamp]);

  if (!timestamp) {
    return <>No timestamp</>;
  }

  return (
    <>
      {`${formatRelativeTime(String(timestamp))} (${new Date(timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })})`}
    </>
  );
});

export const AdminDashboard: React.FC = () => {
  const { openCustomerControlCenter, setActiveView, setStageFilterKey, openImportExportModal, refreshTrigger } = useApp();
  const { currentUser } = useAuth();
  const { revision } = useModuleData(['projects', 'leads', 'payments', 'service_tickets', 'employees']);

  const projects = useMemo(() => storageService.getProjects(), [refreshTrigger, revision]);
  const leads = useMemo(() => storageService.getLeads(), [refreshTrigger, revision]);
  const payments = useMemo(() => storageService.getPayments(), [refreshTrigger, revision]);
  const serviceTickets = useMemo(() => storageService.getServiceTickets(), [refreshTrigger, revision]);
  const activities = useMemo(() => storageService.getRecentActivities(8), [refreshTrigger, revision]);
  const employees = useMemo(() => storageService.getEmployees(), [refreshTrigger, revision]);

  // Compute metrics
  const totalCapacityKw = projects.reduce((sum, p) => sum + Number(p.capacityKw || 0), 0);
  const totalProjectValue = projects.reduce((sum, p) => sum + Number(p.totalValue || 0), 0);
  const projectIds = new Set(projects.map(p => p.id));
  const linkedCollected = projects.reduce((sum, p) => sum + getProjectReceivedInflow(p, payments), 0);
  const unlinkedCollected = payments
    .filter(p => p.status === 'PAID' && (!p.projectId || !projectIds.has(p.projectId)))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const totalCollected = Math.round((linkedCollected + unlinkedCollected) * 100) / 100;
  const totalPendingCollection = payments
    .filter(p => p.status !== 'PAID')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const activeLeadsCount = leads.filter(l => !['WON', 'LOST'].includes(l.status)).length;
  const openTicketsCount = serviceTickets.filter(s => s.status !== 'RESOLVED').length;

  // Live Field Workforce tracking statistics (live subscription)
  const [liveLocations, setLiveLocations] = useState<LiveEmployeeLocation[]>(() =>
    liveLocationService.getLocations()
  );
  const [workforceError, setWorkforceError] = useState<string | null>(() =>
    liveLocationService.getFetchError()
  );
  const [pusherState, setPusherState] = useState<PusherConnectionState>(() =>
    pusherService.getConnectionState()
  );
  const [selectedWorker, setSelectedWorker] = useState<LiveEmployeeLocation | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [followSelectedWorker, setFollowSelectedWorker] = useState(false);

  useEffect(() => {
    liveLocationService.setTrackingEnabled(true);
    liveLocationService.fetchServerLocations();
    const unsub = liveLocationService.subscribe((locs) => {
      setLiveLocations(locs);
      setSelectedWorker((prev) => {
        if (!prev) return null;
        return locs.find((l) => l.userId === prev.userId) || null;
      });
    });
    const unsubErr = liveLocationService.subscribeError((err) => {
      setWorkforceError(err);
    });
    const unsubPusher = pusherService.onConnectionChange((state) => {
      setPusherState(state);
    });
    return () => {
      unsub();
      unsubErr();
      unsubPusher();
    };
  }, [refreshTrigger]);

  const connectionBadge = useMemo(() => {
    if (pusherState === 'pusher-connected' || pusherState === 'connected') {
      return {
        label: 'Pusher Live',
        badgeClass: 'bg-emerald-100 text-emerald-800',
        dotClass: 'bg-emerald-500 animate-ping'
      };
    }
    if (pusherState === 'pusher-connecting' || pusherState === 'connecting') {
      return {
        label: 'Connecting...',
        badgeClass: 'bg-amber-100 text-amber-800',
        dotClass: 'bg-amber-500 animate-pulse'
      };
    }
    if (pusherState === 'sse-fallback') {
      return {
        label: 'SSE Fallback',
        badgeClass: 'bg-amber-100 text-amber-800',
        dotClass: 'bg-amber-500'
      };
    }
    return {
      label: 'Realtime Offline',
      badgeClass: 'bg-slate-100 text-slate-600',
      dotClass: 'bg-slate-400'
    };
  }, [pusherState]);

  const sortedLiveLocations = useMemo(() => {
    const rank = (emp: LiveEmployeeLocation): number => {
      if (emp.isOnline && emp.isSharingLocation && emp.signalState !== 'stale') {
        return emp.status === 'moving' ? 0 : 1;
      }
      if (emp.isOnline && emp.signalState === 'stale') return 2;
      if (emp.isOnline) return 3;
      return emp.hasLocation ? 4 : 5;
    };
    return [...liveLocations].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      const ta = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
      const tb = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
      return tb - ta;
    });
  }, [liveLocations]);

  const liveStats = useMemo(() => {
    const online = liveLocations.filter((l) => l.isOnline).length;
    const sharing = liveLocations.filter(
      (l) => l.isOnline && l.isSharingLocation && l.signalState !== 'stale'
    ).length;
    const stale = liveLocations.filter((l) => l.isOnline && l.signalState === 'stale').length;
    const offline = liveLocations.filter((l) => !l.isOnline).length;
    const moving = liveLocations.filter((l) => l.isOnline && l.status === 'moving').length;
    const idle = liveLocations.filter((l) => l.isOnline && l.status === 'idle').length;
    return { online, sharing, stale, offline, moving, idle, total: liveLocations.length };
  }, [liveLocations]);

  // Pipeline stage breakdown
  const stageDistribution = useMemo(() => {
    const counts: Record<string, number> = {
      'Survey': 0,
      'Procurement': 0,
      'Civil/Struct': 0,
      'Installation': 0,
      'Electrical': 0,
      'Net Metering': 0,
      'Commissioned': 0
    };

    projects.forEach(p => {
      const stage = p.currentStageKey;
      if (stage === 'site_survey') counts['Survey']++;
      else if (stage === 'customer_confirmation') counts['Procurement']++;
      else if (stage === 'civil_work' || stage === 'structure_fabrication') counts['Civil/Struct']++;
      else if (stage === 'solar_installation') counts['Installation']++;
      else if (
        stage === 'ac_side_electrical' ||
        stage === 'inverter_installation' ||
        stage === 'acdb_dcdb_fixing' ||
        stage === 'earthing_pits' ||
        stage === 'lightning_arrestor' ||
        stage === 'cdc_earthing'
      ) counts['Electrical']++;
      else if (stage === 'meter_synchronisation' || stage === 'inverter_wifi_pairing') counts['Net Metering']++;
      else if (stage === 'final_verification' || stage === 'final_handover' || stage === 'service_amc') counts['Commissioned']++;
      else counts['Procurement']++;
    });

    return Object.entries(counts).map(([name, count]) => ({ name, count }));
  }, [projects]);

  const COLORS = ['#f59e0b', '#3b82f6', '#10b981', '#8b5cf6', '#ec4899', '#06b6d4', '#6366f1'];

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Welcome Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-amber-950 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-radial from-amber-500/20 to-transparent pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Master Administration Control Center
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-300 font-medium">Solar Urja EPC ERP</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              Welcome back, {currentUser?.name || 'Administrator'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl leading-relaxed">
              Overall system status: <span className="text-emerald-400 font-bold">{projects.length} solar projects active</span>, {liveStats.online} field engineers in real-time dispatch, and ₹{(totalProjectValue / 100000).toFixed(1)}L order book.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => setActiveView('live_tracking')}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black rounded-xl transition-all shadow-lg shadow-amber-500/25 cursor-pointer"
            >
              <Navigation className="w-4 h-4" />
              <span>Live Field Tracking</span>
            </button>
            <button
              onClick={() => setActiveView('users')}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-xl border border-white/15 transition-all cursor-pointer"
            >
              <Users className="w-4 h-4" />
              <span>Manage Users</span>
            </button>
          </div>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Capacity */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Installed Pipeline</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <SunMedium className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 tracking-tight">
              {totalCapacityKw.toFixed(1)} <span className="text-xs font-bold text-slate-500">kWp</span>
            </div>
            <div className="text-xs text-slate-500 mt-1 flex items-center gap-1 font-medium">
              <span className="text-emerald-600 font-bold flex items-center">
                <ArrowUpRight className="w-3.5 h-3.5" /> {projects.length}
              </span>
              <span>total solar installations</span>
            </div>
          </div>
        </div>

        {/* Total Revenue */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Revenue Collected</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CreditCard className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-emerald-700 tracking-tight">
              ₹{(totalCollected / 100000).toFixed(2)} <span className="text-xs font-bold text-emerald-600">Lakh</span>
            </div>
            <div className="text-xs text-slate-500 mt-1 flex items-center gap-1 font-medium">
              <span className="text-amber-600 font-bold">
                ₹{(totalPendingCollection / 100000).toFixed(2)}L
              </span>
              <span>pending collections</span>
            </div>
          </div>
        </div>

        {/* Active CRM Leads */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Active CRM Leads</span>
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <TrendingUp className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 tracking-tight">
              {activeLeadsCount} <span className="text-xs font-bold text-slate-500">leads</span>
            </div>
            <div className="text-xs text-slate-500 mt-1 flex items-center gap-1 font-medium">
              <span className="text-blue-600 font-bold">{leads.filter(l => l.status === 'WON').length} converted</span>
              <span>• {leads.length} total</span>
            </div>
          </div>
        </div>

        {/* Live Field Personnel Online */}
        <div
          onClick={() => setActiveView('live_tracking')}
          className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs cursor-pointer hover:border-amber-400 transition-all group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Field Personnel</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center group-hover:scale-110 transition-transform">
              <Navigation className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-amber-600 tracking-tight flex items-center gap-2">
              <span>{liveStats.online}</span>
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                Live Online
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-1 flex items-center justify-between font-medium">
              <span>{liveStats.moving} moving • {liveStats.idle} on-site</span>
              <span className="text-amber-600 font-bold flex items-center text-[11px]">
                Map <ChevronRight className="w-3 h-3" />
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Live Field Workforce Tracking Banner / Widget */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-amber-500 to-amber-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <Navigation className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-black text-slate-900">
                  Realtime Field Workforce Tracking
                </h3>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${connectionBadge.badgeClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${connectionBadge.dotClass}`} />
                  {connectionBadge.label}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {liveStats.sharing} Live Sharing
                </span>
                {liveStats.stale > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    {liveStats.stale} Stale
                  </span>
                )}
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  {liveStats.offline} Offline
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Verified MySQL field personnel telemetry ({liveStats.total} active field workers) with live coordinates and timestamps.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => liveLocationService.fetchServerLocations()}
              title="Sync Latest MySQL Locations"
              className="p-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setActiveView('live_tracking')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all shadow-xs cursor-pointer"
            >
              <span>Open Tracking Center</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Active Field Workers List + Interactive Map */}
        {workforceError ? (
          <div className="mt-4 p-4 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-rose-900">Unable to load workforce tracking from MySQL</p>
                <p className="text-[11px] text-rose-700 mt-0.5">{workforceError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => liveLocationService.fetchServerLocations()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-lg text-xs font-bold transition-colors cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : sortedLiveLocations.length === 0 ? (
          <div className="mt-4 p-6 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center">
            <Users className="w-7 h-7 text-slate-300 mx-auto mb-2" />
            <p className="text-xs font-bold text-slate-700">No verified field workforce records found in MySQL</p>
            <p className="text-[11px] text-slate-500 mt-1 max-w-md mx-auto">
              Only active staff marked as Field Workers in Employee &amp; User Management appear here. Office-only Admins and disabled accounts are excluded.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 mt-4">
            {/* Scrollable Field Staff Cards */}
            <div className="xl:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[360px] overflow-y-auto pr-1 content-start">
              {sortedLiveLocations.map((worker) => {
                const hasCoords =
                  worker.hasLocation &&
                  typeof worker.latitude === 'number' &&
                  typeof worker.longitude === 'number';
                const isStale = worker.isOnline && worker.signalState === 'stale';
                const isSharing = worker.isOnline && worker.isSharingLocation && !isStale;
                const isSelected = selectedWorker?.userId === worker.userId;

                let statusLabel = 'Offline';
                let badgeClass = 'bg-slate-200 text-slate-700';
                if (isStale) {
                  statusLabel = 'Stale Signal';
                  badgeClass = 'bg-amber-100 text-amber-800';
                } else if (isSharing) {
                  statusLabel = worker.status === 'moving' ? `Moving (${Math.round(worker.speed || 0)} km/h)` : 'Live Sharing';
                  badgeClass = 'bg-emerald-100 text-emerald-800';
                } else if (worker.isOnline) {
                  statusLabel = 'Online • Standby';
                  badgeClass = 'bg-sky-100 text-sky-800';
                }

                const lastTime = worker.lastSeenAt || worker.updatedAt;

                return (
                  <div
                    key={worker.userId}
                    onClick={() => setSelectedWorker(worker)}
                    className={`p-3 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-amber-50/70 border-amber-400 ring-2 ring-amber-400/30'
                        : 'bg-slate-50 hover:bg-amber-50/40 border-slate-200/80 hover:border-amber-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{worker.name}</div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          {worker.employeeCode || worker.userId} • {worker.role}
                        </div>
                      </div>
                      <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md shrink-0 ${badgeClass}`}>
                        {statusLabel}
                      </span>
                    </div>

                    <div className="mt-2 px-2 py-1 rounded-lg bg-white border border-slate-200/70 text-[10px] font-mono text-slate-700 flex items-center justify-between gap-1">
                      <span className="truncate">
                        {hasCoords
                          ? `${worker.latitude!.toFixed(5)}°, ${worker.longitude!.toFixed(5)}°`
                          : 'Awaiting GPS fix'}
                      </span>
                      {hasCoords && worker.accuracy !== undefined && (
                        <span className="text-slate-400 shrink-0">±{Math.round(worker.accuracy)}m</span>
                      )}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[10px] text-slate-500">
                      <span className="flex items-center gap-1 truncate">
                        <Clock className="w-3 h-3 shrink-0" />
                        <LiveRelativeTime timestamp={lastTime} />
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedWorker(worker);
                          setIsDetailsModalOpen(true);
                        }}
                        className="font-bold text-amber-700 hover:text-amber-800 shrink-0 cursor-pointer"
                      >
                        Details →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Embedded Live Map Preview */}
            <div className="xl:col-span-6 h-[360px] flex flex-col">
              <LiveFieldMap
                locations={sortedLiveLocations}
                selectedEmployee={selectedWorker}
                onSelectEmployee={(emp) => setSelectedWorker(emp)}
                followSelected={followSelectedWorker}
                onToggleFollow={() => setFollowSelectedWorker((prev) => !prev)}
                minHeightClass="min-h-[340px]"
              />
            </div>
          </div>
        )}
      </div>

      <FieldEmployeeDetailsModal
        employee={selectedWorker}
        isOpen={isDetailsModalOpen}
        onClose={() => setIsDetailsModalOpen(false)}
        onCenterOnMap={(emp) => {
          setSelectedWorker(emp);
          setFollowSelectedWorker(true);
        }}
        followSelected={followSelectedWorker}
        onToggleFollow={() => setFollowSelectedWorker((prev) => !prev)}
      />

      {/* Quick Access to All ERP Modules */}
      <div>
        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
          Quick Access to System Modules
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <button
            onClick={() => setActiveView('crm_leads')}
            className="p-4 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-2xl text-left transition-all shadow-2xs hover:shadow-xs group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-900">CRM & Leads</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Pipeline & Quotes</div>
          </button>

          <button
            onClick={() => setActiveView('projects_all')}
            className="p-4 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-2xl text-left transition-all shadow-2xs hover:shadow-xs group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
              <Layers className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-900">Solar Projects</div>
            <div className="text-[10px] text-slate-400 mt-0.5">14-Stage Execution</div>
          </button>

          <button
            onClick={() => setActiveView('sales_purchase')}
            className="p-4 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-2xl text-left transition-all shadow-2xs hover:shadow-xs group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-cyan-50 text-cyan-600 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
              <Briefcase className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-900">Inventory & BOM</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Vendors & Stock</div>
          </button>

          <button
            onClick={() => setActiveView('finance')}
            className="p-4 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-2xl text-left transition-all shadow-2xs hover:shadow-xs group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
              <DollarSign className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-900">Finance & Tally</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Invoices & Receipts</div>
          </button>

          <button
            onClick={() => setActiveView('hrms')}
            className="p-4 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-2xl text-left transition-all shadow-2xs hover:shadow-xs group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-pink-50 text-pink-600 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
              <Users className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-900">HRMS & Attendance</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Payroll & Staff</div>
          </button>

          <button
            onClick={() => setActiveView('users')}
            className="p-4 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-2xl text-left transition-all shadow-2xs hover:shadow-xs group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-2.5 group-hover:scale-110 transition-transform">
              <Shield className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-900">User Management</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Roles & Accounts</div>
          </button>
        </div>
      </div>

      {/* Charts and Stage Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Stage Distribution Chart */}
        <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">EPC Stage Distribution</h3>
              <p className="text-xs text-slate-500">Current progress of solar project pipeline</p>
            </div>
            <button
              onClick={() => setActiveView('projects_all')}
              className="text-xs font-bold text-amber-600 hover:text-amber-700"
            >
              View Projects →
            </button>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stageDistribution}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#1e293b',
                    border: 'none',
                    borderRadius: '12px',
                    color: '#fff',
                    fontSize: '12px'
                  }}
                />
                <Bar dataKey="count" fill="#f59e0b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recent System Activity */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900">System Activity Feed</h3>
            <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
              Live
            </span>
          </div>
          <div className="space-y-3.5">
            {activities.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                <Activity className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="font-medium text-slate-500">No activity recorded</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Events and actions will appear here in real time.</p>
              </div>
            ) : (
              activities.slice(0, 5).map(act => (
                <div key={act.id} className="flex items-start gap-3">
                  <div className="w-2 h-2 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-800 leading-snug truncate">
                      {act.action}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {act.details || 'System event'}
                    </p>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {new Date(act.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
