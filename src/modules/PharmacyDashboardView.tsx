import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Calendar,
  Clock,
  CreditCard,
  Globe,
  Package,
  ShoppingBag,
  ShoppingCart,
  Store,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '../contexts/LanguageContext';
import { formatMoney, todayIsoDate } from '../lib/format';
import type {
  Customer,
  CustomerOrder,
  Expense,
  Product,
  Sale,
  Tenant,
} from '../types/erp';

interface PharmacyDashboardViewProps {
  mode: 'home' | 'dashboard';
  tenant: Tenant;
  sales: Sale[];
  orders: CustomerOrder[];
  products: Product[];
  customers: Customer[];
  expenses: Expense[];
  onNavigate: (tab: string) => void;
}

type PeriodPreset = 'today' | 'week' | 'month' | 'year' | 'custom';

const PAYMENT_COLORS = ['#0F265C', '#0284C7', '#059669', '#D97706', '#7C3AED', '#64748B'];

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPeriodRange(preset: PeriodPreset, customStart: string, customEnd: string): { start: string; end: string } {
  const now = new Date();
  const today = toDateStr(now);
  if (preset === 'today') return { start: today, end: today };
  if (preset === 'week') {
    const start = new Date(now);
    start.setDate(now.getDate() - 6);
    return { start: toDateStr(start), end: today };
  }
  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { start: toDateStr(start), end: today };
  }
  if (preset === 'year') {
    const start = new Date(now.getFullYear(), 0, 1);
    return { start: toDateStr(start), end: today };
  }
  return {
    start: customStart || today,
    end: customEnd || today,
  };
}

function getSaleDateKey(sale: Sale): string {
  if (sale.saleDate && sale.saleDate.length >= 10) return sale.saleDate.slice(0, 10);
  if (sale.createdAt && typeof sale.createdAt.toDate === 'function') {
    return toDateStr(sale.createdAt.toDate());
  }
  return '';
}

function getOrderDateKey(order: CustomerOrder): string {
  if (order.createdAt && typeof order.createdAt.toDate === 'function') {
    return toDateStr(order.createdAt.toDate());
  }
  return '';
}

