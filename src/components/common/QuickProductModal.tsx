import React, { useState, useEffect, useMemo } from 'react';
import { ProductItem, Vendor, Warehouse } from '../../types/solar';
import { storageService } from '../../services/storage';
import { validateProduct, DuplicateRecordError } from '../../services/validation';
import {
  STANDARD_UNIT_CATALOG,
  clampQuantityPrecision,
  getProductBaseUnit
} from '../../utils/units';
import {
  X,
  Package,
  Loader2,
  AlertCircle,
  Boxes,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

interface QuickProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (product: ProductItem) => void;
  initialQuery?: string;
  defaultVendorId?: string;
  vendors?: Vendor[];
  warehouses?: Warehouse[];
}

const PRESET_CATEGORIES = [
  'Solar Panels',
  'Inverters',
  'Mounting Structures',
  'Electrical & Cables',
  'Civil & Fasteners',
  'Safety & Accessories',
  'Monitoring & Sensors'
];

export const QuickProductModal: React.FC<QuickProductModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  initialQuery = '',
  defaultVendorId = '',
  vendors: propVendors,
  warehouses: propWarehouses
}) => {
  const existingProducts = useMemo(() => storageService.getProducts(), [isOpen]);
  const vendors = useMemo(
    () => (propVendors && propVendors.length > 0 ? propVendors : storageService.getVendors()),
    [propVendors, isOpen]
  );
  const warehouses = useMemo(
    () => (propWarehouses && propWarehouses.length > 0 ? propWarehouses : storageService.getWarehouses()),
    [propWarehouses, isOpen]
  );

  const categories = useMemo(() => {
    const merged = [...PRESET_CATEGORIES];
    existingProducts.forEach(p => {
      const cat = (p.category || '').trim();
      if (cat && !merged.includes(cat)) merged.push(cat);
    });
    return merged;
  }, [existingProducts]);

  const availableUnits = useMemo(() => {
    const merged = STANDARD_UNIT_CATALOG.map(u => u.unit);
    ['SETS', 'METERS'].forEach(extra => {
      if (!merged.includes(extra)) merged.push(extra);
    });
    existingProducts.forEach(p => {
      const u = getProductBaseUnit(p).toUpperCase();
      if (u && !merged.includes(u)) merged.push(u);
    });
    return merged;
  }, [existingProducts]);

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Solar Panels');
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('NOS');
  const [useCustomUnit, setUseCustomUnit] = useState(false);
  const [customUnit, setCustomUnit] = useState('');
  const [allowFractionalSale, setAllowFractionalSale] = useState(false);
  const [quantityPrecision, setQuantityPrecision] = useState<number>(3);
  const [hsnCode, setHsnCode] = useState('85414011');
  const [gstOption, setGstOption] = useState<string>('12');
  const [customGstRate, setCustomGstRate] = useState<string>('');
  const [unitPrice, setUnitPrice] = useState<number>(0);
  const [sellingPrice, setSellingPrice] = useState<number>(0);
  const [specification, setSpecification] = useState('');

  // Optional inventory & warehouse defaults
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [currentStock, setCurrentStock] = useState<number>(0);
  const [minStockThreshold, setMinStockThreshold] = useState<number>(10);
  const [warehouseId, setWarehouseId] = useState('');
  const [location, setLocation] = useState('Warehouse A - Bay 1');
  const [preferredVendorId, setPreferredVendorId] = useState('');
  const [convAltUnit, setConvAltUnit] = useState('');
  const [convAltFactor, setConvAltFactor] = useState<number>(1);
  const [convDirection, setConvDirection] = useState<'BASE_TO_UNIT' | 'UNIT_TO_BASE'>('BASE_TO_UNIT');

  const [isSaving, setIsSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = (initialQuery || '').trim();
    const looksLikeSku =
      trimmed.length >= 2 &&
      trimmed.length <= 24 &&
      !trimmed.includes(' ') &&
      /[A-Z0-9]-/i.test(trimmed);

    const defaultWh = storageService.getDefaultWarehouse();
    setSku(looksLikeSku ? trimmed.toUpperCase() : `PRD-${Date.now().toString().slice(-4)}`);
    setName(looksLikeSku ? '' : trimmed);
    setCategory('Solar Panels');
    setUseCustomCategory(false);
    setCustomCategory('');
    setBrand('');
    setUnit('NOS');
    setUseCustomUnit(false);
    setCustomUnit('');
    setAllowFractionalSale(false);
    setQuantityPrecision(3);
    setHsnCode('85414011');
    setGstOption('12');
    setCustomGstRate('');
    setUnitPrice(0);
    setSellingPrice(0);
    setSpecification('');
    setShowAdvanced(false);
    setCurrentStock(0);
    setMinStockThreshold(10);
    setWarehouseId(defaultWh?.id || warehouses[0]?.id || '');
    setLocation(defaultWh?.name ? `${defaultWh.name} - Bay 1` : 'Warehouse A - Bay 1');
    setPreferredVendorId(defaultVendorId || '');
    setConvAltUnit('');
    setConvAltFactor(1);
    setConvDirection('BASE_TO_UNIT');
    setFieldErrors({});
  }, [isOpen, initialQuery, defaultVendorId, warehouses]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFieldErrors({});

    const cleanSku = sku.trim().toUpperCase();
    const cleanName = name.trim();
    const resolvedCategory = (useCustomCategory ? customCategory : category).trim();
    const resolvedUnit = (useCustomUnit ? customUnit : unit).trim().toUpperCase();

    const errs: Record<string, string> = {};
    if (!cleanSku) errs.sku = 'SKU / Product code is required.';
    if (!cleanName) errs.name = 'Product name is required.';
    if (!resolvedCategory) errs.category = 'Category is required.';
    if (!resolvedUnit) errs.unit = 'Unit of measurement is required.';

    const parsedPurchasePrice = Number(unitPrice);
    if (!Number.isFinite(parsedPurchasePrice) || parsedPurchasePrice < 0) {
      errs.unitPrice = 'Purchase price must be 0 or greater.';
    }
    const parsedSellingPrice = Number(sellingPrice);
    if (!Number.isFinite(parsedSellingPrice) || parsedSellingPrice < 0) {
      errs.sellingPrice = 'Selling price must be 0 or greater.';
    }

    let resolvedGstRate = 12;
    if (gstOption === '__OTHERS__') {
      const trimmedGst = customGstRate.trim();
      if (!trimmedGst) {
        errs.gstRate = 'Enter a custom GST percentage.';
      } else {
        const parsedGst = Number(trimmedGst);
        if (!Number.isFinite(parsedGst) || parsedGst < 0 || parsedGst > 100) {
          errs.gstRate = 'GST Rate (%) must be between 0 and 100.';
        } else {
          resolvedGstRate = Math.round(parsedGst * 100) / 100;
        }
      }
    } else {
      const parsedGst = Number(gstOption);
      if (!Number.isFinite(parsedGst) || parsedGst < 0 || parsedGst > 100) {
        errs.gstRate = 'Select a valid GST Rate (%).';
      } else {
        resolvedGstRate = parsedGst;
      }
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    const latestProducts = storageService.getProducts();
    const prefVendor = vendors.find(v => v.id === preferredVendorId);
    const defaultWh = storageService.getDefaultWarehouse();
    const selectedWh = warehouses.find(w => w.id === warehouseId) || (defaultWh?.id ? defaultWh : undefined);
    const resolvedWhId = selectedWh?.id || warehouseId || undefined;
    const resolvedWhName = selectedWh?.name || undefined;
    const openingStock = Math.max(0, Number(currentStock) || 0);
    const whStocks: Record<string, number> = {};
    if (resolvedWhId) {
      whStocks[resolvedWhId] = openingStock;
    }

    const cleanAltUnit = convAltUnit.trim().toUpperCase();
    let unitConversions: Array<{ unit: string; factorToBase: number }> | undefined;
    let allowedSellingUnits = [resolvedUnit];
    if (cleanAltUnit && cleanAltUnit !== resolvedUnit) {
      const rawAltFactor = Number(convAltFactor);
      if (!Number.isFinite(rawAltFactor) || rawAltFactor <= 0) {
        setFieldErrors({ unit: `Enter a positive conversion factor for ${cleanAltUnit}.` });
        return;
      }
      const computedFactor =
        convDirection === 'BASE_TO_UNIT'
          ? Number((1 / rawAltFactor).toFixed(8))
          : Number(rawAltFactor.toFixed(8));
      unitConversions = [{ unit: cleanAltUnit, factorToBase: computedFactor }];
      allowedSellingUnits = [resolvedUnit, cleanAltUnit];
    }

    const newProduct: ProductItem = {
      id: `prod-${Date.now()}`,
      sku: cleanSku,
      name: cleanName,
      category: resolvedCategory as ProductItem['category'],
      brand: brand.trim(),
      specification: specification.trim(),
      unit: resolvedUnit as ProductItem['unit'],
      baseUnit: resolvedUnit,
      allowedSellingUnits,
      unitConversions,
      quantityPrecision: clampQuantityPrecision(quantityPrecision),
      allowFractionalSale,
      hsnCode: hsnCode.trim(),
      gstRate: resolvedGstRate,
      unitPrice: parsedPurchasePrice,
      sellingPrice: parsedSellingPrice > 0 ? parsedSellingPrice : parsedPurchasePrice,
      currentStock: openingStock,
      minStockThreshold: Math.max(0, Number(minStockThreshold) || 0),
      location: location.trim(),
      warehouseId: resolvedWhId,
      warehouseName: resolvedWhName,
      warehouseStocks: Object.keys(whStocks).length > 0 ? whStocks : undefined,
      preferredVendorId: preferredVendorId || undefined,
      preferredVendorName: prefVendor?.name || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const dupCheck = validateProduct(newProduct, latestProducts);
    if (!dupCheck.valid) {
      setFieldErrors({ [dupCheck.field || 'general']: dupCheck.message || 'Duplicate product detected.' });
      return;
    }

    setIsSaving(true);
    try {
      const saved = await storageService.saveProductAsync(newProduct);
      onCreated(saved);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save product to MySQL database.';
      if (err instanceof DuplicateRecordError) {
        setFieldErrors({ [err.field]: err.message });
      } else {
        setFieldErrors({ general: msg });
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden my-auto">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Add New Product
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Saves to MySQL catalog &amp; selects automatically for this Purchase Order line
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close product modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs">
          {fieldErrors.general && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{fieldErrors.general}</span>
            </div>
          )}

          {/* SKU & Name */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                SKU / Code <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={sku}
                onChange={e => {
                  setSku(e.target.value.toUpperCase());
                  if (fieldErrors.sku) setFieldErrors(prev => ({ ...prev, sku: '' }));
                }}
                placeholder="MOD-WAA-540"
                className={`w-full px-3 py-2 bg-white border rounded-lg text-xs font-mono uppercase text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 ${
                  fieldErrors.sku ? 'border-red-400 bg-red-50/30' : 'border-slate-300'
                }`}
              />
              {fieldErrors.sku && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.sku}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block font-bold text-slate-700 mb-1">
                Product Title / Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => {
                  setName(e.target.value);
                  if (fieldErrors.name) setFieldErrors(prev => ({ ...prev, name: '' }));
                }}
                placeholder="e.g. Waaree 540Wp Bifacial Solar Module"
                className={`w-full px-3 py-2 bg-white border rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 ${
                  fieldErrors.name ? 'border-red-400 bg-red-50/30' : 'border-slate-300'
                }`}
              />
              {fieldErrors.name && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.name}</p>
              )}
            </div>
          </div>

          {/* Category, Brand, Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Category <span className="text-red-500">*</span>
              </label>
              <select
                value={useCustomCategory ? '__CUSTOM__' : category}
                onChange={e => {
                  if (e.target.value === '__CUSTOM__') {
                    setUseCustomCategory(true);
                    setCustomCategory('');
                  } else {
                    setUseCustomCategory(false);
                    setCategory(e.target.value);
                  }
                  if (fieldErrors.category) setFieldErrors(prev => ({ ...prev, category: '' }));
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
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
                  placeholder="Enter new category"
                  className="mt-1.5 w-full px-3 py-1.5 bg-white border border-amber-400 rounded-lg text-xs"
                />
              )}
              {fieldErrors.category && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.category}</p>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Brand / OEM</label>
              <input
                type="text"
                value={brand}
                onChange={e => setBrand(e.target.value)}
                placeholder="e.g. Waaree / Sungrow / Polycab"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Unit of Measurement <span className="text-red-500">*</span>
              </label>
              <select
                value={useCustomUnit ? '__CUSTOM__' : unit}
                onChange={e => {
                  if (e.target.value === '__CUSTOM__') {
                    setUseCustomUnit(true);
                    setCustomUnit('');
                  } else {
                    const val = e.target.value;
                    setUseCustomUnit(false);
                    setUnit(val);
                    const meta = STANDARD_UNIT_CATALOG.find(u => u.unit === val);
                    if (meta) setAllowFractionalSale(meta.defaultAllowFractional);
                  }
                  if (fieldErrors.unit) setFieldErrors(prev => ({ ...prev, unit: '' }));
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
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
                  className="mt-1.5 w-full px-3 py-1.5 bg-white border border-amber-400 rounded-lg text-xs font-mono uppercase"
                />
              )}
              {fieldErrors.unit && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.unit}</p>
              )}
            </div>
          </div>

          {/* Pricing, Tax & HSN */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Purchase Price (₹)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={unitPrice}
                onChange={e => setUnitPrice(Number(e.target.value))}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
              {fieldErrors.unitPrice && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.unitPrice}</p>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Selling Price (₹)</label>
              <input
                type="number"
                min="0"
                step="any"
                value={sellingPrice}
                onChange={e => setSellingPrice(Number(e.target.value))}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
              {fieldErrors.sellingPrice && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.sellingPrice}</p>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                GST Rate (%) <span className="text-red-500">*</span>
              </label>
              <select
                value={gstOption}
                onChange={e => {
                  const val = e.target.value;
                  setGstOption(val);
                  if (val !== '__OTHERS__') setCustomGstRate('');
                  if (fieldErrors.gstRate) setFieldErrors(prev => ({ ...prev, gstRate: '' }));
                }}
                className={`w-full px-3 py-2 bg-white border rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 ${
                  fieldErrors.gstRate ? 'border-red-400 bg-red-50/30' : 'border-slate-300'
                }`}
              >
                <option value="0">0%</option>
                <option value="5">5%</option>
                <option value="12">12%</option>
                <option value="18">18%</option>
                <option value="28">28%</option>
                <option value="__OTHERS__">Others</option>
              </select>
              {gstOption === '__OTHERS__' && (
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  required
                  value={customGstRate}
                  onChange={e => {
                    setCustomGstRate(e.target.value);
                    if (fieldErrors.gstRate) setFieldErrors(prev => ({ ...prev, gstRate: '' }));
                  }}
                  placeholder="Custom GST %"
                  className="mt-1.5 w-full px-3 py-1.5 bg-white border border-amber-400 rounded-lg text-xs"
                />
              )}
              {fieldErrors.gstRate && (
                <p className="text-[11px] text-red-600 font-medium mt-1">{fieldErrors.gstRate}</p>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">HSN / SAC Code</label>
              <input
                type="text"
                value={hsnCode}
                onChange={e => setHsnCode(e.target.value)}
                placeholder="85414011"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          {/* Description / Technical Specifications */}
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Description / Technical Specifications
            </label>
            <textarea
              rows={2}
              value={specification}
              onChange={e => setSpecification(e.target.value)}
              placeholder="Wattage, efficiency, voltage ratings, warranty or technical description..."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>

          {/* Collapsible Inventory & Warehouse Defaults */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced(prev => !prev)}
              className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Boxes className="w-3.5 h-3.5 text-slate-500" />
                Inventory, Precision &amp; Warehouse Settings (Optional)
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                {showAdvanced ? (
                  <>
                    Hide <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    Configure <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </button>

            {showAdvanced && (
              <div className="p-3.5 bg-white border-t border-slate-200 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Opening Stock Qty
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={currentStock}
                      onChange={e => setCurrentStock(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                    />
                    <span className="text-[10px] text-slate-400 block mt-0.5">
                      Leave 0 if stock arrives via PO receipt (GRN)
                    </span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Min Stock Reorder Alert
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={minStockThreshold}
                      onChange={e => setMinStockThreshold(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Assigned Warehouse
                    </label>
                    <select
                      value={warehouseId}
                      onChange={e => setWarehouseId(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                    >
                      {warehouses.length === 0 && <option value="">Default Warehouse</option>}
                      {warehouses.map(w => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Warehouse Bin / Rack
                    </label>
                    <input
                      type="text"
                      value={location}
                      onChange={e => setLocation(e.target.value)}
                      placeholder="Warehouse A - Bay 1"
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Preferred Vendor
                    </label>
                    <select
                      value={preferredVendorId}
                      onChange={e => setPreferredVendorId(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                    >
                      <option value="">-- None / Multiple --</option>
                      {vendors.map(v => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pt-3 sm:pt-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={allowFractionalSale}
                        onChange={e => setAllowFractionalSale(e.target.checked)}
                        className="rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                      />
                      <span>Allow decimal qty</span>
                    </label>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Optional Alternate Unit Conversion (e.g. 1 {(useCustomUnit ? customUnit : unit) || 'NOS'} = 200 CM)
                    </span>
                    <div className="flex items-center gap-1">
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
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600">1</span>
                    {convDirection === 'BASE_TO_UNIT' ? (
                      <span className="text-xs font-mono font-bold text-slate-800 px-2 py-1 bg-slate-100 rounded">
                        {(useCustomUnit ? customUnit : unit) || 'NOS'}
                      </span>
                    ) : (
                      <input
                        type="text"
                        value={convAltUnit}
                        onChange={e => setConvAltUnit(e.target.value.toUpperCase())}
                        placeholder="CM / ROLL / BOX"
                        className="w-28 px-2 py-1 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                      />
                    )}
                    <span className="text-xs font-semibold text-slate-600">=</span>
                    <input
                      type="number"
                      min="0.000001"
                      step="any"
                      value={convAltFactor}
                      onChange={e => setConvAltFactor(Number(e.target.value))}
                      className="w-24 px-2 py-1 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    {convDirection === 'BASE_TO_UNIT' ? (
                      <input
                        type="text"
                        value={convAltUnit}
                        onChange={e => setConvAltUnit(e.target.value.toUpperCase())}
                        placeholder="METER / CM / PCS"
                        className="w-32 px-2 py-1 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                      />
                    ) : (
                      <span className="text-xs font-mono font-bold text-slate-800">
                        {(useCustomUnit ? customUnit : unit) || 'NOS'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg shadow-sm disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving to MySQL...
                </>
              ) : (
                <>
                  <Package className="w-3.5 h-3.5" />
                  Save &amp; Select Product
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
