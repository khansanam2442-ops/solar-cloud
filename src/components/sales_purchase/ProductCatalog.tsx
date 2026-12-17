import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { useModuleData } from '../../hooks/useModuleData';
import { ProductItem, ProductUnitConversionItem, Vendor } from '../../types/solar';
import { validateProduct, DuplicateRecordError } from '../../services/validation';
import {
  STANDARD_UNIT_CATALOG,
  clampQuantityPrecision,
  formatStockQty,
  getProductBaseUnit,
  getUnitConversionFactor,
  getUnitInfo
} from '../../utils/units';
import { ProductPackagesModal } from './ProductPackagesModal';
import {
  Package,
  Plus,
  Search,
  AlertTriangle,
  Edit,
  Trash2,
  X,
  Building2,
  Tag,
  DollarSign,
  Boxes,
  MapPin,
  FileSpreadsheet,
  Loader2,
  Scale
} from 'lucide-react';

export const ProductCatalog: React.FC = () => {
  const { refreshTrigger, triggerRefresh, showToast, openImportExportModal } = useApp();
  const { hasPermission } = useAuth();
  const canManageProducts = hasPermission('inventory.products_manage');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isPackagesModalOpen, setIsPackagesModalOpen] = useState(false);

  // Form states
  const [formSku, setFormSku] = useState('');
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState<string>('Solar Panels');
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [formBrand, setFormBrand] = useState('');
  const [formSpec, setFormSpec] = useState('');
  const [formUnit, setFormUnit] = useState<string>('NOS');
  const [useCustomUnit, setUseCustomUnit] = useState(false);
  const [customUnit, setCustomUnit] = useState('');
  const [formAllowFractional, setFormAllowFractional] = useState(false);
  const [formQuantityPrecision, setFormQuantityPrecision] = useState<number>(3);
  const [formAllowedSellingUnits, setFormAllowedSellingUnits] = useState<string[]>([]);
  const [formUnitConversions, setFormUnitConversions] = useState<ProductUnitConversionItem[]>([]);
  const [convUnitInput, setConvUnitInput] = useState('');
  const [convDirection, setConvDirection] = useState<'UNIT_TO_BASE' | 'BASE_TO_UNIT'>('UNIT_TO_BASE');
  const [convFactorInput, setConvFactorInput] = useState<number>(1);
  const [formHsn, setFormHsn] = useState('85414011');
  const [formGstOption, setFormGstOption] = useState<string>('18');
  const [customGstRate, setCustomGstRate] = useState<string>('');
  const [formUnitPrice, setFormUnitPrice] = useState<number>(0);
  const [formSellingPrice, setFormSellingPrice] = useState<number>(0);
  const [formStock, setFormStock] = useState<number>(0);
  const [formMinThreshold, setFormMinThreshold] = useState<number>(10);
  const [formLocation, setFormLocation] = useState('Warehouse A - Bay 1');
  const [formWarehouseId, setFormWarehouseId] = useState('');
  const [formVendorId, setFormVendorId] = useState('');
  const [baseUnitChangeMode, setBaseUnitChangeMode] = useState<'CONVERT' | 'RELABEL'>('CONVERT');
  const [baseUnitFactor, setBaseUnitFactor] = useState<number>(1);
  const [confirmRelabelUnit, setConfirmRelabelUnit] = useState<boolean>(false);

  const { revision } = useModuleData(['products', 'product_packages', 'vendors', 'warehouses']);

  const products = useMemo(() => storageService.getProducts(), [refreshTrigger, revision]);
  const vendors = useMemo(() => storageService.getVendors(), [refreshTrigger, revision]);
  const warehouses = useMemo(() => storageService.getWarehouses(), [refreshTrigger, revision]);

  const presetCategories: string[] = [
    'Solar Panels',
    'Inverters',
    'Mounting Structures',
    'Electrical & Cables',
    'Civil & Fasteners',
    'Safety & Accessories',
    'Monitoring & Sensors'
  ];

  const categories = useMemo(() => {
    const merged = [...presetCategories];
    products.forEach(p => {
      const cat = (p.category || '').trim();
      if (cat && !merged.includes(cat)) {
        merged.push(cat);
      }
    });
    return merged;
  }, [products]);

  const availableUnits = useMemo(() => {
    const merged = STANDARD_UNIT_CATALOG.map(u => u.unit);
    ['SETS', 'METERS'].forEach(extra => {
      if (!merged.includes(extra)) merged.push(extra);
    });
    products.forEach(p => {
      const unit = getProductBaseUnit(p).toUpperCase();
      if (unit && !merged.includes(unit)) {
        merged.push(unit);
      }
    });
    return merged;
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = (searchQuery || '').toLowerCase().trim();

    return products.filter(p => {
      const matchesSearch =
        !q ||
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q);
      const matchesCat = categoryFilter === 'ALL' || p.category === categoryFilter;
      return matchesSearch && matchesCat;
    });
  }, [products, searchQuery, categoryFilter]);

  const handleOpenAdd = () => {
    const defaultWh = storageService.getDefaultWarehouse();
    setEditingProduct(null);
    setFormErrors({});
    setFormSku(`PRD-${Date.now().toString().slice(-4)}`);
    setFormName('');
    setFormCategory('Solar Panels');
    setUseCustomCategory(false);
    setCustomCategory('');
    setFormBrand('');
    setFormSpec('');
    setFormUnit('NOS');
    setUseCustomUnit(false);
    setCustomUnit('');
    setFormAllowFractional(false);
    setFormQuantityPrecision(3);
    setFormAllowedSellingUnits([]);
    setFormUnitConversions([]);
    setConvUnitInput('');
    setConvFactorInput(1);
    setFormHsn('85414011');
    setFormGstOption('18');
    setCustomGstRate('');
    setFormUnitPrice(0);
    setFormSellingPrice(0);
    setFormStock(50);
    setFormMinThreshold(10);
    setFormLocation('Warehouse A - Bay 1');
    setFormWarehouseId(defaultWh?.id || warehouses[0]?.id || '');
    setFormVendorId(vendors[0]?.id || '');
    setBaseUnitChangeMode('CONVERT');
    setBaseUnitFactor(1);
    setConfirmRelabelUnit(false);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (p: ProductItem) => {
    const defaultWh = storageService.getDefaultWarehouse();
    const baseU = getProductBaseUnit(p);
    setEditingProduct(p);
    setFormErrors({});
    setFormSku(p.sku);
    setFormName(p.name);
    setFormCategory(p.category || 'Solar Panels');
    setUseCustomCategory(false);
    setCustomCategory('');
    setFormBrand(p.brand);
    setFormSpec(p.specification);
    setFormUnit(baseU);
    setUseCustomUnit(false);
    setCustomUnit('');
    setFormAllowFractional(Boolean(p.allowFractionalSale));
    setFormQuantityPrecision(
      p.quantityPrecision !== undefined && p.quantityPrecision !== null
        ? clampQuantityPrecision(p.quantityPrecision)
        : 3
    );
    setFormAllowedSellingUnits(
      Array.isArray(p.allowedSellingUnits) ? [...p.allowedSellingUnits] : []
    );
    setFormUnitConversions(
      Array.isArray(p.unitConversions) ? p.unitConversions.map(c => ({ ...c })) : []
    );
    setConvUnitInput('');
    setConvFactorInput(1);
    setFormHsn(p.hsnCode);
    const savedGst =
      p.gstRate !== undefined && p.gstRate !== null && Number.isFinite(Number(p.gstRate))
        ? Number(p.gstRate)
        : 18;
    if (savedGst === 5 || savedGst === 12 || savedGst === 18) {
      setFormGstOption(String(savedGst));
      setCustomGstRate('');
    } else {
      setFormGstOption('__OTHERS__');
      setCustomGstRate(String(savedGst));
    }
    setFormUnitPrice(p.unitPrice);
    setFormSellingPrice(p.sellingPrice);
    setFormStock(p.currentStock);
    setFormMinThreshold(p.minStockThreshold);
    setFormLocation(p.location);
    setFormWarehouseId(p.warehouseId || defaultWh?.id || warehouses[0]?.id || '');
    setFormVendorId(p.preferredVendorId || '');
    setBaseUnitChangeMode('CONVERT');
    setBaseUnitFactor(1);
    setConfirmRelabelUnit(false);
    setIsModalOpen(true);
  };

  const handleAddConversionRule = () => {
    const u = convUnitInput.trim().toUpperCase();
    const rawVal = Number(convFactorInput);
    if (!u) {
      showToast('Enter a unit name (e.g., BOX, ROLL, CENTIMETER)', 'warning');
      return;
    }
    if (!Number.isFinite(rawVal) || rawVal <= 0) {
      showToast('Conversion factor must be greater than 0', 'warning');
      return;
    }
    const factor =
      convDirection === 'BASE_TO_UNIT'
        ? Number((1 / rawVal).toFixed(8))
        : Number(rawVal.toFixed(8));
    setFormUnitConversions(prev => {
      const filtered = prev.filter(c => c.unit.trim().toUpperCase() !== u);
      return [...filtered, { unit: u, factorToBase: factor }];
    });
    if (!formAllowedSellingUnits.includes(u)) {
      setFormAllowedSellingUnits(prev => [...prev, u]);
    }
    setConvUnitInput('');
    setConvFactorInput(1);
  };

  const handleToggleSellingUnitChip = (u: string) => {
    const clean = u.trim().toUpperCase();
    setFormAllowedSellingUnits(prev =>
      prev.includes(clean) ? prev.filter(item => item !== clean) : [...prev, clean]
    );
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFormErrors({});

    const resolvedCategory = useCustomCategory ? customCategory.trim() : formCategory.trim();
    const resolvedUnit = (useCustomUnit ? customUnit.trim() : formUnit.trim()).toUpperCase();

    const errs: Record<string, string> = {};
    if (!formSku.trim()) errs.sku = 'SKU code is required';
    if (!formName.trim()) errs.name = 'Product name is required';
    if (!resolvedCategory) errs.category = 'Category is required';
    if (!resolvedUnit) errs.unit = 'Unit of measure is required';

    let resolvedGstRate = 18;
    if (formGstOption === '__OTHERS__') {
      const trimmedGst = customGstRate.trim();
      if (!trimmedGst) {
        errs.gstRate = 'Please enter a custom GST percentage';
      } else {
        const parsedGst = Number(trimmedGst);
        if (!Number.isFinite(parsedGst) || parsedGst < 0 || parsedGst > 100) {
          errs.gstRate = 'GST Rate (%) must be between 0 and 100';
        } else {
          resolvedGstRate = Math.round(parsedGst * 100) / 100;
        }
      }
    } else {
      const presetGst = Number(formGstOption);
      if (!Number.isFinite(presetGst) || presetGst < 0 || presetGst > 100) {
        errs.gstRate = 'Please select a valid GST Rate (%)';
      } else {
        resolvedGstRate = presetGst;
      }
    }

    const originalBaseUnit = editingProduct ? getProductBaseUnit(editingProduct).toUpperCase() : '';
    const isUnitChanging = Boolean(
      editingProduct &&
      resolvedUnit &&
      getUnitInfo(originalBaseUnit).canonical !== getUnitInfo(resolvedUnit).canonical
    );
    const existingStockOnProduct = Number(editingProduct?.currentStock || 0);
    if (isUnitChanging && existingStockOnProduct > 0) {
      if (baseUnitChangeMode === 'CONVERT') {
        if (!Number.isFinite(baseUnitFactor) || baseUnitFactor <= 0) {
          errs.unit = `Enter a valid conversion factor (1 ${originalBaseUnit} = ? ${resolvedUnit}) > 0.`;
        }
      } else if (!confirmRelabelUnit) {
        errs.unit = `Confirm relabeling Base Unit from ${originalBaseUnit} to ${resolvedUnit} or choose Convert Stock.`;
      }
    }

    if (Object.keys(errs).length > 0) {
      setFormErrors(errs);
      showToast(errs.unit || errs.gstRate || 'Please complete all required fields', 'warning');
      return;
    }

    const preferredVendor = vendors.find(v => v.id === formVendorId);
    const defaultWh = storageService.getDefaultWarehouse();
    const selectedWh = warehouses.find(w => w.id === formWarehouseId) || (defaultWh?.id ? defaultWh : undefined);
    const warehouseId = selectedWh?.id || formWarehouseId || undefined;
    const warehouseName = selectedWh?.name || (editingProduct?.warehouseName || undefined);

    const nextWhStocks = { ...(editingProduct?.warehouseStocks || {}) };
    if (warehouseId && (!editingProduct || Object.keys(nextWhStocks).length === 0)) {
      nextWhStocks[warehouseId] = Math.max(0, Number(formStock) || 0);
    }

    const pendingConvUnit = convUnitInput.trim().toUpperCase();
    const pendingConvRaw = Number(convFactorInput);
    let mergedConversionsInput = [...formUnitConversions];
    if (pendingConvUnit) {
      if (!Number.isFinite(pendingConvRaw) || pendingConvRaw <= 0) {
        setFormErrors({ general: `Conversion factor for pending unit "${pendingConvUnit}" must be greater than 0.` });
        showToast(`Conversion factor for "${pendingConvUnit}" must be greater than 0`, 'warning');
        return;
      }
      const computedFactor =
        convDirection === 'BASE_TO_UNIT'
          ? Number((1 / pendingConvRaw).toFixed(8))
          : Number(pendingConvRaw.toFixed(8));
      mergedConversionsInput = [
        ...mergedConversionsInput.filter(c => c.unit.trim().toUpperCase() !== pendingConvUnit),
        { unit: pendingConvUnit, factorToBase: computedFactor }
      ];
    }

    const cleanedConversions = mergedConversionsInput
      .map(c => ({ unit: c.unit.trim().toUpperCase(), factorToBase: Number(c.factorToBase) }))
      .filter(c => c.unit && Number.isFinite(c.factorToBase) && c.factorToBase > 0);
    const cleanedAllowedUnits = Array.from(
      new Set([
        resolvedUnit,
        ...formAllowedSellingUnits.map(u => u.trim().toUpperCase()).filter(Boolean),
        ...cleanedConversions.map(c => c.unit)
      ])
    );

    const useAtomicConvert = Boolean(isUnitChanging && existingStockOnProduct > 0 && baseUnitChangeMode === 'CONVERT');

    const productToSave: ProductItem = {
      id: editingProduct ? editingProduct.id : `prod-${Date.now()}`,
      sku: formSku.trim().toUpperCase(),
      name: formName.trim(),
      category: resolvedCategory as ProductItem['category'],
      brand: formBrand.trim(),
      specification: formSpec.trim(),
      unit: resolvedUnit as ProductItem['unit'],
      baseUnit: resolvedUnit,
      allowedSellingUnits: cleanedAllowedUnits,
      unitConversions: cleanedConversions,
      quantityPrecision: clampQuantityPrecision(formQuantityPrecision),
      allowFractionalSale: formAllowFractional,
      hsnCode: formHsn.trim(),
      gstRate: resolvedGstRate,
      unitPrice: useAtomicConvert ? Number(editingProduct!.unitPrice) : Number(formUnitPrice) || 0,
      sellingPrice: useAtomicConvert ? Number(editingProduct!.sellingPrice) : Number(formSellingPrice) || 0,
      currentStock: useAtomicConvert ? existingStockOnProduct : Math.max(0, Number(formStock) || 0),
      minStockThreshold: useAtomicConvert
        ? Number(editingProduct!.minStockThreshold || 0)
        : Math.max(0, Number(formMinThreshold) || 0),
      location: formLocation.trim(),
      warehouseId,
      warehouseName,
      warehouseStocks: useAtomicConvert
        ? editingProduct?.warehouseStocks
        : (Object.keys(nextWhStocks).length > 0 ? nextWhStocks : undefined),
      preferredVendorId: formVendorId || undefined,
      preferredVendorName: preferredVendor?.name || undefined,
      ...(isUnitChanging && existingStockOnProduct > 0
        ? {
            baseUnitMigration:
              baseUnitChangeMode === 'CONVERT'
                ? { mode: 'CONVERT' as const, factorFromOldToNew: Number(baseUnitFactor) }
                : { mode: 'RELABEL' as const, confirmRelabel: true },
            confirmBaseUnitChange: baseUnitChangeMode === 'RELABEL' ? true : undefined
          }
        : {}),
      createdAt: editingProduct ? editingProduct.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const dupCheck = validateProduct(productToSave, products, editingProduct?.id);
    if (!dupCheck.valid) {
      setFormErrors({ [dupCheck.field || 'general']: dupCheck.message });
      showToast(dupCheck.message, 'error');
      return;
    }

    setIsSaving(true);
    try {
      const saved = await storageService.saveProductAsync(productToSave);
      triggerRefresh();
      showToast(
        `Product ${saved.sku} ${editingProduct ? 'updated' : 'added'} to catalog`,
        'success'
      );
      setIsModalOpen(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save product to MySQL';
      showToast(msg, 'error');
      if (err instanceof DuplicateRecordError) {
        setFormErrors({ [err.field]: err.message });
      } else {
        setFormErrors({ general: msg });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteProduct = async (id: string, name: string) => {
    if (deletingId) return;
    if (!window.confirm(`Are you sure you want to delete ${name}?`)) return;
    setDeletingId(id);
    try {
      await storageService.deleteProductAsync(id);
      triggerRefresh();
      showToast(`Product deleted`, 'info');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete product';
      showToast(msg, 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <Package className="w-5 h-5 text-amber-500" />
            Purchased Products & Master Catalog
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Complete inventory catalog of solar PV modules, string inverters, HDG structures, and balance of system (BOS) materials.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPackagesModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-xl shadow-2xs transition-colors cursor-pointer"
          >
            <Boxes className="w-3.5 h-3.5 text-amber-600" />
            <span>Product Packages &amp; Bundles</span>
          </button>
          <button
            type="button"
            onClick={() => openImportExportModal('Products')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl shadow-2xs transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
            <span>Excel Hub</span>
          </button>
          {canManageProducts && (
            <button
              id="btn-add-product"
              onClick={handleOpenAdd}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add New Product
            </button>
          )}
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by SKU, product name, brand..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-1">
          <button
            onClick={() => setCategoryFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              categoryFilter === 'ALL'
                ? 'bg-slate-800 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            All Products ({products.length})
          </button>
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                categoryFilter === cat
                  ? 'bg-slate-800 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Product Catalog Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredProducts.map(product => {
          const isLowStock = product.currentStock <= product.minStockThreshold;
          return (
            <div
              key={product.id}
              id={`product-card-${product.id}`}
              className="bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md transition-all p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-mono font-bold text-amber-600 bg-amber-50 px-2.5 py-0.5 rounded-md border border-amber-200/60">
                    {product.sku}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                      isLowStock
                        ? 'bg-rose-50 text-rose-700 border-rose-200 flex items-center gap-1'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}
                  >
                    {isLowStock ? (
                      <>
                        <AlertTriangle className="w-3 h-3" />
                        Low Stock Alert
                      </>
                    ) : (
                      'In Stock'
                    )}
                  </span>
                </div>

                <h4 className="font-bold text-slate-900 text-base leading-snug mb-1 line-clamp-2">
                  {product.name}
                </h4>

                <div className="flex items-center gap-2 text-xs text-slate-500 mb-3">
                  <span className="font-medium text-slate-700">{product.brand}</span>
                  <span className="text-slate-300">•</span>
                  <span className="text-slate-500">{product.category}</span>
                </div>

                {product.specification && (
                  <p className="text-xs text-slate-500 line-clamp-2 mb-3 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                    {product.specification}
                  </p>
                )}

                {/* Stock & Valuation Stats */}
                <div className="space-y-1.5 text-xs bg-slate-50/70 p-3 rounded-xl border border-slate-100 mb-4">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Available Stock:</span>
                    <span
                      className={`font-mono font-bold text-sm ${
                        isLowStock ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {formatStockQty(product.currentStock, product.quantityPrecision)} {getProductBaseUnit(product)}
                    </span>
                  </div>
                  {(product.allowFractionalSale || (product.unitConversions && product.unitConversions.length > 0)) && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      {product.allowFractionalSale && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                          Fractional ({clampQuantityPrecision(product.quantityPrecision)} dec)
                        </span>
                      )}
                      {(product.unitConversions || []).map(c => (
                        <span
                          key={c.unit}
                          className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-mono"
                        >
                          1 {c.unit} = {formatStockQty(c.factorToBase, 4)} {getProductBaseUnit(product)}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Purchase Cost (Excl. Tax):</span>
                    <span className="font-mono text-slate-700">
                      ₹{product.unitPrice.toLocaleString('en-IN')} / {getProductBaseUnit(product)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Selling Price:</span>
                    <span className="font-mono font-bold text-amber-700">
                      ₹{product.sellingPrice.toLocaleString('en-IN')} / {getProductBaseUnit(product)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
                    <span className="text-slate-400">Warehouse Facility:</span>
                    <span className="text-slate-600 truncate max-w-[160px]" title={product.warehouseName || product.location}>
                      {product.warehouseName ? `${product.warehouseName}${product.location ? ` (${product.location})` : ''}` : product.location}
                    </span>
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <span className="text-[11px] text-slate-500 font-mono">
                  HSN: {product.hsnCode || 'N/A'} • GST: {Number.isFinite(Number(product.gstRate)) ? Number(product.gstRate) : 18}%
                </span>

                {canManageProducts && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleOpenEdit(product)}
                      disabled={deletingId === product.id}
                      className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
                      title="Edit Product"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteProduct(product.id, product.name)}
                      disabled={deletingId === product.id}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
                      title="Delete Product"
                    >
                      {deletingId === product.id ? (
                        <Loader2 className="w-4 h-4 animate-spin text-rose-500" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {filteredProducts.length === 0 && (
          <div className="col-span-full bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
            <Package className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h4 className="font-bold text-slate-700 text-base mb-1">No Products Found</h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto mb-4">
              Add products to your catalog to link with BOMs and purchase entries.
            </p>
            {canManageProducts && (
              <button
                onClick={handleOpenAdd}
                className="inline-flex items-center gap-2 px-4 py-2 bg-amber-500 text-white rounded-xl text-xs font-semibold hover:bg-amber-600"
              >
                <Plus className="w-4 h-4" />
                Add First Product
              </button>
            )}
          </div>
        )}
      </div>

      {/* Modal: Add/Edit Product */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500 text-white">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">
                    {editingProduct ? 'Edit Product Item' : 'New Product Item'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Define specifications, units, HSN codes, and warehouse threshold.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="flex-1 overflow-y-auto p-6 space-y-4">
              {formErrors.general && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium">
                  {formErrors.general}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">SKU Code *</label>
                  <input
                    type="text"
                    required
                    value={formSku}
                    onChange={e => {
                      setFormSku(e.target.value.toUpperCase());
                      if (formErrors.sku) setFormErrors(prev => ({ ...prev, sku: '' }));
                    }}
                    placeholder="MOD-WAA-540"
                    className={`w-full px-3 py-2 text-xs bg-white border rounded-xl font-mono ${
                      formErrors.sku ? 'border-red-400 bg-red-50/30' : 'border-slate-300'
                    }`}
                  />
                  {formErrors.sku && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{formErrors.sku}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Product Title / Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={e => {
                      setFormName(e.target.value);
                      if (formErrors.name) setFormErrors(prev => ({ ...prev, name: '' }));
                    }}
                    placeholder="e.g. Waaree 540Wp Bifacial Solar Module"
                    className={`w-full px-3 py-2 text-xs bg-white border rounded-xl ${
                      formErrors.name ? 'border-red-400 bg-red-50/30' : 'border-slate-300'
                    }`}
                  />
                  {formErrors.name && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{formErrors.name}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Category *</label>
                  <select
                    value={useCustomCategory ? '__CUSTOM__' : formCategory}
                    onChange={e => {
                      if (e.target.value === '__CUSTOM__') {
                        setUseCustomCategory(true);
                        setCustomCategory('');
                      } else {
                        setUseCustomCategory(false);
                        setFormCategory(e.target.value);
                      }
                      if (formErrors.category) setFormErrors(prev => ({ ...prev, category: '' }));
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    {categories.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value="__CUSTOM__">+ Add Custom Category...</option>
                  </select>
                  {useCustomCategory && (
                    <input
                      type="text"
                      required
                      value={customCategory}
                      onChange={e => setCustomCategory(e.target.value)}
                      placeholder="Enter new category name"
                      className="mt-1.5 w-full px-3 py-1.5 text-xs bg-white border border-amber-400 rounded-xl"
                    />
                  )}
                  {formErrors.category && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{formErrors.category}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Brand / OEM</label>
                  <input
                    type="text"
                    value={formBrand}
                    onChange={e => setFormBrand(e.target.value)}
                    placeholder="e.g. Waaree / Sungrow / Polycab"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Base Inventory Unit *</label>
                  <select
                    value={useCustomUnit ? '__CUSTOM__' : formUnit}
                    onChange={e => {
                      if (e.target.value === '__CUSTOM__') {
                        setUseCustomUnit(true);
                        setCustomUnit('');
                      } else {
                        const val = e.target.value;
                        setUseCustomUnit(false);
                        setFormUnit(val);
                        if (!editingProduct) {
                          const meta = STANDARD_UNIT_CATALOG.find(u => u.unit === val);
                          if (meta) setFormAllowFractional(meta.defaultAllowFractional);
                        } else {
                          const oldU = getProductBaseUnit(editingProduct).toUpperCase();
                          const direct = getUnitConversionFactor(oldU, val, formUnitConversions);
                          const reverse = getUnitConversionFactor(val, oldU, formUnitConversions);
                          if (direct && direct > 0) {
                            setBaseUnitFactor(Number(direct.toFixed(6)));
                          } else if (reverse && reverse > 0) {
                            setBaseUnitFactor(Number((1 / reverse).toFixed(6)));
                          } else {
                            setBaseUnitFactor(1);
                          }
                          setConfirmRelabelUnit(false);
                        }
                      }
                      if (formErrors.unit) setFormErrors(prev => ({ ...prev, unit: '' }));
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    {availableUnits.map(u => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                    <option value="__CUSTOM__">+ Add Custom Unit...</option>
                  </select>
                  {useCustomUnit && (
                    <input
                      type="text"
                      required
                      value={customUnit}
                      onChange={e => setCustomUnit(e.target.value.toUpperCase())}
                      placeholder="e.g. ROLL, BOX, KWP"
                      className="mt-1.5 w-full px-3 py-1.5 text-xs bg-white border border-amber-400 rounded-xl font-mono uppercase"
                    />
                  )}
                  {formErrors.unit && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{formErrors.unit}</p>
                  )}
                </div>
              </div>

              {/* Base Unit Change Safeguard */}
              {(() => {
                if (!editingProduct) return null;
                const oldU = getProductBaseUnit(editingProduct).toUpperCase();
                const nextU = (useCustomUnit ? customUnit : formUnit).trim().toUpperCase();
                if (!nextU || getUnitInfo(oldU).canonical === getUnitInfo(nextU).canonical) return null;
                const st = Number(editingProduct.currentStock || 0);
                if (st <= 0) {
                  return (
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <span>
                        Base Unit will update from <strong>{oldU}</strong> to <strong>{nextU}</strong>. Current stock is 0, so no inventory quantities are altered and historical records remain intact.
                      </span>
                    </div>
                  );
                }
                const factorValid = Number.isFinite(baseUnitFactor) && baseUnitFactor > 0;
                const previewStock = factorValid ? formatStockQty(st * baseUnitFactor, 4) : '—';
                const previewCost = factorValid
                  ? (Number(editingProduct.unitPrice || 0) / baseUnitFactor).toLocaleString('en-IN', { maximumFractionDigits: 2 })
                  : '—';
                return (
                  <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3 text-xs">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold text-amber-950">
                          Safe Base Unit Change: {oldU} → {nextU} ({formatStockQty(st, 4)} {oldU} in stock)
                        </p>
                        <p className="text-[11px] text-amber-800 mt-0.5">
                          Choose how to handle existing stock and prices without altering historical invoices or past movements.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setBaseUnitChangeMode('CONVERT');
                          setFormErrors(prev => ({ ...prev, unit: '' }));
                        }}
                        className={`text-left p-2.5 rounded-lg border cursor-pointer ${
                          baseUnitChangeMode === 'CONVERT'
                            ? 'bg-white border-amber-500 ring-2 ring-amber-400/30'
                            : 'bg-amber-100/40 border-amber-200 hover:bg-white'
                        }`}
                      >
                        <div className="font-bold text-slate-900">Convert Stock &amp; Prices</div>
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          Scale stock &amp; per-unit prices using a factor and preserve {oldU} compatibility.
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setBaseUnitChangeMode('RELABEL');
                          setFormErrors(prev => ({ ...prev, unit: '' }));
                        }}
                        className={`text-left p-2.5 rounded-lg border cursor-pointer ${
                          baseUnitChangeMode === 'RELABEL'
                            ? 'bg-white border-amber-500 ring-2 ring-amber-400/30'
                            : 'bg-amber-100/40 border-amber-200 hover:bg-white'
                        }`}
                      >
                        <div className="font-bold text-slate-900">Relabel Unit Only</div>
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          Keep numeric stock ({formatStockQty(st, 4)}) as-is because it was already counted in {nextU}.
                        </div>
                      </button>
                    </div>

                    {baseUnitChangeMode === 'CONVERT' ? (
                      <div className="bg-white border border-amber-200 rounded-lg p-3 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-700">1 {oldU} =</span>
                          <input
                            type="number"
                            min="0.0001"
                            step="any"
                            value={baseUnitFactor}
                            onChange={e => {
                              setBaseUnitFactor(Number(e.target.value));
                              if (formErrors.unit) setFormErrors(prev => ({ ...prev, unit: '' }));
                            }}
                            className="w-28 px-2.5 py-1 text-xs font-mono font-bold bg-slate-50 border border-slate-300 rounded-lg"
                          />
                          <span className="font-mono font-bold text-slate-800">{nextU}</span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          New Stock: <strong className="font-mono text-slate-900">{previewStock} {nextU}</strong> · New Cost Price: <strong className="font-mono text-slate-900">₹{previewCost}/{nextU}</strong>
                        </div>
                      </div>
                    ) : (
                      <label className="flex items-start gap-2 bg-white border border-amber-200 rounded-lg p-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmRelabelUnit}
                          onChange={e => {
                            setConfirmRelabelUnit(e.target.checked);
                            if (formErrors.unit) setFormErrors(prev => ({ ...prev, unit: '' }));
                          }}
                          className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                        />
                        <span className="text-[11px] text-slate-800">
                          I confirm numeric stock (<strong>{formatStockQty(st, 4)}</strong>) and prices are already measured in <strong>{nextU}</strong> and should be relabeled without scaling.
                        </span>
                      </label>
                    )}
                  </div>
                );
              })()}

              {/* Fractional Selling & Unit Conversion Configuration */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Scale className="w-4 h-4 text-amber-600" />
                    <span>Bulk / Fractional Selling &amp; Unit Conversions</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Base Unit: <strong className="font-mono text-slate-800">{(useCustomUnit ? customUnit : formUnit) || 'NOS'}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-center gap-2.5 bg-white border border-slate-200 rounded-lg px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formAllowFractional}
                      onChange={e => setFormAllowFractional(e.target.checked)}
                      className="rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs">
                      <strong className="block text-slate-800">Allow Fractional / Decimal Quantities</strong>
                      <span className="text-[10px] text-slate-500">
                        Enable cutting/selling decimal amounts (e.g. 2.5 METER, 0.25 KG)
                      </span>
                    </span>
                  </label>

                  <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="block text-xs font-bold text-slate-800">Quantity Decimal Precision</span>
                      <span className="text-[10px] text-slate-500">Max decimal places on display/sales</span>
                    </div>
                    <select
                      value={formQuantityPrecision}
                      onChange={e => setFormQuantityPrecision(Number(e.target.value))}
                      className="px-2.5 py-1 text-xs font-mono font-bold bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      <option value={0}>0 (Whole)</option>
                      <option value={1}>1 (0.1)</option>
                      <option value={2}>2 (0.01)</option>
                      <option value={3}>3 (0.001)</option>
                      <option value={4}>4 (0.0001)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] font-bold text-slate-700 mb-1.5">
                    Allowed Selling / Purchase Units (Optional extra units)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {STANDARD_UNIT_CATALOG.map(u => {
                      const activeBase = (useCustomUnit ? customUnit : formUnit).trim().toUpperCase();
                      const isBase = u.unit === activeBase;
                      const isSelected = isBase || formAllowedSellingUnits.includes(u.unit);
                      return (
                        <button
                          key={u.unit}
                          type="button"
                          disabled={isBase}
                          onClick={() => handleToggleSellingUnitChip(u.unit)}
                          className={`px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                            isBase
                              ? 'bg-amber-100 text-amber-900 border-amber-300 cursor-default'
                              : isSelected
                              ? 'bg-slate-800 text-white border-slate-800'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {u.unit} {isBase ? '(Base)' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Unit Conversions */}
                <div className="space-y-2 pt-1 border-t border-slate-200/80">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="block text-[11px] font-bold text-slate-700">
                      Custom Pack / Bulk Conversions (e.g. 1 ROLL = 100 METER, 1 NOS = 200 CENTIMETER)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setConvDirection('UNIT_TO_BASE')}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                          convDirection === 'UNIT_TO_BASE'
                            ? 'bg-slate-800 text-white border-slate-800'
                            : 'bg-white text-slate-600 border-slate-300'
                        }`}
                      >
                        1 Unit = ? Base
                      </button>
                      <button
                        type="button"
                        onClick={() => setConvDirection('BASE_TO_UNIT')}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                          convDirection === 'BASE_TO_UNIT'
                            ? 'bg-slate-800 text-white border-slate-800'
                            : 'bg-white text-slate-600 border-slate-300'
                        }`}
                      >
                        1 Base = ? Unit
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-600 font-semibold">1</span>
                    {convDirection === 'BASE_TO_UNIT' ? (
                      <span className="text-xs font-mono font-bold text-slate-700 px-2 py-1 bg-slate-100 rounded-lg">
                        {(useCustomUnit ? customUnit : formUnit) || 'NOS'}
                      </span>
                    ) : (
                      <input
                        type="text"
                        value={convUnitInput}
                        onChange={e => setConvUnitInput(e.target.value.toUpperCase())}
                        placeholder="BOX / ROLL / CM"
                        className="w-28 px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
                      />
                    )}
                    <span className="text-xs text-slate-600 font-semibold">=</span>
                    <input
                      type="number"
                      min="0.000001"
                      step="any"
                      value={convFactorInput}
                      onChange={e => setConvFactorInput(Number(e.target.value))}
                      className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                    {convDirection === 'BASE_TO_UNIT' ? (
                      <input
                        type="text"
                        value={convUnitInput}
                        onChange={e => setConvUnitInput(e.target.value.toUpperCase())}
                        placeholder="METER / CM / PCS"
                        className="w-32 px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
                      />
                    ) : (
                      <span className="text-xs font-mono font-bold text-slate-700">
                        {(useCustomUnit ? customUnit : formUnit) || 'NOS'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleAddConversionRule}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      + Add Rule
                    </button>
                  </div>

                  {formUnitConversions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {formUnitConversions.map((c, idx) => (
                        <span
                          key={`${c.unit}-${idx}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-mono"
                        >
                          <span>
                            1 {c.unit} = {c.factorToBase} {(useCustomUnit ? customUnit : formUnit) || 'NOS'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setFormUnitConversions(prev => prev.filter((_, i) => i !== idx))
                            }
                            className="text-amber-700 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Technical Specifications
                </label>
                <textarea
                  rows={2}
                  value={formSpec}
                  onChange={e => setFormSpec(e.target.value)}
                  placeholder="540Wp Bifacial Dual Glass, 144 Half-cut Cells, IP68 Junction Box..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    HSN / SAC Code
                  </label>
                  <input
                    type="text"
                    value={formHsn}
                    onChange={e => setFormHsn(e.target.value)}
                    placeholder="85414011"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    GST Rate (%) *
                  </label>
                  <select
                    value={formGstOption}
                    onChange={e => {
                      const val = e.target.value;
                      setFormGstOption(val);
                      if (val !== '__OTHERS__') {
                        setCustomGstRate('');
                      }
                      if (formErrors.gstRate) setFormErrors(prev => ({ ...prev, gstRate: '' }));
                    }}
                    className={`w-full px-3 py-2 text-xs bg-white border rounded-xl ${
                      formErrors.gstRate ? 'border-red-400 bg-red-50/30' : 'border-slate-300'
                    }`}
                  >
                    <option value="5">5%</option>
                    <option value="12">12%</option>
                    <option value="18">18%</option>
                    <option value="__OTHERS__">Others</option>
                  </select>
                  {formGstOption === '__OTHERS__' && (
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      required
                      value={customGstRate}
                      onChange={e => {
                        setCustomGstRate(e.target.value);
                        if (formErrors.gstRate) setFormErrors(prev => ({ ...prev, gstRate: '' }));
                      }}
                      placeholder="Enter custom GST %"
                      className={`mt-1.5 w-full px-3 py-1.5 text-xs bg-white border rounded-xl ${
                        formErrors.gstRate ? 'border-red-400 bg-red-50/30' : 'border-amber-400'
                      }`}
                    />
                  )}
                  {formErrors.gstRate && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{formErrors.gstRate}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Purchase Cost (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formUnitPrice}
                    onChange={e => setFormUnitPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Selling Price (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formSellingPrice}
                    onChange={e => setFormSellingPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Initial Stock Qty
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formStock}
                    onChange={e => setFormStock(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Min Stock Reorder Alert
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formMinThreshold}
                    onChange={e => setFormMinThreshold(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Assigned Warehouse
                  </label>
                  <select
                    value={formWarehouseId}
                    onChange={e => setFormWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    {warehouses.length === 0 && (
                      <option value="">Default Warehouse</option>
                    )}
                    {warehouses.map(w => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Warehouse Bin / Rack
                  </label>
                  <input
                    type="text"
                    value={formLocation}
                    onChange={e => setFormLocation(e.target.value)}
                    placeholder="Warehouse A - Bay 1"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Preferred Vendor
                  </label>
                  <select
                    value={formVendorId}
                    onChange={e => setFormVendorId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    <option value="">-- None / Multiple --</option>
                    {vendors.map(v => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isSaving ? 'Saving to MySQL...' : editingProduct ? 'Save Changes' : 'Add to Catalog'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Product Packages & Bundles Modal */}
      <ProductPackagesModal
        isOpen={isPackagesModalOpen}
        onClose={() => setIsPackagesModalOpen(false)}
      />
    </div>
  );
};
