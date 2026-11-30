import React from 'react';

const STYLE_MAP: Record<string, string> = {
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  READY: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  HEALTHY: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PAID: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  APPLIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  SUCCESS: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  TRIAL: 'bg-sky-50 text-sky-700 border-sky-200',
  ISSUED: 'bg-sky-50 text-sky-700 border-sky-200',
  PROVISIONING: 'bg-amber-50 text-amber-800 border-amber-200',
  IN_PROGRESS: 'bg-amber-50 text-amber-800 border-amber-200',
  GRACE_PERIOD: 'bg-amber-50 text-amber-800 border-amber-200',
  AWAITING_APPROVAL: 'bg-amber-50 text-amber-800 border-amber-200',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  SUSPENDED: 'bg-rose-50 text-rose-700 border-rose-200',
  FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
  ERROR: 'bg-rose-50 text-rose-700 border-rose-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  EXPIRED: 'bg-rose-50 text-rose-700 border-rose-200',
  LOCKED: 'bg-rose-50 text-rose-700 border-rose-200',
  DEACTIVATED: 'bg-slate-100 text-slate-600 border-slate-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
  DISABLED: 'bg-slate-100 text-slate-600 border-slate-200',
  DELETED: 'bg-slate-100 text-slate-500 border-slate-200',
  UNKNOWN: 'bg-slate-100 text-slate-600 border-slate-200'
};

export const StatusTag: React.FC<{ status?: string | null }> = ({ status }) => {
  const key = String(status || 'UNKNOWN').toUpperCase();
  const cls = STYLE_MAP[key] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase border rounded ${cls}`}>
      {key.replace(/_/g, ' ')}
    </span>
  );
};
