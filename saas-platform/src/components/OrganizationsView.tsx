import React, { useEffect, useState } from 'react';
import {
  Plus,
  Search,
  Database,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Trash2,
  RotateCcw,
  Edit3,
  X,
  Wrench,
  Server
} from 'lucide-react';
import { saasApi } from '../services/saasApi';
import { BillingCycle, SaasOrganization, SaasPackage } from '../types/saas';
import { StatusTag } from './StatusTag';

export const OrganizationsView: React.FC = () => {
  const [orgs, setOrgs] = useState<SaasOrganization[]>([]);
  const [packages, setPackages] = useState<SaasPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [includeDeleted, setIncludeDeleted] = useState(false);

  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingOrg, setEditingOrg] = useState<SaasOrganization | null>(null);
  const [inspectOrgId, setInspectOrgId] = useState<string | null>(null);
  const [inspectDetail, setInspectDetail] = useState<any>(null);
  const [provisionModalOrg, setProvisionModalOrg] = useState<SaasOrganization | null>(null);
  const [provisionPassword, setProvisionPassword] = useState('');
  const [confirmDeleteOrg, setConfirmDeleteOrg] = useState<{ org: SaasOrganization; purge: boolean } | null>(null);

  const [form, setForm] = useState({
    name: '',
    slug: '',
    customDomain: '',
    logoUrl: '',
    address: '',
    city: '',
    state: 'Chhattisgarh',
    pincode: '',
    gstin: '',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    adminName: '',
    adminEmail: '',
    adminPassword: '',
    packageId: 'pkg-growth',
    billingCycle: 'MONTHLY' as BillingCycle,
    startAsTrial: true,
    provisionNow: true,
    customDbHost: '',
    customDbPort: '',
    customDbName: ''
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [orgRes, pkgRes] = await Promise.all([
        saasApi.getOrganizations({ search, status: statusFilter, includeDeleted }),
        saasApi.getPackages()
      ]);
      setOrgs(orgRes.organizations || []);
      setPackages(pkgRes.packages || []);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load organizations' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter, includeDeleted]);

  const handleOpenInspect = async (id: string) => {
    setInspectOrgId(id);
    setInspectDetail(null);
    try {
      const detail = await saasApi.getOrganizationDetail(id);
      setInspectDetail(detail);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load organization detail' });
    }
  };

  const handleCreateOrEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      if (editingOrg) {
        await saasApi.updateOrganization(editingOrg.id, {
          name: form.name,
          customDomain: form.customDomain,
          logoUrl: form.logoUrl,
          address: form.address,
          city: form.city,
          state: form.state,
          pincode: form.pincode,
          gstin: form.gstin,
          contactName: form.contactName,
          contactEmail: form.contactEmail,
          contactPhone: form.contactPhone,
          adminName: form.adminName,
          adminEmail: form.adminEmail
        });
        setBanner({ type: 'success', text: `Updated organization "${form.name}".` });
        setEditingOrg(null);
      } else {
        const res = await saasApi.createOrganization(form);
        if (res.provisioningError) {
          setBanner({
            type: 'error',
            text: `Organization created, but DB provisioning reported: ${res.provisioningError}. You can retry provisioning from the organization row.`
          });
        } else {
          setBanner({
            type: 'success',
            text: `Provisioned "${form.name}" (${form.slug}) with isolated MySQL ERP schema & admin account.`
          });
        }
        setShowCreateModal(false);
      }
      await loadData();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Operation failed' });
    }
  };

  const handleTestDb = async (orgId: string) => {
    try {
      const res = await saasApi.testOrganizationDb(orgId);
      setBanner({
        type: res.success ? 'success' : 'error',
        text: res.success
          ? `DB Healthy (${res.latencyMs}ms): ${res.tablesCount} tables, ${res.storageMb} MB, ${res.usersCount} active users`
          : `DB Error: ${res.message}`
      });
      await loadData();
      if (inspectOrgId === orgId) handleOpenInspect(orgId);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'DB test failed' });
    }
  };

  const handleStatusChange = async (orgId: string, action: string) => {
    try {
      await saasApi.changeOrganizationStatus(orgId, action);
      setBanner({ type: 'success', text: `Organization status updated (${action}).` });
      await loadData();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Status update failed' });
    }
  };

  const handleRunProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!provisionModalOrg) return;
    try {
      const res = await saasApi.provisionOrganization(provisionModalOrg.id, { adminPassword: provisionPassword });
      setBanner({ type: 'success', text: `Provisioned DB "${res.dbName}" (${res.tablesCount} tables).` });
      setProvisionModalOrg(null);
      setProvisionPassword('');
      await loadData();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Provisioning failed' });
    }
  };

  const openEditModal = (org: SaasOrganization) => {
    setEditingOrg(org);
    setForm({
      ...form,
      name: org.name,
      slug: org.slug,
      customDomain: org.custom_domain || '',
      logoUrl: org.logo_url || '',
      address: org.address || '',
      city: org.city || '',
      state: org.state || 'Chhattisgarh',
      pincode: org.pincode || '',
      gstin: org.gstin || '',
      contactName: org.contact_name || '',
      contactEmail: org.contact_email || '',
      contactPhone: org.contact_phone || '',
      adminName: org.admin_name || '',
      adminEmail: org.admin_email || '',
      packageId: org.package_id || 'pkg-growth',
      billingCycle: org.billing_cycle || 'MONTHLY'
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Organizations & Tenant Databases</h2>
          <p className="text-xs text-slate-500 mt-0.5">Create solar organizations, auto-provision isolated MySQL ERP databases, and manage access.</p>
        </div>
        <button
          onClick={() => {
            setEditingOrg(null);
            setForm({
              name: '', slug: '', customDomain: '', logoUrl: '', address: '', city: '', state: 'Chhattisgarh',
              pincode: '', gstin: '', contactName: '', contactEmail: '', contactPhone: '',
              adminName: '', adminEmail: '', adminPassword: '', packageId: packages[0]?.id || 'pkg-growth',
              billingCycle: 'MONTHLY', startAsTrial: true, provisionNow: true,
              customDbHost: '', customDbPort: '', customDbName: ''
            });
            setShowCreateModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
        >
          <Plus className="w-4 h-4" />
          <span>New Organization</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-lg border text-xs flex items-center justify-between ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)} className="p-0.5 hover:opacity-70"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && loadData()}
            placeholder="Search by org name, slug, admin email, or GSTIN..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="TRIAL">Trial</option>
          <option value="GRACE_PERIOD">Grace Period</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DEACTIVATED">Deactivated</option>
          <option value="PROVISIONING">Provisioning</option>
          <option value="DELETED">Archived</option>
        </select>
        <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
          <input type="checkbox" checked={includeDeleted} onChange={e => setIncludeDeleted(e.target.checked)} />
          <span>Show archived</span>
        </label>
        <button
          onClick={loadData}
          className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Search</span>
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Organization</th>
                <th className="py-3 px-4">Plan & Cycle</th>
                <th className="py-3 px-4">Tenant Database</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {orgs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    {loading ? 'Loading organizations...' : 'No organizations found. Click "New Organization" to provision your first solar tenant.'}
                  </td>
                </tr>
              ) : (
                orgs.map(org => (
                  <tr key={org.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <button onClick={() => handleOpenInspect(org.id)} className="text-left group">
                        <div className="font-semibold text-slate-900 group-hover:underline">{org.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                          /{org.slug} {org.custom_domain ? `· ${org.custom_domain}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">Admin: {org.admin_email}</div>
                      </button>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800">{org.package_name || 'Unassigned'}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {org.billing_cycle} · Ends {org.latest_ends_at ? String(org.latest_ends_at).slice(0, 10) : '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-800">
                        <Database className="w-3.5 h-3.5 text-slate-400" />
                        <span>{org.db_name || 'Not provisioned'}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <StatusTag status={org.provisioning_status} />
                        {org.connection_status && <StatusTag status={org.connection_status} />}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusTag status={org.status} />
                      {org.erp_login_url && (
                        <div className="mt-1 text-[11px] text-slate-500 truncate max-w-[180px]" title={org.erp_login_url}>
                          {org.erp_login_url}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => handleTestDb(org.id)}
                          title="Test Tenant MySQL Connection"
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                        >
                          <Server className="w-3.5 h-3.5" />
                        </button>
                        {org.provisioning_status !== 'READY' && (
                          <button
                            onClick={() => setProvisionModalOrg(org)}
                            title="Provision Tenant Database"
                            className="p-1.5 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                          >
                            <Wrench className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => openEditModal(org)}
                          title="Edit Organization"
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {org.status === 'ACTIVE' || org.status === 'TRIAL' ? (
                          <button
                            onClick={() => handleStatusChange(org.id, 'SUSPENDED')}
                            title="Suspend Organization"
                            className="p-1.5 rounded border border-slate-200 text-amber-700 hover:bg-amber-50"
                          >
                            <PauseCircle className="w-3.5 h-3.5" />
                          </button>
                        ) : org.status === 'DELETED' ? (
                          <button
                            onClick={() => handleStatusChange(org.id, 'RESTORE')}
                            title="Restore Organization"
                            className="p-1.5 rounded border border-slate-200 text-emerald-700 hover:bg-emerald-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStatusChange(org.id, 'ACTIVE')}
                            title="Activate Organization"
                            className="p-1.5 rounded border border-slate-200 text-emerald-700 hover:bg-emerald-50"
                          >
                            <PlayCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => setConfirmDeleteOrg({ org, purge: org.status === 'DELETED' })}
                          title={org.status === 'DELETED' ? 'Purge Permanently' : 'Archive Organization'}
                          className="p-1.5 rounded border border-slate-200 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {(showCreateModal || editingOrg) && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                {editingOrg ? `Edit Organization: ${editingOrg.name}` : 'Onboard & Provision Solar Organization'}
              </h3>
              <button onClick={() => { setShowCreateModal(false); setEditingOrg(null); }} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateOrEdit} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Organization Legal Name *</label>
                  <input
                    required
                    value={form.name}
                    onChange={e => setForm({ ...form, name: e.target.value, slug: editingOrg ? form.slug : e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Workspace Slug / Subdomain *</label>
                  <input
                    required
                    disabled={Boolean(editingOrg)}
                    value={form.slug}
                    onChange={e => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Custom Domain (Optional)</label>
                  <input
                    value={form.customDomain}
                    onChange={e => setForm({ ...form, customDomain: e.target.value })}
                    placeholder="erp.sunpeaksolar.in"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">GSTIN</label>
                  <input
                    value={form.gstin}
                    onChange={e => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                    placeholder="22AAAAA0000A1Z5"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Org Admin Full Name *</label>
                  <input required value={form.adminName} onChange={e => setForm({ ...form, adminName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Org Admin Login Email *</label>
                  <input type="email" required value={form.adminEmail} onChange={e => setForm({ ...form, adminEmail: e.target.value, contactEmail: form.contactEmail || e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                {!editingOrg && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Initial Admin Password *</label>
                      <input type="password" minLength={6} required={form.provisionNow} value={form.adminPassword} onChange={e => setForm({ ...form, adminPassword: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Contact Phone</label>
                      <input value={form.contactPhone} onChange={e => setForm({ ...form, contactPhone: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                    </div>
                  </>
                )}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">State (for GST Split)</label>
                  <input value={form.state} onChange={e => setForm({ ...form, state: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Address / City</label>
                  <input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>

              {!editingOrg && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Subscription Package</label>
                      <select value={form.packageId} onChange={e => setForm({ ...form, packageId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                        {packages.map(p => (
                          <option key={p.id} value={p.id}>{p.name} (₹{Number(p.monthly_price).toLocaleString()}/mo · {p.max_users} users)</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Billing Cycle</label>
                      <select value={form.billingCycle} onChange={e => setForm({ ...form, billingCycle: e.target.value as BillingCycle })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                        <option value="MONTHLY">Monthly</option>
                        <option value="QUARTERLY">Quarterly</option>
                        <option value="HALF_YEARLY">Half-Yearly</option>
                        <option value="YEARLY">Yearly</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-5 pt-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.startAsTrial} onChange={e => setForm({ ...form, startAsTrial: e.target.checked })} />
                      <span>Start on Free Trial period</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={form.provisionNow} onChange={e => setForm({ ...form, provisionNow: e.target.checked })} />
                      <span>Auto-create dedicated MySQL DB & import ERP database.sql immediately</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => { setShowCreateModal(false); setEditingOrg(null); }} className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-medium">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg">
                  {editingOrg ? 'Save Changes' : 'Create & Provision'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Retry / Manual Provisioning Modal */}
      {provisionModalOrg && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Provision Dedicated DB: {provisionModalOrg.name}</h3>
            <p className="text-xs text-slate-600">
              Creates an isolated MySQL database, imports Rejoy Solar ERP <code className="font-mono">database.sql</code>, and seeds admin <code className="font-mono">{provisionModalOrg.admin_email}</code>.
            </p>
            <form onSubmit={handleRunProvision} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Initial Admin Password *</label>
                <input type="password" required minLength={6} value={provisionPassword} onChange={e => setProvisionPassword(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setProvisionModalOrg(null)} className="px-3 py-2 border border-slate-300 rounded-lg text-xs">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold">Run Provisioning</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect Organization Drawer */}
      {inspectOrgId && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white w-full max-w-2xl h-full overflow-y-auto p-6 border-l border-slate-200 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">{inspectDetail?.organization?.name || 'Loading organization...'}</h3>
                <div className="text-xs text-slate-500 font-mono">ID: {inspectOrgId}</div>
              </div>
              <button onClick={() => setInspectOrgId(null)} className="p-1.5 border border-slate-200 rounded-lg text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            {inspectDetail && (
              <>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 border border-slate-200 rounded-lg">
                    <div className="text-slate-500">Tenant Database</div>
                    <div className="font-mono font-semibold text-slate-900 mt-1">{inspectDetail.organization.db_name || 'Unprovisioned'}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {inspectDetail.organization.tables_count || 0} tables · {inspectDetail.organization.storage_used_mb || 0} MB
                    </div>
                  </div>
                  <div className="p-3 border border-slate-200 rounded-lg">
                    <div className="text-slate-500">ERP Workspace URL</div>
                    <div className="font-mono text-slate-900 mt-1 truncate">{inspectDetail.organization.erp_login_url}</div>
                    <div className="mt-1"><StatusTag status={inspectDetail.organization.status} /></div>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2">Provisioning Logs</h4>
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                    {(inspectDetail.provisioningLogs || []).length === 0 ? (
                      <div className="p-4 text-slate-400">No provisioning steps recorded.</div>
                    ) : (
                      inspectDetail.provisioningLogs.map((log: any) => (
                        <div key={log.id} className="p-2.5 flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono font-semibold text-slate-800">{log.operation}</div>
                            <div className="text-slate-600">{log.error_message || log.details}</div>
                          </div>
                          <StatusTag status={log.status} />
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Delete / Purge Confirmation */}
      {confirmDeleteOrg && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              {confirmDeleteOrg.purge ? 'Permanently Purge Organization & Database?' : 'Archive Organization?'}
            </h3>
            <p className="text-xs text-slate-600">
              {confirmDeleteOrg.purge
                ? `This will permanently drop tenant MySQL database "${confirmDeleteOrg.org.db_name || confirmDeleteOrg.org.slug}" and erase all control records for ${confirmDeleteOrg.org.name}.`
                : `Archiving ${confirmDeleteOrg.org.name} immediately revokes ERP access while preserving the tenant MySQL database for future restoration.`}
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDeleteOrg(null)} className="px-3 py-2 border border-slate-300 rounded-lg text-xs">Cancel</button>
              <button
                onClick={async () => {
                  try {
                    await saasApi.deleteOrganization(confirmDeleteOrg.org.id, confirmDeleteOrg.purge);
                    setBanner({ type: 'success', text: confirmDeleteOrg.purge ? 'Organization purged.' : 'Organization archived.' });
                    setConfirmDeleteOrg(null);
                    await loadData();
                  } catch (err: any) {
                    setBanner({ type: 'error', text: err?.message || 'Delete failed' });
                  }
                }}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold"
              >
                {confirmDeleteOrg.purge ? 'Confirm Purge' : 'Archive Organization'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
