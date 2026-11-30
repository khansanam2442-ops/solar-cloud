import React, { useEffect, useState } from 'react';
import { Plus, Copy, Edit3, Power, Trash2, Check, X } from 'lucide-react';
import { saasApi } from '../services/saasApi';
import { ErpModuleDef, SaasOrganization, SaasPackage } from '../types/saas';
import { StatusTag } from './StatusTag';

export const PackagesView: React.FC = () => {
  const [packages, setPackages] = useState<SaasPackage[]>([]);
  const [catalog, setCatalog] = useState<ErpModuleDef[]>([]);
  const [orgs, setOrgs] = useState<SaasOrganization[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [editing, setEditing] = useState<Partial<SaasPackage> | null>(null);
  const [selectedFeatures, setSelectedFeatures] = useState<Set<string>>(new Set());

  const load = async () => {
    setLoading(true);
    try {
      const [pRes, cRes, oRes] = await Promise.all([
        saasApi.getPackages(),
        saasApi.getModuleCatalog(),
        saasApi.getOrganizations()
      ]);
      setPackages(pRes.packages || []);
      setCatalog(cRes.modules || []);
      setOrgs(oRes.organizations || []);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load packages' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openEditor = (pkg?: SaasPackage) => {
    if (pkg) {
      setEditing({ ...pkg });
      const feats = new Set<string>(
        (pkg.features || []).filter(f => f.is_enabled === 1).map(f => f.feature_key)
      );
      setSelectedFeatures(feats);
    } else {
      setEditing({
        code: '',
        name: '',
        description: '',
        monthly_price: 4999,
        quarterly_price: 13999,
        half_yearly_price: 26999,
        yearly_price: 49990,
        renewal_monthly_price: 4999,
        renewal_yearly_price: 49990,
        setup_fee: 0,
        discount_percent: 0,
        trial_days: 14,
        grace_period_days: 7,
        max_users: 25,
        max_storage_mb: 10240,
        upgrade_rule: 'IMMEDIATE_PRORATED',
        downgrade_rule: 'END_OF_CYCLE',
        is_custom: 0,
        custom_org_id: null,
        is_active: 1
      });
      const defaultFeats = new Set<string>();
      catalog.forEach(m => m.features.forEach(f => defaultFeats.add(f.featureKey)));
      setSelectedFeatures(defaultFeats);
    }
  };

  const toggleFeature = (fk: string) => {
    const next = new Set(selectedFeatures);
    if (next.has(fk)) next.delete(fk);
    else next.add(fk);
    setSelectedFeatures(next);
  };

  const toggleModuleAll = (mod: ErpModuleDef) => {
    const allSelected = mod.features.every(f => selectedFeatures.has(f.featureKey));
    const next = new Set(selectedFeatures);
    mod.features.forEach(f => {
      if (allSelected) next.delete(f.featureKey);
      else next.add(f.featureKey);
    });
    setSelectedFeatures(next);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setBanner(null);
    const payload = {
      ...editing,
      enabledFeatureKeys: Array.from(selectedFeatures)
    };
    try {
      if (editing.id) {
        await saasApi.updatePackage(editing.id, payload);
        setBanner({ type: 'success', text: `Updated package "${editing.name}".` });
      } else {
        await saasApi.createPackage(payload);
        setBanner({ type: 'success', text: `Created new package "${editing.name}".` });
      }
      setEditing(null);
      await load();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Save failed' });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Subscription Packages & ERP Module Entitlements</h2>
          <p className="text-xs text-slate-500 mt-0.5">Configure multi-cycle pricing, quotas, grace periods, custom org plans, and backend-enforced ERP module permissions.</p>
        </div>
        <button
          onClick={() => openEditor()}
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
        >
          <Plus className="w-4 h-4" />
          <span>Create Package</span>
        </button>
      </div>

      {banner && (
        <div className={`p-3.5 rounded-lg border text-xs flex justify-between ${banner.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {loading ? (
        <div className="p-8 text-xs text-slate-500">Loading subscription packages...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {packages.map(pkg => {
            const enabledModules = Array.from(new Set((pkg.features || []).filter(f => f.is_enabled === 1).map(f => f.module_key)));
            return (
              <div key={pkg.id} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono text-slate-500 uppercase">{pkg.code} {pkg.is_custom ? '· CUSTOM' : ''}</div>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">{pkg.name}</h3>
                    </div>
                    <StatusTag status={pkg.is_active ? 'ACTIVE' : 'DISABLED'} />
                  </div>
                  <p className="text-xs text-slate-500 mt-2 min-h-[32px]">{pkg.description}</p>

                  <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-2 gap-2 text-xs tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">Monthly</div>
                      <div className="font-bold text-slate-900">₹{Number(pkg.monthly_price).toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Yearly</div>
                      <div className="font-bold text-slate-900">₹{Number(pkg.yearly_price).toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Quarterly / Half-Yr</div>
                      <div className="font-medium text-slate-700">₹{Number(pkg.quarterly_price).toLocaleString()} / ₹{Number(pkg.half_yearly_price).toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Setup / Discount</div>
                      <div className="font-medium text-slate-700">₹{Number(pkg.setup_fee).toLocaleString()} / {Number(pkg.discount_percent)}%</div>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 text-[11px] text-slate-600 tabular-nums">
                    <div className="p-2 border border-slate-100 rounded bg-slate-50/50">
                      <div className="text-slate-400">Max Users</div>
                      <div className="font-semibold text-slate-900">{pkg.max_users}</div>
                    </div>
                    <div className="p-2 border border-slate-100 rounded bg-slate-50/50">
                      <div className="text-slate-400">Storage</div>
                      <div className="font-semibold text-slate-900">{Math.round(pkg.max_storage_mb / 1024)} GB</div>
                    </div>
                    <div className="p-2 border border-slate-100 rounded bg-slate-50/50">
                      <div className="text-slate-400">Trial / Grace</div>
                      <div className="font-semibold text-slate-900">{pkg.trial_days}d / {pkg.grace_period_days}d</div>
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="text-[11px] font-semibold text-slate-500 mb-1.5">Enabled ERP Modules ({enabledModules.length})</div>
                    <div className="flex flex-wrap gap-1">
                      {enabledModules.map(m => (
                        <span key={m} className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[10px] font-mono text-slate-700">
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-slate-200 flex items-center justify-between text-xs">
                  <span className="text-slate-500 tabular-nums">{pkg.org_count || 0} orgs assigned</span>
                  <div className="flex items-center gap-1">
                    <button onClick={() => openEditor(pkg)} className="p-1.5 border border-slate-200 rounded hover:bg-slate-100" title="Edit Package">
                      <Edit3 className="w-3.5 h-3.5 text-slate-700" />
                    </button>
                    <button
                      onClick={async () => {
                        await saasApi.duplicatePackage(pkg.id);
                        setBanner({ type: 'success', text: `Duplicated package "${pkg.name}".` });
                        load();
                      }}
                      className="p-1.5 border border-slate-200 rounded hover:bg-slate-100"
                      title="Duplicate Package"
                    >
                      <Copy className="w-3.5 h-3.5 text-slate-700" />
                    </button>
                    <button
                      onClick={async () => {
                        await saasApi.togglePackageStatus(pkg.id, pkg.is_active !== 1);
                        load();
                      }}
                      className="p-1.5 border border-slate-200 rounded hover:bg-slate-100"
                      title={pkg.is_active ? 'Deactivate' : 'Activate'}
                    >
                      <Power className={`w-3.5 h-3.5 ${pkg.is_active ? 'text-emerald-600' : 'text-slate-400'}`} />
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          await saasApi.deletePackage(pkg.id);
                          load();
                        } catch (err: any) {
                          setBanner({ type: 'error', text: err?.message || 'Delete failed' });
                        }
                      }}
                      className="p-1.5 border border-slate-200 rounded hover:bg-rose-50"
                      title="Delete Package"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Package Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full p-6 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                {editing.id ? `Edit Package: ${editing.name}` : 'Create Subscription Package'}
              </h3>
              <button onClick={() => setEditing(null)} className="p-1 text-slate-500"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Package Name *</label>
                  <input required value={editing.name || ''} onChange={e => setEditing({ ...editing, name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Code *</label>
                  <input required disabled={Boolean(editing.id)} value={editing.code || ''} onChange={e => setEditing({ ...editing, code: e.target.value.toUpperCase() })} placeholder="PRO_PLUS" className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Max Active Users</label>
                  <input type="number" min={1} value={editing.max_users ?? 10} onChange={e => setEditing({ ...editing, max_users: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <input value={editing.description || ''} onChange={e => setEditing({ ...editing, description: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Monthly (₹)</label>
                  <input type="number" value={editing.monthly_price ?? 0} onChange={e => setEditing({ ...editing, monthly_price: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Quarterly (₹)</label>
                  <input type="number" value={editing.quarterly_price ?? 0} onChange={e => setEditing({ ...editing, quarterly_price: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Half-Yearly (₹)</label>
                  <input type="number" value={editing.half_yearly_price ?? 0} onChange={e => setEditing({ ...editing, half_yearly_price: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Yearly (₹)</label>
                  <input type="number" value={editing.yearly_price ?? 0} onChange={e => setEditing({ ...editing, yearly_price: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Renewal Monthly (₹)</label>
                  <input type="number" value={editing.renewal_monthly_price ?? 0} onChange={e => setEditing({ ...editing, renewal_monthly_price: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Setup Fee (₹)</label>
                  <input type="number" value={editing.setup_fee ?? 0} onChange={e => setEditing({ ...editing, setup_fee: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Discount (%)</label>
                  <input type="number" step="0.5" value={editing.discount_percent ?? 0} onChange={e => setEditing({ ...editing, discount_percent: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Storage Limit (MB)</label>
                  <input type="number" value={editing.max_storage_mb ?? 5120} onChange={e => setEditing({ ...editing, max_storage_mb: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white" />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Trial Days</label>
                  <input type="number" value={editing.trial_days ?? 14} onChange={e => setEditing({ ...editing, trial_days: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Grace Period (Days)</label>
                  <input type="number" value={editing.grace_period_days ?? 7} onChange={e => setEditing({ ...editing, grace_period_days: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Upgrade Rule</label>
                  <select value={editing.upgrade_rule || 'IMMEDIATE_PRORATED'} onChange={e => setEditing({ ...editing, upgrade_rule: e.target.value as any })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="IMMEDIATE_PRORATED">Immediate Prorated</option>
                    <option value="IMMEDIATE_FULL">Immediate Full</option>
                    <option value="NEXT_CYCLE">Next Billing Cycle</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Downgrade Rule</label>
                  <select value={editing.downgrade_rule || 'END_OF_CYCLE'} onChange={e => setEditing({ ...editing, downgrade_rule: e.target.value as any })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="END_OF_CYCLE">End of Cycle</option>
                    <option value="IMMEDIATE">Immediate</option>
                    <option value="BLOCKED_IF_OVER_LIMIT">Block If Over Quota</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 p-3 border border-slate-200 rounded-lg">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input type="checkbox" checked={Boolean(editing.is_custom)} onChange={e => setEditing({ ...editing, is_custom: e.target.checked ? 1 : 0 })} />
                  <span>Custom Organization-Specific Package</span>
                </label>
                {Boolean(editing.is_custom) && (
                  <select
                    value={editing.custom_org_id || ''}
                    onChange={e => setEditing({ ...editing, custom_org_id: e.target.value || null })}
                    className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Select Target Organization --</option>
                    {orgs.map(o => (
                      <option key={o.id} value={o.id}>{o.name} ({o.slug})</option>
                    ))}
                  </select>
                )}
              </div>

              {/* Module & Feature Entitlement Matrix */}
              <div>
                <h4 className="font-bold text-slate-900 mb-2">ERP Backend Module & Feature Matrix</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {catalog.map(mod => {
                    const allChecked = mod.features.every(f => selectedFeatures.has(f.featureKey));
                    return (
                      <div key={mod.moduleKey} className="border border-slate-200 rounded-lg p-3">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                          <div>
                            <div className="font-semibold text-slate-900">{mod.label}</div>
                            <div className="text-[10px] font-mono text-slate-400">{mod.moduleKey} · {mod.category}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleModuleAll(mod)}
                            className={`px-2 py-1 rounded text-[11px] font-medium border ${allChecked ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'}`}
                          >
                            {allChecked ? 'All Enabled' : 'Toggle All'}
                          </button>
                        </div>
                        <div className="mt-2 space-y-1.5">
                          {mod.features.map(f => {
                            const checked = selectedFeatures.has(f.featureKey);
                            return (
                              <label key={f.featureKey} className="flex items-start gap-2 cursor-pointer py-0.5">
                                <span
                                  onClick={e => { e.preventDefault(); toggleFeature(f.featureKey); }}
                                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${checked ? 'bg-slate-900 border-slate-900 text-white' : 'border-slate-300 bg-white'}`}
                                >
                                  {checked && <Check className="w-3 h-3" />}
                                </span>
                                <span onClick={() => toggleFeature(f.featureKey)}>
                                  <span className="font-medium text-slate-800">{f.label}</span>
                                  <span className="block text-[10px] text-slate-500">{f.description}</span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg">Save Package</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
