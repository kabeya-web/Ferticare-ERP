import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookTemplate,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { useLanguage } from '../contexts/LanguageContext';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import {
  createMessageTemplate,
  createSmsCampaignRecord,
  deleteMessageTemplate,
  logCommunication,
  seedDefault18Templates,
  updateMessageTemplate,
} from '../lib/firestoreService';
import {
  renderMessageTemplate,
  TEMPLATE_CATEGORY_LABELS,
  TEMPLATE_PLACEHOLDERS,
} from '../lib/messageTemplates';
import {
  calculateSmsParts,
  formatDateTime,
  formatMoney,
  normalizeTanzanianPhone,
} from '../lib/format';
import * as XLSX from 'xlsx';
import type {
  CommunicationLog,
  Customer,
  Debt,
  FollowUpItem,
  MessageTemplate,
  MessageTemplateCategory,
  Sale,
  SmsCampaign,
  SmsConfig,
  Tenant,
  TenantSettings,
} from '../types/erp';

interface CommunicationsViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  smsConfig: SmsConfig | null;
  customers: Customer[];
  sales: Sale[];
  debts: Debt[];
  followUps?: FollowUpItem[];
  communications: CommunicationLog[];
  smsCampaigns: SmsCampaign[];
  templates: MessageTemplate[];
  prefillRecipient?: {
    id: string;
    name: string;
    phone: string;
    category?: 'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast';
    message?: string;
  } | null;
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onOpenSmsSettings: () => void;
  onRefresh: () => Promise<void>;
}

type RecipientFilter =
  | 'all_active'
  | 'existing'
  | 'potential'
  | 'with_debt'
  | 'recent_buyers_30d'
  | 'due_followups'
  | 'customer_group'
  | 'manual_selection'
  | 'pasted_numbers';

interface CustomSmsGroup {
  id: string;
  name: string;
  customerIds: string[];
}

