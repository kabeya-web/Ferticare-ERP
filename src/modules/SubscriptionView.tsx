import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  LifeBuoy,
  Send,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { createSupportTicket, submitSubscriptionPayment } from '../lib/firestoreService';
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
  onRefresh,
}: SubscriptionViewProps) {
  const [activeTab, setActiveTab] = useState<'pay' | 'plans' | 'history' | 'support'>('pay');

  const currentPlan = useMemo(
    () => plans.find((p) => p.id === tenant.subscriptionPlanId) || plans[0] || null,
    [plans, tenant.subscriptionPlanId]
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

  const daysLeft = daysUntil(tenant.subscriptionExpiresAt);
  const chosenPlan = plans.find((p) => p.id === selectedPlanId) || currentPlan;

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
          <button
            type="button"
            onClick={() => setActiveTab('pay')}
            className="erp-btn-hero-primary"
          >
            <CreditCard className="w-4 h-4" />
            Pay & Renew
          </button>
        }
      />

      {isExpired ? (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>Subscription / Trial Expired:</strong> Your workspace is currently in read-only mode. Choose one of the official FertiCare ERP packages (1 Month TZS 50,000 · 3 Months TZS 150,000 · 6 Months TZS 300,000 · 12 Months TZS 600,000) and submit your payment proof below for Super Admin verification.
          </span>
        </div>
      ) : tenant.subscriptionStatus === 'trial' ? (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
          <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <span>
            <strong>14-Day Free Trial Active ({daysLeft} day{daysLeft === 1 ? '' : 's'} remaining):</strong> Enjoy full access until <strong>{formatDate(tenant.subscriptionExpiresAt)}</strong>. Upgrade anytime before expiry by choosing a package and submitting payment proof for Super Admin approval.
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

      {/* Subscription Overview KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="Current Plan"
          value={tenant.subscriptionPlanName || 'Trial'}
          sub={`ID: ${tenant.id}`}
          icon={<CreditCard className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Days Remaining"
          value={`${daysLeft}d`}
          sub={`Paid until ${formatDate(tenant.subscriptionExpiresAt)}`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone={isExpired || daysLeft <= 5 ? 'rose' : 'emerald'}
        />
        <ErpStatCard
          label="Plan Price"
          value={currentPlan ? formatMoney(currentPlan.price, currentPlan.currency) : '—'}
          sub={currentPlan ? `${currentPlan.durationDays}-day billing cycle` : 'Custom plan'}
          icon={<Building2 className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Renewal Submissions"
          value={payments.length.toLocaleString()}
          sub={`${tickets.length} support ticket(s) logged`}
          icon={<LifeBuoy className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'pay', label: 'Pay & Renew' },
            { id: 'plans', label: `Change Plan (${plans.length})` },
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
                    Select Subscription Plan *
                  </label>
                  <select
                    value={chosenPlan?.id || ''}
                    onChange={(e) => setSelectedPlanId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {plans.length === 0 ? (
                      <option value="">No active plans configured yet</option>
                    ) : (
                      plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {formatMoney(p.price, p.currency)} ({p.durationDays} days)
                        </option>
                      ))
                    )}
                  </select>
                </div>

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

      {/* TAB 2: CHANGE PLAN */}
      {activeTab === 'plans' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {plans.length === 0 ? (
            <div className="col-span-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-500">
              No active plans available yet. Please check back or contact support.
            </div>
          ) : (
            plans.map((p) => {
              const isCurrent = p.id === tenant.subscriptionPlanId;
              return (
                <div
                  key={p.id}
                  className={`rounded-2xl p-5 border flex flex-col justify-between gap-4 ${
                    isCurrent
                      ? 'bg-sky-50/70 dark:bg-sky-950/40 border-[#132B67] dark:border-sky-500 shadow-sm'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white">{p.name}</h3>
                      {isCurrent && (
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase bg-[#132B67] text-white rounded-md">
                          Current
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="text-2xl font-extrabold font-mono-num text-[#132B67] dark:text-sky-300">
                        {formatMoney(p.price, p.currency)}
                      </div>
                      <div className="text-xs text-slate-500">per {p.durationDays} days</div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{p.description}</p>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                      <li>• Up to {p.maxEmployees} staff accounts</li>
                      <li>• Up to {p.maxProducts.toLocaleString()} products</li>
                      {(p.features || []).map((f, idx) => (
                        <li key={idx}>• {f}</li>
                      ))}
                    </ul>
                  </div>

                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlanId(p.id);
                        setActiveTab('pay');
                      }}
                      className="w-full py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                    >
                      {isCurrent ? 'Renew this Plan' : 'Select Plan'}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: PAYMENT HISTORY */}
      {activeTab === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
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
