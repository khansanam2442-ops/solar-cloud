import React, { useState, useMemo } from 'react';
import {
  AccountingWorkspace,
  BankAccount,
  Creditor,
  Customer,
  SuspenseEntry,
  SuspenseStatus
} from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import { formatINR, formatDateIN, round2, downloadCsv } from './accountingUtils';
import { SearchableBankSelect } from '../common/SearchableBankSelect';
import { SearchableCustomerSelect } from '../common/SearchableCustomerSelect';
import { SearchableCreditorSelect } from '../common/SearchableCreditorSelect';
import {
  Plus,
  Search,
  CheckCircle2,
  Clock,
  ArrowRightLeft,
  Eye,
  X,
  AlertCircle,
  Loader2,
  Download,
  ExternalLink,
  ShieldAlert
} from 'lucide-react';

interface SuspenseRegisterPanelProps {
  workspace: AccountingWorkspace;
  customers?: Customer[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
  onOpenLedger: (accountId: string) => void;
  showToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const isBalanceSheetSettlementAccount = (
  accountType: string,
  masterOptions: AccountingWorkspace['masterOptions']
): boolean => {
  const norm = String(accountType || '').trim().toUpperCase();
  if (norm === 'REVENUE' || norm === 'EXPENSE') return false;
  if (norm === 'ASSET' || norm === 'LIABILITY' || norm === 'EQUITY') return true;
  const opt = (masterOptions || []).find(
    m => m.optionGroup === 'ACCOUNT_TYPE' && String(m.code || '').toUpperCase() === norm
  );
  const baseGroup = String(opt?.metadata?.baseGroup || '').toUpperCase();
  return baseGroup !== 'REVENUE' && baseGroup !== 'EXPENSE';
};

export const SuspenseRegisterPanel: React.FC<SuspenseRegisterPanelProps> = ({
  workspace,
  customers = [],
  canManage,
  onRefresh,
  onOpenLedger,
  showToast
}) => {
  const entries = useMemo(() => workspace.suspenseEntries || [], [workspace.suspenseEntries]);
  const suspenseAccountId = workspace.settings?.defaultSuspenseAccountId || 'acc-2400';
  const clearingAccountId = workspace.settings?.defaultSuspenseClearingAccountId || 'acc-1090';

  const suspenseLedgerBalance = useMemo(() => {
    const acc = workspace.accounts.find(a => a.id === suspenseAccountId || a.code === '2400');
    return round2(Number(acc?.currentBalance || 0));
  }, [workspace.accounts, suspenseAccountId]);

  const activeBanks = useMemo(
    () => (workspace.bankAccounts || []).filter(b => b.isActive),
    [workspace.bankAccounts]
  );

  const settlementAccounts = useMemo(() => {
    return (workspace.accounts || [])
      .filter(
        a =>
          a.isActive &&
          a.id !== suspenseAccountId &&
          a.id !== clearingAccountId &&
          a.code !== '2400' &&
          a.code !== '1090' &&
          isBalanceSheetSettlementAccount(a.accountType, workspace.masterOptions)
      )
      .sort((a, b) => {
        if (a.id === 'acc-2300') return -1;
        if (b.id === 'acc-2300') return 1;
        return a.code.localeCompare(b.code);
      });
  }, [workspace.accounts, workspace.masterOptions, suspenseAccountId, clearingAccountId]);

  const defaultSettlementAccountId = useMemo(() => {
    const preferred = settlementAccounts.find(a => a.id === 'acc-2300' || a.code === '2300');
    return preferred?.id || settlementAccounts[0]?.id || 'acc-2300';
  }, [settlementAccounts]);

  // Filters
  const [statusFilter, setStatusFilter] = useState<SuspenseStatus | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Record Unknown Receipt Modal State
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptForm, setReceiptForm] = useState({
    transactionDate: new Date().toISOString().slice(0, 10),
    amount: '',
    paymentReference: '',
    senderInfo: '',
    partyType: 'UNKNOWN' as 'UNKNOWN' | 'CUSTOMER' | 'CREDITOR' | 'OTHER',
    partyId: '',
    partyName: '',
    remarks: ''
  });

  // Verify & Transfer to Bank Modal State
  const [transferTarget, setTransferTarget] = useState<SuspenseEntry | null>(null);
  const [savingTransfer, setSavingTransfer] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferForm, setTransferForm] = useState({
    bankAccountId: '',
    amount: '',
    transferDate: new Date().toISOString().slice(0, 10),
    verifiedPartyType: 'OTHER' as 'CUSTOMER' | 'CREDITOR' | 'VENDOR' | 'OTHER',
    verifiedPartyId: '',
    verifiedPartyName: '',
    settlementAccountId: 'acc-2300',
    transactionReference: '',
    remarks: ''
  });

