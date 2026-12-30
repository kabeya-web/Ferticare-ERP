import type {
  Expense,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  StockMovement,
} from '../types/erp';

export type PharmacyProfitPreset =
  | 'today'
  | 'week'
  | 'month'
  | 'quarter'
  | 'year'
  | 'all'
  | 'custom';

export interface PharmacyProfitSummary {
  confirmedSalesCount: number;
  pendingSalesCount: number;
  rejectedSalesCount: number;
  cancelledSalesCount: number;
  grossSalesRevenue: number;
  totalDiscounts: number;
  totalRefunds: number;
  confirmedSalesRevenue: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  grossMarginPct: number;
  pendingSalesValue: number;
}

export interface PharmacyProductProfitRow {
  productId: string;
  productName: string;
  sku: string;
  category: string;
  unitsSold: number;
  grossRevenue: number;
  netRevenue: number;
  unitCostAvg: number;
  totalCogs: number;
  grossProfit: number;
  marginPct: number;
}

export interface PharmacyTransactionProfitRow {
  saleId: string;
  receiptNumber: string;
  saleDate: string;
  customerName: string;
  soldByName: string;
  approvedByName: string;
  paymentMethod: string;
  grossTotal: number;
  discount: number;
  refundAmount: number;
  netRevenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
}

export interface PharmacyPeriodProfitPoint {
  key: string;
  label: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  marginPct: number;
  salesCount: number;
}

export interface PharmacyEmployeePerformanceRow {
  employeeUid: string;
  employeeName: string;
  confirmedCount: number;
  confirmedRevenue: number;
  confirmedProfit: number;
  pendingCount: number;
  pendingValue: number;
  rejectedCount: number;
  cancelledCount: number;
  averageSaleValue: number;
}

/**
 * STRICT CONFIRMATION GATE:
 * Pending, rejected, and cancelled sales MUST NEVER be included in confirmed revenue or profit.
 * Legacy sales created prior to the approval workflow have no `approvalStatus` field and are treated
 * as confirmed as long as `status !== 'cancelled'`.
 */
export function isConfirmedPharmacySale(sale: Sale): boolean {
  if (!sale) return false;
  if (sale.status === 'cancelled') return false;
  if (
    sale.approvalStatus === 'pending_approval' ||
    sale.approvalStatus === 'rejected' ||
    sale.approvalStatus === 'cancelled'
  ) {
    return false;
  }
  return true;
}

export function isPendingPharmacySale(sale: Sale): boolean {
  return Boolean(sale && sale.status !== 'cancelled' && sale.approvalStatus === 'pending_approval');
}

export function isRejectedPharmacySale(sale: Sale): boolean {
  return Boolean(sale && sale.approvalStatus === 'rejected');
}

export function isActivePharmacyExpense(exp: Expense): boolean {
  return Boolean(exp && exp.status !== 'voided');
}

/**
 * Weighted Average Cost (WAC) inventory costing per product.
 * Uses purchase/stock-in `stockMovements` with recorded `unitCost > 0` combined with
 * authoritative `/productCosts` buyingPrice so costing remains accurate and consistent.
 */
export function computeWeightedAverageUnitCosts(
  products: Product[],
  productCosts: Record<string, ProductCost> | ProductCost[],
  movements: StockMovement[] = []
): Record<string, number> {
  const costMap: Record<string, number> = {};

  if (Array.isArray(productCosts)) {
    for (const c of productCosts) {
      if (c && c.productId && Number.isFinite(c.buyingPrice) && c.buyingPrice > 0) {
        costMap[c.productId] = c.buyingPrice;
      }
    }
  } else if (productCosts && typeof productCosts === 'object') {
    for (const [k, v] of Object.entries(productCosts)) {
      if (v && Number.isFinite(v.buyingPrice) && v.buyingPrice > 0) {
        costMap[v.productId || k] = v.buyingPrice;
      }
    }
  }

  for (const p of products) {
    if (!(p.id in costMap) && Number.isFinite(p.purchasePrice) && p.purchasePrice > 0) {
      costMap[p.id] = p.purchasePrice;
    }
  }

  // Accumulate weighted average from actual stock-in movements carrying unitCost
  const wacTotals: Record<string, { qty: number; value: number }> = {};
  for (const m of movements) {
    if (
      (m.type === 'in' || m.type === 'transfer_in') &&
      m.quantityChange > 0 &&
      typeof m.unitCost === 'number' &&
      Number.isFinite(m.unitCost) &&
      m.unitCost > 0
    ) {
      const bucket = wacTotals[m.productId] || { qty: 0, value: 0 };
      bucket.qty += m.quantityChange;
      bucket.value += m.quantityChange * m.unitCost;
      wacTotals[m.productId] = bucket;
    }
  }

  for (const [productId, bucket] of Object.entries(wacTotals)) {
    if (bucket.qty > 0) {
      costMap[productId] = Math.round((bucket.value / bucket.qty) * 100) / 100;
    }
  }

  return costMap;
}

