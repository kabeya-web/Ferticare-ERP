import type {
  BusinessType,
  Customer,
  Debt,
  DebtPayment,
  DosageFollowUp,
  Employee,
  Expense,
  FollowUpItem,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  SavingsActivity,
  SavingsTransaction,
  SubscriptionPayment,
  SubscriptionPlan,
  Tenant,
} from '../types/erp';
import {
  getCapitalPeriodDateRange,
  isSaleExcludedFromCapital,
  normalizeIsoDateOnly,
  resolveSaleBuyingCost,
  type CapitalPeriodPreset,
} from './supplementCapitalEngine';
import { resolveOfficialSubscriptionPlans } from './subscriptionPackages';
import { addDaysIso, getActionableDosageReminders, resolveFollowUpEffectiveStatus } from './followUpEngine';
import { isRetailPharmacyTenant } from './industryModules';

export type MultiShopPeriodPreset = CapitalPeriodPreset;

export interface TenantOperationalDataset {
  tenant: Tenant;
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  expenses: Expense[];
  savingsActivities: SavingsActivity[];
  savingsTransactions: SavingsTransaction[];
  employees: Employee[];
  followUps: FollowUpItem[];
  dosageFollowUps: DosageFollowUp[];
}

export interface ConsolidatedDashboardFilter {
  tenantId?: string; // '' or 'all' => all authorized shops
  location?: string; // '' or 'all' => all locations
  businessType?: BusinessType | 'all' | '';
  periodPreset: MultiShopPeriodPreset;
  todayIso: string;
  customFrom?: string;
  customTo?: string;
  includeArchived?: boolean;
  canViewFinancials: boolean;
}

export interface ShopComparisonRow {
  tenantId: string;
  shopName: string;
  businessType: BusinessType;
  locationLabel: string;
  region: string;
  district: string;
  currency: string;
  shopStatus: 'active' | 'inactive' | 'archived';
  subscriptionStatus: Tenant['subscriptionStatus'];
  subscriptionExpired: boolean;
  salesCount: number;
  salesRevenue: number;
  buyingCostsCapital: number | null; // null if caller lacks financial permission
  grossProfit: number | null;
  operatingExpenses: number;
  netProfit: number | null;
  profitMarginPct: number | null;
  outstandingDebts: number;
  paymentsReceived: number;
  savingsTotal: number;
  stockValue: number;
  customersCount: number;
  productsCount: number;
  activeEmployeesCount: number;
  pendingFollowUpsCount: number;
  overdueFollowUpsCount: number;
  pendingApprovalsCount: number;
  missingCostSalesCount: number;
}

export interface ConsolidatedOwnerDashboardSummary {
  periodFrom: string;
  periodTo: string;
  currency: string;
  availableLocations: string[];
  availableBusinessTypes: BusinessType[];
  // Financial Overview
  totalSalesRevenue: number;
  totalBuyingCostsCapital: number | null;
  totalGrossProfit: number | null;
  totalNetProfit: number | null;
  totalOperatingExpenses: number;
  totalOutstandingDebts: number;
  totalPaymentsReceived: number;
  totalSavings: number;
  totalStockValue: number;
  missingCostSalesCount: number;
  // Business Overview
  totalShops: number;
  activeShops: number;
  totalCustomers: number;
  totalProducts: number;
  totalTransactions: number;
  totalActiveEmployees: number;
  totalPendingFollowUps: number;
  totalOverdueFollowUps: number;
  totalPendingApprovals: number;
  // Comparison per shop
  shopRows: ShopComparisonRow[];
}

export interface PerShopSubscriptionCard {
  tenantId: string;
  shopName: string;
  businessType: BusinessType;
  locationLabel: string;
  shopStatus: 'active' | 'inactive' | 'archived';
  planId: string;
  planName: string;
  effectivePrice: number;
  standardPrice: number;
  discountAmount: number;
  discountNote: string;
  currency: string;
  durationDays: number;
  subscriptionStatus: Tenant['subscriptionStatus'];
  isExpired: boolean;
  daysRemaining: number;
  startDateIso: string;
  expiryDateIso: string;
  nextPaymentDueIso: string;
  pendingPaymentsCount: number;
  pendingPaymentsAmount: number;
  totalPaidAmount: number;
  outstandingBalance: number;
  paymentStatus: 'paid' | 'pending_verification' | 'trial' | 'overdue' | 'suspended';
}

export interface ConsolidatedSubscriptionOverview {
  currency: string;
  totalShops: number;
  activeSubscriptions: number;
  trialSubscriptions: number;
  expiredSubscriptions: number;
  suspendedSubscriptions: number;
  pendingPaymentsCount: number;
  totalSubscriptionCharges: number;
  totalAmountPaid: number;
  outstandingSubscriptionBalance: number;
  upcomingExpirations: PerShopSubscriptionCard[];
  shopCards: PerShopSubscriptionCard[];
}

export interface CombinedPaymentAllocation {
  tenantId: string;
  tenantName: string;
  locationLabel: string;
  planId: string;
  planName: string;
  durationDays: number;
  standardPrice: number;
  discountAmount: number;
  allocatedAmount: number;
  currency: string;
}

export interface OwnerMultiShopNotification {
  id: string;
  tenantId: string;
  tenantName: string;
  locationLabel: string;
  category:
    | 'subscription_expiry'
    | 'overdue_payment'
    | 'low_stock'
    | 'expiring_product'
    | 'pending_approval'
    | 'overdue_followup'
    | 'dosage_reminder';
  severity: 'urgent' | 'warning' | 'info';
  title: string;
  detail: string;
  dueDate: string;
  targetTab: string;
  recordId?: string;
}

