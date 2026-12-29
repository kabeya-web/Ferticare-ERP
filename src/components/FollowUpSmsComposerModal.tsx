import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  MessageSquare,
  Phone,
  Send,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import { logCommunication, logFollowUpContact } from '../lib/firestoreService';
import { normalizeTanzanianPhone } from '../lib/format';
import type { FollowUpItem, SiteLanguage, SmsConfig, Tenant } from '../types/erp';

export interface QuickSmsContact {
  name: string;
  phone: string;
  customerId?: string;
  reason?: string;
  productName?: string;
  preferredChannel?: 'sms' | 'whatsapp';
  followUpItem?: FollowUpItem | null;
}

interface FollowUpSmsComposerModalProps {
  tenant: Tenant;
  smsConfig: SmsConfig | null;
  contact: QuickSmsContact;
  initialLanguage?: SiteLanguage;
  onClose: () => void;
  onSent: (feedbackText: string) => Promise<void> | void;
}

type TemplateKey = 'check_in' | 'dosage_refill' | 'shop_visit' | 'thank_you';

function buildFollowUpMessage(
  template: TemplateKey,
  lang: SiteLanguage,
  contact: QuickSmsContact,
  tenant: Tenant
): string {
  const name = contact.name.trim() || (lang === 'sw' ? 'Mteja' : 'Customer');
  const shop = tenant.name.trim() || 'FertiCare';
  const phoneNote = tenant.phone ? tenant.phone : lang === 'sw' ? 'namba yetu ya duka' : 'our shop line';
  const contextPart = contact.productName
    ? contact.productName
    : contact.reason
      ? contact.reason
      : lang === 'sw'
        ? 'huduma yako ya afya'
        : 'your care plan';

  if (lang === 'sw') {
    switch (template) {
      case 'check_in':
        return `Habari ${name}, tunakusalimia kutoka ${shop}. Tunakufuatilia kuhusu ${contextPart}. Unaendeleaje na je, kuna msaada wowote tunaoweza kukupatia leo? Piga au tuma ujumbe kupitia ${phoneNote}.`;
      case 'dosage_refill':
        return `Habari ${name}, kutoka ${shop}. Tunakukumbusha kufuatilia maendeleo yako ya ${contextPart}. Kama unahitaji mwongozo au kukamilisha dozi inayofuata, wasiliana nasi kupitia ${phoneNote}.`;
      case 'shop_visit':
        return `Habari ${name}, tunakukaribisha kutembelea ${shop}${tenant.address ? ` (${tenant.address})` : ''} kwa huduma na ushauri zaidi kuhusu ${contextPart}. Wasiliana nasi kupitia ${phoneNote}.`;
      case 'thank_you':
        return `Habari ${name}, asante sana kwa kuendelea kutuamini ${shop}. Tunathamini afya yako na tuko tayari kukuhudumia wakati wowote kupitia ${phoneNote}.`;
    }
  }

  switch (template) {
    case 'check_in':
      return `Hello ${name}, warm greetings from ${shop}. We are following up regarding ${contextPart}. How are you doing, and is there any way we can assist you today? Call or reply via ${phoneNote}.`;
    case 'dosage_refill':
      return `Hello ${name}, checking in from ${shop} regarding your progress with ${contextPart}. Please reach out on ${phoneNote} if you need guidance or assistance with your next refill.`;
    case 'shop_visit':
      return `Hello ${name}, we warmly invite you to visit ${shop}${tenant.address ? ` at ${tenant.address}` : ''} for further assistance regarding ${contextPart}. Contact us on ${phoneNote}.`;
    case 'thank_you':
      return `Hello ${name}, thank you for trusting ${shop}. We value your health and are always ready to support you on ${phoneNote}.`;
  }
}

