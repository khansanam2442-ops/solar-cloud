export type StandardInventoryUnit =
  | 'METER'
  | 'CENTIMETER'
  | 'KG'
  | 'GRAM'
  | 'LITRE'
  | 'MILLILITRE'
  | 'PIECE'
  | 'NOS'
  | 'BOX'
  | 'SET'
  | 'SETS'
  | 'ROLLS'
  | 'PACKS'
  | 'METERS';

export interface ProductUnitConversion {
  unit: string;
  factorToBase: number; // 1 of `unit` = `factorToBase` of product's baseUnit
}

export interface ProductUnitLike {
  unit?: string;
  baseUnit?: string;
  allowedSellingUnits?: string[];
  unitConversions?: ProductUnitConversion[];
  quantityPrecision?: number;
  allowFractionalSale?: boolean;
}

export interface AvailableUnitOption {
  unit: string;
  label: string;
  factorToBase: number;
  isBase: boolean;
}

export const STANDARD_UNIT_CATALOG: Array<{
  unit: string;
  label: string;
  family: 'LENGTH' | 'WEIGHT' | 'VOLUME' | 'COUNT';
  defaultAllowFractional: boolean;
}> = [
  { unit: 'NOS', label: 'Piece / Nos', family: 'COUNT', defaultAllowFractional: false },
  { unit: 'PIECE', label: 'Piece', family: 'COUNT', defaultAllowFractional: false },
  { unit: 'BOX', label: 'Box', family: 'COUNT', defaultAllowFractional: true },
  { unit: 'SET', label: 'Set', family: 'COUNT', defaultAllowFractional: false },
  { unit: 'METER', label: 'Meter (m)', family: 'LENGTH', defaultAllowFractional: true },
  { unit: 'CENTIMETER', label: 'Centimeter (cm)', family: 'LENGTH', defaultAllowFractional: true },
  { unit: 'KG', label: 'Kilogram (kg)', family: 'WEIGHT', defaultAllowFractional: true },
  { unit: 'GRAM', label: 'Gram (g)', family: 'WEIGHT', defaultAllowFractional: true },
  { unit: 'LITRE', label: 'Litre (L)', family: 'VOLUME', defaultAllowFractional: true },
  { unit: 'MILLILITRE', label: 'Millilitre (mL)', family: 'VOLUME', defaultAllowFractional: true },
  { unit: 'ROLLS', label: 'Roll', family: 'COUNT', defaultAllowFractional: true },
  { unit: 'PACKS', label: 'Pack', family: 'COUNT', defaultAllowFractional: true }
];

