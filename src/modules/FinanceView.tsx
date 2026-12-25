import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  Lock,
  Printer,
  Search,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { formatDate, formatMoney, todayIsoDate } from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import type {
  AuditLog,
  Customer,
  Debt,
  DebtPayment,
  Expense,
  FinanceEntry,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  SavingsActivity,
  Supplier,
  SupplierTransaction,
  Tenant,
} from '../types/erp';

interface FinanceViewProps {
  tenant: Tenant;
  initialTab: 'sales_report' | 'expense_reports';
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  expenses: Expense[];
  debts?: Debt[];
  debtPayments: DebtPayment[];
  financeEntries: FinanceEntry[];
  savingsActivities?: SavingsActivity[];
  suppliers?: Supplier[];
  supplierTransactions?: SupplierTransaction[];
  auditLogs?: AuditLog[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

type PeriodMode = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

function getPeriodRange(mode: PeriodMode, customFrom: string, customTo: string): { from: string; to: string } {
  const now = new Date();
  const today = todayIsoDate();
  if (mode === 'daily') return { from: today, to: today };
  if (mode === 'weekly') {
    const start = new Date(now.getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
    return { from: start, to: today };
  }
  if (mode === 'monthly') {
    const start = `${today.slice(0, 7)}-01`;
    return { from: start, to: today };
  }
  if (mode === 'yearly') {
    return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
  return { from: customFrom || '2000-01-01', to: customTo || '2099-12-31' };
}

export function FinanceView({
  tenant,
  initialTab,
  sales,
  saleFinancials,
  products,
  productCosts,
  customers,
  expenses,
  debts = [],
  debtPayments,
  savingsActivities = [],
  suppliers = [],
  supplierTransactions = [],
  auditLogs = [],
  isOwner,
}: FinanceViewProps) {
  const [activeTab, setActiveTab] = useState<'sales_report' | 'expense_reports' | 'all_exports'>(initialTab);
  const [period, setPeriod] = useState<PeriodMode>('monthly');
  const [customFrom, setCustomFrom] = useState(`${todayIsoDate().slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(todayIsoDate());

  // Sales report filters
  const [filterCustomer, setFilterCustomer] = useState('all');
  const [filterProduct, setFilterProduct] = useState('all');
  const [filterStaff, setFilterStaff] = useState('all');
  const [filterPayment, setFilterPayment] = useState('all');
  const [receiptSearch, setReceiptSearch] = useState('');
  const [salesPage, setSalesPage] = useState(1);
  const [salesPageSize, setSalesPageSize] = useState(20);

  // Expense report filters
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('all');

  // Sync tab when user switches between "Reports" and "Expense Reports" in sidebar
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const range = useMemo(
    () => getPeriodRange(period, customFrom, customTo),
    [period, customFrom, customTo]
  );

  // Admin-only cost maps (empty when !isOwner)
  const saleFinMap = useMemo(() => {
    const map: Record<string, SaleFinancial> = {};
    if (!isOwner) return map;
    for (const sf of saleFinancials) {
      map[sf.saleId || sf.id] = sf;
    }
    return map;
  }, [saleFinancials, isOwner]);

  const productCostMap = useMemo(() => {
    const map: Record<string, number> = {};
    if (!isOwner) return map;
    for (const pc of productCosts) {
      map[pc.productId || pc.id] = pc.buyingPrice || 0;
    }
    return map;
  }, [productCosts, isOwner]);

  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) {
      if (s.soldByName) set.add(s.soldByName);
    }
    return Array.from(set).sort();
  }, [sales]);

  // Flatten filtered sales into line-item transaction detail rows
  const salesDetailRows = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase();
    const rows: Array<{
      id: string;
      saleDate: string;
      receiptNumber: string;
      customerName: string;
      productName: string;
      qty: number;
      buyUnit: number;
      sellUnit: number;
      totalCost: number;
      totalSales: number;
      profit: number;
      paymentMethod: string;
      recordedBy: string;
    }> = [];

    for (const s of sales) {
      if (s.status === 'cancelled') continue;
      const d = s.saleDate || '';
      if (d < range.from || d > range.to) continue;
      if (filterCustomer !== 'all' && s.customerId !== filterCustomer) continue;
      if (filterStaff !== 'all' && s.soldByName !== filterStaff) continue;
      if (filterPayment !== 'all' && s.paymentMethod !== filterPayment) continue;
      if (
        q &&
        !s.receiptNumber.toLowerCase().includes(q) &&
        !s.customerName.toLowerCase().includes(q)
      ) {
        continue;
      }

      const fin = isOwner ? saleFinMap[s.id] : undefined;
      for (let idx = 0; idx < s.items.length; idx++) {
        const item = s.items[idx];
        if (filterProduct !== 'all' && item.productId !== filterProduct) continue;

        let buyUnit = 0;
        let totalCost = 0;
        let profit = 0;
        if (isOwner) {
          const finItem = fin?.itemCosts?.find((ic) => ic.productId === item.productId);
          buyUnit = finItem ? finItem.unitCost : productCostMap[item.productId] || 0;
          totalCost = buyUnit * item.qty;
          profit = item.total - totalCost;
        }

        rows.push({
          id: `${s.id}_${idx}`,
          saleDate: s.saleDate,
          receiptNumber: s.receiptNumber,
          customerName: s.customerName,
          productName: item.name,
          qty: item.qty,
          buyUnit,
          sellUnit: item.unitPrice,
          totalCost,
          totalSales: item.total,
          profit,
          paymentMethod: s.paymentMethod.replace('_', ' '),
          recordedBy: s.soldByName,
        });
      }
    }

    return rows.sort((a, b) => b.saleDate.localeCompare(a.saleDate));
  }, [
    sales,
    range,
    filterCustomer,
    filterProduct,
    filterStaff,
    filterPayment,
    receiptSearch,
    isOwner,
    saleFinMap,
    productCostMap,
  ]);

  const paginatedSalesRows = useMemo(() => {
    const start = (salesPage - 1) * salesPageSize;
    return salesDetailRows.slice(start, start + salesPageSize);
  }, [salesDetailRows, salesPage, salesPageSize]);

  const salesSummary = useMemo(() => {
    const totalSales = salesDetailRows.reduce((acc, r) => acc + r.totalSales, 0);
    const totalCost = isOwner ? salesDetailRows.reduce((acc, r) => acc + r.totalCost, 0) : 0;
    const totalProfit = isOwner ? totalSales - totalCost : 0;
    const totalQty = salesDetailRows.reduce((acc, r) => acc + r.qty, 0);
    const uniqueReceipts = new Set(salesDetailRows.map((r) => r.receiptNumber)).size;
    return { totalSales, totalCost, totalProfit, totalQty, uniqueReceipts };
  }, [salesDetailRows, isOwner]);

  // Expense Reports (strictly filtered by actual expenseDate, excluding voided)
  const expenseCategories = useMemo(() => {
    const set = new Set<string>();
    for (const e of expenses) {
      if (e.status !== 'voided' && e.category) set.add(e.category);
    }
    return Array.from(set).sort();
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    return expenses
      .filter((e) => {
        if (e.status === 'voided') return false;
        const d = e.expenseDate || '';
        if (d < range.from || d > range.to) return false;
        if (expenseCategoryFilter !== 'all' && e.category !== expenseCategoryFilter) return false;
        return true;
      })
      .sort((a, b) => (b.expenseDate || '').localeCompare(a.expenseDate || ''));
  }, [expenses, range, expenseCategoryFilter]);

  const expenseSummary = useMemo(() => {
    const total = filteredExpenses.reduce((acc, e) => acc + (e.amount || 0), 0);
    const byCat: Record<string, { category: string; count: number; total: number }> = {};
    for (const e of filteredExpenses) {
      const c = e.category || 'Other';
      if (!byCat[c]) byCat[c] = { category: c, count: 0, total: 0 };
      byCat[c].count += 1;
      byCat[c].total += e.amount || 0;
    }
    const categoriesSorted = Object.values(byCat).sort((a, b) => b.total - a.total);
    return {
      total,
      count: filteredExpenses.length,
      topCategory: categoriesSorted[0]?.category || '—',
      topCategoryAmount: categoriesSorted[0]?.total || 0,
      breakdown: categoriesSorted,
    };
  }, [filteredExpenses]);

  const exportRowsToFile = (
    rows: Array<Record<string, unknown>>,
    sheetName: string,
    fileBase: string,
    format: 'xlsx' | 'csv'
  ) => {
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Notice: 'No records in selected range' }]);
    const safePrefix = tenant.name.replace(/\s+/g, '_');
    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safePrefix}_${fileBase}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return;
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
    XLSX.writeFile(wb, `${safePrefix}_${fileBase}.xlsx`);
  };

  // Excel/CSV Export for Sales Report (STRICTLY strips Buy/unit, Total cost, Profit when !isOwner)
  const handleExportSales = (format: 'xlsx' | 'csv' = 'xlsx') => {
    const sheetRows = salesDetailRows.map((r) => {
      if (isOwner) {
        return {
          'Sales Date': r.saleDate,
          Receipt: r.receiptNumber,
          Customer: r.customerName,
          Product: r.productName,
          Qty: r.qty,
          'Buy/unit': r.buyUnit,
          'Sell/unit': r.sellUnit,
          'Total cost': r.totalCost,
          'Total sales': r.totalSales,
          Profit: r.profit,
          Payment: r.paymentMethod,
          'Recorded by': r.recordedBy,
        };
      }
      return {
        'Sales Date': r.saleDate,
        Receipt: r.receiptNumber,
        Customer: r.customerName,
        Product: r.productName,
        Qty: r.qty,
        'Sell/unit': r.sellUnit,
        'Total sales': r.totalSales,
        Payment: r.paymentMethod,
        'Recorded by': r.recordedBy,
      };
    });
    exportRowsToFile(sheetRows, 'Sales Report', `Sales_Report_${range.from}_to_${range.to}`, format);
  };

  // Excel/CSV Export for Expense Reports
  const handleExportExpenses = (format: 'xlsx' | 'csv' = 'xlsx') => {
    const sheetRows = filteredExpenses.map((e) => ({
      Date: e.expenseDate,
      Title: e.title || e.description,
      Category: e.category,
      Method: e.paymentMethod.replace('_', ' '),
      Amount: e.amount,
      'Recorded by': e.recordedByName,
      Notes: e.description,
    }));
    exportRowsToFile(sheetRows, 'Expense Report', `Expense_Report_${range.from}_to_${range.to}`, format);
  };

  const handleExportPayments = (format: 'xlsx' | 'csv') => {
    const rows: Array<Record<string, unknown>> = [];
    for (const s of sales) {
      if (s.status === 'cancelled' || s.amountPaid <= 0) continue;
      if (s.saleDate < range.from || s.saleDate > range.to) continue;
      rows.push({
        Date: s.saleDate,
        Type: 'Sale Payment',
        Receipt: s.receiptNumber,
        Customer: s.customerName,
        Method: s.paymentMethod.replace('_', ' '),
        Amount: s.amountPaid,
        'Recorded By': s.soldByName,
      });
    }
    for (const dp of debtPayments) {
      if (dp.source === 'sale_payment') continue;
      const d = dp.paidDate || (dp.createdAt ? dp.createdAt.toDate().toISOString().slice(0, 10) : '');
      if (d && (d < range.from || d > range.to)) continue;
      rows.push({
        Date: d,
        Type: dp.source === 'advance_payment' ? 'Advance Payment' : 'Debt Repayment',
        Receipt: dp.reference,
        Customer: dp.customerName,
        Method: dp.paymentMethod.replace('_', ' '),
        Amount: dp.amount,
        'Recorded By': dp.recordedByName,
      });
    }
    exportRowsToFile(rows, 'Payments Received', `Payments_Report_${range.from}_to_${range.to}`, format);
  };

  const handleExportDebts = (format: 'xlsx' | 'csv') => {
    const rows = debts.map((d) => ({
      Customer: d.customerName,
      Phone: d.customerPhone,
      'Original Amount': d.originalAmount,
      'Amount Paid': d.amountPaid,
      Balance: d.balance,
      'Due Date': d.dueDate,
      Status: d.status,
      Notes: d.notes,
    }));
    exportRowsToFile(rows, 'Customer Debts', `Debts_Report_${todayIsoDate()}`, format);
  };

  const handleExportCustomers = (format: 'xlsx' | 'csv') => {
    const rows = customers.map((c) => ({
      'Full Name': c.fullName,
      Phone: c.phone,
      'Alt Phone': c.altPhone || '',
      Email: c.email,
      Location: c.address,
      Region: c.region || '',
      District: c.district || '',
      Type: c.customerType || 'existing',
      'Total Purchases': c.totalPurchases,
      'Outstanding Debt': c.totalDebt,
      Notes: c.notes,
    }));
    exportRowsToFile(rows, 'Customers', `Customers_Report_${todayIsoDate()}`, format);
  };

  const handleExportStock = (format: 'xlsx' | 'csv') => {
    const rows = products.map((p) => {
      const buy = isOwner ? (productCostMap[p.id] ?? p.purchasePrice ?? 0) : 0;
      if (isOwner) {
        return {
          PRODUCT: p.name,
          SKU: p.sku,
          CATEGORY: p.category,
          SELLING: p.sellingPrice,
          BUYING: buy,
          STOCK: p.stockQuantity,
          VALUE: buy * p.stockQuantity,
          'Expiry Date': p.expiryDate || '',
        };
      }
      return {
        PRODUCT: p.name,
        SKU: p.sku,
        CATEGORY: p.category,
        SELLING: p.sellingPrice,
        STOCK: p.stockQuantity,
        'Expiry Date': p.expiryDate || '',
      };
    });
    exportRowsToFile(rows, 'Products & Stock', `Stock_Report_${todayIsoDate()}`, format);
  };

  const handleExportSuppliers = (format: 'xlsx' | 'csv') => {
    if (!isOwner) return;
    const rows = supplierTransactions.length > 0
      ? supplierTransactions.map((t) => ({
          Date: t.transactionDate,
          Supplier: t.supplierName,
          Type: t.type,
          Amount: t.amount,
          Method: t.paymentMethod.replace('_', ' '),
          Reference: t.reference,
          Items: t.itemsSummary,
          'Recorded By': t.recordedByName,
        }))
      : suppliers.map((s) => ({
          Supplier: s.name,
          Contact: s.contactPerson,
          Phone: s.phone,
          'Products Supplied': s.productsSupplied,
          'Total Purchased': s.totalPurchased,
          'Total Paid': s.totalPaid,
          'Outstanding Balance': s.outstandingBalance,
        }));
    exportRowsToFile(rows, 'Supplier Report', `Suppliers_Report_${todayIsoDate()}`, format);
  };

  const handleExportStaffActivity = (format: 'xlsx' | 'csv') => {
    if (!isOwner) return;
    const rows = auditLogs.map((l) => ({
      Timestamp: l.createdAt ? l.createdAt.toDate().toISOString() : '',
      Staff: l.actorName || l.actorEmail,
      Email: l.actorEmail,
      Action: l.action,
      Module: l.entityType,
      Summary: l.summary,
    }));
    exportRowsToFile(rows, 'Staff Activity', `Staff_Activity_${todayIsoDate()}`, format);
  };

  const handleExportSavings = (format: 'xlsx' | 'csv') => {
    if (!isOwner) return;
    const rows = savingsActivities.map((a) => ({
      Activity: a.name,
      Account: a.account,
      'Date Contributed': a.dateContributed,
      'Expected Return Date': a.expectedReturnDate,
      Contributed: a.contributionAmount,
      'Principal Returned': a.principalReturned,
      'Profit Received': a.profitReceived,
      'Outstanding Balance': a.outstandingBalance,
      Status: a.status,
    }));
    exportRowsToFile(rows, 'Savings & Investments', `Savings_Report_${todayIsoDate()}`, format);
  };

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <div className="no-print">
        <ErpPageHero
          eyebrow="ANALYTICS & FINANCIAL REPORTING"
          title={activeTab === 'sales_report' ? 'Sales & Financial Reports' : 'Expense Reports'}
          subtitle={
            activeTab === 'sales_report'
              ? 'Itemized sales performance with exact period filters, Excel exports, and printable summaries.'
              : 'Operating expenses grouped by category using actual expense dates (voided & savings excluded).'
          }
          icon={<BarChart3 className="w-4 h-4 text-white" />}
          actions={
            <>
              <button
                type="button"
                onClick={() =>
                  activeTab === 'expense_reports' ? handleExportExpenses('xlsx') : handleExportSales('xlsx')
                }
                className="erp-btn-hero-secondary"
              >
                <Download className="w-4 h-4" />
                Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() =>
                  activeTab === 'expense_reports' ? handleExportExpenses('csv') : handleExportSales('csv')
                }
                className="erp-btn-hero-secondary"
              >
                <Download className="w-4 h-4" />
                CSV (.csv)
              </button>
              <button type="button" onClick={() => window.print()} className="erp-btn-hero-primary">
                <Printer className="w-4 h-4" />
                Print / PDF
              </button>
            </>
          }
        />
      </div>

      {/* Report Tab Switcher + Period Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('sales_report')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl ${
                activeTab === 'sales_report'
                  ? 'bg-[#132B67] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              Sales Report
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('expense_reports')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl ${
                activeTab === 'expense_reports'
                  ? 'bg-[#132B67] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              Expense Reports
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('all_exports')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl ${
                activeTab === 'all_exports'
                  ? 'bg-[#132B67] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Download className="w-4 h-4" />
              All ERP Reports
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'daily', label: 'Daily' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'monthly', label: 'Monthly' },
                { id: 'yearly', label: activeTab === 'expense_reports' ? 'Annual' : 'Yearly' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  period === p.id
                    ? 'bg-[#132B67] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <label className="flex items-center gap-2">
              <span className="font-semibold text-slate-500">From:</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="font-semibold text-slate-500">To:</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </label>
          </div>
        )}
      </div>

      {/* TAB 1: SALES REPORT */}
      {activeTab === 'sales_report' && (
        <div className="space-y-5">
          {!isOwner && (
            <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 no-print">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Buying prices, total cost of goods, and profit figures are strictly hidden for non-administrator accounts (including in Excel & Print exports).
            </div>
          )}

          {/* Sales Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 no-print">
            <select
              value={filterCustomer}
              onChange={(e) => setFilterCustomer(e.target.value)}
              className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <option value="all">All Customers</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName}
                </option>
              ))}
            </select>

            <select
              value={filterProduct}
              onChange={(e) => setFilterProduct(e.target.value)}
              className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <option value="all">All Products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              value={filterStaff}
              onChange={(e) => setFilterStaff(e.target.value)}
              className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <option value="all">All Staff</option>
              {staffOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              value={filterPayment}
              onChange={(e) => setFilterPayment(e.target.value)}
              className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <option value="all">All Payment Methods</option>
              <option value="cash">Cash</option>
              <option value="mobile_money">Mobile Money</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="card">Card</option>
              <option value="credit">Credit</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={receiptSearch}
                onChange={(e) => setReceiptSearch(e.target.value)}
                placeholder="Receipt # or customer..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
              />
            </div>
          </div>

          {/* Unified Base44 Summary KPI Strip */}
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${isOwner ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}>
            <ErpStatCard
              featured
              label={`TOTAL SALES (${range.from} → ${range.to})`}
              value={formatMoney(salesSummary.totalSales, tenant.currency)}
              sub={`${salesSummary.uniqueReceipts} receipt(s) • ${salesSummary.totalQty} units`}
              icon={<FileSpreadsheet className="w-5 h-5" />}
            />
            <ErpStatCard
              label="RECEIPTS / UNITS SOLD"
              value={`${salesSummary.uniqueReceipts} / ${salesSummary.totalQty}`}
              sub="Unique receipts and line quantities"
              icon={<BarChart3 className="w-5 h-5" />}
              tone="sky"
            />
            {isOwner ? (
              <>
                <ErpStatCard
                  label="TOTAL COST (ADMIN)"
                  value={formatMoney(salesSummary.totalCost, tenant.currency)}
                  sub="Historical buying cost of goods"
                  icon={<Lock className="w-5 h-5" />}
                  tone="amber"
                />
                <ErpStatCard
                  label="GROSS PROFIT (ADMIN)"
                  value={formatMoney(salesSummary.totalProfit, tenant.currency)}
                  sub="Total sales minus cost of goods"
                  icon={<BarChart3 className="w-5 h-5" />}
                  tone="emerald"
                />
              </>
            ) : (
              <ErpStatCard
                label="LINE ITEMS"
                value={salesDetailRows.length}
                sub="Matched transactions in range"
                icon={<FileSpreadsheet className="w-5 h-5" />}
                tone="navy"
              />
            )}
          </div>

          {/* Transaction Detail Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
            <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Receipt</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3">Product</th>
                  <th className="py-3 px-3 text-right">Qty</th>
                  {isOwner && <th className="py-3 px-3 text-right">Buy/unit</th>}
                  <th className="py-3 px-3 text-right">Sell/unit</th>
                  {isOwner && <th className="py-3 px-3 text-right">Total cost</th>}
                  <th className="py-3 px-3 text-right">Total sales</th>
                  {isOwner && <th className="py-3 px-3 text-right">Profit</th>}
                  <th className="py-3 px-3">Payment</th>
                  <th className="py-3 px-3">Recorded by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {salesDetailRows.length === 0 ? (
                  <tr>
                    <td colSpan={isOwner ? 12 : 9}>
                      <ErpEmptyState
                        icon={<FileSpreadsheet className="w-6 h-6" />}
                        title="No sales line items in this range"
                        description="Adjust the date period or clear filters to inspect sales performance."
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedSalesRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-mono-num">{formatDate(row.saleDate)}</td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-mono-num font-semibold text-[#132B67] dark:text-sky-300">
                        {row.receiptNumber}
                      </td>
                      <td className="py-2.5 px-2.5">{row.customerName}</td>
                      <td className="py-2.5 px-2.5 font-medium text-slate-900 dark:text-white">{row.productName}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num">{row.qty}</td>
                      {isOwner && (
                        <td className="py-2.5 px-2.5 text-right font-mono-num text-slate-600 dark:text-slate-300">
                          {formatMoney(row.buyUnit, tenant.currency)}
                        </td>
                      )}
                      <td className="py-2.5 px-2.5 text-right font-mono-num">
                        {formatMoney(row.sellUnit, tenant.currency)}
                      </td>
                      {isOwner && (
                        <td className="py-2.5 px-2.5 text-right font-mono-num text-slate-600 dark:text-slate-300">
                          {formatMoney(row.totalCost, tenant.currency)}
                        </td>
                      )}
                      <td className="py-2.5 px-2.5 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(row.totalSales, tenant.currency)}
                      </td>
                      {isOwner && (
                        <td
                          className={`py-2.5 px-2.5 text-right font-mono-num font-bold ${
                            row.profit >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatMoney(row.profit, tenant.currency)}
                        </td>
                      )}
                      <td className="py-2.5 px-2.5 capitalize">{row.paymentMethod}</td>
                      <td className="py-2.5 px-2.5 text-slate-500">{row.recordedBy}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
            <ErpTablePagination
              totalItems={salesDetailRows.length}
              currentPage={salesPage}
              pageSize={salesPageSize}
              onPageChange={setSalesPage}
              onPageSizeChange={setSalesPageSize}
            />
          </div>
        </div>
      )}

      {/* TAB 2: EXPENSE REPORTS */}
      {activeTab === 'expense_reports' && (
        <div className="space-y-5">
          {/* Category Filter */}
          <div className="flex items-center justify-between gap-3 no-print">
            <select
              value={expenseCategoryFilter}
              onChange={(e) => setExpenseCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              <option value="all">All Expense Categories</option>
              {expenseCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <div className="text-xs font-mono-num text-slate-500">
              Period: {range.from} → {range.to}
            </div>
          </div>

          {/* 3 Expense Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-slate-500">Total expenses</div>
              <div className="mt-1.5 text-2xl font-extrabold font-mono-num text-rose-600 dark:text-rose-400">
                {formatMoney(expenseSummary.total, tenant.currency)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-slate-500">Number of transactions</div>
              <div className="mt-1.5 text-2xl font-extrabold font-mono-num text-slate-900 dark:text-white">
                {expenseSummary.count}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-slate-500">Top expense category</div>
              <div className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white truncate">
                {expenseSummary.topCategory}
              </div>
              {expenseSummary.topCategoryAmount > 0 && (
                <div className="text-xs font-mono-num text-slate-500">
                  {formatMoney(expenseSummary.topCategoryAmount, tenant.currency)}
                </div>
              )}
            </div>
          </div>

          {/* By Category Breakdown */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">By Category Breakdown</h3>
            {expenseSummary.breakdown.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No operating expenses recorded in this period.
              </p>
            ) : (
              <div className="space-y-3">
                {expenseSummary.breakdown.map((b) => {
                  const pct = expenseSummary.total > 0 ? Math.round((b.total / expenseSummary.total) * 100) : 0;
                  return (
                    <div key={b.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {b.category}{' '}
                          <span className="text-slate-400 font-normal">({b.count} tx)</span>
                        </span>
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {formatMoney(b.total, tenant.currency)}{' '}
                          <span className="text-slate-500 font-normal">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-[#132B67] dark:bg-sky-500 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Detailed Expense Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Title</th>
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3">Method</th>
                  <th className="py-3 px-3">Recorded by</th>
                  <th className="py-3 px-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No operating expenses matched this date range.
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2.5 px-3 font-mono-num text-xs whitespace-nowrap">{formatDate(e.expenseDate)}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                        {e.title || e.description}
                      </td>
                      <td className="py-2.5 px-3 text-xs">{e.category}</td>
                      <td className="py-2.5 px-3 capitalize text-xs">{e.paymentMethod.replace('_', ' ')}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-500">{e.recordedByName}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(e.amount, tenant.currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ALL ERP REPORTS EXPORT HUB */}
      {activeTab === 'all_exports' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            {
              title: 'Sales & Profit Report',
              desc: isOwner
                ? 'Line-item sales, historical buying cost, total cost, revenue, and profit for the selected period.'
                : 'Line-item sales revenue for the selected period (cost & profit strictly restricted to Owner).',
              count: `${salesDetailRows.length} lines`,
              onXlsx: () => handleExportSales('xlsx'),
              onCsv: () => handleExportSales('csv'),
              allowed: true,
            },
            {
              title: 'Operating Expenses Report',
              desc: 'Active operating expenses filtered by actual expense date (voided & savings excluded).',
              count: `${filteredExpenses.length} records`,
              onXlsx: () => handleExportExpenses('xlsx'),
              onCsv: () => handleExportExpenses('csv'),
              allowed: true,
            },
            {
              title: 'Payments Received Report',
              desc: 'Deduplicated sales collections, debt repayments, and advance payments in the selected period.',
              count: `${debtPayments.length} repayments`,
              onXlsx: () => handleExportPayments('xlsx'),
              onCsv: () => handleExportPayments('csv'),
              allowed: true,
            },
            {
              title: 'Customer Debts Report',
              desc: 'Open, partial, and settled customer credit balances with due dates and phone numbers.',
              count: `${debts.length} debts`,
              onXlsx: () => handleExportDebts('xlsx'),
              onCsv: () => handleExportDebts('csv'),
              allowed: true,
            },
            {
              title: 'Customers Directory',
              desc: 'Full customer list including existing vs potential classification, phone, region, and lifetime totals.',
              count: `${customers.length} customers`,
              onXlsx: () => handleExportCustomers('xlsx'),
              onCsv: () => handleExportCustomers('csv'),
              allowed: true,
            },
            {
              title: 'Products & Stock Valuation',
              desc: isOwner
                ? 'Complete catalog with selling price, buying price, stock units, and total cost valuation.'
                : 'Product catalog with selling prices and stock availability (buying cost hidden).',
              count: `${products.length} products`,
              onXlsx: () => handleExportStock('xlsx'),
              onCsv: () => handleExportStock('csv'),
              allowed: true,
            },
            {
              title: 'Suppliers & Payables Report',
              desc: 'Supplier purchase invoices, supplier payments, and outstanding payables (Admin/Owner only).',
              count: `${suppliers.length} suppliers`,
              onXlsx: () => handleExportSuppliers('xlsx'),
              onCsv: () => handleExportSuppliers('csv'),
              allowed: isOwner,
            },
            {
              title: 'Staff Activity & Audit Report',
              desc: 'Immutable audit log of staff actions across sales, expenses, inventory, and debts (Admin/Owner only).',
              count: `${auditLogs.length} events`,
              onXlsx: () => handleExportStaffActivity('xlsx'),
              onCsv: () => handleExportStaffActivity('csv'),
              allowed: isOwner,
            },
            {
              title: 'Savings & Investments Report',
              desc: 'Akiba na Uwekezaji contributions, expected returns, profit received, and balances (Admin/Owner only).',
              count: `${savingsActivities.length} activities`,
              onXlsx: () => handleExportSavings('xlsx'),
              onCsv: () => handleExportSavings('csv'),
              allowed: isOwner,
            },
          ]
            .filter((r) => r.allowed)
            .map((report) => (
              <div
                key={report.title}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{report.title}</h3>
                    <span className="text-[11px] font-mono-num font-semibold text-[#132B67] dark:text-sky-400">
                      {report.count}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">{report.desc}</p>
                </div>
                <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={report.onXlsx}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={report.onCsv}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-xl"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV (.csv)
                  </button>
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
