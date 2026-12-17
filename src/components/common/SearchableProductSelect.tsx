import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { ProductItem } from '../../types/solar';
import { storageService } from '../../services/storage';
import { formatStockQty, getProductBaseUnit } from '../../utils/units';
import {
  Search,
  ChevronDown,
  X,
  PlusCircle,
  Check,
  Loader2,
  Package,
  Tag
} from 'lucide-react';

interface SearchableProductSelectProps {
  value: string;
  products: ProductItem[];
  onChange: (product: ProductItem | null) => void;
  onOpenAddModal: (prefillQuery?: string) => void;
  disabledProductIds?: string[];
  disabledSkus?: string[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  error?: string;
  id?: string;
  showClear?: boolean;
}

const PAGE_LIMIT = 20;

export const SearchableProductSelect: React.FC<SearchableProductSelectProps> = ({
  value,
  products,
  onChange,
  onOpenAddModal,
  disabledProductIds = [],
  disabledSkus = [],
  placeholder = 'Search product by name, SKU / code, or category...',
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
  const [remoteRows, setRemoteRows] = useState<ProductItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalRemote, setTotalRemote] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchReqIdRef = useRef(0);

  const disabledIdSet = useMemo(() => new Set(disabledProductIds.filter(Boolean)), [disabledProductIds]);
  const disabledSkuSet = useMemo(
    () => new Set(disabledSkus.filter(Boolean).map(s => String(s).trim().toUpperCase())),
    [disabledSkus]
  );

  const isProductDisabled = useCallback(
    (p: ProductItem) => {
      if (disabledIdSet.has(p.id)) return true;
      const skuNorm = String(p.sku || '').trim().toUpperCase();
      return Boolean(skuNorm && disabledSkuSet.has(skuNorm));
    },
    [disabledIdSet, disabledSkuSet]
  );

  const selectedProduct = useMemo(
    () =>
      products.find(p => p.id === value) ||
      remoteRows.find(p => p.id === value) ||
      null,
    [products, remoteRows, value]
  );

  // Debounce search text (~200ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Fetch paginated results from backend /api/products/search whenever dropdown is open
  const fetchProductsPage = useCallback(
    async (searchTerm: string, nextPage: number, append: boolean) => {
      const reqId = ++searchReqIdRef.current;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      try {
        const res = await storageService.searchProductsAsync({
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
      } catch {
        if (reqId === searchReqIdRef.current && !append) {
          setRemoteRows([]);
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
    fetchProductsPage(debouncedQuery, 1, false);
  }, [isOpen, debouncedQuery, fetchProductsPage]);

  // Merge local hydrated products (including freshly created items) with remote paginated hits
  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();

    const matchesProduct = (p: ProductItem) => {
      if (!q) return true;
      const fields = [
        p.name,
        p.sku,
        p.category,
        p.brand,
        p.hsnCode,
        p.id
      ]
        .filter(Boolean)
        .map(val => String(val).toLowerCase());
      return fields.some(f => f.includes(q));
    };

    const byId = new Map<string, ProductItem>();
    for (const p of products) {
      if (matchesProduct(p)) {
        byId.set(p.id, p);
      }
    }
    for (const p of remoteRows) {
      if (!byId.has(p.id) && matchesProduct(p)) {
        byId.set(p.id, p);
      }
    }

    return Array.from(byId.values());
  }, [products, remoteRows, query]);

  // Keep highlightedIndex within bounds
  useEffect(() => {
    if (highlightedIndex >= filteredProducts.length) {
      setHighlightedIndex(Math.max(0, filteredProducts.length - 1));
    }
  }, [filteredProducts.length, highlightedIndex]);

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

  // Scroll highlighted item into view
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

  const handleSelect = (product: ProductItem) => {
    if (isProductDisabled(product)) return;
    onChange(product);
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
          filteredProducts.length === 0 ? 0 : (prev + 1) % filteredProducts.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          filteredProducts.length === 0
            ? 0
            : (prev - 1 + filteredProducts.length) % filteredProducts.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, filteredProducts.length - 1));
        break;
      case 'Enter': {
        e.preventDefault();
        const candidate = filteredProducts[highlightedIndex];
        if (candidate && !isProductDisabled(candidate)) {
          handleSelect(candidate);
        } else if (filteredProducts.length === 0) {
          const prefill = query.trim();
          setIsOpen(false);
          setQuery('');
          onOpenAddModal(prefill);
        }
        break;
      }
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        setQuery('');
        break;
      default:
        break;
    }
  };

  const listboxId = id ? `${id}-listbox` : 'product-combobox-listbox';

