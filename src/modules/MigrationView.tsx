import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Database,
  Download,
  Edit3,
  FileDown,
  FileSpreadsheet,
  History,
  KeyRound,
  Package,
  Play,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Upload,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  createCustomer,
  createExpense,
  createFollowUp,
  createImportBatchRecord,
  createManualDebt,
  createProduct,
  createStaffInvite,
  createSupplier,
  listImportBatches,
  recordSale,
  recordStandalonePayment,
  rollbackImportBatch,
  updateProduct,
} from '../lib/firestoreService';
import {
  applyColumnMapping,
  buildAutoColumnMapping,
  downloadErrorReportCsv,
  downloadErrorReportExcel,
  downloadExcelTemplate,
  EXPENSES_HEADERS,
  exportTemplateDataToExcel,
  generateImportBatchId,
  isExtendedTemplate,
  parseExcelOrCsvBuffer,
  PRODUCTS_HEADERS,
  SALES_HEADERS,
  TEMPLATE_HEADERS,
  validateExpensesUpload,
  validateProductsUpload,
  validateSalesUpload,
  type AnyValidationResult,
  type ErrorReportRow,
  type ExpensesValidationResult,
  type ProductsValidationResult,
  type SalesValidationResult,
} from '../lib/excelImportEngine';
import {
  EXTENDED_TEMPLATE_CONFIGS,
  validateExtendedUpload,
  type ExtendedTemplateType,
  type ExtendedValidationResult,
  type ParsedExtendedRow,
} from '../lib/extendedImportTemplates';
import {
  downloadJson,
  formatMoney as formatCurrency,
  formatDateTime as formatTimestamp,
  todayIsoDate,
} from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import { ReconciliationPanel } from './ReconciliationPanel';
import { Base44FollowUpMigrationCard } from './Base44FollowUpMigrationCard';
import type {
  Customer,
  CustomerOrder,
  CustomerType,
  Debt,
  DebtPayment,
  Expense,
  ExpensePaymentMethod,
  FinanceEntry,
  FollowUpItem,
  FollowUpStatus,
  ImportBatch,
  ImportBatchSnapshot,
  ImportTemplateType,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  StaffPermissions,
  StaffRole,
  Supplier,
  Tenant,
} from '../types/erp';

