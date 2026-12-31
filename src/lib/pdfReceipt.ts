import { formatMoney } from './format';
import { NON_TRA_RECEIPT_DISCLAIMER_EN } from './vatEngine';
import type { CustomerDebtLedgerEntry } from './debtEngine';
import {
  SALE_STATUS_LABELS,
  type BillingDocument,
  type Sale,
  type SaleReceiptVersion,
  type Tenant,
  type TenantSettings,
} from '../types/erp';

interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number;
  indent?: number;
}

function escapePdfText(text: string): string {
  const ascii = text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00D7/g, 'x')
    .replace(/[^\x20-\x7E]/g, ' ');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLine(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function renderLinesToPdfBlob(lines: PdfLine[]): Blob {
  // Multi-page capable A4 (595 x 842 pt) PDF 1.4 generator
  const pages: string[][] = [];
  let currentOps: string[] = [];
  let y = 795;

  for (const row of lines) {
    const size = row.size || 10;
    const step = size + 5;
    if (y - step < 48) {
      pages.push(currentOps);
      currentOps = [];
      y = 795;
    }
    const font = row.bold ? '/F2' : '/F1';
    const x = 48 + (row.indent || 0);
    currentOps.push(`BT ${font} ${size} Tf ${x} ${y} Td (${escapePdfText(row.text)}) Tj ET`);
    y -= step;
  }
  if (currentOps.length > 0 || pages.length === 0) {
    pages.push(currentOps);
  }

  // Object layout:
  // 1: Catalog
  // 2: Pages
  // 3: Font /F1 (Courier)
  // 4: Font /F2 (Courier-Bold)
  // 5..: pairs of (Page obj, Content stream obj)
  const objects: string[] = [];
  const pageObjIds: number[] = [];

  const pagePairs: Array<{ pageId: number; contentId: number; stream: string }> = [];
  let nextId = 5;
  for (const ops of pages) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjIds.push(pageId);
    pagePairs.push({ pageId, contentId, stream: ops.join('\n') });
  }

  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push(
    `2 0 obj << /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >> endobj`
  );
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj');
  objects.push('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj');

  for (const p of pagePairs) {
    objects.push(
      `${p.pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${p.contentId} 0 R >> endobj`
    );
    objects.push(
      `${p.contentId} 0 obj << /Length ${p.stream.length} >> stream\n${p.stream}\nendstream endobj`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

function renderThermalLinesToPdfBlob(lines: PdfLine[], widthPt = 226): Blob {
  // Standardized 80mm thermal roll width (226 pt) with dynamic content-driven height
  const marginX = 10;
  let totalHeight = 28;
  for (const row of lines) {
    const size = row.size || 7.5;
    totalHeight += size + 3.2;
  }
  const pageHeight = Math.max(240, Math.ceil(totalHeight + 16));

  const ops: string[] = [];
  let y = pageHeight - 18;
  for (const row of lines) {
    const size = row.size || 7.5;
    const step = size + 3.2;
    const font = row.bold ? '/F2' : '/F1';
    const x = marginX + (row.indent || 0);
    ops.push(`BT ${font} ${size} Tf ${x} ${y.toFixed(1)} Td (${escapePdfText(row.text)}) Tj ET`);
    y -= step;
  }

  const stream = ops.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [5 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj',
    `5 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >> endobj`,
    `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

function padPair(left: string, right: string, width = 38): string {
  const cleanL = left.slice(0, Math.max(4, width - right.length - 1));
  const spaces = Math.max(1, width - cleanL.length - right.length);
  return `${cleanL}${' '.repeat(spaces)}${right}`;
}

function centerLine(text: string, width = 38): string {
  if (text.length >= width) return text.slice(0, width);
  const pad = Math.floor((width - text.length) / 2);
  return `${' '.repeat(pad)}${text}`;
}

function triggerPdfDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Generates a standardized 80mm EFD-style Thermal PDF Receipt (dynamic height, NOT A4).
 * Strictly customer-safe: NEVER includes buying prices, cost of goods, or profit.
 * Includes explicit non-TRA disclaimer.
 */
export function buildSaleReceiptPdfBlob(
  sale: Sale,
  tenant: Tenant,
  settings: TenantSettings | null,
  customerPhone?: string,
  versionOverride?: SaleReceiptVersion | null
): Blob {
  const cur = tenant.currency || 'TZS';
  const W = 38;
  const sep = '-'.repeat(W);
  const dsep = '='.repeat(W);
  const lines: PdfLine[] = [];

  const effReceiptNo = versionOverride?.receiptNumber || sale.receiptNumber;
  const effOriginalNo = sale.originalReceiptNumber || sale.receiptNumber;
  const effVersion = versionOverride?.version ?? sale.receiptVersion ?? 1;
  const effVersionStatus: 'current' | 'superseded' =
    versionOverride?.status || 'current';
  const effCustomerName = versionOverride?.customerName || sale.customerName || 'Walk-in';
  const effCustomerPhone = versionOverride?.customerPhone || customerPhone || sale.customerPhone || '';
  const effItems = versionOverride?.items || sale.items;
  const effItemsDesc = versionOverride?.itemsDescription ?? sale.itemsDescription;
  const effSubtotal = versionOverride?.subtotal ?? sale.subtotal;
  const effDiscount = versionOverride?.discount ?? sale.discount;
  const effVatEnabled = versionOverride?.vatEnabled ?? sale.vatEnabled;
  const effVatMode = versionOverride?.vatMode ?? sale.vatMode;
  const effVatRate = versionOverride?.vatRate ?? sale.vatRate;
  const effVatAmount = versionOverride?.vatAmount ?? sale.vatAmount;
  const effTotal = versionOverride?.totalAmount ?? sale.totalAmount;
  const effPaid = versionOverride?.amountPaid ?? sale.amountPaid;
  const effBalance = versionOverride?.balanceDue ?? sale.balanceDue;
  const effMethod = versionOverride?.paymentMethod || sale.paymentMethod || 'cash';
  const effNotes = versionOverride?.notes ?? sale.notes;
  const effEditorName =
    versionOverride && versionOverride.version > 1
      ? versionOverride.issuedByName
      : sale.lastEditedBy;
  const effEditedAt =
    versionOverride && versionOverride.version > 1
      ? versionOverride.issuedAtIso
      : sale.lastEditedAtIso;

  for (const l of wrapLine(tenant.name.toUpperCase(), W)) {
    lines.push({ text: centerLine(l, W), bold: true, size: 8.5 });
  }
  if (tenant.tagline) {
    for (const l of wrapLine(tenant.tagline, W)) {
      lines.push({ text: centerLine(l, W), size: 7 });
    }
  }
  if (tenant.address) {
    for (const l of wrapLine(tenant.address, W)) {
      lines.push({ text: centerLine(l, W), size: 7 });
    }
  }
  if (tenant.phone) {
    lines.push({ text: centerLine(`TEL: ${tenant.phone}`, W), size: 7 });
  }
  lines.push({ text: dsep, size: 7.5 });
  const headerTitle =
    sale.approvalStatus === 'pending_approval'
      ? '*** PROVISIONAL RECEIPT ***'
      : sale.approvalStatus === 'rejected'
        ? '*** REJECTED SALE RECORD ***'
        : sale.approvalStatus === 'cancelled' || sale.status === 'cancelled'
          ? '*** CANCELLED SALE RECORD ***'
          : effVersion > 1
            ? `*** REVISED RECEIPT (REV #${effVersion}) ***`
            : '*** SALES RECEIPT ***';
  lines.push({ text: centerLine(headerTitle, W), bold: true, size: 8 });
  if (effVersionStatus === 'superseded') {
    lines.push({ text: centerLine('[SUPERSEDED - REPLACED BY NEWER REV]', W), bold: true, size: 7.2 });
  }
  if (sale.approvalStatus) {
    const statusBanner =
      sale.approvalStatus === 'pending_approval'
        ? '[PENDING APPROVAL - NOT CONFIRMED]'
        : sale.approvalStatus === 'approved'
          ? '[STATUS: APPROVED / CONFIRMED]'
          : sale.approvalStatus === 'rejected'
            ? '[STATUS: REJECTED - NOT VALID]'
            : '[STATUS: CANCELLED - VOID]';
    lines.push({ text: centerLine(statusBanner, W), bold: true, size: 7.2 });
  }
  lines.push({ text: sep, size: 7.5 });
  lines.push({ text: padPair('RECEIPT NO:', effReceiptNo, W), bold: true, size: 7.5 });
  if (effOriginalNo && effOriginalNo !== effReceiptNo) {
    lines.push({ text: padPair('ORIGINAL REF:', effOriginalNo, W), size: 7.2 });
  }
  if (effVersion > 1) {
    lines.push({
      text: padPair('REVISION:', `v${effVersion} (${effVersionStatus.toUpperCase()})`, W),
      size: 7.2,
    });
  }
  if (sale.id) {
    lines.push({ text: padPair('TXN ID:', sale.id.slice(0, 22), W), size: 7.2 });
  }
  lines.push({ text: padPair('DATE:', sale.saleDate, W), size: 7.5 });
  lines.push({ text: padPair('CUSTOMER:', effCustomerName, W), size: 7.5 });
  if (effCustomerPhone) {
    lines.push({ text: padPair('PHONE:', effCustomerPhone, W), size: 7.5 });
  }
  lines.push({
    text: padPair('SERVED BY:', sale.posOperatorName || sale.soldByName || 'Staff', W),
    size: 7.5,
  });
  if (sale.approvedByName && sale.approvalStatus === 'approved') {
    lines.push({ text: padPair('APPROVED BY:', sale.approvedByName, W), size: 7.2 });
  }
  if (effEditorName) {
    lines.push({ text: padPair('EDITED BY:', effEditorName, W), size: 7.2 });
  }
  if (effEditedAt) {
    lines.push({ text: padPair('REVISED AT:', effEditedAt.replace('T', ' ').slice(0, 16), W), size: 7.2 });
  }
  lines.push({ text: sep, size: 7.5 });
  lines.push({ text: padPair('ITEM / QTY x PRICE', 'AMOUNT', W), bold: true, size: 7.5 });
  lines.push({ text: sep, size: 7.5 });

  if (effItemsDesc && effItems.length <= 1 && effItems[0]?.sku === 'HIST') {
    for (const wrapped of wrapLine(effItemsDesc, W)) {
      lines.push({ text: wrapped, size: 7.5 });
    }
  } else {
    for (const item of effItems) {
      for (const wrapped of wrapLine(item.name, W)) {
        lines.push({ text: wrapped, bold: true, size: 7.5 });
      }
      lines.push({
        text: padPair(`  ${item.qty} x ${formatMoney(item.unitPrice, cur)}`, formatMoney(item.total, cur), W),
        size: 7.2,
      });
    }
  }

  lines.push({ text: sep, size: 7.5 });
  lines.push({ text: padPair('SUBTOTAL', formatMoney(effSubtotal, cur), W), size: 7.5 });
  if (effDiscount > 0) {
    lines.push({ text: padPair('DISCOUNT', `-${formatMoney(effDiscount, cur)}`, W), size: 7.5 });
  }
  if (effVatEnabled && (effVatAmount || 0) > 0) {
    const modeLabel = effVatMode === 'inclusive' ? 'INCL' : 'EXCL';
    lines.push({
      text: padPair(`VAT (${effVatRate || 18}% ${modeLabel})`, formatMoney(effVatAmount || 0, cur), W),
      size: 7.5,
    });
  }
  lines.push({ text: dsep, size: 7.5 });
  lines.push({ text: padPair('TOTAL', formatMoney(effTotal, cur), W), bold: true, size: 8.5 });
  lines.push({ text: sep, size: 7.5 });
  lines.push({
    text: padPair('PAYMENT', effMethod.replace('_', ' ').toUpperCase(), W),
    size: 7.5,
  });
  lines.push({ text: padPair('AMOUNT PAID', formatMoney(effPaid, cur), W), size: 7.5 });
  lines.push({
    text: padPair('BALANCE', effBalance > 0 ? formatMoney(effBalance, cur) : 'PAID IN FULL', W),
    bold: true,
    size: 7.5,
  });
  if ((sale.refundAmount || 0) > 0) {
    lines.push({
      text: padPair('REFUNDED', `-${formatMoney(sale.refundAmount || 0, cur)}`, W),
      bold: true,
      size: 7.5,
    });
  }

  if (sale.rejectionReason) {
    lines.push({ text: sep, size: 7.5 });
    for (const wrapped of wrapLine(`REJECTION REASON: ${sale.rejectionReason}`, W)) {
      lines.push({ text: wrapped, bold: true, size: 7 });
    }
  }

  if (effNotes) {
    lines.push({ text: sep, size: 7.5 });
    for (const wrapped of wrapLine(`NOTE: ${effNotes}`, W)) {
      lines.push({ text: wrapped, size: 7 });
    }
  }

  lines.push({ text: sep, size: 7.5 });
  for (const l of wrapLine(settings?.receiptFooter || 'Thank you for your business!', W)) {
    lines.push({ text: centerLine(l, W), bold: true, size: 7.2 });
  }
  lines.push({ text: sep, size: 7 });
  for (const wrapped of wrapLine(NON_TRA_RECEIPT_DISCLAIMER_EN, W)) {
    lines.push({ text: centerLine(wrapped, W), size: 6.5 });
  }
  lines.push({ text: centerLine('*** END OF RECEIPT ***', W), size: 6.5 });

  return renderThermalLinesToPdfBlob(lines, 226);
}

export function downloadSaleReceiptPdf(
  sale: Sale,
  tenant: Tenant,
  settings: TenantSettings | null,
  customerPhone?: string,
  versionOverride?: SaleReceiptVersion | null
): void {
  const blob = buildSaleReceiptPdfBlob(sale, tenant, settings, customerPhone, versionOverride);
  const safeRcp = (versionOverride?.receiptNumber || sale.receiptNumber).replace(/[^A-Za-z0-9_-]/g, '_');
  triggerPdfDownload(blob, `Thermal_Receipt_${safeRcp}.pdf`);
}

/**
 * Generates a PDF 1.4 Proforma Invoice, Official Invoice, or Final Receipt.
 * Always shows optional 18% VAT breakdown when enabled and explicit non-TRA disclaimer.
 */
export function buildBillingDocumentPdfBlob(
  docItem: BillingDocument,
  tenant: Tenant,
  settings: TenantSettings | null
): Blob {
  if (docItem.docType === 'receipt') {
    const syntheticSale = {
      id: docItem.id,
      tenantId: docItem.tenantId,
      receiptNumber: docItem.docNumber,
      customerId: docItem.customerId,
      customerName: docItem.customerName,
      customerPhone: docItem.customerPhone,
      items: docItem.items.map((it) => ({
        productId: it.productId || '',
        sku: it.sku || '',
        name: it.name,
        qty: it.qty,
        unitPrice: it.unitPrice,
        costPrice: 0,
        total: it.total,
      })),
      subtotal: docItem.subtotal,
      discount: docItem.discount,
      vatEnabled: docItem.vatEnabled,
      vatMode: docItem.vatMode,
      vatRate: docItem.vatRate,
      vatAmount: docItem.vatAmount,
      totalAmount: docItem.totalAmount,
      amountPaid: docItem.amountPaid,
      balanceDue: docItem.balanceDue,
      costOfGoods: 0,
      paymentMethod: (docItem.payments?.[0]?.method as Sale['paymentMethod']) || 'cash',
      paymentStatus: docItem.balanceDue > 0 ? 'partial' : 'paid',
      status: 'completed',
      soldByUid: docItem.createdByUid,
      soldByName: docItem.createdByName,
      notes: docItem.notes,
      saleDate: docItem.issueDate,
      createdAt: docItem.createdAt,
      updatedAt: docItem.updatedAt,
    } as Sale;
    return buildSaleReceiptPdfBlob(syntheticSale, tenant, settings, docItem.customerPhone);
  }

  const cur = tenant.currency || 'TZS';
  const lines: PdfLine[] = [];

  const titleLabel =
    docItem.docType === 'proforma'
      ? 'PROFORMA INVOICE (NON-SALE QUOTATION)'
      : 'OFFICIAL INVOICE';

  lines.push({ text: tenant.name.toUpperCase(), bold: true, size: 15 });
  if (tenant.tagline) lines.push({ text: tenant.tagline, size: 9 });
  const contactLine = [tenant.phone, tenant.email, tenant.address].filter(Boolean).join(' | ');
  if (contactLine) {
    for (const wrapped of wrapLine(contactLine, 76)) {
      lines.push({ text: wrapped, size: 9 });
    }
  }
  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: titleLabel, bold: true, size: 12 });
  lines.push({ text: `Document No : ${docItem.docNumber}`, bold: true, size: 10 });
  lines.push({ text: `Status      : ${docItem.status.replace('_', ' ').toUpperCase()}`, size: 10 });
  lines.push({ text: `Issue Date  : ${docItem.issueDate}`, size: 10 });
  if (docItem.docType === 'proforma' && docItem.validUntil) {
    lines.push({ text: `Valid Until : ${docItem.validUntil}`, size: 10 });
  }
  if (docItem.docType === 'invoice' && docItem.dueDate) {
    lines.push({ text: `Due Date    : ${docItem.dueDate}`, size: 10 });
  }
  lines.push({ text: `Customer    : ${docItem.customerName}`, size: 10 });
  if (docItem.customerPhone) lines.push({ text: `Phone       : ${docItem.customerPhone}`, size: 10 });
  if (docItem.customerAddress) lines.push({ text: `Address     : ${docItem.customerAddress}`, size: 10 });

  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: 'ITEMIZED DETAILS', bold: true, size: 10 });
  for (const item of docItem.items) {
    const rowText = `${item.name}  x${item.qty}  @ ${formatMoney(item.unitPrice, cur)}  =  ${formatMoney(item.total, cur)}`;
    for (const wrapped of wrapLine(rowText, 74)) {
      lines.push({ text: wrapped, size: 9, indent: 6 });
    }
  }

  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: `Subtotal       : ${formatMoney(docItem.subtotal, cur)}`, size: 10 });
  if (docItem.discount > 0) {
    lines.push({ text: `Discount       : -${formatMoney(docItem.discount, cur)}`, size: 10 });
  }
  if (docItem.vatEnabled && docItem.vatAmount > 0) {
    const modeLabel = docItem.vatMode === 'inclusive' ? 'inclusive' : 'exclusive';
    lines.push({
      text: `VAT (${docItem.vatRate}% ${modeLabel}): ${formatMoney(docItem.vatAmount, cur)}`,
      size: 10,
    });
  } else {
    lines.push({ text: 'VAT            : Not Applied (0%)', size: 9 });
  }
  lines.push({ text: `GRAND TOTAL    : ${formatMoney(docItem.totalAmount, cur)}`, bold: true, size: 11 });

  if (docItem.docType !== 'proforma') {
    lines.push({ text: `Amount Paid    : ${formatMoney(docItem.amountPaid, cur)}`, size: 10 });
    lines.push({
      text: `Balance Due    : ${docItem.balanceDue > 0 ? formatMoney(docItem.balanceDue, cur) : 'PAID IN FULL'}`,
      bold: docItem.balanceDue > 0,
      size: 10,
    });
  } else {
    lines.push({
      text: 'Note: This Proforma Invoice is a quotation and does NOT represent a completed sale or payment.',
      size: 9,
    });
  }

  if (docItem.paymentInstructions) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    lines.push({ text: 'PAYMENT INSTRUCTIONS', bold: true, size: 10 });
    for (const wrapped of wrapLine(docItem.paymentInstructions, 74)) {
      lines.push({ text: wrapped, size: 9, indent: 4 });
    }
  }

  if (Array.isArray(docItem.payments) && docItem.payments.length > 0) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    lines.push({ text: 'RECORDED PAYMENTS', bold: true, size: 10 });
    for (const p of docItem.payments) {
      lines.push({
        text: `${p.paidDate} | ${p.method.replace('_', ' ').toUpperCase()} | ${formatMoney(p.amount, cur)} | Ref: ${p.reference}`,
        size: 9,
        indent: 4,
      });
    }
  }

  if (docItem.notes) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    for (const wrapped of wrapLine(`Notes: ${docItem.notes}`, 74)) {
      lines.push({ text: wrapped, size: 9 });
    }
  }

  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: settings?.receiptFooter || 'Thank you for doing business with us.', size: 9 });
  for (const wrapped of wrapLine(`DISCLAIMER: ${NON_TRA_RECEIPT_DISCLAIMER_EN}`, 76)) {
    lines.push({ text: wrapped, size: 8 });
  }

  return renderLinesToPdfBlob(lines);
}

