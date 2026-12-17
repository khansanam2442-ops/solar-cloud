import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { BomTaxInvoiceData } from '../components/sales_purchase/BomTaxInvoiceTemplate';
import { numberToIndianWords } from './indianNumberWords';

function fmtAmt(val: number | undefined | null): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '0.00';
  return num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function generateBomTaxInvoicePdf(data: BomTaxInvoiceData): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 10;
  const contentWidth = pageWidth - margin * 2;
  const halfW = contentWidth / 2;

  const ensureSpace = (curY: number, needed: number): number => {
    if (curY + needed <= pageHeight - 14) return curY;
    doc.addPage();
    return 12;
  };

  let y = 12;

  // Title: Tax Invoice
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(0, 0, 0);
  doc.text((data.documentTitle || 'TAX INVOICE').toUpperCase(), pageWidth / 2, y, { align: 'center' });
  y += 4;

  // Header 2-Column Box (Supplier Details | Invoice & E-Way Bill Meta Grid)
  const metaRowsCount = 7; // 6 rows of 2 cols + 1 col-span-2 row (Terms of Delivery)
  const metaRowH = 8.2;
  const headerBoxH = metaRowsCount * metaRowH;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.rect(margin, y, contentWidth, headerBoxH);
  doc.line(margin + halfW, y, margin + halfW, y + headerBoxH);

  // Left: Supplier Info
  let sy = y + 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(data.companyName, margin + 2.5, sy);
  sy += 4.2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  const addrLines1 = doc.splitTextToSize((data.companyAddressLine1 || '').toUpperCase(), halfW - 5);
  doc.text(addrLines1.slice(0, 2), margin + 2.5, sy);
  sy += addrLines1.slice(0, 2).length * 3.6;

  if (data.companyAddressLine2) {
    doc.text(data.companyAddressLine2.toUpperCase(), margin + 2.5, sy);
    sy += 3.8;
  }

  doc.setFont('helvetica', 'bold');
  doc.text('GSTIN/UIN:', margin + 2.5, sy);
  doc.setFont('helvetica', 'normal');
  doc.text(data.companyGstin || '-', margin + 20, sy);
  sy += 3.8;

  doc.setFont('helvetica', 'bold');
  doc.text('State Name :', margin + 2.5, sy);
  doc.setFont('helvetica', 'normal');
  doc.text(`${data.companyState}, Code : ${data.companyStateCode}`, margin + 21.5, sy);
  sy += 3.8;

  doc.setFont('helvetica', 'bold');
  doc.text('E-Mail :', margin + 2.5, sy);
  doc.setFont('helvetica', 'normal');
  doc.text(data.companyEmail || '-', margin + 15.5, sy);

  // Right: Meta Grid (2 columns for rows 0..5, col-span-2 for row 6)
  const metaX = margin + halfW;
  const qW = halfW / 2;
  doc.line(metaX + qW, y, metaX + qW, y + metaRowH * 6);
  for (let r = 1; r < metaRowsCount; r++) {
    doc.line(metaX, y + r * metaRowH, margin + contentWidth, y + r * metaRowH);
  }

  const metaPairs: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Invoice No.', value: data.invoiceNumber || '-', bold: true },
    { label: 'e-Way Bill No.', value: data.ewayBillNumber || '-', bold: true },
    { label: 'Dated', value: data.formattedDate || '-', bold: true },
    { label: 'Mode/Terms of Payment', value: data.paymentTerms || 'Road' },
    { label: 'Reference No. & Date.', value: data.referenceNoAndDate || '-' },
    { label: 'Other References', value: data.otherReferences || '-' },
    { label: "Buyer's Order No.", value: data.buyerOrderNo || '-' },
    { label: 'Dated', value: data.buyerOrderDate || '-' },
    { label: 'Dispatch Doc No.', value: data.dispatchDocNo || '-' },
    { label: 'Delivery Note Date', value: data.deliveryNoteDate || '-' },
    { label: 'Dispatched through', value: data.dispatchedThrough || 'By Road' },
    { label: 'Destination', value: data.destination || '-' }
  ];

  metaPairs.forEach((cell, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = metaX + col * qW + 1.8;
    const cy = y + row * metaRowH;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(71, 85, 105);
    doc.text(cell.label, cx, cy + 3);

    doc.setFont('helvetica', cell.bold ? 'bold' : 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(0, 0, 0);
    const clipped = doc.splitTextToSize(String(cell.value || '-'), qW - 3.5);
    doc.text(clipped[0] || '-', cx, cy + 6.7);
  });

  // Row 6: Terms of Delivery (col-span-2)
  const todY = y + 6 * metaRowH;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Terms of Delivery', metaX + 1.8, todY + 3);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(0, 0, 0);
  const todLines = doc.splitTextToSize(data.termsOfDelivery || 'Door delivery with solar transit insurance', halfW - 4);
  doc.text(todLines[0] || '-', metaX + 1.8, todY + 6.7);

  y += headerBoxH;

  // Consignee (Ship to) & Buyer (Bill to) Row
  const custAddrLines = doc.splitTextToSize(data.customerAddress || '-', halfW - 5).slice(0, 2);
  const buyerBoxH = 19 + custAddrLines.length * 3.6;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.rect(margin, y, contentWidth, buyerBoxH);
  doc.line(margin + halfW, y, margin + halfW, y + buyerBoxH);

  const renderPartyBlock = (title: string, px: number) => {
    let py = y + 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    doc.text(title, px, py);
    py += 4;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);
    doc.text(data.customerName || '-', px, py);
    py += 3.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(custAddrLines, px, py);
    py += custAddrLines.length * 3.6;

    doc.setFont('helvetica', 'bold');
    doc.text('GSTIN/UIN :', px, py);
    doc.setFont('helvetica', 'normal');
    doc.text(data.customerGstin || 'URP', px + 18, py);
    py += 3.8;

    doc.text(`State Name : ${data.customerState}, Code : ${data.customerStateCode}`, px, py);
  };

  renderPartyBlock('Consignee (Ship to)', margin + 2.5);
  renderPartyBlock('Buyer (Bill to)', margin + halfW + 2.5);
  y += buyerBoxH;

  // Main Line Items Table (8 columns matching BOM Tax Invoice exactly)
  const itemRows: any[] = data.items.map((it, idx) => [
    String(idx + 1),
    it.standardDesc ? `${it.productName}\n${it.standardDesc}` : it.productName,
    it.hsnCode || '-',
    `${it.quantity} ${it.unit}`,
    fmtAmt(it.rateInclTax),
    fmtAmt(it.rate),
    it.unit || 'NOS',
    fmtAmt(it.taxableValue)
  ]);

  itemRows.push([
    { content: 'Sub Total', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold' } },
    { content: fmtAmt(data.totalTaxable), styles: { halign: 'right', fontStyle: 'bold' } }
  ]);

  itemRows.push([
    {
      content: `CGST: Rs. ${fmtAmt(data.totalCGST)}  |  SGST: Rs. ${fmtAmt(data.totalSGST)}  |  IGST: Rs. ${fmtAmt(data.totalIGST)}  |  GST Total`,
      colSpan: 7,
      styles: { halign: 'right', fontStyle: 'bold', fontSize: 7.2 }
    },
    { content: fmtAmt(data.totalTax), styles: { halign: 'right', fontStyle: 'bold', fontSize: 7.2 } }
  ]);

  if (data.roundOff !== 0) {
    itemRows.push([
      { content: 'Less : Round Off', colSpan: 7, styles: { halign: 'right', fontSize: 7.2 } },
      {
        content: data.roundOff < 0 ? `(-)${Math.abs(data.roundOff).toFixed(2)}` : `(+) ${data.roundOff.toFixed(2)}`,
        styles: { halign: 'right', fontSize: 7.2 }
      }
    ]);
  }

  itemRows.push([
    { content: 'Total', colSpan: 3, styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } },
    { content: `${data.totalQty} ${data.totalQtyUnit}`, styles: { halign: 'center', fontStyle: 'bold', fillColor: [248, 250, 252] } },
    { content: '', colSpan: 3, styles: { fillColor: [248, 250, 252] } },
    { content: `Rs. ${fmtAmt(data.grandTotal)}`, styles: { halign: 'right', fontStyle: 'bold', fontSize: 8.5, fillColor: [248, 250, 252] } }
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    head: [[
      'Sl No.',
      'Description of Goods',
      'HSN/SAC',
      'Quantity',
      'Rate (Incl. of Tax)',
      'Rate',
      'per',
      'Amount'
    ]],
    body: itemRows,
    styles: {
      font: 'helvetica',
      fontSize: 7.3,
      cellPadding: 1.8,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.2,
      valign: 'top'
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      fontSize: 7.3,
      halign: 'center'
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 'auto', halign: 'left' },
      2: { cellWidth: 19, halign: 'center' },
      3: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 23, halign: 'right' },
      5: { cellWidth: 19, halign: 'right' },
      6: { cellWidth: 12, halign: 'center' },
      7: { cellWidth: 24, halign: 'right', fontStyle: 'bold' }
    }
  });

  y = (doc as any).lastAutoTable.finalY;

  // Amount Chargeable (in words)
  y = ensureSpace(y, 13);
  const wordsStr = `INR ${numberToIndianWords(data.grandTotal)}`;
  const wordsLines = doc.splitTextToSize(wordsStr, contentWidth - 28);
  const wordsBoxH = Math.max(11, 6.5 + wordsLines.length * 3.8);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.rect(margin, y, contentWidth, wordsBoxH);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Amount Chargeable (in words) :', margin + 2.2, y + 4);
  doc.text(wordsLines, margin + 2.2, y + 8);
  doc.setFont('helvetica', 'bolditalic');
  doc.text('E. & O.E', margin + contentWidth - 2.2, y + 6.5, { align: 'right' });
  y += wordsBoxH;

  // HSN/SAC Tax Breakdown Table
  y = ensureSpace(y, 26);
  const isInterStateHsn = data.totalIGST > 0 && data.totalCGST === 0 && data.totalSGST === 0;
  const hsnHead: any[] = isInterStateHsn
    ? [
        [
          { content: 'HSN/SAC', rowSpan: 2 },
          { content: 'Taxable Value', rowSpan: 2 },
          { content: 'IGST', colSpan: 2 },
          { content: 'Total Tax Amount', rowSpan: 2 }
        ],
        ['Rate', 'Amount']
      ]
    : [
        [
          { content: 'HSN/SAC', rowSpan: 2 },
          { content: 'Taxable Value', rowSpan: 2 },
          { content: 'CGST', colSpan: 2 },
          { content: 'SGST/UTGST', colSpan: 2 },
          { content: 'Total Tax Amount', rowSpan: 2 }
        ],
        ['Rate', 'Amount', 'Rate', 'Amount']
      ];

  const hsnBody: any[] = data.hsnSummaryList.map(h =>
    isInterStateHsn
      ? [h.hsn, fmtAmt(h.taxable), `${h.igstRate}%`, fmtAmt(h.igstAmt), fmtAmt(h.totalTax)]
      : [
          h.hsn,
          fmtAmt(h.taxable),
          `${h.cgstRate}%`,
          fmtAmt(h.cgstAmt),
          `${h.sgstRate}%`,
          fmtAmt(h.sgstAmt),
          fmtAmt(h.totalTax)
        ]
  );

  hsnBody.push(
    isInterStateHsn
      ? [
          { content: 'Total', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalTaxable), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: '', styles: { fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalIGST), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalTax), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } }
        ]
      : [
          { content: 'Total', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalTaxable), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: '', styles: { fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalCGST), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: '', styles: { fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalSGST), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: fmtAmt(data.totalTax), styles: { halign: 'right', fontStyle: 'bold', fillColor: [248, 250, 252] } }
        ]
  );

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    head: hsnHead,
    body: hsnBody,
    styles: {
      font: 'helvetica',
      fontSize: 6.9,
      cellPadding: 1.4,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.2,
      halign: 'center'
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [0, 0, 0],
      fontStyle: 'bold'
    },
    columnStyles: isInterStateHsn
      ? {
          1: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right', fontStyle: 'bold' }
        }
      : {
          1: { halign: 'right' },
          3: { halign: 'right' },
          5: { halign: 'right' },
          6: { halign: 'right', fontStyle: 'bold' }
        }
  });

  y = (doc as any).lastAutoTable.finalY;

  // Tax Amount (in words)
  y = ensureSpace(y, 10);
  const taxWordsStr = `Tax Amount (in words) : INR ${numberToIndianWords(data.totalTax)}`;
  const taxWordsLines = doc.splitTextToSize(taxWordsStr, contentWidth - 4);
  const taxWordsH = Math.max(8, 3.5 + taxWordsLines.length * 3.8);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.rect(margin, y, contentWidth, taxWordsH);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.text(taxWordsLines, margin + 2.2, y + 4.8);
  y += taxWordsH;

  // Declaration and Bank Details Footer
  y = ensureSpace(y, 38);
  const footerBoxH = 35;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.rect(margin, y, contentWidth, footerBoxH);
  doc.line(margin + halfW, y, margin + halfW, y + footerBoxH);

  // Left: Declaration (+ notes if any)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Declaration', margin + 2.5, y + 4.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(51, 65, 85);
  const declLines = doc.splitTextToSize(
    data.declarationText ||
      'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
    halfW - 6
  );
  doc.text(declLines, margin + 2.5, y + 9);
  if (data.notes) {
    const notesLines = doc.splitTextToSize(`Notes: ${data.notes}`, halfW - 6);
    doc.text(notesLines.slice(0, 3), margin + 2.5, y + 9 + declLines.length * 3.4 + 2);
  }

  // Right: Company's Bank Details + Signatory
  const bx = margin + halfW + 2.5;
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text("Company's Bank Details", bx, y + 4.8);

  doc.setFontSize(6.9);
  const valX = bx + 28;
  doc.setFont('helvetica', 'normal');
  doc.text('Bank Name :', bx, y + 9.2);
  doc.setFont('helvetica', 'bold');
  doc.text(data.bankName, valX, y + 9.2);

  doc.setFont('helvetica', 'normal');
  doc.text('A/c No. :', bx, y + 13);
  doc.setFont('helvetica', 'bold');
  doc.text(data.bankAccountNo, valX, y + 13);

  doc.setFont('helvetica', 'normal');
  doc.text('Branch & IFS Code :', bx, y + 16.8);
  doc.setFont('helvetica', 'bold');
  doc.text(doc.splitTextToSize(data.bankBranchIfsc, halfW - 31)[0] || '', valX, y + 16.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text(`for ${data.companyName}`, margin + contentWidth - 2.5, y + 23.5, { align: 'right' });
  doc.text('Authorised Signatory', margin + contentWidth - 2.5, y + 32.2, { align: 'right' });

  y += footerBoxH;

  // Footer caption
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('This is a Computer Generated Invoice', pageWidth / 2, y + 4.2, { align: 'center' });

  return doc;
}
