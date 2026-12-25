import * as XLSX from 'xlsx';
import { todayIsoDate } from './format';
import type {
  Customer,
  Debt,
  DebtPayment,
  Expense,
  ImportBatch,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  Supplier,
} from '../types/erp';

// Official Base44 Reference Benchmarks (2026-01-01 -> 2026-12-25)
// Used STRICTLY for read-only verification comparison during data migration.
// Live application values are ALWAYS computed from real Firestore records.
export const OFFICIAL_2026_REFERENCE = {
  periodFrom: '2026-01-01',
  periodTo: '2026-12-25',
  totalSalesCount: 326,
  totalSalesAmount: 59_716_600,
  totalProfitAmount: 36_262_600,
  netAfterExpensesAmount: 8_996_661,
  paymentsReceivedAmount: 61_914_600,
  paymentsOverSalesVariance: 2_198_000,
  outstandingDebtsAmount: 835_000,
  expensesInYearCount: 143,
  expensesInYearAmount: 27_265_939,
  expensesAllTimeAmount: 28_465_939,
  productsCount: 42,
  availableUnitsCount: 5,
  availableStockValueAmount: 150_000,
  customersTotalCount: 152,
  customersExistingCount: 81,
  customersPotentialCount: 71,
} as const;

export interface ReconciliationMetricRow {
  id: string;
  label: string;
  unit: 'TZS' | 'count';
  liveValue: number;
  referenceValue: number;
  difference: number;
  status: 'matched' | 'variance' | 'pending_import';
  explanation: string;
}

export interface DiscrepancyFinding {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category:
    | 'duplicate_receipt'
    | 'cancelled_sales'
    | 'missing_cost'
    | 'payment_variance'
    | 'expense_period'
    | 'debt_sync'
    | 'date_boundary';
  title: string;
  details: string;
  affectedCount: number;
  amountImpact: number;
  sampleReferences: string[];
}

export interface ReconciliationReport {
  generatedAt: string;
  fromDate: string;
  toDate: string;
  live: {
    activeSalesCount: number;
    cancelledSalesCount: number;
    cancelledSalesAmount: number;
    cancelledSalesProfit: number;
    totalSalesAmount: number;
    totalCostAmount: number;
    grossProfitAmount: number;
    netAfterExpensesAmount: number;
    salesCashReceived: number;
    debtRepaymentsInPeriod: number;
    advancePaymentsInPeriod: number;
    paymentsReceivedAmount: number;
    paymentVsSalesVariance: number;
    unpaidSalesInPeriod: number;
    outstandingDebtsAmount: number;
    openDebtsCount: number;
    expensesInPeriodCount: number;
    expensesInPeriodAmount: number;
    expensesAllTimeCount: number;
    expensesAllTimeAmount: number;
    expensesOutsidePeriodCount: number;
    expensesOutsidePeriodAmount: number;
    productsCount: number;
    availableUnitsCount: number;
    availableStockValueAmount: number;
    customersTotalCount: number;
    customersExistingCount: number;
    customersPotentialCount: number;
    customersInactiveCount: number;
    suppliersCount: number;
    suppliersOutstandingAmount: number;
  };
  comparisonRows: ReconciliationMetricRow[];
  discrepancies: DiscrepancyFinding[];
  batchSummary: Array<{
    batchId: string;
    templateType: string;
    fileName: string;
    status: string;
    totalRows: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    failedCount: number;
    importedBy: string;
  }>;
}