const UNIT_ALIAS_MAP: Record<string, { canonical: string; family: 'LENGTH' | 'WEIGHT' | 'VOLUME' | 'COUNT'; familyScaleToAnchor?: number }> = {
  // Length (anchor = METER)
  M: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  MTR: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  MTRS: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  METER: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  METERS: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  METRE: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  METRES: { canonical: 'METER', family: 'LENGTH', familyScaleToAnchor: 1 },
  CM: { canonical: 'CENTIMETER', family: 'LENGTH', familyScaleToAnchor: 0.01 },
  CMS: { canonical: 'CENTIMETER', family: 'LENGTH', familyScaleToAnchor: 0.01 },
  CENTIMETER: { canonical: 'CENTIMETER', family: 'LENGTH', familyScaleToAnchor: 0.01 },
  CENTIMETERS: { canonical: 'CENTIMETER', family: 'LENGTH', familyScaleToAnchor: 0.01 },
  CENTIMETRE: { canonical: 'CENTIMETER', family: 'LENGTH', familyScaleToAnchor: 0.01 },
  CENTIMETRES: { canonical: 'CENTIMETER', family: 'LENGTH', familyScaleToAnchor: 0.01 },
  MM: { canonical: 'MILLIMETER', family: 'LENGTH', familyScaleToAnchor: 0.001 },
  MMS: { canonical: 'MILLIMETER', family: 'LENGTH', familyScaleToAnchor: 0.001 },
  MILLIMETER: { canonical: 'MILLIMETER', family: 'LENGTH', familyScaleToAnchor: 0.001 },
  MILLIMETERS: { canonical: 'MILLIMETER', family: 'LENGTH', familyScaleToAnchor: 0.001 },
  MILLIMETRE: { canonical: 'MILLIMETER', family: 'LENGTH', familyScaleToAnchor: 0.001 },
  MILLIMETRES: { canonical: 'MILLIMETER', family: 'LENGTH', familyScaleToAnchor: 0.001 },
  KM: { canonical: 'KILOMETER', family: 'LENGTH', familyScaleToAnchor: 1000 },
  KMS: { canonical: 'KILOMETER', family: 'LENGTH', familyScaleToAnchor: 1000 },
  KILOMETER: { canonical: 'KILOMETER', family: 'LENGTH', familyScaleToAnchor: 1000 },
  KILOMETERS: { canonical: 'KILOMETER', family: 'LENGTH', familyScaleToAnchor: 1000 },
  KILOMETRE: { canonical: 'KILOMETER', family: 'LENGTH', familyScaleToAnchor: 1000 },
  KILOMETRES: { canonical: 'KILOMETER', family: 'LENGTH', familyScaleToAnchor: 1000 },
  IN: { canonical: 'INCH', family: 'LENGTH', familyScaleToAnchor: 0.0254 },
  INCH: { canonical: 'INCH', family: 'LENGTH', familyScaleToAnchor: 0.0254 },
  INCHES: { canonical: 'INCH', family: 'LENGTH', familyScaleToAnchor: 0.0254 },
  FT: { canonical: 'FEET', family: 'LENGTH', familyScaleToAnchor: 0.3048 },
  FEET: { canonical: 'FEET', family: 'LENGTH', familyScaleToAnchor: 0.3048 },
  FOOT: { canonical: 'FEET', family: 'LENGTH', familyScaleToAnchor: 0.3048 },
  YD: { canonical: 'YARD', family: 'LENGTH', familyScaleToAnchor: 0.9144 },
  YDS: { canonical: 'YARD', family: 'LENGTH', familyScaleToAnchor: 0.9144 },
  YARD: { canonical: 'YARD', family: 'LENGTH', familyScaleToAnchor: 0.9144 },
  YARDS: { canonical: 'YARD', family: 'LENGTH', familyScaleToAnchor: 0.9144 },

  // Weight (anchor = KG)
  KG: { canonical: 'KG', family: 'WEIGHT', familyScaleToAnchor: 1 },
  KGS: { canonical: 'KG', family: 'WEIGHT', familyScaleToAnchor: 1 },
  KILOGRAM: { canonical: 'KG', family: 'WEIGHT', familyScaleToAnchor: 1 },
  KILOGRAMS: { canonical: 'KG', family: 'WEIGHT', familyScaleToAnchor: 1 },
  G: { canonical: 'GRAM', family: 'WEIGHT', familyScaleToAnchor: 0.001 },
  GM: { canonical: 'GRAM', family: 'WEIGHT', familyScaleToAnchor: 0.001 },
  GMS: { canonical: 'GRAM', family: 'WEIGHT', familyScaleToAnchor: 0.001 },
  GRAM: { canonical: 'GRAM', family: 'WEIGHT', familyScaleToAnchor: 0.001 },
  GRAMS: { canonical: 'GRAM', family: 'WEIGHT', familyScaleToAnchor: 0.001 },
  MG: { canonical: 'MILLIGRAM', family: 'WEIGHT', familyScaleToAnchor: 0.000001 },
  MGS: { canonical: 'MILLIGRAM', family: 'WEIGHT', familyScaleToAnchor: 0.000001 },
  MILLIGRAM: { canonical: 'MILLIGRAM', family: 'WEIGHT', familyScaleToAnchor: 0.000001 },
  MILLIGRAMS: { canonical: 'MILLIGRAM', family: 'WEIGHT', familyScaleToAnchor: 0.000001 },

  // Volume (anchor = LITRE)
  L: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  LTR: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  LTRS: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  LITER: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  LITERS: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  LITRE: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  LITRES: { canonical: 'LITRE', family: 'VOLUME', familyScaleToAnchor: 1 },
  ML: { canonical: 'MILLILITRE', family: 'VOLUME', familyScaleToAnchor: 0.001 },
  MLS: { canonical: 'MILLILITRE', family: 'VOLUME', familyScaleToAnchor: 0.001 },
  MILLILITER: { canonical: 'MILLILITRE', family: 'VOLUME', familyScaleToAnchor: 0.001 },
  MILLILITERS: { canonical: 'MILLILITRE', family: 'VOLUME', familyScaleToAnchor: 0.001 },
  MILLILITRE: { canonical: 'MILLILITRE', family: 'VOLUME', familyScaleToAnchor: 0.001 },
  MILLILITRES: { canonical: 'MILLILITRE', family: 'VOLUME', familyScaleToAnchor: 0.001 },

  // Discrete / Count units
  NOS: { canonical: 'PIECE', family: 'COUNT' },
  NO: { canonical: 'PIECE', family: 'COUNT' },
  NUM: { canonical: 'PIECE', family: 'COUNT' },
  NUMBER: { canonical: 'PIECE', family: 'COUNT' },
  NUMBERS: { canonical: 'PIECE', family: 'COUNT' },
  PC: { canonical: 'PIECE', family: 'COUNT' },
  PCE: { canonical: 'PIECE', family: 'COUNT' },
  PCS: { canonical: 'PIECE', family: 'COUNT' },
  PIECE: { canonical: 'PIECE', family: 'COUNT' },
  PIECES: { canonical: 'PIECE', family: 'COUNT' },
  UNIT: { canonical: 'PIECE', family: 'COUNT' },
  UNITS: { canonical: 'PIECE', family: 'COUNT' },
  EA: { canonical: 'PIECE', family: 'COUNT' },
  EACH: { canonical: 'PIECE', family: 'COUNT' },
  BOX: { canonical: 'BOX', family: 'COUNT' },
  BOXES: { canonical: 'BOX', family: 'COUNT' },
  SET: { canonical: 'SET', family: 'COUNT' },
  SETS: { canonical: 'SET', family: 'COUNT' },
  ROLL: { canonical: 'ROLL', family: 'COUNT' },
  RL: { canonical: 'ROLL', family: 'COUNT' },
  ROLLS: { canonical: 'ROLL', family: 'COUNT' },
  PACK: { canonical: 'PACK', family: 'COUNT' },
  PACKS: { canonical: 'PACK', family: 'COUNT' },
  PKT: { canonical: 'PACK', family: 'COUNT' },
  PKTS: { canonical: 'PACK', family: 'COUNT' },
  PACKET: { canonical: 'PACK', family: 'COUNT' },
  PACKETS: { canonical: 'PACK', family: 'COUNT' },
  COIL: { canonical: 'COIL', family: 'COUNT' },
  COILS: { canonical: 'COIL', family: 'COUNT' },
  STICK: { canonical: 'STICK', family: 'COUNT' },
  STICKS: { canonical: 'STICK', family: 'COUNT' },
  LENGTH: { canonical: 'LENGTH_UNIT', family: 'COUNT' },
  LENGTHS: { canonical: 'LENGTH_UNIT', family: 'COUNT' },
  KIT: { canonical: 'KIT', family: 'COUNT' },
  KITS: { canonical: 'KIT', family: 'COUNT' },
  PAIR: { canonical: 'PAIR', family: 'COUNT' },
  PAIRS: { canonical: 'PAIR', family: 'COUNT' },
  SHEET: { canonical: 'SHEET', family: 'COUNT' },
  SHEETS: { canonical: 'SHEET', family: 'COUNT' },
  BAG: { canonical: 'BAG', family: 'COUNT' },
  BAGS: { canonical: 'BAG', family: 'COUNT' },
  BUNDLE: { canonical: 'BUNDLE', family: 'COUNT' },
  BUNDLES: { canonical: 'BUNDLE', family: 'COUNT' },
  LS: { canonical: 'LS', family: 'COUNT' }
};