export interface EmployeeCrossShopPerformanceRow {
  employeeKey: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  shopCount: number;
  activeShopCount: number;
  shops: Array<{
    tenantId: string;
    shopName: string;
    locationLabel: string;
    role: string;
    isActive: boolean;
    salesCount: number;
    salesRevenue: number;
    employee: Employee;
  }>;
  totalSalesCount: number;
  totalSalesRevenue: number;
}

export interface AdminOwnerSubscriptionGroup {
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  totalShops: number;
  activeShops: number;
  expiredShops: number;
  pendingPaymentsCount: number;
  monthlyEquivalentCharge: number;
  totalConfirmedRevenue: number;
  outstandingBalance: number;
  shops: Array<{
    tenantId: string;
    shopName: string;
    businessType: BusinessType;
    locationLabel: string;
    shopStatus: 'active' | 'inactive' | 'archived';
    planId: string;
    planName: string;
    planPrice: number;
    discountAmount: number;
    subscriptionStatus: Tenant['subscriptionStatus'];
    isExpired: boolean;
    expiryDateIso: string;
    confirmedRevenue: number;
    pendingAmount: number;
    outstandingBalance: number;
  }>;
}

function roundMoney(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

function toSafeNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function getShopLocationLabel(tenant: Pick<Tenant, 'region' | 'district' | 'address'>): string {
  const parts = [tenant.district?.trim(), tenant.region?.trim()].filter(Boolean) as string[];
  if (parts.length > 0) return parts.join(', ');
  return (tenant.address || '').trim() || 'Unspecified location';
}

export function getShopEffectiveStatus(tenant: Pick<Tenant, 'shopStatus'>): 'active' | 'inactive' | 'archived' {
  if (tenant.shopStatus === 'inactive' || tenant.shopStatus === 'archived') {
    return tenant.shopStatus;
  }
  return 'active';
}

export function parseTimestampToMs(raw: unknown): number {
  if (!raw) return 0;
  if (raw instanceof Date) return raw.getTime();
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof raw === 'object') {
    const rec = raw as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.toDate === 'function') return rec.toDate().getTime();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  return 0;
}

export function isTenantSubscriptionExpiredAt(
  tenant: Pick<Tenant, 'subscriptionStatus' | 'subscriptionExpiresAt'>,
  nowMs: number = Date.now()
): boolean {
  if (tenant.subscriptionStatus === 'expired' || tenant.subscriptionStatus === 'suspended') {
    return true;
  }
  const expMs = parseTimestampToMs(tenant.subscriptionExpiresAt);
  return expMs > 0 && expMs <= nowMs;
}

function inDateRange(isoDate: string | undefined, from: string, to: string): boolean {
  const clean = normalizeIsoDateOnly(isoDate);
  if (!clean) return false;
  if (from && clean < from) return false;
  if (to && clean > to) return false;
  return true;
}

/**
 * Computes the consolidated All Shops owner dashboard strictly across the provided
 * authorized tenant datasets. Deduplicates every transaction by `tenantId::id` so
 * no sale, payment, expense, or debt is ever double-counted.
 */