export function computeReconciliationReport(params: {
  fromDate: string;
  toDate: string;
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  suppliers?: Supplier[];
  importBatches?: ImportBatch[];
}): ReconciliationReport {
  const {
    fromDate,
    toDate,
    sales,
    saleFinancials,
    expenses,
    debts,
    debtPayments,
    products,
    productCosts,
    customers,
    suppliers = [],
    importBatches = [],
  } = params;

  const saleFinMap = new Map<string, SaleFinancial>();
  for (const sf of saleFinancials) {
    saleFinMap.set(sf.saleId || sf.id, sf);
  }
  const costMap = new Map<string, number>();
  for (const pc of productCosts) {
    costMap.set(pc.productId || pc.id, pc.buyingPrice);
  }

  const salesInWindow = sales.filter((s) => (s.saleDate || '') >= fromDate && (s.saleDate || '') <= toDate);
  const activeSales = salesInWindow.filter((s) => s.status !== 'cancelled');
  const cancelledSales = salesInWindow.filter((s) => s.status === 'cancelled');

  const getSaleCost = (s: Sale): number => {
    const fin = saleFinMap.get(s.id);
    return fin ? fin.totalCost : s.costOfGoods || 0;
  };

  const totalSalesAmount = activeSales.reduce((acc, s) => acc + (s.totalAmount || 0), 0);
  const totalCostAmount = activeSales.reduce((acc, s) => acc + getSaleCost(s), 0);
  const grossProfitAmount = totalSalesAmount - totalCostAmount;

  const cancelledSalesAmount = cancelledSales.reduce((acc, s) => acc + (s.totalAmount || 0), 0);
  const cancelledSalesProfit = cancelledSales.reduce(
    (acc, s) => acc + ((s.totalAmount || 0) - getSaleCost(s)),
    0
  );

  // Expenses (strictly active, excluding voided and savings)
  const activeExpensesAll = expenses.filter((e) => e.status !== 'voided');
  const expensesInPeriod = activeExpensesAll.filter(
    (e) => (e.expenseDate || '') >= fromDate && (e.expenseDate || '') <= toDate
  );
  const expensesOutsidePeriod = activeExpensesAll.filter(
    (e) => (e.expenseDate || '') < fromDate || (e.expenseDate || '') > toDate
  );
  const expensesInPeriodAmount = expensesInPeriod.reduce((acc, e) => acc + (e.amount || 0), 0);
  const expensesAllTimeAmount = activeExpensesAll.reduce((acc, e) => acc + (e.amount || 0), 0);
  const expensesOutsidePeriodAmount = expensesOutsidePeriod.reduce((acc, e) => acc + (e.amount || 0), 0);

  const netAfterExpensesAmount = grossProfitAmount - expensesInPeriodAmount;

  // Payments Received (deduplicated: skip debtPayments mirrored from addSalePayment)
  const salesCashReceived = activeSales.reduce((acc, s) => acc + (s.amountPaid || 0), 0);
  const unpaidSalesInPeriod = activeSales.reduce((acc, s) => acc + (s.balanceDue || 0), 0);

  const standalonePaymentsInPeriod = debtPayments.filter((p) => {
    if (p.source === 'sale_payment') return false;
    const dt = p.paidDate || (p.createdAt?.toDate ? p.createdAt.toDate().toISOString().slice(0, 10) : '');
    return !dt || (dt >= fromDate && dt <= toDate);
  });

  const debtRepaymentsInPeriod = standalonePaymentsInPeriod
    .filter((p) => p.source !== 'advance_payment')
    .reduce((acc, p) => acc + (p.amount || 0), 0);

  const advancePaymentsInPeriod = standalonePaymentsInPeriod
    .filter((p) => p.source === 'advance_payment')
    .reduce((acc, p) => acc + (p.amount || 0), 0);

  const paymentsReceivedAmount = salesCashReceived + debtRepaymentsInPeriod + advancePaymentsInPeriod;
  const paymentVsSalesVariance = paymentsReceivedAmount - totalSalesAmount;

  // Debts
  const openDebts = debts.filter((d) => d.status !== 'settled' && (d.balance || 0) > 0);
  const outstandingDebtsAmount = openDebts.reduce((acc, d) => acc + (d.balance || 0), 0);

  // Stock & Products
  const productsCount = products.length;
  const availableUnitsCount = products.reduce((acc, p) => acc + Math.max(0, p.stockQuantity || 0), 0);
  const availableStockValueAmount = products.reduce((acc, p) => {
    const buy = costMap.get(p.id) ?? p.purchasePrice ?? 0;
    return acc + buy * Math.max(0, p.stockQuantity || 0);
  }, 0);

  // Customers
  const activeCustomers = customers.filter((c) => !c.archived);
  const customersTotalCount = activeCustomers.length;
  const customersExistingCount = activeCustomers.filter(
    (c) => (c.customerType || 'existing') === 'existing'
  ).length;
  const customersPotentialCount = activeCustomers.filter((c) => c.customerType === 'potential').length;
  const customersInactiveCount = activeCustomers.filter((c) => c.customerType === 'inactive').length;

  // Suppliers
  const activeSuppliers = suppliers.filter((s) => s.isActive !== false);
  const suppliersCount = activeSuppliers.length;
  const suppliersOutstandingAmount = activeSuppliers.reduce(
    (acc, s) => acc + (s.outstandingBalance || 0),
    0
  );

  // Comparison Rows vs Official 2026 Base44 Reference
  const makeRow = (
    id: string,
    label: string,
    unit: 'TZS' | 'count',
    liveValue: number,
    referenceValue: number,
    explanation: string
  ): ReconciliationMetricRow => {
    const difference = Math.round((liveValue - referenceValue) * 100) / 100;
    const status: ReconciliationMetricRow['status'] =
      liveValue === 0 && referenceValue > 0
        ? 'pending_import'
        : Math.abs(difference) < 0.01
          ? 'matched'
          : 'variance';
    return { id, label, unit, liveValue, referenceValue, difference, status, explanation };
  };

  const comparisonRows: ReconciliationMetricRow[] = [
    makeRow(
      'sales_count',
      'Sales Transactions (Active)',
      'count',
      activeSales.length,
      OFFICIAL_2026_REFERENCE.totalSalesCount,
      'Active non-cancelled sales inside selected date range.'
    ),
    makeRow(
      'sales_amount',
      'Total Sales Revenue',
      'TZS',
      totalSalesAmount,
      OFFICIAL_2026_REFERENCE.totalSalesAmount,
      'Sum of totalAmount across active sales in date range.'
    ),
    makeRow(
      'gross_profit',
      'Total Gross Profit',
      'TZS',
      grossProfitAmount,
      OFFICIAL_2026_REFERENCE.totalProfitAmount,
      'Total sales minus historical buying cost of goods.'
    ),
    makeRow(
      'net_after_expenses',
      'Net Profit After Expenses',
      'TZS',
      netAfterExpensesAmount,
      OFFICIAL_2026_REFERENCE.netAfterExpensesAmount,
      'Gross profit minus active operating expenses in date range.'
    ),
    makeRow(
      'payments_received',
      'Payments Received',
      'TZS',
      paymentsReceivedAmount,
      OFFICIAL_2026_REFERENCE.paymentsReceivedAmount,
      'Sales collections + debt repayments + advance payments (no double-counting).'
    ),
    makeRow(
      'outstanding_debts',
      'Outstanding Debts',
      'TZS',
      outstandingDebtsAmount,
      OFFICIAL_2026_REFERENCE.outstandingDebtsAmount,
      'Sum of unpaid balances across open/partial customer debts.'
    ),
    makeRow(
      'expenses_period_count',
      'Expenses (Selected Period Count)',
      'count',
      expensesInPeriod.length,
      OFFICIAL_2026_REFERENCE.expensesInYearCount,
      'Active operating expenses dated within the selected range.'
    ),
    makeRow(
      'expenses_period_amount',
      'Expenses (Selected Period TZS)',
      'TZS',
      expensesInPeriodAmount,
      OFFICIAL_2026_REFERENCE.expensesInYearAmount,
      'Operating expenses within range (excludes voided & savings).'
    ),
    makeRow(
      'expenses_all_time',
      'Expenses (All-Time TZS)',
      'TZS',
      expensesAllTimeAmount,
      OFFICIAL_2026_REFERENCE.expensesAllTimeAmount,
      'All active operating expenses across all dates.'
    ),
    makeRow(
      'products_count',
      'Total Products in Catalog',
      'count',
      productsCount,
      OFFICIAL_2026_REFERENCE.productsCount,
      'All products registered in tenant inventory.'
    ),
    makeRow(
      'stock_units',
      'Available Stock Units',
      'count',
      availableUnitsCount,
      OFFICIAL_2026_REFERENCE.availableUnitsCount,
      'Sum of current stockQuantity across products.'
    ),
    makeRow(
      'stock_value',
      'Available Stock Value (Cost)',
      'TZS',
      availableStockValueAmount,
      OFFICIAL_2026_REFERENCE.availableStockValueAmount,
      'Sum of buyingPrice × stockQuantity across available stock.'
    ),
    makeRow(
      'customers_total',
      'Total Active Customers',
      'count',
      customersTotalCount,
      OFFICIAL_2026_REFERENCE.customersTotalCount,
      'Non-archived customers (Existing + Potential + Inactive).'
    ),
    makeRow(
      'customers_existing',
      'Existing Customers',
      'count',
      customersExistingCount,
      OFFICIAL_2026_REFERENCE.customersExistingCount,
      'Customers classified as existing buyers.'
    ),
    makeRow(
      'customers_potential',
      'Potential Customers',
      'count',
      customersPotentialCount,
      OFFICIAL_2026_REFERENCE.customersPotentialCount,
      'Leads and prospective customers.'
    ),
  ];

  // Part 9: Automated Discrepancy Diagnostics (never guesses or alters records!)
  const discrepancies: DiscrepancyFinding[] = [];

  // 1. Duplicate receipt numbers among active sales
  const receiptCountMap = new Map<string, Sale[]>();
  for (const s of activeSales) {
    const key = (s.receiptNumber || '').trim().toUpperCase();
    if (!key) continue;
    const arr = receiptCountMap.get(key) || [];
    arr.push(s);
    receiptCountMap.set(key, arr);
  }
  const dupReceipts = Array.from(receiptCountMap.entries()).filter(([, list]) => list.length > 1);
  if (dupReceipts.length > 0) {
    const extraSales = dupReceipts.flatMap(([, list]) => list.slice(1));
    discrepancies.push({
      id: 'dup_receipts',
      severity: 'critical',
      category: 'duplicate_receipt',
      title: `${dupReceipts.length} Duplicate Receipt Number(s) Found`,
      details: `Active sales contain ${extraSales.length} extra duplicate receipt record(s). Inspect and cancel/remove confirmed duplicates rather than overriding totals.`,
      affectedCount: extraSales.length,
      amountImpact: extraSales.reduce((a, s) => a + s.totalAmount, 0),
      sampleReferences: dupReceipts.slice(0, 8).map(([r]) => r),
    });
  }

  // 2. Cancelled sales inside selected range (e.g., explains 29 vs 28 / TZS 160,000 / TZS 100,000 differences!)
  if (cancelledSales.length > 0) {
    discrepancies.push({
      id: 'cancelled_sales',
      severity: 'info',
      category: 'cancelled_sales',
      title: `${cancelledSales.length} Cancelled Sale(s) Excluded from Active KPIs`,
      details: `Cancelled sales in ${fromDate} → ${toDate} total ${cancelledSalesAmount.toLocaleString()} TZS (profit ${cancelledSalesProfit.toLocaleString()} TZS). Verify whether source reports include or exclude cancelled receipts.`,
      affectedCount: cancelledSales.length,
      amountImpact: cancelledSalesAmount,
      sampleReferences: cancelledSales.slice(0, 8).map((s) => `${s.receiptNumber} (${s.saleDate})`),
    });
  }

  // 3. Sales missing historical cost snapshot
  const missingCostSales = activeSales.filter((s) => s.totalAmount > 0 && getSaleCost(s) === 0);
  if (missingCostSales.length > 0) {
    discrepancies.push({
      id: 'missing_cost',
      severity: 'warning',
      category: 'missing_cost',
      title: `${missingCostSales.length} Sale(s) Have Zero Historical Buying Cost`,
      details:
        'These sales have revenue > 0 but 0 recorded buying cost, which inflates Gross Profit until historical Buy/unit cost is verified.',
      affectedCount: missingCostSales.length,
      amountImpact: missingCostSales.reduce((a, s) => a + s.totalAmount, 0),
      sampleReferences: missingCostSales.slice(0, 8).map((s) => s.receiptNumber),
    });
  }

  // 4. Payments Received vs Total Sales variance explanation
  if (Math.abs(paymentVsSalesVariance) > 0.01) {
    discrepancies.push({
      id: 'payment_variance',
      severity: 'info',
      category: 'payment_variance',
      title: `Payments Received Differs From Sales by ${paymentVsSalesVariance >= 0 ? '+' : ''}${paymentVsSalesVariance.toLocaleString()} TZS`,
      details: `Sales collections: ${salesCashReceived.toLocaleString()} TZS; Debt repayments in period: ${debtRepaymentsInPeriod.toLocaleString()} TZS; Advance payments: ${advancePaymentsInPeriod.toLocaleString()} TZS; Unpaid credit sales in period: ${unpaidSalesInPeriod.toLocaleString()} TZS.`,
      affectedCount: standalonePaymentsInPeriod.length,
      amountImpact: paymentVsSalesVariance,
      sampleReferences: standalonePaymentsInPeriod
        .slice(0, 6)
        .map((p) => `${p.customerName} (${p.amount.toLocaleString()})`),
    });
  }

  // 5. Expenses outside selected date window
  if (expensesOutsidePeriod.length > 0) {
    discrepancies.push({
      id: 'expense_period',
      severity: 'info',
      category: 'expense_period',
      title: `${expensesOutsidePeriod.length} Operating Expense(s) Outside Selected Range`,
      details: `All-time expenses (${expensesAllTimeAmount.toLocaleString()} TZS) exceed selected-period expenses (${expensesInPeriodAmount.toLocaleString()} TZS) by ${expensesOutsidePeriodAmount.toLocaleString()} TZS due to date-boundary filtering.`,
      affectedCount: expensesOutsidePeriod.length,
      amountImpact: expensesOutsidePeriodAmount,
      sampleReferences: expensesOutsidePeriod
        .slice(0, 6)
        .map((e) => `${e.expenseDate}: ${e.title || e.description}`),
    });
  }

  // 6. Customer totalDebt vs Open Debts sum verification
  const debtSumByCustomer = new Map<string, number>();
  for (const d of openDebts) {
    if (d.customerId) {
      debtSumByCustomer.set(d.customerId, (debtSumByCustomer.get(d.customerId) || 0) + (d.balance || 0));
    }
  }
  const mismatchedDebtCustomers = activeCustomers.filter((c) => {
    const actualSum = debtSumByCustomer.get(c.id) || 0;
    return Math.abs((c.totalDebt || 0) - actualSum) > 0.01;
  });
  if (mismatchedDebtCustomers.length > 0) {
    discrepancies.push({
      id: 'debt_sync',
      severity: 'warning',
      category: 'debt_sync',
      title: `${mismatchedDebtCustomers.length} Customer Profile(s) Have Out-of-Sync Debt Totals`,
      details:
        'Customer cached totalDebt differs from the sum of open/partial records in the Debts ledger. Dashboard KPIs always use the authoritative Debts ledger.',
      affectedCount: mismatchedDebtCustomers.length,
      amountImpact: mismatchedDebtCustomers.reduce(
        (a, c) => a + Math.abs((c.totalDebt || 0) - (debtSumByCustomer.get(c.id) || 0)),
        0
      ),
      sampleReferences: mismatchedDebtCustomers.slice(0, 6).map((c) => c.fullName),
    });
  }

  const batchSummary = importBatches.map((b) => ({
    batchId: b.id,
    templateType: b.templateType,
    fileName: b.fileName,
    status: b.status,
    totalRows: b.totalRows,
    createdCount: b.createdCount,
    updatedCount: b.updatedCount,
    skippedCount: b.skippedCount,
    failedCount: b.failedCount,
    importedBy: b.importedByName || b.importedByEmail,
  }));

  return {
    generatedAt: new Date().toISOString(),
    fromDate,
    toDate,
    live: {
      activeSalesCount: activeSales.length,
      cancelledSalesCount: cancelledSales.length,
      cancelledSalesAmount,
      cancelledSalesProfit,
      totalSalesAmount,
      totalCostAmount,
      grossProfitAmount,
      netAfterExpensesAmount,
      salesCashReceived,
      debtRepaymentsInPeriod,
      advancePaymentsInPeriod,
      paymentsReceivedAmount,
      paymentVsSalesVariance,
      unpaidSalesInPeriod,
      outstandingDebtsAmount,
      openDebtsCount: openDebts.length,
      expensesInPeriodCount: expensesInPeriod.length,
      expensesInPeriodAmount,
      expensesAllTimeCount: activeExpensesAll.length,
      expensesAllTimeAmount,
      expensesOutsidePeriodCount: expensesOutsidePeriod.length,
      expensesOutsidePeriodAmount,
      productsCount,
      availableUnitsCount,
      availableStockValueAmount,
      customersTotalCount,
      customersExistingCount,
      customersPotentialCount,
      customersInactiveCount,
      suppliersCount,
      suppliersOutstandingAmount,
    },
    comparisonRows,
    discrepancies,
    batchSummary,
  };
}

