import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  DollarSign,
  Globe,
  MessageSquareWarning,
  Package,
  Percent,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '../contexts/LanguageContext';
import { formatMoney, todayIsoDate } from '../lib/format';
import {
  computeMultiHorizonPharmacyProfit,
  computePharmacyProfitReport,
  isConfirmedPharmacySale,
  isPendingPharmacySale,
  resolvePharmacyDateRange,
  type PharmacyProfitPreset,
} from '../lib/pharmacyProfitEngine';
import type { PharmacyGranularPermissions } from '../lib/pharmacyPermissions';
import type {
  CommunicationLog,
  Customer,
  CustomerOrder,
  Debt,
  Employee,
  Expense,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  StockMovement,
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
  saleFinancials?: SaleFinancial[];
  productCosts?: Record<string, ProductCost>;
  movements?: StockMovement[];
  debts?: Debt[];
  communications?: CommunicationLog[];
  employees?: Employee[];
  pharmacyPermissions?: PharmacyGranularPermissions;
  isOwnerOrAdmin?: boolean;
}

const PAYMENT_COLORS = ['#0F265C', '#0284C7', '#059669', '#D97706', '#7C3AED', '#64748B'];
const EXPENSE_COLORS = ['#DC2626', '#EA580C', '#D97706', '#0284C7', '#7C3AED', '#059669', '#475569'];

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
  saleFinancials = [],
  productCosts = {},
  movements = [],
  debts = [],
  communications = [],
  employees = [],
  pharmacyPermissions,
  isOwnerOrAdmin = false,
}) => {
  const { pick } = useLanguage();
  const cur = tenant.currency || 'TZS';
  const today = todayIsoDate();

  const [preset, setPreset] = useState<PharmacyProfitPreset>('month');
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const [profitSubTab, setProfitSubTab] = useState<'products' | 'transactions' | 'employees'>('products');
  const [productSearch, setProductSearch] = useState('');

  const canViewProfit = Boolean(
    isOwnerOrAdmin ||
      pharmacyPermissions?.viewProfit ||
      pharmacyPermissions?.viewProfitReports
  );
  const canApproveSales = Boolean(
    isOwnerOrAdmin ||
      pharmacyPermissions?.approveSales ||
      pharmacyPermissions?.viewAllSales ||
      pharmacyPermissions?.editPendingSales
  );
  const canManageStaff = Boolean(
    isOwnerOrAdmin ||
      pharmacyPermissions?.viewEmployees ||
      pharmacyPermissions?.managePermissions
  );
  const canUseSms = Boolean(
    isOwnerOrAdmin ||
      pharmacyPermissions?.sendIndividualSms ||
      pharmacyPermissions?.sendBulkSms ||
      pharmacyPermissions?.viewSmsHistory
  );

  const range = useMemo(
    () => resolvePharmacyDateRange(preset, customStart, customEnd, today),
    [preset, customStart, customEnd, today]
  );

  // STRICT CONFIRMATION GATE: only confirmed approved sales count toward revenue & profit
  const confirmedSales = useMemo(() => sales.filter((s) => isConfirmedPharmacySale(s)), [sales]);
  const pendingSales = useMemo(() => sales.filter((s) => isPendingPharmacySale(s)), [sales]);

  const periodConfirmedSales = useMemo(
    () =>
      confirmedSales.filter((s) => {
        const d = getSaleDateKey(s);
        if (!d) return false;
        if (range.from && d < range.from) return false;
        if (range.to && d > range.to) return false;
        return true;
      }),
    [confirmedSales, range]
  );

  const periodOnlineOrders = useMemo(
    () =>
      orders.filter((o) => {
        if (o.status === 'cancelled') return false;
        const d = getOrderDateKey(o);
        if (!d) return false;
        if (range.from && d < range.from) return false;
        if (range.to && d > range.to) return false;
        return true;
      }),
    [orders, range]
  );

  // Authoritative Pharmacy Profit Report (strictly confirmed sales, WAC/actual COGS, active expenses, net of refunds)
  const profitReport = useMemo(
    () =>
      computePharmacyProfitReport({
        sales,
        saleFinancials,
        expenses,
        products,
        productCosts,
        movements,
        fromDate: range.from,
        toDate: range.to,
      }),
    [sales, saleFinancials, expenses, products, productCosts, movements, range]
  );

  const multiHorizon = useMemo(
    () =>
      canViewProfit
        ? computeMultiHorizonPharmacyProfit({
            sales,
            saleFinancials,
            expenses,
            products,
            productCosts,
            movements,
            referenceDateIso: today,
          })
        : null,
    [canViewProfit, sales, saleFinancials, expenses, products, productCosts, movements, today]
  );

  // Core KPI metrics — strictly confirmed sales
  const metrics = useMemo(() => {
    const todayConfirmed = confirmedSales.filter((s) => getSaleDateKey(s) === today);
    const todaysSalesTotal = todayConfirmed.reduce(
      (sum, s) => sum + Math.max(0, (Number(s.totalAmount) || 0) - (Number(s.refundAmount) || 0)),
      0
    );

    const walkInList = periodConfirmedSales.filter((s) => !s.orderId);
    const onlineLinkedSales = periodConfirmedSales.filter((s) => Boolean(s.orderId));

    const walkInTotal = walkInList.reduce(
      (sum, s) => sum + Math.max(0, (Number(s.totalAmount) || 0) - (Number(s.refundAmount) || 0)),
      0
    );
    const convertedOrderIds = new Set(onlineLinkedSales.map((s) => s.orderId).filter(Boolean));
    const unconvertedOrders = periodOnlineOrders.filter((o) => !convertedOrderIds.has(o.id));
    const onlineTotal =
      onlineLinkedSales.reduce(
        (sum, s) => sum + Math.max(0, (Number(s.totalAmount) || 0) - (Number(s.refundAmount) || 0)),
        0
      ) + unconvertedOrders.reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

    const totalSalesAmount = walkInTotal + onlineTotal;
    const totalSalesCount = walkInList.length + onlineLinkedSales.length + unconvertedOrders.length;

    const pendingTotalValue = pendingSales.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0);

    return {
      todaysSalesTotal,
      todaysSalesCount: todayConfirmed.length,
      totalSalesAmount,
      totalSalesCount,
      walkInTotal,
      walkInCount: walkInList.length,
      onlineTotal,
      onlineCount: onlineLinkedSales.length + unconvertedOrders.length,
      pendingCount: pendingSales.length,
      pendingTotalValue,
    };
  }, [confirmedSales, periodConfirmedSales, periodOnlineOrders, pendingSales, today]);

  // Live Operational Counters (Required Section 7: Pending approvals, Low stock, Expiring, Customer debts, Failed SMS)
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

    const openDebts = debts.filter((d) => d.status !== 'settled' && (Number(d.balance) || 0) > 0);
    const openDebtsAmount = openDebts.reduce((sum, d) => sum + (Number(d.balance) || 0), 0);

    const failedSmsCount = communications.filter(
      (c) => c.channel === 'sms' && c.status === 'failed'
    ).length;

    return {
      pendingApprovals: pendingSales.length,
      lowStock,
      outOfStock,
      expired,
      nearExpiry,
      pendingOrders,
      openDebtsCount: openDebts.length,
      openDebtsAmount,
      failedSmsCount,
    };
  }, [products, orders, debts, communications, pendingSales]);

  // Trend chart data (walk-in vs online)
  const trendData = useMemo(() => {
    const groupByMonth = preset === 'year' || preset === 'all';
    const buckets = new Map<string, { label: string; walkIn: number; online: number }>();

    for (const s of periodConfirmedSales) {
      const d = getSaleDateKey(s);
      if (!d) continue;
      const key = groupByMonth ? d.slice(0, 7) : d;
      const existing = buckets.get(key) || {
        label: groupByMonth ? key : d.slice(5),
        walkIn: 0,
        online: 0,
      };
      const net = Math.max(0, (Number(s.totalAmount) || 0) - (Number(s.refundAmount) || 0));
      if (s.orderId) existing.online += net;
      else existing.walkIn += net;
      buckets.set(key, existing);
    }

    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, val]) => val);
  }, [periodConfirmedSales, preset]);

  const profitTrendSeries = useMemo(() => {
    return preset === 'year' || preset === 'all'
      ? profitReport.monthlySeries
      : profitReport.dailySeries;
  }, [profitReport, preset]);

  const paymentBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of periodConfirmedSales) {
      const key = (s.paymentMethod || 'cash').replace('_', ' ').toUpperCase();
      const net = Math.max(0, (Number(s.totalAmount) || 0) - (Number(s.refundAmount) || 0));
      map.set(key, (map.get(key) || 0) + net);
    }
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [periodConfirmedSales]);

  const filteredProductProfits = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return profitReport.profitPerProduct;
    return profitReport.profitPerProduct.filter(
      (r) =>
        r.productName.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }, [profitReport.profitPerProduct, productSearch]);

  const quickActions = useMemo(() => {
    const items = [
      {
        id: 'pharmacy_pos',
        title: pick('Fungua POS', 'Open Pharmacy POS'),
        desc: pick('Uza dawa haraka na chapisha risiti', 'Fast checkout & approval-aware receipts'),
        icon: ShoppingCart,
        accent: 'bg-[#0F265C] text-white',
        visible: true,
      },
      {
        id: 'pharmacy_approvals',
        title: pick('Idhini za Mauzo & Risiti', 'Sales Approvals & Receipts'),
        desc:
          alerts.pendingApprovals > 0
            ? `${alerts.pendingApprovals} ${pick('mauzo yanasubiri idhini', 'sales awaiting approval')}`
            : pick('Hakiki mauzo, chapisha & pakua PDF', 'Review queue, reprint & PDF receipts'),
        icon: ClipboardCheck,
        accent: alerts.pendingApprovals > 0 ? 'bg-amber-600 text-white' : 'bg-teal-600 text-white',
        visible: true,
      },
      {
        id: 'pharmacy_catalogue',
        title: pick('Orodha ya Dawa', 'Catalogue Management'),
        desc: pick('Hariri dawa, bei na mwonekano', 'Manage medicines, pricing & visibility'),
        icon: BookOpen,
        accent: 'bg-sky-600 text-white',
        visible: true,
      },
      {
        id: 'pharmacy_inventory',
        title: pick('Usimamizi wa Stoo', 'Inventory Management'),
        desc: `${alerts.lowStock + alerts.outOfStock} ${pick('stoo ndogo', 'low stock')} · ${alerts.nearExpiry + alerts.expired} ${pick('muda', 'expiry alerts')}`,
        icon: Package,
        accent: 'bg-emerald-600 text-white',
        visible: true,
      },
      {
        id: 'pharmacy_staff',
        title: pick('Wafanyakazi & Ruhusa', 'Staff, Roles & Office POS'),
        desc: `${employees.length} ${pick('wafanyakazi waliosajiliwa', 'team members & custom roles')}`,
        icon: Users,
        accent: 'bg-violet-600 text-white',
        visible: canManageStaff,
      },
      {
        id: 'pharmacy_sms',
        title: pick('NextSMS ya Famasi', 'Pharmacy SMS Center'),
        desc:
          alerts.failedSmsCount > 0
            ? `${alerts.failedSmsCount} ${pick('SMS zilizoshindikana', 'failed SMS alerts')}`
            : pick('Tuma SMS moja au za jumla', 'Individual & bulk customer SMS'),
        icon: MessageSquareWarning,
        accent: 'bg-cyan-700 text-white',
        visible: canUseSms,
      },
      {
        id: 'debts',
        title: pick('Madeni ya Wateja', 'Customer Debts'),
        desc: `${alerts.openDebtsCount} ${pick('madeni wazi', 'open debts')} · ${formatMoney(alerts.openDebtsAmount, cur)}`,
        icon: Receipt,
        accent: 'bg-orange-600 text-white',
        visible: true,
      },
      {
        id: 'pharmacy_reports',
        title: pick('Ripoti za Famasi', 'Pharmacy Reports'),
        desc: pick('Faida, mauzo, stoo & wafanyakazi', 'Profit, sales, stock & staff analytics'),
        icon: BarChart3,
        accent: 'bg-indigo-600 text-white',
        visible: true,
      },
      {
        id: 'expenses',
        title: pick('Matumizi & Petty Cash', 'Track Expenses'),
        desc: pick('Rekodi gharama & petty cash', 'Log operating expenses & petty cash'),
        icon: Wallet,
        accent: 'bg-rose-600 text-white',
        visible: true,
      },
    ];
    return items.filter((i) => i.visible);
  }, [alerts, employees.length, cur, pick, canManageStaff, canUseSms]);

  const { summary } = profitReport;

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
            {mode === 'home'
              ? pick('Kituo cha Kazi cha Famasi', 'Pharmacy Workspace Home')
              : pick('Dashibodi ya Faida na Usimamizi wa Famasi', 'Pharmacy Admin & Profit Dashboard')}
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white mt-0.5">
            {tenant.name}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {pick(
              'Mauzo yaliyothibitishwa pekee ndiyo yanayohesabiwa kwenye mapato na faida. Mauzo yanayosubiri idhini yanaonyeshwa kando.',
              'Only confirmed approved sales are counted in revenue & profit. Pending, rejected, and cancelled sales are strictly excluded.'
            )}
          </p>
        </div>

        {/* Period Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1">
            {(
              [
                ['today', pick('Leo', 'Today')],
                ['week', pick('Siku 7', '7 Days')],
                ['month', pick('Mwezi', 'Month')],
                ['quarter', pick('Robo Mwaka', 'Quarter')],
                ['year', pick('Mwaka', 'Year')],
                ['all', pick('Yote', 'All')],
                ['custom', pick('Tarehe', 'Custom')],
              ] as Array<[PharmacyProfitPreset, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreset(key)}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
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

      {/* Live Notification Counters Strip (Section 7 requirement: 5 live operational counters) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('pharmacy_approvals')}
          className={`text-left p-3.5 rounded-xl border transition-all ${
            alerts.pendingApprovals > 0
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 hover:border-amber-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-400'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            <span>{pick('Mauzo Yanayosubiri', 'Pending Approvals')}</span>
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1 text-xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.pendingApprovals}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
            {formatMoney(metrics.pendingTotalValue, cur)} {pick('hayajathibitishwa', 'unconfirmed')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pharmacy_inventory')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-400 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>{pick('Stoo Ndogo', 'Low-Stock Alerts')}</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-1 text-xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.lowStock + alerts.outOfStock}
          </div>
          <div className="text-[11px] text-slate-500">
            {alerts.outOfStock} {pick('imeisha kabisa', 'out of stock')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pharmacy_inventory')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-rose-400 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>{pick('Muda wa Matumizi', 'Expiring <= 90d')}</span>
            <Clock className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-1 text-xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.nearExpiry + alerts.expired}
          </div>
          <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
            {alerts.expired} {pick('zimeisha muda', 'expired')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('debts')}
          className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-orange-400 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>{pick('Madeni ya Wateja', 'Outstanding Debts')}</span>
            <CreditCard className="w-4 h-4 text-orange-500" />
          </div>
          <div className="mt-1 text-xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.openDebtsCount}
          </div>
          <div className="text-[11px] text-slate-500 truncate">
            {formatMoney(alerts.openDebtsAmount, cur)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pharmacy_sms')}
          className={`text-left p-3.5 rounded-xl border transition-colors ${
            alerts.failedSmsCount > 0
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-700 hover:border-rose-500'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-sky-400'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-300">
            <span>{pick('SMS Zilizoshindikana', 'Failed SMS')}</span>
            <MessageSquareWarning className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-1 text-xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {alerts.failedSmsCount}
          </div>
          <div className="text-[11px] text-slate-500">
            {customers.length} {pick('wateja wa famasi', 'pharmacy customers')}
          </div>
        </button>
      </div>

      {/* 4 Primary Confirmed Sales KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Mauzo Yaliyothibitishwa Leo', "Today's Confirmed Sales")}
            </span>
            <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.todaysSalesTotal, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.todaysSalesCount} {pick('miamala iliyoidhinishwa leo', 'approved sales today')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Jumla ya Mauzo', 'Confirmed Total Sales')}
            </span>
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#0F265C] dark:text-indigo-300 flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.totalSalesAmount, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.totalSalesCount} {pick('miamala iliyoidhinishwa', 'approved in period')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Mauzo ya Kaunta', 'Walk-in POS Sales')}
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
              <Store className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-kpi-num font-bold text-slate-900 dark:text-white">
            {formatMoney(metrics.walkInTotal, cur)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {metrics.walkInCount} {pick('mauzo ya kaunta', 'confirmed POS sales')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {pick('Mauzo ya Mtandaoni', 'Online Storefront Sales')}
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

      {/* ========================================================================
          SECTION 1: PHARMACY ADMIN DASHBOARD – COMPREHENSIVE PROFIT MANAGEMENT
          Strictly restricted to Owner, System Admin, or explicitly authorized staff
         ======================================================================== */}
      {canViewProfit && (
        <div className="space-y-5 bg-slate-50/80 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                {pick('Usimamizi wa Faida wa Famasi (Ruhusa Maalum)', 'Pharmacy Profit Management (Authorized Admin View)')}
              </div>
              <h2 className="text-lg font-display font-bold text-slate-900 dark:text-white mt-0.5">
                {pick('Muhtasari wa Faida, Gharama za Bidhaa (COGS) na Matumizi', 'Confirmed Sales, COGS, Gross Profit, Expenses & Net Profit')}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Gross Profit = Confirmed Sales Revenue − COGS &nbsp;|&nbsp; Net Profit = Gross Profit − Confirmed Expenses &nbsp;|&nbsp; Profit Margin = (Net Profit / Confirmed Sales Revenue) × 100
              </p>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 text-right">
              <div>
                {pick('Kipindi:', 'Period:')} <span className="font-semibold text-slate-800 dark:text-slate-200">{range.from || 'Start'} → {range.to || today}</span>
              </div>
              <div>
                {summary.confirmedSalesCount} {pick('yaliyoidhinishwa', 'confirmed')} · {summary.pendingSalesCount} {pick('yanasubiri', 'pending')} · {summary.rejectedSalesCount} {pick('yamekataliwa', 'rejected')}
              </div>
            </div>
          </div>

          {/* 6 Core Profit KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
                <span>{pick('Mauzo Halisi', 'Confirmed Sales')}</span>
                <DollarSign className="w-4 h-4 text-[#0F265C] dark:text-sky-400" />
              </div>
              <div className="mt-2 text-lg font-kpi-num font-bold text-slate-900 dark:text-white">
                {formatMoney(summary.confirmedSalesRevenue, cur)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {summary.totalRefunds > 0
                  ? `${pick('Marejesho', 'Refunds')}: -${formatMoney(summary.totalRefunds, cur)}`
                  : `${pick('Punguzo', 'Discounts')}: ${formatMoney(summary.totalDiscounts, cur)}`}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
                <span>{pick('Gharama (COGS)', 'Total COGS')}</span>
                <Package className="w-4 h-4 text-slate-500" />
              </div>
              <div className="mt-2 text-lg font-kpi-num font-bold text-slate-900 dark:text-white">
                {formatMoney(summary.totalCogs, cur)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {pick('Wastani wa bei ya ununuzi (WAC)', 'Actual / WAC purchase cost')}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/60 rounded-xl p-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 uppercase">
                <span>{pick('Faida Ghafi', 'Gross Profit')}</span>
                <TrendingUp className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-lg font-kpi-num font-bold text-emerald-700 dark:text-emerald-400">
                {formatMoney(summary.grossProfit, cur)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {pick('Kiwango Ghafi', 'Gross Margin')}: {summary.grossMarginPct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 rounded-xl p-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-rose-700 dark:text-rose-400 uppercase">
                <span>{pick('Matumizi', 'Total Expenses')}</span>
                <TrendingDown className="w-4 h-4 text-rose-600" />
              </div>
              <div className="mt-2 text-lg font-kpi-num font-bold text-rose-700 dark:text-rose-400">
                {formatMoney(summary.totalExpenses, cur)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {profitReport.expenseByCategory.length} {pick('makundi ya gharama', 'expense categories')}
              </div>
            </div>

            <div
              className={`bg-white dark:bg-slate-900 border rounded-xl p-4 ${
                summary.netProfit >= 0
                  ? 'border-emerald-300 dark:border-emerald-800'
                  : 'border-rose-300 dark:border-rose-800'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase">
                <span>{pick('Faida Halisi', 'Net Profit')}</span>
                <CheckCircle2
                  className={`w-4 h-4 ${summary.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}
                />
              </div>
              <div
                className={`mt-2 text-lg font-kpi-num font-bold ${
                  summary.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {formatMoney(summary.netProfit, cur)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {pick('Baada ya COGS na matumizi', 'After COGS & expenses')}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
                <span>{pick('Asilimia ya Faida', 'Profit Margin')}</span>
                <Percent className="w-4 h-4 text-sky-600" />
              </div>
              <div
                className={`mt-2 text-lg font-kpi-num font-bold ${
                  summary.profitMarginPct >= 0
                    ? 'text-sky-700 dark:text-sky-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {summary.profitMarginPct.toFixed(2)}%
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                (Net Profit / Sales) × 100
              </div>
            </div>
          </div>

          {/* Multi-Horizon Profit Strip: Daily / Weekly / Monthly / Annual Profit */}
          {multiHorizon && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                [
                  ['today', pick('Faida ya Leo (Daily)', 'Daily Profit (Today)')],
                  ['week', pick('Faida ya Wiki (Weekly)', 'Weekly Profit (7 Days)')],
                  ['month', pick('Faida ya Mwezi (Monthly)', 'Monthly Profit (MTD)')],
                  ['year', pick('Faida ya Mwaka (Annual)', 'Annual Profit (YTD)')],
                ] as const
              ).map(([horizonKey, label]) => {
                const h = multiHorizon[horizonKey];
                return (
                  <div
                    key={horizonKey}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                      <span>{label}</span>
                      <span
                        className={`font-bold ${
                          h.profitMarginPct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {h.profitMarginPct.toFixed(1)}%
                      </span>
                    </div>
                    <div
                      className={`mt-1.5 text-lg font-kpi-num font-bold ${
                        h.netProfit >= 0
                          ? 'text-slate-900 dark:text-white'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatMoney(h.netProfit, cur)}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between">
                      <span>
                        {pick('Mauzo', 'Rev')}: {formatMoney(h.confirmedSalesRevenue, cur)}
                      </span>
                      <span>
                        {pick('Ghafi', 'GP')}: {formatMoney(h.grossProfit, cur)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Profit & Expense Trend Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {pick('Mwenendo wa Mauzo, COGS na Faida Halisi', 'Sales Performance, COGS & Net Profit Trend')}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {pick('Takwimu za mauzo yaliyoidhinishwa pamoja na matumizi', 'Confirmed revenue, cost of goods sold, and net profit over time')}
                </p>
              </div>
              {profitTrendSeries.length === 0 ? (
                <div className="h-60 flex flex-col items-center justify-center text-slate-400 text-xs">
                  <BarChart3 className="w-8 h-8 mb-2 opacity-40" />
                  {pick('Hakuna miamala iliyoidhinishwa katika kipindi hiki.', 'No confirmed financial activity in this period.')}
                </div>
              ) : (
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={profitTrendSeries} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={64} />
                      <Tooltip
                        formatter={(val: unknown) => formatMoney(Number(val) || 0, cur)}
                        contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Bar dataKey="revenue" name={pick('Mauzo', 'Confirmed Revenue')} fill="#0F265C" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="cogs" name="COGS" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="expenses" name={pick('Matumizi', 'Expenses')} fill="#F43F5E" radius={[4, 4, 0, 0]} />
                      <Line
                        type="monotone"
                        dataKey="netProfit"
                        name={pick('Faida Halisi', 'Net Profit')}
                        stroke="#059669"
                        strokeWidth={2.5}
                        dot={{ r: 3 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Mchanganuo wa Matumizi', 'Expense Trends by Category')}
              </h3>
              <p className="text-[11px] text-slate-500 mb-3">
                {pick('Jumla ya matumizi yaliyothibitishwa', 'Confirmed operating expenses in selected period')}
              </p>
              {profitReport.expenseByCategory.length === 0 ? (
                <div className="h-56 flex flex-col items-center justify-center text-slate-400 text-xs">
                  <Wallet className="w-8 h-8 mb-2 opacity-40" />
                  {pick('Hakuna matumizi katika kipindi hiki.', 'No expenses recorded in this period.')}
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={profitReport.expenseByCategory}
                        dataKey="amount"
                        nameKey="category"
                        cx="50%"
                        cy="50%"
                        innerRadius={40}
                        outerRadius={72}
                        paddingAngle={2}
                      >
                        {profitReport.expenseByCategory.map((entry, idx) => (
                          <Cell key={entry.category} fill={EXPENSE_COLORS[idx % EXPENSE_COLORS.length]} />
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

          {/* Profit Detail Sub-Tabs: Profit Per Product / Profit Per Transaction / Employee Performance */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => setProfitSubTab('products')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                    profitSubTab === 'products'
                      ? 'bg-[#0F265C] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {pick('Faida kwa Kila Dawa', 'Top & Profit Per Product')} ({profitReport.profitPerProduct.length})
                </button>
                <button
                  type="button"
                  onClick={() => setProfitSubTab('transactions')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                    profitSubTab === 'transactions'
                      ? 'bg-[#0F265C] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {pick('Faida kwa Kila Muamala', 'Profit Per Transaction')} ({profitReport.profitPerTransaction.length})
                </button>
                <button
                  type="button"
                  onClick={() => setProfitSubTab('employees')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                    profitSubTab === 'employees'
                      ? 'bg-[#0F265C] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {pick('Utendaji wa Wafanyakazi', 'Employee Performance')} ({profitReport.employeePerformance.length})
                </button>
              </div>
              {profitSubTab === 'products' && (
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder={pick('Tafuta dawa au SKU...', 'Filter medicine or SKU...')}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 w-full sm:w-56"
                />
              )}
            </div>

            {profitSubTab === 'products' && (
              <div className="overflow-x-auto mt-3">
                {filteredProductProfits.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">
                    {pick('Hakuna faida ya bidhaa katika kipindi kilichochaguliwa.', 'No confirmed product sales in this period.')}
                  </p>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                        <th className="py-2 pr-3 font-semibold">#</th>
                        <th className="py-2 px-3 font-semibold">{pick('Dawa', 'Medicine')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Idadi', 'Units')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Mauzo Halisi', 'Net Revenue')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Wastani COGS', 'Avg Cost')}</th>
                        <th className="py-2 px-3 text-right font-semibold">COGS</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Faida Ghafi', 'Gross Profit')}</th>
                        <th className="py-2 pl-3 text-right font-semibold">{pick('Asilimia', 'Margin %')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredProductProfits.slice(0, 25).map((row, idx) => (
                        <tr key={row.productId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2 pr-3 text-slate-400 font-mono">{idx + 1}</td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{row.productName}</div>
                            <div className="text-[10px] text-slate-500">{row.sku || row.category}</div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{row.unitsSold}</td>
                          <td className="py-2 px-3 text-right font-mono">{formatMoney(row.netRevenue, cur)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-500">{formatMoney(row.unitCostAvg, cur)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600 dark:text-slate-300">{formatMoney(row.totalCogs, cur)}</td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-bold ${
                              row.grossProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                            }`}
                          >
                            {formatMoney(row.grossProfit, cur)}
                          </td>
                          <td className="py-2 pl-3 text-right font-mono font-semibold">{row.marginPct.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {profitSubTab === 'transactions' && (
              <div className="overflow-x-auto mt-3">
                {profitReport.profitPerTransaction.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">
                    {pick('Hakuna miamala iliyoidhinishwa katika kipindi hiki.', 'No confirmed transactions in this period.')}
                  </p>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                        <th className="py-2 pr-3 font-semibold">{pick('Risiti', 'Receipt #')}</th>
                        <th className="py-2 px-3 font-semibold">{pick('Tarehe', 'Date')}</th>
                        <th className="py-2 px-3 font-semibold">{pick('Mteja', 'Customer')}</th>
                        <th className="py-2 px-3 font-semibold">{pick('Muuzaji / Mthibitishaji', 'Served / Approved')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Mauzo Halisi', 'Net Sales')}</th>
                        <th className="py-2 px-3 text-right font-semibold">COGS</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Faida', 'Gross Profit')}</th>
                        <th className="py-2 pl-3 text-right font-semibold">%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {profitReport.profitPerTransaction.slice(0, 30).map((tx) => (
                        <tr key={tx.saleId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2 pr-3 font-mono font-semibold text-[#0F265C] dark:text-sky-300">
                            {tx.receiptNumber}
                            {tx.refundAmount > 0 && (
                              <span className="ml-1.5 text-[10px] text-rose-600 font-sans">
                                (-{formatMoney(tx.refundAmount, cur)})
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{tx.saleDate}</td>
                          <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{tx.customerName}</td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                            <div>{tx.soldByName}</div>
                            {tx.approvedByName && (
                              <div className="text-[10px] text-emerald-600">✓ {tx.approvedByName}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{formatMoney(tx.netRevenue, cur)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-500">{formatMoney(tx.cogs, cur)}</td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-bold ${
                              tx.grossProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                            }`}
                          >
                            {formatMoney(tx.grossProfit, cur)}
                          </td>
                          <td className="py-2 pl-3 text-right font-mono">{tx.marginPct.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {profitSubTab === 'employees' && (
              <div className="overflow-x-auto mt-3">
                {profitReport.employeePerformance.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">
                    {pick('Hakuna data ya utendaji wa wafanyakazi kwa kipindi hiki.', 'No employee sales activity recorded in this period.')}
                  </p>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                        <th className="py-2 pr-3 font-semibold">{pick('Mfanyakazi', 'Employee')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Yaliyoidhinishwa', 'Confirmed')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Yanayosubiri', 'Pending')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Yaliyokataliwa', 'Rejected')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Mauzo Halisi', 'Confirmed Revenue')}</th>
                        <th className="py-2 px-3 text-right font-semibold">{pick('Faida Ghafi', 'Confirmed Profit')}</th>
                        <th className="py-2 pl-3 text-right font-semibold">{pick('Wastani', 'Avg Sale')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {profitReport.employeePerformance.map((emp) => (
                        <tr key={emp.employeeUid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-white">{emp.employeeName}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                            {emp.confirmedCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-amber-600">{emp.pendingCount}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-rose-600">{emp.rejectedCount}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold">
                            {formatMoney(emp.confirmedRevenue, cur)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(emp.confirmedProfit, cur)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono text-slate-500">
                            {formatMoney(emp.averageSaleValue, cur)}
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
      )}

      {/* Home Quick Launch Cards */}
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

      {/* Pending Approvals Callout Banner (when pending sales exist) */}
      {alerts.pendingApprovals > 0 && canApproveSales && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <ClipboardCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-amber-950 dark:text-amber-200">
                {alerts.pendingApprovals} {pick('Mauzo Yanasubiri Idhini Yako', 'Pharmacy Sales Awaiting Approval')}
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                {pick(
                  `Thamani: ${formatMoney(metrics.pendingTotalValue, cur)}. Stoo haijapunguzwa na mauzo haya hayajaingia kwenye faida mpaka yatakapoidhinishwa.`,
                  `Total pending value: ${formatMoney(metrics.pendingTotalValue, cur)}. Stock has not been deducted and revenue/profit remain unaffected until approved.`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('pharmacy_approvals')}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0"
          >
            {pick('Fungua Foleni ya Idhini', 'Review Approval Queue')}
          </button>
        </div>
      )}

      {/* Walk-in vs Online Sales & Payment Method Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Mwenendo wa Mauzo (Kaunta vs Mtandaoni)', 'Confirmed Sales Trend (Walk-in vs Online)')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {range.from || 'Start'} — {range.to || today}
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
            <div className="h-60 flex flex-col items-center justify-center text-center text-slate-400 text-xs">
              <BarChart3 className="w-8 h-8 mb-2 opacity-40" />
              <p>{pick('Hakuna mauzo yaliyothibitishwa katika kipindi hiki.', 'No confirmed sales recorded in the selected period.')}</p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={64} />
                  <Tooltip
                    formatter={(val: unknown) => formatMoney(Number(val) || 0, cur)}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="walkIn" name={pick('Kaunta (Walk-in)', 'Walk-in Sales')} fill="#0F265C" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="online" name={pick('Mtandaoni (Online)', 'Online Sales')} fill="#0284C7" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {pick('Njia za Malipo', 'Confirmed Sales by Payment Method')}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-3">
            {pick('Mchanganuo halisi wa malipo', 'Real payment method distribution')}
          </p>
          {paymentBreakdown.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center text-center text-slate-400 text-xs">
              <CreditCard className="w-8 h-8 mb-2 opacity-40" />
              <p>{pick('Hakuna miamala ya malipo bado.', 'No confirmed payment transactions in this period.')}</p>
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
    </div>
  );
};
