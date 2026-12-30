import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BarChart3,
  Calendar,
  Download,
  FileSpreadsheet,
  Printer,
  TrendingUp,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { downloadCsv, formatDate, formatMoney, todayIsoDate } from '../lib/format';
import {
  computePharmacyProfitReport,
  isConfirmedPharmacySale,
} from '../lib/pharmacyProfitEngine';
import type { PharmacyGranularPermissions } from '../lib/pharmacyPermissions';
import type {
  CustomerOrder,
  Expense,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  StockMovement,
  Tenant,
} from '../types/erp';

interface PharmacyReportsViewProps {
  tenant: Tenant;
  products: Product[];
  productCosts: Record<string, ProductCost>;
  sales: Sale[];
  orders: CustomerOrder[];
  expenses: Expense[];
  movements: StockMovement[];
  isOwner: boolean;
  saleFinancials?: SaleFinancial[];
  pharmacyPermissions?: PharmacyGranularPermissions;
}

type ReportKey =
  | 'online_sales'
  | 'sales'
  | 'tracked_sales'
  | 'product_performance'
  | 'dormant_stock'
  | 'top_selling'
  | 'profit_loss'
  | 'annual_profit_loss'
  | 'stock_balance'
  | 'employee_performance';

type PeriodPreset = 'today' | 'week' | 'month' | 'year' | 'custom';

function toIsoDateStr(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val.slice(0, 10);
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  return '';
}

function getDateRange(preset: PeriodPreset, customStart: string, customEnd: string): { start: string; end: string } {
  const now = new Date();
  const end = todayIsoDate();
  if (preset === 'custom') {
    return { start: customStart || end, end: customEnd || end };
  }
  if (preset === 'today') {
    return { start: end, end };
  }
  if (preset === 'week') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { start: d.toISOString().slice(0, 10), end };
  }
  if (preset === 'month') {
    return { start: `${end.slice(0, 7)}-01`, end };
  }
  return { start: `${end.slice(0, 4)}-01-01`, end };
}