export function downloadBillingDocumentPdf(
  docItem: BillingDocument,
  tenant: Tenant,
  settings: TenantSettings | null
): void {
  const blob = buildBillingDocumentPdfBlob(docItem, tenant, settings);
  const safeNum = docItem.docNumber.replace(/[^A-Za-z0-9_-]/g, '_');
  const prefix = docItem.docType === 'proforma' ? 'Proforma' : docItem.docType === 'invoice' ? 'Invoice' : 'Receipt';
  triggerPdfDownload(blob, `${prefix}_${safeNum}.pdf`);
}

/**
 * Generates a reconciled Customer Debt Statement PDF detailing sales, allocated repayments,
 * advance credits, adjustments, and outstanding balance.
 */
export function buildCustomerDebtStatementPdfBlob(
  ledger: CustomerDebtLedgerEntry,
  tenant: Tenant
): Blob {
  const cur = tenant.currency || 'TZS';
  const lines: PdfLine[] = [];

  lines.push({ text: tenant.name.toUpperCase(), bold: true, size: 15 });
  const contactLine = [tenant.phone, tenant.address].filter(Boolean).join(' | ');
  if (contactLine) lines.push({ text: contactLine, size: 9 });
  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: 'CUSTOMER ACCOUNT & DEBT STATEMENT', bold: true, size: 12 });
  lines.push({ text: `Customer         : ${ledger.customerName}`, bold: true, size: 10 });
  if (ledger.customerPhone) lines.push({ text: `Phone            : ${ledger.customerPhone}`, size: 10 });
  lines.push({ text: `Statement Date   : ${new Date().toISOString().slice(0, 10)}`, size: 10 });
  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: 'ACCOUNT SUMMARY', bold: true, size: 10 });
  lines.push({ text: `Total Sales (${ledger.totalSalesCount})    : ${formatMoney(ledger.totalSalesAmount, cur)}`, size: 10 });
  lines.push({ text: `Paid at Sale       : ${formatMoney(ledger.paidAtSale, cur)}`, size: 10 });
  lines.push({ text: `Debt Repayments    : ${formatMoney(ledger.debtRepayments, cur)}`, size: 10 });
  if (ledger.advanceCreditBalance > 0) {
    lines.push({ text: `Advance Credit     : ${formatMoney(ledger.advanceCreditBalance, cur)}`, size: 10 });
  }
  if (ledger.approvedAdjustments > 0) {
    lines.push({ text: `Approved Adjust.   : ${formatMoney(ledger.approvedAdjustments, cur)}`, size: 10 });
  }
  lines.push({
    text: `OUTSTANDING DEBT   : ${formatMoney(ledger.outstandingBalance, cur)}`,
    bold: true,
    size: 11,
  });

  if (ledger.debts.length > 0) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    lines.push({ text: 'DEBT ACCOUNTS & CREDIT INVOICES', bold: true, size: 10 });
    for (const d of ledger.debts) {
      const row = `Due ${d.dueDate || 'N/A'} | Orig ${formatMoney(d.originalAmount, cur)} | Paid ${formatMoney(d.amountPaid, cur)} | Bal ${formatMoney(d.balance, cur)} | ${d.status.toUpperCase()}`;
      for (const wrapped of wrapLine(row, 74)) {
        lines.push({ text: wrapped, size: 9, indent: 4 });
      }
      if (d.notes) {
        for (const wrapped of wrapLine(`  Ref: ${d.notes}`, 72)) {
          lines.push({ text: wrapped, size: 8, indent: 6 });
        }
      }
    }
  }

  if (ledger.payments.length > 0) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    lines.push({ text: 'ALLOCATED PAYMENT HISTORY', bold: true, size: 10 });
    for (const p of ledger.payments) {
      const purpose = (p.purpose || p.source || 'previous_debt').replace(/_/g, ' ');
      const dateStr = p.paidDate || p.createdAt?.toDate?.()?.toISOString?.()?.slice(0, 10) || 'N/A';
      const row = `${dateStr} | ${purpose.toUpperCase()} | ${formatMoney(p.amount, cur)} | ${p.paymentMethod.replace('_', ' ')} | ${p.reference || '-'}`;
      for (const wrapped of wrapLine(row, 74)) {
        lines.push({ text: wrapped, size: 9, indent: 4 });
      }
    }
  }

  if (ledger.flags.length > 0) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    lines.push({ text: 'RECONCILIATION NOTES FOR REVIEW', bold: true, size: 10 });
    for (const flag of ledger.flags) {
      for (const wrapped of wrapLine(`- ${flag}`, 74)) {
        lines.push({ text: wrapped, size: 8, indent: 4 });
      }
    }
  }

  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: `Generated by FertiCare ERP for ${tenant.name}.`, size: 8 });

  return renderLinesToPdfBlob(lines);
}

export function downloadCustomerDebtStatementPdf(
  ledger: CustomerDebtLedgerEntry,
  tenant: Tenant
): void {
  const blob = buildCustomerDebtStatementPdfBlob(ledger, tenant);
  const safeName = ledger.customerName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
  triggerPdfDownload(blob, `Debt_Statement_${safeName}_${new Date().toISOString().slice(0, 10)}.pdf`);
}
