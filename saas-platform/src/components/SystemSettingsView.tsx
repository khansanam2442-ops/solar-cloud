import React, { useEffect, useState } from 'react';
import { Save, Mail, KeyRound, ShieldAlert, Send, X } from 'lucide-react';
import { saasApi } from '../services/saasApi';

export const SystemSettingsView: React.FC<{ onMaintenanceUpdated?: () => void }> = ({ onMaintenanceUpdated }) => {
  const [profile, setProfile] = useState<any>({});
  const [maintenance, setMaintenance] = useState({ enabled: false, message: '' });
  const [razorpay, setRazorpay] = useState<any>({ keyId: '', keySecret: '', webhookSecret: '', enabled: false, mode: 'TEST' });
  const [smtp, setSmtp] = useState<any>({ smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpSecurity: 'TLS', smtpUser: '', smtpPassword: '', senderName: 'SolarPulse SaaS Billing', senderEmail: '', enabled: false });
  const [testEmailRecipient, setTestEmailRecipient] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await saasApi.getSettings();
      setProfile(res.profile || {});
      setMaintenance(res.maintenanceMode || { enabled: false, message: '' });
      setRazorpay({ ...res.razorpay, keySecret: '', webhookSecret: '' });
      setSmtp({ ...res.smtp, smtpPassword: '' });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load settings' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) return <div className="p-8 text-xs text-slate-500">Loading platform settings...</div>;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">System Settings, Razorpay Gateway & SMTP</h2>
        <p className="text-xs text-slate-500 mt-0.5">All payment secrets and SMTP passwords are encrypted at rest with AES-256-GCM inside MySQL and never exposed back to the browser.</p>
      </div>

      {banner && (
        <div className={`p-3.5 rounded-lg border text-xs flex justify-between ${banner.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Platform Profile & GST */}
      <form
        onSubmit={async e => {
          e.preventDefault();
          await saasApi.saveProfileSettings(profile);
          setBanner({ type: 'success', text: 'Platform billing profile & GST details saved.' });
        }}
        className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-sm font-bold text-slate-900">Platform Identity & GST Invoice Profile</h3>
          <button type="submit" className="px-3.5 py-1.5 bg-slate-900 text-white font-semibold rounded-lg inline-flex items-center gap-1.5">
            <Save className="w-3.5 h-3.5" /> Save Profile
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Legal Entity Name</label>
            <input value={profile.legalCompanyName || ''} onChange={e => setProfile({ ...profile, legalCompanyName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Platform GSTIN</label>
            <input value={profile.companyGstin || ''} onChange={e => setProfile({ ...profile, companyGstin: e.target.value.toUpperCase() })} className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Home State (CGST+SGST vs IGST)</label>
            <input value={profile.companyState || ''} onChange={e => setProfile({ ...profile, companyState: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">ERP Public URL</label>
            <input value={profile.erpPublicUrl || ''} onChange={e => setProfile({ ...profile, erpPublicUrl: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Invoice Prefix / SAC Code</label>
            <div className="grid grid-cols-2 gap-2">
              <input value={profile.invoicePrefix || ''} onChange={e => setProfile({ ...profile, invoicePrefix: e.target.value })} className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
              <input value={profile.sacCode || ''} onChange={e => setProfile({ ...profile, sacCode: e.target.value })} className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Default GST (%)</label>
            <input type="number" value={profile.defaultGstPercent ?? 18} onChange={e => setProfile({ ...profile, defaultGstPercent: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Razorpay Configuration */}
        <form
          onSubmit={async e => {
            e.preventDefault();
            const res = await saasApi.saveRazorpaySettings(razorpay);
            setRazorpay({ ...res.razorpay, keySecret: '', webhookSecret: '' });
            setBanner({ type: 'success', text: 'Razorpay payment gateway credentials encrypted and saved.' });
          }}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-slate-700" />
              <span>Razorpay Payment Gateway</span>
            </h3>
            <button type="submit" className="px-3.5 py-1.5 bg-slate-900 text-white font-semibold rounded-lg">Save Gateway</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Razorpay Key ID</label>
              <input value={razorpay.keyId || ''} onChange={e => setRazorpay({ ...razorpay, keyId: e.target.value })} placeholder="rzp_test_..." className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Mode</label>
              <select value={razorpay.mode || 'TEST'} onChange={e => setRazorpay({ ...razorpay, mode: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="TEST">TEST Sandbox</option>
                <option value="LIVE">LIVE Production</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Key Secret {razorpay.hasKeySecret ? '(Saved encrypted · leave blank to keep)' : ''}
            </label>
            <input type="password" value={razorpay.keySecret || ''} onChange={e => setRazorpay({ ...razorpay, keySecret: e.target.value })} placeholder="••••••••••••" className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Webhook Secret {razorpay.hasWebhookSecret ? '(Saved encrypted · leave blank to keep)' : ''}
            </label>
            <input type="password" value={razorpay.webhookSecret || ''} onChange={e => setRazorpay({ ...razorpay, webhookSecret: e.target.value })} placeholder="••••••••••••" className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
          </div>
          <label className="flex items-center gap-2 cursor-pointer pt-1">
            <input type="checkbox" checked={Boolean(razorpay.enabled)} onChange={e => setRazorpay({ ...razorpay, enabled: e.target.checked })} />
            <span>Enable Razorpay Checkout & Webhooks</span>
          </label>
        </form>

        {/* SMTP Configuration */}
        <form
          onSubmit={async e => {
            e.preventDefault();
            const res = await saasApi.saveSmtpSettings(smtp);
            setSmtp({ ...res.smtp, smtpPassword: '' });
            setBanner({ type: 'success', text: 'Platform SMTP email configuration encrypted and saved.' });
          }}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Mail className="w-4 h-4 text-slate-700" />
              <span>Platform SMTP Notifications</span>
            </h3>
            <button type="submit" className="px-3.5 py-1.5 bg-slate-900 text-white font-semibold rounded-lg">Save SMTP</button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">SMTP Host</label>
              <input value={smtp.smtpHost || ''} onChange={e => setSmtp({ ...smtp, smtpHost: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Port / Sec</label>
              <div className="flex gap-1">
                <input type="number" value={smtp.smtpPort || 587} onChange={e => setSmtp({ ...smtp, smtpPort: Number(e.target.value) })} className="w-16 px-2 py-2 border border-slate-300 rounded-lg" />
                <select value={smtp.smtpSecurity || 'TLS'} onChange={e => setSmtp({ ...smtp, smtpSecurity: e.target.value })} className="flex-1 px-1.5 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="TLS">TLS</option>
                  <option value="SSL">SSL</option>
                </select>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">SMTP Username</label>
              <input value={smtp.smtpUser || ''} onChange={e => setSmtp({ ...smtp, smtpUser: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Password {smtp.hasPassword ? '(Encrypted)' : ''}</label>
              <input type="password" value={smtp.smtpPassword || ''} onChange={e => setSmtp({ ...smtp, smtpPassword: e.target.value })} placeholder="App password" className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={Boolean(smtp.enabled)} onChange={e => setSmtp({ ...smtp, enabled: e.target.checked })} />
              <span>Enable Automated Expiry & Welcome Emails</span>
            </label>
          </div>
          <div className="pt-2 border-t border-slate-100 flex gap-2">
            <input type="email" value={testEmailRecipient} onChange={e => setTestEmailRecipient(e.target.value)} placeholder="recipient@example.com" className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg" />
            <button
              type="button"
              onClick={async () => {
                const r = await saasApi.testSmtpSettings(testEmailRecipient);
                setBanner({ type: r.success ? 'success' : 'error', text: r.message });
              }}
              className="px-3 py-1.5 border border-slate-300 rounded-lg font-medium hover:bg-slate-100 inline-flex items-center gap-1"
            >
              <Send className="w-3 h-3" /> Test SMTP
            </button>
          </div>
        </form>
      </div>

      {/* Maintenance Mode */}
      <form
        onSubmit={async e => {
          e.preventDefault();
          await saasApi.saveMaintenanceMode(maintenance);
          onMaintenanceUpdated?.();
          setBanner({ type: 'success', text: `Maintenance mode ${maintenance.enabled ? 'enabled' : 'disabled'}.` });
        }}
        className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4 text-xs"
      >
        <div className="flex-1 min-w-[260px]">
          <div className="font-bold text-slate-900 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <span>Platform Maintenance Banner & Window</span>
          </div>
          <input
            value={maintenance.message || ''}
            onChange={e => setMaintenance({ ...maintenance, message: e.target.value })}
            className="mt-2 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </div>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 font-semibold cursor-pointer">
            <input type="checkbox" checked={Boolean(maintenance.enabled)} onChange={e => setMaintenance({ ...maintenance, enabled: e.target.checked })} />
            <span>Enable Banner</span>
          </label>
          <button type="submit" className="px-4 py-2 bg-slate-900 text-white font-semibold rounded-lg">Apply</button>
        </div>
      </form>
    </div>
  );
};
