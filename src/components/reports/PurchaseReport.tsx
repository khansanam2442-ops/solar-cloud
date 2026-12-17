import React, { useMemo, useState, useEffect } from 'react';
import { PurchaseOrder } from '../../types/solar';
import { ReportFilterState, ReportCategoryMeta } from '../../types/reports';
import { exportToCSV } from '../../services/exportImport';
import { storageService } from '../../services/storage';
import { useApp } from '../../context/AppContext';
import { ReportFilterBar } from './ReportFilterBar';
import { DataTablePagination } from '../common/DataTablePagination';
import {
  ShoppingCart,
  PackageCheck,
  Clock,
  Percent,
  Building2,
  Warehouse as WarehouseIcon,
  Loader2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend
} from 'recharts';

const CHART_COLORS = [
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#6366f1',
  '#14b8a6',
  '#e11d48'
];

interface PurchaseReportProps {
  orders?: PurchaseOrder[];
  filters: ReportFilterState;
  onFilterChange: (updated: Partial<ReportFilterState>) => void;
  onFilterReset: () => void;
  meta: ReportCategoryMeta;
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const PurchaseReport: React.FC<PurchaseReportProps> = ({
  filters,
  onFilterChange,
  onFilterReset,
  meta,
  showToast
}) => {
  const { refreshTrigger } = useApp();
  const warehouses = useMemo(() => storageService.getWarehouses(), [refreshTrigger]);

  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(10);
  const [debouncedName, setDebouncedName] = useState<string>(filters.name || '');
  const [sortBy, setSortBy] = useState<'createdAt' | 'poNumber' | 'vendorName' | 'purchaseDate' | 'totalAmount' | 'status'>('purchaseDate');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');

  const [pageOrders, setPageOrders] = useState<PurchaseOrder[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
    hasMore: false
  });
  const [summary, setSummary] = useState({
    overallTotal: 0,
    filteredTotalPurchases: 0,
    totalTaxAmount: 0,
    receivedOrders: 0,
    pendingInbound: 0,
    vendorSpendShare: [] as { name: string; value: number }[]
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');
  const [reloadTick, setReloadTick] = useState<number>(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedName(filters.name || '');
    }, 250);
    return () => clearTimeout(t);
  }, [filters.name]);

  // Reset to page 1 whenever filters change
  useEffect(() => {
    setPage(1);
  }, [filters.fromDate, filters.toDate, debouncedName, filters.status, filters.warehouseId]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setLoadError('');

    storageService
      .fetchPurchaseOrdersPageAsync({
        page,
        limit,
        q: debouncedName,
        status: filters.status || 'ALL',
        fromDate: filters.fromDate || '',
        toDate: filters.toDate || '',
        warehouseId: filters.warehouseId || 'ALL',
        sortBy,
        sortDir
      })
      .then(res => {
        if (cancelled) return;
        setPageOrders(res.data || []);
        setPagination(res.pagination);
        if (res.pagination?.page && res.pagination.page !== page) {
          setPage(res.pagination.page);
        }
        setSummary({
          overallTotal: Number(res.summary?.overallTotal || 0),
          filteredTotalPurchases: Number(res.summary?.filteredTotalPurchases || 0),
          totalTaxAmount: Number(res.summary?.totalTaxAmount || 0),
          receivedOrders: Number(res.summary?.receivedOrders || 0),
          pendingInbound: Number(res.summary?.pendingInbound || 0),
          vendorSpendShare: Array.isArray(res.summary?.vendorSpendShare) ? res.summary.vendorSpendShare : []
        });
      })
      .catch(err => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load purchase orders report.';
        setLoadError(msg);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    page,
    limit,
    debouncedName,
    filters.status,
    filters.fromDate,
    filters.toDate,
    filters.warehouseId,
    sortBy,
    sortDir,
    refreshTrigger,
    reloadTick
  ]);

  const handleSort = (col: 'poNumber' | 'vendorName' | 'purchaseDate' | 'totalAmount' | 'status') => {
    setPage(1);
    if (sortBy === col) {
      setSortDir(prev => (prev === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortBy(col);
      setSortDir(col === 'vendorName' || col === 'poNumber' ? 'ASC' : 'DESC');
    }
  };

  const renderSortIcon = (col: 'poNumber' | 'vendorName' | 'purchaseDate' | 'totalAmount' | 'status') => {
    if (sortBy !== col) return <ArrowUpDown className="w-3 h-3 text-slate-400 opacity-70" />;
    return sortDir === 'ASC'
      ? <ArrowUp className="w-3 h-3 text-amber-600" />
      : <ArrowDown className="w-3 h-3 text-amber-600" />;
  };

  const handleExportCSV = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const exportRes = await storageService.fetchPurchaseOrdersPageAsync({
        page: 1,
        limit: 5000,
        q: debouncedName,
        status: filters.status || 'ALL',
        fromDate: filters.fromDate || '',
        toDate: filters.toDate || '',
        warehouseId: filters.warehouseId || 'ALL',
        sortBy,
        sortDir,
        forExport: true
      });
      const exportRows = exportRes.data || [];
      const headers = [
        'PO Number',
        'Order Date',
        'Vendor Name',
        'Destination Warehouse',
        'Item Count',
        'Subtotal (INR)',
        'GST Tax (INR)',
        'Total Amount (INR)',
        'PO Status',
        'Payment Status',
        'Delivery Date'
      ];
      const rows = exportRows.map(po => [
        po.purchaseNumber,
        po.purchaseDate,
        po.vendorName,
        po.warehouseName || 'Central Solar Logistics Hub',
        po.items ? po.items.length : 0,
        po.subtotal,
        po.taxAmount,
        po.totalAmount,
        po.status,
        po.paymentStatus,
        po.expectedDeliveryDate || po.receivedDate || 'N/A'
      ]);
      exportToCSV(`SolarUrja_Purchase_Report_${new Date().toISOString().slice(0, 10)}`, headers, rows);
      showToast(`Exported ${exportRows.length} purchase orders to CSV`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export purchase report';
      showToast(msg, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const getStatusBadge = (status: PurchaseOrder['status']) => {
    switch (status) {
      case 'RECEIVED':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'PARTIALLY_RECEIVED':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'ORDERED':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'DRAFT':
        return 'bg-slate-100 text-slate-700 border-slate-200';
      case 'CANCELLED':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <div className="space-y-6">
      <ReportFilterBar
        filters={filters}
        onChange={onFilterChange}
        onReset={onFilterReset}
        onExportCSV={handleExportCSV}
        onPrint={() => window.print()}
        categoryMeta={meta}
        totalCount={summary.overallTotal}
        filteredCount={pagination.total}
        showWarehouseFilter={true}
        warehouses={warehouses}
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase">Total Purchases</span>
            <span className="p-2 bg-amber-50 rounded-xl text-amber-600">
              <ShoppingCart className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl font-black text-slate-900 mt-2">
            ₹{summary.filteredTotalPurchases.toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">Across {pagination.total} purchase orders</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase">Received / Fulfilled</span>
            <span className="p-2 bg-emerald-50 rounded-xl text-emerald-600">
              <PackageCheck className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl font-black text-emerald-700 mt-2">
            {summary.receivedOrders} Orders
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">Stock successfully added to warehouse</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase">Pending Inbound</span>
            <span className="p-2 bg-blue-50 rounded-xl text-blue-600">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl font-black text-blue-700 mt-2">
            {summary.pendingInbound} Orders
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">Drafted or issued to manufacturers</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase">GST Input Tax Credit</span>
            <span className="p-2 bg-purple-50 rounded-xl text-purple-600">
              <Percent className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl font-black text-purple-700 mt-2">
            ₹{summary.totalTaxAmount.toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">Eligible for GST portal set-off</p>
        </div>
      </div>

      {/* Donut Chart: Vendor Spend Share */}
      {summary.vendorSpendShare.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs">
          <h3 className="text-sm font-bold text-slate-900 mb-1">Vendor Procurement Spend Share</h3>
          <p className="text-xs text-slate-500 mb-4">Proportion of procurement spend allocated across equipment and service vendors</p>
          <div className="h-64 sm:h-72 w-full flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={summary.vendorSpendShare}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={95}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {summary.vendorSpendShare.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(val: any) => [`₹${Number(val).toLocaleString('en-IN')}`, 'Spend Amount']}
                  contentStyle={{ backgroundColor: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                />
                <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* PO Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Purchase Orders Register</h3>
            <p className="text-xs text-slate-500 mt-0.5">Procurement transactions with manufacturers & suppliers</p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg whitespace-nowrap">
            {pagination.total} Orders
          </span>
        </div>

        {loadError && (
          <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-2">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => setReloadTick(t => t + 1)}
              className="font-bold underline cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        <div className="overflow-x-auto lg:overflow-x-visible">
          <table className="w-full table-auto text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200/60">
                <th className="py-2.5 px-2 w-[11%]">
                  <button
                    type="button"
                    onClick={() => handleSort('poNumber')}
                    className="inline-flex items-center gap-1 hover:text-slate-800 cursor-pointer"
                  >
                    <span>PO #</span>
                    {renderSortIcon('poNumber')}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[10%] whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('purchaseDate')}
                    className="inline-flex items-center gap-1 hover:text-slate-800 cursor-pointer"
                  >
                    <span>Date</span>
                    {renderSortIcon('purchaseDate')}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[16%]">
                  <button
                    type="button"
                    onClick={() => handleSort('vendorName')}
                    className="inline-flex items-center gap-1 hover:text-slate-800 cursor-pointer"
                  >
                    <span>Vendor Name</span>
                    {renderSortIcon('vendorName')}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[15%]">Facility</th>
                <th className="py-2.5 px-1.5 w-[5%] text-center">Items</th>
                <th className="py-2.5 px-2 w-[9%] text-right">Subtotal</th>
                <th className="py-2.5 px-2 w-[8%] text-right">GST</th>
                <th className="py-2.5 px-2 w-[10%] text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('totalAmount')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-800 cursor-pointer ml-auto"
                  >
                    <span>Total</span>
                    {renderSortIcon('totalAmount')}
                  </button>
                </th>
                <th className="py-2.5 px-1.5 w-[9%] text-center">
                  <button
                    type="button"
                    onClick={() => handleSort('status')}
                    className="inline-flex items-center justify-center gap-1 hover:text-slate-800 cursor-pointer"
                  >
                    <span>Status</span>
                    {renderSortIcon('status')}
                  </button>
                </th>
                <th className="py-2.5 px-2 w-[7%] text-center">Payment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[11px] text-slate-700">
              {isLoading && pageOrders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-amber-500 mx-auto mb-2" />
                    <p className="font-semibold text-slate-600">Loading purchase orders...</p>
                  </td>
                </tr>
              ) : pageOrders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <Building2 className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    <p className="font-semibold text-slate-600">No purchase orders found matching your filters</p>
                    <p className="text-[11px] text-slate-400 mt-1">Try clearing or relaxing your filter parameters</p>
                  </td>
                </tr>
              ) : (
                pageOrders.map(po => (
                  <tr key={po.id} className="hover:bg-slate-50/60 transition-colors align-top">
                    <td className="py-2.5 px-2 font-bold text-slate-900 whitespace-nowrap font-mono">
                      {po.purchaseNumber}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-slate-600 font-mono">{po.purchaseDate}</td>
                    <td className="py-2.5 px-2 font-medium text-slate-900 break-words leading-snug">{po.vendorName}</td>
                    <td className="py-2.5 px-2 text-slate-700 break-words leading-snug">
                      <div className="flex items-start gap-1 font-medium text-slate-800">
                        <WarehouseIcon className="w-3 h-3 text-amber-600 shrink-0 mt-0.5" />
                        <span>{po.warehouseName || 'Central Solar Logistics Hub'}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-1.5 text-center font-semibold text-slate-700 tabular-nums">
                      {po.items ? po.items.length : 0}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      ₹{po.subtotal.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      ₹{po.taxAmount.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      ₹{po.totalAmount.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-1.5 text-center">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded-md text-[10px] font-bold border leading-tight ${getStatusBadge(
                          po.status
                        )}`}
                      >
                        {po.status === 'PARTIALLY_RECEIVED' ? 'PARTIAL' : po.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded-sm text-[9px] font-bold uppercase tracking-wider leading-tight ${
                          po.paymentStatus === 'PAID'
                            ? 'bg-emerald-100 text-emerald-800'
                            : po.paymentStatus === 'PARTIALLY_PAID'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {(po.paymentStatus || 'UNPAID').replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <DataTablePagination
          page={pagination.page}
          limit={limit}
          total={pagination.total}
          totalPages={pagination.totalPages}
          loading={isLoading}
          itemLabel="purchase orders"
          onPageChange={nextPage => setPage(nextPage)}
          onLimitChange={nextLimit => {
            setLimit(nextLimit);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
};