/**
 * Compute Net Revenue and COGS for a single confirmed sale, accounting for:
 * - discounts (already deducted from `sale.totalAmount`)
 * - partial/full refunds & returns (`sale.refundAmount` proportionally adjusts both revenue and COGS)
 * - authoritative `/saleFinancials` snapshot (prevents drift when product costs change later)
 */
export function computeConfirmedSaleMetrics(
  sale: Sale,
  saleFinancialBySaleId: Record<string, SaleFinancial>,
  wacByProductId: Record<string, number>
): {
  grossTotal: number;
  discount: number;
  refundAmount: number;
  netRevenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  itemBreakdown: Array<{
    productId: string;
    name: string;
    sku: string;
    qty: number;
    netRevenue: number;
    unitCost: number;
    cogs: number;
  }>;
} {
  const grossTotal = Math.max(0, Number(sale.totalAmount) || 0);
  const discount = Math.max(0, Number(sale.discount) || 0);
  const refundAmount = Math.min(grossTotal, Math.max(0, Number(sale.refundAmount) || 0));
  const netRevenue = Math.max(0, grossTotal - refundAmount);
  const retainedRatio = grossTotal > 0 ? netRevenue / grossTotal : 0;

  const fin = saleFinancialBySaleId[sale.id];
  const finItemCostMap = new Map<string, number>();
  if (fin && Array.isArray(fin.itemCosts)) {
    for (const ic of fin.itemCosts) {
      if (ic && ic.productId && Number.isFinite(ic.unitCost) && ic.unitCost > 0) {
        finItemCostMap.set(ic.productId, ic.unitCost);
      }
    }
  }

  const rawItems = Array.isArray(sale.items) ? sale.items : [];
  const rawItemsTotal = rawItems.reduce((sum, it) => sum + Math.max(0, Number(it.total) || it.qty * it.unitPrice), 0);

  let calculatedCogs = 0;
  const itemBreakdown = rawItems.map((it) => {
    const lineGross = Math.max(0, Number(it.total) || it.qty * it.unitPrice);
    // Distribute sale-level discount & refund proportionally across line items
    const lineShare = rawItemsTotal > 0 ? lineGross / rawItemsTotal : rawItems.length > 0 ? 1 / rawItems.length : 0;
    const lineNetRevenue = netRevenue * lineShare;
    const unitCost =
      finItemCostMap.get(it.productId) ??
      (Number.isFinite(it.costPrice) && it.costPrice > 0 ? it.costPrice : undefined) ??
      wacByProductId[it.productId] ??
      0;
    const effectiveQty = it.qty * retainedRatio;
    const lineCogs = Math.max(0, effectiveQty * unitCost);
    calculatedCogs += lineCogs;
    return {
      productId: it.productId,
      name: it.name,
      sku: it.sku || '',
      qty: effectiveQty,
      netRevenue: lineNetRevenue,
      unitCost,
      cogs: lineCogs,
    };
  });

  // Prefer authoritative SaleFinancial totalCost if available and items did not have full snapshots
  let cogs = calculatedCogs;
  if (fin && Number.isFinite(fin.totalCost) && fin.totalCost > 0) {
    cogs = Math.max(0, fin.totalCost * retainedRatio);
  } else if (cogs === 0 && Number.isFinite(sale.costOfGoods) && sale.costOfGoods > 0) {
    cogs = Math.max(0, sale.costOfGoods * retainedRatio);
  }

  const grossProfit = netRevenue - cogs;
  const marginPct = netRevenue > 0 ? (grossProfit / netRevenue) * 100 : 0;

  return {
    grossTotal,
    discount,
    refundAmount,
    netRevenue,
    cogs,
    grossProfit,
    marginPct,
    itemBreakdown,
  };
}