export function computeConsolidatedOwnerDashboard(
  datasets: TenantOperationalDataset[],
  filter: ConsolidatedDashboardFilter
): ConsolidatedOwnerDashboardSummary {
  const { from, to } = getCapitalPeriodDateRange(
    filter.periodPreset,
    filter.todayIso,
    filter.customFrom,
    filter.customTo
  );
  const nowMs = Date.parse(`${filter.todayIso}T12:00:00Z`) || Date.now();

  const locationSet = new Set<string>();
  const bizTypeSet = new Set<BusinessType>();
  for (const ds of datasets) {
    const loc = (ds.tenant.region || ds.tenant.district || '').trim();
    if (loc) locationSet.add(loc);
    if (ds.tenant.businessType) bizTypeSet.add(ds.tenant.businessType);
  }

  const filteredDatasets = datasets.filter((ds) => {
    const status = getShopEffectiveStatus(ds.tenant);
    if (!filter.includeArchived && status === 'archived') return false;
    if (filter.tenantId && filter.tenantId !== 'all' && ds.tenant.id !== filter.tenantId) {
      return false;
    }
    if (filter.location && filter.location !== 'all') {
      const targetLoc = filter.location.toLowerCase();
      const region = (ds.tenant.region || '').toLowerCase();
      const district = (ds.tenant.district || '').toLowerCase();
      const addr = (ds.tenant.address || '').toLowerCase();
      if (!region.includes(targetLoc) && !district.includes(targetLoc) && !addr.includes(targetLoc)) {
        return false;
      }
    }
    if (filter.businessType && filter.businessType !== 'all' && ds.tenant.businessType !== filter.businessType) {
      return false;
    }
    return true;
  });

  const seenTenants = new Set<string>();
  const shopRows: ShopComparisonRow[] = [];

  let totalSalesRevenue = 0;
  let totalBuyingCostsCapital = 0;
  let totalDirectCosts = 0;
  let totalOperatingExpenses = 0;
  let totalOutstandingDebts = 0;
  let totalPaymentsReceived = 0;
  let totalSavings = 0;
  let totalStockValue = 0;
  let missingCostSalesCount = 0;

  let activeShops = 0;
  let totalCustomers = 0;
  let totalProducts = 0;
  let totalTransactions = 0;
  let totalActiveEmployees = 0;
  let totalPendingFollowUps = 0;
  let totalOverdueFollowUps = 0;
  let totalPendingApprovals = 0;

  const currency = filteredDatasets[0]?.tenant.currency || datasets[0]?.tenant.currency || 'TZS';

  for (const ds of filteredDatasets) {
    const tid = ds.tenant.id;
    if (!tid || seenTenants.has(tid)) continue;
    seenTenants.add(tid);

    const shopStatus = getShopEffectiveStatus(ds.tenant);
    const subExpired = isTenantSubscriptionExpiredAt(ds.tenant, nowMs);
    if (shopStatus === 'active' && !subExpired) {
      activeShops += 1;
    }

    const finBySaleId: Record<string, SaleFinancial> = {};
    for (const sf of ds.saleFinancials) {
      if (sf.saleId) finBySaleId[sf.saleId] = sf;
      if (sf.id && !finBySaleId[sf.id]) finBySaleId[sf.id] = sf;
    }

    const productCostsById: Record<string, ProductCost> = {};
    for (const pc of ds.productCosts) {
      if (pc.productId) productCostsById[pc.productId] = pc;
    }

    const productsById: Record<string, Product> = {};
    for (const p of ds.products) {
      productsById[p.id] = p;
    }

    // Deduplicate sales per tenant
    const seenSales = new Set<string>();
    let shopSalesCount = 0;
    let shopRevenue = 0;
    let shopBuyingCapital = 0;
    let shopDirectCost = 0;
    let shopSalePayments = 0;
    let shopMissingCostSales = 0;
    let shopPendingApprovals = 0;

    for (const sale of ds.sales) {
      const key = `${tid}::${sale.id}`;
      if (!sale.id || seenSales.has(key)) continue;
      seenSales.add(key);

      if (sale.approvalRequired === true && sale.approvalStatus === 'pending_approval') {
        shopPendingApprovals += 1;
      }

      if (!inDateRange(sale.saleDate, from, to)) continue;
      if (isSaleExcludedFromCapital(sale)) continue;
      if (sale.approvalRequired === true && sale.approvalStatus === 'pending_approval') continue;

      const resolved = resolveSaleBuyingCost(sale, finBySaleId[sale.id], productCostsById, productsById);
      shopSalesCount += 1;
      shopRevenue += resolved.effectiveRevenue;
      shopBuyingCapital += resolved.totalBuyingCost;
      shopDirectCost += resolved.directCost;
      shopSalePayments += Math.min(resolved.effectiveRevenue, toSafeNum(sale.amountPaid));
      if (resolved.costStatus === 'missing' || resolved.costStatus === 'partial') {
        shopMissingCostSales += 1;
      }
    }

    // Deduplicate debt repayments in period (only count genuine debt repayments, not sale_payment mirrors)
    const seenDebtPayments = new Set<string>();
    let shopDebtRepayments = 0;
    for (const dp of ds.debtPayments) {
      const key = `${tid}::${dp.id}`;
      if (!dp.id || seenDebtPayments.has(key)) continue;
      seenDebtPayments.add(key);
      if (dp.status === 'reversed') continue;
      if (dp.source === 'sale_payment') continue; // Already counted in sale.amountPaid
      const dpDate = dp.paidDate || (dp.createdAt ? new Date(parseTimestampToMs(dp.createdAt)).toISOString().slice(0, 10) : '');
      if (!inDateRange(dpDate, from, to)) continue;
      shopDebtRepayments += toSafeNum(dp.amount);
    }

    const shopPaymentsReceived = roundMoney(shopSalePayments + shopDebtRepayments);

    // Deduplicate operating expenses in period
    const seenExpenses = new Set<string>();
    let shopExpenses = 0;
    for (const exp of ds.expenses) {
      const key = `${tid}::${exp.id}`;
      if (!exp.id || seenExpenses.has(key)) continue;
      seenExpenses.add(key);
      if (exp.status === 'voided') continue;
      if (!inDateRange(exp.expenseDate, from, to)) continue;
      shopExpenses += toSafeNum(exp.amount);
    }

    // Outstanding debts (point-in-time balance)
    const seenDebts = new Set<string>();
    let shopOutstandingDebts = 0;
    for (const d of ds.debts) {
      const key = `${tid}::${d.id}`;
      if (!d.id || seenDebts.has(key)) continue;
      seenDebts.add(key);
      if (d.status === 'settled') continue;
      shopOutstandingDebts += toSafeNum(d.balance);
    }

    // Savings balance (net active savings contributions + returns/profit - withdrawals)
    let shopSavings = 0;
    if (ds.savingsActivities.length > 0) {
      for (const act of ds.savingsActivities) {
        shopSavings += Math.max(
          0,
          toSafeNum(act.contributionAmount) + toSafeNum(act.profitReceived) - toSafeNum(act.principalReturned)
        );
      }
    } else {
      for (const st of ds.savingsTransactions) {
        if (st.type === 'withdrawal') {
          shopSavings -= toSafeNum(st.amount);
        } else {
          shopSavings += toSafeNum(st.amount);
        }
      }
      shopSavings = Math.max(0, shopSavings);
    }

    // Stock value (use buying cost if financial viewer, otherwise selling value)
    let shopStockValue = 0;
    for (const p of ds.products) {
      const qty = toSafeNum(p.stockQuantity);
      if (qty <= 0) continue;
      const pc = productCostsById[p.id];
      const unitVal = filter.canViewFinancials
        ? toSafeNum(pc?.buyingPrice) || toSafeNum(p.purchasePrice) || toSafeNum(p.sellingPrice)
        : toSafeNum(p.sellingPrice);
      shopStockValue += qty * unitVal;
    }

    // Customers, Employees, Follow-ups
    const shopCustomers = ds.customers.filter((c) => !c.archived).length;
    const shopProducts = ds.products.length;
    const shopActiveEmployees = ds.employees.filter((e) => e.isActive && e.status !== 'suspended').length;

    let shopPendingFu = 0;
    let shopOverdueFu = 0;
    if (!isRetailPharmacyTenant(ds.tenant)) {
      for (const fu of ds.followUps) {
        const eff = resolveFollowUpEffectiveStatus(fu, filter.todayIso);
        if (eff === 'overdue') {
          shopOverdueFu += 1;
          shopPendingFu += 1;
        } else if (eff === 'due_today' || eff === 'upcoming' || eff === 'interested' || eff === 'contacted') {
          shopPendingFu += 1;
        }
      }
      const actionableDosages = getActionableDosageReminders(ds.dosageFollowUps, ds.tenant.name, filter.todayIso);
      for (const d of actionableDosages) {
        shopPendingFu += 1;
        if (d.liveStatus === 'overdue') {
          shopOverdueFu += 1;
        }
      }
    }

    const safeRevenue = roundMoney(shopRevenue);
    const safeCapital = roundMoney(shopBuyingCapital);
    const safeDirect = roundMoney(shopDirectCost);
    const safeExpenses = roundMoney(shopExpenses);
    const shopGrossProfit = roundMoney(safeRevenue - safeCapital - safeDirect);
    const shopNetProfit = roundMoney(shopGrossProfit - safeExpenses);
    const shopMarginPct = safeRevenue > 0 ? roundMoney((shopNetProfit / safeRevenue) * 100) : 0;

    totalSalesRevenue += safeRevenue;
    totalBuyingCostsCapital += safeCapital;
    totalDirectCosts += safeDirect;
    totalOperatingExpenses += safeExpenses;
    totalOutstandingDebts += roundMoney(shopOutstandingDebts);
    totalPaymentsReceived += shopPaymentsReceived;
    totalSavings += roundMoney(shopSavings);
    totalStockValue += roundMoney(shopStockValue);
    missingCostSalesCount += shopMissingCostSales;

    totalCustomers += shopCustomers;
    totalProducts += shopProducts;
    totalTransactions += shopSalesCount;
    totalActiveEmployees += shopActiveEmployees;
    totalPendingFollowUps += shopPendingFu;
    totalOverdueFollowUps += shopOverdueFu;
    totalPendingApprovals += shopPendingApprovals;

    shopRows.push({
      tenantId: tid,
      shopName: ds.tenant.name,
      businessType: ds.tenant.businessType,
      locationLabel: getShopLocationLabel(ds.tenant),
      region: ds.tenant.region || '',
      district: ds.tenant.district || '',
      currency: ds.tenant.currency || currency,
      shopStatus,
      subscriptionStatus: ds.tenant.subscriptionStatus,
      subscriptionExpired: subExpired,
      salesCount: shopSalesCount,
      salesRevenue: safeRevenue,
      buyingCostsCapital: filter.canViewFinancials ? safeCapital : null,
      grossProfit: filter.canViewFinancials ? shopGrossProfit : null,
      operatingExpenses: safeExpenses,
      netProfit: filter.canViewFinancials ? shopNetProfit : null,
      profitMarginPct: filter.canViewFinancials ? shopMarginPct : null,
      outstandingDebts: roundMoney(shopOutstandingDebts),
      paymentsReceived: shopPaymentsReceived,
      savingsTotal: roundMoney(shopSavings),
      stockValue: roundMoney(shopStockValue),
      customersCount: shopCustomers,
      productsCount: shopProducts,
      activeEmployeesCount: shopActiveEmployees,
      pendingFollowUpsCount: shopPendingFu,
      overdueFollowUpsCount: shopOverdueFu,
      pendingApprovalsCount: shopPendingApprovals,
      missingCostSalesCount: shopMissingCostSales,
    });
  }

  shopRows.sort((a, b) => b.salesRevenue - a.salesRevenue || a.shopName.localeCompare(b.shopName));

  const safeTotRev = roundMoney(totalSalesRevenue);
  const safeTotCap = roundMoney(totalBuyingCostsCapital);
  const safeTotDirect = roundMoney(totalDirectCosts);
  const safeTotExp = roundMoney(totalOperatingExpenses);
  const safeGrossProfit = roundMoney(safeTotRev - safeTotCap - safeTotDirect);
  const safeNetProfit = roundMoney(safeGrossProfit - safeTotExp);

  return {
    periodFrom: from,
    periodTo: to,
    currency,
    availableLocations: Array.from(locationSet).sort((a, b) => a.localeCompare(b)),
    availableBusinessTypes: Array.from(bizTypeSet),
    totalSalesRevenue: safeTotRev,
    totalBuyingCostsCapital: filter.canViewFinancials ? safeTotCap : null,
    totalGrossProfit: filter.canViewFinancials ? safeGrossProfit : null,
    totalNetProfit: filter.canViewFinancials ? safeNetProfit : null,
    totalOperatingExpenses: safeTotExp,
    totalOutstandingDebts: roundMoney(totalOutstandingDebts),
    totalPaymentsReceived: roundMoney(totalPaymentsReceived),
    totalSavings: roundMoney(totalSavings),
    totalStockValue: roundMoney(totalStockValue),
    missingCostSalesCount,
    totalShops: shopRows.length,
    activeShops,
    totalCustomers,
    totalProducts,
    totalTransactions,
    totalActiveEmployees,
    totalPendingFollowUps,
    totalOverdueFollowUps,
    totalPendingApprovals,
    shopRows,
  };
}

