import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { useModuleData } from '../../hooks/useModuleData';
import {
  SalesInvoice,
  InvoiceLineItem,
  BankAccount,
  Customer,
  ProductItem,
  ProductPackage,
  ProductPackageItem,
  Warehouse,
  CustomerInvoiceBomOption,
  CustomerInvoiceBomLookupResult
} from '../../types/solar';
import { PrintPortal, triggerSafeWindowPrint } from '../common/PrintPortal';
import { SearchableCustomerSelect } from '../common/SearchableCustomerSelect';
import { QuickCustomerModal } from '../common/QuickCustomerModal';
import { ProductPackagesModal } from './ProductPackagesModal';
import {
  BomTaxInvoiceTemplate,
  buildBomTaxInvoiceDataFromSalesInvoice
} from './BomTaxInvoiceTemplate';
import { generateBomTaxInvoicePdf } from '../../utils/bomTaxInvoicePdf';
import { determineVendorSupplyType } from '../../utils/gstTaxUtils';
import {
  computePriceForUnit,
  convertToBaseQuantity,
  formatStockQty,
  formatUnitIncompatibilityMessage,
  getAvailableUnitsForProduct,
  getProductBaseUnit,
  roundStockInternal
} from '../../utils/units';
import {
  FileText,
  Plus,
  Search,
  CheckCircle,
  Clock,
  Trash2,
  Eye,
  AlertCircle,
  X,
  Printer,
  Download,
  DollarSign,
  PackageCheck,
  Loader2,
  Mail,
  Pencil,
  CreditCard,
  Landmark,
  Layers,
  UserPlus,
  Wrench,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';

type DraftInvoiceLineItem = Omit<InvoiceLineItem, 'id'> & { id?: string };

const PRESET_PAYMENT_TERMS = [
  'Immediate',
  '15 Days Net',
  '30 Days Net',
  'Advance Milestone'
];

const isInstallationLineItem = (item: { sku?: string | null; description?: string | null }): boolean => {
  const sku = String(item?.sku || '').trim().toUpperCase();
  const desc = String(item?.description || '').trim().toLowerCase();
  return sku === 'SVC-INSTALL' || desc === 'installation charge' || desc === 'installation charges';
};

const buildInstallationLineItem = (
  amount: number,
  taxRate: number,
  existingId?: string,
  hsnCode: string = '9954'
): DraftInvoiceLineItem => {
  const safeAmount = Math.max(0, Number(Number(amount || 0).toFixed(2)));
  const safeRate = Math.min(100, Math.max(0, Number.isFinite(Number(taxRate)) ? Number(taxRate) : 0));
  const taxAmt = Number(((safeAmount * safeRate) / 100).toFixed(2));
  return {
    id: existingId || `ili-install-${Date.now()}`,
    sku: 'SVC-INSTALL',
    description: 'Installation Charges',
    hsnCode: hsnCode || '9954',
    quantity: 1,
    unit: 'LS',
    baseQuantity: 1,
    baseUnit: 'LS',
    conversionFactor: 1,
    unitPrice: safeAmount,
    taxRatePercent: safeRate,
    taxAmount: taxAmt,
    totalAmount: Number((safeAmount + taxAmt).toFixed(2))
  };
};

const normalizeLineItemsWithInstallLast = <T extends DraftInvoiceLineItem>(items: T[]): T[] => {
  const nonInstallItems: T[] = [];
  let installItem: T | null = null;
  for (const it of items || []) {
    if (isInstallationLineItem(it)) {
      if (!installItem) {
        const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
        const unitPrice = Math.max(0, Number(it.unitPrice || 0));
        const rate = Math.min(100, Math.max(0, Number(it.taxRatePercent || 0)));
        const baseAmt = qty * unitPrice;
        const taxAmt = Number(((baseAmt * rate) / 100).toFixed(2));
        installItem = {
          ...it,
          sku: 'SVC-INSTALL',
          description: 'Installation Charges',
          hsnCode: it.hsnCode || '9954',
          quantity: qty,
          unit: 'LS',
          baseQuantity: qty,
          baseUnit: 'LS',
          conversionFactor: 1,
          unitPrice,
          taxRatePercent: rate,
          taxAmount: taxAmt,
          totalAmount: Number((baseAmt + taxAmt).toFixed(2))
        };
      }
    } else {
      nonInstallItems.push(it);
    }
  }
  return installItem ? [...nonInstallItems, installItem] : nonInstallItems;
};

const getEffectiveGstPercent = (inv: Pick<SalesInvoice, 'gstPercent' | 'subtotal' | 'taxAmount' | 'items'>): number => {
  if (inv.gstPercent !== undefined && inv.gstPercent !== null && Number.isFinite(Number(inv.gstPercent))) {
    return Number(inv.gstPercent);
  }
  const sub = Number(inv.subtotal || 0);
  const tax = Number(inv.taxAmount || 0);
  if (sub > 0 && tax >= 0) {
    return Number(((tax / sub) * 100).toFixed(2));
  }
  if (Array.isArray(inv.items) && inv.items.length > 0) {
    return Number(inv.items[0].taxRatePercent || 0);
  }
  return 0;
};

export const InvoiceCreator: React.FC = () => {
  const { refreshTrigger, triggerRefresh, showToast, openEmailModal } = useApp();
  const { currentUser, isAdmin, isCustomer, hasPermission } = useAuth();
  const canManageInvoices = !isCustomer && (isAdmin || hasPermission('finance.invoices'));
  const roleNorm = String(currentUser?.role || '').trim().toUpperCase();
  const canEditGst =
    !isCustomer &&
    (roleNorm === 'ADMIN' ||
      roleNorm === 'SUPER ADMIN' ||
      roleNorm === 'ACCOUNTANT' ||
      roleNorm === 'ACCOUNTS MANAGER');

  const [localUpdateCounter, setLocalUpdateCounter] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<SalesInvoice | null>(null);
  const [viewingInvoiceId, setViewingInvoiceId] = useState<string | null>(null);
  const [confirmDeleteInvoice, setConfirmDeleteInvoice] = useState<SalesInvoice | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<SalesInvoice | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payMode, setPayMode] = useState('Bank NEFT/RTGS');
  const [payBankAccountId, setPayBankAccountId] = useState('');
  const [payReference, setPayReference] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isQuickCustomerOpen, setIsQuickCustomerOpen] = useState(false);
  const [quickCustomerPrefill, setQuickCustomerPrefill] = useState('');
  const [isPackagesModalOpen, setIsPackagesModalOpen] = useState(false);

  // Form states
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formCustomerGst, setFormCustomerGst] = useState('');
  const [formCustomerState, setFormCustomerState] = useState('');
  const [formCustomerAddress, setFormCustomerAddress] = useState('');
  const [formCustomerConsumerNo, setFormCustomerConsumerNo] = useState('');
  const [formCustomerSanctionedLoad, setFormCustomerSanctionedLoad] = useState<number>(0);
  const [formSupplyType, setFormSupplyType] = useState<'INTRA_STATE' | 'INTER_STATE'>('INTRA_STATE');
  const [formManualGstPercent, setFormManualGstPercent] = useState<string>('0');
  const [formProjectId, setFormProjectId] = useState('');
  const [formBomId, setFormBomId] = useState('');
  const [formQuotationId, setFormQuotationId] = useState('');
  const [bomLookupLoading, setBomLookupLoading] = useState(false);
  const [bomLookupResult, setBomLookupResult] = useState<CustomerInvoiceBomLookupResult | null>(null);
  const [bomValidationError, setBomValidationError] = useState<string | null>(null);
  const bomLookupSeqRef = useRef(0);
  const [formInvoiceType, setFormInvoiceType] =
    useState<SalesInvoice['invoiceType']>('TAX_INVOICE');
  const [formStatus, setFormStatus] = useState<SalesInvoice['status'] | string>('ISSUED');
  const [formInvoiceDate, setFormInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [formDueDate, setFormDueDate] = useState(
    new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10)
  );
  const [formPaymentTerms, setFormPaymentTerms] = useState('15 Days Net');
  const [formNotes, setFormNotes] = useState('');
  const [formDeductStock, setFormDeductStock] = useState(true);
  const [formWarehouseId, setFormWarehouseId] = useState('');
  const [formBankAccountId, setFormBankAccountId] = useState('');
  const [formInitialPaidAmount, setFormInitialPaidAmount] = useState<number>(0);
  const [formPaymentMode, setFormPaymentMode] = useState('Bank NEFT/RTGS');
  const [formPaymentReference, setFormPaymentReference] = useState('');

  // Dynamic items in modal
  const [lineItems, setLineItems] = useState<DraftInvoiceLineItem[]>([]);
  const [itemMode, setItemMode] = useState<'PRODUCT' | 'PACKAGE'>('PRODUCT');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [customItemDesc, setCustomItemDesc] = useState('');
  const [itemHsn, setItemHsn] = useState('85414011');
  const [itemQty, setItemQty] = useState<number>(1);
  const [itemUnit, setItemUnit] = useState('NOS');
  const [itemUnitPrice, setItemUnitPrice] = useState<number>(0);
  const [itemTaxRate, setItemTaxRate] = useState<number>(0);

  const { revision } = useModuleData([
    'sales_invoices',
    'boms',
    'customers',
    'projects',
    'products',
    'product_packages',
    'warehouses'
  ]);

  useEffect(() => {
    const handleStorageUpdate = () => setLocalUpdateCounter(c => c + 1);
    window.addEventListener('solarpulse_storage_updated', handleStorageUpdate);
    return () => window.removeEventListener('solarpulse_storage_updated', handleStorageUpdate);
  }, []);

  useEffect(() => {
    let mounted = true;
    storageService
      .fetchAccountingBankAccountsAsync()
      .then(list => {
        if (!mounted || !Array.isArray(list)) return;
        const active = list.filter((b: any) => b && b.isActive !== false);
        setBankAccounts(active);
        const primary = active.find((b: any) => b.isPrimary) || active[0];
        if (primary) {
          setPayBankAccountId(prev => (prev && active.some((b: any) => b.id === prev) ? prev : primary.id));
          setFormBankAccountId(prev => (prev && active.some((b: any) => b.id === prev) ? prev : primary.id));
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  // Storage data
  const invoices = useMemo(
    () => storageService.getSalesInvoices(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const customers = useMemo(
    () => storageService.getCustomers(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const projects = useMemo(
    () => storageService.getProjects(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const products = useMemo(
    () => storageService.getProducts(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const productPackages = useMemo<ProductPackage[]>(
    () => storageService.getProductPackages(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const warehouses = useMemo<Warehouse[]>(
    () => storageService.getWarehouses(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const boms = useMemo(
    () => storageService.getBOMs(),
    [refreshTrigger, localUpdateCounter, revision]
  );
  const settings = useMemo(
    () => storageService.getSettings(),
    [refreshTrigger, localUpdateCounter, viewingInvoiceId, revision]
  );
  const viewingInvoice = useMemo(
    () => (viewingInvoiceId ? invoices.find(inv => inv.id === viewingInvoiceId) || null : null),
    [viewingInvoiceId, invoices]
  );

  const buildTaxInvoiceDataForInvoice = (inv: SalesInvoice) =>
    buildBomTaxInvoiceDataFromSalesInvoice({
      invoice: inv,
      settings,
      customers,
      projects,
      products,
      warehouses,
      boms,
      bankAccounts,
      defaultWarehouse: storageService.getDefaultWarehouse()
    });

  const viewingInvoiceTaxData = useMemo(
    () => (viewingInvoice ? buildTaxInvoiceDataForInvoice(viewingInvoice) : null),
    [viewingInvoice, settings, customers, projects, products, warehouses, boms, bankAccounts]
  );

  const handleDownloadInvoicePdf = (inv: SalesInvoice) => {
    try {
      const data = buildTaxInvoiceDataForInvoice(inv);
      const pdf = generateBomTaxInvoicePdf(data);
      const safeName = (inv.invoiceNumber || 'Tax_Invoice').replace(/[^a-zA-Z0-9_-]/g, '_');
      pdf.save(`${safeName}.pdf`);
      showToast(`Tax Invoice ${inv.invoiceNumber} downloaded as PDF`, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to generate invoice PDF', 'error');
    }
  };

  const getProductAvailableStock = (prod: ProductItem | undefined, whId: string): number => {
    if (!prod) return 0;
    if (whId && prod.warehouseStocks && Object.keys(prod.warehouseStocks).length > 0) {
      return Number(prod.warehouseStocks[whId] ?? 0);
    }
    return Number(prod.currentStock || 0);
  };

  const getPackageAvailableQty = (pkg: ProductPackage | undefined, whId: string): number => {
    if (!pkg || !Array.isArray(pkg.items) || pkg.items.length === 0) return 0;
    let minQty = Infinity;
    for (const comp of pkg.items) {
      const prod = products.find(p => p.id === comp.productId);
      const avail = getProductAvailableStock(prod, whId);
      const baseNeed = Number(comp.baseQuantity || comp.quantity || 0);
      if (baseNeed <= 0) continue;
      const ratio = Math.floor((avail / baseNeed) * 10000) / 10000;
      minQty = Math.min(minQty, ratio);
    }
    return Number.isFinite(minQty) ? Math.max(0, roundStockInternal(minQty)) : 0;
  };

  const builderSelectedProduct = useMemo(
    () => products.find(p => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );
  const builderSelectedPackage = useMemo(
    () => productPackages.find(p => p.id === selectedPackageId) || null,
    [productPackages, selectedPackageId]
  );
  const builderUnitConversion = useMemo(() => {
    if (!builderSelectedProduct) return null;
    return convertToBaseQuantity(itemQty, itemUnit, builderSelectedProduct);
  }, [builderSelectedProduct, itemQty, itemUnit]);

  // Calculations for summary metrics
  const metrics = useMemo(() => {
    const active = invoices.filter(inv => inv.status !== 'CANCELLED');
    const totalInvoiced = active.reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0);
    const totalPaid = active.reduce((sum, inv) => {
      const paid = inv.paidAmount != null ? Number(inv.paidAmount) : inv.status === 'PAID' ? Number(inv.totalAmount || 0) : 0;
      const refunded = Number(inv.refundedAmount || 0);
      return sum + Math.max(0, paid - refunded);
    }, 0);
    const totalPending = active
      .filter(inv => inv.status !== 'DRAFT')
      .reduce((sum, inv) => {
        const total = Number(inv.totalAmount) || 0;
        const returned = Number(inv.returnedAmount) || 0;
        const netPaid = Math.max(
          0,
          (inv.paidAmount != null ? Number(inv.paidAmount) : inv.status === 'PAID' ? total : 0) -
            (Number(inv.refundedAmount) || 0)
        );
        const bal = inv.balanceAmount != null ? Number(inv.balanceAmount) : Math.max(0, total - returned - netPaid);
        return sum + Math.max(0, bal);
      }, 0);
    const totalTax = active.reduce((sum, inv) => sum + (Number(inv.taxAmount) || 0), 0);

    return { totalInvoiced, totalPaid, totalPending, totalTax };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return invoices.filter(inv => {
      const matchesSearch =
        (inv.invoiceNumber || '').toLowerCase().includes(q) ||
        (inv.customerName || '').toLowerCase().includes(q) ||
        (inv.projectTitle && inv.projectTitle.toLowerCase().includes(q));
      const matchesStatus = statusFilter === 'ALL' || inv.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [invoices, searchQuery, statusFilter]);

  const selectedCustomer = useMemo(
    () => customers.find(c => c.id === formCustomerId) || null,
    [customers, formCustomerId]
  );

  const applySelectedBomOptionToLineItems = (
    option: CustomerInvoiceBomOption,
    gstOverride?: number
  ) => {
    setLineItems(prev => {
      const nonInstall = prev.filter(it => !isInstallationLineItem(it));
      const prevInstall = prev.find(it => isInstallationLineItem(it));
      const fallbackGst =
        gstOverride !== undefined
          ? gstOverride
          : prevInstall && Number.isFinite(Number(prevInstall.taxRatePercent))
          ? Number(prevInstall.taxRatePercent)
          : formManualGstPercent.trim() !== '' && Number.isFinite(Number(formManualGstPercent))
          ? Math.min(100, Math.max(0, Number(formManualGstPercent)))
          : Number(itemTaxRate || 0);
      const installRow = buildInstallationLineItem(
        Number(option.amount || 0),
        fallbackGst,
        prevInstall?.id,
        prevInstall?.hsnCode || '9954'
      );
      return [...nonInstall, installRow];
    });
  };

  const fetchAndApplyCustomerBom = async (opts: {
    customerId?: string;
    customerName?: string;
    projectId?: string;
    bomId?: string;
    quotationId?: string;
    preserveExistingInstallAmount?: boolean;
    gstRateOverride?: number;
  }) => {
    const seq = ++bomLookupSeqRef.current;
    const custId = (opts.customerId || '').trim();
    const custName = (opts.customerName || '').trim();

    if (!custId && !custName) {
      setBomLookupLoading(false);
      setBomLookupResult(null);
      setBomValidationError(null);
      setFormBomId('');
      setFormQuotationId('');
      setLineItems(prev => prev.filter(it => !isInstallationLineItem(it)));
      return;
    }

    setBomLookupLoading(true);
    setBomValidationError(null);
    try {
      const res = await storageService.lookupCustomerInvoiceBomAsync({
        customerId: custId,
        customerName: custName,
        projectId: (opts.projectId || '').trim(),
        bomId: (opts.bomId || '').trim(),
        quotationId: (opts.quotationId || '').trim()
      });
      if (bomLookupSeqRef.current !== seq) return;

      setBomLookupResult(res);
      if (res.found && res.selected && Number(res.selected.amount) > 0) {
        setFormBomId(res.selected.bomId || '');
        setFormQuotationId(res.selected.quotationId || '');
        setBomValidationError(null);
        if (!opts.preserveExistingInstallAmount) {
          applySelectedBomOptionToLineItems(res.selected, opts.gstRateOverride);
        }
      } else {
        setFormBomId('');
        setFormQuotationId('');
        const errMsg =
          res.message ||
          'No associated BOM or Quotation with a valid amount was found in MySQL for this customer.';
        setBomValidationError(errMsg);
        if (!opts.preserveExistingInstallAmount) {
          setLineItems(prev => prev.filter(it => !isInstallationLineItem(it)));
        }
      }
    } catch (err: any) {
      if (bomLookupSeqRef.current !== seq) return;
      const errMsg =
        err?.message || 'Unable to fetch customer BOM from MySQL. Please verify database connectivity.';
      setBomLookupResult(null);
      setBomValidationError(errMsg);
      if (!opts.preserveExistingInstallAmount) {
        setFormBomId('');
        setFormQuotationId('');
        setLineItems(prev => prev.filter(it => !isInstallationLineItem(it)));
      }
    } finally {
      if (bomLookupSeqRef.current === seq) {
        setBomLookupLoading(false);
      }
    }
  };

  const resetInvoiceForm = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const dueStr = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
    bomLookupSeqRef.current += 1;
    setEditingInvoice(null);
    setFormCustomerId('');
    setFormCustomerGst('');
    setFormCustomerState('');
    setFormCustomerAddress('');
    setFormCustomerConsumerNo('');
    setFormCustomerSanctionedLoad(0);
    setFormSupplyType('INTRA_STATE');
    setFormManualGstPercent('0');
    setFormProjectId('');
    setFormBomId('');
    setFormQuotationId('');
    setBomLookupLoading(false);
    setBomLookupResult(null);
    setBomValidationError(null);
    setFormInvoiceType('TAX_INVOICE');
    setFormStatus('ISSUED');
    setFormInvoiceDate(todayStr);
    setFormDueDate(dueStr);
    setFormPaymentTerms('15 Days Net');
    setFormNotes('');
    setFormDeductStock(true);
    const defaultWh = warehouses.find(w => w.isDefault && w.status === 'ACTIVE') || warehouses[0];
    setFormWarehouseId(defaultWh?.id || '');
    setFormInitialPaidAmount(0);
    setFormPaymentMode('Bank NEFT/RTGS');
    setFormPaymentReference('');
    const primaryBank = bankAccounts.find(b => b.isPrimary) || bankAccounts[0];
    setFormBankAccountId(primaryBank?.id || '');
    setLineItems([]);
    setItemMode('PRODUCT');
    setSelectedProductId('');
    setSelectedPackageId('');
    setCustomItemDesc('');
    setItemHsn('85414011');
    setItemQty(1);
    setItemUnit('NOS');
    setItemUnitPrice(0);
    setItemTaxRate(0);
    setFormError(null);
    setIsQuickCustomerOpen(false);
    setQuickCustomerPrefill('');
  };

  const openCreateModal = () => {
    resetInvoiceForm();
    setIsFormModalOpen(true);
  };

  const openEditModal = (inv: SalesInvoice) => {
    const fallbackToday = new Date().toISOString().slice(0, 10);
    const matchedCust = customers.find(c => c.id === inv.customerId) || null;
    bomLookupSeqRef.current += 1;
    setViewingInvoiceId(null);
    setEditingInvoice(inv);
    setFormCustomerId(inv.customerId || '');
    setFormCustomerGst(inv.customerGst || matchedCust?.gstNumber || '');
    setFormCustomerState(inv.customerState || matchedCust?.state || '');
    setFormCustomerAddress(inv.customerAddress || matchedCust?.siteAddress || '');
    setFormCustomerConsumerNo(
      inv.customerElectricityConsumerNo || matchedCust?.electricityConsumerNo || ''
    );
    setFormCustomerSanctionedLoad(
      Number(inv.customerSanctionedLoadKw ?? matchedCust?.sanctionedLoadKw ?? 0) || 0
    );

    const inferredSupplyType: 'INTRA_STATE' | 'INTER_STATE' =
      inv.supplyType === 'INTER_STATE' ||
      (Number(inv.igstAmount || 0) > 0 && Number(inv.cgstAmount || 0) <= 0)
        ? 'INTER_STATE'
        : 'INTRA_STATE';
    setFormSupplyType(inferredSupplyType);

    // Deduplicate Installation Charges and place it strictly last
    const rawItems = Array.isArray(inv.items) ? inv.items : [];
    const mappedItems: DraftInvoiceLineItem[] = rawItems.map(it =>
      isInstallationLineItem(it)
        ? { ...it, sku: it.sku || 'SVC-INSTALL', description: 'Installation Charges' }
        : {
            ...it,
            isPackage: Boolean(it.isPackage || it.packageId),
            baseQuantity: it.baseQuantity ?? Number(it.quantity || 0),
            baseUnit: it.baseUnit || it.unit || 'NOS',
            conversionFactor: it.conversionFactor ?? 1
          }
    );
    const cleanedItems = normalizeLineItemsWithInstallLast(mappedItems);
    const existingInstallRow = cleanedItems.find(it => isInstallationLineItem(it));
    const existingInstallAmount = existingInstallRow
      ? Number(existingInstallRow.quantity || 1) * Number(existingInstallRow.unitPrice || 0)
      : 0;

    const effectiveGst = getEffectiveGstPercent(inv);
    setFormManualGstPercent(String(effectiveGst));
    setItemTaxRate(effectiveGst);
    setFormProjectId(inv.projectId || '');
    setFormBomId(inv.bomId || '');
    setFormQuotationId(inv.quotationId || '');
    setBomLookupResult(null);
    setBomValidationError(null);
    setFormInvoiceType(inv.invoiceType || 'TAX_INVOICE');
    setFormStatus(inv.status || 'ISSUED');
    setFormInvoiceDate((inv.invoiceDate || '').slice(0, 10) || fallbackToday);
    setFormDueDate((inv.dueDate || '').slice(0, 10) || fallbackToday);
    setFormPaymentTerms(inv.paymentTerms || '15 Days Net');
    setFormNotes(inv.notes || '');
    setFormDeductStock(Boolean(inv.deductStock));
    const defaultWh = warehouses.find(w => w.isDefault && w.status === 'ACTIVE') || warehouses[0];
    setFormWarehouseId(inv.warehouseId || defaultWh?.id || '');
    setFormBankAccountId(
      inv.bankAccountId || bankAccounts.find(b => b.isPrimary)?.id || bankAccounts[0]?.id || ''
    );
    setFormInitialPaidAmount(Number(inv.paidAmount || 0));
    setFormPaymentMode('Bank NEFT/RTGS');
    setFormPaymentReference('');
    setLineItems(cleanedItems);
    setItemMode('PRODUCT');
    setSelectedProductId('');
    setSelectedPackageId('');
    setCustomItemDesc('');
    setItemHsn('85414011');
    setItemQty(1);
    setItemUnit('NOS');
    setItemUnitPrice(0);
    setFormError(null);
    setIsQuickCustomerOpen(false);
    setQuickCustomerPrefill('');
    setIsFormModalOpen(true);

    if (inv.customerId || inv.customerName) {
      void fetchAndApplyCustomerBom({
        customerId: inv.customerId,
        customerName: inv.customerName,
        projectId: inv.projectId,
        bomId: inv.bomId,
        quotationId: inv.quotationId,
        preserveExistingInstallAmount: existingInstallAmount > 0,
        gstRateOverride: effectiveGst
      });
    }
  };

  const closeFormModal = () => {
    if (isSaving) return;
    setIsFormModalOpen(false);
    resetInvoiceForm();
  };

  const applyGstRateToAllItems = (rate: number) => {
    const safeRate = Math.min(100, Math.max(0, Number.isFinite(rate) ? rate : 0));
    setItemTaxRate(safeRate);
    setLineItems(prev =>
      normalizeLineItemsWithInstallLast(
        prev.map(it => {
          const qty = Number(it.quantity) || 0;
          const price = Number(it.unitPrice) || 0;
          const baseAmount = qty * price;
          const taxAmt = Number(((baseAmount * safeRate) / 100).toFixed(2));
          const totalAmt = Number((baseAmount + taxAmt).toFixed(2));
          return {
            ...it,
            taxRatePercent: safeRate,
            taxAmount: taxAmt,
            totalAmount: totalAmt
          };
        })
      )
    );
  };

  const handleSelectCustomer = (cust: Customer | null) => {
    setFormError(null);
    if (!cust) {
      bomLookupSeqRef.current += 1;
      setFormCustomerId('');
      setFormCustomerGst('');
      setFormCustomerState('');
      setFormCustomerAddress('');
      setFormCustomerConsumerNo('');
      setFormCustomerSanctionedLoad(0);
      setFormSupplyType('INTRA_STATE');
      setFormBomId('');
      setFormQuotationId('');
      setBomLookupLoading(false);
      setBomLookupResult(null);
      setBomValidationError(null);
      setLineItems(prev => prev.filter(it => !isInstallationLineItem(it)));
      return;
    }

    setFormCustomerId(cust.id);
    setFormCustomerGst(cust.gstNumber || '');
    setFormCustomerState(cust.state || '');
    const fullAddress =
      [cust.siteAddress, cust.city, cust.state, cust.pincode].filter(Boolean).join(', ') ||
      cust.siteAddress ||
      '';
    setFormCustomerAddress(fullAddress);
    setFormCustomerConsumerNo(cust.electricityConsumerNo || '');
    setFormCustomerSanctionedLoad(Number(cust.sanctionedLoadKw || 0) || 0);

    const supplyRes = determineVendorSupplyType({
      companyGst: settings.companyGst,
      companyAddress: settings.companyAddress,
      vendorState: cust.state,
      vendorGst: cust.gstNumber,
      vendorAddress: fullAddress
    });
    setFormSupplyType(supplyRes.supplyType);

    // Auto-match customer's project if none or mismatched
    const matchingProj = projects.find(
      p =>
        p.customerId === cust.id ||
        (p.customerName || '').trim().toLowerCase() === cust.name.trim().toLowerCase()
    );
    const hasValidExistingProject =
      Boolean(formProjectId) &&
      projects.some(
        p =>
          p.id === formProjectId &&
          (p.customerId === cust.id ||
            (p.customerName || '').trim().toLowerCase() === cust.name.trim().toLowerCase())
      );
    const resolvedProjectId = hasValidExistingProject
      ? formProjectId
      : cust.activeProjectId || matchingProj?.id || '';
    if (resolvedProjectId !== formProjectId) {
      setFormProjectId(resolvedProjectId);
    }

    // Apply customer GST configuration if present (or 0 if EXEMPT / non-GST)
    let configuredRate: number | null = null;
    if (cust.gstType === 'EXEMPT' || cust.gstApplicable === false) {
      configuredRate = 0;
    } else if (
      cust.defaultGstRate !== undefined &&
      cust.defaultGstRate !== null &&
      Number.isFinite(Number(cust.defaultGstRate))
    ) {
      configuredRate = Math.min(100, Math.max(0, Number(cust.defaultGstRate)));
    }

    if (configuredRate !== null) {
      setFormManualGstPercent(String(configuredRate));
      applyGstRateToAllItems(configuredRate);
    }

    void fetchAndApplyCustomerBom({
      customerId: cust.id,
      customerName: cust.name,
      projectId: resolvedProjectId,
      gstRateOverride: configuredRate !== null ? configuredRate : undefined
    });
  };

  const handleManualGstInput = (raw: string) => {
    setFormManualGstPercent(raw);
    if (raw.trim() === '') return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return;
    applyGstRateToAllItems(parsed);
  };

  // When a product is selected in line item builder — respect current manual GST configuration rather than hardcoding 12%
  const handleProductSelect = (prodId: string) => {
    setSelectedProductId(prodId);
    if (!prodId) return;
    const prod = products.find(p => p.id === prodId);
    if (prod) {
      const baseU = getProductBaseUnit(prod);
      setCustomItemDesc(prod.name);
      setItemHsn(prod.hsnCode || '85414011');
      setItemUnit(baseU);
      setItemUnitPrice(prod.sellingPrice || prod.unitPrice || 0);
      if (
        formManualGstPercent.trim() !== '' &&
        Number.isFinite(Number(formManualGstPercent))
      ) {
        setItemTaxRate(Number(formManualGstPercent));
      } else if (
        prod.gstRate !== undefined &&
        prod.gstRate !== null &&
        Number.isFinite(Number(prod.gstRate))
      ) {
        setItemTaxRate(Number(prod.gstRate));
      }
    }
  };

  const handleItemUnitChange = (nextUnit: string) => {
    setItemUnit(nextUnit);
    if (!selectedProductId) return;
    const prod = products.find(p => p.id === selectedProductId);
    if (!prod) return;
    const baseU = getProductBaseUnit(prod);
    const basePrice = Number(prod.sellingPrice || prod.unitPrice || 0);
    setItemUnitPrice(computePriceForUnit(basePrice, baseU, nextUnit, prod.unitConversions));
  };

  const handlePackageSelect = (pkgId: string) => {
    setSelectedPackageId(pkgId);
    if (!pkgId) return;
    const pkg = productPackages.find(p => p.id === pkgId);
    if (!pkg) return;
    setCustomItemDesc(pkg.name);
    setItemHsn(pkg.hsnCode || '85414011');
    setItemUnit(pkg.packageUnit || 'SET');
    setItemUnitPrice(Number(pkg.sellingPrice || 0));
    if (
      formManualGstPercent.trim() !== '' &&
      Number.isFinite(Number(formManualGstPercent)) &&
      Number(formManualGstPercent) > 0
    ) {
      setItemTaxRate(Number(formManualGstPercent));
    } else if (
      pkg.gstRate !== undefined &&
      pkg.gstRate !== null &&
      Number.isFinite(Number(pkg.gstRate))
    ) {
      setItemTaxRate(Number(pkg.gstRate));
    }
  };

  const handleAddLineItem = () => {
    if (itemMode === 'PACKAGE' && !selectedPackageId) {
      showToast('Please select a Product Package bundle to add', 'warning');
      return;
    }
    if (!customItemDesc.trim()) {
      showToast('Please enter an item description', 'warning');
      return;
    }
    if (!Number.isFinite(itemQty) || itemQty <= 0 || !Number.isFinite(itemUnitPrice) || itemUnitPrice < 0) {
      showToast('Quantity must be greater than 0 and Unit Price cannot be negative', 'warning');
      return;
    }

    const effectiveRate = canEditGst
      ? Number.isFinite(Number(itemTaxRate))
        ? Math.min(100, Math.max(0, Number(itemTaxRate)))
        : 0
      : Number(formManualGstPercent || itemTaxRate || 0);

    const pkg = itemMode === 'PACKAGE' ? productPackages.find(p => p.id === selectedPackageId) : undefined;
    const prod = itemMode === 'PRODUCT' ? products.find(p => p.id === selectedProductId) : undefined;

    const candidateInstall =
      itemMode === 'PRODUCT' &&
      isInstallationLineItem({
        sku: prod?.sku,
        description: customItemDesc.trim()
      });

    let resolvedUnit = candidateInstall ? 'LS' : itemUnit.trim() || prod?.unit || 'NOS';
    let baseQuantity = roundStockInternal(itemQty);
    let baseUnit = resolvedUnit;
    let conversionFactor = 1;

    if (itemMode === 'PRODUCT' && prod && !candidateInstall) {
      const conv = convertToBaseQuantity(itemQty, resolvedUnit, prod);
      if (!conv.isCompatible) {
        showToast(
          formatUnitIncompatibilityMessage(prod.name, resolvedUnit, conv.baseUnit, 'sale'),
          'warning'
        );
        return;
      }
      if (
        prod.allowFractionalSale === false &&
        Math.abs(conv.baseQty - Math.round(conv.baseQty)) > 0.0001
      ) {
        showToast(
          `Fractional sales are disabled for ${prod.name} (base unit: ${conv.baseUnit}).`,
          'warning'
        );
        return;
      }
      baseQuantity = conv.baseQty;
      baseUnit = conv.baseUnit;
      conversionFactor = conv.conversionFactor;
    } else if (pkg) {
      resolvedUnit = pkg.packageUnit || 'SET';
      baseUnit = resolvedUnit;
    }

    const baseAmount = itemQty * itemUnitPrice;
    const taxAmt = Number(((baseAmount * effectiveRate) / 100).toFixed(2));
    const totalAmt = Number((baseAmount + taxAmt).toFixed(2));

    if (candidateInstall) {
      showToast(
        'Installation Charges is automatically populated from the customer’s BOM in MySQL.',
        'info'
      );
      return;
    }

    const newItem: DraftInvoiceLineItem = {
      productId: prod?.id,
      packageId: pkg?.id,
      isPackage: Boolean(pkg),
      packageComponents: pkg?.items,
      sku: pkg?.sku || prod?.sku,
      description: customItemDesc.trim(),
      hsnCode: itemHsn.trim(),
      quantity: itemQty,
      unit: resolvedUnit,
      baseQuantity,
      baseUnit,
      conversionFactor,
      unitPrice: itemUnitPrice,
      taxRatePercent: effectiveRate,
      taxAmount: taxAmt,
      totalAmount: totalAmt
    };

    setLineItems(prev => normalizeLineItemsWithInstallLast([...prev, newItem]));
    setSelectedProductId('');
    setSelectedPackageId('');
    setCustomItemDesc('');
    setItemQty(1);
    setItemUnit('NOS');
    setItemUnitPrice(0);
    const fallbackRate =
      formManualGstPercent.trim() !== '' && Number.isFinite(Number(formManualGstPercent))
        ? Number(formManualGstPercent)
        : effectiveRate;
    setItemTaxRate(fallbackRate);
  };

  const handleUpdateLineItem = (index: number, patch: Partial<DraftInvoiceLineItem>) => {
    const existingItem = lineItems[index];
    if (
      existingItem &&
      patch.unit !== undefined &&
      existingItem.productId &&
      !existingItem.isPackage &&
      !isInstallationLineItem(existingItem)
    ) {
      const prod = products.find(p => p.id === existingItem.productId);
      if (prod) {
        const check = convertToBaseQuantity(Number(existingItem.quantity || 0), patch.unit, prod);
        if (!check.isCompatible) {
          showToast(
            formatUnitIncompatibilityMessage(prod.name, patch.unit, check.baseUnit, 'sale'),
            'warning'
          );
          return;
        }
      }
    }

    setLineItems(prev => {
      const updated = prev.map((it, i) => {
        if (i !== index) return it;
        const isInstall = isInstallationLineItem(it);
        const merged: DraftInvoiceLineItem = isInstall
          ? {
              ...it,
              hsnCode: patch.hsnCode !== undefined ? patch.hsnCode : it.hsnCode,
              taxRatePercent:
                patch.taxRatePercent !== undefined ? patch.taxRatePercent : it.taxRatePercent
            }
          : { ...it, ...patch };
        if (merged.productId && !merged.isPackage && !isInstall) {
          const prod = products.find(p => p.id === merged.productId);
          if (prod) {
            if (patch.unit !== undefined && patch.unit !== it.unit && patch.unitPrice === undefined) {
              const baseU = getProductBaseUnit(prod);
              const basePrice = Number(prod.sellingPrice || prod.unitPrice || 0);
              merged.unitPrice = computePriceForUnit(basePrice, baseU, patch.unit, prod.unitConversions);
            }
            const conv = convertToBaseQuantity(Number(merged.quantity || 0), merged.unit, prod);
            merged.baseQuantity = conv.baseQty;
            merged.baseUnit = conv.baseUnit;
            merged.conversionFactor = conv.conversionFactor;
          }
        }
        const nextQty = merged.quantity;
        const nextPrice = merged.unitPrice;
        const nextTaxRate = merged.taxRatePercent;
        const safeQty = Number.isFinite(Number(nextQty)) ? Number(nextQty) : 0;
        const safePrice = Number.isFinite(Number(nextPrice)) ? Math.max(0, Number(nextPrice)) : 0;
        const safeTaxRate = Number.isFinite(Number(nextTaxRate))
          ? Math.min(100, Math.max(0, Number(nextTaxRate)))
          : 0;
        const baseAmount = safeQty * safePrice;
        const taxAmt = Number(((baseAmount * safeTaxRate) / 100).toFixed(2));
        const totalAmt = Number((baseAmount + taxAmt).toFixed(2));
        return {
          ...merged,
          quantity: safeQty,
          unitPrice: safePrice,
          taxRatePercent: safeTaxRate,
          taxAmount: taxAmt,
          totalAmount: totalAmt
        };
      });

      if (patch.taxRatePercent !== undefined) {
        const distinctRates = new Set(updated.map(u => Number(u.taxRatePercent || 0)));
        if (distinctRates.size === 1) {
          setFormManualGstPercent(String(Array.from(distinctRates)[0]));
        } else {
          setFormManualGstPercent('');
        }
      }
      return normalizeLineItemsWithInstallLast(updated);
    });
  };

  const handleSelectBomOptionKey = (optionKey: string) => {
    if (!bomLookupResult?.options?.length) return;
    const picked = bomLookupResult.options.find(o => o.optionKey === optionKey);
    if (!picked) return;
    setBomLookupResult(prev => (prev ? { ...prev, selected: picked, found: picked.amount > 0 } : prev));
    if (picked.amount > 0) {
      setFormBomId(picked.bomId || '');
      setFormQuotationId(picked.quotationId || '');
      setBomValidationError(null);
      if (picked.projectId && projects.some(p => p.id === picked.projectId)) {
        setFormProjectId(picked.projectId);
      }
      applySelectedBomOptionToLineItems(picked);
    } else {
      setFormBomId('');
      setFormQuotationId('');
      setBomValidationError(
        `Associated ${picked.source === 'QUOTATION' ? 'Quotation' : 'BOM'} (${picked.code}) has ₹0 amount. Please add BOM line items first.`
      );
      setLineItems(prev => prev.filter(it => !isInstallationLineItem(it)));
    }
  };

  const handleRemoveLineItem = (index: number) => {
    setLineItems(prev => {
      const target = prev[index];
      if (target && isInstallationLineItem(target)) return prev;
      return prev.filter((_, i) => i !== index);
    });
  };

  const installationChargeAmount = useMemo(() => {
    const installRow = lineItems.find(it => isInstallationLineItem(it));
    if (!installRow) return 0;
    return Number(((Number(installRow.quantity) || 0) * (Number(installRow.unitPrice) || 0)).toFixed(2));
  }, [lineItems]);

  const formSubtotal = useMemo(() => {
    return Number(
      lineItems
        .reduce((acc, it) => acc + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0)
        .toFixed(2)
    );
  }, [lineItems]);

  const formTaxTotal = useMemo(() => {
    return Number(
      lineItems.reduce((acc, it) => acc + (Number(it.taxAmount) || 0), 0).toFixed(2)
    );
  }, [lineItems]);

  const formEffectiveGstPercent = useMemo(() => {
    if (formManualGstPercent.trim() !== '' && Number.isFinite(Number(formManualGstPercent))) {
      return Number(formManualGstPercent);
    }
    if (formSubtotal > 0) {
      return Number(((formTaxTotal / formSubtotal) * 100).toFixed(2));
    }
    return 0;
  }, [formManualGstPercent, formSubtotal, formTaxTotal]);

  const formCgstAmount =
    formSupplyType === 'INTER_STATE' ? 0 : Number((formTaxTotal / 2).toFixed(2));
  const formSgstAmount =
    formSupplyType === 'INTER_STATE' ? 0 : Number((formTaxTotal - formCgstAmount).toFixed(2));
  const formIgstAmount = formSupplyType === 'INTER_STATE' ? formTaxTotal : 0;

  const formGrandTotal = Number((formSubtotal + formTaxTotal).toFixed(2));

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !canManageInvoices) return;
    setFormError(null);

    if (!formCustomerId && !editingInvoice?.customerName) {
      const msg = 'Please select a customer';
      setFormError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (lineItems.length === 0) {
      const msg = 'Please add at least one line item to the invoice';
      setFormError(msg);
      showToast(msg, 'warning');
      return;
    }

    for (let i = 0; i < lineItems.length; i++) {
      const it = lineItems[i];
      if (!String(it.description || '').trim()) {
        const msg = `Line item #${i + 1} must have a description`;
        setFormError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) {
        const msg = `Quantity for "${it.description}" must be greater than zero`;
        setFormError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (!Number.isFinite(it.unitPrice) || it.unitPrice < 0) {
        const msg = `Unit price for "${it.description}" cannot be negative`;
        setFormError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (it.productId && !it.isPackage && !isInstallationLineItem(it)) {
        const prod = products.find(p => p.id === it.productId);
        if (prod) {
          const conv = convertToBaseQuantity(it.quantity, it.unit, prod);
          if (!conv.isCompatible) {
            const msg = formatUnitIncompatibilityMessage(prod.name, it.unit, conv.baseUnit, 'sale');
            setFormError(msg);
            showToast(msg, 'warning');
            return;
          }
          if (
            prod.allowFractionalSale === false &&
            Math.abs(conv.baseQty - Math.round(conv.baseQty)) > 0.0001
          ) {
            const msg = `Fractional sales are disabled for "${prod.name}" (base unit: ${conv.baseUnit}).`;
            setFormError(msg);
            showToast(msg, 'warning');
            return;
          }
        }
      }
    }

    // Deduplicate Installation Charges and strictly place it as the LAST line item
    const computedRows: InvoiceLineItem[] = lineItems.map((it, idx) => {
      const qty = Number(it.quantity) || 0;
      const price = Number(it.unitPrice) || 0;
      const rate = Number.isFinite(Number(it.taxRatePercent)) ? Number(it.taxRatePercent) : 0;
      const baseAmt = qty * price;
      const tAmt = Number(((baseAmt * rate) / 100).toFixed(2));
      let baseQuantity = it.baseQuantity ?? roundStockInternal(qty);
      let baseUnit = it.baseUnit || it.unit;
      let conversionFactor = it.conversionFactor ?? 1;
      if (it.productId && !it.isPackage && !isInstallationLineItem(it)) {
        const prod = products.find(p => p.id === it.productId);
        if (prod) {
          const conv = convertToBaseQuantity(qty, it.unit, prod);
          baseQuantity = conv.baseQty;
          baseUnit = conv.baseUnit;
          conversionFactor = conv.conversionFactor;
        }
      }
      return {
        ...it,
        id: it.id || `ili-${Date.now()}-${idx}`,
        sku: isInstallationLineItem(it) ? 'SVC-INSTALL' : it.sku,
        description: isInstallationLineItem(it) ? 'Installation Charges' : it.description,
        quantity: qty,
        baseQuantity,
        baseUnit,
        conversionFactor,
        unitPrice: price,
        taxRatePercent: rate,
        taxAmount: tAmt,
        totalAmount: Number((baseAmt + tAmt).toFixed(2))
      };
    });

    const normalizedLineItems = normalizeLineItemsWithInstallLast(computedRows) as InvoiceLineItem[];
    const installRow = normalizedLineItems.find(it => isInstallationLineItem(it));
    if (!installRow || Number(installRow.unitPrice || 0) <= 0) {
      const msg =
        bomValidationError ||
        'No associated BOM amount found for the selected customer/project. Create an approved BOM or Quotation before saving this Tax Invoice.';
      setFormError(msg);
      showToast(msg, 'warning');
      return;
    }

    const finalSubtotal = Number(
      normalizedLineItems.reduce((acc, it) => acc + it.quantity * it.unitPrice, 0).toFixed(2)
    );
    const finalTaxTotal = Number(
      normalizedLineItems.reduce((acc, it) => acc + it.taxAmount, 0).toFixed(2)
    );
    const finalGrandTotal = Number((finalSubtotal + finalTaxTotal).toFixed(2));
    const finalInstallCharge = normalizedLineItems
      .filter(it => isInstallationLineItem(it))
      .reduce((acc, it) => acc + it.quantity * it.unitPrice, 0);

    const customer = customers.find(c => c.id === formCustomerId);
    const project = projects.find(p => p.id === formProjectId);
    const now = new Date().toISOString();
    const isEditing = Boolean(editingInvoice);

    const existingPaid = Number(editingInvoice?.paidAmount ?? 0);
    const existingReturned = Number(editingInvoice?.returnedAmount ?? 0);
    const existingRefunded = Number(editingInvoice?.refundedAmount ?? 0);
    const maxPayable = Math.max(0, Number((finalGrandTotal - existingReturned + existingRefunded).toFixed(2)));
    let requestedPaid = existingPaid;
    if (formStatus === 'PAID') {
      requestedPaid = Math.max(existingPaid, maxPayable);
    } else if (formStatus === 'PARTIAL') {
      if (!Number.isFinite(formInitialPaidAmount) || formInitialPaidAmount <= 0) {
        const msg = 'Enter the partial payment amount received (> ₹0).';
        setFormError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (formInitialPaidAmount > maxPayable + 0.01) {
        const msg = `Partial paid amount cannot exceed ₹${maxPayable.toLocaleString('en-IN')}.`;
        setFormError(msg);
        showToast(msg, 'warning');
        return;
      }
      requestedPaid = Math.max(existingPaid, Number(formInitialPaidAmount.toFixed(2)));
    }
    const isRecordingSettlement =
      (formStatus === 'PAID' || formStatus === 'PARTIAL') && requestedPaid > existingPaid + 0.01;
    const selectedBank = bankAccounts.find(b => b.id === formBankAccountId);
    if (isRecordingSettlement && bankAccounts.length > 0 && !formBankAccountId) {
      const msg = 'Please select a Cash / Bank account to deposit the received payment into.';
      setFormError(msg);
      showToast(msg, 'warning');
      return;
    }

    const netPaid = Math.max(0, requestedPaid - existingRefunded);
    const nextBalanceAmount =
      formStatus === 'PAID'
        ? 0
        : Math.max(0, Number((finalGrandTotal - existingReturned - netPaid).toFixed(2)));

    const isInterState = formSupplyType === 'INTER_STATE';
    const nextIgst = isInterState ? finalTaxTotal : 0;
    const nextCgst = isInterState ? 0 : Number((finalTaxTotal / 2).toFixed(2));
    const nextSgst = isInterState ? 0 : Number((finalTaxTotal - nextCgst).toFixed(2));

    const alreadyDeducted = Boolean(editingInvoice?.stockDeducted);
    const canDeductNow =
      !alreadyDeducted &&
      formDeductStock &&
      formStatus !== 'DRAFT' &&
      formStatus !== 'CANCELLED';

    // Pre-submit stock validation when stock deduction applies
    if (
      (canDeductNow || alreadyDeducted) &&
      formStatus !== 'DRAFT' &&
      formStatus !== 'CANCELLED'
    ) {
      const requiredByProduct = new Map<string, number>();
      const addNeed = (pid: string, qtyBase: number) => {
        if (!pid || qtyBase <= 0) return;
        requiredByProduct.set(pid, roundStockInternal((requiredByProduct.get(pid) || 0) + qtyBase));
      };
      for (const it of normalizedLineItems) {
        if (it.isPackage && Array.isArray(it.packageComponents) && it.packageComponents.length > 0) {
          for (const comp of it.packageComponents) {
            const compBase = Number(comp.baseQuantity || comp.quantity || 0);
            addNeed(comp.productId, roundStockInternal(it.quantity * compBase));
          }
        } else if (it.productId && !isInstallationLineItem(it)) {
          addNeed(it.productId, Number(it.baseQuantity || it.quantity || 0));
        }
      }

      const prevByProduct = new Map<string, number>();
      if (alreadyDeducted && editingInvoice) {
        const sameWh = !editingInvoice.warehouseId || !formWarehouseId || editingInvoice.warehouseId === formWarehouseId;
        if (sameWh) {
          for (const oldIt of editingInvoice.items || []) {
            if (oldIt.isPackage && Array.isArray(oldIt.packageComponents)) {
              for (const comp of oldIt.packageComponents) {
                const cBase = Number(comp.baseQuantity || comp.quantity || 0);
                prevByProduct.set(
                  comp.productId,
                  roundStockInternal((prevByProduct.get(comp.productId) || 0) + Number(oldIt.quantity || 0) * cBase)
                );
              }
            } else if (oldIt.productId && !isInstallationLineItem(oldIt)) {
              const prod = products.find(p => p.id === oldIt.productId);
              const oldBase = oldIt.baseQuantity ?? convertToBaseQuantity(Number(oldIt.quantity || 0), oldIt.unit, prod).baseQty;
              prevByProduct.set(
                oldIt.productId,
                roundStockInternal((prevByProduct.get(oldIt.productId) || 0) + Number(oldBase || 0))
              );
            }
          }
        }
      }

      for (const [pid, needed] of requiredByProduct.entries()) {
        const prod = products.find(p => p.id === pid);
        if (!prod) continue;
        const baseU = getProductBaseUnit(prod);
        const precision = prod.quantityPrecision ?? 3;
        const availNow = getProductAvailableStock(prod, formWarehouseId);
        const effectiveAvail = roundStockInternal(availNow + (prevByProduct.get(pid) || 0));
        if (needed > effectiveAvail + 0.0001) {
          const msg = `Insufficient stock for "${prod.name}" (${prod.sku}): needs ${formatStockQty(needed, precision)} ${baseU}, available ${formatStockQty(effectiveAvail, precision)} ${baseU}.`;
          setFormError(msg);
          showToast(msg, 'error');
          return;
        }
      }
    }

    const payloadInvoice: SalesInvoice & { paymentMode?: string; transactionReference?: string } = {
      id: editingInvoice ? editingInvoice.id : `inv-${Date.now()}`,
      invoiceNumber: editingInvoice
        ? editingInvoice.invoiceNumber
        : `INV-${new Date().getFullYear()}-${String(invoices.length + 1).padStart(3, '0')}`,
      invoiceType: formInvoiceType,
      customerId: formCustomerId || editingInvoice?.customerId || '',
      customerName: customer?.name || editingInvoice?.customerName || 'Valued Customer',
      customerGst: formCustomerGst || customer?.gstNumber || editingInvoice?.customerGst || 'Unregistered',
      customerAddress:
        formCustomerAddress || customer?.siteAddress || editingInvoice?.customerAddress || '',
      customerState: formCustomerState || customer?.state || editingInvoice?.customerState || '',
      customerElectricityConsumerNo:
        formCustomerConsumerNo ||
        customer?.electricityConsumerNo ||
        editingInvoice?.customerElectricityConsumerNo ||
        '',
      customerSanctionedLoadKw:
        Number(
          formCustomerSanctionedLoad ??
            customer?.sanctionedLoadKw ??
            editingInvoice?.customerSanctionedLoadKw ??
            0
        ) || 0,
      supplyType: formSupplyType,
      warehouseId: formWarehouseId || undefined,
      projectId: formProjectId || '',
      projectTitle: formProjectId
        ? project?.title || editingInvoice?.projectTitle || ''
        : '',
      bomId: formBomId || editingInvoice?.bomId || undefined,
      quotationId: formQuotationId || editingInvoice?.quotationId || undefined,
      invoiceDate: formInvoiceDate,
      dueDate: formDueDate,
      status: formStatus as SalesInvoice['status'],
      paymentStatus: formStatus,
      paymentTerms: formPaymentTerms,
      notes: formNotes,
      paidAmount: requestedPaid,
      returnedAmount: existingReturned,
      refundedAmount: existingRefunded,
      balanceAmount: nextBalanceAmount,
      bankAccountId: selectedBank?.id || editingInvoice?.bankAccountId,
      bankAccountName: selectedBank?.accountName || editingInvoice?.bankAccountName,
      paymentMode: formPaymentMode,
      transactionReference: formPaymentReference.trim() || undefined,
      cgstAmount: nextCgst,
      sgstAmount: nextSgst,
      igstAmount: nextIgst,
      ewayBillNumber: editingInvoice?.ewayBillNumber,
      ewayBillDetails: editingInvoice?.ewayBillDetails,
      einvoiceIrn: editingInvoice?.einvoiceIrn,
      einvoiceAckNo: editingInvoice?.einvoiceAckNo,
      einvoiceAckDate: editingInvoice?.einvoiceAckDate,
      einvoiceStatus: editingInvoice?.einvoiceStatus,
      deductStock: alreadyDeducted ? true : formDeductStock,
      stockDeducted: alreadyDeducted,
      items: normalizedLineItems,
      subtotal: finalSubtotal,
      gstPercent:
        formManualGstPercent.trim() !== '' && Number.isFinite(Number(formManualGstPercent))
          ? Number(formManualGstPercent)
          : formEffectiveGstPercent,
      taxAmount: finalTaxTotal,
      installationCharge: Number(finalInstallCharge.toFixed(2)),
      totalAmount: finalGrandTotal,
      createdAt: editingInvoice?.createdAt || now,
      updatedAt: now
    };

    setIsSaving(true);
    try {
      const saved = await storageService.saveSalesInvoiceAsync(
        payloadInvoice,
        canDeductNow,
        currentUser?.name || 'Accounts Officer'
      );
      const latestBanks = await storageService.fetchAccountingBankAccountsAsync().catch(() => []);
      if (Array.isArray(latestBanks) && latestBanks.length > 0) {
        setBankAccounts(latestBanks.filter((b: any) => b && b.isActive !== false));
      }
      triggerRefresh();
      showToast(
        isEditing
          ? `Invoice ${saved.invoiceNumber} updated successfully`
          : `Invoice ${saved.invoiceNumber} created and issued successfully`,
        'success'
      );
      setIsFormModalOpen(false);
      resetInvoiceForm();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save sales invoice to MySQL.';
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const getInvoiceBalance = (inv: SalesInvoice) => {
    const total = Number(inv.totalAmount || 0);
    const returned = Number(inv.returnedAmount || 0);
    const paid = Number(inv.paidAmount || 0);
    const refunded = Number(inv.refundedAmount || 0);
    const netPaid = Math.max(0, paid - refunded);
    return Number((inv.balanceAmount != null ? Number(inv.balanceAmount) : Math.max(0, total - returned - netPaid)).toFixed(2));
  };

  const openPaymentModal = (invoice: SalesInvoice) => {
    const balance = getInvoiceBalance(invoice);
    setPayError(null);
    setPaymentInvoice(invoice);
    setPayDate(new Date().toISOString().slice(0, 10));
    setPayAmount(balance > 0 ? balance : 0);
    setPayMode('Bank NEFT/RTGS');
    const primaryBank = bankAccounts.find(b => b.id === invoice.bankAccountId) || bankAccounts.find(b => b.isPrimary) || bankAccounts[0];
    setPayBankAccountId(primaryBank?.id || '');
    setPayReference('');
    setPayNotes('');
  };

  const handleRecordPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageInvoices || !paymentInvoice || isRecordingPayment) return;
    setPayError(null);
    const remaining = getInvoiceBalance(paymentInvoice);

    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      setPayError('Payment amount must be greater than zero.');
      return;
    }
    if (payAmount > remaining + 0.01) {
      setPayError(`Payment exceeds remaining invoice balance due (₹${remaining.toLocaleString('en-IN')}).`);
      return;
    }
    if (!payBankAccountId) {
      setPayError('Please select a Cash / Bank account to deposit this payment into.');
      return;
    }

    setIsRecordingPayment(true);
    try {
      const res = await storageService.recordSalesInvoicePaymentAsync(paymentInvoice.id, {
        amount: Number(payAmount.toFixed(2)),
        paymentDate: payDate,
        paymentMode: payMode,
        bankAccountId: payBankAccountId,
        referenceNo: payReference.trim() || undefined,
        notes: payNotes.trim() || undefined
      });
      const latestBanks = await storageService.fetchAccountingBankAccountsAsync().catch(() => []);
      if (Array.isArray(latestBanks) && latestBanks.length > 0) {
        setBankAccounts(latestBanks.filter((b: any) => b && b.isActive !== false));
      }
      triggerRefresh();
      showToast(
        `Recorded ₹${Number(payAmount).toLocaleString('en-IN')} against ${paymentInvoice.invoiceNumber} (${res?.bankAccountName || 'Bank'})`,
        'success'
      );
      setPaymentInvoice(null);
    } catch (err: any) {
      const msg = err?.message || 'Failed to record invoice payment.';
      setPayError(msg);
      showToast(msg, 'error');
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const handleConfirmDeleteInvoice = async () => {
    if (!confirmDeleteInvoice || deletingId || !canManageInvoices) return;
    const target = confirmDeleteInvoice;
    setDeletingId(target.id);
    try {
      await storageService.deleteSalesInvoiceAsync(target.id);
      if (viewingInvoiceId === target.id) {
        setViewingInvoiceId(null);
      }
      if (editingInvoice?.id === target.id) {
        setIsFormModalOpen(false);
        resetInvoiceForm();
      }
      setConfirmDeleteInvoice(null);
      triggerRefresh();
      showToast(`Invoice ${target.invoiceNumber} deleted`, 'info');
    } catch (err: any) {
      showToast(err?.message || `Failed to delete invoice ${target.invoiceNumber}`, 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const hasLegacyProjectOption =
    Boolean(editingInvoice && formProjectId) && !projects.some(p => p.id === formProjectId);
  const hasCustomPaymentTerm =
    Boolean(formPaymentTerms) && !PRESET_PAYMENT_TERMS.includes(formPaymentTerms);

  return (
    <div className="space-y-6">
      {/* Top Metrics Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Total Invoiced
            </span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-slate-900 mt-2 font-mono">
            ₹{metrics.totalInvoiced.toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            Across {invoices.length} tax invoices
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Collections Paid
            </span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
              <CheckCircle className="w-4 h-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-emerald-700 mt-2 font-mono">
            ₹{metrics.totalPaid.toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-emerald-600 font-semibold mt-1 block">
            Realized in bank accounts
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Receivables Due
            </span>
            <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-amber-700 mt-2 font-mono">
            ₹{metrics.totalPending.toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            Pending customer clearance
          </span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              GST / Tax Collected
            </span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-600">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="text-xl font-bold text-purple-700 mt-2 font-mono">
            ₹{metrics.totalTax.toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            CGST + SGST / IGST breakdown
          </span>
        </div>
      </div>

      {/* Action Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-500" />
            Sales Invoices &amp; Billing
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Create milestone &amp; supply tax invoices with automatic stock deduction and GST compliance.
          </p>
        </div>

        {canManageInvoices && (
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setIsPackagesModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              <Layers className="w-4 h-4" />
              Product Packages ({productPackages.length})
            </button>
            <button
              id="btn-create-invoice"
              type="button"
              onClick={openCreateModal}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create Sales Invoice
            </button>
          </div>
        )}
      </div>

      {/* Search & Status Filter */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by invoice #, client, project..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-1">
          {['ALL', 'ISSUED', 'PARTIAL', 'PAID', 'DRAFT', 'CANCELLED'].map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-slate-800 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Invoices Table View */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="p-3.5">Invoice #</th>
                <th className="p-3.5">Customer &amp; Project</th>
                <th className="p-3.5">Invoice Date</th>
                <th className="p-3.5">Due Date</th>
                <th className="p-3.5 text-right">Tax (GST)</th>
                <th className="p-3.5 text-right">Total Amount</th>
                <th className="p-3.5 text-center">Status</th>
                <th className="p-3.5 text-center">Inventory Sync</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInvoices.map(inv => (
                <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="p-3.5 font-mono font-bold text-amber-600 whitespace-nowrap">
                    {inv.invoiceNumber}
                  </td>
                  <td className="p-3.5">
                    <div className="font-bold text-slate-800">{inv.customerName}</div>
                    {inv.projectTitle && (
                      <span className="text-[11px] text-slate-500 block truncate max-w-xs">
                        {inv.projectTitle}
                      </span>
                    )}
                  </td>
                  <td className="p-3.5 text-slate-600 whitespace-nowrap">{inv.invoiceDate}</td>
                  <td className="p-3.5 text-slate-600 whitespace-nowrap">{inv.dueDate}</td>
                  <td className="p-3.5 text-right text-slate-600 font-mono">
                    ₹{inv.taxAmount.toLocaleString('en-IN')}
                  </td>
                  <td className="p-3.5 text-right font-mono">
                    <div className="font-bold text-slate-900 text-sm">
                      ₹{inv.totalAmount.toLocaleString('en-IN')}
                    </div>
                    {Number(inv.paidAmount || 0) > 0 && (
                      <div className="text-[10px] text-emerald-700">
                        Paid: ₹{Number(inv.paidAmount || 0).toLocaleString('en-IN')}
                      </div>
                    )}
                    {Number(inv.returnedAmount || 0) > 0 && (
                      <div className="text-[10px] text-amber-700">
                        Ret: -₹{Number(inv.returnedAmount || 0).toLocaleString('en-IN')}
                      </div>
                    )}
                    {getInvoiceBalance(inv) > 0.01 && inv.status !== 'CANCELLED' && (
                      <div className="text-[10px] font-bold text-rose-700">
                        Bal: ₹{getInvoiceBalance(inv).toLocaleString('en-IN')}
                      </div>
                    )}
                    {inv.bankAccountName && (
                      <div className="text-[10px] text-slate-400 truncate max-w-[140px] ml-auto">
                        {inv.bankAccountName}
                      </div>
                    )}
                  </td>
                  <td className="p-3.5 text-center whitespace-nowrap">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                        inv.status === 'PAID'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : inv.status === 'ISSUED'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : inv.status === 'PARTIAL'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : inv.status === 'CANCELLED'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {inv.status}
                    </span>
                  </td>
                  <td className="p-3.5 text-center whitespace-nowrap">
                    {inv.stockDeducted ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                        <PackageCheck className="w-3 h-3" />
                        Stock Deducted
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400 italic">No deduction</span>
                    )}
                  </td>
                  <td className="p-3.5 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1.5">
                      {canManageInvoices &&
                        inv.status !== 'PAID' &&
                        inv.status !== 'DRAFT' &&
                        inv.status !== 'CANCELLED' &&
                        getInvoiceBalance(inv) > 0.01 && (
                          <button
                            type="button"
                            onClick={() => openPaymentModal(inv)}
                            className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-md text-[11px] font-bold border border-emerald-200 transition-colors inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CreditCard className="w-3 h-3" />
                            Pay / Receive
                          </button>
                        )}
                      {canManageInvoices && (
                        <button
                          type="button"
                          onClick={() => openEditModal(inv)}
                          className="p-1.5 text-amber-600 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                          title="Edit Invoice"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDownloadInvoicePdf(inv)}
                        className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                        title="Download Tax Invoice PDF"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewingInvoiceId(inv.id)}
                        className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                        title="View Tax Invoice"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {canManageInvoices && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteInvoice(inv)}
                          disabled={deletingId === inv.id}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                          title="Delete Invoice"
                        >
                          {deletingId === inv.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400 italic">
                    No sales invoices found matching your filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Create / Edit Sales Invoice */}
      {isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in">
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500 text-white">
                  {editingInvoice ? <Pencil className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">
                    {editingInvoice
                      ? `Edit Sales Invoice (${editingInvoice.invoiceNumber})`
                      : 'Create Tax Invoice'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editingInvoice
                      ? 'Update customer, dates, status, line items, GST rates, and invoice terms.'
                      : 'Draft a customer invoice with GST calculations and optional inventory deduction.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeFormModal}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSaveInvoice} className="flex-1 overflow-y-auto p-6 space-y-6">
              {formError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-700 text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Customer (Searchable + Quick Add) & Project */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-bold text-slate-700">
                      Customer <span className="text-red-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setQuickCustomerPrefill('');
                        setIsQuickCustomerOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-500 hover:bg-amber-600 text-white rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <UserPlus className="w-3 h-3" />
                      + Add New Customer
                    </button>
                  </div>
                  <SearchableCustomerSelect
                    id="invoice-customer-select"
                    value={formCustomerId}
                    customers={customers}
                    onChange={handleSelectCustomer}
                    onOpenAddModal={prefill => {
                      setQuickCustomerPrefill(prefill || '');
                      setIsQuickCustomerOpen(true);
                    }}
                    placeholder="Search customer by name, company, phone, code, or GSTIN..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Linked Solar Project (Optional)
                  </label>
                  <select
                    value={formProjectId}
                    onChange={e => {
                      const nextProjId = e.target.value;
                      setFormProjectId(nextProjId);
                      setFormError(null);
                      if (formCustomerId) {
                        const cust = customers.find(c => c.id === formCustomerId);
                        void fetchAndApplyCustomerBom({
                          customerId: formCustomerId,
                          customerName: cust?.name || '',
                          projectId: nextProjId
                        });
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  >
                    <option value="">-- None / General Supply --</option>
                    {hasLegacyProjectOption && editingInvoice && (
                      <option value={formProjectId}>
                        {editingInvoice.projectTitle || formProjectId}
                      </option>
                    )}
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.customerName})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Customer GST Configuration & Connectivity Summary */}
              {(selectedCustomer || editingInvoice) && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">
                      GST Registration / GSTIN
                    </span>
                    <span className="font-semibold text-slate-800 font-mono block truncate">
                      {formCustomerGst || 'Unregistered'}
                    </span>
                    <span className="text-[10px] text-emerald-700 font-medium">
                      {selectedCustomer?.gstType || 'REGULAR'}
                      {selectedCustomer?.gstApplicable === false ? ' · Non-GST' : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">
                      State &amp; Supply Mode
                    </span>
                    <span className="font-semibold text-slate-800 block">
                      {formCustomerState || 'Not Specified'}
                    </span>
                    <select
                      value={formSupplyType}
                      disabled={!canEditGst}
                      onChange={e =>
                        setFormSupplyType(e.target.value as 'INTRA_STATE' | 'INTER_STATE')
                      }
                      className="mt-0.5 text-[11px] font-semibold bg-white text-slate-800 border border-slate-300 rounded px-1.5 py-0.5 disabled:opacity-70"
                    >
                      <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
                      <option value="INTER_STATE">Inter-State (IGST)</option>
                    </select>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">
                      Consumer No.
                    </span>
                    <span className="font-mono font-semibold text-slate-800">
                      {formCustomerConsumerNo || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">
                      Sanctioned Load
                    </span>
                    <span className="font-semibold text-slate-800 tabular-nums">
                      {formCustomerSanctionedLoad > 0 ? `${formCustomerSanctionedLoad} kW` : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">
                      Linked BOM Source
                    </span>
                    <span className="font-semibold text-amber-700">
                      {bomLookupLoading
                        ? 'Fetching BOM...'
                        : formBomId
                        ? `BOM (${formBomId})`
                        : formQuotationId
                        ? `Quotation (${formQuotationId})`
                        : 'No BOM Linked'}
                    </span>
                  </div>
                </div>
              )}

              {/* Type, Status, Dates & Terms */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Invoice Type
                  </label>
                  <select
                    value={formInvoiceType}
                    onChange={e =>
                      setFormInvoiceType(e.target.value as SalesInvoice['invoiceType'])
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    <option value="TAX_INVOICE">Tax Invoice</option>
                    <option value="PROFORMA">Proforma Invoice</option>
                    <option value="MILESTONE_INVOICE">Milestone Invoice</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Status</label>
                  <select
                    value={formStatus}
                    onChange={e => {
                      const next = e.target.value;
                      setFormStatus(next);
                      if (next === 'PARTIAL' && formInitialPaidAmount <= 0 && formGrandTotal > 0) {
                        setFormInitialPaidAmount(Math.round(formGrandTotal * 0.5));
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    <option value="DRAFT">DRAFT</option>
                    <option value="ISSUED">ISSUED</option>
                    <option value="PARTIAL">PARTIAL (Upfront Payment)</option>
                    <option value="PAID">PAID</option>
                    <option value="CANCELLED">CANCELLED</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Invoice Date</label>
                  <input
                    type="date"
                    required
                    value={formInvoiceDate}
                    onChange={e => setFormInvoiceDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Payment Due Date
                  </label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={e => setFormDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Payment Terms
                  </label>
                  <select
                    value={formPaymentTerms}
                    onChange={e => setFormPaymentTerms(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    {hasCustomPaymentTerm && (
                      <option value={formPaymentTerms}>{formPaymentTerms}</option>
                    )}
                    <option value="Immediate">Immediate / Due on Receipt</option>
                    <option value="15 Days Net">15 Days Net</option>
                    <option value="30 Days Net">30 Days Net</option>
                    <option value="Advance Milestone">Advance Milestone</option>
                  </select>
                </div>
              </div>

              {/* BOM Auto-Population & Manual GST Configuration Panel */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Auto Installation Charges (MySQL BOM Sync) Box */}
                <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                      <Wrench className="w-4 h-4 text-amber-600" />
                      <span>Installation Charges (Auto-Populated from BOM)</span>
                    </div>
                    {formCustomerId && (
                      <button
                        type="button"
                        disabled={bomLookupLoading}
                        onClick={() => {
                          const cust = customers.find(c => c.id === formCustomerId);
                          void fetchAndApplyCustomerBom({
                            customerId: formCustomerId,
                            customerName: cust?.name || editingInvoice?.customerName || '',
                            projectId: formProjectId,
                            bomId: formBomId,
                            quotationId: formQuotationId
                          });
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 disabled:opacity-50 px-2 py-0.5 rounded transition-colors cursor-pointer"
                        title="Re-fetch latest BOM amount from MySQL"
                      >
                        <RefreshCw className={`w-3 h-3 ${bomLookupLoading ? 'animate-spin' : ''}`} />
                        Sync BOM
                      </button>
                    )}
                  </div>

                  {bomLookupLoading ? (
                    <div className="flex items-center gap-2 py-2 text-xs text-amber-800 font-medium">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                      <span>Fetching associated BOM from production MySQL...</span>
                    </div>
                  ) : (
                    <>
                      {bomLookupResult && bomLookupResult.options.length > 0 && (
                        <div>
                          <label className="block text-[10px] font-bold text-amber-900 uppercase mb-1">
                            Associated BOM / Quotation ({bomLookupResult.options.length})
                          </label>
                          <select
                            value={
                              bomLookupResult.selected?.optionKey ||
                              (formBomId ? `BOM:${formBomId}` : formQuotationId ? `QUOTATION:${formQuotationId}` : '')
                            }
                            onChange={e => handleSelectBomOptionKey(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white text-slate-900 border border-amber-300 rounded-lg font-medium"
                          >
                            {bomLookupResult.options.map(opt => (
                              <option key={opt.optionKey} value={opt.optionKey}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="flex items-center justify-between bg-white border border-amber-200 rounded-lg px-3 py-2">
                        <span className="text-[11px] font-semibold text-slate-600">
                          BOM Installation Charges (Last Line Item)
                        </span>
                        <span className="text-sm font-mono font-bold text-amber-900 tabular-nums">
                          ₹{installationChargeAmount.toLocaleString('en-IN')}
                        </span>
                      </div>

                      {bomValidationError ? (
                        <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex items-start gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
                          <span>{bomValidationError}</span>
                        </div>
                      ) : (
                        <p className="text-[11px] text-amber-900/80">
                          Automatically fetched from MySQL BOM and placed as the <strong>last line item</strong> named <strong>Installation Charges</strong>.
                        </p>
                      )}
                    </>
                  )}
                </div>

                {/* Manual GST % Configuration Box */}
                <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-3.5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-purple-950">
                      <ShieldCheck className="w-4 h-4 text-purple-600" />
                      <span>Manual GST Configuration (%)</span>
                    </div>
                    <span className="text-[10px] font-semibold text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded">
                      {canEditGst ? 'Admin / Accountant Editable' : 'Read-Only'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      disabled={!canEditGst}
                      value={formManualGstPercent}
                      onChange={e => handleManualGstInput(e.target.value)}
                      placeholder="e.g. 0, 5, 13.8, 18"
                      className="flex-1 px-3 py-1.5 text-sm font-mono font-bold bg-white text-slate-900 border border-purple-300 rounded-lg tabular-nums disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                    />
                    <span className="text-xs font-bold text-purple-800">% GST</span>
                  </div>
                  <p className="text-[11px] text-purple-900/80">
                    {canEditGst
                      ? 'Enter any GST % manually (including 0%). Totals and line items recalculate immediately.'
                      : 'GST % is controlled by Admin / Accounts Manager and customer configuration.'}
                  </p>
                </div>
              </div>

              {/* Line Items Section */}
              <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Billable Line Items ({lineItems.length})
                  </h4>
                  <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setItemMode('PRODUCT');
                        setSelectedPackageId('');
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        itemMode === 'PRODUCT'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Product / Service
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setItemMode('PACKAGE');
                        setSelectedProductId('');
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        itemMode === 'PACKAGE'
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Product Package ({productPackages.filter(p => p.isActive).length})
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  {itemMode === 'PRODUCT' ? (
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Choose Product (Optional)
                      </label>
                      <select
                        value={selectedProductId}
                        onChange={e => handleProductSelect(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg"
                      >
                        <option value="">-- Or type manual description below --</option>
                        {products.map(p => {
                          const baseU = getProductBaseUnit(p);
                          const avail = getProductAvailableStock(p, formWarehouseId);
                          return (
                            <option key={p.id} value={p.id}>
                              {p.sku} - {p.name} (Stock: {formatStockQty(avail, p.quantityPrecision ?? 3)} {baseU})
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  ) : (
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-indigo-700 mb-1">
                        Choose Product Package Bundle *
                      </label>
                      <select
                        value={selectedPackageId}
                        onChange={e => handlePackageSelect(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-indigo-300 rounded-lg"
                      >
                        <option value="">-- Select Active Package Bundle --</option>
                        {productPackages
                          .filter(pkg => pkg.isActive)
                          .map(pkg => (
                            <option key={pkg.id} value={pkg.id}>
                              {pkg.sku} - {pkg.name} (Buildable: {formatStockQty(getPackageAvailableQty(pkg, formWarehouseId), 2)} {pkg.packageUnit})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Description *
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 540W Modules Supply, Package, or Milestone 1"
                      value={customItemDesc}
                      onChange={e => setCustomItemDesc(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      HSN / SAC
                    </label>
                    <input
                      type="text"
                      value={itemHsn}
                      onChange={e => setItemHsn(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      GST Rate %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      disabled={!canEditGst}
                      value={itemTaxRate}
                      onChange={e =>
                        setItemTaxRate(
                          e.target.value === ''
                            ? 0
                            : Math.min(100, Math.max(0, Number(e.target.value) || 0))
                        )
                      }
                      className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg font-mono tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Quantity
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.0001"
                      value={itemQty}
                      onChange={e => setItemQty(Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Selling Unit
                    </label>
                    {itemMode === 'PRODUCT' && builderSelectedProduct ? (
                      <select
                        value={itemUnit}
                        onChange={e => handleItemUnitChange(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg"
                      >
                        {getAvailableUnitsForProduct(builderSelectedProduct).map(opt => (
                          <option key={opt.unit} value={opt.unit}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        readOnly={itemMode === 'PACKAGE'}
                        value={itemUnit}
                        onChange={e => setItemUnit(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg read-only:bg-slate-100"
                      />
                    )}
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Unit Price (₹ excl. tax)
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={itemUnitPrice}
                      onChange={e => setItemUnitPrice(Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-xs bg-white text-slate-900 border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      onClick={handleAddLineItem}
                      className="w-full py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Line Item
                    </button>
                  </div>
                </div>

                {itemMode === 'PRODUCT' && builderSelectedProduct && builderUnitConversion && (
                  <div className="text-[11px] px-3 py-1.5 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-600">
                      Base stock equivalent:{' '}
                      <strong className="font-mono text-slate-900">
                        {formatStockQty(builderUnitConversion.baseQty, builderSelectedProduct.quantityPrecision ?? 3)}{' '}
                        {builderUnitConversion.baseUnit}
                      </strong>
                      {!builderUnitConversion.isCompatible && (
                        <span className="ml-2 text-rose-600 font-semibold">Incompatible unit</span>
                      )}
                    </span>
                    {(() => {
                      const avail = getProductAvailableStock(builderSelectedProduct, formWarehouseId);
                      const ok = builderUnitConversion.baseQty <= avail + 0.0001;
                      return (
                        <span className={`font-mono font-semibold ${ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                          Available Stock: {formatStockQty(avail, builderSelectedProduct.quantityPrecision ?? 3)}{' '}
                          {builderUnitConversion.baseUnit}
                        </span>
                      );
                    })()}
                  </div>
                )}

                {itemMode === 'PACKAGE' && builderSelectedPackage && (
                  <div className="text-[11px] px-3 py-2 rounded-lg bg-indigo-50/70 border border-indigo-200 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-indigo-900">
                      <span>Bundle Components ({builderSelectedPackage.items.length}) — Qty {itemQty}</span>
                      <span className="font-mono">
                        Max Buildable: {formatStockQty(getPackageAvailableQty(builderSelectedPackage, formWarehouseId), 2)} {builderSelectedPackage.packageUnit}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[10px] text-indigo-800">
                      {builderSelectedPackage.items.map((comp, cIdx) => {
                        const prod = products.find(p => p.id === comp.productId);
                        const avail = getProductAvailableStock(prod, formWarehouseId);
                        const need = roundStockInternal(itemQty * Number(comp.baseQuantity || comp.quantity || 0));
                        const short = need > avail + 0.0001;
                        return (
                          <span
                            key={`${comp.productId}-${cIdx}`}
                            className={`px-2 py-0.5 rounded border ${
                              short
                                ? 'bg-rose-50 border-rose-200 text-rose-700'
                                : 'bg-white border-indigo-200 text-indigo-800'
                            }`}
                          >
                            {comp.productName}: {formatStockQty(need, 3)} {comp.baseUnit || comp.unit} (Avail: {formatStockQty(avail, 3)})
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Inline-Editable Items List Table */}
                <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-2.5 min-w-[180px]">Item Description</th>
                        <th className="p-2.5 text-center w-24">HSN</th>
                        <th className="p-2.5 text-center w-36">Qty / Unit</th>
                        <th className="p-2.5 text-right w-28">Unit Price (₹)</th>
                        <th className="p-2.5 text-center w-24">GST %</th>
                        <th className="p-2.5 text-right w-24">Tax (₹)</th>
                        <th className="p-2.5 text-right w-28">Total (₹)</th>
                        <th className="p-2.5 text-center w-12">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lineItems.map((it, idx) => {
                        const isInstallRow = isInstallationLineItem(it);
                        const rowProduct =
                          it.productId && !it.isPackage && !isInstallRow
                            ? products.find(p => p.id === it.productId)
                            : undefined;
                        const rowUnitOptions = rowProduct
                          ? getAvailableUnitsForProduct(rowProduct)
                          : [];
                        const showBaseHint =
                          rowProduct &&
                          it.baseUnit &&
                          it.unit.toUpperCase() !== it.baseUnit.toUpperCase();
                        return (
                        <tr
                          key={it.id || idx}
                          className={isInstallRow ? 'bg-amber-50/40' : ''}
                        >
                          <td className="p-2">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                readOnly={isInstallRow}
                                value={it.description}
                                onChange={e =>
                                  handleUpdateLineItem(idx, { description: e.target.value })
                                }
                                className={`w-full px-2 py-1 text-xs border border-slate-200 rounded font-medium text-slate-800 ${
                                  isInstallRow ? 'bg-amber-50/60' : 'bg-white'
                                }`}
                              />
                              {isInstallRow && (
                                <span className="text-[10px] font-semibold text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  BOM Sync
                                </span>
                              )}
                            </div>
                            {it.isPackage && (
                              <div className="mt-1 space-y-0.5">
                                <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  Package Bundle
                                </span>
                                {Array.isArray(it.packageComponents) && it.packageComponents.length > 0 && (
                                  <div className="text-[10px] text-slate-500">
                                    {it.packageComponents
                                      .map(c => `${formatStockQty(Number(it.quantity || 0) * Number(c.quantity || 0), 3)} ${c.unit} ${c.productName}`)
                                      .join(' • ')}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              readOnly={isInstallRow}
                              value={it.hsnCode}
                              onChange={e =>
                                handleUpdateLineItem(idx, { hsnCode: e.target.value })
                              }
                              className={`w-full px-2 py-1 text-center font-mono text-[11px] text-slate-600 border border-slate-200 rounded ${
                                isInstallRow ? 'bg-amber-50/60' : 'bg-white'
                              }`}
                            />
                          </td>
                          <td className="p-2">
                            <div className="flex items-center justify-center gap-1">
                              <input
                                type="number"
                                step="any"
                                min="0.0001"
                                readOnly={isInstallRow}
                                value={it.quantity}
                                onChange={e =>
                                  handleUpdateLineItem(idx, {
                                    quantity: Number(e.target.value)
                                  })
                                }
                                className={`w-16 px-1.5 py-1 text-center font-bold text-slate-700 border border-slate-200 rounded tabular-nums ${
                                  isInstallRow ? 'bg-amber-50/60' : 'bg-white'
                                }`}
                              />
                              {rowProduct ? (
                                <select
                                  value={it.unit}
                                  onChange={e =>
                                    handleUpdateLineItem(idx, { unit: e.target.value })
                                  }
                                  className="px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                                >
                                  {!rowUnitOptions.some(o => o.unit === it.unit) && (
                                    <option value={it.unit}>{it.unit}</option>
                                  )}
                                  {rowUnitOptions.map(opt => (
                                    <option key={opt.unit} value={opt.unit}>
                                      {opt.unit}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-[10px] text-slate-500">{it.unit}</span>
                              )}
                            </div>
                            {showBaseHint && it.baseQuantity != null && (
                              <div className="text-[10px] text-slate-500 font-mono text-center mt-0.5">
                                = {formatStockQty(it.baseQuantity, rowProduct.quantityPrecision ?? 3)} {it.baseUnit}
                              </div>
                            )}
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              readOnly={isInstallRow}
                              value={it.unitPrice}
                              onChange={e =>
                                handleUpdateLineItem(idx, {
                                  unitPrice: Number(e.target.value)
                                })
                              }
                              className={`w-24 px-2 py-1 text-right font-mono text-slate-700 border border-slate-200 rounded tabular-nums ${
                                isInstallRow ? 'bg-amber-50/60 font-semibold' : 'bg-white'
                              }`}
                            />
                          </td>
                          <td className="p-2 text-center">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="0.01"
                              disabled={!canEditGst}
                              value={it.taxRatePercent}
                              onChange={e =>
                                handleUpdateLineItem(idx, {
                                  taxRatePercent:
                                    e.target.value === ''
                                      ? 0
                                      : Math.min(100, Math.max(0, Number(e.target.value) || 0))
                                })
                              }
                              className="w-20 px-1.5 py-1 text-center text-xs bg-white border border-slate-200 rounded font-mono text-purple-700 tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
                            />
                          </td>
                          <td className="p-2 text-right font-mono text-purple-700 tabular-nums">
                            ₹{(Number(it.taxAmount) || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="p-2 text-right font-mono font-bold text-slate-800 tabular-nums">
                            ₹{(Number(it.totalAmount) || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="p-2 text-center">
                            {isInstallRow ? (
                              <span
                                className="text-[10px] font-bold text-amber-700"
                                title="Auto-synced from MySQL BOM (always last)"
                              >
                                BOM
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleRemoveLineItem(idx)}
                                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Remove line item"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                        );
                      })}
                      {lineItems.length === 0 && (
                        <tr>
                          <td colSpan={8} className="p-4 text-center text-slate-400 italic">
                            No items added yet. Please add items using the form above.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {lineItems.length > 0 && (
                      <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-xs">
                        <tr>
                          <td colSpan={6} className="p-2 text-right text-slate-600">
                            Taxable Amount (Excl. Tax):
                          </td>
                          <td className="p-2 text-right font-mono tabular-nums">
                            ₹{formSubtotal.toLocaleString('en-IN')}
                          </td>
                          <td></td>
                        </tr>
                        <tr>
                          <td colSpan={6} className="p-2 text-right text-slate-600">
                            Applied GST Percentage:
                          </td>
                          <td className="p-2 text-right font-mono text-purple-700 tabular-nums">
                            {formEffectiveGstPercent}%
                          </td>
                          <td></td>
                        </tr>
                        {formSupplyType === 'INTER_STATE' ? (
                          <tr>
                            <td colSpan={6} className="p-2 text-right text-purple-700">
                              IGST Amount:
                            </td>
                            <td className="p-2 text-right font-mono text-purple-700 tabular-nums">
                              ₹{formIgstAmount.toLocaleString('en-IN')}
                            </td>
                            <td></td>
                          </tr>
                        ) : (
                          <>
                            <tr>
                              <td colSpan={6} className="p-1.5 text-right text-purple-700">
                                CGST + SGST (₹{formCgstAmount.toLocaleString('en-IN')} + ₹
                                {formSgstAmount.toLocaleString('en-IN')}):
                              </td>
                              <td className="p-1.5 text-right font-mono text-purple-700 tabular-nums">
                                ₹{formTaxTotal.toLocaleString('en-IN')}
                              </td>
                              <td></td>
                            </tr>
                          </>
                        )}
                        <tr>
                          <td colSpan={6} className="p-2 text-right text-purple-700">
                            Total GST Amount:
                          </td>
                          <td className="p-2 text-right font-mono text-purple-700 tabular-nums">
                            ₹{formTaxTotal.toLocaleString('en-IN')}
                          </td>
                          <td></td>
                        </tr>
                        <tr className="border-t border-slate-300 text-sm font-bold bg-amber-50">
                          <td colSpan={6} className="p-2.5 text-right text-amber-900">
                            Grand Invoice Total:
                          </td>
                          <td className="p-2.5 text-right font-mono text-amber-900 tabular-nums">
                            ₹{formGrandTotal.toLocaleString('en-IN')}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              {/* Stock Synchronization & Dispatch Warehouse Option */}
              <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    id="chk-deduct-stock"
                    checked={editingInvoice?.stockDeducted ? true : formDeductStock}
                    disabled={Boolean(editingInvoice?.stockDeducted)}
                    onChange={e => setFormDeductStock(e.target.checked)}
                    className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 disabled:opacity-60"
                  />
                  <label htmlFor="chk-deduct-stock" className="text-xs text-slate-700 select-none">
                    <span className="font-bold block text-emerald-900">
                      {editingInvoice?.stockDeducted
                        ? 'Inventory Stock Deducted (Auto-Synced on Edit)'
                        : 'Deduct items from Inventory Stock upon Invoice Issuance'}
                    </span>
                    {editingInvoice?.stockDeducted
                      ? 'Modifying quantities reverses prior deductions and deducts updated quantities atomically.'
                      : 'Automatically deducts fractional base quantities and bundle components in the audit ledger.'}
                  </label>
                </div>
                {warehouses.length > 0 && (
                  <div className="sm:w-64 shrink-0">
                    <label className="block text-[10px] font-bold text-emerald-900 uppercase mb-1">
                      Dispatch Warehouse
                    </label>
                    <select
                      value={formWarehouseId}
                      onChange={e => setFormWarehouseId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-emerald-300 rounded-lg"
                    >
                      <option value="">-- Default / Auto Warehouse --</option>
                      {warehouses.map(w => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code}){w.isDefault ? ' ★' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Settlement Cash/Bank Account when saving as PAID or PARTIAL */}
              {(formStatus === 'PAID' || formStatus === 'PARTIAL') && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                    <Landmark className="w-4 h-4 text-amber-600" />
                    <span>
                      {formStatus === 'PAID'
                        ? 'Full Settlement Cash / Bank Deposit'
                        : 'Partial Payment Receipt & Bank Deposit'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className={formStatus === 'PARTIAL' ? 'sm:col-span-2' : 'sm:col-span-2'}>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Deposit Cash / Bank Account *
                      </label>
                      <select
                        required={bankAccounts.length > 0}
                        value={formBankAccountId}
                        onChange={e => setFormBankAccountId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                      >
                        {bankAccounts.length === 0 && (
                          <option value="">Default Primary Bank / Cash</option>
                        )}
                        {bankAccounts.map(b => (
                          <option key={b.id} value={b.id}>
                            {b.accountName} ({b.accountType}) — Bal: ₹{Number(b.currentBalance || 0).toLocaleString('en-IN')}
                          </option>
                        ))}
                      </select>
                    </div>

                    {formStatus === 'PARTIAL' && (
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Total Paid Amount (₹) *
                        </label>
                        <input
                          type="number"
                          min={0.01}
                          max={Math.max(0.01, formGrandTotal - Number(editingInvoice?.returnedAmount || 0) + Number(editingInvoice?.refundedAmount || 0))}
                          step="0.01"
                          required
                          value={formInitialPaidAmount}
                          onChange={e => setFormInitialPaidAmount(Number(e.target.value))}
                          className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Payment Mode
                      </label>
                      <select
                        value={formPaymentMode}
                        onChange={e => setFormPaymentMode(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                      >
                        <option value="Bank NEFT/RTGS">Bank NEFT/RTGS</option>
                        <option value="UPI">UPI</option>
                        <option value="Cheque">Cheque</option>
                        <option value="Cash">Cash</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        UTR / Ref No.
                      </label>
                      <input
                        type="text"
                        value={formPaymentReference}
                        onChange={e => setFormPaymentReference(e.target.value)}
                        placeholder="Optional UTR / Cheque #"
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Notes */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Invoice Notes &amp; Terms
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="Terms of payment, bank RTGS details, milestone clause..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>

              {/* Submit Buttons */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={closeFormModal}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isSaving
                    ? editingInvoice
                      ? 'Updating Invoice...'
                      : 'Issuing Invoice...'
                    : editingInvoice
                    ? 'Update Sales Invoice'
                    : 'Issue Tax Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: View Tax Invoice Preview (Reusing BOM Tax Invoice Bill format) */}
      {viewingInvoice && viewingInvoiceTaxData && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:hidden">
          <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[96vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in my-auto">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded font-mono">
                  {viewingInvoice.invoiceNumber}
                </span>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {viewingInvoiceTaxData.documentTitle || 'Tax Invoice'}
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {viewingInvoice.status}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManageInvoices && (
                  <button
                    type="button"
                    onClick={() => openEditModal(viewingInvoice)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const matchedCust = customers.find(
                      c => c.id === viewingInvoice.customerId || c.name === viewingInvoice.customerName
                    );
                    openEmailModal({
                      recipientEmail: matchedCust?.email || '',
                      recipientName: viewingInvoice.customerName,
                      type: 'INVOICE_SHARE',
                      data: {
                        invoiceNumber: viewingInvoice.invoiceNumber,
                        invoiceDate: viewingInvoice.invoiceDate,
                        dueDate: viewingInvoice.dueDate,
                        totalAmount: viewingInvoice.totalAmount,
                        status: viewingInvoice.status
                      }
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Email Invoice</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadInvoicePdf(viewingInvoice)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerSafeWindowPrint([])}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  aria-label="Close Tax Invoice preview"
                  onClick={() => setViewingInvoiceId(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-3 sm:p-6 overflow-y-auto overflow-x-auto flex-1 bg-slate-100/60">
              <BomTaxInvoiceTemplate data={viewingInvoiceTaxData} isPrintLayout={false} />
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                <span>
                  Grand Total:{' '}
                  <strong className="text-slate-900 font-mono">
                    ₹{Number(viewingInvoice.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </strong>
                </span>
                {Number(viewingInvoice.paidAmount || 0) > 0 && (
                  <span className="text-emerald-700">
                    Paid:{' '}
                    <strong className="font-mono">
                      ₹{Number(viewingInvoice.paidAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </strong>
                  </span>
                )}
                <span className="text-rose-700">
                  Balance Due:{' '}
                  <strong className="font-mono">
                    ₹{getInvoiceBalance(viewingInvoice).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setViewingInvoiceId(null)}
                className="px-4 py-1.5 bg-slate-800 text-white rounded-xl text-xs font-bold hover:bg-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Sales Invoice */}
      {confirmDeleteInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-base">Delete Sales Invoice</h4>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteInvoice(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently delete invoice{' '}
              <strong className="font-mono text-slate-900">
                {confirmDeleteInvoice.invoiceNumber}
              </strong>{' '}
              for {confirmDeleteInvoice.customerName}?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteInvoice(null)}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={handleConfirmDeleteInvoice}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                {deletingId === confirmDeleteInvoice.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Delete Invoice
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Record Customer Invoice Payment with Bank Selection */}
      {paymentInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Record Invoice Payment</h3>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                  {paymentInvoice.invoiceNumber} • {paymentInvoice.customerName}
                </p>
              </div>
              <button
                type="button"
                disabled={isRecordingPayment}
                onClick={() => setPaymentInvoice(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRecordPaymentSubmit} className="p-5 space-y-4 text-xs">
              {payError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{payError}</span>
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-3 gap-2 text-center font-mono">
                <div>
                  <span className="text-[10px] font-sans text-slate-500 block">Invoice Total</span>
                  <span className="font-bold text-slate-900">₹{paymentInvoice.totalAmount.toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="text-[10px] font-sans text-slate-500 block">Net Paid / Ret</span>
                  <span className="font-bold text-emerald-700">
                    ₹{(Math.max(0, Number(paymentInvoice.paidAmount || 0) - Number(paymentInvoice.refundedAmount || 0)) + Number(paymentInvoice.returnedAmount || 0)).toLocaleString('en-IN')}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-sans text-slate-500 block">Balance Due</span>
                  <span className="font-bold text-rose-700">₹{getInvoiceBalance(paymentInvoice).toLocaleString('en-IN')}</span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <Landmark className="w-3.5 h-3.5 text-amber-600" />
                  Deposit To Cash / Bank Account *
                </label>
                <select
                  required
                  value={payBankAccountId}
                  onChange={e => setPayBankAccountId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">-- Select Cash / Bank Account --</option>
                  {bankAccounts.map(b => (
                    <option key={b.id} value={b.id}>
                      {b.accountName} ({b.accountType}) — Bal: ₹{Number(b.currentBalance || 0).toLocaleString('en-IN')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Payment Date *</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={e => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">Amount (₹) *</label>
                    <button
                      type="button"
                      onClick={() => setPayAmount(getInvoiceBalance(paymentInvoice))}
                      className="text-[10px] font-bold text-amber-700 hover:underline cursor-pointer"
                    >
                      Pay Full
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0.01}
                    max={getInvoiceBalance(paymentInvoice)}
                    step="0.01"
                    required
                    value={payAmount}
                    onChange={e => setPayAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono font-bold bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Payment Mode *</label>
                  <select
                    value={payMode}
                    onChange={e => setPayMode(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Bank NEFT/RTGS">Bank NEFT/RTGS</option>
                    <option value="UPI">UPI</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">UTR / Reference No.</label>
                  <input
                    type="text"
                    value={payReference}
                    onChange={e => setPayReference(e.target.value)}
                    placeholder="UTR / Cheque #"
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={e => setPayNotes(e.target.value)}
                  placeholder="Optional receipt notes"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={isRecordingPayment}
                  onClick={() => setPaymentInvoice(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isRecordingPayment || !payBankAccountId}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold"
                >
                  {isRecordingPayment && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Record Receipt & Update Bank
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dedicated Body-Level Print Portal for Tax Invoice (Exact BOM Tax Invoice Bill Format) */}
      <PrintPortal active={Boolean(viewingInvoice && viewingInvoiceTaxData)}>
        {viewingInvoiceTaxData && (
          <BomTaxInvoiceTemplate data={viewingInvoiceTaxData} isPrintLayout={true} />
        )}
      </PrintPortal>

      {/* Quick Inline Customer Creation Modal */}
      <QuickCustomerModal
        isOpen={isQuickCustomerOpen}
        onClose={() => setIsQuickCustomerOpen(false)}
        initialQuery={quickCustomerPrefill}
        showCreateProjectOption={false}
        defaultCreateProject={false}
        onCreated={(createdCustomer, createdProject) => {
          triggerRefresh();
          handleSelectCustomer(createdCustomer);
          if (createdProject?.id) {
            setFormProjectId(createdProject.id);
          }
          showToast(`Customer "${createdCustomer.name}" saved & selected`, 'success');
        }}
      />

      <ProductPackagesModal
        isOpen={isPackagesModalOpen}
        onClose={() => setIsPackagesModalOpen(false)}
        onChanged={() => {
          storageService.fetchProductPackagesAsync().catch(() => null);
          triggerRefresh();
        }}
      />
    </div>
  );
};
