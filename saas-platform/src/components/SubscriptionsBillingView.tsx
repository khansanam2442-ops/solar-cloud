import React, { useEffect, useState } from 'react';
import {
  CreditCard,
  Plus,
  RefreshCw,
  Check,
  X,
  FileText,
  ArrowUpDown,
  Zap,
  ShieldAlert
} from 'lucide-react';
import { saasApi } from '../services/saasApi';
import { BillingCycle, SaasInvoice, SaasOrganization, SaasPackage, SaasPayment, SaasSubscription } from '../types/saas';
import { StatusTag } from './StatusTag';

declare global {
  interface Window {
    Razorpay?: any;
  }
}

export const SubscriptionsBillingView: React.FC = () => {
  const [tab, setTab] = useState<'subscriptions' | 'payments' | 'invoices'>('subscriptions');
  const [subs, setSubs] = useState<SaasSubscription[]>([]);
  const [payments, setPayments] = useState<SaasPayment[]>([]);
  const [invoices, setInvoices] = useState<SaasInvoice[]>([]);
  const [orgs, setOrgs] = useState<SaasOrganization[]>([]);
  const [packages, setPackages] = useState<SaasPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignForm, setAssignForm] = useState({
    orgId: '', packageId: '', billingCycle: 'MONTHLY' as BillingCycle, startAsTrial: false
  });

  const [changePlanSub, setChangePlanSub] = useState<SaasSubscription | null>(null);
  const [changePlanForm, setChangePlanForm] = useState({ targetPackageId: '', billingCycle: 'MONTHLY', reason: '' });

  const [manualPayModal, setManualPayModal] = useState<{ orgId?: string; subscriptionId?: string } | null>(null);
  const [manualForm, setManualForm] = useState({
    orgId: '', subscriptionId: '', paymentMethod: 'MANUAL_BANK', amount: 0, manualReference: '', proofNotes: '', approveImmediately: true
  });

  const [invoicePreviewHtml, setInvoicePreviewHtml] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [sRes, pRes, iRes, oRes, pkRes] = await Promise.all([
        saasApi.getSubscriptions(),
        saasApi.getPayments(),
        saasApi.getInvoices(),
        saasApi.getOrganizations(),
        saasApi.getPackages()
      ]);
      setSubs(sRes.subscriptions || []);
      setPayments(pRes.payments || []);
      setInvoices(iRes.invoices || []);
      setOrgs(oRes.organizations || []);
      setPackages(pkRes.packages || []);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load billing records' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const loadRazorpayScript = (): Promise<boolean> =>
    new Promise(resolve => {
      if (window.Razorpay) return resolve(true);
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.body.appendChild(s);
    });

  const handleRazorpayCheckout = async (sub: SaasSubscription) => {
    setBanner(null);
    try {
      const order = await saasApi.createRazorpayOrder({
        orgId: sub.org_id,
        subscriptionId: sub.id,
        billingCycle: sub.billing_cycle,
        totalAmount: sub.total_amount
      });
      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        setBanner({ type: 'error', text: `Razorpay order ${order.orderId} created, but checkout.js could not load in browser. Check network or record manual payment.` });
        return;
      }
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'SolarPulse SaaS Control',
        description: `${sub.org_name} · ${sub.package_name} (${sub.billing_cycle})`,
        order_id: order.orderId,
        handler: async (resp: any) => {
          try {
            await saasApi.verifyRazorpayPayment({
              paymentId: order.paymentId,
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
              billingCycle: sub.billing_cycle
            });
            setBanner({ type: 'success', text: `Razorpay payment captured & subscription renewed for ${sub.org_name}.` });
            await load();
          } catch (vErr: any) {
            setBanner({ type: 'error', text: vErr?.message || 'Verification failed' });
          }
        }
      });
      rzp.open();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Razorpay checkout failed' });
    }
  };

  const pendingApprovals = payments.filter(p => p.status === 'AWAITING_APPROVAL');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Subscriptions, Payments & GST Invoices</h2>
          <p className="text-xs text-slate-500 mt-0.5">Manage subscription lifecycles, Razorpay online capture, manual bank/UPI approvals, and GST tax invoices.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={async () => {
              const r = await saasApi.runExpirySweep();
              setBanner({ type: 'success', text: `Sweep checked ${r.checked} subscriptions (${r.movedToGrace} grace, ${r.suspended} suspended, ${r.remindersSent} reminders sent).` });
              load();
            }}
            className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg inline-flex items-center gap-1.5"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
            <span>Run Expiry Enforcement</span>
          </button>
          <button
            onClick={() => {
              setManualForm({
                orgId: orgs[0]?.id || '',
                subscriptionId: '',
                paymentMethod: 'MANUAL_BANK',
                amount: 6999,
                manualReference: '',
                proofNotes: 'Manual bank transfer renewal',
                approveImmediately: true
              });
              setManualPayModal({});
            }}
            className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 rounded-lg inline-flex items-center gap-1.5"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Manual Payment</span>
          </button>
          <button
            onClick={() => {
              setAssignForm({ orgId: orgs[0]?.id || '', packageId: packages[0]?.id || 'pkg-growth', billingCycle: 'MONTHLY', startAsTrial: false });
              setShowAssignModal(true);
            }}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Assign Subscription</span>
          </button>
        </div>
      </div>

      {banner && (
        <div className={`p-3.5 rounded-lg border text-xs flex justify-between ${banner.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        {[
          { id: 'subscriptions', label: `Subscriptions (${subs.length})` },
          { id: 'payments', label: `Payments (${payments.length})${pendingApprovals.length ? ` · ${pendingApprovals.length} Pending` : ''}` },
          { id: 'invoices', label: `GST Invoices (${invoices.length})` }
        ].map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              tab === t.id ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="p-8 text-xs text-slate-500">Loading billing ledger...</div>
      ) : tab === 'subscriptions' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Organization</th>
                <th className="py-3 px-4">Package</th>
                <th className="py-3 px-4">Total (incl. GST)</th>
                <th className="py-3 px-4">Term & Grace</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Lifecycle Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subs.map(s => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{s.org_name}</div>
                    <div className="font-mono text-[11px] text-slate-400">/{s.org_slug}</div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-800">{s.package_name}</div>
                    <div className="text-[11px] text-slate-500">{s.billing_cycle} · Max {s.max_users} users</div>
                  </td>
                  <td className="py-3 px-4 font-bold text-slate-900 tabular-nums">
                    ₹{Number(s.total_amount).toLocaleString()}
                  </td>
                  <td className="py-3 px-4 tabular-nums text-[11px] text-slate-600">
                    <div>Ends: {String(s.ends_at).slice(0, 10)}</div>
                    <div>Grace: {s.grace_ends_at ? String(s.grace_ends_at).slice(0, 10) : '—'}</div>
                  </td>
                  <td className="py-3 px-4"><StatusTag status={s.status} /></td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => handleRazorpayCheckout(s)}
                        className="px-2 py-1 border border-slate-300 rounded text-[11px] font-medium hover:bg-slate-100 inline-flex items-center gap-1"
                        title="Collect via Razorpay"
                      >
                        <Zap className="w-3 h-3 text-amber-600" />
                        <span>Razorpay</span>
                      </button>
                      {s.status === 'TRIAL' && (
                        <button
                          onClick={async () => { await saasApi.convertTrial(s.id); load(); }}
                          className="px-2 py-1 bg-emerald-600 text-white rounded text-[11px] font-semibold"
                        >
                          Convert Paid
                        </button>
                      )}
                      <button
                        onClick={async () => { await saasApi.renewSubscription(s.id); setBanner({ type: 'success', text: `Renewed ${s.org_name}.` }); load(); }}
                        className="p-1.5 border border-slate-200 rounded hover:bg-slate-100"
                        title="Renew One Cycle"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-slate-700" />
                      </button>
                      <button
                        onClick={() => {
                          setChangePlanSub(s);
                          setChangePlanForm({ targetPackageId: s.package_id, billingCycle: s.billing_cycle, reason: '' });
                        }}
                        className="p-1.5 border border-slate-200 rounded hover:bg-slate-100"
                        title="Upgrade / Downgrade Plan"
                      >
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-700" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'payments' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Payment #</th>
                <th className="py-3 px-4">Organization</th>
                <th className="py-3 px-4">Method & Ref</th>
                <th className="py-3 px-4">Total (GST Incl.)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map(p => (
                <tr key={p.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono font-semibold text-slate-900">{p.payment_number}</td>
                  <td className="py-3 px-4 font-medium text-slate-800">{p.org_name}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-800">{p.payment_method}</div>
                    <div className="font-mono text-[11px] text-slate-500">{p.razorpay_payment_id || p.manual_reference || p.proof_notes || '—'}</div>
                  </td>
                  <td className="py-3 px-4 font-bold tabular-nums">₹{Number(p.total_amount).toLocaleString()}</td>
                  <td className="py-3 px-4"><StatusTag status={p.status} /></td>
                  <td className="py-3 px-4 text-right">
                    {p.status === 'AWAITING_APPROVAL' ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={async () => { await saasApi.approvePayment(p.id); setBanner({ type: 'success', text: 'Payment approved & GST invoice issued.' }); load(); }}
                          className="px-2.5 py-1 bg-emerald-600 text-white rounded text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <Check className="w-3 h-3" /> Approve
                        </button>
                        <button
                          onClick={async () => { await saasApi.rejectPayment(p.id, 'Rejected by billing admin'); load(); }}
                          className="px-2.5 py-1 border border-rose-300 text-rose-700 rounded text-[11px] font-semibold"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400 tabular-nums">{p.paid_at ? String(p.paid_at).slice(0, 10) : '—'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Invoice #</th>
                <th className="py-3 px-4">Billed Organization</th>
                <th className="py-3 px-4">Subtotal</th>
                <th className="py-3 px-4">GST (CGST/SGST/IGST)</th>
                <th className="py-3 px-4">Grand Total</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Tax Invoice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map(inv => (
                <tr key={inv.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono font-semibold text-slate-900">{inv.invoice_number}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-800">{inv.billing_name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{inv.billing_gstin || 'No GSTIN'} · {inv.billing_state}</div>
                  </td>
                  <td className="py-3 px-4 tabular-nums">₹{Number(inv.subtotal).toLocaleString()}</td>
                  <td className="py-3 px-4 tabular-nums text-[11px] text-slate-600">
                    {Number(inv.igst_amount) > 0
                      ? `IGST ₹${Number(inv.igst_amount).toLocaleString()}`
                      : `CGST ₹${Number(inv.cgst_amount).toLocaleString()} + SGST ₹${Number(inv.sgst_amount).toLocaleString()}`}
                  </td>
                  <td className="py-3 px-4 font-bold tabular-nums">₹{Number(inv.total_amount).toLocaleString()}</td>
                  <td className="py-3 px-4"><StatusTag status={inv.status} /></td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={async () => setInvoicePreviewHtml(await saasApi.fetchInvoiceHtml(inv.id))}
                      className="px-2.5 py-1 border border-slate-300 rounded text-[11px] font-medium hover:bg-slate-100 inline-flex items-center gap-1"
                    >
                      <FileText className="w-3 h-3" /> Preview / Print
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Assign Subscription Modal */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Assign / Create Organization Subscription</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await saasApi.createSubscription(assignForm);
                setShowAssignModal(false);
                setBanner({ type: 'success', text: 'Subscription assigned.' });
                load();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Organization</label>
                <select required value={assignForm.orgId} onChange={e => setAssignForm({ ...assignForm, orgId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  {orgs.map(o => <option key={o.id} value={o.id}>{o.name} ({o.slug})</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Package</label>
                <select required value={assignForm.packageId} onChange={e => setAssignForm({ ...assignForm, packageId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  {packages.map(p => <option key={p.id} value={p.id}>{p.name} (₹{Number(p.monthly_price).toLocaleString()}/mo)</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Billing Cycle</label>
                <select value={assignForm.billingCycle} onChange={e => setAssignForm({ ...assignForm, billingCycle: e.target.value as BillingCycle })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="HALF_YEARLY">Half-Yearly</option>
                  <option value="YEARLY">Yearly</option>
                </select>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={assignForm.startAsTrial} onChange={e => setAssignForm({ ...assignForm, startAsTrial: e.target.checked })} />
                <span>Activate as Trial</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAssignModal(false)} className="px-3 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold">Assign Plan</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change Plan Modal */}
      {changePlanSub && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Upgrade / Downgrade: {changePlanSub.org_name}</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await saasApi.changePlan(changePlanSub.id, changePlanForm);
                setChangePlanSub(null);
                setBanner({ type: 'success', text: 'Subscription plan updated.' });
                load();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Target Package</label>
                <select value={changePlanForm.targetPackageId} onChange={e => setChangePlanForm({ ...changePlanForm, targetPackageId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  {packages.map(p => <option key={p.id} value={p.id}>{p.name} ({p.max_users} users)</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Billing Cycle</label>
                <select value={changePlanForm.billingCycle} onChange={e => setChangePlanForm({ ...changePlanForm, billingCycle: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="HALF_YEARLY">Half-Yearly</option>
                  <option value="YEARLY">Yearly</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Audit Reason</label>
                <input value={changePlanForm.reason} onChange={e => setChangePlanForm({ ...changePlanForm, reason: e.target.value })} placeholder="Annual upgrade requested by customer" className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setChangePlanSub(null)} className="px-3 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold">Apply Change</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Payment Entry Modal */}
      {manualPayModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Record Manual / Offline Payment</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                await saasApi.recordManualPayment(manualForm);
                setManualPayModal(null);
                setBanner({ type: 'success', text: 'Manual payment recorded & invoice processed.' });
                load();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Organization</label>
                <select required value={manualForm.orgId} onChange={e => setManualForm({ ...manualForm, orgId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  {orgs.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Method</label>
                  <select value={manualForm.paymentMethod} onChange={e => setManualForm({ ...manualForm, paymentMethod: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="MANUAL_BANK">NEFT / RTGS / IMPS</option>
                    <option value="MANUAL_UPI">UPI Transfer</option>
                    <option value="MANUAL_CHEQUE">Cheque</option>
                    <option value="MANUAL_CASH">Cash</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Taxable Amount (₹)</label>
                  <input type="number" min={1} required value={manualForm.amount} onChange={e => setManualForm({ ...manualForm, amount: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">UTR / Reference Number</label>
                <input required value={manualForm.manualReference} onChange={e => setManualForm({ ...manualForm, manualReference: e.target.value })} placeholder="UTR123456789" className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={manualForm.approveImmediately} onChange={e => setManualForm({ ...manualForm, approveImmediately: e.target.checked })} />
                <span>Approve immediately, issue GST Invoice & renew subscription</span>
              </label>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setManualPayModal(null)} className="px-3 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold">Record Payment</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable GST Invoice Modal (no window.open needed) */}
      {invoicePreviewHtml && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">GST Tax Invoice Preview</span>
              <button onClick={() => setInvoicePreviewHtml(null)} className="p-1 text-slate-500"><X className="w-4 h-4" /></button>
            </div>
            <iframe title="Tax Invoice" srcDoc={invoicePreviewHtml} className="flex-1 w-full border-0" />
          </div>
        </div>
      )}
    </div>
  );
};
