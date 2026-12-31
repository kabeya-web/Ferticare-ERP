import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BellRing,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Languages,
  Link2,
  MessageSquare,
  Pause,
  Phone,
  Pill,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { FollowUpApprovalPopup, type ApprovalQueueItem } from '../components/FollowUpApprovalPopup';
import {
  FollowUpActionPicker,
  FollowUpActionWorkflowModal,
} from '../components/FollowUpActionWorkflow';
import {
  FollowUpSmsComposerModal,
  type QuickSmsContact,
} from '../components/FollowUpSmsComposerModal';
import {
  MoveToCustomerModal,
  type MoveToCustomerTarget,
} from '../components/MoveToCustomerModal';
import { useLanguage } from '../contexts/LanguageContext';
import { safeFetchJson } from '../lib/apiClient';
import { auth, formatUserError } from '../lib/firebase';
import {
  FOLLOW_UP_ACTION_BY_CODE,
  getFollowUpActionLabel,
  isValidFollowUpActionCode,
  matchPredefinedActionCode,
  PREDEFINED_FOLLOW_UP_ACTIONS,
  resolveFollowUpAction,
} from '../lib/followUpActions';
import {
  createDosageFollowUp,
  createFollowUp,
  deleteDosageFollowUp,
  findCustomerByNormalizedPhone,
  listDosageFollowUps,
  listNoPurchaseFollowUps,
  logCommunication,
  logFollowUpContact,
  saveDosageReminderSettings,
  updateDosageFollowUpPlan,
  updateDosageReminderEvent,
  updateFollowUpStatus,
  upsertNoPurchaseFollowUp,
} from '../lib/firestoreService';
import {
  computeDosageMilestones,
  computeFollowUpCategoryStats,
  detectNonPurchasingCustomers72h,
  generateDosageRemindersFromStartDate,
  getActionableDosageReminders,
  getDueDosageReminders,
  getFollowUpEffectivePriorityWeight,
  getNormalizedDosageReminders,
  matchesFollowUpCategory,
  resolveFollowUpEffectiveStatus,
  type FollowUpCategoryKey,
} from '../lib/followUpEngine';
import {
  formatDate,
  formatDateTime,
  todayIsoDate,
} from '../lib/format';
import { isSupplementShopTenant } from '../lib/industryModules';
import type {
  Customer,
  Debt,
  DosageFollowUp,
  DosageMilestoneKey,
  DosageReminderEvent,
  DosageScheduleType,
  Employee,
  FollowUpActionCode,
  FollowUpItem,
  FollowUpLanguage,
  FollowUpStatus,
  NoPurchaseFollowUp,
  Product,
  Sale,
  SmsConfig,
  Tenant,
  TenantSettings,
} from '../types/erp';

interface FollowUpsViewProps {
  tenant: Tenant;
  settings?: TenantSettings | null;
  customers: Customer[];
  sales: Sale[];
  debts?: Debt[];
  products?: Product[];
  employees?: Employee[];
  smsConfig?: SmsConfig | null;
  followUps: FollowUpItem[];
  dosageFollowUps?: DosageFollowUp[];
  noPurchaseFollowUps?: NoPurchaseFollowUp[];
  canWrite: boolean;
  isOwner?: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
  onOpenCustomers?: () => void;
}

interface AiSuggestion {
  customerId: string;
  customerName: string;
  customerPhone: string;
  dueDate: string;
  reason: string;
  recommendedAction: string;
  recommendedActionCode?: FollowUpActionCode;
}

type StatusFilter = FollowUpCategoryKey;
type FollowUpSortKey = 'priority' | 'due_asc' | 'due_desc' | 'name_asc';

