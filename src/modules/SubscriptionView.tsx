import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  CreditCard,
  Eye,
  History,
  LifeBuoy,
  Send,
  ShieldCheck,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  createSupportTicket,
  listSubscriptionHistory,
  submitSubscriptionPayment,
} from '../lib/firestoreService';
import {
  calculateSubscriptionPeriod,
  getPackageMetadata,
  resolveOfficialSubscriptionPlans,
} from '../lib/subscriptionPackages';
import {
  compressImageToDataUrl,
  daysUntil,
  formatDate,
  formatDateTime,
  formatMoney,
  isSafeMediaUrl,
} from '../lib/format';
import type {
  ExpensePaymentMethod,
  PlatformSettings,
  SubscriptionHistoryEntry,
  SubscriptionPayment,
  SubscriptionPlan,
  SupportTicket,
  Tenant,
} from '../types/erp';

interface SubscriptionViewProps {
  tenant: Tenant;
  platformSettings: PlatformSettings;
  plans: SubscriptionPlan[];
  payments: SubscriptionPayment[];
  tickets: SupportTicket[];
  isOwner: boolean;
  isExpired: boolean;
  ownedShopsCount?: number;
  onOpenMultiShopBilling?: () => void;
  onOpenAddShop?: () => void;
  onRefresh: () => Promise<void>;
}

