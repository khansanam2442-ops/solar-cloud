import assert from 'node:assert/strict';
import { buildBomTaxInvoiceDataFromSalesInvoice } from '../src/components/sales_purchase/BomTaxInvoiceTemplate';
import { generateBomTaxInvoicePdf } from '../src/utils/bomTaxInvoicePdf';
import type {
  BillOfMaterials,
  Customer,
  ProductItem,
  SalesInvoice,
  SolarProject,
  SystemSettings,
  Warehouse
} from '../src/types/solar';
import type { BankAccount } from '../src/types/accounting';

const settings: Partial<SystemSettings> = {
  companyName: 'REJOY SOLAR POWER PVT. LTD',
  companyGst: '22AAOCR0748K1Z5',
  companyAddress: 'PLOT NO- 14, STREET NO- 14B, PRAGATI NAGAR, RISALI BHILAI',
  companyEmail: 'rejoysolarpower@gmail.com'
};

const warehouses: Warehouse[] = [
  {
    id: 'wh-bhilai',
    name: 'Bhilai Main Warehouse',
    address: 'PLOT NO- 14, STREET NO- 14B, PRAGATI NAGAR, RISALI BHILAI',
    city: 'Bhilai',
    state: 'Chhattisgarh',
    pincode: '490006',
    isDefault: true
  } as Warehouse
];

const customers: Customer[] = [
  {
    id: 'cust-cg',
    name: 'Mahendra Verma',
    companyName: 'Verma Agro Mills',
    gstNumber: '22AABCV1234D1Z5',
    siteAddress: 'Sector 6, Bhilai',
    city: 'Bhilai',
    state: 'Chhattisgarh'
  } as Customer,
  {
    id: 'cust-mh',
    name: 'Suresh Deshmukh',
    companyName: 'Deshmukh Solar Tech',
    gstNumber: '27AABCD5678E1Z2',
    siteAddress: 'MIDC Hingna, Nagpur',
    city: 'Nagpur',
    state: 'Maharashtra'
  } as Customer
];

const projects: SolarProject[] = [
  {
    id: 'proj-1',
    title: '5kW On-Grid Rooftop',
    projectCode: 'PRJ-2026-001',
    siteAddress: 'Sector 6, Bhilai',
    city: 'Bhilai'
  } as SolarProject
];

const products: ProductItem[] = [
  {
    id: 'prod-panel',
    sku: 'PAN-585',
    name: 'Waaree 585Wp TOPCon Module',
    category: 'Solar Panels',
    hsnCode: '85414300',
    unit: 'NOS'
  } as ProductItem,
  {
    id: 'prod-inv',
    sku: 'INV-5KW',
    name: 'Polycab 5kW On-Grid Inverter',
    category: 'Inverters',
    hsnCode: '85044090',
    unit: 'NOS'
  } as ProductItem
];

const boms: BillOfMaterials[] = [
  {
    id: 'bom-1',
    bomNumber: 'BOM-2026-101',
    projectId: 'proj-1',
    projectCode: 'PRJ-2026-001',
    warehouseId: 'wh-bhilai',
    ewayBillNumber: '191234567890'
  } as BillOfMaterials
];

const bankAccounts: BankAccount[] = [
  {
    id: 'bank-1',
    accountName: 'HDFC SOLAR CURRENT',
    bankName: 'HDFC BANK LTD',
    accountNumber: '50200012345678',
    branch: 'Supela Bhilai',
    ifscCode: 'HDFC0001234',
    accountType: 'BANK',
    isPrimary: true
  } as BankAccount
];

// 1. Intra-state invoice with Installation Charges placed first in input to verify Installation Charges moves last
const intraInvoice: SalesInvoice = {
  id: 'inv-intra-1',
  invoiceNumber: 'INV/26-27/0042',
  invoiceType: 'TAX_INVOICE',
  invoiceDate: '2026-09-23',
  dueDate: '2026-10-08',
  customerId: 'cust-cg',
  customerName: 'Verma Agro Mills',
  projectId: 'proj-1',
  bomId: 'bom-1',
  warehouseId: 'wh-bhilai',
  bankAccountId: 'bank-1',
  supplyType: 'INTRA_STATE',
  paymentTerms: 'NEFT / 15 Days',
  items: [
    {
      id: 'line-install',
      sku: 'SVC-INSTALL',
      description: 'Installation Charges & Commissioning',
      quantity: 1,
      unit: 'NOS',
      unitPrice: 15000,
      taxRatePercent: 18,
      taxAmount: 2700,
      hsnCode: '995461'
    } as any,
    {
      id: 'line-panel',
      productId: 'prod-panel',
      sku: 'PAN-585',
      description: 'Waaree 585Wp TOPCon Module',
      quantity: 9,
      unit: 'NOS',
      unitPrice: 12000.5,
      taxRatePercent: 5,
      taxAmount: 5400.23,
      hsnCode: '85414300'
    } as any
  ],
  subtotal: 123004.5,
  cgstAmount: 4050.12,
  sgstAmount: 4050.11,
  igstAmount: 0,
  taxAmount: 8100.23,
  totalAmount: 131104.73,
  notes: 'Net metering under CSPDCL Bhilai'
} as SalesInvoice;