function sanitizeUnitToken(unit?: string): string {
  return String(unit || '')
    .trim()
    .toUpperCase()
    .replace(/[.,;:]+$/g, '')
    .replace(/\s+/g, ' ');
}

function singularFallback(token: string): string {
  if (token.length > 3 && token.endsWith('IES')) return token.slice(0, -3) + 'Y';
  if (token.length > 3 && token.endsWith('ES')) return token.slice(0, -2);
  if (token.length > 2 && token.endsWith('S') && !token.endsWith('SS')) return token.slice(0, -1);
  return token;
}

export function normalizeUnitKey(unit?: string): string {
  const clean = sanitizeUnitToken(unit);
  if (!clean) return 'PIECE';
  if (UNIT_ALIAS_MAP[clean]) return UNIT_ALIAS_MAP[clean].canonical;
  const singular = singularFallback(clean);
  if (UNIT_ALIAS_MAP[singular]) return UNIT_ALIAS_MAP[singular].canonical;
  return clean;
}

export function getUnitInfo(unit?: string): {
  raw: string;
  canonical: string;
  family: 'LENGTH' | 'WEIGHT' | 'VOLUME' | 'COUNT';
  familyScaleToAnchor?: number;
} {
  const clean = sanitizeUnitToken(unit) || 'NOS';
  const entry = UNIT_ALIAS_MAP[clean];
  if (entry) {
    return { raw: clean, ...entry };
  }
  const singular = singularFallback(clean);
  const singEntry = UNIT_ALIAS_MAP[singular];
  if (singEntry) {
    return { raw: clean, ...singEntry };
  }
  return { raw: clean, canonical: singular !== clean ? singular : clean, family: 'COUNT' };
}

