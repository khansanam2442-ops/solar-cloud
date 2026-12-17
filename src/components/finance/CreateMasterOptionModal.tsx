import React, { useState, useEffect, useRef } from 'react';
import { X, Plus, Loader2, AlertCircle } from 'lucide-react';
import {
  FinanceMasterOption,
  FinanceMasterOptionGroup
} from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import { isOverdraftName } from './accountingUtils';

interface CreateMasterOptionModalProps {
  isOpen: boolean;
  optionGroup: FinanceMasterOptionGroup;
  onClose: () => void;
  onCreated: (created: FinanceMasterOption) => void;
}

const GROUP_TITLES: Record<FinanceMasterOptionGroup, { title: string; subtitle: string; placeholder: string; codeHint: string }> = {
  ACCOUNT_TYPE: {
    title: 'Create New Account Type',
    subtitle: 'Add a custom Chart of Accounts classification stored in MySQL.',
    placeholder: 'e.g. Fixed Deposit, Contra Asset, Operating Lease',
    codeHint: 'e.g. FIXED_DEPOSIT'
  },
  REGISTER_TYPE: {
    title: 'Add New Register Type',
    subtitle: 'Add a reusable treasury register type (e.g. Corporate Card, Escrow, UPI Wallet).',
    placeholder: 'e.g. Corporate Credit Card, Escrow Account',
    codeHint: 'e.g. CREDIT_CARD'
  },
  ENTRY_TYPE: {
    title: 'Add New Entry Type',
    subtitle: 'Create an expense or reimbursement classification stored in MySQL.',
    placeholder: 'e.g. Site Advance, Utility Voucher, Imprest Claim',
    codeHint: 'e.g. SITE_ADVANCE'
  },
  ASSET_CATEGORY: {
    title: 'Create New Asset Category',
    subtitle: 'Add a fixed asset category for capitalization and depreciation tracking.',
    placeholder: 'e.g. Solar Drones & Thermography, Transformers',
    codeHint: 'e.g. SOLAR_DRONES'
  }
};

const toSuggestedCode = (val: string): string =>
  val
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

