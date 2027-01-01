import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  CreditCard,
  Database,
  Edit3,
  Eye,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  LogIn,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Settings,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { useAuth } from '../contexts/AuthContext';
import { BackupCenterPanel } from './BackupCenterPanel';
import { ChangeShopOwnerModal } from './ChangeShopOwnerModal';
import { LoginAdsPanel } from './LoginAdsPanel';
import { OwnershipTransfersHub } from './OwnershipTransfersHub';
import { SuperAdminCommunicationView } from './SuperAdminCommunicationView';
import { WebsiteCmsPanel } from './WebsiteCmsPanel';
import { SubscriptionDateManagerModal } from '../components/SubscriptionDateManagerModal';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import {
  adminCreatePharmacy,
  adminUpdateTenantFull,
  adminUpdateTenantSubscription,
  createPlatformNotification,
  createSubscriptionPlan,
  DEFAULT_PLATFORM_SETTINGS,
  fetchPlatformSettings,
  listAllSubscriptionPayments,
  listAllTenantsAdmin,
  listAllUsersAdmin,
  listAuditLogs,
  listPlatformNotifications,
  listSubscriptionHistory,
  listSubscriptionPlans,
  listSupportAccessLogs,
  listSupportTickets,
  adminReviewCombinedSubscriptionBatch,
  adminUpdateShopSubscriptionDiscount,
  replySupportTicket,
  reviewSubscriptionPayment,
  savePlatformSettings,
  seedDefaultSubscriptionPlans,
  toggleSubscriptionPlan,
  updateSubscriptionPlan,
} from '../lib/firestoreService';
import {
  computeAdminOwnerSubscriptionSummary,
  getShopLocationLabel,
} from '../lib/multiShopEngine';
import {
  OFFICIAL_SUBSCRIPTION_PACKAGES,
  calculateSubscriptionPeriod,
  getPackageMetadata,
  resolveOfficialSubscriptionPlans,
  resolvePlanDurationDays,
} from '../lib/subscriptionPackages';
import {
  compressImageToDataUrl,
  formatDate,
  formatDateTime,
  formatMoney,
  isSafeMediaUrl,
} from '../lib/format';
import {
  BUSINESS_TYPE_LABELS,
  type AuditLog,
  type BillingCycle,
  type BusinessType,
  type PlatformNotification,
  type PlatformSettings,
  type SubscriptionHistoryEntry,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type SubscriptionStatus,
  type SupportAccessLog,
  type SupportTicket,
  type Tenant,
  type UserProfile,
} from '../types/erp';
import {
  HEALTHCARE_MODULE_LABELS,
  INDUSTRY_CONFIGS,
  type HealthcareModuleKey,
} from '../lib/industryModules';

type AdminTab =
  | 'dashboard'
  | 'multi_shop_billing'
  | 'pharmacy_oversight'
  | 'supplement_capital'
  | 'pharmacies'
  | 'ownership'
  | 'plans'
  | 'payments'
  | 'backups'
  | 'ads'
  | 'website'
  | 'settings'
  | 'sms'
  | 'communication_center'
  | 'support'
  | 'audit';

interface PharmacyOversightEmployeeRow {
  id: string;
  fullName: string;
  email: string;
  role: string;
  isActive: boolean;
  autoApproveSales: boolean;
}

interface PharmacyOversightTenantRow {
  tenantId: string;
  name: string;
  ownerName: string;
  ownerEmail: string;
  currency: string;
  subscriptionStatus: string;
  employeeCount: number;
  activeEmployees: number;
  employees: PharmacyOversightEmployeeRow[];
  confirmedSalesCount: number;
  pendingApprovalsCount: number;
  pendingApprovalsValue: number;
  rejectedSalesCount: number;
  confirmedRevenue: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  smsSentCount: number;
  smsFailedCount: number;
  smsConfigured: boolean;
  smsBalance: string;
}

interface PharmacyOversightConsolidated {
  pharmacyCount: number;
  totalEmployees: number;
  confirmedSalesCount: number;
  pendingApprovalsCount: number;
  rejectedSalesCount: number;
  confirmedRevenue: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  smsSentCount: number;
  smsFailedCount: number;
}

