import * as XLSX from 'xlsx';
import type {
  Customer,
  CustomerType,
  Debt,
  ExpensePaymentMethod,
  FollowUpItem,
  FollowUpStatus,
  StaffRole,
  Supplier,
} from '../types/erp';

export type ExtendedTemplateType =
  | 'payments'
  | 'customers'
  | 'follow_ups'
  | 'debts'
  | 'orders'
  | 'suppliers'
  | 'staff';

export const EXTENDED_TEMPLATE_HEADERS: Record<ExtendedTemplateType, readonly string[]> = {
  payments: ['Payment Date', 'Customer', 'Phone', 'Reference', 'Type', 'Method', 'Amount', 'Notes'],
  customers: [
    'Full Name',
    'Phone',
    'Alt Phone',
    'Email',
    'Location',
    'Region',
    'District',
    'Customer Type',
    'Notes',
  ],
  follow_ups: ['Customer', 'Phone', 'Due Date', 'Status', 'Reason', 'Recommended Action', 'Notes'],
  debts: ['Customer', 'Phone', 'Reference', 'Original Amount', 'Amount Paid', 'Balance', 'Due Date', 'Notes'],
  orders: [
    'Order Date',
    'Order Number',
    'Customer',
    'Phone',
    'Product',
    'Qty',
    'Unit Price',
    'Fulfilment',
    'Status',
    'Notes',
  ],
  suppliers: [
    'Supplier Name',
    'Contact Person',
    'Phone',
    'Email',
    'Address',
    'Products Supplied',
    'Opening Balance',
    'Notes',
  ],
  staff: ['Full Name', 'Email', 'Role'],
};

export interface ExtendedTemplateConfig {
  type: ExtendedTemplateType;
  title: string;
  shortTitle: string;
  subtitle: string;
  headers: readonly string[];
  requiredHeaders: readonly string[];
  exampleRows: Array<Record<string, string | number>>;
  instructions: string[];
}

