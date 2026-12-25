import * as XLSX from 'xlsx';
import { parseExcelDate, parseExcelOrCsvBuffer, parseNumericCell } from './excelImportEngine';
import { OFFICIAL_2026_REFERENCE } from './reconciliationEngine';
import { todayIsoDate } from './format';
import type { PaymentMethod, Sale, SaleStatus } from '../types/erp';

export type HistoricalReviewFlag =
  | 'DUPLICATE_RECEIPT_IN_FILE'
  | 'DUPLICATE_RECEIPT_EXISTING'
  | 'MISSING_RECEIPT'
  | 'INVALID_DATE'
  | 'GENERIC_CUSTOMER'
  | 'BLANK_STATUS'
  | 'INVALID_AMOUNT'
  | 'MISSING_PAYMENT_ALLOCATION'
  | 'INCONSISTENT_BALANCE'
  | 'UNUSUAL_RECEIPT_DATE_PATTERN'
  | 'PROFIT_INCONSISTENCY'
  | 'AGGREGATE_ITEMS_ONLY';

export const REVIEW_FLAG_LABELS: Record<HistoricalReviewFlag, string> = {
  DUPLICATE_RECEIPT_IN_FILE: 'Duplicate receipt number inside import source',
  DUPLICATE_RECEIPT_EXISTING: 'Receipt already exists in shop sales',
  MISSING_RECEIPT: 'Missing receipt number (auto-tagged for review)',
  INVALID_DATE: 'Unparseable or missing transaction date',
  GENERIC_CUSTOMER: 'Generic/incomplete customer label preserved as-is',
  BLANK_STATUS: 'Blank status preserved as Unspecified',
  INVALID_AMOUNT: 'Missing or negative total amount',
  MISSING_PAYMENT_ALLOCATION: 'Payment allocation inferred from Total − Balance',
  INCONSISTENT_BALANCE: 'Balance exceeds Total or is negative',
  UNUSUAL_RECEIPT_DATE_PATTERN: 'Receipt number date differs from transaction date',
  PROFIT_INCONSISTENCY: 'Profit exceeds Total or is zero on positive sale',
  AGGREGATE_ITEMS_ONLY: 'Comma-separated items preserved without unit breakdown',
};

export interface ParsedHistoricalSaleRow {
  rowNumber: number;
  sourceRecordId: string;
  saleDate: string;
  rawDate: string;
  receiptNumber: string;
  rawReceipt: string;
  customerName: string;
  itemsDescription: string;
  rawStatus: string;
  status: SaleStatus;
  totalAmount: number;
  balanceDue: number;
  amountPaid: number;
  profit: number;
  totalCost: number;
  paymentMethod: PaymentMethod;
  notes: string;
  reviewFlags: HistoricalReviewFlag[];
  isDuplicateExisting: boolean;
  isDuplicateInFile: boolean;
  isHardInvalid: boolean;
  needsReview: boolean;
}

export interface HistoricalSalesParseResult {
  totalSuppliedRows: number;
  rows: ParsedHistoricalSaleRow[];
  readyToImportCount: number;
  duplicateExistingCount: number;
  duplicateInFileCount: number;
  hardInvalidCount: number;
  needsReviewCount: number;
  totalImportedSalesPreview: number;
  totalImportedProfitPreview: number;
  totalPaymentsPreview: number;
  totalOutstandingBalancePreview: number;
  differencesVs2026: {
    transactionsDiff: number;
    salesDiff: number;
    profitDiff: number;
    paymentsDiff: number;
    outstandingDiff: number;
  };
}

export interface HistoricalSalesImportReport {
  generatedAt: string;
  tenantName: string;
  totalSuppliedRows: number;
  successfullyImportedCount: number;
  duplicateRecordsCount: number;
  failedCount: number;
  recordsRequiringReviewCount: number;
  totalImportedSales: number;
  totalImportedProfit: number;
  totalPaymentsReceived: number;
  outstandingBalances: number;
  differencesFromOfficial2026: {
    transactionsDiff: number;
    salesDiff: number;
    profitDiff: number;
    paymentsDiff: number;
    outstandingDiff: number;
  };
  flaggedRows: Array<{
    rowNumber: number;
    date: string;
    receipt: string;
    customer: string;
    total: number;
    balance: number;
    profit: number;
    flags: string[];
  }>;
}

