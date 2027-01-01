import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Eye,
  FileText,
  History,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_PLATFORM_COMM_TEMPLATES,
  RECIPIENT_METHOD_LABELS,
  TEMPLATE_CATEGORY_LABELS,
  deduplicateRecipients,
  estimateSmsSegments,
  filterCommunicationHistory,
  parsePastedPhoneNumbers,
} from '../lib/communicationCenterEngine';
import {
  deletePlatformCommTemplate,
  fetchAdminCommDirectory,
  listPlatformCommLogs,
  listPlatformCommTemplates,
  savePlatformCommTemplate,
  sendAdminCommBroadcast,
  type AdminCommBroadcastResult,
  type AdminCommDirectoryResponse,
} from '../lib/firestoreService';
import { formatDateTime } from '../lib/format';
import type {
  PlatformCommChannel,
  PlatformCommDeliveryStatus,
  PlatformCommLog,
  PlatformCommRecipient,
  PlatformCommRecipientMethod,
  PlatformCommTemplate,
  PlatformCommTemplateCategory,
} from '../types/erp';

type SubTab = 'compose' | 'templates' | 'history';

const RECIPIENT_METHODS: Array<{
  id: PlatformCommRecipientMethod;
  label: string;
  hint: string;
}> = [
  { id: 'paste_phones', label: 'Paste Numbers', hint: 'Comma, space, or newline separated' },
  { id: 'shop_owners', label: 'Shop Owners', hint: 'All or selected shop owners' },
  { id: 'customers', label: 'Customers', hint: 'Across shops or by group' },
  { id: 'specific_shops', label: 'Specific Shops', hint: 'Recipients belonging to chosen shops' },
  { id: 'staff_members', label: 'Staff Members', hint: 'Employees from selected or all shops' },
  { id: 'all_users', label: 'All Users', hint: 'All eligible registered users' },
  { id: 'custom_selection', label: 'Combine Groups', hint: 'Mix multiple groups & numbers' },
];