  return (
    <div ref={containerRef} className="relative w-full">
      {label && (
        <label htmlFor={id} className="block text-[11px] font-semibold text-slate-600 mb-1">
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
          className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 border rounded-lg text-xs transition-colors select-none ${
            disabled
              ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
              : error
              ? 'bg-white border-red-400 text-slate-900 cursor-pointer hover:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20'
              : 'bg-white border-slate-300 text-slate-900 cursor-pointer hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500'
          }`}
        >
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {selectedProduct ? (
              <div className="min-w-0 flex-1 truncate">
                <span className="font-mono font-bold text-amber-700 mr-1.5">
                  {selectedProduct.sku}
                </span>
                <span className="font-semibold text-slate-900">{selectedProduct.name}</span>
                {selectedProduct.category && (
                  <span className="text-slate-400 text-[11px] ml-1.5">
                    ({selectedProduct.category})
                  </span>
                )}
              </div>
            ) : (
              <span className="text-slate-400 truncate">{placeholder}</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedProduct && showClear && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear selected product"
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
              filteredProducts[highlightedIndex]
                ? `${listboxId}-opt-${filteredProducts[highlightedIndex].id}`
                : undefined
            }
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="w-full pl-8 pr-8 py-1.5 bg-white border border-amber-500 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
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
                aria-label="Clear product search"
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
          className="absolute z-50 mt-1 w-full min-w-[290px] sm:min-w-[400px] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          {/* Prominent Top Quick Add Bar inside dropdown */}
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
            <span className="inline-flex items-center gap-1.5 truncate">
              <PlusCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate">
                + Add New Product{query.trim() ? `: "${query.trim()}"` : ''}
              </span>
            </span>
            <span className="text-[10px] font-medium text-amber-700 shrink-0">Quick Create</span>
          </button>

          <div ref={listRef} className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {filteredProducts.length === 0 ? (
              <div className="px-4 py-5 text-center">
                {isLoading ? (
                  <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                    Searching catalog in MySQL...
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs text-slate-600">
                      {query.trim()
                        ? `No product found matching "${query.trim()}"`
                        : 'No products found in catalog yet.'}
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
                      <PlusCircle className="w-3.5 h-3.5" />
                      + Add New Product{query.trim() ? `: "${query.trim()}"` : ''}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {filteredProducts.map((p, idx) => {
                  const isSelected = p.id === value;
                  const isDisabledOpt = isProductDisabled(p);
                  const isActive = idx === highlightedIndex && !isDisabledOpt;
                  const baseU = getProductBaseUnit(p);
                  return (
                    <div
                      key={p.id}
                      id={`${listboxId}-opt-${p.id}`}
                      data-option-idx={idx}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={isDisabledOpt}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onMouseDown={e => {
                        e.preventDefault();
                        if (!isDisabledOpt) handleSelect(p);
                      }}
                      className={`px-3.5 py-2.5 flex items-start justify-between gap-2 transition-colors ${
                        isDisabledOpt
                          ? 'bg-slate-50 text-slate-400 cursor-not-allowed opacity-75'
                          : isActive
                          ? 'bg-amber-50 cursor-pointer'
                          : isSelected
                          ? 'bg-slate-50 cursor-pointer'
                          : 'bg-white hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-mono font-bold text-amber-700 bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 rounded">
                            {p.sku}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {p.name}
                          </span>
                          {isDisabledOpt && (
                            <span className="text-[10px] font-semibold text-slate-500 bg-slate-200/80 px-1.5 py-0.5 rounded">
                              Already in PO
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          {p.category && (
                            <span className="inline-flex items-center gap-1">
                              <Tag className="w-3 h-3 text-slate-400 shrink-0" />
                              {p.category}
                            </span>
                          )}
                          {p.brand && (
                            <span className="text-slate-500">{p.brand}</span>
                          )}
                          <span className="font-mono text-slate-700">
                            ₹{Number(p.unitPrice || 0).toLocaleString('en-IN')}/{baseU}
                          </span>
                          <span className="text-purple-700 font-mono">
                            GST {Number.isFinite(Number(p.gstRate)) ? Number(p.gstRate) : 18}%
                          </span>
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <Package className="w-3 h-3 text-slate-400 shrink-0" />
                            Stock: {formatStockQty(p.currentStock, p.quantityPrecision)} {baseU}
                          </span>
                        </div>
                      </div>
                      {isSelected && !isDisabledOpt && (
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
                      onClick={() => fetchProductsPage(debouncedQuery, page + 1, true)}
                      className="text-xs font-medium text-amber-700 hover:text-amber-800 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                      Load more products
                      {totalRemote !== null ? ` (${remoteRows.length} of ${totalRemote})` : ''}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {filteredProducts.length} shown
              {totalRemote !== null && totalRemote > filteredProducts.length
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