interface MigrationViewProps {
  tenant: Tenant;
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  debts: Debt[];
  debtPayments?: DebtPayment[];
  followUps?: FollowUpItem[];
  orders?: CustomerOrder[];
  suppliers?: Supplier[];
  financeEntries: FinanceEntry[];
  isOwner: boolean;
  userDisplayName: string;
  userEmail: string;
  canWrite: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

type CenterTab = 'import' | 'reconciliation' | 'batches' | 'export';
type PreviewFilter = 'all' | 'valid' | 'warning' | 'duplicate_or_update' | 'invalid';
type CombinedValidationResult = AnyValidationResult | ExtendedValidationResult;

interface ImportExecutionReport {
  batchId: string;
  templateType: ImportTemplateType;
  fileName: string;
  timestamp: string;
  importedByName: string;
  importedByEmail: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  createdCustomersCount: number;
  createdDebtsCount: number;
  errorRows: ErrorReportRow[];
}

interface TemplateMetaItem {
  title: string;
  shortTitle: string;
  subtitle: string;
  group: 'core' | 'extended';
  headers: readonly string[];
  icon: React.ReactNode;
  accent: string;
  notes: string[];
}

const TEMPLATE_META: Record<ImportTemplateType, TemplateMetaItem> = {
  sales: {
    title: 'Sales Template',
    shortTitle: 'Sales',
    group: 'core',
    subtitle:
      'Import historical sales with exact dates, multi-line receipts, historical buy/sell unit prices, profit & unpaid balances.',
    headers: SALES_HEADERS,
    icon: <ShoppingCart className="w-5 h-5" />,
    accent: 'bg-[#EEF2FB] text-[#132B67] dark:bg-sky-950/60 dark:text-sky-300',
    notes: [
      'Accepts "Sales Date" (standard) or legacy "Date" header seamlessly.',
      'Multiple lines sharing the same Receipt are automatically grouped into ONE sale transaction.',
      'Historical Buy/unit & Sell/unit are preserved and never overwritten by today’s product prices.',
      'Unpaid / Credit balances create customer debt records and are never counted as cash received.',
    ],
  },
  expenses: {
    title: 'Expenses Template',
    shortTitle: 'Expenses',
    group: 'core',
    subtitle:
      'Import operating expenses preserving original expense dates, categories, payment methods, and TZS amounts.',
    headers: EXPENSES_HEADERS,
    icon: <Wallet className="w-5 h-5" />,
    accent: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    notes: [
      'Original expense dates are preserved accurately for financial reports and analytics.',
      'New expense categories are supported automatically.',
      'Duplicate rows (same Date, Title & Amount) are detected and skipped safely.',
    ],
  },
  products: {
    title: 'Products and Stock Template',
    shortTitle: 'Products & Stock',
    group: 'core',
    subtitle:
      'Import or update product catalog with selling price, owner-only buying cost, stock quantities, and validated stock value.',
    headers: PRODUCTS_HEADERS,
    icon: <Package className="w-5 h-5" />,
    accent: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    notes: [
      'VALUE is checked against BUYING × STOCK; any mismatch is highlighted before import.',
      'Buying prices are stored privately in owner-only cost records.',
      'Existing products are protected from accidental overwrites unless you explicitly confirm updates.',
    ],
  },
  payments: {
    title: EXTENDED_TEMPLATE_CONFIGS.payments.title,
    shortTitle: 'Payments',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.payments.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.payments.headers,
    icon: <CreditCard className="w-5 h-5" />,
    accent: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    notes: EXTENDED_TEMPLATE_CONFIGS.payments.instructions,
  },
  customers: {
    title: EXTENDED_TEMPLATE_CONFIGS.customers.title,
    shortTitle: 'Customers',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.customers.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.customers.headers,
    icon: <Users className="w-5 h-5" />,
    accent: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
    notes: EXTENDED_TEMPLATE_CONFIGS.customers.instructions,
  },
  follow_ups: {
    title: EXTENDED_TEMPLATE_CONFIGS.follow_ups.title,
    shortTitle: 'Follow-ups',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.follow_ups.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.follow_ups.headers,
    icon: <Bell className="w-5 h-5" />,
    accent: 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
    notes: EXTENDED_TEMPLATE_CONFIGS.follow_ups.instructions,
  },
  debts: {
    title: EXTENDED_TEMPLATE_CONFIGS.debts.title,
    shortTitle: 'Debts',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.debts.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.debts.headers,
    icon: <Receipt className="w-5 h-5" />,
    accent: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    notes: EXTENDED_TEMPLATE_CONFIGS.debts.instructions,
  },
  orders: {
    title: EXTENDED_TEMPLATE_CONFIGS.orders.title,
    shortTitle: 'Orders',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.orders.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.orders.headers,
    icon: <ClipboardList className="w-5 h-5" />,
    accent: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
    notes: EXTENDED_TEMPLATE_CONFIGS.orders.instructions,
  },
  suppliers: {
    title: EXTENDED_TEMPLATE_CONFIGS.suppliers.title,
    shortTitle: 'Suppliers',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.suppliers.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.suppliers.headers,
    icon: <Building2 className="w-5 h-5" />,
    accent: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
    notes: EXTENDED_TEMPLATE_CONFIGS.suppliers.instructions,
  },
  staff: {
    title: EXTENDED_TEMPLATE_CONFIGS.staff.title,
    shortTitle: 'Staff',
    group: 'extended',
    subtitle: EXTENDED_TEMPLATE_CONFIGS.staff.subtitle,
    headers: EXTENDED_TEMPLATE_CONFIGS.staff.headers,
    icon: <UserPlus className="w-5 h-5" />,
    accent: 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300',
    notes: EXTENDED_TEMPLATE_CONFIGS.staff.instructions,
  },
};

const CORE_TEMPLATES: ImportTemplateType[] = ['sales', 'expenses', 'products'];
const EXTENDED_TEMPLATES: ExtendedTemplateType[] = [
  'payments',
  'customers',
  'follow_ups',
  'debts',
  'orders',
  'suppliers',
  'staff',
];

const WORKFLOW_STEPS = [
  { num: 1, label: 'Template' },
  { num: 2, label: 'Upload' },
  { num: 3, label: 'Preview & Map' },
  { num: 4, label: 'Validate' },
  { num: 5, label: 'Confirm' },
  { num: 6, label: 'Import' },
  { num: 7, label: 'Report' },
] as const;

function buildDefaultPermissionsForRole(role: StaffRole): StaffPermissions {
  const base: StaffPermissions = {
    canViewDashboard: true,
    canManageSales: false,
    canManageOrders: false,
    canManageMarketplace: false,
    canManageInventory: false,
    canManageExpenses: false,
    canManageCustomers: false,
    canManageSms: false,
    canManageFollowUps: false,
    canManageDebts: false,
    canManageSuppliers: false,
    canManageSavings: false,
    canViewReports: false,
    canManageTeam: false,
    canViewAuditTrail: false,
    canManageSettings: false,
  };
  if (role === 'manager') {
    return {
      ...base,
      canManageSales: true,
      canManageOrders: true,
      canManageMarketplace: true,
      canManageInventory: true,
      canManageExpenses: true,
      canManageCustomers: true,
      canManageSms: true,
      canManageFollowUps: true,
      canManageDebts: true,
      canManageSuppliers: true,
      canViewReports: true,
      canViewAuditTrail: true,
    };
  }
  if (role === 'pharmacist') {
    return {
      ...base,
      canManageSales: true,
      canManageOrders: true,
      canManageInventory: true,
      canManageCustomers: true,
      canManageFollowUps: true,
    };
  }
  if (role === 'cashier') {
    return {
      ...base,
      canManageSales: true,
      canManageOrders: true,
      canManageCustomers: true,
      canManageDebts: true,
    };
  }
  if (role === 'inventory_clerk') {
    return {
      ...base,
      canManageInventory: true,
      canManageMarketplace: true,
      canManageSuppliers: true,
    };
  }
  if (role === 'accountant') {
    return {
      ...base,
      canManageExpenses: true,
      canManageDebts: true,
      canManageSuppliers: true,
      canViewReports: true,
      canViewAuditTrail: true,
    };
  }
  return base;
}

export const MigrationView: React.FC<MigrationViewProps> = ({
  tenant,
  products,
  productCosts,
  customers,
  sales,
  saleFinancials,
  expenses,
  debts,
  debtPayments = [],
  followUps = [],
  suppliers = [],
  financeEntries,
  isOwner,
  userDisplayName,
  userEmail,
  canWrite,
  readOnlyReason,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<CenterTab>('import');
  const [templateType, setTemplateType] = useState<ImportTemplateType>('sales');

  // 7-step import workflow state + raw rows for mapping & inline row editing
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedFileSize, setUploadedFileSize] = useState(0);
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [showColumnMapper, setShowColumnMapper] = useState(false);
  const [includeExampleRows, setIncludeExampleRows] = useState(false);

  const [validation, setValidation] = useState<CombinedValidationResult | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [previewPage, setPreviewPage] = useState(1);
  const [previewPageSize, setPreviewPageSize] = useState(10);

  // Inline row editor state (rowIndex = rowNumber - 2 in rawRows)
  const [editingRowNumber, setEditingRowNumber] = useState<number | null>(null);
  const [editingDraft, setEditingDraft] = useState<Record<string, string>>({});

  // Explicit review / confirmation / dry-run controls
  const [createMissingCustomers, setCreateMissingCustomers] = useState(true);
  const [discrepancyMode, setDiscrepancyMode] = useState<'keep_uploaded' | 'recalculate'>('keep_uploaded');
  const [confirmOverwriteProducts, setConfirmOverwriteProducts] = useState(false);
  const [dryRunComplete, setDryRunComplete] = useState(false);
  const [pendingBatchId, setPendingBatchId] = useState('');

  // Execution progress & report
  const [importing, setImporting] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [report, setReport] = useState<ImportExecutionReport | null>(null);
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Batch history & rollback
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [batchPage, setBatchPage] = useState(1);
  const [rollbackTarget, setRollbackTarget] = useState<ImportBatch | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [rollbackFeedback, setRollbackFeedback] = useState('');

  // Base44 user password reset helper
  const [resetEmailsText, setResetEmailsText] = useState('');
  const [resetLog, setResetLog] = useState<string[]>([]);
  const [resetBusy, setResetBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadBatches = async () => {
    if (!isOwner) return;
    setBatchesLoading(true);
    try {
      const list = await listImportBatches(tenant.id);
      setBatches(list);
    } catch {
      // Non-blocking
    } finally {
      setBatchesLoading(false);
    }
  };

  useEffect(() => {
    void loadBatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.id, isOwner]);

  const runValidationPipeline = (
    tpl: ImportTemplateType,
    headers: string[],
    rows: Array<Record<string, unknown>>,
    mapping: Record<string, string>,
    useMapping: boolean,
    includeEx: boolean
  ): CombinedValidationResult => {
    const targetHeaders = TEMPLATE_HEADERS[tpl];
    const effective = useMapping ? applyColumnMapping(rows, targetHeaders, mapping) : { headers, rows };

    if (tpl === 'sales') {
      return validateSalesUpload(effective.headers, effective.rows, sales, customers, products, {
        includeExamples: includeEx,
      });
    }
    if (tpl === 'expenses') {
      return validateExpensesUpload(effective.headers, effective.rows, expenses, {
        includeExamples: includeEx,
      });
    }
    if (tpl === 'products') {
      return validateProductsUpload(effective.headers, effective.rows, products, productCosts, {
        includeExamples: includeEx,
      });
    }
    return validateExtendedUpload(
      tpl,
      effective.headers,
      effective.rows,
      { customers, debts, followUps, suppliers },
      { includeExamples: includeEx }
    );
  };

  const resetWorkflow = (nextTemplate?: ImportTemplateType) => {
    if (nextTemplate) setTemplateType(nextTemplate);
    setCurrentStep(1);
    setUploadedFileName('');
    setUploadedFileSize(0);
    setRawHeaders([]);
    setRawRows([]);
    setColumnMapping({});
    setShowColumnMapper(false);
    setIncludeExampleRows(false);
    setValidation(null);
    setPreviewFilter('all');
    setPreviewPage(1);
    setEditingRowNumber(null);
    setConfirmOverwriteProducts(false);
    setDiscrepancyMode('keep_uploaded');
    setCreateMissingCustomers(true);
    setDryRunComplete(false);
    setPendingBatchId('');
    setProgressPct(0);
    setProgressLabel('');
    setReport(null);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileProcess = async (file: File) => {
    setError('');
    setReport(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls') && !lower.endsWith('.csv')) {
      setError('Unsupported file format. Please upload an .xlsx, .xls, or .csv file.');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const { headers, rows } = parseExcelOrCsvBuffer(buffer, file.name);
      if (rows.length === 0) {
        setError('The uploaded file contains headers only and no data rows.');
        return;
      }

      const targetHeaders = TEMPLATE_HEADERS[templateType];
      const autoMap = buildAutoColumnMapping(headers, targetHeaders, {
        'Sales Date': ['Date', 'Sale Date', 'Transaction Date'],
        Date: ['Expense Date', 'Sales Date'],
      });

      const directResult = runValidationPipeline(templateType, headers, rows, autoMap, false, false);
      const needsMapper = directResult.headerErrors.length > 0;
      const finalResult = needsMapper
        ? runValidationPipeline(templateType, headers, rows, autoMap, true, false)
        : directResult;

      setUploadedFileName(file.name);
      setUploadedFileSize(file.size);
      setRawHeaders(headers);
      setRawRows(rows);
      setColumnMapping(autoMap);
      setShowColumnMapper(needsMapper);
      setIncludeExampleRows(false);
      setValidation(finalResult);
      setConfirmOverwriteProducts(false);
      setDryRunComplete(false);
      setPreviewFilter('all');
      setPreviewPage(1);
      setPendingBatchId(generateImportBatchId(templateType));
      setCurrentStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse uploaded spreadsheet.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyMappingOrToggle = (nextMapping: Record<string, string>, nextIncludeEx: boolean) => {
    setColumnMapping(nextMapping);
    setIncludeExampleRows(nextIncludeEx);
    const result = runValidationPipeline(
      templateType,
      rawHeaders,
      rawRows,
      nextMapping,
      true,
      nextIncludeEx
    );
    setValidation(result);
    setDryRunComplete(false);
  };

  const openInlineRowEditor = (rowNumber: number) => {
    const idx = rowNumber - 2;
    const targetHeaders = TEMPLATE_HEADERS[templateType];
    const mapped = applyColumnMapping(rawRows, targetHeaders, columnMapping);
    const sourceRow = mapped.rows[idx] || rawRows[idx];
    if (!sourceRow) return;
    const draft: Record<string, string> = {};
    for (const h of targetHeaders) {
      draft[h] = String(sourceRow[h] ?? '');
    }
    setEditingRowNumber(rowNumber);
    setEditingDraft(draft);
  };

  const handleSaveInlineRowFix = () => {
    if (editingRowNumber === null) return;
    const idx = editingRowNumber - 2;
    const targetHeaders = TEMPLATE_HEADERS[templateType];
    const nextRaw = rawRows.map((row, i) => {
      if (i !== idx) return row;
      const updated = { ...row };
      for (const h of targetHeaders) {
        const srcCol = columnMapping[h] || h;
        updated[srcCol] = editingDraft[h] ?? '';
        updated[h] = editingDraft[h] ?? '';
      }
      return updated;
    });
    setRawRows(nextRaw);
    const result = runValidationPipeline(
      templateType,
      rawHeaders,
      nextRaw,
      columnMapping,
      showColumnMapper || Object.keys(columnMapping).length > 0,
      includeExampleRows
    );
    setValidation(result);
    setDryRunComplete(false);
    setEditingRowNumber(null);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleFileProcess(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (!canWrite || importing) return;
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileProcess(file);
  };

  // Filtered preview rows
  const filteredPreviewItems = useMemo(() => {
    if (!validation) return [];
    const matchFilter = (status: string) => {
      if (previewFilter === 'all') return status !== 'example_skipped';
      if (previewFilter === 'valid') return status === 'valid';
      if (previewFilter === 'warning') return status === 'warning';
      if (previewFilter === 'duplicate_or_update') return status === 'duplicate' || status === 'update';
      if (previewFilter === 'invalid') return status === 'invalid';
      return true;
    };
    return (validation.rows as Array<{ status: string; rowNumber: number }>).filter((r) =>
      matchFilter(r.status)
    );
  }, [validation, previewFilter]);

  const paginatedPreviewItems = useMemo(() => {
    const start = (previewPage - 1) * previewPageSize;
    return filteredPreviewItems.slice(start, start + previewPageSize);
  }, [filteredPreviewItems, previewPage, previewPageSize]);

  // Confirmation & Dry-Run summary numbers
  const confirmSummary = useMemo(() => {
    if (!validation) {
      return {
        totalUploaded: 0,
        validCount: 0,
        invalidCount: 0,
        duplicateCount: 0,
        exampleSkippedCount: 0,
        recordsToCreate: 0,
        recordsToUpdate: 0,
        warningCount: 0,
        hasHeaderError: false,
        financialImpactLabel: '',
        financialImpactDetails: [] as Array<{ label: string; value: string }>,
      };
    }

    const hasHeaderError = validation.headerErrors.length > 0;
    const exampleSkippedCount = validation.exampleSkippedCount || 0;

    if (validation.templateType === 'sales') {
      const v = validation as SalesValidationResult;
      const actionable = v.groupedTransactions.filter((t) => !t.isInvalid && !t.isDuplicate);
      const useRecalc = discrepancyMode === 'recalculate';
      const totalRev = actionable.reduce(
        (a, t) => a + (useRecalc ? t.calcTotalSales : t.uploadedTotalSales),
        0
      );
      const totalCost = actionable.reduce(
        (a, t) => a + (useRecalc ? t.calcTotalCost : t.uploadedTotalCost),
        0
      );
      const totalProfit = actionable.reduce(
        (a, t) => a + (useRecalc ? t.calcProfit : t.uploadedProfit),
        0
      );
      const totalCash = actionable.reduce((a, t) => a + t.amountPaid, 0);
      const totalUnpaid = actionable.reduce((a, t) => a + t.balanceDue, 0);
      return {
        totalUploaded: v.totalRows,
        validCount: v.validTransactionCount,
        invalidCount: v.invalidRowCount,
        duplicateCount: v.duplicateTransactionCount,
        exampleSkippedCount,
        recordsToCreate: v.validTransactionCount,
        recordsToUpdate: 0,
        warningCount: v.warningRowCount,
        hasHeaderError,
        financialImpactLabel: `Total Sales: ${formatCurrency(totalRev, tenant.currency)}`,
        financialImpactDetails: [
          { label: 'Sales Revenue Added', value: formatCurrency(totalRev, tenant.currency) },
          { label: 'Historical Cost Added', value: formatCurrency(totalCost, tenant.currency) },
          { label: 'Gross Profit Added', value: formatCurrency(totalProfit, tenant.currency) },
          { label: 'Cash Collected', value: formatCurrency(totalCash, tenant.currency) },
          { label: 'Unpaid Credit / Debts', value: formatCurrency(totalUnpaid, tenant.currency) },
        ],
      };
    }

    if (validation.templateType === 'expenses') {
      const v = validation as ExpensesValidationResult;
      const actionable = v.rows.filter((r) => r.status === 'valid' || r.status === 'warning');
      const totalExp = actionable.reduce((a, r) => a + r.amount, 0);
      return {
        totalUploaded: v.totalRows,
        validCount: v.validCount,
        invalidCount: v.invalidCount,
        duplicateCount: v.duplicateCount,
        exampleSkippedCount,
        recordsToCreate: v.validCount,
        recordsToUpdate: 0,
        warningCount: v.warningCount,
        hasHeaderError,
        financialImpactLabel: `Expenses Added: ${formatCurrency(totalExp, tenant.currency)}`,
        financialImpactDetails: [
          { label: 'Operating Expenses Added', value: formatCurrency(totalExp, tenant.currency) },
          { label: 'New Expense Categories', value: String(v.newCategories.length) },
        ],
      };
    }

    if (validation.templateType === 'products') {
      const v = validation as ProductsValidationResult;
      const actionable = v.rows.filter(
        (r) =>
          r.status === 'valid' ||
          r.status === 'warning' ||
          (r.status === 'update' && confirmOverwriteProducts)
      );
      const totalStockVal = actionable.reduce((a, r) => a + r.calcValue, 0);
      const totalUnits = actionable.reduce((a, r) => a + r.stockQuantity, 0);
      return {
        totalUploaded: v.totalRows,
        validCount: v.createCount + (confirmOverwriteProducts ? v.existingMatchCount : 0),
        invalidCount: v.invalidCount,
        duplicateCount: v.duplicateInFileCount + (confirmOverwriteProducts ? 0 : v.existingMatchCount),
        exampleSkippedCount,
        recordsToCreate: v.createCount,
        recordsToUpdate: confirmOverwriteProducts ? v.existingMatchCount : 0,
        warningCount: v.warningCount,
        hasHeaderError,
        financialImpactLabel: `Stock Cost Value: ${formatCurrency(totalStockVal, tenant.currency)}`,
        financialImpactDetails: [
          { label: 'Total Stock Units', value: totalUnits.toLocaleString() },
          { label: 'Calculated Stock Cost Value', value: formatCurrency(totalStockVal, tenant.currency) },
        ],
      };
    }

    const v = validation as ExtendedValidationResult;
    return {
      totalUploaded: v.totalRows - v.exampleSkippedCount,
      validCount: v.validCount,
      invalidCount: v.invalidCount,
      duplicateCount: v.duplicateCount,
      exampleSkippedCount,
      recordsToCreate: v.validCount,
      recordsToUpdate: 0,
      warningCount: v.warningCount,
      hasHeaderError,
      financialImpactLabel:
        v.totalFinancialImpact > 0
          ? `Financial Volume: ${formatCurrency(v.totalFinancialImpact, tenant.currency)}`
          : `${v.validCount} records ready`,
      financialImpactDetails:
        v.totalFinancialImpact > 0
          ? [
              {
                label: 'Estimated Monetary Volume',
                value: formatCurrency(v.totalFinancialImpact, tenant.currency),
              },
            ]
          : [],
    };
  }, [validation, confirmOverwriteProducts, discrepancyMode, tenant.currency]);

  const canProceedToImport =
    canWrite &&
    isOwner &&
    validation !== null &&
    !confirmSummary.hasHeaderError &&
    confirmSummary.recordsToCreate + confirmSummary.recordsToUpdate > 0;

  // Step 6: Execute tenant-scoped Firestore import for ALL 10 templates
  const handleConfirmAndImport = async () => {
    if (!canProceedToImport || !validation) return;

    const batchId = pendingBatchId || generateImportBatchId(validation.templateType);
    setImporting(true);
    setCurrentStep(6);
    setProgressPct(5);
    setProgressLabel('Initializing import batch...');
    setError('');

    const createdIds: string[] = [];
    const createdCustomerIds: string[] = [];
    const createdDebtIds: string[] = [];
    const updatedSnapshots: ImportBatchSnapshot[] = [];
    const errorRows: ErrorReportRow[] = [];

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    try {
      const customerMap = new Map<string, Customer>();
      for (const c of customers) customerMap.set(c.fullName.trim().toLowerCase(), c);

      if (validation.templateType === 'sales') {
        const v = validation as SalesValidationResult;
        const productByName = new Map<string, Product>();
        const productsMap: Record<string, Product> = {};
        for (const p of products) {
          productByName.set(p.name.trim().toLowerCase(), p);
          productsMap[p.id] = p;
        }

        for (const row of v.rows) {
          if (row.status === 'invalid') {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.receipt || row.product || `Row ${row.rowNumber}`,
              field: row.issues[0]?.field || 'Row',
              status: 'INVALID',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          } else if (row.status === 'duplicate') {
            skippedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.receipt || `Row ${row.rowNumber}`,
              field: 'Receipt',
              status: 'DUPLICATE_SKIPPED',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          }
        }

        const actionableTxs = v.groupedTransactions.filter((t) => !t.isInvalid && !t.isDuplicate);
        const totalOps = Math.max(1, actionableTxs.length);

        for (let idx = 0; idx < actionableTxs.length; idx++) {
          const tx = actionableTxs[idx];
          setProgressPct(Math.min(92, Math.round(((idx + 1) / totalOps) * 85) + 5));
          setProgressLabel(`Importing receipt ${tx.receipt} (${idx + 1} of ${actionableTxs.length})...`);

          try {
            let matchedCustomer: Customer | null =
              customerMap.get(tx.customerName.trim().toLowerCase()) || null;

            if (!matchedCustomer && tx.isNewCustomer && createMissingCustomers) {
              const newCustId = await createCustomer(tenant.id, {
                fullName: tx.customerName,
                phone: '',
                email: '',
                address: '',
                notes: `Created automatically via Sales Import Batch ${batchId}`,
              });
              createdCustomerIds.push(newCustId);
              const createdCustomerObj: Customer = {
                id: newCustId,
                tenantId: tenant.id,
                fullName: tx.customerName,
                phone: '',
                email: '',
                address: '',
                notes: '',
                totalPurchases: 0,
                totalDebt: 0,
                lastFollowUpDate: '',
                createdBy: userEmail || '',
                createdAt: null,
                updatedAt: null,
              };
              matchedCustomer = createdCustomerObj;
              customerMap.set(tx.customerName.trim().toLowerCase(), createdCustomerObj);
            }

            const useRecalc = discrepancyMode === 'recalculate';
            const totalCost = useRecalc ? tx.calcTotalCost : tx.uploadedTotalCost;
            const totalSales = useRecalc ? tx.calcTotalSales : tx.uploadedTotalSales;
            const profit = useRecalc ? tx.calcProfit : tx.uploadedProfit;

            const amountPaid =
              tx.paymentStatus === 'unpaid'
                ? 0
                : tx.paymentStatus === 'partial'
                  ? Math.min(totalSales, tx.amountPaid)
                  : totalSales;

            const items = tx.lines.map((line, lineIdx) => {
              const catalogMatch = productByName.get(line.product.trim().toLowerCase());
              const lineTotal = useRecalc
                ? line.calcTotalSales
                : (line.uploadedTotalSales ?? line.calcTotalSales);
              return {
                productId: catalogMatch ? catalogMatch.id : `hist_${idx}_${lineIdx}`,
                sku: catalogMatch ? catalogMatch.sku : 'HIST',
                name: line.product,
                qty: line.qty,
                unitPrice: line.sellUnit,
                costPrice: line.buyUnit,
                total: lineTotal,
              };
            });

            const res = await recordSale(tenant.id, {
              receiptNumber: tx.receipt,
              customer: matchedCustomer,
              customerNameFallback: tx.customerName,
              items,
              productsMap,
              productCostsMap: {},
              isOwnerOrAdmin: true,
              discount: 0,
              amountPaid,
              paymentMethod: tx.paymentMethod,
              notes: `Excel Import (${batchId}) • Payment: ${tx.paymentRaw}`,
              saleDate: tx.date,
              sourceRecordId: `excel_${batchId}_${tx.receipt}`,
              deductStock: false,
              preserveHistoricalFinancials: {
                totalCost,
                totalSales,
                profit,
                useItemCostPrice: true,
              },
            });

            createdIds.push(res.saleId);
            if (res.debtId) createdDebtIds.push(res.debtId);
            createdCount++;

            if (matchedCustomer) {
              matchedCustomer.totalPurchases += totalSales;
              matchedCustomer.totalDebt += Math.max(0, totalSales - amountPaid);
            }
          } catch (txErr) {
            failedCount++;
            errorRows.push({
              rowNumber: tx.lines[0]?.rowNumber || 0,
              reference: tx.receipt,
              field: 'Sale Transaction',
              status: 'IMPORT_FAILED',
              reason: txErr instanceof Error ? txErr.message : 'Failed to save sale transaction',
            });
          }
        }
      } else if (validation.templateType === 'expenses') {
        const v = validation as ExpensesValidationResult;

        for (const row of v.rows) {
          if (row.status === 'invalid') {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.title || `Row ${row.rowNumber}`,
              field: row.issues[0]?.field || 'Row',
              status: 'INVALID',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          } else if (row.status === 'duplicate') {
            skippedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.title || `Row ${row.rowNumber}`,
              field: 'Duplicate',
              status: 'DUPLICATE_SKIPPED',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          }
        }

        const actionableRows = v.rows.filter((r) => r.status === 'valid' || r.status === 'warning');
        const totalOps = Math.max(1, actionableRows.length);

        for (let idx = 0; idx < actionableRows.length; idx++) {
          const row = actionableRows[idx];
          setProgressPct(Math.min(92, Math.round(((idx + 1) / totalOps) * 85) + 5));
          setProgressLabel(`Importing expense "${row.title}" (${idx + 1} of ${actionableRows.length})...`);

          try {
            const expId = await createExpense(tenant.id, {
              title: row.title,
              category: row.category,
              description: `${row.title} (Batch ${batchId})`,
              amount: row.amount,
              paymentMethod: row.paymentMethod,
              expenseDate: row.date,
            });
            createdIds.push(expId);
            createdCount++;
          } catch (rowErr) {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.title,
              field: 'Expense',
              status: 'IMPORT_FAILED',
              reason: rowErr instanceof Error ? rowErr.message : 'Failed to save expense',
            });
          }
        }
      } else if (validation.templateType === 'products') {
        const v = validation as ProductsValidationResult;

        for (const row of v.rows) {
          if (row.status === 'invalid') {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.productName || `Row ${row.rowNumber}`,
              field: row.issues[0]?.field || 'Row',
              status: 'INVALID',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          } else if (row.status === 'duplicate') {
            skippedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.productName,
              field: 'PRODUCT',
              status: 'DUPLICATE_IN_FILE',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          } else if (row.status === 'update' && !confirmOverwriteProducts) {
            skippedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.productName,
              field: 'PRODUCT',
              status: 'PROTECTED_SKIPPED',
              reason: 'Existing product preserved because update confirmation was left unchecked.',
            });
          }
        }

        const actionableRows = v.rows.filter(
          (r) =>
            r.status === 'valid' ||
            r.status === 'warning' ||
            (r.status === 'update' && confirmOverwriteProducts)
        );
        const totalOps = Math.max(1, actionableRows.length);

        for (let idx = 0; idx < actionableRows.length; idx++) {
          const row = actionableRows[idx];
          setProgressPct(Math.min(92, Math.round(((idx + 1) / totalOps) * 85) + 5));
          setProgressLabel(
            `${row.matchedProduct ? 'Updating' : 'Creating'} product "${row.productName}" (${idx + 1} of ${actionableRows.length})...`
          );

          try {
            if (row.matchedProduct) {
              const prev = row.matchedProduct;
              updatedSnapshots.push({
                productId: prev.id,
                prevSellingPrice: prev.sellingPrice,
                prevBuyingPrice: row.matchedExistingBuyingPrice,
                prevStockQuantity: prev.stockQuantity,
                prevCategory: prev.category,
              });
              await updateProduct(
                tenant.id,
                prev.id,
                {
                  sku: prev.sku,
                  name: prev.name,
                  brandName: prev.brandName,
                  genericName: prev.genericName,
                  strength: prev.strength,
                  dosageForm: prev.dosageForm,
                  packaging: prev.packaging,
                  category: row.category || prev.category,
                  description: prev.description,
                  imageUrl: prev.imageUrl,
                  purchasePrice: row.buyingPrice,
                  suggestedBuyingPrice: row.buyingPrice,
                  sellingPrice: row.sellingPrice,
                  stockQuantity: row.stockQuantity,
                  lowStockThreshold: prev.lowStockThreshold,
                  expiryDate: prev.expiryDate,
                  unit: prev.unit,
                  isPublic: prev.isPublic,
                  requiresPrescription: prev.requiresPrescription,
                  hideWhenOutOfStock: prev.hideWhenOutOfStock,
                },
                {
                  isOwnerOrAdmin: isOwner,
                  existingPurchasePrice: prev.purchasePrice,
                  tenantMeta: { id: tenant.id, name: tenant.name, currency: tenant.currency },
                }
              );
              updatedCount++;
            } else {
              const autoSku = `SKU-${Date.now().toString(36).toUpperCase().slice(-4)}-${String(idx + 1).padStart(3, '0')}`;
              const newProdId = await createProduct(
                tenant.id,
                {
                  sku: autoSku,
                  name: row.productName,
                  category: row.category,
                  description: `Imported via Batch ${batchId}`,
                  purchasePrice: row.buyingPrice,
                  suggestedBuyingPrice: row.buyingPrice,
                  sellingPrice: row.sellingPrice,
                  stockQuantity: row.stockQuantity,
                  lowStockThreshold: 5,
                  expiryDate: '',
                  unit: 'pcs',
                  isPublic: true,
                },
                {
                  isOwnerOrAdmin: isOwner,
                  tenantMeta: { id: tenant.id, name: tenant.name, currency: tenant.currency },
                }
              );
              createdIds.push(newProdId);
              createdCount++;
            }
          } catch (rowErr) {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.productName,
              field: 'Product',
              status: 'IMPORT_FAILED',
              reason: rowErr instanceof Error ? rowErr.message : 'Failed to save product',
            });
          }
        }
      } else {
        // Extended 7 ERP Templates: payments, customers, follow_ups, debts, orders, suppliers, staff
        const v = validation as ExtendedValidationResult;

        for (const row of v.rows) {
          if (row.status === 'invalid') {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.reference,
              field: row.issues[0]?.field || 'Row',
              status: 'INVALID',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          } else if (row.status === 'duplicate') {
            skippedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.reference,
              field: row.issues[0]?.field || 'Duplicate',
              status: 'DUPLICATE_SKIPPED',
              reason: row.issues.map((i) => i.message).join(' | '),
            });
          } else if (row.status === 'example_skipped') {
            skippedCount++;
          }
        }

        const actionableRows = v.rows.filter((r) => r.status === 'valid' || r.status === 'warning');
        const totalOps = Math.max(1, actionableRows.length);

        for (let idx = 0; idx < actionableRows.length; idx++) {
          const row = actionableRows[idx];
          const n = row.normalized;
          setProgressPct(Math.min(92, Math.round(((idx + 1) / totalOps) * 85) + 5));
          setProgressLabel(`Importing ${v.templateType} row ${idx + 1} of ${actionableRows.length}...`);

          try {
            if (v.templateType === 'payments') {
              const custName = String(n.customerName || '');
              const matchedCustomer = customerMap.get(custName.trim().toLowerCase()) || null;
              const id = await recordStandalonePayment(tenant.id, {
                customerId: matchedCustomer?.id || '',
                customerName: custName,
                amount: Number(n.amount || 0),
                paymentMethod: (n.paymentMethod as ExpensePaymentMethod) || 'cash',
                reference: String(n.reference || ''),
                paidDate: String(n.paidDate || todayIsoDate()),
                source: (n.source as 'advance_payment' | 'debt_repayment') || 'debt_repayment',
                sourceRecordId: `${batchId}:${row.rowNumber}`,
              });
              createdIds.push(id);
              createdCount++;
            } else if (v.templateType === 'customers') {
              const id = await createCustomer(tenant.id, {
                fullName: String(n.fullName || ''),
                phone: String(n.phone || ''),
                altPhone: String(n.altPhone || ''),
                email: String(n.email || ''),
                address: String(n.address || ''),
                region: String(n.region || ''),
                district: String(n.district || ''),
                customerType: (n.customerType as CustomerType) || 'existing',
                notes: [String(n.notes || ''), `(Batch ${batchId})`].filter(Boolean).join(' '),
              });
              createdIds.push(id);
              createdCount++;
            } else if (v.templateType === 'follow_ups') {
              const custName = String(n.customerName || '');
              const matchedCustomer = customerMap.get(custName.trim().toLowerCase()) || null;
              const id = await createFollowUp(tenant.id, {
                customerId: matchedCustomer?.id || '',
                customerName: custName,
                customerPhone: String(n.phone || matchedCustomer?.phone || ''),
                dueDate: String(n.dueDate || todayIsoDate()),
                status: (n.status as FollowUpStatus) || 'upcoming',
                reason: String(n.reason || ''),
                recommendedAction: String(n.recommendedAction || ''),
                customerNotes: String(n.notes || ''),
              });
              createdIds.push(id);
              createdCount++;
            } else if (v.templateType === 'debts') {
              const custName = String(n.customerName || '');
              const matchedCustomer = customerMap.get(custName.trim().toLowerCase()) || null;
              const id = await createManualDebt(
                tenant.id,
                {
                  customerId: matchedCustomer?.id || '',
                  customerName: custName,
                  customerPhone: String(n.phone || matchedCustomer?.phone || ''),
                  originalAmount: Number(n.originalAmount || 0),
                  amountPaid: Number(n.amountPaid || 0),
                  dueDate: String(n.dueDate || ''),
                  notes: [String(n.notes || ''), `(Batch ${batchId})`].filter(Boolean).join(' '),
                },
                matchedCustomer
              );
              createdIds.push(id);
              createdDebtIds.push(id);
              createdCount++;
            } else if (v.templateType === 'orders') {
              const custName = String(n.customerName || '');
              const matchedCustomer = customerMap.get(custName.trim().toLowerCase()) || null;
              const total = Number(n.totalAmount || 0);
              const res = await recordSale(tenant.id, {
                receiptNumber: String(n.orderNumber || `ORD-${row.rowNumber}`),
                customer: matchedCustomer,
                customerNameFallback: custName,
                items: [
                  {
                    productId: `ord_${idx}`,
                    sku: 'ORD',
                    name: String(n.productName || 'Order Item'),
                    qty: Number(n.qty || 1),
                    unitPrice: Number(n.unitPrice || 0),
                    costPrice: 0,
                    total,
                  },
                ],
                productsMap: {},
                productCostsMap: {},
                discount: 0,
                amountPaid: String(n.status) === 'cancelled' ? 0 : total,
                paymentMethod: 'cash',
                notes: `Imported Order (${batchId}) • Fulfilment: ${String(n.fulfilmentType)} • ${String(n.notes || '')}`,
                saleDate: String(n.orderDate || todayIsoDate()),
                deductStock: false,
              });
              createdIds.push(res.saleId);
              createdCount++;
            } else if (v.templateType === 'suppliers') {
              const id = await createSupplier(tenant.id, {
                name: String(n.name || ''),
                contactPerson: String(n.contactPerson || ''),
                phone: String(n.phone || ''),
                email: String(n.email || ''),
                address: String(n.address || ''),
                productsSupplied: String(n.productsSupplied || ''),
                openingBalance: Number(n.openingBalance || 0),
                notes: [String(n.notes || ''), `(Batch ${batchId})`].filter(Boolean).join(' '),
                sourceRecordId: `${batchId}:${row.rowNumber}`,
              });
              createdIds.push(id);
              createdCount++;
            } else if (v.templateType === 'staff') {
              const role = (n.role as StaffRole) || 'cashier';
              const id = await createStaffInvite(tenant, {
                fullName: String(n.fullName || ''),
                email: String(n.email || ''),
                role,
                permissions: buildDefaultPermissionsForRole(role),
              });
              createdIds.push(id);
              createdCount++;
            }
          } catch (rowErr) {
            failedCount++;
            errorRows.push({
              rowNumber: row.rowNumber,
              reference: row.reference,
              field: v.templateType,
              status: 'IMPORT_FAILED',
              reason: rowErr instanceof Error ? rowErr.message : 'Failed to save record',
            });
          }
        }
      }

