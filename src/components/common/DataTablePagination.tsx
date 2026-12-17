import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface DataTablePaginationProps {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  loading?: boolean;
  pageSizeOptions?: number[];
  itemLabel?: string;
  onPageChange: (nextPage: number) => void;
  onLimitChange: (nextLimit: number) => void;
}

export const DataTablePagination: React.FC<DataTablePaginationProps> = ({
  page,
  limit,
  total,
  totalPages,
  loading = false,
  pageSizeOptions = [10, 25, 50, 100],
  itemLabel = 'records',
  onPageChange,
  onLimitChange
}) => {
  const safeTotalPages = Math.max(1, totalPages || 1);
  const safePage = Math.min(Math.max(1, page || 1), safeTotalPages);
  const startRecord = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const endRecord = total === 0 ? 0 : Math.min(total, safePage * limit);

  const isFirstPage = safePage <= 1 || total === 0;
  const isLastPage = safePage >= safeTotalPages || total === 0;

  // Build compact numbered page list with ellipses
  const pageNumbers: (number | 'ellipsis-left' | 'ellipsis-right')[] = [];
  if (safeTotalPages <= 7) {
    for (let i = 1; i <= safeTotalPages; i++) {
      pageNumbers.push(i);
    }
  } else {
    pageNumbers.push(1);
    const windowStart = Math.max(2, safePage - 1);
    const windowEnd = Math.min(safeTotalPages - 1, safePage + 1);
    if (windowStart > 2) pageNumbers.push('ellipsis-left');
    for (let i = windowStart; i <= windowEnd; i++) {
      pageNumbers.push(i);
    }
    if (windowEnd < safeTotalPages - 1) pageNumbers.push('ellipsis-right');
    pageNumbers.push(safeTotalPages);
  }

  return (
    <div className="px-3.5 py-3 bg-slate-50/70 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
      {/* Left: Page Size & Summary */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <label htmlFor="dt-page-size" className="text-[11px] font-semibold text-slate-500">
            Rows per page:
          </label>
          <select
            id="dt-page-size"
            value={limit}
            disabled={loading}
            onChange={e => onLimitChange(Number(e.target.value) || 10)}
            className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer disabled:opacity-50"
          >
            {pageSizeOptions.map(opt => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>

        <span className="text-slate-400 hidden sm:inline">•</span>

        <div className="text-[11px] text-slate-600">
          {total === 0 ? (
            <span>No {itemLabel} found</span>
          ) : (
            <span>
              Showing <span className="font-bold text-slate-900">{startRecord}</span>–
              <span className="font-bold text-slate-900">{endRecord}</span> of{' '}
              <span className="font-bold text-slate-900">{total.toLocaleString('en-IN')}</span> {itemLabel}
            </span>
          )}
        </div>
      </div>

      {/* Right: Page indicator & Navigation buttons */}
      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
        <span className="text-[11px] font-medium text-slate-500 mr-1">
          Page <span className="font-bold text-slate-900">{total === 0 ? 0 : safePage}</span> of{' '}
          <span className="font-bold text-slate-900">{total === 0 ? 0 : safeTotalPages}</span>
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={isFirstPage || loading}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            aria-label="Previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>

          <div className="hidden xs:flex sm:flex items-center gap-1">
            {total > 0 &&
              pageNumbers.map(item =>
                typeof item === 'number' ? (
                  <button
                    key={item}
                    type="button"
                    disabled={loading}
                    onClick={() => onPageChange(item)}
                    aria-current={item === safePage ? 'page' : undefined}
                    className={`min-w-[28px] h-7 px-2 rounded-lg font-bold text-xs transition-colors cursor-pointer disabled:opacity-60 ${
                      item === safePage
                        ? 'bg-amber-500 text-white shadow-2xs border border-amber-500'
                        : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {item}
                  </button>
                ) : (
                  <span key={item} className="px-1.5 text-slate-400 select-none">
                    …
                  </span>
                )
              )}
          </div>

          <button
            type="button"
            disabled={isLastPage || loading}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            aria-label="Next page"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
