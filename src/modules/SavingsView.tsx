import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Eye,
  Info,
  PiggyBank,
  Plus,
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
} from '../lib/firestoreService';
import {
  compressImageToDataUrl,
  formatDate,
  formatMoney,
  isSafeMediaUrl,
  todayIsoDate,
} from '../lib/format';
import { ErpPageHero, ErpStatCard } from '../components/ErpUi';
import type {
  SavingsAccount,
  SavingsActivity,
  SavingsTransaction,
  Tenant,
} from '../types/erp';

interface SavingsViewProps {
  tenant: Tenant;
  activities: SavingsActivity[];
  transactions: SavingsTransaction[];
  canWrite: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

const ACCOUNTS: Array<{ id: SavingsAccount; label: string }> = [
  { id: 'cash', label: 'Cash' },
  { id: 'bank_transfer', label: 'Bank Transfer' },
  { id: 'mobile_money', label: 'Mobile Money' },
  { id: 'other', label: 'Other' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function SavingsView({
  tenant,
  activities,
  transactions,
  canWrite,
  readOnlyReason,
  onRefresh,
}: SavingsViewProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'transactions' | 'monthly'>('overview');
  const [reportYear, setReportYear] = useState(new Date().getFullYear());

  // Modals
  const [showContributionModal, setShowContributionModal] = useState(false);
  const [contributionMode, setContributionMode] = useState<'new_activity' | 'top_up'>('new_activity');
  const [topUpActivityId, setTopUpActivityId] = useState('');

  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [withdrawActivityId, setWithdrawActivityId] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawAccount, setWithdrawAccount] = useState<SavingsAccount>('bank_transfer');
  const [withdrawDate, setWithdrawDate] = useState(todayIsoDate());
  const [withdrawNotes, setWithdrawNotes] = useState('');
  const [withdrawProfitOnly, setWithdrawProfitOnly] = useState(false);

  // New Activity / Contribution Form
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

  const [viewDocActivity, setViewDocActivity] = useState<SavingsActivity | null>(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const today = todayIsoDate();

  // 5 Real KPI Metrics
  const kpis = useMemo(() => {
    const totalContributions = transactions
      .filter((t) => t.type === 'contribution')
      .reduce((acc, t) => acc + (t.amount || 0), 0);

    const totalWithdrawals = transactions
      .filter((t) => t.type !== 'contribution')
      .reduce((acc, t) => acc + (t.amount || 0), 0);

    const savingsProfit = transactions.reduce((acc, t) => acc + (t.profitPortion || 0), 0);
    const currentBalance = activities.reduce((acc, a) => acc + (a.outstandingBalance || 0), 0);
    const pendingSavings = activities
      .filter((a) => a.status !== 'completed' && a.outstandingBalance > 0)
      .reduce((acc, a) => acc + Math.max(0, (a.amountExpected || a.contributionAmount) - a.principalReturned - a.profitReceived), 0);

    return {
      totalContributions,
      totalWithdrawals,
      currentBalance,
      savingsProfit,
      pendingSavings,
    };
  }, [activities, transactions]);

  // Maturity & Overdue Reminders
  const maturityReminders = useMemo(() => {
    const in14Days = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    return activities
      .filter((a) => a.status !== 'completed' && a.outstandingBalance > 0 && a.expectedReturnDate)
      .filter((a) => a.expectedReturnDate <= in14Days)
      .map((a) => ({
        ...a,
        isOverdue: a.expectedReturnDate < today,
      }))
      .sort((a, b) => a.expectedReturnDate.localeCompare(b.expectedReturnDate));
  }, [activities, today]);

  // 12-Month Performance (Jan - Dec)
  const monthlySeries = useMemo(() => {
    const yearStr = String(reportYear);
    return MONTHS.map((month, idx) => {
      const ym = `${yearStr}-${String(idx + 1).padStart(2, '0')}`;
      const monthTx = transactions.filter((t) => (t.transactionDate || '').startsWith(ym));
      const contributions = monthTx
        .filter((t) => t.type === 'contribution')
        .reduce((acc, t) => acc + (t.amount || 0), 0);
      const principalReturned = monthTx.reduce((acc, t) => acc + (t.type === 'contribution' ? 0 : t.principalPortion || 0), 0);
      const profit = monthTx.reduce((acc, t) => acc + (t.profitPortion || 0), 0);
      const withdrawals = principalReturned + profit;
      return {
        month,
        contributions,
        principalReturned,
        profit,
        withdrawals,
        netSaved: contributions - principalReturned,
      };
    });
  }, [transactions, reportYear]);

  // Cash & Bank Reconciliation Table
  const reconciliation = useMemo(() => {
    return ACCOUNTS.map((accObj) => {
      const accTx = transactions.filter((t) => t.account === accObj.id);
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
  }, [transactions]);

  const handleUploadDoc = async (file: File) => {
    setUploadingDoc(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 0.78);
      setActDocUrl(dataUrl);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Document image failed.' });
    } finally {
      setUploadingDoc(false);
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
          setBanner({ type: 'error', text: 'Please select an existing savings activity to top up.' });
          setSaving(false);
          return;
        }
        await addSavingsContribution(tenant.id, target, {
          amount: amt,
          account: actAccount,
          transactionDate: actDate || today,
          notes: actNotes.trim(),
        });
        setBanner({
          type: 'success',
          text: `Added contribution of ${formatMoney(amt, tenant.currency)} to "${target.name}".`,
        });
      } else {
        if (!actName.trim()) {
          setBanner({ type: 'error', text: 'Savings/investment activity name is required.' });
          setSaving(false);
          return;
        }
        await createSavingsActivity(tenant.id, {
          name: actName.trim(),
          description: actDesc.trim(),
          account: actAccount,
          contributionAmount: amt,
          dateContributed: actDate || today,
          expectedReturnDate: actReturnDate,
          amountExpected: Number(actExpected) > 0 ? Number(actExpected) : amt,
          notes: actNotes.trim(),
          documentUrl: actDocUrl,
        });
        setBanner({
          type: 'success',
          text: `Recorded savings activity "${actName.trim()}" (${formatMoney(amt, tenant.currency)}).`,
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
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record contribution.' });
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
      await recordSavingsReturnOrWithdrawal(tenant.id, target, {
        amount: amt,
        account: withdrawAccount,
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
        text: `Recorded ${formatMoney(amt, tenant.currency)} withdrawal/return from "${target.name}" (principal & profit separated automatically).`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record withdrawal.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <ErpPageHero
        eyebrow="CAPITAL RESERVES & INVESTMENTS"
        title="Akiba na Uwekezaji — Savings & Investment"
        subtitle="Track UTT AMIS, VICOBA, fixed deposits, capital reserves, returned principal, and investment profit."
        icon={<PiggyBank className="w-4 h-4 text-white" />}
        actions={
          canWrite ? (
            <>
              <button
                type="button"
                disabled={activities.length === 0}
                onClick={() => {
                  setWithdrawActivityId(activities[0]?.id || '');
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
          <strong>Accounting Rule:</strong> Savings & Investment contributions are asset transfers and are strictly excluded from Operating Expenses. Returned principal is never counted as Sales revenue, and any gain above contributed principal is tracked separately as <strong>Savings Profit</strong>.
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

      {/* 5 Unified Base44 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <ErpStatCard
          featured
          label="CURRENT SAVINGS BALANCE"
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

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'overview', label: `Overview & Activities (${activities.length})` },
              { id: 'transactions', label: `Transactions (${transactions.length})` },
              { id: 'monthly', label: 'Monthly Report & Reconciliation' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-colors ${
                activeTab === t.id
                  ? 'bg-[#132B67] text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500 font-semibold">Year:</span>
          <select
            value={reportYear}
            onChange={(e) => setReportYear(Number(e.target.value))}
            className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl font-mono-num font-semibold"
          >
            {[reportYear - 2, reportYear - 1, reportYear, reportYear + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 12-Month Chart + Maturity Reminders */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
                12-Month Savings & Investment Cashflow ({reportYear})
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(val) => formatMoney(Number(val || 0), tenant.currency)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="contributions" name="Contributions" fill="#132B67" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="principalReturned" name="Principal Returned" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="profit" name="Savings Profit" fill="#10B981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-amber-600" />
                Maturity & Overdue Reminders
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
                        Expected return: {formatDate(a.expectedReturnDate)} · Balance:{' '}
                        <strong className="font-mono-num">{formatMoney(a.outstandingBalance, tenant.currency)}</strong>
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
              Savings & Investment Activities
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-3 px-3">Activity</th>
                    <th className="py-3 px-3">Account</th>
                    <th className="py-3 px-3 text-right">Contributed</th>
                    <th className="py-3 px-3 text-right">Principal Returned</th>
                    <th className="py-3 px-3 text-right">Profit Earned</th>
                    <th className="py-3 px-3 text-right">Outstanding</th>
                    <th className="py-3 px-3">Maturity</th>
                    <th className="py-3 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activities.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        No savings or investment activities recorded yet. Click "Record Contribution" to begin.
                      </td>
                    </tr>
                  ) : (
                    activities.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{a.name}</div>
                          {a.description && (
                            <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{a.description}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 capitalize text-xs">{a.account.replace('_', ' ')}</td>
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
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          {a.expectedReturnDate ? formatDate(a.expectedReturnDate) : 'Open-ended'}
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
                    ))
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
                <th className="py-3 px-3">Activity</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Account</th>
                <th className="py-3 px-3 text-right">Principal</th>
                <th className="py-3 px-3 text-right">Profit</th>
                <th className="py-3 px-3 text-right">Total</th>
                <th className="py-3 px-3">Recorded by</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No savings transactions recorded yet.
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-3 px-3 font-mono-num text-xs whitespace-nowrap">{formatDate(tx.transactionDate)}</td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{tx.activityName}</div>
                      {tx.notes && <div className="text-[11px] text-slate-500">{tx.notes}</div>}
                    </td>
                    <td className="py-3 px-3 capitalize text-xs">{tx.type.replace('_', ' ')}</td>
                    <td className="py-3 px-3 capitalize text-xs">{tx.account.replace('_', ' ')}</td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      {formatMoney(tx.principalPortion, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatMoney(tx.profitPortion, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold">
                      {formatMoney(tx.amount, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-500">{tx.recordedByName}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: MONTHLY REPORT & CASH/BANK RECONCILIATION */}
      {activeTab === 'monthly' && (
        <div className="space-y-6">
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
                    <td className="py-2.5 px-3 font-semibold">{row.month} {reportYear}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num">{formatMoney(row.contributions, tenant.currency)}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num">{formatMoney(row.principalReturned, tenant.currency)}</td>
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
              Cash & Bank Account Reconciliation (All Time)
            </h3>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-2.5 px-3">Account</th>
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

      {/* Record Contribution Modal */}
      {showContributionModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Record Savings Contribution</h3>
              <button type="button" onClick={() => setShowContributionModal(false)} className="text-slate-400 hover:text-slate-700">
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
                        {a.name} (Balance: {formatMoney(a.outstandingBalance, tenant.currency)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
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
                    Source account
                  </label>
                  <select
                    value={actAccount}
                    onChange={(e) => setActAccount(e.target.value as SavingsAccount)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {ACCOUNTS.map((a) => (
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
                      {uploadingDoc ? 'Processing...' : actDocUrl ? 'Replace Document' : 'Upload Document'}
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
              <button type="button" onClick={() => setShowWithdrawalModal(false)} className="text-slate-400 hover:text-slate-700">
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
                      {a.name} (Principal left: {formatMoney(a.outstandingBalance, tenant.currency)})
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
                    Destination account
                  </label>
                  <select
                    value={withdrawAccount}
                    onChange={(e) => setWithdrawAccount(e.target.value as SavingsAccount)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {ACCOUNTS.map((a) => (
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
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{viewDocActivity.name}</h3>
              <button type="button" onClick={() => setViewDocActivity(null)} className="text-slate-400 hover:text-slate-700">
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
