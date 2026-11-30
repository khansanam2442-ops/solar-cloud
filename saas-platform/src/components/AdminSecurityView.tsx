import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Edit3, ShieldCheck, Search, X } from 'lucide-react';
import { saasApi } from '../services/saasApi';
import { SaasAdmin, SaasRole } from '../types/saas';
import { StatusTag } from './StatusTag';

const SAAS_PERMISSION_KEYS = [
  'dashboard.view',
  'organizations.view',
  'organizations.manage',
  'organizations.provision',
  'packages.view',
  'packages.manage',
  'subscriptions.view',
  'subscriptions.manage',
  'billing.view',
  'billing.approve',
  'invoices.view',
  'db.health',
  'db.backups',
  'db.migrations',
  'reports.view',
  'audit.view',
  'admins.view',
  'admins.manage',
  'settings.manage'
];

export const AdminSecurityView: React.FC<{ currentAdmin: SaasAdmin }> = ({ currentAdmin }) => {
  const [tab, setTab] = useState<'admins' | 'roles' | 'audit'>('admins');
  const [admins, setAdmins] = useState<any[]>([]);
  const [roles, setRoles] = useState<SaasRole[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [adminModal, setAdminModal] = useState<any>(null);
  const [roleModal, setRoleModal] = useState<any>(null);

  const canManageAdmins = currentAdmin.permissions.includes('*') || currentAdmin.permissions.includes('admins.manage');

  const load = async () => {
    try {
      const requests: Promise<any>[] = [saasApi.getAuditLogs({ search: auditSearch })];
      if (currentAdmin.permissions.includes('*') || currentAdmin.permissions.includes('admins.view')) {
        requests.push(saasApi.getAdmins(), saasApi.getRoles());
      }
      const res = await Promise.all(requests);
      setAuditLogs(res[0]?.logs || []);
      if (res[1]) setAdmins(res[1].admins || []);
      if (res[2]) setRoles(res[2].roles || []);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load security data' });
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">SaaS Administrators, RBAC Roles & Audit Trail</h2>
        <p className="text-xs text-slate-500 mt-0.5">Enforce server-side role permissions across platform operators and audit all control-plane actions.</p>
      </div>

      {banner && (
        <div className={`p-3.5 rounded-lg border text-xs flex justify-between ${banner.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      <div className="flex items-center justify-between border-b border-slate-200">
        <div className="flex items-center gap-1">
          {[
            { id: 'admins', label: `SaaS Admins (${admins.length})` },
            { id: 'roles', label: `RBAC Roles (${roles.length})` },
            { id: 'audit', label: `Audit Logs (${auditLogs.length})` }
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`px-4 py-2.5 text-xs font-semibold border-b-2 ${tab === t.id ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {canManageAdmins && tab === 'admins' && (
          <button
            onClick={() => setAdminModal({ name: '', email: '', password: '', roleId: roles[0]?.id || 'role-ops-manager', phone: '', status: 'ACTIVE' })}
            className="mb-1.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Add Admin
          </button>
        )}
        {canManageAdmins && tab === 'roles' && (
          <button
            onClick={() => setRoleModal({ name: '', description: '', permissions: ['dashboard.view', 'organizations.view'] })}
            className="mb-1.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Create Role
          </button>
        )}
      </div>

      {tab === 'admins' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                <th className="py-3 px-4">Administrator</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Last Login</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {admins.map(a => (
                <tr key={a.id}>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{a.name}</div>
                    <div className="text-[11px] text-slate-500">{a.email}</div>
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-800">{a.role_name}</td>
                  <td className="py-3 px-4"><StatusTag status={a.status} /></td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-500">{a.last_login_at ? String(a.last_login_at).slice(0, 19).replace('T', ' ') : 'Never'}</td>
                  <td className="py-3 px-4 text-right">
                    {canManageAdmins && (
                      <div className="inline-flex gap-1">
                        <button onClick={() => setAdminModal({ ...a, roleId: a.role_id, password: '' })} className="p-1.5 border border-slate-200 rounded hover:bg-slate-100">
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {a.id !== currentAdmin.id && (
                          <button
                            onClick={async () => { await saasApi.deleteAdmin(a.id); load(); }}
                            className="p-1.5 border border-slate-200 rounded hover:bg-rose-50 text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'roles' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roles.map(r => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-slate-700" />
                    <span>{r.name}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">{r.description}</div>
                </div>
                {canManageAdmins && r.id !== 'role-super-admin' && (
                  <button onClick={() => setRoleModal({ ...r })} className="p-1.5 border border-slate-200 rounded hover:bg-slate-100">
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                {r.permissions.map(p => (
                  <span key={p} className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono text-[10px] text-slate-700">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={auditSearch}
                onChange={e => setAuditSearch(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && load()}
                placeholder="Filter audit trail by actor, action, or summary..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              />
            </div>
            <button onClick={load} className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg">Search</button>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map(log => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">{String(log.created_at).slice(0, 19).replace('T', ' ')}</td>
                    <td className="py-2.5 px-4 text-slate-800 whitespace-nowrap">{log.actor_email}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-800 whitespace-nowrap">{log.action}</td>
                    <td className="py-2.5 px-4 text-slate-600">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Admin Create/Edit Modal */}
      {adminModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">{adminModal.id ? 'Edit SaaS Admin' : 'Create SaaS Admin'}</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                try {
                  if (adminModal.id) {
                    await saasApi.updateAdmin(adminModal.id, adminModal);
                  } else {
                    await saasApi.createAdmin(adminModal);
                  }
                  setAdminModal(null);
                  setBanner({ type: 'success', text: 'Administrator saved.' });
                  load();
                } catch (err: any) {
                  setBanner({ type: 'error', text: err?.message || 'Save failed' });
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                <input required value={adminModal.name} onChange={e => setAdminModal({ ...adminModal, name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input type="email" required disabled={Boolean(adminModal.id)} value={adminModal.email} onChange={e => setAdminModal({ ...adminModal, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-100" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">RBAC Role</label>
                <select value={adminModal.roleId} onChange={e => setAdminModal({ ...adminModal, roleId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
              {adminModal.id && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Account Status</label>
                  <select value={adminModal.status} onChange={e => setAdminModal({ ...adminModal, status: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="ACTIVE">Active</option>
                    <option value="DISABLED">Disabled</option>
                    <option value="LOCKED">Locked</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{adminModal.id ? 'Reset Password (Optional)' : 'Password * (min 8 chars)'}</label>
                <input type="password" required={!adminModal.id} minLength={adminModal.id ? 0 : 8} value={adminModal.password || ''} onChange={e => setAdminModal({ ...adminModal, password: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setAdminModal(null)} className="px-3 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Role Modal */}
      {roleModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 text-xs max-h-[85vh] overflow-y-auto">
            <h3 className="text-sm font-bold text-slate-900">{roleModal.id ? `Edit Role: ${roleModal.name}` : 'Create RBAC Role'}</h3>
            <form
              onSubmit={async e => {
                e.preventDefault();
                if (roleModal.id) await saasApi.updateRole(roleModal.id, roleModal);
                else await saasApi.createRole(roleModal);
                setRoleModal(null);
                load();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Role Name</label>
                <input required disabled={Boolean(roleModal.is_system)} value={roleModal.name} onChange={e => setRoleModal({ ...roleModal, name: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-100" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <input value={roleModal.description || ''} onChange={e => setRoleModal({ ...roleModal, description: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-2">Permissions</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {SAAS_PERMISSION_KEYS.map(pk => {
                    const checked = (roleModal.permissions || []).includes(pk);
                    return (
                      <label key={pk} className="flex items-center gap-2 cursor-pointer p-1.5 border border-slate-200 rounded">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? roleModal.permissions.filter((x: string) => x !== pk)
                              : [...roleModal.permissions, pk];
                            setRoleModal({ ...roleModal, permissions: next });
                          }}
                        />
                        <span className="font-mono text-[11px]">{pk}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRoleModal(null)} className="px-3 py-2 border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold">Save Role</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
