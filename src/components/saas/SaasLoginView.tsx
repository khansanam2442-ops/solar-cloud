import React, { useState, useEffect, useCallback } from 'react';
import {
  Sun,
  ShieldCheck,
  Lock,
  Mail,
  User,
  Phone,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Globe,
  ExternalLink,
  Layers,
  RefreshCw,
  Database
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { SaasOwner } from './SaasTypes';

interface SaasLoginViewProps {
  mainDomain: string;
  initialized?: boolean;
  allowPublicRegistration?: boolean;
  onAuthenticated: (owner: SaasOwner, token: string) => void;
  onRetryInit?: () => Promise<void> | void;
}

type InitState = 'checking' | 'setup_required' | 'initialized' | 'error';

export const SaasLoginView: React.FC<SaasLoginViewProps> = ({
  mainDomain,
  initialized: portalInitialized,
  allowPublicRegistration: portalAllowReg,
  onAuthenticated,
  onRetryInit
}) => {
  const initialFromPortal: InitState =
    portalInitialized === false || portalAllowReg === true
      ? 'setup_required'
      : portalInitialized === true
        ? 'initialized'
        : 'checking';

  const [initState, setInitState] = useState<InitState>(initialFromPortal);
  const [statusError, setStatusError] = useState<{ message: string; code?: string } | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const checkInitStatus = useCallback(async () => {
    setInitState('checking');
    setStatusError(null);
    try {
      const status = await apiClient.getSaasInitStatus();
      if (!status.dbConnected) {
        setInitState('error');
        setStatusError({
          code: 'DB_UNAVAILABLE',
          message: 'MySQL database connection is unavailable. Cannot determine platform initialization state.'
        });
        return;
      }
      if (!status.initialized || status.allowPublicRegistration) {
        setInitState('setup_required');
      } else {
        setInitState('initialized');
      }
    } catch (err: any) {
      setInitState('error');
      setStatusError({
        code: err?.code || 'INIT_STATUS_FAILED',
        message: err?.message || 'Unable to verify Platform Super Administrator initialization status.'
      });
    }
  }, []);

  useEffect(() => {
    void checkInitStatus();
  }, [checkInitStatus]);

  const handleRetry = async () => {
    setErrorMessage(null);
    await checkInitStatus();
    if (onRetryInit) {
      await onRetryInit();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (initState === 'error' || initState === 'checking') {
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password;

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (!cleanPassword) {
      setErrorMessage('Password is required.');
      return;
    }

    if (initState === 'setup_required') {
      if (name.trim().length < 2) {
        setErrorMessage('Full name (minimum 2 characters) is required to initialize Platform Super Administrator.');
        return;
      }
      if (cleanPassword.length < 8) {
        setErrorMessage('Super Administrator password must be at least 8 characters long.');
        return;
      }
      if (cleanPassword !== confirmPassword) {
        setErrorMessage('Password confirmation does not match.');
        return;
      }

      setIsSubmitting(true);
      try {
        const res = await apiClient.initializeSaasOwner({
          name: name.trim(),
          email: cleanEmail,
          password: cleanPassword,
          confirmPassword,
          phone: phone.trim()
        });
        onAuthenticated(res.owner, res.token);
      } catch (err: any) {
        if (err?.code === 'ALREADY_INITIALIZED' || err?.status === 403) {
          setErrorMessage(err.message || 'Platform Super Administrator already exists. Switching to Sign In.');
          await checkInitStatus();
        } else {
          setErrorMessage(err?.message || 'Failed to initialize Platform Super Administrator.');
        }
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.loginSaasOwner(cleanEmail, cleanPassword);
      onAuthenticated(res.owner, res.token);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Invalid SaaS Owner credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 flex flex-col justify-center items-center px-4 py-8 relative overflow-hidden">
      <div className="absolute -top-40 -left-40 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-indigo-500/15 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md relative z-10">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-400 text-slate-950 shadow-xl shadow-amber-500/20 mb-3">
            <Sun className="w-8 h-8" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 text-[11px] font-bold tracking-wide uppercase mb-2 ml-2">
            <Layers className="w-3.5 h-3.5" />
            <span>Central SaaS Owner Portal</span>
          </div>
          <h1 className="text-2xl font-black text-white tracking-tight">Solar Urja ERP SaaS</h1>
          <p className="text-xs text-slate-400 mt-1 font-medium">
            {initState === 'setup_required'
              ? 'First-time setup: Initialize Platform Super Administrator'
              : initState === 'error'
                ? 'Platform Verification Error — Database Connection Required'
                : `Multi-Tenant Control Plane • ${mainDomain}`}
          </p>
        </div>

        <div className="bg-white rounded-3xl p-6 sm:p-8 shadow-2xl border border-slate-100 text-slate-900">
          {initState === 'checking' && (
            <div className="py-10 flex flex-col items-center justify-center text-center gap-3">
              <div className="w-8 h-8 border-3 border-amber-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs font-bold text-slate-700">Verifying MySQL Platform Initialization Status...</p>
              <p className="text-[11px] text-slate-400">Checking Platform Super Administrator records on backend</p>
            </div>
          )}

          {initState === 'error' && (
            <div className="space-y-4">
              <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-900">
                <Database className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1 min-w-0">
                  <p className="font-bold text-rose-950">
                    Unable to Check Platform Setup Status ({statusError?.code || 'ERROR'})
                  </p>
                  <p className="text-rose-800 leading-relaxed break-words">
                    {statusError?.message ||
                      'Backend API or MySQL connection is currently unreachable. First-time setup cannot proceed safely until MySQL responds.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRetry}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl shadow-md transition-all cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry Initialization Check</span>
              </button>
            </div>
          )}

          {(initState === 'setup_required' || initState === 'initialized') && (
            <>
              {initState === 'setup_required' && (
                <div className="mb-5 p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-950">
                  <p className="font-bold">First-time setup: Initialize Platform Super Administrator</p>
                  <p className="text-[11px] text-amber-800 mt-1 leading-relaxed">
                    No Platform Super Administrator exists in MySQL yet. Create the primary Super Administrator account below to lock public setup and manage tenants.
                  </p>
                </div>
              )}

              {errorMessage && (
                <div className="mb-4 p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-2.5 text-xs text-rose-800">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p className="font-semibold flex-1">{errorMessage}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {initState === 'setup_required' && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">Super Administrator Full Name</label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                        <input
                          type="text"
                          required
                          autoFocus
                          minLength={2}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Vikram Mehta"
                          className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-medium"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">Phone (Optional)</label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+91 98250 00000"
                          className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-medium"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Super Administrator Email</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type="email"
                      required
                      autoFocus={initState === 'initialized'}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={`owner@${mainDomain}`}
                      className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-medium"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={initState === 'setup_required' ? 8 : undefined}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={initState === 'setup_required' ? 'Minimum 8 characters' : '••••••••••••'}
                      className="w-full pl-10 pr-16 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{showPassword ? 'Hide' : 'Show'}</span>
                    </button>
                  </div>
                </div>

                {initState === 'setup_required' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Confirm Password</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-medium"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full mt-2 flex items-center justify-center gap-2 py-3 px-4 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 text-xs font-bold rounded-xl shadow-lg shadow-amber-500/20 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? (
                    <div className="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>
                        {initState === 'setup_required'
                          ? 'Initialize Super Administrator & Enter Portal'
                          : 'Sign In to SaaS Portal'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </>
          )}

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span className="flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>Client ERP Portal?</span>
            </span>
            <a
              href="?tenant=default"
              className="inline-flex items-center gap-1 font-bold text-amber-700 hover:text-amber-800"
            >
              <span>Open Default Tenant ERP</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        <div className="text-center mt-5 text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
          <span>Isolated SaaS Control Plane • Strict Cross-Tenant Enforcement</span>
        </div>
      </div>
    </div>
  );
};
