import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { SolarProject } from '../../types/solar';
import { apiClient } from '../../services/apiClient';
import {
  Search,
  ChevronDown,
  X,
  Check,
  Loader2,
  FolderKanban,
  MapPin,
  Zap,
  User,
  AlertCircle,
  RefreshCw
} from 'lucide-react';

interface SearchableProjectSelectProps {
  value: string;
  projects: SolarProject[];
  onChange: (project: SolarProject | null) => void;
  selectedProjectHint?: SolarProject | null;
  placeholder?: string;
  noneLabel?: string;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  error?: string;
  id?: string;
  showClear?: boolean;
}

const PAGE_LIMIT = 20;

export const SearchableProjectSelect: React.FC<SearchableProjectSelectProps> = ({
  value,
  projects,
  onChange,
  selectedProjectHint,
  placeholder = 'Search project by code, title, customer, or city...',
  noneLabel = '— None / Direct —',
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
  const [remoteRows, setRemoteRows] = useState<SolarProject[]>([]);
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

  const selectedProject = useMemo(
    () =>
      (selectedProjectHint && selectedProjectHint.id === value ? selectedProjectHint : null) ||
      projects.find(p => p.id === value) ||
      remoteRows.find(p => p.id === value) ||
      null,
    [selectedProjectHint, projects, remoteRows, value]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const fetchProjectsPage = useCallback(
    async (searchTerm: string, nextPage: number, append: boolean) => {
      const reqId = ++searchReqIdRef.current;
      setFetchError(null);
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      try {
        const res = await apiClient.searchProjects({
          q: searchTerm,
          page: nextPage,
          limit: PAGE_LIMIT
        });
        if (reqId !== searchReqIdRef.current) return;
        const rows = (res.data || []) as SolarProject[];
        setRemoteRows(prev => {
          if (!append) return rows;
          const seen = new Set(prev.map(item => item.id));
          return [...prev, ...rows.filter(item => !seen.has(item.id))];
        });
        setPage(res.pagination?.page || nextPage);
        setHasMore(Boolean(res.pagination?.hasMore));
        setTotalRemote(
          typeof res.pagination?.total === 'number' ? res.pagination.total : null
        );
      } catch (err: any) {
        if (reqId === searchReqIdRef.current) {
          setFetchError(err?.message || 'Unable to load projects from MySQL.');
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
    fetchProjectsPage(debouncedQuery, 1, false);
  }, [isOpen, debouncedQuery, fetchProjectsPage]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchesProject = (p: SolarProject) => {
      if (!q) return true;
      const fields = [
        p.projectCode,
        p.title,
        p.customerName,
        p.city,
        p.siteAddress,
        p.location,
        p.status,
        p.id
      ]
        .filter(Boolean)
        .map(v => String(v).toLowerCase());
      return fields.some(f => f.includes(q));
    };

    const byId = new Map<string, SolarProject>();
    for (const p of projects) {
      if (matchesProject(p)) byId.set(p.id, p);
    }
    for (const p of remoteRows) {
      if (!byId.has(p.id) && matchesProject(p)) byId.set(p.id, p);
    }
    return Array.from(byId.values());
  }, [projects, remoteRows, query]);

  useEffect(() => {
    if (highlightedIndex >= filteredProjects.length) {
      setHighlightedIndex(Math.max(0, filteredProjects.length - 1));
    }
  }, [filteredProjects.length, highlightedIndex]);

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
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, isOpen]);

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    setHighlightedIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
  };

  const handleSelect = (project: SolarProject | null) => {
    onChange(project);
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
          filteredProjects.length === 0 ? 0 : (prev + 1) % filteredProjects.length
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev =>
          filteredProjects.length === 0
            ? 0
            : (prev - 1 + filteredProjects.length) % filteredProjects.length
        );
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(Math.max(0, filteredProjects.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (filteredProjects[highlightedIndex]) {
          handleSelect(filteredProjects[highlightedIndex]);
        }
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        setQuery('');
        break;
      default:
        break;
    }
  };

  const listboxId = id ? `${id}-listbox` : 'project-combobox-listbox';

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
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 border rounded-xl text-sm transition-colors select-none ${
            disabled
              ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
              : error
              ? 'bg-white border-red-400 text-slate-900 cursor-pointer hover:border-red-500'
              : 'bg-white border-slate-300 text-slate-900 cursor-pointer hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500'
          }`}
        >
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {selectedProject ? (
              <div className="min-w-0 flex-1 truncate">
                {selectedProject.projectCode && (
                  <span className="font-mono text-xs text-slate-500 mr-1.5">
                    [{selectedProject.projectCode}]
                  </span>
                )}
                <span className="font-semibold text-slate-900">{selectedProject.title}</span>
                {selectedProject.customerName && (
                  <span className="text-slate-500 text-xs"> · {selectedProject.customerName}</span>
                )}
              </div>
            ) : (
              <span className="text-slate-400 truncate text-xs">{placeholder}</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {selectedProject && showClear && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear selected project"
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
              filteredProjects[highlightedIndex]
                ? `${listboxId}-opt-${filteredProjects[highlightedIndex].id}`
                : undefined
            }
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="w-full pl-8 pr-8 py-2 border border-amber-500 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20"
            autoComplete="off"
          />
          {query ? (
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search text"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-amber-500 absolute right-3 top-1/2 -translate-y-1/2 rotate-180 pointer-events-none" />
          )}
        </div>
      )}

      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
        >
          {showClear && (
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => handleSelect(null)}
              className={`w-full px-3 py-2 text-left text-xs font-medium border-b border-slate-100 flex items-center justify-between transition-colors cursor-pointer ${
                !value
                  ? 'bg-amber-50/70 text-amber-900'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <span>{noneLabel}</span>
              {!value && <Check className="w-3.5 h-3.5 text-amber-600" />}
            </button>
          )}

          <div ref={listRef} className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {isLoading && filteredProjects.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                <span>Searching projects...</span>
              </div>
            ) : fetchError && filteredProjects.length === 0 ? (
              <div className="px-4 py-4 text-center text-xs text-red-600 space-y-2">
                <div className="flex items-center justify-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{fetchError}</span>
                </div>
                <button
                  type="button"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => fetchProjectsPage(debouncedQuery, 1, false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" /> Retry
                </button>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                No matching projects found{query ? ` for "${query}"` : ''}.
              </div>
            ) : (
              <>
                {filteredProjects.map((proj, idx) => {
                  const isHighlighted = idx === highlightedIndex;
                  const isSelected = proj.id === value;
                  return (
                    <div
                      key={proj.id}
                      id={`${listboxId}-opt-${proj.id}`}
                      data-option-idx={idx}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onMouseDown={e => {
                        e.preventDefault();
                        handleSelect(proj);
                      }}
                      className={`px-3 py-2.5 cursor-pointer flex items-start justify-between gap-2 transition-colors ${
                        isHighlighted
                          ? 'bg-amber-50 text-slate-900'
                          : isSelected
                          ? 'bg-amber-50/40 text-slate-900'
                          : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-xs text-slate-900 truncate inline-flex items-center gap-1">
                            <FolderKanban className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            {proj.title}
                          </span>
                          {proj.projectCode && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">
                              {proj.projectCode}
                            </span>
                          )}
                          {proj.status && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-medium">
                              {proj.status}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          {proj.customerName && (
                            <span className="inline-flex items-center gap-1 truncate max-w-[200px]">
                              <User className="w-3 h-3 text-slate-400 shrink-0" />
                              {proj.customerName}
                            </span>
                          )}
                          {Number(proj.capacityKw) > 0 && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Zap className="w-3 h-3 text-amber-500 shrink-0" />
                              {proj.capacityKw} kW
                            </span>
                          )}
                          {(proj.city || proj.siteAddress) && (
                            <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                              {proj.city || proj.siteAddress}
                            </span>
                          )}
                        </div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />}
                    </div>
                  );
                })}

                {hasMore && (
                  <div className="px-3 py-2 bg-slate-50 text-center">
                    <button
                      type="button"
                      disabled={isLoadingMore}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => fetchProjectsPage(debouncedQuery, page + 1, true)}
                      className="text-xs font-medium text-amber-700 hover:text-amber-800 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                      Load more projects
                      {totalRemote !== null ? ` (${remoteRows.length} of ${totalRemote})` : ''}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {filteredProjects.length} shown
              {totalRemote !== null && totalRemote > filteredProjects.length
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
