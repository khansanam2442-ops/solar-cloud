import assert from 'node:assert/strict';
import {
  computePriceForUnit,
  convertToBaseQuantity,
  formatUnitIncompatibilityMessage,
  getAvailableUnitsForProduct,
  getProductBaseUnit,
  getUnitConversionFactor,
  getUnitInfo,
  normalizeUnitKey
} from '../src/utils/units';
import {
  convertToBaseQuantityServer,
  getUnitConversionFactor as getServerUnitConversionFactor,
  getUnitInfo as getServerUnitInfo,
  parseAllowedUnitsJson,
  parseUnitConversionsJson
} from '../server/utils/units';
import { dbManager } from '../server/mysqlDatabase';

function approxEqual(actual: number, expected: number, eps: number = 1e-6, label: string = 'value'): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected} (+/- ${eps}), received ${actual}`
  );
}

async function runUnitConversionTests() {
  console.log('1) Testing frontend & backend unit aliases, punctuation, and intra-family scaling...');
  assert.equal(normalizeUnitKey('METERS'), 'METER');
  assert.equal(normalizeUnitKey('mtr.'), 'METER');
  assert.equal(normalizeUnitKey('cm,'), 'CENTIMETER');
  assert.equal(normalizeUnitKey('Millimetres'), 'MILLIMETER');
  assert.equal(normalizeUnitKey('NOS'), 'PIECE');
  assert.equal(normalizeUnitKey('pcs.'), 'PIECE');

  approxEqual(getUnitConversionFactor('CENTIMETER', 'METER')!, 0.01, 1e-8, '1 CM in METER');
  approxEqual(getUnitConversionFactor('MILLIMETER', 'CENTIMETER')!, 0.1, 1e-8, '1 MM in CM');
  approxEqual(getUnitConversionFactor('METER', 'CENTIMETER')!, 100, 1e-8, '1 METER in CM');
  approxEqual(getServerUnitConversionFactor('CENTIMETER', 'METERS')!, 0.01, 1e-8, 'Server 1 CM in METERS');

  const meterProd = {
    name: 'PVC Cable Duct',
    unit: 'METER',
    baseUnit: 'METER',
    unitPrice: 120
  };
  const cmToMeter = convertToBaseQuantity(250, 'CENTIMETER', meterProd);
  assert.equal(cmToMeter.isCompatible, true);
  assert.equal(cmToMeter.baseUnit, 'METER');
  approxEqual(cmToMeter.conversionFactor, 0.01, 1e-8, 'CM -> METER factor');
  approxEqual(cmToMeter.baseQty, 2.5, 1e-6, '250 CM -> 2.5 METER');
  approxEqual(computePriceForUnit(120, 'METER', 'CENTIMETER'), 1.2, 1e-6, 'Price per CM');

  console.log('2) Testing strict rejection when no rule exists between NOS and CENTIMETER...');
  const nosProdWithoutRule = {
    name: 'PVC Cable Duct',
    unit: 'NOS',
    baseUnit: 'NOS',
    unitPrice: 100,
    unitConversions: []
  };
  assert.equal(getUnitConversionFactor('CENTIMETER', 'NOS', []), null);
  assert.equal(getUnitConversionFactor('METERS', 'NOS', []), null);
  const badConv = convertToBaseQuantity(100, 'CENTIMETER', nosProdWithoutRule);
  assert.equal(badConv.isCompatible, false);
  assert.equal(badConv.baseUnit, 'NOS');
  const badMsg = formatUnitIncompatibilityMessage('PVC Cable Duct', 'CENTIMETER', 'NOS', 'package');
  assert.match(badMsg, /PVC Cable Duct/);
  assert.match(badMsg, /CENTIMETER/);
  assert.match(badMsg, /NOS/);

  console.log('3) Testing explicit reciprocal conversion & intra-family propagation (1 NOS = 200 CM)...');
  const nosProdWithRule = {
    name: 'PVC Cable Duct',
    unit: 'NOS',
    baseUnit: 'NOS',
    unitPrice: 100,
    unitConversions: [{ unit: 'CENTIMETER', factorToBase: 0.005 }]
  };
  const conv400Cm = convertToBaseQuantity(400, 'CENTIMETER', nosProdWithRule);
  assert.equal(conv400Cm.isCompatible, true);
  approxEqual(conv400Cm.conversionFactor, 0.005, 1e-8, '1 CM = 0.005 NOS');
  approxEqual(conv400Cm.baseQty, 2, 1e-6, '400 CM = 2 NOS');

  // Adding a rule in METER (1 METER = 0.5 NOS) must automatically allow CENTIMETER (0.005 NOS) & MILLIMETER (0.0005 NOS)
  const nosProdWithMeterRule = {
    name: 'PVC Cable Duct',
    unit: 'NOS',
    baseUnit: 'NOS',
    unitPrice: 100,
    unitConversions: [{ unit: 'METER', factorToBase: 0.5 }]
  };
  const convFromMeterRule = convertToBaseQuantity(300, 'CENTIMETER', nosProdWithMeterRule);
  assert.equal(convFromMeterRule.isCompatible, true);
  approxEqual(convFromMeterRule.conversionFactor, 0.005, 1e-8, '300 CM via 1M=0.5NOS');
  approxEqual(convFromMeterRule.baseQty, 1.5, 1e-6, '300 CM = 1.5 NOS');

  const availableUnits = getAvailableUnitsForProduct(nosProdWithMeterRule).map(u => u.unit);
  assert.ok(availableUnits.includes('NOS'));
  assert.ok(availableUnits.includes('METER'));
  assert.ok(availableUnits.includes('CENTIMETER'));
  assert.ok(availableUnits.includes('MILLIMETER'));
  assert.ok(availableUnits.includes('FEET'));

  console.log('4) Testing flexible JSON parsing in server unit helpers...');
  const arrParsed = parseUnitConversionsJson(
    JSON.stringify([{ unit: 'cm.', factor_to_base: '0.005' }, { unit: 'MTRS', factorToBase: 0.5 }])
  );
  assert.equal(arrParsed.length, 2);
  assert.equal(getServerUnitInfo(arrParsed[0].unit).canonical, 'CENTIMETER');
  approxEqual(arrParsed[0].factorToBase, 0.005, 1e-8, 'snake_case factor_to_base');

  const mapParsed = parseUnitConversionsJson({ 'CENTIMETER': 0.005, 'METERS': 0.5 });
  assert.equal(mapParsed.length, 2);
  approxEqual(getServerUnitConversionFactor('CENTIMETER', 'NOS', mapParsed)!, 0.005, 1e-8, 'object-map conversion');
  assert.deepEqual(parseAllowedUnitsJson('["nos.", "METERS", "cm"]'), ['NOS', 'METERS', 'CM']);
  assert.equal(getProductBaseUnit({ unit: 'METER', baseUnit: '' }), 'METER');
  const serverConv = convertToBaseQuantityServer(150, 'CENTIMETER', {
    unit: 'NOS',
    base_unit: 'NOS',
    unit_conversions_json: JSON.stringify([{ unit: 'CENTIMETER', factorToBase: 0.005 }])
  });
  assert.equal(serverConv.isCompatible, true);
  approxEqual(serverConv.baseQty, 0.75, 1e-6, 'server convertToBaseQuantityServer');

  console.log('5) Testing transactional dbManager Product, Package & PO persistence...');
  await runDbManagerWorkflowTests();
  console.log('All unit conversion and MySQL workflow regression tests passed!');
}

async function runDbManagerWorkflowTests() {
  const productsTable = new Map<string, any>();
  const packagesTable = new Map<string, any>();
  const packageItemsTable = new Map<string, any[]>();
  const poTable = new Map<string, any>();
  const stockMovements: any[] = [];

  productsTable.set('prod-duct', {
    id: 'prod-duct',
    name: 'PVC Cable Duct',
    sku: 'ACC-DUCT-01',
    category: 'Accessories',
    brand: 'Rejoy',
    model: '25x25',
    specifications: '2m stick',
    unit: 'NOS',
    base_unit: 'NOS',
    allowed_selling_units_json: '["NOS"]',
    unit_conversions_json: '[]',
    quantity_precision: 3,
    allow_fractional_sale: 1,
    hsn_code: '3925',
    gst_rate: 18,
    unit_price: 100,
    selling_price: 120,
    current_stock: 10,
    reorder_level: 2,
    location: 'Main Warehouse',
    warehouse_id: 'wh-1',
    warehouse_name: 'Main Warehouse',
    warehouse_stocks_json: JSON.stringify({ 'wh-1': 10 }),
    preferred_vendor_id: '',
    preferred_vendor_name: '',
    status: 'ACTIVE',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  });

  const executeQuery = async (sql: string, params: any[] = []): Promise<any[]> => {
    const clean = sql.trim().replace(/\s+/g, ' ');
    if (clean.startsWith('SELECT * FROM `solar_products` WHERE `id` = ?')) {
      const row = productsTable.get(String(params[0]));
      return [row ? [row] : [], []];
    }
    if (clean.startsWith('SELECT * FROM `solar_products` WHERE `id` IN (')) {
      const rows = params.map(id => productsTable.get(String(id))).filter(Boolean);
      return [rows, []];
    }
    if (clean.startsWith('SELECT * FROM `solar_products`')) {
      return [Array.from(productsTable.values()), []];
    }
    if (clean.startsWith('SELECT `id`, `sku`, `name` FROM `solar_products` WHERE `id` <> ?')) {
      const skipId = String(params[0]);
      const rows = Array.from(productsTable.values()).filter(r => r.id !== skipId);
      return [rows, []];
    }
    if (clean.startsWith('INSERT INTO `solar_products`')) {
      const [
        id, name, sku, category, brand, model, specifications,
        unit, base_unit, allowed_selling_units_json, unit_conversions_json,
        quantity_precision, allow_fractional_sale, hsn_code, gst_rate,
        unit_price, selling_price, current_stock, reorder_level,
        location, warehouse_id, warehouse_name, warehouse_stocks_json,
        preferred_vendor_id, preferred_vendor_name, status
      ] = params;
      const existing = productsTable.get(String(id));
      productsTable.set(String(id), {
        id, name, sku, category, brand, model, specifications,
        unit, base_unit, allowed_selling_units_json, unit_conversions_json,
        quantity_precision, allow_fractional_sale, hsn_code, gst_rate,
        unit_price, selling_price, current_stock, reorder_level,
        location, warehouse_id, warehouse_name, warehouse_stocks_json,
        preferred_vendor_id, preferred_vendor_name, status,
        created_at: existing?.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
      return [{ affectedRows: 1 }, []];
    }
    if (clean.startsWith('INSERT INTO `solar_stock_movements`')) {
      stockMovements.push(params);
      return [{ affectedRows: 1 }, []];
    }
    if (clean.startsWith('SELECT * FROM `solar_product_packages` WHERE `id` = ?')) {
      const row = packagesTable.get(String(params[0]));
      return [row ? [row] : [], []];
    }
    if (clean.startsWith('SELECT `id` FROM `solar_product_packages` WHERE UPPER(`sku`) = UPPER(?) AND `id` <> ?')) {
      const [sku, skipId] = params;
      const hit = Array.from(packagesTable.values()).find(
        p => String(p.sku).toUpperCase() === String(sku).toUpperCase() && p.id !== String(skipId)
      );
      return [hit ? [{ id: hit.id }] : [], []];
    }
    if (clean.startsWith('SELECT * FROM `solar_product_packages`')) {
      return [Array.from(packagesTable.values()), []];
    }
    if (clean.startsWith('SELECT * FROM `solar_product_package_items`')) {
      const all: any[] = [];
      for (const rows of packageItemsTable.values()) all.push(...rows);
      return [all, []];
    }
    if (clean.startsWith('INSERT INTO `solar_product_packages`')) {
      const [
        id, sku, name, description, category, package_unit,
        selling_price, gst_rate, hsn_code, computed_cost, is_active, notes, created_by, updated_by
      ] = params;
      const existing = packagesTable.get(String(id));
      packagesTable.set(String(id), {
        id, sku, name, description, category, package_unit,
        selling_price, gst_rate, hsn_code, computed_cost, is_active, notes, created_by, updated_by,
        created_at: existing?.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
      return [{ affectedRows: 1 }, []];
    }
    if (clean.startsWith('DELETE FROM `solar_product_package_items` WHERE `package_id` = ?')) {
      packageItemsTable.set(String(params[0]), []);
      return [{ affectedRows: 1 }, []];
    }
    if (clean.startsWith('INSERT INTO `solar_product_package_items`')) {
      const [
        id, package_id, product_id, product_name, sku, line_order,
        quantity, unit, base_quantity, base_unit, conversion_factor, unit_cost, line_cost
      ] = params;
      const arr = packageItemsTable.get(String(package_id)) || [];
      arr.push({
        id, package_id, product_id, product_name, sku, line_order,
        quantity, unit, base_quantity, base_unit, conversion_factor, unit_cost, line_cost
      });
      packageItemsTable.set(String(package_id), arr);
      return [{ affectedRows: 1 }, []];
    }
    if (clean.startsWith('SELECT * FROM `solar_purchase_orders` WHERE `id` = ?')) {
      const row = poTable.get(String(params[0]));
      return [row ? [row] : [], []];
    }
    if (clean.startsWith('INSERT INTO `solar_purchase_orders`')) {
      poTable.set(String(params[0]), { id: params[0], po_number: params[1], items_json: params[14] });
      return [{ affectedRows: 1 }, []];
    }
    return [[], []];
  };

  const fakePool = {
    query: executeQuery,
    getConnection: async () => ({
      query: executeQuery,
      beginTransaction: async () => undefined,
      commit: async () => undefined,
      rollback: async () => undefined,
      release: () => undefined
    })
  };

  const mgr = dbManager as any;
  const prevPool = mgr.pool;
  const prevConnected = mgr.isConnected;
  mgr.pool = fakePool;
  mgr.isConnected = true;

  try {
    // A. Reject package save when PVC Cable Duct (NOS) lacks CENTIMETER conversion
    await assert.rejects(
      () => dbManager.saveProductPackage({
        id: 'pkg-1',
        sku: 'PKG-TEST-01',
        name: '3kW Solar Kit',
        packageUnit: 'SET',
        sellingPrice: 1500,
        items: [{ productId: 'prod-duct', quantity: 400, unit: 'CENTIMETER' }]
      }),
      (err: any) => err?.statusCode === 400 && err?.code === 'UNIT_INCOMPATIBLE'
    );

    // B. Configure explicit rule 1 NOS = 200 CENTIMETER (factorToBase = 0.005)
    await dbManager.saveProduct({
      id: 'prod-duct',
      unitConversions: [{ unit: 'CENTIMETER', factorToBase: 0.005 }]
    });
    // Non-destructive partial update must NOT wipe unitConversions
    await dbManager.saveProduct({
      id: 'prod-duct',
      reorderLevel: 5
    });
    const afterPartial = productsTable.get('prod-duct');
    assert.equal(parseUnitConversionsJson(afterPartial.unit_conversions_json).length, 1);

    // C. Save Product Package using 400 CENTIMETER -> 2 NOS consumed, ₹200 cost, 5 maxBuildableQty (10/2)
    const savedPkg = await dbManager.saveProductPackage({
      id: 'pkg-1',
      sku: 'PKG-TEST-01',
      name: '3kW Solar Kit',
      packageUnit: 'SET',
      sellingPrice: 1500,
      items: [{ productId: 'prod-duct', quantity: 400, unit: 'CENTIMETER' }]
    });
    assert.equal(savedPkg.items[0].baseUnit, 'NOS');
    approxEqual(savedPkg.items[0].baseQuantity, 2, 1e-6, 'package component baseQuantity');
    approxEqual(savedPkg.items[0].conversionFactor, 0.005, 1e-8, 'package component conversionFactor');
    approxEqual(savedPkg.computedCost, 200, 1e-2, 'package computedCost');
    approxEqual(savedPkg.maxBuildableQty, 5, 1e-4, 'package maxBuildableQty');

    // D. Reject silent baseUnit change when stock > 0
    await assert.rejects(
      () => dbManager.saveProduct({ id: 'prod-duct', unit: 'METER', baseUnit: 'METER' }),
      (err: any) => err?.statusCode === 400 && err?.code === 'BASE_UNIT_MIGRATION_REQUIRED'
    );

    // E. Explicit CONVERT migration (10 NOS -> 20 METER, ₹100/NOS -> ₹50/METER, factor 1 NOS = 2 METER)
    const migrated = await dbManager.saveProduct({
      id: 'prod-duct',
      unit: 'METER',
      baseUnit: 'METER',
      baseUnitMigration: { mode: 'CONVERT', factorFromOldToNew: 2 }
    });
    assert.equal(migrated.baseUnit, 'METER');
    approxEqual(migrated.currentStock, 20, 1e-4, 'converted stock in METER');
    approxEqual(migrated.unitPrice, 50, 1e-2, 'converted cost per METER');
    approxEqual(migrated.sellingPrice, 60, 1e-2, 'converted selling price per METER');
    assert.equal(stockMovements.length, 1);

    // F. Editing package again with 250 CENTIMETER now resolves against base unit METER cleanly (2.5 METER, ₹125)
    const updatedPkg = await dbManager.saveProductPackage({
      id: 'pkg-1',
      sku: 'PKG-TEST-01',
      name: '3kW Solar Kit',
      packageUnit: 'SET',
      sellingPrice: 1500,
      items: [{ productId: 'prod-duct', quantity: 250, unit: 'CENTIMETER' }]
    });
    assert.equal(updatedPkg.items[0].baseUnit, 'METER');
    approxEqual(updatedPkg.items[0].baseQuantity, 2.5, 1e-6, 'post-migration CM -> METER baseQty');
    approxEqual(updatedPkg.computedCost, 125, 1e-2, 'post-migration package cost');

    // G. RELABEL mode preserves stock count (20) while relabeling unit
    const relabeled = await dbManager.saveProduct({
      id: 'prod-duct',
      unit: 'FEET',
      baseUnit: 'FEET',
      baseUnitMigration: { mode: 'RELABEL', confirmRelabel: true }
    });
    assert.equal(relabeled.baseUnit, 'FEET');
    approxEqual(relabeled.currentStock, 20, 1e-4, 'relabeled stock count preserved');

    // H. Purchase Order server-side validation: reject incompatible unit (PACK on FEET), accept METER (1 METER = 3.2808399 FT)
    await assert.rejects(
      () => dbManager.savePurchaseOrder({
        id: 'po-bad',
        purchaseNumber: 'PO-TEST-BAD',
        vendorId: 'v-1',
        vendorName: 'Vendor 1',
        status: 'DRAFT',
        items: [{ productId: 'prod-duct', orderedQuantity: 5, unit: 'PACK' }]
      }),
      (err: any) => err?.statusCode === 400 && err?.code === 'UNIT_INCOMPATIBLE'
    );

    const savedPo = await dbManager.savePurchaseOrder({
      id: 'po-ok',
      purchaseNumber: 'PO-TEST-OK',
      vendorId: 'v-1',
      vendorName: 'Vendor 1',
      status: 'DRAFT',
      items: [{ productId: 'prod-duct', orderedQuantity: 10, unit: 'METER' }]
    });
    assert.equal(savedPo.items[0].baseUnit, 'FEET');
    approxEqual(savedPo.items[0].conversionFactor, 1 / 0.3048, 1e-5, 'PO METER -> FEET factor');
    approxEqual(savedPo.items[0].baseQuantity, round4(10 / 0.3048), 1e-4, 'PO normalized baseQuantity');
  } finally {
    mgr.pool = prevPool;
    mgr.isConnected = prevConnected;
  }
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

runUnitConversionTests().catch(err => {
  console.error('Unit conversion verification failed:', err);
  process.exit(1);
});