// Deterministic, browser-safe FNV-1a 64-bit-like hash for repeatable idempotent imports
export function buildStableSourceRecordId(
  saleDate: string,
  receipt: string,
  customer: string,
  total: number,
  items: string
): string {
  const payload = [
    saleDate.trim(),
    receipt.trim().toUpperCase(),
    customer.trim().toLowerCase(),
    String(Math.round(total * 100)),
    items.trim().toLowerCase().slice(0, 120),
  ].join('|');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `hist_sale_${hex1}${hex2}`;
}

export function normalizeHistoricalStatus(raw: string): { status: SaleStatus; wasBlank: boolean } {
  const clean = (raw || '').trim();
  if (!clean || clean === '-' || clean === '—' || /^n\/?a$/i.test(clean)) {
    return { status: 'unspecified', wasBlank: true };
  }
  const low = clean.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
  if (low === 'unspecified') return { status: 'unspecified', wasBlank: true };
  if (low === 'pending') return { status: 'pending', wasBlank: false };
  if (low === 'confirmed') return { status: 'confirmed', wasBlank: false };
  if (low === 'purchased' || low === 'paid') return { status: 'purchased', wasBlank: false };
  if (low.includes('ready') && low.includes('pickup')) return { status: 'ready_pickup', wasBlank: false };
  if (low.includes('ready') && low.includes('deliver')) return { status: 'ready_delivery', wasBlank: false };
  if (low === 'delivered') return { status: 'delivered', wasBlank: false };
  if (low === 'collected' || low === 'picked up') return { status: 'collected', wasBlank: false };
  if (low === 'completed' || low === 'complete') return { status: 'completed', wasBlank: false };
  if (low.includes('cancel') || low === 'void' || low === 'voided') return { status: 'cancelled', wasBlank: false };
  return { status: 'unspecified', wasBlank: false };
}

/**
 * Checks whether a receipt number embeds a date (YYYYMMDD, YYYY-MM-DD, or YYMMDD)
 * that does not match the displayed transaction date.
 */
export function hasUnusualReceiptDatePattern(receiptNumber: string, saleDate: string): boolean {
  if (!receiptNumber || !saleDate || saleDate.length < 10) return false;
  const isoDay = saleDate.slice(0, 10); // YYYY-MM-DD
  const compactDay = isoDay.replace(/-/g, ''); // YYYYMMDD

  // Match YYYY-MM-DD or YYYYMMDD inside receipt (e.g., TFC-20260314-01 or RCP-2026-03-14-002)
  const fullMatch = receiptNumber.match(/(20\d{2})[-/]?(\d{2})[-/]?(\d{2})/);
  if (fullMatch) {
    const embedded = `${fullMatch[1]}${fullMatch[2]}${fullMatch[3]}`;
    const m = Number(fullMatch[2]);
    const d = Number(fullMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && embedded !== compactDay) {
      return true;
    }
  }
  return false;
}

function isGenericCustomerLabel(name: string): boolean {
  const low = (name || '').trim().toLowerCase();
  if (!low) return true;
  return /^(customer|costomer|deleted\s*customer|walk[-\s]*in|unknown|guest|n\/a|-|—)$/.test(low);
}

/**
 * Parses raw pasted text (TSV from Excel/Google Sheets, Markdown pipe tables, or CSV)
 * into header + row objects compatible with the historical validator.
 */
export function parsePastedHistoricalSalesText(rawText: string): {
  headers: string[];
  rows: Array<Record<string, unknown>>;
} {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    throw new Error('Paste at least one historical sales row.');
  }

  // Detect delimiter: pipe-separated markdown table vs tab-separated vs CSV
  const firstLine = lines[0];
  let matrix: string[][] = [];

  if (firstLine.includes('|') && firstLine.split('|').length >= 5) {
    for (const line of lines) {
      // Skip markdown divider rows like |---|---|---|
      if (/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(line)) continue;
      const cells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      matrix.push(cells);
    }
  } else if (firstLine.includes('\t')) {
    matrix = lines.map((line) => line.split('\t').map((c) => c.trim()));
  } else {
    // Parse CSV cleanly using XLSX
    const wb = XLSX.read(rawText, { type: 'string', raw: false });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rawMat = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
    matrix = rawMat.map((r) => r.map((c) => String(c ?? '').trim()));
  }

  if (matrix.length === 0) {
    throw new Error('No readable rows found in the pasted text.');
  }

  // Detect whether row 0 is a header row or data row
  const row0Lower = matrix[0].map((c) => c.toLowerCase());
  const looksLikeHeader =
    row0Lower.some((c) => c.includes('date')) &&
    (row0Lower.some((c) => c.includes('receipt')) ||
      row0Lower.some((c) => c.includes('customer')) ||
      row0Lower.some((c) => c.includes('total')));

  const defaultHeaders = ['Date', 'Receipt', 'Customer', 'Items', 'Status', 'Total', 'Balance', 'Profit'];
  const headers = looksLikeHeader ? matrix[0] : defaultHeaders.slice(0, Math.max(matrix[0].length, 8));
  const dataStart = looksLikeHeader ? 1 : 0;

  const rows: Array<Record<string, unknown>> = [];
  for (let i = dataStart; i < matrix.length; i++) {
    const cells = matrix[i];
    if (!cells.some((c) => c !== '')) continue;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = cells[c] ?? '';
    }
    rows.push(obj);
  }
  return { headers, rows };
}