  // History / Details Modal State
  const [inspectedEntry, setInspectedEntry] = useState<SuspenseEntry | null>(null);

  const summary = useMemo(() => {
    let pendingRemaining = 0;
    let totalRecorded = 0;
    let totalTransferred = 0;
    let pendingCount = 0;
    let partialCount = 0;
    let resolvedCount = 0;
    let transferCount = 0;

    for (const e of entries) {
      totalRecorded = round2(totalRecorded + Number(e.amount || 0));
      totalTransferred = round2(totalTransferred + Number(e.transferredAmount || 0));
      pendingRemaining = round2(pendingRemaining + Number(e.remainingAmount || 0));
      transferCount += (e.transfers || []).length;
      if (e.status === 'RESOLVED') resolvedCount++;
      else if (e.status === 'PARTIALLY_RESOLVED') partialCount++;
      else pendingCount++;
    }

    return {
      pendingRemaining,
      totalRecorded,
      totalTransferred,
      pendingCount,
      partialCount,
      resolvedCount,
      transferCount
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter(e => {
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.suspenseNumber.toLowerCase().includes(q) ||
        (e.paymentReference || '').toLowerCase().includes(q) ||
        (e.senderInfo || '').toLowerCase().includes(q) ||
        (e.partyName || '').toLowerCase().includes(q) ||
        (e.remarks || '').toLowerCase().includes(q)
      );
    });
  }, [entries, statusFilter, searchQuery]);

  const openRecordModal = () => {
    setReceiptError(null);
    setReceiptForm({
      transactionDate: new Date().toISOString().slice(0, 10),
      amount: '',
      paymentReference: '',
      senderInfo: '',
      partyType: 'UNKNOWN',
      partyId: '',
      partyName: '',
      remarks: ''
    });
    setIsRecordModalOpen(true);
  };

  const openTransferModal = (entry: SuspenseEntry) => {
    setTransferError(null);
    const defaultPartyType: 'CUSTOMER' | 'CREDITOR' | 'VENDOR' | 'OTHER' =
      entry.partyType === 'CUSTOMER'
        ? 'CUSTOMER'
        : entry.partyType === 'CREDITOR'
          ? 'CREDITOR'
          : 'OTHER';
    const primaryBank = activeBanks.find(b => b.isPrimary) || activeBanks[0] || null;
    setTransferForm({
      bankAccountId: primaryBank?.id || '',
      amount: String(round2(entry.remainingAmount)),
      transferDate: new Date().toISOString().slice(0, 10),
      verifiedPartyType: defaultPartyType,
      verifiedPartyId: entry.partyId || '',
      verifiedPartyName: entry.partyName || entry.senderInfo || '',
      settlementAccountId: defaultSettlementAccountId,
      transactionReference: entry.paymentReference || '',
      remarks: ''
    });
    setTransferTarget(entry);
  };

  const handleSaveReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    setReceiptError(null);
    const amt = round2(Number(receiptForm.amount || 0));
    if (!Number.isFinite(amt) || amt <= 0) {
      setReceiptError('Enter a valid receipt amount greater than ₹0.');
      return;
    }
    setSavingReceipt(true);
    try {
      const created = await apiClient.recordSuspenseReceipt({
        transactionDate: receiptForm.transactionDate,
        amount: amt,
        paymentReference: receiptForm.paymentReference.trim(),
        senderInfo: receiptForm.senderInfo.trim(),
        partyType: receiptForm.partyType,
        partyId: receiptForm.partyId,
        partyName: receiptForm.partyName.trim(),
        remarks: receiptForm.remarks.trim()
      });
      setIsRecordModalOpen(false);
      await onRefresh();
      showToast(
        `Recorded unidentified receipt ${created?.suspenseNumber || ''} (${formatINR(amt)}) in Suspense Account.`,
        'success'
      );
    } catch (err: any) {
      setReceiptError(err?.message || 'Failed to record unidentified suspense receipt.');
    } finally {
      setSavingReceipt(false);
    }
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    setTransferError(null);

