import React, { useEffect, useState } from 'react';
import { Database, RefreshCw, Download, RotateCcw, Play, HardDrive, X } from 'lucide-react';
import { saasApi } from '../services/saasApi';
import { StatusTag } from './StatusTag';

export const DbOperationsView: React.FC = () => {
  const [health, setHealth] = useState<any>(null);
  const [backups, setBackups] = useState<any[]>([]);
  const [migrationLogs, setMigrationLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [liveProbing, setLiveProbing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [migName, setMigName] = useState('');
  const [migSql, setMigSql] = useState('');
  const [runningMig, setRunningMig] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<any>(null);

  const load = async (live = false) => {
    if (live) setLiveProbing(true);
    else setLoading(true);
    try {
      const [h, b, m] = await Promise.all([
        saasApi.getDbHealth(live),
        saasApi.getBackups(),
        saasApi.getMigrationLogs()
      ]);
      setHealth(h);
      setBackups(b.backups || []);
      setMigrationLogs(m.logs || []);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load DB diagnostics' });
    } finally {
      setLoading(false);
      setLiveProbing(false);
    }
  };

  useEffect(() => {
    load(false);
  }, []);

  const handleRunMigration = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningMig(true);
    setBanner(null);
    try {
      const res = await saasApi.runMigration({ migrationName: migName, sql: migSql });
      const ok = (res.results || []).filter((r: any) => r.status === 'APPLIED').length;
      const fail = (res.results || []).length - ok;
      setBanner({
        type: fail === 0 ? 'success' : 'error',
        text: `Migration "${migName}" finished: ${ok} applied, ${fail} failed.`
      });
      setMigName('');
      setMigSql('');
      await load(false);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Migration failed' });
    } finally {
      setRunningMig(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Database Health, Backups & Migrations</h2>
          <p className="text-xs text-slate-500 mt-0.5">Monitor isolated tenant MySQL 8 databases, take SQL snapshots, restore backups, and roll out schema updates.</p>
        </div>
        <button
          onClick={() => load(true)}
          disabled={liveProbing}
          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${liveProbing ? 'animate-spin' : ''}`} />
          <span>{liveProbing ? 'Probing All Tenant DBs...' : 'Run Live Health Probe'}</span>
        </button>
      </div>

      {banner && (
        <div className={`p-3.5 rounded-lg border text-xs flex justify-between ${banner.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          <span>{banner.text}</span>
          <button onClick={() => setBanner(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Control DB Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center">
            <HardDrive className="w-4 h-4 text-slate-700" />
          </div>
          <div>
            <div className="font-bold text-slate-900">Central Control Database ({health?.controlDb?.database || 'solar_saas_control'})</div>
            <div className="font-mono text-[11px] text-slate-500">
              {health?.controlDb?.host}:{health?.controlDb?.port} · Schema Verified: {String(Boolean(health?.controlDb?.schemaVerified))}
            </div>
          </div>
        </div>
        <StatusTag status={health?.controlDb?.connected ? 'HEALTHY' : 'ERROR'} />
      </div>

      {/* Tenant Health Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 font-semibold text-xs text-slate-800">
          Isolated Tenant MySQL Databases ({health?.tenants?.length || 0})
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <th className="py-2.5 px-4">Organization</th>
              <th className="py-2.5 px-4">MySQL Database</th>
              <th className="py-2.5 px-4">Tables / Storage</th>
              <th className="py-2.5 px-4">Schema</th>
              <th className="py-2.5 px-4">DB Status</th>
              <th className="py-2.5 px-4 text-right">Snapshot</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(health?.tenants || []).map((t: any) => (
              <tr key={t.org_id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4 font-semibold text-slate-900">{t.org_name}</td>
                <td className="py-3 px-4 font-mono text-[11px] text-slate-700">
                  {t.db_name || '—'}
                  <span className="block text-slate-400">{t.db_host}:{t.db_port}</span>
                </td>
                <td className="py-3 px-4 tabular-nums text-slate-700">
                  {t.tables_count || 0} tables · {t.storage_used_mb || 0} / {t.max_storage_mb || 5120} MB
                </td>
                <td className="py-3 px-4 font-mono text-[11px] text-slate-500">{t.schema_version || 'base'}</td>
                <td className="py-3 px-4"><StatusTag status={t.connection_status || 'UNKNOWN'} /></td>
                <td className="py-3 px-4 text-right">
                  {t.db_name && (
                    <button
                      onClick={async () => {
                        try {
                          const r = await saasApi.createBackup(t.org_id);
                          setBanner({ type: 'success', text: `Backup "${r.backup.backupName}" captured (${r.backup.rowsCount} rows).` });
                          load(false);
                        } catch (err: any) {
                          setBanner({ type: 'error', text: err?.message || 'Backup failed' });
                        }
                      }}
                      className="px-2.5 py-1 border border-slate-300 rounded text-[11px] font-medium hover:bg-slate-100 inline-flex items-center gap-1"
                    >
                      <Database className="w-3 h-3" /> Backup Now
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!loading && (health?.tenants || []).length === 0 && (
              <tr><td colSpan={6} className="py-6 text-center text-slate-400">No provisioned tenant databases yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Backups & Migration Runner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Tenant SQL Backup Snapshots</h3>
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto text-xs">
            {backups.length === 0 ? (
              <div className="py-6 text-center text-slate-400">No snapshots captured yet.</div>
            ) : (
              backups.map(b => (
                <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-800 truncate">{b.backup_name}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {b.org_name} · {b.tables_count} tables · {b.rows_count} rows · {Math.round((b.size_bytes || 0) / 1024)} KB
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={`/api/backups/${b.id}/download`}
                      download={b.backup_name}
                      className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                      title="Download SQL"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      onClick={() => setConfirmRestore(b)}
                      className="p-1.5 border border-amber-300 bg-amber-50 rounded hover:bg-amber-100 text-amber-800"
                      title="Restore Snapshot"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Fleet SQL Schema Migration Runner</h3>
          <form onSubmit={handleRunMigration} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Migration Name / Version *</label>
              <input required value={migName} onChange={e => setMigName(e.target.value)} placeholder="2026_11_add_net_metering_col" className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">SQL Statement(s) for All Active Tenant DBs *</label>
              <textarea required rows={4} value={migSql} onChange={e => setMigSql(e.target.value)} placeholder="ALTER TABLE solar_projects ADD COLUMN IF NOT EXISTS net_meter_no VARCHAR(64);" className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
            </div>
            <button
              type="submit"
              disabled={runningMig}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold rounded-lg inline-flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningMig ? 'Executing Across Fleet...' : 'Execute Migration'}</span>
            </button>
          </form>

          {migrationLogs.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-200">
              <div className="text-[11px] font-semibold text-slate-500 uppercase mb-2">Recent Migration Runs</div>
              <div className="max-h-36 overflow-y-auto space-y-1.5 text-xs">
                {migrationLogs.slice(0, 10).map(m => (
                  <div key={m.id} className="flex items-center justify-between text-[11px]">
                    <span className="font-mono text-slate-700 truncate">{m.org_name}: {m.migration_name}</span>
                    <StatusTag status={m.status} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {confirmRestore && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Restore Tenant Database?</h3>
            <p className="text-xs text-slate-600">
              Restoring <span className="font-mono">{confirmRestore.backup_name}</span> will overwrite current tables in <strong>{confirmRestore.org_name}</strong>.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmRestore(null)} className="px-3 py-2 border border-slate-300 rounded-lg text-xs">Cancel</button>
              <button
                onClick={async () => {
                  try {
                    const r = await saasApi.restoreBackup(confirmRestore.org_id, confirmRestore.id);
                    setBanner({ type: 'success', text: `Restored snapshot in ${r.durationMs}ms.` });
                    setConfirmRestore(null);
                  } catch (err: any) {
                    setBanner({ type: 'error', text: err?.message || 'Restore failed' });
                  }
                }}
                className="px-4 py-2 bg-amber-600 text-white rounded-lg text-xs font-semibold"
              >
                Confirm Restore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
