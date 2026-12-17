import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Vendor } from '../../types/solar';
import { storageService } from '../../services/storage';
import {
  Search,
  ChevronDown,
  X,
  PlusCircle,
  Check,
  Loader2,
  Building2,
  Phone,
  Mail,
  Hash,
  User,
  AlertCircle,
  RefreshCw
} from 'lucide-react';

interface SearchableVendorSelectProps {
  value: string;
  vendors: Vendor[];
  onChange: (vendor: Vendor | null) => void;
  onOpenAddModal?: (prefillQuery?: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  error?: string;
  id?: string;
  showClear?: boolean;
}

const PAGE_LIMIT = 20;

export const SearchableVendorSelect: React.FC<SearchableVendorSelectProps> = ({
  value,
  vendors,
  onChange,
  onOpenAddModal,
  placeholder = 'Search vendor by name, company, phone, email, or ID...',
  disabled = false,
  required = false,
  label,
  error,
  id,
  showClear = true
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [remoteRows, setRemoteRows] = useState<Vendor[]>([]);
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

  const selectedVendor = useMemo(
    () =>
      vendors.find(v => v.id === value) ||
      remoteRows.find(v => v.id === value) ||
      null,
    [vendors, remoteRows, value]
  );

  // Debounce search text (~200ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Fetch paginated results from backend /api/vendors/search whenever dropdown is open and query changes
  const fetchVendorsPage = useCallback(
    async (searchTerm: string, nextPage: number, append: boolean) => {
      const reqId = ++searchReqIdRef.current;
      setFetchError(null);
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      try {
        const res = await storageService.searchVendorsAsync({
          q: searchTerm,
          page: nextPage,
          limit: PAGE_LIMIT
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
        if (reqId === searchReqIdRef.current) {
          setFetchError(err?.message || 'Unable to load vendors from MySQL.');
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
    fetchVendorsPage(debouncedQuery, 1, false);
  }, [isOpen, debouncedQuery, fetchVendorsPage]);

  // Merge local hydrated vendors (including newly added ones) with remote paginated hits
  const filteredVendors = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digitsOnly = q.replace(/\D/g, '');

    const matchesVendor = (v: Vendor) => {
      if (!q) return true;
      const fields = [
        v.name,
        v.companyName,
        v.contactPerson,
        v.phone,
        v.email,
        v.vendorCode,
        v.id,
        v.gstNumber,
        v.city,
        v.state,
        v.vendorType,
        v.category
      ]
        .filter(Boolean)
        .map(val => String(val).toLowerCase());
      if (fields.some(f => f.includes(q))) return true;
      if (digitsOnly.length >= 3) {
        const vPhoneDigits = String(v.phone || '').replace(/\D/g, '');
        if (vPhoneDigits.includes(digitsOnly)) return true;
      }
      return false;
    };

    const byId = new Map<string, Vendor>();
    for (const v of vendors) {
      if (matchesVendor(v)) {
        byId.set(v.id, v);
      }
    }
    for (const v of remoteRows) {
      if (!byId.has(v.id) && matchesVendor(v)) {
        byId.set(v.id, v);
      }
    }

    return Array.from(byId.values());
  }, [vendors, remoteRows, query]);

  // Keep highlightedIndex within bounds
  useEffect(() => {
    if (highlightedIndex >= filteredVendors.length) {
      setHighlightedIndex(Math.max(0, filteredVendors.length - 1));
    }
  }, [filteredVendors.length, highlightedIndex]);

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

  const handleSelect = (vendor: Vendor) => {
    onChange(vendor);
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
          filteredVendors.length === 0 ? 0 : (prev + 1) % filteredVendors.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          filteredVendors.length === 0
            ? 0
            : (prev - 1 + filteredVendors.length) % filteredVendors.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, filteredVendors.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (filteredVendors[highlightedIndex]) {
          handleSelect(filteredVendors[highlightedIndex]);
        } else if (onOpenAddModal) {
          const prefill = query.trim();
          setIsOpen(false);
          setQuery('');
          onOpenAddModal(prefill);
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

  const listboxId = id ? `${id}-listbox` : 'vendor-combobox-listbox';

  return (
    <div ref={containerRef} className="relative w-full">
      {label && (
        <label htmlFor={id} className="block text-xs font-bold text-slate-700 mb-1">
          {label} {required && <span className="text-red-500">*</span>}
        </label>
      )}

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
              : error
              ? 'bg-white border-red-400 text-slate-900 cursor-pointer hover:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20'
              : 'bg-white border-slate-300 text-slate-900 cursor-pointer hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500'
          }`}
        >
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {selectedVendor ? (
              <div className="min-w-0 flex-1 truncate">
                <span className="font-semibold text-slate-900">{selectedVendor.name}</span>
                {selectedVendor.companyName &&
                  selectedVendor.companyName.toLowerCase() !== selectedVendor.name.toLowerCase() && (
                    <span className="text-slate-500"> · {selectedVendor.companyName}</span>
                  )}
                {selectedVendor.phone && (
                  <span className="text-slate-400 text-[11px] ml-1.5 tabular-nums">
                    ({selectedVendor.phone})
                  </span>
                )}
              </div>
            ) : (
              <span className="text-slate-400 truncate">{placeholder}</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedVendor && showClear && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear selected vendor"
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
              filteredVendors[highlightedIndex]
                ? `${listboxId}-opt-${filteredVendors[highlightedIndex].id}`
                : undefined
            }
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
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
                aria-label="Clear vendor search"
                className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      )}

      {error && <p className="text-[11px] text-red-600 mt-1">{error}</p>}

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 mt-1 w-full min-w-[280px] sm:min-w-[340px] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          {/* Prominent Top Quick Add Bar inside dropdown (when quick add handler is provided) */}
          {onOpenAddModal && (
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
              <span className="inline-flex items-center gap-1.5">
                <PlusCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>+ Add New Vendor{query.trim() ? `: "${query.trim()}"` : ''}</span>
              </span>
              <span className="text-[10px] font-medium text-amber-700">Quick Create</span>
            </button>
          )}

          {fetchError && (
            <div className="px-3.5 py-2 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-2 text-[11px] text-rose-700">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span className="truncate">{fetchError}</span>
              </span>
              <button
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => fetchVendorsPage(debouncedQuery, 1, false)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-rose-300 text-rose-700 hover:bg-rose-100 font-semibold shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </button>
            </div>
          )}

          <div ref={listRef} className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {filteredVendors.length === 0 ? (
              <div className="px-4 py-5 text-center">
                {isLoading ? (
                  <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                    Searching vendors in MySQL...
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-slate-600">
                      {fetchError
                        ? 'Could not retrieve matching vendors.'
                        : query.trim()
                        ? `No vendor found matching "${query.trim()}"`
                        : 'No vendors registered yet.'}
                    </p>
                    {onOpenAddModal && !fetchError && (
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
                        <PlusCircle className="w-3.5 h-3.5" />
                        + Add New Vendor{query.trim() ? `: "${query.trim()}"` : ''}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <>
                {filteredVendors.map((v, idx) => {
                  const isSelected = v.id === value;
                  const isActive = idx === highlightedIndex;
                  return (
                    <div
                      key={v.id}
                      id={`${listboxId}-opt-${v.id}`}
                      data-option-idx={idx}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onMouseDown={e => {
                        e.preventDefault();
                        handleSelect(v);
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
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {v.name}
                          </span>
                          {(v.vendorCode || v.id) && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-amber-700 bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 rounded">
                              <Hash className="w-2.5 h-2.5" />
                              {v.vendorCode || v.id}
                            </span>
                          )}
                          {(v.vendorType || v.category) && (
                            <span className="text-[10px] font-medium text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                              {v.vendorType || v.category}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          {v.companyName &&
                            v.companyName.toLowerCase() !== v.name.toLowerCase() && (
                              <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                                <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                                {v.companyName}
                              </span>
                            )}
                          {v.contactPerson &&
                            v.contactPerson.toLowerCase() !== v.name.toLowerCase() && (
                              <span className="inline-flex items-center gap-1 truncate max-w-[160px]">
                                <User className="w-3 h-3 text-slate-400 shrink-0" />
                                {v.contactPerson}
                              </span>
                            )}
                          {v.phone && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                              {v.phone}
                            </span>
                          )}
                          {v.email && (
                            <span className="inline-flex items-center gap-1 truncate max-w-[170px]">
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                              {v.email}
                            </span>
                          )}
                          {v.gstNumber && (
                            <span className="font-mono text-[10px] text-slate-600">
                              GSTIN: {v.gstNumber}
                            </span>
                          )}
                          {(v.city || v.state) && (
                            <span className="text-slate-400">
                              {[v.city, v.state, v.stateCode ? `(${v.stateCode})` : '']
                                .filter(Boolean)
                                .join(', ')}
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
                      onClick={() => fetchVendorsPage(debouncedQuery, page + 1, true)}
                      className="text-xs font-medium text-amber-700 hover:text-amber-800 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                      Load more vendors
                      {totalRemote !== null ? ` (${remoteRows.length} of ${totalRemote})` : ''}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {filteredVendors.length} shown
              {totalRemote !== null && totalRemote > filteredVendors.length
                ? ` · ${totalRemote} total`
                : ''}
            </span>
            <span className="hidden sm:inline text-slate-400">↑↓ Navigate · Enter Select · Esc Close</span>
          </div>
        </div>
      )}
    </div>
  );
};
