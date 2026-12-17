import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  Users,
  HardDrive,
  FileText,
  LifeBuoy,
  Send,
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  EffectiveSubscriptionInfo,
  MODULE_LABELS,
  SaasInvoice,
  SaasSupportTicket,
  TenantRecord,
  TenantUsageStats
} from '../saas/SaasTypes';
import { SaasInvoiceModal } from '../saas/SaasInvoiceModal';

const formatInr = (val: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2
  }).format(Number(val || 0));

export const TenantSubscriptionPanel: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [tenant, setTenant] = useState<Partial<TenantRecord> | null>(null);
  const [subscription, setSubscription] = useState<EffectiveSubscriptionInfo | null>(null);
  const [usage, setUsage] = useState<TenantUsageStats>({
    usersCount: 0,
    storageUsedMb: 0,
    customersCount: 0,
    projectsCount: 0,
    invoicesCount: 0
  });
  const [invoices, setInvoices] = useState<SaasInvoice[]>([]);
  const [tickets, setTickets] = useState<SaasSupportTicket[]>([]);
  const [viewingInvoice, setViewingInvoice] = useState<SaasInvoice | null>(null);

  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('BILLING');
  const [priority, setPriority] = useState('MEDIUM');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [subData, ticketList] = await Promise.all([
        apiClient.getTenantSubscription(),
        apiClient.getTenantSupportTickets()
      ]);
      setTenant(subData.tenant);
      setSubscription(subData.subscription);
      setUsage(subData.usage || { usersCount: 0, storageUsedMb: 0, customersCount: 0, projectsCount: 0, invoicesCount: 0 });
      setInvoices(subData.invoices || []);
      setTickets(ticketList || []);
    } catch (err: any) {
      setMessage(err.message || 'Unable to load subscription telemetry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) return;
    setSubmitting(true);
    setMessage(null);
    try {
      await apiClient.createTenantSupportTicket({
        subject: subject.trim(),
        description: description.trim(),
        category,
        priority
      });
      setSubject('');
      setDescription('');
      setMessage('Support ticket submitted to the Solar Urja SaaS Desk.');
      await loadData();
    } catch (err: any) {
      setMessage(err.message || 'Failed to submit support ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !subscription) {
    return (
      <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center text-xs text-slate-500">
        Loading workspace subscription and billing details...
      </div>
    );
  }

  const maxUsers = subscription?.limits?.maxUsers || 1;
  const maxStorageMb = subscription?.limits?.maxStorageMb || 1;
  const userPct = Math.min(100, Math.round((usage.usersCount / Math.max(1, maxUsers)) * 100));
  const storagePct = Math.min(100, Math.round((usage.storageUsedMb / Math.max(1, maxStorageMb)) * 100));

  return (
    <div className="space-y-6">
      {/* Plan & Usage Overview */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-2xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-black text-slate-900">
                  {subscription?.planName || 'Active SaaS Plan'}
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                  {subscription?.effectiveStatus || 'ACTIVE'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Workspace Subdomain: <span className="font-mono font-bold text-slate-700">{tenant?.subdomain || 'default'}</span> •{' '}
                Valid until {subscription?.endDate?.slice(0, 10) || '—'} ({subscription?.daysUntilExpiry ?? 0} day(s) remaining)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Usage</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/70">
            <div className="flex items-center justify-between font-bold text-slate-700">
              <span className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-600" /> Team Users Quota
              </span>
              <span>
                {usage.usersCount} / {maxUsers}
              </span>
            </div>
            <div className="mt-2 h-2 bg-slate-200 rounded-full overflow-hidden">
              <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${userPct}%` }} />
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">{userPct}% of licensed user seats utilized</p>
          </div>

          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/70">
            <div className="flex items-center justify-between font-bold text-slate-700">
              <span className="flex items-center gap-1.5">
                <HardDrive className="w-4 h-4 text-amber-600" /> Document Storage
              </span>
              <span>
                {usage.storageUsedMb.toFixed(1)} / {maxStorageMb} MB
              </span>
            </div>
            <div className="mt-2 h-2 bg-slate-200 rounded-full overflow-hidden">
              <div className="h-full bg-amber-500 rounded-full" style={{ width: `${storagePct}%` }} />
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">{storagePct}% of cloud storage quota used</p>
          </div>

          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/70 flex flex-col justify-between">
            <p className="font-bold text-slate-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Active Workspace Records
            </p>
            <div className="flex items-center justify-between pt-2 text-slate-600">
              <span>Customers: <strong className="text-slate-900">{usage.customersCount}</strong></span>
              <span>Projects: <strong className="text-slate-900">{usage.projectsCount}</strong></span>
              <span>Invoices: <strong className="text-slate-900">{usage.invoicesCount}</strong></span>
            </div>
          </div>
        </div>

        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
            Modules Unlocked on Your Plan
          </p>
          <div className="flex flex-wrap gap-1.5">
            {(subscription?.limits?.enabledModules || []).map((mod) => (
              <span
                key={mod}
                className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold"
              >
                {MODULE_LABELS[mod] || mod}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Invoices */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-2">
          <FileText className="w-4 h-4 text-amber-500" />
          <h3 className="text-sm font-black text-slate-900">SaaS Subscription Invoices</h3>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          {invoices.length === 0 ? (
            <p className="p-6 text-center text-slate-400">No subscription invoices issued yet.</p>
          ) : (
            invoices.map((inv) => (
              <div key={inv.id} className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono font-bold text-slate-900">{inv.invoiceNumber}</p>
                  <p className="text-[11px] text-slate-500">
                    {inv.planName} • Issued {inv.issuedAt.slice(0, 10)} • Due {inv.dueDate.slice(0, 10)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-black text-slate-900">{formatInr(inv.totalAmount, inv.currency)}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      inv.status === 'PAID'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {inv.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => setViewingInvoice(inv)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Print / View</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* SaaS Support Tickets */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleSubmitTicket}
          className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-2xs space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <LifeBuoy className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-black text-slate-900">Contact Solar Urja SaaS Desk</h3>
          </div>
          {message && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}
          <div>
            <label className="block font-bold text-slate-700 mb-1">Subject *</label>
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Upgrade plan seats / Add Live Tracking module"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              >
                <option value="BILLING">Billing / Upgrade</option>
                <option value="TECHNICAL">Technical Support</option>
                <option value="QUOTA">User / Storage Limit</option>
                <option value="GENERAL">General Inquiry</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">Details *</label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe your upgrade, billing, or technical support request..."
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Submitting...' : 'Submit Ticket to SaaS Desk'}</span>
          </button>
        </form>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-black text-slate-900">Your Support Requests ({tickets.length})</h3>
          </div>
          <div className="divide-y divide-slate-100 text-xs max-h-80 overflow-y-auto">
            {tickets.length === 0 ? (
              <p className="p-6 text-center text-slate-400">No support requests submitted yet.</p>
            ) : (
              tickets.map((tk) => (
                <div key={tk.id} className="p-4 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-slate-500">{tk.ticketCode}</span>
                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                      {tk.status}
                    </span>
                  </div>
                  <p className="font-bold text-slate-900">{tk.subject}</p>
                  <p className="text-slate-600">{tk.description}</p>
                  {tk.adminNotes && (
                    <p className="text-emerald-700 font-semibold pt-1">SaaS Desk Reply: {tk.adminNotes}</p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {viewingInvoice && (
        <SaasInvoiceModal
          invoice={viewingInvoice}
          tenant={tenant}
          mainDomain="solarurja.com"
          onClose={() => setViewingInvoice(null)}
        />
      )}
    </div>
  );
};
