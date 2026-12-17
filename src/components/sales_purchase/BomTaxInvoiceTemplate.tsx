import React from 'react';
import {
  BillOfMaterials,
  Customer,
  ProductItem,
  SalesInvoice,
  SolarProject,
  SystemSettings,
  Warehouse
} from '../../types/solar';
import { BankAccount } from '../../types/accounting';
import { numberToIndianWords } from '../../utils/indianNumberWords';
import { resolveStateNameAndCode } from '../../utils/gstTaxUtils';

export interface BomTaxInvoiceLineRow {
  id: string;
  productName: string;
  standardDesc?: string;
  hsnCode: string;
  quantity: number;
  unit: string;
  rateInclTax: number;
  rate: number;
  taxableValue: number;
  gstRate: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
}

export interface BomTaxInvoiceHsnRow {
  hsn: string;
  taxable: number;
  cgstRate: number;
  cgstAmt: number;
  sgstRate: number;
  sgstAmt: number;
  igstRate: number;
  igstAmt: number;
  totalTax: number;
}

export interface BomTaxInvoiceData {
  documentTitle?: string;
  companyName: string;
  companyAddressLine1: string;
  companyAddressLine2?: string;
  companyGstin: string;
  companyState: string;
  companyStateCode: string;
  companyEmail: string;
  invoiceNumber: string;
  ewayBillNumber: string;
  formattedDate: string;
  paymentTerms: string;
  referenceNoAndDate: string;
  otherReferences: string;
  buyerOrderNo: string;
  buyerOrderDate: string;
  dispatchDocNo: string;
  deliveryNoteDate: string;
  dispatchedThrough: string;
  destination: string;
  termsOfDelivery: string;
  customerName: string;
  customerAddress: string;
  customerGstin: string;
  customerState: string;
  customerStateCode: string;
  items: BomTaxInvoiceLineRow[];
  totalTaxable: number;
  totalCGST: number;
  totalSGST: number;
  totalIGST: number;
  totalTax: number;
  roundOff: number;
  grandTotal: number;
  totalQty: number;
  totalQtyUnit: string;
  hsnSummaryList: BomTaxInvoiceHsnRow[];
  declarationText?: string;
  notes?: string;
  bankName: string;
  bankAccountNo: string;
  bankBranchIfsc: string;
}

const FALLBACK_GST_STATE_CODES: Record<string, string> = {
  Chhattisgarh: '22',
  Gujarat: '24',
  Maharashtra: '27',
  Karnataka: '29',
  Haryana: '06',
  Delhi: '07',
  Rajasthan: '08',
  'Madhya Pradesh': '23',
  'Uttar Pradesh': '09',
  'Tamil Nadu': '33',
  Telangana: '36',
  'Andhra Pradesh': '37',
  'West Bengal': '19',
  Punjab: '03',
  Odisha: '21'
};

export function getGstStateCodeWithFallback(stateName?: string, gstin?: string, addressFallback?: string): string {
  const resolved = resolveStateNameAndCode(stateName, gstin, addressFallback);
  if (resolved.stateCode) return resolved.stateCode;
  if (stateName) {
    for (const [key, code] of Object.entries(FALLBACK_GST_STATE_CODES)) {
      if (stateName.toLowerCase().includes(key.toLowerCase())) return code;
    }
  }
  return '22';
}

export function formatBomTaxInvoiceDate(dateStr?: string): string {
  if (!dateStr) return '23-Sep-26';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const day = String(d.getDate()).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = monthNames[d.getMonth()];
  const year = String(d.getFullYear()).slice(-2);
  return `${day}-${month}-${year}`;
}

