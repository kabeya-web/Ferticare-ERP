import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  History,
  Lock,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  adminUpdateTenantSubscriptionDates,
  listSubscriptionHistory,
  reviewSubscriptionPayment,
} from '../lib/firestoreService';
import {
  calculateSubscriptionPeriod,
  resolveOfficialSubscriptionPlans,
  resolvePlanDurationDays,
} from '../lib/subscriptionPackages';
import { formatDateTime, formatMoney, isSafeMediaUrl } from '../lib/format';
import type {
  SubscriptionHistoryEntry,
  SubscriptionPayment,
  SubscriptionPlan,
  SubscriptionStatus,
  Tenant,
} from '../types/erp';

interface SubscriptionDateManagerModalProps {
  tenant: Tenant;
  plans: SubscriptionPlan[];
  /** When provided, the modal operates in "Approve Payment & Configure Dates" mode */
  pendingPayment?: SubscriptionPayment | null;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseDatetimeLocalValue(val: string): Date | null {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

const ACTION_BADGES: Record<string, { label: string; cls: string }> = {
  payment_approval: { label: 'Payment Approved', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
  extension: { label: 'Extended', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' },
  shortening: { label: 'Shortened', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  date_adjustment: { label: 'Date Correction', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300' },
  package_change: { label: 'Package Changed', cls: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300' },
  status_change: { label: 'Status Changed', cls: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200' },
};

const REASON_PRESETS = [
  'Payment verified and approved',
  'Manual subscription date correction',
  'Goodwill extension granted by admin',
  'Early renewal period alignment',
  'Shortened per billing reconciliation',
  'Expired / suspended pending payment',
];

export const SubscriptionDateManagerModal: React.FC<SubscriptionDateManagerModalProps> = ({
  tenant,
  plans,
  pendingPayment = null,
  onClose,
  onSaved,
}) => {
  const officialPlans = useMemo(() => resolveOfficialSubscriptionPlans(plans), [plans]);
  const isPaymentApprovalMode = Boolean(pendingPayment && pendingPayment.status === 'pending');

  const initialDates = useMemo(() => {
    const now = new Date();
    const curStart = tenant.subscriptionStartAt?.toDate ? tenant.subscriptionStartAt.toDate() : now;
    const curExpiry = tenant.subscriptionExpiresAt?.toDate
      ? tenant.subscriptionExpiresAt.toDate()
      : new Date(now.getTime() + 14 * 86_400_000);
    const curNextDue = tenant.nextPaymentDueAt?.toDate ? tenant.nextPaymentDueAt.toDate() : curExpiry;

    if (isPaymentApprovalMode && pendingPayment) {
      const dur = resolvePlanDurationDays(pendingPayment, officialPlans);
      const calc = calculateSubscriptionPeriod({
        approvalDate: now,
        existingStatus: tenant.subscriptionStatus,
        existingExpiresAt: tenant.subscriptionExpiresAt,
        durationDays: dur,
      });
      return {
        start: calc.startDate,
        expiry: calc.expiryDate,
        nextDue: calc.expiryDate,
        durationDays: Math.max(1, Math.round((calc.expiryDate.getTime() - calc.startDate.getTime()) / 86_400_000)),
        planId: pendingPayment.planId,
        planName: pendingPayment.planName,
        status: 'active' as SubscriptionStatus,
      };
    }

    const dur = Math.max(1, Math.round((curExpiry.getTime() - curStart.getTime()) / 86_400_000));
    return {
      start: curStart,
      expiry: curExpiry,
      nextDue: curNextDue,
      durationDays: dur,
      planId: tenant.subscriptionPlanId || 'trial_14d',
      planName: tenant.subscriptionPlanName || '14-Day Free Trial',
      status: tenant.subscriptionStatus,
    };
  }, [tenant, pendingPayment, isPaymentApprovalMode, officialPlans]);

  const [selectedPlanId, setSelectedPlanId] = useState(initialDates.planId);
  const [customPlanName, setCustomPlanName] = useState(initialDates.planName);
  const [status, setStatus] = useState<SubscriptionStatus>(initialDates.status);
  const [startStr, setStartStr] = useState(() => toDatetimeLocalValue(initialDates.start));
  const [expiryStr, setExpiryStr] = useState(() => toDatetimeLocalValue(initialDates.expiry));
  const [nextDueStr, setNextDueStr] = useState(() => toDatetimeLocalValue(initialDates.nextDue));
  const [autoSyncNextDue, setAutoSyncNextDue] = useState(true);
  const [durationDays, setDurationDays] = useState<string>(String(initialDates.durationDays));
  const [reason, setReason] = useState(
    isPaymentApprovalMode && pendingPayment
      ? `Approved payment ${pendingPayment.transactionReference} for ${pendingPayment.planName}`
      : ''
  );

  const [history, setHistory] = useState<SubscriptionHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'editor' | 'history'>('editor');

  useEffect(() => {
    let active = true;
    setLoadingHistory(true);
    listSubscriptionHistory(tenant.id)
      .then((rows) => {
        if (active) setHistory(rows);
      })
      .catch(() => {
        if (active) setHistory([]);
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [tenant.id]);

  const parsedStart = parseDatetimeLocalValue(startStr);
  const parsedExpiry = parseDatetimeLocalValue(expiryStr);
  const parsedNextDue = parseDatetimeLocalValue(nextDueStr);

  const computedDays = useMemo(() => {
    if (!parsedStart || !parsedExpiry) return 0;
    return Math.round((parsedExpiry.getTime() - parsedStart.getTime()) / 86_400_000);
  }, [parsedStart, parsedExpiry]);

  const expiryDeltaDays = useMemo(() => {
    if (!parsedExpiry || !tenant.subscriptionExpiresAt?.toDate) return 0;
    return Math.round((parsedExpiry.getTime() - tenant.subscriptionExpiresAt.toDate().getTime()) / 86_400_000);
  }, [parsedExpiry, tenant.subscriptionExpiresAt]);

  const willBeRestricted = useMemo(() => {
    if (status === 'expired' || status === 'suspended') return true;
    if (!parsedExpiry) return true;
    return parsedExpiry.getTime() <= Date.now();
  }, [status, parsedExpiry]);

  const handlePlanChange = (newPlanId: string) => {
    setSelectedPlanId(newPlanId);
    if (newPlanId === 'trial_14d') {
      setCustomPlanName('14-Day Free Trial');
      setStatus('trial');
      const s = parsedStart || new Date();
      const e = new Date(s.getTime() + 14 * 86_400_000);
      setExpiryStr(toDatetimeLocalValue(e));
      if (autoSyncNextDue) setNextDueStr(toDatetimeLocalValue(e));
      setDurationDays('14');
      return;
    }
    const matched = officialPlans.find((p) => p.id === newPlanId);
    if (matched) {
      setCustomPlanName(matched.name);
      if (status === 'trial') setStatus('active');
      const s = parsedStart || new Date();
      const e = new Date(s.getTime() + matched.durationDays * 86_400_000);
      setExpiryStr(toDatetimeLocalValue(e));
      if (autoSyncNextDue) setNextDueStr(toDatetimeLocalValue(e));
      setDurationDays(String(matched.durationDays));
    }
  };

  const handleStartChange = (nextVal: string) => {
    setStartStr(nextVal);
    const s = parseDatetimeLocalValue(nextVal);
    const dNum = Math.max(1, Math.min(3650, parseInt(durationDays, 10) || 30));
    if (s && parsedExpiry) {
      const nextExp = new Date(s.getTime() + dNum * 86_400_000);
      setExpiryStr(toDatetimeLocalValue(nextExp));
      if (autoSyncNextDue) setNextDueStr(toDatetimeLocalValue(nextExp));
    }
  };

  const handleExpiryChange = (nextVal: string) => {
    setExpiryStr(nextVal);
    const e = parseDatetimeLocalValue(nextVal);
    if (e && autoSyncNextDue) {
      setNextDueStr(toDatetimeLocalValue(e));
    }
    if (e && parsedStart) {
      const diff = Math.max(0, Math.round((e.getTime() - parsedStart.getTime()) / 86_400_000));
      setDurationDays(String(diff));
    }
  };

  const handleDurationChange = (nextDaysStr: string) => {
    setDurationDays(nextDaysStr);
    const dNum = parseInt(nextDaysStr, 10);
    if (Number.isFinite(dNum) && dNum >= 1 && dNum <= 3650 && parsedStart) {
      const nextExp = new Date(parsedStart.getTime() + dNum * 86_400_000);
      setExpiryStr(toDatetimeLocalValue(nextExp));
      if (autoSyncNextDue) setNextDueStr(toDatetimeLocalValue(nextExp));
    }
  };

  const adjustExpiryByDays = (deltaDays: number) => {
    const base = parsedExpiry || new Date();
    const nextExp = new Date(base.getTime() + deltaDays * 86_400_000);
    const s = parsedStart || new Date();
    if (nextExp.getTime() <= s.getTime()) {
      // Shift start earlier so expiry stays strictly after start
      const adjustedStart = new Date(nextExp.getTime() - 86_400_000);
      setStartStr(toDatetimeLocalValue(adjustedStart));
      setDurationDays('1');
    } else {
      setDurationDays(String(Math.max(1, Math.round((nextExp.getTime() - s.getTime()) / 86_400_000))));
    }
    setExpiryStr(toDatetimeLocalValue(nextExp));
    if (autoSyncNextDue) setNextDueStr(toDatetimeLocalValue(nextExp));
    if (nextExp.getTime() > Date.now() && status === 'expired') {
      setStatus('active');
    }
  };

  const handleExpireNow = () => {
    const now = new Date();
    const expiredMoment = new Date(now.getTime() - 60_000);
    const s = parsedStart && parsedStart.getTime() < expiredMoment.getTime()
      ? parsedStart
      : new Date(expiredMoment.getTime() - 86_400_000);
    setStartStr(toDatetimeLocalValue(s));
    setExpiryStr(toDatetimeLocalValue(expiredMoment));
    if (autoSyncNextDue) setNextDueStr(toDatetimeLocalValue(expiredMoment));
    setDurationDays(String(Math.max(1, Math.round((expiredMoment.getTime() - s.getTime()) / 86_400_000))));
    setStatus('expired');
    if (!reason.trim()) {
      setReason('Subscription expired — awaiting renewal payment');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!parsedStart || !parsedExpiry || !parsedNextDue) {
      setError('Please enter valid start, expiry, and next payment due dates and times.');
      return;
    }
    if (parsedExpiry.getTime() <= parsedStart.getTime()) {
      setError('Subscription expiry date and time must be strictly after the start date and time.');
      return;
    }
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      setError('Please enter a reason for this subscription modification (at least 3 characters).');
      return;
    }

    setSaving(true);
    try {
      const matchedPlan = officialPlans.find((p) => p.id === selectedPlanId);
      const finalPlanName = customPlanName.trim() || matchedPlan?.name || tenant.subscriptionPlanName || 'Custom Plan';

      if (isPaymentApprovalMode && pendingPayment) {
        await reviewSubscriptionPayment(
          pendingPayment,
          'approved',
          cleanReason,
          Math.max(1, computedDays),
          matchedPlan?.maxEmployees,
          {
            customStartDate: parsedStart,
            customExpiryDate: parsedExpiry,
            customNextPaymentDueDate: parsedNextDue,
            customDurationDays: Math.max(1, computedDays),
            customPlanId: selectedPlanId,
            customPlanName: finalPlanName,
            customStatus: status,
          }
        );
        await onSaved(
          `Approved payment ${pendingPayment.transactionReference} for ${tenant.name}. Active ${formatDateTime(parsedStart)} → ${formatDateTime(parsedExpiry)} (Next due: ${formatDateTime(parsedNextDue)}).`
        );
      } else {
        await adminUpdateTenantSubscriptionDates({
          tenantId: tenant.id,
          startDate: parsedStart,
          expiryDate: parsedExpiry,
          nextPaymentDueDate: parsedNextDue,
          subscriptionStatus: status,
          subscriptionPlanId: selectedPlanId,
          subscriptionPlanName: finalPlanName,
          reason: cleanReason,
        });
        await onSaved(
          `Updated subscription dates for ${tenant.name}: ${formatDateTime(parsedStart)} → ${formatDateTime(parsedExpiry)} (${status.toUpperCase()}, Next due: ${formatDateTime(parsedNextDue)}).`
        );
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save subscription dates.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden my-6">
        {/* Header */}
        <div className="bg-[linear-gradient(110deg,#0A1D4D_0%,#132B67_60%,#14548F_100%)] text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-sky-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              {isPaymentApprovalMode
                ? 'System Admin · Approve Payment & Set Subscription Dates'
                : 'System Admin · Subscription Date Management'}
            </div>
            <h3 className="text-lg font-extrabold truncate mt-0.5">{tenant.name}</h3>
            <p className="text-xs text-sky-100/85 truncate">
              Owner: {tenant.ownerName} {tenant.ownerEmail ? `(${tenant.ownerEmail})` : ''} · ID: {tenant.id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-sky-100 hover:text-white hover:bg-white/10"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-tabs: Editor vs Per-Shop History */}
        <div className="px-6 pt-3 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveSection('editor')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors ${
                activeSection === 'editor'
                  ? 'border-[#132B67] text-[#132B67] dark:border-sky-400 dark:text-sky-300'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              {isPaymentApprovalMode ? 'Approve & Configure Dates' : 'Edit Subscription Dates'}
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('history')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors ${
                activeSection === 'history'
                  ? 'border-[#132B67] text-[#132B67] dark:border-sky-400 dark:text-sky-300'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Modification History ({history.length})
            </button>
          </div>
          <div className="text-[11px] font-mono-num text-slate-500 hidden sm:block pb-1">
            Current: <strong className="text-slate-800 dark:text-slate-200">{tenant.subscriptionPlanName}</strong> ·{' '}
            <span className="uppercase font-bold">{tenant.subscriptionStatus}</span>
          </div>
        </div>

        <div className="p-6 max-h-[75vh] overflow-y-auto">
          {activeSection === 'editor' ? (
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Pending Payment Context Card (when approving a payment) */}
              {isPaymentApprovalMode && pendingPayment && (
                <div className="p-4 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 text-xs">
                    <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Submitted Payment Confirmation
                    </div>
                    <div className="text-emerald-800 dark:text-emerald-300">
                      Package: <strong>{pendingPayment.planName}</strong> · Amount:{' '}
                      <strong className="font-mono-num">
                        {formatMoney(pendingPayment.amount, pendingPayment.currency)}
                      </strong>
                    </div>
                    <div className="text-emerald-700 dark:text-emerald-400 font-mono-num">
                      Ref: {pendingPayment.transactionReference} · Submitted: {formatDateTime(pendingPayment.createdAt)}
                    </div>
                  </div>
                  {pendingPayment.proofUrl && isSafeMediaUrl(pendingPayment.proofUrl) && (
                    <a
                      href={pendingPayment.proofUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-50"
                    >
                      <img
                        src={pendingPayment.proofUrl}
                        alt="Payment proof"
                        className="w-8 h-8 rounded object-cover border border-emerald-200"
                      />
                      View Proof
                    </a>
                  )}
                </div>
              )}

              {/* Current Stored Record Snapshot */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 text-xs">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Current Start Date</div>
                  <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {formatDateTime(tenant.subscriptionStartAt)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Current Expiry Date</div>
                  <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {formatDateTime(tenant.subscriptionExpiresAt)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Current Next Due</div>
                  <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {formatDateTime(tenant.nextPaymentDueAt || tenant.subscriptionExpiresAt)}
                  </div>
                </div>
              </div>

              {error && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Package, Status, Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Subscription Package
                  </label>
                  <select
                    value={selectedPlanId}
                    onChange={(e) => handlePlanChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  >
                    {!officialPlans.some((p) => p.id === selectedPlanId) && selectedPlanId !== 'trial_14d' && (
                      <option value={selectedPlanId}>{customPlanName || selectedPlanId} (Current)</option>
                    )}
                    <option value="trial_14d">14-Day Free Trial (14d)</option>
                    {officialPlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatMoney(p.price, p.currency)} ({p.durationDays}d)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Subscription Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  >
                    <option value="active">Active (Full Access)</option>
                    <option value="trial">Trial (14-Day Trial)</option>
                    <option value="expired">Expired (Restricted)</option>
                    <option value="suspended">Suspended (Restricted)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={durationDays}
                    onChange={(e) => handleDurationChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              {/* Quick Extend / Shorten Actions */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Quick Extend / Shorten Expiry Date
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: '+7 Days', delta: 7, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
                    { label: '+30 Days (1 Mo)', delta: 30, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
                    { label: '+90 Days (3 Mo)', delta: 90, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
                    { label: '+180 Days (6 Mo)', delta: 180, cls: 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100' },
                    { label: '+365 Days (1 Yr)', delta: 365, cls: 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100' },
                    { label: '-7 Days', delta: -7, cls: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' },
                    { label: '-30 Days', delta: -30, cls: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      onClick={() => adjustExpiryByDays(btn.delta)}
                      className={`px-2.5 py-1 text-[11px] font-bold border rounded-lg transition-colors ${btn.cls}`}
                    >
                      {btn.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handleExpireNow}
                    className="px-2.5 py-1 text-[11px] font-bold border rounded-lg bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
                  >
                    Expire Now
                  </button>
                </div>
              </div>

              {/* Date & Time Pickers */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400" />
                    Subscription Start Date &amp; Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={startStr}
                    onChange={(e) => handleStartChange(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400" />
                    Subscription Expiry Date &amp; Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={expiryStr}
                    onChange={(e) => handleExpiryChange(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                      <CalendarClock className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400" />
                      Next Payment Due *
                    </label>
                    <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoSyncNextDue}
                        onChange={(e) => {
                          setAutoSyncNextDue(e.target.checked);
                          if (e.target.checked && parsedExpiry) {
                            setNextDueStr(toDatetimeLocalValue(parsedExpiry));
                          }
                        }}
                        className="rounded"
                      />
                      Auto = Expiry
                    </label>
                  </div>
                  <input
                    type="datetime-local"
                    required
                    value={nextDueStr}
                    onChange={(e) => {
                      setAutoSyncNextDue(false);
                      setNextDueStr(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              {/* Live Enforcement & Diff Preview */}
              <div
                className={`p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  willBeRestricted
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                    : 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-slate-800 dark:text-sky-100'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-bold flex items-center gap-1.5">
                    {willBeRestricted ? (
                      <>
                        <Lock className="w-3.5 h-3.5 text-rose-600" />
                        Operational Access Will Be Immediately Restricted Upon Save
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        Shop Operational Access Will Be Immediately Active ({computedDays} day{computedDays === 1 ? '' : 's'} total)
                      </>
                    )}
                  </div>
                  <div className="font-mono-num text-[11px] opacity-90">
                    New Period: {parsedStart ? formatDateTime(parsedStart) : '—'} → {parsedExpiry ? formatDateTime(parsedExpiry) : '—'} · Next Due: {parsedNextDue ? formatDateTime(parsedNextDue) : '—'}
                  </div>
                </div>
                {expiryDeltaDays !== 0 && (
                  <span
                    className={`shrink-0 px-2.5 py-1 rounded-lg font-mono-num font-bold text-[11px] ${
                      expiryDeltaDays > 0
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-600 text-white'
                    }`}
                  >
                    {expiryDeltaDays > 0 ? `+${expiryDeltaDays}d extended` : `${expiryDeltaDays}d shortened`}
                  </span>
                )}
              </div>

              {/* Reason for Modification (Required) */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Reason for Modification / Admin Note *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Explain why these subscription dates are being set or adjusted..."
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                />
                <div className="flex flex-wrap gap-1.5">
                  {REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReason(preset)}
                      className="px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shadow-xs"
                >
                  <Save className="w-4 h-4" />
                  {saving
                    ? 'Saving & Enforcing...'
                    : isPaymentApprovalMode
                      ? 'Approve Payment & Activate Subscription'
                      : 'Save Subscription Dates'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              {loadingHistory ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Loading subscription modification history...
                </div>
              ) : history.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No subscription date modifications have been recorded for {tenant.name} yet.
                </div>
              ) : (
                history.map((item) => {
                  const badge = ACTION_BADGES[item.actionType] || ACTION_BADGES.date_adjustment;
                  return (
                    <div
                      key={item.id}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {item.previousPlanName} → {item.newPlanName}
                          </span>
                          <span className="text-[11px] font-mono-num text-slate-500">
                            ({item.durationDays}d)
                          </span>
                        </div>
                        <span className="font-mono-num text-[11px] text-slate-500">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Previous Period</div>
                          <div className="font-mono-num text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                            {formatDateTime(item.previousStartAt)} → {formatDateTime(item.previousExpiresAt)}
                          </div>
                          <div className="text-[10px] text-slate-500 uppercase mt-0.5">
                            Status: {item.previousStatus}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/60">
                          <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">New Period</div>
                          <div className="font-mono-num text-[11px] text-slate-900 dark:text-white font-semibold mt-0.5">
                            {formatDateTime(item.newStartAt)} → {formatDateTime(item.newExpiresAt)}
                          </div>
                          <div className="font-mono-num text-[10px] text-emerald-800 dark:text-emerald-300 mt-0.5">
                            Next Due: {formatDateTime(item.newNextPaymentDueAt)} · Status: {item.newStatus.toUpperCase()}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-600 dark:text-slate-300">
                        <div>
                          <strong className="text-slate-800 dark:text-slate-100">Reason:</strong> {item.reason}
                          {item.transactionReference ? (
                            <span className="ml-2 font-mono-num text-emerald-700 dark:text-emerald-400">
                              (Ref: {item.transactionReference})
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Admin: <strong className="text-slate-700 dark:text-slate-200">{item.adminName}</strong>
                          {item.adminEmail ? ` (${item.adminEmail})` : ''}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
