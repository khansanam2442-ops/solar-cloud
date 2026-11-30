import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { saasApi } from '../services/saasApi';
import { StatusTag } from './StatusTag';

const formatInr = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0);

export const ReportsView: React.FC = () => {
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    saasApi.getReportsOverview().then(setReport).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-xs text-slate-500">Generating subscription, revenue & payment analytics...</div>;

  const series = (report?.revenueSeries || []).map((r: any) => ({
    month: r.month,
    subtotal: Number(r.subtotal || 0),
    gst: Number(r.gst || 0),
    total: Number(r.total || 0)
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Subscription, Revenue & Payment Reports</h2>
          <p className="text-xs text-slate-500 mt-0.5">Package adoption breakdown, GST tax collection totals, and exportable transaction ledgers.</p>
        </div>
        <a
          href="/api/reports/overview?format=csv"
          download="solarpulse-saas-payments-report.csv"
          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Payments CSV</span>
        </a>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h3 className="text-sm font-bold text-slate-900 mb-4">Monthly Revenue vs GST Collection</h3>
        <div className="h-64 w-full">
          {series.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded">
              No collected payments yet.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip formatter={(val: any) => formatInr(Number(val))} />
                <Bar dataKey="subtotal" name="Taxable Subtotal" stackId="a" fill="#0f172a" />
                <Bar dataKey="gst" name="GST Tax" stackId="a" fill="#f59e0b" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">Subscriptions by Package</div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <th className="py-2.5 px-4">Package</th>
                <th className="py-2.5 px-4 text-right">Organizations</th>
                <th className="py-2.5 px-4 text-right">Contracted Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(report?.byPackage || []).map((row: any) => (
                <tr key={row.code}>
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{row.package_name} <span className="font-mono text-[11px] text-slate-400">({row.code})</span></td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{row.org_count}</td>
                  <td className="py-2.5 px-4 text-right font-bold tabular-nums">{formatInr(Number(row.contracted_value))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">Payments by Method & Status</div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <th className="py-2.5 px-4">Method</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Txns</th>
                <th className="py-2.5 px-4 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(report?.byPaymentMethod || []).map((row: any, idx: number) => (
                <tr key={idx}>
                  <td className="py-2.5 px-4 font-medium text-slate-800">{row.payment_method}</td>
                  <td className="py-2.5 px-4"><StatusTag status={row.status} /></td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{row.tx_count}</td>
                  <td className="py-2.5 px-4 text-right font-bold tabular-nums">{formatInr(Number(row.total_amount))}</td>
                </tr>
              ))}
              {(report?.byPaymentMethod || []).length === 0 && (
                <tr><td colSpan={4} className="py-6 text-center text-slate-400">No payment transactions logged yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
