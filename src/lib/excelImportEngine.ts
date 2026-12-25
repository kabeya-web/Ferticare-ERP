import * as XLSX from 'xlsx';
import type {
  Customer,
  Expense,
  ExpensePaymentMethod,
  ImportTemplateType,
  PaymentMethod,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  Tenant,
} from '../types/erp';

import {
  downloadExtendedTemplate,
  EXTENDED_TEMPLATE_HEADERS,
  generateExtendedTemplateWorkbook,
  isRowMarkedAsExample,
  type ExtendedTemplateType,
} from './extendedImportTemplates';

export type CoreTemplateType = 'sales' | 'expenses' | 'products';

// =========================================================
// EXACT EXCEL TEMPLATE COLUMN DEFINITIONS (DO NOT REORDER)
// =========================================================

export const SALES_HEADERS = [
  'Sales Date',
  'Receipt',
  'Customer',
  'Product',
  'Qty',
  'Buy/unit',
  'Sell/unit',
  'Total cost',
  'Total sales',
  'Profit',
  'Payment',
] as const;

export const EXPENSES_HEADERS = [
  'Date',
  'Title',
  'Category',
  'Method',
  'Amount',
] as const;

export const PRODUCTS_HEADERS = [
  'PRODUCT',
  'CATEGORY',
  'SELLING',
  'BUYING',
  'STOCK',
  'VALUE',
] as const;

export const TEMPLATE_HEADERS: Record<ImportTemplateType, readonly string[]> = {
  sales: SALES_HEADERS,
  expenses: EXPENSES_HEADERS,
  products: PRODUCTS_HEADERS,
  payments: EXTENDED_TEMPLATE_HEADERS.payments,
  customers: EXTENDED_TEMPLATE_HEADERS.customers,
  follow_ups: EXTENDED_TEMPLATE_HEADERS.follow_ups,
  debts: EXTENDED_TEMPLATE_HEADERS.debts,
  orders: EXTENDED_TEMPLATE_HEADERS.orders,
  suppliers: EXTENDED_TEMPLATE_HEADERS.suppliers,
  staff: EXTENDED_TEMPLATE_HEADERS.staff,
};

export function isExtendedTemplate(t: ImportTemplateType): t is ExtendedTemplateType {
  return t !== 'sales' && t !== 'expenses' && t !== 'products';
}

export interface RowIssue {
  severity: 'error' | 'warning' | 'duplicate' | 'update';
  code: string;
  field?: string;
  message: string;
}

export interface ParsedSalesLine {
  rowNumber: number;
  date: string;
  receipt: string;
  customer: string;
  product: string;
  qty: number;
  buyUnit: number;
  sellUnit: number;
  uploadedTotalCost: number | null;
  uploadedTotalSales: number | null;
  uploadedProfit: number | null;
  calcTotalCost: number;
  calcTotalSales: number;
  calcProfit: number;
  paymentRaw: string;
  paymentMethod: PaymentMethod;
  /** Paid ratio / override parsed from Payment text (e.g. "Unpaid", "Credit", "Partial 20000") */
  paymentStatusHint: 'paid' | 'partial' | 'unpaid';
  explicitPaidAmount: number | null;
  hasDiscrepancy: boolean;
  issues: RowIssue[];
  status: 'valid' | 'warning' | 'duplicate' | 'invalid';
}

export interface GroupedSaleTransaction {
  receipt: string;
  date: string;
  customerName: string;
  existingCustomer: Customer | null;
  isNewCustomer: boolean;
  lines: ParsedSalesLine[];
  paymentRaw: string;
  paymentMethod: PaymentMethod;
  /** Totals using uploaded values (default: never silently alter) */
  uploadedTotalCost: number;
  uploadedTotalSales: number;
  uploadedProfit: number;
  /** Totals using recalculated Qty * Price */
  calcTotalCost: number;
  calcTotalSales: number;
  calcProfit: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  hasDiscrepancy: boolean;
  isDuplicate: boolean;
  isInvalid: boolean;
  issues: RowIssue[];
}

export interface SalesValidationResult {
  templateType: 'sales';
  headerErrors: string[];
  totalRows: number;
  rows: ParsedSalesLine[];
  groupedTransactions: GroupedSaleTransaction[];
  validTransactionCount: number;
  invalidRowCount: number;
  warningRowCount: number;
  duplicateTransactionCount: number;
  discrepancyRowCount: number;
  exampleSkippedCount: number;
  missingCustomers: string[];
  missingProducts: string[];
}

export interface ParsedExpenseRow {
  rowNumber: number;
  date: string;
  title: string;
  category: string;
  methodRaw: string;
  paymentMethod: ExpensePaymentMethod;
  amount: number;
  isNewCategory: boolean;
  issues: RowIssue[];
  status: 'valid' | 'warning' | 'duplicate' | 'invalid';
}

export interface ExpensesValidationResult {
  templateType: 'expenses';
  headerErrors: string[];
  totalRows: number;
  rows: ParsedExpenseRow[];
  validCount: number;
  invalidCount: number;
  warningCount: number;
  duplicateCount: number;
  exampleSkippedCount: number;
  newCategories: string[];
}

export interface ParsedProductRow {
  rowNumber: number;
  productName: string;
  category: string;
  sellingPrice: number;
  buyingPrice: number;
  stockQuantity: number;
  uploadedValue: number | null;
  calcValue: number;
  hasValueDiscrepancy: boolean;
  matchedProduct: Product | null;
  matchedExistingBuyingPrice: number;
  issues: RowIssue[];
  status: 'valid' | 'warning' | 'update' | 'duplicate' | 'invalid';
}

export interface ProductsValidationResult {
  templateType: 'products';
  headerErrors: string[];
  totalRows: number;
  rows: ParsedProductRow[];
  createCount: number;
  existingMatchCount: number;
  invalidCount: number;
  warningCount: number;
  duplicateInFileCount: number;
  discrepancyCount: number;
  exampleSkippedCount: number;
}

export type AnyValidationResult =
  | SalesValidationResult
  | ExpensesValidationResult
  | ProductsValidationResult;

// =========================================================
// PARSING UTILITIES (DATES, NUMBERS, PAYMENTS, HEADERS)
// =========================================================