export const EXTENDED_TEMPLATE_CONFIGS: Record<ExtendedTemplateType, ExtendedTemplateConfig> = {
  payments: {
    type: 'payments',
    title: 'Payments Template (Debt Repayments & Advances)',
    shortTitle: 'Payments',
    subtitle: 'Import standalone debt repayments or customer advance payments with exact historical payment dates.',
    headers: EXTENDED_TEMPLATE_HEADERS.payments,
    requiredHeaders: ['Payment Date', 'Customer', 'Amount'],
    exampleRows: [
      {
        'Payment Date': '2026-03-14',
        Customer: '[EXAMPLE] Amina Hassan',
        Phone: '+255712000111',
        Reference: 'PAY-2026-001',
        Type: 'Debt Repayment',
        Method: 'Mobile Money',
        Amount: 45000,
        Notes: '[EXAMPLE] Partial debt settlement — delete or skip before real import',
      },
      {
        'Payment Date': '2026-03-18',
        Customer: '[EXAMPLE] Grace Mwita',
        Phone: '+255754000222',
        Reference: 'ADV-2026-002',
        Type: 'Advance Payment',
        Method: 'Cash',
        Amount: 100000,
        Notes: '[EXAMPLE] Customer deposit for upcoming order',
      },
    ],
    instructions: [
      'Payment Date: YYYY-MM-DD (required). Preserves exact historical payment date for dashboard & reports.',
      'Type: Allowed values are "Debt Repayment" or "Advance Payment".',
      'Method: Allowed values are Cash, Mobile Money, Bank Transfer, Card, Other.',
      'Rows containing [EXAMPLE] are automatically excluded unless you explicitly opt in.',
    ],
  },
  customers: {
    type: 'customers',
    title: 'Customers Template',
    shortTitle: 'Customers',
    subtitle: 'Import customer CRM directory preserving Existing vs Potential classification without auto-merging distinct people.',
    headers: EXTENDED_TEMPLATE_HEADERS.customers,
    requiredHeaders: ['Full Name'],
    exampleRows: [
      {
        'Full Name': '[EXAMPLE] Neema Joseph',
        Phone: '+255713111222',
        'Alt Phone': '',
        Email: 'neema@example.com',
        Location: 'Sinza, Dar es Salaam',
        Region: 'Dar es Salaam',
        District: 'Ubungo',
        'Customer Type': 'existing',
        Notes: '[EXAMPLE] Regular supplement buyer',
      },
    ],
    instructions: [
      'Full Name is required. Customer Type must be "existing", "potential", or "inactive" (defaults to existing).',
      'FertiCare ERP never auto-merges customers based only on similar names or phone numbers; exact name+phone matches are flagged for review.',
      'Rows containing [EXAMPLE] are automatically skipped during import.',
    ],
  },
  follow_ups: {
    type: 'follow_ups',
    title: 'Customer Follow-ups Template',
    shortTitle: 'Follow-ups',
    subtitle: 'Import scheduled customer care follow-up reminders, due dates, reasons, and recommended actions.',
    headers: EXTENDED_TEMPLATE_HEADERS.follow_ups,
    requiredHeaders: ['Customer', 'Due Date', 'Reason'],
    exampleRows: [
      {
        Customer: '[EXAMPLE] Neema Joseph',
        Phone: '+255713111222',
        'Due Date': '2026-04-10',
        Status: 'upcoming',
        Reason: '30-day supplement refill check-in',
        'Recommended Action': 'Call or WhatsApp customer for progress review',
        Notes: '[EXAMPLE] Sample care reminder',
      },
    ],
    instructions: [
      'Due Date: YYYY-MM-DD (required).',
      'Status: overdue, due_today, upcoming, interested, contacted, or completed.',
      'Rows containing [EXAMPLE] are skipped by default.',
    ],
  },
  debts: {
    type: 'debts',
    title: 'Customer Debts Template',
    shortTitle: 'Debts',
    subtitle: 'Import historical open or partial customer debt balances with due dates and payment progress.',
    headers: EXTENDED_TEMPLATE_HEADERS.debts,
    requiredHeaders: ['Customer', 'Original Amount', 'Balance'],
    exampleRows: [
      {
        Customer: '[EXAMPLE] Baraka Mushi',
        Phone: '+255765333444',
        Reference: 'RCP-2025-881',
        'Original Amount': 185000,
        'Amount Paid': 50000,
        Balance: 135000,
        'Due Date': '2026-04-30',
        Notes: '[EXAMPLE] Historical unpaid credit balance',
      },
    ],
    instructions: [
      'Original Amount, Amount Paid, and Balance must be non-negative TZS numbers.',
      'Status is automatically set to settled (Balance = 0), partial (Amount Paid > 0), or open.',
      'Rows containing [EXAMPLE] are skipped by default.',
    ],
  },
  orders: {
    type: 'orders',
    title: 'Orders Template',
    shortTitle: 'Orders',
    subtitle: 'Validate and stage historical customer order records for audit review and reconciliation.',
    headers: EXTENDED_TEMPLATE_HEADERS.orders,
    requiredHeaders: ['Order Date', 'Order Number', 'Customer', 'Product', 'Qty', 'Unit Price'],
    exampleRows: [
      {
        'Order Date': '2026-03-20',
        'Order Number': 'ORD-2026-001',
        Customer: '[EXAMPLE] Mariam Juma',
        Phone: '+255714555666',
        Product: 'FertilAid for Women',
        Qty: 1,
        'Unit Price': 120000,
        Fulfilment: 'delivery',
        Status: 'completed',
        Notes: '[EXAMPLE] Delivered via boda',
      },
    ],
    instructions: [
      'Order Date: YYYY-MM-DD. Qty must be > 0 and Unit Price >= 0.',
      'Fulfilment: collection or delivery. Status: pending, confirmed, preparing, ready_pickup, ready_delivery, completed, or cancelled.',
      'Historical completed orders are imported as Sales records with order reference preserved so inventory and finance stay consistent.',
    ],
  },
  suppliers: {
    type: 'suppliers',
    title: 'Suppliers Template',
    shortTitle: 'Suppliers',
    subtitle: 'Import wholesale distributors, contact details, supplied products, and opening payable balances.',
    headers: EXTENDED_TEMPLATE_HEADERS.suppliers,
    requiredHeaders: ['Supplier Name'],
    exampleRows: [
      {
        'Supplier Name': '[EXAMPLE] MedPharma Distributors TZ',
        'Contact Person': 'Juma Ally',
        Phone: '+255712999888',
        Email: 'sales@medpharma.co.tz',
        Address: 'Kariakoo, Dar es Salaam',
        'Products Supplied': 'Fertility supplements, Test kits, OTC medicines',
        'Opening Balance': 450000,
        Notes: '[EXAMPLE] 30-day credit terms',
      },
    ],
    instructions: [
      'Supplier Name is required. Opening Balance must be 0 or greater (TZS).',
      'Duplicate supplier names already in your directory are flagged and skipped safely.',
    ],
  },
  staff: {
    type: 'staff',
    title: 'Staff Invitations Template',
    shortTitle: 'Staff',
    subtitle: 'Bulk-create secure Staff Invites by email and role (staff claim access via verified Firebase sign-in).',
    headers: EXTENDED_TEMPLATE_HEADERS.staff,
    requiredHeaders: ['Full Name', 'Email', 'Role'],
    exampleRows: [
      {
        'Full Name': '[EXAMPLE] Asha Bakari',
        Email: 'example.staff@shop.co.tz',
        Role: 'pharmacist',
      },
    ],
    instructions: [
      'Allowed Roles: manager, pharmacist, cashier, inventory_clerk, accountant, custom.',
      'For security, importing staff generates verified Staff Invitations rather than creating fake passwords.',
      'Owner-only financial costs and profits remain strictly hidden from all imported staff roles.',
    ],
  },
};