      setProgressPct(96);
      setProgressLabel('Saving traceable batch record...');

      await createImportBatchRecord(tenant.id, {
        batchId,
        templateType: validation.templateType,
        fileName: uploadedFileName || `${validation.templateType}_upload.xlsx`,
        totalRows: validation.totalRows,
        createdCount,
        updatedCount,
        skippedCount,
        failedCount,
        createdIds,
        createdCustomerIds,
        createdDebtIds,
        updatedSnapshots,
      });

      setProgressPct(100);
      setProgressLabel('Import complete!');
      setReport({
        batchId,
        templateType: validation.templateType,
        fileName: uploadedFileName,
        timestamp: new Date().toLocaleString(),
        importedByName: userDisplayName,
        importedByEmail: userEmail,
        totalRows: validation.totalRows,
        createdCount,
        updatedCount,
        skippedCount,
        failedCount,
        createdCustomersCount: createdCustomerIds.length,
        createdDebtsCount: createdDebtIds.length,
        errorRows,
      });
      setCurrentStep(7);
      await Promise.all([onRefresh(), loadBatches()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import batch encountered an unexpected error.');
      setCurrentStep(5);
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget || !canWrite || !isOwner) return;
    setRollingBack(true);
    setRollbackFeedback('');
    try {
      const res = await rollbackImportBatch(
        tenant.id,
        rollbackTarget,
        products,
        true,
        { id: tenant.id, name: tenant.name, currency: tenant.currency }
      );
      setRollbackFeedback(
        `Batch ${rollbackTarget.id} rolled back cleanly (${res.revertedCount} record(s) reverted${res.errors.length ? `, ${res.errors.length} note(s)` : ''}).`
      );
      setRollbackTarget(null);
      await Promise.all([onRefresh(), loadBatches()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to roll back import batch.');
    } finally {
      setRollingBack(false);
    }
  };

  const handleExportFullBackup = () => {
    downloadJson(`${tenant.name.replace(/\s+/g, '_')}_FertiCare_Backup_${todayIsoDate()}.json`, {
      exportedAt: new Date().toISOString(),
      platform: 'FertiCare ERP',
      tenant: { id: tenant.id, name: tenant.name, currency: tenant.currency, businessType: tenant.businessType },
      counts: {
        products: products.length,
        customers: customers.length,
        sales: sales.length,
        expenses: expenses.length,
        debts: debts.length,
        debtPayments: debtPayments.length,
        followUps: followUps.length,
        suppliers: suppliers.length,
        financeEntries: financeEntries.length,
      },
      data: { products, customers, sales, expenses, debts, debtPayments, followUps, suppliers, financeEntries },
    });
  };

  const handleSendPasswordResets = async () => {
    const emails = resetEmailsText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    if (emails.length === 0) return;
    setResetBusy(true);
    const logs: string[] = [];
    for (const em of emails.slice(0, 25)) {
      try {
        await sendPasswordResetEmail(auth, em);
        logs.push(`✓ Password reset email dispatched to ${em}`);
      } catch (e) {
        logs.push(`× ${em}: ${e instanceof Error ? e.message : 'Failed'}`);
      }
    }
    setResetLog(logs);
    setResetBusy(false);
  };

  const paginatedBatches = useMemo(() => {
    const start = (batchPage - 1) * 10;
    return batches.slice(start, start + 10);
  }, [batches, batchPage]);

  const activeMeta = TEMPLATE_META[templateType];

  const renderStatusBadge = (status: string) => {
    if (status === 'valid') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
          Valid
        </span>
      );
    }
    if (status === 'warning') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
          Warning
        </span>
      );
    }
    if (status === 'update') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800">
          Existing Match
        </span>
      );
    }
    if (status === 'duplicate') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
          Duplicate
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800">
        Invalid
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Base44 Navy Hero Banner */}
      <ErpPageHero
        eyebrow="EXCEL DATA MIGRATION, RECONCILIATION & BACKUP"
        title="Data Import, Export & Reconciliation Center"
        subtitle="Download all 10 standardized FertiCare ERP Excel templates, map columns, dry-run validate historical records, reconcile live Firestore KPIs against benchmarks, and roll back any batch safely."
        icon={<FileSpreadsheet className="w-4 h-4 text-white" />}
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setActiveTab('import');
                resetWorkflow();
              }}
              className="erp-btn-hero-primary"
            >
              <Upload className="w-4 h-4" />
              New Excel Import
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('reconciliation')}
              className="erp-btn-hero-secondary"
            >
              <ClipboardCheck className="w-4 h-4" />
              Reconciliation &amp; QA
            </button>
            <button
              type="button"
              onClick={handleExportFullBackup}
              className="erp-btn-hero-secondary"
            >
              <Download className="w-4 h-4" />
              JSON Backup
            </button>
          </>
        }
      />

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="LIVE SHOP RECORDS"
          value={(sales.length + expenses.length + products.length + customers.length).toLocaleString()}
          sub={`${sales.length} sales • ${expenses.length} expenses • ${products.length} products • ${customers.length} customers`}
          icon={<Database className="w-5 h-5" />}
        />
        <ErpStatCard
          label="EXCEL TEMPLATES"
          value="10 Ready"
          sub="3 Core Financial + 7 ERP Modules"
          icon={<FileSpreadsheet className="w-5 h-5" />}
          tone="sky"
          onClick={() => setActiveTab('import')}
        />
        <ErpStatCard
          label="IMPORT BATCHES"
          value={batches.length}
          sub={`${batches.filter((b) => b.status === 'completed').length} active • ${batches.filter((b) => b.status === 'rolled_back').length} rolled back`}
          icon={<History className="w-5 h-5" />}
          tone="emerald"
          onClick={() => setActiveTab('batches')}
        />
        <ErpStatCard
          label="FINANCIAL CONFIDENTIALITY"
          value="Owner Only"
          sub={`Tenant-isolated for ${tenant.name}`}
          icon={<ShieldCheck className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {(
          [
            { id: 'import', label: 'Excel Import Wizard (10 Templates)', icon: <FileSpreadsheet className="w-4 h-4" /> },
            { id: 'reconciliation', label: 'Reconciliation & QA', icon: <ClipboardCheck className="w-4 h-4" /> },
            { id: 'batches', label: `Import History & Rollback (${batches.length})`, icon: <History className="w-4 h-4" /> },
            { id: 'export', label: 'Excel Exports & Account Tools', icon: <Download className="w-4 h-4" /> },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === tab.id
                ? 'bg-[#162C6B] text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {!canWrite && readOnlyReason && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{readOnlyReason}</span>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} className="p-1 hover:bg-rose-100 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {rollbackFeedback && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{rollbackFeedback}</span>
          </div>
          <button type="button" onClick={() => setRollbackFeedback('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ======================================================= */}
      {/* TAB 1: 7-STEP EXCEL IMPORT WIZARD (ALL 10 TEMPLATES)    */}
      {/* ======================================================= */}
      {activeTab === 'import' && (
        <div className="space-y-6">
          {/* Core 3 Financial Templates */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Core Financial &amp; Inventory Templates (Exact Historical Schema)
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {CORE_TEMPLATES.map((key) => {
                const meta = TEMPLATE_META[key];
                const selected = templateType === key;
                return (
                  <div
                    key={key}
                    className={`rounded-2xl p-5 border transition-all bg-white dark:bg-slate-900 ${
                      selected
                        ? 'border-[#162C6B] ring-2 ring-[#162C6B]/15 shadow-md'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${meta.accent}`}>
                          {meta.icon}
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">{meta.title}</h3>
                          <span className="text-[11px] font-semibold text-slate-500">
                            {meta.headers.length} columns
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={importing}
                        onClick={() => resetWorkflow(key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                          selected
                            ? 'bg-[#162C6B] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        {selected ? 'Selected' : 'Select'}
                      </button>
                    </div>

                    <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {meta.subtitle}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {meta.headers.map((col) => (
                        <span
                          key={col}
                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700"
                        >
                          {col}
                        </span>
                      ))}
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => downloadExcelTemplate(key, false, tenant.name)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#132B67] hover:bg-[#0C1D4B] text-white transition-colors"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        Blank Template
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadExcelTemplate(key, true, tenant.name)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#EEF2FB] hover:bg-[#dfe7f7] text-[#132B67] dark:bg-slate-800 dark:text-sky-300 dark:hover:bg-slate-700 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        With Examples
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 7 Additional ERP Module Templates */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Additional ERP Templates (Payments, CRM, Debts, Follow-ups, Orders, Suppliers &amp; Staff)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
              {EXTENDED_TEMPLATES.map((key) => {
                const meta = TEMPLATE_META[key];
                const selected = templateType === key;
                return (
                  <div
                    key={key}
                    className={`rounded-xl p-3.5 border transition-all bg-white dark:bg-slate-900 flex flex-col justify-between gap-3 ${
                      selected
                        ? 'border-[#162C6B] ring-2 ring-[#162C6B]/15 shadow-sm'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${meta.accent}`}>
                          {meta.icon}
                        </div>
                        <button
                          type="button"
                          disabled={importing}
                          onClick={() => resetWorkflow(key)}
                          className={`px-2 py-1 rounded-md text-[11px] font-bold ${
                            selected
                              ? 'bg-[#162C6B] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
                          }`}
                        >
                          {selected ? 'Active' : 'Use'}
                        </button>
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">{meta.shortTitle}</div>
                        <div className="text-[10px] text-slate-500">{meta.headers.length} columns</div>
                      </div>
                    </div>
                    <div className="flex gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => downloadExcelTemplate(key, false, tenant.name)}
                        title="Download blank template"
                        className="flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200"
                      >
                        Blank
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadExcelTemplate(key, true, tenant.name)}
                        title="Download with [EXAMPLE] rows and Instructions sheet"
                        className="flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold bg-[#EEF2FB] dark:bg-sky-950/60 hover:bg-[#dfe7f7] text-[#132B67] dark:text-sky-300"
                      >
                        Guide
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 7-Step Progress Stepper */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1">
              {WORKFLOW_STEPS.map((step, i) => {
                const isDone = currentStep > step.num;
                const isCurrent = currentStep === step.num;
                return (
                  <React.Fragment key={step.num}>
                    <div className="flex items-center gap-2 shrink-0">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors ${
                          isDone
                            ? 'bg-emerald-600 text-white'
                            : isCurrent
                              ? 'bg-[#162C6B] text-white ring-4 ring-[#162C6B]/15'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}
                      >
                        {isDone ? <CheckCircle2 className="w-4 h-4" /> : step.num}
                      </div>
                      <span
                        className={`text-xs font-bold ${
                          isCurrent
                            ? 'text-[#162C6B] dark:text-sky-300'
                            : isDone
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                    {i < WORKFLOW_STEPS.length - 1 && (
                      <div
                        className={`flex-1 min-w-[20px] h-0.5 rounded-full ${
                          currentStep > step.num ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Step 1 & 2: Download & Upload Panel */}
          {currentStep <= 2 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${activeMeta.accent}`}>
                    {activeMeta.icon}
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Step 1 — Template Rules
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{activeMeta.title}</h3>
                  </div>
                </div>

                <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                  {activeMeta.notes.map((n, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#16599C] shrink-0 mt-0.5" />
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Expected Columns (Remappable on Step 3)
                  </div>
                  <div className="text-xs font-mono text-slate-800 dark:text-slate-200 break-words">
                    {activeMeta.headers.join(' | ')}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 flex flex-col justify-between space-y-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Step 2 — Upload Completed Spreadsheet
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    Upload {activeMeta.title} (.xlsx, .xls, or .csv)
                  </h3>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileInput}
                  className="hidden"
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => canWrite && !importing && fileInputRef.current?.click()}
                  className={`flex-1 min-h-[200px] rounded-2xl border-2 border-dashed flex flex-col items-center justify-center p-8 text-center transition-all cursor-pointer ${
                    isDragging
                      ? 'border-[#16599C] bg-[#EEF2FB]/70 dark:bg-sky-950/30'
                      : 'border-slate-300 dark:border-slate-700 hover:border-[#162C6B] hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                  } ${!canWrite ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-300 flex items-center justify-center mb-3">
                    <Upload className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Drop your Excel or CSV file here, or click to browse
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
                    Nothing will be written to Firestore until you preview, map columns, dry-run validate, and explicitly confirm on Step 5.
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#132B67] text-white text-xs font-bold">
                    <FileSpreadsheet className="w-4 h-4" />
                    Choose {activeMeta.shortTitle} File
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Step 3 & 4: Preview, Column Mapping, Inline Fix & Validation */}
          {(currentStep === 3 || currentStep === 4) && validation && (
            <div className="space-y-5">
              {/* File Metadata Header */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-300 flex items-center justify-center">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">{uploadedFileName}</div>
                    <div className="text-xs text-slate-500 font-mono-num">
                      {activeMeta.title} • {rawRows.length} uploaded row(s) • {(uploadedFileSize / 1024).toFixed(1)} KB
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowColumnMapper((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border ${
                      showColumnMapper
                        ? 'bg-[#EEF2FB] border-[#162C6B] text-[#132B67]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Column Mapping
                  </button>
                  <button
                    type="button"
                    onClick={() => resetWorkflow(templateType)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Upload Different File
                  </button>
                  {currentStep === 3 ? (
                    <button
                      type="button"
                      onClick={() => setCurrentStep(4)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] text-white"
                    >
                      Continue to Validation
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!canProceedToImport}
                      onClick={() => setCurrentStep(5)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] disabled:opacity-40 text-white"
                    >
                      Proceed to Confirmation
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Interactive Column Mapping Drawer */}
              {showColumnMapper && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-[#162C6B]/25 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        Interactive Column Mapping
                      </h4>
                      <p className="text-xs text-slate-500">
                        Match each FertiCare ERP column to the corresponding header from your uploaded spreadsheet.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowColumnMapper(false)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                    >
                      Hide Mapper
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeMeta.headers.map((targetCol) => (
                      <label key={targetCol} className="space-y-1 text-xs">
                        <span className="font-bold text-slate-700 dark:text-slate-200">{targetCol}</span>
                        <select
                          value={columnMapping[targetCol] || ''}
                          onChange={(e) =>
                            handleApplyMappingOrToggle(
                              { ...columnMapping, [targetCol]: e.target.value },
                              includeExampleRows
                            )
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                        >
                          <option value="">— Not Mapped / Blank —</option>
                          {rawHeaders.map((src) => (
                            <option key={src} value={src}>
                              {src}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* [EXAMPLE] Auto-Exclusion Banner */}
              {(confirmSummary.exampleSkippedCount > 0 || includeExampleRows) && (
                <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong>Template Example Protection:</strong>{' '}
                    {includeExampleRows
                      ? 'Rows marked [EXAMPLE] are currently included because you opted in.'
                      : `${confirmSummary.exampleSkippedCount} row(s) containing [EXAMPLE] were automatically excluded so demo template samples never enter production data.`}
                  </div>
                  <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeExampleRows}
                      onChange={(e) => handleApplyMappingOrToggle(columnMapping, e.target.checked)}
                      className="rounded border-sky-400"
                    />
                    Include [EXAMPLE] rows
                  </label>
                </div>
              )}

              {/* Header Validation Error Blocker */}
              {validation.headerErrors.length > 0 && (
                <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-rose-800 dark:text-rose-200">
                    <ShieldAlert className="w-5 h-5" />
                    Template Header Mismatch — Map Columns Above or Download Exact Template
                  </div>
                  {validation.headerErrors.map((msg, i) => (
                    <p key={i} className="text-xs text-rose-700 dark:text-rose-300">
                      {msg}
                    </p>
                  ))}
                  <button
                    type="button"
                    onClick={() => downloadExcelTemplate(templateType, false, tenant.name)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-bold mt-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Exact {activeMeta.title}
                  </button>
                </div>
              )}

              {/* Validation KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <ErpStatCard label="ROWS ANALYZED" value={confirmSummary.totalUploaded} tone="navy" />
                <ErpStatCard
                  label={validation.templateType === 'sales' ? 'VALID RECEIPTS' : 'RECORDS TO CREATE'}
                  value={confirmSummary.recordsToCreate}
                  tone="emerald"
                />
                <ErpStatCard label="RECORDS TO UPDATE" value={confirmSummary.recordsToUpdate} tone="sky" />
                <ErpStatCard label="DUPLICATES / SKIPPED" value={confirmSummary.duplicateCount} tone="amber" />
                <ErpStatCard label="INVALID ROWS" value={confirmSummary.invalidCount} tone="rose" />
              </div>

              {/* Step 4 Interactive Review Controls */}
              {currentStep === 4 && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Step 4 — Validation Review &amp; Protection Rules
                    </h3>
                    <button
                      type="button"
                      onClick={() => setCurrentStep(3)}
                      className="text-xs font-semibold text-[#16599C] hover:underline"
                    >
                      Back to Row Preview
                    </button>
                  </div>

                  {validation.templateType === 'sales' && (
                    <div className="space-y-4">
                      <div className="p-3.5 rounded-xl bg-[#EEF2FB]/70 dark:bg-slate-800/70 border border-[#162C6B]/15 text-xs text-slate-700 dark:text-slate-200">
                        <strong>{(validation as SalesValidationResult).totalRows}</strong> spreadsheet row(s) grouped into{' '}
                        <strong>{(validation as SalesValidationResult).groupedTransactions.length}</strong> unique receipt transaction(s). Historical{' '}
                        <strong>Buy/unit</strong>, <strong>Sell/unit</strong>, and <strong>Sales Date</strong> are preserved without altering current inventory stock.
                      </div>

                      {(validation as SalesValidationResult).missingCustomers.length > 0 && (
                        <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
                          <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                            {(validation as SalesValidationResult).missingCustomers.length} Customer(s) Not Yet in CRM:
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(validation as SalesValidationResult).missingCustomers.slice(0, 12).map((name) => (
                              <span
                                key={name}
                                className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-amber-200 text-[11px] font-medium text-amber-900 dark:text-amber-200"
                              >
                                {name}
                              </span>
                            ))}
                          </div>
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 pt-1">
                            <input
                              type="checkbox"
                              checked={createMissingCustomers}
                              onChange={(e) => setCreateMissingCustomers(e.target.checked)}
                              className="rounded border-slate-300 text-[#132B67]"
                            />
                            Automatically create missing customer records in this shop’s CRM during import
                          </label>
                        </div>
                      )}

                      {(validation as SalesValidationResult).discrepancyRowCount > 0 && (
                        <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2.5">
                          <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                            Calculation Discrepancy Detected on {(validation as SalesValidationResult).discrepancyRowCount} Row(s)
                          </div>
                          <div className="flex flex-col sm:flex-row gap-3 pt-1">
                            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                              <input
                                type="radio"
                                name="discrepancyMode"
                                checked={discrepancyMode === 'keep_uploaded'}
                                onChange={() => setDiscrepancyMode('keep_uploaded')}
                              />
                              Keep exact uploaded Total cost, Total sales &amp; Profit (Recommended)
                            </label>
                            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                              <input
                                type="radio"
                                name="discrepancyMode"
                                checked={discrepancyMode === 'recalculate'}
                                onChange={() => setDiscrepancyMode('recalculate')}
                              />
                              Recalculate from Qty × Buy/unit &amp; Qty × Sell/unit
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {validation.templateType === 'expenses' && (
                    <div className="space-y-3 text-xs">
                      <div className="p-3.5 rounded-xl bg-[#EEF2FB]/70 dark:bg-slate-800/70 border border-[#162C6B]/15 text-slate-700 dark:text-slate-200">
                        All valid expenses preserve their exact <strong>Date</strong> column values and immediately reflect in Expense reports and Net Profit calculations.
                      </div>
                      {(validation as ExpensesValidationResult).newCategories.length > 0 && (
                        <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-1.5">
                          <div className="font-bold text-sky-900 dark:text-sky-200">
                            New Expense Categories Detected ({(validation as ExpensesValidationResult).newCategories.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(validation as ExpensesValidationResult).newCategories.map((cat) => (
                              <span
                                key={cat}
                                className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-sky-200 text-[11px] font-semibold text-sky-800 dark:text-sky-200"
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {validation.templateType === 'products' && (
                    <div className="space-y-3 text-xs">
                      {(validation as ProductsValidationResult).discrepancyCount > 0 && (
                        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                          <strong>{(validation as ProductsValidationResult).discrepancyCount} row(s)</strong> have an uploaded{' '}
                          <code>VALUE</code> that differs from <code>BUYING × STOCK</code>. Live inventory valuation always computes{' '}
                          <code>BUYING × STOCK</code> accurately.
                        </div>
                      )}
                      {(validation as ProductsValidationResult).existingMatchCount > 0 && (
                        <div className="p-4 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-2">
                          <div className="font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4" />
                            Existing Product Overwrite Protection ({(validation as ProductsValidationResult).existingMatchCount} matched)
                          </div>
                          <label className="flex items-center gap-2 font-bold text-slate-900 dark:text-white pt-1">
                            <input
                              type="checkbox"
                              checked={confirmOverwriteProducts}
                              onChange={(e) => setConfirmOverwriteProducts(e.target.checked)}
                              className="rounded border-slate-300 text-[#132B67]"
                            />
                            Confirm updating {(validation as ProductsValidationResult).existingMatchCount} existing product(s) with uploaded SELLING, BUYING &amp; STOCK values
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {isExtendedTemplate(validation.templateType) && (
                    <div className="p-3.5 rounded-xl bg-[#EEF2FB]/70 dark:bg-slate-800/70 border border-[#162C6B]/15 text-xs text-slate-700 dark:text-slate-200">
                      <strong>{activeMeta.title}</strong> validated with{' '}
                      <strong>{confirmSummary.recordsToCreate}</strong> valid record(s) ready to import into{' '}
                      <strong>{tenant.name}</strong>. Use the <strong>Fix</strong> button on any invalid row below to correct errors inline.
                    </div>
                  )}
                </div>
              )}

              {/* Preview Table with Filter Pills, Inline Row Fix & Pagination */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
                <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Uploaded Rows Preview ({filteredPreviewItems.length})
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'valid', label: 'Valid' },
                        { id: 'warning', label: 'Warnings' },
                        { id: 'duplicate_or_update', label: 'Duplicates / Existing' },
                        { id: 'invalid', label: 'Invalid' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          setPreviewFilter(f.id);
                          setPreviewPage(1);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                          previewFilter === f.id
                            ? 'bg-[#162C6B] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {paginatedPreviewItems.length === 0 ? (
                  <ErpEmptyState
                    title="No rows match this filter"
                    description="Switch the filter pill above to inspect other rows from your uploaded file."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    {validation.templateType === 'sales' && (
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase text-[10px] tracking-wider">
                          <tr>
                            <th className="px-3 py-2.5">Row</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5">Sales Date</th>
                            <th className="px-3 py-2.5">Receipt</th>
                            <th className="px-3 py-2.5">Customer</th>
                            <th className="px-3 py-2.5">Product</th>
                            <th className="px-3 py-2.5 text-right">Qty</th>
                            <th className="px-3 py-2.5 text-right">Buy/unit</th>
                            <th className="px-3 py-2.5 text-right">Sell/unit</th>
                            <th className="px-3 py-2.5 text-right">Total sales</th>
                            <th className="px-3 py-2.5 text-right">Profit</th>
                            <th className="px-3 py-2.5">Payment</th>
                            <th className="px-3 py-2.5">Validation Notes</th>
                            <th className="px-3 py-2.5 text-right">Fix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(paginatedPreviewItems as SalesValidationResult['rows']).map((r) => (
                            <tr key={r.rowNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2.5 font-mono-num text-slate-500">#{r.rowNumber}</td>
                              <td className="px-3 py-2.5">{renderStatusBadge(r.status)}</td>
                              <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">{r.date || '—'}</td>
                              <td className="px-3 py-2.5 font-mono-num font-semibold text-slate-900 dark:text-white">{r.receipt || '—'}</td>
                              <td className="px-3 py-2.5">{r.customer || '—'}</td>
                              <td className="px-3 py-2.5">{r.product || '—'}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">{r.qty}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">{r.buyUnit.toLocaleString()}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">{r.sellUnit.toLocaleString()}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num font-semibold">
                                {(r.uploadedTotalSales ?? r.calcTotalSales).toLocaleString()}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                                {(r.uploadedProfit ?? r.calcProfit).toLocaleString()}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    r.paymentStatusHint === 'unpaid'
                                      ? 'bg-rose-50 text-rose-700'
                                      : r.paymentStatusHint === 'partial'
                                        ? 'bg-amber-50 text-amber-700'
                                        : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {r.paymentRaw}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-400 max-w-xs">
                                {r.issues.length === 0 ? 'Ready' : r.issues.map((i) => i.message).join(' • ')}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => openInlineRowEditor(r.rowNumber)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {validation.templateType === 'expenses' && (
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase text-[10px] tracking-wider">
                          <tr>
                            <th className="px-3 py-2.5">Row</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5">Date</th>
                            <th className="px-3 py-2.5">Title</th>
                            <th className="px-3 py-2.5">Category</th>
                            <th className="px-3 py-2.5">Method</th>
                            <th className="px-3 py-2.5 text-right">Amount</th>
                            <th className="px-3 py-2.5">Validation Notes</th>
                            <th className="px-3 py-2.5 text-right">Fix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(paginatedPreviewItems as ExpensesValidationResult['rows']).map((r) => (
                            <tr key={r.rowNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2.5 font-mono-num text-slate-500">#{r.rowNumber}</td>
                              <td className="px-3 py-2.5">{renderStatusBadge(r.status)}</td>
                              <td className="px-3 py-2.5 font-mono-num whitespace-nowrap">{r.date || '—'}</td>
                              <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">{r.title || '—'}</td>
                              <td className="px-3 py-2.5">{r.category}</td>
                              <td className="px-3 py-2.5">{r.methodRaw}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num font-bold">
                                {formatCurrency(r.amount, tenant.currency)}
                              </td>
                              <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-400 max-w-xs">
                                {r.issues.length === 0 ? 'Ready' : r.issues.map((i) => i.message).join(' • ')}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => openInlineRowEditor(r.rowNumber)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {validation.templateType === 'products' && (
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase text-[10px] tracking-wider">
                          <tr>
                            <th className="px-3 py-2.5">Row</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5">PRODUCT</th>
                            <th className="px-3 py-2.5">CATEGORY</th>
                            <th className="px-3 py-2.5 text-right">SELLING</th>
                            <th className="px-3 py-2.5 text-right">BUYING</th>
                            <th className="px-3 py-2.5 text-right">STOCK</th>
                            <th className="px-3 py-2.5 text-right">VALUE (Calc)</th>
                            <th className="px-3 py-2.5">Validation Notes</th>
                            <th className="px-3 py-2.5 text-right">Fix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(paginatedPreviewItems as ProductsValidationResult['rows']).map((r) => (
                            <tr key={r.rowNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2.5 font-mono-num text-slate-500">#{r.rowNumber}</td>
                              <td className="px-3 py-2.5">{renderStatusBadge(r.status)}</td>
                              <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">{r.productName || '—'}</td>
                              <td className="px-3 py-2.5">{r.category || '—'}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">{r.sellingPrice.toLocaleString()}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">{r.buyingPrice.toLocaleString()}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num font-semibold">{r.stockQuantity}</td>
                              <td className="px-3 py-2.5 text-right font-mono-num">{r.calcValue.toLocaleString()}</td>
                              <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-400 max-w-xs">
                                {r.issues.length === 0 ? 'Ready to create' : r.issues.map((i) => i.message).join(' • ')}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => openInlineRowEditor(r.rowNumber)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {isExtendedTemplate(validation.templateType) && (
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase text-[10px] tracking-wider">
                          <tr>
                            <th className="px-3 py-2.5">Row</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5">Reference</th>
                            <th className="px-3 py-2.5">Parsed Summary</th>
                            <th className="px-3 py-2.5">Validation Notes</th>
                            <th className="px-3 py-2.5 text-right">Fix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {(paginatedPreviewItems as ParsedExtendedRow[]).map((r) => (
                            <tr key={r.rowNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2.5 font-mono-num text-slate-500">#{r.rowNumber}</td>
                              <td className="px-3 py-2.5">{renderStatusBadge(r.status)}</td>
                              <td className="px-3 py-2.5 font-mono-num font-semibold text-slate-900 dark:text-white">
                                {r.reference}
                              </td>
                              <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200">{r.summary}</td>
                              <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-400 max-w-xs">
                                {r.issues.length === 0 ? 'Ready' : r.issues.map((i) => i.message).join(' • ')}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => openInlineRowEditor(r.rowNumber)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}

                <ErpTablePagination
                  totalItems={filteredPreviewItems.length}
                  currentPage={previewPage}
                  pageSize={previewPageSize}
                  onPageChange={setPreviewPage}
                  onPageSizeChange={setPreviewPageSize}
                />
              </div>
            </div>
          )}

          {/* Step 5: Explicit Confirmation + Dry-Run Simulation Screen */}
          {currentStep === 5 && validation && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#16599C]">
                    Step 5 — Dry-Run Simulation &amp; Final Confirmation
                  </div>
                  <h3 className="text-lg font-display font-extrabold text-slate-900 dark:text-white mt-0.5">
                    Confirm {activeMeta.title} Import
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    File: <strong>{uploadedFileName}</strong> • Target Shop: <strong>{tenant.name}</strong>
                  </p>
                </div>
                <div className="px-3.5 py-2 rounded-xl bg-[#EEF2FB] dark:bg-slate-800 border border-[#162C6B]/15 text-xs">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Traceable Batch ID</div>
                  <div className="font-mono font-bold text-[#132B67] dark:text-sky-300">{pendingBatchId}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Total Analyzed</div>
                  <div className="text-xl font-kpi-num font-extrabold text-slate-900 dark:text-white mt-1">
                    {confirmSummary.totalUploaded}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">Valid Ready</div>
                  <div className="text-xl font-kpi-num font-extrabold text-emerald-700 dark:text-emerald-300 mt-1">
                    {confirmSummary.validCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                  <div className="text-[10px] font-bold uppercase text-rose-700">Invalid Rows</div>
                  <div className="text-xl font-kpi-num font-extrabold text-rose-700 dark:text-rose-300 mt-1">
                    {confirmSummary.invalidCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                  <div className="text-[10px] font-bold uppercase text-amber-700">Duplicates / Skipped</div>
                  <div className="text-xl font-kpi-num font-extrabold text-amber-700 dark:text-amber-300 mt-1">
                    {confirmSummary.duplicateCount}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#EEF2FB] dark:bg-sky-950/40 border border-[#162C6B]/15">
                  <div className="text-[10px] font-bold uppercase text-[#132B67] dark:text-sky-300">Records to Create</div>
                  <div className="text-xl font-kpi-num font-extrabold text-[#132B67] dark:text-sky-300 mt-1">
                    {confirmSummary.recordsToCreate}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                  <div className="text-[10px] font-bold uppercase text-sky-700">Records to Update</div>
                  <div className="text-xl font-kpi-num font-extrabold text-sky-700 dark:text-sky-300 mt-1">
                    {confirmSummary.recordsToUpdate}
                  </div>
                </div>
              </div>

              {/* Dry-Run Financial Impact Box */}
              {dryRunComplete && (
                <div className="p-4 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2.5 text-xs">
                  <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Dry-Run Simulation Passed (0 Database Writes Performed)
                  </div>
                  <p className="text-emerald-800 dark:text-emerald-300">
                    Simulated committing <strong>{confirmSummary.recordsToCreate} created</strong> and{' '}
                    <strong>{confirmSummary.recordsToUpdate} updated</strong> records into{' '}
                    <strong>{tenant.name}</strong>. {confirmSummary.exampleSkippedCount} template example row(s) excluded.
                  </p>
                  {confirmSummary.financialImpactDetails.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
                      {confirmSummary.financialImpactDetails.map((item) => (
                        <div
                          key={item.label}
                          className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-emerald-200/80 dark:border-emerald-800"
                        >
                          <div className="text-[10px] text-slate-500 uppercase font-bold">{item.label}</div>
                          <div className="font-mono-num font-extrabold text-slate-900 dark:text-white mt-0.5">
                            {item.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  Migration Safety Guarantee
                </div>
                <p>
                  Existing records in <strong>{tenant.name}</strong> remain protected. Invalid and duplicate rows are
                  skipped and logged into downloadable Excel &amp; CSV error reports. You can roll back batch{' '}
                  <strong>{pendingBatchId}</strong> anytime from Batch History.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCurrentStep(4)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Back to Validation
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!canProceedToImport || importing}
                    onClick={() => setDryRunComplete(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#EEF2FB] hover:bg-[#dfe7f7] text-[#132B67] dark:bg-slate-800 dark:text-sky-300 disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run Dry-Run Simulation
                  </button>
                  <button
                    type="button"
                    disabled={!canProceedToImport || importing}
                    onClick={handleConfirmAndImport}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] disabled:opacity-40 text-white shadow-sm"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Confirm &amp; Run Import ({confirmSummary.recordsToCreate + confirmSummary.recordsToUpdate} Record(s))
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Step 6: Live Import Progress */}
          {currentStep === 6 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-300 flex items-center justify-center mx-auto">
                <RefreshCw className="w-7 h-7 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Importing {activeMeta.title} into {tenant.name}...
                </h3>
                <p className="text-xs text-slate-500 mt-1">{progressLabel}</p>
              </div>
              <div className="max-w-lg mx-auto">
                <div className="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#0C1D4B] via-[#132B67] to-[#16599C] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="text-xs font-mono-num font-bold text-[#132B67] dark:text-sky-300 mt-2">
                  {progressPct}% complete
                </div>
              </div>
            </div>
          )}

          {/* Step 7: Complete Import Report */}
          {currentStep === 7 && report && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-emerald-200 dark:border-emerald-800 p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Step 7 — Import Completed Successfully
                    </div>
                    <h3 className="text-lg font-display font-extrabold text-slate-900 dark:text-white">
                      Batch {report.batchId}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Imported by <strong>{report.importedByName}</strong> ({report.importedByEmail}) on {report.timestamp} • File: {report.fileName}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {report.errorRows.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          downloadErrorReportExcel(report.batchId, report.templateType, report.errorRows)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white"
                      >
                        <FileDown className="w-4 h-4" />
                        Errors (.xlsx)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadErrorReportCsv(report.batchId, report.templateType, report.errorRows)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                      >
                        <Download className="w-4 h-4" />
                        Errors (.csv)
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('reconciliation')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <ClipboardCheck className="w-4 h-4" />
                    Verify in Reconciliation
                  </button>
                  <button
                    type="button"
                    onClick={() => resetWorkflow(templateType)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] text-white"
                  >
                    <Upload className="w-4 h-4" />
                    Import Another File
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <ErpStatCard label="RECORDS CREATED" value={report.createdCount} tone="emerald" />
                <ErpStatCard label="RECORDS UPDATED" value={report.updatedCount} tone="sky" />
                <ErpStatCard label="DUPLICATES / SKIPPED" value={report.skippedCount} tone="amber" />
                <ErpStatCard label="FAILED / INVALID" value={report.failedCount} tone="rose" />
              </div>

              {report.errorRows.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/80 text-xs font-bold text-slate-700 dark:text-slate-200">
                    Skipped &amp; Failed Row Details ({report.errorRows.length})
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {report.errorRows.slice(0, 50).map((er, i) => (
                      <div key={i} className="px-4 py-2 flex items-start justify-between gap-3">
                        <div className="font-mono-num text-slate-500 shrink-0">Row #{er.rowNumber}</div>
                        <div className="font-semibold text-slate-800 dark:text-slate-200 shrink-0">{er.reference}</div>
                        <div className="flex-1 text-slate-600 dark:text-slate-400">{er.reason}</div>
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold">
                          {er.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ======================================================= */}
      {/* TAB 2: RECONCILIATION & MIGRATION QA                    */}
      {/* ======================================================= */}
      {activeTab === 'reconciliation' && (
        <ReconciliationPanel
          tenant={tenant}
          sales={sales}
          saleFinancials={saleFinancials}
          expenses={expenses}
          debts={debts}
          debtPayments={debtPayments}
          products={products}
          productCosts={productCosts}
          customers={customers}
          suppliers={suppliers}
          importBatches={batches}
        />
      )}

      {/* ======================================================= */}
      {/* TAB 3: IMPORT BATCH HISTORY & SAFE ROLLBACK             */}
      {/* ======================================================= */}
      {activeTab === 'batches' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
          <div className="p-5 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Traceable Import Batches &amp; Safe Rollback
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Every Excel import receives a unique Batch ID. Rolling back safely reverts only records created or updated by that batch.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadBatches()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${batchesLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {batches.length === 0 ? (
            <ErpEmptyState
              icon={<History className="w-6 h-6" />}
              title="No import batches yet"
              description="Once you import spreadsheets from any of the 10 FertiCare templates, every batch will appear here with full audit details and rollback controls."
              action={
                <button
                  type="button"
                  onClick={() => setActiveTab('import')}
                  className="px-4 py-2 rounded-xl bg-[#132B67] text-white text-xs font-bold"
                >
                  Start First Excel Import
                </button>
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="px-4 py-3">Batch ID</th>
                      <th className="px-4 py-3">Template</th>
                      <th className="px-4 py-3">Source File</th>
                      <th className="px-4 py-3 text-right">Created</th>
                      <th className="px-4 py-3 text-right">Updated</th>
                      <th className="px-4 py-3 text-right">Skipped</th>
                      <th className="px-4 py-3">Imported By</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedBatches.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono font-bold text-[#132B67] dark:text-sky-300">
                          {b.id}
                        </td>
                        <td className="px-4 py-3 capitalize font-semibold">{b.templateType.replace('_', ' ')}</td>
                        <td className="px-4 py-3 max-w-[180px] truncate" title={b.fileName}>
                          {b.fileName}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                          {b.createdCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num text-sky-700 dark:text-sky-400">
                          {b.updatedCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num text-slate-500">
                          {b.skippedCount}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">{b.importedByName}</div>
                          <div className="text-[10px] text-slate-500">{b.importedByEmail}</div>
                        </td>
                        <td className="px-4 py-3 font-mono-num text-slate-500 whitespace-nowrap">
                          {formatTimestamp(b.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          {b.status === 'completed' ? (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Completed
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                              Rolled Back
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {b.status === 'completed' && canWrite && isOwner ? (
                            <button
                              type="button"
                              onClick={() => setRollbackTarget(b)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Rollback
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ErpTablePagination
                totalItems={batches.length}
                currentPage={batchPage}
                pageSize={10}
                onPageChange={setBatchPage}
              />
            </>
          )}
        </div>
      )}

      {/* ======================================================= */}
      {/* TAB 4: EXCEL EXPORTS & BASE44 ACCOUNT MIGRATION         */}
      {/* ======================================================= */}
      {activeTab === 'export' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-5">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Export Shop Data in Exact FertiCare Excel Templates
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Export your live records directly into standardized Excel formats for backups, accounting audits, or offline review. Additional CSV/Excel module exports are also available in Reports &amp; Finance.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  { type: 'sales', label: 'Export Sales (.xlsx)', count: `${sales.length} records`, icon: <Receipt className="w-4 h-4" /> },
                  { type: 'expenses', label: 'Export Expenses (.xlsx)', count: `${expenses.length} records`, icon: <Wallet className="w-4 h-4" /> },
                  { type: 'products', label: 'Export Products (.xlsx)', count: `${products.length} items`, icon: <Package className="w-4 h-4" /> },
                ] as const
              ).map((item) => (
                <button
                  key={item.type}
                  type="button"
                  onClick={() =>
                    exportTemplateDataToExcel(
                      tenant,
                      item.type,
                      { sales, saleFinancials, expenses, products, productCosts },
                      isOwner
                    )
                  }
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#162C6B] hover:bg-[#EEF2FB]/40 dark:hover:bg-slate-800/60 text-left transition-all space-y-2"
                >
                  <div className="w-9 h-9 rounded-xl bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-300 flex items-center justify-center">
                    {item.icon}
                  </div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{item.label}</div>
                  <div className="text-[11px] font-mono-num text-slate-500">{item.count}</div>
                </button>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-500">
                Need every collection in one file? Export a complete JSON snapshot of {tenant.name}.
              </div>
              <button
                type="button"
                onClick={handleExportFullBackup}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] text-white"
              >
                <Download className="w-4 h-4" />
                Download Full JSON Backup
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-300 flex items-center justify-center">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Base44 User Account &amp; Password Migration
                </h3>
                <p className="text-[11px] text-slate-500">Dispatch Firebase password reset emails safely</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Migrate existing staff and customer accounts safely by issuing Staff Invite Codes or sending Firebase Password Reset links below once accounts are registered:
            </p>
            <textarea
              rows={4}
              placeholder="Paste user emails (one per line or comma-separated)..."
              value={resetEmailsText}
              onChange={(e) => setResetEmailsText(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs font-mono-num border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 rounded-xl"
            />
            <button
              type="button"
              disabled={resetBusy || !resetEmailsText.trim()}
              onClick={handleSendPasswordResets}
              className="w-full px-4 py-2.5 text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] disabled:opacity-40 text-white rounded-xl"
            >
              {resetBusy ? 'Sending Links...' : 'Send Password Reset Links'}
            </button>
            {resetLog.length > 0 && (
              <div className="p-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono-num space-y-1 max-h-40 overflow-y-auto">
                {resetLog.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-12">
            <Base44FollowUpMigrationCard
              tenant={tenant}
              customers={customers}
              followUps={followUps}
              canWrite={canWrite}
              onRefresh={onRefresh}
            />
          </div>
        </div>
      )}

      {/* Inline Row Correction Modal */}
      {editingRowNumber !== null && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Fix Spreadsheet Row #{editingRowNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  Update values below and click Apply Fix to re-validate immediately without re-uploading.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRowNumber(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {activeMeta.headers.map((col) => (
                <label key={col} className="space-y-1 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-200">{col}</span>
                  <input
                    type="text"
                    value={editingDraft[col] ?? ''}
                    onChange={(e) => setEditingDraft((prev) => ({ ...prev, [col]: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRowNumber(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveInlineRowFix}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] text-white"
              >
                Apply Fix &amp; Re-Validate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Rollback Confirmation Modal */}
      {rollbackTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Confirm Safe Batch Rollback</h3>
                  <div className="text-xs font-mono text-slate-500">{rollbackTarget.id}</div>
                </div>
              </div>
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => setRollbackTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              This will safely revert <strong>{rollbackTarget.createdCount} created</strong> and{' '}
              <strong>{rollbackTarget.updatedCount} updated</strong> record(s) from{' '}
              <strong>{rollbackTarget.fileName}</strong> ({rollbackTarget.templateType}). All other shop records remain completely unaffected.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={rollingBack}
                onClick={() => setRollbackTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rollingBack}
                onClick={handleConfirmRollback}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${rollingBack ? 'animate-spin' : ''}`} />
                {rollingBack ? 'Rolling Back...' : 'Confirm Rollback'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
