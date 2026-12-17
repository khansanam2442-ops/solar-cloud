import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, MapPin, Search, X } from 'lucide-react';
import {
  getCitiesForIndiaState,
  normalizeIndiaStateName,
  searchIndiaCities,
  searchIndiaStates
} from '../../utils/indiaLocations';

interface PortalPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpwards: boolean;
}

function useDropdownPortalPosition(
  anchorRef: React.RefObject<HTMLDivElement | null>,
  isOpen: boolean
): PortalPosition | null {
  const [pos, setPos] = useState<PortalPosition | null>(null);

  const updatePos = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpwards = spaceBelow < 210 && spaceAbove > spaceBelow;
    const availableSpace = openUpwards ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(150, Math.min(260, availableSpace));
    setPos({
      top: openUpwards ? rect.top - 4 : rect.bottom + 4,
      left: rect.left,
      width: rect.width,
      maxHeight,
      openUpwards
    });
  }, [anchorRef]);

  useEffect(() => {
    if (!isOpen) {
      setPos(null);
      return;
    }
    updatePos();
    const handleReposition = () => updatePos();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updatePos]);

  return pos;
}

interface StateAutocompleteProps {
  value: string;
  onChange: (stateName: string) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: string;
  id?: string;
  size?: 'sm' | 'md';
  showClear?: boolean;
}

