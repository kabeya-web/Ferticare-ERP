import { formatMoney } from './format';
import { SALE_STATUS_LABELS, type Sale, type Tenant, type TenantSettings } from '../types/erp';

function escapePdfText(text: string): string {
  // Clean non-ASCII to printable ASCII and escape PDF string delimiters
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

/**
 * Generates a clean, valid single-page PDF 1.4 Customer Receipt without external dependencies
 * or popups. Strictly customer-safe: NEVER includes buying prices, cost of goods, or profit.
 */
export function buildSaleReceiptPdfBlob(
  sale: Sale,
  tenant: Tenant,
  settings: TenantSettings | null,
  customerPhone?: string
): Blob {
  const cur = tenant.currency || 'TZS';
  const lines: Array<{ text: string; bold?: boolean; size?: number; indent?: number }> = [];

  lines.push({ text: tenant.name.toUpperCase(), bold: true, size: 15 });
  if (tenant.tagline) lines.push({ text: tenant.tagline, size: 9 });
  const contactLine = [tenant.phone, tenant.address].filter(Boolean).join(' | ');
  if (contactLine) lines.push({ text: contactLine, size: 9 });
  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: 'OFFICIAL SALES RECEIPT', bold: true, size: 12 });
  lines.push({ text: `Receipt No : ${sale.receiptNumber}`, bold: true, size: 10 });
  lines.push({ text: `Date       : ${sale.saleDate}`, size: 10 });
  lines.push({ text: `Customer   : ${sale.customerName}${customerPhone ? ` (${customerPhone})` : ''}`, size: 10 });
  lines.push({ text: `Status     : ${SALE_STATUS_LABELS[sale.status] || sale.status}`, size: 10 });
  if (sale.fulfilmentType || sale.deliveryInfo) {
    lines.push({
      text: `Fulfilment : ${sale.fulfilmentType === 'delivery' ? 'Delivery' : 'Collection'}${sale.deliveryInfo ? ` - ${sale.deliveryInfo}` : ''}`,
      size: 10,
    });
  }
  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: 'ITEMS PURCHASED', bold: true, size: 10 });

  if (sale.itemsDescription && sale.items.length <= 1 && sale.items[0]?.sku === 'HIST') {
    for (const wrapped of wrapLine(sale.itemsDescription, 72)) {
      lines.push({ text: wrapped, size: 9, indent: 6 });
    }
    lines.push({ text: `Total Amount: ${formatMoney(sale.totalAmount, cur)}`, bold: true, size: 10, indent: 6 });
  } else {
    for (const item of sale.items) {
      const label = `${item.name}  x${item.qty}  @ ${formatMoney(item.unitPrice, cur)}  =  ${formatMoney(item.total, cur)}`;
      for (const wrapped of wrapLine(label, 74)) {
        lines.push({ text: wrapped, size: 9, indent: 6 });
      }
    }
  }

  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: `Subtotal       : ${formatMoney(sale.subtotal, cur)}`, size: 10 });
  if (sale.discount > 0) {
    lines.push({ text: `Discount       : -${formatMoney(sale.discount, cur)}`, size: 10 });
  }
  lines.push({ text: `TOTAL          : ${formatMoney(sale.totalAmount, cur)}`, bold: true, size: 11 });
  lines.push({ text: `Amount Paid    : ${formatMoney(sale.amountPaid, cur)}`, size: 10 });
  lines.push({
    text: `Balance Due    : ${sale.balanceDue > 0 ? formatMoney(sale.balanceDue, cur) : 'PAID IN FULL'}`,
    bold: sale.balanceDue > 0,
    size: 10,
  });

  if (Array.isArray(sale.payments) && sale.payments.length > 0) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    lines.push({ text: 'PAYMENT HISTORY', bold: true, size: 10 });
    for (const p of sale.payments.slice(0, 8)) {
      lines.push({
        text: `${p.paidAt.slice(0, 10)} | ${p.method.replace('_', ' ').toUpperCase()} | ${formatMoney(p.amount, cur)} | Ref: ${p.reference}`,
        size: 9,
        indent: 6,
      });
    }
  }

  if (sale.notes) {
    lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
    for (const wrapped of wrapLine(`Notes: ${sale.notes}`, 74)) {
      lines.push({ text: wrapped, size: 9 });
    }
  }

  lines.push({ text: '--------------------------------------------------------------------------', size: 9 });
  lines.push({ text: settings?.receiptFooter || 'Thank you for choosing us.', size: 9 });

  // Build PDF content stream (A4: 595 x 842 pt)
  let y = 795;
  const streamOps: string[] = [];
  for (const row of lines) {
    if (y < 48) break;
    const font = row.bold ? '/F2' : '/F1';
    const size = row.size || 10;
    const x = 48 + (row.indent || 0);
    streamOps.push(`BT ${font} ${size} Tf ${x} ${y} Td (${escapePdfText(row.text)}) Tj ET`);
    y -= size + 5;
  }
  const streamBody = streamOps.join('\n');

  const objects: string[] = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj',
    `6 0 obj << /Length ${streamBody.length} >> stream\n${streamBody}\nendstream endobj`,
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

export function downloadSaleReceiptPdf(
  sale: Sale,
  tenant: Tenant,
  settings: TenantSettings | null,
  customerPhone?: string
): void {
  const blob = buildSaleReceiptPdfBlob(sale, tenant, settings, customerPhone);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeRcp = sale.receiptNumber.replace(/[^A-Za-z0-9_-]/g, '_');
  a.download = `Receipt_${safeRcp}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
