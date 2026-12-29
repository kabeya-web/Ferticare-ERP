import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  Filter,
  Info,
  PiggyBank,
  Plus,
  Settings2,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addSavingsContribution,
  createSavingsActivity,
  recordSavingsReturnOrWithdrawal,
  saveTenantSettings,
} from '../lib/firestoreService';
import {
  clampStr,
  compressImageToDataUrl,
  formatDate,
  formatMoney,
  isSafeMediaUrl,
  todayIsoDate,
} from '../lib/format';
import { ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  getConfiguredSavingsAccounts,
  resolveSavingsAccountId,
  type SavingsAccount,
  type SavingsAccountConfig,
  type SavingsAccountSlotId,
  type SavingsActivity,
  type SavingsTransaction,
  type Tenant,
  type TenantSettings,
} from '../types/erp';

interface SavingsViewProps {
  tenant: Tenant;
  settings?: TenantSettings | null;
  activities: SavingsActivity[];
  transactions: SavingsTransaction[];
  canWrite: boolean;
  isOwner?: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

const CHANNELS: Array<{ id: SavingsAccount; label: string }> = [
  { id: 'cash', label: 'Cash' },
  { id: 'bank_transfer', label: 'Bank Transfer' },
  { id: 'mobile_money', label: 'Mobile Money' },
  { id: 'other', label: 'Other' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function SavingsView({
  tenant,
  settings = null,
  activities,
  transactions,
  canWrite,
  isOwner = true,
  readOnlyReason,
  onRefresh,
}: SavingsViewProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'transactions' | 'monthly'>('overview');
  const [reportYear, setReportYear] = useState(new Date().getFullYear());
  const [selectedAccountFilter, setSelectedAccountFilter] = useState<'all' | SavingsAccountSlotId>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Configured 3 Savings Accounts
  const configuredAccounts = useMemo(
    () => getConfiguredSavingsAccounts(settings?.savingsAccounts),
    [settings?.savingsAccounts]
  );
  const accountNameMap = useMemo(() => {
    const map: Record<SavingsAccountSlotId, SavingsAccountConfig> = {
      account_1: configuredAccounts[0],
      account_2: configuredAccounts[1],
      account_3: configuredAccounts[2],
    };
    return map;
  }, [configuredAccounts]);

  // Configure 3 Accounts Modal
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [draftAccounts, setDraftAccounts] = useState<SavingsAccountConfig[]>(configuredAccounts);
  useEffect(() => {
    setDraftAccounts(configuredAccounts);
  }, [configuredAccounts]);

  // Contribution Modal
  const [showContributionModal, setShowContributionModal] = useState(false);
  const [contributionMode, setContributionMode] = useState<'new_activity' | 'top_up'>('new_activity');
  const [topUpActivityId, setTopUpActivityId] = useState('');
  const [actSavingsAccountId, setActSavingsAccountId] = useState<SavingsAccountSlotId>('account_1');
  const [actName, setActName] = useState('');
  const [actDesc, setActDesc] = useState('');
  const [actAccount, setActAccount] = useState<SavingsAccount>('bank_transfer');
  const [actAmount, setActAmount] = useState('');
  const [actDate, setActDate] = useState(todayIsoDate());
  const [actReturnDate, setActReturnDate] = useState('');
  const [actExpected, setActExpected] = useState('');
  const [actNotes, setActNotes] = useState('');
  const [actDocUrl, setActDocUrl] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Withdrawal Modal
  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [withdrawActivityId, setWithdrawActivityId] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawAccount, setWithdrawAccount] = useState<SavingsAccount>('bank_transfer');
  const [withdrawDate, setWithdrawDate] = useState(todayIsoDate());
  const [withdrawNotes, setWithdrawNotes] = useState('');
  const [withdrawProfitOnly, setWithdrawProfitOnly] = useState(false);

  const [viewDocActivity, setViewDocActivity] = useState<SavingsActivity | null>(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const today = todayIsoDate();

  // Map activityId -> savingsAccountId for fast transaction resolution
  const activityAccountMap = useMemo(() => {
    const map: Record<string, SavingsAccountSlotId> = {};
    for (const a of activities) {
      map[a.id] = resolveSavingsAccountId(a.savingsAccountId);
    }
    return map;
  }, [activities]);

  const getTxSlotId = (tx: SavingsTransaction): SavingsAccountSlotId => {
    if (tx.savingsAccountId) return resolveSavingsAccountId(tx.savingsAccountId);
    if (tx.activityId && activityAccountMap[tx.activityId]) return activityAccountMap[tx.activityId];
    return 'account_1';
  };

  const inDateRange = (isoDate?: string): boolean => {
    if (!fromDate && !toDate) return true;
    const d = (isoDate || '').slice(0, 10);
    if (!d) return false;
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  // Per-account live balances (respecting date range if set)
  const perAccountSummaries = useMemo(() => {
    return configuredAccounts.map((acc) => {
      const accActivities = activities.filter(
        (a) => resolveSavingsAccountId(a.savingsAccountId) === acc.id
      );
      const accTx = transactions.filter(
        (t) => getTxSlotId(t) === acc.id && inDateRange(t.transactionDate)
      );
      const contributions = accTx
        .filter((t) => t.type === 'contribution')
        .reduce((s, t) => s + (t.amount || 0), 0);
      const principalReturned = accTx
        .filter((t) => t.type !== 'contribution')
        .reduce((s, t) => s + (t.principalPortion || 0), 0);
      const withdrawals = accTx
        .filter((t) => t.type !== 'contribution')
        .reduce((s, t) => s + (t.amount || 0), 0);
      const profit = accTx.reduce((s, t) => s + (t.profitPortion || 0), 0);
      const currentBalance =
        fromDate || toDate
          ? Math.max(0, contributions - principalReturned)
          : accActivities.reduce((s, a) => s + (a.outstandingBalance || 0), 0);
      return {
        ...acc,
        activityCount: accActivities.length,
        contributions,
        principalReturned,
        withdrawals,
        profit,
        currentBalance,
      };
    });
  }, [configuredAccounts, activities, transactions, fromDate, toDate, activityAccountMap]);

  const grandTotalBalance = useMemo(
    () => perAccountSummaries.reduce((sum, s) => sum + s.currentBalance, 0),
    [perAccountSummaries]
  );

  // Filtered datasets based on Account + Date Range
  const filteredActivities = useMemo(() => {
    return activities.filter((a) => {
      const slot = resolveSavingsAccountId(a.savingsAccountId);
      if (selectedAccountFilter !== 'all' && slot !== selectedAccountFilter) return false;
      if (fromDate || toDate) {
        return inDateRange(a.dateContributed);
      }
      return true;
    });
  }, [activities, selectedAccountFilter, fromDate, toDate]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter((t) => {
      const slot = getTxSlotId(t);
      if (selectedAccountFilter !== 'all' && slot !== selectedAccountFilter) return false;
      return inDateRange(t.transactionDate);
    });
  }, [transactions, selectedAccountFilter, fromDate, toDate, activityAccountMap]);

  // 5 Real KPI Metrics (for active filter)
  const kpis = useMemo(() => {
    const totalContributions = filteredTransactions
      .filter((t) => t.type === 'contribution')
      .reduce((acc, t) => acc + (t.amount || 0), 0);

    const totalWithdrawals = filteredTransactions
      .filter((t) => t.type !== 'contribution')
      .reduce((acc, t) => acc + (t.amount || 0), 0);

    const savingsProfit = filteredTransactions.reduce((acc, t) => acc + (t.profitPortion || 0), 0);
    const currentBalance =
      fromDate || toDate
        ? Math.max(
            0,
            totalContributions -
              filteredTransactions
                .filter((t) => t.type !== 'contribution')
                .reduce((acc, t) => acc + (t.principalPortion || 0), 0)
          )
        : filteredActivities.reduce((acc, a) => acc + (a.outstandingBalance || 0), 0);
    const pendingSavings = filteredActivities
      .filter((a) => a.status !== 'completed' && a.outstandingBalance > 0)
      .reduce(
        (acc, a) =>
          acc +
          Math.max(
            0,
            (a.amountExpected || a.contributionAmount) - a.principalReturned - a.profitReceived
          ),
        0
      );

    return {
      totalContributions,
      totalWithdrawals,
      currentBalance,
      savingsProfit,
      pendingSavings,
    };
  }, [filteredActivities, filteredTransactions, fromDate, toDate]);

  // Maturity & Overdue Reminders
  const maturityReminders = useMemo(() => {
    const in14Days = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    return filteredActivities
      .filter((a) => a.status !== 'completed' && a.outstandingBalance > 0 && a.expectedReturnDate)
      .filter((a) => a.expectedReturnDate <= in14Days)
      .map((a) => ({
        ...a,
        isOverdue: a.expectedReturnDate < today,
      }))
      .sort((a, b) => a.expectedReturnDate.localeCompare(b.expectedReturnDate));
  }, [filteredActivities, today]);

  // 12-Month Performance (Jan - Dec, filtered by account)
  const monthlySeries = useMemo(() => {
    const yearStr = String(reportYear);
    return MONTHS.map((month, idx) => {
      const ym = `${yearStr}-${String(idx + 1).padStart(2, '0')}`;
      const monthTx = filteredTransactions.filter((t) =>
        (t.transactionDate || '').startsWith(ym)
      );
      const contributions = monthTx
        .filter((t) => t.type === 'contribution')
        .reduce((acc, t) => acc + (t.amount || 0), 0);
      const principalReturned = monthTx.reduce(
        (acc, t) => acc + (t.type === 'contribution' ? 0 : t.principalPortion || 0),
        0
      );
      const profit = monthTx.reduce((acc, t) => acc + (t.profitPortion || 0), 0);
      return {
        month,
        contributions,
        principalReturned,
        profit,
        withdrawals: principalReturned + profit,
        netSaved: contributions - principalReturned,
      };
    });
  }, [filteredTransactions, reportYear]);

  // Cash & Bank Channel Reconciliation
  const reconciliation = useMemo(() => {
    return CHANNELS.map((accObj) => {
      const accTx = filteredTransactions.filter((t) => t.account === accObj.id);
      const outToSavings = accTx
        .filter((t) => t.type === 'contribution')
        .reduce((sum, t) => sum + (t.amount || 0), 0);
      const receivedBack = accTx
        .filter((t) => t.type !== 'contribution')
        .reduce((sum, t) => sum + (t.amount || 0), 0);
      return {
        ...accObj,
        outToSavings,
        receivedBack,
        netMovement: receivedBack - outToSavings,
      };
    });
  }, [filteredTransactions]);

  const handleUploadDoc = async (file: File) => {
    setUploadingDoc(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 0.78);
      setActDocUrl(dataUrl);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Document image failed.',
      });
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleSaveAccountConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !isOwner) return;
    setSaving(true);
    setBanner(null);
    try {
      const cleaned: SavingsAccountConfig[] = draftAccounts.map((acc, idx) => ({
        id: acc.id,
        name: clampStr(acc.name.trim() || `Savings Account ${idx + 1}`, 80),
        description: clampStr(acc.description.trim(), 240),
      }));
      await saveTenantSettings(tenant.id, {
        whatsappProvider: settings?.whatsappProvider || 'wa_me_direct',
        whatsappPhoneNumberId: settings?.whatsappPhoneNumberId || '',
        whatsappBusinessAccountId: settings?.whatsappBusinessAccountId || '',
        senderDisplayName: settings?.senderDisplayName || tenant.name,
        receiptFooter: settings?.receiptFooter || 'Thank you for choosing us.',
        defaultTaxRate: settings?.defaultTaxRate || 0,
        followUpDays: settings?.followUpDays ?? 14,
        showOutOfStock: false,
        hiddenExpenseCategories: settings?.hiddenExpenseCategories || [],
        savingsAccounts: cleaned,
      });
      setShowConfigModal(false);
      setBanner({
        type: 'success',
        text: 'Your 3 Savings & Investment accounts have been updated.',
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save savings accounts.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveContribution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const amt = Number(actAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setBanner({ type: 'error', text: 'Contribution amount must be greater than 0.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      if (contributionMode === 'top_up') {
        const target = activities.find((a) => a.id === topUpActivityId);
        if (!target) {
          setBanner({
            type: 'error',
            text: 'Please select an existing savings activity to top up.',
          });
          setSaving(false);
          return;
        }
        const slotId = resolveSavingsAccountId(target.savingsAccountId);
        await addSavingsContribution(tenant.id, target, {
          amount: amt,
          account: actAccount,
          savingsAccountName: accountNameMap[slotId].name,
          transactionDate: actDate || today,
          notes: actNotes.trim(),
        });
        setBanner({
          type: 'success',
          text: `Added contribution of ${formatMoney(amt, tenant.currency)} to "${target.name}" (${accountNameMap[slotId].name}).`,
        });
      } else {
        if (!actName.trim()) {
          setBanner({ type: 'error', text: 'Savings/investment activity name is required.' });
          setSaving(false);
          return;
        }
        const selectedSlot = accountNameMap[actSavingsAccountId];
        await createSavingsActivity(tenant.id, {
          name: actName.trim(),
          description: actDesc.trim(),
          account: actAccount,
          savingsAccountId: selectedSlot.id,
          savingsAccountName: selectedSlot.name,
          contributionAmount: amt,
          dateContributed: actDate || today,
          expectedReturnDate: actReturnDate,
          amountExpected: Number(actExpected) > 0 ? Number(actExpected) : amt,
          notes: actNotes.trim(),
          documentUrl: actDocUrl,
        });
        setBanner({
          type: 'success',
          text: `Recorded "${actName.trim()}" under ${selectedSlot.name} (${formatMoney(amt, tenant.currency)}).`,
        });
      }
      setShowContributionModal(false);
      setActName('');
      setActDesc('');
      setActAmount('');
      setActExpected('');
      setActNotes('');
      setActDocUrl('');
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to record contribution.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const target = activities.find((a) => a.id === withdrawActivityId);
    const amt = Number(withdrawAmount);
    if (!target) {
      setBanner({ type: 'error', text: 'Please choose a savings activity.' });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setBanner({ type: 'error', text: 'Amount must be greater than 0.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      const slotId = resolveSavingsAccountId(target.savingsAccountId);
      await recordSavingsReturnOrWithdrawal(tenant.id, target, {
        amount: amt,
        account: withdrawAccount,
        savingsAccountName: accountNameMap[slotId].name,
        transactionDate: withdrawDate || today,
        notes: withdrawNotes.trim(),
        isProfitOnly: withdrawProfitOnly,
      });
      setShowWithdrawalModal(false);
      setWithdrawAmount('');
      setWithdrawNotes('');
      setWithdrawProfitOnly(false);
      setBanner({
        type: 'success',
        text: `Recorded ${formatMoney(amt, tenant.currency)} withdrawal/return from "${target.name}" (${accountNameMap[slotId].name}).`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to record withdrawal.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportReportCsv = () => {
    const header = [
      'Account',
      'Description',
      'Contributions',
      'Principal Returned',
      'Total Withdrawals',
      'Savings Profit',
      'Net Balance',
    ];
    const rows = perAccountSummaries.map((s) => [
      `"${s.name.replace(/"/g, '""')}"`,
      `"${s.description.replace(/"/g, '""')}"`,
      s.contributions,
      s.principalReturned,
      s.withdrawals,
      s.profit,
      s.currentBalance,
    ]);
    rows.push([
      '"GRAND TOTAL (ALL 3 ACCOUNTS)"',
      '""',
      perAccountSummaries.reduce((a, b) => a + b.contributions, 0),
      perAccountSummaries.reduce((a, b) => a + b.principalReturned, 0),
      perAccountSummaries.reduce((a, b) => a + b.withdrawals, 0),
      perAccountSummaries.reduce((a, b) => a + b.profit, 0),
      grandTotalBalance,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `savings_3_accounts_report_${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="CAPITAL RESERVES & INVESTMENTS"
        title="Akiba na Uwekezaji — Savings & Investment"
        subtitle="Manage your 3 configurable shop savings & investment accounts with separate balances, grand total, and date-range reporting."
        icon={<PiggyBank className="w-4 h-4 text-white" />}
        actions={
          canWrite ? (
            <>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setShowConfigModal(true)}
                  className="erp-btn-hero-secondary"
                >
                  <Settings2 className="w-4 h-4" />
                  Configure 3 Accounts
                </button>
              )}
              <button
                type="button"
                disabled={activities.length === 0}
                onClick={() => {
                  setWithdrawActivityId(filteredActivities[0]?.id || activities[0]?.id || '');
                  setShowWithdrawalModal(true);
                }}
                className="erp-btn-hero-secondary disabled:opacity-40"
              >
                <ArrowDownLeft className="w-4 h-4" />
                Record Withdrawal
              </button>
              <button
                type="button"
                onClick={() => {
                  setContributionMode('new_activity');
                  if (selectedAccountFilter !== 'all') {
                    setActSavingsAccountId(selectedAccountFilter);
                  }
                  setShowContributionModal(true);
                }}
                className="erp-btn-hero-primary"
              >
                <Plus className="w-4 h-4" />
                Record Contribution
              </button>
            </>
          ) : undefined
        }
      />

      {/* Accounting Separation Notice */}
      <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
        <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
        <span>
          <strong>Accounting Rule:</strong> Savings &amp; Investment contributions are asset transfers excluded from Operating Expenses. Returned principal is never counted as Sales revenue, and returns above principal are tracked separately as <strong>Savings Profit</strong>.
        </span>
      </div>

      {!canWrite && readOnlyReason && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {banner.text}
          </span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 3 Configurable Savings Accounts + Grand Total Overview */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              3 Shop Savings &amp; Investment Accounts
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              Click any account card to filter activities, transactions, and reports
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Grand Total Across All 3 Accounts
            </div>
            <div className="text-xl font-extrabold font-mono-num text-[#132B67] dark:text-sky-300">
              {formatMoney(grandTotalBalance, tenant.currency)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {perAccountSummaries.map((acc, idx) => {
            const active = selectedAccountFilter === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() =>
                  setSelectedAccountFilter((prev) => (prev === acc.id ? 'all' : acc.id))
                }
                className={`text-left p-4 rounded-xl border transition-all space-y-2.5 ${
                  active
                    ? 'bg-[#0F2557] text-white border-[#0F2557] shadow-md'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:border-[#132B67]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        active ? 'text-sky-300' : 'text-slate-500'
                      }`}
                    >
                      Account {idx + 1} · {acc.activityCount} activities
                    </div>
                    <div
                      className={`text-sm font-extrabold mt-0.5 ${
                        active ? 'text-white' : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {acc.name}
                    </div>
                  </div>
                  <PiggyBank
                    className={`w-4 h-4 shrink-0 ${active ? 'text-amber-300' : 'text-[#132B67] dark:text-sky-400'}`}
                  />
                </div>
                {acc.description && (
                  <p
                    className={`text-[11px] line-clamp-2 ${
                      active ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {acc.description}
                  </p>
                )}
                <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className={active ? 'text-slate-300' : 'text-slate-500'}>Net Balance</span>
                    <span className="font-mono-num font-extrabold text-sm">
                      {formatMoney(acc.currentBalance, tenant.currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={active ? 'text-slate-300' : 'text-slate-500'}>
                      In / Out / Profit
                    </span>
                    <span className="font-mono-num">
                      {formatMoney(acc.contributions, tenant.currency)} /{' '}
                      {formatMoney(acc.withdrawals, tenant.currency)} / +
                      {formatMoney(acc.profit, tenant.currency)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 5 Unified KPI Cards (for currently filtered account / date range) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <ErpStatCard
          featured
          label={
            selectedAccountFilter === 'all'
              ? 'COMBINED SAVINGS BALANCE'
              : `${accountNameMap[selectedAccountFilter].name.toUpperCase()} BALANCE`
          }
          value={formatMoney(kpis.currentBalance, tenant.currency)}
          icon={<PiggyBank className="w-5 h-5" />}
        />
        <ErpStatCard
          label="TOTAL CONTRIBUTIONS"
          value={formatMoney(kpis.totalContributions, tenant.currency)}
          icon={<ArrowUpRight className="w-5 h-5" />}
          tone="navy"
        />
        <ErpStatCard
          label="TOTAL WITHDRAWALS"
          value={formatMoney(kpis.totalWithdrawals, tenant.currency)}
          icon={<ArrowDownLeft className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="SAVINGS PROFIT"
          value={formatMoney(kpis.savingsProfit, tenant.currency)}
          icon={<TrendingUp className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="PENDING MATURITY"
          value={formatMoney(kpis.pendingSavings, tenant.currency)}
          icon={<Wallet className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      {/* Tabs + Account & Date Range Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'overview', label: `Activities (${filteredActivities.length})` },
                { id: 'transactions', label: `Transactions (${filteredTransactions.length})` },
                { id: 'monthly', label: 'Account Reports & Reconciliation' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#132B67] text-white'
                    : 'bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={selectedAccountFilter}
              onChange={(e) =>
                setSelectedAccountFilter(e.target.value as 'all' | SavingsAccountSlotId)
              }
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-semibold"
            >
              <option value="all">All 3 Accounts</option>
              {configuredAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              title="From date"
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              title="To date"
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num"
            />
            {(selectedAccountFilter !== 'all' || fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedAccountFilter('all');
                  setFromDate('');
                  setToDate('');
                }}
                className="px-2.5 py-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg font-semibold"
              >
                Reset
              </button>
            )}
            <select
              value={reportYear}
              onChange={(e) => setReportYear(Number(e.target.value))}
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg font-mono-num font-semibold"
            >
              {[reportYear - 2, reportYear - 1, reportYear, reportYear + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
                12-Month Savings &amp; Investment Cashflow ({reportYear})
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      formatter={(val) => formatMoney(Number(val || 0), tenant.currency)}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="contributions"
                      name="Contributions"
                      fill="#132B67"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="principalReturned"
                      name="Principal Returned"
                      fill="#0EA5E9"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="profit"
                      name="Savings Profit"
                      fill="#10B981"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-amber-600" />
                Maturity &amp; Overdue Reminders
              </h3>
              {maturityReminders.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No overdue or maturing savings activities within the next 14 days.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {maturityReminders.map((a) => (
                    <div
                      key={a.id}
                      className={`p-3 rounded-xl border text-xs ${
                        a.isOverdue
                          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
                          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-bold text-slate-900 dark:text-white">
                        <span>{a.name}</span>
                        <span className={a.isOverdue ? 'text-rose-600' : 'text-amber-700'}>
                          {a.isOverdue ? 'Overdue' : 'Maturing'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                        {accountNameMap[resolveSavingsAccountId(a.savingsAccountId)].name} · Expected:{' '}
                        {formatDate(a.expectedReturnDate)} · Balance:{' '}
                        <strong className="font-mono-num">
                          {formatMoney(a.outstandingBalance, tenant.currency)}
                        </strong>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Savings Activities Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Savings &amp; Investment Activities
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-3 px-3">Activity</th>
                    <th className="py-3 px-3">Savings Account</th>
                    <th className="py-3 px-3">Channel</th>
                    <th className="py-3 px-3 text-right">Contributed</th>
                    <th className="py-3 px-3 text-right">Returned</th>
                    <th className="py-3 px-3 text-right">Profit</th>
                    <th className="py-3 px-3 text-right">Balance</th>
                    <th className="py-3 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredActivities.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        No savings activities match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredActivities.map((a) => {
                      const slot = resolveSavingsAccountId(a.savingsAccountId);
                      return (
                        <tr
                          key={a.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {a.name}
                            </div>
                            {a.description && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                                {a.description}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-xs font-semibold text-[#132B67] dark:text-sky-300">
                            {accountNameMap[slot].name}
                          </td>
                          <td className="py-3 px-3 capitalize text-xs">
                            {a.account.replace('_', ' ')}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num font-semibold">
                            {formatMoney(a.contributionAmount, tenant.currency)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num text-sky-700 dark:text-sky-300">
                            {formatMoney(a.principalReturned, tenant.currency)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(a.profitReceived, tenant.currency)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                            {formatMoney(a.outstandingBalance, tenant.currency)}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {a.documentUrl && isSafeMediaUrl(a.documentUrl) && (
                                <button
                                  type="button"
                                  onClick={() => setViewDocActivity(a)}
                                  title="View document"
                                  className="p-1.5 text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/50 rounded-lg"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              )}
                              {canWrite && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setContributionMode('top_up');
                                      setTopUpActivityId(a.id);
                                      setActSavingsAccountId(slot);
                                      setActAccount(a.account);
                                      setShowContributionModal(true);
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg"
                                  >
                                    Top up
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setWithdrawActivityId(a.id);
                                      setWithdrawAccount(a.account);
                                      setShowWithdrawalModal(true);
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 rounded-lg"
                                  >
                                    Withdraw
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TRANSACTIONS */}
      {activeTab === 'transactions' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Savings Account</th>
                <th className="py-3 px-3">Activity</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Channel</th>
                <th className="py-3 px-3 text-right">Principal</th>
                <th className="py-3 px-3 text-right">Profit</th>
                <th className="py-3 px-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No savings transactions match the current filter.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => {
                  const slot = getTxSlotId(tx);
                  return (
                    <tr key={tx.id}>
                      <td className="py-3 px-3 font-mono-num text-xs whitespace-nowrap">
                        {formatDate(tx.transactionDate)}
                      </td>
                      <td className="py-3 px-3 text-xs font-semibold text-[#132B67] dark:text-sky-300">
                        {accountNameMap[slot].name}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {tx.activityName}
                        </div>
                        {tx.notes && <div className="text-[11px] text-slate-500">{tx.notes}</div>}
                      </td>
                      <td className="py-3 px-3 capitalize text-xs">{tx.type.replace('_', ' ')}</td>
                      <td className="py-3 px-3 capitalize text-xs">
                        {tx.account.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num">
                        {formatMoney(tx.principalPortion, tenant.currency)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                        {formatMoney(tx.profitPortion, tenant.currency)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num font-bold">
                        {formatMoney(tx.amount, tenant.currency)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: PER-ACCOUNT REPORT & RECONCILIATION */}
      {activeTab === 'monthly' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  3-Account Savings &amp; Investment Summary Report
                </h3>
                <p className="text-xs text-slate-500">
                  {fromDate || toDate
                    ? `Filtered period: ${fromDate || 'Start'} to ${toDate || 'Present'}`
                    : 'All-time balances per configured account'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportReportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-2.5 px-3">Savings Account</th>
                  <th className="py-2.5 px-3 text-right">Contributions</th>
                  <th className="py-2.5 px-3 text-right">Principal Returned</th>
                  <th className="py-2.5 px-3 text-right">Savings Profit</th>
                  <th className="py-2.5 px-3 text-right">Net Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {perAccountSummaries.map((row) => (
                  <tr key={row.id}>
                    <td className="py-3 px-3">
                      <div className="font-bold text-slate-900 dark:text-white">{row.name}</div>
                      {row.description && (
                        <div className="text-[11px] text-slate-500">{row.description}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      {formatMoney(row.contributions, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      {formatMoney(row.principalReturned, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400 font-semibold">
                      {formatMoney(row.profit, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                      {formatMoney(row.currentBalance, tenant.currency)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 dark:bg-slate-800/60 font-extrabold">
                  <td className="py-3 px-3 text-slate-900 dark:text-white">
                    GRAND TOTAL (ALL 3 ACCOUNTS)
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num">
                    {formatMoney(
                      perAccountSummaries.reduce((a, b) => a + b.contributions, 0),
                      tenant.currency
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num">
                    {formatMoney(
                      perAccountSummaries.reduce((a, b) => a + b.principalReturned, 0),
                      tenant.currency
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                    {formatMoney(
                      perAccountSummaries.reduce((a, b) => a + b.profit, 0),
                      tenant.currency
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-[#132B67] dark:text-sky-300">
                    {formatMoney(grandTotalBalance, tenant.currency)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Monthly Savings Performance ({reportYear})
            </h3>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-2.5 px-3">Month</th>
                  <th className="py-2.5 px-3 text-right">Contributions</th>
                  <th className="py-2.5 px-3 text-right">Principal Returned</th>
                  <th className="py-2.5 px-3 text-right">Savings Profit</th>
                  <th className="py-2.5 px-3 text-right">Net Principal Movement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {monthlySeries.map((row) => (
                  <tr key={row.month}>
                    <td className="py-2.5 px-3 font-semibold">
                      {row.month} {reportYear}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatMoney(row.contributions, tenant.currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num">
                      {formatMoney(row.principalReturned, tenant.currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatMoney(row.profit, tenant.currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                      {formatMoney(row.netSaved, tenant.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Payment Channel Reconciliation
            </h3>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-2.5 px-3">Channel</th>
                  <th className="py-2.5 px-3 text-right">Out to savings</th>
                  <th className="py-2.5 px-3 text-right">Received back</th>
                  <th className="py-2.5 px-3 text-right">Net movement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {reconciliation.map((row) => (
                  <tr key={row.id}>
                    <td className="py-3 px-3 font-semibold">{row.label}</td>
                    <td className="py-3 px-3 text-right font-mono-num text-rose-600 dark:text-rose-400">
                      -{formatMoney(row.outToSavings, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      +{formatMoney(row.receivedBack, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold">
                      {row.netMovement >= 0 ? '+' : ''}
                      {formatMoney(row.netMovement, tenant.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Configure 3 Savings Accounts Modal */}
      {showConfigModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Configure Your 3 Savings &amp; Investment Accounts
              </h3>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveAccountConfig} className="p-6 space-y-4">
              {draftAccounts.map((acc, idx) => (
                <div
                  key={acc.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2"
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#132B67] dark:text-sky-300">
                    Account {idx + 1}
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={acc.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftAccounts((prev) =>
                        prev.map((item) => (item.id === acc.id ? { ...item, name: val } : item))
                      );
                    }}
                    placeholder={`Savings Account ${idx + 1}`}
                    className="w-full px-3 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    type="text"
                    maxLength={240}
                    value={acc.description}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftAccounts((prev) =>
                        prev.map((item) =>
                          item.id === acc.id ? { ...item, description: val } : item
                        )
                      );
                    }}
                    placeholder="Description / purpose"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              ))}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save 3 Accounts'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Contribution Modal */}
      {showContributionModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Record Savings Contribution
              </h3>
              <button
                type="button"
                onClick={() => setShowContributionModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveContribution} className="p-6 space-y-4">
              {activities.length > 0 && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setContributionMode('new_activity')}
                    className={`flex-1 py-2 text-xs font-semibold rounded-xl border ${
                      contributionMode === 'new_activity'
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    New Savings Activity
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContributionMode('top_up');
                      if (!topUpActivityId) setTopUpActivityId(activities[0].id);
                    }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-xl border ${
                      contributionMode === 'top_up'
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Top Up Existing
                  </button>
                </div>
              )}

              {contributionMode === 'top_up' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Select activity *
                  </label>
                  <select
                    value={topUpActivityId}
                    onChange={(e) => setTopUpActivityId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {activities.map((a) => (
                      <option key={a.id} value={a.id}>
                        [{accountNameMap[resolveSavingsAccountId(a.savingsAccountId)].name}] {a.name} (Balance:{' '}
                        {formatMoney(a.outstandingBalance, tenant.currency)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Target Savings Account (Choose 1 of 3) *
                    </label>
                    <select
                      required
                      value={actSavingsAccountId}
                      onChange={(e) =>
                        setActSavingsAccountId(e.target.value as SavingsAccountSlotId)
                      }
                      className="w-full px-3 py-2 text-sm font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      {configuredAccounts.map((acc, idx) => (
                        <option key={acc.id} value={acc.id}>
                          Account {idx + 1}: {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Activity name *
                    </label>
                    <input
                      type="text"
                      required
                      value={actName}
                      onChange={(e) => setActName(e.target.value)}
                      placeholder="e.g. UTT AMIS Liquid Fund or CRDB Fixed Deposit"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Description
                    </label>
                    <input
                      type="text"
                      value={actDesc}
                      onChange={(e) => setActDesc(e.target.value)}
                      placeholder="Purpose or fund details"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Amount ({tenant.currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="any"
                    value={actAmount}
                    onChange={(e) => setActAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Payment channel
                  </label>
                  <select
                    value={actAccount}
                    onChange={(e) => setActAccount(e.target.value as SavingsAccount)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {CHANNELS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Contribution date *
                  </label>
                  <input
                    type="date"
                    required
                    value={actDate}
                    onChange={(e) => setActDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                {contributionMode === 'new_activity' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Expected maturity date
                    </label>
                    <input
                      type="date"
                      value={actReturnDate}
                      onChange={(e) => setActReturnDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                )}
              </div>

              {contributionMode === 'new_activity' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Expected return amount ({tenant.currency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={actExpected}
                      onChange={(e) => setActExpected(e.target.value)}
                      placeholder="Optional projected payout at maturity"
                      className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Supporting deposit slip / certificate image
                    </label>
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingDoc
                        ? 'Processing...'
                        : actDocUrl
                          ? 'Replace Document'
                          : 'Upload Document'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadDoc(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={actNotes}
                  onChange={(e) => setActNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowContributionModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingDoc}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Contribution'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Withdrawal / Return Modal */}
      {showWithdrawalModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Record Withdrawal / Dividend Return
              </h3>
              <button
                type="button"
                onClick={() => setShowWithdrawalModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveWithdrawal} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Savings activity *
                </label>
                <select
                  value={withdrawActivityId}
                  onChange={(e) => setWithdrawActivityId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  {activities.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{accountNameMap[resolveSavingsAccountId(a.savingsAccountId)].name}] {a.name} (Balance:{' '}
                      {formatMoney(a.outstandingBalance, tenant.currency)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Amount received ({tenant.currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="any"
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Destination channel
                  </label>
                  <select
                    value={withdrawAccount}
                    onChange={(e) => setWithdrawAccount(e.target.value as SavingsAccount)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {CHANNELS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Transaction date
                </label>
                <input
                  type="date"
                  required
                  value={withdrawDate}
                  onChange={(e) => setWithdrawDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={withdrawProfitOnly}
                  onChange={(e) => setWithdrawProfitOnly(e.target.checked)}
                  className="mt-0.5 rounded text-[#132B67]"
                />
                <span>
                  Record entire payout as <strong>Savings Profit / Interest</strong> (leave contributed principal untouched)
                </span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={withdrawNotes}
                  onChange={(e) => setWithdrawNotes(e.target.value)}
                  placeholder="e.g. Quarterly dividend payout or partial withdrawal"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWithdrawalModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl"
                >
                  {saving ? 'Saving...' : 'Confirm Withdrawal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Supporting Document Modal */}
      {viewDocActivity && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-3 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {viewDocActivity.name}
              </h3>
              <button
                type="button"
                onClick={() => setViewDocActivity(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {viewDocActivity.documentUrl && isSafeMediaUrl(viewDocActivity.documentUrl) && (
              <img
                src={viewDocActivity.documentUrl}
                alt={viewDocActivity.name}
                className="w-full max-h-[70vh] object-contain rounded-xl border border-slate-200 dark:border-slate-800"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