export function parseNumericCell(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const cleaned = String(val)
    .trim()
    .replace(/^(TZS|TSH|USD|KES|UGX)\s*/i, '')
    .replace(/,/g, '')
    .replace(/\s+/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function parseExcelDate(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;

  // Handle JS Date objects (from cellDates: true)
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Handle Excel serial date numbers (e.g. 46016)
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y >= 1990 && parsed.y <= 2100) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }

  const raw = String(val).trim();
  if (!raw) return null;

  // Numeric string representing Excel serial
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 20000 && serial < 90000) {
      const parsed = XLSX.SSF.parse_date_code(serial);
      if (parsed && parsed.y >= 1990 && parsed.y <= 2100) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
  }

  // ISO YYYY-MM-DD (optionally with timestamp)
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // DD/MM/YYYY or DD-MM-YYYY (East Africa / standard format) or MM/DD/YYYY when day > 12
  const dmyMatch = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmyMatch) {
    let a = Number(dmyMatch[1]);
    let b = Number(dmyMatch[2]);
    let y = Number(dmyMatch[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    // Prefer DD/MM/YYYY unless second token > 12 (then MM/DD/YYYY)
    let d = a;
    let m = b;
    if (b > 12 && a <= 12) {
      m = a;
      d = b;
    }
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // Named month strings like "25 Dec 2026" or "Dec 25, 2026"
  const parsedMs = Date.parse(raw);
  if (!Number.isNaN(parsedMs)) {
    const dt = new Date(parsedMs);
    const y = dt.getFullYear();
    if (y >= 1990 && y <= 2100) {
      return `${y}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    }
  }

  return null;
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseSalesPayment(raw: string): {
  method: PaymentMethod;
  statusHint: 'paid' | 'partial' | 'unpaid';
  explicitPaidAmount: number | null;
} {
  const s = (raw || '').trim();
  const lower = s.toLowerCase();

  if (!lower) {
    return { method: 'cash', statusHint: 'paid', explicitPaidAmount: null };
  }

  const isExplicitUnpaid =
    /\b(unpaid|credit|debt|mkopo|not\s*paid|owing|pending\s*payment|due)\b/i.test(lower) &&
    !/\bpartial\b/i.test(lower);

  const isPartial = /\b(partial|deposit|advance|half)\b/i.test(lower);

  // Extract explicit numeric paid portion if written like "Partial 25000" or "Paid 15,000 / Balance 10,000"
  let explicitPaidAmount: number | null = null;
  if (isPartial) {
    const numMatch = s.match(/(?:paid|partial|deposit|cash|mpesa|m-pesa|bank)?\s*:?\s*([0-9][0-9,]*(?:\.\d+)?)/i);
    if (numMatch) {
      const parsed = Number(numMatch[1].replace(/,/g, ''));
      if (Number.isFinite(parsed) && parsed >= 0) explicitPaidAmount = parsed;
    }
  }

  let method: PaymentMethod = 'cash';
  if (isExplicitUnpaid) {
    method = 'credit';
  } else if (/m-?pesa|tigo|airtel|halo|mixx|yas|mobile|lipa|azam\s*pesa/i.test(lower)) {
    method = 'mobile_money';
  } else if (/bank|crdb|nmb|nbc|stanbic|absa|transfer|equity|dtb|exim/i.test(lower)) {
    method = 'bank_transfer';
  } else if (/card|visa|mastercard|pos/i.test(lower)) {
    method = 'card';
  } else if (/cash|fedha|taslimu/i.test(lower)) {
    method = 'cash';
  } else {
    method = 'other';
  }

  return {
    method,
    statusHint: isExplicitUnpaid ? 'unpaid' : isPartial ? 'partial' : 'paid',
    explicitPaidAmount,
  };
}

export function parseExpenseMethod(raw: string): ExpensePaymentMethod {
  const lower = (raw || '').trim().toLowerCase();
  if (!lower || /cash|taslimu|petty/i.test(lower)) return 'cash';
  if (/m-?pesa|tigo|airtel|halo|mixx|yas|mobile|lipa/i.test(lower)) return 'mobile_money';
  if (/bank|crdb|nmb|nbc|transfer|cheque|check|equity/i.test(lower)) return 'bank_transfer';
  if (/card|visa|mastercard/i.test(lower)) return 'card';
  return 'other';
}

export function validateExactHeaders(
  uploadedHeaders: string[],
  expectedHeaders: readonly string[],
  aliases?: Record<string, readonly string[]>
): string[] {
  const errors: string[] = [];
  const trimmed = uploadedHeaders.map((h) => String(h ?? '').trim());

  const matchesExpected = (actual: string, expected: string): boolean => {
    const low = actual.toLowerCase();
    if (low === expected.toLowerCase()) return true;
    const alts = aliases?.[expected] || [];
    return alts.some((a) => a.toLowerCase() === low);
  };

  const missing = expectedHeaders.filter(
    (exp) => !trimmed.some((h) => matchesExpected(h, exp))
  );
  if (missing.length > 0) {
    errors.push(`Missing required column(s): ${missing.join(', ')}`);
    return errors;
  }

  // Check column order (allowing declared aliases like "Sales Date" <-> "Date")
  const firstN = trimmed.slice(0, expectedHeaders.length);
  const orderMismatch: string[] = [];
  for (let i = 0; i < expectedHeaders.length; i++) {
    if (!matchesExpected(firstN[i] || '', expectedHeaders[i])) {
      orderMismatch.push(`Column ${i + 1}: expected "${expectedHeaders[i]}", found "${firstN[i] || '(empty)'}"`);
    }
  }
  if (orderMismatch.length > 0) {
    errors.push(
      `Column names/order should match the template (${expectedHeaders.join(' | ')}). Mismatch: ${orderMismatch.slice(0, 4).join('; ')} — Use Column Mapping below to map your columns.`
    );
  }
  return errors;
}

/**
 * Remaps parsed rows using a targetHeader -> sourceHeader map so users can import
 * Base44 or custom spreadsheets with renamed or reordered columns cleanly.
 */
export function applyColumnMapping(
  rows: Array<Record<string, unknown>>,
  targetHeaders: readonly string[],
  mapping: Record<string, string>
): { headers: string[]; rows: Array<Record<string, unknown>> } {
  const mappedHeaders = [...targetHeaders];
  const mappedRows = rows.map((raw) => {
    const out: Record<string, unknown> = {};
    for (const target of targetHeaders) {
      const sourceCol = mapping[target];
      if (sourceCol && sourceCol in raw) {
        out[target] = raw[sourceCol];
      } else if (target in raw) {
        out[target] = raw[target];
      } else {
        out[target] = '';
      }
    }
    return out;
  });
  return { headers: mappedHeaders, rows: mappedRows };
}

export function buildAutoColumnMapping(
  uploadedHeaders: string[],
  targetHeaders: readonly string[],
  aliases?: Record<string, readonly string[]>
): Record<string, string> {
  const map: Record<string, string> = {};
  const trimmed = uploadedHeaders.map((h) => String(h ?? '').trim());
  for (const target of targetHeaders) {
    const exact = trimmed.find((h) => h.toLowerCase() === target.toLowerCase());
    if (exact) {
      map[target] = exact;
      continue;
    }
    const alts = aliases?.[target] || [];
    const altMatch = trimmed.find((h) => alts.some((a) => a.toLowerCase() === h.toLowerCase()));
    if (altMatch) {
      map[target] = altMatch;
      continue;
    }
    // Soft normalized match (strip spaces/punctuation)
    const normTarget = target.toLowerCase().replace(/[^a-z0-9]/g, '');
    const soft = trimmed.find((h) => h.toLowerCase().replace(/[^a-z0-9]/g, '') === normTarget);
    if (soft) {
      map[target] = soft;
    }
  }
  return map;
}

// =========================================================
// FILE PARSER (.xlsx, .xls, .csv)
// =========================================================

export function parseExcelOrCsvBuffer(
  buffer: ArrayBuffer,
  fileName: string
): { headers: string[]; rows: Array<Record<string, unknown>> } {
  const lower = fileName.toLowerCase();
  let workbook: XLSX.WorkBook;

  if (lower.endsWith('.csv')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    workbook = XLSX.read(text, { type: 'string', raw: false });
  } else {
    workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded workbook contains no worksheets.');
  }
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length === 0) {
    throw new Error('The uploaded file is empty.');
  }

  const headerRow = (matrix[0] || []).map((cell) => String(cell ?? '').trim());
  // Trim trailing empty header columns
  while (headerRow.length > 0 && headerRow[headerRow.length - 1] === '') {
    headerRow.pop();
  }

  const rows: Array<Record<string, unknown>> = [];
  for (let r = 1; r < matrix.length; r++) {
    const rawRow = matrix[r] || [];
    const hasAnyValue = rawRow.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const record: Record<string, unknown> = {};
    for (let c = 0; c < headerRow.length; c++) {
      const key = headerRow[c];
      if (!key) continue;
      record[key] = rawRow[c] !== undefined ? rawRow[c] : '';
    }
    rows.push(record);
  }

  return { headers: headerRow, rows };
}

// =========================================================
// TEMPLATE GENERATORS (BLANK & EXAMPLES + INSTRUCTIONS)
// =========================================================

export function buildTemplateWorkbook(
  templateType: ImportTemplateType,
  includeExamples: boolean,
  tenantName = 'FertiCare Shop'
): XLSX.WorkBook {
  if (isExtendedTemplate(templateType)) {
    if (!includeExamples) {
      const wb = XLSX.utils.book_new();
      const headers = [...TEMPLATE_HEADERS[templateType]];
      const ws = XLSX.utils.aoa_to_sheet([headers]);
      ws['!cols'] = headers.map((h) => ({ wch: Math.max(16, h.length + 6) }));
      XLSX.utils.book_append_sheet(wb, ws, templateType.slice(0, 31));
      return wb;
    }
    return generateExtendedTemplateWorkbook(templateType, tenantName);
  }

  const wb = XLSX.utils.book_new();
  const headers = [...TEMPLATE_HEADERS[templateType]];

  let sheetName = 'Template';
  let dataRows: Array<Array<string | number>> = [headers];
  let colWidths: number[] = [];
  let instructionsRows: Array<Array<string>> = [];

  if (templateType === 'sales') {
    sheetName = 'Sales';
    colWidths = [14, 18, 28, 28, 8, 12, 12, 14, 14, 14, 18];
    if (includeExamples) {
      dataRows.push(
        ['2026-11-14', 'RCP-EX-1001', '[EXAMPLE] Amina Hassan', 'Folic Acid 5mg (30 tabs)', 2, 3000, 5000, 6000, 10000, 4000, 'Cash'],
        ['2026-11-14', 'RCP-EX-1001', '[EXAMPLE] Amina Hassan', 'Prenatal Multivitamin', 1, 22000, 35000, 22000, 35000, 13000, 'Cash'],
        ['2026-11-15', 'RCP-EX-1002', '[EXAMPLE] Neema Juma', 'CoQ10 100mg Fertility Support', 1, 45000, 65000, 45000, 65000, 20000, 'M-Pesa'],
        ['2026-11-16', 'RCP-EX-1003', '[EXAMPLE] Grace Mwakyusa', 'Myo-Inositol Plus', 1, 50000, 75000, 50000, 75000, 25000, 'Unpaid']
      );
    }
    instructionsRows = [
      ['FertiCare ERP — Sales Excel Import Guide'],
      ['NOTE: Rows containing [EXAMPLE] are automatically excluded during import unless explicitly opted in.'],
      [''],
      ['Column', 'Required', 'Description & Rules'],
      ['Sales Date', 'Yes', 'Original transaction date (YYYY-MM-DD or DD/MM/YYYY). Legacy header "Date" is also accepted.'],
      ['Receipt', 'Yes', 'Original receipt number. Multiple product rows with the same Receipt are grouped into ONE transaction.'],
      ['Customer', 'Yes', 'Customer full name. Unmatched customers can be reviewed and created automatically during import.'],
      ['Product', 'Yes', 'Product name sold on this line.'],
      ['Qty', 'Yes', 'Positive numeric quantity sold.'],
      ['Buy/unit', 'Yes', 'Historical buying cost per unit at time of sale (never overwritten by today\'s price).'],
      ['Sell/unit', 'Yes', 'Historical selling price per unit at time of sale.'],
      ['Total cost', 'Yes', 'Qty × Buy/unit. Discrepancies trigger a review warning before import.'],
      ['Total sales', 'Yes', 'Qty × Sell/unit. Discrepancies trigger a review warning before import.'],
      ['Profit', 'Yes', 'Total sales − Total cost. Preserved strictly in Administrator-only financials.'],
      ['Payment', 'Yes', 'Cash, M-Pesa, Tigo Pesa, Bank Transfer, Card, Unpaid / Credit, or Partial <amount>. Unpaid balances are NOT counted as cash received.'],
    ];
  } else if (templateType === 'expenses') {
    sheetName = 'Expenses';
    colWidths = [14, 38, 24, 18, 16];
    if (includeExamples) {
      dataRows.push(
        ['2026-11-05', '[EXAMPLE] Shop Rent — November 2026', 'Rent & Utilities', 'Bank Transfer', 450000],
        ['2026-11-08', '[EXAMPLE] LUKU Electricity Prepaid', 'Rent & Utilities', 'M-Pesa', 65000],
        ['2026-11-12', '[EXAMPLE] Delivery Bodaboda Dispatch', 'Transport & Delivery', 'Cash', 18000]
      );
    }
    instructionsRows = [
      ['FertiCare ERP — Expenses Excel Import Guide'],
      ['NOTE: Rows containing [EXAMPLE] are automatically excluded during import unless explicitly opted in.'],
      [''],
      ['Column', 'Required', 'Description & Rules'],
      ['Date', 'Yes', 'Actual expense date (YYYY-MM-DD or DD/MM/YYYY). Preserved exactly for expense reports & analytics.'],
      ['Title', 'Yes', 'Description or title of the expense.'],
      ['Category', 'Yes', 'Expense category. New categories are automatically supported.'],
      ['Method', 'Yes', 'Payment method: Cash, M-Pesa / Mobile Money, Bank Transfer, Card, or Other.'],
      ['Amount', 'Yes', 'Expense amount in TZS (positive number, no negative values).'],
    ];
  } else {
    sheetName = 'Products_and_Stock';
    colWidths = [38, 24, 14, 14, 12, 16];
    if (includeExamples) {
      dataRows.push(
        ['[EXAMPLE] Folic Acid 5mg (30 tabs)', 'Fertility Supplements', 5000, 3000, 120, 360000],
        ['[EXAMPLE] Prenatal Multivitamin', 'Prenatal Care', 35000, 22000, 45, 990000],
        ['[EXAMPLE] CoQ10 100mg Fertility Support', 'Fertility Supplements', 65000, 45000, 30, 1350000]
      );
    }
    instructionsRows = [
      ['FertiCare ERP — Products and Stock Excel Import Guide'],
      ['NOTE: Rows containing [EXAMPLE] are automatically excluded during import unless explicitly opted in.'],
      [''],
      ['Column', 'Required', 'Description & Rules'],
      ['PRODUCT', 'Yes', 'Product name. Existing products are detected automatically to prevent accidental overwrites.'],
      ['CATEGORY', 'Yes', 'Product category name (works for fertility care, pharmacy, supplements, agro-inputs, or retail).'],
      ['SELLING', 'Yes', 'Selling price per unit in TZS.'],
      ['BUYING', 'Yes', 'Buying cost per unit in TZS (stored privately for Shop Owner / Super Admin only).'],
      ['STOCK', 'Yes', 'Current available stock quantity (0 or greater).'],
      ['VALUE', 'Optional/Checked', 'Total stock value = BUYING × STOCK. Any mismatch triggers a review warning before import.'],
    ];
  }

  const dataSheet = XLSX.utils.aoa_to_sheet(dataRows);
  dataSheet['!cols'] = colWidths.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, dataSheet, sheetName);

  if (includeExamples) {
    const infoSheet = XLSX.utils.aoa_to_sheet(instructionsRows);
    infoSheet['!cols'] = [{ wch: 18 }, { wch: 14 }, { wch: 84 }];
    XLSX.utils.book_append_sheet(wb, infoSheet, 'Instructions');
  }

  return wb;
}

export function downloadExcelTemplate(
  templateType: ImportTemplateType,
  includeExamples: boolean,
  tenantName = 'FertiCare'
): void {
  if (isExtendedTemplate(templateType) && includeExamples) {
    downloadExtendedTemplate(templateType, tenantName);
    return;
  }
  const wb = buildTemplateWorkbook(templateType, includeExamples, tenantName);
  const labelMap: Record<ImportTemplateType, string> = {
    sales: 'FertiCare_Sales_Template',
    expenses: 'FertiCare_Expenses_Template',
    products: 'FertiCare_Products_and_Stock_Template',
    payments: 'FertiCare_Payments_Template',
    customers: 'FertiCare_Customers_Template',
    follow_ups: 'FertiCare_FollowUps_Template',
    debts: 'FertiCare_Debts_Template',
    orders: 'FertiCare_Orders_Template',
    suppliers: 'FertiCare_Suppliers_Template',
    staff: 'FertiCare_Staff_Template',
  };
  const suffix = includeExamples ? '_With_Examples' : '_Blank';
  XLSX.writeFile(wb, `${labelMap[templateType]}${suffix}.xlsx`);
}

// =========================================================
// A. SALES VALIDATION ENGINE
// =========================================================

export function validateSalesUpload(
  headers: string[],
  rows: Array<Record<string, unknown>>,
  existingSales: Sale[],
  existingCustomers: Customer[],
  existingProducts: Product[],
  options?: { includeExamples?: boolean }
): SalesValidationResult {
  const includeExamples = Boolean(options?.includeExamples);
  const headerErrors = validateExactHeaders(headers, SALES_HEADERS, {
    'Sales Date': ['Date', 'Sale Date'],
  });
  const existingReceiptSet = new Set(
    existingSales
      .filter((s) => s.status !== 'cancelled')
      .map((s) => s.receiptNumber.trim().toLowerCase())
  );

  const customerByName = new Map<string, Customer>();
  for (const c of existingCustomers) {
    customerByName.set(c.fullName.trim().toLowerCase(), c);
  }
  const productNameSet = new Set(existingProducts.map((p) => p.name.trim().toLowerCase()));

  const parsedLines: ParsedSalesLine[] = [];
  const missingCustomerSet = new Set<string>();
  const missingProductSet = new Set<string>();
  let exampleSkippedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!includeExamples && isRowMarkedAsExample(row)) {
      exampleSkippedCount++;
      continue;
    }
    const rowNumber = i + 2; // Excel row number (Row 1 is headers)
    const issues: RowIssue[] = [];

    const rawDateCell = row['Sales Date'] !== undefined && row['Sales Date'] !== '' ? row['Sales Date'] : row['Date'];
    const parsedDate = parseExcelDate(rawDateCell);
    const receipt = String(row['Receipt'] ?? '').trim();
    const customer = String(row['Customer'] ?? '').trim();
    const product = String(row['Product'] ?? '').trim();
    const qty = parseNumericCell(row['Qty']);
    const buyUnit = parseNumericCell(row['Buy/unit']);
    const sellUnit = parseNumericCell(row['Sell/unit']);
    const uploadedTotalCost = parseNumericCell(row['Total cost']);
    const uploadedTotalSales = parseNumericCell(row['Total sales']);
    const uploadedProfit = parseNumericCell(row['Profit']);
    const paymentRaw = String(row['Payment'] ?? '').trim();

    if (!parsedDate) {
      issues.push({ severity: 'error', field: 'Sales Date', code: 'INVALID_DATE', message: `Invalid or missing Sales Date ("${String(rawDateCell ?? '')}")` });
    }
    if (!receipt) {
      issues.push({ severity: 'error', code: 'MISSING_RECEIPT', message: 'Receipt number is required.' });
    }
    if (!customer) {
      issues.push({ severity: 'error', code: 'MISSING_CUSTOMER', message: 'Customer name is required.' });
    }
    if (!product) {
      issues.push({ severity: 'error', code: 'MISSING_PRODUCT', message: 'Product name is required.' });
    }
    if (qty === null || qty <= 0) {
      issues.push({ severity: 'error', code: 'INVALID_QTY', message: 'Qty must be a positive number.' });
    }
    if (buyUnit === null || buyUnit < 0) {
      issues.push({ severity: 'error', code: 'INVALID_BUY_UNIT', message: 'Buy/unit must be 0 or greater.' });
    }
    if (sellUnit === null || sellUnit < 0) {
      issues.push({ severity: 'error', code: 'INVALID_SELL_UNIT', message: 'Sell/unit must be 0 or greater.' });
    }

    const safeQty = qty !== null && qty > 0 ? qty : 0;
    const safeBuy = buyUnit !== null && buyUnit >= 0 ? buyUnit : 0;
    const safeSell = sellUnit !== null && sellUnit >= 0 ? sellUnit : 0;

    const calcTotalCost = Math.round(safeQty * safeBuy * 100) / 100;
    const calcTotalSales = Math.round(safeQty * safeSell * 100) / 100;
    const calcProfit = Math.round((calcTotalSales - calcTotalCost) * 100) / 100;

    let hasDiscrepancy = false;
    if (uploadedTotalCost !== null && Math.abs(uploadedTotalCost - calcTotalCost) > 0.01) {
      hasDiscrepancy = true;
      issues.push({
        severity: 'warning',
        code: 'COST_MISMATCH',
        message: `Total cost (${uploadedTotalCost.toLocaleString()}) ≠ Qty × Buy/unit (${calcTotalCost.toLocaleString()})`,
      });
    }
    if (uploadedTotalSales !== null && Math.abs(uploadedTotalSales - calcTotalSales) > 0.01) {
      hasDiscrepancy = true;
      issues.push({
        severity: 'warning',
        code: 'SALES_MISMATCH',
        message: `Total sales (${uploadedTotalSales.toLocaleString()}) ≠ Qty × Sell/unit (${calcTotalSales.toLocaleString()})`,
      });
    }
    const baseSalesForProfit = uploadedTotalSales ?? calcTotalSales;
    const baseCostForProfit = uploadedTotalCost ?? calcTotalCost;
    const expectedProfitFromUploaded = Math.round((baseSalesForProfit - baseCostForProfit) * 100) / 100;
    if (uploadedProfit !== null && Math.abs(uploadedProfit - expectedProfitFromUploaded) > 0.01) {
      hasDiscrepancy = true;
      issues.push({
        severity: 'warning',
        code: 'PROFIT_MISMATCH',
        message: `Profit (${uploadedProfit.toLocaleString()}) ≠ Total sales − Total cost (${expectedProfitFromUploaded.toLocaleString()})`,
      });
    }

    if (customer && !customerByName.has(customer.toLowerCase()) && !/^walk[- ]?in/i.test(customer)) {
      missingCustomerSet.add(customer);
    }
    if (product && !productNameSet.has(product.toLowerCase())) {
      missingProductSet.add(product);
    }

    const isDuplicateReceipt = Boolean(receipt && existingReceiptSet.has(receipt.toLowerCase()));
    if (isDuplicateReceipt) {
      issues.push({
        severity: 'duplicate',
        code: 'DUPLICATE_RECEIPT',
        message: `Receipt "${receipt}" already exists in this shop's sales records.`,
      });
    }

    const paymentInfo = parseSalesPayment(paymentRaw);
    if (!paymentRaw) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_PAYMENT',
        message: 'Payment column is empty — defaulting to Cash (Paid).',
      });
    }

    const hasError = issues.some((x) => x.severity === 'error');
    const hasWarn = issues.some((x) => x.severity === 'warning');
    const status: ParsedSalesLine['status'] = hasError
      ? 'invalid'
      : isDuplicateReceipt
        ? 'duplicate'
        : hasWarn
          ? 'warning'
          : 'valid';

    parsedLines.push({
      rowNumber,
      date: parsedDate || '',
      receipt,
      customer,
      product,
      qty: safeQty,
      buyUnit: safeBuy,
      sellUnit: safeSell,
      uploadedTotalCost,
      uploadedTotalSales,
      uploadedProfit,
      calcTotalCost,
      calcTotalSales,
      calcProfit,
      paymentRaw: paymentRaw || 'Cash',
      paymentMethod: paymentInfo.method,
      paymentStatusHint: paymentInfo.statusHint,
      explicitPaidAmount: paymentInfo.explicitPaidAmount,
      hasDiscrepancy,
      issues,
      status,
    });
  }

  // Group sales lines sharing the same Receipt number into ONE transaction
  const groupOrder: string[] = [];
  const groupMap = new Map<string, ParsedSalesLine[]>();
  for (let i = 0; i < parsedLines.length; i++) {
    const line = parsedLines[i];
    const key = line.receipt ? line.receipt.toLowerCase() : `__missing_receipt_row_${line.rowNumber}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, []);
      groupOrder.push(key);
    }
    groupMap.get(key)!.push(line);
  }

  const groupedTransactions: GroupedSaleTransaction[] = [];
  for (const key of groupOrder) {
    const lines = groupMap.get(key)!;
    const first = lines[0];
    const txIssues: RowIssue[] = [];

    // Check consistency across multi-line receipt (date/customer consistency)
    const distinctDates = new Set(lines.map((l) => l.date).filter(Boolean));
    const distinctCustomers = new Set(lines.map((l) => l.customer.toLowerCase()).filter(Boolean));
    if (distinctDates.size > 1) {
      txIssues.push({
        severity: 'warning',
        code: 'MULTI_DATE_RECEIPT',
        message: `Receipt "${first.receipt}" has multiple dates (${Array.from(distinctDates).join(', ')}); using first line date (${first.date}).`,
      });
    }
    if (distinctCustomers.size > 1) {
      txIssues.push({
        severity: 'warning',
        code: 'MULTI_CUSTOMER_RECEIPT',
        message: `Receipt "${first.receipt}" lists different customer names across lines; using "${first.customer}".`,
      });
    }

    const uploadedTotalCost = Math.round(
      lines.reduce((acc, l) => acc + (l.uploadedTotalCost ?? l.calcTotalCost), 0) * 100
    ) / 100;
    const uploadedTotalSales = Math.round(
      lines.reduce((acc, l) => acc + (l.uploadedTotalSales ?? l.calcTotalSales), 0) * 100
    ) / 100;
    const uploadedProfit = Math.round(
      lines.reduce((acc, l) => acc + (l.uploadedProfit ?? l.calcProfit), 0) * 100
    ) / 100;

    const calcTotalCost = Math.round(lines.reduce((acc, l) => acc + l.calcTotalCost, 0) * 100) / 100;
    const calcTotalSales = Math.round(lines.reduce((acc, l) => acc + l.calcTotalSales, 0) * 100) / 100;
    const calcProfit = Math.round((calcTotalSales - calcTotalCost) * 100) / 100;

    // Rule #13: NEVER count unpaid balances as cash received
    const anyUnpaid = lines.some((l) => l.paymentStatusHint === 'unpaid');
    const partialLine = lines.find((l) => l.paymentStatusHint === 'partial');
    let amountPaid = uploadedTotalSales;
    let paymentStatus: 'paid' | 'partial' | 'unpaid' = 'paid';
    if (anyUnpaid && !partialLine) {
      amountPaid = 0;
      paymentStatus = 'unpaid';
    } else if (partialLine) {
      const explicit = partialLine.explicitPaidAmount ?? 0;
      amountPaid = Math.min(uploadedTotalSales, Math.max(0, explicit));
      paymentStatus = amountPaid <= 0 ? 'unpaid' : amountPaid < uploadedTotalSales ? 'partial' : 'paid';
    }
    const balanceDue = Math.max(0, Math.round((uploadedTotalSales - amountPaid) * 100) / 100);

    const existingCustomer = first.customer ? customerByName.get(first.customer.toLowerCase()) || null : null;
    const isNewCustomer = Boolean(
      first.customer && !existingCustomer && !/^walk[- ]?in/i.test(first.customer)
    );

    const isDuplicate = lines.some((l) => l.status === 'duplicate');
    const isInvalid = lines.some((l) => l.status === 'invalid');
    const hasDiscrepancy = lines.some((l) => l.hasDiscrepancy);
    const allLineIssues = [...txIssues, ...lines.flatMap((l) => l.issues)];

    groupedTransactions.push({
      receipt: first.receipt,
      date: first.date,
      customerName: first.customer || 'Walk-in Customer',
      existingCustomer,
      isNewCustomer,
      lines,
      paymentRaw: first.paymentRaw,
      paymentMethod: anyUnpaid && !partialLine ? 'credit' : first.paymentMethod,
      uploadedTotalCost,
      uploadedTotalSales,
      uploadedProfit,
      calcTotalCost,
      calcTotalSales,
      calcProfit,
      amountPaid,
      balanceDue,
      paymentStatus,
      hasDiscrepancy,
      isDuplicate,
      isInvalid,
      issues: allLineIssues,
    });
  }

  return {
    templateType: 'sales',
    headerErrors,
    totalRows: parsedLines.length,
    rows: parsedLines,
    groupedTransactions,
    validTransactionCount: groupedTransactions.filter((t) => !t.isInvalid && !t.isDuplicate).length,
    invalidRowCount: parsedLines.filter((l) => l.status === 'invalid').length,
    warningRowCount: parsedLines.filter((l) => l.status === 'warning').length,
    duplicateTransactionCount: groupedTransactions.filter((t) => t.isDuplicate).length,
    discrepancyRowCount: parsedLines.filter((l) => l.hasDiscrepancy).length,
    exampleSkippedCount,
    missingCustomers: Array.from(missingCustomerSet),
    missingProducts: Array.from(missingProductSet),
  };
}

// =========================================================
// B. EXPENSES VALIDATION ENGINE
// =========================================================

export function validateExpensesUpload(
  headers: string[],
  rows: Array<Record<string, unknown>>,
  existingExpenses: Expense[],
  options?: { includeExamples?: boolean }
): ExpensesValidationResult {
  const includeExamples = Boolean(options?.includeExamples);
  const headerErrors = validateExactHeaders(headers, EXPENSES_HEADERS, {
    Date: ['Expense Date'],
  });

  const existingKeys = new Set(
    existingExpenses
      .filter((e) => e.status !== 'voided')
      .map((e) =>
        `${(e.expenseDate || '').slice(0, 10)}|${(e.title || e.description || '').trim().toLowerCase()}|${Math.round(e.amount)}`
      )
  );
  const existingCategorySet = new Set(
    existingExpenses.map((e) => (e.category || '').trim().toLowerCase()).filter(Boolean)
  );

  const seenInFile = new Set<string>();
  const parsedRows: ParsedExpenseRow[] = [];
  const newCategorySet = new Set<string>();
  let exampleSkippedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!includeExamples && isRowMarkedAsExample(row)) {
      exampleSkippedCount++;
      continue;
    }
    const rowNumber = i + 2;
    const issues: RowIssue[] = [];

    const rawDateCell = row['Date'] !== undefined && row['Date'] !== '' ? row['Date'] : row['Expense Date'];
    const parsedDate = parseExcelDate(rawDateCell);
    const title = String(row['Title'] ?? '').trim();
    const category = String(row['Category'] ?? '').trim();
    const methodRaw = String(row['Method'] ?? '').trim();
    const amount = parseNumericCell(row['Amount']);

    if (!parsedDate) {
      issues.push({ severity: 'error', code: 'INVALID_DATE', message: `Invalid or missing Date ("${String(row['Date'] ?? '')}")` });
    }
    if (!title) {
      issues.push({ severity: 'error', code: 'MISSING_TITLE', message: 'Expense Title is required.' });
    }
    if (!category) {
      issues.push({ severity: 'error', code: 'MISSING_CATEGORY', message: 'Expense Category is required.' });
    }
    if (amount === null || amount <= 0) {
      issues.push({ severity: 'error', code: 'INVALID_AMOUNT', message: 'Amount must be a positive number in TZS.' });
    }
    if (!methodRaw) {
      issues.push({ severity: 'warning', code: 'MISSING_METHOD', message: 'Method is empty — defaulting to Cash.' });
    }

    const safeAmount = amount !== null && amount > 0 ? amount : 0;
    const dupKey = `${parsedDate || ''}|${title.toLowerCase()}|${Math.round(safeAmount)}`;
    let isDup = false;
    if (parsedDate && title && safeAmount > 0) {
      if (existingKeys.has(dupKey)) {
        isDup = true;
        issues.push({
          severity: 'duplicate',
          code: 'DUPLICATE_EXISTING',
          message: `Possible duplicate: matching expense ("${title}", ${safeAmount.toLocaleString()} on ${parsedDate}) already exists.`,
        });
      } else if (seenInFile.has(dupKey)) {
        isDup = true;
        issues.push({
          severity: 'duplicate',
          code: 'DUPLICATE_IN_FILE',
          message: `Duplicate row inside uploaded file ("${title}", ${safeAmount.toLocaleString()} on ${parsedDate}).`,
        });
      }
      seenInFile.add(dupKey);
    }

    const isNewCategory = Boolean(category && !existingCategorySet.has(category.toLowerCase()));
    if (isNewCategory) {
      newCategorySet.add(category);
    }

    const hasError = issues.some((x) => x.severity === 'error');
    const hasWarn = issues.some((x) => x.severity === 'warning');
    const status: ParsedExpenseRow['status'] = hasError
      ? 'invalid'
      : isDup
        ? 'duplicate'
        : hasWarn
          ? 'warning'
          : 'valid';

    parsedRows.push({
      rowNumber,
      date: parsedDate || '',
      title,
      category: category || 'Other Operating Expense',
      methodRaw: methodRaw || 'Cash',
      paymentMethod: parseExpenseMethod(methodRaw),
      amount: safeAmount,
      isNewCategory,
      issues,
      status,
    });
  }

  return {
    templateType: 'expenses',
    headerErrors,
    totalRows: parsedRows.length,
    rows: parsedRows,
    validCount: parsedRows.filter((r) => r.status === 'valid' || r.status === 'warning').length,
    invalidCount: parsedRows.filter((r) => r.status === 'invalid').length,
    warningCount: parsedRows.filter((r) => r.status === 'warning').length,
    duplicateCount: parsedRows.filter((r) => r.status === 'duplicate').length,
    exampleSkippedCount,
    newCategories: Array.from(newCategorySet),
  };
}

// =========================================================
// C. PRODUCTS AND STOCK VALIDATION ENGINE
// =========================================================

export function validateProductsUpload(
  headers: string[],
  rows: Array<Record<string, unknown>>,
  existingProducts: Product[],
  existingProductCosts: ProductCost[],
  options?: { includeExamples?: boolean }
): ProductsValidationResult {
  const includeExamples = Boolean(options?.includeExamples);
  const headerErrors = validateExactHeaders(headers, PRODUCTS_HEADERS);

  const productByName = new Map<string, Product>();
  for (const p of existingProducts) {
    productByName.set(p.name.trim().toLowerCase(), p);
  }
  const costByProductId = new Map<string, number>();
  for (const c of existingProductCosts) {
    costByProductId.set(c.productId, c.buyingPrice);
  }

  const seenNamesInFile = new Set<string>();
  const parsedRows: ParsedProductRow[] = [];
  let exampleSkippedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!includeExamples && isRowMarkedAsExample(row)) {
      exampleSkippedCount++;
      continue;
    }
    const rowNumber = i + 2;
    const issues: RowIssue[] = [];

    const productName = String(row['PRODUCT'] ?? '').trim();
    const category = String(row['CATEGORY'] ?? '').trim();
    const sellingPrice = parseNumericCell(row['SELLING']);
    const buyingPrice = parseNumericCell(row['BUYING']);
    const stockQuantity = parseNumericCell(row['STOCK']);
    const uploadedValue = parseNumericCell(row['VALUE']);

    if (!productName) {
      issues.push({ severity: 'error', code: 'MISSING_PRODUCT', message: 'PRODUCT name is required.' });
    }
    if (!category) {
      issues.push({ severity: 'error', code: 'MISSING_CATEGORY', message: 'CATEGORY is required.' });
    }
    if (sellingPrice === null || sellingPrice < 0) {
      issues.push({ severity: 'error', code: 'INVALID_SELLING', message: 'SELLING price must be 0 or greater.' });
    }
    if (buyingPrice === null || buyingPrice < 0) {
      issues.push({ severity: 'error', code: 'INVALID_BUYING', message: 'BUYING price must be 0 or greater.' });
    }
    if (stockQuantity === null || stockQuantity < 0) {
      issues.push({ severity: 'error', code: 'INVALID_STOCK', message: 'STOCK quantity must be 0 or greater.' });
    }

    const safeSell = sellingPrice !== null && sellingPrice >= 0 ? sellingPrice : 0;
    const safeBuy = buyingPrice !== null && buyingPrice >= 0 ? buyingPrice : 0;
    const safeStock = stockQuantity !== null && stockQuantity >= 0 ? stockQuantity : 0;
    const calcValue = Math.round(safeBuy * safeStock * 100) / 100;

    let hasValueDiscrepancy = false;
    if (uploadedValue !== null && Math.abs(uploadedValue - calcValue) > 0.01) {
      hasValueDiscrepancy = true;
      issues.push({
        severity: 'warning',
        code: 'VALUE_MISMATCH',
        message: `Uploaded VALUE (${uploadedValue.toLocaleString()}) ≠ BUYING × STOCK (${calcValue.toLocaleString()}). Calculated value will be used for stock valuation.`,
      });
    }

    let isDupInFile = false;
    const lowerName = productName.toLowerCase();
    if (productName) {
      if (seenNamesInFile.has(lowerName)) {
        isDupInFile = true;
        issues.push({
          severity: 'duplicate',
          code: 'DUPLICATE_IN_FILE',
          message: `Duplicate product "${productName}" inside uploaded file.`,
        });
      } else {
        seenNamesInFile.add(lowerName);
      }
    }

    const matchedProduct = productName ? productByName.get(lowerName) || null : null;
    const matchedExistingBuyingPrice = matchedProduct
      ? (costByProductId.get(matchedProduct.id) ?? matchedProduct.purchasePrice ?? 0)
      : 0;

    if (matchedProduct && !isDupInFile) {
      issues.push({
        severity: 'update',
        code: 'EXISTING_PRODUCT',
        message: `Existing product found (Current Sell: ${matchedProduct.sellingPrice.toLocaleString()}, Stock: ${matchedProduct.stockQuantity}). Will be skipped unless you explicitly confirm updates.`,
      });
    }

    const hasError = issues.some((x) => x.severity === 'error');
    const hasWarn = issues.some((x) => x.severity === 'warning');
    const status: ParsedProductRow['status'] = hasError
      ? 'invalid'
      : isDupInFile
        ? 'duplicate'
        : matchedProduct
          ? 'update'
          : hasWarn
            ? 'warning'
            : 'valid';

    parsedRows.push({
      rowNumber,
      productName,
      category: category || 'General',
      sellingPrice: safeSell,
      buyingPrice: safeBuy,
      stockQuantity: safeStock,
      uploadedValue,
      calcValue,
      hasValueDiscrepancy,
      matchedProduct,
      matchedExistingBuyingPrice,
      issues,
      status,
    });
  }

  return {
    templateType: 'products',
    headerErrors,
    totalRows: parsedRows.length,
    rows: parsedRows,
    createCount: parsedRows.filter((r) => r.status === 'valid' || r.status === 'warning').length,
    existingMatchCount: parsedRows.filter((r) => r.status === 'update').length,
    invalidCount: parsedRows.filter((r) => r.status === 'invalid').length,
    warningCount: parsedRows.filter((r) => r.status === 'warning').length,
    duplicateInFileCount: parsedRows.filter((r) => r.status === 'duplicate').length,
    discrepancyCount: parsedRows.filter((r) => r.hasValueDiscrepancy).length,
    exampleSkippedCount,
  };
}

// =========================================================
// EXCEL & CSV ERROR REPORT + DATA EXPORTS
// =========================================================

export interface ErrorReportRow {
  rowNumber: number;
  reference: string;
  field?: string;
  status: string;
  reason: string;
}

export function buildErrorReportWorkbook(
  batchId: string,
  templateType: ImportTemplateType,
  issues: ErrorReportRow[]
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const rows: Array<Array<string | number>> = [
    ['Batch ID', 'Template', 'Excel Row #', 'Reference / Record', 'Field', 'Status', 'Error / Warning Reason'],
    ...issues.map((item) => [
      batchId,
      templateType.toUpperCase(),
      item.rowNumber,
      item.reference,
      item.field || 'General',
      item.status,
      item.reason,
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 24 }, { wch: 12 }, { wch: 12 }, { wch: 28 }, { wch: 18 }, { wch: 16 }, { wch: 64 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Import_Error_Report');
  return wb;
}

export function downloadErrorReportExcel(
  batchId: string,
  templateType: ImportTemplateType,
  issues: ErrorReportRow[]
): void {
  const wb = buildErrorReportWorkbook(batchId, templateType, issues);
  XLSX.writeFile(wb, `${batchId}_Error_Report.xlsx`);
}

export function downloadErrorReportCsv(
  batchId: string,
  templateType: ImportTemplateType,
  issues: ErrorReportRow[]
): void {
  const wb = buildErrorReportWorkbook(batchId, templateType, issues);
  const ws = wb.Sheets['Import_Error_Report'];
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${batchId}_Error_Report.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportTemplateDataToExcel(
  tenant: Tenant,
  templateType: ImportTemplateType,
  data: {
    sales: Sale[];
    saleFinancials: SaleFinancial[];
    expenses: Expense[];
    products: Product[];
    productCosts: ProductCost[];
  },
  isOwner: boolean
): void {
  const wb = XLSX.utils.book_new();
  const safeShop = tenant.name.replace(/[^a-zA-Z0-9]+/g, '_');
  const today = new Date().toISOString().slice(0, 10);

  if (templateType === 'sales') {
    const finMap = new Map<string, SaleFinancial>();
    for (const f of data.saleFinancials) finMap.set(f.saleId, f);

    const rows: Array<Array<string | number>> = [[...SALES_HEADERS]];
    for (const s of data.sales.filter((x) => x.status !== 'cancelled')) {
      const fin = finMap.get(s.id);
      for (const item of s.items) {
        const costEntry = fin?.itemCosts?.find((ic) => ic.productId === item.productId);
        const buyUnit = isOwner ? (costEntry?.unitCost ?? 0) : 0;
        const totalCost = isOwner ? buyUnit * item.qty : 0;
        const totalSales = item.total;
        const profit = isOwner ? totalSales - totalCost : 0;
        const paymentLabel =
          s.paymentStatus === 'unpaid'
            ? 'Unpaid'
            : s.paymentStatus === 'partial'
              ? `Partial ${s.amountPaid}`
              : s.paymentMethod.replace('_', ' ');
        rows.push([
          s.saleDate,
          s.receiptNumber,
          s.customerName,
          item.name,
          item.qty,
          buyUnit,
          item.unitPrice,
          totalCost,
          totalSales,
          profit,
          paymentLabel,
        ]);
      }
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [14, 18, 24, 28, 8, 12, 12, 14, 14, 14, 18].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, 'Sales');
    XLSX.writeFile(wb, `${safeShop}_Sales_${today}.xlsx`);
  } else if (templateType === 'expenses') {
    const rows: Array<Array<string | number>> = [[...EXPENSES_HEADERS]];
    for (const e of data.expenses.filter((x) => x.status !== 'voided')) {
      rows.push([
        e.expenseDate,
        e.title || e.description,
        e.category,
        e.paymentMethod.replace('_', ' '),
        e.amount,
      ]);
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [14, 34, 24, 18, 16].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
    XLSX.writeFile(wb, `${safeShop}_Expenses_${today}.xlsx`);
  } else {
    const costMap = new Map<string, number>();
    for (const c of data.productCosts) costMap.set(c.productId, c.buyingPrice);

    const rows: Array<Array<string | number>> = [[...PRODUCTS_HEADERS]];
    for (const p of data.products) {
      const buying = isOwner ? (costMap.get(p.id) ?? p.purchasePrice ?? 0) : 0;
      const value = isOwner ? buying * p.stockQuantity : 0;
      rows.push([p.name, p.category, p.sellingPrice, buying, p.stockQuantity, value]);
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [34, 24, 14, 14, 12, 16].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, 'Products_and_Stock');
    XLSX.writeFile(wb, `${safeShop}_Products_Stock_${today}.xlsx`);
  }
}

export function generateImportBatchId(templateType: ImportTemplateType): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `IMP-${templateType.toUpperCase()}-${datePart}-${rand}`;
}
