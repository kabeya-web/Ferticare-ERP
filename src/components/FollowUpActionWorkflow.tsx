import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Search,
  Send,
  ShieldAlert,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import {
  FOLLOW_UP_ACTION_BY_CODE,
  PREDEFINED_FOLLOW_UP_ACTIONS,
} from '../lib/followUpActions';
import {
  logCommunication,
  logFollowUpContact,
  updateFollowUpStatus,
} from '../lib/firestoreService';
import {
  formatDate,
  formatMoney,
  normalizeTanzanianPhone,
  todayIsoDate,
} from '../lib/format';
import type {
  Customer,
  Debt,
  FollowUpActionCode,
  FollowUpItem,
  FollowUpStatus,
  Product,
  SmsConfig,
  Tenant,
} from '../types/erp';

interface FollowUpActionPickerProps {
  value: FollowUpActionCode;
  onChange: (code: FollowUpActionCode) => void;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
}

/**
 * Searchable, strictly-constrained dropdown exposing ONLY the 10 predefined Follow-Up Recommendation Actions.
 * Arbitrary free-text cannot be saved.
 */
export function FollowUpActionPicker({
  value,
  onChange,
  disabled = false,
  label,
  compact = false,
}: FollowUpActionPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selected = FOLLOW_UP_ACTION_BY_CODE[value] || PREDEFINED_FOLLOW_UP_ACTIONS[0];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return PREDEFINED_FOLLOW_UP_ACTIONS;
    return PREDEFINED_FOLLOW_UP_ACTIONS.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.code.replace(/_/g, ' ').includes(q)
    );
  }, [query]);

  return (
    <div className="relative">
      {label && (
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
          {label}
        </label>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setOpen((v) => !v);
          setQuery('');
        }}
        className={`w-full flex items-center justify-between gap-2 text-left bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl transition-colors hover:border-[#132B67]/50 disabled:opacity-60 ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm'
        }`}
      >
        <span className="truncate font-medium text-slate-900 dark:text-white">
          {selected.label}
        </span>
        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 dark:border-slate-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search 10 predefined actions..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
              />
            </div>
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 text-center">
                No matching predefined action. Select one of the 10 standard options.
              </div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.code === value;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => {
                      onChange(opt.code);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full text-left px-3 py-2 transition-colors ${
                      isSelected
                        ? 'bg-[#132B67]/10 dark:bg-sky-900/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {opt.label}
                      </span>
                      {isSelected && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {opt.description}
                    </div>
                  </button>
                );
              })
            )}
          </div>
          <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span className="text-[10px] text-slate-500">
              Only these 10 structured options are allowed
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[11px] font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface FollowUpActionWorkflowModalProps {
  tenant: Tenant;
  item: FollowUpItem;
  actionCode: FollowUpActionCode;
  customer?: Customer | null;
  debts: Debt[];
  products: Product[];
  smsConfig: SmsConfig | null;
  onClose: () => void;
  onCompleted: (feedbackText: string) => Promise<void>;
  onOpenCallLog: (item: FollowUpItem) => void;
}