/**
 * Resolves the authoritative per-shop price for a given plan, preserving official
 * FERTICARE ERP per-shop rates (1M TZS 49,900; 3M TZS 119,000; 6M TZS 249,000; 1Y TZS 499,000)
 * unless System Admin explicitly configured a package price or shop-specific override/discount.
 */
export function resolvePerShopPlanPricing(
  tenant: Tenant,
  plans: SubscriptionPlan[],
  overridePlanId?: string
): {
  plan: SubscriptionPlan;
  standardPrice: number;
  discountAmount: number;
  effectivePrice: number;
} {
  const official = resolveOfficialSubscriptionPlans(plans);
  const targetPlanId = overridePlanId || tenant.subscriptionPlanId;
  const plan =
    official.find((p) => p.id === targetPlanId) ||
    official.find((p) => p.name.toLowerCase() === (tenant.subscriptionPlanName || '').toLowerCase()) ||
    official[0];

  const basePrice =
    typeof tenant.subscriptionPriceOverride === 'number' &&
    tenant.subscriptionPriceOverride >= 0 &&
    !overridePlanId
      ? tenant.subscriptionPriceOverride
      : plan.price;

  const discount = Math.min(basePrice, toSafeNum(tenant.subscriptionDiscountAmount));
  const effectivePrice = roundMoney(Math.max(0, basePrice - discount));
  return {
    plan,
    standardPrice: roundMoney(basePrice),
    discountAmount: roundMoney(discount),
    effectivePrice,
  };
}