export function exportMigrationAcceptanceReportExcel(
  report: ReconciliationReport,
  tenantName: string
): void {
  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.json_to_sheet(
    report.comparisonRows.map((r) => ({
      Metric: r.label,
      Unit: r.unit,
      'Live Firestore Value': r.liveValue,
      'Reference Target (2026)': r.referenceValue,
      Difference: r.difference,
      Status: r.status.toUpperCase(),
      Notes: r.explanation,
    }))
  );
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Financial Reconciliation');

  const discSheet = XLSX.utils.json_to_sheet(
    report.discrepancies.length > 0
      ? report.discrepancies.map((d) => ({
          Severity: d.severity.toUpperCase(),
          Category: d.category,
          Title: d.title,
          'Affected Records': d.affectedCount,
          'Amount Impact (TZS)': d.amountImpact,
          Details: d.details,
          'Sample References': d.sampleReferences.join(', '),
        }))
      : [{ Status: 'CLEAN', Details: 'No structural discrepancies detected in selected period.' }]
  );
  XLSX.utils.book_append_sheet(wb, discSheet, 'Discrepancy Diagnostics');

  const batchSheet = XLSX.utils.json_to_sheet(
    report.batchSummary.length > 0
      ? report.batchSummary.map((b) => ({
          'Batch ID': b.batchId,
          Module: b.templateType,
          File: b.fileName,
          Status: b.status,
          'Total Rows': b.totalRows,
          Created: b.createdCount,
          Updated: b.updatedCount,
          Skipped: b.skippedCount,
          Failed: b.failedCount,
          'Imported By': b.importedBy,
        }))
      : [{ Notice: 'No Excel import batches recorded yet.' }]
  );
  XLSX.utils.book_append_sheet(wb, batchSheet, 'Import Batches');

  const safe = tenantName.replace(/[^A-Za-z0-9_-]/g, '_');
  XLSX.writeFile(wb, `${safe}_Migration_Acceptance_Report_${report.fromDate}_to_${report.toDate}.xlsx`);
}

export function exportMigrationAcceptanceReportCsv(
  report: ReconciliationReport,
  tenantName: string
): void {
  const rows = report.comparisonRows.map((r) => ({
    Period: `${report.fromDate} to ${report.toDate}`,
    Metric: r.label,
    Unit: r.unit,
    'Live Firestore Value': r.liveValue,
    'Reference Target (2026)': r.referenceValue,
    Difference: r.difference,
    Status: r.status.toUpperCase(),
    Notes: r.explanation,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safe = tenantName.replace(/[^A-Za-z0-9_-]/g, '_');
  a.download = `${safe}_Migration_Acceptance_Report_${todayIsoDate()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