export const FollowUpSmsComposerModal: React.FC<FollowUpSmsComposerModalProps> = ({
  tenant,
  smsConfig,
  contact,
  initialLanguage = 'sw',
  onClose,
  onSent,
}) => {
  const [channel, setChannel] = useState<'sms' | 'whatsapp'>(
    contact.preferredChannel === 'whatsapp' ? 'whatsapp' : 'sms'
  );
  const [msgLang, setMsgLang] = useState<SiteLanguage>(initialLanguage);
  const [templateKey, setTemplateKey] = useState<TemplateKey>(
    contact.productName ? 'dosage_refill' : 'check_in'
  );
  const [recipientPhone, setRecipientPhone] = useState<string>(contact.phone || '');
  const [messageText, setMessageText] = useState<string>(() =>
    buildFollowUpMessage(
      contact.productName ? 'dosage_refill' : 'check_in',
      initialLanguage,
      contact,
      tenant
    )
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<string | null>(null);
  const [waDirectUrl, setWaDirectUrl] = useState<string | null>(null);

  const normalizedPhone = useMemo(
    () => normalizeTanzanianPhone(recipientPhone),
    [recipientPhone]
  );

  const smsReady = Boolean(
    smsConfig?.sendingEnabled && (smsConfig?.hasToken || smsConfig?.usePlatformService)
  );

  const smsParts = useMemo(() => {
    const len = messageText.length;
    if (len === 0) return 0;
    if (len <= 160) return 1;
    return Math.ceil(len / 153);
  }, [messageText]);

  const applyTemplate = (nextTemplate: TemplateKey, nextLang: SiteLanguage) => {
    setTemplateKey(nextTemplate);
    setMsgLang(nextLang);
    setMessageText(buildFollowUpMessage(nextTemplate, nextLang, contact, tenant));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setError('Please sign in again to send messages.');
      return;
    }
    const cleanPhone = recipientPhone.trim();
    const cleanBody = messageText.trim();
    if (!cleanPhone || cleanPhone.replace(/\D+/g, '').length < 9) {
      setError(
        msgLang === 'sw'
          ? 'Tafadhali weka namba sahihi ya simu ya mteja.'
          : 'Please enter a valid recipient phone number.'
      );
      return;
    }
    if (!cleanBody) {
      setError(
        msgLang === 'sw'
          ? 'Ujumbe hauwezi kuwa mtupu.'
          : 'Message text cannot be empty.'
      );
      return;
    }

    setSending(true);
    setError(null);
    setSuccessInfo(null);
    setWaDirectUrl(null);

    try {
      const idToken = await user.getIdToken();

      if (channel === 'sms') {
        const res = await safeFetchJson<{
          success?: boolean;
          sent?: boolean;
          status?: string;
          messageId?: string;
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
            recipientName: contact.name,
            customerId: contact.customerId || '',
            category: 'follow_up',
            requestId: generateRequestId('fup_quick_sms'),
          }),
        });

        const accepted = res.ok && Boolean(res.data?.success || res.data?.sent);
        if (!accepted) {
          setError(
            res.error ||
              res.data?.error ||
              'SMS was not sent. Check your NextSMS API settings and balance.'
          );
          return;
        }

        if (contact.followUpItem) {
          await logFollowUpContact(tenant.id, contact.followUpItem, {
            method: 'sms',
            notes: `[Quick SMS · ${msgLang.toUpperCase()}] ${cleanBody}`,
            outcome: `SMS ${res.data?.status || 'submitted'}${res.data?.messageId ? ` (Ref: ${res.data.messageId})` : ''}`,
            nextStatus:
              contact.followUpItem.status === 'moved_to_customers' ||
              contact.followUpItem.status === 'completed'
                ? contact.followUpItem.status
                : 'contacted',
            recommendedActionCode: 'send_sms',
          });
        }

        const refPart = res.data?.messageId ? ` (Ref: ${res.data.messageId})` : '';
        await onSent(
          `SMS sent to ${contact.name} (${res.data?.to || normalizedPhone || cleanPhone})${refPart}.`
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
        const targetDigits = normalizedPhone || cleanPhone.replace(/\D+/g, '');
        const directLink =
          res.data?.waDirectUrl ||
          (targetDigits ? `https://wa.me/${targetDigits}?text=${encodeURIComponent(cleanBody)}` : '');

        await logCommunication(tenant.id, {
          customerId: contact.customerId || '',
          customerName: contact.name,
          customerPhone: cleanPhone,
          channel: 'whatsapp',
          category: 'follow_up',
          message: cleanBody,
          status: apiSent ? 'sent' : 'logged',
        });

        if (contact.followUpItem) {
          await logFollowUpContact(tenant.id, contact.followUpItem, {
            method: 'whatsapp',
            notes: `[Quick WhatsApp · ${msgLang.toUpperCase()}] ${cleanBody}`,
            outcome: apiSent
              ? 'Delivered via WhatsApp Cloud API'
              : 'Logged & prepared for WhatsApp direct send',
            nextStatus:
              contact.followUpItem.status === 'moved_to_customers' ||
              contact.followUpItem.status === 'completed'
                ? contact.followUpItem.status
                : 'contacted',
            recommendedActionCode: 'send_whatsapp',
          });
        }

        if (apiSent) {
          await onSent(`WhatsApp message delivered to ${contact.name} (${cleanPhone}).`);
        } else if (directLink) {
          setWaDirectUrl(directLink);
          setSuccessInfo(
            msgLang === 'sw'
              ? 'Ujumbe umehifadhiwa kwenye historia. Bofya "Fungua WhatsApp" hapa chini kutuma ujumbe moja kwa moja.'
              : 'Message logged in follow-up history. Click "Open in WhatsApp" below to dispatch directly.'
          );
        } else {
          await onSent(`WhatsApp follow-up logged for ${contact.name}.`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-modal-in my-auto">
        {/* Header */}
        <div className="px-5 py-4 bg-[#0F2557] text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
              {msgLang === 'sw' ? 'Tuma Ujumbe wa Ufuatiliaji' : 'Follow-Up Quick Message'}
            </div>
            <h3 className="text-base font-extrabold truncate mt-0.5">{contact.name}</h3>
            {contact.reason && (
              <p className="text-[11px] text-sky-200/85 truncate mt-0.5">{contact.reason}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close message composer"
            className="p-1 text-white/75 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSend} className="p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successInfo && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 space-y-2.5">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{successInfo}</span>
              </div>
              {waDirectUrl && (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={waDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {msgLang === 'sw' ? 'Fungua WhatsApp' : 'Open in WhatsApp'}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void onSent(`WhatsApp follow-up prepared for ${contact.name}.`)}
                    className="px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 rounded-xl"
                  >
                    {msgLang === 'sw' ? 'Maliza' : 'Done'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Channel + Language Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                {msgLang === 'sw' ? 'Njia ya Kutuma' : 'Channel'}
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setChannel('sms')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-colors ${
                    channel === 'sms'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  SMS
                </button>
                <button
                  type="button"
                  onClick={() => setChannel('whatsapp')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-colors ${
                    channel === 'whatsapp'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  WhatsApp
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3 h-3" />
                  {msgLang === 'sw' ? 'Lugha ya Ujumbe' : 'Message Language'}
                </span>
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => applyTemplate(templateKey, 'sw')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-bold transition-colors ${
                    msgLang === 'sw'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Kiswahili
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate(templateKey, 'en')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-bold transition-colors ${
                    msgLang === 'en'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  English
                </button>
              </div>
            </div>
          </div>

          {channel === 'sms' && !smsReady && (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
              {msgLang === 'sw'
                ? 'Kumbuka: Huduma ya NextSMS haijawashwa kwenye Mipangilio ya SMS. Unaweza kuwasha NextSMS au kubadilisha njia kuwa WhatsApp.'
                : 'Note: Live NextSMS sending is not yet enabled in SMS API Settings. Enable NextSMS or switch channel to WhatsApp.'}
            </div>
          )}

          {/* Auto-populated Phone Number */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {msgLang === 'sw' ? 'Namba ya Simu ya Mteja *' : 'Customer Phone Number *'}
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="tel"
                required
                value={recipientPhone}
                onChange={(e) => setRecipientPhone(e.target.value)}
                placeholder="0712 345 678 or +255..."
                className="w-full pl-9 pr-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
              />
            </div>
            {normalizedPhone && (
              <div className="text-[11px] text-slate-500 mt-1 font-mono-num">
                {msgLang === 'sw' ? 'Muundo wa kutuma:' : 'Normalized format:'} +{normalizedPhone}
              </div>
            )}
          </div>

          {/* Quick Template Presets */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
              {msgLang === 'sw' ? 'Violezo vya Haraka' : 'Quick Message Templates'}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'check_in', sw: 'Ufuatiliaji', en: 'Check-In' },
                  { id: 'dosage_refill', sw: 'Dozi / Refill', en: 'Dosage / Refill' },
                  { id: 'shop_visit', sw: 'Mwaliko Dukani', en: 'Invite to Shop' },
                  { id: 'thank_you', sw: 'Shukrani', en: 'Thank You' },
                ] as const
              ).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl.id, msgLang)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors ${
                    templateKey === tpl.id
                      ? 'bg-[#132B67]/10 dark:bg-sky-900/40 text-[#132B67] dark:text-sky-300 border-[#132B67]/30 dark:border-sky-700'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {msgLang === 'sw' ? tpl.sw : tpl.en}
                </button>
              ))}
            </div>
          </div>

          {/* Message Body */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {msgLang === 'sw' ? 'Ujumbe *' : 'Message *'}
            </label>
            <textarea
              rows={4}
              required
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
              <span>
                {channel === 'sms'
                  ? msgLang === 'sw'
                    ? 'Inatumwa kupitia NextSMS API'
                    : 'Sent via existing NextSMS API'
                  : msgLang === 'sw'
                    ? 'Inatumwa kupitia WhatsApp'
                    : 'Sent via WhatsApp'}
              </span>
              <span className="font-mono-num">
                {messageText.length} chars{channel === 'sms' ? ` · ${smsParts} SMS` : ''}
              </span>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
            >
              {msgLang === 'sw' ? 'Ghairi' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={sending || !messageText.trim() || !recipientPhone.trim()}
              className={`inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white rounded-xl disabled:opacity-50 transition-colors ${
                channel === 'whatsapp'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-[#132B67] hover:bg-[#0F2557]'
              }`}
            >
              {channel === 'whatsapp' ? (
                <MessageSquare className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {sending
                ? msgLang === 'sw'
                  ? 'Inatuma...'
                  : 'Sending...'
                : channel === 'whatsapp'
                  ? msgLang === 'sw'
                    ? 'Tuma WhatsApp'
                    : 'Send WhatsApp'
                  : msgLang === 'sw'
                    ? 'Tuma SMS'
                    : 'Send SMS'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
