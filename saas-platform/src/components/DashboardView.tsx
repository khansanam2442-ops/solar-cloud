import React, { useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  IndianRupee,
  RefreshCw,
  AlertCircle,
  TrendingUp
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import { saasApi } from '../services/saasApi';
import { StatusTag } from './StatusTag';

const formatInr = (val: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val || 0);

export const DashboardView: React.FC<{ onNavigate?: (tab: any) => void }> = ({ onNavigate }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await saasApi.getDashboardSummary();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load dashboard metrics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading && !data) {
    return <div className="p-8 text-sm text-slate-500">Loading SaaS platform telemetry from MySQL...</div>;
  }

  if (error) {
    return (
      <div className="p-5 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700 flex items-center justify-between">
        <span>{error}</span>
        <button onClick={load} className="px-3 py-1.5 bg-white border border-rose-300 rounded text-xs font-semibold">
          Retry
        </button>
      </div>
    );
  }

  const m = data?.metrics || {};
  const trend = (data?.monthlyTrend || []).map((t: any) => ({
    month: t.month,
    revenue: Number(t.revenue || 0),
    paymentsCount: Number(t.paymentsCount || 0)
  }));

  const kpis = [
    {
      label: 'Total Organizations',
      value: String(m.totalOrgs || 0),
      sub: `${m.activeOrgs || 0} Active · ${m.trialOrgs || 0} Trial · ${m.suspendedOrgs || 0} Suspended`,
      icon: Building2,
      accent: 'text-slate-900'
    },
    {
      label: 'Active Subscriptions',
      value: String(m.activeSubscriptions || 0),
      sub: `${m.trialSubscriptions || 0} In Trial · ${m.expiredOrSuspendedSubs || 0} Expired / Suspended`,
      icon: CheckCircle2,
      accent: 'text-emerald-700'
    },
    {
      label: 'Monthly Recurring (MRR)',
      value: formatInr(m.mrr || 0),
      sub: `ARR Run Rate: ${formatInr(m.arr || 0)}`,
      icon: TrendingUp,
      accent: 'text-slate-900'
    },
    {
      label: 'Collected This Month',
      value: formatInr(m.collectedThisMonth || 0),
      sub: `Pending Approvals: ${m.pendingApprovalCount || 0} (${formatInr(m.pendingApprovalAmount || 0)})`,
      icon: IndianRupee,
      accent: 'text-amber-700'
    }
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Platform Overview</h2>
          <p className="text-xs text-slate-500 mt-0.5">Live organization metrics, recurring billing health, and tenant activity.</p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Telemetry</span>
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map(k => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">{k.label}</span>
                <Icon className="w-4 h-4 text-slate-400" />
              </div>
              <div className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${k.accent}`}>{k.value}</div>
              <div className="mt-1.5 text-[11px] text-slate-500 tabular-nums">{k.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Chart & Renewals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Collected SaaS Revenue (6 Months)</h3>
              <p className="text-xs text-slate-500">Razorpay captures and approved manual GST collections</p>
            </div>
            <span className="text-xs font-mono text-slate-600 tabular-nums">
              Total Collected: {formatInr(m.totalCollected || 0)}
            </span>
          </div>
          <div className="h-64 w-full">
            {trend.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded">
                No paid transactions recorded in the last 6 months yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0f172a" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#0f172a" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip formatter={(val: any) => formatInr(Number(val))} />
                  <Area type="monotone" dataKey="revenue" stroke="#0f172a" strokeWidth={2} fill="url(#revFill)" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-amber-600" />
              <span>Upcoming Renewals (30d)</span>
            </h3>
            {onNavigate && (
              <button onClick={() => onNavigate('billing')} className="text-xs font-medium text-slate-600 hover:text-slate-900">
                View all
              </button>
            )}
          </div>
          <div className="flex-1 space-y-2.5 overflow-y-auto max-h-64">
            {(data?.upcomingRenewals || []).length === 0 ? (
              <div className="text-xs text-slate-400 py-8 text-center">No subscriptions expiring in the next 30 days.</div>
            ) : (
              data.upcomingRenewals.map((r: any) => (
                <div key={r.id} className="p-3 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">{r.org_name}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.package_name} · Due {String(r.ends_at).slice(0, 10)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold text-slate-900 tabular-nums">{formatInr(Number(r.total_amount))}</div>
                    <StatusTag status={r.status} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Platform Activities */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-slate-900">Recent Control Plane Activity</h3>
          {onNavigate && (
            <button onClick={() => onNavigate('security')} className="text-xs font-medium text-slate-600 hover:text-slate-900">
              Audit Trail
            </button>
          )}
        </div>
        {(data?.recentActivities || []).length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <AlertCircle className="w-4 h-4" />
            <span>No platform activity logs recorded yet.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-4">Timestamp</th>
                  <th className="py-2 pr-4">Actor</th>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {data.recentActivities.map((a: any) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                      {String(a.created_at).slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700 font-medium whitespace-nowrap">{a.actor_email}</td>
                    <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-800 whitespace-nowrap">{a.action}</td>
                    <td className="py-2.5 text-slate-600">{a.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