export function resolveItemGstClassification(
  category?: string,
  productName?: string,
  existingHsn?: string
): { hsnCode: string; defaultGstRate: number; standardDesc: string } {
  const cat = String(category || '').toLowerCase();
  const name = String(productName || '').toLowerCase();

  if (cat.includes('panel') || name.includes('module') || name.includes('topcon') || name.includes('dcr')) {
    return {
      hsnCode: existingHsn || '85414300',
      defaultGstRate: 5,
      standardDesc: 'Photovoltaic Cells Assembled In Modules Or Made Up Into Panels'
    };
  }
  if (name.includes('earthing') || cat.includes('electrical')) {
    return {
      hsnCode: existingHsn || '8536',
      defaultGstRate: 18,
      standardDesc:
        'Electrical Apparatus For Switching Or Protecting Electrical Circuits, Or For Making Connections To Or In Electrical Circuits'
    };
  }
  if (cat.includes('inverter') || name.includes('inverter')) {
    return {
      hsnCode: existingHsn || '85044090',
      defaultGstRate: 12,
      standardDesc: 'Static Converters / Solar Grid-Tied Inverter'
    };
  }
  if (cat.includes('structure')) {
    return {
      hsnCode: existingHsn || '73089090',
      defaultGstRate: 18,
      standardDesc: 'Galvanized Structures and Parts of Structures of Iron or Steel'
    };
  }
  if (name.includes('installation')) {
    return {
      hsnCode: existingHsn || '995461',
      defaultGstRate: 18,
      standardDesc: 'Solar PV System Installation & Commissioning Services'
    };
  }
  return {
    hsnCode: existingHsn || '85414011',
    defaultGstRate: 18,
    standardDesc: 'Solar System Ancillary Components'
  };
}

