import React from 'react';
import { Printer, X, CheckCircle2, Clock, CreditCard, Building2 } from 'lucide-react';
import { SaasInvoice, TenantRecord } from './SaasTypes';

interface SaasInvoiceModalProps {
  invoice: SaasInvoice;
  tenant?: Partial<TenantRecord> | null;
  mainDomain: string;
  onClose: () => void;
  onRecordPayment?: (invoice: SaasInvoice) => void;
}

const formatInr = (val: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2
  }).format(Number(val || 0));

export const SaasInvoiceModal: React.FC<SaasInvoiceModalProps> = ({
  invoice,
  tenant,
  mainDomain,
  onClose,
  onRecordPayment
}) => {
  const balanceDue = Math.max(0, Number(invoice.totalAmount || 0) - Number(invoice.paidAmount || 0));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto print:bg-white print:p-0">
      <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-6 print:shadow-none print:border-0 print:my-0">
        {/* Top Action Bar (Hidden in Print) */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-50 border-b border-slate-200 print:hidden">
          <div className="flex items-center gap-2">
            <span className="text-sm font-black text-slate-900">Subscription Tax Invoice</span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                invoice.status === 'PAID'
                  ? 'bg-emerald-100 text-emerald-800'
                  : invoice.status === 'PARTIAL'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-800'
              }`}
            >
              {invoice.status}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {invoice.status !== 'PAID' && onRecordPayment && (
              <button
                type="button"
                onClick={() => onRecordPayment(invoice)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Record Payment</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Canvas */}
        <div className="p-6 sm:p-8 space-y-6 text-slate-900 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-6">
            <div>
              <h2 className="text-xl font-black text-slate-950 tracking-tight">SOLAR URJA ERP SAAS</h2>
              <p className="text-slate-500 font-medium mt-0.5">Cloud Multi-Tenant Solar EPC Platform</p>
              <p className="text-slate-500 mt-1">Portal: {mainDomain}</p>
              <p className="text-slate-500">Billing Desk: billing@{mainDomain}</p>
            </div>
            <div className="sm:text-right">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Tax Invoice No.</p>
              <p className="text-base font-black text-slate-950 font-mono mt-0.5">{invoice.invoiceNumber}</p>
              <p className="text-slate-500 mt-1">
                Issued: <span className="font-semibold text-slate-800">{invoice.issuedAt.slice(0, 10)}</span>
              </p>
              <p className="text-slate-500">
                Due Date: <span className="font-semibold text-slate-800">{invoice.dueDate.slice(0, 10)}</span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 rounded-2xl p-4 border border-slate-200/80">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                <Building2 className="w-3 h-3" /> Billed To Client Workspace
              </p>
              <p className="text-sm font-bold text-slate-900">
                {tenant?.companyName || invoice.companyName || 'Tenant Workspace'}
              </p>
              <p className="text-slate-600 font-mono mt-0.5">
                {tenant?.subdomain || invoice.subdomain || 'workspace'}.{mainDomain}
              </p>
              {tenant?.ownerEmail && <p className="text-slate-500 mt-0.5">{tenant.ownerEmail}</p>}
              {tenant?.gstNumber && <p className="text-slate-600 font-mono mt-0.5">GSTIN: {tenant.gstNumber}</p>}
              {tenant?.address && <p className="text-slate-500 mt-0.5">{tenant.address}</p>}
            </div>
            <div className="sm:text-right flex flex-col justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Subscription Plan</p>
                <p className="text-sm font-bold text-slate-900">{invoice.planName}</p>
                <p className="text-slate-500">Billing Cycle: {invoice.billingCycle}</p>
              </div>
              <div className="mt-3 sm:mt-0 inline-flex sm:justify-end items-center gap-1.5 font-bold">
                {invoice.status === 'PAID' ? (
                  <span className="text-emerald-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" /> Paid in Full
                    {invoice.paidAt ? ` (${invoice.paidAt.slice(0, 10)})` : ''}
                  </span>
                ) : (
                  <span className="text-amber-700 inline-flex items-center gap-1">
                    <Clock className="w-4 h-4" /> Balance Due: {formatInr(balanceDue, invoice.currency)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 text-[11px] font-bold text-slate-600 uppercase">
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4">Cycle</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-3.5 px-4">
                    <p className="font-bold text-slate-900">Solar Urja ERP SaaS — {invoice.planName}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{invoice.notes || 'Cloud ERP subscription license'}</p>
                  </td>
                  <td className="py-3.5 px-4 font-semibold text-slate-700">{invoice.billingCycle}</td>
                  <td className="py-3.5 px-4 text-right font-semibold text-slate-900">
                    {formatInr(invoice.subtotal, invoice.currency)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <div className="w-full sm:w-72 space-y-2 bg-slate-50 rounded-2xl p-4 border border-slate-200/80">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-semibold">{formatInr(invoice.subtotal, invoice.currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>GST ({invoice.gstRate || 0}%)</span>
                <span className="font-semibold">{formatInr(invoice.gstAmount, invoice.currency)}</span>
              </div>
              <div className="flex justify-between text-sm font-black text-slate-950 border-t border-slate-200 pt-2">
                <span>Total Invoice</span>
                <span>{formatInr(invoice.totalAmount, invoice.currency)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>Amount Paid</span>
                <span>{formatInr(invoice.paidAmount, invoice.currency)}</span>
              </div>
              <div className="flex justify-between text-rose-700 font-bold border-t border-slate-200 pt-2">
                <span>Balance Due</span>
                <span>{formatInr(balanceDue, invoice.currency)}</span>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 text-center pt-4 border-t border-slate-100">
            This is a system-generated SaaS subscription invoice issued by Solar Urja ERP Platform.
          </p>
        </div>
      </div>
    </div>
  );
};