export const PharmacyDashboardView: React.FC<PharmacyDashboardViewProps> = ({
  mode,
  tenant,
  sales,
  orders,
  products,
  customers,
  expenses,
  onNavigate,
}) => {
  const { pick } = useLanguage();
  const cur = tenant.currency || 'TZS';
  const today = todayIsoDate();

  const [preset, setPreset] = useState<PeriodPreset>('month');
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);

  const range = useMemo(
    () => getPeriodRange(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const activeSales = useMemo(
    () => sales.filter((s) => s.status !== 'cancelled'),
    [sales]
  );

  const periodSales = useMemo(
    () =>
      activeSales.filter((s) => {
        const d = getSaleDateKey(s);
        return d >= range.start && d <= range.end;
      }),
    [activeSales, range]
  );

  const periodOnlineOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (o.status === 'cancelled') return false;
        const d = getOrderDateKey(o);
        return d >= range.start && d <= range.end;
      }),
    [orders, range]
  );

  // Core KPI metrics — strictly computed from real live Firestore data
  const metrics = useMemo(() => {
    const todaySalesList = activeSales.filter((s) => getSaleDateKey(s) === today);
    const todaysSalesTotal = todaySalesList.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);

    const walkInList = periodSales.filter((s) => !s.orderId);
    const onlineLinkedSales = periodSales.filter((s) => Boolean(s.orderId));

    const walkInTotal = walkInList.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);
    // Count completed/linked online sales + any non-cancelled online orders not yet converted to a sale
    const convertedOrderIds = new Set(onlineLinkedSales.map((s) => s.orderId).filter(Boolean));
    const unconvertedOrders = periodOnlineOrders.filter((o) => !convertedOrderIds.has(o.id));
    const onlineTotal =
      onlineLinkedSales.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0) +
      unconvertedOrders.reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

    const totalSalesAmount = walkInTotal + onlineTotal;
    const totalSalesCount = walkInList.length + onlineLinkedSales.length + unconvertedOrders.length;

    const periodExpenseTotal = expenses
      .filter((e) => e.status !== 'voided' && (e.expenseDate || '') >= range.start && (e.expenseDate || '') <= range.end)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    return {
      todaysSalesTotal,
      todaysSalesCount: todaySalesList.length,
      totalSalesAmount,
      totalSalesCount,
      walkInTotal,
      walkInCount: walkInList.length,
      onlineTotal,
      onlineCount: onlineLinkedSales.length + unconvertedOrders.length,
      periodExpenseTotal,
    };
  }, [activeSales, periodSales, periodOnlineOrders, expenses, today, range]);

  // Inventory & operational alerts
  const alerts = useMemo(() => {
    const nowMs = Date.now();
    const soonMs = nowMs + 90 * 24 * 60 * 60 * 1000;
    let lowStock = 0;
    let outOfStock = 0;
    let expired = 0;
    let nearExpiry = 0;

    for (const p of products) {
      if (p.stockQuantity <= 0) outOfStock++;
      else if (p.stockQuantity <= p.lowStockThreshold) lowStock++;

      if (p.expiryDate) {
        const expMs = Date.parse(p.expiryDate);
        if (!Number.isNaN(expMs)) {
          if (expMs < nowMs) expired++;
          else if (expMs <= soonMs) nearExpiry++;
        }
      }
    }

    const pendingOrders = orders.filter(
      (o) => o.status !== 'completed' && o.status !== 'cancelled'
    ).length;

    return { lowStock, outOfStock, expired, nearExpiry, pendingOrders };
  }, [products, orders]);

  // Trend chart data (grouped by day for <= 31 days or by month for year)
  const trendData = useMemo(() => {
    const groupByMonth = preset === 'year';
    const buckets = new Map<string, { label: string; walkIn: number; online: number }>();

    for (const s of periodSales) {
      const d = getSaleDateKey(s);
      if (!d) continue;
      const key = groupByMonth ? d.slice(0, 7) : d;
      const existing = buckets.get(key) || {
        label: groupByMonth ? key : d.slice(5),
        walkIn: 0,
        online: 0,
      };
      if (s.orderId) existing.online += Number(s.totalAmount) || 0;
      else existing.walkIn += Number(s.totalAmount) || 0;
      buckets.set(key, existing);
    }

    const convertedOrderIds = new Set(periodSales.map((s) => s.orderId).filter(Boolean));
    for (const o of periodOnlineOrders) {
      if (convertedOrderIds.has(o.id)) continue;
      const d = getOrderDateKey(o);
      if (!d) continue;
      const key = groupByMonth ? d.slice(0, 7) : d;
      const existing = buckets.get(key) || {
        label: groupByMonth ? key : d.slice(5),
        walkIn: 0,
        online: 0,
      };
      existing.online += Number(o.totalAmount) || 0;
      buckets.set(key, existing);
    }

    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, val]) => val);
  }, [periodSales, periodOnlineOrders, preset]);

  // Payment method distribution
  const paymentBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of periodSales) {
      const key = (s.paymentMethod || 'cash').replace('_', ' ').toUpperCase();
      map.set(key, (map.get(key) || 0) + (Number(s.totalAmount) || 0));
    }
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [periodSales]);

  // Top medicines in period
  const topMedicines = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const s of periodSales) {
      for (const it of s.items || []) {
        const key = it.productId || it.name;
        const curr = map.get(key) || { name: it.name, qty: 0, revenue: 0 };
        curr.qty += Number(it.qty) || 0;
        curr.revenue += Number(it.total) || 0;
        map.set(key, curr);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
  }, [periodSales]);

  const quickActions = [
    {
      id: 'pharmacy_pos',
      title: pick('Fungua POS', 'Open Pharmacy POS'),
      desc: pick('Uza dawa haraka na chapisha risiti', 'Fast checkout & thermal receipt'),
      icon: ShoppingCart,
      accent: 'bg-[#0F265C] text-white',
    },
    {
      id: 'pharmacy_catalogue',
      title: pick('Orodha ya Dawa', 'Catalogue Management'),
      desc: pick('Hariri dawa, bei na mwonekano', 'Manage medicines, pricing & visibility'),
      icon: BookOpen,
      accent: 'bg-sky-600 text-white',
    },
    {
      id: 'pharmacy_inventory',
      title: pick('Usimamizi wa Stoo', 'Inventory Management'),
      desc: pick('Pokea stoo, uhamisho & stock taking', 'Receive stock, transfers & stock take'),
      icon: Package,
      accent: 'bg-emerald-600 text-white',
    },
    {
      id: 'orders',
      title: pick('Oda za Mtandaoni', 'Online Orders'),
      desc: `${alerts.pendingOrders} ${pick('oda zinasubiri', 'pending orders')}`,
      icon: Globe,
      accent: 'bg-indigo-600 text-white',
    },
    {
      id: 'pharmacy_reports',
      title: pick('Ripoti za Duka', 'Pharmacy Reports'),
      desc: pick('Mauzo, P&L, stoo iliyolala', 'Sales, P&L, dormant & stock balance'),
      icon: BarChart3,
      accent: 'bg-amber-600 text-white',
    },
    {
      id: 'expenses',
      title: pick('Matumizi & Petty Cash', 'Track Expenses'),
      desc: pick('Rekodi gharama & petty cash', 'Log operating expenses & petty cash'),
      icon: Wallet,
      accent: 'bg-rose-600 text-white',
    },
  ];

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
            {mode === 'home'
              ? pick('Kituo cha Kazi cha Famasi', 'Pharmacy Workspace Home')
              : pick('Dashibodi ya Famasi', 'Pharmacy Analytics Dashboard')}
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white mt-0.5">
            {tenant.name}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {pick(
              'Takwimu halisi za mauzo ya kaunta, oda za mtandaoni, na hali ya stoo ya dawa.',
              'Live pharmacy sales, online storefront orders, and real-time medicine stock overview.'
            )}
          </p>
        </div>

        {/* Period Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1">
            {(
              [
                ['today', pick('Leo', 'Today')],
                ['week', pick('Wiki Hii', 'This Week')],
                ['month', pick('Mwezi Huu', 'This Month')],
                ['year', pick('Mwaka Huu', 'This Year')],
                ['custom', pick('Tarehe', 'Custom')],
              ] as Array<[PeriodPreset, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreset(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  preset === key
                    ? 'bg-[#0F265C] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs"
              />
              <span className="text-slate-400">-</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs"
              />
            </div>
          )}
        </div>
      </div>

      {/* 4 Primary Pharmacy KPI Cards (Part 3 requirement: Today's Sales, Total Sales, Walk-in Sales, Online Sales) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Mauzo ya Leo', "Today's Sales")}
            </span>
            <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.todaysSalesTotal, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.todaysSalesCount} {pick('miamala leo', 'transactions today')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Jumla ya Mauzo', 'Total Sales')}
            </span>
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#0F265C] dark:text-indigo-300 flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.totalSalesAmount, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.totalSalesCount} {pick('miamala katika kipindi', 'sales in period')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Mauzo ya Kaunta', 'Walk-in Sales')}
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
              <Store className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.walkInTotal, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.walkInCount} {pick('mauzo ya POS', 'POS counter sales')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Mauzo ya Mtandaoni', 'Online Sales')}
            </span>
            <div className="w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-400 flex items-center justify-center">
              <Globe className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.onlineTotal, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.onlineCount} {pick('oda za mtandaoni', 'online orders in period')}
          </div>
        </div>
      </div>

      {/* Home Quick Launch Cards (shown prominently on Home view) */}
      {mode === 'home' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {quickActions.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-600 rounded-2xl p-4 flex items-center gap-4 transition-all group"
              >
                <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${item.accent}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#0F265C] dark:group-hover:text-sky-300">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {item.desc}
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
              </button>
            );
          })}
        </div>
      )}

      {/* Alerts Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('pharmacy_inventory')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{pick('Stoo Ndogo', 'Low Stock')}</span>
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="mt-1 text-lg font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.lowStock + alerts.outOfStock}
          </div>
          <div className="text-[11px] text-slate-500">
            {alerts.outOfStock} {pick('imeisha', 'out of stock')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pharmacy_inventory')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-rose-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{pick('Zinakaribia Kuisha Muda', 'Expiring <= 90d')}</span>
            <Clock className="w-3.5 h-3.5 text-rose-500" />
          </div>
          <div className="mt-1 text-lg font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.nearExpiry}
          </div>
          <div className="text-[11px] text-rose-600 font-medium">
            {alerts.expired} {pick('zimeisha muda', 'expired')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('orders')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{pick('Oda Zinazosubiri', 'Pending Online Orders')}</span>
            <Globe className="w-3.5 h-3.5 text-sky-600" />
          </div>
          <div className="mt-1 text-lg font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.pendingOrders}
          </div>
          <div className="text-[11px] text-slate-500">
            {customers.length} {pick('wateja waliosajiliwa', 'registered customers')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('expenses')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{pick('Matumizi Kipindi Hiki', 'Period Expenses')}</span>
            <CreditCard className="w-3.5 h-3.5 text-slate-500" />
          </div>
          <div className="mt-1 text-lg font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.periodExpenseTotal, cur)}
          </div>
          <div className="text-[11px] text-slate-500">
            {products.length} {pick('dawa kwenye orodha', 'catalogue items')}
          </div>
        </button>
      </div>

      {/* Charts Section (Part 3 requirement: charts below KPI cards using real database data) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Bar Chart: Walk-in vs Online Sales Trend */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Mwenendo wa Mauzo (Kaunta vs Mtandaoni)', 'Sales Trend (Walk-in vs Online)')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {range.start} — {range.end}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pharmacy_reports')}
              className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline"
            >
              {pick('Ripoti Kamili', 'Full Reports')}
            </button>
          </div>
          {trendData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-slate-400 text-xs">
              <BarChart3 className="w-8 h-8 mb-2 opacity-40" />
              <p>{pick('Hakuna mauzo katika kipindi kilichochaguliwa.', 'No sales recorded in the selected reporting period.')}</p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={64} />
                  <Tooltip
                    formatter={(val: unknown) => formatMoney(Number(val) || 0, cur)}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="walkIn"
                    name={pick('Kaunta (Walk-in)', 'Walk-in Sales')}
                    fill="#0F265C"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="online"
                    name={pick('Mtandaoni (Online)', 'Online Sales')}
                    fill="#0284C7"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Pie Chart: Payment Methods */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {pick('Njia za Malipo', 'Sales by Payment Method')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-3">
            {pick('Mchanganuo halisi wa malipo', 'Real payment method distribution')}
          </p>
          {paymentBreakdown.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center text-center text-slate-400 text-xs">
              <CreditCard className="w-8 h-8 mb-2 opacity-40" />
              <p>{pick('Hakuna miamala ya malipo bado.', 'No payment transactions in this period.')}</p>
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentBreakdown}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={76}
                    paddingAngle={2}
                  >
                    {paymentBreakdown.map((entry, idx) => (
                      <Cell key={entry.name} fill={PAYMENT_COLORS[idx % PAYMENT_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: unknown) => formatMoney(Number(val) || 0, cur)} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Top Selling Medicines Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {pick('Dawa Zinazouzika Zaidi', 'Top Selling Medicines')}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('pharmacy_pos')}
            className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline"
          >
            {pick('Endelea POS', 'Go to POS')}
          </button>
        </div>
        {topMedicines.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            {pick('Hakuna data ya mauzo katika kipindi hiki.', 'No medicine sales recorded for this period yet.')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <th className="py-2 pr-3 font-semibold">{pick('Dawa', 'Medicine')}</th>
                  <th className="py-2 px-3 text-right font-semibold">{pick('Idadi Iliyouzwa', 'Qty Sold')}</th>
                  <th className="py-2 pl-3 text-right font-semibold">{pick('Mapato', 'Revenue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {topMedicines.map((item) => (
                  <tr key={item.name}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-white">{item.name}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 dark:text-slate-300">
                      {item.qty}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white">
                      {formatMoney(item.revenue, cur)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
