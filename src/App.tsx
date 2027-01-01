import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BedDouble,
  Bell,
  BookOpen,
  Calculator,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Globe,
  History,
  Home,
  KeyRound,
  Layers,
  LayoutGrid,
  LifeBuoy,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Menu,
  MessageSquare,
  Moon,
  Package,
  Phone,
  PiggyBank,
  Pill,
  Receipt,
  ScanLine,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Smile,
  Sparkles,
  Stethoscope,
  Store,
  Sun,
  Truck,
  User,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { BrandMark } from './components/BrandMark';
import { CalculatorWidget } from './components/CalculatorWidget';
import { DemoTrainingWorkspace } from './components/DemoTrainingWorkspace';
import { FollowUpApprovalPopup, type ApprovalQueueItem } from './components/FollowUpApprovalPopup';
import { DueDateAlarmCenter } from './components/DueDateAlarmCenter';
import { ShopFooter } from './components/ShopFooter';
import { WorkspaceSelector } from './components/WorkspaceSelector';
import { CreateEditShopModal } from './components/CreateEditShopModal';
import { AllShopsDashboardView, type AllShopsTab } from './modules/AllShopsDashboardView';
import { useAuth } from './contexts/AuthContext';
import { useLanguage } from './contexts/LanguageContext';
import {
  claimStaffInvite,
  fetchPlatformSettings,
  fetchSmsConfig,
  fetchTenantSettings,
  previewStaffInvite,
  listAuditLogs,
  listBillingDocuments,
  listCommunications,
  listCustomers,
  listDebtPayments,
  listDebts,
  listDosageFollowUps,
  listEmployees,
  listExpenses,
  listFinanceEntries,
  listFollowUps,
  listMessageTemplates,
  listMySubscriptionPayments,
  listNoPurchaseFollowUps,
  listPlatformNotifications,
  listProductCosts,
  listProducts,
  listSaleFinancials,
  listSales,
  listSavingsActivities,
  listSavingsTransactions,
  listSmsCampaigns,
  listStaffInvitesForOwner,
  listStockMovements,
  listSubscriptionPlans,
  listSuppliers,
  listSupplierTransactions,
  listSupportTickets,
  listTenantOrders,
  DEFAULT_PLATFORM_SETTINGS,
} from './lib/firestoreService';
import { detectNonPurchasingCustomers72h, getDueDosageReminders } from './lib/followUpEngine';
import { formatMoney, isSafeMediaUrl, todayIsoDate } from './lib/format';
import {
  BACKGROUND_SYNC_INTERVAL_MS,
  flushIdempotentRetryQueue,
  mergeIncrementalRecordsById,
  runSilentIncrementalSync,
} from './lib/backgroundSyncEngine';
import {
  getTabasamuCatalogMissingCount,
  isTabasamuTenant,
  syncTabasamuProductCatalog,
  TABASAMU_CATALOG_SYNC_VERSION,
} from './lib/tabasamuCatalog';
import { AiAssistantView } from './modules/AiAssistantView';
import { AuditTrailView } from './modules/AuditTrailView';
import { CommunicationsView } from './modules/CommunicationsView';
import { CustomerPortalView } from './modules/CustomerPortalView';
import { CustomersView } from './modules/CustomersView';
import { DashboardView } from './modules/DashboardView';
import { DebtsView } from './modules/DebtsView';
import { EmployeesView } from './modules/EmployeesView';
import { ExpensesView } from './modules/ExpensesView';
import { FinanceView } from './modules/FinanceView';
import { FollowUpsView } from './modules/FollowUpsView';
import { InventoryView } from './modules/InventoryView';
import { InvoicesView } from './modules/InvoicesView';
import { MigrationView } from './modules/MigrationView';
import { OrdersView } from './modules/OrdersView';
import { PublicHomepage } from './modules/PublicHomepage';
import { SalesView } from './modules/SalesView';
import { SavingsView } from './modules/SavingsView';
import { ShopSettingsView } from './modules/ShopSettingsView';
import { SmsSettingsView } from './modules/SmsSettingsView';
import { SubscriptionView } from './modules/SubscriptionView';
import { SuperAdminView } from './modules/SuperAdminView';
import { SuppliersView } from './modules/SuppliersView';
import { PharmacyDispensingView } from './modules/PharmacyDispensingView';
import { PharmacyDashboardView } from './modules/PharmacyDashboardView';
import { PharmacyCatalogueView } from './modules/PharmacyCatalogueView';
import { PharmacyPosView } from './modules/PharmacyPosView';
import { PharmacyInventoryView } from './modules/PharmacyInventoryView';
import { PharmacyReportsView } from './modules/PharmacyReportsView';
import { PharmacyApprovalsView } from './modules/PharmacyApprovalsView';
import { PharmacyStaffRolesView } from './modules/PharmacyStaffRolesView';
import { PharmacySmsView } from './modules/PharmacySmsView';
import { resolvePharmacyPermissions } from './lib/pharmacyPermissions';
import { isPendingPharmacySale } from './lib/pharmacyProfitEngine';
import { SupportHelpCenterView } from './modules/SupportHelpCenterView';
import { PatientsClinicView } from './modules/PatientsClinicView';
import { LabRadiologyView } from './modules/LabRadiologyView';
import { DentalClinicView } from './modules/DentalClinicView';
import { HospitalInpatientView } from './modules/HospitalInpatientView';
import { InsuranceCatalogueView } from './modules/InsuranceCatalogueView';
import {
  listAdmissions,
  listAppointments,
  listBeds,
  listConsultations,
  listDentalRecords,
  listInsuranceClaims,
  listInsuranceProviders,
  listLabOrders,
  listLabTests,
  listMedicalServices,
  listNursingNotes,
  listPatients,
  listPharmacyPurchaseOrders,
  listPrescriptions,
  listRadiologyOrders,
  listTriageRecords,
  listWards,
} from './lib/healthcareService';
import {
  isHealthcareBusinessType,
  isHealthcareModuleEnabled,
  isRetailPharmacyTenant,
  PHARMACY_ALLOWED_TABS_SET,
  sanitizePharmacyTab,
} from './lib/industryModules';
import {
  BUSINESS_TYPE_LABELS,
  STAFF_ROLE_LABELS,
  type AuditLog,
  type BillingDocument,
  type CommunicationLog,
  type Customer,
  type CustomerOrder,
  type Debt,
  type DebtPayment,
  type DosageFollowUp,
  type Employee,
  type Expense,
  type FinanceEntry,
  type FollowUpItem,
  type MessageTemplate,
  type NoPurchaseFollowUp,
  type PlatformNotification,
  type PlatformSettings,
  type Product,
  type ProductCost,
  type Sale,
  type SaleFinancial,
  type SavingsActivity,
  type SavingsTransaction,
  type SmsCampaign,
  type SmsConfig,
  type StaffInvite,
  type StaffInvitePreview,
  type StockMovement,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type Supplier,
  type SupplierTransaction,
  type SupportTicket,
  type Tenant,
  type TenantSettings,
  type AppointmentQueueItem,
  type ClinicalConsultation,
  type DentalRecord,
  type HospitalBed,
  type HospitalWard,
  type InpatientAdmission,
  type InsuranceClaim,
  type InsuranceProvider,
  type LabOrder,
  type LabTestDefinition,
  type MedicalServiceItem,
  type NursingCareNote,
  type PatientRecord,
  type PharmacyPurchaseOrder,
  type PrescriptionRecord,
  type RadiologyOrder,
  type TriageVitalsRecord,
} from './types/erp';

type WorkspaceMode = 'shop' | 'admin' | 'customer';

export type ShopModuleId =
  | 'dashboard'
  | 'sales'
  | 'invoices'
  | 'orders'
  | 'marketplace'
  | 'customers'
  | 'communications'
  | 'followups'
  | 'ai'
  | 'debts'
  | 'expenses'
  | 'savings'
  | 'reports'
  | 'expense_reports'
  | 'inventory'
  | 'suppliers'
  | 'employees'
  | 'audit'
  | 'subscription'
  | 'sms_settings'
  | 'settings'
  | 'migration'
  | 'pharmacy_dispensing'
  | 'pharmacy_home'
  | 'pharmacy_pos'
  | 'pharmacy_approvals'
  | 'pharmacy_catalogue'
  | 'pharmacy_inventory'
  | 'pharmacy_reports'
  | 'pharmacy_staff'
  | 'pharmacy_sms'
  | 'support_center'
  | 'patients_clinic'
  | 'laboratory'
  | 'dental_clinic'
  | 'radiology'
  | 'inpatient_hospital'
  | 'insurance_claims'
  | 'medical_catalogue';

interface PrefillComm {
  id: string;
  name: string;
  phone: string;
  category?: 'follow_up' | 'debt_reminder' | 'check_in' | 'broadcast';
  message?: string;
}

interface NavGroupConfig {
  id: string;
  label: string;
  items: Array<{
    id: ShopModuleId;
    label: string;
    icon: React.ReactNode;
    visible: boolean;
    badge?: number;
  }>;
}