/**
 * Computes the owner's Consolidated Per-Shop Subscription Overview.
 * Every shop is billed independently according to its own subscription package.
 */
export function computeConsolidatedSubscriptionOverview(
  tenants: Tenant[],
  payments: SubscriptionPayment[],
  plans: SubscriptionPlan[],
  nowMs: number = Date.now()
): ConsolidatedSubscriptionOverview {
  const currency = tenants[0]?.currency || 'TZS';
  const shopCards: PerShopSubscriptionCard[] = [];

  let activeSubscriptions = 0;
  let trialSubscriptions = 0;
  let expiredSubscriptions = 0;
  let suspendedSubscriptions = 0;
  let pendingPaymentsCount = 0;
  let totalSubscriptionCharges = 0;
  let totalAmountPaid = 0;
  let outstandingSubscriptionBalance = 0;

  const paymentsByTenant = new Map<string, SubscriptionPayment[]>();
  const seenPayIds = new Set<string>();
  for (const p of payments) {
    if (!p.id || seenPayIds.has(p.id)) continue;
    seenPayIds.add(p.id);
    const list = paymentsByTenant.get(p.tenantId) || [];
    list.push(p);
    paymentsByTenant.set(p.tenantId, list);
  }

  for (const t of tenants) {
    const shopStatus = getShopEffectiveStatus(t);
    const pricing = resolvePerShopPlanPricing(t, plans);
    const expMs = parseTimestampToMs(t.subscriptionExpiresAt);
    const startMs = parseTimestampToMs(t.subscriptionStartAt || t.createdAt);
    const nextDueMs = parseTimestampToMs(t.nextPaymentDueAt) || expMs;
    const isExpired = isTenantSubscriptionExpiredAt(t, nowMs);
    const daysRemaining = expMs > 0 ? Math.max(0, Math.ceil((expMs - nowMs) / 86_400_000)) : 0;

    const shopPays = paymentsByTenant.get(t.id) || [];
    const pendingPays = shopPays.filter((p) => p.status === 'pending');
    const approvedPays = shopPays.filter((p) => p.status === 'approved');
    const shopPaidTotal = roundMoney(approvedPays.reduce((s, p) => s + toSafeNum(p.amount), 0));
    const shopPendingAmt = roundMoney(pendingPays.reduce((s, p) => s + toSafeNum(p.amount), 0));

    let paymentStatus: PerShopSubscriptionCard['paymentStatus'] = 'paid';
    let shopOutstanding = 0;

    if (t.subscriptionStatus === 'suspended') {
      suspendedSubscriptions += 1;
      paymentStatus = 'suspended';
      shopOutstanding = pricing.effectivePrice;
    } else if (isExpired) {
      expiredSubscriptions += 1;
      paymentStatus = pendingPays.length > 0 ? 'pending_verification' : 'overdue';
      shopOutstanding = pendingPays.length > 0 ? shopPendingAmt : pricing.effectivePrice;
    } else if (t.subscriptionStatus === 'trial') {
      trialSubscriptions += 1;
      paymentStatus = pendingPays.length > 0 ? 'pending_verification' : 'trial';
      shopOutstanding = pendingPays.length > 0 ? shopPendingAmt : 0;
    } else {
      activeSubscriptions += 1;
      paymentStatus = pendingPays.length > 0 ? 'pending_verification' : 'paid';
      shopOutstanding = pendingPays.length > 0 ? shopPendingAmt : 0;
    }

    pendingPaymentsCount += pendingPays.length;
    totalSubscriptionCharges += pricing.effectivePrice;
    totalAmountPaid += shopPaidTotal;
    outstandingSubscriptionBalance += shopOutstanding;

    shopCards.push({
      tenantId: t.id,
      shopName: t.name,
      businessType: t.businessType,
      locationLabel: getShopLocationLabel(t),
      shopStatus,
      planId: t.subscriptionPlanId || pricing.plan.id,
      planName: t.subscriptionPlanName || pricing.plan.name,
      effectivePrice: pricing.effectivePrice,
      standardPrice: pricing.standardPrice,
      discountAmount: pricing.discountAmount,
      discountNote: t.subscriptionDiscountNote || '',
      currency: pricing.plan.currency || t.currency || currency,
      durationDays: pricing.plan.durationDays,
      subscriptionStatus: t.subscriptionStatus,
      isExpired,
      daysRemaining,
      startDateIso: startMs > 0 ? new Date(startMs).toISOString().slice(0, 10) : '',
      expiryDateIso: expMs > 0 ? new Date(expMs).toISOString().slice(0, 10) : '',
      nextPaymentDueIso: nextDueMs > 0 ? new Date(nextDueMs).toISOString().slice(0, 10) : '',
      pendingPaymentsCount: pendingPays.length,
      pendingPaymentsAmount: shopPendingAmt,
      totalPaidAmount: shopPaidTotal,
      outstandingBalance: roundMoney(shopOutstanding),
      paymentStatus,
    });
  }

  const upcomingExpirations = shopCards
    .filter((c) => c.shopStatus !== 'archived' && (c.isExpired || c.daysRemaining <= 14))
    .sort((a, b) => a.daysRemaining - b.daysRemaining);

  return {
    currency,
    totalShops: tenants.length,
    activeSubscriptions,
    trialSubscriptions,
    expiredSubscriptions,
    suspendedSubscriptions,
    pendingPaymentsCount,
    totalSubscriptionCharges: roundMoney(totalSubscriptionCharges),
    totalAmountPaid: roundMoney(totalAmountPaid),
    outstandingSubscriptionBalance: roundMoney(outstandingSubscriptionBalance),
    upcomingExpirations,
    shopCards,
  };
}

