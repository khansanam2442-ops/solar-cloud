import React, { useState, useEffect } from 'react';
import { Creditor } from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import { X, UserCheck, Loader2, AlertCircle, ShieldCheck } from 'lucide-react';

interface QuickCreditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (creditor: Creditor) => void;
  initialQuery?: string;
}

const CREDITOR_TYPES = [
  'Service Provider',
  'Individual / Contractor',
  'Utility / Government',
  'Landlord / Lessor',
  'Supplier / Payee',
  'Financial Institution',
  'Other'
];

export const QuickCreditorModal: React.FC<QuickCreditorModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  initialQuery = ''
}) => {
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [creditorType, setCreditorType] = useState('Service Provider');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = (initialQuery || '').trim();
    const digitsOnly = trimmed.replace(/[\s+\-()]/g, '');
    const looksLikeEmail = trimmed.includes('@');
    const looksLikePhone = !looksLikeEmail && /^\d{6,15}$/.test(digitsOnly);

    setName(looksLikePhone || looksLikeEmail ? '' : trimmed);
    setCompanyName(looksLikePhone || looksLikeEmail ? '' : trimmed);
    setCreditorType('Service Provider');
    setContactPerson('');
    setPhone(looksLikePhone ? trimmed : '');
    setEmail(looksLikeEmail ? trimmed : '');
    setPanNumber('');
    setGstNumber('');
    setAddress('');
    setNotes('');
    setErrorMsg(null);
  }, [isOpen, initialQuery]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);

    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();
    const trimmedPan = panNumber.trim().toUpperCase().replace(/\s+/g, '');
    const trimmedGst = gstNumber.trim().toUpperCase().replace(/\s+/g, '');

    if (!trimmedName || trimmedName.length < 2) {
      setErrorMsg('Creditor / Payee Name is required (at least 2 characters).');
      return;
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (trimmedPan && !/^[A-Z0-9]{10}$/.test(trimmedPan)) {
      setErrorMsg('PAN number must be 10 alphanumeric characters (leave blank if unavailable).');
      return;
    }
    if (trimmedGst && !/^[A-Z0-9]{15}$/.test(trimmedGst)) {
      setErrorMsg('GSTIN must be 15 alphanumeric characters (leave blank if unregistered).');
      return;
    }

    setIsSaving(true);
    try {
      const created = await apiClient.createAccountingCreditor({
        name: trimmedName,
        companyName: companyName.trim() || trimmedName,
        creditorType,
        contactPerson: contactPerson.trim() || trimmedName,
        phone: trimmedPhone,
        email: trimmedEmail,
        panNumber: trimmedPan,
        gstNumber: trimmedGst,
        address: address.trim(),
        notes: notes.trim()
      });
      onCreated(created);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save creditor to MySQL database.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden my-auto">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Create New Creditor / Payee
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Saves permanently to MySQL &amp; selects automatically for this expense
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close creditor modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-start gap-2 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Creditor / Payee Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => {
                  const val = e.target.value;
                  setName(val);
                  if (!companyName || companyName === name) {
                    setCompanyName(val);
                  }
                }}
                placeholder="e.g. Patel Crane Services"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Creditor Type
              </label>
              <select
                value={creditorType}
                onChange={e => setCreditorType(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              >
                {CREDITOR_TYPES.map(ct => (
                  <option key={ct} value={ct}>
                    {ct}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                value={contactPerson}
                onChange={e => setContactPerson(e.target.value)}
                placeholder="e.g. Suresh Patel"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Mobile Number
              </label>
              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="e.g. 9825012345"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="accounts@creditor.com"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Legal / Trade Name
              </label>
              <input
                type="text"
                value={companyName}
                onChange={e => setCompanyName(e.target.value)}
                placeholder="Optional legal business name"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Tax &amp; TDS Compliance Details (Optional)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  PAN Number (10-Char, for TDS)
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={panNumber}
                  onChange={e => setPanNumber(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                  placeholder="ABCDE1234F"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono uppercase text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  GSTIN (15-Char)
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstNumber}
                  onChange={e => setGstNumber(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                  placeholder="24AABCU9603R1ZM"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono uppercase text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={e => setAddress(e.target.value)}
                placeholder="Street, City, State, PIN"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Optional service scope or remarks"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg shadow-sm disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving Creditor...
                </>
              ) : (
                <>
                  <UserCheck className="w-3.5 h-3.5" />
                  Save &amp; Select Creditor
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