export function clampQuantityPrecision(precision?: number): number {
  const p = Number(precision);
  if (!Number.isFinite(p)) return 3;
  return Math.max(0, Math.min(4, Math.round(p)));
}

export function roundQty(val: number, precision: number = 3): number {
  if (!Number.isFinite(val)) return 0;
  const p = clampQuantityPrecision(precision);
  const factor = Math.pow(10, p);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

export function roundStockInternal(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 10000) / 10000;
}

export function formatStockQty(val: number, precision: number = 3): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return '0';
  const rounded = roundQty(num, precision);
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(clampQuantityPrecision(precision)).replace(/\.?0+$/, '');
}

/**
 * Resolves conversion factor: 1 `fromUnit` = factor * `baseUnit`.
 * Returns `null` if units are incompatible and no custom conversion is defined.
 */
export function getUnitConversionFactor(
  fromUnit?: string,
  baseUnit?: string,
  customConversions?: ProductUnitConversion[]
): number | null {
  const fromClean = sanitizeUnitToken(fromUnit);
  const baseClean = sanitizeUnitToken(baseUnit);
  if (!fromClean || !baseClean) return 1;

  const fromInfo = getUnitInfo(fromClean);
  const baseInfo = getUnitInfo(baseClean);

  if (fromInfo.canonical === baseInfo.canonical) {
    return 1;
  }

  // Standard intra-family physical conversions (e.g. CENTIMETER <-> METER, GRAM <-> KG, MILLILITRE <-> LITRE)
  // are invariant physical constants and take precedence over custom rules.
  if (
    fromInfo.family === baseInfo.family &&
    fromInfo.familyScaleToAnchor &&
    baseInfo.familyScaleToAnchor
  ) {
    return Number((fromInfo.familyScaleToAnchor / baseInfo.familyScaleToAnchor).toFixed(8));
  }

  // Check product-specific conversions (exact canonical/raw match, then intra-family scaled match)
  if (Array.isArray(customConversions)) {
    const directMatch = customConversions.find(c => {
      const cu = getUnitInfo(c?.unit);
      return cu.canonical === fromInfo.canonical || cu.raw === fromInfo.raw;
    });
    const directFactor = Number(directMatch?.factorToBase ?? 0);
    if (Number.isFinite(directFactor) && directFactor > 0) {
      return Number(directFactor.toFixed(8));
    }
    if (fromInfo.familyScaleToAnchor) {
      for (const c of customConversions) {
        const factorToBase = Number(c?.factorToBase ?? 0);
        if (!Number.isFinite(factorToBase) || factorToBase <= 0) continue;
        const cu = getUnitInfo(c?.unit);
        if (cu.family === fromInfo.family && cu.familyScaleToAnchor) {
          return Number(((fromInfo.familyScaleToAnchor / cu.familyScaleToAnchor) * factorToBase).toFixed(8));
        }
      }
    }
  }

  return null;
}

export function formatUnitIncompatibilityMessage(
  productName: string,
  chosenUnit: string,
  baseUnit: string,
  context: 'package' | 'sale' = 'package'
): string {
  const safeName = productName || 'Product';
  const safeChosen = sanitizeUnitToken(chosenUnit) || 'UNKNOWN';
  const safeBase = sanitizeUnitToken(baseUnit) || 'NOS';
  if (context === 'package') {
    return `Component "${safeName}": unit "${safeChosen}" has no conversion rule to product base unit "${safeBase}". Define a conversion factor (e.g., 1 ${safeChosen} = <factor> ${safeBase} or 1 ${safeBase} = <qty> ${safeChosen}) for "${safeName}", or align the product's Base Unit / component unit.`;
  }
  return `Product "${safeName}": unit "${safeChosen}" has no conversion rule to base unit "${safeBase}". Configure a conversion factor (1 ${safeChosen} = <factor> ${safeBase}) in Product Catalog, or select "${safeBase}".`;
}