/**
 * Builds deterministic per-shop payment allocations for either Individual Shop Payment (1 shop)
 * or Combined Multi-Shop Payment (multiple shops with independent packages).
 * Never includes unselected shops and never double-allocates the same shop.
 */
export function buildCombinedPaymentAllocations(params: {
  selectedTenants: Tenant[];
  planIdByTenantId: Record<string, string>;
  plans: SubscriptionPlan[];
  discountByTenantId?: Record<string, number>;
}): {
  allocations: CombinedPaymentAllocation[];
  totalStandardAmount: number;
  totalDiscountAmount: number;
  combinedTotalAmount: number;
  currency: string;
} {
  const officialPlans = resolveOfficialSubscriptionPlans(params.plans);
  const seenIds = new Set<string>();
  const allocations: CombinedPaymentAllocation[] = [];
  let totalStandardAmount = 0;
  let totalDiscountAmount = 0;
  let combinedTotalAmount = 0;

  for (const tenant of params.selectedTenants) {
    if (!tenant.id || seenIds.has(tenant.id)) continue;
    seenIds.add(tenant.id);

    const requestedPlanId = params.planIdByTenantId[tenant.id] || tenant.subscriptionPlanId;
    const plan =
      officialPlans.find((p) => p.id === requestedPlanId) ||
      officialPlans[0];
    if (!plan) continue;

    const standardPrice = roundMoney(plan.price);
    const explicitDiscount = params.discountByTenantId?.[tenant.id];
    const discountAmount = Math.min(
      standardPrice,
      roundMoney(
        toSafeNum(explicitDiscount !== undefined ? explicitDiscount : tenant.subscriptionDiscountAmount)
      )
    );
    const allocatedAmount = roundMoney(Math.max(0, standardPrice - discountAmount));

    totalStandardAmount += standardPrice;
    totalDiscountAmount += discountAmount;
    combinedTotalAmount += allocatedAmount;

    allocations.push({
      tenantId: tenant.id,
      tenantName: tenant.name,
      locationLabel: getShopLocationLabel(tenant),
      planId: plan.id,
      planName: plan.name,
      durationDays: plan.durationDays,
      standardPrice,
      discountAmount,
      allocatedAmount,
      currency: plan.currency || tenant.currency || 'TZS',
    });
  }

  return {
    allocations,
    totalStandardAmount: roundMoney(totalStandardAmount),
    totalDiscountAmount: roundMoney(totalDiscountAmount),
    combinedTotalAmount: roundMoney(combinedTotalAmount),
    currency: allocations[0]?.currency || params.selectedTenants[0]?.currency || 'TZS',
  };
}

/**
 * Aggregates centralized alerts across ALL authorized shops for the account owner.
 * Every alert explicitly carries its `tenantId`, `tenantName`, and `locationLabel`.
 */