const REPORT_LIST: Array<{ id: ReportKey; label: string; description: string }> = [
  { id: 'online_sales', label: 'Online Sales Report', description: 'Orders and sales originating from online customer storefront' },
  { id: 'sales', label: 'Sales Report', description: 'Complete pharmacy sales ledger for the selected period' },
  { id: 'tracked_sales', label: 'Tracked Sales Report', description: 'Itemized receipt, cashier, and payment method tracking' },
  { id: 'product_performance', label: 'Product Performance Report', description: 'Units sold, revenue, and margin breakdown by medicine' },
  { id: 'dormant_stock', label: 'Dormant Stock Report', description: 'In-stock medicines with zero units sold in the selected period' },
  { id: 'top_selling', label: 'Top Selling Report', description: 'Best-performing medicines ranked by revenue and volume' },
  { id: 'profit_loss', label: 'Profit and Loss Report', description: 'Confirmed Revenue, COGS (WAC), Operating Expenses, and Net Profit' },
  { id: 'annual_profit_loss', label: 'Annual Profit and Loss Report', description: '12-month Jan–Dec confirmed profit & loss summary for the selected year' },
  { id: 'stock_balance', label: 'Stock Balance Report', description: 'Live stock quantities, movement totals, and inventory valuation' },
  { id: 'employee_performance', label: 'Employee Performance Report', description: 'Confirmed sales, pending/rejected counts, and revenue per Pharmacy employee' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function PharmacyReportsView({
  tenant,
  products,
  productCosts,
  sales,
  orders,
  expenses,
  movements,
  isOwner,
  saleFinancials = [],
  pharmacyPermissions,
}: PharmacyReportsViewProps) {
  const canSeeProfit = Boolean(
    isOwner || pharmacyPermissions?.viewProfit || pharmacyPermissions?.viewProfitReports
  );
  const canSeeCosts = Boolean(
    isOwner ||
      pharmacyPermissions?.viewPurchaseCosts ||
      pharmacyPermissions?.viewFinancialPurchaseCosts ||
      canSeeProfit
  );

  const [activeReport, setActiveReport] = useState<ReportKey>('sales');
  const [preset, setPreset] = useState<PeriodPreset>('month');
  const [customStart, setCustomStart] = useState(`${todayIsoDate().slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(todayIsoDate());
  const [selectedYear, setSelectedYear] = useState(Number(todayIsoDate().slice(0, 4)));

  const { start, end } = useMemo(
    () => getDateRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const inRange = (iso: string) => Boolean(iso && iso >= start && iso <= end);

  // STRICT CONFIRMATION GATE: exclude pending_approval, rejected, and cancelled Pharmacy sales
  const activeSales = useMemo(
    () => sales.filter((s) => isConfirmedPharmacySale(s)),
    [sales]
  );

  const periodSales = useMemo(
    () => activeSales.filter((s) => inRange(toIsoDateStr(s.saleDate || s.createdAt))),
    [activeSales, start, end]
  );

  const authoritativeProfitReport = useMemo(
    () =>
      computePharmacyProfitReport({
        sales,
        saleFinancials,
        expenses,
        products,
        productCosts,
        movements,
        fromDate: start,
        toDate: end,
      }),
    [sales, saleFinancials, expenses, products, productCosts, movements, start, end]
  );

  const periodOnlineSales = useMemo(
    () => periodSales.filter((s) => Boolean(s.orderId)),
    [periodSales]
  );

  const periodOnlineOrders = useMemo(
    () => orders.filter((o) => o.status !== 'cancelled' && inRange(toIsoDateStr(o.createdAt))),
    [orders, start, end]
  );

  const periodExpenses = useMemo(
    () =>
      expenses.filter(
        (e) => e.status !== 'voided' && inRange(toIsoDateStr(e.expenseDate || e.createdAt))
      ),
    [expenses, start, end]
  );

  // Compute item cost helper (Owner-only cost display)
  const getItemCost = (productId: string, explicitCost?: number): number => {
    if (typeof explicitCost === 'number' && explicitCost > 0) return explicitCost;
    return productCosts[productId]?.buyingPrice ?? 0;
  };

  // Product performance map
  const productPerf = useMemo(() => {
    const map = new Map<
      string,
      { productId: string; name: string; qty: number; revenue: number; cost: number; transactions: number }
    >();
    for (const s of periodSales) {
      for (const item of s.items || []) {
        const key = item.productId || item.name;
        const cur = map.get(key) || {
          productId: item.productId,
          name: item.name,
          qty: 0,
          revenue: 0,
          cost: 0,
          transactions: 0,
        };
        cur.qty += item.qty;
        cur.revenue += item.total;
        cur.cost += getItemCost(item.productId, item.costPrice) * item.qty;
        cur.transactions += 1;
        map.set(key, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [periodSales, productCosts]);

  const dormantProducts = useMemo(() => {
    const soldIds = new Set(productPerf.map((p) => p.productId));
    return products
      .filter((p) => p.stockQuantity > 0 && !soldIds.has(p.id))
      .sort((a, b) => b.stockQuantity * b.sellingPrice - a.stockQuantity * a.sellingPrice);
  }, [products, productPerf]);

  // Period P&L (sourced directly from authoritative deduplicated Pharmacy Profit Engine)
  const pnl = useMemo(() => {
    const s = authoritativeProfitReport.summary;
    return {
      revenue: s.confirmedSalesRevenue,
      cogs: s.totalCogs,
      grossProfit: s.grossProfit,
      operatingExpenses: s.totalExpenses,
      netProfit: s.netProfit,
      profitMarginPct: s.profitMarginPct,
      expenseBreakdown: authoritativeProfitReport.expenseByCategory.map(
        (e) => [e.category, e.amount] as [string, number]
      ),
    };
  }, [authoritativeProfitReport]);

  // Annual P&L (12 months for selectedYear)
  const annualRows = useMemo(() => {
    const yr = String(selectedYear);
    return MONTHS.map((monthLabel, idx) => {
      const prefix = `${yr}-${String(idx + 1).padStart(2, '0')}`;
      const mSales = activeSales.filter((s) => toIsoDateStr(s.saleDate || s.createdAt).startsWith(prefix));
      const mExp = expenses.filter(
        (e) => e.status !== 'voided' && toIsoDateStr(e.expenseDate || e.createdAt).startsWith(prefix)
      );
      const revenue = mSales.reduce((sum, s) => sum + (s.totalAmount || 0), 0);
      let cogs = 0;
      for (const s of mSales) {
        for (const it of s.items || []) {
          cogs += getItemCost(it.productId, it.costPrice) * it.qty;
        }
      }
      const grossProfit = revenue - cogs;
      const opEx = mExp.reduce((sum, e) => sum + (e.amount || 0), 0);
      return {
        month: monthLabel,
        salesCount: mSales.length,
        revenue,
        cogs,
        grossProfit,
        opEx,
        netProfit: grossProfit - opEx,
      };
    });
  }, [selectedYear, activeSales, expenses, productCosts]);

  // Stock Balance movement summary
  const stockBalanceRows = useMemo(() => {
    const inMap = new Map<string, number>();
    const outMap = new Map<string, number>();
    for (const m of movements) {
      if (!inRange(toIsoDateStr(m.createdAt))) continue;
      if (m.quantityChange >= 0) {
        inMap.set(m.productId, (inMap.get(m.productId) || 0) + m.quantityChange);
      } else {
        outMap.set(m.productId, (outMap.get(m.productId) || 0) + Math.abs(m.quantityChange));
      }
    }
    return products.map((p) => {
      const unitCost = productCosts[p.id]?.buyingPrice ?? 0;
      return {
        product: p,
        qtyIn: inMap.get(p.id) || 0,
        qtyOut: outMap.get(p.id) || 0,
        costValue: p.stockQuantity * unitCost,
        retailValue: p.stockQuantity * p.sellingPrice,
      };
    });
  }, [products, movements, productCosts, start, end]);

  // Build tabular export data for active report
  const buildExportTable = (): { title: string; headers: string[]; rows: Array<Array<string | number>> } => {
    switch (activeReport) {
      case 'online_sales':
        return {
          title: 'Online_Sales_Report',
          headers: ['Order/Receipt #', 'Date', 'Customer', 'Phone', 'Status', 'Total', 'Paid'],
          rows:
            periodOnlineOrders.length > 0
              ? periodOnlineOrders.map((o) => [
                  o.orderNumber,
                  toIsoDateStr(o.createdAt),
                  o.customerName,
                  o.customerPhone,
                  o.status,
                  o.totalAmount,
                  o.amountPaid,
                ])
              : periodOnlineSales.map((s) => [
                  s.receiptNumber,
                  toIsoDateStr(s.saleDate || s.createdAt),
                  s.customerName || 'Walk-in Customer',
                  s.customerPhone || '',
                  s.status,
                  s.totalAmount,
                  s.amountPaid,
                ]),
        };
      case 'sales':
        return {
          title: 'Sales_Report',
          headers: ['Date', 'Receipt #', 'Customer', 'Channel', 'Payment', 'Subtotal', 'Discount', 'Total', 'Paid', 'Balance'],
          rows: periodSales.map((s) => [
            toIsoDateStr(s.saleDate || s.createdAt),
            s.receiptNumber,
            s.customerName || 'Walk-in Customer',
            s.orderId ? 'Online' : 'Walk-in',
            s.paymentMethod,
            s.subtotal,
            s.discount,
            s.totalAmount,
            s.amountPaid,
            s.balanceDue,
          ]),
        };
      case 'tracked_sales':
        return {
          title: 'Tracked_Sales_Report',
          headers: ['Date', 'Receipt #', 'Cashier', 'Customer', 'Channel', 'Medicine', 'Qty', 'Unit Price', 'Line Total', 'Payment'],
          rows: periodSales.flatMap((s) =>
            (s.items || []).map((it) => [
              toIsoDateStr(s.saleDate || s.createdAt),
              s.receiptNumber,
              s.soldByName,
              s.customerName || 'Walk-in Customer',
              s.orderId ? 'Online' : 'Walk-in',
              it.name,
              it.qty,
              it.unitPrice,
              it.total,
              s.paymentMethod,
            ])
          ),
        };
      case 'product_performance':
      case 'top_selling':
        return {
          title: activeReport === 'top_selling' ? 'Top_Selling_Report' : 'Product_Performance_Report',
          headers: isOwner
            ? ['Rank', 'Medicine', 'Units Sold', 'Transactions', 'Revenue', 'COGS', 'Gross Profit']
            : ['Rank', 'Medicine', 'Units Sold', 'Transactions', 'Revenue'],
          rows: productPerf.map((p, idx) =>
            isOwner
              ? [idx + 1, p.name, p.qty, p.transactions, p.revenue, p.cost, p.revenue - p.cost]
              : [idx + 1, p.name, p.qty, p.transactions, p.revenue]
          ),
        };
      case 'dormant_stock':
        return {
          title: 'Dormant_Stock_Report',
          headers: ['Medicine', 'SKU', 'Category', 'Batch', 'Expiry', 'Stock Qty', 'Selling Price', 'Retail Value'],
          rows: dormantProducts.map((p) => [
            p.name,
            p.sku,
            p.category,
            p.batchNumber || '',
            p.expiryDate || '',
            p.stockQuantity,
            p.sellingPrice,
            p.stockQuantity * p.sellingPrice,
          ]),
        };
      case 'profit_loss':
        return {
          title: 'Profit_and_Loss_Report',
          headers: ['Line Item', 'Amount'],
          rows: [
            ['Total Sales Revenue', pnl.revenue],
            ...(isOwner ? [['Cost of Goods Sold (COGS)', pnl.cogs], ['Gross Profit', pnl.grossProfit]] : []),
            ['Operating Expenses', pnl.operatingExpenses],
            ...(isOwner ? [['Net Profit', pnl.netProfit]] : []),
            ...pnl.expenseBreakdown.map(([cat, amt]) => [`Expense: ${cat}`, amt]),
          ],
        };
      case 'annual_profit_loss':
        return {
          title: `Annual_Profit_and_Loss_${selectedYear}`,
          headers: isOwner
            ? ['Month', 'Sales Count', 'Revenue', 'COGS', 'Gross Profit', 'Expenses', 'Net Profit']
            : ['Month', 'Sales Count', 'Revenue', 'Expenses'],
          rows: annualRows.map((r) =>
            isOwner
              ? [r.month, r.salesCount, r.revenue, r.cogs, r.grossProfit, r.opEx, r.netProfit]
              : [r.month, r.salesCount, r.revenue, r.opEx]
          ),
        };
      case 'stock_balance':
        return {
          title: 'Stock_Balance_Report',
          headers: canSeeCosts
            ? ['Medicine', 'SKU', 'Stock In', 'Stock Out', 'Current Qty', 'Buying Value', 'Retail Value']
            : ['Medicine', 'SKU', 'Stock In', 'Stock Out', 'Current Qty', 'Retail Value'],
          rows: stockBalanceRows.map((r) =>
            canSeeCosts
              ? [r.product.name, r.product.sku, r.qtyIn, r.qtyOut, r.product.stockQuantity, r.costValue, r.retailValue]
              : [r.product.name, r.product.sku, r.qtyIn, r.qtyOut, r.product.stockQuantity, r.retailValue]
          ),
        };
      case 'employee_performance':
        return {
          title: 'Employee_Performance_Report',
          headers: canSeeProfit
            ? ['Employee', 'Confirmed Sales', 'Pending', 'Rejected', 'Confirmed Revenue', 'Confirmed Profit', 'Avg Sale']
            : ['Employee', 'Confirmed Sales', 'Pending', 'Rejected', 'Confirmed Revenue', 'Avg Sale'],
          rows: authoritativeProfitReport.employeePerformance.map((e) =>
            canSeeProfit
              ? [e.employeeName, e.confirmedCount, e.pendingCount, e.rejectedCount, e.confirmedRevenue, e.confirmedProfit, e.averageSaleValue]
              : [e.employeeName, e.confirmedCount, e.pendingCount, e.rejectedCount, e.confirmedRevenue, e.averageSaleValue]
          ),
        };
    }
  };

  const handleExportCsv = () => {
    const t = buildExportTable();
    downloadCsv(`${t.title}_${start}_to_${end}.csv`, t.headers, t.rows);
  };

  const handleExportExcel = () => {
    const t = buildExportTable();
    const ws = XLSX.utils.aoa_to_sheet([t.headers, ...t.rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, `${t.title}_${start}_to_${end}.xlsx`);
  };

  const activeReportMeta = REPORT_LIST.find((r) => r.id === activeReport)!;

  return (
    <div className="space-y-5 animate-erp-in">
      <ErpPageHero
        eyebrow="PHARMACY ANALYTICS & REPORTING"
        title="Pharmacy Reports"
        subtitle="Real-time sales, product performance, dormant stock, profit & loss, and stock balance reports with CSV, Excel, and print export."
        icon={<BarChart3 className="w-4 h-4 text-white" />}
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button type="button" onClick={handleExportCsv} className="erp-btn-hero-secondary">
              <Download className="w-4 h-4" />
              CSV
            </button>
            <button type="button" onClick={handleExportExcel} className="erp-btn-hero-secondary">
              <FileSpreadsheet className="w-4 h-4" />
              Excel
            </button>
            <button type="button" onClick={() => window.print()} className="erp-btn-hero-primary">
              <Printer className="w-4 h-4" />
              Print
            </button>
          </div>
        }
      />

      {/* Period & Year Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3 no-print">
        {activeReport === 'annual_profit_loss' ? (
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-slate-400" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Report Year:</span>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-bold font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              {[0, 1, 2, 3].map((offset) => {
                const yr = Number(todayIsoDate().slice(0, 4)) - offset;
                return (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                );
              })}
            </select>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'This Week' },
                { id: 'month', label: 'This Month' },
                { id: 'year', label: 'This Year' },
                { id: 'custom', label: 'Custom Range' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  preset === p.id
                    ? 'bg-[#132B67] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
            {preset === 'custom' && (
              <div className="flex items-center gap-2 ml-1">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}
          </div>
        )}
        <div className="text-xs font-mono-num text-slate-500">
          {activeReport === 'annual_profit_loss' ? `Jan–Dec ${selectedYear}` : `${start} → ${end}`}
        </div>
      </div>

      {/* Report Selector (Profit reports strictly restricted to authorized roles) */}
      <div className="flex flex-wrap gap-2 no-print">
        {REPORT_LIST.filter(
          (r) => canSeeProfit || (r.id !== 'profit_loss' && r.id !== 'annual_profit_loss')
        ).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => setActiveReport(r.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeReport === r.id
                ? 'bg-[#132B67] text-white shadow-xs'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {/* Report Content Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">{activeReportMeta.label}</h3>
            <p className="text-xs text-slate-500">{activeReportMeta.description}</p>
          </div>
          <span className="text-xs font-mono-num text-slate-500">{tenant.name}</span>
        </div>

        {/* 1. ONLINE SALES REPORT */}
        {activeReport === 'online_sales' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <ErpStatCard
                featured
                label="ONLINE ORDERS"
                value={periodOnlineOrders.length.toLocaleString()}
                sub="Customer portal orders"
                icon={<TrendingUp className="w-5 h-5" />}
              />
              <ErpStatCard
                label="ONLINE ORDER VALUE"
                value={formatMoney(
                  periodOnlineOrders.reduce((s, o) => s + (o.totalAmount || 0), 0),
                  tenant.currency
                )}
                sub="Gross online order total"
                icon={<BarChart3 className="w-5 h-5" />}
                tone="emerald"
              />
              <ErpStatCard
                label="COMPLETED ONLINE SALES"
                value={formatMoney(
                  periodOnlineSales.reduce((s, x) => s + (x.totalAmount || 0), 0),
                  tenant.currency
                )}
                sub={`${periodOnlineSales.length} receipted online sale(s)`}
                icon={<BarChart3 className="w-5 h-5" />}
                tone="sky"
              />
            </div>

            {periodOnlineOrders.length === 0 && periodOnlineSales.length === 0 ? (
              <ErpEmptyState
                icon={<BarChart3 className="w-6 h-6" />}
                title="No online sales in this period"
                description="Online orders placed via the customer portal will appear here automatically."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Order #</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                      <th className="py-2.5 px-3 text-right">Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {periodOnlineOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-3 font-mono-num">{formatDate(o.createdAt)}</td>
                        <td className="py-2.5 px-3 font-mono-num font-bold">{o.orderNumber}</td>
                        <td className="py-2.5 px-3">{o.customerName}</td>
                        <td className="py-2.5 px-3 capitalize">{o.status}</td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                          {formatMoney(o.totalAmount, tenant.currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num">
                          {formatMoney(o.amountPaid, tenant.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 2. SALES REPORT */}
        {activeReport === 'sales' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <ErpStatCard
                featured
                label="TOTAL SALES REVENUE"
                value={formatMoney(
                  periodSales.reduce((s, x) => s + (x.totalAmount || 0), 0),
                  tenant.currency
                )}
                sub={`${periodSales.length} transaction(s)`}
                icon={<TrendingUp className="w-5 h-5" />}
              />
              <ErpStatCard
                label="WALK-IN SALES"
                value={formatMoney(
                  periodSales.filter((x) => !x.orderId).reduce((s, x) => s + (x.totalAmount || 0), 0),
                  tenant.currency
                )}
                sub={`${periodSales.filter((x) => !x.orderId).length} counter walk-in sale(s)`}
                icon={<BarChart3 className="w-5 h-5" />}
                tone="sky"
              />
              <ErpStatCard
                label="COLLECTED"
                value={formatMoney(
                  periodSales.reduce((s, x) => s + (x.amountPaid || 0), 0),
                  tenant.currency
                )}
                sub="Cash, Mobile Money, Bank, Card"
                icon={<BarChart3 className="w-5 h-5" />}
                tone="emerald"
              />
              <ErpStatCard
                label="CREDIT / OUTSTANDING"
                value={formatMoney(
                  periodSales.reduce((s, x) => s + (x.balanceDue || 0), 0),
                  tenant.currency
                )}
                sub="Unpaid balance in period"
                icon={<BarChart3 className="w-5 h-5" />}
                tone="amber"
              />
            </div>

            {periodSales.length === 0 ? (
              <ErpEmptyState
                icon={<BarChart3 className="w-6 h-6" />}
                title="No sales in this period"
                description="Complete sales via Pharmacy POS to view sales reports."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Receipt #</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Channel</th>
                      <th className="py-2.5 px-3">Payment</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                      <th className="py-2.5 px-3 text-right">Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {periodSales.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-3 font-mono-num">{formatDate(s.saleDate || s.createdAt)}</td>
                        <td className="py-2.5 px-3 font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                          {s.receiptNumber}
                        </td>
                        <td className="py-2.5 px-3">{s.customerName || 'Walk-in Customer'}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              s.orderId
                                ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                                : 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300'
                            }`}
                          >
                            {s.orderId ? 'Online' : 'Walk-in'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 capitalize">{(s.paymentMethod || 'cash').replace('_', ' ')}</td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                          {formatMoney(s.totalAmount, tenant.currency)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num">
                          {formatMoney(s.amountPaid, tenant.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 3. TRACKED SALES REPORT */}
        {activeReport === 'tracked_sales' && (
          <div className="overflow-x-auto">
            {periodSales.length === 0 ? (
              <ErpEmptyState
                icon={<BarChart3 className="w-6 h-6" />}
                title="No tracked sales lines"
                description="Itemized POS sales with cashier & payment tracking appear here."
              />
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Receipt #</th>
                    <th className="py-2.5 px-3">Cashier</th>
                    <th className="py-2.5 px-3">Medicine</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Unit Price</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {periodSales.flatMap((s) =>
                    (s.items || []).map((it, idx) => (
                      <tr key={`${s.id}-${idx}`}>
                        <td className="py-2 px-3 font-mono-num">{formatDate(s.saleDate || s.createdAt)}</td>
                        <td className="py-2 px-3 font-mono-num font-bold">{s.receiptNumber}</td>
                        <td className="py-2 px-3">{s.soldByName}</td>
                        <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{it.name}</td>
                        <td className="py-2 px-3 text-right font-mono-num">{it.qty}</td>
                        <td className="py-2 px-3 text-right font-mono-num">
                          {formatMoney(it.unitPrice, tenant.currency)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-num font-bold">
                          {formatMoney(it.total, tenant.currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* 4 & 6. PRODUCT PERFORMANCE & TOP SELLING */}
        {(activeReport === 'product_performance' || activeReport === 'top_selling') && (
          <div className="overflow-x-auto">
            {productPerf.length === 0 ? (
              <ErpEmptyState
                icon={<BarChart3 className="w-6 h-6" />}
                title="No medicine sales in this period"
                description="Once medicines are sold, rankings by revenue, volume, and margin appear here."
              />
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Medicine</th>
                    <th className="py-2.5 px-3 text-right">Units Sold</th>
                    <th className="py-2.5 px-3 text-right">Sales Count</th>
                    <th className="py-2.5 px-3 text-right">Revenue</th>
                    {isOwner && <th className="py-2.5 px-3 text-right">COGS</th>}
                    {isOwner && <th className="py-2.5 px-3 text-right">Gross Profit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(activeReport === 'top_selling' ? productPerf.slice(0, 25) : productPerf).map((row, idx) => (
                    <tr key={row.productId || row.name}>
                      <td className="py-2.5 px-3 font-mono-num text-slate-400">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{row.name}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold">{row.qty}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num">{row.transactions}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                        {formatMoney(row.revenue, tenant.currency)}
                      </td>
                      {isOwner && (
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-500">
                          {formatMoney(row.cost, tenant.currency)}
                        </td>
                      )}
                      {isOwner && (
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(row.revenue - row.cost, tenant.currency)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* 5. DORMANT STOCK REPORT */}
        {activeReport === 'dormant_stock' && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
              <strong>{dormantProducts.length}</strong> in-stock medicine(s) recorded zero sales between{' '}
              <span className="font-mono-num">{start}</span> and <span className="font-mono-num">{end}</span>, representing{' '}
              <strong className="font-mono-num">
                {formatMoney(
                  dormantProducts.reduce((s, p) => s + p.stockQuantity * p.sellingPrice, 0),
                  tenant.currency
                )}
              </strong>{' '}
              in retail stock value.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Medicine</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Expiry</th>
                    <th className="py-2.5 px-3 text-right">Stock Qty</th>
                    <th className="py-2.5 px-3 text-right">Retail Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dormantProducts.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{p.name}</td>
                      <td className="py-2.5 px-3">{p.category}</td>
                      <td className="py-2.5 px-3 font-mono-num">{p.expiryDate || '—'}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num">
                        {p.stockQuantity} {p.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                        {formatMoney(p.stockQuantity * p.sellingPrice, tenant.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 7. PROFIT & LOSS REPORT */}
        {activeReport === 'profit_loss' && (
          <div className="space-y-5">
            {!isOwner && (
              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
                Buying costs (COGS) and net profit margins are visible exclusively to the Pharmacy Owner.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <ErpStatCard
                featured
                label="SALES REVENUE"
                value={formatMoney(pnl.revenue, tenant.currency)}
                sub={`${periodSales.length} sale(s)`}
                icon={<TrendingUp className="w-5 h-5" />}
              />
              {isOwner && (
                <ErpStatCard
                  label="COST OF GOODS SOLD"
                  value={formatMoney(pnl.cogs, tenant.currency)}
                  sub="Direct medicine cost"
                  icon={<BarChart3 className="w-5 h-5" />}
                  tone="sky"
                />
              )}
              <ErpStatCard
                label="OPERATING EXPENSES"
                value={formatMoney(pnl.operatingExpenses, tenant.currency)}
                sub={`${periodExpenses.length} expense(s)`}
                icon={<BarChart3 className="w-5 h-5" />}
                tone="amber"
              />
              {isOwner && (
                <ErpStatCard
                  label="NET PROFIT"
                  value={formatMoney(pnl.netProfit, tenant.currency)}
                  sub={`Gross Profit: ${formatMoney(pnl.grossProfit, tenant.currency)}`}
                  icon={<TrendingUp className="w-5 h-5" />}
                  tone={pnl.netProfit >= 0 ? 'emerald' : 'rose'}
                />
              )}
            </div>

            {pnl.expenseBreakdown.length > 0 && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Operating Expense Breakdown
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {pnl.expenseBreakdown.map(([cat, amt]) => (
                    <div
                      key={cat}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60"
                    >
                      <span className="font-medium text-slate-700 dark:text-slate-300">{cat}</span>
                      <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(amt, tenant.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 8. ANNUAL PROFIT & LOSS REPORT */}
        {activeReport === 'annual_profit_loss' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                  <th className="py-2.5 px-3">Month ({selectedYear})</th>
                  <th className="py-2.5 px-3 text-right">Sales</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  {isOwner && <th className="py-2.5 px-3 text-right">COGS</th>}
                  {isOwner && <th className="py-2.5 px-3 text-right">Gross Profit</th>}
                  <th className="py-2.5 px-3 text-right">Expenses</th>
                  {isOwner && <th className="py-2.5 px-3 text-right">Net Profit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {annualRows.map((r) => (
                  <tr key={r.month}>
                    <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">{r.month}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{r.salesCount}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatMoney(r.revenue, tenant.currency)}</td>
                    {isOwner && (
                      <td className="py-2 px-3 text-right font-mono-num text-slate-500">
                        {formatMoney(r.cogs, tenant.currency)}
                      </td>
                    )}
                    {isOwner && (
                      <td className="py-2 px-3 text-right font-mono-num">
                        {formatMoney(r.grossProfit, tenant.currency)}
                      </td>
                    )}
                    <td className="py-2 px-3 text-right font-mono-num text-amber-700 dark:text-amber-300">
                      {formatMoney(r.opEx, tenant.currency)}
                    </td>
                    {isOwner && (
                      <td
                        className={`py-2 px-3 text-right font-mono-num font-bold ${
                          r.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                        }`}
                      >
                        {formatMoney(r.netProfit, tenant.currency)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-700 font-bold bg-slate-50 dark:bg-slate-800/60">
                  <td className="py-2.5 px-3">ANNUAL TOTAL</td>
                  <td className="py-2.5 px-3 text-right font-mono-num">
                    {annualRows.reduce((s, r) => s + r.salesCount, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-num">
                    {formatMoney(
                      annualRows.reduce((s, r) => s + r.revenue, 0),
                      tenant.currency
                    )}
                  </td>
                  {isOwner && (
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatMoney(
                        annualRows.reduce((s, r) => s + r.cogs, 0),
                        tenant.currency
                      )}
                    </td>
                  )}
                  {isOwner && (
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatMoney(
                        annualRows.reduce((s, r) => s + r.grossProfit, 0),
                        tenant.currency
                      )}
                    </td>
                  )}
                  <td className="py-2.5 px-3 text-right font-mono-num">
                    {formatMoney(
                      annualRows.reduce((s, r) => s + r.opEx, 0),
                      tenant.currency
                    )}
                  </td>
                  {isOwner && (
                    <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatMoney(
                        annualRows.reduce((s, r) => s + r.netProfit, 0),
                        tenant.currency
                      )}
                    </td>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* 9. STOCK BALANCE REPORT */}
        {activeReport === 'stock_balance' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <ErpStatCard
                featured
                label="TOTAL PRODUCTS"
                value={stockBalanceRows.length.toLocaleString()}
                sub={`${stockBalanceRows.reduce((s, r) => s + r.product.stockQuantity, 0).toLocaleString()} total units`}
                icon={<BarChart3 className="w-5 h-5" />}
              />
              {isOwner && (
                <ErpStatCard
                  label="TOTAL BUYING VALUATION"
                  value={formatMoney(
                    stockBalanceRows.reduce((s, r) => s + r.costValue, 0),
                    tenant.currency
                  )}
                  sub="Cost valuation of stock on hand"
                  icon={<BarChart3 className="w-5 h-5" />}
                  tone="sky"
                />
              )}
              <ErpStatCard
                label="TOTAL RETAIL VALUATION"
                value={formatMoney(
                  stockBalanceRows.reduce((s, r) => s + r.retailValue, 0),
                  tenant.currency
                )}
                sub="Potential sales value on hand"
                icon={<TrendingUp className="w-5 h-5" />}
                tone="emerald"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Medicine</th>
                    <th className="py-2.5 px-3 text-right">Stock In</th>
                    <th className="py-2.5 px-3 text-right">Stock Out</th>
                    <th className="py-2.5 px-3 text-right">Current Balance</th>
                    {isOwner && <th className="py-2.5 px-3 text-right">Cost Value</th>}
                    <th className="py-2.5 px-3 text-right">Retail Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {stockBalanceRows.map((r) => (
                    <tr key={r.product.id}>
                      <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">
                        {r.product.name} <span className="text-slate-400 font-mono-num">({r.product.sku})</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num text-emerald-600">+{r.qtyIn}</td>
                      <td className="py-2 px-3 text-right font-mono-num text-rose-600">-{r.qtyOut}</td>
                      <td className="py-2 px-3 text-right font-mono-num font-bold">
                        {r.product.stockQuantity} {r.product.unit}
                      </td>
                      {isOwner && (
                        <td className="py-2 px-3 text-right font-mono-num">
                          {formatMoney(r.costValue, tenant.currency)}
                        </td>
                      )}
                      <td className="py-2 px-3 text-right font-mono-num font-bold">
                        {formatMoney(r.retailValue, tenant.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {/* 10. EMPLOYEE PERFORMANCE REPORT */}
        {activeReport === 'employee_performance' && (
          <div className="overflow-x-auto">
            {authoritativeProfitReport.employeePerformance.length === 0 ? (
              <ErpEmptyState
                icon={<BarChart3 className="w-6 h-6" />}
                title="No employee sales data in this period"
                description="Confirmed, pending, and rejected Pharmacy employee sales will appear here."
              />
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3 text-right">Confirmed</th>
                    <th className="py-2.5 px-3 text-right">Pending</th>
                    <th className="py-2.5 px-3 text-right">Rejected</th>
                    <th className="py-2.5 px-3 text-right">Confirmed Revenue</th>
                    {canSeeProfit && <th className="py-2.5 px-3 text-right">Confirmed Profit</th>}
                    <th className="py-2.5 px-3 text-right">Average Sale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {authoritativeProfitReport.employeePerformance.map((emp) => (
                    <tr key={emp.employeeUid}>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{emp.employeeName}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700 font-bold">{emp.confirmedCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-amber-600">{emp.pendingCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-rose-600">{emp.rejectedCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                        {formatMoney(emp.confirmedRevenue, tenant.currency)}
                      </td>
                      {canSeeProfit && (
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(emp.confirmedProfit, tenant.currency)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right font-mono-num text-slate-500">
                        {formatMoney(emp.averageSaleValue, tenant.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