export function resolvePharmacyDateRange(
  preset: PharmacyProfitPreset,
  customFrom: string,
  customTo: string,
  referenceDateIso?: string
): { from: string; to: string } {
  const ref = referenceDateIso ? new Date(`${referenceDateIso.slice(0, 10)}T12:00:00Z`) : new Date();
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const today = fmt(ref);

  if (preset === 'today') {
    return { from: today, to: today };
  }
  if (preset === 'week') {
    const start = new Date(ref);
    start.setUTCDate(start.getUTCDate() - 6);
    return { from: fmt(start), to: today };
  }
  if (preset === 'month') {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (preset === 'quarter') {
    const start = new Date(ref);
    start.setUTCDate(start.getUTCDate() - 89);
    return { from: fmt(start), to: today };
  }
  if (preset === 'year') {
    return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
  if (preset === 'custom') {
    return { from: customFrom || '2000-01-01', to: customTo || today };
  }
  return { from: '2000-01-01', to: '2099-12-31' };
}

export function isDateInRange(isoDate: string | undefined, from: string, to: string): boolean {
  const d = (isoDate || '').slice(0, 10);
  if (!d) return false;
  return d >= from && d <= to;
}

/**
 * Full Pharmacy Profit Management Engine.
 * Guarantees deduplication by sale.id & expense.id and enforces exact formulas:
 *   Gross Profit = Confirmed Sales Revenue - Cost of Goods Sold
 *   Net Profit = Gross Profit - Confirmed Business Expenses
 *   Profit Margin = (Net Profit / Confirmed Sales Revenue) * 100
 */
export function computePharmacyProfitReport(params: {
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  products: Product[];
  productCosts: Record<string, ProductCost> | ProductCost[];
  movements?: StockMovement[];
  fromDate: string;
  toDate: string;
}) {
  const { fromDate, toDate } = params;

  // Deduplicate by ID to prevent double financial calculations
  const uniqueSalesMap = new Map<string, Sale>();
  for (const s of params.sales) {
    if (s && s.id) uniqueSalesMap.set(s.id, s);
  }
  const uniqueSales = Array.from(uniqueSalesMap.values());

  const uniqueExpensesMap = new Map<string, Expense>();
  for (const e of params.expenses) {
    if (e && e.id) uniqueExpensesMap.set(e.id, e);
  }
  const uniqueExpenses = Array.from(uniqueExpensesMap.values());

  const saleFinBySaleId: Record<string, SaleFinancial> = {};
  for (const sf of params.saleFinancials) {
    if (sf && sf.saleId) {
      saleFinBySaleId[sf.saleId] = sf;
    }
  }

  const productById = new Map<string, Product>();
  for (const p of params.products) {
    productById.set(p.id, p);
  }

  const wacByProductId = computeWeightedAverageUnitCosts(
    params.products,
    params.productCosts,
    params.movements || []
  );

  const rangedSales = uniqueSales.filter((s) => isDateInRange(s.saleDate, fromDate, toDate));
  const rangedExpenses = uniqueExpenses.filter(
    (e) => isActivePharmacyExpense(e) && isDateInRange(e.expenseDate, fromDate, toDate)
  );

  let confirmedSalesCount = 0;
  let pendingSalesCount = 0;
  let rejectedSalesCount = 0;
  let cancelledSalesCount = 0;
  let pendingSalesValue = 0;

  let grossSalesRevenue = 0;
  let totalDiscounts = 0;
  let totalRefunds = 0;
  let confirmedSalesRevenue = 0;
  let totalCogs = 0;

  const productMap = new Map<string, PharmacyProductProfitRow>();
  const transactionRows: PharmacyTransactionProfitRow[] = [];
  const dailyBucket = new Map<string, PharmacyPeriodProfitPoint>();
  const monthlyBucket = new Map<string, PharmacyPeriodProfitPoint>();
  const empMap = new Map<string, PharmacyEmployeePerformanceRow>();

  const getEmpRow = (uid: string, name: string): PharmacyEmployeePerformanceRow => {
    const key = uid || name || 'unknown';
    let row = empMap.get(key);
    if (!row) {
      row = {
        employeeUid: uid || '',
        employeeName: name || 'Staff',
        confirmedCount: 0,
        confirmedRevenue: 0,
        confirmedProfit: 0,
        pendingCount: 0,
        pendingValue: 0,
        rejectedCount: 0,
        cancelledCount: 0,
        averageSaleValue: 0,
      };
      empMap.set(key, row);
    }
    return row;
  };

  for (const sale of rangedSales) {
    const actorUid = sale.posOperatorId || sale.soldByUid;
    const actorName = sale.posOperatorName || sale.soldByName || 'Staff';
    const empRow = getEmpRow(actorUid, actorName);

    if (isRejectedPharmacySale(sale)) {
      rejectedSalesCount += 1;
      empRow.rejectedCount += 1;
      continue;
    }
    if (sale.status === 'cancelled' || sale.approvalStatus === 'cancelled') {
      cancelledSalesCount += 1;
      empRow.cancelledCount += 1;
      continue;
    }
    if (isPendingPharmacySale(sale)) {
      pendingSalesCount += 1;
      pendingSalesValue += Math.max(0, Number(sale.totalAmount) || 0);
      empRow.pendingCount += 1;
      empRow.pendingValue += Math.max(0, Number(sale.totalAmount) || 0);
      continue;
    }

    // Confirmed Sale
    const m = computeConfirmedSaleMetrics(sale, saleFinBySaleId, wacByProductId);
    confirmedSalesCount += 1;
    grossSalesRevenue += m.grossTotal;
    totalDiscounts += m.discount;
    totalRefunds += m.refundAmount;
    confirmedSalesRevenue += m.netRevenue;
    totalCogs += m.cogs;

    empRow.confirmedCount += 1;
    empRow.confirmedRevenue += m.netRevenue;
    empRow.confirmedProfit += m.grossProfit;

    transactionRows.push({
      saleId: sale.id,
      receiptNumber: sale.receiptNumber,
      saleDate: sale.saleDate,
      customerName: sale.customerName || 'Walk-in Customer',
      soldByName: actorName,
      approvedByName: sale.approvedByName || (sale.approvalRequired ? 'Pending' : 'Auto / Owner'),
      paymentMethod: sale.paymentMethod,
      grossTotal: m.grossTotal,
      discount: m.discount,
      refundAmount: m.refundAmount,
      netRevenue: m.netRevenue,
      cogs: m.cogs,
      grossProfit: m.grossProfit,
      marginPct: m.marginPct,
    });

    for (const ib of m.itemBreakdown) {
      const prod = productById.get(ib.productId);
      const existing = productMap.get(ib.productId) || {
        productId: ib.productId,
        productName: prod?.name || ib.name,
        sku: prod?.sku || ib.sku,
        category: prod?.category || 'Uncategorized',
        unitsSold: 0,
        grossRevenue: 0,
        netRevenue: 0,
        unitCostAvg: ib.unitCost,
        totalCogs: 0,
        grossProfit: 0,
        marginPct: 0,
      };
      existing.unitsSold += ib.qty;
      existing.grossRevenue += ib.netRevenue;
      existing.netRevenue += ib.netRevenue;
      existing.totalCogs += ib.cogs;
      existing.grossProfit = existing.netRevenue - existing.totalCogs;
      existing.unitCostAvg = existing.unitsSold > 0 ? existing.totalCogs / existing.unitsSold : ib.unitCost;
      existing.marginPct = existing.netRevenue > 0 ? (existing.grossProfit / existing.netRevenue) * 100 : 0;
      productMap.set(ib.productId, existing);
    }

    const dayKey = (sale.saleDate || '').slice(0, 10);
    const monthKey = (sale.saleDate || '').slice(0, 7);

    if (dayKey) {
      const d = dailyBucket.get(dayKey) || {
        key: dayKey,
        label: dayKey.slice(5),
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
        marginPct: 0,
        salesCount: 0,
      };
      d.revenue += m.netRevenue;
      d.cogs += m.cogs;
      d.grossProfit = d.revenue - d.cogs;
      d.salesCount += 1;
      dailyBucket.set(dayKey, d);
    }

    if (monthKey) {
      const mo = monthlyBucket.get(monthKey) || {
        key: monthKey,
        label: monthKey,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
        marginPct: 0,
        salesCount: 0,
      };
      mo.revenue += m.netRevenue;
      mo.cogs += m.cogs;
      mo.grossProfit = mo.revenue - mo.cogs;
      mo.salesCount += 1;
      monthlyBucket.set(monthKey, mo);
    }
  }

  let totalExpenses = 0;
  const expenseByCategoryMap = new Map<string, number>();

  for (const exp of rangedExpenses) {
    const amt = Math.max(0, Number(exp.amount) || 0);
    totalExpenses += amt;
    const cat = exp.category || 'Other';
    expenseByCategoryMap.set(cat, (expenseByCategoryMap.get(cat) || 0) + amt);

    const dayKey = (exp.expenseDate || '').slice(0, 10);
    const monthKey = (exp.expenseDate || '').slice(0, 7);
    if (dayKey) {
      const d = dailyBucket.get(dayKey) || {
        key: dayKey,
        label: dayKey.slice(5),
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
        marginPct: 0,
        salesCount: 0,
      };
      d.expenses += amt;
      dailyBucket.set(dayKey, d);
    }
    if (monthKey) {
      const mo = monthlyBucket.get(monthKey) || {
        key: monthKey,
        label: monthKey,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        netProfit: 0,
        marginPct: 0,
        salesCount: 0,
      };
      mo.expenses += amt;
      monthlyBucket.set(monthKey, mo);
    }
  }

  const grossProfit = confirmedSalesRevenue - totalCogs;
  const netProfit = grossProfit - totalExpenses;
  const profitMarginPct = confirmedSalesRevenue > 0 ? (netProfit / confirmedSalesRevenue) * 100 : 0;
  const grossMarginPct = confirmedSalesRevenue > 0 ? (grossProfit / confirmedSalesRevenue) * 100 : 0;

  const finalizeSeries = (map: Map<string, PharmacyPeriodProfitPoint>) =>
    Array.from(map.values())
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((pt) => {
        const net = pt.grossProfit - pt.expenses;
        return {
          ...pt,
          netProfit: net,
          marginPct: pt.revenue > 0 ? (net / pt.revenue) * 100 : 0,
        };
      });

  const profitPerProduct = Array.from(productMap.values()).sort((a, b) => b.grossProfit - a.grossProfit);
  const topProfitableProducts = profitPerProduct.slice(0, 10);
  const profitPerTransaction = transactionRows.sort((a, b) => b.saleDate.localeCompare(a.saleDate));
  const employeePerformance = Array.from(empMap.values())
    .map((e) => ({
      ...e,
      averageSaleValue: e.confirmedCount > 0 ? e.confirmedRevenue / e.confirmedCount : 0,
    }))
    .sort((a, b) => b.confirmedRevenue - a.confirmedRevenue);
  const expenseByCategory = Array.from(expenseByCategoryMap.entries())
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  const summary: PharmacyProfitSummary = {
    confirmedSalesCount,
    pendingSalesCount,
    rejectedSalesCount,
    cancelledSalesCount,
    grossSalesRevenue,
    totalDiscounts,
    totalRefunds,
    confirmedSalesRevenue,
    totalCogs,
    grossProfit,
    totalExpenses,
    netProfit,
    profitMarginPct,
    grossMarginPct,
    pendingSalesValue,
  };

  return {
    summary,
    dailySeries: finalizeSeries(dailyBucket),
    monthlySeries: finalizeSeries(monthlyBucket),
    profitPerProduct,
    topProfitableProducts,
    profitPerTransaction,
    employeePerformance,
    expenseByCategory,
    wacByProductId,
  };
}

/**
 * Convenience helper for Pharmacy Admin Dashboard multi-horizon profit cards
 * (Daily, Weekly, Monthly, Annual Profit).
 */
export function computeMultiHorizonPharmacyProfit(params: {
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  products: Product[];
  productCosts: Record<string, ProductCost> | ProductCost[];
  movements?: StockMovement[];
  referenceDateIso?: string;
}) {
  const horizons: Array<{ id: 'today' | 'week' | 'month' | 'year'; label: string }> = [
    { id: 'today', label: 'Daily Profit (Today)' },
    { id: 'week', label: 'Weekly Profit (7 Days)' },
    { id: 'month', label: 'Monthly Profit (MTD)' },
    { id: 'year', label: 'Annual Profit (YTD)' },
  ];

  const results = {} as Record<'today' | 'week' | 'month' | 'year', PharmacyProfitSummary>;
  for (const h of horizons) {
    const { from, to } = resolvePharmacyDateRange(h.id, '', '', params.referenceDateIso);
    results[h.id] = computePharmacyProfitReport({
      ...params,
      fromDate: from,
      toDate: to,
    }).summary;
  }
  return results;
}
