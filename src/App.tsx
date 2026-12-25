import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  History,
  KeyRound,
  LayoutGrid,
  LogOut,
  Mail,
  MapPin,
  Menu,
  MessageSquare,
  Moon,
  Package,
  Phone,
  PiggyBank,
  Receipt,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  Sparkles,
  Store,
  Sun,
  Truck,
  User,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { BrandMark } from './components/BrandMark';
import { ShopFooter } from './components/ShopFooter';
import { useAuth } from './contexts/AuthContext';
import {
  fetchPlatformSettings,
  fetchSmsConfig,
  fetchTenantSettings,
  listAuditLogs,
  listCommunications,
  listCustomers,
  listDebtPayments,
  listDebts,
  listEmployees,
  listExpenses,
  listFinanceEntries,
  listFollowUps,
  listMessageTemplates,
  listMySubscriptionPayments,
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
import { formatMoney, isSafeMediaUrl, todayIsoDate } from './lib/format';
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
import {
  BUSINESS_TYPE_LABELS,
  STAFF_ROLE_LABELS,
  type AuditLog,
  type CommunicationLog,
  type Customer,
  type CustomerOrder,
  type Debt,
  type DebtPayment,
  type Employee,
  type Expense,
  type FinanceEntry,
  type FollowUpItem,
  type MessageTemplate,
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
  type StockMovement,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type Supplier,
  type SupplierTransaction,
  type SupportTicket,
  type TenantSettings,
} from './types/erp';

type WorkspaceMode = 'shop' | 'admin' | 'customer';

export type ShopModuleId =
  | 'dashboard'
  | 'sales'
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
  | 'migration';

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
    isSuperAdmin,
    isTenantOwner,
    canViewAdminFinancials,
    isSubscriptionExpired,
    permissions,
    authReady,
    loadingContext,
    refreshAccount,
    signOut,
  } = useAuth();

  const [mode, setMode] = useState<WorkspaceMode>('shop');
  const [customerBrowseOnly, setCustomerBrowseOnly] = useState(false);
  const [showShopOnboarding, setShowShopOnboarding] = useState(false);
  const [activeTab, setActiveTab] = useState<ShopModuleId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [prefillRecipient, setPrefillRecipient] = useState<PrefillComm | null>(null);

  // Public homepage & auth route state (/, /login, /register)
  const [publicView, setPublicView] = useState<'home' | 'login' | 'register'>(() => {
    const p = typeof window !== 'undefined' ? window.location.pathname.toLowerCase() : '/';
    if (p === '/login' || p === '/signin') return 'login';
    if (p === '/register' || p === '/signup') return 'register';
    return 'home';
  });
  const [showPublicHomeWhenSignedIn, setShowPublicHomeWhenSignedIn] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      const p = window.location.pathname.toLowerCase();
      if (p === '/login' || p === '/signin') {
        setPublicView('login');
        setShowPublicHomeWhenSignedIn(false);
      } else if (p === '/register' || p === '/signup') {
        setPublicView('register');
        setShowPublicHomeWhenSignedIn(false);
      } else {
        setPublicView('home');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigatePublic = useCallback((target: 'home' | 'login' | 'register') => {
    setPublicView(target);
    const nextPath = target === 'home' ? '/' : target === 'login' ? '/login' : '/register';
    try {
      if (window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
      }
    } catch {
      // ignore history errors in sandboxed iframes
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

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

  // Load platform settings once signed in
  useEffect(() => {
    if (firebaseUser) {
      fetchPlatformSettings().then(setPlatformSettings).catch(() => {});
    }
  }, [firebaseUser]);

  // Default mode resolution when user signs in
  useEffect(() => {
    if (!firebaseUser) {
      setCustomerBrowseOnly(false);
      return;
    }
    if (tenant) {
      setShowShopOnboarding(false);
      setMode('shop');
    } else if (isSuperAdmin) {
      setMode('admin');
    } else if (profile?.role === 'customer') {
      setMode('customer');
    }
  }, [firebaseUser, tenant, isSuperAdmin, profile?.role]);

  const loadTenantData = useCallback(async () => {
    if (!tenant || !firebaseUser) return;
    setLoadingTenantData(true);
    try {
      const safe = <T,>(promise: Promise<T>, fallback: T): Promise<T> =>
        promise.catch(() => fallback);

      const canReadSavings = canViewAdminFinancials || Boolean(permissions.canManageSavings);
      const canReadSuppliers = canViewAdminFinancials || Boolean(permissions.canManageSuppliers);
      const canReadAudit = canViewAdminFinancials || Boolean(permissions.canViewAuditTrail);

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
        // Admin-only split collections: NEVER queried by staff!
        canViewAdminFinancials ? safe(listProductCosts(tenant.id), []) : Promise.resolve([]),
        safe(listStockMovements(tenant.id), []),
        safe(listCustomers(tenant.id), []),
        safe(listSales(tenant.id), []),
        canViewAdminFinancials ? safe(listSaleFinancials(tenant.id), []) : Promise.resolve([]),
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
        safe(listSmsCampaigns(tenant.id), []),
        canViewAdminFinancials ? safe(listEmployees(tenant.id), []) : Promise.resolve([]),
        isTenantOwner ? safe(listStaffInvitesForOwner(firebaseUser.uid), []) : Promise.resolve([]),
        safe(listCommunications(tenant.id), []),
        safe(listMessageTemplates(tenant.id), []),
        canReadAudit ? safe(listAuditLogs(tenant.id), []) : Promise.resolve([]),
        safe(listSubscriptionPlans(false), []),
        isTenantOwner ? safe(listMySubscriptionPayments(firebaseUser.uid), []) : Promise.resolve([]),
        safe(listSupportTickets(false, firebaseUser.uid), []),
        safe(listPlatformNotifications(false), []),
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
    } finally {
      setLoadingTenantData(false);
    }
  }, [tenant, firebaseUser, canViewAdminFinancials, isTenantOwner, permissions.canManageSavings, permissions.canManageSuppliers, permissions.canViewAuditTrail]);

  useEffect(() => {
    if (tenant && mode === 'shop') {
      loadTenantData();
    }
  }, [tenant, mode, loadTenantData]);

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

  const overdueFollowUpsCount = useMemo(() => {
    const today = todayIsoDate();
    return followUps.filter((f) => f.status !== 'completed' && f.dueDate <= today).length;
  }, [followUps]);

  const lowStockCount = useMemo(
    () => products.filter((p) => p.stockQuantity <= p.lowStockThreshold).length,
    [products]
  );

  const totalAlertCount = pendingOrdersCount + overdueFollowUpsCount + (lowStockCount > 0 ? 1 : 0);

  // Grouped Sidebar Menu matching Reference Screenshot
  const navGroups = useMemo<NavGroupConfig[]>(() => {
    const groups: NavGroupConfig[] = [
      {
        id: 'overview',
        label: 'OVERVIEW',
        items: [
          {
            id: 'dashboard',
            label: 'Dashboard',
            icon: <LayoutGrid className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canViewDashboard ?? true),
          },
          {
            id: 'sales',
            label: 'Sales',
            icon: <ShoppingCart className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || permissions.canManageSales,
          },
          {
            id: 'orders',
            label: 'Orders',
            icon: <ClipboardList className="w-[18px] h-[18px] shrink-0" />,
            visible: canViewAdminFinancials || Boolean(permissions.canManageOrders) || permissions.canManageSales,
            badge: pendingOrdersCount || undefined,
          },
          {
            id: 'marketplace',
            label: 'Marketplace',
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
  }, [canViewAdminFinancials, permissions, pendingOrdersCount, overdueFollowUpsCount]);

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
          s.receiptNumber.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q)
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

  // Signed-in user explicitly browsing the official public homepage
  if (firebaseUser && firebaseUser.emailVerified && showPublicHomeWhenSignedIn) {
    return (
      <PublicHomepage
        isAuthenticated
        onOpenLogin={() => setShowPublicHomeWhenSignedIn(false)}
        onOpenRegister={() => setShowPublicHomeWhenSignedIn(false)}
        onOpenDashboard={() => setShowPublicHomeWhenSignedIn(false)}
      />
    );
  }

  // Show official public homepage immediately on '/' while auth initializes or when signed out
  if (!firebaseUser && publicView === 'home') {
    return (
      <PublicHomepage
        isAuthenticated={false}
        onOpenLogin={() => navigatePublic('login')}
        onOpenRegister={() => navigatePublic('register')}
      />
    );
  }

  // Auth loading state (only when entering login/register or loading an authenticated workspace)
  if (!authReady || loadingContext) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4">
          <BrandMark size="md" showSubtitle />
          <div className="text-xs font-medium text-slate-500">Loading secure workspace...</div>
        </div>
      </div>
    );
  }

  // Signed out on /login or /register, or signed in with unverified email -> AuthScreen
  if (!firebaseUser || !firebaseUser.emailVerified) {
    return (
      <AuthScreen
        initialMode={publicView === 'register' ? 'register' : 'signin'}
        onBackToHome={() => navigatePublic('home')}
      />
    );
  }

  // Authenticated, verified, no shop, not super admin -> Onboarding
  const isPureCustomer = profile?.role === 'customer' || customerBrowseOnly;
  if ((!tenant && !isSuperAdmin && !isPureCustomer) || (showShopOnboarding && !tenant)) {
    return (
      <AuthScreen
        onBackToHome={() => setShowPublicHomeWhenSignedIn(true)}
        onChooseCustomerMode={() => {
          setShowShopOnboarding(false);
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
              onClick={signOut}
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
      </div>
    );
  }

  const handleNavigate = (tab: string) => {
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
            onClick={() => setShowPublicHomeWhenSignedIn(true)}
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

            {mode === 'shop' && tenant ? (
              <div className="flex items-center gap-3 min-w-0">
                {tenant.logoUrl && isSafeMediaUrl(tenant.logoUrl) ? (
                  <img
                    src={tenant.logoUrl}
                    alt={tenant.name}
                    className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0 shadow-xs"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-[#0F265C] text-white font-extrabold text-sm flex items-center justify-center shrink-0 shadow-xs">
                    {tenant.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 leading-tight">
                  <div className="text-[15px] font-display font-extrabold tracking-[0.06em] uppercase text-[#0F265C] dark:text-white truncate">
                    {tenant.name}
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C81E2B] dark:text-rose-400 truncate mt-0.5">
                    {BUSINESS_TYPE_LABELS[tenant.businessType]}
                  </div>
                  {tenant.tagline && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:block mt-0.5">
                      {tenant.tagline}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <BrandMark size="sm" showSubtitle />
            )}
          </div>

          {/* Center: Live Global Search Bar */}
          {mode === 'shop' && tenant && (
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
                                setActiveTab('sales');
                                setSearchFocused(false);
                                setGlobalSearch('');
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                            >
                              <span className="font-mono-num font-semibold text-[#132B67] dark:text-sky-400">
                                {s.receiptNumber} · {s.customerName}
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
                                setActiveTab('inventory');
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

          {/* Right Utility Controls (Matches Reference Screenshot: Calculator, Bell, Profile) */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {mode === 'shop' && tenant && (
              <button
                type="button"
                onClick={() => setActiveTab('sales')}
                title="Quick POS / New Sale"
                className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                <Calculator className="w-[18px] h-[18px]" />
              </button>
            )}

            {/* Notifications Bell */}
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
                  <div className="absolute right-0 top-full mt-2 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3 z-50 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        Workspace Alerts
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
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('orders');
                          setNotifOpen(false);
                        }}
                        className="w-full text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                      >
                        <span>Pending orders</span>
                        <span className="font-mono-num font-bold text-[#162C6B] dark:text-sky-400">
                          {pendingOrdersCount}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('followups');
                          setNotifOpen(false);
                        }}
                        className="w-full text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                      >
                        <span>Due / overdue follow-ups</span>
                        <span className="font-mono-num font-bold text-amber-600">
                          {overdueFollowUpsCount}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('inventory');
                          setNotifOpen(false);
                        }}
                        className="w-full text-left p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                      >
                        <span>Low-stock items</span>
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
                <div className="absolute right-0 top-full mt-2 w-56 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-2 z-50 text-xs space-y-1">
                  <div className="px-2.5 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="font-bold text-slate-900 dark:text-white truncate">{displayName}</div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">{firebaseUser.email}</div>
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
                      Subscription
                    </button>
                  )}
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
                    onClick={signOut}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 flex items-center gap-2 font-medium"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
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
            {mode === 'shop' && tenant ? (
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

          {/* Pinned Bottom Controls: Sign out + Collapse menu */}
          <div className="p-3 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
            <button
              type="button"
              onClick={signOut}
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
          {/* Expired Subscription Hard Notice on non-dashboard tabs */}
          {mode === 'shop' && tenant && isSubscriptionExpired && activeTab !== 'dashboard' && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Subscription expired — workspace is in read-only mode until renewed.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('subscription')}
                className="px-3 py-1 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
              >
                Renew now
              </button>
            </div>
          )}

          <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
            {mode === 'admin' && isSuperAdmin && <SuperAdminView />}

            {mode === 'customer' && <CustomerPortalView />}

            {mode === 'shop' && tenant && (
              <>
                {activeTab === 'dashboard' && (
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
                    auditLogs={auditLogs}
                    notifications={notifications}
                    loading={loadingTenantData}
                    onRefresh={handleRefreshAll}
                    onNavigate={handleNavigate}
                  />
                )}

                {activeTab === 'sales' && (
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

                {activeTab === 'inventory' && (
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

                {activeTab === 'suppliers' && (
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
                    communications={communications}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageCustomers)}
                    isOwner={canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                    onOpenFollowUps={() => setActiveTab('followups')}
                    onMessageCustomer={(customer) => {
                      setPrefillRecipient({
                        id: customer.id,
                        name: customer.fullName,
                        phone: customer.phone,
                        category: 'follow_up',
                      });
                      setActiveTab('communications');
                    }}
                  />
                )}

                {activeTab === 'debts' && (
                  <DebtsView
                    tenant={tenant}
                    customers={customers}
                    debts={debts}
                    debtPayments={debtPayments}
                    canWrite={!isSubscriptionExpired && (canViewAdminFinancials || permissions.canManageDebts)}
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
                      setActiveTab('communications');
                    }}
                  />
                )}

                {activeTab === 'savings' && (
                  <SavingsView
                    tenant={tenant}
                    activities={savingsActivities}
                    transactions={savingsTransactions}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManageSavings))
                    }
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {(activeTab === 'reports' || activeTab === 'expense_reports') && (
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

                {activeTab === 'communications' && (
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

                {activeTab === 'sms_settings' && (
                  <SmsSettingsView
                    tenant={tenant}
                    smsConfig={smsConfig}
                    platformSettings={platformSettings}
                    isOwner={canViewAdminFinancials}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'followups' && (
                  <FollowUpsView
                    tenant={tenant}
                    customers={customers}
                    sales={sales}
                    followUps={followUps}
                    canWrite={
                      !isSubscriptionExpired &&
                      (canViewAdminFinancials || Boolean(permissions.canManageFollowUps) || permissions.canManageCustomers)
                    }
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'ai' && <AiAssistantView tenant={tenant} />}

                {activeTab === 'employees' && (
                  <EmployeesView
                    tenant={tenant}
                    employees={employees}
                    invites={invites}
                    sales={sales}
                    auditLogs={auditLogs}
                    canWrite={!isSubscriptionExpired && canViewAdminFinancials}
                    readOnlyReason={readOnlyReason}
                    onRefresh={loadTenantData}
                  />
                )}

                {activeTab === 'audit' && (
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
                    onOpenAuditTrail={() => setActiveTab('audit')}
                    onSignOut={signOut}
                    onRefresh={handleRefreshAll}
                  />
                )}

                {activeTab === 'migration' && (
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

                {activeTab === 'subscription' && (
                  <SubscriptionView
                    tenant={tenant}
                    platformSettings={platformSettings}
                    plans={plans}
                    payments={subPayments}
                    tickets={tickets}
                    isOwner={canViewAdminFinancials}
                    isExpired={isSubscriptionExpired}
                    onRefresh={handleRefreshAll}
                  />
                )}

                <ShopFooter
                  tenant={tenant}
                  platformSettings={platformSettings}
                  canEdit={!isSubscriptionExpired && canViewAdminFinancials}
                  onRefresh={handleRefreshAll}
                  onOpenSupportTickets={() => setActiveTab('subscription')}
                />
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