export function getProductBaseUnit(product?: ProductUnitLike | null): string {
  if (!product) return 'NOS';
  const raw = sanitizeUnitToken(product.baseUnit || product.unit || 'NOS');
  return raw || 'NOS';
}

export function convertToBaseQuantity(
  quantity: number,
  fromUnit: string | undefined,
  product?: ProductUnitLike | null
): { baseQty: number; conversionFactor: number; baseUnit: string; isCompatible: boolean } {
  const qty = Number(quantity) || 0;
  const baseUnit = getProductBaseUnit(product);
  const effectiveUnit = sanitizeUnitToken(fromUnit || baseUnit) || baseUnit;
  const factor = getUnitConversionFactor(effectiveUnit, baseUnit, product?.unitConversions);
  if (factor === null || !Number.isFinite(factor) || factor <= 0) {
    return {
      baseQty: roundStockInternal(qty),
      conversionFactor: 1,
      baseUnit,
      isCompatible: false
    };
  }
  return {
    baseQty: roundStockInternal(qty * factor),
    conversionFactor: Number(factor.toFixed(8)),
    baseUnit,
    isCompatible: true
  };
}

export function computePriceForUnit(
  baseUnitPrice: number,
  baseUnit: string,
  targetUnit: string,
  customConversions?: ProductUnitConversion[]
): number {
  const price = Number(baseUnitPrice) || 0;
  const factor = getUnitConversionFactor(targetUnit, baseUnit, customConversions);
  if (factor === null || factor <= 0) return price;
  return Math.round((price * factor + Number.EPSILON) * 100) / 100;
}

export function getAvailableUnitsForProduct(product?: ProductUnitLike | null): AvailableUnitOption[] {
  const baseUnit = getProductBaseUnit(product);
  const baseInfo = getUnitInfo(baseUnit);
  const options: AvailableUnitOption[] = [
    {
      unit: baseUnit,
      label: `${baseUnit} (Base)`,
      factorToBase: 1,
      isBase: true
    }
  ];
  const seenCanonical = new Set<string>([baseInfo.canonical]);

  const addCandidate = (unitStr: string, explicitFactor?: number) => {
    const clean = sanitizeUnitToken(unitStr);
    if (!clean) return;
    const info = getUnitInfo(clean);
    if (seenCanonical.has(info.canonical)) return;
    const factor =
      explicitFactor && explicitFactor > 0
        ? explicitFactor
        : getUnitConversionFactor(clean, baseUnit, product?.unitConversions);
    if (factor === null || !Number.isFinite(factor) || factor <= 0) return;
    seenCanonical.add(info.canonical);
    const factorLabel =
      factor >= 1
        ? `1 ${clean} = ${formatStockQty(factor, 4)} ${baseUnit}`
        : `1 ${baseUnit} = ${formatStockQty(1 / factor, 4)} ${clean}`;
    options.push({
      unit: clean,
      label: `${clean} (${factorLabel})`,
      factorToBase: Number(factor.toFixed(8)),
      isBase: false
    });
  };

  // Custom conversions configured on product
  if (Array.isArray(product?.unitConversions)) {
    for (const conv of product!.unitConversions) {
      addCandidate(conv.unit, Number(conv.factorToBase));
    }
  }

  // Explicit allowed selling units
  if (Array.isArray(product?.allowedSellingUnits)) {
    for (const u of product!.allowedSellingUnits) {
      addCandidate(u);
    }
  }

  // Automatic metric companions when product base unit OR custom conversions use Length, Weight, or Volume
  const activeFamilies = new Set<string>([baseInfo.family]);
  if (Array.isArray(product?.unitConversions)) {
    for (const conv of product!.unitConversions) {
      if (Number(conv.factorToBase) > 0) {
        activeFamilies.add(getUnitInfo(conv.unit).family);
      }
    }
  }
  if (activeFamilies.has('LENGTH')) {
    addCandidate('METER');
    addCandidate('CENTIMETER');
    addCandidate('MILLIMETER');
    addCandidate('FEET');
  }
  if (activeFamilies.has('WEIGHT')) {
    addCandidate('KG');
    addCandidate('GRAM');
  }
  if (activeFamilies.has('VOLUME')) {
    addCandidate('LITRE');
    addCandidate('MILLILITRE');
  }

  return options;
}