export function FollowUpActionWorkflowModal({
  tenant,
  item,
  actionCode,
  customer,
  debts,
  products,
  smsConfig,
  onClose,
  onCompleted,
  onOpenCallLog,
}: FollowUpActionWorkflowModalProps) {
  const def = FOLLOW_UP_ACTION_BY_CODE[actionCode];
  const phone = (item.customerPhone || customer?.phone || '').trim();
  const normPhone = normalizeTanzanianPhone(phone);

  // Real outstanding debts for this customer
  const customerUnpaidDebts = useMemo(() => {
    const cleanTargetPhone = normPhone || phone.replace(/\D/g, '');
    return debts.filter((d) => {
      if (d.status === 'settled' || d.balance <= 0) return false;
      if (item.customerId && d.customerId === item.customerId) return true;
      if (cleanTargetPhone) {
        const dPhone = normalizeTanzanianPhone(d.customerPhone || '') || (d.customerPhone || '').replace(/\D/g, '');
        if (dPhone && dPhone === cleanTargetPhone) return true;
      }
      return d.customerName.trim().toLowerCase() === item.customerName.trim().toLowerCase();
    });
  }, [debts, item.customerId, item.customerName, normPhone, phone]);

  const realOutstandingBalance = useMemo(() => {
    const debtSum = customerUnpaidDebts.reduce((sum, d) => sum + (Number(d.balance) || 0), 0);
    if (debtSum > 0) return debtSum;
    return Number(customer?.totalDebt || 0);
  }, [customerUnpaidDebts, customer]);

  // Delivery channel selector for multi-channel actions
  const [channel, setChannel] = useState<'sms' | 'whatsapp'>(
    actionCode === 'send_whatsapp' ? 'whatsapp' : 'sms'
  );

  // Product picker state for `send_product_info`
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 30);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [products, productSearch]);

  // Build sensible, real-data default message per action
  const buildDefaultMessage = (code: FollowUpActionCode, pickedIds: string[] = []): string => {
    switch (code) {
      case 'send_sms':
        return `Hello ${item.customerName}, checking in from ${tenant.name} regarding ${item.reason}. Reply or call ${tenant.phone || 'us'} if you need assistance.`;
      case 'send_whatsapp':
        return `Hello ${item.customerName}, warm greetings from ${tenant.name}. We are following up regarding: ${item.reason}. How can we assist you today?`;
      case 'send_payment_reminder':
        if (realOutstandingBalance > 0) {
          return `Hello ${item.customerName}, gentle reminder from ${tenant.name} regarding your outstanding balance of ${formatMoney(realOutstandingBalance, tenant.currency)}. Please reach us on ${tenant.phone || 'our shop line'} when ready to settle. Thank you.`;
        }
        return `Hello ${item.customerName}, kindly contact ${tenant.name} (${tenant.phone || ''}) regarding your account balance statement. Thank you.`;
      case 'send_product_info': {
        const picked = products.filter((p) => pickedIds.includes(p.id));
        if (picked.length === 0) {
          return `Hello ${item.customerName}, here is product information from ${tenant.name}. Please let us know which item you would like us to reserve for you.`;
        }
        const lines = picked.map((p) => {
          const stockNote = p.stockQuantity > 0 ? 'In stock' : 'Available on order';
          return `- ${p.name}: ${formatMoney(p.sellingPrice, tenant.currency)} (${stockNote})`;
        });
        return `Hello ${item.customerName}, here are the product details from ${tenant.name}:\n${lines.join('\n')}\nCall/WhatsApp ${tenant.phone || 'us'} to order.`;
      }
      case 'invite_to_shop': {
        const parts = [
          `Hello ${item.customerName}, we warmly invite you to visit ${tenant.name}`,
          tenant.address ? `at ${tenant.address}` : '',
          tenant.openingHours ? `(Hours: ${tenant.openingHours})` : '',
          `regarding ${item.reason}.`,
          tenant.phone ? `Call/WhatsApp: ${tenant.phone}.` : '',
        ].filter(Boolean);
        return parts.join(' ');
      }
      default:
        return '';
    }
  };

  const [messageText, setMessageText] = useState<string>(() => buildDefaultMessage(actionCode));
  const [recipientPhone, setRecipientPhone] = useState<string>(phone);

  // Schedule state
  const [scheduleDate, setScheduleDate] = useState<string>(item.dueDate || todayIsoDate());
  const [scheduleTime, setScheduleTime] = useState<string>(item.scheduledTime || '09:00');
  const [scheduleNote, setScheduleNote] = useState<string>('');

  // Escalate / Close / Complete state
  const [escalationNotes, setEscalationNotes] = useState<string>(item.escalationNotes || '');
  const [closingReason, setClosingReason] = useState<string>(
    actionCode === 'no_further_action' ? 'No further action required' : ''
  );

  // Execution state
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waReadyUrl, setWaReadyUrl] = useState<string | null>(null);
  const [resultInfo, setResultInfo] = useState<string | null>(null);

  const toggleProduct = (productId: string) => {
    setSelectedProductIds((prev) => {
      const next = prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId];
      setMessageText(buildDefaultMessage('send_product_info', next));
      return next;
    });
  };

  const handleDispatchMessage = async (targetChannel: 'sms' | 'whatsapp') => {
    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again to send messages.');
      return;
    }
    const cleanPhone = recipientPhone.trim();
    const cleanBody = messageText.trim();
    if (!cleanPhone) {
      setError('Customer phone number is required.');
      return;
    }
    if (!cleanBody) {
      setError('Message content cannot be empty.');
      return;
    }

    setBusy(true);
    setError(null);
    setWaReadyUrl(null);
    setResultInfo(null);

    try {
      const idToken = await user.getIdToken();
      const category: 'debt_reminder' | 'promotional' | 'follow_up' =
        actionCode === 'send_payment_reminder'
          ? 'debt_reminder'
          : actionCode === 'send_product_info'
            ? 'promotional'
            : 'follow_up';

      if (targetChannel === 'sms') {
        const res = await safeFetchJson<{
          success?: boolean;
          sent?: boolean;
          status?: string;
          messageId?: string;
          senderId?: string;
          to?: string;
          error?: string;
        }>('/api/sms/send-single', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            to: cleanPhone,
            message: cleanBody,
            recipientName: item.customerName,
            customerId: item.customerId || '',
            category,
            requestId: generateRequestId(`fup_${actionCode}`),
          }),
        });

        const accepted = res.ok && Boolean(res.data?.success || res.data?.sent);
        if (!accepted) {
          setError(res.error || res.data?.error || 'SMS submission failed via NextSMS.');
          return;
        }

        await logFollowUpContact(tenant.id, item, {
          method: 'sms',
          notes: `[${def.label}] ${cleanBody}`,
          outcome: `SMS ${res.data?.status || 'submitted'}${res.data?.messageId ? ` (Ref: ${res.data.messageId})` : ''}`,
          nextStatus: 'contacted',
          recommendedActionCode: actionCode,
        });

        const refPart = res.data?.messageId ? ` (Ref: ${res.data.messageId})` : '';
        await onCompleted(
          `${def.label}: SMS submitted via NextSMS to ${res.data?.to || cleanPhone}${refPart}.`
        );
      } else {
        const res = await safeFetchJson<{
          status?: 'sent' | 'logged';
          waDirectUrl?: string;
          notice?: string;
          error?: string;
        }>('/api/whatsapp/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            toPhone: cleanPhone,
            message: cleanBody,
          }),
        });

        if (!res.ok) {
          setError(res.error || res.data?.error || 'WhatsApp request failed.');
          return;
        }

        const apiSent = res.data?.status === 'sent';
        const normTarget = normalizeTanzanianPhone(cleanPhone) || cleanPhone.replace(/\D/g, '');
        const directLink =
          res.data?.waDirectUrl ||
          (normTarget ? `https://wa.me/${normTarget}?text=${encodeURIComponent(cleanBody)}` : '');

        await logCommunication(tenant.id, {
          customerId: item.customerId || '',
          customerName: item.customerName,
          customerPhone: cleanPhone,
          channel: 'whatsapp',
          category,
          message: cleanBody,
          status: apiSent ? 'sent' : 'logged',
        });

        await logFollowUpContact(tenant.id, item, {
          method: 'whatsapp',
          notes: `[${def.label}] ${cleanBody}`,
          outcome: apiSent
            ? 'Sent via WhatsApp Cloud API'
            : 'Prepared & logged for manual WhatsApp send',
          nextStatus: 'contacted',
          recommendedActionCode: actionCode,
        });

        if (apiSent) {
          await onCompleted(`${def.label}: WhatsApp message delivered to ${item.customerName}.`);
        } else if (directLink) {
          setWaReadyUrl(directLink);
          setResultInfo(
            'Logged in follow-up history. Click "Open in WhatsApp" below to send the prepared message directly.'
          );
        } else {
          await onCompleted(`${def.label}: WhatsApp interaction logged for ${item.customerName}.`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute messaging action.');
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleDate) {
      setError('Select a follow-up date.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const today = todayIsoDate();
      const nextStatus: FollowUpStatus =
        scheduleDate < today ? 'overdue' : scheduleDate === today ? 'due_today' : 'upcoming';
      await updateFollowUpStatus(tenant.id, item.id, {
        dueDate: scheduleDate,
        scheduledTime: scheduleTime,
        status: nextStatus,
        recommendedActionCode: 'schedule_follow_up',
      });
      if (scheduleNote.trim()) {
        await logFollowUpContact(tenant.id, item, {
          method: 'call',
          notes: `Scheduled next follow-up for ${scheduleDate}${scheduleTime ? ` at ${scheduleTime}` : ''}: ${scheduleNote.trim()}`,
          outcome: `Scheduled (${scheduleDate})`,
          nextFollowUpDate: scheduleDate,
          nextStatus,
          recommendedActionCode: 'schedule_follow_up',
        });
      }
      await onCompleted(
        `Scheduled follow-up for ${item.customerName} on ${formatDate(scheduleDate)}${scheduleTime ? ` at ${scheduleTime}` : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule follow-up.');
    } finally {
      setBusy(false);
    }
  };

  const handleEscalateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!escalationNotes.trim()) {
      setError('Enter a brief reason or context for escalating to the shop owner.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateFollowUpStatus(tenant.id, item.id, {
        recommendedActionCode: 'escalate_to_owner',
        escalationNotes: escalationNotes.trim(),
      });
      await onCompleted(
        `Escalated ${item.customerName}'s follow-up to the shop owner and logged in audit trail.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to escalate follow-up.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOrClose = async (targetStatus: 'completed' | 'no_further_action') => {
    setBusy(true);
    setError(null);
    try {
      await updateFollowUpStatus(tenant.id, item.id, {
        status: targetStatus,
        recommendedActionCode:
          targetStatus === 'completed' ? 'mark_completed' : 'no_further_action',
        closedReason:
          closingReason.trim() ||
          (targetStatus === 'completed' ? 'Completed by staff' : 'No further action required'),
      });
      await onCompleted(
        targetStatus === 'completed'
          ? `Marked ${item.customerName}'s follow-up as Completed.`
          : `Closed ${item.customerName}'s follow-up with No Further Action (history preserved).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update follow-up status.');
    } finally {
      setBusy(false);
    }
  };

  const isMessagingAction =
    actionCode === 'send_sms' ||
    actionCode === 'send_whatsapp' ||
    actionCode === 'send_payment_reminder' ||
    actionCode === 'send_product_info' ||
    actionCode === 'invite_to_shop';

  const allowChannelToggle =
    actionCode === 'send_payment_reminder' ||
    actionCode === 'send_product_info' ||
    actionCode === 'invite_to_shop';

  const activeChannel: 'sms' | 'whatsapp' =
    actionCode === 'send_sms'
      ? 'sms'
      : actionCode === 'send_whatsapp'
        ? 'whatsapp'
        : channel;

  const smsReady = Boolean(
    smsConfig?.sendingEnabled && (smsConfig?.hasToken || smsConfig?.usePlatformService)
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 animate-modal-in my-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#132B67] dark:text-sky-400">
              Follow-Up Action Workflow
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
              {def.label} — {item.customerName}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{def.description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {resultInfo && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 space-y-2">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{resultInfo}</span>
            </div>
            {waReadyUrl && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <a
                  href={waReadyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Open in WhatsApp
                  <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  type="button"
                  onClick={() => void onCompleted(`${def.label}: WhatsApp message logged for ${item.customerName}.`)}
                  className="px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 rounded-xl"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        )}

        {/* 1. CALL CUSTOMER */}
        {actionCode === 'call_customer' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase font-bold text-slate-500">Saved Phone Number</div>
                <div className="text-lg font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                  {phone || 'No phone number saved'}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">Reason: {item.reason}</div>
              </div>
              {phone && (
                <a
                  href={`tel:${phone}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs shrink-0"
                >
                  <Phone className="w-4 h-4" />
                  Dial Now
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCallLog(item);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Log Call Outcome
              </button>
            </div>
          </div>
        )}

        {/* 2, 3, 5, 6, 7. MESSAGING ACTIONS (SMS / WhatsApp / Payment Reminder / Product Info / Invite to Shop) */}
        {isMessagingAction && (
          <div className="space-y-3.5">
            {/* Payment Reminder real balance box */}
            {actionCode === 'send_payment_reminder' && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-amber-900 dark:text-amber-200">
                  <span className="inline-flex items-center gap-1.5">
                    <Wallet className="w-4 h-4" />
                    Real Outstanding Balance
                  </span>
                  <span className="font-mono-num text-sm">
                    {formatMoney(realOutstandingBalance, tenant.currency)}
                  </span>
                </div>
                {customerUnpaidDebts.length > 0 ? (
                  <div className="text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                    {customerUnpaidDebts.slice(0, 4).map((d) => (
                      <div key={d.id} className="flex items-center justify-between">
                        <span>
                          Debt #{d.saleId ? d.saleId.slice(0, 8) : d.id.slice(0, 6)}
                          {d.dueDate ? ` · Due ${formatDate(d.dueDate)}` : ''}
                        </span>
                        <span className="font-mono-num font-semibold">
                          {formatMoney(d.balance, tenant.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    {realOutstandingBalance > 0
                      ? 'Balance pulled from customer profile.'
                      : 'No unpaid debt balance is currently recorded for this customer in Debts.'}
                  </p>
                )}
              </div>
            )}

            {/* Product Info real catalogue selector */}
            {actionCode === 'send_product_info' && (
              <div className="space-y-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5" />
                    Select Shop Products ({selectedProductIds.length} selected)
                  </span>
                  <span className="text-[10px] text-slate-500">Selling prices only</span>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Filter products by name or category..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                  {filteredProducts.length === 0 ? (
                    <div className="p-2.5 text-xs text-slate-500 text-center">No matching products found.</div>
                  ) : (
                    filteredProducts.map((p) => {
                      const checked = selectedProductIds.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleProduct(p.id)}
                              className="rounded text-[#132B67]"
                            />
                            <span className="truncate font-medium text-slate-900 dark:text-white">
                              {p.name}
                            </span>
                          </span>
                          <span className="font-mono-num text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                            {formatMoney(p.sellingPrice, tenant.currency)}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Shop Visit Info box */}
            {actionCode === 'invite_to_shop' && (
              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
                <MapPin className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">{tenant.name}</div>
                  <div>{tenant.address || 'Shop address not set in Settings'}</div>
                  {tenant.openingHours && <div className="text-[11px] opacity-80">Hours: {tenant.openingHours}</div>}
                </div>
              </div>
            )}

            {/* Channel switcher for multi-channel actions */}
            {allowChannelToggle && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setChannel('sms')}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                    activeChannel === 'sms'
                      ? 'bg-[#132B67] text-white border-[#132B67]'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Send via SMS (NextSMS)
                </button>
                <button
                  type="button"
                  onClick={() => setChannel('whatsapp')}
                  className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                    activeChannel === 'whatsapp'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Send via WhatsApp
                </button>
              </div>
            )}

            {activeChannel === 'sms' && !smsReady && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
                Note: Live NextSMS sending is not enabled in My SMS API Settings. Sending SMS will return the live gateway configuration notice instead of faking delivery.
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Recipient Phone Number *
              </label>
              <input
                type="tel"
                value={recipientPhone}
                onChange={(e) => setRecipientPhone(e.target.value)}
                placeholder="0712 345 678"
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Message Content (review before confirming) *
              </label>
              <textarea
                rows={4}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                <span>Nothing is sent until you explicitly confirm below.</span>
                <span className="font-mono-num">{messageText.length} chars</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDispatchMessage(activeChannel)}
                className={`inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white rounded-xl disabled:opacity-50 ${
                  activeChannel === 'whatsapp'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-[#132B67] hover:bg-[#0F2557]'
                }`}
              >
                {activeChannel === 'whatsapp' ? (
                  <MessageSquare className="w-3.5 h-3.5" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {busy
                  ? 'Sending...'
                  : activeChannel === 'whatsapp'
                    ? 'Confirm & Send WhatsApp'
                    : 'Confirm & Send SMS'}
              </button>
            </div>
          </div>
        )}

        {/* 4. SCHEDULE FOLLOW-UP */}
        {actionCode === 'schedule_follow_up' && (
          <form onSubmit={handleScheduleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Next Follow-Up Date *
                </label>
                <input
                  type="date"
                  required
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Reminder Time
                </label>
                <input
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Schedule Note (optional)
              </label>
              <input
                type="text"
                value={scheduleNote}
                onChange={(e) => setScheduleNote(e.target.value)}
                placeholder="e.g. Customer requested morning call"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
              >
                <Calendar className="w-3.5 h-3.5" />
                {busy ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </form>
        )}

        {/* 8. ESCALATE TO SHOP OWNER */}
        {actionCode === 'escalate_to_owner' && (
          <form onSubmit={handleEscalateSubmit} className="space-y-3.5">
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                This will flag the follow-up for the shop owner’s attention and record an audit trail entry.
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Escalation Reason / Owner Note *
              </label>
              <textarea
                rows={3}
                required
                value={escalationNotes}
                onChange={(e) => setEscalationNotes(e.target.value)}
                placeholder="Describe why the shop owner needs to review or contact this customer..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-xl"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {busy ? 'Escalating...' : 'Confirm Escalation to Owner'}
              </button>
            </div>
          </form>
        )}

        {/* 9. MARK AS COMPLETED */}
        {actionCode === 'mark_completed' && (
          <div className="space-y-3.5">
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
              Confirm marking this follow-up as <strong>Completed</strong>. Your name and completion timestamp will be recorded while keeping all conversation history intact.
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Completion Summary (optional)
              </label>
              <input
                type="text"
                value={closingReason}
                onChange={(e) => setClosingReason(e.target.value)}
                placeholder="e.g. Customer satisfied and confirmed refill"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCompleteOrClose('completed')}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {busy ? 'Saving...' : 'Confirm Mark Completed'}
              </button>
            </div>
          </div>
        )}

        {/* 10. NO FURTHER ACTION */}
        {actionCode === 'no_further_action' && (
          <div className="space-y-3.5">
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300">
              This will close the follow-up cleanly as <strong>No Further Action</strong> without deleting any existing conversation or contact history.
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Closing Note (optional)
              </label>
              <input
                type="text"
                value={closingReason}
                onChange={(e) => setClosingReason(e.target.value)}
                placeholder="e.g. Customer declined further follow-up"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCompleteOrClose('no_further_action')}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-slate-700 hover:bg-slate-800 disabled:opacity-50 rounded-xl"
              >
                <XCircle className="w-3.5 h-3.5" />
                {busy ? 'Closing...' : 'Confirm No Further Action'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