export function SuperAdminView({ onEnteredSupportShop }: { onEnteredSupportShop?: () => void } = {}) {
  const { enterSupportAccess, canApproveOwnershipTransfers } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [supportAccessLogs, setSupportAccessLogs] = useState<SupportAccessLog[]>([]);
  const [subscriptionHistory, setSubscriptionHistory] = useState<SubscriptionHistoryEntry[]>([]);
  const [subscriptionModalState, setSubscriptionModalState] = useState<{
    tenant: Tenant;
    pendingPayment?: SubscriptionPayment | null;
  } | null>(null);
  const [subHistorySearch, setSubHistorySearch] = useState('');
  const [batchReviewBusyId, setBatchReviewBusyId] = useState<string | null>(null);
  const [discountModalTenant, setDiscountModalTenant] = useState<Tenant | null>(null);
  const [discountAmountInput, setDiscountAmountInput] = useState<string>('0');
  const [discountOverrideInput, setDiscountOverrideInput] = useState<string>('');
  const [discountNoteInput, setDiscountNoteInput] = useState<string>('');
  const [changeOwnerTenant, setChangeOwnerTenant] = useState<Tenant | null>(null);
  const [supportModalTenant, setSupportModalTenant] = useState<Tenant | null>(null);
  const [supportReason, setSupportReason] = useState('');
  const [supportRestricted, setSupportRestricted] = useState(false);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>({
    id: 'default',
    ...DEFAULT_PLATFORM_SETTINGS,
    updatedAt: null,
  });

  // Register Pharmacy Modal
  const [showCreatePharmacy, setShowCreatePharmacy] = useState(false);
  const [newShop, setNewShop] = useState({
    name: '',
    tagline: '',
    businessType: 'pharmacy' as BusinessType,
    ownerId: '',
    ownerName: '',
    phone: '',
    email: '',
    address: '',
    region: '',
    district: '',
    currency: 'TZS',
    isPublicStorefront: true,
    isVerified: false,
    maxStaffAccounts: 5,
    subscriptionStatus: 'trial' as SubscriptionStatus,
    durationDays: 14,
  });

  // Edit Pharmacy / Healthcare Facility Modal
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [tenantTypeFilter, setTenantTypeFilter] = useState<'all' | BusinessType>('all');
  const [editShopForm, setEditShopForm] = useState({
    name: '',
    phone: '',
    address: '',
    logoUrl: '',
    isVerified: false,
    maxStaffAccounts: 5,
    isPublicStorefront: true,
    businessType: 'pharmacy' as BusinessType,
    enabledModules: [] as string[],
  });

  // Plan Create/Edit Modal
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [planForm, setPlanForm] = useState({
    name: '',
    billingCycle: 'monthly' as BillingCycle,
    price: '49900',
    currency: 'TZS',
    durationDays: '30',
    trialDays: '14',
    maxProducts: '500',
    maxEmployees: '5',
    description: '',
    featuresText: '',
    isActive: true,
  });

  // Payment Proof & Review
  const [viewProofPayment, setViewProofPayment] = useState<SubscriptionPayment | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Platform Settings Form
  const [psForm, setPsForm] = useState({ ...DEFAULT_PLATFORM_SETTINGS });

  // Platform SMS Form
  const [platSmsEnabled, setPlatSmsEnabled] = useState(false);
  const [platSmsSender, setPlatSmsSender] = useState('');
  const [platSmsToken, setPlatSmsToken] = useState('');
  const [testingSms, setTestingSms] = useState(false);
  const [platTestPhone, setPlatTestPhone] = useState('');
  const [platTestMessage, setPlatTestMessage] = useState('FertiCare ERP Platform NextSMS live diagnostic test.');
  const [sendingPlatTestSms, setSendingPlatTestSms] = useState(false);

  // Read-only Pharmacy Oversight State (System Admin)
  const [pharmacyOversightLoading, setPharmacyOversightLoading] = useState(false);
  const [pharmacyOversightError, setPharmacyOversightError] = useState<string | null>(null);
  const [pharmacyFilterId, setPharmacyFilterId] = useState<string>('');
  const [expandedPharmacyId, setExpandedPharmacyId] = useState<string | null>(null);
  const [pharmacyOversightConsolidated, setPharmacyOversightConsolidated] =
    useState<PharmacyOversightConsolidated | null>(null);
  const [pharmacyOversightRows, setPharmacyOversightRows] = useState<PharmacyOversightTenantRow[]>([]);

  const loadPharmacyOversight = useCallback(async (filterId = '') => {
    const user = auth.currentUser;
    if (!user) return;
    setPharmacyOversightLoading(true);
    setPharmacyOversightError(null);
    try {
      const idToken = await user.getIdToken();
      const qs = filterId ? `?tenantId=${encodeURIComponent(filterId)}` : '';
      const res = await safeFetchJson<{
        success?: boolean;
        consolidated?: PharmacyOversightConsolidated;
        pharmacies?: PharmacyOversightTenantRow[];
        error?: string;
      }>(`/api/admin/pharmacy-overview${qs}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      if (!res.ok || !res.data?.success) {
        setPharmacyOversightError(res.error || res.data?.error || 'Unable to load Pharmacy oversight report.');
      } else {
        setPharmacyOversightConsolidated(res.data.consolidated || null);
        setPharmacyOversightRows(Array.isArray(res.data.pharmacies) ? res.data.pharmacies : []);
      }
    } catch (err) {
      setPharmacyOversightError(err instanceof Error ? err.message : 'Unable to load Pharmacy oversight report.');
    } finally {
      setPharmacyOversightLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'pharmacy_oversight') {
      loadPharmacyOversight(pharmacyFilterId);
    }
  }, [activeTab, pharmacyFilterId, loadPharmacyOversight]);

  // System Admin Supplement Shops Capital & Profit Summary State
  const [suppCapLoading, setSuppCapLoading] = useState(false);
  const [suppCapError, setSuppCapError] = useState<string | null>(null);
  const [suppCapShopFilter, setSuppCapShopFilter] = useState<string>('');
  const [suppCapPeriod, setSuppCapPeriod] = useState<'all' | 'daily' | 'weekly' | 'monthly' | 'yearly'>('monthly');
  const [suppCapData, setSuppCapData] = useState<{
    consolidated: {
      shopCount: number;
      activeSalesCount: number;
      totalSalesRevenue: number;
      totalBuyingCostsCapital: number;
      grossProfit: number;
      operatingExpenses: number;
      netProfit: number;
      profitMarginPct: number;
      verifiedCostSalesCount: number;
      missingCostSalesCount: number;
      missingCostRevenue: number;
    };
    shops: Array<{
      tenantId: string;
      name: string;
      businessType: string;
      ownerName: string;
      currency: string;
      activeSalesCount: number;
      totalSalesRevenue: number;
      totalBuyingCostsCapital: number;
      grossProfit: number;
      operatingExpenses: number;
      netProfit: number;
      profitMarginPct: number;
      verifiedCostSalesCount: number;
      missingCostSalesCount: number;
      missingCostRevenue: number;
    }>;
  } | null>(null);

  const loadSupplementCapitalSummary = useCallback(
    async (tenantIdFilter: string, periodPreset: 'all' | 'daily' | 'weekly' | 'monthly' | 'yearly') => {
      const user = auth.currentUser;
      if (!user) return;
      setSuppCapLoading(true);
      setSuppCapError(null);
      try {
        const idToken = await user.getIdToken();
        const today = new Date().toISOString().slice(0, 10);
        const nowDate = new Date();
        let from = '';
        let to = '';
        if (periodPreset === 'daily') {
          from = today;
          to = today;
        } else if (periodPreset === 'weekly') {
          const w = new Date(nowDate.getTime() - 6 * 86_400_000);
          from = w.toISOString().slice(0, 10);
          to = today;
        } else if (periodPreset === 'monthly') {
          from = `${today.slice(0, 7)}-01`;
          to = today;
        } else if (periodPreset === 'yearly') {
          from = `${today.slice(0, 4)}-01-01`;
          to = today;
        }
        const params = new URLSearchParams();
        if (tenantIdFilter) params.set('tenantId', tenantIdFilter);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const qs = params.toString() ? `?${params.toString()}` : '';
        const res = await safeFetchJson<{
          success?: boolean;
          consolidated?: NonNullable<typeof suppCapData>['consolidated'];
          shops?: NonNullable<typeof suppCapData>['shops'];
          error?: string;
        }>(`/api/admin/supplement-capital-summary${qs}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!res.ok || !res.data?.success || !res.data.consolidated) {
          setSuppCapError(res.error || res.data?.error || 'Unable to load Supplement Shop capital summary.');
        } else {
          setSuppCapData({
            consolidated: res.data.consolidated,
            shops: Array.isArray(res.data.shops) ? res.data.shops : [],
          });
        }
      } catch (err) {
        setSuppCapError(err instanceof Error ? err.message : 'Unable to load Supplement Shop capital summary.');
      } finally {
        setSuppCapLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeTab === 'supplement_capital') {
      loadSupplementCapitalSummary(suppCapShopFilter, suppCapPeriod);
    }
  }, [activeTab, suppCapShopFilter, suppCapPeriod, loadSupplementCapitalSummary]);

  // Support Reply & Broadcast Notice
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [noticeTarget, setNoticeTarget] = useState('all');
  const [noticeSeverity, setNoticeSeverity] = useState<'info' | 'warning' | 'urgent'>('info');

  const hasAutoSyncedPlansRef = useRef(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tList, uList, initialPlans, payList, tkList, nList, logList, ps, saLogs, subHist] = await Promise.all([
        listAllTenantsAdmin(),
        listAllUsersAdmin(),
        listSubscriptionPlans(true),
        listAllSubscriptionPayments(),
        listSupportTickets(true),
        listPlatformNotifications(true),
        listAuditLogs(),
        fetchPlatformSettings(),
        listSupportAccessLogs(50).catch(() => []),
        listSubscriptionHistory().catch(() => []),
      ]);

      // Automatically sync the 4 official subscription packages into Firestore if missing or legacy plans are still active
      let pList = initialPlans;
      if (!hasAutoSyncedPlansRef.current) {
        const legacyPrices: Record<string, number> = {
          monthly: 50000,
          quarterly: 150000,
          semi_annual: 300000,
          annual: 600000,
        };
        const byId = new Map(initialPlans.map((p) => [p.id, p]));
        const missingOfficial = OFFICIAL_SUBSCRIPTION_PACKAGES.some((pkg) => !byId.has(pkg.id));
        const hasActiveLegacy = initialPlans.some(
          (p) => !p.id.startsWith('plan_') && p.isActive && legacyPrices[p.billingCycle] === p.price
        );
        if (missingOfficial || hasActiveLegacy) {
          hasAutoSyncedPlansRef.current = true;
          try {
            await seedDefaultSubscriptionPlans();
            pList = await listSubscriptionPlans(true);
          } catch {
            // Non-fatal: admin can also trigger Sync Official 4 Packages manually
          }
        }
      }

      setTenants(tList);
      setUsers(uList);
      setPlans(pList);
      setPayments(payList);
      setTickets(tkList);
      setNotifications(nList);
      setAuditLogs(logList);
      setSupportAccessLogs(saLogs);
      setSubscriptionHistory(subHist);
      setPlatformSettings(ps);
      setPsForm({
        platformName: ps.platformName,
        platformLogoUrl: ps.platformLogoUrl,
        platformDescription: ps.platformDescription,
        primaryColor: ps.primaryColor,
        supportPhone: ps.supportPhone,
        supportEmail: ps.supportEmail,
        website: ps.website,
        mobileMoneyNumber: ps.mobileMoneyNumber,
        mobileMoneyAccountName: ps.mobileMoneyAccountName,
        bankAccountNumber: ps.bankAccountNumber,
        bankName: ps.bankName,
        bankAccountName: ps.bankAccountName,
        defaultReceiptBranding: ps.defaultReceiptBranding,
        platformSmsEnabled: ps.platformSmsEnabled,
        platformSmsSenderId: ps.platformSmsSenderId,
        platformSmsHasToken: ps.platformSmsHasToken,
        platformSmsBalance: ps.platformSmsBalance,
        platformSmsLastCheckedAt: ps.platformSmsLastCheckedAt,
      });
      setPlatSmsEnabled(Boolean(ps.platformSmsEnabled));
      setPlatSmsSender(ps.platformSmsSenderId || '');
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to load admin console data.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const kpis = useMemo(() => {
    const nowMs = Date.now();
    const isTenantExpired = (t: Tenant) => {
      if (t.subscriptionStatus === 'expired' || t.subscriptionStatus === 'suspended') return true;
      const expMs = t.subscriptionExpiresAt?.toDate ? t.subscriptionExpiresAt.toDate().getTime() : 0;
      return expMs > 0 && expMs < nowMs;
    };
    const expiredShops = tenants.filter(isTenantExpired).length;
    const activeShops = tenants.filter(
      (t) => (t.subscriptionStatus === 'active' || t.subscriptionStatus === 'trial') && !isTenantExpired(t)
    ).length;
    const verifiedShops = tenants.filter((t) => t.isVerified).length;
    const pendingPays = payments.filter((p) => p.status === 'pending').length;
    const approvedRevenue = payments
      .filter((p) => p.status === 'approved')
      .reduce((acc, p) => acc + (p.amount || 0), 0);
    const openTickets = tickets.filter((t) => t.status !== 'resolved').length;
    const customerAccounts = users.filter((u) => u.role === 'customer').length;
    const shopStaffAndOwners = users.length - customerAccounts;
    return {
      totalShops: tenants.length,
      activeShops,
      expiredShops,
      verifiedShops,
      totalUsers: users.length,
      customerAccounts,
      shopStaffAndOwners,
      pendingPays,
      approvedRevenue,
      openTickets,
    };
  }, [tenants, users, payments, tickets]);

  const usersByUid = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users) map.set(u.uid || u.id, u);
    return map;
  }, [users]);

  const handleCreatePharmacy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShop.name.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      await adminCreatePharmacy({
        ...newShop,
        ownerId: newShop.ownerId.trim() || auth.currentUser?.uid || 'admin_created',
        subscriptionPlanId: plans[0]?.id || 'trial_14d',
        subscriptionPlanName: newShop.subscriptionStatus === 'trial' ? '14-Day Trial' : plans[0]?.name || 'Monthly',
      });
      setShowCreatePharmacy(false);
      setBanner({ type: 'success', text: `Registered pharmacy "${newShop.name.trim()}".` });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to register pharmacy.' });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateTenantFull = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;
    setSaving(true);
    setBanner(null);
    try {
      await adminUpdateTenantFull(editingTenant.id, {
        name: editShopForm.name.trim(),
        phone: editShopForm.phone.trim(),
        address: editShopForm.address.trim(),
        logoUrl: editShopForm.logoUrl,
        isVerified: editShopForm.isVerified,
        maxStaffAccounts: Number(editShopForm.maxStaffAccounts) || 5,
        isPublicStorefront: editShopForm.isPublicStorefront,
        businessType: editShopForm.businessType,
        enabledModules: editShopForm.businessType === 'pharmacy' ? [] : editShopForm.enabledModules,
        departments: INDUSTRY_CONFIGS[editShopForm.businessType]?.defaultDepartments || [],
      });
      setEditingTenant(null);
      setBanner({ type: 'success', text: `Updated facility "${editShopForm.name.trim()}" (${BUSINESS_TYPE_LABELS[editShopForm.businessType]}).` });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planForm.name.trim()) return;
    setSaving(true);
    setBanner(null);
    const payload = {
      name: planForm.name.trim(),
      billingCycle: planForm.billingCycle,
      price: Number(planForm.price) || 0,
      currency: planForm.currency.trim() || 'TZS',
      durationDays: Number(planForm.durationDays) || 30,
      trialDays: Number(planForm.trialDays) || 0,
      maxProducts: Number(planForm.maxProducts) || 500,
      maxEmployees: Number(planForm.maxEmployees) || 5,
      features: planForm.featuresText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      description: planForm.description.trim(),
      isActive: planForm.isActive,
    };
    try {
      if (editingPlan) {
        await updateSubscriptionPlan(editingPlan.id, payload);
        setBanner({ type: 'success', text: `Updated subscription plan "${payload.name}".` });
      } else {
        await createSubscriptionPlan(payload);
        setBanner({ type: 'success', text: `Created subscription plan "${payload.name}".` });
      }
      setShowPlanModal(false);
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save plan.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSeedPlans = async () => {
    setSaving(true);
    setBanner(null);
    try {
      await seedDefaultSubscriptionPlans();
      setBanner({
        type: 'success',
        text: 'Synced the 4 official packages: 1 Month (TZS 49,900), 3 Months (TZS 119,000), 6 Months (TZS 249,000), and 1 Year (TZS 499,000).',
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Seeding failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleReviewPayment = async (pay: SubscriptionPayment, decision: 'approved' | 'rejected') => {
    setSaving(true);
    setBanner(null);
    try {
      const plan = plans.find((p) => p.id === pay.planId);
      const durationDays = resolvePlanDurationDays(pay, plans);
      await reviewSubscriptionPayment(
        pay,
        decision,
        reviewNotes[pay.id] || (decision === 'approved' ? 'Verified and extended.' : 'Payment could not be verified.'),
        durationDays,
        plan?.maxEmployees
      );
      setBanner({
        type: 'success',
        text: `${decision === 'approved' ? `Approved (${durationDays} days)` : 'Rejected'} payment ${pay.transactionReference} for ${pay.tenantName}.`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Payment review failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSavePlatformSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      await savePlatformSettings(psForm);
      setBanner({ type: 'success', text: 'Platform branding and payment instructions saved.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save platform settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSavePlatformSms = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) return;
    setSaving(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ saved?: boolean; error?: string }>('/api/admin/sms/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          platformSmsEnabled: platSmsEnabled,
          platformSmsSenderId: platSmsSender.trim(),
          apiToken: platSmsToken.trim(),
        }),
      });
      if (!res.ok) {
        setBanner({ type: 'error', text: res.error || 'Failed to save platform SMS settings.' });
        return;
      }
      setPlatSmsToken('');
      setBanner({ type: 'success', text: 'Platform NextSMS configuration saved securely.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestPlatformSms = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setTestingSms(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{
        connected?: boolean;
        balance?: string;
        error?: string;
        endpointUsed?: string;
        authMode?: string;
      }>('/api/admin/sms/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({}),
      });
      if (!res.ok || !res.data?.connected) {
        setBanner({ type: 'error', text: res.error || res.data?.error || 'Platform NextSMS connection failed.' });
      } else {
        const meta = [res.data.endpointUsed, res.data.authMode].filter(Boolean).join(' · ');
        setBanner({
          type: 'success',
          text: `Platform NextSMS connected! Balance: ${res.data.balance || 'Verified'}${meta ? ` (${meta})` : ''}`,
        });
      }
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Test failed.' });
    } finally {
      setTestingSms(false);
    }
  };

  const handleSendPlatformTestSms = async () => {
    const user = auth.currentUser;
    if (!user || !platTestPhone.trim()) return;
    setSendingPlatTestSms(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{
        success?: boolean;
        sent?: boolean;
        status?: string;
        messageId?: string;
        to?: string;
        senderId?: string;
        error?: string;
        endpointUsed?: string;
        authMode?: string;
        httpStatus?: number;
      }>('/api/admin/sms/send-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          toPhone: platTestPhone.trim(),
          to: platTestPhone.trim(),
          message: platTestMessage.trim() || 'FertiCare ERP Platform NextSMS live test.',
          requestId: generateRequestId('plat_test'),
        }),
      });
      const accepted = res.ok && Boolean(res.data?.success || res.data?.sent);
      if (!accepted) {
        setBanner({
          type: 'error',
          text: res.error || res.data?.error || `Platform test SMS failed (HTTP ${res.data?.httpStatus || res.status}).`,
        });
      } else {
        const meta = [res.data?.endpointUsed, res.data?.authMode].filter(Boolean).join(' · ');
        const refPart = res.data?.messageId ? ` · Ref: ${res.data.messageId}` : '';
        const statusLabel = res.data?.status === 'delivered' ? 'delivered' : 'submitted to NextSMS';
        setBanner({
          type: 'success',
          text: `Platform test SMS ${statusLabel}${meta ? ` (${meta})` : ''} for ${res.data?.to || platTestPhone.trim()} (Sender: ${res.data?.senderId || platSmsSender || 'Platform'}${refPart}).`,
        });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Test SMS dispatch failed.' });
    } finally {
      setSendingPlatTestSms(false);
    }
  };

  const handleBroadcastNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noticeTitle.trim() || !noticeMessage.trim()) return;
    setSaving(true);
    try {
      await createPlatformNotification({
        title: noticeTitle.trim(),
        message: noticeMessage.trim(),
        targetTenantId: noticeTarget,
        severity: noticeSeverity,
      });
      setNoticeTitle('');
      setNoticeMessage('');
      setBanner({ type: 'success', text: 'Platform notification published.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to broadcast notice.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="SUPER ADMIN CONSOLE"
        title="Platform Administrator Console"
        subtitle={`${platformSettings.platformName} global control center — manage pharmacies, plans, payments, SMS gateway, and support.`}
        icon={<LayoutDashboard className="w-4 h-4 text-white" />}
        meta={
          <div className="font-mono-num">
            <strong className="text-white">{kpis.totalShops}</strong> shops ·{' '}
            <strong className="text-white">{kpis.pendingPays}</strong> pending payments
          </div>
        }
        actions={
          <button
            type="button"
            disabled={loading}
            onClick={loadAll}
            className="erp-btn-hero-primary disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh All
          </button>
        }
      />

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

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
            { id: 'multi_shop_billing', label: 'Multi-Shop Owners & Billing', icon: <Building2 className="w-3.5 h-3.5" /> },
            { id: 'pharmacy_oversight', label: 'Pharmacy Oversight', icon: <TrendingUp className="w-3.5 h-3.5" /> },
            { id: 'supplement_capital', label: 'Supplement Capital', icon: <Wallet className="w-3.5 h-3.5" /> },
            { id: 'pharmacies', label: `Manage Shops (${tenants.length})`, icon: <Building2 className="w-3.5 h-3.5" /> },
            { id: 'ownership', label: 'Ownership Transfers (3 Options)', icon: <UserCheck className="w-3.5 h-3.5" /> },
            { id: 'plans', label: `Plans (${plans.length})`, icon: <CreditCard className="w-3.5 h-3.5" /> },
            {
              id: 'payments',
              label: `Payments${kpis.pendingPays > 0 ? ` (${kpis.pendingPays} pending)` : ''}`,
              icon: <CheckCircle2 className="w-3.5 h-3.5" />,
            },
            { id: 'backups', label: 'Backup & Recovery', icon: <Database className="w-3.5 h-3.5" /> },
            { id: 'ads', label: 'Paid Login Ads', icon: <Megaphone className="w-3.5 h-3.5" /> },
            { id: 'website', label: 'Website & CMS', icon: <Globe className="w-3.5 h-3.5" /> },
            { id: 'settings', label: 'Platform Settings', icon: <Settings className="w-3.5 h-3.5" /> },
            { id: 'sms', label: 'Platform SMS', icon: <KeyRound className="w-3.5 h-3.5" /> },
            { id: 'communication_center', label: 'Communication Center', icon: <MessageSquare className="w-3.5 h-3.5" /> },
            {
              id: 'support',
              label: `Support & Notices${kpis.openTickets > 0 ? ` (${kpis.openTickets})` : ''}`,
              icon: <LifeBuoy className="w-3.5 h-3.5" />,
            },
            { id: 'audit', label: 'Audit Trail', icon: <History className="w-3.5 h-3.5" /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeTab === t.id
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* MULTI-SHOP OWNERS, COMBINED BATCHES & PER-SHOP SUBSCRIPTION CONTROLS */}
      {activeTab === 'multi_shop_billing' && (() => {
        const ownerSummaryResult = computeAdminOwnerSubscriptionSummary(tenants, payments, plans);
        const ownerGroups = ownerSummaryResult.groups;
        const pendingCombinedMap = new Map<string, SubscriptionPayment[]>();
        for (const p of payments) {
          if (p.status === 'pending' && p.combinedBatchId && p.paymentScope === 'combined_multi_shop') {
            const arr = pendingCombinedMap.get(p.combinedBatchId) || [];
            arr.push(p);
            pendingCombinedMap.set(p.combinedBatchId, arr);
          }
        }
        const pendingCombinedBatches = Array.from(pendingCombinedMap.entries());
        const totalApprovedPlatformRevenue = ownerSummaryResult.totalConfirmedPlatformRevenue;
        const totalExpectedCycleRevenue = ownerGroups.reduce(
          (sum, o) => sum + o.shops.reduce((s2, sh) => s2 + sh.planPrice, 0),
          0
        );
        const multiShopOwnersCount = ownerGroups.filter((o) => o.totalShops >= 2).length;

        const handleBatchDecision = async (batchId: string, batchPays: SubscriptionPayment[], decision: 'approved' | 'rejected') => {
          setBatchReviewBusyId(batchId);
          setBanner(null);
          try {
            const res = await adminReviewCombinedSubscriptionBatch({
              paymentIds: batchPays.map((p) => p.id),
              decision,
              adminNotes:
                decision === 'approved'
                  ? `Approved combined multi-shop batch ${batchId} (${batchPays.length} shops)`
                  : `Rejected combined multi-shop batch ${batchId}`,
            });
            await loadAll();
            setBanner({
              type: 'success',
              text: `Combined batch ${batchId} ${decision}: ${res.processedCount} shop allocation(s) processed${res.skippedCount ? `, ${res.skippedCount} skipped` : ''}.`,
            });
          } catch (err) {
            setBanner({
              type: 'error',
              text: err instanceof Error ? err.message : 'Batch review failed.',
            });
          } finally {
            setBatchReviewBusyId(null);
          }
        };

        const handleSaveDiscount = async (e: React.FormEvent) => {
          e.preventDefault();
          if (!discountModalTenant) return;
          setSaving(true);
          setBanner(null);
          try {
            const discountNum = Math.max(0, Number(discountAmountInput) || 0);
            const overrideRaw = discountOverrideInput.trim();
            const overrideNum = overrideRaw ? Math.max(0, Number(overrideRaw) || 0) : undefined;
            await adminUpdateShopSubscriptionDiscount({
              tenantId: discountModalTenant.id,
              discountAmount: discountNum,
              discountNote: discountNoteInput.trim(),
              priceOverride: overrideNum,
            });
            setDiscountModalTenant(null);
            await loadAll();
            setBanner({
              type: 'success',
              text: `Updated authorized subscription discount for ${discountModalTenant.name} and recorded audit log.`,
            });
          } catch (err) {
            setBanner({
              type: 'error',
              text: err instanceof Error ? err.message : 'Failed to update discount.',
            });
          } finally {
            setSaving(false);
          }
        };

        return (
          <div className="space-y-6">
            {/* Top Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Account Owners</div>
                <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">
                  {ownerSummaryResult.totalOwners}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {multiShopOwnersCount} own 2+ shops · {tenants.length} total shops
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Pending Combined Batches</div>
                <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                  {pendingCombinedBatches.length}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">Multi-shop payments awaiting review</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Per-Shop Cycle Revenue Potential</div>
                <div className="text-xl font-extrabold text-[#132B67] dark:text-sky-400 mt-1 tabular-nums">
                  {formatMoney(totalExpectedCycleRevenue, 'TZS')}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">Sum of active per-shop rates</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <div className="text-[11px] font-semibold uppercase text-slate-500">Approved Subscription Revenue</div>
                <div className="text-xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                  {formatMoney(totalApprovedPlatformRevenue, 'TZS')}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">Verified across all owners</div>
              </div>
            </div>

            {/* Pending Combined Multi-Shop Payment Batches */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Pending Combined Multi-Shop Payment Batches ({pendingCombinedBatches.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Approve or reject all shop allocations in one combined payment atomically. Unpaid shops are never activated.
                  </p>
                </div>
              </div>

              {pendingCombinedBatches.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">No pending combined multi-shop batches right now.</p>
              ) : (
                <div className="space-y-3">
                  {pendingCombinedBatches.map(([batchId, batchPays]) => {
                    const batchTotal = batchPays.reduce((s, p) => s + Number(p.amount || 0), 0);
                    const refCode = batchPays[0]?.transactionReference || '-';
                    const busy = batchReviewBusyId === batchId;
                    return (
                      <div
                        key={batchId}
                        className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 dark:bg-amber-950/20 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                              Batch {batchId} · {batchPays.length} Shops · Ref: <span className="font-mono">{refCode}</span>
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300">
                              Combined Total: <strong>{formatMoney(batchTotal, batchPays[0]?.currency || 'TZS')}</strong> · Method:{' '}
                              {batchPays[0]?.paymentMethod}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleBatchDecision(batchId, batchPays, 'approved')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-60"
                            >
                              {busy ? 'Processing...' : `Approve All (${batchPays.length})`}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleBatchDecision(batchId, batchPays, 'rejected')}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-60"
                            >
                              Reject Batch
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {batchPays.map((p) => (
                            <div key={p.id} className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">
                              <div className="font-bold text-slate-900 dark:text-white">{p.tenantName}</div>
                              <div className="text-slate-500">
                                {p.planName} · <strong>{formatMoney(p.amount, p.currency)}</strong>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Owner-by-Owner & Per-Shop Subscription Breakdown */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  All Account Owners — Consolidated Owner Revenue vs Per-Shop Breakdown
                </h3>
                <p className="text-xs text-slate-500">
                  Official per-shop rates: 1M TZS 49,900 · 3M TZS 119,000 · 6M TZS 249,000 · 1Y TZS 499,000. Configure authorized per-shop discounts or edit individual shop subscriptions below.
                </p>
              </div>

              <div className="space-y-4">
                {ownerGroups.map((owner) => {
                  const ownerTrialShops = owner.shops.filter((sh) => sh.subscriptionStatus === 'trial' && !sh.isExpired).length;
                  const ownerCycleTotal = owner.shops.reduce((sum, sh) => sum + sh.planPrice, 0);
                  return (
                    <div
                      key={owner.ownerId}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700">
                        <div>
                          <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                            {owner.ownerName}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 ml-2">({owner.ownerId.slice(0, 12)})</span>
                          <span className="ml-2 px-2 py-0.5 rounded bg-[#132B67] text-white text-[10px] font-bold">
                            {owner.totalShops} {owner.totalShops === 1 ? 'Shop' : 'Shops'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <span className="text-emerald-700 font-semibold">{owner.activeShops} Active</span>
                          <span className="text-amber-700 font-semibold">{ownerTrialShops} Trial</span>
                          <span className="text-rose-700 font-semibold">{owner.expiredShops} Expired</span>
                          <span className="text-slate-700 dark:text-slate-300">
                            Owner Approved Rev: <strong>{formatMoney(owner.totalConfirmedRevenue, 'TZS')}</strong>
                          </span>
                          <span className="text-slate-600 dark:text-slate-400">
                            Cycle Total: <strong>{formatMoney(ownerCycleTotal, 'TZS')}</strong>
                          </span>
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 text-[10px] uppercase font-bold text-slate-400">
                            <tr>
                              <th className="px-4 py-2">Shop & Location</th>
                              <th className="px-3 py-2">Package</th>
                              <th className="px-3 py-2">Status & Expiry</th>
                              <th className="px-3 py-2 text-right">Per-Shop Rate</th>
                              <th className="px-3 py-2 text-right">Discount</th>
                              <th className="px-3 py-2 text-right">Approved Paid</th>
                              <th className="px-4 py-2 text-right">Admin Controls</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {owner.shops.map((s) => {
                              const fullTenant = tenants.find((x) => x.id === s.tenantId);
                              const shopCurrency = fullTenant?.currency || 'TZS';
                              return (
                                <tr key={s.tenantId}>
                                  <td className="px-4 py-2.5">
                                    <div className="font-bold text-slate-900 dark:text-white">{s.shopName}</div>
                                    <div className="text-[11px] text-slate-500">
                                      {fullTenant ? getShopLocationLabel(fullTenant) : s.locationLabel} · <span className="font-mono">{s.tenantId.slice(0, 14)}</span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">{s.planName}</td>
                                  <td className="px-3 py-2.5">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        s.isExpired
                                          ? 'bg-rose-100 text-rose-700'
                                          : s.subscriptionStatus === 'trial'
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-emerald-100 text-emerald-800'
                                      }`}
                                    >
                                      {s.isExpired ? 'Expired' : s.subscriptionStatus}
                                    </span>
                                    <div className="text-[10px] text-slate-500 mt-0.5">
                                      {s.expiryDateIso || '-'}
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                                    {formatMoney(s.planPrice, shopCurrency)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-emerald-700 tabular-nums">
                                    {s.discountAmount > 0 ? `-${formatMoney(s.discountAmount, shopCurrency)}` : '-'}
                                  </td>
                                  <td className="px-3 py-2.5 text-right font-bold tabular-nums">
                                    {formatMoney(s.confirmedRevenue, shopCurrency)}
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    {fullTenant && (
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDiscountModalTenant(fullTenant);
                                            setDiscountAmountInput(String(fullTenant.subscriptionDiscountAmount ?? 0));
                                            setDiscountOverrideInput(
                                              fullTenant.subscriptionPriceOverride ? String(fullTenant.subscriptionPriceOverride) : ''
                                            );
                                            setDiscountNoteInput(fullTenant.subscriptionDiscountNote || '');
                                          }}
                                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                        >
                                          Set Discount
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setSubscriptionModalState({ tenant: fullTenant })}
                                          className="px-2 py-1 rounded bg-[#132B67] text-white text-[11px] font-semibold hover:bg-[#0F2557]"
                                        >
                                          Dates / Plan
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Discount / Price Override Modal */}
            {discountModalTenant && (
              <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
                <form
                  onSubmit={handleSaveDiscount}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4"
                >
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Configure Per-Shop Discount — {discountModalTenant.name}
                  </h3>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Authorized Discount Amount (TZS per billing cycle)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={discountAmountInput}
                      onChange={(e) => setDiscountAmountInput(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Optional Custom Price Override (TZS — leave blank to use standard plan rate)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={discountOverrideInput}
                      onChange={(e) => setDiscountOverrideInput(e.target.value)}
                      placeholder="Leave empty for standard package price"
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Authorization Note (Recorded in Audit Log)
                    </label>
                    <input
                      type="text"
                      value={discountNoteInput}
                      onChange={(e) => setDiscountNoteInput(e.target.value)}
                      placeholder="e.g. Multi-branch partner discount approved"
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setDiscountModalTenant(null)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-600 rounded-lg bg-slate-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#132B67] rounded-lg disabled:opacity-60"
                    >
                      {saving ? 'Saving...' : 'Save Authorized Discount'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        );
      })()}

      {/* SUPPLEMENT SHOPS CAPITAL & PROFIT SUMMARY (SYSTEM ADMIN ONLY) */}
      {activeTab === 'supplement_capital' && (() => {
        const supplementShopsList = tenants.filter(
          (t) => t.businessType === 'supplement_shop' || t.businessType === 'fertility_care'
        );
        return (
          <div className="space-y-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                    Supplement Shops — Buying Costs (Capital) &amp; Profit Summary
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Platform-wide financial oversight strictly across registered Supplement Shops. Filter by individual shop and period.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={suppCapShopFilter}
                    onChange={(e) => setSuppCapShopFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100"
                  >
                    <option value="">All Supplement Shops ({supplementShopsList.length})</option>
                    {supplementShopsList.map((shop) => (
                      <option key={shop.id} value={shop.id}>
                        {shop.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={suppCapPeriod}
                    onChange={(e) =>
                      setSuppCapPeriod(e.target.value as 'all' | 'daily' | 'weekly' | 'monthly' | 'yearly')
                    }
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100"
                  >
                    <option value="daily">Daily (Today)</option>
                    <option value="weekly">Weekly (7 Days)</option>
                    <option value="monthly">Monthly (This Month)</option>
                    <option value="yearly">Yearly (This Year)</option>
                    <option value="all">All Time</option>
                  </select>
                  <button
                    type="button"
                    disabled={suppCapLoading}
                    onClick={() => loadSupplementCapitalSummary(suppCapShopFilter, suppCapPeriod)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${suppCapLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>

              {suppCapError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {suppCapError}
                </div>
              )}

              {suppCapData && (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                    <div className="col-span-2 rounded-xl bg-slate-900 dark:bg-slate-950 text-white p-4">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                        TOTAL BUYING COSTS (CAPITAL)
                      </div>
                      <div className="mt-1 text-2xl font-mono-num font-extrabold">
                        {formatMoney(suppCapData.consolidated.totalBuyingCostsCapital, 'TZS')}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-300">
                        Across {suppCapData.consolidated.shopCount} supplement shop(s) ·{' '}
                        {suppCapData.consolidated.verifiedCostSalesCount}/{suppCapData.consolidated.activeSalesCount} verified
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Total Revenue</div>
                      <div className="mt-1 text-base font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(suppCapData.consolidated.totalSalesRevenue, 'TZS')}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Gross Profit</div>
                      <div className="mt-1 text-base font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(suppCapData.consolidated.grossProfit, 'TZS')}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Operating Expenses</div>
                      <div className="mt-1 text-base font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(suppCapData.consolidated.operatingExpenses, 'TZS')}
                      </div>
                    </div>
                    <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3.5">
                      <div className="text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
                        Net Profit ({suppCapData.consolidated.profitMarginPct.toFixed(1)}%)
                      </div>
                      <div className="mt-1 text-base font-mono-num font-bold text-emerald-800 dark:text-emerald-300">
                        {formatMoney(suppCapData.consolidated.netProfit, 'TZS')}
                      </div>
                    </div>
                  </div>

                  {suppCapData.consolidated.missingCostSalesCount > 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                      <span>
                        <strong>{suppCapData.consolidated.missingCostSalesCount} sale record(s)</strong> (revenue{' '}
                        {formatMoney(suppCapData.consolidated.missingCostRevenue, 'TZS')}) are missing purchase cost data and are explicitly flagged below.
                      </span>
                    </div>
                  )}

                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-semibold uppercase text-slate-500">
                          <th className="px-4 py-3">Supplement Shop</th>
                          <th className="px-4 py-3 text-right">Sales</th>
                          <th className="px-4 py-3 text-right">Revenue</th>
                          <th className="px-4 py-3 text-right">Buying Cost (Capital)</th>
                          <th className="px-4 py-3 text-right">Gross Profit</th>
                          <th className="px-4 py-3 text-right">Expenses</th>
                          <th className="px-4 py-3 text-right">Net Profit</th>
                          <th className="px-4 py-3 text-right">Margin</th>
                          <th className="px-4 py-3 text-right">Missing Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {suppCapData.shops.map((row) => (
                          <tr key={row.tenantId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{row.name}</div>
                              <div className="text-[11px] text-slate-500">{row.ownerName || row.businessType}</div>
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num">{row.activeSalesCount}</td>
                            <td className="px-4 py-3 text-right font-mono-num font-semibold">
                              {formatMoney(row.totalSalesRevenue, row.currency)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                              {formatMoney(row.totalBuyingCostsCapital, row.currency)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                              {formatMoney(row.grossProfit, row.currency)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num">
                              {formatMoney(row.operatingExpenses, row.currency)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num font-bold">
                              {formatMoney(row.netProfit, row.currency)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num">
                              {row.profitMarginPct.toFixed(1)}%
                            </td>
                            <td className="px-4 py-3 text-right font-mono-num">
                              {row.missingCostSalesCount > 0 ? (
                                <span className="font-semibold text-amber-700 dark:text-amber-400">
                                  {row.missingCostSalesCount} flagged
                                </span>
                              ) : (
                                <span className="text-emerald-700 dark:text-emerald-400">Verified</span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {suppCapData.shops.length === 0 && (
                          <tr>
                            <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                              No Supplement Shops found for the selected filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* READ-ONLY PHARMACY OVERSIGHT (SYSTEM ADMIN) */}
      {activeTab === 'pharmacy_oversight' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                    Consolidated Pharmacy Oversight
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    <Eye className="w-3 h-3" />
                    Read-Only Supervision
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Monitor confirmed Pharmacy sales, COGS, Gross/Net Profit, staff accounts, pending approval queues, and NextSMS delivery exclusively across registered Pharmacy tenants without disrupting normal shop operations.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={pharmacyFilterId}
                  onChange={(e) => setPharmacyFilterId(e.target.value)}
                  className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100"
                >
                  <option value="">All Pharmacies ({tenants.filter((t) => t.businessType === 'pharmacy').length})</option>
                  {tenants
                    .filter((t) => t.businessType === 'pharmacy')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.ownerName})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={() => loadPharmacyOversight(pharmacyFilterId)}
                  disabled={pharmacyOversightLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0f2252] disabled:opacity-60 rounded-xl"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${pharmacyOversightLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {pharmacyOversightError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{pharmacyOversightError}</span>
              </div>
            )}

            {pharmacyOversightConsolidated && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <ErpStatCard
                  label="Pharmacies Monitored"
                  value={pharmacyOversightConsolidated.pharmacyCount.toLocaleString()}
                  sub={`${pharmacyOversightConsolidated.totalEmployees.toLocaleString()} total pharmacy staff`}
                  icon={<Building2 className="w-5 h-5" />}
                  featured
                />
                <ErpStatCard
                  label="Confirmed Pharmacy Sales"
                  value={formatMoney(pharmacyOversightConsolidated.confirmedRevenue, 'TZS')}
                  sub={`${pharmacyOversightConsolidated.confirmedSalesCount.toLocaleString()} confirmed · COGS ${formatMoney(pharmacyOversightConsolidated.totalCogs, 'TZS')}`}
                  icon={<Wallet className="w-5 h-5" />}
                  tone="emerald"
                />
                <ErpStatCard
                  label="Consolidated Net Profit"
                  value={formatMoney(pharmacyOversightConsolidated.netProfit, 'TZS')}
                  sub={`Gross ${formatMoney(pharmacyOversightConsolidated.grossProfit, 'TZS')} · Margin ${pharmacyOversightConsolidated.profitMarginPct.toFixed(1)}%`}
                  icon={<TrendingUp className="w-5 h-5" />}
                  tone={pharmacyOversightConsolidated.netProfit >= 0 ? 'sky' : 'rose'}
                />
                <ErpStatCard
                  label="Approvals & SMS Health"
                  value={`${pharmacyOversightConsolidated.pendingApprovalsCount} pending`}
                  sub={`${pharmacyOversightConsolidated.smsSentCount} SMS sent · ${pharmacyOversightConsolidated.smsFailedCount} failed`}
                  icon={<ClipboardCheck className="w-5 h-5" />}
                  tone={pharmacyOversightConsolidated.pendingApprovalsCount > 0 || pharmacyOversightConsolidated.smsFailedCount > 0 ? 'amber' : 'navy'}
                />
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Pharmacy &amp; Owner</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Staff</th>
                    <th className="py-2.5 px-3 text-right">Confirmed Sales</th>
                    <th className="py-2.5 px-3 text-right">COGS</th>
                    <th className="py-2.5 px-3 text-right">Expenses</th>
                    <th className="py-2.5 px-3 text-right">Net Profit</th>
                    <th className="py-2.5 px-3 text-right">Margin</th>
                    <th className="py-2.5 px-3 text-right">Pending / Rejected</th>
                    <th className="py-2.5 px-3 text-right">NextSMS</th>
                    <th className="py-2.5 px-3 text-right">Roster</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pharmacyOversightLoading && pharmacyOversightRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-500">
                        Loading consolidated Pharmacy metrics...
                      </td>
                    </tr>
                  ) : pharmacyOversightRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-500">
                        No Pharmacy tenants matched the selected filter.
                      </td>
                    </tr>
                  ) : (
                    pharmacyOversightRows.map((row) => {
                      const isExpanded = expandedPharmacyId === row.tenantId;
                      return (
                        <React.Fragment key={row.tenantId}>
                          <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900 dark:text-white">{row.name}</div>
                              <div className="text-[11px] text-slate-500">{row.ownerName || row.ownerEmail}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                                  row.subscriptionStatus === 'active'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    : row.subscriptionStatus === 'expired' || row.subscriptionStatus === 'suspended'
                                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                      : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {row.subscriptionStatus}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num">
                              <span className="font-semibold text-slate-900 dark:text-white">{row.activeEmployees}</span>
                              <span className="text-slate-400">/{row.employeeCount}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                              <div>{formatMoney(row.confirmedRevenue, row.currency)}</div>
                              <div className="text-[10px] font-normal text-slate-500">{row.confirmedSalesCount} sales</div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatMoney(row.totalCogs, row.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatMoney(row.totalExpenses, row.currency)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono-num font-bold whitespace-nowrap ${
                                row.netProfit >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {formatMoney(row.netProfit, row.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 dark:text-slate-300">
                              {row.profitMarginPct.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span className="font-semibold text-amber-700 dark:text-amber-400">
                                {row.pendingApprovalsCount} pending
                              </span>
                              <div className="text-[10px] text-slate-500">{row.rejectedSalesCount} rejected</div>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1 font-mono-num text-slate-700 dark:text-slate-200">
                                <MessageSquare className="w-3 h-3 text-sky-500" />
                                {row.smsSentCount}
                                {row.smsFailedCount > 0 && (
                                  <span className="text-rose-600 font-semibold">({row.smsFailedCount} fail)</span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {row.smsConfigured ? row.smsBalance || 'Configured' : 'Not configured'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => setExpandedPharmacyId(isExpanded ? null : row.tenantId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                              >
                                <Users className="w-3 h-3" />
                                {isExpanded ? 'Hide' : 'Staff'}
                                {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/80 dark:bg-slate-800/30">
                              <td colSpan={11} className="p-4">
                                <div className="space-y-2">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                    Staff Roster &amp; Approval Privileges — {row.name} (Read-Only)
                                  </div>
                                  {row.employees.length === 0 ? (
                                    <p className="text-xs text-slate-500">No staff accounts registered for this pharmacy.</p>
                                  ) : (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                      {row.employees.map((emp) => (
                                        <div
                                          key={emp.id}
                                          className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                                        >
                                          <div className="min-w-0">
                                            <div className="font-semibold text-slate-900 dark:text-white truncate">
                                              {emp.fullName || emp.email}
                                            </div>
                                            <div className="text-[11px] text-slate-500 truncate">
                                              {emp.role || 'Staff'} · {emp.email}
                                            </div>
                                          </div>
                                          <div className="flex flex-col items-end gap-1 shrink-0">
                                            <span
                                              className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded ${
                                                emp.isActive
                                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                                  : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                              }`}
                                            >
                                              {emp.isActive ? 'Active' : 'Inactive'}
                                            </span>
                                            {emp.autoApproveSales && (
                                              <span className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold">
                                                Auto-Approve
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* OWNERSHIP TRANSFERS HUB (3 Admin-Approved Options) */}
      {activeTab === 'ownership' && (
        <OwnershipTransfersHub
          tenants={tenants}
          users={users}
          canApproveOwnershipTransfers={canApproveOwnershipTransfers}
          onOpenDirectTransfer={(t) => setChangeOwnerTenant(t)}
          onRefreshAll={loadAll}
        />
      )}

      {/* TAB 1: DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <ErpStatCard
              label="Registered Pharmacies"
              value={kpis.totalShops.toLocaleString()}
              sub={`${kpis.verifiedShops} verified on marketplace`}
              icon={<Building2 className="w-5 h-5" />}
              featured
              onClick={() => setActiveTab('pharmacies')}
            />
            <ErpStatCard
              label="Active Subscriptions"
              value={kpis.activeShops.toLocaleString()}
              sub={`${plans.filter((p) => p.isActive).length} active plan(s) available`}
              icon={<CheckCircle2 className="w-5 h-5" />}
              tone="emerald"
              onClick={() => setActiveTab('plans')}
            />
            <ErpStatCard
              label="Expired & Suspended"
              value={kpis.expiredShops.toLocaleString()}
              sub="Pharmacies needing renewal or action"
              icon={<AlertTriangle className="w-5 h-5" />}
              tone="rose"
              onClick={() => setActiveTab('pharmacies')}
            />
            <ErpStatCard
              label="Pending Payments"
              value={kpis.pendingPays.toLocaleString()}
              sub="Subscription proofs awaiting approval"
              icon={<CreditCard className="w-5 h-5" />}
              tone="amber"
              onClick={() => setActiveTab('payments')}
            />
            <ErpStatCard
              label="Approved Revenue"
              value={formatMoney(kpis.approvedRevenue, 'TZS')}
              sub={`${payments.filter((p) => p.status === 'approved').length} approved payment(s)`}
              icon={<Wallet className="w-5 h-5" />}
              tone="emerald"
              onClick={() => setActiveTab('payments')}
            />
            <ErpStatCard
              label="Total Users & Customers"
              value={kpis.totalUsers.toLocaleString()}
              sub={`${kpis.shopStaffAndOwners} shop users · ${kpis.customerAccounts} customers`}
              icon={<Users className="w-5 h-5" />}
              tone="sky"
            />
            <ErpStatCard
              label="Open Support Tickets"
              value={kpis.openTickets.toLocaleString()}
              sub={`${tickets.length} total support requests`}
              icon={<LifeBuoy className="w-5 h-5" />}
              tone="amber"
              onClick={() => setActiveTab('support')}
            />
            <ErpStatCard
              label="Platform NextSMS"
              value={platformSettings.platformSmsEnabled ? 'Enabled' : 'Disabled'}
              sub={
                platformSettings.platformSmsBalance
                  ? `Balance: ${platformSettings.platformSmsBalance}`
                  : platformSettings.platformSmsSenderId
                    ? `Sender: ${platformSettings.platformSmsSenderId}`
                    : 'Configure in Platform SMS tab'
              }
              icon={<KeyRound className="w-5 h-5" />}
              tone="navy"
              onClick={() => setActiveTab('sms')}
            />
          </div>

          {/* Direct Shop Owner Subscription Date Control Panel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                  Shop Owner Subscription Records ({tenants.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Manage start dates, expiry dates, next payment due dates, renewals, and live operational access for every shop.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('payments')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl"
              >
                <History className="w-3.5 h-3.5" />
                Payments &amp; Modification History ({subscriptionHistory.length})
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Shop &amp; Owner</th>
                    <th className="py-2.5 px-3">Package</th>
                    <th className="py-2.5 px-3">Start Date</th>
                    <th className="py-2.5 px-3">Expiry Date</th>
                    <th className="py-2.5 px-3">Next Payment Due</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Subscription Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {tenants.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No registered shops yet.
                      </td>
                    </tr>
                  ) : (
                    tenants.map((t) => {
                      const pendingPay = payments.find((p) => p.tenantId === t.id && p.status === 'pending') || null;
                      const expMs = t.subscriptionExpiresAt?.toDate ? t.subscriptionExpiresAt.toDate().getTime() : 0;
                      const isTimeExpired = expMs > 0 && expMs <= Date.now();
                      const effectiveStatus =
                        t.subscriptionStatus === 'suspended'
                          ? 'suspended'
                          : t.subscriptionStatus === 'expired' || isTimeExpired
                            ? 'expired'
                            : t.subscriptionStatus;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900 dark:text-white">{t.name}</div>
                            <div className="text-[11px] text-slate-500">{t.ownerName}</div>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200">
                            {t.subscriptionPlanName || '14-Day Free Trial'}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatDateTime(t.subscriptionStartAt)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {formatDateTime(t.subscriptionExpiresAt)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatDateTime(t.nextPaymentDueAt || t.subscriptionExpiresAt)}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-flex px-2 py-0.5 text-[10px] font-bold uppercase rounded-md ${
                                effectiveStatus === 'active'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : effectiveStatus === 'suspended' || effectiveStatus === 'expired'
                                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {effectiveStatus}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {pendingPay && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSubscriptionModalState({ tenant: t, pendingPayment: pendingPay })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Approve &amp; Edit Dates
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSubscriptionModalState({ tenant: t, pendingPayment: null })}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800 rounded-lg"
                              >
                                <CalendarClock className="w-3 h-3" />
                                Edit Subscription Dates
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MANAGE SHOPS */}
      {activeTab === 'pharmacies' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Registered Shops, Pharmacies, Clinics &amp; Hospitals ({tenants.length})
              </h3>
              <div className="flex flex-wrap gap-2 mt-1.5 text-[11px] font-semibold">
                <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300">
                  Pharmacies: {tenants.filter((t) => ['pharmacy', 'pharmacy_clinic', 'pharmacy_dental_clinic', 'hospital_pharmacy'].includes(t.businessType)).length}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                  Clinics &amp; Dispensaries: {tenants.filter((t) => ['clinic', 'dispensary', 'pharmacy_clinic'].includes(t.businessType)).length}
                </span>
                <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300">
                  Dental Clinics: {tenants.filter((t) => ['dental_clinic', 'pharmacy_dental_clinic'].includes(t.businessType)).length}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300">
                  Hospitals: {tenants.filter((t) => ['hospital', 'hospital_pharmacy'].includes(t.businessType)).length}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={tenantTypeFilter}
                onChange={(e) => setTenantTypeFilter(e.target.value as 'all' | BusinessType)}
                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="all">All Industry Types</option>
                {(Object.keys(BUSINESS_TYPE_LABELS) as BusinessType[]).map((bt) => (
                  <option key={bt} value={bt}>
                    {BUSINESS_TYPE_LABELS[bt]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowCreatePharmacy(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Facility / Shop
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3 px-3">Facility / Shop &amp; Industry</th>
                  <th className="py-3 px-3">Plan &amp; Expiry</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Verified</th>
                  <th className="py-3 px-3">Staff Limit</th>
                  <th className="py-3 px-3 text-right">Admin Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {tenants
                  .filter((t) => tenantTypeFilter === 'all' || t.businessType === tenantTypeFilter)
                  .map((t) => {
                    const ownerProfile = usersByUid.get(t.ownerId);
                    const ownerEmailDisplay = ownerProfile?.email || t.ownerEmail || '';
                    return (
                  <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-3">
                      <div className="font-bold text-slate-900 dark:text-white">{t.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {BUSINESS_TYPE_LABELS[t.businessType] || t.businessType} · {t.ownerName}
                        {ownerEmailDisplay ? ` (${ownerEmailDisplay})` : ''} · {t.phone}
                      </div>
                      <div className="text-[10px] font-mono-num text-slate-400">
                        ID: {t.id}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs space-y-0.5">
                      <div className="font-semibold text-slate-900 dark:text-white">{t.subscriptionPlanName}</div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        Start: {formatDate(t.subscriptionStartAt)}
                      </div>
                      <div className="text-[11px] text-slate-700 dark:text-slate-300 font-mono-num font-semibold">
                        Expires: {formatDateTime(t.subscriptionExpiresAt)}
                      </div>
                      <div className="text-[10px] text-indigo-700 dark:text-indigo-300 font-mono-num">
                        Next Due: {formatDate(t.nextPaymentDueAt || t.subscriptionExpiresAt)}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      {(() => {
                        const expMs = t.subscriptionExpiresAt?.toDate ? t.subscriptionExpiresAt.toDate().getTime() : 0;
                        const effectiveSt =
                          t.subscriptionStatus === 'suspended'
                            ? 'suspended'
                            : t.subscriptionStatus === 'expired' || (expMs > 0 && expMs <= Date.now())
                              ? 'expired'
                              : t.subscriptionStatus;
                        return (
                          <span
                            className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md capitalize ${
                              effectiveSt === 'active'
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : effectiveSt === 'suspended' || effectiveSt === 'expired'
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {effectiveSt}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          await adminUpdateTenantFull(t.id, { isVerified: !t.isVerified });
                          await loadAll();
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg border ${
                          t.isVerified
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <BadgeCheck className="w-3.5 h-3.5" />
                        {t.isVerified ? 'Verified' : 'Verify'}
                      </button>
                    </td>
                    <td className="py-3 px-3 font-mono-num text-xs">{t.maxStaffAccounts || 5}</td>
                    <td className="py-3 px-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSubscriptionModalState({ tenant: t, pendingPayment: null })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800 rounded-lg"
                          title="Edit subscription start date, expiry date, next payment due date, and status"
                        >
                          <CalendarClock className="w-3 h-3" />
                          Edit Subscription Dates
                        </button>
                        {canApproveOwnershipTransfers && (
                          <button
                            type="button"
                            onClick={() => setChangeOwnerTenant(t)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800 rounded-lg"
                            title="Directly reassign this shop to another registered user (Authorized System Admin only)"
                          >
                            <UserCheck className="w-3 h-3" />
                            Change Shop Owner
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSupportModalTenant(t);
                            setSupportReason('');
                            setSupportRestricted(false);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                          title="Audited Super Admin Support Access"
                        >
                          <LogIn className="w-3 h-3" />
                          Support Access
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTenant(t);
                            setEditShopForm({
                              name: t.name,
                              phone: t.phone,
                              address: t.address,
                              logoUrl: t.logoUrl || '',
                              isVerified: Boolean(t.isVerified),
                              maxStaffAccounts: t.maxStaffAccounts || 5,
                              isPublicStorefront: Boolean(t.isPublicStorefront),
                              businessType: t.businessType || 'pharmacy',
                              enabledModules:
                                (t.businessType || 'pharmacy') === 'pharmacy'
                                  ? []
                                  : t.enabledModules || INDUSTRY_CONFIGS[t.businessType || 'pharmacy']?.defaultModules || [],
                            });
                          }}
                          className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                          title="Edit shop"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={async () => {
                            await adminUpdateTenantSubscription(t.id, {
                              subscriptionStatus: 'active',
                              extendDays: 30,
                            });
                            setBanner({ type: 'success', text: `Activated & extended ${t.name} by 30 days.` });
                            await loadAll();
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 rounded-lg"
                        >
                          +30d Active
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={async () => {
                            const nextSt: SubscriptionStatus =
                              t.subscriptionStatus === 'suspended' ? 'active' : 'suspended';
                            await adminUpdateTenantSubscription(t.id, { subscriptionStatus: nextSt });
                            setBanner({ type: 'success', text: `Set ${t.name} status to ${nextSt}.` });
                            await loadAll();
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/50 rounded-lg"
                        >
                          {t.subscriptionStatus === 'suspended' ? 'Reactivate' : 'Suspend'}
                        </button>
                      </div>
                    </td>
                  </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SUBSCRIPTION PLANS */}
      {activeTab === 'plans' && (() => {
        const activeOfficialPlans = resolveOfficialSubscriptionPlans(plans);
        const activeIds = new Set(activeOfficialPlans.map((p) => p.id));
        const archivedOrOtherPlans = plans.filter((p) => !activeIds.has(p.id));
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Official Subscription Packages ({activeOfficialPlans.length})
                </h3>
                <p className="text-xs text-slate-500">
                  1 Month (TZS 49,900) · 3 Months (TZS 119,000) · 6 Months (TZS 249,000) · 1 Year (TZS 499,000)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSeedPlans}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Sync Official 4 Packages
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPlan(null);
                    setPlanForm({
                      name: '',
                      billingCycle: 'monthly',
                      price: '49900',
                      currency: 'TZS',
                      durationDays: '30',
                      trialDays: '14',
                      maxProducts: '1000',
                      maxEmployees: '5',
                      description: '',
                      featuresText: '',
                      isActive: true,
                    });
                    setShowPlanModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Plan
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {activeOfficialPlans.map((p) => {
                const meta = getPackageMetadata(p);
                const existsInDb = plans.some((dbPlan) => dbPlan.id === p.id);
                return (
                  <div
                    key={p.id}
                    className={`rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4 border ${
                      meta.highlight
                        ? 'bg-[linear-gradient(155deg,#0A1F44_0%,#132B67_65%,#14548F_100%)] text-white border-[#0A1F44]'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div
                            className={`text-[10px] font-bold uppercase tracking-wider ${
                              meta.highlight ? 'text-sky-200' : 'text-slate-500'
                            }`}
                          >
                            {meta.durationLabel}
                          </div>
                          <h4
                            className={`font-extrabold text-base mt-0.5 ${
                              meta.highlight ? 'text-white' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {p.name}
                          </h4>
                        </div>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                            meta.highlight
                              ? 'bg-amber-400 text-slate-950'
                              : p.isActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {meta.badge || (p.isActive ? 'Active' : 'Inactive')}
                        </span>
                      </div>
                      <div
                        className={`text-2xl font-extrabold font-mono-num ${
                          meta.highlight ? 'text-white' : 'text-[#132B67] dark:text-sky-300'
                        }`}
                      >
                        {formatMoney(p.price, p.currency)}
                      </div>
                      {meta.savingsLabel && (
                        <div
                          className={`text-[11px] font-semibold ${
                            meta.highlight ? 'text-amber-300' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {meta.savingsLabel}
                        </div>
                      )}
                      <div className={`text-xs ${meta.highlight ? 'text-sky-100' : 'text-slate-500'}`}>
                        {p.durationDays} days · Max {p.maxEmployees} staff · Max {p.maxProducts} products
                      </div>
                      <p className={`text-xs ${meta.highlight ? 'text-sky-100/90' : 'text-slate-600 dark:text-slate-300'}`}>
                        {p.description}
                      </p>
                    </div>

                    <div
                      className={`flex items-center gap-2 pt-3 border-t ${
                        meta.highlight ? 'border-white/15' : 'border-slate-100 dark:border-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPlan(existsInDb ? p : null);
                          setPlanForm({
                            name: p.name,
                            billingCycle: p.billingCycle,
                            price: String(p.price),
                            currency: p.currency,
                            durationDays: String(p.durationDays),
                            trialDays: String(p.trialDays ?? 14),
                            maxProducts: String(p.maxProducts),
                            maxEmployees: String(p.maxEmployees),
                            description: p.description,
                            featuresText: (p.features || []).join('\n'),
                            isActive: p.isActive,
                          });
                          setShowPlanModal(true);
                        }}
                        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg ${
                          meta.highlight
                            ? 'bg-white text-[#0A1F44] hover:bg-sky-50'
                            : 'text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60'
                        }`}
                      >
                        Edit
                      </button>
                      {existsInDb && (
                        <button
                          type="button"
                          onClick={async () => {
                            await toggleSubscriptionPlan(p.id, !p.isActive);
                            await loadAll();
                          }}
                          className={`flex-1 py-1.5 text-xs font-semibold rounded-lg ${
                            meta.highlight
                              ? 'bg-white/15 text-white hover:bg-white/25'
                              : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800'
                          }`}
                        >
                          {p.isActive ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {archivedOrOtherPlans.length > 0 && (
              <div className="pt-2 space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Archived / Legacy Plans ({archivedOrOtherPlans.length})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  {archivedOrOtherPlans.map((p) => (
                    <div
                      key={p.id}
                      className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3 opacity-80"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
                            {p.name}
                          </span>
                          <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            {p.isActive ? 'Active' : 'Archived'}
                          </span>
                        </div>
                        <div className="text-sm font-bold font-mono-num text-slate-600 dark:text-slate-300">
                          {formatMoney(p.price, p.currency)} · {p.durationDays}d
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleSubscriptionPlan(p.id, !p.isActive);
                          await loadAll();
                        }}
                        className="w-full py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        {p.isActive ? 'Archive' : 'Re-enable'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 4: SUBSCRIPTION PAYMENTS */}
      {activeTab === 'payments' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Shop</th>
                <th className="py-3 px-3">Plan & Amount</th>
                <th className="py-3 px-3">Reference</th>
                <th className="py-3 px-3">Proof</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No subscription payments submitted yet.
                  </td>
                </tr>
              ) : (
                payments.map((pay) => {
                  const targetTenant = tenants.find((t) => t.id === pay.tenantId);
                  const durDays = resolvePlanDurationDays(pay, plans);
                  const preview =
                    pay.status === 'pending'
                      ? calculateSubscriptionPeriod({
                          existingStatus: targetTenant?.subscriptionStatus,
                          existingExpiresAt: targetTenant?.subscriptionExpiresAt,
                          durationDays: durDays,
                        })
                      : null;
                  return (
                  <tr key={pay.id}>
                    <td className="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(pay.createdAt)}</td>
                    <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{pay.tenantName}</td>
                    <td className="py-3 px-3">
                      <div className="font-semibold">{pay.planName}</div>
                      <div className="font-mono-num text-xs text-slate-500">
                        {formatMoney(pay.amount, pay.currency)} · {durDays}d
                      </div>
                      {preview && (
                        <div className="text-[10px] font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                          On approval: {preview.startDate.toISOString().slice(0, 10)} → {preview.expiryDate.toISOString().slice(0, 10)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono-num text-xs">{pay.transactionReference}</td>
                    <td className="py-3 px-3">
                      {pay.proofUrl && isSafeMediaUrl(pay.proofUrl) ? (
                        <button
                          type="button"
                          onClick={() => setViewProofPayment(pay)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:underline"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Proof
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md capitalize ${
                          pay.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700'
                            : pay.status === 'rejected'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {pay.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      {pay.status === 'pending' ? (
                        <div className="flex flex-col items-end gap-1.5">
                          <input
                            type="text"
                            value={reviewNotes[pay.id] || ''}
                            onChange={(e) => setReviewNotes((prev) => ({ ...prev, [pay.id]: e.target.value }))}
                            placeholder="Optional rejection note..."
                            className="w-44 px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {targetTenant ? (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() =>
                                  setSubscriptionModalState({
                                    tenant: targetTenant,
                                    pendingPayment: pay,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                              >
                                <CalendarClock className="w-3 h-3" />
                                Approve &amp; Edit Dates
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleReviewPayment(pay, 'approved')}
                                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                              >
                                Approve
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleReviewPayment(pay, 'rejected')}
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-end gap-1">
                          <span className="text-xs text-slate-500">{pay.adminNotes || 'Reviewed'}</span>
                          {targetTenant && (
                            <button
                              type="button"
                              onClick={() =>
                                setSubscriptionModalState({
                                  tenant: targetTenant,
                                  pendingPayment: null,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800 rounded-lg"
                            >
                              <CalendarClock className="w-3 h-3" />
                              Edit Subscription Dates
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {/* Global Subscription Date & Package Modification History */}
          <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                  Complete Subscription Modification History ({subscriptionHistory.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Immutable record of every payment approval, date correction, extension, shortening, and package change.
                </p>
              </div>
              <input
                type="text"
                value={subHistorySearch}
                onChange={(e) => setSubHistorySearch(e.target.value)}
                placeholder="Filter by shop, admin, or reason..."
                className="w-full sm:w-64 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            {(() => {
              const q = subHistorySearch.trim().toLowerCase();
              const filtered = subscriptionHistory.filter(
                (h) =>
                  !q ||
                  h.tenantName.toLowerCase().includes(q) ||
                  h.adminName.toLowerCase().includes(q) ||
                  (h.adminEmail || '').toLowerCase().includes(q) ||
                  h.reason.toLowerCase().includes(q) ||
                  h.newPlanName.toLowerCase().includes(q)
              );
              if (filtered.length === 0) {
                return (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No subscription modification history entries match your filter.
                  </div>
                );
              }
              return (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                        <th className="py-2.5 px-3">Modified At</th>
                        <th className="py-2.5 px-3">Shop &amp; Action</th>
                        <th className="py-2.5 px-3">Package Change</th>
                        <th className="py-2.5 px-3">Previous Dates</th>
                        <th className="py-2.5 px-3">New Dates &amp; Next Due</th>
                        <th className="py-2.5 px-3">Admin &amp; Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filtered.map((h) => (
                        <tr key={h.id} className="align-top">
                          <td className="py-2.5 px-3 font-mono-num text-[11px] text-slate-500 whitespace-nowrap">
                            {formatDateTime(h.createdAt)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900 dark:text-white">{h.tenantName}</div>
                            <span className="inline-flex mt-0.5 px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                              {h.actionType.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="text-[11px] text-slate-500">{h.previousPlanName}</div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              → {h.newPlanName} ({h.durationDays}d)
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-[11px] text-slate-500 whitespace-nowrap">
                            <div>{formatDateTime(h.previousStartAt)}</div>
                            <div>→ {formatDateTime(h.previousExpiresAt)}</div>
                            <div className="uppercase text-[10px]">Status: {h.previousStatus}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-[11px] text-slate-900 dark:text-white whitespace-nowrap">
                            <div className="font-semibold">{formatDateTime(h.newStartAt)}</div>
                            <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                              → {formatDateTime(h.newExpiresAt)}
                            </div>
                            <div className="text-[10px] text-indigo-700 dark:text-indigo-300">
                              Next Due: {formatDateTime(h.newNextPaymentDueAt)} · {h.newStatus.toUpperCase()}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {h.adminName}
                              {h.adminEmail ? ` (${h.adminEmail})` : ''}
                            </div>
                            <div className="text-slate-600 dark:text-slate-300 mt-0.5">{h.reason}</div>
                            {h.transactionReference && (
                              <div className="text-[10px] font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                                Ref: {h.transactionReference}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* TAB 5: PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <form
          onSubmit={handleSavePlatformSettings}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs max-w-3xl space-y-4"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Global Platform Branding & Billing Accounts
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Platform name</label>
              <input
                type="text"
                value={psForm.platformName}
                onChange={(e) => setPsForm({ ...psForm, platformName: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Default receipt branding</label>
              <input
                type="text"
                value={psForm.defaultReceiptBranding}
                onChange={(e) => setPsForm({ ...psForm, defaultReceiptBranding: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Support phone</label>
              <input
                type="text"
                value={psForm.supportPhone}
                onChange={(e) => setPsForm({ ...psForm, supportPhone: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Support email</label>
              <input
                type="email"
                value={psForm.supportEmail}
                onChange={(e) => setPsForm({ ...psForm, supportEmail: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Mobile Money Number</label>
              <input
                type="text"
                value={psForm.mobileMoneyNumber}
                onChange={(e) => setPsForm({ ...psForm, mobileMoneyNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Mobile Money Account Name</label>
              <input
                type="text"
                value={psForm.mobileMoneyAccountName}
                onChange={(e) => setPsForm({ ...psForm, mobileMoneyAccountName: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
              <input
                type="text"
                value={psForm.bankName}
                onChange={(e) => setPsForm({ ...psForm, bankName: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Bank Account Number</label>
              <input
                type="text"
                value={psForm.bankAccountNumber}
                onChange={(e) => setPsForm({ ...psForm, bankAccountNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Bank Account Name</label>
              <input
                type="text"
                value={psForm.bankAccountName}
                onChange={(e) => setPsForm({ ...psForm, bankAccountName: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Platform Settings'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 6: PLATFORM SMS */}
      {activeTab === 'sms' && (
        <form
          onSubmit={handleSavePlatformSms}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs max-w-2xl space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Platform NextSMS API v2 Gateway</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Optional shared NextSMS gateway for shops opting into Platform SMS Service.
              </p>
            </div>
            <button
              type="button"
              disabled={testingSms}
              onClick={handleTestPlatformSms}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingSms ? 'animate-spin' : ''}`} />
              Test Balance
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
            <div>
              <div className="text-slate-500">Live Balance</div>
              <div className="font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                {platformSettings.platformSmsBalance || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Last Checked</div>
              <div className="font-semibold mt-0.5">
                {platformSettings.platformSmsLastCheckedAt
                  ? formatDateTime(platformSettings.platformSmsLastCheckedAt)
                  : 'Never'}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Default Platform Sender ID
            </label>
            <input
              type="text"
              value={platSmsSender}
              onChange={(e) => setPlatSmsSender(e.target.value)}
              placeholder="e.g. FERTICARE"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Platform NextSMS Bearer Token {platformSettings.platformSmsHasToken ? '(Saved — enter to replace)' : ''}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={platSmsToken}
              onChange={(e) => setPlatSmsToken(e.target.value)}
              placeholder={platformSettings.platformSmsHasToken ? '••••••••••••••••' : 'Paste NextSMS API v2 token'}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={platSmsEnabled}
              onChange={(e) => setPlatSmsEnabled(e.target.checked)}
              className="rounded text-[#132B67]"
            />
            Allow shops to select &quot;Use Platform SMS Service&quot;
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
            >
              <Save className="w-4 h-4" />
              Save Platform SMS Config
            </button>
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900 dark:text-white">Send Live Platform Test SMS</h4>
              <p className="text-[11px] text-slate-500">
                Uses verified NextSMS endpoints (<code>GET /api/v2/balance</code> &amp; <code>POST /api/sms/v2/text/single</code>, with v1 Basic Auth auto-detection). Failed attempts return the exact provider error and are never marked as sent.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="tel"
                value={platTestPhone}
                onChange={(e) => setPlatTestPhone(e.target.value)}
                placeholder="2557XXXXXXXX"
                className="px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="text"
                value={platTestMessage}
                onChange={(e) => setPlatTestMessage(e.target.value)}
                placeholder="Test SMS text"
                className="sm:col-span-2 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={sendingPlatTestSms || !platTestPhone.trim()}
                onClick={handleSendPlatformTestSms}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
              >
                {sendingPlatTestSms ? 'Sending Test SMS...' : 'Send Platform Test SMS'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 7: SUPPORT & NOTICES */}
      {activeTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Support Tickets ({tickets.length})
            </h3>
            {tickets.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No support tickets.</p>
            ) : (
              tickets.map((tk) => (
                <div key={tk.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {tk.subject} — <span className="text-[#132B67] dark:text-sky-300">{tk.tenantName}</span>
                    </span>
                    <span className="uppercase text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                      {tk.status}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{tk.message}</p>
                  <textarea
                    rows={2}
                    value={ticketReplies[tk.id] ?? tk.adminReply ?? ''}
                    onChange={(e) => setTicketReplies((prev) => ({ ...prev, [tk.id]: e.target.value }))}
                    placeholder="Write admin reply..."
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        await replySupportTicket(tk.id, 'in_progress', ticketReplies[tk.id] ?? tk.adminReply ?? '');
                        await loadAll();
                      }}
                      className="px-3 py-1 text-[11px] font-semibold bg-amber-50 text-amber-700 rounded-lg"
                    >
                      In Progress
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        await replySupportTicket(tk.id, 'resolved', ticketReplies[tk.id] ?? tk.adminReply ?? 'Resolved');
                        await loadAll();
                      }}
                      className="px-3 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded-lg"
                    >
                      Reply & Resolve
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-6">
            <form
              onSubmit={handleBroadcastNotice}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3.5"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Broadcast Platform Notification
              </h3>
              <input
                type="text"
                required
                value={noticeTitle}
                onChange={(e) => setNoticeTitle(e.target.value)}
                placeholder="Announcement title"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={noticeTarget}
                  onChange={(e) => setNoticeTarget(e.target.value)}
                  className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="all">All Pharmacies</option>
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <select
                  value={noticeSeverity}
                  onChange={(e) => setNoticeSeverity(e.target.value as 'info' | 'warning' | 'urgent')}
                  className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <textarea
                rows={3}
                required
                value={noticeMessage}
                onChange={(e) => setNoticeMessage(e.target.value)}
                placeholder="Write announcement message..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
              >
                Publish Notice
              </button>
            </form>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-2">
              <h4 className="text-xs font-bold uppercase text-slate-500">Recent Broadcasts ({notifications.length})</h4>
              {notifications.slice(0, 6).map((n) => (
                <div key={n.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
                  <div className="font-bold text-slate-900 dark:text-white">{n.title}</div>
                  <div className="text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUPER ADMIN COMMUNICATION CENTER */}
      {activeTab === 'communication_center' && (
        <SuperAdminCommunicationView onJumpToSmsSettings={() => setActiveTab('sms')} />
      )}

      {/* TAB 8: GLOBAL AUDIT TRAIL & SUPPORT ACCESS LOGS */}
      {activeTab === 'audit' && (
        <div className="space-y-5">
          {supportAccessLogs.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto space-y-3">
              <div className="text-xs font-bold uppercase text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" />
                Super Admin Support Access Audit Sessions ({supportAccessLogs.length})
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2 px-3">Date & Time</th>
                    <th className="py-2 px-3">Super Admin</th>
                    <th className="py-2 px-3">Shop Accessed</th>
                    <th className="py-2 px-3">Reason & Actions Performed</th>
                    <th className="py-2 px-3">Owner Alert</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {supportAccessLogs.map((sa) => (
                    <tr key={sa.id}>
                      <td className="py-2 px-3 font-mono-num text-slate-500 whitespace-nowrap align-top">
                        <div>{formatDateTime(sa.startedAt)}</div>
                        {sa.endedAt && (
                          <div className="text-[10px] text-slate-400">Ended: {formatDateTime(sa.endedAt)}</div>
                        )}
                      </td>
                      <td className="py-2 px-3 align-top">
                        <div className="font-semibold text-slate-900 dark:text-white">{sa.superAdminName || sa.superAdminEmail}</div>
                        <div className="text-[10px] text-slate-500">{sa.superAdminEmail}</div>
                      </td>
                      <td className="py-2 px-3 font-bold text-slate-900 dark:text-white align-top">{sa.tenantName}</td>
                      <td className="py-2 px-3 text-slate-700 dark:text-slate-300 align-top max-w-md space-y-1">
                        <div>{sa.reason}</div>
                        {sa.actionsSummary && (
                          <div className="text-[11px] text-slate-500">{sa.actionsSummary}</div>
                        )}
                        {Array.isArray(sa.actionsPerformed) && sa.actionsPerformed.length > 0 && (
                          <ul className="text-[10px] text-slate-500 space-y-0.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                            {sa.actionsPerformed.slice(-4).map((act, idx) => (
                              <li key={idx} className="truncate">{act}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="py-2 px-3 align-top">
                        {sa.ownerNotified ? (
                          <span className="text-slate-600 dark:text-slate-400 font-medium">Notified (Legacy)</span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Suppressed (Admin Support)</span>
                        )}
                      </td>
                      <td className="py-2 px-3 uppercase font-bold text-[10px] align-top">
                        {sa.endedAt ? 'closed' : 'active'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-2.5 px-3">When</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Summary</th>
                  <th className="py-2.5 px-3">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-3 font-mono-num text-slate-500 whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                    <td className="py-2.5 px-3 font-mono-num font-bold text-[#132B67] dark:text-sky-300">{l.action}</td>
                    <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200">{l.summary}</td>
                    <td className="py-2.5 px-3 text-slate-500">{l.actorEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 9: CENTRAL BACKUP & RECOVERY CENTER */}
      {activeTab === 'backups' && <BackupCenterPanel tenants={tenants} />}

      {/* TAB 10: PAID LOGIN PAGE ADVERTISEMENTS */}
      {activeTab === 'ads' && <LoginAdsPanel />}

      {/* TAB 11: PUBLIC WEBSITE & HOMEPAGE CMS */}
      {activeTab === 'website' && (
        <WebsiteCmsPanel onJumpToPlans={() => setActiveTab('plans')} />
      )}

      {/* Audited Super Admin Support Access Modal */}
      {supportModalTenant && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-rose-600" />
                  Enter Audited Support Access
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Target shop: <strong>{supportModalTenant.name}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setSupportModalTenant(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              This verified Super Admin session grants administrative troubleshooting access inside <strong>{supportModalTenant.name}</strong>. Your identity, timestamp, reason, and actions performed are permanently recorded in the central Super Admin Audit Log.
            </p>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
              <strong>Admin Login Notification Control:</strong> No login notification, SMS, email, or false security alert will be sent to the shop owner during authorized Super Admin workspace access. Normal business notifications remain active.
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Mandatory Support Reason *
                </label>
                <textarea
                  rows={3}
                  required
                  value={supportReason}
                  onChange={(e) => setSupportReason(e.target.value)}
                  placeholder="e.g. Investigating duplicate debt balance reported on ticket #104..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <input
                  type="checkbox"
                  checked={supportRestricted}
                  onChange={(e) => setSupportRestricted(e.target.checked)}
                  className="mt-0.5 rounded text-[#132B67]"
                />
                <span>
                  <strong>Flag as Restricted Security Investigation</strong> in the Super Admin audit log.
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setSupportModalTenant(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || supportReason.trim().length < 5}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await enterSupportAccess(supportModalTenant, supportReason.trim(), supportRestricted);
                    setSupportModalTenant(null);
                    onEnteredSupportShop?.();
                  } catch (err) {
                    setBanner({
                      type: 'error',
                      text: err instanceof Error ? err.message : 'Failed to start support session.',
                    });
                  } finally {
                    setSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 rounded-xl"
              >
                <LogIn className="w-3.5 h-3.5" />
                {saving ? 'Entering...' : 'Enter Support Session'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register Pharmacy Modal */}
      {showCreatePharmacy && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Register New Pharmacy</h3>
              <button type="button" onClick={() => setShowCreatePharmacy(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePharmacy} className="space-y-3 text-xs">
              <input
                type="text"
                required
                placeholder="Shop / Pharmacy Name *"
                value={newShop.name}
                onChange={(e) => setNewShop({ ...newShop, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newShop.businessType}
                  onChange={(e) => setNewShop({ ...newShop, businessType: e.target.value as BusinessType })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  {(Object.keys(BUSINESS_TYPE_LABELS) as BusinessType[]).map((bt) => (
                    <option key={bt} value={bt}>{BUSINESS_TYPE_LABELS[bt]}</option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  placeholder="Owner Name *"
                  value={newShop.ownerName}
                  onChange={(e) => setNewShop({ ...newShop, ownerName: e.target.value })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <input
                  type="tel"
                  placeholder="Phone"
                  value={newShop.phone}
                  onChange={(e) => setNewShop({ ...newShop, phone: e.target.value })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <input
                  type="email"
                  placeholder="Email"
                  value={newShop.email}
                  onChange={(e) => setNewShop({ ...newShop, email: e.target.value })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <input
                type="text"
                placeholder="Address"
                value={newShop.address}
                onChange={(e) => setNewShop({ ...newShop, address: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  min={1}
                  placeholder="Max staff"
                  value={newShop.maxStaffAccounts}
                  onChange={(e) => setNewShop({ ...newShop, maxStaffAccounts: Number(e.target.value) })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Duration days"
                  value={newShop.durationDays}
                  onChange={(e) => setNewShop({ ...newShop, durationDays: Number(e.target.value) })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={newShop.isVerified}
                  onChange={(e) => setNewShop({ ...newShop, isVerified: e.target.checked })}
                />
                Mark as Verified Pharmacy
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreatePharmacy(false)} className="px-4 py-2 text-slate-500">Cancel</button>
                <button type="submit" disabled={saving} className="px-5 py-2 font-semibold text-white bg-[#132B67] rounded-xl">
                  Create Pharmacy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Pharmacy Modal */}
      {editingTenant && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Edit Pharmacy — {editingTenant.name}</h3>
              <button type="button" onClick={() => setEditingTenant(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUpdateTenantFull} className="space-y-3 text-xs">
              <input
                type="text"
                required
                value={editShopForm.name}
                onChange={(e) => setEditShopForm({ ...editShopForm, name: e.target.value })}
                placeholder="Shop name"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="tel"
                value={editShopForm.phone}
                onChange={(e) => setEditShopForm({ ...editShopForm, phone: e.target.value })}
                placeholder="Phone"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="text"
                value={editShopForm.address}
                onChange={(e) => setEditShopForm({ ...editShopForm, address: e.target.value })}
                placeholder="Address"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div>
                <label className="block mb-1 font-semibold">Facility Industry / Business Type</label>
                <select
                  value={editShopForm.businessType}
                  onChange={(e) => {
                    const bt = e.target.value as BusinessType;
                    setEditShopForm({
                      ...editShopForm,
                      businessType: bt,
                      enabledModules: bt === 'pharmacy' ? [] : (INDUSTRY_CONFIGS[bt]?.defaultModules || []),
                    });
                  }}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  {(Object.keys(BUSINESS_TYPE_LABELS) as BusinessType[]).map((bt) => (
                    <option key={bt} value={bt}>
                      {BUSINESS_TYPE_LABELS[bt]}
                    </option>
                  ))}
                </select>
              </div>
              {editShopForm.businessType === 'pharmacy' ? (
                <div className="p-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 text-[11px] text-teal-800 dark:text-teal-200">
                  <strong>Dedicated Pharmacy Workspace:</strong> Clinical &amp; Healthcare modules (EMR, Laboratory, Dental, Radiology, NHIF, Medical Tariffs) are automatically excluded for Retail Pharmacy tenants.
                </div>
              ) : (
                <div>
                  <label className="block mb-1 font-semibold">Activated Healthcare Modules (Overrides)</label>
                  <div className="grid grid-cols-2 gap-1.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 max-h-36 overflow-y-auto">
                    {(Object.keys(HEALTHCARE_MODULE_LABELS) as HealthcareModuleKey[]).map((mk) => {
                      const checked = editShopForm.enabledModules.includes(mk);
                      return (
                        <label key={mk} className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...editShopForm.enabledModules, mk]
                                : editShopForm.enabledModules.filter((m) => m !== mk);
                              setEditShopForm({ ...editShopForm, enabledModules: next });
                            }}
                          />
                          <span>{HEALTHCARE_MODULE_LABELS[mk]}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div>
                <label className="block mb-1 font-semibold">Max Staff Accounts</label>
                <input
                  type="number"
                  min={1}
                  value={editShopForm.maxStaffAccounts}
                  onChange={(e) => setEditShopForm({ ...editShopForm, maxStaffAccounts: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold">Upload Shop Logo</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      const url = await compressImageToDataUrl(f, 360, 0.8);
                      setEditShopForm((prev) => ({ ...prev, logoUrl: url }));
                    }
                  }}
                />
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editShopForm.isVerified}
                  onChange={(e) => setEditShopForm({ ...editShopForm, isVerified: e.target.checked })}
                />
                Verified Pharmacy / Healthcare Facility Badge
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editShopForm.isPublicStorefront}
                  onChange={(e) => setEditShopForm({ ...editShopForm, isPublicStorefront: e.target.checked })}
                />
                Listed in FertiCare Marketplace
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingTenant(null)} className="px-4 py-2 text-slate-500">Cancel</button>
                <button type="submit" disabled={saving} className="px-5 py-2 font-semibold text-white bg-[#132B67] rounded-xl">
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Plan Modal */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingPlan ? `Edit Plan — ${editingPlan.name}` : 'Create Subscription Plan'}
              </h3>
              <button type="button" onClick={() => setShowPlanModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSavePlan} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Plan name *"
                  value={planForm.name}
                  onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                  className="px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <select
                  value={planForm.billingCycle}
                  onChange={(e) => setPlanForm({ ...planForm, billingCycle: e.target.value as BillingCycle })}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="semi_annual">Semi-Annual</option>
                  <option value="annual">Annual</option>
                </select>
                <input
                  type="number"
                  required
                  placeholder="Price"
                  value={planForm.price}
                  onChange={(e) => setPlanForm({ ...planForm, price: e.target.value })}
                  className="px-3 py-2 font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <input
                  type="number"
                  required
                  placeholder="Duration days"
                  value={planForm.durationDays}
                  onChange={(e) => setPlanForm({ ...planForm, durationDays: e.target.value })}
                  className="px-3 py-2 font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <input
                  type="number"
                  required
                  placeholder="Max staff"
                  value={planForm.maxEmployees}
                  onChange={(e) => setPlanForm({ ...planForm, maxEmployees: e.target.value })}
                  className="px-3 py-2 font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <input
                  type="number"
                  required
                  placeholder="Max products"
                  value={planForm.maxProducts}
                  onChange={(e) => setPlanForm({ ...planForm, maxProducts: e.target.value })}
                  className="px-3 py-2 font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <input
                type="text"
                placeholder="Short description"
                value={planForm.description}
                onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <textarea
                rows={3}
                placeholder="Features (one per line)"
                value={planForm.featuresText}
                onChange={(e) => setPlanForm({ ...planForm, featuresText: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowPlanModal(false)} className="px-4 py-2 text-slate-500">Cancel</button>
                <button type="submit" disabled={saving} className="px-5 py-2 font-semibold text-white bg-[#132B67] rounded-xl">
                  Save Plan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change Shop Owner Modal (Authorized System Admin Exclusive) */}
      {canApproveOwnershipTransfers && changeOwnerTenant && (
        <ChangeShopOwnerModal
          tenant={changeOwnerTenant}
          users={users}
          onClose={() => setChangeOwnerTenant(null)}
          onRefreshUsers={async () => {
            const latestUsers = await listAllUsersAdmin();
            setUsers(latestUsers);
          }}
          onSuccess={async (res) => {
            setBanner({
              type: 'success',
              text: `${res.verificationSummary}${
                res.previousOwnerPreservedAsAdmin
                  ? ' Previous owner System Admin access remained intact.'
                  : ''
              }`,
            });
            await loadAll();
          }}
        />
      )}

      {/* System Admin — Subscription Date Management & Payment Approval Modal */}
      {subscriptionModalState && (
        <SubscriptionDateManagerModal
          tenant={subscriptionModalState.tenant}
          plans={plans}
          pendingPayment={subscriptionModalState.pendingPayment || null}
          onClose={() => setSubscriptionModalState(null)}
          onSaved={async (msg) => {
            setBanner({ type: 'success', text: msg });
            await loadAll();
          }}
        />
      )}

      {/* Payment Proof Modal */}
      {viewProofPayment && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Proof — {viewProofPayment.tenantName} ({viewProofPayment.transactionReference})
              </h3>
              <button type="button" onClick={() => setViewProofPayment(null)} className="text-slate-400">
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