export interface ExtendedRowIssue {
  severity: 'error' | 'warning' | 'duplicate';
  field: string;
  code: string;
  message: string;
}

export interface ParsedExtendedRow {
  rowNumber: number;
  isExample: boolean;
  reference: string;
  summary: string;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown>;
  issues: ExtendedRowIssue[];
  status: 'valid' | 'warning' | 'duplicate' | 'invalid' | 'example_skipped';
}

export interface ExtendedValidationResult {
  templateType: ExtendedTemplateType;
  headerErrors: string[];
  totalRows: number;
  rows: ParsedExtendedRow[];
  validCount: number;
  invalidCount: number;
  warningCount: number;
  duplicateCount: number;
  exampleSkippedCount: number;
  totalFinancialImpact: number;
}

export function isRowMarkedAsExample(row: Record<string, unknown>): boolean {
  return Object.values(row).some((val) => {
    if (val === null || val === undefined) return false;
    return /\[EXAMPLE\]/i.test(String(val));
  });
}

function parseIsoDateLoose(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 80000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    epoch.setUTCDate(epoch.getUTCDate() + Math.floor(val));
    return epoch.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const slash = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const y = Number(slash[3]);
    const day = a > 12 ? a : b > 12 ? b : a;
    const month = a > 12 ? b : b > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return null;
}

function parseNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/TZS|USD|KES|,|\s/gi, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeMethod(raw: string): ExpensePaymentMethod {
  const s = raw.toLowerCase();
  if (s.includes('mobile') || s.includes('mpesa') || s.includes('m-pesa') || s.includes('tigo') || s.includes('airtel') || s.includes('halo')) {
    return 'mobile_money';
  }
  if (s.includes('bank') || s.includes('transfer') || s.includes('crdb') || s.includes('nmb')) {
    return 'bank_transfer';
  }
  if (s.includes('card') || s.includes('visa') || s.includes('pos')) return 'card';
  if (s.includes('cash') || !s.trim()) return 'cash';
  return 'other';
}

