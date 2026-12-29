import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Calendar,
  Clock,
  CreditCard,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Sunrise,
  Sun,
  Moon,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { daysUntil, formatDateTime, formatMoney, todayIsoDate } from '../lib/format';
import type {
  AuditLog,
  Customer,
  Debt,
  DebtPayment,
  Expense,
  PlatformNotification,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  Tenant,
} from '../types/erp';

type DateRangePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

interface DashboardViewProps {
  tenant: Tenant;
  userDisplayName: string;
  canViewAdminFinancials: boolean;
  products: Product[];
  productCosts: ProductCost[];
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  customers: Customer[];
  auditLogs?: AuditLog[];
  notifications: PlatformNotification[];
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
}

function getEatClockParts(now: Date) {
  const timeStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Dar_es_Salaam',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now);
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Dar_es_Salaam',
    weekday: 'long',
  }).format(now);
  const dateStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Dar_es_Salaam',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  const hour24 = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Dar_es_Salaam',
      hour: '2-digit',
      hour12: false,
    }).format(now)
  );
  const greeting = hour24 < 12 ? 'Good morning' : hour24 < 17 ? 'Good afternoon' : 'Good evening';
  return { timeStr, weekday, dateStr, greeting, hour24 };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  tenant,
  userDisplayName,
  canViewAdminFinancials,
  products,
  productCosts,
  sales,
  saleFinancials,
  expenses,
  debts,
  debtPayments,
  customers,
  auditLogs = [],
  notifications,
  loading,
  onRefresh,
  onNavigate,
}) => {
  const [preset, setPreset] = useState<DateRangePreset>('month');
  const [now, setNow] = useState(() => new Date());
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [customTo, setCustomTo] = useState(todayIsoDate);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clock = useMemo(() => getEatClockParts(now), [now]);

  const dateBounds = useMemo(() => {
    const current = new Date();
    const to = todayIsoDate();
    if (preset === 'today') return { from: to, to };
    if (preset === 'week') {
      const d = new Date(current);
      d.setDate(d.getDate() - 6);
      return { from: d.toISOString().slice(0, 10), to };
    }
    if (preset === 'month') {
      return {
        from: `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-01`,
        to,
      };
    }
    if (preset === 'year') {
      return { from: `${current.getFullYear()}-01-01`, to };
    }
    return { from: customFrom, to: customTo };
  }, [preset, customFrom, customTo]);

  const costMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of productCosts) map[c.productId] = c.buyingPrice;
    return map;
  }, [productCosts]);

  const saleFinMap = useMemo(() => {
    const map: Record<string, SaleFinancial> = {};
    for (const sf of saleFinancials) map[sf.saleId] = sf;
    return map;
  }, [saleFinancials]);

  const filteredSales = useMemo(
    () =>
      sales.filter(
        (s) =>
          s.status !== 'cancelled' &&
          s.saleDate >= dateBounds.from &&
          s.saleDate <= dateBounds.to
      ),
    [sales, dateBounds]
  );

  // Strictly active operating expenses ONLY (excludes voided and Akiba/Savings)
  const filteredExpenses = useMemo(
    () =>
      expenses.filter(
        (e) =>
          e.status !== 'voided' &&
          e.expenseDate >= dateBounds.from &&
          e.expenseDate <= dateBounds.to
      ),
    [expenses, dateBounds]
  );

  // Exclude mirrored 'sale_payment' entries to avoid double-counting with sale.amountPaid;
  // honor explicit historical paidDate when present (for imported debt repayments & advances).
  const filteredDebtPayments = useMemo(
    () =>
      debtPayments.filter((p) => {
        if (p.source === 'sale_payment') return false;
        const dt =
          p.paidDate ||
          (p.createdAt?.toDate ? p.createdAt.toDate().toISOString().slice(0, 10) : '');
        return !dt || (dt >= dateBounds.from && dt <= dateBounds.to);
      }),
    [debtPayments, dateBounds]
  );

  const kpis = useMemo(() => {
    const totalSales = filteredSales.reduce((a, s) => a + s.totalAmount, 0);
    const salesPaidReceived = filteredSales.reduce((a, s) => a + s.amountPaid, 0);
    const debtCollected = filteredDebtPayments.reduce((a, p) => a + p.amount, 0);
    const paymentsReceived = salesPaidReceived + debtCollected;
    const totalExpenses = filteredExpenses.reduce((a, e) => a + e.amount, 0);

    let totalCogs = 0;
    let availableStockValue = 0;
    if (canViewAdminFinancials) {
      for (const s of filteredSales) {
        const fin = saleFinMap[s.id];
        totalCogs += fin ? fin.totalCost : s.costOfGoods;
      }
      availableStockValue = products.reduce((acc, p) => {
        const buy = costMap[p.id] ?? p.purchasePrice ?? 0;
        return acc + buy * p.stockQuantity;
      }, 0);
    }

    const grossProfit = totalSales - totalCogs;
    const netAfterExpenses = grossProfit - totalExpenses;
    const outstandingDebts = debts
      .filter((d) => d.status !== 'settled')
      .reduce((a, d) => a + d.balance, 0);

    const lowStock = products.filter((p) => p.stockQuantity <= p.lowStockThreshold);
    const inStockCount = products.filter((p) => p.stockQuantity > 0).length;
    const totalUnits = products.reduce((a, p) => a + p.stockQuantity, 0);
    const ninetyDays = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const expiringSoon = products.filter(
      (p) => p.expiryDate && p.expiryDate.length >= 8 && p.expiryDate <= ninetyDays
    );

    const activeCustomers = customers.filter((c) => !c.archived);
    const existingCustomersCount = activeCustomers.filter(
      (c) => (c.customerType || 'existing') === 'existing'
    ).length;
    const potentialCustomersCount = activeCustomers.filter(
      (c) => c.customerType === 'potential'
    ).length;

    return {
      totalSales,
      paymentsReceived,
      salesPaidReceived,
      debtCollected,
      totalExpenses,
      grossProfit,
      netAfterExpenses,
      outstandingDebts,
      availableStockValue,
      openDebtCount: debts.filter((d) => d.status !== 'settled').length,
      lowStock,
      expiringSoon,
      inStockCount,
      totalUnits,
      salesCount: filteredSales.length,
      totalCustomers: activeCustomers.length,
      existingCustomersCount,
      potentialCustomersCount,
    };
  }, [
    filteredSales,
    filteredDebtPayments,
    filteredExpenses,
    canViewAdminFinancials,
    saleFinMap,
    costMap,
    products,
    debts,
    customers,
  ]);

  const trendData = useMemo(() => {
    const map: Record<string, { date: string; sales: number; expenses: number; profit: number }> = {};
    for (const s of filteredSales) {
      const key = s.saleDate || 'Unknown';
      if (!map[key]) map[key] = { date: key, sales: 0, expenses: 0, profit: 0 };
      map[key].sales += s.totalAmount;
      if (canViewAdminFinancials) {
        const fin = saleFinMap[s.id];
        const cost = fin ? fin.totalCost : s.costOfGoods;
        map[key].profit += s.totalAmount - cost;
      }
    }
    for (const e of filteredExpenses) {
      const key = e.expenseDate || 'Unknown';
      if (!map[key]) map[key] = { date: key, sales: 0, expenses: 0, profit: 0 };
      map[key].expenses += e.amount;
    }
    return Object.values(map).sort((a, b) => a.date.localeCompare(b.date)).slice(-31);
  }, [filteredSales, filteredExpenses, canViewAdminFinancials, saleFinMap]);

  const expenseChartData = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of filteredExpenses) {
      map[e.category] = (map[e.category] || 0) + e.amount;
    }
    return Object.entries(map)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 7);
  }, [filteredExpenses]);

  const cur = tenant.currency || 'TZS';
  const daysLeft = daysUntil(tenant.subscriptionExpiresAt);
  const startIso = tenant.subscriptionStartAt?.toDate
    ? tenant.subscriptionStartAt.toDate().toISOString().slice(0, 10)
    : null;
  const expiryIso = tenant.subscriptionExpiresAt?.toDate
    ? tenant.subscriptionExpiresAt.toDate().toISOString().slice(0, 10)
    : '—';
  const isSubExpiredOrSuspended =
    tenant.subscriptionStatus === 'expired' ||
    tenant.subscriptionStatus === 'suspended' ||
    daysLeft <= 0;
  const isSubExpiringSoon = !isSubExpiredOrSuspended && daysLeft <= 14;
  const subStatusLabel =
    tenant.subscriptionStatus === 'suspended'
      ? 'Suspended'
      : isSubExpiredOrSuspended
        ? 'Expired'
        : tenant.subscriptionStatus === 'trial'
          ? '14-Day Free Trial'
          : isSubExpiringSoon
            ? 'Expiring Soon'
            : 'Active Subscription';

  return (
    <div className="space-y-5 animate-erp-in">
      {/* Always-Visible Subscription Status & Expiry Strip */}
      <div
        className={`rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
          isSubExpiredOrSuspended
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70'
            : isSubExpiringSoon || tenant.subscriptionStatus === 'trial'
              ? 'bg-[#FDF3E3] dark:bg-amber-950/35 border-[#F3C98B] dark:border-amber-800/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3 text-[13px]">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              isSubExpiredOrSuspended
                ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300'
                : isSubExpiringSoon || tenant.subscriptionStatus === 'trial'
                  ? 'bg-amber-100 dark:bg-amber-900/50 text-[#B45309] dark:text-amber-300'
                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {isSubExpiredOrSuspended || isSubExpiringSoon ? (
              <Clock className="w-4 h-4" />
            ) : (
              <CreditCard className="w-4 h-4" />
            )}
          </div>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span
                className={`text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
                  isSubExpiredOrSuspended
                    ? 'bg-rose-600 text-white'
                    : isSubExpiringSoon || tenant.subscriptionStatus === 'trial'
                      ? 'bg-amber-600 text-white'
                      : 'bg-emerald-600 text-white'
                }`}
              >
                {subStatusLabel}
              </span>
              <span className="font-bold text-slate-900 dark:text-white">
                {tenant.subscriptionPlanName || '14-Day Free Trial'}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono-num text-xs text-slate-700 dark:text-slate-300">
                Expires <strong>{expiryIso}</strong> ({daysLeft <= 0 ? '0 days left' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`})
              </span>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400">
              {isSubExpiredOrSuspended
                ? 'Select a subscription package and submit payment proof for System Admin verification to restore full access.'
                : isSubExpiringSoon || tenant.subscriptionStatus === 'trial'
                  ? 'Choose a 1 Month, 3 Months, 6 Months, or 1 Year package anytime before expiry to avoid interruption.'
                  : startIso
                    ? `Active period started ${startIso}. Manage packages or renew early without losing remaining days.`
                    : 'Your shop subscription is active. Manage packages or renew early anytime.'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('subscription')}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#162C6B] hover:bg-[#0F265C] rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap shadow-xs"
        >
          {isSubExpiredOrSuspended || isSubExpiringSoon ? 'Renew / Packages' : 'Packages & Billing'}
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Executive Navy-to-Ocean-Blue Gradient Hero Banner */}
      <section className="rounded-[20px] bg-[linear-gradient(110deg,#0A1D4D_0%,#112F74_48%,#1465A8_100%)] text-white px-6 py-6 sm:px-8 sm:py-7 shadow-[0_14px_32px_-14px_rgba(10,29,77,0.42)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-sky-200/85">
              Performance Overview
            </div>
            <h1 className="text-2xl sm:text-[32px] font-display font-extrabold tracking-tight flex items-center gap-3 leading-tight">
              {clock.hour24 < 12 ? (
                <Sunrise className="w-7 h-7 text-sky-300 shrink-0" />
              ) : clock.hour24 < 18 ? (
                <Sun className="w-7 h-7 text-amber-300 shrink-0" />
              ) : (
                <Moon className="w-7 h-7 text-sky-200 shrink-0" />
              )}
              <span>
                {clock.greeting}, {userDisplayName}
              </span>
            </h1>
            <p className="text-[13.5px] text-sky-100/85 max-w-2xl">
              {canViewAdminFinancials
                ? 'Sales, profit, debts, payments and stock — every figure calculated from saved records.'
                : 'Sales, debts, payments and stock — every figure calculated from saved records.'}
            </p>
          </div>

          <div className="flex flex-col sm:items-end gap-3.5 shrink-0">
            {/* Live East Africa Time (EAT) Clock Capsule */}
            <div className="bg-white/10 border border-white/20 backdrop-blur-md rounded-2xl px-5 py-3 flex items-center gap-5">
              <div className="text-right">
                <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-sky-200/85 justify-end">
                  <Clock className="w-3.5 h-3.5" />
                  EAT
                </div>
                <div className="text-[20px] font-kpi-num font-extrabold tracking-tight text-white leading-tight mt-0.5">
                  {clock.timeStr}
                </div>
              </div>
              <div className="h-9 w-px bg-white/20" />
              <div className="text-xs leading-snug">
                <div className="flex items-center gap-1.5 text-[13px] font-bold text-white">
                  <Calendar className="w-3.5 h-3.5 text-sky-200" />
                  {clock.weekday}
                </div>
                <div className="text-[12px] text-sky-100/85 mt-0.5">{clock.dateStr}</div>
              </div>
            </div>

            {/* Hero Primary Actions (Exact 2-button alignment below clock) */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-[13.5px] font-bold text-[#0F265C] bg-white hover:bg-slate-50 rounded-xl shadow-xs transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                New sale
              </button>
              <button
                type="button"
                onClick={() => onNavigate('expenses')}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-[13.5px] font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/30 rounded-xl transition-colors whitespace-nowrap"
              >
                <Wallet className="w-4 h-4" />
                Add expense
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Period Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['today', 'Today'],
              ['week', 'This week'],
              ['month', 'This month'],
              ['year', 'This year'],
              ['custom', 'Custom'],
            ] as Array<[DateRangePreset, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`px-4 py-2 text-[13px] rounded-xl transition-colors whitespace-nowrap ${
                preset === key
                  ? 'bg-[#162C6B] text-white font-semibold shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-medium border border-slate-200/90 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}

          {preset === 'custom' && (
            <div className="flex items-center gap-2 text-xs ml-1">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-[13px] font-kpi-num text-slate-500 dark:text-slate-400">
          <span>
            {dateBounds.from} → {dateBounds.to}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh records"
            aria-label="Refresh dashboard data"
            className="p-1.5 text-slate-400 hover:text-[#162C6B] dark:hover:text-sky-400 rounded-lg hover:bg-white dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Platform Announcements */}
      {notifications.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Bell className="w-4 h-4 text-sky-600" />
            Platform Announcements
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {notifications.slice(0, 3).map((n) => (
              <div key={n.id} className="pt-2 first:pt-0 flex items-start justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{n.title}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{n.message}</p>
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    n.severity === 'urgent'
                      ? 'text-red-600'
                      : n.severity === 'warning'
                        ? 'text-amber-600'
                        : 'text-slate-500'
                  }`}
                >
                  {n.severity === 'urgent' ? 'Urgent' : n.severity === 'warning' ? 'Notice' : 'Info'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6 Primary KPI Cards (Matches Reference Screenshot 3x2 Layout — with Skeleton Loader on Initial Load) */}
      {loading && sales.length === 0 && products.length === 0 && customers.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 animate-pulse space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-3 w-28 bg-slate-200 dark:bg-slate-700 rounded" />
                <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800" />
              </div>
              <div className="h-8 w-44 bg-slate-200 dark:bg-slate-700 rounded-lg" />
              <div className="h-3 w-36 bg-slate-100 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
      ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* 1. TOTAL SALES (Deep Navy-to-Ocean-Blue Featured Card) */}
        <div className="rounded-2xl bg-[linear-gradient(125deg,#0B1F52_0%,#123175_55%,#1465A8_100%)] text-white p-6 shadow-[0_10px_24px_-12px_rgba(11,31,82,0.45)] erp-card-hover">
          <div className="flex items-start justify-between gap-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-sky-200/85">
              Total Sales
            </div>
            <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5 text-white" />
            </div>
          </div>
          <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-white">
            {formatMoney(kpis.totalSales, cur)}
          </div>
          <div className="mt-3 text-[12.5px] text-sky-100/80">
            {kpis.salesCount} {kpis.salesCount === 1 ? 'transaction' : 'transactions'} in this period
          </div>
        </div>

        {/* 2. TOTAL PROFIT (Admin/Owner ONLY — Sky-Blue Highlight Border & Mint Icon Box) */}
        {canViewAdminFinancials ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-[#7DD3FC] dark:border-sky-700/70 p-6 shadow-[0_4px_16px_-8px_rgba(14,165,233,0.2)] erp-card-hover">
            <div className="flex items-start justify-between gap-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
                Total Profit
              </div>
              <div className="w-11 h-11 rounded-xl bg-[#EBF9F1] dark:bg-emerald-950/50 flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5 text-[#16A34A] dark:text-emerald-400" />
              </div>
            </div>
            <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
              {formatMoney(kpis.grossProfit, cur)}
            </div>
            <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
              Net after expenses:{' '}
              <span
                className={`font-kpi-num font-semibold ${
                  kpis.netAfterExpenses >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {formatMoney(kpis.netAfterExpenses, cur)}
              </span>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-[#7DD3FC] dark:border-sky-800/60 p-6 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover">
            <div className="flex items-start justify-between gap-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
                Active Customers
              </div>
              <div className="w-11 h-11 rounded-xl bg-[#EBF5FF] dark:bg-sky-950/50 flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5 text-[#0284C7] dark:text-sky-400" />
              </div>
            </div>
            <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
              {customers.filter((c) => !c.archived).length}
            </div>
            <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
              Registered customers in this shop
            </div>
          </div>
        )}

        {/* 3. OUTSTANDING DEBTS */}
        <div
          onClick={() => onNavigate('debts')}
          className="cursor-pointer rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
              Outstanding Debts
            </div>
            <div className="w-11 h-11 rounded-xl bg-[#FEF5E7] dark:bg-amber-950/50 flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5 text-[#D97706] dark:text-amber-400" />
            </div>
          </div>
          <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
            {formatMoney(kpis.outstandingDebts, cur)}
          </div>
          <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
            Owed by customers, not yet received
          </div>
        </div>

        {/* 4. PAYMENTS RECEIVED */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover">
          <div className="flex items-start justify-between gap-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
              Payments Received
            </div>
            <div className="w-11 h-11 rounded-xl bg-[#EBF5FF] dark:bg-sky-950/50 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5 text-[#0284C7] dark:text-sky-400" />
            </div>
          </div>
          <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
            {formatMoney(kpis.paymentsReceived, cur)}
          </div>
          <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
            Cash &amp; transfers collected (sales + debt repayments)
          </div>
        </div>

        {/* 5. TOTAL EXPENSES */}
        <div
          onClick={() => onNavigate('expenses')}
          className="cursor-pointer rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
              Total Expenses
            </div>
            <div className="w-11 h-11 rounded-xl bg-[#FEF3E6] dark:bg-amber-950/50 flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5 text-[#D97706] dark:text-amber-400" />
            </div>
          </div>
          <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
            {formatMoney(kpis.totalExpenses, cur)}
          </div>
          <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
            {filteredExpenses.length} operating {filteredExpenses.length === 1 ? 'expense' : 'expenses'} in period
          </div>
        </div>

        {/* 6. AVAILABLE STOCK VALUE (Admin/Owner ONLY) OR CATALOG STOCK STATUS (Staff) */}
        {canViewAdminFinancials ? (
          <div
            onClick={() => onNavigate('inventory')}
            className="cursor-pointer rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
                Available Stock Value
              </div>
              <div className="w-11 h-11 rounded-xl bg-[#EBF7FA] dark:bg-cyan-950/50 flex items-center justify-center shrink-0">
                <Package className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
              </div>
            </div>
            <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
              {formatMoney(kpis.availableStockValue, cur)}
            </div>
            <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
              {kpis.totalUnits.toLocaleString()} units across {products.length} products
            </div>
          </div>
        ) : (
          <div
            onClick={() => onNavigate('inventory')}
            className="cursor-pointer rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
                Available Stock Items
              </div>
              <div className="w-11 h-11 rounded-xl bg-[#EBF7FA] dark:bg-cyan-950/50 flex items-center justify-center shrink-0">
                <Package className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
              </div>
            </div>
            <div className="mt-2 text-[26px] sm:text-[28px] font-kpi-num font-extrabold tracking-tight text-[#0F172A] dark:text-white">
              {kpis.inStockCount} / {products.length}
            </div>
            <div className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400">
              {kpis.lowStock.length} low stock · {kpis.expiringSoon.length} expiring soon
            </div>
          </div>
        )}
      </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Revenue vs Operating Expenses
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Daily recorded performance in {cur}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
            >
              Open reports
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {trendData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-6">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                No financial records in this period
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Record your first sale or operating expense to populate live charts.
              </p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={64} />
                  <Tooltip
                    formatter={(val: unknown) => formatMoney(Number(val || 0), cur)}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="sales"
                    name="Sales"
                    stroke="#132B67"
                    fill="#dbeafe"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="expenses"
                    name="Expenses"
                    stroke="#dc2626"
                    fill="#fee2e2"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Expenses by Category
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Top operating cost drivers in selected window
            </p>
          </div>
          {expenseChartData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-6">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                No operating expenses logged
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Log expenses to monitor spending categories.
              </p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={expenseChartData} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis dataKey="category" type="category" width={88} tick={{ fontSize: 11, fill: '#334155' }} />
                  <Tooltip
                    formatter={(val: unknown) => formatMoney(Number(val || 0), cur)}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="amount" name="Amount" fill="#132B67" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Split: Recent Sales & Stock Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Sales Transactions
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
            >
              View all sales
            </button>
          </div>
          {filteredSales.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No sales recorded in the selected date range yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50">
                    <th className="px-5 py-2.5">Receipt</th>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                    <th className="px-5 py-2.5 text-right">Payment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredSales.slice(0, 8).map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3 font-mono-num text-xs font-semibold text-slate-900 dark:text-white">
                        {s.receiptNumber}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 truncate max-w-[160px]">
                        {s.customerName}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                        {s.saleDate}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white">
                        {formatMoney(s.totalAmount, cur)}
                      </td>
                      <td className="px-5 py-3 text-right text-xs font-semibold">
                        <span
                          className={
                            s.paymentStatus === 'paid'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : s.paymentStatus === 'partial'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {s.paymentStatus === 'paid'
                            ? 'Paid'
                            : s.paymentStatus === 'partial'
                              ? 'Partial'
                              : 'Unpaid'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Low-Stock &amp; Expiry Watchlist
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
            >
              Manage products
            </button>
          </div>
          {kpis.lowStock.length === 0 && kpis.expiringSoon.length === 0 ? (
            <div className="p-8 text-center">
              <Package className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300 mt-2">
                Inventory health is nominal
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                All products are above reorder thresholds and outside the 90-day expiry window.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {kpis.lowStock.slice(0, 6).map((p) => (
                <div key={`low-${p.id}`} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {p.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      SKU {p.sku} · Reorder at {p.lowStockThreshold} {p.unit}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-mono-num font-semibold text-red-600 dark:text-red-400">
                      {p.stockQuantity} {p.unit}
                    </div>
                    <div className="text-xs text-red-600 dark:text-red-400">Low stock</div>
                  </div>
                </div>
              ))}
              {kpis.expiringSoon.slice(0, 5).map((p) => (
                <div key={`exp-${p.id}`} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {p.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Stock: {p.stockQuantity} {p.unit}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono-num font-semibold text-amber-700 dark:text-amber-400">
                      Exp {p.expiryDate}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Profit Trend Chart (Owner / Admin Only) + Customer Stats & Recent Activities */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {canViewAdminFinancials && (
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Gross Profit Trend (Admin)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Daily gross profit calculated from historical buying cost snapshots
                </p>
              </div>
              <span className="text-xs font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                {formatMoney(kpis.grossProfit, cur)}
              </span>
            </div>
            {trendData.length === 0 ? (
              <div className="h-56 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                No profit data in selected date window.
              </div>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendData} margin={{ top: 6, right: 8, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} width={56} />
                    <Tooltip
                      formatter={(val: unknown) => formatMoney(Number(val || 0), cur)}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #cbd5e1',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="profit" name="Gross Profit" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        <div
          className={`${
            canViewAdminFinancials ? 'lg:col-span-6' : 'lg:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4`}
        >
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Customer Statistics &amp; Recent Activities
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('customers')}
                className="text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
              >
                Open customers
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 mb-4">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 p-3">
                <div className="text-[10px] font-bold uppercase text-slate-500">Total Customers</div>
                <div className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                  {kpis.totalCustomers}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/60 p-3">
                <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Existing</div>
                <div className="text-lg font-extrabold font-mono-num text-emerald-800 dark:text-emerald-300 mt-0.5">
                  {kpis.existingCustomersCount}
                </div>
              </div>
              <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800/60 p-3">
                <div className="text-[10px] font-bold uppercase text-sky-700 dark:text-sky-400">Potential</div>
                <div className="text-lg font-extrabold font-mono-num text-sky-800 dark:text-sky-300 mt-0.5">
                  {kpis.potentialCustomersCount}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Recent Activities
                </span>
                {auditLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('audit')}
                    className="text-[11px] font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
                  >
                    Audit Trail
                  </button>
                )}
              </div>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  Activity history updates automatically as sales, expenses, stock, and payments are recorded.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-44 overflow-y-auto">
                  {auditLogs.slice(0, 6).map((log) => (
                    <div key={log.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {log.summary}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {log.actorName || log.actorEmail} · {log.action.replace(/_/g, ' ')}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono-num text-slate-400 shrink-0">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
