import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { ProductItem, ProductPackage, ProductPackageItem } from '../../types/solar';
import {
  STANDARD_UNIT_CATALOG,
  convertToBaseQuantity,
  formatStockQty,
  formatUnitIncompatibilityMessage,
  getAvailableUnitsForProduct,
  getProductBaseUnit,
  getUnitConversionFactor,
  getUnitInfo,
  roundStockInternal
} from '../../utils/units';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Edit3,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X
} from 'lucide-react';

interface ProductPackagesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const PACKAGE_UNIT_OPTIONS = ['SET', 'KIT', 'BOX', 'PACKS', 'NOS'];

export const ProductPackagesModal: React.FC<ProductPackagesModalProps> = ({
  isOpen,
  onClose,
  onChanged
}) => {
  const { refreshTrigger, triggerRefresh, showToast } = useApp();
  const { hasPermission, isAdmin, currentUser } = useAuth();
  const canManagePackages =
    isAdmin ||
    String(currentUser?.role || '').trim().toUpperCase() === 'SUPER ADMIN' ||
    hasPermission('inventory.products_manage');

  const [packages, setPackages] = useState<ProductPackage[]>(() => storageService.getProductPackages());
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [syncTick, setSyncTick] = useState(0);

  // Create / Edit Form Mode
  const [editorMode, setEditorMode] = useState<'LIST' | 'FORM'>('LIST');
  const [editingPkg, setEditingPkg] = useState<ProductPackage | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeletePkg, setConfirmDeletePkg] = useState<ProductPackage | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  // Form fields
  const [formSku, setFormSku] = useState('');
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCategory, setFormCategory] = useState('Solar Kits & Bundles');
  const [formPackageUnit, setFormPackageUnit] = useState('SET');
  const [useCustomPkgUnit, setUseCustomPkgUnit] = useState(false);
  const [customPkgUnit, setCustomPkgUnit] = useState('');
  const [formSellingPrice, setFormSellingPrice] = useState<number>(0);
  const [formGstRate, setFormGstRate] = useState<number>(18);
  const [formHsnCode, setFormHsnCode] = useState('85414011');
  const [formNotes, setFormNotes] = useState('');
  const [formIsActive, setFormIsActive] = useState(true);
  const [formItems, setFormItems] = useState<ProductPackageItem[]>([]);

  // Component picker
  const [pickProductId, setPickProductId] = useState('');
  const [pickUnit, setPickUnit] = useState('');
  const [pickQty, setPickQty] = useState<number>(1);
  const [quickFixRowIdx, setQuickFixRowIdx] = useState<number | null>(null);
  const [quickFixAction, setQuickFixAction] = useState<'RULE' | 'BASE_UNIT'>('RULE');
  const [quickFixDirection, setQuickFixDirection] = useState<'BASE_TO_UNIT' | 'UNIT_TO_BASE'>('BASE_TO_UNIT');
  const [quickFixFactor, setQuickFixFactor] = useState<number>(1);
  const [quickFixNewBaseUnit, setQuickFixNewBaseUnit] = useState<string>('METER');
  const [quickFixMigrationMode, setQuickFixMigrationMode] = useState<'CONVERT' | 'RELABEL'>('CONVERT');
  const [quickFixMigrationFactor, setQuickFixMigrationFactor] = useState<number>(1);
  const [quickFixConfirmRelabel, setQuickFixConfirmRelabel] = useState<boolean>(false);
  const [isSavingQuickFix, setIsSavingQuickFix] = useState(false);

  const products = useMemo(() => storageService.getProducts(), [refreshTrigger, syncTick]);

  useEffect(() => {
    const onUpdated = () => {
      setPackages(storageService.getProductPackages());
      setSyncTick(t => t + 1);
    };
    window.addEventListener('solarpulse_storage_updated', onUpdated);
    return () => window.removeEventListener('solarpulse_storage_updated', onUpdated);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setEditorMode('LIST');
    setFormError('');
    setConfirmDeletePkg(null);
    setQuickFixRowIdx(null);
    let active = true;
    setIsLoading(true);
    Promise.all([
      storageService.fetchProductsAsync().catch(() => null),
      storageService.fetchProductPackagesAsync()
    ])
      .then(([, list]) => {
        if (active && Array.isArray(list)) {
          setPackages(list);
          setSyncTick(t => t + 1);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const computeLivePackageStats = (pkgItems: ProductPackageItem[]) => {
    let computedCost = 0;
    let maxBuildableQty = pkgItems.length > 0 ? Number.POSITIVE_INFINITY : 0;
    let hasIncompatibleUnit = false;

    const enriched = pkgItems.map(item => {
      const prod = products.find(p => p.id === item.productId);
      const baseUnit = prod ? getProductBaseUnit(prod) : item.baseUnit || item.unit || 'NOS';
      const chosenUnit = (item.unit || baseUnit).trim();
      const conv = convertToBaseQuantity(Number(item.quantity || 0), chosenUnit, prod);
      const unitCompatible = prod ? conv.isCompatible : true;
      const unitError =
        prod && !conv.isCompatible
          ? formatUnitIncompatibilityMessage(prod.name, chosenUnit, conv.baseUnit, 'package')
          : undefined;
      if (!unitCompatible) {
        hasIncompatibleUnit = true;
      }

      const baseQuantity = roundStockInternal(conv.baseQty);
      const unitCost = prod ? Number(prod.unitPrice || 0) : Number(item.unitCost || 0);
      const lineCost = unitCompatible ? round2(baseQuantity * unitCost) : 0;
      const availableStock = prod ? Number(prod.currentStock || 0) : Number(item.availableStock || 0);
      computedCost = round2(computedCost + lineCost);

      if (unitCompatible && baseQuantity > 0) {
        const canBuild = Math.floor((availableStock + 1e-9) / baseQuantity);
        if (canBuild < maxBuildableQty) maxBuildableQty = canBuild;
      }

      return {
        ...item,
        productName: prod?.name || item.productName,
        sku: prod?.sku || item.sku,
        baseUnit,
        baseQuantity,
        conversionFactor: conv.conversionFactor,
        unitCost,
        lineCost,
        availableStock,
        unitCompatible,
        unitError
      };
    });

    if (hasIncompatibleUnit || !Number.isFinite(maxBuildableQty)) maxBuildableQty = 0;
    return { items: enriched, computedCost, maxBuildableQty: Math.max(0, maxBuildableQty), hasIncompatibleUnit };
  };

  const liveFormStats = useMemo(() => computeLivePackageStats(formItems), [formItems, products]);

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return packages.filter(pkg => {
      if (statusFilter === 'ACTIVE' && !pkg.isActive) return false;
      if (statusFilter === 'INACTIVE' && pkg.isActive) return false;
      if (!q) return true;
      return (
        (pkg.name || '').toLowerCase().includes(q) ||
        (pkg.sku || '').toLowerCase().includes(q) ||
        (pkg.category || '').toLowerCase().includes(q) ||
        (pkg.items || []).some(
          it =>
            (it.productName || '').toLowerCase().includes(q) ||
            (it.sku || '').toLowerCase().includes(q)
        )
      );
    });
  }, [packages, searchQuery, statusFilter]);

  const selectedPickProduct: ProductItem | undefined = useMemo(
    () => products.find(p => p.id === pickProductId),
    [products, pickProductId]
  );

  const selectedPickUnits = useMemo(
    () => getAvailableUnitsForProduct(selectedPickProduct),
    [selectedPickProduct]
  );

  const openCreateForm = () => {
    setEditingPkg(null);
    setFormError('');
    setFormSku(`PKG-${Date.now().toString().slice(-4)}`);
    setFormName('');
    setFormDescription('');
    setFormCategory('Solar Kits & Bundles');
    setFormPackageUnit('SET');
    setUseCustomPkgUnit(false);
    setCustomPkgUnit('');
    setFormSellingPrice(0);
    setFormGstRate(18);
    setFormHsnCode('85414011');
    setFormNotes('');
    setFormIsActive(true);
    setFormItems([]);
    setPickProductId('');
    setPickUnit('');
    setPickQty(1);
    setEditorMode('FORM');
  };

  const openEditForm = (pkg: ProductPackage) => {
    setEditingPkg(pkg);
    setFormError('');
    setFormSku(pkg.sku || '');
    setFormName(pkg.name || '');
    setFormDescription(pkg.description || '');
    setFormCategory(pkg.category || 'Solar Kits & Bundles');
    const unitUpper = String(pkg.packageUnit || 'SET').trim().toUpperCase();
    if (PACKAGE_UNIT_OPTIONS.includes(unitUpper)) {
      setFormPackageUnit(unitUpper);
      setUseCustomPkgUnit(false);
      setCustomPkgUnit('');
    } else {
      setFormPackageUnit('SET');
      setUseCustomPkgUnit(true);
      setCustomPkgUnit(unitUpper);
    }
    setFormSellingPrice(Number(pkg.sellingPrice || 0));
    setFormGstRate(Number(pkg.gstRate ?? 18));
    setFormHsnCode(pkg.hsnCode || '85414011');
    setFormNotes(pkg.notes || '');
    setFormIsActive(pkg.isActive !== false);
    setFormItems((pkg.items || []).map(it => ({ ...it })));
    setPickProductId('');
    setPickUnit('');
    setPickQty(1);
    setQuickFixRowIdx(null);
    setQuickFixFactor(1);
    setEditorMode('FORM');
  };

  const handlePickProductChange = (prodId: string) => {
    setPickProductId(prodId);
    setFormError('');
    const prod = products.find(p => p.id === prodId);
    if (prod) {
      setPickUnit(getProductBaseUnit(prod));
      setPickQty(1);
    } else {
      setPickUnit('');
    }
  };

  const handleAddComponent = () => {
    setFormError('');
    if (!selectedPickProduct) {
      setFormError('Select a product to add as a package component.');
      return;
    }
    if (!Number.isFinite(pickQty) || pickQty <= 0) {
      setFormError('Component quantity must be greater than 0.');
      return;
    }
    if (formItems.some(it => it.productId === selectedPickProduct.id)) {
      setFormError(`"${selectedPickProduct.name}" is already in this package. Adjust its quantity below instead.`);
      return;
    }
    const chosenUnit = (pickUnit || getProductBaseUnit(selectedPickProduct)).trim().toUpperCase();
    const conv = convertToBaseQuantity(pickQty, chosenUnit, selectedPickProduct);
    if (!conv.isCompatible || conv.baseQty <= 0) {
      setFormError(formatUnitIncompatibilityMessage(selectedPickProduct.name, chosenUnit, conv.baseUnit, 'package'));
      return;
    }
    const unitCost = Number(selectedPickProduct.unitPrice || 0);
    const newComp: ProductPackageItem = {
      productId: selectedPickProduct.id,
      productName: selectedPickProduct.name,
      sku: selectedPickProduct.sku,
      quantity: roundStockInternal(pickQty),
      unit: chosenUnit,
      baseQuantity: conv.baseQty,
      baseUnit: conv.baseUnit,
      conversionFactor: conv.conversionFactor,
      unitCost,
      lineCost: round2(conv.baseQty * unitCost),
      availableStock: Number(selectedPickProduct.currentStock || 0)
    };
    const nextItems = [...formItems, newComp];
    setFormItems(nextItems);

    if (formSellingPrice <= 0) {
      const totalSellingEstimate = round2(
        nextItems.reduce((sum, it) => {
          const p = products.find(pr => pr.id === it.productId);
          const sp = Number(p?.sellingPrice || p?.unitPrice || 0);
          return sum + Number(it.baseQuantity || 0) * sp;
        }, 0)
      );
      if (totalSellingEstimate > 0) setFormSellingPrice(totalSellingEstimate);
    }

    setPickProductId('');
    setPickUnit('');
    setPickQty(1);
  };

  const handleUpdateComponent = (index: number, nextQty: number, nextUnit: string) => {
    setFormItems(prev =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const prod = products.find(p => p.id === it.productId);
        const safeQty = Math.max(0.0001, Number(nextQty) || 0);
        const safeUnit = (nextUnit || it.unit || 'NOS').trim().toUpperCase();
        const conv = convertToBaseQuantity(safeQty, safeUnit, prod);
        const unitCost = prod ? Number(prod.unitPrice || 0) : Number(it.unitCost || 0);
        return {
          ...it,
          quantity: roundStockInternal(safeQty),
          unit: safeUnit,
          baseQuantity: conv.baseQty,
          baseUnit: conv.baseUnit,
          conversionFactor: conv.conversionFactor,
          unitCost,
          lineCost: round2(conv.baseQty * unitCost)
        };
      })
    );
  };

  const handleRemoveComponent = (index: number) => {
    setFormItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleSavePackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError('');

    const resolvedPkgUnit = (useCustomPkgUnit ? customPkgUnit : formPackageUnit).trim().toUpperCase();
    if (formSku.trim().length > 64) {
      setFormError('Package SKU cannot exceed 64 characters.');
      return;
    }
    if (!formName.trim()) {
      setFormError('Package Name is required.');
      return;
    }
    if (!resolvedPkgUnit) {
      setFormError('Package selling unit (e.g., SET, KIT) is required.');
      return;
    }
    if (formItems.length === 0) {
      setFormError('Add at least one component product to this package.');
      return;
    }
    const incompatibleComp = liveFormStats.items.find(it => it.unitCompatible === false);
    if (incompatibleComp) {
      const msg =
        incompatibleComp.unitError ||
        formatUnitIncompatibilityMessage(
          incompatibleComp.productName,
          incompatibleComp.unit,
          incompatibleComp.baseUnit || 'NOS',
          'package'
        );
      setFormError(msg);
      showToast(msg, 'error');
      return;
    }
    if (!Number.isFinite(formSellingPrice) || formSellingPrice < 0) {
      setFormError('Selling price cannot be negative.');
      return;
    }
    if (!Number.isFinite(formGstRate) || formGstRate < 0 || formGstRate > 100) {
      setFormError('GST rate must be between 0% and 100%.');
      return;
    }

    const payload: Partial<ProductPackage> = {
      id: editingPkg?.id || `pkg-${Date.now()}`,
      sku: formSku.trim().toUpperCase(),
      name: formName.trim(),
      description: formDescription.trim(),
      category: formCategory.trim() || 'Solar Kits & Bundles',
      packageUnit: resolvedPkgUnit,
      sellingPrice: round2(formSellingPrice),
      gstRate: round2(formGstRate),
      hsnCode: formHsnCode.trim(),
      computedCost: liveFormStats.computedCost,
      isActive: formIsActive,
      notes: formNotes.trim(),
      items: liveFormStats.items
    };

    setIsSaving(true);
    try {
      const saved = await storageService.saveProductPackageAsync(payload, Boolean(editingPkg));
      setPackages(storageService.getProductPackages());
      triggerRefresh();
      onChanged?.();
      showToast(
        `Product Package "${saved.name}" ${editingPkg ? 'updated' : 'created'} in MySQL.`,
        'success'
      );
      setEditorMode('LIST');
      setEditingPkg(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save product package.';
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleStatus = async (pkg: ProductPackage) => {
    if (togglingId) return;
    setTogglingId(pkg.id);
    try {
      await storageService.toggleProductPackageStatusAsync(pkg.id, !pkg.isActive);
      setPackages(storageService.getProductPackages());
      triggerRefresh();
      onChanged?.();
      showToast(
        `Package ${pkg.sku} marked ${!pkg.isActive ? 'Active' : 'Inactive'}.`,
        'info'
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update package status.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeletePackage = async () => {
    if (!confirmDeletePkg || deletingId) return;
    setDeletingId(confirmDeletePkg.id);
    try {
      await storageService.deleteProductPackageAsync(confirmDeletePkg.id);
      setPackages(storageService.getProductPackages());
      triggerRefresh();
      onChanged?.();
      showToast(`Deleted package ${confirmDeletePkg.sku}.`, 'info');
      setConfirmDeletePkg(null);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to delete package.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden border border-slate-200">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500 text-white">
              <Boxes className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-base">
                {editorMode === 'FORM'
                  ? editingPkg
                    ? `Edit Product Package — ${editingPkg.sku}`
                    : 'Create Product Package / Bundle'
                  : 'Product Packages & Bundles'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Bundle multiple inventory items (supporting fractional & converted units) into reusable kits. Stock deducts atomically per component when invoiced.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {editorMode === 'LIST' ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search package name, SKU, component..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                  {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        statusFilter === st ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {canManagePackages && (
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Product Package</span>
                </button>
              )}
            </div>

            {isLoading && packages.length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
                <span className="text-xs">Loading product packages from MySQL...</span>
              </div>
            ) : filteredPackages.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-2">
                <Boxes className="w-10 h-10 text-slate-300 mx-auto" />
                <h4 className="font-bold text-slate-700 text-sm">No Product Packages Found</h4>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Create reusable solar hardware bundles (e.g., 3kW Mounting Kit, Earthing Kit, ACDB+Cable Set) to sell as a single line item while deducting exact component stock.
                </p>
                {canManagePackages && (
                  <button
                    type="button"
                    onClick={openCreateForm}
                    className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create First Package</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredPackages.map(pkg => {
                  const stats = computeLivePackageStats(pkg.items || []);
                  const buildable =
                    pkg.items && pkg.items.length > 0
                      ? stats.maxBuildableQty
                      : Number(pkg.maxBuildableQty || 0);
                  const margin = round2(Number(pkg.sellingPrice || 0) - stats.computedCost);
                  return (
                    <div
                      key={pkg.id}
                      className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                        pkg.isActive
                          ? 'bg-white border-slate-200'
                          : 'bg-slate-50/80 border-slate-200 opacity-80'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[11px] font-mono font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                                {pkg.sku}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  buildable > 0
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}
                              >
                                Max Buildable: {buildable} {pkg.packageUnit}
                              </span>
                              {!pkg.isActive && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                                  INACTIVE
                                </span>
                              )}
                            </div>
                            <h4 className="font-bold text-slate-900 text-sm mt-1.5">{pkg.name}</h4>
                            {pkg.description && (
                              <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                                {pkg.description}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Components breakdown */}
                        <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
                            <span>Included Components ({stats.items.length})</span>
                            <span>Per 1 {pkg.packageUnit}</span>
                          </div>
                          {stats.items.map((it, idx) => (
                            <div
                              key={it.id || `${it.productId}-${idx}`}
                              className="flex items-center justify-between text-[11px] py-0.5 border-t border-slate-200/50 first:border-t-0"
                            >
                              <span className="text-slate-700 truncate max-w-[55%]" title={it.productName}>
                                <strong className="font-mono text-slate-900">
                                  {formatStockQty(it.quantity, 4)} {it.unit}
                                </strong>{' '}
                                × {it.productName}
                              </span>
                              {it.unitCompatible === false ? (
                                <span
                                  className="font-semibold text-[10px] text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded"
                                  title={it.unitError}
                                >
                                  Needs {it.unit} → {it.baseUnit} rule
                                </span>
                              ) : (
                                <span className="font-mono text-[10px] text-slate-500">
                                  ({formatStockQty(it.baseQuantity, 4)} {it.baseUnit} • Avl: {formatStockQty(it.availableStock || 0, 4)})
                                </span>
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Pricing & Margin */}
                        <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50/60 p-2.5 rounded-xl border border-slate-100">
                          <div>
                            <span className="text-[10px] text-slate-500 block">Component Cost</span>
                            <span className="font-mono font-semibold text-slate-700">
                              ₹{stats.computedCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 block">
                              Selling / {pkg.packageUnit}
                            </span>
                            <span className="font-mono font-bold text-amber-700">
                              ₹{Number(pkg.sellingPrice || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-[10px] text-slate-500 block">GST / Margin</span>
                            <span
                              className={`font-mono font-bold ${
                                margin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {pkg.gstRate}% • {margin >= 0 ? '+' : ''}₹{margin.toLocaleString('en-IN')}
                            </span>
                          </div>
                        </div>
                      </div>

                      {canManagePackages && (
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                          <button
                            type="button"
                            disabled={togglingId === pkg.id}
                            onClick={() => handleToggleStatus(pkg)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                          >
                            {pkg.isActive ? (
                              <ToggleRight className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <ToggleLeft className="w-4 h-4 text-slate-400" />
                            )}
                            <span>{pkg.isActive ? 'Active' : 'Inactive'}</span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditForm(pkg)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-amber-50 text-slate-700 hover:text-amber-700 text-[11px] font-semibold cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePkg(pkg)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Delete Package"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Inline Delete Confirmation */}
            {confirmDeletePkg && (
              <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
                <div className="bg-white rounded-2xl max-w-sm w-full p-5 border border-slate-200 shadow-xl space-y-3">
                  <h4 className="font-bold text-slate-900 text-sm">Delete Product Package?</h4>
                  <p className="text-xs text-slate-600">
                    Delete bundle <strong>{confirmDeletePkg.name}</strong> ({confirmDeletePkg.sku})? Existing historical invoices will keep their recorded snapshots.
                  </p>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={Boolean(deletingId)}
                      onClick={() => setConfirmDeletePkg(null)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(deletingId)}
                      onClick={handleDeletePackage}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {deletingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Delete Package</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSavePackage} className="flex-1 overflow-y-auto p-6 space-y-5">
            {formError && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Package SKU</label>
                <input
                  type="text"
                  maxLength={64}
                  value={formSku}
                  onChange={e => setFormSku(e.target.value.toUpperCase())}
                  placeholder="Auto-generated if blank"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Package Name *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="e.g. Complete 3kW DC Wiring & Earthing Bundle"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Package Unit *</label>
                <select
                  value={useCustomPkgUnit ? '__CUSTOM__' : formPackageUnit}
                  onChange={e => {
                    if (e.target.value === '__CUSTOM__') {
                      setUseCustomPkgUnit(true);
                    } else {
                      setUseCustomPkgUnit(false);
                      setFormPackageUnit(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  {PACKAGE_UNIT_OPTIONS.map(u => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                  <option value="__CUSTOM__">+ Custom Unit...</option>
                </select>
                {useCustomPkgUnit && (
                  <input
                    type="text"
                    required
                    value={customPkgUnit}
                    onChange={e => setCustomPkgUnit(e.target.value.toUpperCase())}
                    placeholder="BUNDLE"
                    className="mt-1.5 w-full px-3 py-1.5 text-xs font-mono uppercase bg-white border border-amber-400 rounded-xl"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Category</label>
                <input
                  type="text"
                  value={formCategory}
                  onChange={e => setFormCategory(e.target.value)}
                  placeholder="Solar Kits & Bundles"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">HSN / SAC Code</label>
                <input
                  type="text"
                  value={formHsnCode}
                  onChange={e => setFormHsnCode(e.target.value)}
                  placeholder="85414011"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">GST Rate (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={formGstRate}
                  onChange={e => setFormGstRate(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Package Selling Price (₹) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={formSellingPrice}
                  onChange={e => setFormSellingPrice(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-amber-300 rounded-xl"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Description</label>
              <input
                type="text"
                value={formDescription}
                onChange={e => setFormDescription(e.target.value)}
                placeholder="Brief summary of included items and intended solar capacity"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
              />
            </div>

            {/* Component Picker */}
            <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50/70 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-amber-600" />
                  <span>Package Component Items ({formItems.length})</span>
                </h4>
                <span className="text-[11px] text-slate-500">
                  Supports fractional lengths/weights &amp; unit conversions
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Select Inventory Product *
                  </label>
                  <select
                    value={pickProductId}
                    onChange={e => handlePickProductChange(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">-- Choose Product --</option>
                    {products.map(p => {
                      const bu = getProductBaseUnit(p);
                      return (
                        <option key={p.id} value={p.id}>
                          {p.sku} - {p.name} (Stock: {formatStockQty(p.currentStock, p.quantityPrecision)} {bu})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Component Unit
                  </label>
                  <select
                    value={pickUnit}
                    disabled={!selectedPickProduct}
                    onChange={e => setPickUnit(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                  >
                    {!selectedPickProduct ? (
                      <option value="">--</option>
                    ) : (
                      selectedPickUnits.map(opt => (
                        <option key={opt.unit} value={opt.unit}>
                          {opt.label}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Qty / Pkg *
                  </label>
                  <input
                    type="number"
                    min="0.0001"
                    step="any"
                    value={pickQty}
                    onChange={e => setPickQty(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddComponent}
                    className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>
              </div>

              {selectedPickProduct && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Base Deduction:{' '}
                    <strong className="font-mono">
                      {formatStockQty(
                        convertToBaseQuantity(pickQty, pickUnit, selectedPickProduct).baseQty,
                        4
                      )}{' '}
                      {getProductBaseUnit(selectedPickProduct)}
                    </strong>{' '}
                    per 1 {useCustomPkgUnit ? customPkgUnit || 'PKG' : formPackageUnit}
                  </span>
                  <span>
                    Available Stock:{' '}
                    <strong className="font-mono">
                      {formatStockQty(selectedPickProduct.currentStock, selectedPickProduct.quantityPrecision)}{' '}
                      {getProductBaseUnit(selectedPickProduct)}
                    </strong>
                  </span>
                </div>
              )}

              {/* Component Table */}
              <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">Component Product</th>
                      <th className="p-2.5 w-24 text-center">Qty / Pkg</th>
                      <th className="p-2.5 w-36">Unit</th>
                      <th className="p-2.5 text-right">Base Deduction</th>
                      <th className="p-2.5 text-right">Available</th>
                      <th className="p-2.5 text-right">Line Cost</th>
                      <th className="p-2.5 text-center w-12">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {liveFormStats.items.map((it, idx) => {
                      const prod = products.find(p => p.id === it.productId);
                      const unitOpts = getAvailableUnitsForProduct(prod);
                      const isIncompatible = it.unitCompatible === false;
                      const maxByItem =
                        !isIncompatible && it.baseQuantity > 0
                          ? Math.floor(((it.availableStock || 0) + 1e-9) / it.baseQuantity)
                          : 0;
                      const isEditingQuickFix = quickFixRowIdx === idx;
                      return (
                        <React.Fragment key={`${it.productId}-${idx}`}>
                          <tr className={isIncompatible ? 'bg-rose-50/70' : undefined}>
                            <td className="p-2.5">
                              <div className="font-semibold text-slate-800">{it.productName}</div>
                              <span className="text-[10px] font-mono text-slate-400">{it.sku}</span>
                            </td>
                            <td className="p-2.5">
                              <input
                                type="number"
                                min="0.0001"
                                step="any"
                                value={it.quantity}
                                onChange={e =>
                                  handleUpdateComponent(idx, Number(e.target.value), it.unit)
                                }
                                className="w-20 px-2 py-1 text-center font-mono font-bold border border-slate-300 rounded-lg bg-white"
                              />
                            </td>
                            <td className="p-2.5">
                              <select
                                value={it.unit}
                                onChange={e =>
                                  handleUpdateComponent(idx, it.quantity, e.target.value)
                                }
                                className={`w-full px-2 py-1 text-xs border rounded-lg bg-white ${
                                  isIncompatible ? 'border-rose-400 text-rose-800 font-semibold' : 'border-slate-300'
                                }`}
                              >
                                {!unitOpts.some(u => u.unit.toUpperCase() === it.unit.toUpperCase()) && (
                                  <option value={it.unit}>{it.unit} (No rule → {it.baseUnit})</option>
                                )}
                                {unitOpts.map(u => (
                                  <option key={u.unit} value={u.unit}>
                                    {u.unit}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-2.5 text-right font-mono text-slate-700">
                              {isIncompatible ? (
                                <span className="text-[11px] font-sans font-semibold text-rose-700">
                                  Conversion needed
                                </span>
                              ) : (
                                <>
                                  {formatStockQty(it.baseQuantity, 4)} {it.baseUnit}
                                </>
                              )}
                            </td>
                            <td className="p-2.5 text-right font-mono">
                              <div className="text-slate-700">
                                {formatStockQty(it.availableStock || 0, 4)} {it.baseUnit}
                              </div>
                              <span
                                className={`text-[10px] font-bold ${
                                  maxByItem > 0 ? 'text-emerald-700' : 'text-rose-600'
                                }`}
                              >
                                Builds {maxByItem}
                              </span>
                            </td>
                            <td className="p-2.5 text-right font-mono font-semibold text-slate-800">
                              ₹{it.lineCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveComponent(idx)}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                          {isIncompatible && prod && (
                            <tr className="bg-rose-50/90 border-t border-rose-200/70">
                              <td colSpan={7} className="px-3 py-2.5 text-[11px] text-rose-900">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-start gap-1.5">
                                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                                    <span>
                                      Unit <strong>{it.unit}</strong> has no conversion rule to base unit{' '}
                                      <strong>{it.baseUnit}</strong> for <strong>{prod.name}</strong>. Switch to a compatible unit above, define a product conversion rule, or align the product's Base Unit:
                                    </span>
                                  </div>
                                  {!isEditingQuickFix && canManagePackages && (
                                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const unitInfo = getUnitInfo(it.unit);
                                          const baseInfo = getUnitInfo(it.baseUnit);
                                          const preferBaseToUnit =
                                            baseInfo.family === 'COUNT' && unitInfo.family !== 'COUNT';
                                          setQuickFixRowIdx(idx);
                                          setQuickFixAction('RULE');
                                          setQuickFixDirection(preferBaseToUnit ? 'BASE_TO_UNIT' : 'UNIT_TO_BASE');
                                          setQuickFixFactor(1);
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        + Set Conversion Rule
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const unitInfo = getUnitInfo(it.unit);
                                          const suggestedBase =
                                            unitInfo.family === 'LENGTH'
                                              ? 'METER'
                                              : unitInfo.family === 'WEIGHT'
                                              ? 'KG'
                                              : unitInfo.family === 'VOLUME'
                                              ? 'LITRE'
                                              : it.unit.trim().toUpperCase();
                                          setQuickFixRowIdx(idx);
                                          setQuickFixAction('BASE_UNIT');
                                          setQuickFixNewBaseUnit(suggestedBase);
                                          setQuickFixMigrationMode('CONVERT');
                                          setQuickFixMigrationFactor(1);
                                          setQuickFixConfirmRelabel(false);
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 text-[11px] font-bold cursor-pointer"
                                      >
                                        Switch Base Unit
                                      </button>
                                    </div>
                                  )}
                                </div>
                                {isEditingQuickFix && quickFixAction === 'RULE' && (() => {
                                  const rawVal = Number(quickFixFactor);
                                  const computedFactorToBase =
                                    Number.isFinite(rawVal) && rawVal > 0
                                      ? Number(
                                          (quickFixDirection === 'BASE_TO_UNIT'
                                            ? 1 / rawVal
                                            : rawVal
                                          ).toFixed(8)
                                        )
                                      : 0;
                                  const previewConsumedBase =
                                    computedFactorToBase > 0
                                      ? roundStockInternal(Number(it.quantity || 0) * computedFactorToBase)
                                      : 0;
                                  return (
                                    <div className="mt-2 bg-white border border-rose-200 rounded-lg p-2.5 space-y-2">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                                          Input Direction:
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setQuickFixDirection('BASE_TO_UNIT')}
                                          className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer border ${
                                            quickFixDirection === 'BASE_TO_UNIT'
                                              ? 'bg-slate-900 text-white border-slate-900'
                                              : 'bg-slate-50 text-slate-700 border-slate-200'
                                          }`}
                                        >
                                          1 {it.baseUnit} = ? {it.unit}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setQuickFixDirection('UNIT_TO_BASE')}
                                          className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer border ${
                                            quickFixDirection === 'UNIT_TO_BASE'
                                              ? 'bg-slate-900 text-white border-slate-900'
                                              : 'bg-slate-50 text-slate-700 border-slate-200'
                                          }`}
                                        >
                                          1 {it.unit} = ? {it.baseUnit}
                                        </button>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono font-bold text-slate-800">
                                          {quickFixDirection === 'BASE_TO_UNIT'
                                            ? `1 ${it.baseUnit} =`
                                            : `1 ${it.unit} =`}
                                        </span>
                                        <input
                                          type="number"
                                          min="0.000001"
                                          step="any"
                                          value={quickFixFactor}
                                          onChange={e => setQuickFixFactor(Number(e.target.value))}
                                          className="w-28 px-2 py-1 text-xs font-mono font-bold border border-slate-300 rounded-lg"
                                        />
                                        <span className="font-mono font-bold text-slate-800">
                                          {quickFixDirection === 'BASE_TO_UNIT' ? it.unit : it.baseUnit}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={isSavingQuickFix || computedFactorToBase <= 0}
                                          onClick={async () => {
                                            if (!Number.isFinite(computedFactorToBase) || computedFactorToBase <= 0) {
                                              setFormError('Conversion factor must be greater than 0.');
                                              return;
                                            }
                                            setIsSavingQuickFix(true);
                                            setFormError('');
                                            try {
                                              const cleanUnit = it.unit.trim().toUpperCase();
                                              const existingConvs = Array.isArray(prod.unitConversions)
                                                ? prod.unitConversions.filter(
                                                    c => c.unit.trim().toUpperCase() !== cleanUnit
                                                  )
                                                : [];
                                              const existingAllowed = Array.isArray(prod.allowedSellingUnits)
                                                ? prod.allowedSellingUnits
                                                : [getProductBaseUnit(prod)];
                                              const updatedProd: ProductItem = {
                                                ...prod,
                                                unitConversions: [
                                                  ...existingConvs,
                                                  { unit: cleanUnit, factorToBase: computedFactorToBase }
                                                ],
                                                allowedSellingUnits: Array.from(
                                                  new Set([...existingAllowed, cleanUnit])
                                                )
                                              };
                                              await storageService.saveProductAsync(updatedProd);
                                              await storageService.fetchProductPackagesAsync().then(list => {
                                                if (Array.isArray(list)) setPackages(list);
                                              }).catch(() => undefined);
                                              setSyncTick(t => t + 1);
                                              triggerRefresh();
                                              setQuickFixRowIdx(null);
                                              showToast(
                                                `Saved conversion rule: 1 ${cleanUnit} = ${computedFactorToBase} ${it.baseUnit} on "${prod.name}".`,
                                                'success'
                                              );
                                            } catch (err: unknown) {
                                              const msg =
                                                err instanceof Error
                                                  ? err.message
                                                  : 'Failed to save conversion rule.';
                                              setFormError(msg);
                                              showToast(msg, 'error');
                                            } finally {
                                              setIsSavingQuickFix(false);
                                            }
                                          }}
                                          className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                        >
                                          {isSavingQuickFix ? 'Saving...' : 'Save Rule'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isSavingQuickFix}
                                          onClick={() => setQuickFixRowIdx(null)}
                                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </div>

                                      {computedFactorToBase > 0 && (
                                        <div className="text-[10px] text-slate-600 font-mono bg-slate-50 px-2 py-1 rounded">
                                          Stored rule: 1 {it.unit} = {computedFactorToBase} {it.baseUnit} · Package consumption ({it.quantity} {it.unit}) = <strong>{formatStockQty(previewConsumedBase, 4)} {it.baseUnit}</strong>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                {isEditingQuickFix && quickFixAction === 'BASE_UNIT' && (() => {
                                  const oldBase = getProductBaseUnit(prod).toUpperCase();
                                  const nextBase = quickFixNewBaseUnit.trim().toUpperCase();
                                  const existingStock = Number(prod.currentStock || 0);
                                  const factorValid = Number.isFinite(quickFixMigrationFactor) && quickFixMigrationFactor > 0;
                                  const baseUnitChanged =
                                    Boolean(nextBase) &&
                                    getUnitInfo(oldBase).canonical !== getUnitInfo(nextBase).canonical;
                                  return (
                                    <div className="mt-2 bg-white border border-amber-300 rounded-lg p-3 space-y-2.5 text-slate-800">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                          <span className="font-bold text-xs">New Base Unit for {prod.name}:</span>
                                          <select
                                            value={nextBase}
                                            onChange={e => {
                                              const chosen = e.target.value;
                                              setQuickFixNewBaseUnit(chosen);
                                              const autoF = getUnitConversionFactor(oldBase, chosen, prod.unitConversions);
                                              setQuickFixMigrationFactor(autoF && autoF > 0 ? autoF : 1);
                                            }}
                                            className="px-2 py-1 text-xs font-mono font-bold bg-slate-50 border border-slate-300 rounded-lg"
                                          >
                                            {Array.from(new Set([...STANDARD_UNIT_CATALOG.map(u => u.unit), it.unit.trim().toUpperCase()])).map(u => (
                                              <option key={u} value={u}>
                                                {u}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <span className="text-[10px] text-slate-500">
                                          Current stock: <strong>{formatStockQty(existingStock, 4)} {oldBase}</strong>
                                        </span>
                                      </div>

                                      {existingStock > 0 && baseUnitChanged && (
                                        <div className="space-y-2 bg-amber-50 border border-amber-200 rounded-lg p-2">
                                          <div className="flex flex-wrap gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => setQuickFixMigrationMode('CONVERT')}
                                              className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer border ${
                                                quickFixMigrationMode === 'CONVERT'
                                                  ? 'bg-white border-amber-500 text-amber-950'
                                                  : 'bg-amber-100/50 border-amber-200 text-slate-700'
                                              }`}
                                            >
                                              Convert Stock &amp; Prices
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setQuickFixMigrationMode('RELABEL')}
                                              className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer border ${
                                                quickFixMigrationMode === 'RELABEL'
                                                  ? 'bg-white border-amber-500 text-amber-950'
                                                  : 'bg-amber-100/50 border-amber-200 text-slate-700'
                                              }`}
                                            >
                                              Relabel Unit Only
                                            </button>
                                          </div>
                                          {quickFixMigrationMode === 'CONVERT' ? (
                                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                              <span className="font-mono font-semibold">1 {oldBase} =</span>
                                              <input
                                                type="number"
                                                min="0.0001"
                                                step="any"
                                                value={quickFixMigrationFactor}
                                                onChange={e => setQuickFixMigrationFactor(Number(e.target.value))}
                                                className="w-24 px-2 py-1 text-xs font-mono font-bold bg-white border border-slate-300 rounded"
                                              />
                                              <span className="font-mono font-semibold">{nextBase}</span>
                                              {factorValid && (
                                                <span className="text-slate-600">
                                                  → Stock becomes <strong>{formatStockQty(existingStock * quickFixMigrationFactor, 4)} {nextBase}</strong>
                                                </span>
                                              )}
                                            </div>
                                          ) : (
                                            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
                                              <input
                                                type="checkbox"
                                                checked={quickFixConfirmRelabel}
                                                onChange={e => setQuickFixConfirmRelabel(e.target.checked)}
                                                className="mt-0.5 rounded border-slate-300 text-amber-600"
                                              />
                                              <span>
                                                Confirm {formatStockQty(existingStock, 4)} is already measured in <strong>{nextBase}</strong> (do not alter stock count or historical documents).
                                              </span>
                                            </label>
                                          )}
                                        </div>
                                      )}

                                      <div className="flex flex-wrap items-center gap-2">
                                        <button
                                          type="button"
                                          disabled={isSavingQuickFix || !baseUnitChanged}
                                          onClick={async () => {
                                            if (!baseUnitChanged) return;
                                            if (existingStock > 0) {
                                              if (quickFixMigrationMode === 'CONVERT' && !factorValid) {
                                                setFormError(`Enter a valid conversion factor (1 ${oldBase} = ? ${nextBase}).`);
                                                return;
                                              }
                                              if (quickFixMigrationMode === 'RELABEL' && !quickFixConfirmRelabel) {
                                                setFormError('Confirm relabeling Base Unit or choose Convert Stock & Prices.');
                                                return;
                                              }
                                            }
                                            setIsSavingQuickFix(true);
                                            setFormError('');
                                            try {
                                              const nextInfo = getUnitInfo(nextBase);
                                              const allowFrac = nextInfo.family !== 'COUNT' ? true : prod.allowFractionalSale;
                                              const updatedProd: ProductItem = {
                                                ...prod,
                                                unit: nextBase as ProductItem['unit'],
                                                baseUnit: nextBase,
                                                allowFractionalSale: allowFrac,
                                                ...(existingStock > 0
                                                  ? {
                                                      baseUnitMigration:
                                                        quickFixMigrationMode === 'CONVERT'
                                                          ? { mode: 'CONVERT' as const, factorFromOldToNew: Number(quickFixMigrationFactor) }
                                                          : { mode: 'RELABEL' as const, confirmRelabel: true },
                                                      confirmBaseUnitChange: quickFixMigrationMode === 'RELABEL' ? true : undefined
                                                    }
                                                  : {})
                                              };
                                              await storageService.saveProductAsync(updatedProd);
                                              await storageService.fetchProductPackagesAsync().then(list => {
                                                if (Array.isArray(list)) setPackages(list);
                                              }).catch(() => undefined);
                                              setSyncTick(t => t + 1);
                                              triggerRefresh();
                                              setQuickFixRowIdx(null);
                                              showToast(`Updated "${prod.name}" Base Unit from ${oldBase} to ${nextBase}.`, 'success');
                                            } catch (err: unknown) {
                                              const msg = err instanceof Error ? err.message : 'Failed to update product Base Unit.';
                                              setFormError(msg);
                                              showToast(msg, 'error');
                                            } finally {
                                              setIsSavingQuickFix(false);
                                            }
                                          }}
                                          className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                        >
                                          {isSavingQuickFix ? 'Updating...' : 'Apply Base Unit Change'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isSavingQuickFix}
                                          onClick={() => setQuickFixRowIdx(null)}
                                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {liveFormStats.items.length === 0 && (
                      <tr>
                        <td colSpan={7} className="p-5 text-center text-slate-400 italic">
                          No component items added yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Live Cost & Margin Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
              <div>
                <span className="text-[11px] text-slate-500 block">Computed Component Cost</span>
                <span className="text-base font-bold font-mono text-slate-900">
                  ₹{liveFormStats.computedCost.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Estimated Gross Margin</span>
                {(() => {
                  const margin = round2(Number(formSellingPrice || 0) - liveFormStats.computedCost);
                  const pct =
                    liveFormStats.computedCost > 0
                      ? round2((margin / liveFormStats.computedCost) * 100)
                      : 0;
                  return (
                    <span
                      className={`text-base font-bold font-mono ${
                        margin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {margin >= 0 ? '+' : ''}₹{margin.toLocaleString('en-IN', { minimumFractionDigits: 2 })} ({pct}%)
                    </span>
                  );
                })()}
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Max Buildable Right Now</span>
                <span
                  className={`text-base font-bold font-mono inline-flex items-center gap-1 ${
                    liveFormStats.maxBuildableQty > 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {liveFormStats.maxBuildableQty}{' '}
                  {useCustomPkgUnit ? customPkgUnit || 'PKG' : formPackageUnit}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-slate-200">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  setEditorMode('LIST');
                  setEditingPkg(null);
                  setFormError('');
                }}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Back to Packages List
              </button>

              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer disabled:opacity-60"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSaving ? 'Saving...' : editingPkg ? 'Save Package Changes' : 'Create Product Package'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