export function parseHistoricalSalesFile(
  buffer: ArrayBuffer,
  fileName: string
): { headers: string[]; rows: Array<Record<string, unknown>> } {
  return parseExcelOrCsvBuffer(buffer, fileName);
}

function getFieldLoose(row: Record<string, unknown>, candidates: string[]): unknown {
  for (const cand of candidates) {
    if (cand in row && row[cand] !== undefined) return row[cand];
  }
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const low = cand.toLowerCase();
    const hit = keys.find((k) => k.trim().toLowerCase() === low);
    if (hit) return row[hit];
  }
  return '';
}

export function validateHistoricalSalesRows(
  rows: Array<Record<string, unknown>>,
  existingSales: Sale[]
): HistoricalSalesParseResult {
  const existingSourceIds = new Set(
    existingSales.map((s) => (s.sourceRecordId || '').trim().toLowerCase()).filter(Boolean)
  );
  const existingReceipts = new Set(
    existingSales
      .filter((s) => s.status !== 'cancelled')
      .map((s) => (s.receiptNumber || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const seenSourceIds = new Set<string>();
  const seenReceiptsInFile = new Set<string>();
  const parsedRows: ParsedHistoricalSaleRow[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNumber = i + 1;
    const flags: HistoricalReviewFlag[] = [];

    const rawDateCell = getFieldLoose(row, ['Date', 'Sales Date', 'Sale Date', 'Transaction Date']);
    const rawDate = String(rawDateCell ?? '').trim();
    const parsedDate = parseExcelDate(rawDateCell);

    const rawReceipt = String(
      getFieldLoose(row, ['Receipt', 'Receipt Number', 'Receipt No', 'Invoice']) ?? ''
    ).trim();
    const rawCustomer = String(
      getFieldLoose(row, ['Customer', 'Customer Name', 'Client', 'Patient']) ?? ''
    ).trim();
    const rawItems = String(
      getFieldLoose(row, ['Items', 'Product', 'Products', 'Description', 'Items Purchased']) ?? ''
    ).trim();
    const rawStatus = String(getFieldLoose(row, ['Status', 'Order Status']) ?? '').trim();

    const rawTotal = parseNumericCell(
      getFieldLoose(row, ['Total', 'Total sales', 'Total Sales', 'Amount', 'Total Amount'])
    );
    const rawBalanceCell = getFieldLoose(row, ['Balance', 'Balance Due', 'Outstanding', 'Debt']);
    const rawBalanceStr = String(rawBalanceCell ?? '').trim();
    const parsedBalance = /^paid$/i.test(rawBalanceStr) ? 0 : parseNumericCell(rawBalanceCell);
    const rawProfit = parseNumericCell(getFieldLoose(row, ['Profit', 'Gross Profit']));
    const rawCost = parseNumericCell(getFieldLoose(row, ['Total cost', 'Total Cost', 'Cost']));
    const rawNotes = String(getFieldLoose(row, ['Notes', 'Note', 'Remarks']) ?? '').trim();
    const rawPayment = String(getFieldLoose(row, ['Payment', 'Payment Method', 'Method']) ?? '').trim();

    // 1. Date validation
    if (!parsedDate) {
      flags.push('INVALID_DATE');
    }
    const saleDate = parsedDate || todayIsoDate();

    // 2. Receipt preservation (never rewrite unusual receipt numbers!)
    const receiptNumber = rawReceipt || `MISSING-RCP-${rowNumber}`;
    if (!rawReceipt) {
      flags.push('MISSING_RECEIPT');
    } else if (parsedDate && hasUnusualReceiptDatePattern(rawReceipt, parsedDate)) {
      flags.push('UNUSUAL_RECEIPT_DATE_PATTERN');
    }

    // 3. Customer preservation (keep "Customer", "Costomer", "Deleted customer" verbatim!)
    const customerName = rawCustomer || 'Customer';
    if (isGenericCustomerLabel(rawCustomer)) {
      flags.push('GENERIC_CUSTOMER');
    }

    // 4. Status preservation (blank -> Unspecified without inventing a status!)
    const statusInfo = normalizeHistoricalStatus(rawStatus);
    if (statusInfo.wasBlank) {
      flags.push('BLANK_STATUS');
    }

    // 5. Amounts & Balance validation
    const totalAmount = rawTotal !== null && rawTotal >= 0 ? rawTotal : 0;
    const isHardInvalid = rawTotal === null || rawTotal < 0 || !parsedDate;
    if (rawTotal === null || rawTotal < 0) {
      flags.push('INVALID_AMOUNT');
    }

    let balanceDue = parsedBalance !== null ? parsedBalance : 0;
    if (parsedBalance !== null && (parsedBalance < 0 || parsedBalance > totalAmount + 0.01)) {
      flags.push('INCONSISTENT_BALANCE');
      balanceDue = Math.max(0, Math.min(totalAmount, parsedBalance));
    }
    if (!rawPayment && parsedBalance === null) {
      flags.push('MISSING_PAYMENT_ALLOCATION');
    }
    const amountPaid = Math.max(0, Math.round((totalAmount - balanceDue) * 100) / 100);

    // 6. Profit & Cost calculation (never invent unit prices)
    let profit = rawProfit !== null ? rawProfit : rawCost !== null ? totalAmount - rawCost : 0;
    let totalCost = rawCost !== null ? rawCost : Math.max(0, totalAmount - profit);
    if (rawProfit !== null && (rawProfit > totalAmount + 0.01 || (totalAmount > 0 && rawProfit === 0))) {
      flags.push('PROFIT_INCONSISTENCY');
    }
    if (totalCost < 0) totalCost = 0;

    // 7. Items description preservation
    const itemsDescription = rawItems || 'Historical items (unspecified)';
    if (itemsDescription.includes(',') || !getFieldLoose(row, ['Qty', 'Quantity'])) {
      flags.push('AGGREGATE_ITEMS_ONLY');
    }

    // 8. Stable Source Record ID & Duplicate checks (idempotent repeatable import)
    const sourceRecordId = buildStableSourceRecordId(
      saleDate,
      receiptNumber,
      customerName,
      totalAmount,
      itemsDescription
    );

    const lowerReceipt = rawReceipt.toLowerCase();
    const isDuplicateExisting =
      existingSourceIds.has(sourceRecordId.toLowerCase()) ||
      (Boolean(lowerReceipt) && existingReceipts.has(lowerReceipt));
    if (isDuplicateExisting) {
      flags.push('DUPLICATE_RECEIPT_EXISTING');
    }

    const isDuplicateInFile =
      seenSourceIds.has(sourceRecordId) ||
      (Boolean(lowerReceipt) && seenReceiptsInFile.has(lowerReceipt));
    if (isDuplicateInFile) {
      flags.push('DUPLICATE_RECEIPT_IN_FILE');
    }
    seenSourceIds.add(sourceRecordId);
    if (lowerReceipt) seenReceiptsInFile.add(lowerReceipt);

    // Payment method inference
    const payLow = rawPayment.toLowerCase();
    let paymentMethod: PaymentMethod = balanceDue >= totalAmount && totalAmount > 0 ? 'credit' : 'cash';
    if (/m-?pesa|tigo|airtel|halo|mobile|lipa/i.test(payLow)) paymentMethod = 'mobile_money';
    else if (/bank|crdb|nmb|transfer/i.test(payLow)) paymentMethod = 'bank_transfer';
    else if (/card|pos/i.test(payLow)) paymentMethod = 'card';

    const needsReview = flags.some((f) => f !== 'AGGREGATE_ITEMS_ONLY');

    parsedRows.push({
      rowNumber,
      sourceRecordId,
      saleDate,
      rawDate,
      receiptNumber,
      rawReceipt,
      customerName,
      itemsDescription,
      rawStatus,
      status: statusInfo.status,
      totalAmount,
      balanceDue,
      amountPaid,
      profit,
      totalCost,
      paymentMethod,
      notes: rawNotes,
      reviewFlags: flags,
      isDuplicateExisting,
      isDuplicateInFile,
      isHardInvalid,
      needsReview,
    });
  }

  const actionable = parsedRows.filter((r) => !r.isHardInvalid && !r.isDuplicateExisting && !r.isDuplicateInFile);
  const activeActionable = actionable.filter((r) => r.status !== 'cancelled');
  const totalImportedSalesPreview = activeActionable.reduce((a, r) => a + r.totalAmount, 0);
  const totalImportedProfitPreview = activeActionable.reduce((a, r) => a + r.profit, 0);
  const totalPaymentsPreview = activeActionable.reduce((a, r) => a + r.amountPaid, 0);
  const totalOutstandingBalancePreview = activeActionable.reduce((a, r) => a + r.balanceDue, 0);

  return {
    totalSuppliedRows: parsedRows.length,
    rows: parsedRows,
    readyToImportCount: actionable.length,
    duplicateExistingCount: parsedRows.filter((r) => r.isDuplicateExisting).length,
    duplicateInFileCount: parsedRows.filter((r) => r.isDuplicateInFile && !r.isDuplicateExisting).length,
    hardInvalidCount: parsedRows.filter((r) => r.isHardInvalid).length,
    needsReviewCount: parsedRows.filter((r) => r.needsReview).length,
    totalImportedSalesPreview,
    totalImportedProfitPreview,
    totalPaymentsPreview,
    totalOutstandingBalancePreview,
    differencesVs2026: {
      transactionsDiff: activeActionable.length - OFFICIAL_2026_REFERENCE.totalSalesCount,
      salesDiff: totalImportedSalesPreview - OFFICIAL_2026_REFERENCE.totalSalesAmount,
      profitDiff: totalImportedProfitPreview - OFFICIAL_2026_REFERENCE.totalProfitAmount,
      paymentsDiff: totalPaymentsPreview - OFFICIAL_2026_REFERENCE.paymentsReceivedAmount,
      outstandingDiff: totalOutstandingBalancePreview - OFFICIAL_2026_REFERENCE.outstandingDebtsAmount,
    },
  };
}

export function exportHistoricalImportReportExcel(report: HistoricalSalesImportReport): void {
  const wb = XLSX.utils.book_new();
  const summaryRows = [
    ['Metric', 'Value', 'Official 2026 Reference', 'Difference'],
    ['1. Total Supplied Transaction Rows', report.totalSuppliedRows, OFFICIAL_2026_REFERENCE.totalSalesCount, report.totalSuppliedRows - OFFICIAL_2026_REFERENCE.totalSalesCount],
    ['2. Total Successfully Imported Transactions', report.successfullyImportedCount, OFFICIAL_2026_REFERENCE.totalSalesCount, report.differencesFromOfficial2026.transactionsDiff],
    ['3. Duplicate Records Skipped', report.duplicateRecordsCount, 0, report.duplicateRecordsCount],
    ['4. Records Requiring Review', report.recordsRequiringReviewCount, 0, report.recordsRequiringReviewCount],
    ['5. Total Imported Sales (TZS)', report.totalImportedSales, OFFICIAL_2026_REFERENCE.totalSalesAmount, report.differencesFromOfficial2026.salesDiff],
    ['6. Total Imported Profit (TZS)', report.totalImportedProfit, OFFICIAL_2026_REFERENCE.totalProfitAmount, report.differencesFromOfficial2026.profitDiff],
    ['7. Total Payments Received (TZS)', report.totalPaymentsReceived, OFFICIAL_2026_REFERENCE.paymentsReceivedAmount, report.differencesFromOfficial2026.paymentsDiff],
    ['8. Outstanding Balances (TZS)', report.outstandingBalances, OFFICIAL_2026_REFERENCE.outstandingDebtsAmount, report.differencesFromOfficial2026.outstandingDiff],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 42 }, { wch: 18 }, { wch: 24 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Import Summary');

  const reviewRows =
    report.flaggedRows.length > 0
      ? report.flaggedRows.map((r) => ({
          'Row #': r.rowNumber,
          Date: r.date,
          Receipt: r.receipt,
          Customer: r.customer,
          Total: r.total,
          Balance: r.balance,
          Profit: r.profit,
          'Review Flags': r.flags.join(' | '),
        }))
      : [{ Notice: 'No rows flagged for review.' }];
  const wsReview = XLSX.utils.json_to_sheet(reviewRows);
  XLSX.utils.book_append_sheet(wb, wsReview, 'Records Requiring Review');

  const safeShop = report.tenantName.replace(/[^A-Za-z0-9_-]/g, '_');
  XLSX.writeFile(wb, `${safeShop}_Historical_Sales_Import_Report_${todayIsoDate()}.xlsx`);
}
