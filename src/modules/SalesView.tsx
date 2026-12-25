import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileSpreadsheet,
  Lock,
  Plus,
  Printer,
  Receipt,
  Scale,
  Search,
  ShoppingCart,
  TrendingUp,
  Truck,
  Upload,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  addSalePayment,
  cancelSale,
  updateSaleDetails,
  updateSaleStatus,
} from '../lib/firestoreService';
import { formatMoney, todayIsoDate } from '../lib/format';
import { REVIEW_FLAG_LABELS, type HistoricalReviewFlag } from '../lib/historicalSalesImporter';
import { downloadSaleReceiptPdf } from '../lib/pdfReceipt';
import { OFFICIAL_2026_REFERENCE } from '../lib/reconciliationEngine';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import { HistoricalSalesImportModal } from './HistoricalSalesImportModal';
import { RecordSaleModal } from './RecordSaleModal';
import {
  SALE_STATUS_LABELS,
  type Customer,
  type Debt,
  type DebtPayment,
  type Employee,
  type Expense,
  type PaymentMethod,
  type Product,
  type ProductCost,
  type Sale,
  type SaleFinancial,
  type SaleStatus,
  type Tenant,
  type TenantSettings,
} from '../types/erp';

interface SalesViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  debts: Debt[];
  expenses?: Expense[];
  debtPayments?: DebtPayment[];
  employees?: Employee[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type DatePreset = 'all' | 'today' | 'week' | 'month' | 'year' | 'ref2026' | 'custom';

const ALL_STATUSES: SaleStatus[] = [
  'pending',
  'confirmed',
  'purchased',
  'ready_pickup',
  'ready_delivery',
  'delivered',
  'collected',
  'completed',
  'unspecified',
  'cancelled',
];

function getWeekStartIso(today: string): string {
  const dt = new Date(`${today}T00:00:00`);
  const day = dt.getDay();
  const diff = day === 0 ? 6 : day - 1; // Monday start
  dt.setDate(dt.getDate() - diff);
  return dt.toISOString().slice(0, 10);
}

function getSaleItemsSummary(sale: Sale): string {
  if (sale.itemsDescription && sale.itemsDescription.trim()) {
    return sale.itemsDescription.trim();
  }
  return sale.items.map((i) => `${i.name} ×${i.qty}`).join(', ');
}

function hasActionableReviewFlags(sale: Sale): boolean {
  return Boolean(
    Array.isArray(sale.reviewFlags) && sale.reviewFlags.some((f) => f !== 'AGGREGATE_ITEMS_ONLY')
  );
}

export const SalesView: React.FC<SalesViewProps> = ({
  tenant,
  settings,
  products,
  productCosts,
  customers,
  sales,
  saleFinancials,
  debts,
  expenses = [],
  debtPayments = [],
  employees = [],
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';

  // Date presets & Rich Filters
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SaleStatus>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | 'paid' | 'partial' | 'unpaid'>('all');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'has_balance' | 'settled'>('all');
  const [staffFilter, setStaffFilter] = useState('all');
  const [reviewOnly, setReviewOnly] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Modals & notifications
  const [showNewSale, setShowNewSale] = useState(false);
  const [showHistoricalImport, setShowHistoricalImport] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Open Transaction Detail / Receipt modal
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [addPayAmount, setAddPayAmount] = useState('');
  const [addPayMethod, setAddPayMethod] = useState<PaymentMethod>('cash');
  const [addPayRef, setAddPayRef] = useState('');
  const [editingSale, setEditingSale] = useState(false);
  const [editSaleDate, setEditSaleDate] = useState('');
  const [editSaleDiscount, setEditSaleDiscount] = useState('0');
  const [editSaleNotes, setEditSaleNotes] = useState('');
  const [editFulfilmentType, setEditFulfilmentType] = useState<'collection' | 'delivery'>('collection');
  const [editDeliveryInfo, setEditDeliveryInfo] = useState('');
  const [editItemsDescription, setEditItemsDescription] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [printMode, setPrintMode] = useState(false);

  const customersById = useMemo(() => {
    const map: Record<string, Customer> = {};
    for (const c of customers) map[c.id] = c;
    return map;
  }, [customers]);

  const saleFinMap = useMemo(() => {
    const map: Record<string, SaleFinancial> = {};
    for (const sf of saleFinancials) map[sf.saleId] = sf;
    return map;
  }, [saleFinancials]);

  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) {
      if (s.soldByName) set.add(s.soldByName);
    }
    for (const emp of employees) {
      if (emp.fullName) set.add(emp.fullName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sales, employees]);

  const getSaleProfit = (sale: Sale): number => {
    if (!isOwner) return 0;
    const fin = saleFinMap[sale.id];
    if (fin) return fin.profit;
    return sale.totalAmount - sale.costOfGoods;
  };

  const applyDatePreset = (preset: DatePreset) => {
    const today = todayIsoDate();
    setDatePreset(preset);
    setPage(1);
    if (preset === 'all') {
      setFromDate('');
      setToDate('');
    } else if (preset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (preset === 'week') {
      setFromDate(getWeekStartIso(today));
      setToDate(today);
    } else if (preset === 'month') {
      setFromDate(`${today.slice(0, 7)}-01`);
      setToDate(today);
    } else if (preset === 'year') {
      setFromDate(`${today.slice(0, 4)}-01-01`);
      setToDate(today);
    } else if (preset === 'ref2026') {
      setFromDate(OFFICIAL_2026_REFERENCE.periodFrom);
      setToDate(OFFICIAL_2026_REFERENCE.periodTo);
      setShowReconciliation(true);
    }
  };

  const reviewQueueCount = useMemo(
    () => sales.filter((s) => s.status !== 'cancelled' && hasActionableReviewFlags(s)).length,
    [sales]
  );

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (fromDate && s.saleDate < fromDate) return false;
      if (toDate && s.saleDate > toDate) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (paymentStatusFilter !== 'all' && s.paymentStatus !== paymentStatusFilter) return false;
      if (balanceFilter === 'has_balance' && s.balanceDue <= 0) return false;
      if (balanceFilter === 'settled' && s.balanceDue > 0) return false;
      if (staffFilter !== 'all' && s.soldByName !== staffFilter) return false;
      if (reviewOnly && !hasActionableReviewFlags(s)) return false;
      if (q) {
        const cust = s.customerId ? customersById[s.customerId] : undefined;
        const hitReceipt = s.receiptNumber.toLowerCase().includes(q);
        const hitCust = s.customerName.toLowerCase().includes(q);
        const hitPhone = (s.customerPhone || cust?.phone || '').toLowerCase().includes(q);
        const hitLocation = (s.customerLocation || cust?.address || '').toLowerCase().includes(q);
        const hitDesc = (s.itemsDescription || '').toLowerCase().includes(q);
        const hitSource = (s.sourceRecordId || '').toLowerCase().includes(q);
        const hitItem = s.items.some((i) => i.name.toLowerCase().includes(q));
        if (!hitReceipt && !hitCust && !hitPhone && !hitLocation && !hitDesc && !hitSource && !hitItem) return false;
      }
      return true;
    });
  }, [
    sales,
    fromDate,
    toDate,
    statusFilter,
    paymentStatusFilter,
    balanceFilter,
    staffFilter,
    reviewOnly,
    search,
    customersById,
  ]);

  const paginatedSales = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSales.slice(start, start + pageSize);
  }, [filteredSales, page, pageSize]);

  // Live financial calculations (strictly computed from Firestore records — NEVER hardcoded)
  const stats = useMemo(() => {
    const active = filteredSales.filter((s) => s.status !== 'cancelled');
    const cancelledCount = filteredSales.length - active.length;
    const totalSales = active.reduce((a, s) => a + s.totalAmount, 0);
    const totalProfit = isOwner ? active.reduce((a, s) => a + getSaleProfit(s), 0) : 0;
    const salesPayments = active.reduce((a, s) => a + s.amountPaid, 0);

    // Non-mirrored debt repayments & advance payments in active date range (never double-counted)
    const extraDebtPayments = debtPayments
      .filter((p) => {
        if (p.source === 'sale_payment') return false;
        const pDate = (p.paidDate || p.createdAt?.toDate?.()?.toISOString?.()?.slice(0, 10) || '').slice(0, 10);
        if (fromDate && pDate && pDate < fromDate) return false;
        if (toDate && pDate && pDate > toDate) return false;
        return true;
      })
      .reduce((a, p) => a + p.amount, 0);

    const paymentsReceived = salesPayments + extraDebtPayments;

    // Live outstanding debts from Debt ledger (falling back to sale balances if no debt docs exist)
    const openDebts = debts.filter((d) => d.status !== 'settled' && d.balance > 0);
    const outstandingDebtsLedger = openDebts.reduce((a, d) => a + d.balance, 0);
    const filteredSalesUnpaid = active.reduce((a, s) => a + s.balanceDue, 0);
    const outstandingDebts = openDebts.length > 0 ? outstandingDebtsLedger : filteredSalesUnpaid;

    // Active operating expenses in the same date range (for Net After Expenses)
    const periodExpenses = isOwner
      ? expenses
          .filter((e) => {
            if (e.status === 'voided') return false;
            if (fromDate && e.expenseDate < fromDate) return false;
            if (toDate && e.expenseDate > toDate) return false;
            return true;
          })
          .reduce((a, e) => a + e.amount, 0)
      : 0;

    const netAfterExpenses = isOwner ? totalProfit - periodExpenses : 0;

    return {
      count: active.length,
      cancelledCount,
      totalSales,
      totalProfit,
      salesPayments,
      extraDebtPayments,
      paymentsReceived,
      outstandingDebts,
      openDebtsCount: openDebts.length,
      filteredSalesUnpaid,
      periodExpenses,
      netAfterExpenses,
    };
  }, [filteredSales, isOwner, saleFinMap, debtPayments, debts, expenses, fromDate, toDate]);


  const handleStatusChange = async (sale: Sale, nextStatus: SaleStatus) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateSaleStatus(tenant.id, sale, nextStatus);
      setSelectedSale({ ...sale, status: nextStatus });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSaleEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSale || !canWrite) return;
    setSaving(true);
    setFeedback(null);
    try {
      const fin = isOwner ? saleFinMap[selectedSale.id] : undefined;
      const updated = await updateSaleDetails(
        tenant.id,
        selectedSale,
        {
          saleDate: editSaleDate || selectedSale.saleDate,
          discount: Math.max(0, Number(editSaleDiscount) || 0),
          notes: editSaleNotes.trim(),
          fulfilmentType: editFulfilmentType,
          deliveryInfo: editDeliveryInfo.trim(),
          itemsDescription: editItemsDescription.trim() || undefined,
        },
        fin,
        isOwner
      );
      setSelectedSale({
        ...selectedSale,
        saleDate: editSaleDate || selectedSale.saleDate,
        discount: Math.min(selectedSale.subtotal, Math.max(0, Number(editSaleDiscount) || 0)),
        notes: editSaleNotes.trim(),
        fulfilmentType: editFulfilmentType,
        deliveryInfo: editDeliveryInfo.trim(),
        itemsDescription: editItemsDescription.trim() || selectedSale.itemsDescription,
        totalAmount: updated.totalAmount,
        balanceDue: updated.balanceDue,
        paymentStatus: updated.paymentStatus,
      });
      setEditingSale(false);
      setFeedback({ type: 'ok', text: `Updated sale ${selectedSale.receiptNumber}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update sale.' });
    } finally {
      setSaving(false);
    }
  };

  const handleClearReviewFlags = async (sale: Sale) => {
    if (!isOwner) return;
    setSaving(true);
    try {
      const fin = saleFinMap[sale.id];
      await updateSaleDetails(
        tenant.id,
        sale,
        {
          saleDate: sale.saleDate,
          discount: sale.discount,
          notes: sale.notes || '',
          reviewFlags: [],
        },
        fin,
        true
      );
      setSelectedSale({ ...sale, reviewFlags: [] });
      setFeedback({ type: 'ok', text: `Marked ${sale.receiptNumber} as reviewed.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to clear review flags.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSale || !canWrite) return;
    const amt = Number(addPayAmount);
    if (!amt || amt <= 0) return;
    setSaving(true);
    try {
      const linkedDebt = debts.find((d) => d.saleId === selectedSale.id && d.status !== 'settled') || null;
      const cust = customers.find((c) => c.id === selectedSale.customerId) || null;
      await addSalePayment(
        tenant.id,
        selectedSale,
        { amount: amt, method: addPayMethod, reference: addPayRef.trim() || selectedSale.receiptNumber },
        linkedDebt,
        cust
      );
      setAddPayAmount('');
      setAddPayRef('');
      await onRefresh();
      setSelectedSale(null);
      setFeedback({ type: 'ok', text: `Recorded payment of ${formatMoney(amt, cur)} on ${selectedSale.receiptNumber}.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to record payment.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelSale = async () => {
    if (!selectedSale || !isOwner || !cancelReason.trim()) return;
    setSaving(true);
    try {
      await cancelSale(tenant.id, selectedSale.id, cancelReason.trim());
      setShowCancelConfirm(false);
      setCancelReason('');
      setSelectedSale(null);
      await onRefresh();
      setFeedback({ type: 'ok', text: `Sale ${selectedSale.receiptNumber} cancelled.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to cancel sale.' });
    } finally {
      setSaving(false);
    }
  };

  // Export filtered sales to Excel or CSV (strictly hides cost & profit from non-owners)
  const handleExportSales = (format: 'xlsx' | 'csv') => {
    const rows = filteredSales.map((s) => {
      const cust = s.customerId ? customersById[s.customerId] : undefined;
      const base: Record<string, string | number> = {
        Date: s.saleDate,
        Receipt: s.receiptNumber,
        Customer: s.customerName,
        Phone: s.customerPhone || cust?.phone || '',
        Location: s.customerLocation || cust?.address || '',
        Items: getSaleItemsSummary(s),
        Status: SALE_STATUS_LABELS[s.status] || s.status,
        'Payment Status': s.paymentStatus,
        Total: s.totalAmount,
        Paid: s.amountPaid,
        Balance: s.balanceDue,
        Staff: s.soldByName,
      };
      if (isOwner) {
        const fin = saleFinMap[s.id];
        base['Total Cost'] = s.status === 'cancelled' ? 0 : fin ? fin.totalCost : s.costOfGoods;
        base['Profit'] = s.status === 'cancelled' ? 0 : getSaleProfit(s);
      }
      base['Notes'] = s.notes || '';
      return base;
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const safeShop = tenant.name.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `${safeShop}_Sales_${todayIsoDate()}.${format}`;
    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Sales');
      XLSX.writeFile(wb, filename);
    }
  };

  const statusTone = (status: SaleStatus) => {
    if (status === 'completed' || status === 'delivered' || status === 'collected')
      return 'text-emerald-700 dark:text-emerald-400';
    if (status === 'cancelled') return 'text-rose-600 dark:text-rose-400';
    if (status === 'ready_pickup' || status === 'ready_delivery' || status === 'confirmed' || status === 'purchased')
      return 'text-sky-700 dark:text-sky-400';
    if (status === 'unspecified') return 'text-slate-500 dark:text-slate-400 italic';
    return 'text-amber-700 dark:text-amber-400';
  };

  // Linked customer, financial snapshot, and deduplicated payment history for selectedSale
  const selectedCustomer = selectedSale?.customerId ? customersById[selectedSale.customerId] : undefined;
  const selectedFinancial = selectedSale && isOwner ? saleFinMap[selectedSale.id] : undefined;
  const selectedLinkedDebt = selectedSale
    ? debts.find((d) => d.saleId === selectedSale.id) || null
    : null;
  const selectedExtraDebtPayments = useMemo(() => {
    if (!selectedLinkedDebt) return [];
    return debtPayments.filter(
      (p) => p.debtId === selectedLinkedDebt.id && p.source !== 'sale_payment'
    );
  }, [selectedLinkedDebt, debtPayments]);

  const isHistoricalAggregateSale = Boolean(
    selectedSale?.itemsDescription &&
      selectedSale.items.length <= 1 &&
      selectedSale.items[0]?.sku === 'HIST'
  );

  const resetAllFilters = () => {
    setDatePreset('all');
    setFromDate('');
    setToDate('');
    setSearch('');
    setStatusFilter('all');
    setPaymentStatusFilter('all');
    setBalanceFilter('all');
    setStaffFilter('all');
    setReviewOnly(false);
    setPage(1);
  };

  const hasActiveFilter =
    Boolean(fromDate || toDate || search) ||
    statusFilter !== 'all' ||
    paymentStatusFilter !== 'all' ||
    balanceFilter !== 'all' ||
    staffFilter !== 'all' ||
    reviewOnly;

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <ErpPageHero
        eyebrow="REVENUE & POINT OF SALE"
        title="Sales Management"
        subtitle="Track transactions, payments received, outstanding balances, fulfilment stages, and printable customer receipts."
        icon={<ShoppingCart className="w-4 h-4 text-white" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && canWrite && (
              <button
                type="button"
                onClick={() => setShowHistoricalImport(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Historical Sales
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  setShowNewSale(true);
                  setFeedback(null);
                }}
                className="erp-btn-hero-primary"
              >
                <Plus className="w-4 h-4" />
                New Sale
              </button>
            )}
          </div>
        }
      />

      {!canWrite && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Date Preset Bar + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All Time'],
              ['today', 'Today'],
              ['week', 'This Week'],
              ['month', 'This Month'],
              ['year', 'This Year'],
              ['ref2026', '2026 Ref (Jan 1–Dec 25)'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => applyDatePreset(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                datePreset === key
                  ? 'bg-[#132B67] text-white border-[#132B67]'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && (
            <button
              type="button"
              onClick={() => setShowReconciliation((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-lg hover:bg-sky-100 dark:hover:bg-sky-950/60"
            >
              <Scale className="w-3.5 h-3.5" />
              2026 Reconciliation
              {showReconciliation ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            type="button"
            disabled={filteredSales.length === 0}
            onClick={() => handleExportSales('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Excel
          </button>
          <button
            type="button"
            disabled={filteredSales.length === 0}
            onClick={() => handleExportSales('csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 text-sky-600" />
            CSV
          </button>
        </div>
      </div>

      {/* 6 Separate Live-Calculated Sales Dashboard Cards */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isOwner ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-4`}>
        <ErpStatCard
          featured
          label="TOTAL SALES"
          value={formatMoney(stats.totalSales, cur)}
          sub={`${stats.count.toLocaleString()} active sale(s)${stats.cancelledCount > 0 ? ` · ${stats.cancelledCount} cancelled` : ''}`}
          icon={<Receipt className="w-5 h-5" />}
        />
        <ErpStatCard
          label="SALES RECORDED"
          value={stats.count.toLocaleString()}
          sub={
            fromDate || toDate
              ? `Period: ${fromDate || 'Start'} → ${toDate || 'Today'}`
              : 'All saved non-cancelled transactions'
          }
          icon={<ShoppingCart className="w-5 h-5" />}
          tone="sky"
        />
        {isOwner && (
          <ErpStatCard
            label="TOTAL PROFIT"
            value={formatMoney(stats.totalProfit, cur)}
            sub="Gross profit from locked cost snapshots"
            icon={<TrendingUp className="w-5 h-5" />}
            tone="emerald"
          />
        )}
        <ErpStatCard
          label="PAYMENTS RECEIVED"
          value={formatMoney(stats.paymentsReceived, cur)}
          sub={
            stats.extraDebtPayments > 0
              ? `Sales: ${formatMoney(stats.salesPayments, cur)} + Debt/Adv: ${formatMoney(stats.extraDebtPayments, cur)}`
              : 'Actual cash, mobile & bank collections'
          }
          icon={<Banknote className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="OUTSTANDING DEBTS"
          value={formatMoney(stats.outstandingDebts, cur)}
          sub={
            stats.openDebtsCount > 0
              ? `${stats.openDebtsCount} open debt record(s) · Period unpaid: ${formatMoney(stats.filteredSalesUnpaid, cur)}`
              : 'Owed by customers, not yet received'
          }
          icon={<Wallet className="w-5 h-5" />}
          tone="amber"
        />
        {isOwner && (
          <ErpStatCard
            label="NET AFTER EXPENSES"
            value={formatMoney(stats.netAfterExpenses, cur)}
            sub={`Operating expenses in period: ${formatMoney(stats.periodExpenses, cur)}`}
            icon={<Scale className="w-5 h-5" />}
            tone={stats.netAfterExpenses >= 0 ? 'emerald' : 'rose'}
          />
        )}
      </div>

      {/* Collapsible Official 2026 Reference Reconciliation Strip (Live vs Reference — never hardcoded!) */}
      {isOwner && showReconciliation && (
        <div className="bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#132B67] dark:text-sky-300">
                2026 Official Reference Comparison ({OFFICIAL_2026_REFERENCE.periodFrom} → {OFFICIAL_2026_REFERENCE.periodTo})
              </h3>
              <p className="text-[11px] text-slate-500">
                Live dashboard values are always calculated from Firestore records. Any difference vs. official Base44 totals is reported transparently below.
              </p>
            </div>
            {datePreset !== 'ref2026' && (
              <button
                type="button"
                onClick={() => applyDatePreset('ref2026')}
                className="px-3 py-1 text-[11px] font-semibold text-white bg-[#132B67] rounded-lg"
              >
                Filter to 2026 Reference Window
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-[11px]">
                  <th className="py-1.5 text-left">Metric</th>
                  <th className="py-1.5 text-right">Live Calculated</th>
                  <th className="py-1.5 text-right">Official 2026 Reference</th>
                  <th className="py-1.5 text-right">Difference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono-num">
                {[
                  {
                    label: 'Sales recorded',
                    live: stats.count,
                    ref: OFFICIAL_2026_REFERENCE.totalSalesCount,
                    money: false,
                  },
                  {
                    label: 'Total sales',
                    live: stats.totalSales,
                    ref: OFFICIAL_2026_REFERENCE.totalSalesAmount,
                    money: true,
                  },
                  {
                    label: 'Total profit',
                    live: stats.totalProfit,
                    ref: OFFICIAL_2026_REFERENCE.totalProfitAmount,
                    money: true,
                  },
                  {
                    label: 'Payments received',
                    live: stats.paymentsReceived,
                    ref: OFFICIAL_2026_REFERENCE.paymentsReceivedAmount,
                    money: true,
                  },
                  {
                    label: 'Outstanding debts',
                    live: stats.outstandingDebts,
                    ref: OFFICIAL_2026_REFERENCE.outstandingDebtsAmount,
                    money: true,
                  },
                  {
                    label: 'Net after expenses',
                    live: stats.netAfterExpenses,
                    ref: OFFICIAL_2026_REFERENCE.netAfterExpensesAmount,
                    money: true,
                  },
                ].map((row) => {
                  const diff = row.live - row.ref;
                  return (
                    <tr key={row.label}>
                      <td className="py-1.5 font-sans font-medium text-slate-700 dark:text-slate-200">{row.label}</td>
                      <td className="py-1.5 text-right font-semibold text-slate-900 dark:text-white">
                        {row.money ? formatMoney(row.live, cur) : row.live.toLocaleString()}
                      </td>
                      <td className="py-1.5 text-right text-slate-500">
                        {row.money ? formatMoney(row.ref, cur) : row.ref.toLocaleString()}
                      </td>
                      <td
                        className={`py-1.5 text-right font-semibold ${
                          diff === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {diff === 0
                          ? 'Matched'
                          : `${diff > 0 ? '+' : ''}${row.money ? formatMoney(diff, cur) : diff.toLocaleString()}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Rich Search & Multi-Facet Filters Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search customer, phone, receipt (TFC-...), or product..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="relative">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setDatePreset('custom');
                setPage(1);
              }}
              aria-label="From date"
              className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="relative">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setDatePreset('custom');
                setPage(1);
              }}
              aria-label="To date"
              className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | SaleStatus);
              setPage(1);
            }}
            className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100"
          >
            <option value="all">All Statuses</option>
            {ALL_STATUSES.map((st) => (
              <option key={st} value={st}>
                {SALE_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-slate-100 dark:border-slate-800">
          <select
            value={paymentStatusFilter}
            onChange={(e) => {
              setPaymentStatusFilter(e.target.value as 'all' | 'paid' | 'partial' | 'unpaid');
              setPage(1);
            }}
            className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Payment Statuses</option>
            <option value="paid">Paid in Full</option>
            <option value="partial">Partially Paid</option>
            <option value="unpaid">Unpaid / Credit</option>
          </select>

          <select
            value={balanceFilter}
            onChange={(e) => {
              setBalanceFilter(e.target.value as 'all' | 'has_balance' | 'settled');
              setPage(1);
            }}
            className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Balances</option>
            <option value="has_balance">Has Outstanding Balance</option>
            <option value="settled">Zero Balance (Settled)</option>
          </select>

          <select
            value={staffFilter}
            onChange={(e) => {
              setStaffFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
          >
            <option value="all">All Staff Members</option>
            {staffOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          {reviewQueueCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setReviewOnly((v) => !v);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                reviewOnly
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Needs Review ({reviewQueueCount})
            </button>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="ml-auto text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {/* Exact 9-Column Sales Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
        {filteredSales.length === 0 ? (
          <ErpEmptyState
            icon={<ShoppingCart className="w-6 h-6" />}
            title="No sales transactions found"
            description="No sales match the current date range or filter. Record a new sale, adjust your filters, or import historical sales."
            action={
              canWrite ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewSale(true);
                      setFeedback(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#132B67] text-white text-xs font-bold"
                  >
                    <Plus className="w-4 h-4" />
                    Record New Sale
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => setShowHistoricalImport(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold"
                    >
                      <Upload className="w-4 h-4" />
                      Import Historical Sales
                    </button>
                  )}
                </div>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Receipt</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    {isOwner && <th className="px-4 py-3 text-right">Profit</th>}
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedSales.map((s) => {
                    const needsRev = hasActionableReviewFlags(s);
                    const itemsText = getSaleItemsSummary(s);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono-num text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {s.saleDate}
                        </td>
                        <td className="px-4 py-3 font-mono-num text-xs font-semibold text-[#132B67] dark:text-sky-400 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span>{s.receiptNumber}</span>
                            {needsRev && (
                              <span
                                title="Flagged for historical data review"
                                className="inline-flex items-center text-amber-600 dark:text-amber-400"
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-white max-w-[175px] truncate">
                          {s.customerName}
                        </td>
                        <td
                          className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 max-w-[230px] truncate"
                          title={itemsText}
                        >
                          {itemsText}
                        </td>
                        <td className={`px-4 py-3 text-xs font-semibold whitespace-nowrap ${statusTone(s.status)}`}>
                          {SALE_STATUS_LABELS[s.status] || s.status}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatMoney(s.totalAmount, cur)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num text-xs whitespace-nowrap">
                          <span
                            className={
                              s.balanceDue > 0
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }
                          >
                            {s.balanceDue > 0 ? formatMoney(s.balanceDue, cur) : 'Paid'}
                          </span>
                        </td>
                        {isOwner && (
                          <td className="px-4 py-3 text-right font-mono-num text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {s.status === 'cancelled' ? '—' : formatMoney(getSaleProfit(s), cur)}
                          </td>
                        )}
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSale(s);
                              setPrintMode(false);
                              setEditingSale(false);
                              setShowCancelConfirm(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-400 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Open
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ErpTablePagination
              totalItems={filteredSales.length}
              currentPage={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </>
        )}
      </div>

      {/* HISTORICAL SALES IMPORT MODAL (Owner/Admin Only) */}
      {showHistoricalImport && isOwner && (
        <HistoricalSalesImportModal
          tenant={tenant}
          customers={customers}
          existingSales={sales}
          onClose={() => setShowHistoricalImport(false)}
          onImportComplete={onRefresh}
        />
      )}

      {/* NEW SALE ENTRY MODAL */}
      {showNewSale && (
        <RecordSaleModal
          tenant={tenant}
          products={products}
          productCosts={productCosts}
          customers={customers}
          isOwner={isOwner}
          onClose={() => setShowNewSale(false)}
          onCustomerCreated={onRefresh}
          onSavedAndOpenReceipt={async (savedSale) => {
            setShowNewSale(false);
            setSelectedSale(savedSale);
            setPrintMode(false);
            setEditingSale(false);
            setShowCancelConfirm(false);
            setFeedback({ type: 'ok', text: `Sale saved — Receipt ${savedSale.receiptNumber}` });
            await onRefresh();
          }}
        />
      )}

      {/* OPEN SALE DETAIL & CLEAN CUSTOMER RECEIPT MODAL */}
      {selectedSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white font-mono-num">
                  Receipt {selectedSale.receiptNumber}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedSale.saleDate} · Recorded by {selectedSale.soldByName}
                  {selectedSale.sourceRecordId ? ` · Source ID: ${selectedSale.sourceRecordId}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadSaleReceiptPdf(
                      selectedSale,
                      tenant,
                      settings,
                      selectedSale.customerPhone || selectedCustomer?.phone
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrintMode(true);
                    setTimeout(() => window.print(), 100);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Receipt
                </button>
                <button type="button" onClick={() => setSelectedSale(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-5">
              {/* Printable Customer Receipt (STRICTLY CUSTOMER-SAFE: NEVER shows buying prices, total cost, or profit!) */}
              <div className={`rounded-xl border border-slate-200 dark:border-slate-700 p-5 bg-white text-slate-900 ${printMode ? 'shadow-none' : ''}`}>
                <div className="text-center border-b border-slate-200 pb-3">
                  <div className="text-base font-extrabold text-[#0F2557]">{tenant.name}</div>
                  {tenant.tagline && <div className="text-[11px] text-slate-500">{tenant.tagline}</div>}
                  <div className="text-[11px] text-slate-600 mt-1">
                    {tenant.phone} {tenant.address ? `· ${tenant.address}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-xs py-3 border-b border-slate-100">
                  <div className="space-y-0.5">
                    <div>
                      <strong>Receipt:</strong> <span className="font-mono-num">{selectedSale.receiptNumber}</span>
                    </div>
                    <div>
                      <strong>Customer:</strong> {selectedSale.customerName}
                    </div>
                    {(selectedSale.customerPhone || selectedCustomer?.phone) && (
                      <div className="text-slate-600">
                        <strong>Phone:</strong> {selectedSale.customerPhone || selectedCustomer?.phone}
                      </div>
                    )}
                    {(selectedSale.customerLocation || selectedCustomer?.address) && (
                      <div className="text-slate-600">
                        <strong>Location:</strong> {selectedSale.customerLocation || selectedCustomer?.address}
                      </div>
                    )}
                  </div>
                  <div className="text-right space-y-0.5">
                    <div>
                      <strong>Date:</strong> <span className="font-mono-num">{selectedSale.saleDate}</span>
                    </div>
                    <div>
                      <strong>Status:</strong> {SALE_STATUS_LABELS[selectedSale.status] || selectedSale.status}
                    </div>
                    {(selectedSale.fulfilmentType || selectedSale.deliveryInfo) && (
                      <div className="text-slate-600">
                        <strong>Fulfilment:</strong>{' '}
                        {selectedSale.fulfilmentType === 'delivery' ? 'Delivery' : 'Office Pickup'}
                      </div>
                    )}
                  </div>
                </div>

                {selectedSale.deliveryInfo && (
                  <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-3 py-2 mt-2.5 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{selectedSale.deliveryInfo}</span>
                  </div>
                )}

                {isHistoricalAggregateSale ? (
                  <div className="my-3 rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1 text-xs">
                    <div className="text-[11px] font-bold uppercase text-slate-500">Items Purchased</div>
                    <div className="font-medium text-slate-900">{selectedSale.itemsDescription}</div>
                    <div className="text-[11px] text-slate-500">
                      Preserved from historical transaction record (aggregate item list).
                    </div>
                  </div>
                ) : (
                  <table className="w-full text-xs my-3">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 text-left">Item</th>
                        <th className="py-1.5 text-right">Qty</th>
                        <th className="py-1.5 text-right">Price</th>
                        <th className="py-1.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedSale.items.map((item, idx) => (
                        <tr key={`${item.productId}-${idx}`}>
                          <td className="py-1.5 font-medium">{item.name}</td>
                          <td className="py-1.5 text-right font-mono-num">{item.qty}</td>
                          <td className="py-1.5 text-right font-mono-num">{formatMoney(item.unitPrice, cur)}</td>
                          <td className="py-1.5 text-right font-mono-num font-semibold">{formatMoney(item.total, cur)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                <div className="border-t border-slate-200 pt-2.5 space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Subtotal</span>
                    <span className="font-mono-num">{formatMoney(selectedSale.subtotal, cur)}</span>
                  </div>
                  {selectedSale.discount > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Discount</span>
                      <span className="font-mono-num">-{formatMoney(selectedSale.discount, cur)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-[#0F2557] pt-1">
                    <span>Total</span>
                    <span className="font-mono-num">{formatMoney(selectedSale.totalAmount, cur)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>Amount Paid</span>
                    <span className="font-mono-num font-semibold">{formatMoney(selectedSale.amountPaid, cur)}</span>
                  </div>
                  <div className="flex justify-between font-semibold">
                    <span className={selectedSale.balanceDue > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                      Outstanding Balance
                    </span>
                    <span className={`font-mono-num ${selectedSale.balanceDue > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {selectedSale.balanceDue > 0 ? formatMoney(selectedSale.balanceDue, cur) : 'PAID IN FULL'}
                    </span>
                  </div>
                </div>

                {selectedSale.notes && (
                  <div className="mt-3 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                    <strong>Notes:</strong> {selectedSale.notes}
                  </div>
                )}

                <div className="text-center text-[11px] text-slate-500 mt-4 pt-2 border-t border-dashed border-slate-200">
                  {settings?.receiptFooter || 'Thank you for choosing us.'}
                </div>
              </div>

              {/* OWNER-ONLY INTERNAL FINANCIAL BREAKDOWN (NEVER printed, NEVER shown to non-owners) */}
              {isOwner && (
                <div className="no-print rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#132B67] dark:text-sky-300">
                      <Lock className="w-3.5 h-3.5" />
                      Owner Financial Breakdown (Private — Excluded from Customer Receipts)
                    </div>
                  </div>
                  <div
                    className={`grid grid-cols-2 ${
                      (selectedFinancial?.directCost ?? selectedSale.directCost ?? 0) > 0
                        ? 'sm:grid-cols-4'
                        : 'sm:grid-cols-3'
                    } gap-3 text-xs`}
                  >
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Total Buying Cost</div>
                      <div className="font-mono-num font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatMoney(selectedFinancial ? selectedFinancial.totalCost : selectedSale.costOfGoods, cur)}
                      </div>
                    </div>
                    {(selectedFinancial?.directCost ?? selectedSale.directCost ?? 0) > 0 && (
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                        <div className="text-[10px] font-bold uppercase text-slate-500">Direct Costs</div>
                        <div className="font-mono-num font-bold text-slate-900 dark:text-white mt-0.5">
                          {formatMoney(selectedFinancial?.directCost ?? selectedSale.directCost ?? 0, cur)}
                        </div>
                      </div>
                    )}
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Total Sales</div>
                      <div className="font-mono-num font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatMoney(selectedSale.totalAmount, cur)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                        Net Profit
                      </div>
                      <div className="font-mono-num font-bold text-emerald-800 dark:text-emerald-200 mt-0.5">
                        {selectedSale.status === 'cancelled'
                          ? 'Cancelled'
                          : formatMoney(getSaleProfit(selectedSale), cur)}
                      </div>
                    </div>
                  </div>
                  {selectedFinancial && selectedFinancial.itemCosts && selectedFinancial.itemCosts.length > 0 && !isHistoricalAggregateSale && (
                    <div className="text-[11px] border-t border-slate-200 dark:border-slate-700 pt-2 space-y-1">
                      <div className="font-semibold text-slate-600 dark:text-slate-300">Locked Buying Cost Snapshot:</div>
                      {selectedFinancial.itemCosts.map((ic, idx) => {
                        const matchedLine = selectedSale.items.find((i) => i.productId === ic.productId);
                        return (
                          <div key={idx} className="flex justify-between font-mono-num text-slate-600 dark:text-slate-400">
                            <span className="font-sans">{matchedLine?.name || ic.productId} ×{ic.qty}</span>
                            <span>
                              Buy @ {formatMoney(ic.unitCost, cur)} = {formatMoney(ic.totalCost, cur)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Historical Review Flags Panel */}
              {hasActionableReviewFlags(selectedSale) && (
                <div className="no-print rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                      <AlertTriangle className="w-4 h-4" />
                      Historical Data Review Flags
                    </div>
                    {isOwner && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleClearReviewFlags(selectedSale)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:text-amber-100 bg-amber-200/70 dark:bg-amber-800/60 hover:bg-amber-200 rounded-lg"
                      >
                        Mark Reviewed
                      </button>
                    )}
                  </div>
                  <ul className="list-disc pl-5 text-xs text-amber-800 dark:text-amber-300 space-y-0.5">
                    {(selectedSale.reviewFlags || [])
                      .filter((f) => f !== 'AGGREGATE_ITEMS_ONLY')
                      .map((flag, idx) => (
                        <li key={idx}>
                          {REVIEW_FLAG_LABELS[flag as HistoricalReviewFlag] || flag}
                        </li>
                      ))}
                  </ul>
                </div>
              )}

              {/* Complete Deduplicated Payment History */}
              {((Array.isArray(selectedSale.payments) && selectedSale.payments.length > 0) ||
                selectedExtraDebtPayments.length > 0) && (
                <div className="no-print space-y-2">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Payment History
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
                    {(selectedSale.payments || []).map((p, idx) => (
                      <div key={`sp-${idx}`} className="px-3.5 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold capitalize">{p.method.replace('_', ' ')}</span>
                          <span className="text-slate-500 ml-2">{p.reference}</span>
                        </div>
                        <div className="text-right">
                          <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(p.amount, cur)}
                          </span>
                          <span className="text-[11px] text-slate-400 ml-2">
                            {p.paidAt.slice(0, 10)} · {p.recordedBy}
                          </span>
                        </div>
                      </div>
                    ))}
                    {selectedExtraDebtPayments.map((dp) => (
                      <div key={`dp-${dp.id}`} className="px-3.5 py-2 flex items-center justify-between gap-2 bg-sky-50/40 dark:bg-sky-950/20">
                        <div>
                          <span className="font-semibold capitalize">{dp.paymentMethod.replace('_', ' ')}</span>
                          <span className="text-slate-500 ml-2">Debt Repayment · {dp.reference || 'Ledger entry'}</span>
                        </div>
                        <div className="text-right">
                          <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(dp.amount, cur)}
                          </span>
                          <span className="text-[11px] text-slate-400 ml-2">
                            {dp.paidDate || dp.createdAt?.toDate?.()?.toISOString?.()?.slice(0, 10) || '—'} · {dp.recordedByName}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Record Additional Payment (Multiple payments support, duplicate-protected) */}
              {canWrite && selectedSale.status !== 'cancelled' && selectedSale.balanceDue > 0 && (
                <form
                  onSubmit={handleAddPayment}
                  className="no-print p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                    <Wallet className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                    Add Payment (Remaining: {formatMoney(selectedSale.balanceDue, cur)})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="number"
                      min={1}
                      max={selectedSale.balanceDue}
                      required
                      value={addPayAmount}
                      onChange={(e) => setAddPayAmount(e.target.value)}
                      placeholder={`Up to ${selectedSale.balanceDue}`}
                      className="px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                    <select
                      value={addPayMethod}
                      onChange={(e) => setAddPayMethod(e.target.value as PaymentMethod)}
                      className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      <option value="cash">Cash</option>
                      <option value="mobile_money">Mobile Money</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="card">Card</option>
                    </select>
                    <input
                      type="text"
                      value={addPayRef}
                      onChange={(e) => setAddPayRef(e.target.value)}
                      placeholder="Reference / Tx ID"
                      className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Record Payment
                  </button>
                </form>
              )}

              {/* Status Transition, Edit & Cancel Controls */}
              {canWrite && selectedSale.status !== 'cancelled' && (
                <div className="no-print flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Update Status:
                    </span>
                    <select
                      value={selectedSale.status}
                      disabled={saving}
                      onChange={(e) => handleStatusChange(selectedSale, e.target.value as SaleStatus)}
                      className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      {ALL_STATUSES.filter((s) => s !== 'cancelled').map((st) => (
                        <option key={st} value={st}>
                          {SALE_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSale((v) => !v);
                          setEditSaleDate(selectedSale.saleDate);
                          setEditSaleDiscount(String(selectedSale.discount || 0));
                          setEditSaleNotes(selectedSale.notes || '');
                          setEditFulfilmentType(selectedSale.fulfilmentType || 'collection');
                          setEditDeliveryInfo(selectedSale.deliveryInfo || '');
                          setEditItemsDescription(selectedSale.itemsDescription || '');
                          setShowCancelConfirm(false);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#162C6B] dark:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        {editingSale ? 'Close Edit' : 'Edit Sale'}
                      </button>
                    )}

                    {isOwner && !showCancelConfirm && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowCancelConfirm(true);
                          setEditingSale(false);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Cancel Sale
                      </button>
                    )}
                  </div>
                </div>
              )}

              {editingSale && isOwner && selectedSale.status !== 'cancelled' && (
                <form
                  onSubmit={handleSaveSaleEdits}
                  className="no-print p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Edit Sale Details (Audit-logged · Receipt number {selectedSale.receiptNumber} is immutable)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Transaction Date
                      </label>
                      <input
                        type="date"
                        value={editSaleDate}
                        onChange={(e) => setEditSaleDate(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Discount ({cur})
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={selectedSale.subtotal}
                        value={editSaleDiscount}
                        onChange={(e) => setEditSaleDiscount(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Fulfilment Type
                      </label>
                      <select
                        value={editFulfilmentType}
                        onChange={(e) => setEditFulfilmentType(e.target.value as 'collection' | 'delivery')}
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        <option value="collection">In-Shop Collection</option>
                        <option value="delivery">Delivery / Dispatch</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Delivery / Collection Info
                      </label>
                      <input
                        type="text"
                        value={editDeliveryInfo}
                        onChange={(e) => setEditDeliveryInfo(e.target.value)}
                        placeholder="Address, parcel ref, or pickup note..."
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  </div>
                  {isHistoricalAggregateSale && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Items Description
                      </label>
                      <input
                        type="text"
                        value={editItemsDescription}
                        onChange={(e) => setEditItemsDescription(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Transaction Notes
                    </label>
                    <input
                      type="text"
                      value={editSaleNotes}
                      onChange={(e) => setEditSaleNotes(e.target.value)}
                      placeholder="Optional note..."
                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingSale(false)}
                      className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-50 rounded-lg"
                    >
                      {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              )}

              {showCancelConfirm && isOwner && (
                <div className="no-print p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-2">
                  <div className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                    Provide cancellation reason (recorded in immutable Audit Trail):
                  </div>
                  <input
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Reason for cancelling this sale..."
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-700 rounded-lg"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCancelConfirm(false)}
                      className="px-3 py-1.5 text-xs text-slate-600"
                    >
                      Keep Sale
                    </button>
                    <button
                      type="button"
                      disabled={saving || !cancelReason.trim()}
                      onClick={handleCancelSale}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                    >
                      Confirm Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
