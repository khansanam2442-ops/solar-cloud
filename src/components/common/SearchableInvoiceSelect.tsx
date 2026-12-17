import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  SalesInvoice,
  VendorSalesInvoice,
  SalesReturnTargetType
} from '../../types/solar';
import { storageService } from '../../services/storage';
import {
  Search,
  ChevronDown,
  X,
  Check,
  Loader2,
  Calendar,
  Building2,
  Hash
} from 'lucide-react';

type SourceInvoice = SalesInvoice | VendorSalesInvoice;

interface SearchableInvoiceSelectProps {
  targetType: SalesReturnTargetType;
  value: string;
  selectedInvoice?: SourceInvoice | null;
  invoices?: SourceInvoice[];
  onChange: (invoice: SourceInvoice | null) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
}

const PAGE_LIMIT = 20;

const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const formatINR = (n: number) =>
  `₹${round2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const isEligibleInvoice = (inv: SourceInvoice): boolean => {
  const st = String(inv.status || 'ISSUED').toUpperCase();
  if (st === 'DRAFT' || st === 'CANCELLED') return false;
  const remainingReturnable = round2(Math.max(0, Number(inv.totalAmount || 0) - Number(inv.returnedAmount || 0)));
  return remainingReturnable > 0.01;
};

const getPartyName = (inv: SourceInvoice, targetType: SalesReturnTargetType): string => {
  if (targetType === 'VENDOR_INVOICE') {
    return (inv as VendorSalesInvoice).vendorName || '';
  }
  return (inv as SalesInvoice).customerName || '';
};

const getPartyGst = (inv: SourceInvoice, targetType: SalesReturnTargetType): string => {
  if (targetType === 'VENDOR_INVOICE') {
    return (inv as VendorSalesInvoice).vendorGst || '';
  }
  return (inv as SalesInvoice).customerGst || '';
};

export const SearchableInvoiceSelect: React.FC<SearchableInvoiceSelectProps> = ({
  targetType,
  value,
  selectedInvoice = null,
  invoices = [],
  onChange,
  placeholder,
  disabled = false,
  id
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [remoteRows, setRemoteRows] = useState<SourceInvoice[]>([]);
  const [hasFetchedRemote, setHasFetchedRemote] = useState(false);
  const [remoteFailed, setRemoteFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalRemote, setTotalRemote] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchReqIdRef = useRef(0);

  const effectivePlaceholder =
    placeholder ||
    (targetType === 'VENDOR_INVOICE'
      ? 'Search vendor invoice #, vendor name, or GSTIN...'
      : 'Search invoice #, customer name, project, or GSTIN...');

  // Reset search state cleanly when targetType switches between Customer & Vendor Sale
  useEffect(() => {
    searchReqIdRef.current += 1;
    setIsOpen(false);
    setQuery('');
    setDebouncedQuery('');
    setHighlightedIndex(0);
    setRemoteRows([]);
    setHasFetchedRemote(false);
    setRemoteFailed(false);
    setPage(1);
    setHasMore(false);
    setTotalRemote(null);
    setIsLoading(false);
    setIsLoadingMore(false);
  }, [targetType]);

  const currentSelection = useMemo<SourceInvoice | null>(() => {
    if (!value) return null;
    if (selectedInvoice && selectedInvoice.id === value) return selectedInvoice;
    return (
      remoteRows.find(inv => inv.id === value) ||
      invoices.find(inv => inv.id === value) ||
      null
    );
  }, [value, selectedInvoice, remoteRows, invoices]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const fetchInvoicesPage = useCallback(
    async (type: SalesReturnTargetType, searchTerm: string, nextPage: number, append: boolean) => {
      const reqId = ++searchReqIdRef.current;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setRemoteFailed(false);
      }
      try {
        const res =
          type === 'VENDOR_INVOICE'
            ? await storageService.fetchVendorSalesInvoicesPageAsync({
                q: searchTerm,
                page: nextPage,
                limit: PAGE_LIMIT,
                eligibleForReturn: true
              })
            : await storageService.fetchSalesInvoicesPageAsync({
                q: searchTerm,
                page: nextPage,
                limit: PAGE_LIMIT,
                eligibleForReturn: true
              });

        if (reqId !== searchReqIdRef.current) return;
        const rows = ((res.data || []) as SourceInvoice[]).filter(isEligibleInvoice);
        setRemoteRows(prev => {
          if (!append) return rows;
          const seen = new Set(prev.map(item => item.id));
          return [...prev, ...rows.filter(item => !seen.has(item.id))];
        });
        setHasFetchedRemote(true);
        setRemoteFailed(false);
        setPage(res.pagination?.page || nextPage);
        setHasMore(Boolean(res.pagination?.hasMore));
        setTotalRemote(typeof res.pagination?.total === 'number' ? res.pagination.total : null);
      } catch {
        if (reqId === searchReqIdRef.current && !append) {
          setRemoteRows([]);
          setHasFetchedRemote(false);
          setRemoteFailed(true);
          setHasMore(false);
          setTotalRemote(null);
        }
      } finally {
        if (reqId === searchReqIdRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    fetchInvoicesPage(targetType, debouncedQuery, 1, false);
  }, [isOpen, targetType, debouncedQuery, fetchInvoicesPage]);

  const matchesInvoiceQuery = useCallback(
    (inv: SourceInvoice, q: string): boolean => {
      if (!q) return true;
      const fields = [
        inv.invoiceNumber,
        getPartyName(inv, targetType),
        getPartyGst(inv, targetType),
        targetType === 'CUSTOMER_INVOICE' ? (inv as SalesInvoice).projectTitle : (inv as VendorSalesInvoice).vendorCode,
        inv.notes,
        inv.id
      ]
        .filter(Boolean)
        .map(val => String(val).toLowerCase());
      return fields.some(f => f.includes(q));
    },
    [targetType]
  );

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices.filter(inv => isEligibleInvoice(inv) && matchesInvoiceQuery(inv, q));
  }, [invoices, query, matchesInvoiceQuery]);

  const visibleInvoices = useMemo(() => {
    if (remoteFailed || (!hasFetchedRemote && isLoading && remoteRows.length === 0)) {
      return localMatches;
    }
    const q = query.trim().toLowerCase();
    if (!q) return remoteRows;
    return remoteRows.filter(inv => matchesInvoiceQuery(inv, q));
  }, [remoteFailed, hasFetchedRemote, isLoading, remoteRows, localMatches, query, matchesInvoiceQuery]);

  useEffect(() => {
    if (highlightedIndex >= visibleInvoices.length) {
      setHighlightedIndex(Math.max(0, visibleInvoices.length - 1));
    }
  }, [visibleInvoices.length, highlightedIndex]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const el = listRef.current.querySelector(
      `[data-option-idx="${highlightedIndex}"]`
    ) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    setHighlightedIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
  };

  const handleSelect = (inv: SourceInvoice) => {
    onChange(inv);
    setIsOpen(false);
    setQuery('');
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    onChange(null);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleOpen();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setHighlightedIndex(prev =>
          visibleInvoices.length === 0 ? 0 : (prev + 1) % visibleInvoices.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          visibleInvoices.length === 0
            ? 0
            : (prev - 1 + visibleInvoices.length) % visibleInvoices.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, visibleInvoices.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (visibleInvoices[highlightedIndex]) {
          handleSelect(visibleInvoices[highlightedIndex]);
        }
        break;
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        setQuery('');
        break;
      default:
        break;
    }
  };

  const listboxId = id ? `${id}-listbox` : 'invoice-return-combobox-listbox';

  return (
    <div ref={containerRef} className="relative w-full">
      {!isOpen ? (
        <div
          id={id}
          role="combobox"
          tabIndex={disabled ? -1 : 0}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-disabled={disabled}
          onClick={handleOpen}
          onKeyDown={e => {
            if (!disabled && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
              e.preventDefault();
              handleOpen();
            }
          }}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 border rounded-xl text-xs transition-colors select-none ${
            disabled
              ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
              : 'bg-white border-slate-300 text-slate-900 cursor-pointer hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500'
          }`}
        >
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {currentSelection ? (
              <div className="min-w-0 flex-1 truncate">
                <span className="font-mono font-bold text-slate-900">
                  {currentSelection.invoiceNumber}
                </span>
                <span className="text-slate-600">
                  {' '}
                  — {getPartyName(currentSelection, targetType)}
                </span>
                <span className="text-slate-400 text-[11px] ml-1.5 tabular-nums">
                  (Total: {formatINR(currentSelection.totalAmount)}, Net Paid:{' '}
                  {formatINR(
                    Math.max(
                      0,
                      Number(currentSelection.paidAmount || 0) -
                        Number(currentSelection.refundedAmount || 0)
                    )
                  )}
                  )
                </span>
              </div>
            ) : (
              <span className="text-slate-400 truncate">-- Select Eligible Invoice --</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {currentSelection && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear selected invoice"
                className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </div>
        </div>
      ) : (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-amber-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            aria-activedescendant={
              visibleInvoices[highlightedIndex]
                ? `${listboxId}-opt-${visibleInvoices[highlightedIndex].id}`
                : undefined
            }
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={effectivePlaceholder}
            className="w-full pl-8 pr-8 py-2 bg-white border border-amber-500 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
            autoComplete="off"
          />
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
          ) : (
            query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setHighlightedIndex(0);
                  inputRef.current?.focus();
                }}
                aria-label="Clear invoice search"
                className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      )}

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 w-full min-w-[280px] sm:min-w-[380px] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          <div ref={listRef} className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {visibleInvoices.length === 0 ? (
              <div className="px-4 py-6 text-center">
                {isLoading ? (
                  <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                    Searching invoices in MySQL...
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    {query.trim()
                      ? `No eligible invoice matching "${query.trim()}"`
                      : 'No eligible invoices available for return.'}
                  </p>
                )}
              </div>
            ) : (
              <>
                {visibleInvoices.map((inv, idx) => {
                  const isSelected = inv.id === value;
                  const isActive = idx === highlightedIndex;
                  const partyName = getPartyName(inv, targetType);
                  const partyGst = getPartyGst(inv, targetType);
                  const netPaid = round2(
                    Math.max(0, Number(inv.paidAmount || 0) - Number(inv.refundedAmount || 0))
                  );
                  const returnable = round2(
                    Math.max(0, Number(inv.totalAmount || 0) - Number(inv.returnedAmount || 0))
                  );
                  const isInterState =
                    inv.supplyType === 'INTER_STATE' || Number(inv.igstAmount || 0) > 0;
                  const projectTitle =
                    targetType === 'CUSTOMER_INVOICE' ? (inv as SalesInvoice).projectTitle : '';
                  const vendorCode =
                    targetType === 'VENDOR_INVOICE' ? (inv as VendorSalesInvoice).vendorCode : '';

                  return (
                    <div
                      key={inv.id}
                      id={`${listboxId}-opt-${inv.id}`}
                      data-option-idx={idx}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onMouseDown={e => {
                        e.preventDefault();
                        handleSelect(inv);
                      }}
                      className={`px-3.5 py-2.5 cursor-pointer flex items-start justify-between gap-2 transition-colors ${
                        isActive
                          ? 'bg-amber-50'
                          : isSelected
                          ? 'bg-slate-50'
                          : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {inv.invoiceNumber}
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            {inv.status}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                            {isInterState ? 'IGST' : 'CGST+SGST'}
                          </span>
                          {inv.invoiceDate && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 tabular-nums">
                              <Calendar className="w-2.5 h-2.5 text-slate-400" />
                              {inv.invoiceDate}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-slate-800 truncate mt-0.5">
                          {partyName}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span className="font-mono tabular-nums text-slate-700">
                            Total: {formatINR(inv.totalAmount)}
                          </span>
                          <span className="font-mono tabular-nums text-emerald-700">
                            Net Paid: {formatINR(netPaid)}
                          </span>
                          <span className="font-mono tabular-nums text-amber-700 font-semibold">
                            Returnable: {formatINR(returnable)}
                          </span>
                          {partyGst && (
                            <span className="font-mono text-[10px] text-slate-500">
                              GSTIN: {partyGst}
                            </span>
                          )}
                          {projectTitle && (
                            <span className="inline-flex items-center gap-0.5 truncate max-w-[160px]">
                              <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                              {projectTitle}
                            </span>
                          )}
                          {vendorCode && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-slate-500">
                              <Hash className="w-2.5 h-2.5" />
                              {vendorCode}
                            </span>
                          )}
                        </div>
                      </div>
                      {isSelected && (
                        <Check className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                    </div>
                  );
                })}

                {hasMore && (
                  <div className="px-3 py-2 bg-slate-50 text-center">
                    <button
                      type="button"
                      disabled={isLoadingMore}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => fetchInvoicesPage(targetType, debouncedQuery, page + 1, true)}
                      className="text-xs font-medium text-amber-700 hover:text-amber-800 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                      Load more invoices
                      {totalRemote !== null ? ` (${remoteRows.length} of ${totalRemote})` : ''}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {visibleInvoices.length} shown
              {totalRemote !== null && totalRemote > visibleInvoices.length
                ? ` · ${totalRemote} eligible`
                : ''}
            </span>
            <span className="hidden sm:inline text-slate-400">↑↓ Navigate · Enter Select · Esc Close</span>
          </div>
        </div>
      )}
    </div>
  );
};
