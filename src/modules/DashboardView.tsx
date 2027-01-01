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
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  CreditCard,
  ExternalLink,
  Link2,
  Package,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Sunrise,
  Sun,
  Moon,
  TrendingUp,
  User,
  UserCheck,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import {
  FollowUpSmsComposerModal,
  type QuickSmsContact,
} from '../components/FollowUpSmsComposerModal';
import {
  MoveToCustomerModal,
  type MoveToCustomerTarget,
} from '../components/MoveToCustomerModal';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { useLanguage } from '../contexts/LanguageContext';
import { formatUserError } from '../lib/firebase';
import {
  findCustomerByNormalizedPhone,
  updateFollowUpStatus,
} from '../lib/firestoreService';
import {
  classifyFollowUpPriority,
  detectNonPurchasingCustomers72h,
  getDueDosageReminders,
  isTabasamuTenant,
  sortFollowUpRowsByPriority,
  type FollowUpPriorityBucket,
} from '../lib/followUpEngine';
import { isSupplementShopTenant } from '../lib/industryModules';
import { computeSupplementCapitalSummary } from '../lib/supplementCapitalEngine';
import { daysUntil, formatDate, formatDateTime, formatMoney, todayIsoDate } from '../lib/format';
import type {
  AuditLog,
  Customer,
  Debt,
  DebtPayment,
  DosageFollowUp,
  Employee,
  Expense,
  FollowUpConversation,
  FollowUpItem,
  FollowUpStatus,
  NoPurchaseFollowUp,
  PlatformNotification,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  SmsConfig,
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
  employees?: Employee[];
  followUps?: FollowUpItem[];
  dosageFollowUps?: DosageFollowUp[];
  noPurchaseFollowUps?: NoPurchaseFollowUp[];
  smsConfig?: SmsConfig | null;
  canManageFollowUps?: boolean;
  auditLogs?: AuditLog[];
  notifications: PlatformNotification[];
  loading: boolean;
  onRefresh: () => void | Promise<void>;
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
  employees = [],
  followUps = [],
  dosageFollowUps = [],
  noPurchaseFollowUps = [],
  smsConfig = null,
  canManageFollowUps = false,
  auditLogs = [],
  notifications,
  loading,
  onRefresh,
  onNavigate,
}) => {
  const { language } = useLanguage();
  const isTabasamuShop = useMemo(() => isTabasamuTenant(tenant.name), [tenant.name]);
  const [preset, setPreset] = useState<DateRangePreset>('month');
  const [now, setNow] = useState(() => new Date());
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [customTo, setCustomTo] = useState(todayIsoDate);

  // Follow-Up Command Center state
  const [followUpFilter, setFollowUpFilter] = useState<
    'pending' | 'overdue' | 'due_today' | 'upcoming' | 'dosage' | 'all'
  >('pending');
  const [followUpSearch, setFollowUpSearch] = useState('');
  const [followUpPageSize, setFollowUpPageSize] = useState<number>(10);
  const [followUpPage, setFollowUpPage] = useState<number>(1);
  const [smsTarget, setSmsTarget] = useState<QuickSmsContact | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveToCustomerTarget | null>(null);
  const [completingRowKey, setCompletingRowKey] = useState<string | null>(null);
  const [activeFollowUpDetail, setActiveFollowUpDetail] = useState<string | null>(null);
  const [detailStatus, setDetailStatus] = useState<FollowUpStatus>('upcoming');
  const [detailDueDate, setDetailDueDate] = useState('');
  const [detailScheduledTime, setDetailScheduledTime] = useState('');
  const [detailAssignedUid, setDetailAssignedUid] = useState('');
  const [detailAssignedName, setDetailAssignedName] = useState('');
  const [detailCustomerNotes, setDetailCustomerNotes] = useState('');
  const [detailNewNote, setDetailNewNote] = useState('');
  const [detailNoteMethod, setDetailNoteMethod] = useState<'call' | 'whatsapp' | 'sms' | 'in_person'>('call');
  const [detailNoteOutcome, setDetailNoteOutcome] = useState('');
  const [detailSaving, setDetailSaving] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [followUpNotice, setFollowUpNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clock = useMemo(() => getEatClockParts(now), [now]);

  const todayStr = todayIsoDate();

  const dueDosageReminders = useMemo(
    () => getDueDosageReminders(dosageFollowUps, todayStr),
    [dosageFollowUps, todayStr]
  );

  const nonPurchasing72h = useMemo(
    () =>
      detectNonPurchasingCustomers72h(
        customers,
        sales,
        noPurchaseFollowUps,
        tenant.name,
        language
      ),
    [customers, sales, noPurchaseFollowUps, tenant.name, language]
  );

  type DashboardFollowUpRow = {
    rowKey: string;
    sourceId: string;
    sourceKind: 'general' | 'dosage' | 'no_purchase_72h';
    name: string;
    phone: string;
    customerId: string;
    dueDate: string;
    scheduledTime?: string;
    lastContactDate?: string;
    priorityBucket: FollowUpPriorityBucket;
    statusLabel: string;
    statusTone: 'overdue' | 'due_today' | 'upcoming' | 'moved' | 'done' | 'contacted';
    isPending: boolean;
    isMoved: boolean;
    reasonOrProduct: string;
    assignedStaffUid?: string;
    assignedStaffName?: string;
    notes?: string;
    conversationsCount?: number;
    followUpItem?: FollowUpItem;
    dosageFollowUp?: DosageFollowUp;
  };

  const allFollowUpRows = useMemo<DashboardFollowUpRow[]>(() => {
    const rows: DashboardFollowUpRow[] = [];

    for (const f of followUps) {
      let effStatus: FollowUpStatus = f.status;
      if (f.status === 'moved_to_customers' || Boolean(f.movedToCustomerAt)) {
        effStatus = 'moved_to_customers';
      } else if (
        f.status !== 'completed' &&
        f.status !== 'no_further_action' &&
        f.status !== 'contacted' &&
        f.status !== 'interested' &&
        f.dueDate
      ) {
        if (f.dueDate < todayStr) effStatus = 'overdue';
        else if (f.dueDate === todayStr) effStatus = 'due_today';
        else effStatus = 'upcoming';
      }
      const isMoved = effStatus === 'moved_to_customers';
      const isDone = effStatus === 'completed' || effStatus === 'no_further_action' || isMoved;
      const isPending = !isDone;
      const { bucket } = classifyFollowUpPriority(f.dueDate, isPending, todayStr);
      const latestConvDate =
        f.conversations && f.conversations.length > 0
          ? f.conversations[f.conversations.length - 1]?.date || ''
          : '';
      const matchedCust =
        (f.customerId ? customers.find((c) => c.id === f.customerId) : null) ||
        findCustomerByNormalizedPhone(customers, f.customerPhone || '');
      const lastContactDate = latestConvDate || f.lastVisitDate || matchedCust?.lastFollowUpDate || '';

      rows.push({
        rowKey: `gen_${f.id}`,
        sourceId: f.id,
        sourceKind: 'general',
        name: f.customerName,
        phone: f.customerPhone || '',
        customerId: f.customerId || matchedCust?.id || '',
        dueDate: f.dueDate || '',
        scheduledTime: f.scheduledTime || '',
        lastContactDate,
        priorityBucket: bucket,
        statusLabel:
          effStatus === 'moved_to_customers'
            ? 'Moved to Customers'
            : effStatus.replace(/_/g, ' '),
        statusTone: isMoved
          ? 'moved'
          : bucket === 'overdue'
            ? 'overdue'
            : bucket === 'due_today'
              ? 'due_today'
              : effStatus === 'completed' || effStatus === 'no_further_action'
                ? 'done'
                : effStatus === 'contacted' || effStatus === 'interested'
                  ? 'contacted'
                  : 'upcoming',
        isPending,
        isMoved,
        reasonOrProduct: f.reason || 'Customer Care Follow-Up',
        assignedStaffUid: f.assignedToUid || '',
        assignedStaffName: f.assignedToName || '',
        notes: f.customerNotes || '',
        conversationsCount: f.conversations?.length || 0,
        followUpItem: f,
      });
    }

    for (const d of dosageFollowUps) {
      const m10 = d.milestones?.day_10;
      const m20 = d.milestones?.day_20;
      const m30 = d.milestones?.day_30;
      const nextPending = [m10, m20, m30].find((m) => m && m.status === 'pending') || null;
      const dueDate = nextPending?.dueDate || d.dosageDate;
      const isPending = Boolean(nextPending);
      const { bucket } = classifyFollowUpPriority(dueDate, isPending, todayStr);
      const isOverdue = bucket === 'overdue';
      const isDueToday = bucket === 'due_today';
      const isMoved = Boolean(d.movedToCustomerAt);
      const sentDates = [m10, m20, m30]
        .filter((m) => m && (m.sentAt || m.status === 'approved_sent'))
        .map((m) => (m?.sentAt || m?.dueDate || '').slice(0, 10))
        .filter(Boolean)
        .sort();
      const lastContactDate = sentDates.length > 0 ? sentDates[sentDates.length - 1] : d.dosageDate || '';

      rows.push({
        rowKey: `dos_${d.id}`,
        sourceId: d.id,
        sourceKind: 'dosage',
        name: d.patientName,
        phone: d.phone || '',
        customerId: d.customerId || '',
        dueDate,
        lastContactDate,
        priorityBucket: bucket,
        statusLabel: nextPending
          ? isOverdue
            ? `Day ${nextPending.day} Overdue`
            : isDueToday
              ? `Day ${nextPending.day} Due Today`
              : `Day ${nextPending.day} Scheduled`
          : 'Dosage Completed',
        statusTone: isOverdue
          ? 'overdue'
          : isDueToday
            ? 'due_today'
            : nextPending
              ? 'upcoming'
              : 'done',
        isPending,
        isMoved,
        reasonOrProduct: `Dosage: ${d.productName}`,
        assignedStaffUid: d.responsibleStaffUid || '',
        assignedStaffName: d.responsibleStaffName || '',
        notes: d.notes || '',
        dosageFollowUp: d,
      });
    }

    for (const cand of nonPurchasing72h) {
      const dueDate = cand.dueAtIso.slice(0, 10);
      const { bucket } = classifyFollowUpPriority(dueDate, true, todayStr);
      rows.push({
        rowKey: `np_${cand.customer.id}`,
        sourceId: cand.customer.id,
        sourceKind: 'no_purchase_72h',
        name: cand.customer.fullName,
        phone: cand.customer.phone || '',
        customerId: cand.customer.id,
        dueDate,
        lastContactDate: cand.customer.lastFollowUpDate || cand.registeredAtIso.slice(0, 10),
        priorityBucket: bucket,
        statusLabel: `72h No Purchase (${cand.hoursSinceRegistration}h)`,
        statusTone: bucket === 'overdue' ? 'overdue' : 'due_today',
        isPending: true,
        isMoved: cand.customer.customerType === 'existing',
        reasonOrProduct: 'Registered >= 72h with 0 purchases',
        assignedStaffUid: '',
        assignedStaffName: cand.customer.assignedStaffName || '',
        notes: cand.customer.notes || '',
      });
    }

    return sortFollowUpRowsByPriority(rows, todayStr);
  }, [followUps, dosageFollowUps, nonPurchasing72h, customers, todayStr]);

  const followUpCounts = useMemo(() => {
    let overdue = 0;
    let dueToday = 0;
    let upcoming = 0;
    let pending = 0;
    for (const r of allFollowUpRows) {
      if (r.isPending) pending += 1;
      if (r.priorityBucket === 'overdue') overdue += 1;
      else if (r.priorityBucket === 'due_today') dueToday += 1;
      else if (r.priorityBucket === 'upcoming') upcoming += 1;
    }
    return { overdue, dueToday, upcoming, pending };
  }, [allFollowUpRows]);

  const visibleDashboardFollowUps = useMemo(() => {
    const q = followUpSearch.trim().toLowerCase();
    return allFollowUpRows.filter((r) => {
      if (followUpFilter === 'pending' && !r.isPending) return false;
      if (followUpFilter === 'overdue' && r.priorityBucket !== 'overdue') return false;
      if (followUpFilter === 'due_today' && r.priorityBucket !== 'due_today') return false;
      if (followUpFilter === 'upcoming' && r.priorityBucket !== 'upcoming') return false;
      if (followUpFilter === 'dosage' && r.sourceKind !== 'dosage') return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q) ||
        r.reasonOrProduct.toLowerCase().includes(q) ||
        (r.assignedStaffName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
      );
    });
  }, [allFollowUpRows, followUpFilter, followUpSearch]);

  useEffect(() => {
    setFollowUpPage(1);
  }, [followUpFilter, followUpSearch, followUpPageSize]);

  const totalFollowUpPages = Math.max(
    1,
    Math.ceil(visibleDashboardFollowUps.length / followUpPageSize)
  );
  const clampedFollowUpPage = Math.min(followUpPage, totalFollowUpPages);
  const paginatedFollowUps = useMemo(() => {
    if (followUpPageSize >= 9999) return visibleDashboardFollowUps;
    const start = (clampedFollowUpPage - 1) * followUpPageSize;
    return visibleDashboardFollowUps.slice(start, start + followUpPageSize);
  }, [visibleDashboardFollowUps, clampedFollowUpPage, followUpPageSize]);

  const selectedDetailRow = useMemo(
    () => (activeFollowUpDetail ? allFollowUpRows.find((r) => r.rowKey === activeFollowUpDetail) || null : null),
    [activeFollowUpDetail, allFollowUpRows]
  );

  const openFollowUpDetailModal = (row: DashboardFollowUpRow) => {
    setActiveFollowUpDetail(row.rowKey);
    setDetailStatus(row.followUpItem?.status || 'upcoming');
    setDetailDueDate(row.dueDate || todayStr);
    setDetailScheduledTime(row.scheduledTime || '');
    setDetailAssignedUid(row.assignedStaffUid || '');
    setDetailAssignedName(row.assignedStaffName || '');
    setDetailCustomerNotes(row.notes || '');
    setDetailNewNote('');
    setDetailNoteMethod('call');
    setDetailNoteOutcome('');
    setDetailError(null);
  };

  const handleQuickMarkCompleted = async (row: DashboardFollowUpRow) => {
    if (!canManageFollowUps || !row.followUpItem) return;
    setCompletingRowKey(row.rowKey);
    setFollowUpNotice(null);
    try {
      await updateFollowUpStatus(tenant.id, row.followUpItem.id, {
        status: 'completed',
      });
      setFollowUpNotice({
        type: 'success',
        text: `Marked follow-up for ${row.name} as completed.`,
      });
      await onRefresh();
    } catch (err) {
      setFollowUpNotice({
        type: 'error',
        text: formatUserError(err, 'Could not mark follow-up as completed.'),
      });
    } finally {
      setCompletingRowKey(null);
    }
  };

  const handleSaveFollowUpDetail = async (overrideStatus?: FollowUpStatus) => {
    if (!selectedDetailRow || !selectedDetailRow.followUpItem || !canManageFollowUps) return;
    setDetailSaving(true);
    setDetailError(null);
    try {
      const targetItem = selectedDetailRow.followUpItem;
      const finalStatus = overrideStatus || detailStatus;
      const trimmedNote = detailNewNote.trim();
      const updatedConversations: FollowUpConversation[] | undefined = trimmedNote
        ? [
            ...(targetItem.conversations || []),
            {
              date: todayIsoDate(),
              staffName: userDisplayName || 'Staff',
              method: detailNoteMethod,
              notes: trimmedNote,
              outcome:
                detailNoteOutcome.trim() ||
                (finalStatus === 'completed' ? 'Completed follow-up' : 'Follow-up note logged'),
              nextFollowUpDate: detailDueDate || targetItem.dueDate || '',
            },
          ]
        : undefined;

      const mergedCustomerNotes = trimmedNote
        ? detailCustomerNotes.trim()
          ? `${detailCustomerNotes.trim()} | ${todayIsoDate()}: ${trimmedNote}`
          : `${todayIsoDate()}: ${trimmedNote}`
        : detailCustomerNotes;

      await updateFollowUpStatus(tenant.id, targetItem.id, {
        status: finalStatus,
        dueDate: detailDueDate || targetItem.dueDate,
        scheduledTime: detailScheduledTime,
        customerNotes: mergedCustomerNotes,
        assignedToUid: detailAssignedUid,
        assignedToName: detailAssignedName,
        ...(updatedConversations ? { conversations: updatedConversations } : {}),
      });
      setActiveFollowUpDetail(null);
      setFollowUpNotice({
        type: 'success',
        text:
          finalStatus === 'completed'
            ? `Follow-up for ${selectedDetailRow.name} marked completed and saved.`
            : `Updated follow-up schedule and notes for ${selectedDetailRow.name}.`,
      });
      await onRefresh();
    } catch (err) {
      setDetailError(formatUserError(err, 'Unable to update follow-up right now.'));
    } finally {
      setDetailSaving(false);
    }
  };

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
  const expiryMs = tenant.subscriptionExpiresAt?.toDate
    ? tenant.subscriptionExpiresAt.toDate().getTime()
    : 0;
  const expiryDisplay = tenant.subscriptionExpiresAt
    ? formatDateTime(tenant.subscriptionExpiresAt)
    : '—';
  const nextDueDisplay = formatDate(tenant.nextPaymentDueAt || tenant.subscriptionExpiresAt);
  const isSubExpiredOrSuspended =
    tenant.subscriptionStatus === 'expired' ||
    tenant.subscriptionStatus === 'suspended' ||
    (expiryMs > 0 && expiryMs <= Date.now()) ||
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

  const activeEmployeesList = useMemo(
    () => employees.filter((e) => e.isActive !== false && e.status !== 'suspended' && e.status !== 'inactive'),
    [employees]
  );

  const followUpCommandCenterSection = (
    <section
      aria-label="Follow-Up Command Center"
      className={`bg-white dark:bg-slate-900 rounded-2xl overflow-hidden shadow-[0_6px_22px_-10px_rgba(15,23,42,0.12)] ${
        isTabasamuShop
          ? 'border-2 border-[#132B67]/25 dark:border-sky-700/50'
          : 'border border-slate-200 dark:border-slate-800'
      }`}
    >
      <div
        className={`px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3 ${
          isTabasamuShop
            ? 'bg-gradient-to-r from-[#0B1F52]/[0.05] via-sky-50/60 to-white dark:from-slate-800/80 dark:via-slate-900 dark:to-slate-900'
            : 'bg-slate-50/70 dark:bg-slate-800/40'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#132B67] text-white flex items-center justify-center shrink-0 shadow-xs">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  {isTabasamuShop
                    ? 'Priority Follow-Up Queue — TABASAMU FERTILITY CARE'
                    : 'Pending Follow-Ups & Follow-Up Customers'}
                </h2>
                {followUpCounts.overdue > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-bold font-mono-num rounded-md bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                    {followUpCounts.overdue} overdue
                  </span>
                )}
                {followUpCounts.dueToday > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-bold font-mono-num rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    {followUpCounts.dueToday} due today
                  </span>
                )}
                <span className="px-2 py-0.5 text-[11px] font-bold font-mono-num rounded-md bg-sky-100 dark:bg-sky-950/70 text-sky-900 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                  {followUpCounts.upcoming} upcoming
                </span>
                {dueDosageReminders.length > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-bold font-mono-num rounded-md bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300">
                    {dueDosageReminders.length} dosage due
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Sorted automatically: Overdue first, then Due Today, then Upcoming. Contact, reschedule, assign staff, add notes, or mark completed directly.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={followUpSearch}
                onChange={(e) => setFollowUpSearch(e.target.value)}
                placeholder="Search customer, phone, staff..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
              />
            </div>

            <button
              type="button"
              onClick={() => onNavigate('followups')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#132B67] dark:text-sky-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl whitespace-nowrap"
            >
              Open Follow-Ups
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Filter Tabs + Page Size Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1 text-xs font-semibold">
            {(
              [
                { id: 'pending', label: `Pending (${followUpCounts.pending})` },
                { id: 'overdue', label: `Overdue (${followUpCounts.overdue})` },
                { id: 'due_today', label: `Due Today (${followUpCounts.dueToday})` },
                { id: 'upcoming', label: `Upcoming (${followUpCounts.upcoming})` },
                { id: 'dosage', label: `Dosage (${dosageFollowUps.length})` },
                { id: 'all', label: `All (${allFollowUpRows.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFollowUpFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ${
                  followUpFilter === tab.id
                    ? tab.id === 'overdue'
                      ? 'bg-rose-600 text-white'
                      : tab.id === 'due_today'
                        ? 'bg-amber-600 text-white'
                        : 'bg-[#132B67] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Rows:</span>
            {([10, 25, 9999] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setFollowUpPageSize(sz)}
                className={`px-2 py-1 rounded-lg font-semibold border transition-colors ${
                  followUpPageSize === sz
                    ? 'bg-[#132B67] text-white border-[#132B67]'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {sz >= 9999 ? 'All' : sz}
              </button>
            ))}
          </div>
        </div>
      </div>

      {followUpNotice && (
        <div
          className={`mx-5 mt-3 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-xs font-medium ${
            followUpNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {followUpNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            {followUpNotice.text}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="font-bold underline"
            >
              View Customers
            </button>
            <button
              type="button"
              onClick={() => setFollowUpNotice(null)}
              className="opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {visibleDashboardFollowUps.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {allFollowUpRows.length === 0
            ? 'No follow-up customers scheduled yet. Open Follow-Ups to record patient dosage plans or schedule customer care follow-ups.'
            : 'No follow-ups match the selected priority filter or search query.'}
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-800/30">
                  <th className="px-5 py-2.5">Customer &amp; Phone</th>
                  <th className="px-4 py-2.5">Subject / Product</th>
                  <th className="px-4 py-2.5">Scheduled &amp; Last Contact</th>
                  <th className="px-4 py-2.5">Assigned Staff</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-5 py-2.5 text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedFollowUps.map((row) => {
                  const matchedCust =
                    (row.customerId
                      ? customers.find((c) => c.id === row.customerId)
                      : null) || findCustomerByNormalizedPhone(customers, row.phone);

                  const statusBadgeCls =
                    row.statusTone === 'overdue'
                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                      : row.statusTone === 'due_today'
                        ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                        : row.statusTone === 'moved' || row.statusTone === 'done'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : row.statusTone === 'contacted'
                            ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800'
                            : 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';

                  return (
                    <tr
                      key={row.rowKey}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                        row.priorityBucket === 'overdue'
                          ? 'bg-rose-50/25 dark:bg-rose-950/10'
                          : row.priorityBucket === 'due_today'
                            ? 'bg-amber-50/20 dark:bg-amber-950/10'
                            : ''
                      }`}
                    >
                      <td className="px-5 py-3">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openFollowUpDetailModal(row)}
                            className="hover:text-[#132B67] dark:hover:text-sky-400 hover:underline text-left"
                          >
                            {row.name}
                          </button>
                          {matchedCust && (
                            <button
                              type="button"
                              onClick={() => onNavigate('customers')}
                              title={`Open Customers — linked to ${matchedCust.fullName}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100"
                            >
                              <Link2 className="w-2.5 h-2.5" />
                              Customer
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {row.phone || 'No phone number'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 max-w-[230px]">
                        <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                          {row.reasonOrProduct}
                        </div>
                        <div className="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5 flex items-center gap-1.5">
                          <span>
                            {row.sourceKind === 'dosage'
                              ? 'Dosage Plan'
                              : row.sourceKind === 'no_purchase_72h'
                                ? '72h Outreach'
                                : 'Care Follow-Up'}
                          </span>
                          {(row.conversationsCount || 0) > 0 && (
                            <span className="text-sky-600 dark:text-sky-400 font-bold">
                              · {row.conversationsCount} {row.conversationsCount === 1 ? 'note' : 'notes'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <div
                          className={`font-mono-num font-bold ${
                            row.priorityBucket === 'overdue'
                              ? 'text-rose-700 dark:text-rose-400'
                              : row.priorityBucket === 'due_today'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {row.dueDate ? formatDate(row.dueDate) : '—'}
                          {row.scheduledTime ? ` · ${row.scheduledTime}` : ''}
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Last contact: {row.lastContactDate ? formatDate(row.lastContactDate) : 'None yet'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-medium">
                          <User className="w-3 h-3 text-slate-400 shrink-0" />
                          {row.assignedStaffName || 'Unassigned'}
                        </span>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusBadgeCls}`}
                        >
                          {row.statusLabel}
                        </span>
                      </td>

                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => openFollowUpDetailModal(row)}
                            title="View details, add notes, reschedule, or assign employee"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
                          >
                            <ClipboardList className="w-3.5 h-3.5" />
                            Details
                          </button>

                          {canManageFollowUps && row.followUpItem && row.isPending && (
                            <button
                              type="button"
                              disabled={completingRowKey === row.rowKey}
                              onClick={() => handleQuickMarkCompleted(row)}
                              title="Mark follow-up completed"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-lg transition-colors disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {completingRowKey === row.rowKey ? 'Saving...' : 'Done'}
                            </button>
                          )}

                          {canManageFollowUps && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setSmsTarget({
                                    name: row.name,
                                    phone: row.phone,
                                    customerId: matchedCust?.id || row.customerId || '',
                                    reason: row.reasonOrProduct,
                                    productName: row.dosageFollowUp?.productName,
                                    preferredChannel:
                                      row.dosageFollowUp?.preferredChannel === 'whatsapp'
                                        ? 'whatsapp'
                                        : 'sms',
                                    followUpItem: row.followUpItem || null,
                                  })
                                }
                                title="Send SMS or WhatsApp follow-up"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg transition-colors shadow-2xs"
                              >
                                <Send className="w-3.5 h-3.5" />
                                Contact
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setMoveTarget({
                                    sourceKind: row.sourceKind,
                                    fullName: row.name,
                                    phone: row.phone,
                                    customerId: matchedCust?.id || row.customerId || '',
                                    notes: row.notes,
                                    assignedStaffName: row.assignedStaffName,
                                    reason: row.followUpItem?.reason || row.reasonOrProduct,
                                    productName: row.dosageFollowUp?.productName,
                                    conversationsCount: row.conversationsCount,
                                    followUpItem: row.followUpItem || null,
                                    dosageFollowUp: row.dosageFollowUp || null,
                                  })
                                }
                                title={
                                  row.isMoved
                                    ? 'Already moved to Customers — click to sync or update details'
                                    : 'Transfer contact into Customers module'
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                                  row.isMoved
                                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                                    : 'text-white bg-emerald-600 hover:bg-emerald-700 shadow-2xs'
                                }`}
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                                {row.isMoved ? 'In Customers' : 'Move'}
                              </button>
                            </>
                          )}

                          {matchedCust && (
                            <button
                              type="button"
                              onClick={() => onNavigate('customers')}
                              title="Open Customer Directory"
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 rounded-lg transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Card List */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {paginatedFollowUps.map((row) => {
              const matchedCust =
                (row.customerId
                  ? customers.find((c) => c.id === row.customerId)
                  : null) || findCustomerByNormalizedPhone(customers, row.phone);

              const statusBadgeCls =
                row.statusTone === 'overdue'
                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                  : row.statusTone === 'due_today'
                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    : row.statusTone === 'moved' || row.statusTone === 'done'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';

              return (
                <div key={row.rowKey} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {row.name}
                      </div>
                      <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                        {row.phone || 'No phone number'}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusBadgeCls}`}
                    >
                      {row.statusLabel}
                    </span>
                  </div>

                  <div className="text-xs text-slate-700 dark:text-slate-300">
                    <div className="font-semibold">{row.reasonOrProduct}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Due: <strong>{row.dueDate ? formatDate(row.dueDate) : '—'}</strong></span>
                      <span>Staff: <strong>{row.assignedStaffName || 'Unassigned'}</strong></span>
                      <span>Last: {row.lastContactDate ? formatDate(row.lastContactDate) : 'None'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => openFollowUpDetailModal(row)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      Details / Reschedule
                    </button>
                    {canManageFollowUps && row.followUpItem && row.isPending && (
                      <button
                        type="button"
                        disabled={completingRowKey === row.rowKey}
                        onClick={() => handleQuickMarkCompleted(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Done
                      </button>
                    )}
                    {canManageFollowUps && (
                      <button
                        type="button"
                        onClick={() =>
                          setSmsTarget({
                            name: row.name,
                            phone: row.phone,
                            customerId: matchedCust?.id || row.customerId || '',
                            reason: row.reasonOrProduct,
                            productName: row.dosageFollowUp?.productName,
                            preferredChannel:
                              row.dosageFollowUp?.preferredChannel === 'whatsapp'
                                ? 'whatsapp'
                                : 'sms',
                            followUpItem: row.followUpItem || null,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-[#132B67] rounded-lg"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Contact
                      </button>
                    )}
                    {matchedCust && (
                      <button
                        type="button"
                        onClick={() => onNavigate('customers')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-lg"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Customer
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination Footer */}
          <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Showing{' '}
              <strong>
                {followUpPageSize >= 9999
                  ? `1–${visibleDashboardFollowUps.length}`
                  : `${(clampedFollowUpPage - 1) * followUpPageSize + 1}–${Math.min(
                      clampedFollowUpPage * followUpPageSize,
                      visibleDashboardFollowUps.length
                    )}`}
              </strong>{' '}
              of <strong>{visibleDashboardFollowUps.length}</strong> follow-up records
            </span>

            <div className="flex items-center gap-2">
              {followUpPageSize < 9999 && totalFollowUpPages > 1 && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={clampedFollowUpPage <= 1}
                    onClick={() => setFollowUpPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40"
                    aria-label="Previous follow-ups page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                    Page {clampedFollowUpPage} / {totalFollowUpPages}
                  </span>
                  <button
                    type="button"
                    disabled={clampedFollowUpPage >= totalFollowUpPages}
                    onClick={() => setFollowUpPage((p) => Math.min(totalFollowUpPages, p + 1))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40"
                    aria-label="Next follow-ups page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onNavigate('followups')}
                className="font-bold text-[#132B67] dark:text-sky-400 hover:underline whitespace-nowrap"
              >
                Full Follow-Up Module →
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );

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
                Expires <strong>{expiryDisplay}</strong> ({isSubExpiredOrSuspended ? '0 days left' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`})
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono-num text-xs text-indigo-700 dark:text-indigo-300">
                Next Payment Due: <strong>{nextDueDisplay}</strong>
              </span>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400">
              {isSubExpiredOrSuspended
                ? 'Operational access is restricted until your renewal payment is submitted and approved by System Admin.'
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

      {/* 6 Primary KPI Cards (Matches Reference Screenshot 3x2 Layout — Static Clean Skeleton on Initial Load) */}
      {loading && sales.length === 0 && products.length === 0 && customers.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-3 w-28 bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800" />
              </div>
              <div className="h-8 w-44 bg-slate-100 dark:bg-slate-800 rounded-lg" />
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
            <AnimatedMoney amount={kpis.totalSales} currency={cur} />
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
              <AnimatedMoney amount={kpis.grossProfit} currency={cur} />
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
                <AnimatedMoney amount={kpis.netAfterExpenses} currency={cur} />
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
            <AnimatedMoney amount={kpis.outstandingDebts} currency={cur} />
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
            <AnimatedMoney amount={kpis.paymentsReceived} currency={cur} />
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
            <AnimatedMoney amount={kpis.totalExpenses} currency={cur} />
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
              <AnimatedMoney amount={kpis.availableStockValue} currency={cur} />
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

      {/* SUPPLEMENT SHOP CAPITAL & BUYING COST SUMMARY (Owner & System Admin Only — Strictly Supplement Shops) */}
      {canViewAdminFinancials && isSupplementShopTenant(tenant) && (() => {
        const cap = computeSupplementCapitalSummary({
          sales,
          saleFinancials,
          expenses,
          products,
          productCosts,
          periodFrom: dateBounds.from,
          periodTo: dateBounds.to,
        });
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#132B67] dark:text-sky-400">
                  Supplement Shop Financial Summary ({dateBounds.from} to {dateBounds.to})
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                  Buying Cost &amp; Capital Tracking
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Auto-recalculated from actual product purchase costs × quantities sold, accounting for discounts, returns, and cancelled sales.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl"
              >
                Review &amp; Edit Buying Costs
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              {/* Primary Highlighted Metric: TOTAL BUYING COSTS (CAPITAL) */}
              <div className="sm:col-span-2 lg:col-span-2 rounded-xl bg-slate-900 dark:bg-slate-950 text-white p-4 border border-slate-800">
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-sky-300">
                  TOTAL BUYING COSTS (CAPITAL)
                </div>
                <div className="mt-1.5 text-2xl font-kpi-num font-extrabold tracking-tight text-white">
                  {formatMoney(cap.totalBuyingCostsCapital, cur)}
                </div>
                <div className="mt-1.5 text-[11px] text-slate-300">
                  {cap.verifiedCostSalesCount} of {cap.activeSalesCount} active sales have verified purchase cost
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Sales Revenue
                </div>
                <div className="mt-1 text-base font-kpi-num font-bold text-slate-900 dark:text-white">
                  {formatMoney(cap.totalSalesRevenue, cur)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {cap.activeSalesCount} active sales
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Gross Profit
                </div>
                <div
                  className={`mt-1 text-base font-kpi-num font-bold ${
                    cap.grossProfit >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatMoney(cap.grossProfit, cur)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Margin {cap.grossMarginPct.toFixed(1)}%
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Operating Expenses
                </div>
                <div className="mt-1 text-base font-kpi-num font-bold text-slate-900 dark:text-white">
                  {formatMoney(cap.operatingExpenses, cur)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Net after expenses below
                </div>
              </div>

              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Net Profit &amp; Margin
                </div>
                <div
                  className={`mt-1 text-base font-kpi-num font-bold ${
                    cap.netProfit >= 0
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatMoney(cap.netProfit, cur)}
                </div>
                <div className="mt-1 text-[11px] font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  Net Margin: {cap.profitMarginPct.toFixed(1)}%
                </div>
              </div>
            </div>

            {cap.missingCostSalesCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs">
                <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>{cap.missingCostSalesCount} sale record(s)</strong> in this period (worth{' '}
                    <span className="font-mono-num font-semibold">
                      {formatMoney(cap.missingCostRevenue, cur)}
                    </span>
                    ) are missing verified buying cost data. They are explicitly flagged rather than counted as zero cost.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('sales')}
                  className="px-3 py-1.5 text-xs font-bold text-amber-950 dark:text-amber-100 bg-amber-200/80 dark:bg-amber-800/70 hover:bg-amber-300/80 rounded-lg shrink-0"
                >
                  Fix Missing Costs in Sales
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Follow-Up Command Center in its standard position below KPI summary cards */}
      {followUpCommandCenterSection}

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

      {/* Quick SMS / WhatsApp Composer Modal */}
      {smsTarget && (
        <FollowUpSmsComposerModal
          tenant={tenant}
          smsConfig={smsConfig}
          contact={smsTarget}
          initialLanguage={language}
          onClose={() => setSmsTarget(null)}
          onSent={async (feedbackText) => {
            setSmsTarget(null);
            setFollowUpNotice({ type: 'success', text: feedbackText });
            await onRefresh();
          }}
        />
      )}

      {/* Move Follow-Up Contact to Customers Modal */}
      {moveTarget && (
        <MoveToCustomerModal
          tenant={tenant}
          customers={customers}
          target={moveTarget}
          onClose={() => setMoveTarget(null)}
          onTransferred={async (_res, feedbackText) => {
            setMoveTarget(null);
            setFollowUpNotice({ type: 'success', text: feedbackText });
            await onRefresh();
          }}
        />
      )}

      {/* Follow-Up Details, Reschedule, Assign Employee & Notes Modal */}
      {selectedDetailRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {selectedDetailRow.name}
                  </h3>
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {selectedDetailRow.statusLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedDetailRow.phone || 'No phone number'} · {selectedDetailRow.reasonOrProduct}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveFollowUpDetail(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
                aria-label="Close follow-up details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {detailError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {detailError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Scheduled Date</div>
                  <div className="font-mono-num font-bold text-slate-900 dark:text-white mt-0.5">
                    {selectedDetailRow.dueDate ? formatDate(selectedDetailRow.dueDate) : '—'}
                    {selectedDetailRow.scheduledTime ? ` · ${selectedDetailRow.scheduledTime}` : ''}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Last Contact</div>
                  <div className="font-mono-num font-bold text-slate-900 dark:text-white mt-0.5">
                    {selectedDetailRow.lastContactDate ? formatDate(selectedDetailRow.lastContactDate) : 'None logged'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Assigned Staff</div>
                  <div className="font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                    {selectedDetailRow.assignedStaffName || 'Unassigned'}
                  </div>
                </div>
              </div>

              {selectedDetailRow.followUpItem && canManageFollowUps ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Status
                      </label>
                      <select
                        value={detailStatus}
                        onChange={(e) => setDetailStatus(e.target.value as FollowUpStatus)}
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      >
                        <option value="upcoming">Upcoming</option>
                        <option value="due_today">Due Today</option>
                        <option value="overdue">Overdue</option>
                        <option value="contacted">Contacted</option>
                        <option value="interested">Interested</option>
                        <option value="completed">Completed</option>
                        <option value="no_further_action">No Further Action</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Reschedule Date
                      </label>
                      <input
                        type="date"
                        value={detailDueDate}
                        onChange={(e) => setDetailDueDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        Time (Optional)
                      </label>
                      <input
                        type="time"
                        value={detailScheduledTime}
                        onChange={(e) => setDetailScheduledTime(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Assign Employee
                    </label>
                    <select
                      value={detailAssignedUid}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setDetailAssignedUid(uid);
                        if (!uid) {
                          setDetailAssignedName('');
                        } else if (uid === tenant.ownerId) {
                          setDetailAssignedName(tenant.ownerName || userDisplayName);
                        } else {
                          const emp = activeEmployeesList.find((x) => x.userId === uid);
                          setDetailAssignedName(emp?.fullName || '');
                        }
                      }}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      <option value="">Unassigned</option>
                      {tenant.ownerId && (
                        <option value={tenant.ownerId}>
                          {tenant.ownerName || 'Shop Owner'} (Owner)
                        </option>
                      )}
                      {activeEmployeesList.map((emp) => (
                        <option key={emp.id} value={emp.userId}>
                          {emp.fullName} ({emp.role})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Customer Notes
                    </label>
                    <textarea
                      rows={2}
                      value={detailCustomerNotes}
                      onChange={(e) => setDetailCustomerNotes(e.target.value)}
                      placeholder="General notes about customer preferences, dosage progress, or follow-up context..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Log New Contact / Follow-Up Note
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <select
                        value={detailNoteMethod}
                        onChange={(e) =>
                          setDetailNoteMethod(
                            e.target.value as 'call' | 'whatsapp' | 'sms' | 'in_person'
                          )
                        }
                        className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        <option value="call">Phone Call</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="sms">SMS</option>
                        <option value="in_person">In-Person Visit</option>
                      </select>
                      <input
                        type="text"
                        value={detailNoteOutcome}
                        onChange={(e) => setDetailNoteOutcome(e.target.value)}
                        placeholder="Outcome (e.g. Confirmed refill, Requested callback)"
                        className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={detailNewNote}
                      onChange={(e) => setDetailNewNote(e.target.value)}
                      placeholder="Write note to append to conversation log..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>

                  {(selectedDetailRow.followUpItem.conversations || []).length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Conversation History ({selectedDetailRow.followUpItem.conversations.length})
                      </div>
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                        {[...selectedDetailRow.followUpItem.conversations]
                          .reverse()
                          .map((c, idx) => (
                            <div key={idx} className="p-2.5 text-xs space-y-0.5">
                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span className="font-bold text-slate-700 dark:text-slate-300">
                                  {c.staffName} · {c.method.toUpperCase()}
                                </span>
                                <span className="font-mono-num">{c.date}</span>
                              </div>
                              <p className="text-slate-800 dark:text-slate-200">{c.notes}</p>
                              {c.outcome && (
                                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                  Outcome: {c.outcome}
                                </p>
                              )}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const r = selectedDetailRow;
                          setActiveFollowUpDetail(null);
                          setSmsTarget({
                            name: r.name,
                            phone: r.phone,
                            customerId: r.customerId || '',
                            reason: r.reasonOrProduct,
                            preferredChannel: 'sms',
                            followUpItem: r.followUpItem || null,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-xl"
                      >
                        <Send className="w-3.5 h-3.5" />
                        SMS / WhatsApp
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveFollowUpDetail(null);
                          onNavigate('customers');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded-xl"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Customers
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {selectedDetailRow.isPending && (
                        <button
                          type="button"
                          disabled={detailSaving}
                          onClick={() => handleSaveFollowUpDetail('completed')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Completed
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={detailSaving}
                        onClick={() => handleSaveFollowUpDetail()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl disabled:opacity-50"
                      >
                        {detailSaving ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  {selectedDetailRow.notes && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300">
                      <div className="text-[10px] font-bold uppercase text-slate-500 mb-1">Notes</div>
                      {selectedDetailRow.notes}
                    </div>
                  )}
                  <p className="text-slate-500 dark:text-slate-400">
                    {selectedDetailRow.sourceKind === 'dosage'
                      ? 'Dosage follow-up milestones (Day 10, Day 20, Day 30) are managed with full clinical checklist tracking in the Follow-Ups module.'
                      : '72-hour non-purchaser outreach records can be contacted via SMS/WhatsApp or opened directly in the Follow-Ups & Customers modules.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {canManageFollowUps && (
                      <button
                        type="button"
                        onClick={() => {
                          const r = selectedDetailRow;
                          setActiveFollowUpDetail(null);
                          setSmsTarget({
                            name: r.name,
                            phone: r.phone,
                            customerId: r.customerId || '',
                            reason: r.reasonOrProduct,
                            productName: r.dosageFollowUp?.productName,
                            preferredChannel:
                              r.dosageFollowUp?.preferredChannel === 'whatsapp'
                                ? 'whatsapp'
                                : 'sms',
                            followUpItem: r.followUpItem || null,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#132B67] rounded-xl"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Send SMS / WhatsApp
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFollowUpDetail(null);
                        onNavigate('customers');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-xl"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Customers
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFollowUpDetail(null);
                        onNavigate('followups');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl"
                    >
                      Open Follow-Ups Module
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