export default function App() {
  const {
    firebaseUser,
    profile,
    tenant,
    employeeRecord,
    authorizedShops,
    ownedShops,
    workspaceScope,
    setWorkspaceScope,
    enterAllShopsMode,
    refreshAuthorizedShops,
    pendingOwnershipClaim,
    setPendingOwnershipClaim,
    switchShop,
    isSuperAdmin,
    isTenantOwner,
    canViewAdminFinancials,
    isSubscriptionExpired,
    permissions,
    supportSession,
    exitSupportAccess,
    authReady,
    loadingContext,
    contextResolvedForUid,
    contextError,
    staffAccessState,
    retryLoadAccount,
    refreshAccount,
    changePassword,
    signOut,
  } = useAuth();
  const { language, setLanguage, pick } = useLanguage();

  const [mode, setMode] = useState<WorkspaceMode>('shop');
  const [modeInitializedUid, setModeInitializedUid] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [allShopsInitialTab, setAllShopsInitialTab] = useState<AllShopsTab>('overview');
  const [shopModalState, setShopModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    tenant: Tenant | null;
  }>({ open: false, mode: 'create', tenant: null });
  const [calcOpen, setCalcOpen] = useState(false);
  const [approvalPopupOpen, setApprovalPopupOpen] = useState(false);
  const [joinInviteOpen, setJoinInviteOpen] = useState(false);
  const [joinInviteCode, setJoinInviteCode] = useState('');
  const [joinInvitePreview, setJoinInvitePreview] = useState<StaffInvitePreview | null>(null);
  const [joinInviteBusy, setJoinInviteBusy] = useState(false);
  const [joinInviteMsg, setJoinInviteMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [changePwdOpen, setChangePwdOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [customerBrowseOnly, setCustomerBrowseOnly] = useState(false);
  const [showShopOnboarding, setShowShopOnboarding] = useState(false);
  const [activeTab, setActiveTab] = useState<ShopModuleId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [prefillRecipient, setPrefillRecipient] = useState<PrefillComm | null>(null);

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    if (newPwd.length < 6) {
      setPwdMsg({ type: 'error', text: 'New password must be at least 6 characters long.' });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setPwdBusy(true);
    try {
      await changePassword(curPwd, newPwd);
      setCurPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setPwdMsg({ type: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      setPwdMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update password.',
      });
    } finally {
      setPwdBusy(false);
    }
  };

  const handleCheckJoinInvite = async () => {
    setJoinInviteMsg(null);
    if (!joinInviteCode.trim()) return;
    setJoinInviteBusy(true);
    try {
      const p = await previewStaffInvite(joinInviteCode.trim());
      setJoinInvitePreview(p);
      if (!p.valid) {
        setJoinInviteMsg({ type: 'error', text: p.reason || 'This invitation code is no longer valid.' });
      }
    } catch (err) {
      setJoinInvitePreview(null);
      setJoinInviteMsg({ type: 'error', text: err instanceof Error ? err.message : 'Unable to check code.' });
    } finally {
      setJoinInviteBusy(false);
    }
  };

  const handleAcceptJoinInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinInviteMsg(null);
    if (!joinInviteCode.trim()) return;
    setJoinInviteBusy(true);
    try {
      const joined = await claimStaffInvite(joinInviteCode.trim());
      setJoinInviteMsg({
        type: 'success',
        text: `Joined ${joined.tenantName} as ${STAFF_ROLE_LABELS[joined.role] || joined.role}. Switching workspace...`,
      });
      setJoinInviteCode('');
      setJoinInvitePreview(null);
      setCustomerBrowseOnly(false);
      setMode('shop');
      await refreshAccount();
      setTimeout(() => {
        setJoinInviteOpen(false);
        setJoinInviteMsg(null);
      }, 900);
    } catch (err) {
      setJoinInviteMsg({ type: 'error', text: err instanceof Error ? err.message : 'Could not accept invitation.' });
    } finally {
      setJoinInviteBusy(false);
    }
  };

  // Explicit 4-route state machine:
  // '/'          -> Public website homepage (ALWAYS opens first, never auto-redirects)
  // '/login'     -> System login (transitions to /dashboard upon successful sign-in)
  // '/register'  -> New account registration (transitions to /dashboard upon verification)
  // '/dashboard' -> Protected ERP workspace (redirects unauthenticated visitors to /login)
  type AppRoute = 'home' | 'login' | 'register' | 'dashboard';

  const parseAppRoute = (pathname: string): AppRoute => {
    const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';
    if (clean === '/login' || clean === '/signin') return 'login';
    if (clean === '/register' || clean === '/signup') return 'register';
    if (clean === '/dashboard' || clean.startsWith('/dashboard/') || clean === '/app') {
      return 'dashboard';
    }
    return 'home';
  };

  const [appRoute, setAppRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseAppRoute(window.location.pathname) : 'home'
  );
  const [manualPublicBrowse, setManualPublicBrowse] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setAppRoute(parseAppRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateRoute = useCallback((target: AppRoute, replace = false) => {
    setAppRoute(target);
    const nextPath =
      target === 'home'
        ? '/'
        : target === 'login'
          ? '/login'
          : target === 'register'
            ? '/register'
            : '/dashboard';
    try {
      if (window.location.pathname !== nextPath) {
        if (replace) {
          window.history.replaceState({}, '', nextPath);
        } else {
          window.history.pushState({}, '', nextPath);
        }
      }
    } catch {
      // ignore history errors in sandboxed iframes
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Automatically enter /dashboard directly for already-registered signed-in users
  // unless they explicitly clicked the Website button to browse the public homepage.
  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser && firebaseUser.emailVerified) {
      if (
        appRoute === 'login' ||
        appRoute === 'register' ||
        (appRoute === 'home' && !manualPublicBrowse)
      ) {
        navigateRoute('dashboard', true);
      }
    } else if ((!firebaseUser || !firebaseUser.emailVerified) && appRoute === 'dashboard') {
      navigateRoute('login', true);
    }
  }, [authReady, firebaseUser, appRoute, manualPublicBrowse, navigateRoute]);

  const handleSignOutToHome = useCallback(async () => {
    setShowShopOnboarding(false);
    setManualPublicBrowse(false);
    await signOut();
    navigateRoute('home', true);
  }, [signOut, navigateRoute]);

  // Dark / Light mode
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ferticare_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      try {
        localStorage.setItem('ferticare_theme', 'dark');
      } catch {
        // ignore
      }
    } else {
      root.classList.remove('dark');
      try {
        localStorage.setItem('ferticare_theme', 'light');
      } catch {
        // ignore
      }
    }
  }, [darkMode]);

  // Header interactive dropdown states
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Platform & Tenant operational datasets
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>({
    id: 'default',
    ...DEFAULT_PLATFORM_SETTINGS,
    updatedAt: null,
  });
  const [loadingTenantData, setLoadingTenantData] = useState(false);
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [smsConfig, setSmsConfig] = useState<SmsConfig | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [productCosts, setProductCosts] = useState<ProductCost[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [saleFinancials, setSaleFinancials] = useState<SaleFinancial[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [debtPayments, setDebtPayments] = useState<DebtPayment[]>([]);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [financeEntries, setFinanceEntries] = useState<FinanceEntry[]>([]);
  const [savingsActivities, setSavingsActivities] = useState<SavingsActivity[]>([]);
  const [savingsTransactions, setSavingsTransactions] = useState<SavingsTransaction[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpItem[]>([]);
  const [dosageFollowUps, setDosageFollowUps] = useState<DosageFollowUp[]>([]);
  const [noPurchaseFollowUps, setNoPurchaseFollowUps] = useState<NoPurchaseFollowUp[]>([]);
  const [billingDocuments, setBillingDocuments] = useState<BillingDocument[]>([]);
  const [smsCampaigns, setSmsCampaigns] = useState<SmsCampaign[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [communications, setCommunications] = useState<CommunicationLog[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subPayments, setSubPayments] = useState<SubscriptionPayment[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierTransactions, setSupplierTransactions] = useState<SupplierTransaction[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);

  // Healthcare Multi-Industry Datasets (lazy-loaded ONLY for healthcare tenants)
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [appointments, setAppointments] = useState<AppointmentQueueItem[]>([]);
  const [triageRecords, setTriageRecords] = useState<TriageVitalsRecord[]>([]);
  const [consultations, setConsultations] = useState<ClinicalConsultation[]>([]);
  const [prescriptions, setPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [pharmacyPOs, setPharmacyPOs] = useState<PharmacyPurchaseOrder[]>([]);
  const [labTests, setLabTests] = useState<LabTestDefinition[]>([]);
  const [labOrders, setLabOrders] = useState<LabOrder[]>([]);
  const [dentalRecords, setDentalRecords] = useState<DentalRecord[]>([]);
  const [radiologyOrders, setRadiologyOrders] = useState<RadiologyOrder[]>([]);
  const [wards, setWards] = useState<HospitalWard[]>([]);
  const [beds, setBeds] = useState<HospitalBed[]>([]);
  const [admissions, setAdmissions] = useState<InpatientAdmission[]>([]);
  const [nursingNotes, setNursingNotes] = useState<NursingCareNote[]>([]);
  const [insurers, setInsurers] = useState<InsuranceProvider[]>([]);
  const [insuranceClaims, setInsuranceClaims] = useState<InsuranceClaim[]>([]);
  const [medicalServices, setMedicalServices] = useState<MedicalServiceItem[]>([]);

  // Load platform settings once signed in
  useEffect(() => {
    if (firebaseUser) {
      fetchPlatformSettings().then(setPlatformSettings).catch(() => {});
    }
  }, [firebaseUser]);

  // Default mode resolution once database verification completes for the signed-in user:
  // 1. System Admin -> System Admin dashboard ('admin')
  // 2. Existing Shop Owner / Active Staff -> Shop dashboard ('shop')
  // 3. Customer -> Customer Marketplace ('customer')
  useEffect(() => {
    if (!firebaseUser) {
      setModeInitializedUid(null);
      setCustomerBrowseOnly(false);
      setShowShopOnboarding(false);
      return;
    }
    if (!firebaseUser.emailVerified || loadingContext || contextError || contextResolvedForUid !== firebaseUser.uid) {
      return;
    }

    if (modeInitializedUid !== firebaseUser.uid) {
      setShowShopOnboarding(false);
      if (isSuperAdmin) {
        setMode('admin');
      } else if (tenant) {
        setMode('shop');
      } else if (profile?.role === 'customer') {
        setMode('customer');
      }
      setModeInitializedUid(firebaseUser.uid);
      return;
    }

    // After onboarding or accepting a staff invite, transition seamlessly into the shop workspace
    if (tenant && !isSuperAdmin && mode !== 'shop' && mode !== 'customer') {
      setShowShopOnboarding(false);
      setMode('shop');
    } else if (tenant && showShopOnboarding) {
      setShowShopOnboarding(false);
      if (!isSuperAdmin) {
        setMode('shop');
      }
    }
  }, [
    firebaseUser,
    loadingContext,
    contextError,
    contextResolvedForUid,
    modeInitializedUid,
    tenant,
    isSuperAdmin,
    profile?.role,
    mode,
    showShopOnboarding,
  ]);

  const loadTenantData = useCallback(async () => {
    if (!tenant || !firebaseUser) return;
    setLoadingTenantData(true);
    try {
      const safe = <T,>(promise: Promise<T>, fallback: T): Promise<T> =>
        promise.catch(() => fallback);

      const isPharmacyTenant = isRetailPharmacyTenant(tenant);
      const pharmacyPermsForFetch = isPharmacyTenant
        ? resolvePharmacyPermissions({
            isOwnerOrAdmin: canViewAdminFinancials,
            employee: employeeRecord,
            customRoles: settings?.pharmacyCustomRoles,
          })
        : null;

      const canReadSavings = canViewAdminFinancials || Boolean(permissions.canManageSavings);
      const canReadSuppliers = canViewAdminFinancials || Boolean(permissions.canManageSuppliers);
      const canReadAudit =
        canViewAdminFinancials ||
        Boolean(permissions.canViewAuditTrail) ||
        Boolean(pharmacyPermsForFetch?.viewEmployees) ||
        Boolean(pharmacyPermsForFetch?.approveSales) ||
        Boolean(pharmacyPermsForFetch?.viewFinancialReports);
      const canReadProductCosts =
        canViewAdminFinancials ||
        Boolean(permissions.canViewBuyingCosts) ||
        Boolean(pharmacyPermsForFetch?.viewPurchaseCosts) ||
        Boolean(pharmacyPermsForFetch?.viewFinancialPurchaseCosts) ||
        Boolean(pharmacyPermsForFetch?.viewProfit) ||
        Boolean(pharmacyPermsForFetch?.viewProfitReports);
      const canReadSaleFinancials =
        canViewAdminFinancials ||
        Boolean(permissions.canViewBuyingCosts) ||
        Boolean(pharmacyPermsForFetch?.viewProfit) ||
        Boolean(pharmacyPermsForFetch?.viewProfitReports) ||
        Boolean(pharmacyPermsForFetch?.viewFinancialReports);
      const canReadEmployees =
        canViewAdminFinancials ||
        Boolean(permissions.canManageTeam) ||
        Boolean(pharmacyPermsForFetch?.viewEmployees) ||
        Boolean(pharmacyPermsForFetch?.managePermissions) ||
        Boolean(pharmacyPermsForFetch?.approveSales) ||
        Boolean(pharmacyPermsForFetch?.accessPos);

      const [
        st,
        smsCfg,
        prods,
        pCosts,
        movs,
        custs,
        sls,
        sFins,
        exps,
        dbts,
        dPays,
        ords,
        fins,
        savActs,
        savTxs,
        sups,
        supTxs,
        fUps,
        dosageUps,
        noPurchUps,
        billDocs,
        smsCamps,
        emps,
        invs,
        comms,
        tpls,
        logs,
        plns,
        sPays,
        tkts,
        notifs,
        pSettings,
      ] = await Promise.all([
        safe(fetchTenantSettings(tenant.id), null),
        safe(fetchSmsConfig(tenant.id), null),
        safe(listProducts(tenant.id), []),
        // Admin-only split collections (or Pharmacy staff explicitly granted cost/profit visibility)
        canReadProductCosts ? safe(listProductCosts(tenant.id), []) : Promise.resolve([]),
        safe(listStockMovements(tenant.id), []),
        safe(listCustomers(tenant.id), []),
        safe(listSales(tenant.id), []),
        canReadSaleFinancials ? safe(listSaleFinancials(tenant.id), []) : Promise.resolve([]),
        safe(listExpenses(tenant.id), []),
        safe(listDebts(tenant.id), []),
        safe(listDebtPayments(tenant.id), []),
        safe(listTenantOrders(tenant.id), []),
        canReadSavings ? safe(listFinanceEntries(tenant.id), []) : Promise.resolve([]),
        canReadSavings ? safe(listSavingsActivities(tenant.id), []) : Promise.resolve([]),
        canReadSavings ? safe(listSavingsTransactions(tenant.id), []) : Promise.resolve([]),
        canReadSuppliers ? safe(listSuppliers(tenant.id), []) : Promise.resolve([]),
        canReadSuppliers ? safe(listSupplierTransactions(tenant.id), []) : Promise.resolve([]),
        safe(listFollowUps(tenant.id), []),
        safe(listDosageFollowUps(tenant.id), []),
        safe(listNoPurchaseFollowUps(tenant.id), []),
        safe(listBillingDocuments(tenant.id), []),
        safe(listSmsCampaigns(tenant.id), []),
        canReadEmployees ? safe(listEmployees(tenant.id), []) : Promise.resolve([]),
        isTenantOwner ? safe(listStaffInvitesForOwner(firebaseUser.uid, tenant.id), []) : Promise.resolve([]),
        safe(listCommunications(tenant.id), []),
        safe(listMessageTemplates(tenant.id), []),
        canReadAudit ? safe(listAuditLogs(tenant.id), []) : Promise.resolve([]),
        safe(listSubscriptionPlans(false), []),
        isTenantOwner ? safe(listMySubscriptionPayments(firebaseUser.uid), []) : Promise.resolve([]),
        safe(listSupportTickets(false, firebaseUser.uid), []),
        safe(listPlatformNotifications(false, tenant.id), []),
        safe(fetchPlatformSettings(), platformSettings),
      ]);

      let resolvedProducts = prods;
      let resolvedCosts = pCosts;

      // Auto-populate the 42-product TABASAMU FERTILITY CARE catalog once when its owner signs in
      if (isTabasamuTenant(tenant) && canViewAdminFinancials) {
        const syncKey = `ferticare_tabasamu_catalog_${TABASAMU_CATALOG_SYNC_VERSION}_${tenant.id}`;
        let alreadySynced = false;
        try {
          alreadySynced = localStorage.getItem(syncKey) === 'done';
        } catch {
          alreadySynced = false;
        }
        if (!alreadySynced && getTabasamuCatalogMissingCount(resolvedProducts) > 0) {
          try {
            const syncRes = await syncTabasamuProductCatalog(tenant, resolvedProducts, resolvedCosts, true);
            if (syncRes.failedCount === 0) {
              try {
                localStorage.setItem(syncKey, 'done');
              } catch {
                // ignore storage errors
              }
            }
            if (syncRes.createdCount > 0 || syncRes.costBackfilledCount > 0) {
              const [freshProds, freshCosts] = await Promise.all([
                safe(listProducts(tenant.id), resolvedProducts),
                safe(listProductCosts(tenant.id), resolvedCosts),
              ]);
              resolvedProducts = freshProds;
              resolvedCosts = freshCosts;
            }
          } catch {
            // Non-fatal: owner can also click Load Catalog Items inside Products & Stock
          }
        }
      }

      setSettings(st);
      setSmsConfig(smsCfg);
      setProducts(resolvedProducts);
      setProductCosts(resolvedCosts);
      setMovements(movs);
      setCustomers(custs);
      setSales(sls);
      setSaleFinancials(sFins);
      setExpenses(exps);
      setDebts(dbts);
      setDebtPayments(dPays);
      setOrders(ords);
      setFinanceEntries(fins);
      setSavingsActivities(savActs);
      setSavingsTransactions(savTxs);
      setSuppliers(sups);
      setSupplierTransactions(supTxs);
      setFollowUps(fUps);
      setDosageFollowUps(dosageUps);
      setNoPurchaseFollowUps(noPurchUps);
      setBillingDocuments(billDocs);
      setSmsCampaigns(smsCamps);
      setEmployees(emps);
      setInvites(invs);
      setCommunications(comms);
      setTemplates(tpls);
      setAuditLogs(logs);
      setPlans(plns);
      setSubPayments(sPays);
      setTickets(tkts);
      setNotifications(notifs);
      setPlatformSettings(pSettings);

      // Lazy-load Healthcare collections ONLY when tenant is a non-pharmacy healthcare facility
      const shouldLoadHealthcare =
        !isRetailPharmacyTenant(tenant) &&
        (isHealthcareBusinessType(tenant.businessType) ||
          (Array.isArray(tenant.enabledModules) && tenant.enabledModules.length > 0));
      if (shouldLoadHealthcare) {
        const [
          hcPatients,
          hcApts,
          hcTriage,
          hcConsults,
          hcRx,
          hcPOs,
          hcLabTests,
          hcLabOrders,
          hcDental,
          hcRad,
          hcWards,
          hcBeds,
          hcAdm,
          hcNursing,
          hcInsurers,
          hcClaims,
          hcServices,
        ] = await Promise.all([
          safe(listPatients(tenant.id), []),
          safe(listAppointments(tenant.id), []),
          safe(listTriageRecords(tenant.id), []),
          safe(listConsultations(tenant.id), []),
          safe(listPrescriptions(tenant.id), []),
          safe(listPharmacyPurchaseOrders(tenant.id), []),
          safe(listLabTests(tenant.id), []),
          safe(listLabOrders(tenant.id), []),
          safe(listDentalRecords(tenant.id), []),
          safe(listRadiologyOrders(tenant.id), []),
          safe(listWards(tenant.id), []),
          safe(listBeds(tenant.id), []),
          safe(listAdmissions(tenant.id), []),
          safe(listNursingNotes(tenant.id), []),
          safe(listInsuranceProviders(tenant.id), []),
          safe(listInsuranceClaims(tenant.id), []),
          safe(listMedicalServices(tenant.id), []),
        ]);
        setPatients(hcPatients);
        setAppointments(hcApts);
        setTriageRecords(hcTriage);
        setConsultations(hcConsults);
        setPrescriptions(hcRx);
        setPharmacyPOs(hcPOs);
        setLabTests(hcLabTests);
        setLabOrders(hcLabOrders);
        setDentalRecords(hcDental);
        setRadiologyOrders(hcRad);
        setWards(hcWards);
        setBeds(hcBeds);
        setAdmissions(hcAdm);
        setNursingNotes(hcNursing);
        setInsurers(hcInsurers);
        setInsuranceClaims(hcClaims);
        setMedicalServices(hcServices);
      } else {
        setPatients([]);
        setAppointments([]);
        setTriageRecords([]);
        setConsultations([]);
        setPrescriptions([]);
        setLabTests([]);
        setLabOrders([]);
        setDentalRecords([]);
        setRadiologyOrders([]);
        setWards([]);
        setBeds([]);
        setAdmissions([]);
        setNursingNotes([]);
        setInsurers([]);
        setInsuranceClaims([]);
        setMedicalServices([]);
        if (isRetailPharmacyTenant(tenant)) {
          const poList = await safe(listPharmacyPurchaseOrders(tenant.id), []);
          setPharmacyPOs(poList);
        } else {
          setPharmacyPOs([]);
        }
      }
    } finally {
      lastSyncWatermarkRef.current = Date.now();
      setLoadingTenantData(false);
    }
  }, [tenant, firebaseUser, canViewAdminFinancials, isTenantOwner, employeeRecord, settings?.pharmacyCustomRoles, permissions.canManageSavings, permissions.canManageSuppliers, permissions.canViewAuditTrail, permissions.canViewBuyingCosts, permissions.canManageTeam]);

  const lastSyncWatermarkRef = useRef<number>(0);
  const silentSyncInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    if (tenant && mode === 'shop') {
      lastSyncWatermarkRef.current = 0;
      loadTenantData();
    }
  }, [tenant, mode, loadTenantData]);

  // Silent 5-second incremental background synchronization (no banners, no spinners, no full reloads)
  useEffect(() => {
    if (mode !== 'shop' || workspaceScope !== 'single_shop' || !tenant?.id || !firebaseUser) {
      return;
    }
    let cancelled = false;
    const tenantId = tenant.id;

    const tick = async () => {
      if (cancelled || silentSyncInFlightRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const sinceTs = lastSyncWatermarkRef.current;
      if (!sinceTs) return;

      silentSyncInFlightRef.current = true;
      try {
        // Silently retry any queued idempotent offline operations
        await flushIdempotentRetryQueue(() => firebaseUser.getIdToken()).catch(() => undefined);

        const delta = await runSilentIncrementalSync(tenantId, sinceTs);
        if (cancelled) return;
        lastSyncWatermarkRef.current = delta.watermarkMs;
        if (!delta.hasChanges) return;

        if (delta.sales.length > 0) {
          setSales((prev) => mergeIncrementalRecordsById(prev, delta.sales as unknown as Sale[], true).merged);
        }
        if (delta.products.length > 0) {
          setProducts((prev) => mergeIncrementalRecordsById(prev, delta.products as unknown as Product[], true).merged);
        }
        if (delta.expenses.length > 0) {
          setExpenses((prev) => mergeIncrementalRecordsById(prev, delta.expenses as unknown as Expense[], true).merged);
        }
        if (delta.debts.length > 0) {
          setDebts((prev) => mergeIncrementalRecordsById(prev, delta.debts as unknown as Debt[], true).merged);
        }
        if (delta.customers.length > 0) {
          setCustomers((prev) => mergeIncrementalRecordsById(prev, delta.customers as unknown as Customer[], true).merged);
        }
      } catch {
        // Completely silent on transient network hiccups — next 5-second cycle retries cleanly.
      } finally {
        silentSyncInFlightRef.current = false;
      }
    };

    const intervalId = window.setInterval(() => {
      void tick();
    }, BACKGROUND_SYNC_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [mode, workspaceScope, tenant?.id, firebaseUser]);

  const handleRefreshAll = useCallback(async () => {
    await refreshAccount();
    await loadTenantData();
  }, [refreshAccount, loadTenantData]);

  const readOnlyReason = isSubscriptionExpired
    ? 'Subscription expired or suspended. Records remain viewable in read-only mode — renew under Subscription to resume editing.'
    : 'Your assigned staff role has read-only access to this module.';

  const pendingOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'pending' || o.status === 'prescription_review').length,
    [orders]
  );

  const dueApprovalItems = useMemo<ApprovalQueueItem[]>(() => {
    if (!tenant) return [];
    const today = todayIsoDate();
    const dosageDue = getDueDosageReminders(dosageFollowUps, today);
    const noPurchDue = detectNonPurchasingCustomers72h(
      customers,
      sales,
      noPurchaseFollowUps,
      tenant.name || 'FertiCare',
      language
    );
    const shopName = tenant.name || 'FertiCare';
    const items: ApprovalQueueItem[] = [
      ...dosageDue.map((d) => ({
        kind: 'dosage' as const,
        id: `dosage_${d.dosage.id}_${d.milestoneKey}`,
        dosage: d.dosage,
        milestoneKey: d.milestoneKey,
        customerId: d.dosage.customerId || '',
        recipientName: d.dosage.patientName,
        phone: d.dosage.phone,
        productName: d.dosage.productName,
        dueDate: d.dueDate,
        consentGiven: d.dosage.consentGiven !== false,
        preferredChannel: d.dosage.preferredChannel || 'whatsapp',
        defaultMessage:
          d.milestone.messageBody ||
          (d.milestoneKey === 'day_30'
            ? pick(
                `Habari ${d.dosage.patientName}, ni siku 30 tangu ulipochukua ${d.dosage.productName} kutoka ${shopName}. Kwa ushauri wa kitabibu, vipimo, au mwendelezo wa dozi, tafadhali wasiliana na mtaalamu wa afya aliyesajiliwa.`,
                `Hello ${d.dosage.patientName}, it has been 30 days since you received ${d.dosage.productName} from ${shopName}. Please consult a qualified healthcare professional for medical evaluation or dosage continuation.`
              )
            : pick(
                `Habari ${d.dosage.patientName}, ufuatiliaji kutoka ${shopName} kuhusu matumizi ya ${d.dosage.productName} (${d.milestoneKey === 'day_10' ? 'Siku 10' : 'Siku 20'}). Unaendeleaje?`,
                `Hello ${d.dosage.patientName}, checking in from ${shopName} regarding your ${d.dosage.productName} (${d.milestoneKey === 'day_10' ? 'Day 10' : 'Day 20'}). How are you progressing?`
              )),
      })),
      ...noPurchDue.map((np) => ({
        kind: 'no_purchase_72h' as const,
        id: `nopurch_${np.customer.id}`,
        customerId: np.customer.id,
        recipientName: np.customer.fullName,
        phone: np.customer.phone,
        registeredAt: np.registeredAtIso,
        dueAt: np.dueAtIso,
        hoursSinceRegistration: np.hoursSinceRegistration,
        consentGiven: true,
        defaultMessage: pick(
          `Habari ${np.customer.fullName}, asante kwa kujisajili na ${shopName}. Bado hujafanya manunuzi yako ya kwanza — tunaweza kukusaidiaje leo?`,
          `Hello ${np.customer.fullName}, thank you for registering with ${shopName}. We noticed you have not placed an order yet — how may we assist you today?`
        ),
      })),
    ];
    return items;
  }, [tenant, dosageFollowUps, customers, sales, noPurchaseFollowUps, pick]);

  const overdueFollowUpsCount = useMemo(() => {
    const today = todayIsoDate();
    const generalDue = followUps.filter((f) => f.status !== 'completed' && f.dueDate <= today).length;
    return generalDue + dueApprovalItems.length;
  }, [followUps, dueApprovalItems.length]);

  const lowStockCount = useMemo(
    () => products.filter((p) => p.stockQuantity <= p.lowStockThreshold).length,
    [products]
  );

  const isRetailPharmacy = isRetailPharmacyTenant(tenant);

  const pharmacyPermissions = useMemo(
    () =>
      resolvePharmacyPermissions({
        isOwnerOrAdmin: canViewAdminFinancials,
        employee: employeeRecord,
        customRoles: settings?.pharmacyCustomRoles,
      }),
    [canViewAdminFinancials, employeeRecord, settings?.pharmacyCustomRoles]
  );

  const pharmacyPendingApprovalsCount = useMemo(
    () => (isRetailPharmacy ? sales.filter((s) => isPendingPharmacySale(s)).length : 0),
    [isRetailPharmacy, sales]
  );

  const pharmacyOpenDebtsCount = useMemo(
    () => (isRetailPharmacy ? debts.filter((d) => d.status !== 'settled' && (d.balance || 0) > 0).length : 0),
    [isRetailPharmacy, debts]
  );

  const pharmacyFailedSmsCount = useMemo(
    () =>
      isRetailPharmacy
        ? communications.filter(
            (c) => c.channel === 'sms' && (c.status === 'failed' || c.status === 'rejected')
          ).length
        : 0,
    [isRetailPharmacy, communications]
  );

  // Strict route guard: Retail Pharmacy workspaces can ONLY render the dedicated Pharmacy modules.
  useEffect(() => {
    if (mode === 'shop' && tenant && isRetailPharmacy && !PHARMACY_ALLOWED_TABS_SET.has(activeTab)) {
      setActiveTab(sanitizePharmacyTab(activeTab));
    }
  }, [mode, tenant, isRetailPharmacy, activeTab]);

  const totalAlertCount = isRetailPharmacy
    ? pendingOrdersCount +
      pharmacyPendingApprovalsCount +
      pharmacyFailedSmsCount +
      (lowStockCount > 0 ? 1 : 0)
    : pendingOrdersCount + overdueFollowUpsCount + (lowStockCount > 0 ? 1 : 0);

  const productCostsMap = useMemo(() => {
    const m: Record<string, ProductCost> = {};
    for (const c of productCosts) {
      m[c.productId] = c;
    }
    return m;
  }, [productCosts]);

  // Grouped Sidebar Menu — Dedicated Retail Pharmacy Workspace vs Full Supplements/Multi-Industry Menu
  const navGroups = useMemo<NavGroupConfig[]>(() => {
    if (isRetailPharmacy) {
      const p = pharmacyPermissions;
      const pharmacyGroups: NavGroupConfig[] = [
        {
          id: 'pharmacy_workspace',
          label: pick('FAMASI', 'PHARMACY'),
          items: [
            {
              id: 'pharmacy_home',
              label: pick('Nyumbani', 'Home'),
              icon: <Home className="w-[18px] h-[18px] shrink-0" />,
              visible: true,
            },
            {
              id: 'dashboard',
              label: pick('Dashibodi & Faida', 'Dashboard & Profit'),
              icon: <LayoutGrid className="w-[18px] h-[18px] shrink-0" />,
              visible: canViewAdminFinancials || p.accessPharmacyDashboard || p.viewProfit,
            },
            {
              id: 'pharmacy_pos',
              label: 'POS',
              icon: <ShoppingCart className="w-[18px] h-[18px] shrink-0" />,
              visible: canViewAdminFinancials || p.accessPos || p.createSales || permissions.canManageSales,
            },
            {
              id: 'pharmacy_approvals',
              label: pick('Uthibitisho & Risiti', 'Approvals & Receipts'),
              icon: <ClipboardCheck className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.approveSales ||
                p.viewAllSales ||
                p.viewOwnSales ||
                p.printReceipts ||
                p.reprintReceipts,
              badge: pharmacyPendingApprovalsCount || undefined,
            },
            {
              id: 'invoices',
              label: pick('Proforma', 'Proforma'),
              icon: <FileText className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.accessProformaInvoices ||
                p.createSales ||
                permissions.canManageSales,
            },
            {
              id: 'pharmacy_catalogue',
              label: pick('Katalogi ya Dawa', 'Catalogue Management'),
              icon: <Layers className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.viewCatalogue ||
                p.addProducts ||
                p.editProducts ||
                permissions.canManageInventory,
            },
            {
              id: 'customers',
              label: pick('Wateja', 'Customers'),
              icon: <User className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.viewCustomers ||
                p.registerCustomers ||
                p.editCustomers ||
                permissions.canManageCustomers,
            },
            {
              id: 'debts',
              label: pick('Madeni ya Wateja', 'Customer Debts'),
              icon: <Wallet className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.viewDebts ||
                p.manageDebtPayments ||
                permissions.canManageDebts,
              badge: pharmacyOpenDebtsCount || undefined,
            },
            {
              id: 'pharmacy_inventory',
              label: pick('Usimamizi wa Stoo', 'Inventory Management'),
              icon: <Package className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.manageStock ||
                p.adjustStock ||
                p.viewStockMovements ||
                p.viewLowStockAlerts ||
                permissions.canManageInventory,
              badge: lowStockCount || undefined,
            },
            {
              id: 'orders',
              label: pick('Oda za Mtandaoni', 'Online Orders'),
              icon: <ClipboardList className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.accessOnlineOrders ||
                Boolean(permissions.canManageOrders) ||
                permissions.canManageSales,
              badge: pendingOrdersCount || undefined,
            },
            {
              id: 'pharmacy_reports',
              label: pick('Ripoti', 'Reports'),
              icon: <BarChart3 className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.viewDailySalesReports ||
                p.viewMonthlySalesReports ||
                p.viewProfitReports ||
                p.viewInventoryReports ||
                p.viewEmployeePerformanceReports ||
                permissions.canViewReports,
            },
            {
              id: 'expenses',
              label: pick('Matumizi', 'Track Expenses'),
              icon: <Receipt className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.viewExpenses ||
                p.recordExpenses ||
                p.editExpenses ||
                permissions.canManageExpenses,
            },
            {
              id: 'pharmacy_staff',
              label: pick('Wafanyakazi & Ruhusa', 'Staff & Roles'),
              icon: <Users className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.viewEmployees ||
                p.registerEmployees ||
                p.editEmployees ||
                p.assignRoles ||
                p.managePermissions ||
                p.activateDeactivateEmployees ||
                p.viewEmployeePerformanceReports,
            },
            {
              id: 'pharmacy_sms',
              label: pick('Ujumbe (NextSMS)', 'NextSMS Center'),
              icon: <MessageSquare className="w-[18px] h-[18px] shrink-0" />,
              visible:
                canViewAdminFinancials ||
                p.accessSms ||
                p.sendIndividualSms ||
                p.sendBulkSms ||
                p.manageSmsTemplates ||
                p.viewSmsHistory ||
                p.viewSmsReports,
              badge: pharmacyFailedSmsCount || undefined,
            },
            {
              id: 'support_center',
              label: pick('Msaada na Mafunzo', 'Support and Help Center'),
              icon: <LifeBuoy className="w-[18px] h-[18px] shrink-0" />,
              visible: true,
            },
            {
              id: 'subscription',
              label: pick('Malipo na Usajili', 'Billing and Subscription'),
              icon: <CreditCard className="w-[18px] h-[18px] shrink-0" />,
              visible: canViewAdminFinancials || p.managePharmacySettings,
            },
            {
              id: 'settings',
              label: pick('Mipangilio', 'Settings'),
              icon: <Settings className="w-[18px] h-[18px] shrink-0" />,
              visible: canViewAdminFinancials || p.managePharmacySettings,
            },
          ],
        },
      ];
      return pharmacyGroups
        .map((g) => ({ ...g, items: g.items.filter((i) => i.visible) }))
        .filter((g) => g.items.length > 0);
    }

    const groups: NavGroupConfig[] = [
      {
        id: 'overview',
        label: pick('MUHTASARI', 'OVERVIEW'),
        items: [
          {
            id: 'dashboard',
            label: pick('Dashibodi', 'Dashboard'),
            icon: <LayoutGrid className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canViewDashboard ?? true),
          },
          {
            id: 'sales',
            label: pick('Mauzo', 'Sales'),
            icon: <ShoppingCart className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageSales,
          },
          {
            id: 'invoices',
            label: pick('Ankara & Proforma', 'Proforma & Invoices'),
            icon: <FileText className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageSales,
          },
          {
            id: 'orders',
            label: pick('Oda', 'Orders'),
            icon: <ClipboardList className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canManageOrders) || permissions.canManageSales,
            badge: pendingOrdersCount || undefined,
          },
          {
            id: 'marketplace',
            label: pick('Soko la Mtandaoni', 'Marketplace'),
            icon: <Store className="w-[18px] h-[18px] shrink-0" />,
            visible: true,
          },
        ],
      },
      {
        id: 'patients',
        label: 'PATIENTS & CARE',
        items: [
          {
            id: 'customers',
            label: 'Customers',
            icon: <User className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageCustomers || permissions.canManageSales,
          },
          {
            id: 'communications',
            label: 'SMS Center',
            icon: <MessageSquare className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canManageSms) || permissions.canManageCustomers,
          },
          {
            id: 'followups',
            label: 'Follow-ups',
            icon: <Bell className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canManageFollowUps) || permissions.canManageCustomers,
            badge: overdueFollowUpsCount || undefined,
          },
          {
            id: 'ai',
            label: 'Assistant',
            icon: <Sparkles className="w-[18px] h-[18px] shrink-0" />,
            visible: true,
          },
        ],
      },
      {
        id: 'healthcare_clinical',
        label: 'CLINICAL & HEALTHCARE',
        items: [
          {
            id: 'pharmacy_dispensing',
            label: 'Pharmacy & Rx',
            icon: <Pill className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'pharmacy_dispensing') &&
              (canViewAdminFinancials ||
                Boolean(permissions.canManagePrescriptions) ||
                permissions.canManageInventory),
            badge: prescriptions.filter((rx) => rx.status === 'pending' || rx.status === 'verified').length || undefined,
          },
          {
            id: 'patients_clinic',
            label: 'Patients, Queue & EMR',
            icon: <Stethoscope className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'patients_clinic') &&
              (canViewAdminFinancials ||
                Boolean(permissions.canManagePatients) ||
                Boolean(permissions.canManageTriage) ||
                Boolean(permissions.canManageConsultations)),
            badge: appointments.filter((a) => a.status === 'waiting' || a.status === 'triaged').length || undefined,
          },
          {
            id: 'laboratory',
            label: 'Laboratory',
            icon: <FlaskConical className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'laboratory') &&
              (canViewAdminFinancials ||
                Boolean(permissions.canManageLab) ||
                Boolean(permissions.canManageConsultations)),
            badge: labOrders.filter((l) => l.status !== 'verified' && l.status !== 'rejected').length || undefined,
          },
          {
            id: 'dental_clinic',
            label: 'Dental Odontogram',
            icon: <Smile className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'dental_clinic') &&
              (canViewAdminFinancials ||
                Boolean(permissions.canManageDental) ||
                Boolean(permissions.canManageConsultations)),
          },
          {
            id: 'radiology',
            label: 'Radiology & Imaging',
            icon: <ScanLine className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'radiology') &&
              (canViewAdminFinancials ||
                Boolean(permissions.canManageRadiology) ||
                Boolean(permissions.canManageConsultations)),
          },
          {
            id: 'inpatient_hospital',
            label: 'Hospital Inpatient',
            icon: <BedDouble className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'inpatient_hospital') &&
              (canViewAdminFinancials ||
                Boolean(permissions.canManageInpatient) ||
                Boolean(permissions.canManageTriage) ||
                Boolean(permissions.canManageConsultations)),
            badge: admissions.filter((a) => a.status !== 'discharged').length || undefined,
          },
          {
            id: 'insurance_claims',
            label: 'Insurance & NHIF',
            icon: <ShieldCheck className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'insurance_claims') &&
              (canViewAdminFinancials || Boolean(permissions.canManageInsurance)),
          },
          {
            id: 'medical_catalogue',
            label: 'Medical Tariffs',
            icon: <BookOpen className="w-[18px] h-[18px] shrink-0" />,
            visible:
              isHealthcareModuleEnabled(tenant, 'medical_catalogue') &&
              (canViewAdminFinancials || Boolean(permissions.canManageMedicalCatalogue)),
          },
        ],
      },
      {
        id: 'finance',
        label: 'FINANCE',
        items: [
          {
            id: 'debts',
            label: 'Debts',
            icon: <Wallet className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageDebts || permissions.canManageSales,
          },
          {
            id: 'expenses',
            label: 'Expenses',
            icon: <Receipt className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageExpenses,
          },
          {
            id: 'savings',
            label: 'Savings & Investment',
            icon: <PiggyBank className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canManageSavings),
          },
          {
            id: 'reports',
            label: 'Reports',
            icon: <FileSpreadsheet className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || permissions.canViewReports,
          },
          {
            id: 'expense_reports',
            label: 'Expense Reports',
            icon: <BarChart3 className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || permissions.canViewReports || permissions.canManageExpenses,
          },
        ],
      },
      {
        id: 'admin',
        label: 'CATALOG & ADMIN',
        items: [
          {
            id: 'inventory',
            label: 'Products',
            icon: <Package className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageInventory || permissions.canManageSales,
          },
          {
            id: 'suppliers',
            label: 'Suppliers',
            icon: <Truck className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canManageSuppliers),
          },
          {
            id: 'employees',
            label: 'Team',
            icon: <UserCheck className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials,
          },
          {
            id: 'audit',
            label: 'Audit Trail',
            icon: <History className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canViewAuditTrail),
          },
          {
            id: 'subscription',
            label: 'Subscription',
            icon: <CreditCard className="w-4 h-4 shrink-0" />,
            visible: true,
          },
          {
            id: 'support_center',
            label: 'Support & Help',
            icon: <LifeBuoy className="w-4 h-4 shrink-0" />,
            visible: true,
          },
          {
            id: 'sms_settings',
            label: 'SMS API Settings',
            icon: <KeyRound className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials,
          },
          {
            id: 'settings',
            label: 'Settings',
            icon: <Settings className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials,
          },
          {
            id: 'migration',
            label: 'Import & Export',
            icon: <FileSpreadsheet className="w-4 h-4 shrink-0" />,
            visible: canViewAdminFinancials,
          },
        ],
      },
    ];
    return groups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.visible) }))
      .filter((g) => g.items.length > 0);
  }, [
    isRetailPharmacy,
    tenant,
    canViewAdminFinancials,
    permissions,
    pharmacyPermissions,
    pharmacyPendingApprovalsCount,
    pharmacyOpenDebtsCount,
    pharmacyFailedSmsCount,
    lowStockCount,
    pendingOrdersCount,
    overdueFollowUpsCount,
    prescriptions,
    appointments,
    labOrders,
    admissions,
    pick,
  ]);

  // Global live search across customers, receipts, products, and expenses
  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q || q.length < 2) return null;
    const matchedCustomers = customers
      .filter((c) => c.fullName.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q))
      .slice(0, 4);
    const matchedSales = sales
      .filter(
        (s) =>
          (s.receiptNumber || '').toLowerCase().includes(q) ||
          (s.customerName || 'Walk-in Customer').toLowerCase().includes(q)
      )
      .slice(0, 4);
    const matchedExpenses = expenses
      .filter(
        (e) =>
          (e.title || '').toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q)
      )
      .slice(0, 4);
    const matchedProducts = products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.genericName || '').toLowerCase().includes(q)
      )
      .slice(0, 4);
    const total =
      matchedCustomers.length +
      matchedSales.length +
      matchedExpenses.length +
      matchedProducts.length;
    return { matchedCustomers, matchedSales, matchedExpenses, matchedProducts, total };
  }, [globalSearch, customers, sales, expenses, products]);

  const roleLabel = isSuperAdmin
    ? 'Platform Admin'
    : isTenantOwner
      ? 'Administrator'
      : employeeRecord
        ? STAFF_ROLE_LABELS[employeeRecord.role] || 'Staff'
        : 'Customer';

  const displayName =
    profile?.displayName ||
    firebaseUser?.displayName ||
    (firebaseUser?.email ? firebaseUser.email.split('@')[0] : 'User');

  const isSignedInVerified = Boolean(firebaseUser && firebaseUser.emailVerified);
  const isWorkspaceVerifying =
    !authReady ||
    (isSignedInVerified &&
      (loadingContext ||
        (!contextError &&
          (contextResolvedForUid !== firebaseUser?.uid || modeInitializedUid !== firebaseUser?.uid))));

  // ISOLATED DEMO TRAINING ACCOUNT (100% local in-memory sandbox — ZERO Firestore writes)
  if (demoMode) {
    return (
      <DemoTrainingWorkspace
        onExitDemo={() => {
          setDemoMode(false);
          navigateRoute('home', true);
        }}
        onRegisterReal={() => {
          setDemoMode(false);
          navigateRoute('register');
        }}
      />
    );
  }

  // ROUTE '/': Already-registered signed-in users enter /dashboard directly unless they explicitly clicked Website.
  if (appRoute === 'home') {
    if (!authReady || (isSignedInVerified && !manualPublicBrowse)) {
      return (
        <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-4">
            <BrandMark size="md" showSubtitle />
            <div className="text-xs font-medium text-slate-500">
              {isSignedInVerified ? 'Verifying your account and workspace...' : 'Loading FertiCare ERP...'}
            </div>
          </div>
        </div>
      );
    }
    return (
      <PublicHomepage
        isAuthenticated={isSignedInVerified}
        onOpenLogin={() => {
          setManualPublicBrowse(false);
          navigateRoute(isSignedInVerified ? 'dashboard' : 'login');
        }}
        onOpenRegister={() => {
          setManualPublicBrowse(false);
          navigateRoute(isSignedInVerified ? 'dashboard' : 'register');
        }}
        onOpenDashboard={() => {
          setManualPublicBrowse(false);
          navigateRoute('dashboard');
        }}
        onEnterDemo={() => setDemoMode(true)}
      />
    );
  }

  // Mandatory verification loading gate: NEVER temporarily show workspace setup before DB lookup finishes
  if (isWorkspaceVerifying) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4">
          <BrandMark size="md" showSubtitle />
          <div className="text-xs font-medium text-slate-500">
            Verifying your account and workspace records...
          </div>
        </div>
      </div>
    );
  }

  // ROUTE '/login' or '/register' (or unauthenticated access to '/dashboard') -> AuthScreen
  if (!firebaseUser || !firebaseUser.emailVerified) {
    return (
      <AuthScreen
        initialMode={appRoute === 'register' ? 'register' : 'signin'}
        onBackToHome={() => {
          setManualPublicBrowse(true);
          navigateRoute('home');
        }}
        onEnterDemo={() => setDemoMode(true)}
      />
    );
  }

  // Database verification failure gate: NEVER mistake network/DB/permission errors for "no workspace"
  if (contextError) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-8 space-y-5 text-center">
          <div className="flex justify-center">
            <BrandMark size="md" showSubtitle />
          </div>
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h1 className="text-lg font-bold text-[#0F265C] dark:text-white">
              Unable to verify your workspace
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              We could not complete loading your account and shop records from the database. Your existing data is safe—please retry rather than creating a new workspace.
            </p>
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-[11px] text-rose-700 dark:text-rose-300 text-left break-words">
              {contextError}
            </div>
          </div>
          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              onClick={retryLoadAccount}
              className="w-full py-2.5 px-4 bg-[#162C6B] hover:bg-[#0F265C] text-white text-sm font-semibold rounded-xl transition-colors"
            >
              Retry Loading Workspace
            </button>
            <button
              type="button"
              onClick={handleSignOutToHome}
              className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Staff accounts without an active shop assignment MUST NEVER be sent to shop creation onboarding
  if (!tenant && !isSuperAdmin && profile?.role === 'shop_staff') {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex flex-col">
        <div className="bg-[#0F265C] text-slate-200 text-xs px-6 h-9 flex items-center justify-between">
          <span className="font-semibold tracking-[0.08em] uppercase text-white">
            {platformSettings.platformName || 'FERTICARE ERP'}
          </span>
          <span className="text-sky-200/80">Staff Workspace Access</span>
        </div>
        <div className="h-[3px] flex">
          <div className="w-[58%] bg-[#0EA5E9]" />
          <div className="w-[42%] bg-[#DC2626]" />
        </div>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs p-7 space-y-5">
            <BrandMark size="sm" showSubtitle />
            <div className="space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-4">
              <h1 className="text-xl font-bold text-[#0F265C] dark:text-white">
                {staffAccessState === 'inactive'
                  ? 'Your Staff Access Is Currently Inactive'
                  : 'Connect to Your Assigned Shop'}
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Signed in as <span className="font-semibold text-slate-900 dark:text-white">{firebaseUser.email}</span>.{' '}
                {staffAccessState === 'inactive'
                  ? 'Your staff account has been paused or deactivated by the Shop Owner. Contact your Shop Owner to reactivate your access, or enter a new staff invitation code below.'
                  : 'Enter the Staff Invitation Code issued by your Shop Owner to open your assigned shop dashboard.'}
              </p>
            </div>
            {joinInviteMsg && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  joinInviteMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {joinInviteMsg.text}
              </div>
            )}
            <form onSubmit={handleAcceptJoinInvite} className="space-y-3">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Staff Invitation Code
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={joinInviteCode}
                  onChange={(e) => {
                    setJoinInviteCode(e.target.value);
                    setJoinInvitePreview(null);
                  }}
                  placeholder="INV_XXXX_YYYY"
                  className="flex-1 px-3 py-2 text-sm font-mono-num uppercase bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                />
                <button
                  type="button"
                  disabled={joinInviteBusy || !joinInviteCode.trim()}
                  onClick={handleCheckJoinInvite}
                  className="px-3 py-2 text-xs font-semibold text-[#132B67] bg-sky-50 border border-sky-200 rounded-xl"
                >
                  Check
                </button>
              </div>
              {joinInvitePreview?.valid && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-0.5">
                  <div className="font-bold">{joinInvitePreview.tenantName}</div>
                  <div>
                    Role: {STAFF_ROLE_LABELS[joinInvitePreview.role] || joinInvitePreview.role}
                    {joinInvitePreview.branchName ? ` · ${joinInvitePreview.branchName}` : ''}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={joinInviteBusy || !joinInviteCode.trim()}
                  className="flex-1 py-2.5 px-4 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {joinInviteBusy ? 'Connecting...' : 'Join Assigned Shop'}
                </button>
                <button
                  type="button"
                  onClick={retryLoadAccount}
                  className="px-4 py-2.5 text-xs font-semibold text-[#132B67] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-xl"
                >
                  Refresh Access
                </button>
                <button
                  type="button"
                  onClick={handleSignOutToHome}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
                >
                  Sign out
                </button>
              </div>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // Genuinely new verified users without any existing workspace -> Workspace Setup Onboarding
  const isPureCustomer = profile?.role === 'customer' || customerBrowseOnly;
  const hasVerifiedNoWorkspace =
    !tenant && authorizedShops.length === 0 && !isSuperAdmin && !isPureCustomer;
  if (
    hasVerifiedNoWorkspace ||
    (showShopOnboarding && !tenant && !isSuperAdmin && profile?.role !== 'shop_staff')
  ) {
    return (
      <AuthScreen
        onBackToWorkspace={
          tenant || isPureCustomer
            ? () => {
                setShowShopOnboarding(false);
                setPendingOwnershipClaim(null);
              }
            : undefined
        }
        onBackToHome={() => {
          setManualPublicBrowse(true);
          navigateRoute('home');
        }}
        onEnterDemo={() => setDemoMode(true)}
        onChooseCustomerMode={() => {
          setShowShopOnboarding(false);
          setPendingOwnershipClaim(null);
          setCustomerBrowseOnly(true);
          setMode('customer');
        }}
      />
    );
  }

  // Pure Customer Marketplace Shell
  if (!tenant && !isSuperAdmin && isPureCustomer) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex flex-col">
        <div className="bg-[#0F2557] text-slate-200 text-xs px-4 sm:px-6 h-9 flex items-center justify-between gap-4 no-print">
          <span className="font-bold tracking-wider uppercase text-white">
            {platformSettings.platformName || 'FERTICARE ERP'}
          </span>
          <div className="flex items-center gap-4">
            <span className="hidden sm:inline text-slate-300">{platformSettings.supportPhone}</span>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="text-slate-200 hover:text-white"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
        <header className="bg-white dark:bg-slate-900 px-4 sm:px-6 h-16 flex items-center justify-between gap-4 no-print">
          <BrandMark size="sm" showSubtitle />
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300 hidden sm:inline">
              {displayName}
            </span>
            <button
              type="button"
              onClick={() => {
                setShowShopOnboarding(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F265C] dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800 rounded-lg"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Claim Shop
            </button>
            <button
              type="button"
              onClick={() => {
                setJoinInviteMsg(null);
                setJoinInvitePreview(null);
                setJoinInviteOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Staff Invite Code
            </button>
            <button
              type="button"
              onClick={() => {
                setManualPublicBrowse(true);
                navigateRoute('home');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F265C] dark:text-sky-300 bg-sky-50 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-slate-700 rounded-lg"
            >
              <Globe className="w-3.5 h-3.5" />
              Website
            </button>
            <button
              type="button"
              onClick={handleSignOutToHome}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </header>
        <div className="h-[3px] flex no-print">
          <div className="flex-1 bg-[#0EA5E9]" />
          <div className="flex-1 bg-[#DC2626]" />
        </div>
        <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
          <CustomerPortalView
            onBackToOnboarding={
              profile?.role !== 'customer' ? () => setCustomerBrowseOnly(false) : undefined
            }
          />
        </main>
        {joinInviteOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                  Join a Shop with Invitation Code
                </h3>
                <button type="button" onClick={() => setJoinInviteOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Accept a staff invitation using your existing account ({firebaseUser.email}) without creating a second account.
              </p>
              {joinInviteMsg && (
                <div
                  className={`p-3 rounded-xl text-xs border ${
                    joinInviteMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {joinInviteMsg.text}
                </div>
              )}
              <form onSubmit={handleAcceptJoinInvite} className="space-y-3">
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={joinInviteCode}
                    onChange={(e) => {
                      setJoinInviteCode(e.target.value);
                      setJoinInvitePreview(null);
                    }}
                    placeholder="INV_XXXX_YYYY"
                    className="flex-1 px-3 py-2 text-sm font-mono-num uppercase bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                  />
                  <button
                    type="button"
                    disabled={joinInviteBusy || !joinInviteCode.trim()}
                    onClick={handleCheckJoinInvite}
                    className="px-3 py-2 text-xs font-semibold text-[#132B67] bg-sky-50 border border-sky-200 rounded-xl"
                  >
                    Check
                  </button>
                </div>
                {joinInvitePreview?.valid && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-0.5">
                    <div className="font-bold">{joinInvitePreview.tenantName}</div>
                    <div>
                      Role: {STAFF_ROLE_LABELS[joinInvitePreview.role] || joinInvitePreview.role}
                      {joinInvitePreview.branchName ? ` · ${joinInvitePreview.branchName}` : ''}
                    </div>
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setJoinInviteOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-600 rounded-xl">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={joinInviteBusy}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                  >
                    {joinInviteBusy ? 'Joining...' : 'Accept & Open Shop'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  const handleNavigate = (tab: string) => {
    if (isRetailPharmacy) {
      setMode('shop');
      setActiveTab(sanitizePharmacyTab(tab));
      setSidebarOpen(false);
      return;
    }
    if (tab === 'marketplace') {
      setMode('customer');
      setSidebarOpen(false);
      return;
    }
    setMode('shop');
    setActiveTab(tab as ShopModuleId);
    setSidebarOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* 0. ACTIVE SUPER ADMIN SUPPORT ACCESS BANNER (Mandatory transparent audit indicator) */}
      {supportSession && (
        <div className="bg-rose-700 text-white px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 sticky top-0 z-50 shadow-md no-print">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="w-4 h-4 shrink-0 text-amber-200" />
            <span className="font-bold uppercase tracking-wider">
              {pick('MSAADA WA SUPER ADMIN:', 'SUPER ADMIN SUPPORT SESSION:')}
            </span>
            <span className="font-semibold truncate">{supportSession.tenant.name}</span>
            <span className="hidden md:inline text-rose-100 truncate">
              · {pick('Sababu:', 'Reason:')} {supportSession.reason}
              {supportSession.restrictedInvestigation ? ' [Restricted Investigation]' : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={async () => {
              await exitSupportAccess();
              setMode('admin');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white text-rose-700 hover:bg-rose-50 font-bold text-[11px] shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            {pick('Ondoka kwenye Duka', 'Exit Support Session')}
          </button>
        </div>
      )}

      {/* 1. TOP NAVY UTILITY BAR (Matches Reference Screenshot) */}
      <div className="bg-[#0F265C] text-slate-200 text-[12px] px-3 sm:px-5 min-h-[36px] py-1.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-1 no-print">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 min-w-0">
          {tenant && mode === 'shop' ? (
            <>
              {tenant.phone && (
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-100/90">
                  <Phone className="w-3.5 h-3.5 text-sky-300/80" />
                  {tenant.phone}
                </span>
              )}
              {tenant.email && (
                <span className="hidden md:inline-flex items-center gap-1.5 truncate max-w-[240px] text-slate-100/90">
                  <Mail className="w-3.5 h-3.5 text-sky-300/80" />
                  {tenant.email}
                </span>
              )}
              {tenant.address && (
                <span className="hidden xl:inline-flex items-center gap-1.5 truncate max-w-[300px] text-slate-100/90">
                  <MapPin className="w-3.5 h-3.5 text-sky-300/80" />
                  {tenant.address}
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-slate-200">
              <Phone className="w-3.5 h-3.5 text-sky-300/80" />
              {platformSettings.supportPhone || '+255 759 360 235'}
              {platformSettings.supportEmail && (
                <span className="hidden sm:inline ml-2">· {platformSettings.supportEmail}</span>
              )}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3.5 sm:gap-4 shrink-0">
          <span className="font-semibold tracking-[0.08em] uppercase text-slate-100">
            {platformSettings.platformName || 'FERTICARE ERP'}
          </span>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setMode(mode === 'admin' && tenant ? 'shop' : 'admin')}
              className={`font-semibold transition-colors whitespace-nowrap ${
                mode === 'admin'
                  ? 'text-amber-300 underline'
                  : 'text-[#60A5FA] hover:text-white'
              }`}
            >
              {mode === 'admin' && tenant ? 'Back to shop' : 'Platform console'}
            </button>
          )}

          {tenant && (
            <span className="hidden lg:inline-flex items-center gap-1.5 text-slate-200/90 whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-sky-300/80" />
              {tenant.openingHours || 'Mon – Sat · 8:00 – 18:00'}
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              setManualPublicBrowse(true);
              navigateRoute('home');
            }}
            className="inline-flex items-center gap-1.5 font-semibold text-sky-200 hover:text-white whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Website</span>
          </button>

          <button
            type="button"
            onClick={() => setMode(mode === 'customer' && tenant ? 'shop' : 'customer')}
            className="inline-flex items-center gap-1.5 font-bold text-white hover:text-sky-200 whitespace-nowrap"
          >
            {mode === 'customer' && tenant ? 'Back to ERP' : 'Customer shop'}
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 2. WHITE SUB-HEADER WITH LIVE GLOBAL SEARCH & ACTIONS */}
      <header className="bg-white dark:bg-slate-900 sticky top-0 z-30 no-print">
        <div className="px-3 sm:px-5 h-[68px] flex items-center justify-between gap-4">
          {/* Left: Hamburger + Active Shop Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 -ml-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {mode === 'shop' && authorizedShops.length > 0 ? (
              <div className="flex items-center gap-2.5 min-w-0">
                {workspaceScope === 'all_shops' ? (
                  <>
                    <div className="w-9 h-9 rounded-xl bg-[#0F265C] text-white flex items-center justify-center shrink-0 shadow-xs">
                      <Layers className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 leading-tight">
                      <div className="text-sm font-extrabold text-[#0F265C] dark:text-white truncate">
                        ALL MY SHOPS
                      </div>
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                        Consolidated Owner Dashboard · {ownedShops.length}{' '}
                        {ownedShops.length === 1 ? 'Shop' : 'Shops'}
                      </div>
                    </div>
                  </>
                ) : tenant ? (
                  <>
                    {tenant.logoUrl && isSafeMediaUrl(tenant.logoUrl) ? (
                      <img
                        src={tenant.logoUrl}
                        alt={tenant.name}
                        className="w-9 h-9 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-xl bg-[#0F265C] text-white font-extrabold text-xs flex items-center justify-center shrink-0">
                        {(tenant.name || 'SH').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 leading-tight">
                      <div className="text-sm font-extrabold text-slate-900 dark:text-white truncate max-w-[180px] sm:max-w-[240px]">
                        {tenant.name}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] truncate">
                        <span className="font-bold uppercase tracking-[0.08em] text-[#C81E2B] dark:text-rose-400 truncate">
                          {BUSINESS_TYPE_LABELS[tenant.businessType]}
                        </span>
                        {tenant.tagline && (
                          <span className="hidden xl:inline text-slate-400 dark:text-slate-500 truncate max-w-[170px]">
                            · {tenant.tagline}
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <BrandMark size="sm" showSubtitle />
                )}
              </div>
            ) : (
              <BrandMark size="sm" showSubtitle />
            )}
          </div>

          {/* Center: Live Global Search Bar */}
          {mode === 'shop' && tenant && workspaceScope === 'single_shop' && (
            <div ref={searchBoxRef} className="hidden md:block flex-1 max-w-[440px] relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={globalSearch}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search customers, receipts or expenses..."
                className="w-full pl-10 pr-8 py-2.5 text-[13.5px] bg-[#F8FAFC] dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#162C6B]/20 focus:border-[#162C6B] text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
              />
              {globalSearch && (
                <button
                  type="button"
                  onClick={() => setGlobalSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {searchFocused && searchResults && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden z-50 max-h-96 overflow-y-auto">
                  {searchResults.total === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center">
                      No customers, receipts, products, or expenses matched "{globalSearch}".
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {searchResults.matchedCustomers.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-bold uppercase text-slate-400">
                            Customers
                          </div>
                          {searchResults.matchedCustomers.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setActiveTab('customers');
                                setSearchFocused(false);
                                setGlobalSearch('');
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-100">
                                {c.fullName}
                              </span>
                              <span className="text-slate-400 font-mono-num">{c.phone}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.matchedSales.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-bold uppercase text-slate-400">
                            Sales Receipts
                          </div>
                          {searchResults.matchedSales.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                handleNavigate(isRetailPharmacy ? 'pharmacy_pos' : 'sales');
                                setSearchFocused(false);
                                setGlobalSearch('');
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                            >
                              <span className="font-mono-num font-semibold text-[#132B67] dark:text-sky-400">
                                {s.receiptNumber} · {s.customerName || 'Walk-in Customer'}
                              </span>
                              <span className="font-mono-num text-slate-700 dark:text-slate-300">
                                {formatMoney(s.totalAmount, tenant.currency)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.matchedProducts.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-bold uppercase text-slate-400">
                            Products
                          </div>
                          {searchResults.matchedProducts.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                handleNavigate(isRetailPharmacy ? 'pharmacy_catalogue' : 'inventory');
                                setSearchFocused(false);
                                setGlobalSearch('');
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-100">
                                {p.name}
                              </span>
                              <span className="font-mono-num text-slate-500">
                                {formatMoney(p.sellingPrice, tenant.currency)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.matchedExpenses.length > 0 && (
                        <div className="p-2">
                          <div className="px-2 py-1 text-[10px] font-bold uppercase text-slate-400">
                            Expenses
                          </div>
                          {searchResults.matchedExpenses.map((e) => (
                            <button
                              key={e.id}
                              type="button"
                              onClick={() => {
                                setActiveTab('expenses');
                                setSearchFocused(false);
                                setGlobalSearch('');
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-100">
                                {e.title || e.description}
                              </span>
                              <span className="font-mono-num text-rose-600">
                                {formatMoney(e.amount, tenant.currency)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Right Utility Controls: EN/SW Language Switcher, Functional Calculator, Bell, Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Global English / Kiswahili Switcher */}
            <div
              role="group"
              aria-label={pick('Chagua Lugha', 'Select Language')}
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
            >
              <button
                type="button"
                onClick={() => setLanguage('sw')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  language === 'sw'
                    ? 'bg-[#0F265C] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                SW
              </button>
              <button
                type="button"
                onClick={() => setLanguage('en')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  language === 'en'
                    ? 'bg-[#0F265C] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            {/* Functional Floating Calculator Toggle */}
            <button
              type="button"
              onClick={() => setCalcOpen((prev) => !prev)}
              title={pick('Kikokotoo (Calculator)', 'Calculator')}
              aria-label="Toggle Calculator"
              className={`p-2 rounded-lg transition-colors ${
                calcOpen
                  ? 'bg-[#162C6B] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Calculator className="w-[18px] h-[18px]" />
            </button>

            {/* Notifications Bell */}
            {mode === 'shop' && tenant && firebaseUser && (
              <DueDateAlarmCenter
                userId={firebaseUser.uid}
                tenant={tenant}
                dosageFollowUps={dosageFollowUps}
                followUps={followUps}
                customers={customers}
                sales={sales}
                noPurchaseFollowUps={noPurchaseFollowUps}
                debts={debts}
                appointments={appointments}
                products={products}
                orders={orders}
                onNavigateTab={(tab) => handleNavigate(tab as ShopModuleId)}
              />
            )}

            {mode === 'shop' && tenant && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((o) => !o);
                    setProfileOpen(false);
                  }}
                  className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg relative transition-colors"
                  aria-label="Notifications"
                >
                  <Bell className="w-[18px] h-[18px]" />
                  {totalAlertCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
                      {totalAlertCount > 9 ? '9+' : totalAlertCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 top-full mt-2 w-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3 z-50 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {pick('Tahadhari za Kazi', 'Workspace Alerts')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      {!isRetailPharmacy && dueApprovalItems.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setApprovalPopupOpen(true);
                            setNotifOpen(false);
                          }}
                          className="w-full text-left p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold text-amber-900 dark:text-amber-200">
                              {pick('Vikumbusho vya Dozi & Saa 72', 'Due Dosage & 72h Reminders')}
                            </div>
                            <div className="text-[10px] text-amber-700 dark:text-amber-300">
                              {pick('Bonyeza kukagua na kuidhinisha kabla ya kutuma', 'Click to review & approve before sending')}
                            </div>
                          </div>
                          <span className="font-mono-num font-extrabold text-amber-800 dark:text-amber-200 bg-white/80 dark:bg-slate-900 px-2 py-0.5 rounded-md">
                            {dueApprovalItems.length}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          handleNavigate('orders');
                          setNotifOpen(false);
                        }}
                        className="w-full text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                      >
                        <span>{pick('Oda zinazosubiri', 'Pending orders')}</span>
                        <span className="font-mono-num font-bold text-[#162C6B] dark:text-sky-400">
                          {pendingOrdersCount}
                        </span>
                      </button>
                      {!isRetailPharmacy && (
                        <button
                          type="button"
                          onClick={() => {
                            handleNavigate('followups');
                            setNotifOpen(false);
                          }}
                          className="w-full text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                        >
                          <span>{pick('Ufuatiliaji unaotakiwa', 'Due / overdue follow-ups')}</span>
                          <span className="font-mono-num font-bold text-amber-600">
                            {overdueFollowUpsCount}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          handleNavigate(isRetailPharmacy ? 'pharmacy_inventory' : 'inventory');
                          setNotifOpen(false);
                        }}
                        className="w-full text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                      >
                        <span>{pick('Bidhaa zinazokaribia kuisha', 'Low-stock items')}</span>
                        <span className="font-mono-num font-bold text-rose-600">{lowStockCount}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* User Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2.5 pl-1 pr-2 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <div className="w-9 h-9 rounded-full bg-[#162C6B] text-white font-bold text-sm flex items-center justify-center shrink-0">
                  {displayName.slice(0, 1).toUpperCase()}
                </div>
                <div className="hidden sm:block text-left leading-tight">
                  <div className="text-[13px] font-bold text-slate-900 dark:text-white max-w-[130px] truncate">
                    {displayName}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{roleLabel}</div>
                </div>
                <ChevronDown className="w-4 h-4 text-slate-400 hidden sm:block" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-2 z-50 text-xs space-y-1">
                  <div className="px-2.5 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="font-bold text-slate-900 dark:text-white truncate">{displayName}</div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">{firebaseUser.email}</div>
                  </div>

                  {/* Assigned Workspaces (strictly restricted to authorizedShops) */}
                  {authorizedShops.length > 0 && (
                    <div className="border-b border-slate-100 dark:border-slate-800 pb-1.5 space-y-1">
                      <div className="px-2.5 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                        <span>Workspaces</span>
                        <span>{authorizedShops.length}</span>
                      </div>
                      {authorizedShops.map((shop) => {
                        const isCurrent = tenant?.id === shop.tenantId;
                        return (
                          <button
                            key={shop.tenantId}
                            type="button"
                            disabled={isCurrent}
                            onClick={async () => {
                              setProfileOpen(false);
                              await switchShop(shop.tenantId);
                              setMode('shop');
                              setActiveTab('dashboard');
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs ${
                              isCurrent
                                ? 'bg-sky-50 dark:bg-sky-950/50 text-[#132B67] dark:text-sky-300 font-bold'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <span className="truncate flex items-center gap-1.5">
                              {isCurrent && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />}
                              <span className="truncate">{shop.tenantName}</span>
                            </span>
                            <span className="text-[10px] uppercase text-slate-400 shrink-0">
                              {shop.accessRole === 'shop_owner' ? 'Owner' : shop.staffRole || 'Staff'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Change Password */}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      setPwdMsg(null);
                      setChangePwdOpen(true);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                    Change Password
                  </button>

                  {/* Language Switcher inside Profile Menu */}
                  <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <Globe className="w-3.5 h-3.5 text-slate-500" />
                      Language
                    </span>
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => setLanguage('en')}
                        className={`px-2 py-0.5 ${
                          language === 'en'
                            ? 'bg-[#132B67] text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        EN
                      </button>
                      <button
                        type="button"
                        onClick={() => setLanguage('sw')}
                        className={`px-2 py-0.5 ${
                          language === 'sw'
                            ? 'bg-[#132B67] text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        SW
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDarkMode((d) => !d)}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      {darkMode ? (
                        <Sun className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <Moon className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      {darkMode ? 'Light mode' : 'Dark mode'}
                    </span>
                  </button>
                  {tenant && canViewAdminFinancials && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('shop');
                        setActiveTab('settings');
                        setProfileOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <Settings className="w-3.5 h-3.5 text-slate-500" />
                      System Settings
                    </button>
                  )}
                  {tenant && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('shop');
                        setActiveTab('subscription');
                        setProfileOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-slate-500" />
                      Billing &amp; Subscription
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      setJoinInviteMsg(null);
                      setJoinInvitePreview(null);
                      setJoinInviteOpen(true);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 text-[#162C6B] dark:text-sky-300 font-medium"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    Join Shop with Invite Code
                  </button>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('admin');
                        setProfileOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 text-[#162C6B] dark:text-sky-400 font-semibold"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Platform Console
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSignOutToHome}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 flex items-center gap-2 font-medium border-t border-slate-100 dark:border-slate-800 mt-1 pt-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Log Out
                  </button>
                </div>
              )}
            </div>

            {/* Right-Side Prominent Multi-Shop Workspace Switcher */}
            {mode === 'shop' && authorizedShops.length > 0 && (
              <div className="pl-2 ml-0.5 border-l border-slate-200 dark:border-slate-700">
                <WorkspaceSelector
                  authorizedShops={authorizedShops}
                  ownedShops={ownedShops}
                  activeTenantId={tenant?.id || ''}
                  workspaceScope={workspaceScope}
                  isSuperAdmin={isSuperAdmin}
                  onSelectShop={async (targetTid) => {
                    setWorkspaceScope('single_shop');
                    setMode('shop');
                    if (tenant?.id !== targetTid) {
                      await switchShop(targetTid);
                    }
                    setActiveTab('dashboard');
                  }}
                  onSelectAllShops={(tab = 'overview') => {
                    setMode('shop');
                    setAllShopsInitialTab(tab);
                    enterAllShopsMode();
                  }}
                  onOpenAddShop={() =>
                    setShopModalState({ open: true, mode: 'create', tenant: null })
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* Iconic 2-Tone Sky Blue / Crimson Accent Hairline (Matches Reference Screenshot 58/42 Split) */}
        <div className="h-[3px] flex">
          <div className="w-[58%] bg-[#0EA5E9]" />
          <div className="w-[42%] bg-[#DC2626]" />
        </div>
      </header>

      {/* 3. WORKSPACE BODY: COLLAPSIBLE LIGHT SIDEBAR + MAIN CANVAS */}
      <div className="flex-1 flex min-h-0">
        {/* Mobile Backdrop */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden no-print"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Light Collapsible Left Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 flex flex-col transition-all duration-200 lg:static lg:translate-x-0 shrink-0 no-print ${
            sidebarOpen ? 'translate-x-0 w-[236px]' : '-translate-x-full'
          } ${sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[232px]'}`}
        >
          {/* Mobile Header inside drawer */}
          <div className="lg:hidden h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
            <span className="text-sm font-bold text-[#0F265C] dark:text-white">Navigation</span>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto erp-scrollbar px-3 py-4 space-y-5">
            {mode === 'shop' && workspaceScope === 'all_shops' && ownedShops.length > 0 ? (
              <div className="space-y-2 px-1">
                {!sidebarCollapsed && (
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-400">
                    All Shops Command
                  </div>
                )}
                {(
                  [
                    { id: 'overview', label: 'Consolidated Overview' },
                    { id: 'shops', label: `My Shops (${ownedShops.length})` },
                    { id: 'employees', label: 'Central Employees' },
                    { id: 'subscriptions', label: 'Multi-Shop Billing' },
                    { id: 'reports', label: 'Multi-Shop Reports' },
                    { id: 'alerts', label: 'Centralized Alerts' },
                  ] as Array<{ id: AllShopsTab; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setAllShopsInitialTab(item.id);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-[13px] rounded-xl transition-colors ${
                      allShopsInitialTab === item.id
                        ? 'bg-[#162C6B] text-white font-semibold'
                        : 'text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Layers className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                ))}
                {!sidebarCollapsed && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-400">
                      Open Shop Workspace
                    </div>
                    {ownedShops.map((shop) => (
                      <button
                        key={shop.tenantId}
                        type="button"
                        onClick={async () => {
                          setWorkspaceScope('single_shop');
                          if (tenant?.id !== shop.tenantId) {
                            await switchShop(shop.tenantId);
                          }
                          setActiveTab('dashboard');
                          setSidebarOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                      >
                        <span className="truncate font-semibold">{shop.name}</span>
                        {shop.isSubscriptionExpired && (
                          <span className="text-[10px] font-bold text-rose-600 shrink-0">Expired</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : mode === 'shop' && tenant ? (
              navGroups.map((group) => {
                const isGroupCollapsed = Boolean(collapsedGroups[group.id]);
                return (
                  <div key={group.id} className="space-y-1.5">
                    {!sidebarCollapsed && (
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [group.id]: !prev[group.id],
                          }))
                        }
                        className="w-full px-2.5 py-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                      >
                        <span>{group.label}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            isGroupCollapsed ? '-rotate-90' : ''
                          }`}
                        />
                      </button>
                    )}

                    {(!isGroupCollapsed || sidebarCollapsed) && (
                      <div className="space-y-1">
                        {group.items.map((item) => {
                          const active = activeTab === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              title={sidebarCollapsed ? item.label : undefined}
                              onClick={() => handleNavigate(item.id)}
                              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-[14px] rounded-xl transition-colors ${
                                active
                                  ? 'bg-[#162C6B] text-white font-semibold shadow-xs'
                                  : 'text-[#1E293B] dark:text-slate-300 font-medium hover:bg-slate-100/80 dark:hover:bg-slate-800'
                              } ${sidebarCollapsed ? 'justify-center px-2' : ''}`}
                            >
                              <span className="flex items-center gap-3 min-w-0">
                                <span className={active ? 'text-white' : 'text-slate-500 dark:text-slate-400'}>
                                  {item.icon}
                                </span>
                                {!sidebarCollapsed && (
                                  <span className="truncate">{item.label}</span>
                                )}
                              </span>
                              {!sidebarCollapsed && item.badge && (
                                <span
                                  className={`text-[11px] font-mono-num font-bold px-1.5 py-0.5 rounded-md ${
                                    active
                                      ? 'bg-white/20 text-white'
                                      : 'bg-rose-50 dark:bg-rose-950 text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            ) : mode === 'admin' ? (
              <div className="px-2 space-y-3">
                <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Platform Administrator Console for managing registered pharmacies, subscription plans, payments, platform SMS, and global settings.
                </div>
                {tenant && (
                  <button
                    type="button"
                    onClick={() => setMode('shop')}
                    className="w-full px-3 py-2 text-xs font-semibold text-white bg-[#162C6B] hover:bg-[#0F265C] rounded-xl"
                  >
                    Switch to {tenant.name}
                  </button>
                )}
                {!tenant && (
                  <button
                    type="button"
                    onClick={() => setShowShopOnboarding(true)}
                    className="w-full px-3 py-2 text-xs font-semibold text-[#162C6B] dark:text-sky-400 border border-[#162C6B]/30 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    + Register my own shop
                  </button>
                )}
              </div>
            ) : (
              <div className="px-2 space-y-3">
                <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Browsing FertiCare Public Marketplace. Order medicines from verified pharmacies or return to your shop ERP.
                </div>
                {tenant && (
                  <button
                    type="button"
                    onClick={() => setMode('shop')}
                    className="w-full px-3 py-2 text-xs font-semibold text-white bg-[#162C6B] hover:bg-[#0F265C] rounded-xl"
                  >
                    Return to {tenant.name}
                  </button>
                )}
              </div>
            )}
          </nav>

          {/* Pinned Bottom Controls: Upgrade Your Plan Card + Sign out + Collapse menu */}
          <div className="p-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
            {mode === 'shop' && tenant && !sidebarCollapsed && (
              <div className="p-3 rounded-xl bg-[linear-gradient(145deg,#0B1F52_0%,#132B67_60%,#164B8A_100%)] text-white space-y-1.5 shadow-xs">
                <div className="text-[11px] font-extrabold tracking-tight">Upgrade Your Plan</div>
                <div className="text-[10.5px] text-sky-100/90 leading-snug">
                  You are on{' '}
                  <strong className="text-white">
                    {tenant.subscriptionPlanName ||
                      (tenant.subscriptionStatus === 'trial' ? 'Free Trial' : 'Standard Plan')}
                  </strong>
                  . Upgrade to unlock more features.
                </div>
                <button
                  type="button"
                  onClick={() => handleNavigate('subscription')}
                  className="w-full mt-1 py-1.5 px-2.5 text-[11px] font-bold text-[#0B1F52] bg-white hover:bg-sky-50 rounded-lg transition-colors"
                >
                  Upgrade Plan
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleSignOutToHome}
              title="Sign out"
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-[13.5px] font-medium text-[#1E293B] dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800 rounded-xl transition-colors ${
                sidebarCollapsed ? 'justify-center px-2' : ''
              }`}
            >
              <LogOut className="w-[18px] h-[18px] text-slate-500 shrink-0" />
              {!sidebarCollapsed && <span>Sign out</span>}
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className={`hidden lg:flex w-full items-center gap-3 px-3 py-2.5 text-[13.5px] font-medium text-[#1E293B] dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800 rounded-xl transition-colors ${
                sidebarCollapsed ? 'justify-center px-2' : ''
              }`}
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-[18px] h-[18px] text-slate-500 shrink-0" />
              ) : (
                <>
                  <ChevronLeft className="w-[18px] h-[18px] text-slate-500 shrink-0" />
                  <span>Collapse menu</span>
                </>
              )}
            </button>
          </div>
        </aside>

        {/* Main Content Canvas */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Expired Subscription Hard Notice on non-dashboard tabs (with Emergency Clinical Read-Only Continuity) */}
          {mode === 'shop' && workspaceScope === 'single_shop' && tenant && isSubscriptionExpired && activeTab !== 'dashboard' && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {isHealthcareBusinessType(tenant.businessType)
                    ? 'Subscription expired for this shop — Emergency Clinical Read-Only Continuity is active while renewal is processed. Your other active shops remain unaffected.'
                    : 'Subscription expired for this shop — workspace is in read-only mode until renewed. Your other active shops remain unaffected.'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {ownedShops.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAllShopsInitialTab('subscriptions');
                      enterAllShopsMode();
                    }}
                    className="px-3 py-1 text-xs font-semibold text-[#132B67] bg-white border border-amber-300 hover:bg-amber-100 rounded-lg"
                  >
                    All Shops Billing
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('subscription')}
                  className="px-3 py-1 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                >
                  Renew this shop
                </button>
              </div>
            </div>
          )}

          <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
            {mode === 'admin' && isSuperAdmin && (
              <SuperAdminView
                onEnteredSupportShop={() => {
                  setWorkspaceScope('single_shop');
                  setMode('shop');
                  setActiveTab('dashboard');
                }}
              />
            )}

            {mode === 'customer' && <CustomerPortalView />}

            {mode === 'shop' && workspaceScope === 'all_shops' && ownedShops.length > 0 && (
              <AllShopsDashboardView
                initialTab={allShopsInitialTab}
                onOpenShopWorkspace={async (targetTenantId, targetTab) => {
                  setWorkspaceScope('single_shop');
                  setMode('shop');
                  if (tenant?.id !== targetTenantId) {
                    await switchShop(targetTenantId);
                  }
                  setActiveTab((targetTab as ShopModuleId) || 'dashboard');
                }}
                onOpenCreateShop={() =>
                  setShopModalState({ open: true, mode: 'create', tenant: null })
                }
                onOpenEditShop={(targetTenant) =>
                  setShopModalState({ open: true, mode: 'edit', tenant: targetTenant })
                }
              />
            )}

            {mode === 'shop' && workspaceScope === 'single_shop' && tenant && (
              <>
                {activeTab === 'pharmacy_home' && (
                  <PharmacyDashboardView
                    mode="home"
                    tenant={tenant}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    productCosts={productCostsMap}
                    movements={movements}
                    orders={orders}
                    products={products}
                    customers={customers}
                    expenses={expenses}
                    debts={debts}
                    communications={communications}
                    employees={employees}
                    pharmacyPermissions={pharmacyPermissions}
                    isOwnerOrAdmin={canViewAdminFinancials}
                    onNavigate={(tab) => handleNavigate(tab as ShopModuleId)}
                  />
                )}

                {activeTab === 'dashboard' && isRetailPharmacy && (
                  <PharmacyDashboardView
                    mode="dashboard"
                    tenant={tenant}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    productCosts={productCostsMap}
                    movements={movements}
                    orders={orders}
                    products={products}
                    customers={customers}
                    expenses={expenses}
                    debts={debts}
                    communications={communications}
                    employees={employees}
                    pharmacyPermissions={pharmacyPermissions}
                    isOwnerOrAdmin={canViewAdminFinancials}
                    onNavigate={(tab) => handleNavigate(tab as ShopModuleId)}
                  />
                )}

                {activeTab === 'dashboard' && !isRetailPharmacy && (
                  <DashboardView
                    tenant={tenant}
                    userDisplayName={displayName}
                    canViewAdminFinancials={canViewAdminFinancials}
                    products={products}
                    productCosts={productCosts}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    expenses={expenses}
                    debts={debts}
                    debtPayments={debtPayments}
                    customers={customers}
                    followUps={followUps}
                    dosageFollowUps={dosageFollowUps}
                    noPurchaseFollowUps={noPurchaseFollowUps}
                    employees={employees}
                    smsConfig={smsConfig}
                    canManageFollowUps={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        Boolean(permissions.canManageFollowUps) ||
                        permissions.canManageCustomers)
                    }
                    auditLogs={auditLogs}
                    notifications={notifications}
                    loading={loadingTenantData}
                    onRefresh={handleRefreshAll}
                    onNavigate={handleNavigate}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'sales' && (
                  <SalesView
                    tenant={tenant}
                    settings={settings}
                    products={products}
                    productCosts={productCosts}
                    customers={customers}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    debts={debts}
                    expenses={expenses}
                    debtPayments={debtPayments}
                    employees={employees}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageSales)}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'invoices' && (
                  <InvoicesView
                    tenant={tenant}
                    settings={settings}
                    customers={customers}
                    products={products}
                    billingDocuments={billingDocuments}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageSales)}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'orders' && (
                  <OrdersView
                    tenant={tenant}
                    orders={orders}
                    products={products}
                    productCosts={productCosts}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManageOrders) || permissions.canManageSales)
                    }
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'inventory' && (
                  <InventoryView
                    tenant={tenant}
                    settings={settings}
                    products={products}
                    productCosts={productCosts}
                    movements={movements}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageInventory)}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'suppliers' && (
                  <SuppliersView
                    tenant={tenant}
                    suppliers={suppliers}
                    supplierTransactions={supplierTransactions}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManageSuppliers))
                    }
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'expenses' && (
                  <ExpensesView
                    tenant={tenant}
                    expenses={expenses}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageExpenses)}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'customers' && (
                  <CustomersView
                    tenant={tenant}
                    customers={customers}
                    sales={sales}
                    debts={debts}
                    orders={orders}
                    followUps={followUps}
                    dosageFollowUps={dosageFollowUps}
                    communications={communications}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageCustomers)}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                    onOpenFollowUps={isRetailPharmacy ? undefined : () => setActiveTab('followups')}
                    onMessageCustomer={
                      isRetailPharmacy
                        ? undefined
                        : (customer) => {
                            setPrefillRecipient({
                              id: customer.id,
                              name: customer.fullName,
                              phone: customer.phone,
                              category: 'follow_up',
                            });
                            setActiveTab('communications');
                          }
                    }
                  />
                )}

                {activeTab === 'debts' && (
                  <DebtsView
                    tenant={tenant}
                    customers={customers}
                    sales={sales}
                    debts={debts}
                    debtPayments={debtPayments}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        permissions.canManageDebts ||
                        (isRetailPharmacy && pharmacyPermissions.manageDebtPayments))
                    }
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                    onSendReminder={(debt) => {
                      setPrefillRecipient({
                        id: debt.customerId,
                        name: debt.customerName,
                        phone: debt.customerPhone,
                        category: 'debt_reminder',
                        message: `Hello ${debt.customerName}, friendly reminder from ${tenant.name}: your outstanding balance is ${tenant.currency} ${debt.balance.toLocaleString()}. Thank you for your continued trust.`,
                      });
                      setActiveTab(isRetailPharmacy ? 'pharmacy_sms' : 'communications');
                    }}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'savings' && (
                  <SavingsView
                    tenant={tenant}
                    settings={settings}
                    activities={savingsActivities}
                    transactions={savingsTransactions}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManageSavings))
                    }
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && (activeTab === 'reports' || activeTab === 'expense_reports') && (
                  <FinanceView
                    tenant={tenant}
                    initialTab={activeTab === 'expense_reports' ? 'expense_reports' : 'sales_report'}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    products={products}
                    productCosts={productCosts}
                    customers={customers}
                    expenses={expenses}
                    debts={debts}
                    debtPayments={debtPayments}
                    financeEntries={financeEntries}
                    savingsActivities={savingsActivities}
                    suppliers={suppliers}
                    supplierTransactions={supplierTransactions}
                    auditLogs={auditLogs}
                    canWrite={!isSubscriptionExpired && canViewAdminFinancials}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'communications' && (
                  <CommunicationsView
                    tenant={tenant}
                    settings={settings}
                    smsConfig={smsConfig}
                    customers={customers}
                    sales={sales}
                    debts={debts}
                    followUps={followUps}
                    communications={communications}
                    smsCampaigns={smsCampaigns}
                    templates={templates}
                    prefillRecipient={prefillRecipient}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        Boolean(permissions.canManageSms) ||
                        permissions.canManageCustomers ||
                        permissions.canManageDebts)
                    }
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onOpenSmsSettings={() => setActiveTab('sms_settings')}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'sms_settings' && (
                  <SmsSettingsView
                    tenant={tenant}
                    smsConfig={smsConfig}
                    platformSettings={platformSettings}
                    isOwner={canViewAdminFinancials}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'followups' && (
                  <FollowUpsView
                    tenant={tenant}
                    settings={settings}
                    customers={customers}
                    sales={sales}
                    debts={debts}
                    products={products}
                    employees={employees}
                    smsConfig={smsConfig}
                    followUps={followUps}
                    dosageFollowUps={dosageFollowUps}
                    noPurchaseFollowUps={noPurchaseFollowUps}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManageFollowUps) || permissions.canManageCustomers)
                    }
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                    onOpenCustomers={() => setActiveTab('customers')}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'ai' && (
                  <AiAssistantView
                    tenant={tenant}
                    ownedShops={ownedShops}
                    workspaceScope={workspaceScope}
                    isSuperAdmin={isSuperAdmin}
                    canViewAdminFinancials={canViewAdminFinancials}
                    permissions={permissions}
                    userId={firebaseUser.uid}
                    onOpenSettings={() => setActiveTab('settings')}
                    onNavigateTab={(tab) => handleNavigate(tab as ShopModuleId)}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'employees' && (
                  <EmployeesView
                    tenant={tenant}
                    employees={employees}
                    invites={invites}
                    sales={sales}
                    auditLogs={auditLogs}
                    ownedShops={ownedShops}
                    canWrite={!isSubscriptionExpired && canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'audit' && (
                  <AuditTrailView tenant={tenant} auditLogs={auditLogs} onRefresh={loadTenantData} />
                )}

                {activeTab === 'settings' && (
                  <ShopSettingsView
                    tenant={tenant}
                    settings={settings}
                    profile={profile}
                    userEmail={firebaseUser.email || ''}
                    roleLabel={roleLabel}
                    canWrite={!isSubscriptionExpired && canViewAdminFinancials}
                    onOpenAuditTrail={isRetailPharmacy ? undefined : () => setActiveTab('audit')}
                    onSignOut={handleSignOutToHome}
                    onRefresh={handleRefreshAll}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'migration' && (
                  <MigrationView
                    tenant={tenant}
                    products={products}
                    productCosts={productCosts}
                    customers={customers}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    expenses={expenses}
                    debts={debts}
                    debtPayments={debtPayments}
                    followUps={followUps}
                    orders={orders}
                    suppliers={suppliers}
                    financeEntries={financeEntries}
                    isOwner={canViewAdminFinancials}
                    userDisplayName={displayName}
                    userEmail={firebaseUser.email || ''}
                    canWrite={!isSubscriptionExpired && canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'pharmacy_dispensing' && (
                  <PharmacyDispensingView
                    tenant={tenant}
                    products={products}
                    patients={patients}
                    prescriptions={prescriptions}
                    purchaseOrders={pharmacyPOs}
                    suppliers={suppliers}
                    canDispense={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManagePrescriptions))
                    }
                    canManagePO={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        Boolean(permissions.canManageInventory) ||
                        Boolean(permissions.canManagePrescriptions))
                    }
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'patients_clinic' && (
                  <PatientsClinicView
                    tenant={tenant}
                    patients={patients}
                    appointments={appointments}
                    triageRecords={triageRecords}
                    consultations={consultations}
                    prescriptions={prescriptions}
                    labTests={labTests}
                    labOrders={labOrders}
                    dentalRecords={dentalRecords}
                    radiologyOrders={radiologyOrders}
                    admissions={admissions}
                    insurers={insurers}
                    products={products}
                    canManagePatients={canViewAdminFinancials || Boolean(permissions.canManagePatients)}
                    canRecordTriage={canViewAdminFinancials || Boolean(permissions.canManageTriage)}
                    canConsult={canViewAdminFinancials || Boolean(permissions.canManageConsultations)}
                    canPrescribe={
                      canViewAdminFinancials ||
                      Boolean(permissions.canManagePrescriptions) ||
                      Boolean(permissions.canManageConsultations)
                    }
                    canWrite={!isSubscriptionExpired}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && (activeTab === 'laboratory' || activeTab === 'radiology') && (
                  <LabRadiologyView
                    key={activeTab}
                    tenant={tenant}
                    patients={patients}
                    labTests={labTests}
                    labOrders={labOrders}
                    radiologyOrders={radiologyOrders}
                    initialMode={activeTab === 'radiology' ? 'radiology' : 'laboratory'}
                    canManageLab={canViewAdminFinancials || Boolean(permissions.canManageLab)}
                    canManageRadiology={canViewAdminFinancials || Boolean(permissions.canManageRadiology)}
                    canWrite={!isSubscriptionExpired}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'dental_clinic' && (
                  <DentalClinicView
                    tenant={tenant}
                    patients={patients}
                    dentalRecords={dentalRecords}
                    canManageDental={
                      canViewAdminFinancials ||
                      Boolean(permissions.canManageDental) ||
                      Boolean(permissions.canManageConsultations)
                    }
                    canWrite={!isSubscriptionExpired}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && activeTab === 'inpatient_hospital' && (
                  <HospitalInpatientView
                    tenant={tenant}
                    patients={patients}
                    wards={wards}
                    beds={beds}
                    admissions={admissions}
                    nursingNotes={nursingNotes}
                    canManageInpatient={canViewAdminFinancials || Boolean(permissions.canManageInpatient)}
                    canRecordNursing={
                      canViewAdminFinancials ||
                      Boolean(permissions.canManageTriage) ||
                      Boolean(permissions.canManageInpatient)
                    }
                    canAuthorizeClinicalDischarge={
                      canViewAdminFinancials || Boolean(permissions.canManageConsultations)
                    }
                    canClearFinancialDischarge={
                      canViewAdminFinancials ||
                      Boolean(permissions.canManageInsurance) ||
                      permissions.canManageSales
                    }
                    canWrite={!isSubscriptionExpired}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {!isRetailPharmacy && (activeTab === 'insurance_claims' || activeTab === 'medical_catalogue') && (
                  <InsuranceCatalogueView
                    key={activeTab}
                    tenant={tenant}
                    patients={patients}
                    insurers={insurers}
                    claims={insuranceClaims}
                    medicalServices={medicalServices}
                    initialTab={activeTab === 'medical_catalogue' ? 'catalogue' : 'claims'}
                    canManageInsurance={canViewAdminFinancials || Boolean(permissions.canManageInsurance)}
                    canManageCatalogue={canViewAdminFinancials || Boolean(permissions.canManageMedicalCatalogue)}
                    canWrite={!isSubscriptionExpired}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'pharmacy_pos' && (
                  <PharmacyPosView
                    tenant={tenant}
                    settings={settings}
                    products={products}
                    productCosts={productCostsMap}
                    customers={customers}
                    sales={sales}
                    debts={debts}
                    saleFinancials={saleFinancials}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        pharmacyPermissions.accessPos ||
                        pharmacyPermissions.createSales ||
                        permissions.canManageSales)
                    }
                    isOwner={canViewAdminFinancials}
                    canDiscount={canViewAdminFinancials || pharmacyPermissions.manageFinancialRecords}
                    readOnlyReason={readOnlyReason}
                    employeeRecord={employeeRecord}
                    employees={employees}
                    pharmacyPermissions={pharmacyPermissions}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'pharmacy_approvals' && isRetailPharmacy && (
                  <PharmacyApprovalsView
                    tenant={tenant}
                    settings={settings}
                    sales={sales}
                    employees={employees}
                    productCosts={productCostsMap}
                    currentUid={firebaseUser?.uid || ''}
                    isOwnerOrAdmin={canViewAdminFinancials}
                    permissions={pharmacyPermissions}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'pharmacy_catalogue' && (
                  <PharmacyCatalogueView
                    tenant={tenant}
                    products={products}
                    productCosts={productCosts}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        pharmacyPermissions.addProducts ||
                        pharmacyPermissions.editProducts ||
                        permissions.canManageInventory)
                    }
                    isOwner={canViewAdminFinancials || pharmacyPermissions.viewPurchaseCosts}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'pharmacy_inventory' && (
                  <PharmacyInventoryView
                    tenant={tenant}
                    products={products}
                    productCosts={productCostsMap}
                    movements={movements}
                    suppliers={suppliers}
                    purchaseOrders={pharmacyPOs}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials ||
                        pharmacyPermissions.manageStock ||
                        pharmacyPermissions.adjustStock ||
                        permissions.canManageInventory)
                    }
                    isOwner={canViewAdminFinancials || pharmacyPermissions.viewPurchaseCosts}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'pharmacy_reports' && (
                  <PharmacyReportsView
                    tenant={tenant}
                    products={products}
                    productCosts={productCostsMap}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    orders={orders}
                    expenses={expenses}
                    movements={movements}
                    isOwner={canViewAdminFinancials}
                    pharmacyPermissions={pharmacyPermissions}
                  />
                )}

                {activeTab === 'pharmacy_staff' && isRetailPharmacy && (
                  <PharmacyStaffRolesView
                    tenant={tenant}
                    settings={settings}
                    employees={employees}
                    invites={invites}
                    sales={sales}
                    saleFinancials={saleFinancials}
                    expenses={expenses}
                    products={products}
                    productCosts={productCostsMap}
                    auditLogs={auditLogs}
                    isOwnerOrAdmin={canViewAdminFinancials}
                    permissions={pharmacyPermissions}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'pharmacy_sms' && isRetailPharmacy && (
                  <PharmacySmsView
                    tenant={tenant}
                    smsConfig={smsConfig}
                    platformSettings={platformSettings}
                    customers={customers}
                    sales={sales}
                    debts={debts}
                    communications={communications}
                    smsCampaigns={smsCampaigns}
                    templates={templates}
                    isOwnerOrAdmin={canViewAdminFinancials}
                    permissions={pharmacyPermissions}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'support_center' && (
                  <SupportHelpCenterView
                    tenant={tenant}
                    tickets={tickets}
                    language={language}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'subscription' && (
                  <SubscriptionView
                    tenant={tenant}
                    platformSettings={platformSettings}
                    plans={plans}
                    payments={subPayments}
                    tickets={tickets}
                    isOwner={canViewAdminFinancials}
                    isExpired={isSubscriptionExpired}
                    ownedShopsCount={ownedShops.length}
                    onOpenMultiShopBilling={
                      ownedShops.length > 0
                        ? () => {
                            setAllShopsInitialTab('subscriptions');
                            enterAllShopsMode();
                          }
                        : undefined
                    }
                    onOpenAddShop={
                      canViewAdminFinancials
                        ? () => setShopModalState({ open: true, mode: 'create', tenant: null })
                        : undefined
                    }
                    onRefresh={handleRefreshAll}
                  />
                )}

                <ShopFooter
                  tenant={tenant}
                  platformSettings={platformSettings}
                  canEdit={!isSubscriptionExpired && canViewAdminFinancials}
                  onRefresh={handleRefreshAll}
                  onOpenSupportTickets={() => setActiveTab(isRetailPharmacy ? 'support_center' : 'subscription')}
                />
              </>
            )}
          </main>
        </div>
      </div>

      {/* Floating Non-Blocking Calculator Widget */}
      <CalculatorWidget open={calcOpen} onClose={() => setCalcOpen(false)} />

      {/* Human-Approval Follow-Up Reminder Popup (Never auto-sends without review) */}
      {!isRetailPharmacy && approvalPopupOpen && tenant && (
        <FollowUpApprovalPopup
          tenant={tenant}
          smsConfig={smsConfig}
          items={dueApprovalItems}
          onClose={() => setApprovalPopupOpen(false)}
          onProcessed={loadTenantData}
        />
      )}

      {/* Join Shop with Staff Invitation Code Modal (Existing Signed-In Users) */}
      {joinInviteOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Join Another Shop with Invite Code
              </h3>
              <button type="button" onClick={() => setJoinInviteOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Accept a staff invitation using your existing account ({firebaseUser.email}). You can switch between your authorized shops anytime from the top profile menu.
            </p>
            {joinInviteMsg && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  joinInviteMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {joinInviteMsg.text}
              </div>
            )}
            <form onSubmit={handleAcceptJoinInvite} className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={joinInviteCode}
                  onChange={(e) => {
                    setJoinInviteCode(e.target.value);
                    setJoinInvitePreview(null);
                  }}
                  placeholder="INV_XXXX_YYYY"
                  className="flex-1 px-3 py-2 text-sm font-mono-num uppercase bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                />
                <button
                  type="button"
                  disabled={joinInviteBusy || !joinInviteCode.trim()}
                  onClick={handleCheckJoinInvite}
                  className="px-3 py-2 text-xs font-semibold text-[#132B67] bg-sky-50 border border-sky-200 rounded-xl"
                >
                  Check
                </button>
              </div>
              {joinInvitePreview?.valid && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-0.5">
                  <div className="font-bold">{joinInvitePreview.tenantName}</div>
                  <div>
                    Role: {STAFF_ROLE_LABELS[joinInvitePreview.role] || joinInvitePreview.role}
                    {joinInvitePreview.branchName ? ` · ${joinInvitePreview.branchName}` : ''}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setJoinInviteOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-600 rounded-xl">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={joinInviteBusy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {joinInviteBusy ? 'Joining...' : 'Accept & Switch to Shop'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {changePwdOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Change Account Password
              </h3>
              <button
                type="button"
                onClick={() => setChangePwdOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Update the password for <strong>{firebaseUser.email}</strong>. You will remain signed in.
            </p>
            {pwdMsg && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  pwdMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {pwdMsg.text}
              </div>
            )}
            <form onSubmit={handleChangePasswordSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Current Password *</label>
                <input
                  type="password"
                  required
                  value={curPwd}
                  onChange={(e) => setCurPwd(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">New Password (min 6 chars) *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Confirm New Password *</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setChangePwdOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pwdBusy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {pwdBusy ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Create / Edit Additional Shop Modal */}
      {firebaseUser && (
        <CreateEditShopModal
          open={shopModalState.open}
          mode={shopModalState.mode}
          initialTenant={shopModalState.tenant}
          defaultOwnerName={profile?.displayName || firebaseUser.displayName || 'Shop Owner'}
          defaultEmail={firebaseUser.email || ''}
          defaultPhone={profile?.phone || tenant?.phone || ''}
          onClose={() => setShopModalState({ open: false, mode: 'create', tenant: null })}
          onSaved={async (savedTenantId, created) => {
            await refreshAuthorizedShops();
            if (created) {
              await switchShop(savedTenantId);
              setMode('shop');
              setActiveTab('dashboard');
            } else {
              await refreshAccount();
            }
          }}
        />
      )}
    </div>
  );
}
