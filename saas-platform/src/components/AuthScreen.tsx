import React, { useState } from 'react';
import { Sun, ShieldCheck, Database, AlertTriangle, Lock, ArrowRight } from 'lucide-react';
import { saasApi, setCsrfToken } from '../services/saasApi';
import { SaasAdmin } from '../types/saas';

interface AuthScreenProps {
  dbConnected: boolean;
  dbError?: string | null;
  needsBootstrap: boolean;
  onAuthenticated: (admin: SaasAdmin) => void;
  onRetryStatus: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  dbConnected,
  dbError,
  needsBootstrap,
  onAuthenticated,
  onRetryStatus
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (needsBootstrap && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = needsBootstrap
        ? await saasApi.bootstrapAdmin({ name, email, password })
        : await saasApi.login({ email, password });

      if (res.csrfToken) setCsrfToken(res.csrfToken);
      if (res.admin) onAuthenticated(res.admin);
    } catch (err: any) {
      setError(err?.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-7">
        <div className="flex items-center gap-3 pb-5 border-b border-slate-200">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-amber-400 flex items-center justify-center">
            <Sun className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">SolarPulse SaaS Control</h1>
            <p className="text-xs text-slate-500">Multi-Tenant Rejoy Solar ERP Governance Console</p>
          </div>
        </div>

        {!dbConnected ? (
          <div className="mt-5 space-y-4">
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg">
              <div className="flex items-center gap-2 text-rose-800 font-semibold text-sm">
                <Database className="w-4 h-4" />
                MySQL 8 Control Database Offline
              </div>
              <p className="text-xs text-rose-700 mt-1.5 leading-relaxed">
                {dbError || 'Control plane database connection is unavailable. Configure SAAS_DB_HOST, SAAS_DB_USER, SAAS_DB_PASS, and SAAS_DB_NAME in .env and ensure MySQL 8 is running.'}
              </p>
            </div>
            <button
              onClick={onRetryStatus}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors"
            >
              Retry MySQL Connection
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {needsBootstrap ? (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">First-Run Super Admin Initialization</div>
                  <div className="text-amber-800 mt-0.5">
                    Create your master platform administrator account in MySQL. Once created, public registration is permanently locked.
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="flex items-center gap-1.5 font-medium text-slate-700">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  Super Admin Sign In
                </span>
                <span className="font-mono text-[11px] text-emerald-700">MySQL Session Active</span>
              </div>
            )}

            {error && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {needsBootstrap && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Platform Administrator"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Administrator Email</label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="admin@solarpulse.cloud"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={needsBootstrap ? 8 : 1}
                autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={needsBootstrap ? 'Minimum 8 characters' : 'Enter your password'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {needsBootstrap && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors"
            >
              <span>{loading ? 'Authenticating...' : needsBootstrap ? 'Initialize Super Admin' : 'Sign In to Control Plane'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}
      </div>
      <div className="mt-4 text-[11px] text-slate-400 font-mono">
        HttpOnly Cookie + CSRF + MySQL Session Persistence
      </div>
    </div>
  );
};