export function CommunicationsView({
  tenant,
  smsConfig,
  customers,
  sales,
  debts,
  followUps = [],
  communications,
  smsCampaigns,
  templates,
  prefillRecipient,
  canWrite,
  isOwner,
  readOnlyReason,
  onOpenSmsSettings,
  onRefresh,
}: CommunicationsViewProps) {
  const [channelTab, setChannelTab] = useState<'sms_campaigns' | 'whatsapp' | 'history'>('sms_campaigns');

  // SMS Campaign Builder State
  const [campaignName, setCampaignName] = useState('');
  const [internalLabel, setInternalLabel] = useState('');
  const [messageType, setMessageType] = useState<'transactional' | 'marketing'>('transactional');
  const [messageBody, setMessageBody] = useState('');
  const [recipientFilter, setRecipientFilter] = useState<RecipientFilter>('all_active');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
  const [pastedNumbers, setPastedNumbers] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // WhatsApp Direct / Cloud API State
  const [waCustomerId, setWaCustomerId] = useState('');
  const [waPhone, setWaPhone] = useState('');
  const [waName, setWaName] = useState('');
  const [waCategory, setWaCategory] = useState<'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast'>('follow_up');
  const [waMessage, setWaMessage] = useState('');
  const [waSending, setWaSending] = useState(false);
  const [waReadyLink, setWaReadyLink] = useState<string | null>(null);

  const { language, pick } = useLanguage();
  // Templates & Groups Modal
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [templatesModalTab, setTemplatesModalTab] = useState<'templates' | 'groups'>('templates');
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<MessageTemplateCategory>('patient_follow_up');
  const [tplBody, setTplBody] = useState('');
  const [tplActive, setTplActive] = useState(true);
  const [savingTpl, setSavingTpl] = useState(false);
  const [seeding18, setSeeding18] = useState(false);

  // Customer Groups (auto regional groups + custom tenant-scoped groups)
  const groupsStorageKey = `ferticare_sms_groups_${tenant.id}`;
  const [customGroups, setCustomGroups] = useState<CustomSmsGroup[]>(() => {
    try {
      const raw = localStorage.getItem(`ferticare_sms_groups_${tenant.id}`);
      return raw ? (JSON.parse(raw) as CustomSmsGroup[]) : [];
    } catch {
      return [];
    }
  });
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupCustomerIds, setNewGroupCustomerIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(groupsStorageKey);
      setCustomGroups(raw ? (JSON.parse(raw) as CustomSmsGroup[]) : []);
    } catch {
      setCustomGroups([]);
    }
  }, [groupsStorageKey]);

  const persistGroups = (next: CustomSmsGroup[]) => {
    setCustomGroups(next);
    try {
      localStorage.setItem(groupsStorageKey, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  };

  // Apply prefill recipient when navigated from Customers or Debts
  useEffect(() => {
    if (!prefillRecipient) return;
    setWaCustomerId(prefillRecipient.id);
    setWaName(prefillRecipient.name);
    setWaPhone(prefillRecipient.phone);
    setWaCategory(prefillRecipient.category || 'check_in');
    if (prefillRecipient.message) {
      setWaMessage(prefillRecipient.message);
      setMessageBody(prefillRecipient.message);
    }
    if (prefillRecipient.id) {
      setRecipientFilter('manual_selection');
      setSelectedCustomerIds([prefillRecipient.id]);
    } else if (prefillRecipient.phone) {
      setRecipientFilter('pasted_numbers');
      setPastedNumbers(prefillRecipient.phone);
    }
    setChannelTab(prefillRecipient.category === 'debt_reminder' ? 'whatsapp' : 'sms_campaigns');
  }, [prefillRecipient]);

  // Real 8 KPI stats computed from Firestore records
  const stats = useMemo(() => {
    const activeCustomers = customers.filter((c) => !c.archived);
    const validPhones = activeCustomers.filter((c) => normalizeTanzanianPhone(c.phone).length >= 10).length;

    const currentMonth = new Date().toISOString().slice(0, 7);
    const monthCampaigns = smsCampaigns.filter((c) => {
      const d = c.createdAt?.toDate ? c.createdAt.toDate().toISOString().slice(0, 7) : '';
      return d === currentMonth;
    });
    const partsThisMonth = monthCampaigns.reduce((acc, c) => acc + (c.totalSmsParts || 0), 0);
    const totalDelivered = smsCampaigns.reduce((acc, c) => acc + (c.deliveredCount || 0), 0);
    const totalFailed = smsCampaigns.reduce((acc, c) => acc + (c.failedCount || 0), 0);
    const attempted = totalDelivered + totalFailed;
    const deliveryRate = attempted > 0 ? Math.round((totalDelivered / attempted) * 100) : 0;
    const scheduledCount = smsCampaigns.filter((c) => c.status === 'scheduled').length;
    const estSpend = smsCampaigns.reduce((acc, c) => acc + (c.estimatedCost || 0), 0);

    return {
      totalCustomers: activeCustomers.length,
      validPhones,
      partsThisMonth,
      deliveryRate,
      campaignsCount: smsCampaigns.length,
      scheduledCount,
      failedCount: totalFailed,
      estimatedSpend: estSpend,
    };
  }, [customers, smsCampaigns]);

  // Debt customer set & recent buyers set for recipient filters
  const debtCustomerIds = useMemo(
    () => new Set(debts.filter((d) => d.status !== 'settled' && d.customerId).map((d) => d.customerId)),
    [debts]
  );

  const recentBuyerIds = useMemo(() => {
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    return new Set(
      sales
        .filter((s) => s.status !== 'cancelled' && s.customerId && s.saleDate >= cutoff)
        .map((s) => s.customerId)
    );
  }, [sales]);

  const dueFollowUpCustomerIds = useMemo(() => {
    return new Set(
      followUps
        .filter((f) => f.status !== 'completed' && f.customerId)
        .map((f) => f.customerId)
    );
  }, [followUps]);

  const allCustomerGroups = useMemo(() => {
    const activeCustomers = customers.filter((c) => !c.archived);
    const regionMap = new Map<string, string[]>();
    for (const c of activeCustomers) {
      const reg = (c.region || '').trim();
      if (!reg) continue;
      const list = regionMap.get(reg) || [];
      list.push(c.id);
      regionMap.set(reg, list);
    }
    const regionGroups = Array.from(regionMap.entries())
      .sort((a, b) => b[1].length - a[1].length)
      .map(([reg, ids]) => ({
        id: `region:${reg}`,
        name: `Region: ${reg}`,
        customerIds: ids,
        isAuto: true,
      }));
    const saved = customGroups.map((g) => ({
      ...g,
      customerIds: g.customerIds.filter((id) => activeCustomers.some((c) => c.id === id)),
      isAuto: false,
    }));
    return [...saved, ...regionGroups];
  }, [customers, customGroups]);

  // Compute deduplicated, normalized recipient list respecting marketing opt-out
  const resolvedRecipients = useMemo(() => {
    const rawList: Array<{ name: string; phone: string; optOut: boolean }> = [];
    const activeCustomers = customers.filter((c) => !c.archived);

    if (recipientFilter === 'pasted_numbers') {
      const lines = pastedNumbers
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean);
      for (const line of lines) {
        // Support "Name, 0712..." or comma-separated phones on a single line
        const commaParts = line.split(/[,;]+/).map((p) => p.trim()).filter(Boolean);
        const allArePhones = commaParts.length > 1 && commaParts.every((p) => normalizeTanzanianPhone(p).length >= 10);
        if (allArePhones) {
          for (const ph of commaParts) {
            rawList.push({ name: 'Valued Customer', phone: ph, optOut: false });
          }
        } else if (commaParts.length >= 2) {
          const phonePart = commaParts.find((p) => /\d{9,}/.test(p.replace(/[^0-9]/g, ''))) || commaParts[1];
          const namePart = commaParts.find((p) => p !== phonePart) || 'Valued Customer';
          rawList.push({ name: namePart, phone: phonePart, optOut: false });
        } else {
          const parts = line.split(/\s+/);
          const maybePhone = parts.find((p) => /\d{9,}/.test(p.replace(/[^0-9]/g, ''))) || line;
          const maybeName = parts.filter((p) => p !== maybePhone).join(' ').trim();
          rawList.push({ name: maybeName || 'Valued Customer', phone: maybePhone, optOut: false });
        }
      }
    } else {
      let pool = activeCustomers;
      if (recipientFilter === 'existing') {
        pool = activeCustomers.filter((c) => (c.customerType || 'existing') === 'existing');
      } else if (recipientFilter === 'potential') {
        pool = activeCustomers.filter((c) => c.customerType === 'potential');
      } else if (recipientFilter === 'with_debt') {
        pool = activeCustomers.filter((c) => debtCustomerIds.has(c.id));
      } else if (recipientFilter === 'recent_buyers_30d') {
        pool = activeCustomers.filter((c) => recentBuyerIds.has(c.id));
      } else if (recipientFilter === 'due_followups') {
        pool = activeCustomers.filter((c) => dueFollowUpCustomerIds.has(c.id));
      } else if (recipientFilter === 'customer_group') {
        const grp = allCustomerGroups.find((g) => g.id === selectedGroupId) || allCustomerGroups[0];
        const grpIds = new Set(grp?.customerIds || []);
        pool = activeCustomers.filter((c) => grpIds.has(c.id));
      } else if (recipientFilter === 'manual_selection') {
        const sel = new Set(selectedCustomerIds);
        pool = activeCustomers.filter((c) => sel.has(c.id));
      }

      for (const c of pool) {
        rawList.push({
          name: c.fullName,
          phone: c.phone,
          optOut: Boolean(c.optOutMarketing),
        });
      }
    }

    const seenPhones = new Set<string>();
    const valid: Array<{ name: string; phone: string }> = [];
    let skippedOptOut = 0;
    let skippedInvalid = 0;
    let skippedDuplicate = 0;

    for (const r of rawList) {
      if (messageType === 'marketing' && r.optOut) {
        skippedOptOut += 1;
        continue;
      }
      const norm = normalizeTanzanianPhone(r.phone);
      if (norm.length < 10) {
        skippedInvalid += 1;
        continue;
      }
      if (seenPhones.has(norm)) {
        skippedDuplicate += 1;
        continue;
      }
      seenPhones.add(norm);
      valid.push({ name: r.name, phone: norm });
    }

    return {
      totalMatched: rawList.length,
      valid,
      skippedOptOut,
      skippedInvalid,
      skippedDuplicate,
    };
  }, [
    customers,
    recipientFilter,
    pastedNumbers,
    debtCustomerIds,
    recentBuyerIds,
    dueFollowUpCustomerIds,
    allCustomerGroups,
    selectedGroupId,
    selectedCustomerIds,
    messageType,
  ]);

  const personalizeText = (template: string, customerName: string) => {
    const matchedCustomer = customers.find(
      (c) => c.fullName.toLowerCase() === (customerName || '').toLowerCase()
    );
    const customerDebt = matchedCustomer
      ? debts
          .filter((d) => d.customerId === matchedCustomer.id && d.status !== 'settled')
          .reduce((sum, d) => sum + Math.max(0, Number(d.balance) || 0), 0)
      : 0;
    const latestSale = matchedCustomer
      ? sales.find((s) => s.customerId === matchedCustomer.id && s.status !== 'cancelled')
      : undefined;
    return renderMessageTemplate(template, {
      customer_name: customerName || 'Customer',
      shop_name: tenant.name,
      amount: latestSale ? formatMoney(latestSale.totalAmount, tenant.currency) : formatMoney(120000, tenant.currency),
      invoice_number: latestSale?.receiptNumber || 'INV-2026-001',
      balance: formatMoney(customerDebt, tenant.currency),
      product_name: latestSale?.items?.[0]?.name || 'Fertility Support Course',
      due_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    });
  };

  const sampleRendered = useMemo(
    () => personalizeText(messageBody, resolvedRecipients.valid[0]?.name || 'Amina Hassan'),
    [messageBody, resolvedRecipients.valid, tenant.name, tenant.phone, customers, debts, sales]
  );

  const smsMetrics = useMemo(() => calculateSmsParts(sampleRendered), [sampleRendered]);
  const costPerPart = smsConfig?.costPerPart || 25;
  const totalPartsEstimate = smsMetrics.parts * resolvedRecipients.valid.length;
  const totalCostEstimate = totalPartsEstimate * costPerPart;

  const insertPlaceholder = (token: string) => {
    setMessageBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token}`);
  };

  const handleImportCsvPhones = async (file: File) => {
    try {
      const importedLines: string[] = [];
      const lowerName = file.name.toLowerCase();

      if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const firstSheetName = wb.SheetNames[0];
        if (firstSheetName) {
          const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheetName], { header: 1 });
          for (const row of rows) {
            if (!Array.isArray(row)) continue;
            const cells = row.map((cell) => String(cell ?? '').trim()).filter(Boolean);
            let foundPhone = '';
            let foundName = '';
            for (const cell of cells) {
              const clean = cell.replace(/[^0-9+]/g, '');
              if (!foundPhone && clean.length >= 9 && clean.length <= 14) {
                foundPhone = clean;
              } else if (!foundName && /[a-zA-Z]{2,}/.test(cell) && !/^(name|phone|mobile|customer|tel)$/i.test(cell)) {
                foundName = cell;
              }
            }
            if (foundPhone) {
              importedLines.push(foundName ? `${foundName}, ${foundPhone}` : foundPhone);
            }
          }
        }
      } else {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter((l) => l.trim());
        for (const line of lines) {
          const cols = line.split(/[,;\t]/).map((c) => c.trim()).filter(Boolean);
          let foundPhone = '';
          let foundName = '';
          for (const col of cols) {
            const clean = col.replace(/[^0-9+]/g, '');
            if (!foundPhone && clean.length >= 9 && clean.length <= 14) {
              foundPhone = clean;
            } else if (!foundName && /[a-zA-Z]{2,}/.test(col) && !/^(name|phone|mobile|customer|tel)$/i.test(col)) {
              foundName = col;
            }
          }
          if (foundPhone) {
            importedLines.push(foundName ? `${foundName}, ${foundPhone}` : foundPhone);
          }
        }
      }

      setRecipientFilter('pasted_numbers');
      setPastedNumbers((prev) => [prev, ...importedLines].filter(Boolean).join('\n'));
      setStatusBanner({
        type: 'success',
        text: `Extracted ${importedLines.length} contact number(s) from ${file.name}.`,
      });
    } catch {
      setStatusBanner({ type: 'error', text: 'Could not read Excel/CSV contact file.' });
    }
  };

  const handleCreateCustomGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim() || newGroupCustomerIds.length === 0) return;
    const nextGroup: CustomSmsGroup = {
      id: `grp_${Date.now()}`,
      name: newGroupName.trim(),
      customerIds: Array.from(new Set(newGroupCustomerIds)),
    };
    persistGroups([nextGroup, ...customGroups]);
    setNewGroupName('');
    setNewGroupCustomerIds([]);
    setSelectedGroupId(nextGroup.id);
    setStatusBanner({ type: 'success', text: `Customer group "${nextGroup.name}" created with ${nextGroup.customerIds.length} member(s).` });
  };

  const handleDeleteCustomGroup = (id: string) => {
    persistGroups(customGroups.filter((g) => g.id !== id));
    if (selectedGroupId === id) setSelectedGroupId('');
  };

  const handleScheduleOnly = async () => {
    if (!canWrite) return;
    if (!campaignName.trim() || !messageBody.trim() || resolvedRecipients.valid.length === 0) {
      setStatusBanner({ type: 'error', text: 'Enter campaign name, message text, and at least one valid recipient.' });
      return;
    }
    setDispatching(true);
    try {
      await createSmsCampaignRecord(tenant.id, {
        name: campaignName.trim(),
        internalLabel: internalLabel.trim(),
        messageType,
        messageBody: messageBody.trim(),
        recipientFilter,
        recipientCount: resolvedRecipients.totalMatched,
        validRecipientCount: resolvedRecipients.valid.length,
        smsPartsPerMsg: smsMetrics.parts,
        totalSmsParts: totalPartsEstimate,
        estimatedCost: totalCostEstimate,
        deliveredCount: 0,
        failedCount: 0,
        status: scheduledFor ? 'scheduled' : 'draft',
        scheduledFor,
        errorSummary: '',
      });
      setStatusBanner({
        type: 'success',
        text: scheduledFor
          ? `Campaign "${campaignName.trim()}" saved as scheduled for ${scheduledFor}.`
          : `Campaign "${campaignName.trim()}" saved as draft.`,
      });
      setCampaignName('');
      setInternalLabel('');
      setMessageBody('');
      setScheduledFor('');
      await onRefresh();
    } catch (err) {
      setStatusBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save campaign.' });
    } finally {
      setDispatching(false);
    }
  };

  const handleConfirmSendCampaign = async () => {
    if (!canWrite) return;
    const user = auth.currentUser;
    if (!user) return;
    setDispatching(true);
    setStatusBanner(null);

    const recipientsPayload = resolvedRecipients.valid.slice(0, 100).map((r) => ({
      phone: r.phone,
      text: personalizeText(messageBody.trim(), r.name),
    }));

    try {
      const idToken = await user.getIdToken();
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
          recipients: recipientsPayload,
          requestId: generateRequestId('camp'),
        }),
      });

      if (!res.ok) {
        const errMsg = res.error || res.data?.error || `HTTP ${res.status || 'network'}`;
        // Record real failed attempt so history stays honest
        await createSmsCampaignRecord(tenant.id, {
          name: campaignName.trim() || 'SMS Campaign',
          internalLabel: internalLabel.trim(),
          messageType,
          messageBody: messageBody.trim(),
          recipientFilter,
          recipientCount: resolvedRecipients.totalMatched,
          validRecipientCount: recipientsPayload.length,
          smsPartsPerMsg: smsMetrics.parts,
          totalSmsParts: totalPartsEstimate,
          estimatedCost: 0,
          deliveredCount: 0,
          failedCount: recipientsPayload.length,
          status: 'failed',
          scheduledFor: '',
          errorSummary: errMsg,
        });
        setStatusBanner({
          type: 'error',
          text: errMsg || 'NextSMS dispatch failed. Check My SMS API Settings.',
        });
        setShowConfirmModal(false);
        await onRefresh();
        return;
      }

      const data = res.data || {};
      const acceptedCount = data.deliveredCount ?? data.submittedCount ?? 0;
      const failed = data.failedCount || 0;
      const actualCost = acceptedCount * smsMetrics.parts * costPerPart;
      const resolvedStatus =
        data.status || (acceptedCount > 0 ? (failed > 0 ? 'partial' : 'submitted') : 'failed');

      await createSmsCampaignRecord(tenant.id, {
        name: campaignName.trim() || 'SMS Campaign',
        internalLabel: internalLabel.trim(),
        messageType,
        messageBody: messageBody.trim(),
        recipientFilter,
        recipientCount: resolvedRecipients.totalMatched,
        validRecipientCount: recipientsPayload.length,
        smsPartsPerMsg: smsMetrics.parts,
        totalSmsParts: acceptedCount * smsMetrics.parts,
        estimatedCost: actualCost,
        deliveredCount: acceptedCount,
        failedCount: failed,
        status: resolvedStatus,
        scheduledFor: '',
        errorSummary: data.errorSummary || '',
      });

      setStatusBanner({
        type: acceptedCount > 0 ? 'success' : 'error',
        text:
          acceptedCount > 0
            ? `Campaign submitted to NextSMS: ${acceptedCount} accepted for delivery, ${failed} failed.${data.errorSummary ? ` Notes: ${data.errorSummary}` : ''}`
            : `NextSMS rejected all ${failed} recipient(s). ${data.errorSummary || ''}`,
      });
      setShowConfirmModal(false);
      if (acceptedCount > 0) {
        setCampaignName('');
        setInternalLabel('');
        setMessageBody('');
      }
      await onRefresh();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Network error sending SMS campaign.',
      });
      setShowConfirmModal(false);
    } finally {
      setDispatching(false);
    }
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const user = auth.currentUser;
    if (!user) return;
    if (!waPhone.trim() || !waMessage.trim()) {
      setStatusBanner({ type: 'error', text: 'Recipient phone number and message are required.' });
      return;
    }

    setWaSending(true);
    setWaReadyLink(null);
    setStatusBanner(null);
    try {
      const idToken = await user.getIdToken();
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
          toPhone: waPhone.trim(),
          message: waMessage.trim(),
        }),
      });
      const data = res.data || {};

      const logStatus = res.ok && data.status === 'sent' ? 'sent' : res.ok ? 'logged' : 'failed';
      await logCommunication(tenant.id, {
        customerId: waCustomerId,
        customerName: waName.trim() || 'Customer',
        customerPhone: waPhone.trim(),
        channel: 'whatsapp',
        category: waCategory,
        message: waMessage.trim(),
        status: logStatus,
        deliveryError: res.ok ? '' : res.error || data.error || 'WhatsApp request failed',
      });

      if (data.waDirectUrl) {
        setWaReadyLink(data.waDirectUrl);
      }

      if (!res.ok) {
        setStatusBanner({ type: 'error', text: res.error || data.error || 'WhatsApp Cloud API failed.' });
      } else {
        setStatusBanner({
          type: 'success',
          text:
            data.status === 'sent'
              ? 'WhatsApp message delivered via Cloud API and logged.'
              : data.notice || 'WhatsApp message logged. Click "Open in WhatsApp" below to send.',
        });
      }
      await onRefresh();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to dispatch WhatsApp message.',
      });
    } finally {
      setWaSending(false);
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !tplName.trim() || !tplBody.trim()) return;
    setSavingTpl(true);
    try {
      if (editingTplId) {
        await updateMessageTemplate(tenant.id, editingTplId, {
          name: tplName.trim(),
          category: tplCategory,
          body: tplBody.trim(),
          isActive: tplActive,
        });
        setStatusBanner({ type: 'success', text: `Updated template "${tplName.trim()}".` });
      } else {
        await createMessageTemplate(tenant.id, {
          name: tplName.trim(),
          category: tplCategory,
          body: tplBody.trim(),
          isActive: tplActive,
        });
        setStatusBanner({ type: 'success', text: `Created template "${tplName.trim()}".` });
      }
      setEditingTplId(null);
      setTplName('');
      setTplBody('');
      setTplActive(true);
      await onRefresh();
    } catch (err) {
      setStatusBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save template.' });
    } finally {
      setSavingTpl(false);
    }
  };

  const handleSeed18Templates = async () => {
    if (!canWrite) return;
    setSeeding18(true);
    try {
      const added = await seedDefault18Templates(tenant.id, language);
      setStatusBanner({
        type: 'success',
        text:
          added > 0
            ? `Loaded ${added} official bilingual FertiCare message template(s).`
            : 'All 18 official FertiCare message templates are already installed.',
      });
      await onRefresh();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to seed official templates.',
      });
    } finally {
      setSeeding18(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="SMS & WHATSAPP CENTER"
        title="Customer Communication"
        subtitle="NextSMS API v2 bulk campaigns, customer care reminders, reusable templates, and WhatsApp messaging."
        icon={<MessageSquare className="w-4 h-4 text-white" />}
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowTemplatesModal(true)}
              className="erp-btn-hero-secondary"
            >
              <BookTemplate className="w-4 h-4" />
              Templates & Groups
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={onOpenSmsSettings}
                className="erp-btn-hero-primary"
              >
                <KeyRound className="w-4 h-4" />
                SMS Settings
              </button>
            )}
          </>
        }
      />

      {!canWrite && readOnlyReason && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {statusBanner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {statusBanner.text}
          </span>
          <button type="button" onClick={() => setStatusBanner(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* 8 Real Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="Active Customers"
          value={stats.totalCustomers.toLocaleString()}
          sub={`${stats.validPhones.toLocaleString()} valid mobile numbers`}
          icon={<Users className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Delivery Success"
          value={`${stats.deliveryRate}%`}
          sub={`${stats.partsThisMonth.toLocaleString()} SMS parts this month`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="Campaigns & Queue"
          value={stats.campaignsCount.toLocaleString()}
          sub={`${stats.scheduledCount} scheduled · ${stats.failedCount} failed`}
          icon={<Send className="w-5 h-5" />}
          tone={stats.failedCount > 0 ? 'rose' : 'sky'}
        />
        <ErpStatCard
          label="Estimated Spend"
          value={formatMoney(stats.estimatedSpend, tenant.currency)}
          sub={`Rate: ${formatMoney(costPerPart, tenant.currency)} / SMS part`}
          icon={<Wallet className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'sms_campaigns', label: 'New SMS Campaign' },
            { id: 'whatsapp', label: 'WhatsApp Direct / Cloud API' },
            { id: 'history', label: `Campaign & Message History (${smsCampaigns.length + communications.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setChannelTab(tab.id)}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-colors ${
              channelTab === tab.id
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: NEW SMS CAMPAIGN BUILDER */}
      {channelTab === 'sms_campaigns' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
            {(!smsConfig || (!smsConfig.hasToken && !smsConfig.usePlatformService) || !smsConfig.sendingEnabled) && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <strong>NextSMS not ready for live dispatch:</strong>{' '}
                  {!smsConfig?.hasToken && !smsConfig?.usePlatformService
                    ? 'Save your NextSMS API v2 token and approved Sender ID first.'
                    : 'Enable SMS Sending in My SMS API Settings to dispatch live messages.'}
                </div>
                {isOwner && (
                  <button
                    type="button"
                    onClick={onOpenSmsSettings}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                  >
                    Configure NextSMS
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Campaign name *
                </label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g. Monthly Refill Check-in"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Internal label / tag
                </label>
                <input
                  type="text"
                  value={internalLabel}
                  onChange={(e) => setInternalLabel(e.target.value)}
                  placeholder="e.g. Fertility Clinic Q1"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Message classification
                </label>
                <select
                  value={messageType}
                  onChange={(e) => setMessageType(e.target.value as 'transactional' | 'marketing')}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="transactional">Transactional (reminders, order updates, care)</option>
                  <option value="marketing">Marketing / Promotional (skips opt-out customers)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Load saved template
                </label>
                <select
                  value=""
                  onChange={(e) => {
                    const tpl = templates.find((t) => t.id === e.target.value);
                    if (tpl) setMessageBody(tpl.body);
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">Choose an active template ({templates.filter((t) => t.isActive !== false).length})...</option>
                  {templates
                    .filter((t) => t.isActive !== false)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({TEMPLATE_CATEGORY_LABELS[t.category]?.[language] || t.category.replace(/_/g, ' ')})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {/* Recipient Audience Filter (9 Options) */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Target recipients
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 cursor-pointer hover:underline">
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Import Excel / CSV
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImportCsvPhones(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: 'all_active', label: 'All active customers' },
                    { id: 'existing', label: 'Existing buyers' },
                    { id: 'potential', label: 'Potential leads' },
                    { id: 'with_debt', label: 'Customers owing' },
                    { id: 'recent_buyers_30d', label: 'Bought last 30d' },
                    { id: 'due_followups', label: `Due follow-ups (${dueFollowUpCustomerIds.size})` },
                    { id: 'customer_group', label: `Customer group (${allCustomerGroups.length})` },
                    { id: 'manual_selection', label: 'Pick customers' },
                    { id: 'pasted_numbers', label: 'Paste / Excel / CSV' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRecipientFilter(opt.id)}
                    className={`px-3 py-2 text-xs font-semibold rounded-xl border text-left transition-colors ${
                      recipientFilter === opt.id
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {recipientFilter === 'customer_group' && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap items-center gap-2">
                  <select
                    value={selectedGroupId || allCustomerGroups[0]?.id || ''}
                    onChange={(e) => setSelectedGroupId(e.target.value)}
                    className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {allCustomerGroups.length === 0 ? (
                      <option value="">No customer groups yet — create one</option>
                    ) : (
                      allCustomerGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.customerIds.length} customer{g.customerIds.length === 1 ? '' : 's'})
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setTemplatesModalTab('groups');
                      setShowTemplatesModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Manage groups
                  </button>
                </div>
              )}

              {recipientFilter === 'manual_selection' && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 max-h-44 overflow-y-auto space-y-1.5 bg-slate-50 dark:bg-slate-800/50">
                  {customers.filter((c) => !c.archived).length === 0 ? (
                    <div className="text-xs text-slate-500">No customers registered yet.</div>
                  ) : (
                    customers
                      .filter((c) => !c.archived)
                      .map((c) => {
                        const checked = selectedCustomerIds.includes(c.id);
                        return (
                          <label key={c.id} className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedCustomerIds((prev) => [...prev, c.id]);
                                  } else {
                                    setSelectedCustomerIds((prev) => prev.filter((id) => id !== c.id));
                                  }
                                }}
                                className="rounded text-[#132B67]"
                              />
                              <span className="font-medium text-slate-800 dark:text-slate-200">{c.fullName}</span>
                            </span>
                            <span className="font-mono-num text-slate-500">{c.phone}</span>
                          </label>
                        );
                      })
                  )}
                </div>
              )}

              {recipientFilter === 'pasted_numbers' && (
                <textarea
                  rows={3}
                  value={pastedNumbers}
                  onChange={(e) => setPastedNumbers(e.target.value)}
                  placeholder="Paste phone numbers separated by commas or new lines (e.g. 0712345678, 255754000111)"
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              )}
            </div>

            {/* Message Composer with Placeholders */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  SMS Message *
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[...TEMPLATE_PLACEHOLDERS, '{shop_phone}'].map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => insertPlaceholder(ph)}
                      className="px-2 py-0.5 text-[11px] font-mono-num font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 rounded-md hover:bg-sky-100"
                    >
                      + {ph}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                rows={4}
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
                placeholder="Habari {customer_name}, tunakukumbusha kutoka {shop_name}..."
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {smsMetrics.chars} chars · <strong>{smsMetrics.parts} SMS part(s)</strong>{' '}
                  ({smsMetrics.isUnicode ? 'Unicode 70/67' : 'GSM-7 160/153'})
                </span>
                <span>Sender ID: {smsConfig?.senderId || 'Not configured'}</span>
              </div>
            </div>

            {/* Optional Schedule + Actions */}
            <div className="flex flex-wrap items-end justify-between gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Optional schedule date/time
                </label>
                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!canWrite || dispatching}
                  onClick={handleScheduleOnly}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-xl"
                >
                  <Clock className="w-3.5 h-3.5" />
                  {scheduledFor ? 'Save Scheduled' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  disabled={!canWrite || dispatching || !messageBody.trim() || resolvedRecipients.valid.length === 0}
                  onClick={() => setShowConfirmModal(true)}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shadow-sm"
                >
                  <Send className="w-3.5 h-3.5" />
                  Review & Send SMS
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Live Preview & Cost Estimator */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
              Dispatch Summary
            </h3>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-500">Valid unique recipients</span>
                <span className="font-bold font-mono-num text-slate-900 dark:text-white">
                  {resolvedRecipients.valid.length}
                </span>
              </div>
              {resolvedRecipients.skippedOptOut > 0 && (
                <div className="flex justify-between py-1 text-amber-600 dark:text-amber-400">
                  <span>Skipped (marketing opt-out)</span>
                  <span className="font-mono-num">{resolvedRecipients.skippedOptOut}</span>
                </div>
              )}
              {resolvedRecipients.skippedDuplicate > 0 && (
                <div className="flex justify-between py-1 text-slate-500">
                  <span>Duplicates removed</span>
                  <span className="font-mono-num">{resolvedRecipients.skippedDuplicate}</span>
                </div>
              )}
              {resolvedRecipients.skippedInvalid > 0 && (
                <div className="flex justify-between py-1 text-rose-600 dark:text-rose-400">
                  <span>Invalid phone numbers</span>
                  <span className="font-mono-num">{resolvedRecipients.skippedInvalid}</span>
                </div>
              )}
              <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-500">Total SMS parts</span>
                <span className="font-bold font-mono-num text-slate-900 dark:text-white">
                  {totalPartsEstimate.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-500">Estimated NextSMS cost</span>
                <span className="font-extrabold font-mono-num text-[#132B67] dark:text-sky-300">
                  {formatMoney(totalCostEstimate, tenant.currency)}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Live SMS Preview ({smsConfig?.senderId || 'SENDER'})
              </div>
              <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {sampleRendered || 'Type your message to see a personalized customer preview...'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WHATSAPP DIRECT / CLOUD API */}
      {channelTab === 'whatsapp' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs max-w-2xl space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-600" />
            WhatsApp Customer Message
          </h3>
          <form onSubmit={handleSendWhatsApp} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pick customer (optional)
                </label>
                <select
                  value={waCustomerId}
                  onChange={(e) => {
                    const c = customers.find((x) => x.id === e.target.value);
                    setWaCustomerId(e.target.value);
                    if (c) {
                      setWaName(c.fullName);
                      setWaPhone(c.phone);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">Select registered customer...</option>
                  {customers.filter((c) => !c.archived).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Recipient phone *
                </label>
                <input
                  type="tel"
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="0712345678 or +255..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Recipient name
                </label>
                <input
                  type="text"
                  value={waName}
                  onChange={(e) => setWaName(e.target.value)}
                  placeholder="Customer name"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Category
                </label>
                <select
                  value={waCategory}
                  onChange={(e) => setWaCategory(e.target.value as typeof waCategory)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="follow_up">Care Follow-up</option>
                  <option value="debt_reminder">Debt Reminder</option>
                  <option value="check_in">Refill Check-in</option>
                  <option value="broadcast">General Update</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Message *
              </label>
              <textarea
                rows={4}
                required
                value={waMessage}
                onChange={(e) => setWaMessage(e.target.value)}
                placeholder="Write a warm, clear message for your customer..."
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={!canWrite || waSending}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl"
              >
                <Send className="w-3.5 h-3.5" />
                {waSending ? 'Sending...' : 'Log & Send via WhatsApp'}
              </button>

              {waReadyLink && (
                <a
                  href={waReadyLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl hover:bg-emerald-100"
                >
                  Open in WhatsApp
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: CAMPAIGN & MESSAGE HISTORY */}
      {channelTab === 'history' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              SMS Campaign History ({smsCampaigns.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Campaign</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3 text-right">Delivered / Failed</th>
                    <th className="py-2.5 px-3 text-right">Parts</th>
                    <th className="py-2.5 px-3 text-right">Est. Cost</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {smsCampaigns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No SMS campaigns sent or saved yet.
                      </td>
                    </tr>
                  ) : (
                    smsCampaigns.map((c) => (
                      <tr key={c.id}>
                        <td className="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">
                          {formatDateTime(c.createdAt)}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[260px]">
                            {c.messageBody}
                          </div>
                          {c.errorSummary && (
                            <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                              {c.errorSummary}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 capitalize text-xs">{c.messageType}</td>
                        <td className="py-3 px-3 text-right font-mono-num">
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{c.deliveredCount}</span>
                          {' / '}
                          <span className={c.failedCount > 0 ? 'text-rose-600 font-semibold' : 'text-slate-400'}>
                            {c.failedCount}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num">{c.totalSmsParts}</td>
                        <td className="py-3 px-3 text-right font-mono-num font-semibold">
                          {formatMoney(c.estimatedCost, tenant.currency)}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md capitalize ${
                              c.status === 'sent'
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : c.status === 'failed'
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Direct WhatsApp & Care Logs ({communications.length})
            </h3>
            <div className="space-y-2">
              {communications.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">No direct messages logged yet.</div>
              ) : (
                communications.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {m.customerName} <span className="font-mono-num text-slate-500">({m.customerPhone})</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-1">{m.message}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="uppercase font-bold text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                        {m.channel} · {m.status}
                      </span>
                      <div className="text-[11px] text-slate-500 mt-1">{formatDateTime(m.createdAt)}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal Before Live NextSMS Dispatch */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Confirm Live SMS Dispatch</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              This will send real SMS messages through NextSMS API v2 using your configured Sender ID and deduct credits from your NextSMS account.
            </p>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Recipients (max 100/batch):</span>
                <strong className="font-mono-num">{Math.min(100, resolvedRecipients.valid.length)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Parts per message:</span>
                <strong className="font-mono-num">{smsMetrics.parts}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Estimated cost:</span>
                <strong className="font-mono-num">{formatMoney(totalCostEstimate, tenant.currency)}</strong>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={dispatching}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={dispatching}
                onClick={handleConfirmSendCampaign}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
              >
                <Send className="w-3.5 h-3.5" />
                {dispatching ? 'Dispatching...' : 'Send Now via NextSMS'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Templates & Groups Modal */}
      {showTemplatesModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Templates & Customer Groups
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Save reusable message templates and segment customers into targeted broadcast groups.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplatesModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 pt-3 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setTemplatesModalTab('templates')}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  templatesModalTab === 'templates'
                    ? 'border-[#132B67] text-[#132B67] dark:text-sky-300 dark:border-sky-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Message Templates ({templates.length})
              </button>
              <button
                type="button"
                onClick={() => setTemplatesModalTab('groups')}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  templatesModalTab === 'groups'
                    ? 'border-[#132B67] text-[#132B67] dark:text-sky-300 dark:border-sky-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Customer Groups ({allCustomerGroups.length})
              </button>
            </div>

            {templatesModalTab === 'templates' ? (
              <div className="p-6 space-y-5">
                {canWrite && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800">
                    <div className="text-xs text-sky-950 dark:text-sky-100">
                      <strong>{pick('Violezo 18 Rasmi vya FertiCare', '18 Official FertiCare Bilingual Templates')}</strong>
                      <div className="text-[11px] text-sky-700 dark:text-sky-300">
                        Dosage Day 10/20/30, 72h Non-Purchaser, Payments, Debts, Proforma, Invoices, Receipts, Orders, Subscriptions &amp; Promos.
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={seeding18}
                      onClick={handleSeed18Templates}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {seeding18 ? 'Installing...' : 'Load 18 Official Templates'}
                    </button>
                  </div>
                )}

                {canWrite && (
                  <form onSubmit={handleCreateTemplate} className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {editingTplId ? 'Edit Message Template' : 'Create Message Template'}
                      </span>
                      {editingTplId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTplId(null);
                            setTplName('');
                            setTplBody('');
                            setTplActive(true);
                          }}
                          className="text-[11px] text-slate-500 underline"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="Template name (e.g. Dosage Day 10 Reminder)"
                        className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                      <select
                        value={tplCategory}
                        onChange={(e) => setTplCategory(e.target.value as MessageTemplateCategory)}
                        className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      >
                        {(Object.keys(TEMPLATE_CATEGORY_LABELS) as MessageTemplateCategory[]).map((cat) => (
                          <option key={cat} value={cat}>
                            {TEMPLATE_CATEGORY_LABELS[cat][language]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {TEMPLATE_PLACEHOLDERS.map((ph) => (
                        <button
                          key={ph}
                          type="button"
                          onClick={() => setTplBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${ph}`)}
                          className="px-2 py-0.5 text-[10px] font-mono-num font-semibold bg-white dark:bg-slate-900 text-[#132B67] dark:text-sky-300 border border-slate-200 dark:border-slate-700 rounded"
                        >
                          + {ph}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={3}
                      required
                      value={tplBody}
                      onChange={(e) => setTplBody(e.target.value)}
                      placeholder="Use {customer_name}, {shop_name}, {amount}, {invoice_number}, {balance}, {product_name}, {due_date}..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    {tplBody.trim() && (
                      <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
                        <span className="font-bold text-slate-800 dark:text-slate-200">Live Preview: </span>
                        {personalizeText(tplBody, 'Amina Hassan')}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tplActive}
                          onChange={(e) => setTplActive(e.target.checked)}
                          className="rounded text-[#132B67]"
                        />
                        Active (available in composers)
                      </label>
                      <button
                        type="submit"
                        disabled={savingTpl}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {savingTpl ? 'Saving...' : editingTplId ? 'Save Changes' : 'Add Template'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-2.5">
                  {templates.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-6">
                      No saved templates yet. Click &ldquo;Load 18 Official Templates&rdquo; above to install all standard bilingual templates.
                    </p>
                  ) : (
                    templates.map((t) => {
                      const active = t.isActive !== false;
                      return (
                        <div
                          key={t.id}
                          className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 ${
                            active
                              ? 'border-slate-200 dark:border-slate-800'
                              : 'border-slate-200/70 dark:border-slate-800/60 opacity-65 bg-slate-50/50 dark:bg-slate-800/30'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                              <span>{t.name}</span>
                              <span className="font-normal text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                {TEMPLATE_CATEGORY_LABELS[t.category]?.[language] || t.category.replace(/_/g, ' ')}
                              </span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                  active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {active ? 'Active' : 'Inactive'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap">
                              {t.body}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setMessageBody(t.body);
                                setWaMessage(t.body);
                                setShowTemplatesModal(false);
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg"
                            >
                              Use
                            </button>
                            {canWrite && (
                              <>
                                <button
                                  type="button"
                                  title="Edit template"
                                  onClick={() => {
                                    setEditingTplId(t.id);
                                    setTplName(t.name);
                                    setTplCategory(t.category);
                                    setTplBody(t.body);
                                    setTplActive(active);
                                  }}
                                  className="p-1.5 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await updateMessageTemplate(tenant.id, t.id, { isActive: !active });
                                    await onRefresh();
                                  }}
                                  className="px-2 py-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg"
                                >
                                  {active ? 'Deactivate' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteMessageTemplate(tenant.id, t.id);
                                    await onRefresh();
                                  }}
                                  className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="p-6 space-y-5">
                {canWrite && (
                  <form
                    onSubmit={handleCreateCustomGroup}
                    className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
                  >
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Create Custom Customer Group
                    </div>
                    <input
                      type="text"
                      required
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      placeholder="Group name (e.g. Prenatal Monthly VIPs, Dar Clinics)"
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <div className="max-h-36 overflow-y-auto p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1.5">
                      {customers.filter((c) => !c.archived).length === 0 ? (
                        <div className="text-xs text-slate-500">No active customers available.</div>
                      ) : (
                        customers
                          .filter((c) => !c.archived)
                          .map((c) => {
                            const checked = newGroupCustomerIds.includes(c.id);
                            return (
                              <label key={c.id} className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                                <span className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setNewGroupCustomerIds((prev) => [...prev, c.id]);
                                      } else {
                                        setNewGroupCustomerIds((prev) => prev.filter((id) => id !== c.id));
                                      }
                                    }}
                                    className="rounded text-[#132B67]"
                                  />
                                  <span className="font-medium text-slate-800 dark:text-slate-200">{c.fullName}</span>
                                </span>
                                <span className="font-mono-num text-slate-500">{c.phone}</span>
                              </label>
                            );
                          })
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={!newGroupName.trim() || newGroupCustomerIds.length === 0}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Save Group ({newGroupCustomerIds.length} selected)
                    </button>
                  </form>
                )}

                <div className="space-y-2.5">
                  {allCustomerGroups.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-6">
                      No customer groups yet. Create a custom group above or add regions to customer profiles.
                    </p>
                  ) : (
                    allCustomerGroups.map((g) => (
                      <div
                        key={g.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{g.name}</span>
                            {g.isAuto && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                                Auto Region
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {g.customerIds.length} active customer{g.customerIds.length === 1 ? '' : 's'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedGroupId(g.id);
                              setRecipientFilter('customer_group');
                              setShowTemplatesModal(false);
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg"
                          >
                            Use in Campaign
                          </button>
                          {!g.isAuto && canWrite && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCustomGroup(g.id)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