    const amt = round2(Number(transferForm.amount || 0));
    const maxRem = round2(transferTarget.remainingAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setTransferError('Enter a valid transfer amount greater than ₹0.');
      return;
    }
    if (amt > maxRem + 0.005) {
      setTransferError(
        `Transfer amount (${formatINR(amt)}) cannot exceed pending suspense balance (${formatINR(maxRem)}).`
      );
      return;
    }
    if (!transferForm.bankAccountId) {
      setTransferError('Select the destination Bank Account.');
      return;
    }
    if (transferForm.verifiedPartyName.trim().length < 2) {
      setTransferError('Enter the verified sender / party name (minimum 2 characters).');
      return;
    }

    setSavingTransfer(true);
    try {
      const res = await apiClient.transferSuspenseToBank(transferTarget.id, {
        bankAccountId: transferForm.bankAccountId,
        amount: amt,
        transferDate: transferForm.transferDate,
        verifiedPartyType: transferForm.verifiedPartyType,
        verifiedPartyId: transferForm.verifiedPartyId,
        verifiedPartyName: transferForm.verifiedPartyName.trim(),
        settlementAccountId: transferForm.settlementAccountId,
        transactionReference: transferForm.transactionReference.trim(),
        remarks: transferForm.remarks.trim()
      });
      setTransferTarget(null);
      await onRefresh();
      showToast(
        `Transferred ${formatINR(res.transferredAmount)} to ${res.bankAccountName}. Remaining suspense: ${formatINR(res.remainingAmount)}.`,
        'success'
      );
    } catch (err: any) {
      setTransferError(err?.message || 'Failed to verify and transfer suspense amount.');
    } finally {
      setSavingTransfer(false);
    }
  };

  const renderStatus = (status: SuspenseStatus) => {
    if (status === 'RESOLVED') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Resolved
        </span>
      );
    }
    if (status === 'PARTIALLY_RESOLVED') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700">
          <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
          Partially Resolved
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Pending
      </span>
    );
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Pending Suspense Liability
            </span>
            <button
              type="button"
              onClick={() => onOpenLedger(suspenseAccountId)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              Ledger 2400 <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          <div className="text-2xl font-mono font-bold text-slate-900 tabular-nums">
            {formatINR(summary.pendingRemaining)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {summary.pendingCount + summary.partialCount} open entries · COA 2400 balance:{' '}
            <span className="font-mono font-semibold text-slate-700">{formatINR(suspenseLedgerBalance)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Total Unidentified Receipts
          </span>
          <div className="text-2xl font-mono font-bold text-slate-900 tabular-nums">
            {formatINR(summary.totalRecorded)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {entries.length} recorded suspense entries
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Verified & Transferred to Bank
          </span>
          <div className="text-2xl font-mono font-bold text-emerald-700 tabular-nums">
            {formatINR(summary.totalTransferred)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {summary.transferCount} verified bank transfers · {summary.resolvedCount} resolved
          </div>
        </div>
      </div>

      {/* Main Suspense Register Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `All (${entries.length})` },
                { id: 'PENDING', label: `Pending (${summary.pendingCount})` },
                { id: 'PARTIALLY_RESOLVED', label: `Partially Resolved (${summary.partialCount})` },
                { id: 'RESOLVED', label: `Resolved (${summary.resolvedCount})` }
              ] as { id: SuspenseStatus | 'ALL'; label: string }[]
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto min-w-0">
            <div className="relative flex-1 sm:flex-none min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search suspense #, UTR ref, sender..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 bg-white rounded-lg focus:outline-hidden focus:border-amber-500 w-full sm:w-60"
              />
            </div>

            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `suspense-register-${new Date().toISOString().slice(0, 10)}`,
                  [
                    'Suspense #',
                    'Date',
                    'Payment Ref',
                    'Sender Info',
                    'Party Type',
                    'Party Name',
                    'Original Amount',
                    'Transferred Amount',
                    'Remaining Pending',
                    'Status',
                    'Remarks'
                  ],
                  filteredEntries.map(e => [
                    e.suspenseNumber,
                    e.transactionDate,
                    e.paymentReference,
                    e.senderInfo,
                    e.partyType,
                    e.partyName,
                    e.amount,
                    e.transferredAmount,
                    e.remainingAmount,
                    e.status,
                    e.remarks
                  ])
                )
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export
            </button>

            {canManage && (
              <button
                type="button"
                onClick={openRecordModal}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg cursor-pointer w-full sm:w-auto"
              >
                <Plus className="w-3.5 h-3.5" /> Record Unidentified Receipt
              </button>
            )}
          </div>
        </div>

        {/* Mobile Cards (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredEntries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <ShieldAlert className="w-7 h-7 text-slate-300 mx-auto" />
              <p>No suspense entries match the current filter.</p>
            </div>
          ) : (
            filteredEntries.map(entry => (
              <div key={entry.id} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-slate-900">{entry.suspenseNumber}</span>
                      <span className="font-mono text-slate-500">{formatDateIN(entry.transactionDate)}</span>
                    </div>
                    <div className="font-semibold text-slate-800 mt-0.5 truncate">
                      {entry.senderInfo || entry.partyName || 'Unidentified Sender'}
                    </div>
                    {entry.paymentReference && (
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        Ref: {entry.paymentReference}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0">{renderStatus(entry.status)}</div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 font-mono tabular-nums text-[11px]">
                  <div>
                    <span className="text-slate-400 block font-sans">Original</span>
                    <span className="font-semibold text-slate-800">{formatINR(entry.amount)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-sans">Transferred</span>
                    <span className="font-semibold text-emerald-700">{formatINR(entry.transferredAmount)}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 block font-sans">Pending</span>
                    <span className="font-bold text-slate-900">{formatINR(entry.remainingAmount)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setInspectedEntry(entry)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Details
                  </button>
                  {canManage && entry.remainingAmount > 0.01 && entry.status !== 'RESOLVED' && (
                    <button
                      type="button"
                      onClick={() => openTransferModal(entry)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold cursor-pointer"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" /> Verify & Transfer
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Tablet & Desktop Table (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
              <tr>
                <th className="py-2.5 px-3">Date & Entry #</th>
                <th className="py-2.5 px-3">Payment Reference</th>
                <th className="py-2.5 px-3">Sender / Party Details</th>
                <th className="py-2.5 px-3 text-right">Original Amt (₹)</th>
                <th className="py-2.5 px-3 text-right">Transferred (₹)</th>
                <th className="py-2.5 px-3 text-right">Pending (₹)</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No unidentified suspense entries found. Use{' '}
                    <span className="font-semibold text-slate-700">+ Record Unidentified Receipt</span> to log unknown incoming funds.
                  </td>
                </tr>
              ) : (
                filteredEntries.map(entry => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">{entry.suspenseNumber}</div>
                      <div className="font-mono text-[11px] text-slate-500">{formatDateIN(entry.transactionDate)}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {entry.paymentReference || '—'}
                    </td>
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <div className="font-semibold text-slate-900 truncate">
                        {entry.senderInfo || entry.partyName || 'Unidentified Sender'}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {entry.partyName && entry.senderInfo && entry.partyName !== entry.senderInfo
                          ? `${entry.partyType}: ${entry.partyName}`
                          : entry.partyType !== 'UNKNOWN'
                            ? `${entry.partyType}`
                            : entry.remarks || 'Awaiting sender verification'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                      {formatINR(entry.amount)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                      {entry.transferredAmount > 0 ? formatINR(entry.transferredAmount) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(entry.remainingAmount)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{renderStatus(entry.status)}</td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        {canManage && entry.remainingAmount > 0.01 && entry.status !== 'RESOLVED' && (
                          <button
                            type="button"
                            onClick={() => openTransferModal(entry)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold rounded-md cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3 h-3" /> Verify & Transfer to Bank
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setInspectedEntry(entry)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold rounded-md cursor-pointer"
                        >
                          <Eye className="w-3 h-3" /> Details ({(entry.transfers || []).length})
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

      {/* Modal 1: Record Unidentified Suspense Receipt */}
      {isRecordModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Record Unidentified Receipt (Suspense Account)</h3>
                <p className="text-[11px] text-slate-500">
                  Credits Liabilities · Suspense Account (2400) until source is verified
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsRecordModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveReceipt} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto text-xs">
              {receiptError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{receiptError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Transaction Date *</label>
                  <input
                    type="date"
                    required
                    value={receiptForm.transactionDate}
                    onChange={e => setReceiptForm({ ...receiptForm, transactionDate: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Amount Received (₹) *</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={receiptForm.amount}
                    onChange={e => setReceiptForm({ ...receiptForm, amount: e.target.value })}
                    placeholder="e.g. 50000"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Payment Reference / UTR #</label>
                  <input
                    type="text"
                    value={receiptForm.paymentReference}
                    onChange={e => setReceiptForm({ ...receiptForm, paymentReference: e.target.value })}
                    placeholder="e.g. UTR3092817465"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Available Sender Info</label>
                  <input
                    type="text"
                    value={receiptForm.senderInfo}
                    onChange={e => setReceiptForm({ ...receiptForm, senderInfo: e.target.value })}
                    placeholder="e.g. NEFT / Unknown Remitter - SBI"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Optional Suspected Party</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'UNKNOWN', label: 'Unknown' },
                      { id: 'CUSTOMER', label: 'Customer' },
                      { id: 'CREDITOR', label: 'Creditor' },
                      { id: 'OTHER', label: 'Other Note' }
                    ] as const
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setReceiptForm({
                          ...receiptForm,
                          partyType: opt.id,
                          partyId: '',
                          partyName: ''
                        })
                      }
                      className={`px-2.5 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                        receiptForm.partyType === opt.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {receiptForm.partyType === 'CUSTOMER' && (
                <div>
                  <SearchableCustomerSelect
                    label="Suspected Customer (Optional)"
                    value={receiptForm.partyId}
                    customers={customers}
                    onOpenAddModal={() => {}}
                    onChange={c =>
                      setReceiptForm({
                        ...receiptForm,
                        partyId: c?.id || '',
                        partyName: c?.name || ''
                      })
                    }
                  />
                </div>
              )}

              {receiptForm.partyType === 'CREDITOR' && (
                <div>
                  <SearchableCreditorSelect
                    label="Suspected Creditor (Optional)"
                    value={receiptForm.partyId}
                    creditors={workspace.creditors || []}
                    onChange={(c: Creditor | null) =>
                      setReceiptForm({
                        ...receiptForm,
                        partyId: c?.id || '',
                        partyName: c?.name || ''
                      })
                    }
                  />
                </div>
              )}

              {receiptForm.partyType === 'OTHER' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Suspected Party / Remitter Name</label>
                  <input
                    type="text"
                    value={receiptForm.partyName}
                    onChange={e => setReceiptForm({ ...receiptForm, partyName: e.target.value })}
                    placeholder="Enter tentative sender or organization name"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={receiptForm.remarks}
                  onChange={e => setReceiptForm({ ...receiptForm, remarks: e.target.value })}
                  placeholder="Bank narration notes, follow-up details..."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                Accounting Impact: Credits <span className="font-semibold text-slate-800">2400 · Suspense Account</span> (Liabilities). Revenue & Profit/Loss remain unaffected until source verification.
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsRecordModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 rounded-lg font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingReceipt}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white rounded-lg font-semibold cursor-pointer"
                >
                  {savingReceipt && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {savingReceipt ? 'Recording...' : 'Save to Suspense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Verify & Transfer to Bank */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-xl bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Verify & Transfer to Bank — {transferTarget.suspenseNumber}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Debits Suspense Account (2400) and deposits verified funds into selected Bank Register
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmTransfer} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto text-xs">
              {transferError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{transferError}</span>
                </div>
              )}

              {/* Source Suspense Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Original Date</span>
                  <span className="font-mono font-semibold text-slate-800">{formatDateIN(transferTarget.transactionDate)}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Original Ref</span>
                  <span className="font-mono font-semibold text-slate-800">{transferTarget.paymentReference || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Original Amt</span>
                  <span className="font-mono font-semibold text-slate-800">{formatINR(transferTarget.amount)}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase text-amber-700 block font-semibold">Pending Balance</span>
                  <span className="font-mono font-bold text-slate-900">{formatINR(transferTarget.remainingAmount)}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <SearchableBankSelect
                    id="suspense-dest-bank"
                    label="Destination Bank Account *"
                    required
                    value={transferForm.bankAccountId}
                    bankAccounts={activeBanks}
                    placeholder="Search active bank account by name, number, or IFSC..."
                    onChange={(bank: BankAccount | null) =>
                      setTransferForm({ ...transferForm, bankAccountId: bank?.id || '' })
                    }
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-slate-700">Transfer Amount (₹) *</label>
                    <button
                      type="button"
                      onClick={() =>
                        setTransferForm({
                          ...transferForm,
                          amount: String(round2(transferTarget.remainingAmount))
                        })
                      }
                      className="text-[11px] font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                    >
                      Fill Remaining ({formatINR(transferTarget.remainingAmount)})
                    </button>
                  </div>
                  <input
                    type="number"
                    required
                    min="0.01"
                    max={transferTarget.remainingAmount}
                    step="0.01"
                    value={transferForm.amount}
                    onChange={e => setTransferForm({ ...transferForm, amount: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Transfer / Verification Date *</label>
                  <input
                    type="date"
                    required
                    value={transferForm.transferDate}
                    onChange={e => setTransferForm({ ...transferForm, transferDate: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Verified Party Classification</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'CUSTOMER', label: 'Customer' },
                      { id: 'CREDITOR', label: 'Creditor' },
                      { id: 'VENDOR', label: 'Vendor' },
                      { id: 'OTHER', label: 'Other Sender' }
                    ] as const
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setTransferForm({
                          ...transferForm,
                          verifiedPartyType: opt.id,
                          verifiedPartyId: ''
                        })
                      }
                      className={`px-2.5 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                        transferForm.verifiedPartyType === opt.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {transferForm.verifiedPartyType === 'CUSTOMER' && (
                <SearchableCustomerSelect
                  label="Select Verified Customer (Optional Link)"
                  value={transferForm.verifiedPartyId}
                  customers={customers}
                  onOpenAddModal={() => {}}
                  onChange={c =>
                    setTransferForm({
                      ...transferForm,
                      verifiedPartyId: c?.id || '',
                      verifiedPartyName: c?.name || transferForm.verifiedPartyName
                    })
                  }
                />
              )}

              {transferForm.verifiedPartyType === 'CREDITOR' && (
                <SearchableCreditorSelect
                  label="Select Verified Creditor (Optional Link)"
                  value={transferForm.verifiedPartyId}
                  creditors={workspace.creditors || []}
                  onChange={c =>
                    setTransferForm({
                      ...transferForm,
                      verifiedPartyId: c?.id || '',
                      verifiedPartyName: c?.name || transferForm.verifiedPartyName
                    })
                  }
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Verified Sender / Party Name *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={transferForm.verifiedPartyName}
                    onChange={e => setTransferForm({ ...transferForm, verifiedPartyName: e.target.value })}
                    placeholder="Confirmed sender or company name"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Bank Transaction Reference</label>
                  <input
                    type="text"
                    value={transferForm.transactionReference}
                    onChange={e => setTransferForm({ ...transferForm, transactionReference: e.target.value })}
                    placeholder={transferTarget.paymentReference || 'UTR / Cheque / Reference #'}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Verified Allocation / Counterparty Ledger (Balance Sheet Only) *
                </label>
                <select
                  value={transferForm.settlementAccountId}
                  onChange={e => setTransferForm({ ...transferForm, settlementAccountId: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2"
                >
                  {settlementAccounts.map(acc => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} — {acc.name} ({acc.accountType})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Verification Remarks</label>
                <textarea
                  rows={2}
                  value={transferForm.remarks}
                  onChange={e => setTransferForm({ ...transferForm, remarks: e.target.value })}
                  placeholder="Confirmation details, email/call proof, partial transfer note..."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
                <div className="font-semibold text-slate-800">Automatic Double-Entry Posting:</div>
                <div>
                  1. Debit Selected Bank Account (+{formatINR(round2(Number(transferForm.amount || 0)))}) · Updates Cash/Bank Register
                </div>
                <div>
                  2. Debit 2400 Suspense Account (-{formatINR(round2(Number(transferForm.amount || 0)))}) · Credits Verified Allocation Ledger
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setTransferTarget(null)}
                  className="px-4 py-2 border border-slate-200 rounded-lg font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTransfer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-lg font-semibold cursor-pointer"
                >
                  {savingTransfer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {savingTransfer ? 'Posting Transfer...' : 'Confirm & Transfer to Bank'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Suspense Entry Details & Partial Transfer History */}
      {inspectedEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50">
          <div className="w-full max-w-3xl bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xl max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Suspense Entry Audit Trail — {inspectedEntry.suspenseNumber}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Recorded on {formatDateIN(inspectedEntry.transactionDate)} by {inspectedEntry.createdBy || 'System'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedEntry(null)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Original Amount</span>
                  <span className="font-mono font-bold text-slate-900 text-sm">{formatINR(inspectedEntry.amount)}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Transferred to Bank</span>
                  <span className="font-mono font-bold text-emerald-700 text-sm">
                    {formatINR(inspectedEntry.transferredAmount)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Pending Remaining</span>
                  <span className="font-mono font-bold text-amber-700 text-sm">
                    {formatINR(inspectedEntry.remainingAmount)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block">Status</span>
                  <div className="mt-0.5">{renderStatus(inspectedEntry.status)}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border border-slate-200 rounded-lg p-3.5">
                <div>
                  <span className="text-slate-400 block text-[11px]">Original Payment Reference</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {inspectedEntry.paymentReference || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Receipt Journal Voucher</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {inspectedEntry.receiptJournalNumber || inspectedEntry.receiptJournalId || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Available Sender Info</span>
                  <span className="font-medium text-slate-800">{inspectedEntry.senderInfo || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Optional Party Tag</span>
                  <span className="font-medium text-slate-800">
                    {inspectedEntry.partyName
                      ? `${inspectedEntry.partyType}: ${inspectedEntry.partyName}`
                      : inspectedEntry.partyType}
                  </span>
                </div>
                {inspectedEntry.remarks && (
                  <div className="sm:col-span-2">
                    <span className="text-slate-400 block text-[11px]">Remarks</span>
                    <span className="text-slate-700">{inspectedEntry.remarks}</span>
                  </div>
                )}
              </div>

              <div>
                <h4 className="font-bold text-slate-900 mb-2">
                  Verified Bank Transfers ({(inspectedEntry.transfers || []).length})
                </h4>
                {(inspectedEntry.transfers || []).length === 0 ? (
                  <div className="p-6 border border-slate-200 rounded-lg text-center text-slate-500">
                    No verified transfers recorded yet. Full balance of {formatINR(inspectedEntry.remainingAmount)} remains in Suspense Account (2400).
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full min-w-[620px] text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                        <tr>
                          <th className="py-2 px-3">Transfer # / Date</th>
                          <th className="py-2 px-3">Destination Bank</th>
                          <th className="py-2 px-3">Verified Party & Allocation</th>
                          <th className="py-2 px-3">Ref / Journal #</th>
                          <th className="py-2 px-3 text-right">Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(inspectedEntry.transfers || []).map(tr => (
                          <tr key={tr.id}>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900">{tr.transferNumber}</div>
                              <div className="font-mono text-[11px] text-slate-500">{formatDateIN(tr.transferDate)}</div>
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-semibold text-slate-800">{tr.bankAccountName}</div>
                              <div className="text-[11px] text-slate-500">By: {tr.verifiedBy || 'Admin'}</div>
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-semibold text-slate-800">{tr.verifiedPartyName}</div>
                              <div className="text-[11px] text-slate-500">
                                {tr.settlementAccountCode ? `${tr.settlementAccountCode} — ${tr.settlementAccountName}` : tr.settlementAccountId}
                              </div>
                              {tr.remarks && <div className="text-[11px] text-slate-500 mt-0.5">{tr.remarks}</div>}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">
                              <div className="text-slate-800">Ref: {tr.transactionReference || '—'}</div>
                              {tr.originalReference && tr.originalReference !== tr.transactionReference && (
                                <div className="text-slate-500">Orig: {tr.originalReference}</div>
                              )}
                              <div className="text-slate-500">JV: {tr.journalEntryNumber || '—'}</div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                              {formatINR(tr.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
              {canManage && inspectedEntry.remainingAmount > 0.01 && inspectedEntry.status !== 'RESOLVED' ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectedEntry;
                    setInspectedEntry(null);
                    openTransferModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" /> Verify & Transfer Remaining ({formatINR(inspectedEntry.remainingAmount)})
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setInspectedEntry(null)}
                className="px-4 py-1.5 border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