export function generateExtendedTemplateWorkbook(
  templateType: ExtendedTemplateType,
  tenantName: string
): XLSX.WorkBook {
  const cfg = EXTENDED_TEMPLATE_CONFIGS[templateType];
  const wb = XLSX.utils.book_new();

  const headerArr = [...cfg.headers];
  const dataAoA: Array<Array<string | number>> = [
    headerArr,
    ...cfg.exampleRows.map((row) => headerArr.map((h) => row[h] ?? '')),
  ];
  const ws = XLSX.utils.aoa_to_sheet(dataAoA);
  ws['!cols'] = headerArr.map((h) => ({ wch: Math.max(16, h.length + 6) }));
  XLSX.utils.book_append_sheet(wb, ws, cfg.shortTitle.slice(0, 31));

  const instRows = [
    [`FertiCare ERP — ${cfg.title}`],
    [`Shop: ${tenantName}`],
    [''],
    ['REQUIRED COLUMNS:', cfg.requiredHeaders.join(', ')],
    ['ALL COLUMNS (Exact Order):', cfg.headers.join(', ')],
    [''],
    ['INSTRUCTIONS & DATA RULES:'],
    ...cfg.instructions.map((line, i) => [`${i + 1}. ${line}`]),
  ];
  const instWs = XLSX.utils.aoa_to_sheet(instRows);
  instWs['!cols'] = [{ wch: 26 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, instWs, 'Instructions');
  return wb;
}

export function downloadExtendedTemplate(
  templateType: ExtendedTemplateType,
  tenantName: string
): void {
  const wb = generateExtendedTemplateWorkbook(templateType, tenantName);
  const safe = tenantName.replace(/[^A-Za-z0-9_-]/g, '_');
  XLSX.writeFile(wb, `${safe}_${templateType}_template.xlsx`);
}

export function validateExtendedUpload(
  templateType: ExtendedTemplateType,
  headers: string[],
  rows: Array<Record<string, unknown>>,
  context: {
    customers: Customer[];
    debts: Debt[];
    followUps: FollowUpItem[];
    suppliers: Supplier[];
  },
  options?: { includeExamples?: boolean }
): ExtendedValidationResult {
  const cfg = EXTENDED_TEMPLATE_CONFIGS[templateType];
  const includeExamples = Boolean(options?.includeExamples);

  const normalizedHeaders = headers.map((h) => h.trim().toLowerCase());
  const headerErrors: string[] = [];
  for (const req of cfg.requiredHeaders) {
    if (!normalizedHeaders.includes(req.toLowerCase())) {
      headerErrors.push(`Missing required column "${req}".`);
    }
  }

  const getCell = (row: Record<string, unknown>, col: string): unknown => {
    if (col in row) return row[col];
    const matchKey = Object.keys(row).find((k) => k.trim().toLowerCase() === col.toLowerCase());
    return matchKey ? row[matchKey] : '';
  };

  const existingCustomerKeys = new Set(
    context.customers.map(
      (c) => `${c.fullName.trim().toLowerCase()}|${c.phone.replace(/\s+/g, '')}`
    )
  );
  const existingSupplierNames = new Set(context.suppliers.map((s) => s.name.trim().toLowerCase()));
  const seenKeysInFile = new Set<string>();

  const parsedRows: ParsedExtendedRow[] = [];
  let totalFinancialImpact = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNumber = i + 2;
    const isExample = isRowMarkedAsExample(row);
    const issues: ExtendedRowIssue[] = [];

    if (isExample && !includeExamples) {
      parsedRows.push({
        rowNumber,
        isExample: true,
        reference: '[EXAMPLE]',
        summary: 'Example template row — automatically excluded',
        raw: row,
        normalized: {},
        issues: [],
        status: 'example_skipped',
      });
      continue;
    }

    let reference = `Row ${rowNumber}`;
    let summary = '';
    const normalized: Record<string, unknown> = {};
    let isDup = false;

    if (templateType === 'payments') {
      const paidDate = parseIsoDateLoose(getCell(row, 'Payment Date'));
      const customerName = String(getCell(row, 'Customer') ?? '').trim();
      const phone = String(getCell(row, 'Phone') ?? '').trim();
      const ref = String(getCell(row, 'Reference') ?? '').trim();
      const typeRaw = String(getCell(row, 'Type') ?? '').trim().toLowerCase();
      const methodRaw = String(getCell(row, 'Method') ?? '').trim();
      const amount = parseNum(getCell(row, 'Amount'));
      const notes = String(getCell(row, 'Notes') ?? '').trim();

      if (!paidDate) issues.push({ severity: 'error', field: 'Payment Date', code: 'INVALID_DATE', message: 'Valid Payment Date is required.' });
      if (!customerName) issues.push({ severity: 'error', field: 'Customer', code: 'MISSING_CUSTOMER', message: 'Customer name is required.' });
      if (amount === null || amount <= 0) issues.push({ severity: 'error', field: 'Amount', code: 'INVALID_AMOUNT', message: 'Amount must be > 0.' });

      const source = typeRaw.includes('advance') ? 'advance_payment' : 'debt_repayment';
      const dupKey = `${paidDate}|${customerName.toLowerCase()}|${ref.toLowerCase()}|${Math.round(amount || 0)}`;
      if (paidDate && customerName && amount && amount > 0) {
        if (seenKeysInFile.has(dupKey)) {
          isDup = true;
          issues.push({ severity: 'duplicate', field: 'Reference', code: 'DUP_FILE', message: 'Duplicate payment row in file.' });
        }
        seenKeysInFile.add(dupKey);
      }

      reference = ref || `${customerName} (${paidDate || 'No date'})`;
      summary = `${customerName} · ${source === 'advance_payment' ? 'Advance' : 'Debt Repayment'} · TZS ${(amount || 0).toLocaleString()}`;
      Object.assign(normalized, {
        paidDate: paidDate || '',
        customerName,
        phone,
        reference: ref || `IMP-PAY-${rowNumber}`,
        source,
        paymentMethod: normalizeMethod(methodRaw),
        amount: amount || 0,
        notes,
      });
      if (issues.every((x) => x.severity !== 'error') && !isDup) totalFinancialImpact += amount || 0;
    } else if (templateType === 'customers') {
      const fullName = String(getCell(row, 'Full Name') ?? '').trim();
      const phone = String(getCell(row, 'Phone') ?? '').trim();
      const altPhone = String(getCell(row, 'Alt Phone') ?? '').trim();
      const email = String(getCell(row, 'Email') ?? '').trim();
      const address = String(getCell(row, 'Location') ?? '').trim();
      const region = String(getCell(row, 'Region') ?? '').trim();
      const district = String(getCell(row, 'District') ?? '').trim();
      const typeRaw = String(getCell(row, 'Customer Type') ?? 'existing').trim().toLowerCase();
      const notes = String(getCell(row, 'Notes') ?? '').trim();

      if (!fullName) issues.push({ severity: 'error', field: 'Full Name', code: 'MISSING_NAME', message: 'Customer Full Name is required.' });
      const customerType: CustomerType =
        typeRaw === 'potential' ? 'potential' : typeRaw === 'inactive' ? 'inactive' : 'existing';

      const exactKey = `${fullName.toLowerCase()}|${phone.replace(/\s+/g, '')}`;
      if (fullName) {
        if (existingCustomerKeys.has(exactKey)) {
          isDup = true;
          issues.push({
            severity: 'duplicate',
            field: 'Full Name',
            code: 'EXISTING_EXACT',
            message: `Exact customer match (${fullName} / ${phone || 'no phone'}) already exists — skipped to prevent duplicates.`,
          });
        } else if (seenKeysInFile.has(exactKey)) {
          isDup = true;
          issues.push({ severity: 'duplicate', field: 'Full Name', code: 'DUP_FILE', message: 'Duplicate customer row in uploaded file.' });
        }
        seenKeysInFile.add(exactKey);
      }

      reference = fullName || `Row ${rowNumber}`;
      summary = `${fullName} · ${phone || 'No phone'} · ${customerType}`;
      Object.assign(normalized, {
        fullName,
        phone,
        altPhone,
        email,
        address,
        region,
        district,
        customerType,
        notes,
      });
    } else if (templateType === 'follow_ups') {
      const customerName = String(getCell(row, 'Customer') ?? '').trim();
      const phone = String(getCell(row, 'Phone') ?? '').trim();
      const dueDate = parseIsoDateLoose(getCell(row, 'Due Date'));
      const statusRaw = String(getCell(row, 'Status') ?? 'upcoming').trim().toLowerCase();
      const reason = String(getCell(row, 'Reason') ?? '').trim();
      const recommendedAction = String(getCell(row, 'Recommended Action') ?? '').trim();
      const notes = String(getCell(row, 'Notes') ?? '').trim();

      if (!customerName) issues.push({ severity: 'error', field: 'Customer', code: 'MISSING_CUSTOMER', message: 'Customer name is required.' });
      if (!dueDate) issues.push({ severity: 'error', field: 'Due Date', code: 'INVALID_DATE', message: 'Valid Due Date is required.' });
      if (!reason) issues.push({ severity: 'error', field: 'Reason', code: 'MISSING_REASON', message: 'Follow-up Reason is required.' });

      const allowedStatuses: FollowUpStatus[] = ['overdue', 'due_today', 'upcoming', 'interested', 'contacted', 'completed', 'no_further_action'];
      const status: FollowUpStatus = allowedStatuses.includes(statusRaw as FollowUpStatus)
        ? (statusRaw as FollowUpStatus)
        : 'upcoming';

      reference = `${customerName} (${dueDate || 'No date'})`;
      summary = `${customerName} · Due ${dueDate || '?'} · ${reason}`;
      Object.assign(normalized, {
        customerName,
        phone,
        dueDate: dueDate || '',
        status,
        reason,
        recommendedAction,
        notes,
      });
    } else if (templateType === 'debts') {
      const customerName = String(getCell(row, 'Customer') ?? '').trim();
      const phone = String(getCell(row, 'Phone') ?? '').trim();
      const ref = String(getCell(row, 'Reference') ?? '').trim();
      const originalAmount = parseNum(getCell(row, 'Original Amount'));
      const amountPaid = parseNum(getCell(row, 'Amount Paid')) ?? 0;
      const balance = parseNum(getCell(row, 'Balance'));
      const dueDate = parseIsoDateLoose(getCell(row, 'Due Date')) || '';
      const notes = String(getCell(row, 'Notes') ?? '').trim();

      if (!customerName) issues.push({ severity: 'error', field: 'Customer', code: 'MISSING_CUSTOMER', message: 'Customer name is required.' });
      if (originalAmount === null || originalAmount <= 0) {
        issues.push({ severity: 'error', field: 'Original Amount', code: 'INVALID_ORIG', message: 'Original Amount must be > 0.' });
      }
      if (balance === null || balance < 0) {
        issues.push({ severity: 'error', field: 'Balance', code: 'INVALID_BAL', message: 'Balance must be >= 0.' });
      }
      if (originalAmount !== null && balance !== null && Math.abs(originalAmount - amountPaid - balance) > 1) {
        issues.push({
          severity: 'warning',
          field: 'Balance',
          code: 'BALANCE_MISMATCH',
          message: `Original (${originalAmount}) - Paid (${amountPaid}) ≠ Balance (${balance}). Uploaded Balance will be preserved.`,
        });
      }

      reference = ref || customerName;
      summary = `${customerName} · Balance TZS ${(balance || 0).toLocaleString()} (of ${(originalAmount || 0).toLocaleString()})`;
      Object.assign(normalized, {
        customerName,
        phone,
        reference: ref,
        originalAmount: originalAmount || 0,
        amountPaid: Math.max(0, amountPaid),
        balance: Math.max(0, balance || 0),
        dueDate,
        notes: [ref ? `Ref: ${ref}` : '', notes].filter(Boolean).join(' · '),
      });
      if (issues.every((x) => x.severity !== 'error')) totalFinancialImpact += balance || 0;
    } else if (templateType === 'orders') {
      const orderDate = parseIsoDateLoose(getCell(row, 'Order Date'));
      const orderNumber = String(getCell(row, 'Order Number') ?? '').trim();
      const customerName = String(getCell(row, 'Customer') ?? '').trim();
      const phone = String(getCell(row, 'Phone') ?? '').trim();
      const productName = String(getCell(row, 'Product') ?? '').trim();
      const qty = parseNum(getCell(row, 'Qty'));
      const unitPrice = parseNum(getCell(row, 'Unit Price'));
      const fulfilmentRaw = String(getCell(row, 'Fulfilment') ?? 'collection').trim().toLowerCase();
      const statusRaw = String(getCell(row, 'Status') ?? 'completed').trim().toLowerCase();
      const notes = String(getCell(row, 'Notes') ?? '').trim();

      if (!orderDate) issues.push({ severity: 'error', field: 'Order Date', code: 'INVALID_DATE', message: 'Valid Order Date is required.' });
      if (!orderNumber) issues.push({ severity: 'error', field: 'Order Number', code: 'MISSING_ORDER_NO', message: 'Order Number is required.' });
      if (!customerName) issues.push({ severity: 'error', field: 'Customer', code: 'MISSING_CUSTOMER', message: 'Customer is required.' });
      if (!productName) issues.push({ severity: 'error', field: 'Product', code: 'MISSING_PRODUCT', message: 'Product is required.' });
      if (qty === null || qty <= 0) issues.push({ severity: 'error', field: 'Qty', code: 'INVALID_QTY', message: 'Qty must be > 0.' });
      if (unitPrice === null || unitPrice < 0) issues.push({ severity: 'error', field: 'Unit Price', code: 'INVALID_PRICE', message: 'Unit Price must be >= 0.' });

      const lineTotal = (qty || 0) * (unitPrice || 0);
      reference = orderNumber || `Row ${rowNumber}`;
      summary = `${orderNumber} · ${customerName} · ${productName} ×${qty || 0} (TZS ${lineTotal.toLocaleString()})`;
      Object.assign(normalized, {
        orderDate: orderDate || '',
        orderNumber,
        customerName,
        phone,
        productName,
        qty: qty || 0,
        unitPrice: unitPrice || 0,
        totalAmount: lineTotal,
        fulfilmentType: fulfilmentRaw === 'delivery' ? 'delivery' : 'collection',
        status: statusRaw || 'completed',
        notes,
      });
      if (issues.every((x) => x.severity !== 'error')) totalFinancialImpact += lineTotal;
    } else if (templateType === 'suppliers') {
      const supplierName = String(getCell(row, 'Supplier Name') ?? '').trim();
      const contactPerson = String(getCell(row, 'Contact Person') ?? '').trim();
      const phone = String(getCell(row, 'Phone') ?? '').trim();
      const email = String(getCell(row, 'Email') ?? '').trim();
      const address = String(getCell(row, 'Address') ?? '').trim();
      const productsSupplied = String(getCell(row, 'Products Supplied') ?? '').trim();
      const openingBalance = parseNum(getCell(row, 'Opening Balance')) ?? 0;
      const notes = String(getCell(row, 'Notes') ?? '').trim();

      if (!supplierName) issues.push({ severity: 'error', field: 'Supplier Name', code: 'MISSING_NAME', message: 'Supplier Name is required.' });
      if (openingBalance < 0) issues.push({ severity: 'error', field: 'Opening Balance', code: 'NEG_BAL', message: 'Opening Balance cannot be negative.' });

      const key = supplierName.toLowerCase();
      if (supplierName) {
        if (existingSupplierNames.has(key)) {
          isDup = true;
          issues.push({ severity: 'duplicate', field: 'Supplier Name', code: 'EXISTING_SUPPLIER', message: `Supplier "${supplierName}" already exists.` });
        } else if (seenKeysInFile.has(key)) {
          isDup = true;
          issues.push({ severity: 'duplicate', field: 'Supplier Name', code: 'DUP_FILE', message: 'Duplicate supplier inside uploaded file.' });
        }
        seenKeysInFile.add(key);
      }

      reference = supplierName || `Row ${rowNumber}`;
      summary = `${supplierName} · ${contactPerson || phone || 'No contact'} · Balance TZS ${openingBalance.toLocaleString()}`;
      Object.assign(normalized, {
        name: supplierName,
        contactPerson,
        phone,
        email,
        address,
        productsSupplied,
        openingBalance: Math.max(0, openingBalance),
        notes,
      });
      if (issues.every((x) => x.severity !== 'error') && !isDup) totalFinancialImpact += Math.max(0, openingBalance);
    } else if (templateType === 'staff') {
      const fullName = String(getCell(row, 'Full Name') ?? '').trim();
      const email = String(getCell(row, 'Email') ?? '').trim().toLowerCase();
      const roleRaw = String(getCell(row, 'Role') ?? 'cashier').trim().toLowerCase();

      if (!fullName) issues.push({ severity: 'error', field: 'Full Name', code: 'MISSING_NAME', message: 'Staff Full Name is required.' });
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        issues.push({ severity: 'error', field: 'Email', code: 'INVALID_EMAIL', message: 'Valid Email address is required.' });
      }
      const allowedRoles: StaffRole[] = ['manager', 'pharmacist', 'cashier', 'inventory_clerk', 'accountant', 'custom'];
      if (!allowedRoles.includes(roleRaw as StaffRole)) {
        issues.push({
          severity: 'error',
          field: 'Role',
          code: 'INVALID_ROLE',
          message: `Role must be one of: ${allowedRoles.join(', ')}.`,
        });
      }

      if (email) {
        if (seenKeysInFile.has(email)) {
          isDup = true;
          issues.push({ severity: 'duplicate', field: 'Email', code: 'DUP_FILE', message: 'Duplicate staff email in file.' });
        }
        seenKeysInFile.add(email);
      }

      reference = email || fullName || `Row ${rowNumber}`;
      summary = `${fullName} · ${email} · Role: ${roleRaw}`;
      Object.assign(normalized, {
        fullName,
        email,
        role: (allowedRoles.includes(roleRaw as StaffRole) ? roleRaw : 'cashier') as StaffRole,
      });
    }

    const hasError = issues.some((x) => x.severity === 'error');
    const hasWarn = issues.some((x) => x.severity === 'warning');
    const status: ParsedExtendedRow['status'] = hasError
      ? 'invalid'
      : isDup
        ? 'duplicate'
        : hasWarn
          ? 'warning'
          : 'valid';

    parsedRows.push({
      rowNumber,
      isExample,
      reference,
      summary,
      raw: row,
      normalized,
      issues,
      status,
    });
  }

  return {
    templateType,
    headerErrors,
    totalRows: parsedRows.length,
    rows: parsedRows,
    validCount: parsedRows.filter((r) => r.status === 'valid' || r.status === 'warning').length,
    invalidCount: parsedRows.filter((r) => r.status === 'invalid').length,
    warningCount: parsedRows.filter((r) => r.status === 'warning').length,
    duplicateCount: parsedRows.filter((r) => r.status === 'duplicate').length,
    exampleSkippedCount: parsedRows.filter((r) => r.status === 'example_skipped').length,
    totalFinancialImpact,
  };
}
