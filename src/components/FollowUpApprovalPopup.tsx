import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  MessageSquare,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import {
  logCommunication,
  updateCustomerPreferredLanguage,
  updateDosageMilestone,
  updateDosageReminderEvent,
  upsertNoPurchaseFollowUp,
} from '../lib/firestoreService';
import { buildDosageReminderMessage } from '../lib/followUpEngine';
import { normalizeTanzanianPhone } from '../lib/format';
import type {
  DosageFollowUp,
  DosageMilestoneKey,
  FollowUpLanguage,
  SmsConfig,
  Tenant,
} from '../types/erp';

export type ApprovalQueueItem =
  | {
      kind: 'dosage';
      id: string;
      dosage: DosageFollowUp;
      milestoneKey?: DosageMilestoneKey;
      eventKey?: string;
      dayOffset?: number;
      cycleNumber?: number;
      customerId: string;
      recipientName: string;
      phone: string;
      productName: string;
      dueDate: string;
      consentGiven: boolean;
      preferredChannel: 'whatsapp' | 'sms' | 'call';
      preferredLanguage?: FollowUpLanguage;
      defaultMessage: string;
    }
  | {
      kind: 'no_purchase_72h';
      id: string;
      customerId: string;
      recipientName: string;
      phone: string;
      registeredAt: string;
      dueAt: string;
      hoursSinceRegistration: number;
      consentGiven: boolean;
      defaultMessage: string;
    };

interface FollowUpApprovalPopupProps {
  tenant: Tenant;
  smsConfig: SmsConfig | null;
  items: ApprovalQueueItem[];
  onClose: () => void;
  onProcessed: () => Promise<void> | void;
}

