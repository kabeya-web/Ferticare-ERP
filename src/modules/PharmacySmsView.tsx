import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileSpreadsheet,
  History,
  KeyRound,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';
import {
  calculateSmsParts,
  formatDateTime,
  formatMoney,
  normalizeTanzanianPhone,
} from '../lib/format';
import {
  createMessageTemplate,
  createSmsCampaignRecord,
  deleteMessageTemplate,
  logCommunication,
  updateMessageTemplate,
} from '../lib/firestoreService';
import {
  PHARMACY_DEFAULT_SMS_TEMPLATES,
  seedPharmacySmsTemplates,
} from '../lib/pharmacyService';
import type { PharmacyGranularPermissions } from '../lib/pharmacyPermissions';
import type {
  CommunicationLog,
  Customer,
  Debt,
  MessageTemplate,
  MessageTemplateCategory,
  PlatformSettings,
  Sale,
  SmsCampaign,
  SmsConfig,
  Tenant,
} from '../types/erp';

interface PharmacySmsViewProps {
  tenant: Tenant;
  smsConfig: SmsConfig | null;
  platformSettings: PlatformSettings;
  customers: Customer[];
  sales: Sale[];
  debts: Debt[];
  communications: CommunicationLog[];
  smsCampaigns: SmsCampaign[];
  templates: MessageTemplate[];
  isOwnerOrAdmin: boolean;
  permissions: PharmacyGranularPermissions;
  onRefresh: () => Promise<void>;
}

type SmsTab = 'compose' | 'templates' | 'history' | 'settings';
type RecipientMode =
  | 'individual'
  | 'multi_select'
  | 'all_customers'
  | 'debt_customers'
  | 'inactive_30d'
  | 'inactive_60d'
  | 'inactive_90d'
  | 'csv_upload';

interface ResolvedRecipient {
  id: string;
  name: string;
  phone: string;
  balance: number;
  optedOut: boolean;
}