export function collectOwnerMultiShopNotifications(
  datasets: TenantOperationalDataset[],
  todayIso: string
): OwnerMultiShopNotification[] {
  const notifications: OwnerMultiShopNotification[] = [];
  const seen = new Set<string>();
  const nowMs = Date.parse(`${todayIso}T12:00:00Z`) || Date.now();
  const stockExpiryCutoff = addDaysIso(todayIso, 30);
  const subExpiryCutoff = addDaysIso(todayIso, 10);

  const push = (n: OwnerMultiShopNotification) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    notifications.push(n);
  };

  for (const ds of datasets) {
    const t = ds.tenant;
    if (getShopEffectiveStatus(t) === 'archived') continue;
    const loc = getShopLocationLabel(t);
    const isPharm = isRetailPharmacyTenant(t);

    // 1. Subscription expiry
    const expMs = parseTimestampToMs(t.subscriptionExpiresAt);
    const expIso = expMs > 0 ? new Date(expMs).toISOString().slice(0, 10) : '';
    const isSubExpired = isTenantSubscriptionExpiredAt(t, nowMs);
    if (isSubExpired || (expIso && expIso <= subExpiryCutoff)) {
      push({
        id: `sub_${t.id}_${expIso || t.subscriptionStatus}`,
        tenantId: t.id,
        tenantName: t.name,
        locationLabel: loc,
        category: 'subscription_expiry',
        severity: isSubExpired ? 'urgent' : 'warning',
        title: isSubExpired ? 'Shop Subscription Expired' : 'Shop Subscription Expiring Soon',
        detail: `${t.subscriptionPlanName || 'Subscription'} · ${isSubExpired ? 'Expired' : `Expires ${expIso}`}`,
        dueDate: expIso || todayIso,
        targetTab: 'subscription',
        recordId: t.id,
      });
    }

    // 2. Overdue customer payments / debts
    for (const d of ds.debts) {
      if (d.status === 'settled' || toSafeNum(d.balance) <= 0) continue;
      const due = normalizeIsoDateOnly(d.dueDate);
      if (due && due <= todayIso) {
        push({
          id: `debt_${t.id}_${d.id}`,
          tenantId: t.id,
          tenantName: t.name,
          locationLabel: loc,
          category: 'overdue_payment',
          severity: due < todayIso ? 'urgent' : 'warning',
          title: `Overdue Payment: ${d.customerName}`,
          detail: `Balance ${t.currency} ${Math.round(d.balance).toLocaleString()} · Due ${due}`,
          dueDate: due,
          targetTab: 'debts',
          recordId: d.id,
        });
      }
    }

    // 3. Low stock & Expiring products
    for (const p of ds.products) {
      const qty = toSafeNum(p.stockQuantity);
      const lowThreshold = Math.max(0, Number(p.lowStockThreshold) || 0);
      if (lowThreshold > 0 && qty <= lowThreshold) {
        push({
          id: `lowstock_${t.id}_${p.id}`,
          tenantId: t.id,
          tenantName: t.name,
          locationLabel: loc,
          category: 'low_stock',
          severity: qty === 0 ? 'urgent' : 'warning',
          title: qty === 0 ? `Out of Stock: ${p.name}` : `Low Stock: ${p.name}`,
          detail: `Remaining ${qty} ${p.unit || 'pcs'} (threshold ${lowThreshold})`,
          dueDate: todayIso,
          targetTab: isPharm ? 'pharmacy_inventory' : 'inventory',
          recordId: p.id,
        });
      }
      const exp = normalizeIsoDateOnly(p.expiryDate);
      if (qty > 0 && exp && exp <= stockExpiryCutoff) {
        push({
          id: `exp_${t.id}_${p.id}_${exp}`,
          tenantId: t.id,
          tenantName: t.name,
          locationLabel: loc,
          category: 'expiring_product',
          severity: exp < todayIso ? 'urgent' : 'warning',
          title: exp < todayIso ? `Expired Product: ${p.name}` : `Expiring Product: ${p.name}`,
          detail: `${qty} ${p.unit || 'pcs'} · Exp ${exp}`,
          dueDate: exp,
          targetTab: isPharm ? 'pharmacy_inventory' : 'inventory',
          recordId: p.id,
        });
      }
    }

    // 4. Pending sales approvals (Pharmacy)
    if (isPharm) {
      for (const s of ds.sales) {
        if (s.approvalRequired === true && s.approvalStatus === 'pending_approval') {
          const saleDate = normalizeIsoDateOnly(s.saleDate) || todayIso;
          push({
            id: `approval_${t.id}_${s.id}`,
            tenantId: t.id,
            tenantName: t.name,
            locationLabel: loc,
            category: 'pending_approval',
            severity: 'warning',
            title: `Pending Sale Approval: ${s.receiptNumber}`,
            detail: `${s.customerName || 'Walk-in'} · ${t.currency} ${Math.round(toSafeNum(s.totalAmount)).toLocaleString()}`,
            dueDate: saleDate,
            targetTab: 'pharmacy_approvals',
            recordId: s.id,
          });
        }
      }
    } else {
      // 5. Overdue customer follow-ups
      for (const fu of ds.followUps) {
        const eff = resolveFollowUpEffectiveStatus(fu, todayIso);
        if (eff === 'overdue' || eff === 'due_today') {
          push({
            id: `fu_${t.id}_${fu.id}`,
            tenantId: t.id,
            tenantName: t.name,
            locationLabel: loc,
            category: 'overdue_followup',
            severity: eff === 'overdue' ? 'urgent' : 'warning',
            title: `${eff === 'overdue' ? 'Overdue' : 'Due'} Follow-Up: ${fu.customerName}`,
            detail: fu.reason || 'Customer check-in scheduled',
            dueDate: normalizeIsoDateOnly(fu.dueDate) || todayIso,
            targetTab: 'followups',
            recordId: fu.id,
          });
        }
      }

      // 6. Patient dosage reminders
      const dueDosages = getActionableDosageReminders(ds.dosageFollowUps, t.name, todayIso);
      for (const item of dueDosages) {
        push({
          id: `dosage_${t.id}_${item.dosageId}_${item.eventKey}`,
          tenantId: t.id,
          tenantName: t.name,
          locationLabel: loc,
          category: 'dosage_reminder',
          severity: item.liveStatus === 'overdue' ? 'urgent' : 'warning',
          title: `Dosage Reminder: ${item.dosage.patientName}`,
          detail: `${item.dosage.productName} · Day ${item.dayOffset} (${item.dueDate})`,
          dueDate: item.dueDate,
          targetTab: 'followups',
          recordId: item.dosageId,
        });
      }
    }
  }

  const sevRank = { urgent: 0, warning: 1, info: 2 };
  return notifications.sort(
    (a, b) => sevRank[a.severity] - sevRank[b.severity] || a.dueDate.localeCompare(b.dueDate)
  );
}

/**
 * Computes cross-shop employee directory & sales performance grouped by employee userId/email.
 */
export function computeMultiShopEmployeePerformance(
  datasets: TenantOperationalDataset[],
  periodFrom?: string,
  periodTo?: string
): EmployeeCrossShopPerformanceRow[] {
  const byKey = new Map<string, EmployeeCrossShopPerformanceRow>();

  for (const ds of datasets) {
    const loc = getShopLocationLabel(ds.tenant);
    const salesByUid = new Map<string, { count: number; revenue: number }>();
    const seenSales = new Set<string>();

    for (const s of ds.sales) {
      if (!s.id || seenSales.has(s.id)) continue;
      seenSales.add(s.id);
      if (isSaleExcludedFromCapital(s)) continue;
      if (s.approvalRequired === true && s.approvalStatus === 'pending_approval') continue;
      if ((periodFrom || periodTo) && !inDateRange(s.saleDate, periodFrom || '', periodTo || '')) {
        continue;
      }
      const uid = s.soldByUid || '';
      if (!uid) continue;
      const prev = salesByUid.get(uid) || { count: 0, revenue: 0 };
      const netRev = Math.max(0, toSafeNum(s.totalAmount) - toSafeNum(s.refundAmount));
      salesByUid.set(uid, {
        count: prev.count + 1,
        revenue: roundMoney(prev.revenue + netRev),
      });
    }

    for (const emp of ds.employees) {
      const empKey = (emp.userId || emp.email || emp.id).toLowerCase();
      const perf = salesByUid.get(emp.userId) || { count: 0, revenue: 0 };
      let row = byKey.get(empKey);
      if (!row) {
        row = {
          employeeKey: empKey,
          userId: emp.userId,
          fullName: emp.fullName,
          email: emp.email,
          phone: emp.phone || '',
          shopCount: 0,
          activeShopCount: 0,
          shops: [],
          totalSalesCount: 0,
          totalSalesRevenue: 0,
        };
        byKey.set(empKey, row);
      }
      row.shopCount += 1;
      if (emp.isActive && emp.status !== 'suspended') {
        row.activeShopCount += 1;
      }
      row.totalSalesCount += perf.count;
      row.totalSalesRevenue = roundMoney(row.totalSalesRevenue + perf.revenue);
      row.shops.push({
        tenantId: ds.tenant.id,
        shopName: ds.tenant.name,
        locationLabel: loc,
        role: emp.role,
        isActive: Boolean(emp.isActive && emp.status !== 'suspended'),
        salesCount: perf.count,
        salesRevenue: perf.revenue,
        employee: emp,
      });
    }
  }

  return Array.from(byKey.values()).sort(
    (a, b) => b.totalSalesRevenue - a.totalSalesRevenue || a.fullName.localeCompare(b.fullName)
  );
}