export function SubscriptionView({
  tenant,
  platformSettings,
  plans,
  payments,
  tickets,
  isOwner,
  isExpired,
  ownedShopsCount = 1,
  onOpenMultiShopBilling,
  onOpenAddShop,
  onRefresh,
}: SubscriptionViewProps) {
  const [activeTab, setActiveTab] = useState<'plans' | 'pay' | 'history' | 'support'>('plans');

  const effectivePlans = useMemo(() => resolveOfficialSubscriptionPlans(plans), [plans]);

  const currentPlan = useMemo(
    () =>
      effectivePlans.find((p) => p.id === tenant.subscriptionPlanId) ||
      effectivePlans[0] ||
      null,
    [effectivePlans, tenant.subscriptionPlanId]
  );

  // Payment submission form
  const [selectedPlanId, setSelectedPlanId] = useState(currentPlan?.id || '');
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>('mobile_money');
  const [transactionRef, setTransactionRef] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);

  // Support ticket form
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketPriority, setTicketPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [ticketMessage, setTicketMessage] = useState('');

  const [viewProofPayment, setViewProofPayment] = useState<SubscriptionPayment | null>(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [subHistory, setSubHistory] = useState<SubscriptionHistoryEntry[]>([]);

  useEffect(() => {
    let active = true;
    if (!isOwner) return;
    listSubscriptionHistory(tenant.id)
      .then((rows) => {
        if (active) setSubHistory(rows);
      })
      .catch(() => {
        if (active) setSubHistory([]);
      });
    return () => {
      active = false;
    };
  }, [tenant.id, tenant.subscriptionExpiresAt, tenant.subscriptionStatus, isOwner]);

  useEffect(() => {
    if (!selectedPlanId && effectivePlans[0]) {
      setSelectedPlanId(effectivePlans[0].id);
    } else if (selectedPlanId && !effectivePlans.some((p) => p.id === selectedPlanId) && effectivePlans[0]) {
      setSelectedPlanId(effectivePlans[0].id);
    }
  }, [effectivePlans, selectedPlanId]);

  const daysLeft = daysUntil(tenant.subscriptionExpiresAt);
  const chosenPlan = effectivePlans.find((p) => p.id === selectedPlanId) || currentPlan;

  const billingMetrics = useMemo(() => {
    const approvedReceipts = payments.filter((p) => p.status === 'approved').length;
    const cancelledSubs = payments.filter((p) => p.status === 'rejected').length;
    const pendingInvoices = payments.filter((p) => p.status === 'pending').length;
    const totalSubscriptions = payments.length + (tenant.subscriptionStatus === 'trial' && payments.length === 0 ? 1 : 0);
    return { approvedReceipts, cancelledSubs, pendingInvoices, totalSubscriptions };
  }, [payments, tenant.subscriptionStatus]);

  const estimatedPeriod = useMemo(() => {
    if (!chosenPlan) return null;
    return calculateSubscriptionPeriod({
      existingStatus: tenant.subscriptionStatus,
      existingExpiresAt: tenant.subscriptionExpiresAt,
      durationDays: chosenPlan.durationDays,
    });
  }, [chosenPlan, tenant.subscriptionStatus, tenant.subscriptionExpiresAt]);

  const handleProofUpload = async (file: File) => {
    setUploadingProof(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 0.78);
      setProofUrl(dataUrl);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Could not process screenshot.' });
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (!chosenPlan) {
      setBanner({ type: 'error', text: 'No subscription plans are currently active. Contact platform support.' });
      return;
    }
    if (!transactionRef.trim()) {
      setBanner({ type: 'error', text: 'Enter your Mobile Money or Bank transaction reference ID.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      await submitSubscriptionPayment({
        tenant,
        plan: chosenPlan,
        paymentMethod,
        transactionReference: transactionRef.trim(),
        proofUrl,
      });
      setTransactionRef('');
      setProofUrl('');
      setBanner({
        type: 'success',
        text: `Payment reference submitted for ${chosenPlan.name}. Once approved by the Platform Administrator, your subscription will extend automatically.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to submit payment.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      await createSupportTicket(tenant, {
        subject: ticketSubject.trim(),
        message: ticketMessage.trim(),
        priority: ticketPriority,
      });
      setTicketSubject('');
      setTicketMessage('');
      setBanner({ type: 'success', text: 'Support ticket submitted to Platform Administration.' });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create ticket.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in max-w-6xl">
      <ErpPageHero
        eyebrow="BILLING & SUPPORT"
        title="Subscription & Billing"
        subtitle={`Manage your ${platformSettings.platformName || 'FertiCare ERP'} plan, submit renewal proofs, and contact platform support.`}
        icon={<CreditCard className="w-4 h-4 text-white" />}
        meta={
          <div className="font-mono-num">
            {tenant.name} · <strong className="text-white uppercase">{isExpired ? 'Expired' : tenant.subscriptionStatus}</strong>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && onOpenMultiShopBilling && (
              <button
                type="button"
                onClick={onOpenMultiShopBilling}
                className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
              >
                <Building2 className="w-4 h-4" />
                {ownedShopsCount > 1
                  ? `Combined Billing (${ownedShopsCount} Shops)`
                  : 'All Shops Billing'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('pay')}
              className="erp-btn-hero-primary"
            >
              <CreditCard className="w-4 h-4" />
              Pay & Renew This Shop
            </button>
          </div>
        }
      />

      {isOwner && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-slate-900 text-white text-xs">
          <div className="space-y-0.5">
            <div className="font-bold text-sm">
              Per-Shop Subscription Policy — {tenant.name}
            </div>
            <div className="text-slate-300">
              Standard rates apply per shop: <strong>1 Month TZS 49,900</strong> · <strong>3 Months TZS 119,000</strong> · <strong>6 Months TZS 249,000</strong> · <strong>1 Year TZS 499,000</strong>.
              {tenant.subscriptionDiscountAmount && tenant.subscriptionDiscountAmount > 0
                ? ` Authorized System Admin discount on this shop: -${formatMoney(tenant.subscriptionDiscountAmount, tenant.currency || 'TZS')}.`
                : ''}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenMultiShopBilling && (
              <button
                type="button"
                onClick={onOpenMultiShopBilling}
                className="px-3 py-1.5 rounded-lg bg-white text-slate-900 font-bold hover:bg-slate-100 transition"
              >
                Pay Multiple Shops Together
              </button>
            )}
            {onOpenAddShop && (
              <button
                type="button"
                onClick={onOpenAddShop}
                className="px-3 py-1.5 rounded-lg bg-white/15 text-white font-semibold hover:bg-white/25 transition"
              >
                + Add Another Shop
              </button>
            )}
          </div>
        </div>
      )}

      {isExpired ? (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>Subscription / Trial Expired:</strong> Your workspace is currently in read-only mode. Choose one of the four official FertiCare ERP packages (1 Month TZS 49,900 · 3 Months TZS 119,000 · 6 Months TZS 249,000 · 1 Year TZS 499,000) and submit your payment proof for System Admin verification.
          </span>
        </div>
      ) : tenant.subscriptionStatus === 'trial' ? (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
          <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <span>
            <strong>14-Day Free Trial Active ({daysLeft} day{daysLeft === 1 ? '' : 's'} remaining):</strong> Enjoy full access until <strong>{formatDate(tenant.subscriptionExpiresAt)}</strong>. Upgrade anytime before expiry by selecting a package below and submitting payment proof for System Admin approval.
          </span>
        </div>
      ) : null}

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

      {/* Top Current Plan Summary Panel */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Current Plan Overview
              </span>
              <span
                className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                  isExpired
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                    : tenant.subscriptionStatus === 'trial'
                      ? 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                }`}
              >
                {isExpired ? 'Expired' : tenant.subscriptionStatus}
              </span>
            </div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
              {tenant.subscriptionPlanName || currentPlan?.name || 'Free Trial'}
            </h2>
            <p className="text-xs text-slate-500">
              {currentPlan
                ? `Plan Price: ${formatMoney(currentPlan.price, currentPlan.currency)} / ${currentPlan.durationDays} days`
                : '14-Day Free Trial'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('plans')}
              className="px-4 py-2 text-xs font-bold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl hover:bg-sky-100"
            >
              Upgrade Plan
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pay')}
              className="px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
            >
              Top Up Subscription
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-400">Current Plan</div>
            <div className="font-bold text-slate-900 dark:text-white mt-0.5">
              {tenant.subscriptionPlanName || 'Free Trial'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-400">Subscription Price</div>
            <div className="font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
              {currentPlan ? formatMoney(currentPlan.price, currentPlan.currency) : 'Free Trial'}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-400">Start Date</div>
            <div className="font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
              {formatDate(tenant.subscriptionStartAt || tenant.createdAt)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-400">Expiry Date</div>
            <div className="font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
              {formatDate(tenant.subscriptionExpiresAt)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-400">Remaining Period</div>
            <div
              className={`font-extrabold font-mono-num mt-0.5 ${
                isExpired || daysLeft <= 5 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {isExpired ? '0 days (Expired)' : `${daysLeft} day${daysLeft === 1 ? '' : 's'}`}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase text-slate-400">Subscription Status</div>
            <div className="font-bold uppercase text-slate-900 dark:text-white mt-0.5">
              {isExpired ? 'Expired' : tenant.subscriptionStatus}
            </div>
          </div>
        </div>
      </div>

      {/* 4 Billing Summary Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="Total Receipts"
          value={billingMetrics.approvedReceipts.toLocaleString()}
          sub="Verified & approved payments"
          icon={<CheckCircle2 className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Total Subscriptions"
          value={billingMetrics.totalSubscriptions.toLocaleString()}
          sub={`${subHistory.length} date record(s) logged`}
          icon={<CreditCard className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Cancelled Subscriptions"
          value={billingMetrics.cancelledSubs.toLocaleString()}
          sub="Rejected or cancelled entries"
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="rose"
        />
        <ErpStatCard
          label="Pending Invoices"
          value={billingMetrics.pendingInvoices.toLocaleString()}
          sub="Awaiting System Admin approval"
          icon={<CalendarClock className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'plans', label: `Subscription Packages (${effectivePlans.length})` },
            { id: 'pay', label: 'Pay & Submit Proof' },
            { id: 'history', label: `Payment History (${payments.length})` },
            { id: 'support', label: `Support Tickets (${tickets.length})` },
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

      {/* TAB 1: PAY & RENEW */}
      {activeTab === 'pay' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Dynamic Platform Payment Instructions */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
              Official Payment Channels
            </h3>

            <div className="p-4 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-900 dark:text-sky-200">
                <Smartphone className="w-4 h-4" />
                Mobile Money (M-Pesa / Mixx by Yas / Airtel Money)
              </div>
              <div className="text-base font-extrabold font-mono-num text-[#0F2557] dark:text-white">
                {platformSettings.mobileMoneyNumber || '+255 759 360 235'}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Account Name: <strong>{platformSettings.mobileMoneyAccountName || 'MZAKIRU RAMADHAN'}</strong>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                <Building2 className="w-4 h-4" />
                Bank Transfer ({platformSettings.bankName || 'CRDB Bank'})
              </div>
              <div className="text-base font-extrabold font-mono-num text-[#0F2557] dark:text-white">
                {platformSettings.bankAccountNumber || '0152659867500'}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Account Name: <strong>{platformSettings.bankAccountName || 'MZAKIRU RAMADHAN'}</strong>
              </div>
            </div>

            <div className="text-xs text-slate-500 leading-relaxed">
              Need billing assistance? Reach support at{' '}
              <strong className="font-mono-num">{platformSettings.supportPhone}</strong> or{' '}
              <strong>{platformSettings.supportEmail}</strong>.
            </div>
          </div>

          {/* Payment Submission Form */}
          <form
            onSubmit={handleSubmitPayment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Submit Renewal Payment Proof
            </h3>

            {!isOwner ? (
              <p className="text-xs text-slate-500">
                Only the shop owner can submit subscription payment confirmations.
              </p>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Select Subscription Package *
                  </label>
                  <select
                    value={chosenPlan?.id || ''}
                    onChange={(e) => setSelectedPlanId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {effectivePlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatMoney(p.price, p.currency)} ({p.durationDays} days)
                      </option>
                    ))}
                  </select>
                </div>

                {chosenPlan && estimatedPeriod && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400" />
                        Auto-Calculated Subscription Period
                      </span>
                      <span className="font-mono-num font-extrabold text-[#132B67] dark:text-sky-300">
                        {formatMoney(chosenPlan.price, chosenPlan.currency)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                        <div className="text-slate-500">Duration</div>
                        <div className="font-bold font-mono-num text-slate-900 dark:text-white">
                          {chosenPlan.durationDays} days
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                        <div className="text-slate-500">Start (on approval)</div>
                        <div className="font-bold font-mono-num text-slate-900 dark:text-white">
                          {estimatedPeriod.startDate.toISOString().slice(0, 10)}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                        <div className="text-slate-500">New Expiry</div>
                        <div className="font-bold font-mono-num text-emerald-700 dark:text-emerald-300">
                          {estimatedPeriod.expiryDate.toISOString().slice(0, 10)}
                        </div>
                      </div>
                    </div>
                    {estimatedPeriod.extendedFromExisting && (
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                        Your remaining active paid days are preserved automatically and added to the new expiry date.
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Payment channel
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as ExpensePaymentMethod)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      <option value="mobile_money">Mobile Money</option>
                      <option value="bank_transfer">Bank Transfer (CRDB)</option>
                      <option value="cash">Cash</option>
                      <option value="other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Transaction reference ID *
                    </label>
                    <input
                      type="text"
                      required
                      value={transactionRef}
                      onChange={(e) => setTransactionRef(e.target.value)}
                      placeholder="e.g. MPESA-9X8K2L"
                      className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Payment screenshot / slip (recommended)
                  </label>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingProof ? 'Uploading...' : proofUrl ? 'Replace Proof' : 'Upload Proof Image'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleProofUpload(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {proofUrl && (
                      <button
                        type="button"
                        onClick={() => setProofUrl('')}
                        className="text-xs font-semibold text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {proofUrl && isSafeMediaUrl(proofUrl) && (
                    <img
                      src={proofUrl}
                      alt="Payment proof"
                      className="mt-2.5 h-28 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                    />
                  )}
                </div>

                <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong>Verification Required:</strong> Submitting payment proof creates a{' '}
                  <span className="font-mono-num font-bold uppercase">pending</span> request only. Your selected package will activate immediately after Platform Super Admin verification & approval, and you will be notified inside the system.
                </div>

                <button
                  type="submit"
                  disabled={saving || uploadingProof || !chosenPlan}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shadow-sm"
                >
                  <Send className="w-4 h-4" />
                  {saving ? 'Submitting...' : 'Submit Payment Proof (Pending Admin Approval)'}
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {/* TAB 2: SUBSCRIPTION PACKAGES PRICING PAGE */}
      {activeTab === 'plans' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#132B67] dark:text-sky-400">
                Official FertiCare ERP Packages
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                Choose the Right Subscription Package for Your Facility
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every new facility starts with a 14-day free trial. Select your preferred package below and submit payment proof — start and expiry dates are calculated automatically upon System Admin approval.
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
              <ShieldCheck className="w-4 h-4" />
              System Admin Verified Activation
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            {effectivePlans.map((p) => {
              const isCurrent = p.id === tenant.subscriptionPlanId;
              const isSelected = p.id === chosenPlan?.id;
              const meta = getPackageMetadata(p);
              const isFeatured = Boolean(meta.highlight);
              const dailyRate = Math.round(p.price / Math.max(1, p.durationDays));

              return (
                <div
                  key={p.id}
                  className={`relative rounded-2xl p-6 border flex flex-col justify-between gap-5 transition-all ${
                    isFeatured
                      ? 'bg-[linear-gradient(155deg,#0A1D4D_0%,#132B67_55%,#14548F_100%)] text-white border-[#0A1D4D] shadow-lg'
                      : isCurrent || isSelected
                        ? 'bg-sky-50/60 dark:bg-sky-950/30 border-[#132B67] dark:border-sky-500 shadow-sm'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 shadow-xs'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div
                          className={`text-[11px] font-bold uppercase tracking-[0.12em] ${
                            isFeatured ? 'text-sky-200' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {meta.durationLabel}
                        </div>
                        <h3
                          className={`text-xl font-extrabold mt-0.5 ${
                            isFeatured ? 'text-white' : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {p.name}
                        </h3>
                      </div>
                      {(meta.badge || isCurrent) && (
                        <span
                          className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md shrink-0 ${
                            isCurrent
                              ? isFeatured
                                ? 'bg-emerald-400 text-slate-950'
                                : 'bg-[#132B67] text-white'
                              : isFeatured
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          }`}
                        >
                          {isCurrent ? 'Current Plan' : meta.badge}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div
                        className={`text-2xl sm:text-[28px] font-extrabold font-mono-num tracking-tight leading-none ${
                          isFeatured ? 'text-white' : 'text-[#0F2557] dark:text-sky-300'
                        }`}
                      >
                        {formatMoney(p.price, p.currency)}
                      </div>
                      <div
                        className={`text-xs font-mono-num ${
                          isFeatured ? 'text-sky-100/85' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        ~{formatMoney(dailyRate, p.currency)}/day · {p.durationDays} days coverage
                      </div>
                      {meta.savingsLabel && (
                        <div
                          className={`text-xs font-semibold pt-1 ${
                            isFeatured ? 'text-amber-300' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {meta.savingsLabel}
                        </div>
                      )}
                    </div>

                    <p
                      className={`text-xs leading-relaxed ${
                        isFeatured ? 'text-sky-100/90' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {p.description}
                    </p>

                    <ul
                      className={`space-y-2 pt-3 border-t text-xs ${
                        isFeatured
                          ? 'border-white/15 text-sky-50'
                          : 'border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <li className="flex items-start gap-2">
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                            isFeatured ? 'text-amber-300' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        />
                        <span>Up to {p.maxEmployees} staff accounts</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                            isFeatured ? 'text-amber-300' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        />
                        <span>Up to {p.maxProducts.toLocaleString()} inventory products</span>
                      </li>
                      {(p.features || []).map((f, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              isFeatured ? 'text-amber-300' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {isOwner ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlanId(p.id);
                        setActiveTab('pay');
                      }}
                      className={`w-full py-2.5 px-4 text-xs font-bold rounded-xl transition-colors ${
                        isFeatured
                          ? 'bg-white text-[#0A1D4D] hover:bg-sky-50 shadow-sm'
                          : 'bg-[#132B67] hover:bg-[#0F2557] text-white shadow-xs'
                      }`}
                    >
                      {isCurrent ? `Renew ${p.name}` : `Select ${p.name} Package`}
                    </button>
                  ) : (
                    <div
                      className={`text-[11px] text-center py-2 rounded-lg ${
                        isFeatured ? 'bg-white/10 text-sky-100' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      Shop Owner required to subscribe
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: PAYMENT & SUBSCRIPTION HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
              Submitted Payment Confirmations ({payments.length})
            </h3>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Plan</th>
                  <th className="py-3 px-3">Reference</th>
                  <th className="py-3 px-3 text-right">Amount</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Proof</th>
                  <th className="py-3 px-3">Admin Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-0">
                      <ErpEmptyState
                        icon={<CreditCard className="w-6 h-6" />}
                        title="No subscription payments submitted yet"
                        description="Submit your renewal payment proof in the Pay & Renew tab to extend your shop subscription."
                      />
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(p.createdAt)}</td>
                      <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{p.planName}</td>
                      <td className="py-3 px-3 font-mono-num text-xs">{p.transactionReference}</td>
                      <td className="py-3 px-3 text-right font-mono-num font-bold">
                        {formatMoney(p.amount, p.currency)}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md capitalize ${
                            p.status === 'approved'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : p.status === 'rejected'
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        {p.proofUrl && isSafeMediaUrl(p.proofUrl) ? (
                          <button
                            type="button"
                            onClick={() => setViewProofPayment(p)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:underline"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-500">{p.adminNotes || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {isOwner && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <History className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Subscription Date &amp; Package History ({subHistory.length})
              </h3>
              {subHistory.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No subscription date modifications have been recorded by System Admin yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {subHistory.map((h) => (
                    <div
                      key={h.id}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                            {h.actionType.replace(/_/g, ' ')}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {h.previousPlanName} → {h.newPlanName} ({h.durationDays}d)
                          </span>
                        </div>
                        <span className="font-mono-num text-[11px] text-slate-500">
                          {formatDateTime(h.createdAt)}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono-num text-[11px]">
                        <div className="text-slate-500">
                          Previous: {formatDateTime(h.previousStartAt)} → {formatDateTime(h.previousExpiresAt)} ({h.previousStatus})
                        </div>
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          New: {formatDateTime(h.newStartAt)} → {formatDateTime(h.newExpiresAt)} · Next Due: {formatDate(h.newNextPaymentDueAt)}
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        <strong>Reason:</strong> {h.reason} · <span className="text-slate-500">Modified by {h.adminName}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SUPPORT TICKETS */}
      {activeTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSubmitTicket}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
              Open Support Request
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Subject *
              </label>
              <input
                type="text"
                required
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="e.g. Renewal confirmation or NextSMS setup help"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Priority
              </label>
              <select
                value={ticketPriority}
                onChange={(e) => setTicketPriority(e.target.value as 'low' | 'medium' | 'high')}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Message *
              </label>
              <textarea
                rows={4}
                required
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                placeholder="Describe your request clearly..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
            >
              {saving ? 'Sending...' : 'Submit Ticket'}
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Your Tickets</h3>
            {tickets.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No support tickets submitted yet.</p>
            ) : (
              tickets.map((tk) => (
                <div key={tk.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{tk.subject}</span>
                    <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-100 dark:bg-slate-800">
                      {tk.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{tk.message}</p>
                  {tk.adminReply && (
                    <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200 mt-2">
                      <strong>Platform Reply:</strong> {tk.adminReply}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Proof Image Modal */}
      {viewProofPayment && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Payment Proof — {viewProofPayment.transactionReference}
              </h3>
              <button type="button" onClick={() => setViewProofPayment(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            {viewProofPayment.proofUrl && isSafeMediaUrl(viewProofPayment.proofUrl) && (
              <img
                src={viewProofPayment.proofUrl}
                alt="Payment proof"
                className="w-full max-h-[70vh] object-contain rounded-xl border border-slate-200 dark:border-slate-800"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