export const FollowUpApprovalPopup: React.FC<FollowUpApprovalPopupProps> = ({
  tenant,
  smsConfig,
  items,
  onClose,
  onProcessed,
}) => {
  const [index, setIndex] = useState(0);
  const current = items[index] || null;

  const [messageText, setMessageText] = useState(current?.defaultMessage || '');
  const [messageLang, setMessageLang] = useState<FollowUpLanguage>(
    current?.kind === 'dosage'
      ? current.preferredLanguage || current.dosage.preferredLanguage || 'sw'
      : 'sw'
  );
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>(
    current?.kind === 'dosage' && current.preferredChannel === 'sms' ? 'sms' : 'whatsapp'
  );
  const [busy, setBusy] = useState(false);
  const [resultNotice, setResultNotice] = useState<{
    type: 'ok' | 'warn' | 'err';
    text: string;
    waLink?: string;
  } | null>(null);

  useEffect(() => {
    if (!current) return;
    setMessageText(current.defaultMessage);
    setMessageLang(
      current.kind === 'dosage'
        ? current.preferredLanguage || current.dosage.preferredLanguage || 'sw'
        : 'sw'
    );
    setChannel(current.kind === 'dosage' && current.preferredChannel === 'sms' ? 'sms' : 'whatsapp');
    setResultNotice(null);
  }, [current?.id]);

  if (!current) return null;

  const handleSwitchMessageLanguage = (nextLang: FollowUpLanguage) => {
    setMessageLang(nextLang);
    if (current.kind === 'dosage') {
      const dayOffset =
        current.dayOffset ||
        (current.milestoneKey === 'day_10'
          ? 10
          : current.milestoneKey === 'day_20'
            ? 20
            : current.milestoneKey === 'day_30'
              ? 30
              : 10);
      setMessageText(
        buildDosageReminderMessage({
          patientName: current.recipientName,
          productName: current.productName,
          shopName: tenant.name,
          dueDate: current.dueDate,
          firstMedicineDate: current.dosage.firstMedicineDate || current.dosage.dosageDate,
          dayOffset,
          cycleNumber: current.cycleNumber || 1,
          isCycleEnd: dayOffset === 30,
          lang: nextLang,
        })
      );
      if (current.customerId) {
        updateCustomerPreferredLanguage(tenant.id, current.customerId, nextLang).catch(() => {});
      }
    } else {
      const shop = tenant.name || 'FertiCare';
      setMessageText(
        nextLang === 'sw'
          ? `Habari ${current.recipientName}, tunakusalimia kutoka ${shop}. Tuliona ulijisajili nasi hivi karibuni na bado hujapata huduma au bidhaa. Je, kuna swali au usaidizi wowote tunaoweza kukupatia leo? Karibu sana!`
          : `Hello ${current.recipientName}, warm greetings from ${shop}. We noticed you recently registered with us and haven't made a purchase yet. Is there any question or assistance we can offer you today? We are happy to help!`
      );
      if (current.customerId) {
        updateCustomerPreferredLanguage(tenant.id, current.customerId, nextLang).catch(() => {});
      }
    }
  };

  const persistDosageOutcome = async (patch: {
    messageBody?: string;
    channel?: 'whatsapp' | 'sms' | 'call';
    status: 'approved_sent' | 'failed' | 'cancelled';
    deliveryStatus?: 'sent' | 'logged' | 'manual_wa_link' | 'provider_not_configured' | 'failed' | 'pending';
    deliveryError?: string;
    approvedByUid?: string;
    approvedByName?: string;
    approvedAt?: string;
    sentAt?: string;
  }) => {
    if (current.kind !== 'dosage') return;
    if (current.eventKey) {
      await updateDosageReminderEvent(tenant.id, tenant.name, current.dosage, current.eventKey, {
        ...patch,
        language: messageLang,
      });
    } else if (current.milestoneKey) {
      await updateDosageMilestone(tenant.id, current.dosage, current.milestoneKey, {
        ...patch,
        language: messageLang,
      });
    }
  };

  const advanceOrClose = async () => {
    await onProcessed();
    if (index + 1 < items.length) {
      setIndex((i) => i + 1);
    } else {
      onClose();
    }
  };

  const handleApproveAndSend = async () => {
    if (!current.consentGiven) {
      setResultNotice({
        type: 'err',
        text: 'Cannot send: customer/patient has opted out or not granted communication consent.',
      });
      return;
    }
    const cleanPhone = normalizeTanzanianPhone(current.phone);
    if (cleanPhone.length < 10) {
      setResultNotice({
        type: 'err',
        text: 'Valid mobile number is required before sending.',
      });
      return;
    }
    const body = messageText.trim();
    if (!body) {
      setResultNotice({ type: 'err', text: 'Message text cannot be empty.' });
      return;
    }

    const user = auth.currentUser;
    if (!user) return;

    setBusy(true);
    setResultNotice(null);
    const nowIso = new Date().toISOString();
    const approverName = user.displayName || user.email || 'Authorized Staff';

    try {
      const idToken = await user.getIdToken();

      if (channel === 'sms') {
        const smsReady = Boolean(
          smsConfig && (smsConfig.hasToken || smsConfig.usePlatformService) && smsConfig.sendingEnabled
        );
        if (!smsReady) {
          // Honest status: NEVER mark as sent when provider is not configured
          if (current.kind === 'dosage') {
            await persistDosageOutcome({
              messageBody: body,
              channel: 'sms',
              status: 'failed',
              deliveryStatus: 'provider_not_configured',
              deliveryError: 'NextSMS API v2 credentials not configured or sending disabled.',
              approvedByUid: user.uid,
              approvedByName: approverName,
              approvedAt: nowIso,
            });
          } else {
            await upsertNoPurchaseFollowUp(tenant.id, {
              customerId: current.customerId,
              customerName: current.recipientName,
              phone: current.phone,
              registeredAt: current.registeredAt,
              dueAt: current.dueAt,
              status: 'pending',
              messageBody: body,
              channel: 'sms',
              approvedByUid: user.uid,
              approvedByName: approverName,
              handledAt: nowIso,
              deliveryStatus: 'provider_not_configured',
            });
          }
          await logCommunication(tenant.id, {
            customerId: current.customerId,
            customerName: current.recipientName,
            customerPhone: current.phone,
            channel: 'sms',
            category: 'follow_up',
            message: body,
            status: 'failed',
            deliveryError: 'NextSMS provider not configured',
          });
          setResultNotice({
            type: 'warn',
            text: 'SMS NOT sent: NextSMS API v2 is not configured or sending is disabled. Configure credentials in SMS Settings or switch channel to WhatsApp.',
          });
          setBusy(false);
          return;
        }

        const res = await safeFetchJson<{
          deliveredCount?: number;
          submittedCount?: number;
          error?: string;
          errorSummary?: string;
          results?: Array<{ messageId?: string; status?: string; senderId?: string; error?: string }>;
        }>('/api/sms/send-campaign', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            recipients: [{ phone: cleanPhone, text: body }],
            requestId: generateRequestId('fup_sms'),
          }),
        });
        const data = res.data || {};
        const firstResult = data.results?.[0];
        const submitted = res.ok && ((data.deliveredCount || 0) > 0 || (data.submittedCount || 0) > 0);
        const deliveryStatus = submitted ? 'sent' : 'failed';
        const errorText =
          res.error || data.error || data.errorSummary || firstResult?.error || (!res.ok ? `HTTP ${res.status}` : '');

        if (current.kind === 'dosage') {
          await persistDosageOutcome({
            messageBody: body,
            channel: 'sms',
            status: submitted ? 'approved_sent' : 'failed',
            deliveryStatus,
            deliveryError: submitted ? '' : errorText,
            approvedByUid: user.uid,
            approvedByName: approverName,
            approvedAt: nowIso,
            sentAt: submitted ? nowIso : undefined,
          });
        } else {
          await upsertNoPurchaseFollowUp(tenant.id, {
            customerId: current.customerId,
            customerName: current.recipientName,
            phone: current.phone,
            registeredAt: current.registeredAt,
            dueAt: current.dueAt,
            status: submitted ? 'approved_sent' : 'pending',
            messageBody: body,
            channel: 'sms',
            approvedByUid: user.uid,
            approvedByName: approverName,
            handledAt: nowIso,
            deliveryStatus,
          });
        }

        await logCommunication(tenant.id, {
          customerId: current.customerId,
          customerName: current.recipientName,
          customerPhone: current.phone,
          channel: 'sms',
          category: 'follow_up',
          message: body,
          status: submitted ? 'submitted' : 'failed',
          deliveryError: submitted ? '' : errorText,
          providerMessageId: firstResult?.messageId || '',
          senderId: firstResult?.senderId || '',
        });

        if (submitted) {
          const refText = firstResult?.messageId ? ` (Ref: ${firstResult.messageId})` : '';
          setResultNotice({
            type: 'ok',
            text: `SMS approved and submitted via NextSMS to ${current.recipientName}${refText}.`,
          });
          setTimeout(() => void advanceOrClose(), 900);
        } else {
          setResultNotice({
            type: 'err',
            text: `SMS submission failed (not marked sent): ${errorText || 'Provider error.'}`,
          });
        }
      } else {
        // WhatsApp Cloud API OR honest manual wa.me handoff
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
            message: body,
          }),
        });
        const data = res.data || {};
        const apiDelivered = res.ok && data.status === 'sent';
        const fallbackWaLink =
          data.waDirectUrl || `https://wa.me/${cleanPhone}?text=${encodeURIComponent(body)}`;
        const deliveryStatus = apiDelivered
          ? 'sent'
          : res.ok
            ? 'manual_wa_link'
            : 'failed';

        if (current.kind === 'dosage') {
          await persistDosageOutcome({
            messageBody: body,
            channel: 'whatsapp',
            status: res.ok ? 'approved_sent' : 'failed',
            deliveryStatus,
            deliveryError: res.ok ? '' : res.error || data.error || 'WhatsApp dispatch failed',
            approvedByUid: user.uid,
            approvedByName: approverName,
            approvedAt: nowIso,
            sentAt: apiDelivered ? nowIso : undefined,
          });
        } else {
          await upsertNoPurchaseFollowUp(tenant.id, {
            customerId: current.customerId,
            customerName: current.recipientName,
            phone: current.phone,
            registeredAt: current.registeredAt,
            dueAt: current.dueAt,
            status: res.ok ? 'approved_sent' : 'pending',
            messageBody: body,
            channel: 'whatsapp',
            approvedByUid: user.uid,
            approvedByName: approverName,
            handledAt: nowIso,
            deliveryStatus,
          });
        }

        await logCommunication(tenant.id, {
          customerId: current.customerId,
          customerName: current.recipientName,
          customerPhone: current.phone,
          channel: 'whatsapp',
          category: 'follow_up',
          message: body,
          status: apiDelivered ? 'sent' : res.ok ? 'logged' : 'failed',
          deliveryError: res.ok ? '' : res.error || data.error || '',
        });

        if (apiDelivered) {
          setResultNotice({
            type: 'ok',
            text: `WhatsApp message approved and delivered via Cloud API to ${current.recipientName}.`,
          });
          setTimeout(() => void advanceOrClose(), 900);
        } else if (res.ok) {
          setResultNotice({
            type: 'warn',
            text: 'Approved & logged. WhatsApp Cloud API is not connected, so click "Open in WhatsApp" below to send manually (not marked as automated delivery).',
            waLink: fallbackWaLink,
          });
          await onProcessed();
        } else {
          setResultNotice({
            type: 'err',
            text: res.error || data.error || 'WhatsApp send failed.',
          });
        }
      }
    } catch (err) {
      setResultNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to process approval.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelReminder = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setBusy(true);
    const nowIso = new Date().toISOString();
    const approverName = user.displayName || user.email || 'Authorized Staff';
    try {
      if (current.kind === 'dosage') {
        await persistDosageOutcome({
          status: 'cancelled',
          approvedByUid: user.uid,
          approvedByName: approverName,
          approvedAt: nowIso,
        });
      } else {
        await upsertNoPurchaseFollowUp(tenant.id, {
          customerId: current.customerId,
          customerName: current.recipientName,
          phone: current.phone,
          registeredAt: current.registeredAt,
          dueAt: current.dueAt,
          status: 'dismissed',
          messageBody: messageText.trim(),
          channel,
          approvedByUid: user.uid,
          approvedByName: approverName,
          handledAt: nowIso,
        });
      }
      await advanceOrClose();
    } catch (err) {
      setResultNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to cancel reminder.',
      });
    } finally {
      setBusy(false);
    }
  };

  const badgeLabel =
    current.kind === 'dosage'
      ? current.dayOffset && current.dayOffset !== 10 && current.dayOffset !== 20 && current.dayOffset !== 30
        ? `DAY ${current.dayOffset} DOSAGE REMINDER${current.cycleNumber && current.cycleNumber > 1 ? ` (CYCLE ${current.cycleNumber})` : ''}`
        : current.milestoneKey === 'day_10' || current.dayOffset === 10
          ? 'DAY 10 DOSAGE CHECK-IN (20 DAYS LEFT)'
          : current.milestoneKey === 'day_20' || current.dayOffset === 20
            ? 'DAY 20 DOSAGE CHECK-IN (10 DAYS LEFT)'
            : 'DAY 30 DOSAGE COMPLETION (CONSULT HEALTHCARE PRO)'
      : `72-HOUR REGISTERED NON-PURCHASER (${current.hoursSinceRegistration}h SINCE SIGN-UP)`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-xl shadow-2xl animate-modal-in overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-[#0F2557] text-white flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-amber-300">
              <BellRing className="w-3.5 h-3.5" />
              Human Approval Required · {index + 1} of {items.length}
            </div>
            <h3 className="text-base font-extrabold mt-0.5">
              {current.kind === 'dosage'
                ? 'Patient Dosage Follow-Up Approval'
                : '72-Hour Customer Care Follow-Up Approval'}
            </h3>
            <p className="text-[11px] text-sky-200/90 mt-0.5">
              FertiCare ERP never sends patient or customer messages automatically. Review, edit if needed, and explicitly approve.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/75 hover:text-white p-1"
            aria-label="Close approval queue"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Recipient & Milestone Metadata */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="px-2.5 py-0.5 text-[10px] font-extrabold uppercase rounded-md bg-sky-100 dark:bg-sky-950 text-[#132B67] dark:text-sky-300">
                {badgeLabel}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                  current.consentGiven ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {current.consentGiven ? 'Communication consent active' : 'No consent / Opted out'}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-slate-900 dark:text-white text-sm">{current.recipientName}</span>
                <span className="font-mono-num text-slate-500 ml-2">{current.phone || 'No phone'}</span>
              </div>
              <div className="inline-flex items-center gap-1 text-slate-500">
                <Clock className="w-3.5 h-3.5" />
                Due: {current.kind === 'dosage' ? current.dueDate : current.dueAt.slice(0, 10)}
              </div>
            </div>
            {current.kind === 'dosage' && (
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Product / Dosage: <strong>{current.productName}</strong> (Started {current.dosage.dosageDate})
              </div>
            )}
          </div>

          {current.kind === 'dosage' && current.milestoneKey === 'day_30' && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
              <strong>Medical Safety Safeguard:</strong> Day 30 messages advise consulting a qualified healthcare professional before starting another cycle. Never prescribe or instruct medication changes.
            </div>
          )}

          {/* Language Selector (Swahili & English — automatically saved to customer profile) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Message Language
              </span>
              <span className="block text-[10px] text-slate-500">
                Saved as customer&apos;s preferred language for future reminders
              </span>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => handleSwitchMessageLanguage('sw')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  messageLang === 'sw'
                    ? 'bg-[#132B67] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Swahili (SW)
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMessageLanguage('en')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  messageLang === 'en'
                    ? 'bg-[#132B67] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                English (EN)
              </button>
            </div>
          </div>

          {/* Channel Selector */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Delivery Channel</span>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setChannel('whatsapp')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  channel === 'whatsapp'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setChannel('sms')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  channel === 'sms'
                    ? 'bg-[#132B67] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                SMS (NextSMS)
              </button>
            </div>
          </div>

          {/* Editable Message Body */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Editable Message (Review before approving)
            </label>
            <textarea
              rows={5}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
            />
          </div>

          {/* Honest Delivery Status Notice */}
          {resultNotice && (
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                resultNotice.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : resultNotice.type === 'warn'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start gap-2 font-medium">
                {resultNotice.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{resultNotice.text}</span>
              </div>
              {resultNotice.waLink && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={resultNotice.waLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Open in WhatsApp
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void advanceOrClose()}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {index + 1 < items.length ? 'Next Reminder →' : 'Done'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={busy}
              onClick={handleCancelReminder}
              className="px-3.5 py-2 text-xs font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 rounded-xl"
            >
              Cancel / Dismiss Reminder
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                Review Later
              </button>
              <button
                type="button"
                disabled={busy || !current.consentGiven || !messageText.trim()}
                onClick={handleApproveAndSend}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-xl shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                {busy ? 'Processing...' : 'Approve & Send'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