export function buildBomTaxInvoiceDataFromSalesInvoice(params: {
  invoice: SalesInvoice;
  settings: Partial<SystemSettings>;
  customers: Customer[];
  projects: SolarProject[];
  products: ProductItem[];
  warehouses: Warehouse[];
  boms?: BillOfMaterials[];
  bankAccounts?: BankAccount[];
  defaultWarehouse?: Warehouse;
}): BomTaxInvoiceData {
  const {
    invoice,
    settings,
    customers,
    projects,
    products,
    warehouses,
    boms = [],
    bankAccounts = [],
    defaultWarehouse
  } = params;

  const linkedProject =
    projects.find(p => p.id === invoice.projectId || (invoice.projectTitle && p.title === invoice.projectTitle)) || null;
  const linkedCustomer =
    customers.find(
      c =>
        c.id === invoice.customerId ||
        (invoice.customerName && c.name.toLowerCase() === invoice.customerName.toLowerCase()) ||
        (c.companyName && invoice.customerName && c.companyName.toLowerCase() === invoice.customerName.toLowerCase())
    ) || null;
  const linkedBom =
    invoice.linkedBom ||
    boms.find(
      b =>
        (invoice.bomId && b.id === invoice.bomId) ||
        (invoice.projectId && b.projectId === invoice.projectId)
    ) ||
    null;

  let selectedWarehouse = warehouses.find(
    w => w.id === (invoice.warehouseId || linkedBom?.warehouseId || '')
  );
  if (!selectedWarehouse && linkedBom?.warehouseName) {
    selectedWarehouse = warehouses.find(w => w.name === linkedBom.warehouseName);
  }
  if (!selectedWarehouse) {
    selectedWarehouse =
      warehouses.find(w => w.city?.toLowerCase().includes('bhilai')) || defaultWarehouse || warehouses[0];
  }

  const companyName = settings.companyName || 'SOLAR URJA ERP';
  const companyGstin = settings.companyGst || '';
  const companyAddressLine1 =
    selectedWarehouse?.address ||
    settings.companyAddress ||
    '';
  const companyAddressLine2 = selectedWarehouse?.address
    ? [selectedWarehouse.city, selectedWarehouse.pincode].filter(Boolean).join(' ').trim()
    : '';
  const fromState =
    selectedWarehouse?.state ||
    resolveStateNameAndCode('', companyGstin, companyAddressLine1).stateName ||
    'Chhattisgarh';
  const fromStateCode = getGstStateCodeWithFallback(fromState, companyGstin, companyAddressLine1);
  const companyEmail = selectedWarehouse?.email || settings.companyEmail || 'billing@solarurja.com';

  const customerName = invoice.customerName || linkedCustomer?.name || '-';
  const customerGstin = invoice.customerGst || linkedCustomer?.gstNumber || '';
  const customerAddress =
    invoice.customerAddress || linkedProject?.siteAddress || linkedCustomer?.siteAddress || '';
  const customerCity = linkedProject?.city || linkedCustomer?.city || '';
  const customerStateResolved = resolveStateNameAndCode(
    invoice.customerState || linkedCustomer?.state || '',
    customerGstin,
    customerAddress
  );
  const customerState = customerStateResolved.stateName || invoice.customerState || linkedCustomer?.state || fromState;
  const customerStateCode = getGstStateCodeWithFallback(customerState, customerGstin, customerAddress);

  const isInterState =
    invoice.supplyType === 'INTER_STATE' ||
    (Number(invoice.igstAmount || 0) > 0 && Number(invoice.cgstAmount || 0) <= 0);

  // Preserve Installation Charges as the final row consistently with InvoiceCreator
  const rawItems = Array.isArray(invoice.items) ? invoice.items : [];
  const regularItems = rawItems.filter(
    it =>
      String(it.sku || '').toUpperCase() !== 'SVC-INSTALL' &&
      !String(it.description || '').toLowerCase().includes('installation charge')
  );
  const installItems = rawItems.filter(
    it =>
      String(it.sku || '').toUpperCase() === 'SVC-INSTALL' ||
      String(it.description || '').toLowerCase().includes('installation charge')
  );
  const orderedItems = [...regularItems, ...installItems];

  const mappedItems: BomTaxInvoiceLineRow[] = orderedItems.map((it, idx) => {
    const prod = products.find(
      p => p.id === it.productId || (it.sku && p.sku === it.sku) || p.name === it.description
    );
    const classification = resolveItemGstClassification(prod?.category, it.description, it.hsnCode);
    const qty = Number(it.quantity || 0);
    const rate = Number(it.unitPrice || 0);
    const taxableValue = Number((qty * rate).toFixed(2));
    const gstRate = Number(it.taxRatePercent ?? 0);
    const itemTaxAmount = Number(
      it.taxAmount !== undefined ? it.taxAmount : ((taxableValue * gstRate) / 100).toFixed(2)
    );
    const cgstRate = isInterState ? 0 : Number((gstRate / 2).toFixed(2));
    const sgstRate = isInterState ? 0 : Number((gstRate / 2).toFixed(2));
    const igstRate = isInterState ? gstRate : 0;
    const cgstAmount = isInterState ? 0 : Number((itemTaxAmount / 2).toFixed(2));
    const sgstAmount = isInterState ? 0 : Number((itemTaxAmount - cgstAmount).toFixed(2));
    const igstAmount = isInterState ? Number(itemTaxAmount.toFixed(2)) : 0;
    const rateInclTax =
      qty > 0
        ? Number(((taxableValue + itemTaxAmount) / qty).toFixed(2))
        : Number((rate * (1 + gstRate / 100)).toFixed(2));

    return {
      id: it.id || `inv-item-${idx}`,
      productName: it.description,
      standardDesc: prod || String(it.sku || '').toUpperCase() === 'SVC-INSTALL' ? classification.standardDesc : undefined,
      hsnCode: it.hsnCode || classification.hsnCode,
      quantity: qty,
      unit: it.unit || 'NOS',
      rateInclTax,
      rate,
      taxableValue,
      gstRate,
      cgstRate,
      sgstRate,
      igstRate,
      cgstAmount,
      sgstAmount,
      igstAmount
    };
  });

  const computedSubtotal = Number(mappedItems.reduce((acc, i) => acc + i.taxableValue, 0).toFixed(2));
  const totalTaxable = Number(
    invoice.subtotal !== undefined && invoice.subtotal !== null ? invoice.subtotal : computedSubtotal
  );
  const totalCGST =
    invoice.cgstAmount !== undefined && invoice.cgstAmount !== null
      ? Number(invoice.cgstAmount)
      : isInterState
      ? 0
      : Number(((invoice.taxAmount || 0) / 2).toFixed(2));
  const totalSGST =
    invoice.sgstAmount !== undefined && invoice.sgstAmount !== null
      ? Number(invoice.sgstAmount)
      : isInterState
      ? 0
      : Number(((invoice.taxAmount || 0) - totalCGST).toFixed(2));
  const totalIGST =
    invoice.igstAmount !== undefined && invoice.igstAmount !== null
      ? Number(invoice.igstAmount)
      : isInterState
      ? Number(invoice.taxAmount || 0)
      : 0;
  const totalTax = Number(
    invoice.taxAmount !== undefined && invoice.taxAmount !== null
      ? invoice.taxAmount
      : totalCGST + totalSGST + totalIGST
  );
  const grandTotal = Number(
    invoice.totalAmount !== undefined && invoice.totalAmount !== null
      ? invoice.totalAmount
      : totalTaxable + totalTax
  );
  const rawDiff = Number((grandTotal - (totalTaxable + totalTax)).toFixed(2));
  const roundOff = Math.abs(rawDiff) >= 0.01 ? rawDiff : 0;

  const totalQty = Number(mappedItems.reduce((acc, i) => acc + i.quantity, 0).toFixed(4));
  const distinctUnits = Array.from(new Set(mappedItems.map(i => String(i.unit || 'NOS').toUpperCase())));
  const totalQtyUnit = distinctUnits.length === 1 ? distinctUnits[0] : 'NOS';

  const hsnSummaryMap = new Map<string, BomTaxInvoiceHsnRow>();
  mappedItems.forEach(it => {
    const key = `${it.hsnCode || '-'}-${it.gstRate}`;
    const curr = hsnSummaryMap.get(key) || {
      hsn: it.hsnCode || '-',
      taxable: 0,
      cgstRate: it.cgstRate,
      cgstAmt: 0,
      sgstRate: it.sgstRate,
      sgstAmt: 0,
      igstRate: it.igstRate,
      igstAmt: 0,
      totalTax: 0
    };
    curr.taxable = Number((curr.taxable + it.taxableValue).toFixed(2));
    curr.cgstAmt = Number((curr.cgstAmt + it.cgstAmount).toFixed(2));
    curr.sgstAmt = Number((curr.sgstAmt + it.sgstAmount).toFixed(2));
    curr.igstAmt = Number((curr.igstAmt + it.igstAmount).toFixed(2));
    curr.totalTax = Number((curr.totalTax + it.cgstAmount + it.sgstAmount + it.igstAmount).toFixed(2));
    hsnSummaryMap.set(key, curr);
  });

  const formattedDate = formatBomTaxInvoiceDate(invoice.invoiceDate || invoice.createdAt);
  const ewbNo =
    invoice.ewayBillNumber ||
    invoice.ewayBillDetails?.ewayBillNumber ||
    linkedBom?.ewayBillNumber ||
    '-';
  const refNo = linkedBom?.bomNumber
    ? `BOM: ${linkedBom.bomNumber}`
    : invoice.bomId
    ? `BOM: ${invoice.bomId}`
    : invoice.quotationId
    ? `QTN: ${invoice.quotationId}`
    : invoice.dueDate
    ? `Due: ${formatBomTaxInvoiceDate(invoice.dueDate)}`
    : '-';
  const projectRef = linkedProject?.projectCode || linkedBom?.projectCode || invoice.projectTitle || '-';

  const matchedBank =
    bankAccounts.find(b => b.id === invoice.bankAccountId && b.accountType === 'BANK') ||
    bankAccounts.find(b => b.accountType === 'BANK' && b.isPrimary && b.accountNumber) ||
    bankAccounts.find(b => b.accountType === 'BANK' && b.accountNumber) ||
    null;

  const bankName = matchedBank?.bankName || matchedBank?.accountName || 'KOTAK BANK CURRENT A/C';
  const bankAccountNo = matchedBank?.accountNumber || '3650607339';
  const bankBranchIfsc =
    matchedBank && (matchedBank.branch || matchedBank.ifscCode)
      ? [matchedBank.branch, matchedBank.ifscCode].filter(Boolean).join(' & ')
      : 'Nehru Nagar Bhilai & KKBK0006429';

  const documentTitle =
    invoice.invoiceType === 'PROFORMA'
      ? 'Proforma Invoice'
      : invoice.invoiceType === 'MILESTONE_INVOICE'
      ? 'Milestone Tax Invoice'
      : 'Tax Invoice';

  return {
    documentTitle,
    companyName,
    companyAddressLine1,
    companyAddressLine2,
    companyGstin,
    companyState: fromState,
    companyStateCode: fromStateCode,
    companyEmail,
    invoiceNumber: invoice.invoiceNumber || '-',
    ewayBillNumber: ewbNo,
    formattedDate,
    paymentTerms: invoice.paymentTerms || 'Road',
    referenceNoAndDate: refNo,
    otherReferences: projectRef,
    buyerOrderNo: linkedProject?.projectCode ? `PO-${linkedProject.projectCode}` : (invoice.projectTitle || '-'),
    buyerOrderDate: formattedDate,
    dispatchDocNo:
      invoice.ewayBillDetails?.transportDocNo ||
      (linkedBom?.bomNumber ? `DC-${linkedBom.bomNumber}` : invoice.invoiceNumber || '-'),
    deliveryNoteDate: formattedDate,
    dispatchedThrough: invoice.ewayBillDetails?.transporterName || 'By Road',
    destination: customerCity || customerState || '-',
    termsOfDelivery: 'Door delivery with solar transit insurance',
    customerName,
    customerAddress,
    customerGstin: customerGstin || 'URP',
    customerState,
    customerStateCode,
    items: mappedItems,
    totalTaxable,
    totalCGST,
    totalSGST,
    totalIGST,
    totalTax,
    roundOff,
    grandTotal,
    totalQty,
    totalQtyUnit,
    hsnSummaryList: Array.from(hsnSummaryMap.values()),
    declarationText:
      'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
    notes: invoice.notes || undefined,
    bankName,
    bankAccountNo,
    bankBranchIfsc
  };
}

