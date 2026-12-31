import type {
  Expense,
  LineItem,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
} from '../types/erp';

export type CapitalPeriodPreset = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export type SaleCostStatus = 'complete' | 'partial' | 'missing';

export interface ResolvedSaleItemCost {
  productId: string;
  productName: string;
  sku: string;
  qty: number;
  sellingUnitPrice: number;
  lineRevenue: number;
  unitBuyingCost: number;
  totalBuyingCost: number;
  costSource: 'sale_financial' | 'product_cost' | 'product_purchase_price' | 'sale_cog_fallback' | 'missing';
  costMissing: boolean;
}

export interface ResolvedSaleCostSummary {
  saleId: string;
  receiptNumber: string;
  saleDate: string;
  customerName: string;
  status: Sale['status'];
  isCancelled: boolean;
  isHistoricalAggregate: boolean;
  grossSaleAmount: number;
  discountAmount: number;
  refundAmount: number;
  effectiveRevenue: number;
  totalBuyingCost: number;
  directCost: number;
  grossProfit: number;
  grossMarginPct: number;
  costStatus: SaleCostStatus;
  missingItemCount: number;
  itemBreakdown: ResolvedSaleItemCost[];
  lastCostEditedBy?: string;
  lastCostEditedAtIso?: string;
  lastCostEditReason?: string;
}

export interface SupplementCapitalSummary {
  periodFrom: string;
  periodTo: string;
  activeSalesCount: number;
  cancelledSalesCount: number;
  totalSalesRevenue: number;
  totalBuyingCostsCapital: number;
  totalDirectCosts: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  grossMarginPct: number;
  verifiedCostSalesCount: number;
  partialCostSalesCount: number;
  missingCostSalesCount: number;
  missingCostRevenue: number;
  missingCostSales: ResolvedSaleCostSummary[];
  resolvedSales: ResolvedSaleCostSummary[];
}

