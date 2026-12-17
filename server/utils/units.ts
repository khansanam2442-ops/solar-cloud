export interface ProductUnitConversion {
  unit: string;
  factorToBase: number;
}

export interface ProductUnitLike {
  unit?: string;
  baseUnit?: string;
  base_unit?: string;
  allowedSellingUnits?: string[];
  unitConversions?: ProductUnitConversion[];
  quantityPrecision?: number;
  allowFractionalSale?: boolean;
}

const UNIT_ALIAS_MAP: Record<string, { canonical: string; family: 'LENGTH' | 'WEIGHT' | 'VOLUME' | 'COUNT'; familyScaleToAnchor?: number }> = {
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

function sanitizeUnitTokenServer(unit?: string): string {
  return String(unit || '')
    .trim()
    .toUpperCase()
    .replace(/[.,;:]+$/g, '')
    .replace(/\s+/g, ' ');
}

function singularFallbackServer(token: string): string {
  if (token.length > 3 && token.endsWith('IES')) return token.slice(0, -3) + 'Y';
  if (token.length > 3 && token.endsWith('ES')) return token.slice(0, -2);
  if (token.length > 2 && token.endsWith('S') && !token.endsWith('SS')) return token.slice(0, -1);
  return token;
}

export function getUnitInfo(unit?: string): {
  raw: string;
  canonical: string;
  family: 'LENGTH' | 'WEIGHT' | 'VOLUME' | 'COUNT';
  familyScaleToAnchor?: number;
} {
  const clean = sanitizeUnitTokenServer(unit) || 'NOS';
  const entry = UNIT_ALIAS_MAP[clean];
  if (entry) return { raw: clean, ...entry };
  const singular = singularFallbackServer(clean);
  const singEntry = UNIT_ALIAS_MAP[singular];
  if (singEntry) return { raw: clean, ...singEntry };
  return { raw: clean, canonical: singular !== clean ? singular : clean, family: 'COUNT' };
}

export function roundQty4(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 10000) / 10000;
}

export function parseUnitConversionsJson(raw: any): ProductUnitConversion[] {
  if (!raw) return [];
  let parsed = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (Array.isArray(parsed)) {
    return parsed
      .map((item: any) => ({
        unit: sanitizeUnitTokenServer(item?.unit),
        factorToBase: Number(
          item?.factorToBase ?? item?.factor_to_base ?? item?.factor ?? item?.conversionFactor ?? item?.conversion_factor ?? 0
        )
      }))
      .filter((item: ProductUnitConversion) => item.unit !== '' && Number.isFinite(item.factorToBase) && item.factorToBase > 0);
  }
  if (parsed && typeof parsed === 'object') {
    const out: ProductUnitConversion[] = [];
    for (const [k, v] of Object.entries(parsed)) {
      const unit = sanitizeUnitTokenServer(k);
      const factor = Number(v);
      if (unit && Number.isFinite(factor) && factor > 0) {
        out.push({ unit, factorToBase: factor });
      }
    }
    return out;
  }
  return [];
}

export function parseAllowedUnitsJson(raw: any): string[] {
  if (!raw) return [];
  let arr = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      arr = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return Array.from(
    new Set(arr.map((u: any) => sanitizeUnitTokenServer(u)).filter(Boolean))
  );
}

export function getUnitConversionFactor(
  fromUnit?: string,
  baseUnit?: string,
  customConversions?: ProductUnitConversion[]
): number | null {
  const fromClean = sanitizeUnitTokenServer(fromUnit);
  const baseClean = sanitizeUnitTokenServer(baseUnit);
  if (!fromClean || !baseClean) return 1;

  const fromInfo = getUnitInfo(fromClean);
  const baseInfo = getUnitInfo(baseClean);

  if (fromInfo.canonical === baseInfo.canonical) return 1;

  if (
    fromInfo.family === baseInfo.family &&
    fromInfo.familyScaleToAnchor &&
    baseInfo.familyScaleToAnchor
  ) {
    return Number((fromInfo.familyScaleToAnchor / baseInfo.familyScaleToAnchor).toFixed(8));
  }

  if (Array.isArray(customConversions)) {
    const match = customConversions.find(c => {
      const cu = getUnitInfo(c?.unit);
      return cu.canonical === fromInfo.canonical || cu.raw === fromInfo.raw;
    });
    const directFactor = Number(match?.factorToBase ?? 0);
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

export function formatUnitIncompatibilityMessageServer(
  productName: string,
  chosenUnit: string,
  baseUnit: string,
  context: 'package' | 'sale' = 'package'
): string {
  const safeName = productName || 'Product';
  const safeChosen = sanitizeUnitTokenServer(chosenUnit) || 'UNKNOWN';
  const safeBase = sanitizeUnitTokenServer(baseUnit) || 'NOS';
  if (context === 'package') {
    return `Component "${safeName}": unit "${safeChosen}" has no conversion rule to product base unit "${safeBase}". Define a conversion factor (e.g., 1 ${safeChosen} = <factor> ${safeBase} or 1 ${safeBase} = <qty> ${safeChosen}) for "${safeName}", or align the product's Base Unit / component unit.`;
  }
  return `Product "${safeName}": unit "${safeChosen}" has no conversion rule to base unit "${safeBase}". Configure a conversion factor (1 ${safeChosen} = <factor> ${safeBase}) in Product Catalog, or select "${safeBase}".`;
}

export function convertToBaseQuantityServer(
  quantity: number,
  fromUnit: string | undefined,
  productRow: any
): { baseQty: number; conversionFactor: number; baseUnit: string; isCompatible: boolean } {
  const qty = Number(quantity) || 0;
  const baseUnit = sanitizeUnitTokenServer(productRow?.base_unit || productRow?.baseUnit || productRow?.unit || 'NOS') || 'NOS';
  const effectiveUnit = sanitizeUnitTokenServer(fromUnit || baseUnit) || baseUnit;
  const conversions = parseUnitConversionsJson(
    productRow?.unit_conversions_json ?? productRow?.unitConversions
  );
  const factor = getUnitConversionFactor(effectiveUnit, baseUnit, conversions);
  if (factor === null || !Number.isFinite(factor) || factor <= 0) {
    return {
      baseQty: roundQty4(qty),
      conversionFactor: 1,
      baseUnit,
      isCompatible: false
    };
  }
  return {
    baseQty: roundQty4(qty * factor),
    conversionFactor: Number(factor.toFixed(8)),
    baseUnit,
    isCompatible: true
  };
}
