import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Customer } from '../../types/solar';
import { storageService } from '../../services/storage';
import { Search, ChevronDown, X, UserPlus, Check, Loader2, Building2, Phone, Hash, AlertCircle, RefreshCw } from 'lucide-react';

interface SearchableCustomerSelectProps {
  value: string;
  customers: Customer[];
  onChange: (customer: Customer | null) => void;
  onOpenAddModal: (prefillQuery?: string) => void;
  fallbackName?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  error?: string;
  id?: string;
  showClear?: boolean;
  size?: 'sm' | 'md';
}

const PAGE_LIMIT = 20;

export const SearchableCustomerSelect: React.FC<SearchableCustomerSelectProps> = ({
  value,
  customers,
  onChange,
  onOpenAddModal,
  fallbackName,
  placeholder = 'Search customer by name, phone, company, code, or GSTIN...',
  disabled = false,
  required = false,
  label,
  error,
  id,
  showClear = true,
  size = 'md'
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [remoteRows, setRemoteRows] = useState<Customer[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalRemote, setTotalRemote] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchReqIdRef = useRef(0);

  const selectedCustomer = useMemo(
    () =>
      customers.find(c => c.id === value) ||
      remoteRows.find(c => c.id === value) ||
      null,
    [customers, remoteRows, value]
  );

  // Debounce search text cleanly (~200ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Fetch paginated results from backend /api/customers/search whenever dropdown is open and query changes
  const fetchCustomersPage = useCallback(
    async (searchTerm: string, nextPage: number, append: boolean) => {
      const reqId = ++searchReqIdRef.current;
      setFetchError(null);
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      try {
        const res = await storageService.searchCustomersAsync({
          q: searchTerm,
          page: nextPage,
          limit: PAGE_LIMIT,
          activeOnly: true
        });
        if (reqId !== searchReqIdRef.current) return;
        setRemoteRows(prev => {
          if (!append) return res.data;
          const seen = new Set(prev.map(item => item.id));
          return [...prev, ...res.data.filter(item => !seen.has(item.id))];
        });
        setPage(res.pagination?.page || nextPage);
        setHasMore(Boolean(res.pagination?.hasMore));
        setTotalRemote(
          typeof res.pagination?.total === 'number' ? res.pagination.total : null
        );
      } catch (err: any) {
        // Fallback smoothly to passed-in hydrated customers prop while surfacing optional retry
        if (reqId === searchReqIdRef.current) {
          setFetchError(err?.message || 'Unable to load customers from MySQL.');
          if (!append) {
            setRemoteRows([]);
            setHasMore(false);
            setTotalRemote(null);
          }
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
    fetchCustomersPage(debouncedQuery, 1, false);
  }, [isOpen, debouncedQuery, fetchCustomersPage]);

  // Merge local hydrated customers (including newly created records) with remote paginated hits
  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digitsOnly = q.replace(/\D/g, '');

    const isCustomerSelectable = (c: Customer) => {
      const st = String(c.status || 'ACTIVE').toUpperCase();
      if (['INACTIVE', 'DISABLED', 'CANCELLED'].includes(st)) {
        return c.id === value;
      }
      return true;
    };

    const matchesCustomer = (c: Customer) => {
      if (!isCustomerSelectable(c)) return false;
      if (!q) return true;
      const fields = [
        c.name,
        c.companyName,
        c.phone,
        c.customerCode,
        c.id,
        c.gstNumber,
        c.city
      ]
        .filter(Boolean)
        .map(v => String(v).toLowerCase());
      if (fields.some(f => f.includes(q))) return true;
      if (digitsOnly.length >= 3) {
        const cPhoneDigits = String(c.phone || '').replace(/\D/g, '');
        if (cPhoneDigits.includes(digitsOnly)) return true;
      }
      return false;
    };

    const byId = new Map<string, Customer>();
    // Local matching records go first so newly created/updated records appear immediately
    for (const c of customers) {
      if (matchesCustomer(c)) {
        byId.set(c.id, c);
      }
    }
    for (const c of remoteRows) {
      if (!byId.has(c.id) && matchesCustomer(c)) {
        byId.set(c.id, c);
      }
    }

    return Array.from(byId.values());
  }, [customers, remoteRows, query, value]);

  // Reset highlight index when list changes
  useEffect(() => {
    if (highlightedIndex >= filteredCustomers.length) {
      setHighlightedIndex(Math.max(0, filteredCustomers.length - 1));
    }
  }, [filteredCustomers.length, highlightedIndex]);

  // Click outside to close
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

  // Keep highlighted option scrolled into view
  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-option-idx="${highlightedIndex}"]`) as HTMLElement | null;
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

  const handleSelect = (customer: Customer) => {
    onChange(customer);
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
          filteredCustomers.length === 0 ? 0 : (prev + 1) % filteredCustomers.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          filteredCustomers.length === 0
            ? 0
            : (prev - 1 + filteredCustomers.length) % filteredCustomers.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, filteredCustomers.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (filteredCustomers[highlightedIndex]) {
          handleSelect(filteredCustomers[highlightedIndex]);
        } else {
          setIsOpen(false);
          onOpenAddModal(query.trim());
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

  const listboxId = id ? `${id}-listbox` : 'customer-combobox-listbox';

  return (
    <div ref={containerRef} className="relative w-full">
      {label && (
        <label htmlFor={id} className="block text-sm font-medium text-slate-700 mb-1">
          {label} {required && <span className="text-red-500">*</span>}
        </label>
      )}

      {/* Closed / Trigger View or Active Input */}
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
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 border rounded-lg ${
            size === 'sm' ? 'text-xs' : 'text-sm'
          } transition-colors select-none ${
            disabled
              ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
              : error
              ? 'bg-white border-red-400 text-slate-900 cursor-pointer hover:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20'
              : 'bg-white border-slate-200 text-slate-900 cursor-pointer hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500'
          }`}
        >
          <div className="min-w-0 flex-1 flex items-center gap-2">
            <Search className={`${size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-slate-400 shrink-0`} />
            {selectedCustomer ? (
              <div className="min-w-0 flex-1 truncate">
                <span className="font-medium text-slate-900">{selectedCustomer.name}</span>
                {selectedCustomer.companyName &&
                  selectedCustomer.companyName.toLowerCase() !== selectedCustomer.name.toLowerCase() && (
                    <span className="text-slate-500"> · {selectedCustomer.companyName}</span>
                  )}
                {selectedCustomer.phone && (
                  <span className="text-slate-400 text-xs ml-1.5 tabular-nums">
                    ({selectedCustomer.phone})
                  </span>
                )}
              </div>
            ) : fallbackName ? (
              <span className="font-medium text-slate-900 truncate">{fallbackName}</span>
            ) : (
              <span className="text-slate-400 truncate">{placeholder}</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {(selectedCustomer || fallbackName) && showClear && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear selected customer"
                className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <ChevronDown className={`${size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-slate-400`} />
          </div>
        </div>
      ) : (
        <div className="relative">
          <Search className={`${size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-amber-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none`} />
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            aria-activedescendant={
              filteredCustomers[highlightedIndex]
                ? `${listboxId}-opt-${filteredCustomers[highlightedIndex].id}`
                : undefined
            }
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className={`w-full pl-9 pr-9 py-2 bg-white border border-amber-500 rounded-lg ${
              size === 'sm' ? 'text-xs' : 'text-sm'
            } text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20`}
            autoComplete="off"
          />
          {isLoading ? (
            <Loader2 className="w-4 h-4 text-amber-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
          ) : (
            query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setHighlightedIndex(0);
                  inputRef.current?.focus();
                }}
                aria-label="Clear search query"
                className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 absolute right-2 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      )}

      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}

      {/* Dropdown Popover */}
      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 w-full min-w-[270px] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          <button
            type="button"
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              const prefill = query.trim();
              setIsOpen(false);
              setQuery('');
              onOpenAddModal(prefill);
            }}
            className="w-full px-3.5 py-2 bg-amber-50 hover:bg-amber-100/80 border-b border-amber-200/80 flex items-center justify-between gap-2 text-xs font-bold text-amber-800 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <UserPlus className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate">+ Create New Customer{query.trim() ? `: "${query.trim()}"` : ''}</span>
            </span>
            <span className="text-[10px] font-medium text-amber-700 shrink-0">Quick Create</span>
          </button>

          {fetchError && (
            <div className="px-3.5 py-2 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-[11px] text-rose-700">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span className="truncate">{fetchError}</span>
              </span>
              <button
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => fetchCustomersPage(debouncedQuery, 1, false)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-rose-300 text-rose-700 hover:bg-rose-100 font-semibold shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </button>
            </div>
          )}

          <div ref={listRef} className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {filteredCustomers.length === 0 ? (
              <div className="px-4 py-5 text-center">
                {isLoading ? (
                  <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                    Searching customers in MySQL...
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-sm text-slate-600">
                      {query.trim()
                        ? `No customer found matching "${query.trim()}"`
                        : 'No customers available yet.'}
                    </p>
                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => {
                        const prefill = query.trim();
                        setIsOpen(false);
                        setQuery('');
                        onOpenAddModal(prefill);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      + Create New Customer{query.trim() ? `: "${query.trim()}"` : ''}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {filteredCustomers.map((c, idx) => {
                  const isSelected = c.id === value;
                  const isActive = idx === highlightedIndex;
                  const gstText =
                    c.gstType === 'EXEMPT'
                      ? 'GST Exempt (0%)'
                      : c.gstApplicable === false
                      ? 'No GST (0%)'
                      : c.defaultGstRate !== undefined && c.defaultGstRate !== null
                      ? `Default GST ${c.defaultGstRate}%`
                      : null;

                  return (
                    <div
                      key={c.id}
                      id={`${listboxId}-opt-${c.id}`}
                      data-option-idx={idx}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onMouseDown={e => {
                        e.preventDefault();
                        handleSelect(c);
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
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {c.name}
                          </span>
                          {c.customerCode && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-slate-500">
                              <Hash className="w-2.5 h-2.5" />
                              {c.customerCode}
                            </span>
                          )}
                          {gstText && (
                            <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              {gstText}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                          {c.companyName && c.companyName.toLowerCase() !== c.name.toLowerCase() && (
                            <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                              <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                              {c.companyName}
                            </span>
                          )}
                          {c.phone && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                              {c.phone}
                            </span>
                          )}
                          {c.gstNumber && (
                            <span className="font-mono text-[11px] text-slate-600">
                              GSTIN: {c.gstNumber}
                            </span>
                          )}
                          {(c.city || c.state) && (
                            <span className="text-slate-400">
                              {[c.city, c.state].filter(Boolean).join(', ')}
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
                      onClick={() => fetchCustomersPage(debouncedQuery, page + 1, true)}
                      className="text-xs font-medium text-amber-700 hover:text-amber-800 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {isLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                      Load more customers
                      {totalRemote !== null ? ` (${remoteRows.length} of ${totalRemote})` : ''}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Persistent Footer Action */}
          <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {filteredCustomers.length} shown
              {totalRemote !== null && totalRemote > filteredCustomers.length
                ? ` · ${totalRemote} total`
                : ''}
            </span>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                const prefill = query.trim();
                setIsOpen(false);
                setQuery('');
                onOpenAddModal(prefill);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:text-amber-800 hover:bg-amber-100/70 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              + Create New Customer
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