export const StateAutocomplete: React.FC<StateAutocompleteProps> = ({
  value,
  onChange,
  placeholder = 'Search State / Union Territory...',
  disabled = false,
  error,
  id,
  size = 'sm',
  showClear = true
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const normalizedValue = useMemo(() => normalizeIndiaStateName(value), [value]);
  const filteredStates = useMemo(() => searchIndiaStates(query), [query]);
  const portalPos = useDropdownPortalPosition(containerRef, isOpen);

  useEffect(() => {
    if (highlightedIndex >= filteredStates.length) {
      setHighlightedIndex(Math.max(0, filteredStates.length - 1));
    }
  }, [filteredStates.length, highlightedIndex]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!portalRef.current || !portalRef.current.contains(target))
      ) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const optionEl = listRef.current.querySelector<HTMLElement>(
      `[data-option-index="${highlightedIndex}"]`
    );
    if (optionEl) {
      optionEl.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    setQuery('');
    const currentIdx = normalizedValue
      ? filteredStates.findIndex(s => s.name === normalizedValue)
      : 0;
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const handleSelect = (stateName: string) => {
    onChange(stateName);
    setIsOpen(false);
    setQuery('');
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    onChange('');
    setQuery('');
    setHighlightedIndex(0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setHighlightedIndex(prev =>
          filteredStates.length === 0 ? 0 : (prev + 1) % filteredStates.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          filteredStates.length === 0
            ? 0
            : (prev - 1 + filteredStates.length) % filteredStates.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, filteredStates.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (filteredStates[highlightedIndex]) {
          handleSelect(filteredStates[highlightedIndex].name);
        }
        break;
      case 'Escape':
      case 'Tab':
        setIsOpen(false);
        setQuery('');
        break;
      default:
        break;
    }
  };

  const sizeClasses =
    size === 'md'
      ? 'px-3 py-2 text-sm rounded-lg border-slate-300'
      : 'px-2.5 py-2.5 text-xs rounded-xl border-slate-200';

  const listboxId = id ? `${id}-listbox` : undefined;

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
          className={`w-full flex items-center justify-between gap-1.5 border bg-white transition-colors select-none ${sizeClasses} ${
            disabled
              ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
              : error
              ? 'border-red-400 text-slate-900 cursor-pointer hover:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20'
              : 'text-slate-900 cursor-pointer hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500'
          }`}
        >
          <span className={`min-w-0 flex-1 truncate ${normalizedValue ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
            {normalizedValue || placeholder}
          </span>
          <div className="flex items-center gap-0.5 shrink-0">
            {normalizedValue && showClear && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear state"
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
          <Search className="w-3.5 h-3.5 text-amber-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={normalizedValue ? `Selected: ${normalizedValue}` : placeholder}
            autoComplete="off"
            className={`w-full pl-8 pr-7 bg-white border border-amber-500 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/25 ${
              size === 'md' ? 'py-2 text-sm rounded-lg' : 'py-2.5 text-xs rounded-xl'
            }`}
          />
          {query && (
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                setQuery('');
                setHighlightedIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear state search"
              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {isOpen &&
        portalPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={portalRef}
            id={listboxId}
            role="listbox"
            style={{
              position: 'fixed',
              top: portalPos.openUpwards ? undefined : portalPos.top,
              bottom: portalPos.openUpwards ? window.innerHeight - portalPos.top : undefined,
              left: portalPos.left,
              width: Math.max(portalPos.width, 230),
              zIndex: 120
            }}
            className="bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div
              ref={listRef}
              style={{ maxHeight: portalPos.maxHeight }}
              className="overflow-y-auto divide-y divide-slate-100"
            >
              {filteredStates.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-500">
                  No state or Union Territory found matching &ldquo;{query.trim()}&rdquo;
                </div>
              ) : (
                filteredStates.map((st, idx) => {
                  const isSelected = normalizedValue === st.name;
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <button
                      key={st.isoCode}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-option-index={idx}
                      onMouseDown={e => {
                        e.preventDefault();
                        handleSelect(st.name);
                      }}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                        isHighlighted
                          ? 'bg-amber-50 text-amber-900'
                          : isSelected
                          ? 'bg-slate-50 text-slate-900 font-semibold'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate font-medium">{st.name}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            st.type === 'UT'
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {st.type === 'UT' ? 'UT' : 'State'}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-amber-600" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 text-[10px] text-slate-500 flex items-center justify-between">
              <span>{filteredStates.length} of 36 States &amp; UTs</span>
              <span>↑↓ Navigate · Enter Select</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

interface CityAutocompleteProps {
  stateName: string;
  value: string;
  onChange: (cityName: string) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: string;
  id?: string;
  size?: 'sm' | 'md';
  showClear?: boolean;
}

export const CityAutocomplete: React.FC<CityAutocompleteProps> = ({
  stateName,
  value,
  onChange,
  placeholder = 'Search City / Town...',
  disabled = false,
  error,
  id,
  size = 'sm',
  showClear = true
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const normalizedState = useMemo(() => normalizeIndiaStateName(stateName), [stateName]);
  const stateCities = useMemo(() => getCitiesForIndiaState(normalizedState), [normalizedState]);
  const hasStateSelected = Boolean(normalizedState) && stateCities.length > 0;
  const trimmedValue = String(value || '').trim();

  const { matches, totalMatches } = useMemo(() => {
    if (!hasStateSelected) {
      return { matches: [] as string[], totalMatches: 0 };
    }
    const res = searchIndiaCities(normalizedState, query, 150);
    // Preserve an existing saved city record from DB if it's not in the standard list and matches the current query
    if (
      trimmedValue &&
      !res.matches.some(c => c.toLowerCase() === trimmedValue.toLowerCase()) &&
      (!query.trim() || trimmedValue.toLowerCase().includes(query.trim().toLowerCase()))
    ) {
      return {
        matches: [trimmedValue, ...res.matches],
        totalMatches: res.totalMatches + 1
      };
    }
    return res;
  }, [hasStateSelected, normalizedState, query, trimmedValue]);

  const portalPos = useDropdownPortalPosition(containerRef, isOpen);

  useEffect(() => {
    if (highlightedIndex >= matches.length) {
      setHighlightedIndex(Math.max(0, matches.length - 1));
    }
  }, [matches.length, highlightedIndex]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!portalRef.current || !portalRef.current.contains(target))
      ) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const optionEl = listRef.current.querySelector<HTMLElement>(
      `[data-option-index="${highlightedIndex}"]`
    );
    if (optionEl) {
      optionEl.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    setQuery('');
    const idx = trimmedValue
      ? matches.findIndex(c => c.toLowerCase() === trimmedValue.toLowerCase())
      : 0;
    setHighlightedIndex(idx >= 0 ? idx : 0);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const handleSelect = (cityName: string) => {
    onChange(cityName);
    setIsOpen(false);
    setQuery('');
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    onChange('');
    setQuery('');
    setHighlightedIndex(0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setHighlightedIndex(prev =>
          matches.length === 0 ? 0 : (prev + 1) % matches.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          matches.length === 0 ? 0 : (prev - 1 + matches.length) % matches.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, matches.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (matches[highlightedIndex]) {
          handleSelect(matches[highlightedIndex]);
        }
        break;
      case 'Escape':
      case 'Tab':
        setIsOpen(false);
        setQuery('');
        break;
      default:
        break;
    }
  };

  const sizeClasses =
    size === 'md'
      ? 'px-3 py-2 text-sm rounded-lg border-slate-300'
      : 'px-2.5 py-2.5 text-xs rounded-xl border-slate-200';

  const listboxId = id ? `${id}-listbox` : undefined;
  const effectiveDisabled = disabled;

  return (
    <div ref={containerRef} className="relative w-full">
      {!isOpen ? (
        <div
          id={id}
          role="combobox"
          tabIndex={effectiveDisabled ? -1 : 0}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-disabled={effectiveDisabled}
          onClick={handleOpen}
          onKeyDown={e => {
            if (!effectiveDisabled && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
              e.preventDefault();
              handleOpen();
            }
          }}
          className={`w-full flex items-center justify-between gap-1.5 border bg-white transition-colors select-none ${sizeClasses} ${
            effectiveDisabled
              ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
              : error
              ? 'border-red-400 text-slate-900 cursor-pointer hover:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20'
              : 'text-slate-900 cursor-pointer hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500'
          }`}
        >
          <span className={`min-w-0 flex-1 truncate ${trimmedValue ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
            {trimmedValue || (hasStateSelected ? placeholder : 'Select State first...')}
          </span>
          <div className="flex items-center gap-0.5 shrink-0">
            {trimmedValue && showClear && !effectiveDisabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear city"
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
          <Search className="w-3.5 h-3.5 text-amber-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              hasStateSelected
                ? trimmedValue
                  ? `Selected: ${trimmedValue} (type to search ${normalizedState})`
                  : `Search city in ${normalizedState}...`
                : 'Select a State / UT first...'
            }
            autoComplete="off"
            className={`w-full pl-8 pr-7 bg-white border border-amber-500 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/25 ${
              size === 'md' ? 'py-2 text-sm rounded-lg' : 'py-2.5 text-xs rounded-xl'
            }`}
          />
          {query && (
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                setQuery('');
                setHighlightedIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear city search"
              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {isOpen &&
        portalPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={portalRef}
            id={listboxId}
            role="listbox"
            style={{
              position: 'fixed',
              top: portalPos.openUpwards ? undefined : portalPos.top,
              bottom: portalPos.openUpwards ? window.innerHeight - portalPos.top : undefined,
              left: portalPos.left,
              width: Math.max(portalPos.width, 220),
              zIndex: 120
            }}
            className="bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            {!hasStateSelected ? (
              <div className="px-3.5 py-4 text-center text-xs text-slate-500 space-y-1">
                <MapPin className="w-4 h-4 text-amber-500 mx-auto" />
                <p className="font-semibold text-slate-700">Select a State / Union Territory first</p>
                <p className="text-[11px] text-slate-400">
                  Cities will load automatically based on the selected state.
                </p>
              </div>
            ) : (
              <>
                <div
                  ref={listRef}
                  style={{ maxHeight: portalPos.maxHeight }}
                  className="overflow-y-auto divide-y divide-slate-100"
                >
                  {matches.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-slate-500">
                      No city found matching &ldquo;{query.trim()}&rdquo; in {normalizedState}
                    </div>
                  ) : (
                    matches.map((cityName, idx) => {
                      const isSelected = trimmedValue.toLowerCase() === cityName.toLowerCase();
                      const isHighlighted = idx === highlightedIndex;
                      return (
                        <button
                          key={cityName}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          data-option-index={idx}
                          onMouseDown={e => {
                            e.preventDefault();
                            handleSelect(cityName);
                          }}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            isHighlighted
                              ? 'bg-amber-50 text-amber-900'
                              : isSelected
                              ? 'bg-slate-50 text-slate-900 font-semibold'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate font-medium">{cityName}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 text-[10px] text-slate-500 flex items-center justify-between">
                  <span className="truncate">
                    {totalMatches > matches.length
                      ? `Showing ${matches.length} of ${totalMatches} matches`
                      : `${totalMatches} cities in ${normalizedState}`}
                  </span>
                  <span className="shrink-0">Type to filter</span>
                </div>
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