export const SuperAdminCommunicationView: React.FC<{
  onJumpToSmsSettings?: () => void;
}> = ({ onJumpToSmsSettings }) => {
  const [subTab, setSubTab] = useState<SubTab>('compose');
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [directory, setDirectory] = useState<AdminCommDirectoryResponse>({
    shops: [],
    shopOwners: [],
    staffMembers: [],
    customers: [],
    allUsers: [],
    smsGateway: { configured: false, enabled: false, senderId: '', balance: '' },
  });
  const [customTemplates, setCustomTemplates] = useState<PlatformCommTemplate[]>([]);
  const [commLogs, setCommLogs] = useState<PlatformCommLog[]>([]);

  // Composer state
  const [recipientMethod, setRecipientMethod] = useState<PlatformCommRecipientMethod>('shop_owners');
  const [pastedPhonesText, setPastedPhonesText] = useState('');
  const [allOwnersMode, setAllOwnersMode] = useState(true);
  const [selectedOwnerKeys, setSelectedOwnerKeys] = useState<string[]>([]);

  const [allCustomersMode, setAllCustomersMode] = useState(true);
  const [customerShopFilter, setCustomerShopFilter] = useState<string>('all');
  const [customerGroupFilter, setCustomerGroupFilter] = useState<string>('all');
  const [selectedCustomerKeys, setSelectedCustomerKeys] = useState<string[]>([]);

  const [selectedShopIds, setSelectedShopIds] = useState<string[]>([]);
  const [shopIncludeOwners, setShopIncludeOwners] = useState(true);
  const [shopIncludeStaff, setShopIncludeStaff] = useState(true);
  const [shopIncludeCustomers, setShopIncludeCustomers] = useState(false);

  const [allStaffMode, setAllStaffMode] = useState(true);
  const [staffShopFilter, setStaffShopFilter] = useState<string>('all');
  const [selectedStaffKeys, setSelectedStaffKeys] = useState<string[]>([]);

  const [customSelectedKeys, setCustomSelectedKeys] = useState<string[]>([]);
  const [multiIncludeOwners, setMultiIncludeOwners] = useState(true);
  const [multiIncludeStaff, setMultiIncludeStaff] = useState(false);
  const [multiIncludeCustomers, setMultiIncludeCustomers] = useState(false);
  const [multiIncludeAllUsers, setMultiIncludeAllUsers] = useState(false);
  const [showRecipientPreview, setShowRecipientPreview] = useState(false);
  const [directorySearch, setDirectorySearch] = useState('');

  // Message fields
  const [channel, setChannel] = useState<PlatformCommChannel>('both');
  const [severity, setSeverity] = useState<'info' | 'warning' | 'urgent'>('info');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [selectedTemplateName, setSelectedTemplateName] = useState('');
  const [composerTemplateLang, setComposerTemplateLang] = useState<'all' | 'en' | 'sw'>('all');

  // Confirmation & send state
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [sending, setSending] = useState(false);
  const [lastResult, setLastResult] = useState<AdminCommBroadcastResult | null>(null);

  // Templates tab state
  const [tplSearch, setTplSearch] = useState('');
  const [tplLangFilter, setTplLangFilter] = useState<'all' | 'en' | 'sw' | 'bilingual'>('all');
  const [tplCategoryFilter, setTplCategoryFilter] = useState<PlatformCommTemplateCategory | 'all'>('all');
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [tplForm, setTplForm] = useState<{
    name: string;
    category: PlatformCommTemplateCategory;
    language: 'en' | 'sw' | 'bilingual';
    title: string;
    body: string;
  }>({
    name: '',
    category: 'general_custom',
    language: 'en',
    title: '',
    body: '',
  });
  const [savingTemplate, setSavingTemplate] = useState(false);

  // History tab state
  const [historySearch, setHistorySearch] = useState('');
  const [historyChannel, setHistoryChannel] = useState<PlatformCommChannel | 'all'>('all');
  const [historyStatus, setHistoryStatus] = useState<PlatformCommDeliveryStatus | 'all'>('all');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');
  const [selectedLog, setSelectedLog] = useState<PlatformCommLog | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingDirectory(true);
    setLoadingHistory(true);
    setDirectoryError(null);
    try {
      const [dirRes, tpls, logs] = await Promise.all([
        fetchAdminCommDirectory(),
        listPlatformCommTemplates().catch(() => []),
        listPlatformCommLogs(100).catch(() => []),
      ]);
      setDirectory(dirRes);
      setCustomTemplates(tpls);
      setCommLogs(logs);
    } catch (err) {
      setDirectoryError(err instanceof Error ? err.message : 'Unable to load Communication Center data.');
    } finally {
      setLoadingDirectory(false);
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Combined template list (custom saved first, then built-in 9 EN+SW defaults)
  const allTemplates = useMemo(() => {
    const builtIn: Array<PlatformCommTemplate & { isBuiltIn: boolean }> = DEFAULT_PLATFORM_COMM_TEMPLATES.map((t) => ({
      ...t,
      isDefault: true,
      isBuiltIn: true,
      createdBy: 'system',
      createdAt: null,
      updatedAt: null,
    }));
    const saved: Array<PlatformCommTemplate & { isBuiltIn: boolean }> = customTemplates.map((t) => ({
      ...t,
      isBuiltIn: false,
    }));
    return [...saved, ...builtIn];
  }, [customTemplates]);

  const parsedPastedBatch = useMemo(() => parsePastedPhoneNumbers(pastedPhonesText), [pastedPhonesText]);

  const customerGroups = useMemo(() => {
    const set = new Set<string>();
    for (const c of directory.customers) {
      if (c.groupLabel) set.add(c.groupLabel);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [directory.customers]);

  const filteredCustomersPool = useMemo(() => {
    return directory.customers.filter((c) => {
      if (customerShopFilter !== 'all' && c.tenantId !== customerShopFilter) return false;
      if (customerGroupFilter !== 'all' && c.groupLabel !== customerGroupFilter) return false;
      return true;
    });
  }, [directory.customers, customerShopFilter, customerGroupFilter]);

  const filteredStaffPool = useMemo(() => {
    return directory.staffMembers.filter((s) => {
      if (staffShopFilter !== 'all' && s.tenantId !== staffShopFilter) return false;
      return true;
    });
  }, [directory.staffMembers, staffShopFilter]);

  const combinedDirectoryPool = useMemo(() => {
    return [
      ...directory.shopOwners,
      ...directory.staffMembers,
      ...directory.customers,
      ...directory.allUsers,
    ];
  }, [directory]);

  // Resolve selected recipients across all 7 methods + deduplicate cleanly
  const resolvedAudience = useMemo(() => {
    let raw: PlatformCommRecipient[] = [];
    let broadcastAllTenants = false;

    if (recipientMethod === 'paste_phones') {
      raw = parsedPastedBatch.valid.map((p) => ({
        key: `pasted:${p.normalized}`,
        name: p.raw,
        phone: p.raw,
        normalizedPhone: p.normalized,
        role: 'external',
        groupLabel: p.format === 'tanzania' ? 'Tanzania Mobile' : 'International',
      }));
    } else if (recipientMethod === 'shop_owners') {
      raw = allOwnersMode
        ? directory.shopOwners
        : directory.shopOwners.filter((o) => selectedOwnerKeys.includes(o.key));
    } else if (recipientMethod === 'customers') {
      raw = allCustomersMode
        ? filteredCustomersPool
        : filteredCustomersPool.filter((c) => selectedCustomerKeys.includes(c.key));
    } else if (recipientMethod === 'specific_shops') {
      const shopSet = new Set(selectedShopIds);
      if (shopIncludeOwners) {
        raw.push(...directory.shopOwners.filter((o) => o.tenantId && shopSet.has(o.tenantId)));
      }
      if (shopIncludeStaff) {
        raw.push(...directory.staffMembers.filter((s) => s.tenantId && shopSet.has(s.tenantId)));
      }
      if (shopIncludeCustomers) {
        raw.push(...directory.customers.filter((c) => c.tenantId && shopSet.has(c.tenantId)));
      }
    } else if (recipientMethod === 'staff_members') {
      raw = allStaffMode
        ? filteredStaffPool
        : filteredStaffPool.filter((s) => selectedStaffKeys.includes(s.key));
    } else if (recipientMethod === 'all_users') {
      broadcastAllTenants = true;
      raw = [...directory.allUsers, ...directory.shopOwners, ...directory.staffMembers];
    } else if (recipientMethod === 'custom_selection') {
      if (multiIncludeOwners) {
        raw.push(...directory.shopOwners);
      }
      if (multiIncludeStaff) {
        raw.push(...filteredStaffPool);
      }
      if (multiIncludeCustomers) {
        raw.push(...filteredCustomersPool);
      }
      if (multiIncludeAllUsers) {
        broadcastAllTenants = true;
        raw.push(...directory.allUsers);
      }
      if (customSelectedKeys.length > 0) {
        const selectedSet = new Set(customSelectedKeys);
        raw.push(...combinedDirectoryPool.filter((r) => selectedSet.has(r.key)));
      }
      if (parsedPastedBatch.valid.length > 0) {
        raw.push(
          ...parsedPastedBatch.valid.map((p) => ({
            key: `pasted:${p.normalized}`,
            name: p.raw,
            phone: p.raw,
            normalizedPhone: p.normalized,
            role: 'external' as const,
            groupLabel: p.format === 'tanzania' ? 'Tanzania Mobile' : 'International',
          }))
        );
      }
    }

    const deduped = deduplicateRecipients(raw);
    const explicitTenants =
      recipientMethod === 'specific_shops'
        ? Array.from(new Set([...selectedShopIds, ...deduped.uniqueTenantIds]))
        : deduped.uniqueTenantIds;

    return {
      recipients: deduped.unique,
      duplicatesRemoved:
        deduped.duplicatesRemoved +
        (recipientMethod === 'paste_phones' || recipientMethod === 'custom_selection'
          ? parsedPastedBatch.duplicatesRemoved
          : 0),
      smsEligibleCount: deduped.smsEligibleCount,
      targetTenantIds: explicitTenants,
      broadcastAllTenants,
    };
  }, [
    recipientMethod,
    parsedPastedBatch,
    allOwnersMode,
    selectedOwnerKeys,
    directory,
    allCustomersMode,
    filteredCustomersPool,
    selectedCustomerKeys,
    selectedShopIds,
    shopIncludeOwners,
    shopIncludeStaff,
    shopIncludeCustomers,
    allStaffMode,
    filteredStaffPool,
    selectedStaffKeys,
    customSelectedKeys,
    multiIncludeOwners,
    multiIncludeStaff,
    multiIncludeCustomers,
    multiIncludeAllUsers,
    combinedDirectoryPool,
  ]);

  const smsEstimate = useMemo(
    () =>
      estimateSmsSegments(
        message,
        channel === 'sms' || channel === 'both' ? resolvedAudience.smsEligibleCount : 0
      ),
    [message, channel, resolvedAudience.smsEligibleCount]
  );

  const toggleKey = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, key: string) => {
    setList((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  };

  const applyTemplateToComposer = (tpl: PlatformCommTemplate) => {
    setTitle(tpl.title);
    setMessage(tpl.body);
    setSelectedTemplateId(tpl.id);
    setSelectedTemplateName(tpl.name);
    setSubTab('compose');
    setBanner({ type: 'success', text: `Template "${tpl.name}" loaded into composer. You can customize it before sending.` });
  };

  const openCreateTemplateModal = (seed?: PlatformCommTemplate) => {
    if (seed && !seed.isDefault) {
      setEditingTemplateId(seed.id);
      setTplForm({
        name: seed.name,
        category: seed.category,
        language: seed.language,
        title: seed.title,
        body: seed.body,
      });
    } else if (seed) {
      setEditingTemplateId(null);
      setTplForm({
        name: `${seed.name} (Custom)`,
        category: seed.category,
        language: seed.language,
        title: seed.title,
        body: seed.body,
      });
    } else {
      setEditingTemplateId(null);
      setTplForm({
        name: '',
        category: 'general_custom',
        language: 'en',
        title: '',
        body: '',
      });
    }
    setShowTemplateModal(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplForm.name.trim() || !tplForm.title.trim() || !tplForm.body.trim()) {
      setBanner({ type: 'error', text: 'Template name, title, and message content are required.' });
      return;
    }
    setSavingTemplate(true);
    try {
      await savePlatformCommTemplate({
        id: editingTemplateId || undefined,
        name: tplForm.name.trim(),
        category: tplForm.category,
        language: tplForm.language,
        title: tplForm.title.trim(),
        body: tplForm.body.trim(),
      });
      const fresh = await listPlatformCommTemplates();
      setCustomTemplates(fresh);
      setShowTemplateModal(false);
      setBanner({
        type: 'success',
        text: editingTemplateId ? 'Custom template updated.' : 'New custom template saved.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save template.',
      });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (tpl: PlatformCommTemplate) => {
    try {
      await deletePlatformCommTemplate(tpl.id);
      setCustomTemplates((prev) => prev.filter((x) => x.id !== tpl.id));
      setBanner({ type: 'success', text: `Deleted template "${tpl.name}".` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete template.',
      });
    }
  };

  const canOpenConfirm = useMemo(() => {
    if (title.trim().length < 2 || message.trim().length < 3) return false;
    const wantsSms = channel === 'sms' || channel === 'both';
    const wantsInApp = channel === 'in_app' || channel === 'both';
    if (wantsSms && !wantsInApp) {
      return resolvedAudience.smsEligibleCount > 0;
    }
    if (wantsInApp && !wantsSms) {
      return resolvedAudience.broadcastAllTenants || resolvedAudience.targetTenantIds.length > 0;
    }
    return (
      resolvedAudience.smsEligibleCount > 0 ||
      resolvedAudience.broadcastAllTenants ||
      resolvedAudience.targetTenantIds.length > 0
    );
  }, [title, message, channel, resolvedAudience]);

  const handleConfirmSend = async () => {
    setSending(true);
    setBanner(null);
    try {
      const result = await sendAdminCommBroadcast({
        title: title.trim(),
        message: message.trim(),
        channel,
        recipientMethod,
        templateId: selectedTemplateId || undefined,
        templateName: selectedTemplateName || undefined,
        severity,
        broadcastAllTenants: resolvedAudience.broadcastAllTenants,
        recipients: resolvedAudience.recipients.map((r) => ({
          name: r.name,
          phone: r.phone,
          normalizedPhone: r.normalizedPhone,
          tenantId: r.tenantId,
          uid: r.uid,
        })),
        targetTenantIds: resolvedAudience.targetTenantIds,
      });
      setLastResult(result);
      setShowConfirmModal(false);
      const freshLogs = await listPlatformCommLogs(100).catch(() => commLogs);
      setCommLogs(freshLogs);
      setBanner({
        type: result.status === 'failed' ? 'error' : 'success',
        text:
          result.status === 'failed'
            ? `Broadcast failed (${result.failedCount} failed). ${result.errorSummary || ''}`
            : `Broadcast processed (${result.status.toUpperCase()}): ${result.sentCount + result.deliveredCount} succeeded, ${result.failedCount} failed.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to send broadcast.',
      });
      setShowConfirmModal(false);
    } finally {
      setSending(false);
    }
  };

  const filteredTemplates = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    return allTemplates.filter((t) => {
      if (tplLangFilter !== 'all' && t.language !== tplLangFilter) return false;
      if (tplCategoryFilter !== 'all' && t.category !== tplCategoryFilter) return false;
      if (q) {
        const hay = `${t.name} ${t.title} ${t.body} ${TEMPLATE_CATEGORY_LABELS[t.category]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allTemplates, tplSearch, tplLangFilter, tplCategoryFilter]);

  const filteredLogs = useMemo(
    () =>
      filterCommunicationHistory(commLogs, {
        search: historySearch,
        channel: historyChannel,
        status: historyStatus,
        dateFrom: historyDateFrom,
        dateTo: historyDateTo,
      }),
    [commLogs, historySearch, historyChannel, historyStatus, historyDateFrom, historyDateTo]
  );

  const searchLower = directorySearch.trim().toLowerCase();
  const matchesSearch = (r: PlatformCommRecipient) => {
    if (!searchLower) return true;
    return `${r.name} ${r.phone} ${r.email || ''} ${r.tenantName || ''} ${r.groupLabel || ''}`
      .toLowerCase()
      .includes(searchLower);
  };

  const renderStatusText = (status: PlatformCommDeliveryStatus) => {
    if (status === 'delivered') {
      return <span className="font-semibold text-emerald-700 dark:text-emerald-400">Delivered</span>;
    }
    if (status === 'sent') {
      return <span className="font-semibold text-sky-700 dark:text-sky-400">Sent</span>;
    }
    if (status === 'partial') {
      return <span className="font-semibold text-amber-700 dark:text-amber-400">Partial</span>;
    }
    if (status === 'failed') {
      return <span className="font-semibold text-rose-700 dark:text-rose-400">Failed</span>;
    }
    return <span className="font-semibold text-slate-600 dark:text-slate-400">Pending</span>;
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Sub-Navigation */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Platform Communication Center
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Send targeted announcements, renewal reminders, and bilingual updates across FERTICARE ERP via NextSMS and In-App notifications.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg gap-1">
            {(
              [
                { id: 'compose', label: 'Compose & Send', icon: <Send className="w-3.5 h-3.5" /> },
                { id: 'templates', label: `Templates (${allTemplates.length})`, icon: <BookOpen className="w-3.5 h-3.5" /> },
                { id: 'history', label: `History (${commLogs.length})`, icon: <History className="w-3.5 h-3.5" /> },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  subTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loadingDirectory}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDirectory ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {directoryError && (
        <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{directoryError}</span>
          </div>
          <button type="button" onClick={() => void loadAll()} className="underline font-semibold shrink-0">
            Retry
          </button>
        </div>
      )}

      {banner && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="font-semibold underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Platform Directory & SMS Gateway Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Shops & Owners</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {directory.shops.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {directory.shopOwners.filter((o) => o.normalizedPhone).length} with valid phone
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Staff Members</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {directory.staffMembers.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {directory.staffMembers.filter((s) => s.normalizedPhone).length} SMS-ready
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Customers Indexed</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {directory.customers.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {directory.customers.filter((c) => c.normalizedPhone).length} SMS-ready
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Registered Users</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {directory.allUsers.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Platform accounts</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">NextSMS Gateway</div>
          <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
            {directory.smsGateway.configured ? (
              <span className="text-emerald-700 dark:text-emerald-400">Configured</span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400">Not Configured</span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {directory.smsGateway.configured
              ? `Sender: ${directory.smsGateway.senderId || 'Not set'}${directory.smsGateway.balance ? ` · ${directory.smsGateway.balance}` : ''}`
              : onJumpToSmsSettings
                ? (
                  <button type="button" onClick={onJumpToSmsSettings} className="underline text-[#132B67] dark:text-sky-400 font-semibold">
                    Open Platform SMS settings
                  </button>
                )
                : 'Configure in Platform SMS'}
          </div>
        </div>
      </div>

      {/* ============================================================
          SUB-TAB 1: COMPOSE & SEND BROADCAST
         ============================================================ */}
      {subTab === 'compose' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN (7 cols): Recipient Selection */}
          <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  1. Select Recipients
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Choose one of seven targeting methods. Phone numbers are validated and deduplicated automatically.
                </p>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold text-[#132B67] dark:text-sky-300 tabular-nums">
                  {resolvedAudience.recipients.length} selected
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {resolvedAudience.smsEligibleCount} SMS ·{' '}
                  {resolvedAudience.broadcastAllTenants
                    ? 'All Shops In-App'
                    : `${resolvedAudience.targetTenantIds.length} Shops In-App`}
                  {resolvedAudience.duplicatesRemoved > 0
                    ? ` · ${resolvedAudience.duplicatesRemoved} duplicates removed`
                    : ''}
                </div>
              </div>
            </div>

            {/* 7 Recipient Method Buttons */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {RECIPIENT_METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setRecipientMethod(m.id)}
                  className={`text-left px-3 py-2.5 rounded-lg border text-xs transition-colors ${
                    recipientMethod === m.id
                      ? 'bg-[#132B67] text-white border-[#132B67]'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="font-semibold whitespace-nowrap truncate">{m.label}</div>
                  <div
                    className={`text-[10px] mt-0.5 truncate ${
                      recipientMethod === m.id ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {m.hint}
                  </div>
                </button>
              ))}
            </div>

            {/* Method 1: Paste Phone Numbers */}
            {recipientMethod === 'paste_phones' && (
              <div className="space-y-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Paste Phone Numbers (Tanzanian 06/07/+255/255 or International +CountryCode)
                </label>
                <textarea
                  rows={6}
                  value={pastedPhonesText}
                  onChange={(e) => setPastedPhonesText(e.target.value)}
                  placeholder={'0712345678, +255754111222\n255655333444 +254712345678'}
                  className="w-full px-3.5 py-2.5 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#132B67]"
                />
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    Valid unique: {parsedPastedBatch.valid.length}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="text-amber-700 dark:text-amber-400">
                    Duplicates removed: {parsedPastedBatch.duplicatesRemoved}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className={parsedPastedBatch.invalid.length > 0 ? 'text-rose-700 dark:text-rose-400 font-semibold' : ''}>
                    Invalid skipped: {parsedPastedBatch.invalid.length}
                  </span>
                </div>
                {parsedPastedBatch.invalid.length > 0 && (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-800 dark:text-rose-200 space-y-1">
                    <div className="font-semibold">Invalid phone entries (excluded automatically):</div>
                    <div className="font-mono break-all">
                      {parsedPastedBatch.invalid.slice(0, 12).map((x) => `${x.raw} (${x.reason})`).join(' · ')}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Method 2: Shop Owners */}
            {recipientMethod === 'shop_owners' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAllOwnersMode(true)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                        allOwnersMode
                          ? 'bg-[#132B67] text-white border-[#132B67]'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      All Shop Owners ({directory.shopOwners.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllOwnersMode(false)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                        !allOwnersMode
                          ? 'bg-[#132B67] text-white border-[#132B67]'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Select Specific Owners ({selectedOwnerKeys.length})
                    </button>
                  </div>
                  {!allOwnersMode && (
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedOwnerKeys(directory.shopOwners.map((o) => o.key))}
                        className="text-[#132B67] dark:text-sky-400 font-semibold hover:underline"
                      >
                        Select all
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setSelectedOwnerKeys([])}
                        className="text-slate-500 hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                {!allOwnersMode && (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={directorySearch}
                        onChange={(e) => setDirectorySearch(e.target.value)}
                        placeholder="Search shop owner name, shop, email, or phone..."
                        className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {directory.shopOwners.filter(matchesSearch).map((owner) => {
                        const checked = selectedOwnerKeys.includes(owner.key);
                        return (
                          <label
                            key={owner.key}
                            className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleKey(selectedOwnerKeys, setSelectedOwnerKeys, owner.key)}
                                className="rounded text-[#132B67]"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-white truncate">{owner.name}</div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {owner.tenantName} {owner.email ? `· ${owner.email}` : ''}
                                </div>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                              {owner.normalizedPhone || 'No valid phone'}
                            </span>
                          </label>
                        );
                      })}
                      {directory.shopOwners.filter(matchesSearch).length === 0 && (
                        <div className="p-4 text-center text-xs text-slate-500">No matching shop owners.</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Method 3: Customers */}
            {recipientMethod === 'customers' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={customerShopFilter}
                    onChange={(e) => setCustomerShopFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    <option value="all">All Shops ({directory.customers.length} customers)</option>
                    {directory.shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={customerGroupFilter}
                    onChange={(e) => setCustomerGroupFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    <option value="all">All Customer Groups</option>
                    {customerGroups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAllCustomersMode(true)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                        allCustomersMode
                          ? 'bg-[#132B67] text-white border-[#132B67]'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      All Filtered Customers ({filteredCustomersPool.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllCustomersMode(false)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                        !allCustomersMode
                          ? 'bg-[#132B67] text-white border-[#132B67]'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Pick Specific Customers ({selectedCustomerKeys.length})
                    </button>
                  </div>
                </div>

                {!allCustomersMode && (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={directorySearch}
                        onChange={(e) => setDirectorySearch(e.target.value)}
                        placeholder="Search customer name, phone, or shop..."
                        className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {filteredCustomersPool.filter(matchesSearch).slice(0, 200).map((cust) => {
                        const checked = selectedCustomerKeys.includes(cust.key);
                        return (
                          <label
                            key={cust.key}
                            className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleKey(selectedCustomerKeys, setSelectedCustomerKeys, cust.key)}
                                className="rounded text-[#132B67]"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-white truncate">{cust.name}</div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {cust.tenantName} · {cust.groupLabel || 'Customer'}
                                </div>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                              {cust.normalizedPhone || 'No valid phone'}
                            </span>
                          </label>
                        );
                      })}
                      {filteredCustomersPool.filter(matchesSearch).length === 0 && (
                        <div className="p-4 text-center text-xs text-slate-500">No customers match this filter.</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Method 4: Specific Shops */}
            {recipientMethod === 'specific_shops' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-semibold">Include from selected shops:</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shopIncludeOwners}
                      onChange={(e) => setShopIncludeOwners(e.target.checked)}
                      className="rounded text-[#132B67]"
                    />
                    Shop Owners
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shopIncludeStaff}
                      onChange={(e) => setShopIncludeStaff(e.target.checked)}
                      className="rounded text-[#132B67]"
                    />
                    Staff Members
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shopIncludeCustomers}
                      onChange={(e) => setShopIncludeCustomers(e.target.checked)}
                      className="rounded text-[#132B67]"
                    />
                    Customers
                  </label>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 tabular-nums">{selectedShopIds.length} of {directory.shops.length} shops selected</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedShopIds(directory.shops.map((s) => s.id))}
                      className="text-[#132B67] dark:text-sky-400 font-semibold hover:underline"
                    >
                      Select all
                    </button>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedShopIds([])}
                      className="text-slate-500 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {directory.shops.map((shop) => {
                    const checked = selectedShopIds.includes(shop.id);
                    return (
                      <label
                        key={shop.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleKey(selectedShopIds, setSelectedShopIds, shop.id)}
                            className="rounded text-[#132B67]"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">{shop.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {shop.ownerName || 'Owner'} · {[shop.district, shop.region].filter(Boolean).join(', ') || shop.businessType}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-500 capitalize shrink-0">{shop.subscriptionStatus}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Method 5: Staff Members */}
            {recipientMethod === 'staff_members' && (
              <div className="space-y-3">
                <select
                  value={staffShopFilter}
                  onChange={(e) => setStaffShopFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="all">All Shops ({directory.staffMembers.length} active staff)</option>
                  {directory.shops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAllStaffMode(true)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                      allStaffMode
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    All Filtered Staff ({filteredStaffPool.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllStaffMode(false)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                      !allStaffMode
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Select Specific Staff ({selectedStaffKeys.length})
                  </button>
                </div>

                {!allStaffMode && (
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {filteredStaffPool.map((emp) => {
                      const checked = selectedStaffKeys.includes(emp.key);
                      return (
                        <label
                          key={emp.key}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleKey(selectedStaffKeys, setSelectedStaffKeys, emp.key)}
                              className="rounded text-[#132B67]"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">{emp.name}</div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {emp.tenantName} · {emp.groupLabel}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                            {emp.normalizedPhone || 'No valid phone'}
                          </span>
                        </label>
                      );
                    })}
                    {filteredStaffPool.length === 0 && (
                      <div className="p-4 text-center text-xs text-slate-500">No active staff members found.</div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Method 6: All Users */}
            {recipientMethod === 'all_users' && (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Platform-Wide Broadcast to All Eligible Registered Users
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  In-app notifications will appear across all active shop workspaces, and SMS messages will be sent to all{' '}
                  <strong className="tabular-nums">{resolvedAudience.smsEligibleCount}</strong> unique valid phone numbers across registered users, shop owners, and staff.
                </p>
              </div>
            )}

            {/* Method 7: Combine Multiple Groups & Custom Selection */}
            {recipientMethod === 'custom_selection' && (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Combine Multiple Recipient Groups Simultaneously
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={multiIncludeOwners}
                          onChange={(e) => setMultiIncludeOwners(e.target.checked)}
                          className="rounded text-[#132B67]"
                        />
                        All Shop Owners
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {directory.shopOwners.length}
                      </span>
                    </label>
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={multiIncludeStaff}
                          onChange={(e) => setMultiIncludeStaff(e.target.checked)}
                          className="rounded text-[#132B67]"
                        />
                        Staff Members
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {filteredStaffPool.length}
                      </span>
                    </label>
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={multiIncludeCustomers}
                          onChange={(e) => setMultiIncludeCustomers(e.target.checked)}
                          className="rounded text-[#132B67]"
                        />
                        Customers
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {filteredCustomersPool.length}
                      </span>
                    </label>
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={multiIncludeAllUsers}
                          onChange={(e) => setMultiIncludeAllUsers(e.target.checked)}
                          className="rounded text-[#132B67]"
                        />
                        All Registered Users
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {directory.allUsers.length}
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={directorySearch}
                      onChange={(e) => setDirectorySearch(e.target.value)}
                      placeholder="Also pick individual owners, staff, customers, or users..."
                      className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomSelectedKeys([])}
                    className="text-xs text-slate-500 hover:underline px-2 py-1"
                  >
                    Clear manual picks ({customSelectedKeys.length})
                  </button>
                </div>

                <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {combinedDirectoryPool.filter(matchesSearch).slice(0, 200).map((entry) => {
                    const checked = customSelectedKeys.includes(entry.key);
                    return (
                      <label
                        key={entry.key}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleKey(customSelectedKeys, setCustomSelectedKeys, entry.key)}
                            className="rounded text-[#132B67]"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">{entry.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {entry.role.replace('_', ' ')} · {entry.tenantName || 'Platform'}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                          {entry.normalizedPhone || 'In-App only'}
                        </span>
                      </label>
                    );
                  })}
                  {combinedDirectoryPool.filter(matchesSearch).length === 0 && (
                    <div className="p-4 text-center text-xs text-slate-500">No matching contacts found.</div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Add Extra Phone Numbers (Tanzanian 07/06/+255/255 or International)
                  </label>
                  <textarea
                    rows={2}
                    value={pastedPhonesText}
                    onChange={(e) => setPastedPhonesText(e.target.value)}
                    placeholder="0712345678, +255754111222..."
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            {/* Live Validated Recipient Preview Bar (All Methods) */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Validated Audience Preview ({resolvedAudience.recipients.length} unique · {resolvedAudience.smsEligibleCount} SMS-ready)
                </div>
                <button
                  type="button"
                  onClick={() => setShowRecipientPreview((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {showRecipientPreview ? 'Hide List' : 'Inspect Recipients'}
                </button>
              </div>
              {showRecipientPreview && (
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {resolvedAudience.recipients.slice(0, 100).map((r) => (
                    <div key={r.key} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-white">{r.name}</span>
                        <span className="text-slate-500 ml-1.5">
                          {r.tenantName ? `${r.tenantName} · ` : ''}{r.role.replace('_', ' ')}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                        {r.normalizedPhone || 'In-App only'}
                      </span>
                    </div>
                  ))}
                  {resolvedAudience.recipients.length === 0 && (
                    <div className="p-3 text-center text-xs text-slate-500">
                      No recipients validated yet. Select at least one group, shop, or valid phone number.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN (5 cols): Message Composer, Templates, Channel & Preview */}
          <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
            <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                2. Compose & Delivery Channel
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pick a bilingual template or write a custom announcement, then preview before sending.
              </p>
            </div>

            {/* Quick Template Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Load Message Template
                </label>
                <div className="inline-flex items-center gap-1 text-[11px]">
                  {(['all', 'en', 'sw'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setComposerTemplateLang(lang)}
                      className={`px-2 py-0.5 rounded font-semibold ${
                        composerTemplateLang === lang
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {lang === 'all' ? 'All' : lang.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <select
                value={selectedTemplateId}
                onChange={(e) => {
                  const chosen = allTemplates.find((t) => t.id === e.target.value);
                  if (chosen) {
                    applyTemplateToComposer(chosen);
                  } else {
                    setSelectedTemplateId('');
                    setSelectedTemplateName('');
                  }
                }}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">-- Choose a template (or type custom message below) --</option>
                {allTemplates
                  .filter((t) => composerTemplateLang === 'all' || t.language === composerTemplateLang || t.language === 'bilingual')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.language.toUpperCase()}] {t.name} {t.isBuiltIn ? '' : '(Saved)'}
                    </option>
                  ))}
              </select>
            </div>

            {/* Delivery Channel Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Delivery Channel
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'sms', label: 'SMS Only', icon: <Smartphone className="w-3.5 h-3.5" /> },
                    { id: 'in_app', label: 'In-App Only', icon: <Bell className="w-3.5 h-3.5" /> },
                    { id: 'both', label: 'SMS + In-App', icon: <MessageSquare className="w-3.5 h-3.5" /> },
                  ] as const
                ).map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setChannel(ch.id)}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                      channel === ch.id
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {ch.icon}
                    {ch.label}
                  </button>
                ))}
              </div>
              {(channel === 'sms' || channel === 'both') && !directory.smsGateway.configured && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  Platform NextSMS gateway is not configured yet. Configure credentials in Platform SMS before sending SMS broadcasts.
                </p>
              )}
            </div>

            {/* In-App Priority */}
            {(channel === 'in_app' || channel === 'both') && (
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  In-App Notice Priority
                </label>
                <div className="inline-flex items-center gap-1">
                  {(['info', 'warning', 'urgent'] as const).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setSeverity(sev)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md capitalize ${
                        severity === sev
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Title & Message Body */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Message Title *
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Scheduled FERTICARE ERP Update"
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Message Content *
                  </label>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {smsEstimate.charCount} chars · {smsEstimate.encoding} · {smsEstimate.segmentsPerMessage} SMS seg/recipient
                  </span>
                </div>
                <textarea
                  rows={5}
                  maxLength={1200}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Write your announcement, greeting, or notice in English or Kiswahili..."
                  className="w-full px-3.5 py-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg leading-relaxed"
                />
              </div>
            </div>

            {/* Live Preview */}
            {(title.trim() || message.trim()) && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Live Message Preview
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  {title.trim() || '(Untitled Announcement)'}
                </div>
                <div className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {message.trim() || '(Empty message body)'}
                </div>
              </div>
            )}

            {/* Action Bar */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                {channel === 'in_app' ? (
                  <span>
                    Target:{' '}
                    <strong>
                      {resolvedAudience.broadcastAllTenants
                        ? 'All Shops'
                        : `${resolvedAudience.targetTenantIds.length} Shop(s)`}
                    </strong>
                  </span>
                ) : (
                  <span>
                    Est. SMS units: <strong className="text-slate-900 dark:text-white">{smsEstimate.totalEstimatedUnits}</strong>
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={!canOpenConfirm || sending}
                onClick={() => setShowConfirmModal(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Review & Send Broadcast
              </button>
            </div>

            {lastResult && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span>
                  Last send ({lastResult.logId.slice(0, 12)}):{' '}
                  <strong>{lastResult.sentCount + lastResult.deliveredCount}</strong> delivered/sent ·{' '}
                  <strong>{lastResult.failedCount}</strong> failed
                </span>
                <button
                  type="button"
                  onClick={() => setSubTab('history')}
                  className="text-[#132B67] dark:text-sky-400 font-semibold hover:underline"
                >
                  View in History
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          SUB-TAB 2: BILINGUAL MESSAGE TEMPLATES LIBRARY
         ============================================================ */}
      {subTab === 'templates' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Bilingual Message Templates (English & Kiswahili)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Use built-in system templates or create and manage reusable custom templates for your platform announcements.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openCreateTemplateModal()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Custom Template
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tplSearch}
                onChange={(e) => setTplSearch(e.target.value)}
                placeholder="Search templates..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <select
              value={tplCategoryFilter}
              onChange={(e) => setTplCategoryFilter(e.target.value as PlatformCommTemplateCategory | 'all')}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Categories</option>
              {(Object.keys(TEMPLATE_CATEGORY_LABELS) as PlatformCommTemplateCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {TEMPLATE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
            <select
              value={tplLangFilter}
              onChange={(e) => setTplLangFilter(e.target.value as 'all' | 'en' | 'sw' | 'bilingual')}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Languages</option>
              <option value="en">English (EN)</option>
              <option value="sw">Kiswahili (SW)</option>
              <option value="bilingual">Bilingual</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredTemplates.map((tpl) => (
              <div
                key={tpl.id}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">{tpl.name}</h4>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {TEMPLATE_CATEGORY_LABELS[tpl.category]} · {tpl.language.toUpperCase()} ·{' '}
                    {tpl.isBuiltIn ? 'Built-in Default' : 'Custom Saved'}
                  </div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 pt-1">{tpl.title}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">{tpl.body}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => applyTemplateToComposer(tpl)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg whitespace-nowrap"
                  >
                    <Send className="w-3 h-3" />
                    Use in Composer
                  </button>

                  <div className="flex items-center gap-1.5">
                    {tpl.isBuiltIn ? (
                      <button
                        type="button"
                        onClick={() => openCreateTemplateModal(tpl)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Copy className="w-3 h-3" />
                        Duplicate & Edit
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openCreateTemplateModal(tpl)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTemplate(tpl)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ============================================================
          SUB-TAB 3: COMMUNICATION HISTORY & DELIVERY AUDIT
         ============================================================ */}
      {subTab === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Communication History ({filteredLogs.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Complete delivery ledger of all Super Admin SMS and In-App broadcasts.
              </p>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search title, content, sender, or recipient..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <select
              value={historyChannel}
              onChange={(e) => setHistoryChannel(e.target.value as PlatformCommChannel | 'all')}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Channels</option>
              <option value="sms">SMS Only</option>
              <option value="in_app">In-App Only</option>
              <option value="both">SMS + In-App</option>
            </select>
            <select
              value={historyStatus}
              onChange={(e) => setHistoryStatus(e.target.value as PlatformCommDeliveryStatus | 'all')}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Statuses</option>
              <option value="delivered">Delivered</option>
              <option value="sent">Sent</option>
              <option value="partial">Partial</option>
              <option value="failed">Failed</option>
              <option value="pending">Pending</option>
            </select>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={historyDateFrom}
                onChange={(e) => setHistoryDateFrom(e.target.value)}
                aria-label="From date"
                className="w-1/2 px-2 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
              <input
                type="date"
                value={historyDateTo}
                onChange={(e) => setHistoryDateTo(e.target.value)}
                aria-label="To date"
                className="w-1/2 px-2 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>

          {loadingHistory ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading communication history...</div>
          ) : filteredLogs.length === 0 ? (
            <div className="p-10 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              <div className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                No communication records found
              </div>
              <p className="text-xs text-slate-500">
                Send your first broadcast from the Compose & Send tab to build your communication audit history.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('compose')}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
                Compose Message
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-3">Date & Time</th>
                    <th className="py-2.5 px-3">Title & Message</th>
                    <th className="py-2.5 px-3">Audience</th>
                    <th className="py-2.5 px-3">Channel</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Delivered / Failed</th>
                    <th className="py-2.5 px-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">{log.title}</div>
                        <div className="text-[11px] text-slate-500 truncate">{log.message}</div>
                        <div className="text-[10px] text-slate-400 mt-0.5">By {log.senderEmail}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                          {log.totalRecipients} recipient(s)
                        </div>
                        <div className="text-[11px] text-slate-500">{log.recipientMethodLabel}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap uppercase font-semibold text-[11px] text-slate-700 dark:text-slate-300">
                        {log.channel === 'both' ? 'SMS + In-App' : log.channel === 'in_app' ? 'In-App' : 'SMS'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">{renderStatusText(log.status)}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          {log.sentCount + log.deliveredCount}
                        </span>
                        <span className="text-slate-400"> / </span>
                        <span className={log.failedCount > 0 ? 'text-rose-700 dark:text-rose-400 font-semibold' : 'text-slate-500'}>
                          {log.failedCount}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedLog(log)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#132B67] dark:text-sky-400 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Eye className="w-3 h-3" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          PRE-SEND CONFIRMATION MODAL
         ============================================================ */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Confirm Platform Broadcast
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review message content, recipients, and estimated SMS consumption before dispatching.
                </p>
              </div>
              <button
                type="button"
                disabled={sending}
                onClick={() => setShowConfirmModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs border-y border-slate-200 dark:border-slate-800 py-3 tabular-nums">
              <div>
                <div className="text-slate-500">Selection Method</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {RECIPIENT_METHOD_LABELS[recipientMethod]}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Channel</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {channel === 'both' ? 'SMS + In-App Notifications' : channel === 'sms' ? 'SMS (NextSMS)' : 'In-App Notifications'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Total Recipients</div>
                <div className="font-bold text-[#132B67] dark:text-sky-300 mt-0.5">
                  {resolvedAudience.recipients.length} unique ({resolvedAudience.smsEligibleCount} SMS-ready)
                </div>
              </div>
              <div>
                <div className="text-slate-500">Estimated SMS Units</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {channel === 'in_app'
                    ? '0 (In-App only)'
                    : `${smsEstimate.totalEstimatedUnits} units (${smsEstimate.segmentsPerMessage} seg × ${resolvedAudience.smsEligibleCount})`}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Message Content</div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-1">
                <div className="text-xs font-bold text-slate-900 dark:text-white">{title.trim()}</div>
                <div className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {message.trim()}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Recipients Preview (first {Math.min(12, resolvedAudience.recipients.length)} of {resolvedAudience.recipients.length})
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-[11px]">
                {resolvedAudience.recipients.slice(0, 12).map((r) => (
                  <div key={r.key} className="px-3 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {r.name} {r.tenantName ? `· ${r.tenantName}` : ''}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      {r.normalizedPhone || 'In-App'}
                    </span>
                  </div>
                ))}
                {resolvedAudience.recipients.length > 12 && (
                  <div className="px-3 py-1.5 text-slate-500 text-center">
                    + {resolvedAudience.recipients.length - 12} more recipient(s)
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleConfirmSend()}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
                {sending ? 'Dispatching Broadcast...' : 'Confirm & Send Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          CREATE / EDIT TEMPLATE MODAL
         ============================================================ */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTemplate}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-lg p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingTemplateId ? 'Edit Custom Template' : 'Create Custom Template'}
              </h3>
              <button type="button" onClick={() => setShowTemplateModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Template Name *</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={tplForm.name}
                  onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                  placeholder="e.g. Monthly Renewal Reminder (Swahili)"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Category</label>
                  <select
                    value={tplForm.category}
                    onChange={(e) => setTplForm({ ...tplForm, category: e.target.value as PlatformCommTemplateCategory })}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {(Object.keys(TEMPLATE_CATEGORY_LABELS) as PlatformCommTemplateCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {TEMPLATE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Language</label>
                  <select
                    value={tplForm.language}
                    onChange={(e) => setTplForm({ ...tplForm, language: e.target.value as 'en' | 'sw' | 'bilingual' })}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    <option value="en">English (EN)</option>
                    <option value="sw">Kiswahili (SW)</option>
                    <option value="bilingual">Bilingual (EN + SW)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Message Title *</label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={tplForm.title}
                  onChange={(e) => setTplForm({ ...tplForm, title: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Message Content *</label>
                <textarea
                  rows={5}
                  required
                  maxLength={1200}
                  value={tplForm.body}
                  onChange={(e) => setTplForm({ ...tplForm, body: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingTemplate}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-lg"
              >
                <Check className="w-3.5 h-3.5" />
                {savingTemplate ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================
          HISTORY RECORD DETAIL MODAL
         ============================================================ */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{selectedLog.title}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sent {formatDateTime(selectedLog.createdAt)} · By {selectedLog.senderName} ({selectedLog.senderEmail})
                </p>
              </div>
              <button type="button" onClick={() => setSelectedLog(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-y border-slate-200 dark:border-slate-800 py-3 tabular-nums">
              <div>
                <div className="text-slate-500">Status</div>
                <div className="mt-0.5">{renderStatusText(selectedLog.status)}</div>
              </div>
              <div>
                <div className="text-slate-500">Channel</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5 uppercase">
                  {selectedLog.channel === 'both' ? 'SMS + In-App' : selectedLog.channel}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Succeeded</div>
                <div className="font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {selectedLog.sentCount + selectedLog.deliveredCount}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Failed</div>
                <div className="font-bold text-rose-700 dark:text-rose-400 mt-0.5">{selectedLog.failedCount}</div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Message Body</div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {selectedLog.message}
              </div>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 tabular-nums">
              <div>
                <strong>Audience Method:</strong> {selectedLog.recipientMethodLabel} ({selectedLog.totalRecipients} total ·{' '}
                {selectedLog.smsRecipientCount} SMS · {selectedLog.inAppTenantCount} In-App target(s) ·{' '}
                {selectedLog.estimatedSmsSegments} est. SMS units)
              </div>
              {selectedLog.recipientSamples && selectedLog.recipientSamples.length > 0 && (
                <div>
                  <strong>Recipient Samples:</strong> {selectedLog.recipientSamples.join(', ')}
                </div>
              )}
              {selectedLog.errorSummary && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 mt-2">
                  <strong>Delivery Notes:</strong> {selectedLog.errorSummary}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