/**
 * Groups all platform shops and subscription payments by Shop Owner for System Admin,
 * strictly separating revenue per shop from consolidated revenue per owner.
 */
export function computeAdminOwnerSubscriptionSummary(
  tenants: Tenant[],
  payments: SubscriptionPayment[],
  plans: SubscriptionPlan[],
  nowMs: number = Date.now()
): {
  totalOwners: number;
  totalShops: number;
  totalConfirmedPlatformRevenue: number;
  totalOutstandingPlatformBalance: number;
  groups: AdminOwnerSubscriptionGroup[];
} {
  const byOwner = new Map<string, Tenant[]>();
  for (const t of tenants) {
    const key = t.ownerId || 'unassigned';
    const list = byOwner.get(key) || [];
    list.push(t);
    byOwner.set(key, list);
  }

  const paysByTenant = new Map<string, SubscriptionPayment[]>();
  for (const p of payments) {
    const list = paysByTenant.get(p.tenantId) || [];
    list.push(p);
    paysByTenant.set(p.tenantId, list);
  }

  const groups: AdminOwnerSubscriptionGroup[] = [];
  let totalConfirmedPlatformRevenue = 0;
  let totalOutstandingPlatformBalance = 0;

  for (const [ownerId, ownerTenants] of byOwner.entries()) {
    const first = ownerTenants[0];
    let activeShops = 0;
    let expiredShops = 0;
    let pendingPaymentsCount = 0;
    let monthlyEquivalentCharge = 0;
    let totalConfirmedRevenue = 0;
    let outstandingBalance = 0;

    const shopItems: AdminOwnerSubscriptionGroup['shops'] = [];

    for (const t of ownerTenants) {
      const pricing = resolvePerShopPlanPricing(t, plans);
      const isExpired = isTenantSubscriptionExpiredAt(t, nowMs);
      const expMs = parseTimestampToMs(t.subscriptionExpiresAt);
      const tPays = paysByTenant.get(t.id) || [];
      const confirmedRev = roundMoney(
        tPays.filter((p) => p.status === 'approved').reduce((s, p) => s + toSafeNum(p.amount), 0)
      );
      const pendingPays = tPays.filter((p) => p.status === 'pending');
      const pendingAmt = roundMoney(pendingPays.reduce((s, p) => s + toSafeNum(p.amount), 0));
      const shopOutstanding =
        isExpired || t.subscriptionStatus === 'suspended'
          ? pendingPays.length > 0
            ? pendingAmt
            : pricing.effectivePrice
          : pendingPays.length > 0
            ? pendingAmt
            : 0;

      if (isExpired) expiredShops += 1;
      else activeShops += 1;

      pendingPaymentsCount += pendingPays.length;
      monthlyEquivalentCharge += roundMoney((pricing.effectivePrice / Math.max(1, pricing.plan.durationDays)) * 30);
      totalConfirmedRevenue += confirmedRev;
      outstandingBalance += shopOutstanding;

      shopItems.push({
        tenantId: t.id,
        shopName: t.name,
        businessType: t.businessType,
        locationLabel: getShopLocationLabel(t),
        shopStatus: getShopEffectiveStatus(t),
        planId: t.subscriptionPlanId || pricing.plan.id,
        planName: t.subscriptionPlanName || pricing.plan.name,
        planPrice: pricing.effectivePrice,
        discountAmount: pricing.discountAmount,
        subscriptionStatus: t.subscriptionStatus,
        isExpired,
        expiryDateIso: expMs > 0 ? new Date(expMs).toISOString().slice(0, 10) : '',
        confirmedRevenue: confirmedRev,
        pendingAmount: pendingAmt,
        outstandingBalance: roundMoney(shopOutstanding),
      });
    }

    totalConfirmedPlatformRevenue += totalConfirmedRevenue;
    totalOutstandingPlatformBalance += outstandingBalance;

    groups.push({
      ownerId,
      ownerName: first?.ownerName || 'Shop Owner',
      ownerEmail: first?.ownerEmail || first?.email || '',
      totalShops: ownerTenants.length,
      activeShops,
      expiredShops,
      pendingPaymentsCount,
      monthlyEquivalentCharge: roundMoney(monthlyEquivalentCharge),
      totalConfirmedRevenue: roundMoney(totalConfirmedRevenue),
      outstandingBalance: roundMoney(outstandingBalance),
      shops: shopItems,
    });
  }

  groups.sort((a, b) => b.totalShops - a.totalShops || b.totalConfirmedRevenue - a.totalConfirmedRevenue);

  return {
    totalOwners: groups.length,
    totalShops: tenants.length,
    totalConfirmedPlatformRevenue: roundMoney(totalConfirmedPlatformRevenue),
    totalOutstandingPlatformBalance: roundMoney(totalOutstandingPlatformBalance),
    groups,
  };
}