const intraData = buildBomTaxInvoiceDataFromSalesInvoice({
  invoice: intraInvoice,
  settings,
  customers,
  projects,
  products,
  warehouses,
  boms,
  bankAccounts
});

assert.equal(intraData.documentTitle, 'Tax Invoice');
assert.equal(intraData.companyStateCode, '22');
assert.equal(intraData.customerStateCode, '22');
assert.equal(intraData.ewayBillNumber, '191234567890');
assert.equal(intraData.bankName, 'HDFC BANK LTD');
assert.equal(intraData.bankAccountNo, '50200012345678');
assert.equal(intraData.bankBranchIfsc, 'Supela Bhilai & HDFC0001234');
// Installation Charges must be placed last
assert.equal(intraData.items.length, 2);
assert.equal(intraData.items[0].productName, 'Waaree 585Wp TOPCon Module');
assert.equal(intraData.items[1].productName, 'Installation Charges & Commissioning');
// Stored totals must be preserved verbatim (not rounded away)
assert.equal(intraData.totalTaxable, 123004.5);
assert.equal(intraData.totalCGST, 4050.12);
assert.equal(intraData.totalSGST, 4050.11);
assert.equal(intraData.totalIGST, 0);
assert.equal(intraData.totalTax, 8100.23);
assert.equal(intraData.grandTotal, 131104.73);
assert.equal(intraData.roundOff, 0);
assert.equal(intraData.hsnSummaryList.length, 2);

const intraPdf = generateBomTaxInvoicePdf(intraData);
const intraBytes = intraPdf.output('arraybuffer').byteLength;
assert.ok(intraBytes > 2000, `Expected valid intra-state PDF (>2000 bytes), got ${intraBytes}`);

// 2. Inter-state Proforma/Tax invoice
const interInvoice: SalesInvoice = {
  id: 'inv-inter-1',
  invoiceNumber: 'INV/26-27/0043',
  invoiceType: 'TAX_INVOICE',
  invoiceDate: '2026-09-25',
  customerId: 'cust-mh',
  customerName: 'Deshmukh Solar Tech',
  customerState: 'Maharashtra',
  customerGst: '27AABCD5678E1Z2',
  supplyType: 'INTER_STATE',
  items: [
    {
      id: 'line-inv',
      productId: 'prod-inv',
      sku: 'INV-5KW',
      description: 'Polycab 5kW On-Grid Inverter',
      quantity: 2,
      unit: 'NOS',
      unitPrice: 45000,
      taxRatePercent: 12,
      taxAmount: 10800,
      hsnCode: '85044090'
    } as any
  ],
  subtotal: 90000,
  cgstAmount: 0,
  sgstAmount: 0,
  igstAmount: 10800,
  taxAmount: 10800,
  totalAmount: 100800
} as SalesInvoice;

const interData = buildBomTaxInvoiceDataFromSalesInvoice({
  invoice: interInvoice,
  settings,
  customers,
  projects,
  products,
  warehouses,
  boms,
  bankAccounts
});

assert.equal(interData.customerState, 'Maharashtra');
assert.equal(interData.customerStateCode, '27');
assert.equal(interData.totalCGST, 0);
assert.equal(interData.totalSGST, 0);
assert.equal(interData.totalIGST, 10800);
assert.equal(interData.grandTotal, 100800);
assert.equal(interData.hsnSummaryList[0].igstRate, 12);
assert.equal(interData.hsnSummaryList[0].igstAmt, 10800);

const interPdf = generateBomTaxInvoicePdf(interData);
const interBytes = interPdf.output('arraybuffer').byteLength;
assert.ok(interBytes > 2000, `Expected valid inter-state PDF (>2000 bytes), got ${interBytes}`);

console.log(
  `BOM Tax Invoice mapping & PDF verification passed (intra PDF: ${intraBytes} bytes, inter PDF: ${interBytes} bytes).`
);