export const CreateMasterOptionModal: React.FC<CreateMasterOptionModalProps> = ({
  isOpen,
  optionGroup,
  onClose,
  onCreated
}) => {
  const [label, setLabel] = useState('');
  const [code, setCode] = useState('');
  const [codeEditedManually, setCodeEditedManually] = useState(false);

  // ACCOUNT_TYPE metadata
  const [baseGroup, setBaseGroup] = useState<'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE'>('EXPENSE');
  const [normalBalance, setNormalBalance] = useState<'DEBIT' | 'CREDIT'>('DEBIT');

  // REGISTER_TYPE metadata
  const [baseBehavior, setBaseBehavior] = useState<'BANK' | 'CASH' | 'OVERDRAFT'>('BANK');

  // ENTRY_TYPE metadata
  const [requiresEmployee, setRequiresEmployee] = useState(false);
  const [requireApproval, setRequireApproval] = useState(true);

  // ASSET_CATEGORY metadata
  const [description, setDescription] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLabel('');
    setCode('');
    setCodeEditedManually(false);
    setBaseGroup('EXPENSE');
    setNormalBalance('DEBIT');
    setBaseBehavior('BANK');
    setRequiresEmployee(false);
    setRequireApproval(true);
    setDescription('');
    setErrorMsg(null);
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [isOpen, optionGroup]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  const metaConfig = GROUP_TITLES[optionGroup];

  const handleLabelChange = (val: string) => {
    setLabel(val);
    if (!codeEditedManually) {
      setCode(toSuggestedCode(val));
    }
    if (isOverdraftName(val)) {
      if (optionGroup === 'REGISTER_TYPE') {
        setBaseBehavior('OVERDRAFT');
      } else if (optionGroup === 'ACCOUNT_TYPE') {
        setBaseGroup('LIABILITY');
        setNormalBalance('CREDIT');
      }
    }
    if (errorMsg) setErrorMsg(null);
  };

  const handleBaseGroupChange = (nextGroup: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE') => {
    setBaseGroup(nextGroup);
    setNormalBalance(nextGroup === 'ASSET' || nextGroup === 'EXPENSE' ? 'DEBIT' : 'CREDIT');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const trimmedLabel = label.trim().replace(/\s+/g, ' ');
    if (!trimmedLabel || trimmedLabel.length < 2) {
      setErrorMsg('Please enter a name (at least 2 characters).');
      return;
    }

    const finalCode = toSuggestedCode(code || trimmedLabel);
    if (!finalCode || !/^[A-Z0-9][A-Z0-9_]*$/.test(finalCode)) {
      setErrorMsg('Please provide a valid alphanumeric name or code.');
      return;
    }

    const indicatesOverdraft = isOverdraftName(trimmedLabel) || isOverdraftName(finalCode.replace(/_/g, ' '));

    if (optionGroup === 'ACCOUNT_TYPE' && indicatesOverdraft && baseGroup !== 'LIABILITY') {
      setErrorMsg('Overdraft account types must belong to Financial Statement Group "Liability" with Credit normal balance.');
      return;
    }
    if (optionGroup === 'REGISTER_TYPE' && indicatesOverdraft && baseBehavior !== 'OVERDRAFT') {
      setErrorMsg('Overdraft register types must use Register Behavior "Overdraft / OD Facility (Liabilities → Loans & Borrowings)".');
      return;
    }

    let metadata: Record<string, any> = {};
    if (optionGroup === 'ACCOUNT_TYPE') {
      metadata = { baseGroup, normalBalance };
    } else if (optionGroup === 'REGISTER_TYPE') {
      metadata =
        baseBehavior === 'OVERDRAFT'
          ? { baseBehavior: 'OVERDRAFT', accountGroup: 'LIABILITY', coaSubType: 'Loans & Borrowings' }
          : { baseBehavior };
    } else if (optionGroup === 'ENTRY_TYPE') {
      metadata = { requiresEmployee, requireApproval };
    } else if (optionGroup === 'ASSET_CATEGORY') {
      metadata = { description: description.trim() };
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const created = await apiClient.createAccountingMasterOption({
        optionGroup,
        label: trimmedLabel,
        code: finalCode,
        metadata
      });
      onCreated(created);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save new master option.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={e => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-master-option-title"
        className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-2xl space-y-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="create-master-option-title" className="text-base font-bold text-slate-900">
              {metaConfig.title}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{metaConfig.subtitle}</p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close modal"
            className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Name / Label <span className="text-red-500">*</span>
            </label>
            <input
              ref={inputRef}
              type="text"
              required
              maxLength={100}
              value={label}
              onChange={e => handleLabelChange(e.target.value)}
              placeholder={metaConfig.placeholder}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>

          {optionGroup !== 'ASSET_CATEGORY' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                System Code <span className="text-slate-400 font-normal">(Auto-formatted)</span>
              </label>
              <input
                type="text"
                maxLength={60}
                value={code}
                onChange={e => {
                  setCodeEditedManually(true);
                  setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'));
                }}
                placeholder={metaConfig.codeHint}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          )}

          {optionGroup === 'ACCOUNT_TYPE' && (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Financial Statement Group <span className="text-red-500">*</span>
                </label>
                <select
                  value={baseGroup}
                  onChange={e => handleBaseGroupChange(e.target.value as any)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium bg-white"
                >
                  <option value="ASSET">Asset (Balance Sheet)</option>
                  <option value="LIABILITY">Liability (Balance Sheet)</option>
                  <option value="EQUITY">Equity (Balance Sheet)</option>
                  <option value="REVENUE">Revenue (P&L)</option>
                  <option value="EXPENSE">Expense (P&L)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Normal Balance <span className="text-red-500">*</span>
                </label>
                <select
                  value={normalBalance}
                  onChange={e => setNormalBalance(e.target.value as 'DEBIT' | 'CREDIT')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-medium bg-white"
                >
                  <option value="DEBIT">Debit (Dr)</option>
                  <option value="CREDIT">Credit (Cr)</option>
                </select>
              </div>
            </div>
          )}

          {optionGroup === 'REGISTER_TYPE' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Register Behavior <span className="text-red-500">*</span>
              </label>
              <select
                value={baseBehavior}
                onChange={e => {
                  const val = e.target.value;
                  setBaseBehavior(val === 'CASH' ? 'CASH' : val === 'OVERDRAFT' ? 'OVERDRAFT' : 'BANK');
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
              >
                <option value="BANK">Bank / Electronic Asset (Includes Bank, Account #, IFSC fields)</option>
                <option value="CASH">Cash Drawer / Petty Vault Asset (Physical cash register)</option>
                <option value="OVERDRAFT">Overdraft / OD Facility (Liabilities → Loans &amp; Borrowings)</option>
              </select>
              {baseBehavior === 'OVERDRAFT' && (
                <p className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  Accounts of this type automatically classify under Liabilities → Loans &amp; Borrowings (Credit normal balance).
                </p>
              )}
            </div>
          )}

          {optionGroup === 'ENTRY_TYPE' && (
            <div className="space-y-2.5 pt-1 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requiresEmployee}
                  onChange={e => setRequiresEmployee(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>
                  <strong className="text-slate-900">Requires Employee Selection</strong>
                  <span className="block text-[11px] text-slate-500">
                    Links entries of this type to a staff member instead of a generic vendor/payee.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={e => setRequireApproval(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>
                  <strong className="text-slate-900">Require Finance Approval Before Payment</strong>
                  <span className="block text-[11px] text-slate-500">
                    Starts entries in Pending Approval state before ledger disbursement.
                  </span>
                </span>
              </label>
            </div>
          )}

          {optionGroup === 'ASSET_CATEGORY' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Notes / Description <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <input
                type="text"
                maxLength={200}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Optional asset class description..."
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-xl font-medium disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !label.trim()}
              className="px-4 py-2 text-sm bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Create & Select</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