function roundMoney(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

function toSafeNonNeg(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function normalizeIsoDateOnly(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

export function getCapitalPeriodDateRange(
  preset: CapitalPeriodPreset,
  todayIso: string,
  customFrom?: string,
  customTo?: string
): { from: string; to: string } {
  const safeToday = normalizeIsoDateOnly(todayIso) || new Date().toISOString().slice(0, 10);
  const [yStr, mStr, dStr] = safeToday.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = (Number(mStr) || 1) - 1;
  const d = Number(dStr) || 1;
  const base = new Date(Date.UTC(y, m, d));

  if (preset === 'daily') {
    return { from: safeToday, to: safeToday };
  }
  if (preset === 'weekly') {
    const start = new Date(base.getTime());
    start.setUTCDate(start.getUTCDate() - 6);
    return { from: start.toISOString().slice(0, 10), to: safeToday };
  }
  if (preset === 'monthly') {
    const start = new Date(Date.UTC(y, m, 1));
    return { from: start.toISOString().slice(0, 10), to: safeToday };
  }
  if (preset === 'yearly') {
    const start = new Date(Date.UTC(y, 0, 1));
    return { from: start.toISOString().slice(0, 10), to: safeToday };
  }
  const from = normalizeIsoDateOnly(customFrom) || `${y}-01-01`;
  const to = normalizeIsoDateOnly(customTo) || safeToday;
  return from <= to ? { from, to } : { from: to, to: from };
}

export function isSaleExcludedFromCapital(sale: Pick<Sale, 'status' | 'approvalStatus'>): boolean {
  if (sale.status === 'cancelled') return true;
  if (sale.approvalStatus === 'rejected' || sale.approvalStatus === 'cancelled') return true;
  return false;
}

/**
 * Resolves the authoritative buying cost (purchase cost) for a single sale.
 * - Uses saved `saleFinancial` (per-item costs or explicit totalCost) first.
 * - Falls back to `productCosts` (admin-only authoritative buying price) and then `product.purchasePrice`.
 * - Accounts proportionally for refunds/returns so returned goods do not inflate capital or profit.
 * - Explicitly flags sales or line items with missing purchase cost data instead of silently
 *   treating unknown purchase cost as verified zero cost.
 */
export function resolveSaleBuyingCost(
  sale: Sale,
  saleFinancial: SaleFinancial | undefined,
  productCostsByProductId: Record<string, ProductCost | undefined>,
  productsById: Record<string, Product | undefined>
): ResolvedSaleCostSummary {
  const isCancelled = isSaleExcludedFromCapital(sale);
  const grossSaleAmount = toSafeNonNeg(sale.totalAmount);
  const discountAmount = toSafeNonNeg(sale.discount);
  const refundAmount = Math.min(grossSaleAmount, toSafeNonNeg(sale.refundAmount));
  const effectiveRevenue = isCancelled ? 0 : roundMoney(Math.max(0, grossSaleAmount - refundAmount));
  const retentionRatio = grossSaleAmount > 0 ? Math.max(0, Math.min(1, effectiveRevenue / grossSaleAmount)) : 1;

  const items: LineItem[] = Array.isArray(sale.items) ? sale.items : [];
  const isHistoricalAggregate =
    items.length === 0 ||
    (items.length === 1 &&
      (items[0].sku === 'HIST' || items[0].productId === 'historical' || items[0].productId.startsWith('hist_')));

  const finItemMap = new Map<string, { unitCost: number; qty: number; totalCost: number; costMissing?: boolean }>();
  if (saleFinancial && Array.isArray(saleFinancial.itemCosts)) {
    for (const ic of saleFinancial.itemCosts) {
      if (ic && ic.productId) {
        finItemMap.set(ic.productId, {
          unitCost: toSafeNonNeg(ic.unitCost),
          qty: toSafeNonNeg(ic.qty),
          totalCost: toSafeNonNeg(ic.totalCost),
          costMissing: (ic as { costMissing?: boolean }).costMissing,
        });
      }
    }
  }

  const hasExplicitCostEdit = Boolean(
    saleFinancial?.lastCostEditedAtIso ||
      saleFinancial?.costStatus === 'complete'
  );

  const itemBreakdown: ResolvedSaleItemCost[] = [];
  let rawItemsCostSum = 0;
  let missingItemCount = 0;
  let resolvedItemCount = 0;

  for (let idx = 0; idx < items.length; idx += 1) {
    const it = items[idx];
    const qty = Math.max(0, Number(it.qty) || 0);
    const sellingUnitPrice = toSafeNonNeg(it.unitPrice);
    const lineRevenue = roundMoney(toSafeNonNeg(it.total) || qty * sellingUnitPrice);
    const finEntry = finItemMap.get(it.productId) || (saleFinancial?.itemCosts?.[idx] as {
      unitCost?: number;
      qty?: number;
      totalCost?: number;
      costMissing?: boolean;
    } | undefined);
    const pc = productCostsByProductId[it.productId];
    const prod = productsById[it.productId];

    let unitBuyingCost = 0;
    let totalBuyingCost = 0;
    let costSource: ResolvedSaleItemCost['costSource'] = 'missing';
    let costMissing = true;

    if (finEntry && (toSafeNonNeg(finEntry.unitCost) > 0 || toSafeNonNeg(finEntry.totalCost) > 0)) {
      unitBuyingCost =
        toSafeNonNeg(finEntry.unitCost) > 0
          ? toSafeNonNeg(finEntry.unitCost)
          : qty > 0
            ? toSafeNonNeg(finEntry.totalCost) / qty
            : 0;
      totalBuyingCost =
        toSafeNonNeg(finEntry.totalCost) > 0
          ? toSafeNonNeg(finEntry.totalCost)
          : roundMoney(unitBuyingCost * qty);
      costSource = 'sale_financial';
      costMissing = false;
    } else if (finEntry && hasExplicitCostEdit && finEntry.costMissing === false) {
      // Admin explicitly confirmed 0 buying cost (e.g., promotional sample)
      unitBuyingCost = 0;
      totalBuyingCost = 0;
      costSource = 'sale_financial';
      costMissing = false;
    } else if (pc && toSafeNonNeg(pc.buyingPrice) > 0) {
      unitBuyingCost = toSafeNonNeg(pc.buyingPrice);
      totalBuyingCost = roundMoney(unitBuyingCost * qty);
      costSource = 'product_cost';
      costMissing = false;
    } else if (prod && toSafeNonNeg(prod.purchasePrice) > 0) {
      unitBuyingCost = toSafeNonNeg(prod.purchasePrice);
      totalBuyingCost = roundMoney(unitBuyingCost * qty);
      costSource = 'product_purchase_price';
      costMissing = false;
    } else if (toSafeNonNeg(it.costPrice) > 0) {
      unitBuyingCost = toSafeNonNeg(it.costPrice);
      totalBuyingCost = roundMoney(unitBuyingCost * qty);
      costSource = 'sale_cog_fallback';
      costMissing = false;
    } else {
      costSource = 'missing';
      costMissing = qty > 0;
    }

    if (costMissing) {
      missingItemCount += 1;
    } else {
      resolvedItemCount += 1;
    }

    rawItemsCostSum += totalBuyingCost;
    itemBreakdown.push({
      productId: it.productId || `item_${idx}`,
      productName: it.name || 'Product',
      sku: it.sku || '',
      qty,
      sellingUnitPrice,
      lineRevenue,
      unitBuyingCost: roundMoney(unitBuyingCost),
      totalBuyingCost: roundMoney(totalBuyingCost),
      costSource,
      costMissing,
    });
  }

  let unadjustedBuyingCost = rawItemsCostSum;
  let costStatus: SaleCostStatus = 'complete';

  // Handle historical aggregate sales or sales where aggregate totalCost was explicitly recorded
  const finTotalCost = saleFinancial ? toSafeNonNeg(saleFinancial.totalCost) : 0;
  const saleCogFallback = toSafeNonNeg(sale.costOfGoods);

  if (items.length === 0) {
    if (finTotalCost > 0 || hasExplicitCostEdit) {
      unadjustedBuyingCost = finTotalCost;
      costStatus = 'complete';
      missingItemCount = 0;
    } else if (saleCogFallback > 0) {
      unadjustedBuyingCost = saleCogFallback;
      costStatus = 'complete';
      missingItemCount = 0;
    } else {
      unadjustedBuyingCost = 0;
      costStatus = grossSaleAmount > 0 ? 'missing' : 'complete';
      missingItemCount = grossSaleAmount > 0 ? 1 : 0;
    }
  } else if (missingItemCount === items.length) {
    if (finTotalCost > 0) {
      unadjustedBuyingCost = finTotalCost;
      costStatus = 'complete';
      missingItemCount = 0;
      if (itemBreakdown.length === 1 && itemBreakdown[0].qty > 0) {
        itemBreakdown[0].totalBuyingCost = roundMoney(finTotalCost);
        itemBreakdown[0].unitBuyingCost = roundMoney(finTotalCost / itemBreakdown[0].qty);
        itemBreakdown[0].costSource = 'sale_financial';
        itemBreakdown[0].costMissing = false;
      }
    } else if (saleCogFallback > 0) {
      unadjustedBuyingCost = saleCogFallback;
      costStatus = 'complete';
      missingItemCount = 0;
      if (itemBreakdown.length === 1 && itemBreakdown[0].qty > 0) {
        itemBreakdown[0].totalBuyingCost = roundMoney(saleCogFallback);
        itemBreakdown[0].unitBuyingCost = roundMoney(saleCogFallback / itemBreakdown[0].qty);
        itemBreakdown[0].costSource = 'sale_cog_fallback';
        itemBreakdown[0].costMissing = false;
      }
    } else {
      unadjustedBuyingCost = 0;
      costStatus = grossSaleAmount > 0 ? 'missing' : 'complete';
    }
  } else if (missingItemCount > 0 && resolvedItemCount > 0) {
    costStatus = 'partial';
  } else {
    // All items resolved; if saleFinancial.totalCost was manually edited on an aggregate row, respect item sum
    unadjustedBuyingCost = roundMoney(rawItemsCostSum);
    costStatus = 'complete';
  }

  const directCost = isCancelled
    ? 0
    : roundMoney(
        toSafeNonNeg(saleFinancial?.directCost ?? sale.directCost ?? 0) * retentionRatio
      );

  const totalBuyingCost = isCancelled ? 0 : roundMoney(unadjustedBuyingCost * retentionRatio);
  const grossProfit = isCancelled
    ? 0
    : roundMoney(effectiveRevenue - totalBuyingCost - directCost);
  const grossMarginPct = effectiveRevenue > 0 ? roundMoney((grossProfit / effectiveRevenue) * 100) : 0;

  return {
    saleId: sale.id,
    receiptNumber: sale.receiptNumber || sale.id,
    saleDate: normalizeIsoDateOnly(sale.saleDate) || sale.saleDate || '',
    customerName: sale.customerName || 'Walk-in Customer',
    status: sale.status,
    isCancelled,
    isHistoricalAggregate,
    grossSaleAmount,
    discountAmount,
    refundAmount,
    effectiveRevenue,
    totalBuyingCost,
    directCost,
    grossProfit,
    grossMarginPct,
    costStatus: isCancelled ? 'complete' : costStatus,
    missingItemCount: isCancelled ? 0 : missingItemCount,
    itemBreakdown,
    lastCostEditedBy: saleFinancial?.lastCostEditedBy,
    lastCostEditedAtIso: saleFinancial?.lastCostEditedAtIso,
    lastCostEditReason: saleFinancial?.lastCostEditReason,
  };
}

export function computeSupplementCapitalSummary(params: {
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  products: Product[];
  productCosts: ProductCost[];
  periodFrom: string;
  periodTo: string;
}): SupplementCapitalSummary {
  const from = normalizeIsoDateOnly(params.periodFrom);
  const to = normalizeIsoDateOnly(params.periodTo);

  const finBySaleId: Record<string, SaleFinancial> = {};
  for (const sf of params.saleFinancials) {
    if (sf.saleId) finBySaleId[sf.saleId] = sf;
    if (sf.id && !finBySaleId[sf.id]) finBySaleId[sf.id] = sf;
  }

  const productCostsById: Record<string, ProductCost> = {};
  for (const pc of params.productCosts) {
    if (pc.productId) productCostsById[pc.productId] = pc;
  }

  const productsById: Record<string, Product> = {};
  for (const p of params.products) {
    productsById[p.id] = p;
  }

  const inPeriodSales = params.sales.filter((s) => {
    const d = normalizeIsoDateOnly(s.saleDate);
    if (!d) return false;
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });

  // Deduplicate by sale.id so repeated merges can never double-count capital or revenue
  const seenSaleIds = new Set<string>();
  const resolvedSales: ResolvedSaleCostSummary[] = [];
  const missingCostSales: ResolvedSaleCostSummary[] = [];

  let activeSalesCount = 0;
  let cancelledSalesCount = 0;
  let totalSalesRevenue = 0;
  let totalBuyingCostsCapital = 0;
  let totalDirectCosts = 0;
  let verifiedCostSalesCount = 0;
  let partialCostSalesCount = 0;
  let missingCostSalesCount = 0;
  let missingCostRevenue = 0;

  for (const sale of inPeriodSales) {
    if (!sale.id || seenSaleIds.has(sale.id)) continue;
    seenSaleIds.add(sale.id);

    const resolved = resolveSaleBuyingCost(
      sale,
      finBySaleId[sale.id],
      productCostsById,
      productsById
    );
    resolvedSales.push(resolved);

    if (resolved.isCancelled) {
      cancelledSalesCount += 1;
      continue;
    }

    activeSalesCount += 1;
    totalSalesRevenue += resolved.effectiveRevenue;
    totalBuyingCostsCapital += resolved.totalBuyingCost;
    totalDirectCosts += resolved.directCost;

    if (resolved.costStatus === 'complete') {
      verifiedCostSalesCount += 1;
    } else if (resolved.costStatus === 'partial') {
      partialCostSalesCount += 1;
      missingCostSalesCount += 1;
      missingCostRevenue += resolved.effectiveRevenue;
      missingCostSales.push(resolved);
    } else {
      missingCostSalesCount += 1;
      missingCostRevenue += resolved.effectiveRevenue;
      missingCostSales.push(resolved);
    }
  }

  const operatingExpenses = roundMoney(
    params.expenses
      .filter((e) => {
        if (e.status === 'voided') return false;
        const d = normalizeIsoDateOnly(e.expenseDate);
        if (!d) return false;
        if (from && d < from) return false;
        if (to && d > to) return false;
        return true;
      })
      .reduce((sum, e) => sum + toSafeNonNeg(e.amount), 0)
  );

  const safeRevenue = roundMoney(totalSalesRevenue);
  const safeCapital = roundMoney(totalBuyingCostsCapital);
  const safeDirect = roundMoney(totalDirectCosts);
  const grossProfit = roundMoney(safeRevenue - safeCapital - safeDirect);
  const netProfit = roundMoney(grossProfit - operatingExpenses);
  const grossMarginPct = safeRevenue > 0 ? roundMoney((grossProfit / safeRevenue) * 100) : 0;
  const profitMarginPct = safeRevenue > 0 ? roundMoney((netProfit / safeRevenue) * 100) : 0;

  return {
    periodFrom: from,
    periodTo: to,
    activeSalesCount,
    cancelledSalesCount,
    totalSalesRevenue: safeRevenue,
    totalBuyingCostsCapital: safeCapital,
    totalDirectCosts: safeDirect,
    grossProfit,
    operatingExpenses,
    netProfit,
    profitMarginPct,
    grossMarginPct,
    verifiedCostSalesCount,
    partialCostSalesCount,
    missingCostSalesCount,
    missingCostRevenue: roundMoney(missingCostRevenue),
    missingCostSales,
    resolvedSales,
  };
}