export const PharmacySmsView: React.FC<PharmacySmsViewProps> = ({
  tenant,
  smsConfig,
  platformSettings,
  customers,
  sales,
  debts,
  communications,
  smsCampaigns,
  templates,
  isOwnerOrAdmin,
  permissions,
  onRefresh,
}) => {
  const { pick } = useLanguage();
  const cur = tenant.currency || 'TZS';

  const canSendIndividual = Boolean(isOwnerOrAdmin || permissions.sendIndividualSms);
  const canSendBulk = Boolean(isOwnerOrAdmin || permissions.sendBulkSms);
  const canManageTemplates = Boolean(isOwnerOrAdmin || permissions.manageSmsTemplates);
  const canViewHistory = Boolean(
    isOwnerOrAdmin || permissions.viewSmsHistory || permissions.viewSmsReports
  );

  const [tab, setTab] = useState<SmsTab>('compose');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Compose State
  const [recipientMode, setRecipientMode] = useState<RecipientMode>('individual');
  const [singleCustomerId, setSingleCustomerId] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualName, setManualName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [uploadedRecipients, setUploadedRecipients] = useState<ResolvedRecipient[]>([]);
  const [campaignName, setCampaignName] = useState('');
  const [messageType, setMessageType] = useState<'transactional' | 'marketing'>('transactional');
  const [msgLang, setMsgLang] = useState<'en' | 'sw'>('en');
  const [messageBody, setMessageBody] = useState('');
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [sending, setSending] = useState(false);

  // Template Editor State
  const [seeding, setSeeding] = useState(false);
  const [editingTpl, setEditingTpl] = useState<MessageTemplate | null>(null);
  const [showTplModal, setShowTplModal] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<MessageTemplateCategory>('follow_up');
  const [tplBodyEn, setTplBodyEn] = useState('');
  const [tplBodySw, setTplBodySw] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // Settings State (Owner/Admin only)
  const [senderId, setSenderId] = useState(smsConfig?.senderId || '');
  const [apiToken, setApiToken] = useState('');
  const [costPerPart, setCostPerPart] = useState(String(smsConfig?.costPerPart ?? 25));
  const [sendingEnabled, setSendingEnabled] = useState(Boolean(smsConfig?.sendingEnabled));
  const [usePlatformService, setUsePlatformService] = useState(Boolean(smsConfig?.usePlatformService));
  const [testPhone, setTestPhone] = useState(tenant.phone || '');
  const [settingsBusy, setSettingsBusy] = useState(false);

  // Compute debt balance per customer
  const debtBalanceByCustomer = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of customers) {
      map.set(c.id, Math.max(0, Number(c.totalDebt) || 0));
    }
    for (const d of debts) {
      if (d.status !== 'settled' && d.customerId) {
        const curVal = map.get(d.customerId) || 0;
        map.set(d.customerId, Math.max(curVal, Number(d.balance) || 0));
      }
    }
    return map;
  }, [customers, debts]);

  // Last purchase date per customer (for inactive 30/60/90d filtering)
  const lastSaleDateByCustomer = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sales) {
      if (s.status === 'cancelled' || s.approvalStatus === 'rejected') continue;
      if (!s.customerId) continue;
      const d = (s.saleDate || '').slice(0, 10);
      const prev = map.get(s.customerId) || '';
      if (d > prev) map.set(s.customerId, d);
    }
    return map;
  }, [sales]);

  const toRecipient = (c: Customer): ResolvedRecipient => ({
    id: c.id,
    name: c.fullName,
    phone: normalizeTanzanianPhone(c.phone || ''),
    balance: debtBalanceByCustomer.get(c.id) || 0,
    optedOut: Boolean(c.optOutMarketing),
  });

  // Resolve target recipients cleanly
  const resolvedRecipients = useMemo(() => {
    let raw: ResolvedRecipient[] = [];

    if (recipientMode === 'individual') {
      if (singleCustomerId) {
        const c = customers.find((x) => x.id === singleCustomerId);
        if (c) raw = [toRecipient(c)];
      } else if (manualPhone.trim()) {
        raw = [
          {
            id: 'manual',
            name: manualName.trim() || 'Customer',
            phone: normalizeTanzanianPhone(manualPhone.trim()),
            balance: 0,
            optedOut: false,
          },
        ];
      }
    } else if (recipientMode === 'multi_select') {
      raw = customers.filter((c) => selectedIds.includes(c.id)).map(toRecipient);
    } else if (recipientMode === 'all_customers') {
      raw = customers.filter((c) => !c.archived).map(toRecipient);
    } else if (recipientMode === 'debt_customers') {
      raw = customers
        .filter((c) => !c.archived && (debtBalanceByCustomer.get(c.id) || 0) > 0)
        .map(toRecipient);
    } else if (
      recipientMode === 'inactive_30d' ||
      recipientMode === 'inactive_60d' ||
      recipientMode === 'inactive_90d'
    ) {
      const days = recipientMode === 'inactive_30d' ? 30 : recipientMode === 'inactive_60d' ? 60 : 90;
      const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
      raw = customers
        .filter((c) => {
          if (c.archived) return false;
          const last = lastSaleDateByCustomer.get(c.id) || '';
          return !last || last < cutoff;
        })
        .map(toRecipient);
    } else if (recipientMode === 'csv_upload') {
      raw = uploadedRecipients;
    }

    const seenPhones = new Set<string>();
    const valid: ResolvedRecipient[] = [];
    let skippedOptOut = 0;
    let skippedInvalid = 0;

    for (const r of raw) {
      if (!r.phone || r.phone.length < 9) {
        skippedInvalid++;
        continue;
      }
      if (messageType === 'marketing' && r.optedOut) {
        skippedOptOut++;
        continue;
      }
      if (seenPhones.has(r.phone)) continue;
      seenPhones.add(r.phone);
      valid.push(r);
    }

    return { valid, skippedOptOut, skippedInvalid, totalMatched: raw.length };
  }, [
    recipientMode,
    singleCustomerId,
    manualPhone,
    manualName,
    selectedIds,
    customers,
    uploadedRecipients,
    debtBalanceByCustomer,
    lastSaleDateByCustomer,
    messageType,
  ]);

  const personalize = (body: string, r: ResolvedRecipient) =>
    body
      .replace(/\{\{\s*name\s*\}\}/gi, r.name || 'Customer')
      .replace(/\{\{\s*customer_name\s*\}\}/gi, r.name || 'Customer')
      .replace(/\{\{\s*pharmacy\s*\}\}/gi, tenant.name)
      .replace(/\{\{\s*shop_name\s*\}\}/gi, tenant.name)
      .replace(/\{\{\s*balance\s*\}\}/gi, formatMoney(r.balance, cur));

  const previewText = useMemo(() => {
    const sample = resolvedRecipients.valid[0] || {
      id: 'sample',
      name: 'Amina Hassan',
      phone: '255712345678',
      balance: 25000,
      optedOut: false,
    };
    return personalize(messageBody || '', sample);
  }, [messageBody, resolvedRecipients.valid, tenant.name, cur]);

  const smsMetrics = useMemo(() => calculateSmsParts(previewText), [previewText]);
  const unitCost = Number(smsConfig?.costPerPart ?? 25);
  const totalPartsEst = resolvedRecipients.valid.length * smsMetrics.parts;
  const totalCostEst = totalPartsEst * unitCost;
  const isBulkDispatch = resolvedRecipients.valid.length > 1 || recipientMode !== 'individual';

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const parsed: ResolvedRecipient[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const phoneKey = Object.keys(row).find((k) => /phone|mobile|tel|simu|number/i.test(k));
        const nameKey = Object.keys(row).find((k) => /name|customer|jina/i.test(k));
        const rawPhone = String(phoneKey ? row[phoneKey] : Object.values(row)[0] || '').trim();
        const rawName = String(nameKey ? row[nameKey] : 'Customer').trim();
        const norm = normalizeTanzanianPhone(rawPhone);
        if (norm.length >= 9) {
          parsed.push({ id: `csv_${i}`, name: rawName || 'Customer', phone: norm, balance: 0, optedOut: false });
        }
      }
      setUploadedRecipients(parsed);
      setRecipientMode('csv_upload');
      setFeedback({
        type: 'ok',
        text: `Imported ${parsed.length} valid phone number(s) from ${file.name}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to read CSV/Excel file.',
      });
    }
    e.target.value = '';
  };

  const executeDispatch = async () => {
    const user = auth.currentUser;
    if (!user) return;
    if (!messageBody.trim()) {
      setFeedback({ type: 'err', text: 'Enter a message before sending.' });
      return;
    }
    if (resolvedRecipients.valid.length === 0) {
      setFeedback({ type: 'err', text: 'No valid recipients selected.' });
      return;
    }
    if (isBulkDispatch && !canSendBulk) {
      setFeedback({ type: 'err', text: 'You do not have permission to send Bulk SMS.' });
      return;
    }
    if (!isBulkDispatch && !canSendIndividual) {
      setFeedback({ type: 'err', text: 'You do not have permission to send Individual SMS.' });
      return;
    }

    setSending(true);
    setFeedback(null);
    try {
      const idToken = await user.getIdToken();

      if (!isBulkDispatch) {
        const target = resolvedRecipients.valid[0];
        const finalMsg = personalize(messageBody.trim(), target);
        const res = await safeFetchJson<{
          sent?: boolean;
          status?: string;
          messageId?: string;
          error?: string;
        }>('/api/sms/send-single', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            phone: target.phone,
            message: finalMsg,
            customerId: target.id !== 'manual' ? target.id : undefined,
            customerName: target.name,
            requestId: generateRequestId('ph_sms'),
          }),
        });

        await logCommunication(tenant.id, {
          customerId: target.id !== 'manual' ? target.id : '',
          customerName: target.name,
          customerPhone: target.phone,
          channel: 'sms',
          category: messageType === 'marketing' ? 'broadcast' : 'follow_up',
          message: finalMsg,
          status: res.ok && res.data?.sent ? 'sent' : 'failed',
          deliveryError: res.ok && res.data?.sent ? undefined : res.error || res.data?.error || 'Dispatch failed',
        }).catch(() => {});

        if (!res.ok || !res.data?.sent) {
          setFeedback({
            type: 'err',
            text: res.error || res.data?.error || 'NextSMS failed to send individual SMS.',
          });
        } else {
          setFeedback({
            type: 'ok',
            text: `SMS submitted to ${target.name} (${target.phone}) via NextSMS.`,
          });
          setMessageBody('');
        }
        await onRefresh();
      } else {
        const payload = resolvedRecipients.valid.slice(0, 100).map((r) => ({
          phone: r.phone,
          text: personalize(messageBody.trim(), r),
        }));
        const res = await safeFetchJson<{
          status?: 'sent' | 'submitted' | 'partial' | 'failed';
          deliveredCount?: number;
          submittedCount?: number;
          failedCount?: number;
          errorSummary?: string;
          error?: string;
        }>('/api/sms/send-campaign', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            recipients: payload,
            requestId: generateRequestId('ph_camp'),
          }),
        });

        const accepted = res.data?.deliveredCount ?? res.data?.submittedCount ?? 0;
        const failed = res.ok ? (res.data?.failedCount || 0) : payload.length;
        const campStatus: SmsCampaign['status'] = !res.ok
          ? 'failed'
          : failed === 0
            ? 'sent'
            : accepted > 0
              ? 'partial'
              : 'failed';

        await createSmsCampaignRecord(tenant.id, {
          name: campaignName.trim() || `Pharmacy SMS (${recipientMode})`,
          internalLabel: 'pharmacy_sms',
          messageType,
          messageBody: messageBody.trim(),
          recipientFilter: recipientMode,
          recipientCount: resolvedRecipients.totalMatched,
          validRecipientCount: payload.length,
          smsPartsPerMsg: smsMetrics.parts,
          totalSmsParts: payload.length * smsMetrics.parts,
          estimatedCost: accepted * smsMetrics.parts * unitCost,
          deliveredCount: accepted,
          failedCount: failed,
          status: campStatus,
          scheduledFor: '',
          errorSummary: res.error || res.data?.errorSummary || res.data?.error || '',
        }).catch(() => {});

        setShowBulkConfirm(false);
        if (!res.ok) {
          setFeedback({
            type: 'err',
            text: res.error || res.data?.error || 'Bulk SMS campaign failed.',
          });
        } else {
          setFeedback({
            type: 'ok',
            text: `Bulk SMS processed: ${accepted} submitted, ${failed} failed.`,
          });
          setMessageBody('');
          setCampaignName('');
        }
        await onRefresh();
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'SMS send error.' });
    } finally {
      setSending(false);
    }
  };

  const handleSeed7Templates = async () => {
    setSeeding(true);
    setFeedback(null);
    try {
      const count = await seedPharmacySmsTemplates(tenant.id);
      setFeedback({
        type: 'ok',
        text:
          count > 0
            ? `Loaded ${count} dedicated Pharmacy SMS templates (English & Kiswahili).`
            : 'All 7 default Pharmacy SMS templates are already installed.',
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load templates.' });
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!tplName.trim() || (!tplBodyEn.trim() && !tplBodySw.trim())) return;
    setSavingTpl(true);
    setFeedback(null);
    try {
      const body = tplBodyEn.trim() || tplBodySw.trim();
      if (editingTpl) {
        await updateMessageTemplate(tenant.id, editingTpl.id, {
          name: tplName.trim(),
          category: tplCategory,
          body,
          bodyEn: tplBodyEn.trim(),
          bodySw: tplBodySw.trim(),
          isActive: true,
        });
      } else {
        await createMessageTemplate(tenant.id, {
          name: tplName.trim(),
          category: tplCategory,
          body,
          bodyEn: tplBodyEn.trim(),
          bodySw: tplBodySw.trim(),
          isActive: true,
        });
      }
      setShowTplModal(false);
      setFeedback({ type: 'ok', text: 'Pharmacy SMS template saved.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save template.' });
    } finally {
      setSavingTpl(false);
    }
  };

  // NextSMS Settings Handlers (Owner/Admin only)
  const handleSaveSmsSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user || !isOwnerOrAdmin) return;
    setSettingsBusy(true);
    setFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ saved?: boolean; error?: string }>('/api/sms/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          senderId: senderId.trim(),
          apiToken: apiToken.trim(),
          costPerPart: Number(costPerPart) || 25,
          sendingEnabled,
          usePlatformService: platformSettings.platformSmsEnabled ? usePlatformService : false,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || res.data?.error || 'Failed to save NextSMS config.' });
      } else {
        setApiToken('');
        setFeedback({ type: 'ok', text: 'NextSMS configuration saved & token encrypted server-side.' });
        await onRefresh();
      }
    } finally {
      setSettingsBusy(false);
    }
  };

  const handleCheckBalance = async () => {
    const user = auth.currentUser;
    if (!user || !isOwnerOrAdmin) return;
    setSettingsBusy(true);
    setFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ connected?: boolean; balance?: string; error?: string }>('/api/sms/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ tenantId: tenant.id }),
      });
      if (!res.ok || !res.data?.connected) {
        setFeedback({ type: 'err', text: res.error || res.data?.error || 'NextSMS balance check failed.' });
      } else {
        setFeedback({ type: 'ok', text: `NextSMS Connected! Balance: ${res.data.balance || 'Verified'}` });
        await onRefresh();
      }
    } finally {
      setSettingsBusy(false);
    }
  };

  const handleSendTest = async () => {
    const user = auth.currentUser;
    if (!user || !isOwnerOrAdmin || !testPhone.trim()) return;
    setSettingsBusy(true);
    setFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ sent?: boolean; error?: string }>('/api/sms/send-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          tenantId: tenant.id,
          phone: testPhone.trim(),
          message: `Test SMS from ${tenant.name} Pharmacy via NextSMS.`,
          requestId: generateRequestId('ph_test'),
        }),
      });
      if (!res.ok || !res.data?.sent) {
        setFeedback({ type: 'err', text: res.error || res.data?.error || 'Test SMS failed.' });
      } else {
        setFeedback({ type: 'ok', text: `Test SMS sent to ${testPhone.trim()}.` });
      }
    } finally {
      setSettingsBusy(false);
    }
  };

  // SMS Reports summary
  const smsLogs = useMemo(() => communications.filter((c) => c.channel === 'sms'), [communications]);
  const smsReport = useMemo(() => {
    const singleSent = smsLogs.filter((c) => c.status === 'sent').length;
    const singleFailed = smsLogs.filter((c) => c.status === 'failed').length;
    const campSent = smsCampaigns.reduce((s, c) => s + (Number(c.deliveredCount) || 0), 0);
    const campFailed = smsCampaigns.reduce((s, c) => s + (Number(c.failedCount) || 0), 0);
    const totalSent = singleSent + campSent;
    const totalFailed = singleFailed + campFailed;
    const totalAttempts = totalSent + totalFailed;
    const deliveryRate = totalAttempts > 0 ? (totalSent / totalAttempts) * 100 : 100;
    const totalCost = smsCampaigns.reduce((s, c) => s + (Number(c.estimatedCost) || 0), 0);
    return { totalSent, totalFailed, deliveryRate, totalCost };
  }, [smsLogs, smsCampaigns]);

  const filteredCustomerList = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customers.filter(
      (c) =>
        !c.archived &&
        (!q || c.fullName.toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q))
    );
  }, [customers, customerSearch]);

  return (
    <div className="space-y-5 animate-erp-in">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
            <MessageSquare className="w-3.5 h-3.5" />
            {pick('NextSMS ya Famasi', 'Pharmacy Customer Messaging (NextSMS)')}
          </div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white mt-0.5">
            {pick('Kituo cha SMS za Wateja wa Famasi', 'Pharmacy SMS Center — Individual & Bulk Messaging')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Sender ID: <strong>{smsConfig?.senderId || 'Not configured'}</strong> · Balance:{' '}
            <strong>{smsConfig?.lastBalance || 'Check balance'}</strong> · Status:{' '}
            <span className={smsConfig?.sendingEnabled ? 'text-emerald-600 font-bold' : 'text-amber-600 font-bold'}>
              {smsConfig?.sendingEnabled ? 'Active' : 'Disabled'}
            </span>
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1">
          <button
            type="button"
            onClick={() => setTab('compose')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
              tab === 'compose' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            Send SMS
          </button>
          <button
            type="button"
            onClick={() => setTab('templates')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
              tab === 'templates' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Templates ({templates.length})
          </button>
          {canViewHistory && (
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
                tab === 'history' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              History & Reports
            </button>
          )}
          {isOwnerOrAdmin && (
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
                tab === 'settings' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              NextSMS Settings
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: COMPOSE INDIVIDUAL & BULK SMS */}
      {tab === 'compose' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            {!canSendIndividual && !canSendBulk ? (
              <div className="p-6 text-center text-xs text-rose-700 bg-rose-50 rounded-xl border border-rose-200">
                <ShieldAlert className="w-6 h-6 mx-auto mb-2" />
                Your role does not have permission to send Pharmacy SMS messages. Contact your Pharmacy Owner.
              </div>
            ) : (
              <>
                {/* Recipient Audience Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                    1. Select Recipients
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {(
                      [
                        ['individual', 'Individual', canSendIndividual],
                        ['multi_select', 'Multi-Select', canSendBulk],
                        ['all_customers', 'All Customers', canSendBulk],
                        ['debt_customers', 'Debt Balances', canSendBulk],
                        ['inactive_30d', 'Inactive 30d', canSendBulk],
                        ['inactive_60d', 'Inactive 60d', canSendBulk],
                        ['inactive_90d', 'Inactive 90d', canSendBulk],
                        ['csv_upload', 'CSV / Excel', canSendBulk],
                      ] as Array<[RecipientMode, string, boolean]>
                    ).map(([id, label, allowed]) => (
                      <button
                        key={id}
                        type="button"
                        disabled={!allowed}
                        onClick={() => setRecipientMode(id)}
                        className={`px-2.5 py-2 rounded-xl border font-semibold transition-all disabled:opacity-40 ${
                          recipientMode === id
                            ? 'bg-[#0F265C] text-white border-[#0F265C]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-sky-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Mode-specific controls */}
                {recipientMode === 'individual' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold mb-1">Choose Existing Pharmacy Customer</label>
                      <select
                        value={singleCustomerId}
                        onChange={(e) => setSingleCustomerId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="">-- Or enter phone number manually below --</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.fullName} ({c.phone || 'no phone'})
                            {(debtBalanceByCustomer.get(c.id) || 0) > 0
                              ? ` — Debt: ${formatMoney(debtBalanceByCustomer.get(c.id) || 0, cur)}`
                              : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    {!singleCustomerId && (
                      <>
                        <div>
                          <label className="block font-semibold mb-1">Customer Name</label>
                          <input
                            value={manualName}
                            onChange={(e) => setManualName(e.target.value)}
                            placeholder="e.g. Juma Bakari"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold mb-1">Phone Number *</label>
                          <input
                            value={manualPhone}
                            onChange={(e) => setManualPhone(e.target.value)}
                            placeholder="07XXXXXXXX / 2557XXXXXXXX"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                {recipientMode === 'multi_select' && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                    <input
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Filter customers by name or phone..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {filteredCustomerList.map((c) => {
                        const checked = selectedIds.includes(c.id);
                        return (
                          <label key={c.id} className="flex items-center justify-between p-1.5 rounded hover:bg-white dark:hover:bg-slate-800 cursor-pointer">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedIds((prev) =>
                                    e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                                  )
                                }
                              />
                              <span className="font-medium">{c.fullName}</span>
                              <span className="text-slate-400">{c.phone}</span>
                            </span>
                            {c.optOutMarketing && (
                              <span className="text-[10px] text-rose-600 font-semibold">Opted-out</span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {recipientMode === 'csv_upload' && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="w-5 h-5 text-emerald-600 shrink-0" />
                      <div>
                        <div className="font-bold">Upload CSV / Excel Customer Phone List</div>
                        <div className="text-slate-500">
                          Columns: Name, Phone ({uploadedRecipients.length} loaded)
                        </div>
                      </div>
                    </div>
                    <label className="px-3 py-1.5 rounded-lg bg-[#0F265C] text-white font-semibold cursor-pointer">
                      Choose File
                      <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFileImport} className="hidden" />
                    </label>
                  </div>
                )}

                {/* Campaign Name & Message Type */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  {isBulkDispatch && (
                    <div>
                      <label className="block font-semibold mb-1">Campaign Name</label>
                      <input
                        value={campaignName}
                        onChange={(e) => setCampaignName(e.target.value)}
                        placeholder="e.g. Monthly Refill Reminder"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-semibold mb-1">Message Classification</label>
                    <select
                      value={messageType}
                      onChange={(e) => setMessageType(e.target.value as 'transactional' | 'marketing')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="transactional">Transactional / Care Reminder</option>
                      <option value="marketing">Promotional (Respects Opt-Outs)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Template Language</label>
                    <div className="inline-flex w-full rounded-xl border border-slate-300 dark:border-slate-700 p-0.5">
                      <button
                        type="button"
                        onClick={() => setMsgLang('en')}
                        className={`flex-1 py-1.5 rounded-lg font-semibold ${
                          msgLang === 'en' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        English
                      </button>
                      <button
                        type="button"
                        onClick={() => setMsgLang('sw')}
                        className={`flex-1 py-1.5 rounded-lg font-semibold ${
                          msgLang === 'sw' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Kiswahili
                      </button>
                    </div>
                  </div>
                </div>

                {/* Quick Pharmacy Template Picker */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 text-xs">
                    <span className="font-bold text-slate-700 dark:text-slate-300">2. Pick Template or Write Message</span>
                    <span className="text-[11px] text-slate-400">
                      Tokens: {'{{name}}'}, {'{{pharmacy}}'}, {'{{balance}}'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {(templates.length > 0 ? templates : PHARMACY_DEFAULT_SMS_TEMPLATES).slice(0, 7).map((tpl, idx) => {
                      const label = tpl.name;
                      const body =
                        msgLang === 'sw'
                          ? (tpl as MessageTemplate).bodySw || (tpl as typeof PHARMACY_DEFAULT_SMS_TEMPLATES[0]).bodySw || (tpl as MessageTemplate).body
                          : (tpl as MessageTemplate).bodyEn || (tpl as typeof PHARMACY_DEFAULT_SMS_TEMPLATES[0]).bodyEn || (tpl as MessageTemplate).body;
                      return (
                        <button
                          key={label + idx}
                          type="button"
                          onClick={() => setMessageBody(body)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <textarea
                    rows={4}
                    value={messageBody}
                    onChange={(e) => setMessageBody(e.target.value)}
                    placeholder="Write your pharmacy message here..."
                    className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    <strong>{resolvedRecipients.valid.length}</strong> valid recipient(s) ·{' '}
                    <strong>{smsMetrics.parts}</strong> SMS part(s) · Est:{' '}
                    <strong>{formatMoney(totalCostEst, cur)}</strong>
                    {resolvedRecipients.skippedOptOut > 0 && (
                      <span className="ml-2 text-amber-600">({resolvedRecipients.skippedOptOut} opted-out skipped)</span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={sending || resolvedRecipients.valid.length === 0 || !messageBody.trim()}
                    onClick={() => {
                      if (isBulkDispatch) setShowBulkConfirm(true);
                      else executeDispatch();
                    }}
                    className="px-5 py-2.5 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sending
                      ? 'Sending...'
                      : isBulkDispatch
                        ? `Review & Send Bulk SMS (${resolvedRecipients.valid.length})`
                        : 'Send Individual SMS'}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Live Preview & Safeguards Panel */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Live Personalized SMS Preview</h3>
              <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs whitespace-pre-wrap text-slate-800 dark:text-slate-200 min-h-[110px]">
                {previewText || 'Select a template or type your message to preview how customers will receive it...'}
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                  <div className="text-slate-500 text-[10px]">Characters</div>
                  <div className="font-mono font-bold">{smsMetrics.chars}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                  <div className="text-slate-500 text-[10px]">SMS Parts</div>
                  <div className="font-mono font-bold">{smsMetrics.parts}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                  <div className="text-slate-500 text-[10px]">Encoding</div>
                  <div className="font-mono font-bold uppercase">{smsMetrics.isUnicode ? 'UCS-2' : 'GSM-7'}</div>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2 text-xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Permission & Safety Safeguards</h3>
              <ul className="space-y-1.5 text-slate-600 dark:text-slate-400 list-disc pl-4">
                <li>
                  Individual SMS permission: <strong className={canSendIndividual ? 'text-emerald-600' : 'text-rose-600'}>{canSendIndividual ? 'Granted' : 'Restricted'}</strong>
                </li>
                <li>
                  Bulk SMS permission: <strong className={canSendBulk ? 'text-emerald-600' : 'text-rose-600'}>{canSendBulk ? 'Granted' : 'Restricted'}</strong>
                </li>
                <li>Marketing opt-out customers are automatically skipped for promotional messages.</li>
                <li>Bulk sends require explicit confirmation showing recipient count & estimated cost.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 7 PHARMACY TEMPLATES */}
      {tab === 'templates' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Editable Pharmacy SMS Templates (English & Kiswahili)
              </h2>
              <p className="text-xs text-slate-500">
                Follow-Up, Debt Reminder, Order Confirmation, Product Availability, Promotional, Appreciation & General Announcements.
              </p>
            </div>
            {canManageTemplates && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleSeed7Templates}
                  className="px-3 py-2 rounded-xl border border-sky-300 text-sky-800 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/30 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {seeding ? 'Loading...' : 'Load 7 Default Templates'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTpl(null);
                    setTplName('');
                    setTplCategory('follow_up');
                    setTplBodyEn('');
                    setTplBodySw('');
                    setShowTplModal(true);
                  }}
                  className="px-3 py-2 rounded-xl bg-[#0F265C] text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Template
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {templates.map((tpl) => (
              <div key={tpl.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">{tpl.name}</span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] uppercase">
                    {tpl.category.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 line-clamp-2">{tpl.bodyEn || tpl.body}</p>
                {tpl.bodySw && <p className="text-slate-500 italic line-clamp-2">SW: {tpl.bodySw}</p>}
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setMessageBody(msgLang === 'sw' ? tpl.bodySw || tpl.body : tpl.bodyEn || tpl.body);
                      setTab('compose');
                    }}
                    className="font-semibold text-[#0F265C] dark:text-sky-400 hover:underline"
                  >
                    Use in Composer
                  </button>
                  {canManageTemplates && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTpl(tpl);
                          setTplName(tpl.name);
                          setTplCategory(tpl.category);
                          setTplBodyEn(tpl.bodyEn || tpl.body);
                          setTplBodySw(tpl.bodySw || '');
                          setShowTplModal(true);
                        }}
                        className="text-slate-600 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteMessageTemplate(tenant.id, tpl.id);
                          await onRefresh();
                        }}
                        className="text-rose-600 hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {templates.length === 0 && (
              <div className="md:col-span-2 py-8 text-center text-xs text-slate-500">
                No templates saved yet. Click "Load 7 Default Templates" to install all 7 bilingual Pharmacy SMS templates instantly.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: HISTORY, DELIVERY & FAILED SMS REPORTS */}
      {tab === 'history' && canViewHistory && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] text-slate-500 font-semibold uppercase">Submitted / Delivered</div>
              <div className="mt-1 text-xl font-kpi-num font-bold text-emerald-700 dark:text-emerald-400">
                {smsReport.totalSent}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] text-slate-500 font-semibold uppercase">Failed SMS</div>
              <div className="mt-1 text-xl font-kpi-num font-bold text-rose-600">{smsReport.totalFailed}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] text-slate-500 font-semibold uppercase">Success Rate</div>
              <div className="mt-1 text-xl font-kpi-num font-bold text-sky-700 dark:text-sky-400">
                {smsReport.deliveryRate.toFixed(1)}%
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] text-slate-500 font-semibold uppercase">Est. Campaign Spend</div>
              <div className="mt-1 text-xl font-kpi-num font-bold text-slate-900 dark:text-white">
                {formatMoney(smsReport.totalCost, cur)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Bulk SMS Campaigns ({smsCampaigns.length})</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                    <th className="py-2 pr-3">Campaign</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3 text-right">Submitted</th>
                    <th className="py-2 px-3 text-right">Failed</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 pl-3">Error Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {smsCampaigns.slice(0, 40).map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{c.name}</td>
                      <td className="py-2 px-3 text-slate-500">{formatDateTime(c.createdAt)}</td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700">{c.deliveredCount}</td>
                      <td className="py-2 px-3 text-right font-mono text-rose-600">{c.failedCount}</td>
                      <td className="py-2 px-3 uppercase font-bold text-[10px]">{c.status}</td>
                      <td className="py-2 pl-3 text-rose-600 max-w-[200px] truncate">{c.errorSummary || '—'}</td>
                    </tr>
                  ))}
                  {smsCampaigns.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-400">
                        No bulk SMS campaigns sent yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Individual SMS Log ({smsLogs.length})</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Message</th>
                    <th className="py-2 pl-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {smsLogs.slice(0, 60).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{log.customerName}</div>
                        <div className="text-[10px] text-slate-500">{log.customerPhone}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                      <td className="py-2 px-3 max-w-md truncate">{log.message}</td>
                      <td className="py-2 pl-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            log.status === 'sent'
                              ? 'bg-emerald-100 text-emerald-800'
                              : log.status === 'failed'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {log.status}
                        </span>
                        {log.deliveryError && (
                          <div className="text-[10px] text-rose-600 mt-0.5">{log.deliveryError}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: NEXTSMS SETTINGS & BALANCE (OWNER ONLY) */}
      {tab === 'settings' && isOwnerOrAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form
            onSubmit={handleSaveSmsSettings}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-[#0F265C] dark:text-sky-400" />
              NextSMS v2 Shop Configuration
            </h3>
            <div>
              <label className="block font-semibold mb-1">Approved NextSMS Sender ID</label>
              <input
                value={senderId}
                onChange={(e) => setSenderId(e.target.value)}
                placeholder="e.g. AFYAPHARM"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">
                NextSMS API Key / Basic Token {smsConfig?.hasToken ? '(Saved — leave blank to keep existing)' : ''}
              </label>
              <input
                type="password"
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder="Encrypted server-side with AES-256-GCM"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Estimated Cost Per SMS Part ({cur})</label>
              <input
                type="number"
                value={costPerPart}
                onChange={(e) => setCostPerPart(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={sendingEnabled}
                onChange={(e) => setSendingEnabled(e.target.checked)}
              />
              <span className="font-semibold">Enable Live NextSMS Sending for this Pharmacy</span>
            </label>
            {platformSettings.platformSmsEnabled && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={usePlatformService}
                  onChange={(e) => setUsePlatformService(e.target.checked)}
                />
                <span>Use Platform Shared NextSMS Gateway</span>
              </label>
            )}
            <button
              type="submit"
              disabled={settingsBusy}
              className="px-4 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] text-white font-bold"
            >
              {settingsBusy ? 'Saving...' : 'Save NextSMS Configuration'}
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Connection, Balance & Test SMS</h3>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
              <div>
                <div className="text-slate-500">Last Known Balance</div>
                <div className="text-base font-bold text-slate-900 dark:text-white">
                  {smsConfig?.lastBalance || 'Not checked yet'}
                </div>
              </div>
              <button
                type="button"
                disabled={settingsBusy}
                onClick={handleCheckBalance}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Check Balance
              </button>
            </div>
            <div className="space-y-2">
              <label className="block font-semibold">Send Verification Test SMS</label>
              <div className="flex gap-2">
                <input
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="07XXXXXXXX"
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={settingsBusy || !testPhone.trim()}
                  onClick={handleSendTest}
                  className="px-4 py-2 rounded-xl bg-[#0F265C] text-white font-bold"
                >
                  Send Test
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK SMS CONFIRMATION MODAL (Prevents accidental mass sends) */}
      {showBulkConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-bold">
              <AlertTriangle className="w-5 h-5" />
              Confirm Bulk SMS Dispatch
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
              <p>
                Recipients: <strong>{resolvedRecipients.valid.length}</strong> unique phone number(s)
              </p>
              <p>
                Total SMS Parts: <strong>{totalPartsEst}</strong> ({smsMetrics.parts} part(s) each)
              </p>
              <p>
                Estimated Cost: <strong>{formatMoney(totalCostEst, cur)}</strong>
              </p>
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] mt-2">
                {previewText}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBulkConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={executeDispatch}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {sending ? 'Dispatching...' : 'Confirm & Send Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT TEMPLATE MODAL */}
      {showTplModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingTpl ? 'Edit Pharmacy SMS Template' : 'New Pharmacy SMS Template'}
              </h3>
              <button type="button" onClick={() => setShowTplModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Template Name *</label>
              <input
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Category</label>
              <select
                value={tplCategory}
                onChange={(e) => setTplCategory(e.target.value as MessageTemplateCategory)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="follow_up">Customer Follow-Up</option>
                <option value="debt_reminder">Outstanding Debt Reminder</option>
                <option value="order_confirmation">Order Confirmation</option>
                <option value="general">Product Availability</option>
                <option value="promotional">Promotional Message</option>
                <option value="thank_you">Customer Appreciation</option>
                <option value="broadcast">General Announcement</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">English Message Body</label>
              <textarea
                rows={3}
                value={tplBodyEn}
                onChange={(e) => setTplBodyEn(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Kiswahili Message Body</label>
              <textarea
                rows={3}
                value={tplBodySw}
                onChange={(e) => setTplBodySw(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTplModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingTpl}
                onClick={handleSaveTemplate}
                className="px-4 py-2 rounded-xl bg-[#0F265C] text-white font-bold"
              >
                {savingTpl ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