export function FollowUpsView({
  tenant,
  settings = null,
  customers,
  sales,
  debts = [],
  products = [],
  employees = [],
  smsConfig = null,
  followUps,
  dosageFollowUps: dosageProp,
  noPurchaseFollowUps: noPurchaseProp,
  canWrite,
  isOwner = false,
  readOnlyReason,
  onRefresh,
  onOpenCustomers,
}: FollowUpsViewProps) {
  const { language, pick } = useLanguage();
  const isSupplementShop = isSupplementShopTenant(tenant);
  const recordsTopRef = useRef<HTMLDivElement | null>(null);
  const [activeSection, setActiveSection] = useState<'general' | 'dosage' | 'no_purchase_72h'>('general');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [sortBy, setSortBy] = useState<FollowUpSortKey>('priority');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [pageSize, setPageSize] = useState<number>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [showNewDosageModal, setShowNewDosageModal] = useState(false);
  const [approvalQueue, setApprovalQueue] = useState<ApprovalQueueItem[]>([]);
  const [logModalItem, setLogModalItem] = useState<FollowUpItem | null>(null);
  const [rescheduleItem, setRescheduleItem] = useState<FollowUpItem | null>(null);
  const [detailItem, setDetailItem] = useState<(FollowUpItem & { effectiveStatus: FollowUpStatus }) | null>(null);
  const [reassignItem, setReassignItem] = useState<FollowUpItem | null>(null);
  const [reassignUid, setReassignUid] = useState('');
  const [reassignName, setReassignName] = useState('');
  const [newDueDate, setNewDueDate] = useState(todayIsoDate());
  const [newScheduledTime, setNewScheduledTime] = useState('');
  const [activeWorkflow, setActiveWorkflow] = useState<{
    item: FollowUpItem;
    actionCode: FollowUpActionCode;
  } | null>(null);
  const [smsComposerContact, setSmsComposerContact] = useState<QuickSmsContact | null>(null);
  const [moveToCustomerTarget, setMoveToCustomerTarget] = useState<MoveToCustomerTarget | null>(null);

  // Local fallback state if parent hasn't supplied dosage/72h arrays
  const [localDosageList, setLocalDosageList] = useState<DosageFollowUp[]>([]);
  const [localNoPurchaseList, setLocalNoPurchaseList] = useState<NoPurchaseFollowUp[]>([]);

  useEffect(() => {
    if (dosageProp !== undefined && noPurchaseProp !== undefined) return;
    let active = true;
    Promise.all([
      dosageProp === undefined ? listDosageFollowUps(tenant.id) : Promise.resolve(dosageProp),
      noPurchaseProp === undefined ? listNoPurchaseFollowUps(tenant.id) : Promise.resolve(noPurchaseProp),
    ])
      .then(([dList, npList]) => {
        if (!active) return;
        setLocalDosageList(dList);
        setLocalNoPurchaseList(npList);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [tenant.id, dosageProp, noPurchaseProp]);

  const dosageFollowUps = dosageProp !== undefined ? dosageProp : localDosageList;
  const noPurchaseFollowUps = noPurchaseProp !== undefined ? noPurchaseProp : localNoPurchaseList;

  const refreshAll = async () => {
    if (dosageProp === undefined || noPurchaseProp === undefined) {
      const [dList, npList] = await Promise.all([
        listDosageFollowUps(tenant.id),
        listNoPurchaseFollowUps(tenant.id),
      ]);
      setLocalDosageList(dList);
      setLocalNoPurchaseList(npList);
    }
    await onRefresh();
  };

  // New Patient Dosage Follow-up form
  const [dosageCustomerId, setDosageCustomerId] = useState('');
  const [dosagePatientName, setDosagePatientName] = useState('');
  const [dosagePhone, setDosagePhone] = useState('');
  const [dosageProductId, setDosageProductId] = useState('');
  const [dosageProductName, setDosageProductName] = useState('');
  const [dosageDate, setDosageDate] = useState(todayIsoDate());
  const [dosageNotes, setDosageNotes] = useState('');
  const [dosageStaff, setDosageStaff] = useState(auth.currentUser?.displayName || auth.currentUser?.email || '');
  const [dosageChannel, setDosageChannel] = useState<'whatsapp' | 'sms' | 'call'>('sms');
  const [dosageConsent, setDosageConsent] = useState(true);
  const [dosageLang, setDosageLang] = useState<FollowUpLanguage>(
    settings?.dosageDefaultLanguage || (language === 'en' ? 'en' : 'sw')
  );
  const [dosageScheduleType, setDosageScheduleType] = useState<DosageScheduleType>('milestones_10_20_30');
  const [dosageIntervalDays, setDosageIntervalDays] = useState('10');
  const [dosageCustomDaysInput, setDosageCustomDaysInput] = useState('10, 20, 30');
  const [dosageRecurring, setDosageRecurring] = useState(false);
  const [dosageMaxCycles, setDosageMaxCycles] = useState('3');
  const [dosageScheduleApproved, setDosageScheduleApproved] = useState(true);

  // Supplement Shop Mode A (Automatic) vs Mode B (Admin Approval) + Reschedule modal
  const [dosageMode, setDosageMode] = useState<'admin_approval' | 'automatic'>(
    settings?.dosageReminderMode || 'admin_approval'
  );
  const [dosageDefaultLangSetting, setDosageDefaultLangSetting] = useState<FollowUpLanguage>(
    settings?.dosageDefaultLanguage || 'sw'
  );
  const [savingMode, setSavingMode] = useState(false);
  const [autoDispatching, setAutoDispatching] = useState(false);
  const autoDispatchKeyRef = useRef<string>('');
  const [rescheduleDosageTarget, setRescheduleDosageTarget] = useState<DosageFollowUp | null>(null);
  const [rescheduleStartDate, setRescheduleStartDate] = useState(todayIsoDate());

  useEffect(() => {
    if (settings?.dosageReminderMode) {
      setDosageMode(settings.dosageReminderMode);
    }
    if (settings?.dosageDefaultLanguage) {
      setDosageDefaultLangSetting(settings.dosageDefaultLanguage);
    }
  }, [settings?.dosageReminderMode, settings?.dosageDefaultLanguage]);

  // New general follow-up form
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [dueDate, setDueDate] = useState(todayIsoDate());
  const [scheduledTime, setScheduledTime] = useState('');
  const [reason, setReason] = useState('');
  const [recommendedActionCode, setRecommendedActionCode] = useState<FollowUpActionCode>('call_customer');
  const [customerNotes, setCustomerNotes] = useState('');

  // Log contact form
  const [contactMethod, setContactMethod] = useState<'call' | 'whatsapp' | 'sms' | 'in_person'>('call');
  const [contactNotes, setContactNotes] = useState('');
  const [contactOutcome, setContactOutcome] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [nextStatus, setNextStatus] = useState<FollowUpStatus>('contacted');

  // Msaidizi AI suggestions
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<AiSuggestion[]>([]);
  const [addedAiIds, setAddedAiIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const today = todayIsoDate();

  // Due dosage reminders (supports both legacy 10/20/30 milestones and Supplement Shop configurable schedules)
  const dueDosageReminders = useMemo(
    () => getDueDosageReminders(dosageFollowUps, today),
    [dosageFollowUps, today]
  );

  const actionableSupplementReminders = useMemo(
    () =>
      isSupplementShop
        ? getActionableDosageReminders(dosageFollowUps, tenant.name, today)
        : [],
    [isSupplementShop, dosageFollowUps, tenant.name, today]
  );

  const autoEligibleReminders = useMemo(
    () =>
      actionableSupplementReminders.filter(
        (r) =>
          r.dosage.consentGiven !== false &&
          r.dosage.scheduleApproved !== false &&
          Boolean(r.dosage.phone?.trim()) &&
          r.reminder.status !== 'approved_sent' &&
          r.reminder.status !== 'completed' &&
          r.reminder.status !== 'cancelled' &&
          r.reminder.status !== 'paused'
      ),
    [actionableSupplementReminders]
  );

  const parseCustomDays = (raw: string): number[] =>
    Array.from(
      new Set(
        raw
          .split(/[,\s]+/)
          .map((s) => Math.round(Number(s.trim())))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)
      )
    )
      .sort((a, b) => a - b)
      .slice(0, 12);

  const dosageSchedulePreview = useMemo(() => {
    if (!isSupplementShop || !dosageDate) return [];
    const parsedInterval = Math.max(1, Math.min(180, Math.round(Number(dosageIntervalDays) || 10)));
    const parsedCustom = parseCustomDays(dosageCustomDaysInput);
    return generateDosageRemindersFromStartDate({
      firstMedicineDate: dosageDate,
      patientName: dosagePatientName.trim() || 'Mteja / Patient',
      productName: dosageProductName.trim() || 'Supplement',
      shopName: tenant.name,
      lang: dosageLang,
      scheduleType: dosageScheduleType,
      intervalDays: parsedInterval,
      customMilestoneDays: parsedCustom.length > 0 ? parsedCustom : [10, 20, 30],
      recurring: dosageRecurring,
      maxCycles: Math.max(1, Math.min(12, Math.round(Number(dosageMaxCycles) || 3))),
      currentCycle: 1,
      planStatus: 'active',
      todayIso: today,
    });
  }, [
    isSupplementShop,
    dosageDate,
    dosagePatientName,
    dosageProductName,
    tenant.name,
    dosageLang,
    dosageScheduleType,
    dosageIntervalDays,
    dosageCustomDaysInput,
    dosageRecurring,
    dosageMaxCycles,
    today,
  ]);

  const handleSaveDosageMode = async (
    nextMode: 'admin_approval' | 'automatic',
    nextDefaultLang: FollowUpLanguage = dosageDefaultLangSetting
  ) => {
    if (!isSupplementShop || !isOwner) return;
    setSavingMode(true);
    try {
      await saveDosageReminderSettings(tenant.id, settings, nextMode, nextDefaultLang);
      setDosageMode(nextMode);
      setDosageDefaultLangSetting(nextDefaultLang);
      setBanner({
        type: 'success',
        text:
          nextMode === 'automatic'
            ? 'Mode A enabled: Approved & consented due dosage reminders will be dispatched automatically via NextSMS.'
            : 'Mode B enabled: All due dosage reminders will queue for human review and approval before sending.',
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to update dosage reminder mode.'),
      });
    } finally {
      setSavingMode(false);
    }
  };

  const runAutomaticDosageDispatch = async (silentIfEmpty = false) => {
    if (!isSupplementShop || dosageMode !== 'automatic' || !canWrite || autoDispatching) return;
    if (autoEligibleReminders.length === 0) {
      if (!silentIfEmpty) {
        setBanner({
          type: 'success',
          text: 'No due consented & approved dosage reminders pending automatic dispatch.',
        });
      }
      return;
    }
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (!token) return;
    setAutoDispatching(true);
    try {
      const payloadItems = autoEligibleReminders.map((entry) => ({
        dosageId: entry.dosage.id,
        eventKey: entry.reminder.eventKey,
        customerId: entry.dosage.customerId || '',
        patientName: entry.dosage.patientName,
        phone: entry.dosage.phone,
        productName: entry.dosage.productName,
        dueDate: entry.reminder.dueDate,
        language: entry.reminder.language || entry.dosage.preferredLanguage || dosageDefaultLangSetting,
        message: entry.reminder.messageBody,
        consentGiven: entry.dosage.consentGiven !== false,
        scheduleApproved: entry.dosage.scheduleApproved !== false,
      }));

      const res = await safeFetchJson<{
        ok?: boolean;
        sentCount?: number;
        failedCount?: number;
        skippedCount?: number;
        results?: Array<{
          dosageId: string;
          eventKey: string;
          status: 'sent' | 'failed' | 'skipped';
          reason?: string;
        }>;
      }>('/api/dosage/auto-dispatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          items: payloadItems,
        }),
      });

      const results = res.data?.results || [];
      let updatedCount = 0;
      const nowIso = new Date().toISOString();
      for (const r of results) {
        const match = autoEligibleReminders.find(
          (e) => e.dosage.id === r.dosageId && e.reminder.eventKey === r.eventKey
        );
        if (!match) continue;
        if (r.status === 'sent') {
          await updateDosageReminderEvent(tenant.id, tenant.name, match.dosage, r.eventKey, {
            status: 'approved_sent',
            channel: 'sms',
            autoSent: true,
            approvedByUid: match.dosage.scheduleApprovedByUid || auth.currentUser?.uid || '',
            approvedByName: match.dosage.scheduleApprovedByName || 'Auto-Dispatch (Approved Schedule)',
            approvedAt: match.dosage.scheduleApprovedAtIso || nowIso,
            sentAt: nowIso,
            deliveryStatus: 'sent',
          });
          await logCommunication(tenant.id, {
            customerId: match.dosage.customerId || '',
            customerName: match.dosage.patientName,
            customerPhone: match.dosage.phone,
            channel: 'sms',
            category: 'follow_up',
            message: match.reminder.messageBody,
            status: 'sent',
          }).catch(() => {});
          updatedCount += 1;
        } else if (r.status === 'failed') {
          await updateDosageReminderEvent(tenant.id, tenant.name, match.dosage, r.eventKey, {
            deliveryStatus: 'failed',
            deliveryError: r.reason || 'NextSMS send failed',
          }).catch(() => {});
        }
      }

      if (updatedCount > 0 || !silentIfEmpty) {
        setBanner({
          type: (res.data?.failedCount || 0) > 0 && updatedCount === 0 ? 'error' : 'success',
          text: `Automatic NextSMS dispatch finished: ${updatedCount} sent, ${res.data?.failedCount || 0} failed, ${res.data?.skippedCount || 0} skipped.`,
        });
      }
      if (updatedCount > 0) {
        await refreshAll();
      }
    } catch (err) {
      if (!silentIfEmpty) {
        setBanner({
          type: 'error',
          text: formatUserError(err, 'Automatic NextSMS dosage dispatch failed.'),
        });
      }
    } finally {
      setAutoDispatching(false);
    }
  };

  // Trigger idempotent automatic dispatch once per unique due-item set when Mode A is active
  useEffect(() => {
    if (!isSupplementShop || dosageMode !== 'automatic' || !canWrite) return;
    if (!smsConfig?.sendingEnabled || (!smsConfig?.hasToken && !smsConfig?.usePlatformService)) return;
    if (autoEligibleReminders.length === 0) return;
    const signature = autoEligibleReminders
      .map((r) => `${r.dosage.id}:${r.reminder.eventKey}`)
      .sort()
      .join('|');
    if (!signature || autoDispatchKeyRef.current === signature) return;
    autoDispatchKeyRef.current = signature;
    void runAutomaticDosageDispatch(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSupplementShop, dosageMode, canWrite, smsConfig?.sendingEnabled, smsConfig?.hasToken, smsConfig?.usePlatformService, autoEligibleReminders]);

  // Separate 72-hour non-purchasing registered customers
  const nonPurchasing72h = useMemo(
    () =>
      detectNonPurchasingCustomers72h(
        customers,
        sales,
        noPurchaseFollowUps,
        tenant.name,
        language
      ),
    [customers, sales, noPurchaseFollowUps, tenant.name, language]
  );

  const openDosageMilestoneApproval = (
    dosage: DosageFollowUp,
    milestoneKey: DosageMilestoneKey
  ) => {
    const m = dosage.milestones?.[milestoneKey];
    if (!m) return;
    const dayNum = milestoneKey === 'day_10' ? 10 : milestoneKey === 'day_20' ? 20 : 30;
    setApprovalQueue([
      {
        kind: 'dosage',
        id: `${dosage.id}_${milestoneKey}`,
        dosage,
        milestoneKey,
        eventKey: `cycle1_day${dayNum}`,
        dayOffset: dayNum,
        cycleNumber: 1,
        customerId: dosage.customerId,
        recipientName: dosage.patientName,
        phone: dosage.phone,
        productName: dosage.productName,
        dueDate: m.dueDate,
        consentGiven: dosage.consentGiven !== false,
        preferredChannel: dosage.preferredChannel || 'whatsapp',
        preferredLanguage: m.language || dosage.preferredLanguage || dosageDefaultLangSetting,
        defaultMessage: m.messageBody,
      },
    ]);
  };

  const openDosageReminderApproval = (
    dosage: DosageFollowUp,
    reminder: DosageReminderEvent
  ) => {
    const legacyKey: DosageMilestoneKey | undefined =
      reminder.eventKey === 'cycle1_day10'
        ? 'day_10'
        : reminder.eventKey === 'cycle1_day20'
          ? 'day_20'
          : reminder.eventKey === 'cycle1_day30'
            ? 'day_30'
            : undefined;
    setApprovalQueue([
      {
        kind: 'dosage',
        id: `${dosage.id}_${reminder.eventKey}`,
        dosage,
        milestoneKey: legacyKey,
        eventKey: reminder.eventKey,
        dayOffset: reminder.dayOffset,
        cycleNumber: reminder.cycleNumber,
        customerId: dosage.customerId,
        recipientName: dosage.patientName,
        phone: dosage.phone,
        productName: dosage.productName,
        dueDate: reminder.dueDate,
        consentGiven: dosage.consentGiven !== false,
        preferredChannel: dosage.preferredChannel || 'sms',
        preferredLanguage: reminder.language || dosage.preferredLanguage || dosageDefaultLangSetting,
        defaultMessage: reminder.messageBody,
      },
    ]);
  };

  const openAllDueApprovals = () => {
    const dosageItems: ApprovalQueueItem[] = isSupplementShop
      ? actionableSupplementReminders.map((r) => ({
          kind: 'dosage',
          id: `${r.dosage.id}_${r.reminder.eventKey}`,
          dosage: r.dosage,
          milestoneKey:
            r.reminder.eventKey === 'cycle1_day10'
              ? 'day_10'
              : r.reminder.eventKey === 'cycle1_day20'
                ? 'day_20'
                : r.reminder.eventKey === 'cycle1_day30'
                  ? 'day_30'
                  : undefined,
          eventKey: r.reminder.eventKey,
          dayOffset: r.reminder.dayOffset,
          cycleNumber: r.reminder.cycleNumber,
          customerId: r.dosage.customerId,
          recipientName: r.dosage.patientName,
          phone: r.dosage.phone,
          productName: r.dosage.productName,
          dueDate: r.reminder.dueDate,
          consentGiven: r.dosage.consentGiven !== false,
          preferredChannel: r.dosage.preferredChannel || 'sms',
          preferredLanguage: r.reminder.language || r.dosage.preferredLanguage || dosageDefaultLangSetting,
          defaultMessage: r.reminder.messageBody,
        }))
      : dueDosageReminders.map((r) => ({
          kind: 'dosage',
          id: `${r.dosageId}_${r.milestoneKey}`,
          dosage: r.dosage,
          milestoneKey: r.milestoneKey,
          customerId: r.dosage.customerId,
          recipientName: r.dosage.patientName,
          phone: r.dosage.phone,
          productName: r.dosage.productName,
          dueDate: r.dueDate,
          consentGiven: r.dosage.consentGiven !== false,
          preferredChannel: r.dosage.preferredChannel || 'whatsapp',
          defaultMessage: r.milestone.messageBody,
        }));
    const npItems: ApprovalQueueItem[] = nonPurchasing72h.map((c) => ({
      kind: 'no_purchase_72h',
      id: `np_${c.customer.id}`,
      customerId: c.customer.id,
      recipientName: c.customer.fullName,
      phone: c.customer.phone,
      registeredAt: c.registeredAtIso,
      dueAt: c.dueAtIso,
      hoursSinceRegistration: c.hoursSinceRegistration,
      consentGiven: !c.customer.optOutMarketing,
      defaultMessage: c.defaultMessage,
    }));
    setApprovalQueue([...dosageItems, ...npItems]);
  };

  const handlePlanAction = async (
    dosage: DosageFollowUp,
    updates: Parameters<typeof updateDosageFollowUpPlan>[3],
    successText: string
  ) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateDosageFollowUpPlan(tenant.id, tenant.name, dosage, updates);
      setBanner({ type: 'success', text: successText });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to update dosage plan.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDosage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const cust = customers.find((c) => c.id === dosageCustomerId);
    const patientName = (cust?.fullName || dosagePatientName).trim();
    const phone = (cust?.phone || dosagePhone).trim();
    const prod = products.find((p) => p.id === dosageProductId);
    const productName = (prod?.name || dosageProductName).trim();
    if (!patientName || !phone || !productName || !dosageDate) {
      setBanner({
        type: 'error',
        text: 'Patient name, phone number, product/dosage name, and start date are required.',
      });
      return;
    }

    setSaving(true);
    try {
      const chosenLang: FollowUpLanguage = isSupplementShop
        ? dosageLang
        : language === 'en'
          ? 'en'
          : 'sw';
      const parsedInterval = Math.max(1, Math.min(180, Math.round(Number(dosageIntervalDays) || 10)));
      const parsedCustomDays = parseCustomDays(dosageCustomDaysInput);
      const parsedCycles = Math.max(1, Math.min(12, Math.round(Number(dosageMaxCycles) || 3)));
      const milestones = computeDosageMilestones(
        dosageDate,
        patientName,
        productName,
        tenant.name,
        chosenLang
      );
      await createDosageFollowUp(tenant.id, tenant.name, {
        customerId: cust?.id || '',
        patientName,
        phone,
        productId: prod?.id || '',
        productName,
        dosageDate,
        firstMedicineDate: dosageDate,
        notes: dosageNotes.trim(),
        responsibleStaffName: dosageStaff.trim() || auth.currentUser?.email || 'Staff',
        preferredChannel: dosageChannel,
        consentGiven: dosageConsent,
        lang: chosenLang,
        preferredLanguage: chosenLang,
        scheduleType: isSupplementShop ? dosageScheduleType : 'milestones_10_20_30',
        intervalDays: isSupplementShop && dosageScheduleType === 'custom_interval' ? parsedInterval : undefined,
        customMilestoneDays:
          isSupplementShop && dosageScheduleType === 'custom_days' && parsedCustomDays.length > 0
            ? parsedCustomDays
            : undefined,
        recurring: isSupplementShop ? dosageRecurring : false,
        maxCycles: isSupplementShop && dosageRecurring ? parsedCycles : 1,
        scheduleApproved: isSupplementShop ? dosageScheduleApproved : true,
      });
      setShowNewDosageModal(false);
      setDosageCustomerId('');
      setDosagePatientName('');
      setDosagePhone('');
      setDosageProductId('');
      setDosageProductName('');
      setDosageNotes('');
      setDosageConsent(true);
      setDosageRecurring(false);
      setDosageScheduleType('milestones_10_20_30');
      setBanner({
        type: 'success',
        text: isSupplementShop
          ? `Scheduled ${chosenLang === 'sw' ? 'Swahili' : 'English'} dosage reminders for ${patientName} starting ${dosageDate} (${dosageMode === 'automatic' ? 'Mode A: Automatic NextSMS' : 'Mode B: Admin Approval Queue'}).`
          : `Scheduled Day 10 (${milestones.day_10.dueDate}), Day 20 (${milestones.day_20.dueDate}), and Day 30 (${milestones.day_30.dueDate}) dosage reminders for ${patientName}. Messages require human approval before sending.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to create dosage follow-up.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDismiss72hCandidate = async (candidate: (typeof nonPurchasing72h)[number]) => {
    if (!canWrite) return;
    const user = auth.currentUser;
    if (!user) return;
    setSaving(true);
    try {
      await upsertNoPurchaseFollowUp(tenant.id, {
        customerId: candidate.customer.id,
        customerName: candidate.customer.fullName,
        phone: candidate.customer.phone,
        registeredAt: candidate.registeredAtIso,
        dueAt: candidate.dueAtIso,
        status: 'dismissed',
        messageBody: candidate.defaultMessage,
        channel: 'whatsapp',
        approvedByUid: user.uid,
        approvedByName: user.displayName || user.email || 'Staff',
        handledAt: new Date().toISOString(),
      });
      setBanner({
        type: 'success',
        text: `Dismissed 72-hour follow-up for ${candidate.customer.fullName}. They will not receive duplicate reminders.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to dismiss follow-up.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDosage = async (item: DosageFollowUp) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await deleteDosageFollowUp(tenant.id, item.id);
      setBanner({
        type: 'success',
        text: `Removed dosage follow-up record for ${item.patientName}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to delete dosage follow-up.'),
      });
    } finally {
      setSaving(false);
    }
  };

  // Canonical effective status computation (Overdue -> Due today -> Upcoming -> Interested -> Contacted -> Outcome statuses)
  const enrichedFollowUps = useMemo(() => {
    return followUps
      .map((f) => ({
        ...f,
        effectiveStatus: resolveFollowUpEffectiveStatus(f, today),
      }))
      .sort(
        (a, b) =>
          getFollowUpEffectivePriorityWeight(a.effectiveStatus) -
            getFollowUpEffectivePriorityWeight(b.effectiveStatus) ||
          (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99') ||
          a.customerName.localeCompare(b.customerName)
      );
  }, [followUps, today]);

  // Live dynamically computed counts for ALL 10 categories directly from Firestore records
  const counts = useMemo(
    () => computeFollowUpCategoryStats(followUps, today),
    [followUps, today]
  );

  // Active staff assignable options (Shop Owner + active employees)
  const assignableStaff = useMemo(() => {
    const list: Array<{ uid: string; name: string; roleLabel: string }> = [];
    if (tenant.ownerId) {
      list.push({
        uid: tenant.ownerId,
        name: tenant.ownerEmail || 'Shop Owner',
        roleLabel: 'Shop Owner',
      });
    }
    for (const emp of employees) {
      if (!emp.isActive) continue;
      const empUid = emp.userId || emp.id;
      if (!empUid || list.some((x) => x.uid === empUid)) continue;
      list.push({
        uid: empUid,
        name: emp.fullName || emp.email || 'Staff Member',
        roleLabel: emp.customRoleName || emp.role || 'Staff',
      });
    }
    return list;
  }, [employees, tenant.ownerId, tenant.ownerEmail]);

  const assigneeNamesInRecords = useMemo(() => {
    const names = new Set<string>();
    for (const f of enrichedFollowUps) {
      if (f.assignedToName && f.assignedToName.trim()) {
        names.add(f.assignedToName.trim());
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [enrichedFollowUps]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = enrichedFollowUps.filter((f) => {
      if (!matchesFollowUpCategory(f.effectiveStatus, statusFilter)) {
        return false;
      }
      if (assigneeFilter === '__unassigned__') {
        if ((f.assignedToName || '').trim()) return false;
      } else if (assigneeFilter !== 'all') {
        if ((f.assignedToName || '').trim() !== assigneeFilter) return false;
      }
      if (!q) return true;
      return (
        f.customerName.toLowerCase().includes(q) ||
        (f.customerPhone || '').toLowerCase().includes(q) ||
        (f.reason || '').toLowerCase().includes(q) ||
        (f.assignedToName || '').toLowerCase().includes(q) ||
        (f.customerNotes || '').toLowerCase().includes(q)
      );
    });

    if (sortBy === 'priority') return matched;
    return [...matched].sort((a, b) => {
      if (sortBy === 'due_asc') {
        return (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99') || a.customerName.localeCompare(b.customerName);
      }
      if (sortBy === 'due_desc') {
        return (b.dueDate || '0000-00-00').localeCompare(a.dueDate || '0000-00-00') || a.customerName.localeCompare(b.customerName);
      }
      return a.customerName.localeCompare(b.customerName);
    });
  }, [enrichedFollowUps, statusFilter, assigneeFilter, searchQuery, sortBy]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, assigneeFilter, searchQuery, sortBy, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedItems = useMemo(() => {
    if (pageSize >= 9999) return filteredItems;
    const start = (safePage - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, safePage, pageSize]);

  const handleSelectCategory = (cat: FollowUpCategoryKey) => {
    setStatusFilter(cat);
    setActiveSection('general');
    setCurrentPage(1);
    recordsTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filteredDosageFollowUps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return dosageFollowUps;
    return dosageFollowUps.filter(
      (d) =>
        d.patientName.toLowerCase().includes(q) ||
        (d.phone || '').toLowerCase().includes(q) ||
        (d.productName || '').toLowerCase().includes(q)
    );
  }, [dosageFollowUps, searchQuery]);

  const filteredNonPurchasing72h = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return nonPurchasing72h;
    return nonPurchasing72h.filter(
      (c) =>
        c.customer.fullName.toLowerCase().includes(q) ||
        (c.customer.phone || '').toLowerCase().includes(q)
    );
  }, [nonPurchasing72h, searchQuery]);

  const getCustomerPurchaseContext = (customerId: string) => {
    const custSales = sales.filter((s) => s.customerId === customerId && s.status !== 'cancelled');
    const lastSale = custSales[0];
    return {
      lastVisitDate: lastSale?.saleDate || '',
      summary: lastSale
        ? lastSale.items.map((i) => `${i.name} ×${i.qty}`).slice(0, 3).join(', ')
        : '',
    };
  };

  const handleAskMsaidizi = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setLoadingAi(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{
        summary?: string;
        suggestions?: AiSuggestion[];
        error?: string;
      }>('/api/ai/follow-up-suggestions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ tenantId: tenant.id }),
      });
      if (!res.ok) {
        setBanner({ type: 'error', text: res.error || res.data?.error || 'Could not load Msaidizi suggestions.' });
        return;
      }
      setAiSummary(res.data?.summary || 'Msaidizi analyzed your customer care records.');
      setAiSuggestions(Array.isArray(res.data?.suggestions) ? res.data.suggestions : []);
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'AI request failed.') });
    } finally {
      setLoadingAi(false);
    }
  };

  const handleAddAiSuggestion = async (s: AiSuggestion) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      const ctx = getCustomerPurchaseContext(s.customerId);
      const resolvedCode: FollowUpActionCode =
        s.recommendedActionCode && isValidFollowUpActionCode(s.recommendedActionCode)
          ? s.recommendedActionCode
          : matchPredefinedActionCode(s.recommendedAction) || 'call_customer';
      await createFollowUp(tenant.id, {
        customerId: s.customerId,
        customerName: s.customerName,
        customerPhone: s.customerPhone,
        dueDate: s.dueDate || today,
        reason: s.reason,
        recommendedAction: getFollowUpActionLabel(resolvedCode),
        recommendedActionCode: resolvedCode,
        lastVisitDate: ctx.lastVisitDate,
        previousPurchasesSummary: ctx.summary,
      });
      setAddedAiIds((prev) => [...prev, s.customerId]);
      setBanner({ type: 'success', text: `Added follow-up for ${s.customerName} to your board.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'Failed to add follow-up.') });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const cust = customers.find((c) => c.id === selectedCustomerId);
    const name = cust?.fullName || manualName.trim();
    const phone = cust?.phone || manualPhone.trim();
    if (!name || !reason.trim()) {
      setBanner({ type: 'error', text: 'Customer name and follow-up reason are required.' });
      return;
    }
    if (!isValidFollowUpActionCode(recommendedActionCode)) {
      setBanner({ type: 'error', text: 'Select one of the 10 predefined recommendation actions.' });
      return;
    }

    setSaving(true);
    try {
      const ctx = cust ? getCustomerPurchaseContext(cust.id) : { lastVisitDate: '', summary: '' };
      await createFollowUp(tenant.id, {
        customerId: cust?.id || '',
        customerName: name,
        customerPhone: phone,
        dueDate: dueDate || today,
        scheduledTime: scheduledTime.trim(),
        reason: reason.trim(),
        recommendedAction: getFollowUpActionLabel(recommendedActionCode),
        recommendedActionCode,
        lastVisitDate: ctx.lastVisitDate,
        previousPurchasesSummary: ctx.summary,
        customerNotes: customerNotes.trim() || cust?.notes || '',
      });
      setShowNewModal(false);
      setSelectedCustomerId('');
      setManualName('');
      setManualPhone('');
      setReason('');
      setScheduledTime('');
      setRecommendedActionCode('call_customer');
      setCustomerNotes('');
      setBanner({ type: 'success', text: `Scheduled follow-up for ${name}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'Failed to create follow-up.') });
    } finally {
      setSaving(false);
    }
  };

  const handleChangeCardAction = async (item: FollowUpItem, newCode: FollowUpActionCode) => {
    if (!canWrite || !isValidFollowUpActionCode(newCode)) return;
    setSaving(true);
    setBanner(null);
    try {
      const resolvedBefore = resolveFollowUpAction(item);
      await updateFollowUpStatus(tenant.id, item.id, {
        recommendedActionCode: newCode,
        preserveLegacyAction: resolvedBefore.isLegacy ? resolvedBefore.legacyText : undefined,
      });
      setBanner({
        type: 'success',
        text: `Updated recommended action for ${item.customerName} to "${getFollowUpActionLabel(newCode)}".`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: formatUserError(err, 'Failed to update recommended action.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLogContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !logModalItem) return;
    if (!contactNotes.trim()) return;
    setSaving(true);
    try {
      await logFollowUpContact(tenant.id, logModalItem, {
        method: contactMethod,
        notes: contactNotes.trim(),
        outcome: contactOutcome.trim() || 'Contact logged',
        nextFollowUpDate,
        nextStatus,
      });
      setLogModalItem(null);
      setContactNotes('');
      setContactOutcome('');
      setNextFollowUpDate('');
      setBanner({ type: 'success', text: `Logged care contact for ${logModalItem.customerName}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'Failed to log contact.') });
    } finally {
      setSaving(false);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !rescheduleItem || !newDueDate) return;
    setSaving(true);
    try {
      const nextSt: FollowUpStatus =
        newDueDate < today ? 'overdue' : newDueDate === today ? 'due_today' : 'upcoming';
      await updateFollowUpStatus(tenant.id, rescheduleItem.id, {
        dueDate: newDueDate,
        scheduledTime: newScheduledTime.trim(),
        status: nextSt,
        recommendedActionCode: 'schedule_follow_up',
      });
      setRescheduleItem(null);
      setNewScheduledTime('');
      setBanner({
        type: 'success',
        text: `Rescheduled ${rescheduleItem.customerName} to ${formatDate(newDueDate)}${newScheduledTime ? ` at ${newScheduledTime}` : ''}.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'Failed to reschedule.') });
    } finally {
      setSaving(false);
    }
  };

  const handleReassignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !reassignItem) return;
    setSaving(true);
    try {
      await updateFollowUpStatus(tenant.id, reassignItem.id, {
        assignedToUid: reassignUid,
        assignedToName: reassignName.trim(),
      });
      setReassignItem(null);
      setBanner({
        type: 'success',
        text: reassignName.trim()
          ? `Reassigned ${reassignItem.customerName} to ${reassignName.trim()}.`
          : `Cleared staff assignment for ${reassignItem.customerName}.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: formatUserError(err, 'Failed to reassign follow-up.') });
    } finally {
      setSaving(false);
    }
  };

  const handleMarkDone = async (item: FollowUpItem) => {
    if (!canWrite) return;
    setActiveWorkflow({ item, actionCode: 'mark_completed' });
  };

  const statusPillStyle = (s: FollowUpStatus) => {
    switch (s) {
      case 'overdue':
        return 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
      case 'due_today':
        return 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800';
      case 'upcoming':
        return 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';
      case 'interested':
        return 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800';
      case 'contacted':
        return 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800';
      case 'moved_to_customers':
        return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
      case 'completed':
        return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
      case 'no_further_action':
        return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700';
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow={pick('UFUATILIAJI WA WAGONJWA NA WATEJA', 'PATIENTS & FOLLOW-UPS')}
        title={pick('Ufuatiliaji wa Dozi & Wateja', 'Patient Dosage & Customer Care')}
        subtitle={pick(
          'Ratiba za dozi (Siku 10, 20, 30) zenye idhini ya binadamu, wateja wapya wasionunua ndani ya saa 72, na bodi ya huduma.',
          'Day 10 / 20 / 30 patient dosage follow-ups with mandatory human approval, separate 72-hour non-purchaser outreach, and care board.'
        )}
        icon={<UserCheck className="w-4 h-4 text-white" />}
        actions={
          <>
            {(dueDosageReminders.length > 0 || nonPurchasing72h.length > 0) && canWrite && (
              <button
                type="button"
                onClick={openAllDueApprovals}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-amber-400 hover:bg-amber-300 text-[#0F2557] rounded-xl shadow-sm transition-colors"
              >
                <BellRing className="w-4 h-4" />
                {pick('Idhinisha Zinazosubiri', 'Review Pending Approvals')} (
                {dueDosageReminders.length + nonPurchasing72h.length})
              </button>
            )}
            <button
              type="button"
              disabled={loadingAi}
              onClick={handleAskMsaidizi}
              className="erp-btn-hero-secondary disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {loadingAi ? 'Analyzing records...' : 'Ask Msaidizi'}
            </button>
            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => setShowNewDosageModal(true)}
                  className="erp-btn-hero-primary"
                >
                  <Pill className="w-4 h-4" />
                  {pick('Rekodi Dozi Mpya', 'Record Dosage Plan')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewModal(true)}
                  className="erp-btn-hero-secondary"
                >
                  <Plus className="w-4 h-4" />
                  {pick('Ufuatiliaji Mwingine', 'General Follow-up')}
                </button>
              </>
            )}
          </>
        }
      />

      {/* Section Tabs + Quick Search (Immediately At Top — Follow-Up Records First) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSection('general')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition-all ${
              activeSection === 'general'
                ? 'bg-[#132B67] text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            {pick('Wateja wa Ufuatiliaji & Zinazosubiri', 'Follow-Up Customers & Pending')}
            <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-white/20 font-mono-num">
              {counts.pending} / {counts.all}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('dosage')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition-all ${
              activeSection === 'dosage'
                ? 'bg-[#132B67] text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Pill className="w-4 h-4" />
            {pick('Ufuatiliaji wa Dozi (Siku 10 / 20 / 30)', 'Patient Dosage (Day 10 / 20 / 30)')}
            <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-white/20 font-mono-num">
              {dosageFollowUps.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('no_purchase_72h')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition-all ${
              activeSection === 'no_purchase_72h'
                ? 'bg-[#132B67] text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <UserX className="w-4 h-4" />
            {pick('Wateja Wapya Bila Manunuzi (Saa 72)', '72-Hour Non-Purchasers')}
            <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-white/20 font-mono-num">
              {nonPurchasing72h.length}
            </span>
          </button>
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={pick('Tafuta jina, simu au sababu...', 'Search name, phone, reason...')}
            className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
          />
        </div>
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
          <div className="flex items-center gap-3 shrink-0">
            {banner.type === 'success' && onOpenCustomers && (
              <button
                type="button"
                onClick={onOpenCustomers}
                className="font-bold underline"
              >
                Open Customers
              </button>
            )}
            <button type="button" onClick={() => setBanner(null)} className="underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Msaidizi AI Recommendations Panel */}
      {aiSummary && (
        <div className="bg-gradient-to-br from-[#0F2557] to-[#1E40AF] text-white rounded-2xl p-5 shadow-md space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-200">
                <Sparkles className="w-3.5 h-3.5" />
                Msaidizi Customer Care Suggestions
              </div>
              <p className="text-xs sm:text-sm text-slate-100 mt-1">{aiSummary}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAiSummary(null);
                setAiSuggestions([]);
              }}
              className="p-1 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {aiSuggestions.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {aiSuggestions.map((s, idx) => {
                const added = addedAiIds.includes(s.customerId);
                return (
                  <div
                    key={`${s.customerId}_${idx}`}
                    className="p-3.5 rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm">{s.customerName}</span>
                        <span className="text-[11px] font-mono-num text-sky-200">{s.dueDate}</span>
                      </div>
                      <p className="text-xs text-slate-200 mt-1">{s.reason}</p>
                      {s.recommendedAction && (
                        <p className="text-[11px] text-sky-200 mt-1">
                          Recommended: {s.recommendedAction}
                        </p>
                      )}
                    </div>
                    {canWrite && (
                      <button
                        type="button"
                        disabled={added || saving}
                        onClick={() => handleAddAiSuggestion(s)}
                        className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white text-[#0F2557] hover:bg-sky-50 disabled:opacity-60"
                      >
                        {added ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Added to Board
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            Add to Board
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: PATIENT DOSAGE FOLLOW-UP SYSTEM (DAY 10 / 20 / 30)       */}
      {/* ================================================================ */}
      {activeSection === 'dosage' && (
        <div className="space-y-4">
          {/* Supplement Shop Automation Mode Bar (Mode A Automatic NextSMS vs Mode B Admin Approval) */}
          {isSupplementShop && (
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
                    <Sparkles className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                    Supplement Shop Dosage Reminder Automation &amp; Language
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Reminders are calculated automatically from each customer&apos;s first medicine date. Choose automatic NextSMS sending or manual admin approval, and send in Swahili or English.
                  </p>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => setShowNewDosageModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                  >
                    <Plus className="w-4 h-4" />
                    New Dosage Schedule
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Delivery Mode:</span>
                  <button
                    type="button"
                    disabled={!isOwner || savingMode}
                    onClick={() => handleSaveDosageMode('admin_approval', dosageDefaultLangSetting)}
                    className={`px-3 py-1.5 text-[11px] font-bold rounded-lg border transition-colors ${
                      dosageMode === 'admin_approval'
                        ? 'bg-[#132B67] text-white border-[#132B67]'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    } disabled:opacity-60`}
                  >
                    Mode B: Admin Approval Queue
                  </button>
                  <button
                    type="button"
                    disabled={!isOwner || savingMode}
                    onClick={() => handleSaveDosageMode('automatic', dosageDefaultLangSetting)}
                    className={`px-3 py-1.5 text-[11px] font-bold rounded-lg border transition-colors ${
                      dosageMode === 'automatic'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    } disabled:opacity-60`}
                  >
                    Mode A: Automatic Sending (NextSMS)
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <Languages className="w-3.5 h-3.5" /> Default Language:
                  </span>
                  <button
                    type="button"
                    disabled={!isOwner || savingMode}
                    onClick={() => handleSaveDosageMode(dosageMode, 'sw')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${
                      dosageDefaultLangSetting === 'sw'
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Kiswahili (SW)
                  </button>
                  <button
                    type="button"
                    disabled={!isOwner || savingMode}
                    onClick={() => handleSaveDosageMode(dosageMode, 'en')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${
                      dosageDefaultLangSetting === 'en'
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    English (EN)
                  </button>
                  {dosageMode === 'automatic' && canWrite && (
                    <button
                      type="button"
                      disabled={autoDispatching || !smsConfig?.sendingEnabled || (!smsConfig?.hasToken && !smsConfig?.usePlatformService)}
                      onClick={() => runAutomaticDosageDispatch(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${autoDispatching ? 'animate-spin' : ''}`} />
                      {autoDispatching
                        ? 'Sending via NextSMS...'
                        : `Auto-Send Due Now (${autoEligibleReminders.length})`}
                    </button>
                  )}
                </div>
              </div>

              {dosageMode === 'automatic' && (!smsConfig?.sendingEnabled || (!smsConfig?.hasToken && !smsConfig?.usePlatformService)) && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                  <strong>NextSMS not configured yet:</strong> Automatic SMS sending requires an active NextSMS configuration in Settings. Until then, use the Approval Queue or WhatsApp.
                </div>
              )}
            </div>
          )}

          {(isSupplementShop ? actionableSupplementReminders.length > 0 : dueDosageReminders.length > 0) && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <BellRing className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-extrabold text-amber-950 dark:text-amber-200">
                    {isSupplementShop ? actionableSupplementReminders.length : dueDosageReminders.length} Dosage Check-In Reminder{(isSupplementShop ? actionableSupplementReminders.length : dueDosageReminders.length) === 1 ? '' : 's'} Due / Overdue
                  </div>
                  <div className="text-[11px] text-amber-800 dark:text-amber-300">
                    {isSupplementShop && dosageMode === 'automatic'
                      ? 'Mode A is active for consented & approved schedules via NextSMS. You can also review, switch language (SW/EN), or send manually below.'
                      : 'Review, switch between Swahili & English, customize if needed, and click "Approve & Send" to dispatch via WhatsApp or NextSMS.'}
                  </div>
                </div>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={openAllDueApprovals}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#132B67] hover:bg-[#0F2557] text-white rounded-xl"
                >
                  <Send className="w-3.5 h-3.5" />
                  Open Approval Queue ({isSupplementShop ? actionableSupplementReminders.length : dueDosageReminders.length})
                </button>
              )}
            </div>
          )}

          {filteredDosageFollowUps.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl">
              <ErpEmptyState
                icon={<Pill className="w-6 h-6" />}
                title={
                  dosageFollowUps.length === 0
                    ? 'No patient dosage plans recorded yet'
                    : 'No dosage plans match your search'
                }
                description={
                  isSupplementShop
                    ? 'Record when a customer starts their supplement/medicine course to automatically schedule Swahili or English follow-up reminders.'
                    : 'Record when a patient receives a dosage or supplement course to automatically track Day 10, Day 20, and Day 30 follow-up milestones.'
                }
                action={
                  canWrite && dosageFollowUps.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowNewDosageModal(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                    >
                      <Plus className="w-4 h-4" />
                      Record First Dosage Plan
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="space-y-4">
              {filteredDosageFollowUps.map((d) => {
                const matchedCust =
                  (d.customerId ? customers.find((c) => c.id === d.customerId) : null) ||
                  findCustomerByNormalizedPhone(customers, d.phone);
                const isMoved = Boolean(d.movedToCustomerAt || matchedCust);
                const planStatus = d.planStatus || 'active';
                const planLang: FollowUpLanguage = d.preferredLanguage || matchedCust?.preferredLanguage || 'sw';
                const normalizedReminders = isSupplementShop
                  ? getNormalizedDosageReminders(d, tenant.name, today)
                  : [];
                const milestoneList: Array<{ key: DosageMilestoneKey; label: string; subtitle: string }> = [
                  { key: 'day_10', label: 'Day 10 Check-In', subtitle: '20 days remaining' },
                  { key: 'day_20', label: 'Day 20 Check-In', subtitle: '10 days remaining' },
                  { key: 'day_30', label: 'Day 30 Completion', subtitle: 'Consult healthcare pro' },
                ];
                return (
                  <div
                    key={d.id}
                    className={`bg-white dark:bg-slate-900 border rounded-2xl p-5 shadow-xs space-y-4 ${
                      planStatus === 'paused'
                        ? 'border-amber-300 dark:border-amber-800/80'
                        : planStatus === 'cancelled'
                          ? 'border-slate-200 dark:border-slate-800 opacity-80'
                          : 'border-slate-200/90 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                            {d.patientName}
                          </h3>
                          <span className="text-xs font-mono-num text-slate-500">{d.phone}</span>
                          <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-md bg-sky-50 dark:bg-sky-950/60 text-[#132B67] dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                            {d.productName}
                          </span>
                          {isSupplementShop && (
                            <>
                              <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                {planLang === 'sw' ? 'Kiswahili (SW)' : 'English (EN)'}
                              </span>
                              <span
                                className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${
                                  planStatus === 'active'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : planStatus === 'paused'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : planStatus === 'completed'
                                        ? 'bg-sky-50 text-sky-700 border-sky-200'
                                        : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {planStatus}
                              </span>
                              {d.recurring && (
                                <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-purple-50 text-purple-700 border border-purple-200">
                                  Cycle {d.currentCycle || 1}/{d.maxCycles || 3}
                                </span>
                              )}
                            </>
                          )}
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded-md ${
                              d.consentGiven !== false
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {d.consentGiven !== false ? 'Consent Active' : 'No Consent'}
                          </span>
                          {matchedCust && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <Link2 className="w-3 h-3" />
                              In Customers
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-3">
                          <span>First Medicine Date: <strong>{formatDate(d.firstMedicineDate || d.dosageDate)}</strong></span>
                          <span>Staff: <strong>{d.responsibleStaffName || '—'}</strong></span>
                          <span>Channel: <strong className="uppercase">{d.preferredChannel || 'whatsapp'}</strong></span>
                        </div>
                        {d.notes && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5">
                            Notes: {d.notes}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canWrite && isSupplementShop && planStatus !== 'cancelled' && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handlePlanAction(
                                  d,
                                  { preferredLanguage: planLang === 'sw' ? 'en' : 'sw' },
                                  `Switched ${d.patientName}'s future reminders to ${planLang === 'sw' ? 'English (EN)' : 'Kiswahili (SW)'}.`
                                )
                              }
                              title="Switch customer preferred reminder language"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 rounded-lg"
                            >
                              <Languages className="w-3.5 h-3.5" />
                              {planLang === 'sw' ? 'Switch to EN' : 'Switch to SW'}
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setRescheduleDosageTarget(d);
                                setRescheduleStartDate(d.firstMedicineDate || d.dosageDate);
                              }}
                              title="Reschedule first medicine start date"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                              Reschedule
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handlePlanAction(
                                  d,
                                  { planStatus: planStatus === 'paused' ? 'active' : 'paused' },
                                  planStatus === 'paused'
                                    ? `Resumed dosage reminders for ${d.patientName}.`
                                    : `Paused dosage reminders for ${d.patientName} (history preserved).`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 rounded-lg"
                            >
                              {planStatus === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                              {planStatus === 'paused' ? 'Resume' : 'Pause'}
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handlePlanAction(
                                  d,
                                  { planStatus: 'cancelled' },
                                  `Cancelled upcoming reminders for ${d.patientName} while preserving sent history.`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 rounded-lg"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              Cancel
                            </button>
                          </>
                        )}
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setSmsComposerContact({
                                  name: d.patientName,
                                  phone: d.phone,
                                  customerId: matchedCust?.id || d.customerId || '',
                                  productName: d.productName,
                                  reason: `Dosage follow-up: ${d.productName}`,
                                  preferredChannel: d.preferredChannel === 'whatsapp' ? 'whatsapp' : 'sms',
                                })
                              }
                              title="Send Quick SMS / WhatsApp"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                            >
                              <Send className="w-3.5 h-3.5" />
                              SMS
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setMoveToCustomerTarget({
                                  sourceKind: 'dosage',
                                  fullName: d.patientName,
                                  phone: d.phone,
                                  customerId: matchedCust?.id || d.customerId || '',
                                  notes: d.notes,
                                  assignedStaffName: d.responsibleStaffName,
                                  productName: d.productName,
                                  dosageFollowUp: d,
                                })
                              }
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                                isMoved
                                  ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                                  : 'text-white bg-emerald-600 hover:bg-emerald-700'
                              }`}
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              {isMoved ? 'Sync Customer' : 'Move to Customers'}
                            </button>
                          </>
                        )}
                        {canWrite && isOwner && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDeleteDosage(d)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                            title="Delete dosage plan"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isSupplementShop ? (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {normalizedReminders.map((rem) => {
                          const isOverdue = rem.status === 'overdue';
                          const isDueToday = rem.status === 'due_today';
                          const isSent = rem.status === 'approved_sent' || rem.status === 'completed';
                          const isCancelled = rem.status === 'cancelled';
                          const isPaused = rem.status === 'paused';
                          return (
                            <div
                              key={rem.eventKey}
                              className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                                isSent
                                  ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                                  : isCancelled
                                    ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 opacity-75'
                                    : isPaused
                                      ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800'
                                      : isOverdue
                                        ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-700'
                                        : isDueToday
                                          ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                                          : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <div className="font-bold text-slate-900 dark:text-white">{rem.label}</div>
                                  <div className="text-[10px] text-slate-500">
                                    Cycle {rem.cycleNumber} · Day {rem.dayOffset} · {(rem.language || planLang).toUpperCase()}
                                  </div>
                                </div>
                                <span
                                  className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                                    isSent
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : isCancelled
                                        ? 'bg-slate-200 text-slate-600'
                                        : isPaused
                                          ? 'bg-amber-100 text-amber-800'
                                          : isOverdue
                                            ? 'bg-rose-200 text-rose-950'
                                            : isDueToday
                                              ? 'bg-amber-200 text-amber-950'
                                              : 'bg-sky-100 text-sky-800'
                                  }`}
                                >
                                  {isSent
                                    ? rem.autoSent
                                      ? 'Auto-Sent'
                                      : rem.deliveryStatus === 'sent'
                                        ? 'Sent'
                                        : 'Completed'
                                    : isCancelled
                                      ? 'Cancelled'
                                      : isPaused
                                        ? 'Paused'
                                        : isOverdue
                                          ? 'Overdue'
                                          : isDueToday
                                            ? 'Due Today'
                                            : 'Upcoming'}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
                                Scheduled: {formatDate(rem.dueDate)}
                              </div>
                              {rem.deliveryStatus === 'failed' && rem.deliveryError && (
                                <div className="text-[10px] text-rose-700 font-semibold">
                                  Delivery failed: {rem.deliveryError}
                                </div>
                              )}
                              {rem.approvedByName && (
                                <div className="text-[10px] text-slate-500">
                                  By {rem.approvedByName} {rem.sentAt ? `· ${formatDateTime(rem.sentAt)}` : rem.approvedAt ? `· ${formatDateTime(rem.approvedAt)}` : ''}
                                </div>
                              )}
                              {!isSent && !isCancelled && !isPaused && canWrite && (
                                <button
                                  type="button"
                                  onClick={() => openDosageReminderApproval(d, rem)}
                                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg transition-colors ${
                                    isOverdue || isDueToday
                                      ? 'bg-[#132B67] hover:bg-[#0F2557] text-white'
                                      : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  <Send className="w-3 h-3" />
                                  Preview ({(rem.language || planLang).toUpperCase()}) &amp; Approve
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {milestoneList.map(({ key, label, subtitle }) => {
                          const m = d.milestones?.[key];
                          if (!m) return null;
                          const isDue = m.status === 'pending' && m.dueDate <= today;
                          return (
                            <div
                              key={key}
                              className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                                m.status === 'approved_sent'
                                  ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                                  : m.status === 'cancelled'
                                    ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 opacity-75'
                                    : isDue
                                      ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                                      : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <div className="font-bold text-slate-900 dark:text-white">{label}</div>
                                  <div className="text-[10px] text-slate-500">{subtitle}</div>
                                </div>
                                <span
                                  className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                                    m.status === 'approved_sent'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : m.status === 'cancelled'
                                        ? 'bg-slate-200 text-slate-600'
                                        : isDue
                                          ? 'bg-amber-200 text-amber-950'
                                          : 'bg-sky-100 text-sky-800'
                                  }`}
                                >
                                  {m.status === 'approved_sent'
                                    ? m.deliveryStatus === 'sent'
                                      ? 'Sent'
                                      : 'Approved'
                                    : m.status === 'cancelled'
                                      ? 'Cancelled'
                                      : isDue
                                        ? 'Due Now'
                                        : 'Scheduled'}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
                                Due: {formatDate(m.dueDate)}
                              </div>
                              {m.approvedByName && (
                                <div className="text-[10px] text-slate-500">
                                  By {m.approvedByName} {m.approvedAt ? `· ${formatDateTime(m.approvedAt)}` : ''}
                                </div>
                              )}
                              {m.status === 'pending' && canWrite && (
                                <button
                                  type="button"
                                  onClick={() => openDosageMilestoneApproval(d, key)}
                                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg transition-colors ${
                                    isDue
                                      ? 'bg-[#132B67] hover:bg-[#0F2557] text-white'
                                      : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  <Send className="w-3 h-3" />
                                  Review &amp; Approve Send
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Medical Safety Policy Footer */}
          <div className="p-4 rounded-2xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 text-xs text-sky-950 dark:text-sky-100">
              <div className="font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#132B67] dark:text-sky-300" />
                Medical Safety &amp; Consent Policy
              </div>
              <p className="text-[11px] text-sky-800 dark:text-sky-300">
                {isSupplementShop
                  ? 'FertiCare ERP never independently prescribes, calculates, or modifies patient dosages — it strictly follows staff-approved schedules and advises patients to consult a qualified healthcare professional before starting another cycle. Mode A automatic NextSMS sending runs only for consented, approved schedules.'
                  : 'Every dosage automatically schedules Day 10 (20 days left), Day 20 (10 days left), and Day 30 (advising consultation with a qualified healthcare professional before starting another cycle). FertiCare ERP never auto-sends patient messages — authorized staff must review and approve each popup.'}
              </p>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowNewDosageModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl shrink-0"
              >
                <Plus className="w-4 h-4" />
                Record Patient Dosage
              </button>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: 72-HOUR REGISTERED NON-PURCHASING CUSTOMERS               */}
      {/* ================================================================ */}
      {activeSection === 'no_purchase_72h' && (
        <div className="space-y-5">
          {filteredNonPurchasing72h.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl">
              <ErpEmptyState
                icon={<CheckCircle2 className="w-6 h-6 text-emerald-600" />}
                title={
                  nonPurchasing72h.length === 0
                    ? 'No unhandled 72-hour non-purchasing customers'
                    : 'No 72-hour contacts match your search'
                }
                description="All recently registered customers have either made a purchase, are under 72 hours old, or have already been followed up."
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredNonPurchasing72h.map((cand) => (
                <div
                  key={cand.customer.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                        {cand.customer.fullName}
                      </span>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-amber-100 text-amber-900">
                        {cand.hoursSinceRegistration}h since sign-up
                      </span>
                    </div>
                    <div className="text-xs font-mono-num text-slate-500">
                      {cand.customer.phone || 'No phone number'} · Registered {cand.registeredAtIso.slice(0, 10)}
                    </div>
                    {cand.customer.optOutMarketing && (
                      <div className="text-[11px] font-semibold text-rose-600">
                        Marketing opt-out active — cannot send promotional messages.
                      </div>
                    )}
                    <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-700">
                      {cand.defaultMessage}
                    </p>
                  </div>
                  {canWrite && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={saving || cand.customer.optOutMarketing}
                          onClick={() =>
                            setSmsComposerContact({
                              name: cand.customer.fullName,
                              phone: cand.customer.phone,
                              customerId: cand.customer.id,
                              reason: '72-hour registered non-purchaser check-in',
                              preferredChannel: 'sms',
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-lg"
                        >
                          <Send className="w-3.5 h-3.5" />
                          SMS
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setMoveToCustomerTarget({
                              sourceKind: 'no_purchase_72h',
                              fullName: cand.customer.fullName,
                              phone: cand.customer.phone,
                              customerId: cand.customer.id,
                              notes: cand.customer.notes,
                              assignedStaffName: cand.customer.assignedStaffName,
                              reason: '72-hour follow-up contact',
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 rounded-lg"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Move to Customers
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleDismiss72hCandidate(cand)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          disabled={saving || cand.customer.optOutMarketing}
                          onClick={() =>
                            setApprovalQueue([
                              {
                                kind: 'no_purchase_72h',
                                id: `np_${cand.customer.id}`,
                                customerId: cand.customer.id,
                                recipientName: cand.customer.fullName,
                                phone: cand.customer.phone,
                                registeredAt: cand.registeredAtIso,
                                dueAt: cand.dueAtIso,
                                hoursSinceRegistration: cand.hoursSinceRegistration,
                                consentGiven: !cand.customer.optOutMarketing,
                                defaultMessage: cand.defaultMessage,
                              },
                            ])
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-40 rounded-lg"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 space-y-1 text-xs">
            <div className="font-bold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
              <UserX className="w-4 h-4 text-amber-600" />
              Separate 72-Hour Customer Care Queue (Non-Dosage)
            </div>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              Automatically identifies customers registered 72+ hours ago who still have zero recorded purchases. When a customer completes a purchase, their 72-hour follow-up closes automatically. Duplicate outreach is prevented and every message requires staff approval before sending.
            </p>
          </div>

          {noPurchaseFollowUps.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-900 dark:text-white">
                72-Hour Follow-Up Audit History ({noPurchaseFollowUps.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Customer</th>
                      <th className="px-4 py-2.5">Phone</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Channel</th>
                      <th className="px-4 py-2.5">Handled By</th>
                      <th className="px-4 py-2.5">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {noPurchaseFollowUps.map((fu) => (
                      <tr key={fu.id}>
                        <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                          {fu.customerName}
                        </td>
                        <td className="px-4 py-2.5 font-mono-num text-slate-500">{fu.phone}</td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                              fu.status === 'auto_closed_purchased'
                                ? 'bg-emerald-100 text-emerald-800'
                                : fu.status === 'approved_sent'
                                  ? 'bg-sky-100 text-sky-800'
                                  : fu.status === 'dismissed'
                                    ? 'bg-slate-100 text-slate-600'
                                    : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {fu.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 uppercase text-[11px]">{fu.channel || '—'}</td>
                        <td className="px-4 py-2.5">{fu.approvedByName || 'System'}</td>
                        <td className="px-4 py-2.5 font-mono-num text-slate-500">
                          {fu.handledAt ? formatDateTime(fu.handledAt) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 1: FOLLOW-UP RECORDS AT TOP + CATEGORY BREAKDOWN BELOW       */}
      {/* ================================================================ */}
      {activeSection === 'general' && (
        <div ref={recordsTopRef} className="space-y-6">
          {/* Active Queue Toolbar: Active Category Indicator, Sort, Assignee Filter & Page Size */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#132B67] text-white text-xs font-bold">
                Category:{' '}
                {statusFilter === 'all'
                  ? 'All'
                  : statusFilter === 'pending'
                    ? 'Pending (Overdue → Due Today → Upcoming)'
                    : statusFilter === 'due_today'
                      ? 'Due today'
                      : statusFilter === 'moved_to_customers'
                        ? 'Moved to Customers'
                        : statusFilter === 'no_further_action'
                          ? 'No Action'
                          : statusFilter.charAt(0).toUpperCase() + statusFilter.slice(1)}
              </span>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Showing <strong className="text-slate-900 dark:text-white">{filteredItems.length}</strong>{' '}
                {filteredItems.length === 1 ? 'record' : 'records'}
                {statusFilter !== 'all' && ` of ${counts.all} total`}
              </span>
              {statusFilter !== 'pending' && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('pending')}
                  className="text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
                >
                  Back to Priority Pending ({counts.pending})
                </button>
              )}
              {statusFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                >
                  View All ({counts.all})
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by assigned employee"
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Assignees</option>
                <option value="__unassigned__">Unassigned</option>
                {assigneeNamesInRecords.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Sort follow-up records"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as FollowUpSortKey)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
              >
                <option value="priority">Sort: Priority (Overdue → Due Today → Upcoming)</option>
                <option value="due_asc">Sort: Due Date (Earliest First)</option>
                <option value="due_desc">Sort: Due Date (Latest First)</option>
                <option value="name_asc">Sort: Customer Name (A–Z)</option>
              </select>

              <select
                aria-label="Records per page"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
              >
                <option value={10}>10 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={9999}>Show All</option>
              </select>
            </div>
          </div>

          {/* Priority Follow-Up Records List (AT THE TOP OF THE PAGE) */}
          {filteredItems.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
              <ErpEmptyState
                icon={<UserCheck className="w-6 h-6" />}
                title="No follow-ups in this category"
                description={
                  statusFilter === 'pending' && counts.all > 0
                    ? `All ${counts.all} follow-up records are currently in outcome categories below. Click "All" or any category card below to inspect them.`
                    : 'Create a follow-up manually or click "Ask Msaidizi" for care check-in recommendations.'
                }
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {statusFilter !== 'all' && counts.all > 0 && (
                      <button
                        type="button"
                        onClick={() => setStatusFilter('all')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#132B67] bg-slate-100 hover:bg-slate-200 rounded-xl"
                      >
                        Show All ({counts.all})
                      </button>
                    )}
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => setShowNewModal(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Schedule Follow-up
                      </button>
                    )}
                  </div>
                }
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {paginatedItems.map((item) => {
                  const resolvedAction = resolveFollowUpAction(item);
                  const activeActionDef = resolvedAction.code
                    ? FOLLOW_UP_ACTION_BY_CODE[resolvedAction.code]
                    : null;
                  const matchedCust =
                    (item.customerId ? customers.find((c) => c.id === item.customerId) : null) ||
                    findCustomerByNormalizedPhone(customers, item.customerPhone || '');
                  const isMoved = item.effectiveStatus === 'moved_to_customers';
                  return (
                    <div
                      key={item.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-base text-slate-900 dark:text-white">
                                {item.customerName}
                              </span>
                              {matchedCust && (
                                <span
                                  title={`Linked to customer profile: ${matchedCust.fullName}`}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                                >
                                  <Link2 className="w-3 h-3" />
                                  Customer Linked
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono-num text-slate-500 mt-0.5">
                              {item.customerPhone || 'No phone'}
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 text-[11px] font-bold uppercase rounded-md border shrink-0 ${statusPillStyle(
                              item.effectiveStatus
                            )}`}
                          >
                            {item.effectiveStatus === 'moved_to_customers'
                              ? 'Moved to Customers'
                              : item.effectiveStatus === 'no_further_action'
                                ? 'No Action'
                                : item.effectiveStatus.replace(/_/g, ' ')}
                          </span>
                        </div>

                        <div className="text-xs space-y-2">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">{item.reason}</div>

                          {/* Key Metadata Strip: Follow-Up Date + Assigned Employee + Last Visit */}
                          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <Calendar className="w-3.5 h-3.5 text-slate-400" />
                              Follow-up: <strong>{formatDate(item.dueDate)}</strong>
                              {item.scheduledTime ? ` at ${item.scheduledTime}` : ''}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <User className="w-3.5 h-3.5 text-slate-400" />
                              Assigned: <strong>{item.assignedToName?.trim() || 'Unassigned'}</strong>
                            </span>
                            {item.lastVisitDate && (
                              <span className="text-slate-500">Last visit: {formatDate(item.lastVisitDate)}</span>
                            )}
                          </div>

                          {/* Structured Predefined Recommendation Action Display (with Legacy Preservation) */}
                          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                  Recommended Action:
                                </span>
                                {resolvedAction.isLegacy ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                    Legacy Entry: {resolvedAction.label}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-md bg-[#132B67]/10 dark:bg-sky-900/40 text-[#132B67] dark:text-sky-300">
                                    {resolvedAction.label}
                                  </span>
                                )}
                              </div>
                              {canWrite && activeActionDef && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveWorkflow({ item, actionCode: activeActionDef.code })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg shadow-2xs"
                                >
                                  <Play className="w-3 h-3" />
                                  {activeActionDef.buttonLabel}
                                </button>
                              )}
                            </div>

                            {!resolvedAction.isLegacy && resolvedAction.legacyText && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Historical note preserved: {resolvedAction.legacyText}
                              </div>
                            )}

                            {canWrite && (
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label="Change recommendation action"
                                  value={resolvedAction.code || ''}
                                  disabled={saving}
                                  onChange={(e) => {
                                    const nextCode = e.target.value as FollowUpActionCode;
                                    if (isValidFollowUpActionCode(nextCode)) {
                                      void handleChangeCardAction(item, nextCode);
                                    }
                                  }}
                                  className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
                                >
                                  {!resolvedAction.code && (
                                    <option value="" disabled>
                                      Select predefined action to replace legacy text...
                                    </option>
                                  )}
                                  {PREDEFINED_FOLLOW_UP_ACTIONS.map((opt) => (
                                    <option key={opt.code} value={opt.code}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>

                          {item.escalatedToOwnerAt && (
                            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                              <div>
                                <div className="font-bold">
                                  Escalated to Shop Owner
                                  {item.escalatedByName ? ` by ${item.escalatedByName}` : ''}
                                  {` · ${formatDateTime(item.escalatedToOwnerAt)}`}
                                </div>
                                {item.escalationNotes && <div className="mt-0.5">{item.escalationNotes}</div>}
                              </div>
                            </div>
                          )}

                          {(item.completedByName || item.closedReason) &&
                            (item.effectiveStatus === 'completed' ||
                              item.effectiveStatus === 'no_further_action') && (
                              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                {item.completedByName ? `Closed by ${item.completedByName}` : 'Closed'}
                                {item.completedAtIso ? ` · ${formatDateTime(item.completedAtIso)}` : ''}
                                {item.closedReason ? ` — ${item.closedReason}` : ''}
                              </div>
                            )}

                          {item.previousPurchasesSummary && (
                            <div className="text-[11px] text-slate-500">
                              Previous purchase: {item.previousPurchasesSummary}
                            </div>
                          )}
                        </div>

                        {/* Conversation History (latest 2 inline; full history in Open Details modal) */}
                        {item.conversations && item.conversations.length > 0 && (
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Conversation Log ({item.conversations.length})
                            </div>
                            {item.conversations.slice(-2).map((conv, idx) => (
                              <div
                                key={idx}
                                className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-[11px] text-slate-700 dark:text-slate-300"
                              >
                                <div className="flex items-center justify-between text-[10px] text-slate-500">
                                  <span className="font-semibold uppercase">
                                    {conv.method} · {conv.staffName}
                                  </span>
                                  <span>{formatDateTime(conv.date)}</span>
                                </div>
                                <div className="mt-0.5">{conv.notes}</div>
                                {conv.outcome && (
                                  <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                                    Outcome: {conv.outcome}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Card Actions: Open, Complete, Reschedule, Reassign, Add Notes, Contact (SMS / WhatsApp / Call) & Move to Customers */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => setDetailItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Open
                        </button>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setSmsComposerContact({
                                  name: item.customerName,
                                  phone: item.customerPhone || matchedCust?.phone || '',
                                  customerId: matchedCust?.id || item.customerId || '',
                                  reason: item.reason,
                                  preferredChannel: 'sms',
                                  followUpItem: item,
                                })
                              }
                              title="Send SMS follow-up message"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg shadow-2xs"
                            >
                              <Send className="w-3.5 h-3.5" />
                              SMS
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setSmsComposerContact({
                                  name: item.customerName,
                                  phone: item.customerPhone || matchedCust?.phone || '',
                                  customerId: matchedCust?.id || item.customerId || '',
                                  reason: item.reason,
                                  preferredChannel: 'whatsapp',
                                  followUpItem: item,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 rounded-lg"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              WhatsApp
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveWorkflow({ item, actionCode: 'call_customer' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          Call
                        </button>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setLogModalItem(item);
                                setNextStatus(item.effectiveStatus === 'completed' ? 'completed' : 'contacted');
                                setNextFollowUpDate('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                            >
                              Add Notes
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRescheduleItem(item);
                                setNewDueDate(item.dueDate || today);
                                setNewScheduledTime(item.scheduledTime || '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                            >
                              <Clock className="w-3.5 h-3.5" />
                              Reschedule
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReassignItem(item);
                                setReassignUid(item.assignedToUid || '');
                                setReassignName(item.assignedToName || '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                            >
                              <UserCog className="w-3.5 h-3.5" />
                              Reassign
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setMoveToCustomerTarget({
                                  sourceKind: 'general',
                                  fullName: item.customerName,
                                  phone: item.customerPhone || matchedCust?.phone || '',
                                  customerId: matchedCust?.id || item.customerId || '',
                                  notes: item.customerNotes,
                                  assignedStaffName: item.assignedToName,
                                  reason: item.reason,
                                  conversationsCount: item.conversations?.length || 0,
                                  followUpItem: item,
                                })
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                                isMoved
                                  ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                                  : 'text-white bg-emerald-600 hover:bg-emerald-700 shadow-2xs'
                              }`}
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              {isMoved ? 'Moved' : 'Move to Customers'}
                            </button>
                            {item.effectiveStatus !== 'completed' &&
                              item.effectiveStatus !== 'no_further_action' &&
                              item.effectiveStatus !== 'moved_to_customers' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleMarkDone(item)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Complete
                                </button>
                              )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination Footer */}
              {pageSize < 9999 && filteredItems.length > pageSize && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                  <div>
                    Showing{' '}
                    <strong>
                      {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredItems.length)}
                    </strong>{' '}
                    of <strong>{filteredItems.length}</strong> follow-ups
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => {
                        setCurrentPage((p) => Math.max(1, p - 1));
                        recordsTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Prev
                    </button>
                    <span className="px-2 font-mono-num font-semibold">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => {
                        setCurrentPage((p) => Math.min(totalPages, p + 1));
                        recordsTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* ================================================================ */}
          {/* BELOW THE RECORDS: LIVE-CALCULATED 10-CATEGORY BREAKDOWN         */}
          {/* Clearly distinguishes Due-Date Queue vs Workflow/Outcome Status  */}
          {/* ================================================================ */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Follow-Up Category Breakdown & Statistics
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Live counts calculated dynamically from database records. Click any category below to filter the records list above.
                </p>
              </div>
              <span className="text-[11px] font-mono-num font-semibold text-slate-500 dark:text-slate-400">
                Pending ({counts.pending}) + Closed/Moved ({counts.moved_to_customers + counts.completed + counts.no_further_action}) = All ({counts.all})
              </span>
            </div>

            {/* Group 1: Queue & Due-Date Categories */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Due-Date & Active Queue Categories
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {(
                  [
                    {
                      id: 'all' as const,
                      label: 'All',
                      count: counts.all,
                      sub: 'Every follow-up record',
                      accent: 'border-slate-200 dark:border-slate-700',
                      badge: 'text-slate-900 dark:text-white',
                    },
                    {
                      id: 'pending' as const,
                      label: 'Pending',
                      count: counts.pending,
                      sub: 'All active open follow-ups',
                      accent: 'border-blue-200 dark:border-blue-800',
                      badge: 'text-[#132B67] dark:text-sky-300',
                    },
                    {
                      id: 'overdue' as const,
                      label: 'Overdue',
                      count: counts.overdue,
                      sub: 'Past scheduled due date',
                      accent: 'border-rose-200 dark:border-rose-800',
                      badge: 'text-rose-700 dark:text-rose-300',
                    },
                    {
                      id: 'due_today' as const,
                      label: 'Due today',
                      count: counts.due_today,
                      sub: 'Scheduled for today',
                      accent: 'border-amber-200 dark:border-amber-800',
                      badge: 'text-amber-700 dark:text-amber-300',
                    },
                    {
                      id: 'upcoming' as const,
                      label: 'Upcoming',
                      count: counts.upcoming,
                      sub: 'Scheduled after today',
                      accent: 'border-sky-200 dark:border-sky-800',
                      badge: 'text-sky-700 dark:text-sky-300',
                    },
                  ]
                ).map((cat) => {
                  const active = statusFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleSelectCategory(cat.id)}
                      className={`text-left p-3.5 rounded-xl border transition-all ${
                        active
                          ? 'bg-[#132B67] text-white border-[#132B67] shadow-sm ring-2 ring-[#132B67]/25'
                          : `bg-slate-50/70 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800 ${cat.accent}`
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-bold ${active ? 'text-white' : 'text-slate-700 dark:text-slate-200'}`}>
                          {cat.label}
                        </span>
                        <span
                          className={`text-lg font-extrabold font-mono-num ${
                            active ? 'text-white' : cat.badge
                          }`}
                        >
                          {cat.count}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-1 ${active ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
                        {cat.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Group 2: Workflow & Outcome Status Categories */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Workflow & Outcome Status Categories
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {(
                  [
                    {
                      id: 'interested' as const,
                      label: 'Interested',
                      count: counts.interested,
                      sub: 'Active lead (in Pending)',
                      accent: 'border-indigo-200 dark:border-indigo-800',
                      badge: 'text-indigo-700 dark:text-indigo-300',
                    },
                    {
                      id: 'contacted' as const,
                      label: 'Contacted',
                      count: counts.contacted,
                      sub: 'Awaiting reply (in Pending)',
                      accent: 'border-teal-200 dark:border-teal-800',
                      badge: 'text-teal-700 dark:text-teal-300',
                    },
                    {
                      id: 'moved_to_customers' as const,
                      label: 'Moved to Customers',
                      count: counts.moved_to_customers,
                      sub: 'Transferred to customer directory',
                      accent: 'border-emerald-200 dark:border-emerald-800',
                      badge: 'text-emerald-700 dark:text-emerald-300',
                    },
                    {
                      id: 'completed' as const,
                      label: 'Completed',
                      count: counts.completed,
                      sub: 'Follow-up closed & completed',
                      accent: 'border-emerald-200 dark:border-emerald-800',
                      badge: 'text-emerald-700 dark:text-emerald-300',
                    },
                    {
                      id: 'no_further_action' as const,
                      label: 'No Action',
                      count: counts.no_further_action,
                      sub: 'Closed with no further action',
                      accent: 'border-slate-300 dark:border-slate-700',
                      badge: 'text-slate-700 dark:text-slate-300',
                    },
                  ]
                ).map((cat) => {
                  const active = statusFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleSelectCategory(cat.id)}
                      className={`text-left p-3.5 rounded-xl border transition-all ${
                        active
                          ? 'bg-[#132B67] text-white border-[#132B67] shadow-sm ring-2 ring-[#132B67]/25'
                          : `bg-slate-50/70 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800 ${cat.accent}`
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-bold ${active ? 'text-white' : 'text-slate-700 dark:text-slate-200'}`}>
                          {cat.label}
                        </span>
                        <span
                          className={`text-lg font-extrabold font-mono-num ${
                            active ? 'text-white' : cat.badge
                          }`}
                        >
                          {cat.count}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-1 ${active ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
                        {cat.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Overall Module Summary Cards (Positioned Below Active Records so Follow-Ups Stay at Top) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label={pick('Vikumbusho vya Dozi Vilivyofika', 'Dosage Reminders Due')}
          value={dueDosageReminders.length.toLocaleString()}
          sub={`${dosageFollowUps.length} active dosage plans (Day 10 / 20 / 30)`}
          icon={<Pill className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label={pick('Wateja Wapya (Saa 72)', '72h Non-Purchasers')}
          value={nonPurchasing72h.length.toLocaleString()}
          sub="Registered >= 72h with 0 purchases"
          icon={<UserX className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="General Care Due"
          value={(counts.overdue + counts.due_today).toLocaleString()}
          sub={`${counts.overdue} overdue · ${counts.due_today} due today`}
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Completed & Moved Care"
          value={(counts.completed + counts.moved_to_customers).toLocaleString()}
          sub={`${counts.completed} completed · ${counts.moved_to_customers} moved to customers`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
      </div>

      {/* Record Patient Dosage Follow-Up Modal */}
      {showNewDosageModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Record Patient Dosage Follow-Up
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Automatically schedules Day 10, Day 20, and Day 30 human-approved check-ins.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewDosageModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateDosage} className="space-y-3.5 max-h-[78vh] overflow-y-auto pr-1">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Select Saved Patient / Customer (optional)
                </label>
                <select
                  value={dosageCustomerId}
                  onChange={(e) => {
                    setDosageCustomerId(e.target.value);
                    const found = customers.find((c) => c.id === e.target.value);
                    if (found) {
                      setDosagePatientName(found.fullName);
                      setDosagePhone(found.phone);
                      setDosageConsent(!found.optOutMarketing);
                      if (found.preferredLanguage === 'sw' || found.preferredLanguage === 'en') {
                        setDosageLang(found.preferredLanguage);
                      }
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">-- Enter patient manually or choose saved --</option>
                  {customers
                    .filter((c) => !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.phone}){c.preferredLanguage ? ` · ${c.preferredLanguage.toUpperCase()}` : ''}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Patient / Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={dosagePatientName}
                    onChange={(e) => setDosagePatientName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    required
                    value={dosagePhone}
                    onChange={(e) => setDosagePhone(e.target.value)}
                    placeholder="0712 345 678"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Select Product (optional)
                  </label>
                  <select
                    value={dosageProductId}
                    onChange={(e) => {
                      setDosageProductId(e.target.value);
                      const p = products.find((x) => x.id === e.target.value);
                      if (p) {
                        setDosageProductName(p.name);
                        if (isSupplementShop) {
                          if (Array.isArray(p.defaultFollowUpDays) && p.defaultFollowUpDays.length > 0) {
                            setDosageScheduleType('custom_days');
                            setDosageCustomDaysInput(p.defaultFollowUpDays.join(', '));
                          } else if (p.defaultFollowUpIntervalDays && p.defaultFollowUpIntervalDays > 0) {
                            setDosageScheduleType('custom_interval');
                            setDosageIntervalDays(String(p.defaultFollowUpIntervalDays));
                          }
                          if (p.defaultFollowUpRecurring !== undefined) {
                            setDosageRecurring(Boolean(p.defaultFollowUpRecurring));
                          }
                          if (p.followUpInstructions && !dosageNotes.trim()) {
                            setDosageNotes(p.followUpInstructions);
                          }
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="">-- Type dosage name manually --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Product / Dosage Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={dosageProductName}
                    onChange={(e) => setDosageProductName(e.target.value)}
                    placeholder="e.g. Nature Made Prenatal + CoQ10"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {isSupplementShop ? 'First Medicine Date *' : 'Date Received *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={dosageDate}
                    onChange={(e) => setDosageDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Preferred Channel
                  </label>
                  <select
                    value={dosageChannel}
                    onChange={(e) => setDosageChannel(e.target.value as 'whatsapp' | 'sms' | 'call')}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="sms">SMS (NextSMS)</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="call">Phone Call</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Responsible Staff
                  </label>
                  <input
                    type="text"
                    value={dosageStaff}
                    onChange={(e) => setDosageStaff(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              {isSupplementShop && (
                <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Message Language (Saved to Customer)
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setDosageLang('sw')}
                          className={`flex-1 py-1.5 text-xs font-bold rounded-lg border ${
                            dosageLang === 'sw'
                              ? 'bg-[#132B67] text-white border-[#132B67]'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          Kiswahili (SW)
                        </button>
                        <button
                          type="button"
                          onClick={() => setDosageLang('en')}
                          className={`flex-1 py-1.5 text-xs font-bold rounded-lg border ${
                            dosageLang === 'en'
                              ? 'bg-[#132B67] text-white border-[#132B67]'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          English (EN)
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Follow-Up Schedule Type
                      </label>
                      <select
                        value={dosageScheduleType}
                        onChange={(e) => setDosageScheduleType(e.target.value as DosageScheduleType)}
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        <option value="milestones_10_20_30">Standard 10 / 20 / 30 Days</option>
                        <option value="custom_interval">Every N Days (3 checkpoints)</option>
                        <option value="custom_days">Custom Day Offsets</option>
                      </select>
                    </div>
                  </div>

                  {dosageScheduleType === 'custom_interval' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Interval Between Follow-Ups (days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={dosageIntervalDays}
                        onChange={(e) => setDosageIntervalDays(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  )}

                  {dosageScheduleType === 'custom_days' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Custom Day Offsets (comma-separated, e.g. 7, 14, 28)
                      </label>
                      <input
                        type="text"
                        value={dosageCustomDaysInput}
                        onChange={(e) => setDosageCustomDaysInput(e.target.value)}
                        placeholder="7, 14, 28"
                        className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={dosageRecurring}
                        onChange={(e) => setDosageRecurring(e.target.checked)}
                        className="rounded text-[#132B67]"
                      />
                      <span>Recurring cycles</span>
                    </label>
                    {dosageRecurring && (
                      <div className="inline-flex items-center gap-1.5 text-xs">
                        <span className="text-slate-600 dark:text-slate-300">Max cycles:</span>
                        <input
                          type="number"
                          min={2}
                          max={12}
                          value={dosageMaxCycles}
                          onChange={(e) => setDosageMaxCycles(e.target.value)}
                          className="w-16 px-2 py-1 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                        />
                      </div>
                    )}
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={dosageScheduleApproved}
                        onChange={(e) => setDosageScheduleApproved(e.target.checked)}
                        className="rounded text-[#132B67]"
                      />
                      <span>Schedule approved by authorized staff</span>
                    </label>
                  </div>

                  {dosageSchedulePreview.length > 0 && (
                    <div className="pt-2 border-t border-sky-200/70 dark:border-sky-800/70">
                      <div className="text-[11px] font-bold text-[#132B67] dark:text-sky-300 mb-1.5">
                        Auto-Calculated Reminder Dates ({dosageLang.toUpperCase()}):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {dosageSchedulePreview.map((r) => (
                          <span
                            key={r.eventKey}
                            className="px-2 py-1 text-[10px] font-mono-num font-bold rounded-md bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-700 text-slate-700 dark:text-slate-200"
                          >
                            Day {r.dayOffset}: {r.dueDate}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Relevant Care Notes
                </label>
                <textarea
                  rows={2}
                  value={dosageNotes}
                  onChange={(e) => setDosageNotes(e.target.value)}
                  placeholder="General care instructions or follow-up context..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <input
                  type="checkbox"
                  checked={dosageConsent}
                  onChange={(e) => setDosageConsent(e.target.checked)}
                  className="mt-0.5 rounded text-[#132B67]"
                />
                <span>
                  Patient/customer consented to receive scheduled follow-up check-in reminders.
                </span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewDosageModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {saving ? 'Scheduling...' : 'Save Dosage Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Dosage Plan Start Date Modal (Supplement Shop) */}
      {rescheduleDosageTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Reschedule Dosage Plan — {rescheduleDosageTarget.patientName}
              </h3>
              <button
                type="button"
                onClick={() => setRescheduleDosageTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Update the first medicine start date to recalculate all upcoming unsent reminders. Already-sent reminder history is strictly preserved.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New First Medicine Start Date
              </label>
              <input
                type="date"
                value={rescheduleStartDate}
                onChange={(e) => setRescheduleStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleDosageTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !rescheduleStartDate}
                onClick={async () => {
                  const target = rescheduleDosageTarget;
                  setRescheduleDosageTarget(null);
                  await handlePlanAction(
                    target,
                    { firstMedicineDate: rescheduleStartDate },
                    `Rescheduled ${target.patientName}'s dosage plan to start ${rescheduleStartDate}.`
                  );
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
              >
                Save New Schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Human-Approval Popup Queue for Dosage & 72h Reminders */}
      {approvalQueue.length > 0 && (
        <FollowUpApprovalPopup
          tenant={tenant}
          smsConfig={smsConfig}
          items={approvalQueue}
          onClose={() => setApprovalQueue([])}
          onProcessed={refreshAll}
        />
      )}

      {/* New Follow-up Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">New Care Follow-up</h3>
              <button type="button" onClick={() => setShowNewModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateFollowUp} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Registered customer
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => {
                    const c = customers.find((x) => x.id === e.target.value);
                    setSelectedCustomerId(e.target.value);
                    if (c) {
                      setManualName(c.fullName);
                      setManualPhone(c.phone);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">Select customer (or type below)...</option>
                  {customers.filter((c) => !c.archived).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer name *
                  </label>
                  <input
                    type="text"
                    required
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Due date *
                  </label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Reminder time (optional)
                  </label>
                  <input
                    type="time"
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Reason for follow-up *
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. 14-day fertility supplement progress check"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <FollowUpActionPicker
                label="Recommended action *"
                value={recommendedActionCode}
                onChange={setRecommendedActionCode}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Schedule Follow-up'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Log Contact Modal */}
      {logModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Log Contact — {logModalItem.customerName}
              </h3>
              <button type="button" onClick={() => setLogModalItem(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleLogContact} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Contact method
                  </label>
                  <select
                    value={contactMethod}
                    onChange={(e) => setContactMethod(e.target.value as typeof contactMethod)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="call">Phone Call</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="sms">SMS</option>
                    <option value="in_person">In-Person Visit</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    New status
                  </label>
                  <select
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as FollowUpStatus)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="contacted">Contacted</option>
                    <option value="interested">Interested</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="completed">Completed</option>
                    <option value="no_further_action">No Further Action</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Conversation notes *
                </label>
                <textarea
                  rows={3}
                  required
                  value={contactNotes}
                  onChange={(e) => setContactNotes(e.target.value)}
                  placeholder="Summary of customer feedback and care advice given..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Outcome
                  </label>
                  <input
                    type="text"
                    value={contactOutcome}
                    onChange={(e) => setContactOutcome(e.target.value)}
                    placeholder="e.g. Will refill next Monday"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Next follow-up date (optional)
                  </label>
                  <input
                    type="date"
                    value={nextFollowUpDate}
                    onChange={(e) => setNextFollowUpDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLogModalItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Contact Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduleItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl space-y-4 animate-modal-in">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Reschedule Follow-up
            </h3>
            <form onSubmit={handleReschedule} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New follow-up date
                </label>
                <input
                  type="date"
                  required
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Time (optional)
                </label>
                <input
                  type="time"
                  value={newScheduledTime}
                  onChange={(e) => setNewScheduledTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRescheduleItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  Update Date
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reassign Employee Modal */}
      {reassignItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Reassign Follow-Up
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{reassignItem.customerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setReassignItem(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReassignSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Assign to Employee / Owner
                </label>
                <select
                  value={reassignUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setReassignUid(uid);
                    const found = assignableStaff.find((s) => s.uid === uid);
                    setReassignName(found ? found.name : '');
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">-- Unassigned --</option>
                  {assignableStaff.map((staff) => (
                    <option key={staff.uid} value={staff.uid}>
                      {staff.name} ({staff.roleLabel})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Assigned Display Name (optional override)
                </label>
                <input
                  type="text"
                  value={reassignName}
                  onChange={(e) => setReassignName(e.target.value)}
                  placeholder="e.g. Nurse Amina"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReassignItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Open Full Follow-Up Details Modal */}
      {detailItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl animate-modal-in my-auto">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {detailItem.customerName}
                  </h3>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusPillStyle(
                      detailItem.effectiveStatus
                    )}`}
                  >
                    {detailItem.effectiveStatus === 'moved_to_customers'
                      ? 'Moved to Customers'
                      : detailItem.effectiveStatus === 'no_further_action'
                        ? 'No Action'
                        : detailItem.effectiveStatus.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs font-mono-num text-slate-500 mt-0.5">
                  {detailItem.customerPhone || 'No phone number'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Subject / Reason</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{detailItem.reason}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Follow-Up Schedule</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatDate(detailItem.dueDate)}
                    {detailItem.scheduledTime ? ` at ${detailItem.scheduledTime}` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Assigned Employee</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {detailItem.assignedToName?.trim() || 'Unassigned'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Last Visit / Purchases</div>
                  <div className="text-slate-700 dark:text-slate-300 mt-0.5">
                    {detailItem.lastVisitDate ? formatDate(detailItem.lastVisitDate) : '—'}
                    {detailItem.previousPurchasesSummary ? ` · ${detailItem.previousPurchasesSummary}` : ''}
                  </div>
                </div>
              </div>

              {detailItem.customerNotes && (
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Customer Notes</div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                    {detailItem.customerNotes}
                  </div>
                </div>
              )}

              <div>
                <div className="text-[10px] font-bold uppercase text-slate-400 mb-1.5">
                  Full Conversation & Contact Log ({detailItem.conversations?.length || 0})
                </div>
                {!detailItem.conversations || detailItem.conversations.length === 0 ? (
                  <div className="p-3 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-slate-500">
                    No contact logs recorded yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {[...detailItem.conversations].reverse().map((conv, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700"
                      >
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span className="font-bold uppercase">
                            {conv.method} · {conv.staffName}
                          </span>
                          <span>{formatDateTime(conv.date)}</span>
                        </div>
                        <div className="mt-1 text-slate-800 dark:text-slate-200">{conv.notes}</div>
                        {conv.outcome && (
                          <div className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            Outcome: {conv.outcome}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {canWrite && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailItem;
                        setDetailItem(null);
                        setRescheduleItem(target);
                        setNewDueDate(target.dueDate || today);
                        setNewScheduledTime(target.scheduledTime || '');
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Reschedule
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailItem;
                        setDetailItem(null);
                        setReassignItem(target);
                        setReassignUid(target.assignedToUid || '');
                        setReassignName(target.assignedToName || '');
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Reassign
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailItem;
                        setDetailItem(null);
                        setLogModalItem(target);
                        setNextStatus(target.effectiveStatus === 'completed' ? 'completed' : 'contacted');
                        setNextFollowUpDate('');
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#132B67] text-white hover:bg-[#0F2557]"
                    >
                      Add Notes
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Predefined Follow-Up Action Workflow Modal (All 10 Real Workflows) */}
      {activeWorkflow && (
        <FollowUpActionWorkflowModal
          tenant={tenant}
          item={activeWorkflow.item}
          actionCode={activeWorkflow.actionCode}
          customer={
            customers.find((c) => c.id === activeWorkflow.item.customerId) || null
          }
          debts={debts}
          products={products}
          smsConfig={smsConfig}
          onClose={() => setActiveWorkflow(null)}
          onCompleted={async (feedbackText) => {
            setActiveWorkflow(null);
            setBanner({ type: 'success', text: feedbackText });
            await refreshAll();
          }}
          onOpenCallLog={(target) => {
            setLogModalItem(target);
            setContactMethod('call');
            setNextStatus(target.status === 'completed' ? 'completed' : 'contacted');
            setNextFollowUpDate('');
          }}
        />
      )}

      {/* Quick SMS / WhatsApp Composer Modal (Kiswahili & English + Channel Selection) */}
      {smsComposerContact && (
        <FollowUpSmsComposerModal
          tenant={tenant}
          smsConfig={smsConfig}
          contact={smsComposerContact}
          initialLanguage={language}
          onClose={() => setSmsComposerContact(null)}
          onSent={async (feedbackText) => {
            setSmsComposerContact(null);
            setBanner({ type: 'success', text: feedbackText });
            await refreshAll();
          }}
        />
      )}

      {/* Move Follow-Up Contact to Customers Modal (Duplicate Phone Protection + History Linking) */}
      {moveToCustomerTarget && (
        <MoveToCustomerModal
          tenant={tenant}
          customers={customers}
          target={moveToCustomerTarget}
          onClose={() => setMoveToCustomerTarget(null)}
          onTransferred={async (_res, feedbackText) => {
            setMoveToCustomerTarget(null);
            setBanner({ type: 'success', text: feedbackText });
            await refreshAll();
          }}
        />
      )}
    </div>
  );
}