interface BomTaxInvoiceTemplateProps {
  data: BomTaxInvoiceData;
  isPrintLayout?: boolean;
  className?: string;
}

export const BomTaxInvoiceTemplate: React.FC<BomTaxInvoiceTemplateProps> = ({
  data,
  isPrintLayout = false,
  className = ''
}) => {
  const pageCardClass = isPrintLayout
    ? 'bg-white p-4 border border-black w-full max-w-none mx-0 text-black text-[11px] leading-tight'
    : 'bg-white p-6 sm:p-8 border border-black shadow-md max-w-[850px] mx-auto text-black text-[12px] leading-tight';

  const isInterStateHsn = data.totalIGST > 0 && data.totalCGST === 0 && data.totalSGST === 0;

  return (
    <div className={`${pageCardClass} font-sans ${className}`.trim()}>
      <h2 className="text-center font-bold text-base uppercase tracking-wider mb-2">
        {data.documentTitle || 'Tax Invoice'}
      </h2>

      {/* Header 2-column box */}
      <div className="border border-black grid grid-cols-2">
        {/* Left: Supplier with Selected Warehouse / Company Address */}
        <div className="p-2 border-r border-black space-y-0.5">
          <div className="font-bold text-sm">{data.companyName}</div>
          <div className="uppercase">{data.companyAddressLine1}</div>
          {data.companyAddressLine2 && <div className="uppercase">{data.companyAddressLine2}</div>}
          <div>
            <strong>GSTIN/UIN:</strong> {data.companyGstin}
          </div>
          <div>
            <strong>State Name :</strong> {data.companyState}, Code : {data.companyStateCode}
          </div>
          <div>
            <strong>E-Mail :</strong> {data.companyEmail}
          </div>
        </div>

        {/* Right: Invoice & E-Way Bill Meta Grid */}
        <div className="grid grid-cols-2 text-[11px] divide-y divide-black">
          <div className="p-1.5 border-r border-black">
            <span className="text-[10px] text-slate-600 block">Invoice No.</span>
            <span className="font-bold">{data.invoiceNumber}</span>
          </div>
          <div className="p-1.5">
            <span className="text-[10px] text-slate-600 block">e-Way Bill No.</span>
            <span className="font-bold">{data.ewayBillNumber || '-'}</span>
          </div>
          <div className="p-1.5 border-r border-black">
            <span className="text-[10px] text-slate-600 block">Dated</span>
            <span className="font-bold">{data.formattedDate}</span>
          </div>
          <div className="p-1.5">
            <span className="text-[10px] text-slate-600 block">Mode/Terms of Payment</span>
            <span>{data.paymentTerms || 'Road'}</span>
          </div>
          <div className="p-1.5 border-r border-black">
            <span className="text-[10px] text-slate-600 block">Reference No. & Date.</span>
            <span>{data.referenceNoAndDate}</span>
          </div>
          <div className="p-1.5">
            <span className="text-[10px] text-slate-600 block">Other References</span>
            <span>{data.otherReferences}</span>
          </div>
          <div className="p-1.5 border-r border-black">
            <span className="text-[10px] text-slate-600 block">Buyer's Order No.</span>
            <span>{data.buyerOrderNo}</span>
          </div>
          <div className="p-1.5">
            <span className="text-[10px] text-slate-600 block">Dated</span>
            <span>{data.buyerOrderDate}</span>
          </div>
          <div className="p-1.5 border-r border-black">
            <span className="text-[10px] text-slate-600 block">Dispatch Doc No.</span>
            <span>{data.dispatchDocNo}</span>
          </div>
          <div className="p-1.5">
            <span className="text-[10px] text-slate-600 block">Delivery Note Date</span>
            <span>{data.deliveryNoteDate}</span>
          </div>
          <div className="p-1.5 border-r border-black">
            <span className="text-[10px] text-slate-600 block">Dispatched through</span>
            <span>{data.dispatchedThrough}</span>
          </div>
          <div className="p-1.5">
            <span className="text-[10px] text-slate-600 block">Destination</span>
            <span>{data.destination}</span>
          </div>
          <div className="p-1.5 col-span-2">
            <span className="text-[10px] text-slate-600 block">Terms of Delivery</span>
            <span>{data.termsOfDelivery}</span>
          </div>
        </div>
      </div>

      {/* Consignee & Buyer Row */}
      <div className="border-x border-b border-black grid grid-cols-2">
        <div className="p-2 border-r border-black space-y-0.5">
          <span className="text-[10px] font-bold text-slate-600 block">Consignee (Ship to)</span>
          <div className="font-bold">{data.customerName}</div>
          <div>{data.customerAddress || '-'}</div>
          <div>
            <strong>GSTIN/UIN :</strong> {data.customerGstin || 'URP'}
          </div>
          <div>
            State Name : {data.customerState}, Code : {data.customerStateCode}
          </div>
        </div>
        <div className="p-2 space-y-0.5">
          <span className="text-[10px] font-bold text-slate-600 block">Buyer (Bill to)</span>
          <div className="font-bold">{data.customerName}</div>
          <div>{data.customerAddress || '-'}</div>
          <div>
            <strong>GSTIN/UIN :</strong> {data.customerGstin || 'URP'}
          </div>
          <div>
            State Name : {data.customerState}, Code : {data.customerStateCode}
          </div>
        </div>
      </div>

      {/* Main Line Items Table */}
      <div className="border-x border-b border-black">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-black text-[11px] font-bold bg-slate-50">
              <th className="p-1.5 border-r border-black text-center w-8">Sl No.</th>
              <th className="p-1.5 border-r border-black">Description of Goods</th>
              <th className="p-1.5 border-r border-black text-center w-20">HSN/SAC</th>
              <th className="p-1.5 border-r border-black text-center w-16">Quantity</th>
              <th className="p-1.5 border-r border-black text-right w-24">Rate (Incl. of Tax)</th>
              <th className="p-1.5 border-r border-black text-right w-20">Rate</th>
              <th className="p-1.5 border-r border-black text-center w-12">per</th>
              <th className="p-1.5 text-right w-24">Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((it, idx) => (
              <tr key={it.id} className="align-top border-b border-slate-200">
                <td className="p-1.5 border-r border-black text-center font-medium">{idx + 1}</td>
                <td className="p-1.5 border-r border-black">
                  <span className="font-bold block">{it.productName}</span>
                  {it.standardDesc && (
                    <span className="text-[10px] text-slate-600 block">{it.standardDesc}</span>
                  )}
                </td>
                <td className="p-1.5 border-r border-black text-center font-mono">{it.hsnCode}</td>
                <td className="p-1.5 border-r border-black text-center font-bold">
                  {it.quantity} {it.unit}
                </td>
                <td className="p-1.5 border-r border-black text-right font-mono">
                  {it.rateInclTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="p-1.5 border-r border-black text-right font-mono">
                  {it.rate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="p-1.5 border-r border-black text-center">{it.unit}</td>
                <td className="p-1.5 text-right font-bold font-mono">
                  {it.taxableValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
            ))}

            {/* Tax Breakdowns Rows */}
            <tr className="border-t border-black">
              <td colSpan={7} className="p-1.5 text-right font-semibold border-r border-black">
                Sub Total
              </td>
              <td className="p-1.5 text-right font-bold font-mono">
                {data.totalTaxable.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>

            <tr>
              <td colSpan={7} className="p-1.5 text-right text-[11px] border-r border-black">
                <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
                  <span>CGST: ₹{data.totalCGST.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  <span className="text-slate-400">|</span>
                  <span>SGST: ₹{data.totalSGST.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  <span className="text-slate-400">|</span>
                  <span>IGST: ₹{data.totalIGST.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  <span className="text-slate-400">|</span>
                  <span className="font-semibold">GST Total</span>
                </span>
              </td>
              <td className="p-1.5 text-right font-mono text-[11px] font-semibold">
                {data.totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>

            {data.roundOff !== 0 && (
              <tr>
                <td colSpan={7} className="p-1 text-right text-[11px] border-r border-black">
                  Less : Round Off
                </td>
                <td className="p-1 text-right font-mono text-[11px]">
                  {data.roundOff < 0
                    ? `(-)${Math.abs(data.roundOff).toFixed(2)}`
                    : `(+) ${data.roundOff.toFixed(2)}`}
                </td>
              </tr>
            )}

            <tr className="border-t border-black font-bold bg-slate-50">
              <td colSpan={3} className="p-1.5 text-right border-r border-black">
                Total
              </td>
              <td className="p-1.5 text-center border-r border-black">
                {data.totalQty} {data.totalQtyUnit}
              </td>
              <td colSpan={3} className="p-1.5 border-r border-black" />
              <td className="p-1.5 text-right font-mono text-sm">
                ₹ {data.grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Amount Chargeable in Words */}
      <div className="border-x border-b border-black p-2 flex items-center justify-between text-[11px]">
        <div>
          <span className="font-bold">Amount Chargeable (in words) :</span>
          <div className="font-bold mt-0.5">INR {numberToIndianWords(data.grandTotal)}</div>
        </div>
        <span className="font-bold italic">E. &amp; O.E</span>
      </div>

      {/* HSN/SAC Tax Breakdown Table */}
      <div className="border-x border-b border-black">
        <table className="w-full text-[10px] text-center border-collapse">
          <thead>
            <tr className="border-b border-black bg-slate-50 font-bold">
              <th rowSpan={2} className="p-1 border-r border-black">HSN/SAC</th>
              <th rowSpan={2} className="p-1 border-r border-black">Taxable Value</th>
              {isInterStateHsn ? (
                <th colSpan={2} className="p-1 border-r border-black">IGST</th>
              ) : (
                <>
                  <th colSpan={2} className="p-1 border-r border-black">CGST</th>
                  <th colSpan={2} className="p-1 border-r border-black">SGST/UTGST</th>
                </>
              )}
              <th rowSpan={2} className="p-1">Total Tax Amount</th>
            </tr>
            <tr className="border-b border-black bg-slate-50 font-bold">
              {isInterStateHsn ? (
                <>
                  <th className="p-0.5 border-r border-black">Rate</th>
                  <th className="p-0.5 border-r border-black">Amount</th>
                </>
              ) : (
                <>
                  <th className="p-0.5 border-r border-black">Rate</th>
                  <th className="p-0.5 border-r border-black">Amount</th>
                  <th className="p-0.5 border-r border-black">Rate</th>
                  <th className="p-0.5 border-r border-black">Amount</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {data.hsnSummaryList.map((h, idx) => (
              <tr key={idx} className="border-b border-slate-200">
                <td className="p-1 border-r border-black font-mono">{h.hsn}</td>
                <td className="p-1 border-r border-black font-mono text-right">
                  {h.taxable.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                {isInterStateHsn ? (
                  <>
                    <td className="p-1 border-r border-black">{h.igstRate}%</td>
                    <td className="p-1 border-r border-black font-mono text-right">
                      {h.igstAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="p-1 border-r border-black">{h.cgstRate}%</td>
                    <td className="p-1 border-r border-black font-mono text-right">
                      {h.cgstAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="p-1 border-r border-black">{h.sgstRate}%</td>
                    <td className="p-1 border-r border-black font-mono text-right">
                      {h.sgstAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                  </>
                )}
                <td className="p-1 font-mono text-right font-bold">
                  {h.totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
            ))}
            <tr className="font-bold border-t border-black bg-slate-50">
              <td className="p-1 border-r border-black">Total</td>
              <td className="p-1 border-r border-black font-mono text-right">
                {data.totalTaxable.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isInterStateHsn ? (
                <>
                  <td className="p-1 border-r border-black" />
                  <td className="p-1 border-r border-black font-mono text-right">
                    {data.totalIGST.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </>
              ) : (
                <>
                  <td className="p-1 border-r border-black" />
                  <td className="p-1 border-r border-black font-mono text-right">
                    {data.totalCGST.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="p-1 border-r border-black" />
                  <td className="p-1 border-r border-black font-mono text-right">
                    {data.totalSGST.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </>
              )}
              <td className="p-1 font-mono text-right">
                {data.totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="border-x border-b border-black p-2 text-[11px]">
        <strong>Tax Amount (in words) :</strong> INR {numberToIndianWords(data.totalTax)}
      </div>

      {/* Declaration and Bank Details Footer */}
      <div className="border-x border-b border-black grid grid-cols-2 p-2.5 text-[11px]">
        <div className="pr-3 space-y-2">
          <div>
            <strong>Declaration</strong>
            <p className="text-[10px] text-slate-600 mt-1 leading-normal">
              {data.declarationText ||
                'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'}
            </p>
            {data.notes && (
              <p className="text-[10px] text-slate-600 mt-1.5 leading-normal">
                <strong>Notes:</strong> {data.notes}
              </p>
            )}
          </div>
        </div>
        <div className="pl-3 border-l border-black space-y-1">
          <div className="font-bold">Company's Bank Details</div>
          <div className="grid grid-cols-2 text-[10px]">
            <span className="text-slate-600">Bank Name :</span>
            <span className="font-bold">{data.bankName}</span>
            <span className="text-slate-600">A/c No. :</span>
            <span className="font-mono font-bold">{data.bankAccountNo}</span>
            <span className="text-slate-600">Branch &amp; IFS Code :</span>
            <span className="font-mono font-bold">{data.bankBranchIfsc}</span>
          </div>
          <div className="pt-6 text-right">
            <div className="font-bold text-[10px]">for {data.companyName}</div>
            <div className="pt-8 text-[10px] font-bold">Authorised Signatory</div>
          </div>
        </div>
      </div>

      <div className="text-center text-[10px] text-slate-500 py-1">
        This is a Computer Generated Invoice
      </div>
    </div>
  );
};
