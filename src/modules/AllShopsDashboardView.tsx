import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe2,
  Layers,
  Loader2,
  MapPin,
  Package,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Store,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createStaffInvite,
  executeCrossShopStockTransfer,
  fetchOwnerConsolidatedDatasets,
  fetchPlatformSettings,
  listMySubscriptionPayments,
  listSubscriptionPlans,
  manageCrossShopEmployee,
  submitCombinedSubscriptionPayments,
  updateOwnerShopLifecycleStatus,
} from '../lib/firestoreService';
import { formatDate, formatMoney } from '../lib/format';
import {
  EMPTY_STAFF_PERMISSIONS,
  INDUSTRY_PROFILES,
  ROLE_PERMISSION_PRESETS,
} from '../lib/industryModules';
import {
  buildCombinedPaymentAllocations,
  collectOwnerMultiShopNotifications,
  computeConsolidatedOwnerDashboard,
  computeConsolidatedSubscriptionOverview,
  computeMultiShopEmployeePerformance,
  getShopEffectiveStatus,
  getShopLocationLabel,
  type ConsolidatedFilter,
  type MultiShopNotificationItem,
  type ShopDataset,
} from '../lib/multiShopEngine';
import type {
  BusinessType,
  Employee,
  ExpensePaymentMethod,
  PlatformSettings,
  StaffPermissions,
  StaffRole,
  SubscriptionPayment,
  SubscriptionPlan,
  Tenant,
} from '../types/erp';

export type AllShopsTab =
  | 'overview'
  | 'shops'
  | 'employees'
  | 'subscriptions'
  | 'reports'
  | 'alerts';

interface AllShopsDashboardViewProps {
  initialTab?: AllShopsTab;
  onOpenShopWorkspace: (tenantId: string, targetTab?: string) => Promise<void> | void;
  onOpenCreateShop: () => void;
  onOpenEditShop: (tenant: Tenant) => void;
}

type ReportCategory =
  | 'sales'
  | 'pnl'
  | 'buying_costs'
  | 'stock'
  | 'customers'
  | 'employees'
  | 'debts'
  | 'expenses'
  | 'subscriptions'
  | 'payments';

const OFFICIAL_PLANS_FALLBACK: SubscriptionPlan[] = [
  {
    id: 'plan_1m',
    name: '1 Month',
    billingCycle: 'monthly',
    price: 49900,
    currency: 'TZS',
    durationDays: 30,
    trialDays: 14,
    maxProducts: 5000,
    maxEmployees: 20,
    features: ['Full single-shop workspace', 'POS, inventory & reports'],
    isActive: true,
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'plan_3m',
    name: '3 Months',
    billingCycle: '3_months',
    price: 119000,
    currency: 'TZS',
    durationDays: 90,
    trialDays: 14,
    maxProducts: 10000,
    maxEmployees: 30,
    features: ['3 months per-shop access', 'Save vs monthly rate'],
    isActive: true,
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'plan_6m',
    name: '6 Months',
    billingCycle: '6_months',
    price: 249000,
    currency: 'TZS',
    durationDays: 180,
    trialDays: 14,
    maxProducts: 20000,
    maxEmployees: 50,
    features: ['6 months per-shop access', 'Priority support'],
    isActive: true,
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'plan_1y',
    name: '1 Year',
    billingCycle: 'annual',
    price: 499000,
    currency: 'TZS',
    durationDays: 365,
    trialDays: 14,
    maxProducts: 50000,
    maxEmployees: 100,
    features: ['Full annual per-shop license', 'Best annual value'],
    isActive: true,
    createdAt: null,
    updatedAt: null,
  },
];

const STAFF_ROLES: Array<{ value: StaffRole; label: string }> = [
  { value: 'manager', label: 'Shop Manager' },
  { value: 'sales_staff', label: 'Sales Staff / Cashier' },
  { value: 'pharmacist', label: 'Pharmacist' },
  { value: 'dispensing_staff', label: 'Dispensing Staff' },
  { value: 'inventory_officer', label: 'Inventory Officer' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'cashier', label: 'Cashier' },
  { value: 'viewer', label: 'Read-Only Viewer' },
];

const PERM_CHECKBOXES: Array<{ key: keyof StaffPermissions; label: string }> = [
  { key: 'canManageSales', label: 'Record Sales' },
  { key: 'canEditSales', label: 'Edit Sales' },
  { key: 'canManageInventory', label: 'Manage Inventory' },
  { key: 'canTransferStock', label: 'Transfer Stock' },
  { key: 'canViewBuyingCosts', label: 'View Buying Costs / Profit' },
  { key: 'canViewReports', label: 'View Reports' },
  { key: 'canManageCustomers', label: 'Manage Customers' },
  { key: 'canManageSuppliers', label: 'Manage Suppliers' },
  { key: 'canManageExpenses', label: 'Manage Expenses' },
  { key: 'canManageDebts', label: 'Manage Debts' },
  { key: 'canManageFollowUps', label: 'Manage Follow-ups' },
  { key: 'canManageSms', label: 'Send SMS' },
];

export const AllShopsDashboardView: React.FC<AllShopsDashboardViewProps> = ({
  initialTab = 'overview',
  onOpenShopWorkspace,
  onOpenCreateShop,
  onOpenEditShop,
}) => {
  const {
    firebaseUser,
    ownedShops,
    canViewAdminFinancials,
    refreshAuthorizedShops,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AllShopsTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [datasets, setDatasets] = useState<ShopDataset[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>(OFFICIAL_PLANS_FALLBACK);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Overview Filters
  const [filterShopId, setFilterShopId] = useState<string>('all');
  const [filterLocation, setFilterLocation] = useState<string>('all');
  const [filterBizType, setFilterBizType] = useState<string>('all');
  const [filterPeriod, setFilterPeriod] = useState<ConsolidatedFilter['period']>('monthly');
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState<string>(() => new Date().toISOString().slice(0, 10));

  // Cross-Shop Stock Transfer state
  const [transferSourceId, setTransferSourceId] = useState<string>('');
  const [transferDestId, setTransferDestId] = useState<string>('');
  const [transferProductId, setTransferProductId] = useState<string>('');
  const [transferQty, setTransferQty] = useState<string>('1');
  const [transferNotes, setTransferNotes] = useState<string>('');
  const [transferBusy, setTransferBusy] = useState(false);

  // Shop lifecycle action busy state
  const [lifecycleBusyId, setLifecycleBusyId] = useState<string | null>(null);

  // Central Employee Management states
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<StaffRole>('sales_staff');
  const [inviteShopIds, setInviteShopIds] = useState<string[]>([]);
  const [invitePerms, setInvitePerms] = useState<StaffPermissions>(() => ({
    ...EMPTY_STAFF_PERMISSIONS,
    ...ROLE_PERMISSION_PRESETS.sales_staff,
  }));
  const [inviteBusy, setInviteBusy] = useState(false);

  const [manageEmpTarget, setManageEmpTarget] = useState<{
    mode: 'assign_to_shop' | 'transfer_shop' | 'update_permissions';
    employee: Employee;
    sourceTenant: Tenant;
  } | null>(null);
  const [manageTargetTenantId, setManageTargetTenantId] = useState<string>('');
  const [manageRole, setManageRole] = useState<StaffRole>('sales_staff');
  const [managePerms, setManagePerms] = useState<StaffPermissions>(EMPTY_STAFF_PERMISSIONS);
  const [manageDeactivateSource, setManageDeactivateSource] = useState(true);
  const [manageBusy, setManageBusy] = useState(false);

  // Combined Subscription Payment Builder state
  const [selectedPayShopIds, setSelectedPayShopIds] = useState<string[]>([]);
  const [planChoiceByTenant, setPlanChoiceByTenant] = useState<Record<string, string>>({});
  const [payMethod, setPayMethod] = useState<ExpensePaymentMethod>('mobile_money');
  const [payRef, setPayRef] = useState('');
  const [paySubmitting, setPaySubmitting] = useState(false);

  // Reports state
  const [reportCategory, setReportCategory] = useState<ReportCategory>('sales');
  const [reportShopId, setReportShopId] = useState<string>('all');
  const [reportFrom, setReportFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [reportTo, setReportTo] = useState<string>(() => new Date().toISOString().slice(0, 10));

  // Alerts filter state
  const [alertCategoryFilter, setAlertCategoryFilter] = useState<string>('all');
  const [alertShopFilter, setAlertShopFilter] = useState<string>('all');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const ownedTenants = useMemo(() => ownedShops.map((s) => s.tenant), [ownedShops]);

  const loadAllData = useCallback(
    async (silent = false) => {
      if (!firebaseUser) return;
      if (silent) setRefreshing(true);
      else setLoading(true);

      try {
        const [loadedDatasets, loadedPlans, loadedPayments, loadedSettings] = await Promise.all([
          fetchOwnerConsolidatedDatasets(ownedTenants, canViewAdminFinancials),
          listSubscriptionPlans(false).catch(() => []),
          listMySubscriptionPayments(firebaseUser.uid).catch(() => []),
          fetchPlatformSettings().catch(() => null),
        ]);

        setDatasets(loadedDatasets);
        const activePlans = loadedPlans.length > 0 ? loadedPlans : OFFICIAL_PLANS_FALLBACK;
        setPlans(activePlans);
        setPayments(loadedPayments);
        setPlatformSettings(loadedSettings);

        // Initialize default plan choice per shop
        const defaultPlanId =
          activePlans.find((p) => p.billingCycle === 'monthly')?.id || activePlans[0]?.id || 'plan_1m';
        setPlanChoiceByTenant((prev) => {
          const next = { ...prev };
          for (const t of ownedTenants) {
            if (!next[t.id]) {
              const matching = activePlans.find((p) => p.id === t.subscriptionPlanId);
              next[t.id] = matching ? matching.id : defaultPlanId;
            }
          }
          return next;
        });

        // Preselect expired / trial shops for billing convenience
        setSelectedPayShopIds((prev) => {
          if (prev.length > 0) return prev.filter((id) => ownedTenants.some((t) => t.id === id));
          const needingRenewal = ownedTenants
            .filter((t) => t.shopStatus !== 'archived')
            .map((t) => t.id);
          return needingRenewal.slice(0, 1);
        });

        // Preselect source/destination for transfer
        if (ownedTenants.length >= 2) {
          setTransferSourceId((prev) => prev || ownedTenants[0].id);
          setTransferDestId((prev) => prev || ownedTenants[1].id);
        }
      } catch (err) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load multi-shop data.',
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [firebaseUser, ownedTenants, canViewAdminFinancials]
  );

  useEffect(() => {
    loadAllData(false);
  }, [loadAllData]);

  // Distinct filter options
  const locationOptions = useMemo(() => {
    return Array.from(new Set(ownedTenants.map((t) => getShopLocationLabel(t)).filter(Boolean))).sort();
  }, [ownedTenants]);

  const bizTypeOptions = useMemo(() => {
    return Array.from(new Set(ownedTenants.map((t) => t.businessType).filter(Boolean)));
  }, [ownedTenants]);

  // Consolidated Overview computation
  const consolidated = useMemo(() => {
    const filter: ConsolidatedFilter = {
      tenantId: filterShopId,
      location: filterLocation,
      businessType: filterBizType as BusinessType | 'all',
      period: filterPeriod,
      dateFrom: filterPeriod === 'custom' ? customFrom : undefined,
      dateTo: filterPeriod === 'custom' ? customTo : undefined,
    };
    return computeConsolidatedOwnerDashboard(datasets, filter, canViewAdminFinancials);
  }, [datasets, filterShopId, filterLocation, filterBizType, filterPeriod, customFrom, customTo, canViewAdminFinancials]);

  // Subscription overview computation
  const subOverview = useMemo(
    () => computeConsolidatedSubscriptionOverview(ownedTenants, payments, plans),
    [ownedTenants, payments, plans]
  );

  // Combined payment allocations calculation
  const combinedAlloc = useMemo(() => {
    const selectedTenants = ownedTenants.filter((t) => selectedPayShopIds.includes(t.id));
    return buildCombinedPaymentAllocations({
      selectedTenants,
      planIdByTenantId: planChoiceByTenant,
      plans,
    });
  }, [ownedTenants, selectedPayShopIds, planChoiceByTenant, plans]);

  // Employee Performance across shops
  const employeePerformance = useMemo(
    () => computeMultiShopEmployeePerformance(datasets),
    [datasets]
  );

  // Aggregated Multi-Shop Notifications
  const allNotifications = useMemo(() => collectOwnerMultiShopNotifications(datasets), [datasets]);

  const filteredNotifications = useMemo(() => {
    return allNotifications.filter((n) => {
      if (alertCategoryFilter !== 'all' && n.category !== alertCategoryFilter) return false;
      if (alertShopFilter !== 'all' && n.tenantId !== alertShopFilter) return false;
      return true;
    });
  }, [allNotifications, alertCategoryFilter, alertShopFilter]);

  // Source products for stock transfer
  const sourceShopProducts = useMemo(() => {
    const ds = datasets.find((d) => d.tenant.id === transferSourceId);
    return ds ? ds.products.filter((p) => Number(p.stockQuantity || 0) > 0) : [];
  }, [datasets, transferSourceId]);

  const selectedSourceProduct = useMemo(
    () => sourceShopProducts.find((p) => p.id === transferProductId) || null,
    [sourceShopProducts, transferProductId]
  );

  // Unified employee rows across all shops
  const unifiedEmployees = useMemo(() => {
    const rows: Array<{ tenant: Tenant; employee: Employee }> = [];
    for (const ds of datasets) {
      for (const emp of ds.employees) {
        rows.push({ tenant: ds.tenant, employee: emp });
      }
    }
    return rows.sort((a, b) => a.employee.fullName.localeCompare(b.employee.fullName));
  }, [datasets]);

  // Handlers
  const handleLifecycleChange = async (tenant: Tenant, nextStatus: 'active' | 'inactive' | 'archived') => {
    setLifecycleBusyId(tenant.id);
    setBanner(null);
    try {
      await updateOwnerShopLifecycleStatus(tenant.id, nextStatus);
      await refreshAuthorizedShops();
      await loadAllData(true);
      setBanner({
        type: 'success',
        text: `${tenant.name} status updated to "${nextStatus}". All historical records are safely preserved.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update shop status.',
      });
    } finally {
      setLifecycleBusyId(null);
    }
  };

  const handleCrossShopTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const qtyNum = Number(transferQty);
    if (!transferSourceId || !transferDestId || transferSourceId === transferDestId) {
      setBanner({ type: 'error', text: 'Select two different shops for stock transfer.' });
      return;
    }
    if (!transferProductId) {
      setBanner({ type: 'error', text: 'Select a product from the source shop.' });
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setBanner({ type: 'error', text: 'Enter a transfer quantity greater than zero.' });
      return;
    }
    setTransferBusy(true);
    try {
      const result = await executeCrossShopStockTransfer({
        sourceTenantId: transferSourceId,
        destinationTenantId: transferDestId,
        productId: transferProductId,
        quantity: qtyNum,
        notes: transferNotes.trim(),
      });
      setTransferNotes('');
      setTransferQty('1');
      await loadAllData(true);
      setBanner({
        type: 'success',
        text: `Transfer ${result.transferNumber} completed and audited in both shops. Source remaining: ${result.sourceRemainingStock}, Destination stock: ${result.destinationNewStock}.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Cross-shop stock transfer failed.',
      });
    } finally {
      setTransferBusy(false);
    }
  };

  const handleInviteMultiShopStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (!inviteEmail.trim() || !inviteName.trim() || inviteShopIds.length === 0) {
      setBanner({ type: 'error', text: 'Enter staff name, email, and select at least one shop.' });
      return;
    }
    setInviteBusy(true);
    try {
      const codes: string[] = [];
      for (const tid of inviteShopIds) {
        const targetTenant = ownedTenants.find((t) => t.id === tid);
        if (!targetTenant) continue;
        const code = await createStaffInvite(targetTenant, {
          email: inviteEmail.trim(),
          fullName: inviteName.trim(),
          role: inviteRole,
          branchName: getShopLocationLabel(targetTenant),
          permissions: invitePerms,
        });
        codes.push(`${targetTenant.name}: ${code}`);
      }
      setInviteOpen(false);
      setInviteEmail('');
      setInviteName('');
      setInviteShopIds([]);
      setBanner({
        type: 'success',
        text: `Staff invitation(s) created (${codes.join(' | ')}). Share the invite code(s) with the employee.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create staff invite.',
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleManageEmployeeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manageEmpTarget) return;
    setManageBusy(true);
    setBanner(null);
    try {
      const targetId =
        manageEmpTarget.mode === 'update_permissions'
          ? manageEmpTarget.sourceTenant.id
          : manageTargetTenantId;
      if (!targetId) {
        throw new Error('Select a destination shop.');
      }
      const res = await manageCrossShopEmployee({
        action: manageEmpTarget.mode,
        sourceTenantId: manageEmpTarget.sourceTenant.id,
        targetTenantId: targetId,
        employeeUid: manageEmpTarget.employee.userId || manageEmpTarget.employee.id,
        employeeEmail: manageEmpTarget.employee.email,
        fullName: manageEmpTarget.employee.fullName,
        role: manageRole,
        permissions: managePerms,
        deactivateSource: manageEmpTarget.mode === 'transfer_shop' ? manageDeactivateSource : false,
      });
      setManageEmpTarget(null);
      await loadAllData(true);
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update employee assignment.',
      });
    } finally {
      setManageBusy(false);
    }
  };

  const handleQuickSuspendToggle = async (tenant: Tenant, emp: Employee) => {
    setBanner(null);
    try {
      const res = await manageCrossShopEmployee({
        action: emp.isActive ? 'suspend' : 'activate',
        targetTenantId: tenant.id,
        employeeUid: emp.userId || emp.id,
        employeeEmail: emp.email,
        fullName: emp.fullName,
        role: emp.role,
        permissions: emp,
      });
      await loadAllData(true);
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle employee status.',
      });
    }
  };

  const handleSubmitCombinedPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (combinedAlloc.allocations.length === 0) {
      setBanner({ type: 'error', text: 'Select at least one shop to submit payment for.' });
      return;
    }
    if (payRef.trim().length < 3) {
      setBanner({ type: 'error', text: 'Enter a valid mobile money or bank transaction reference.' });
      return;
    }
    setPaySubmitting(true);
    try {
      const res = await submitCombinedSubscriptionPayments({
        allocations: combinedAlloc.allocations.map((a) => ({
          tenantId: a.tenantId,
          tenantName: a.tenantName,
          planId: a.planId,
          planName: a.planName,
          amount: a.netPrice,
          discountAmount: a.discountAmount,
          currency: a.currency,
        })),
        paymentMethod: payMethod,
        transactionReference: payRef.trim(),
      });
      setPayRef('');
      await loadAllData(true);
      setBanner({
        type: 'success',
        text:
          combinedAlloc.allocations.length > 1
            ? `Combined multi-shop payment submitted (Batch ${res.combinedBatchId}) covering ${combinedAlloc.allocations.length} shops totaling ${formatMoney(res.combinedTotalAmount, 'TZS')}. Awaiting System Admin verification.`
            : `Individual subscription payment submitted (${formatMoney(res.combinedTotalAmount, 'TZS')}). Awaiting System Admin verification.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to submit subscription payment.',
      });
    } finally {
      setPaySubmitting(false);
    }
  };

  // Multi-Shop Report Row Builder (every row tagged with Shop Name & Location)
  const reportRows = useMemo((): Array<Record<string, string | number>> => {
    const scopedDatasets =
      reportShopId === 'all' ? datasets : datasets.filter((d) => d.tenant.id === reportShopId);
    const inDate = (isoOrStr?: string): boolean => {
      if (!isoOrStr) return true;
      const d = String(isoOrStr).slice(0, 10);
      if (reportFrom && d < reportFrom) return false;
      if (reportTo && d > reportTo) return false;
      return true;
    };

    if (reportCategory === 'sales') {
      return scopedDatasets.flatMap((ds) =>
        ds.sales
          .filter((s) => s.status !== 'voided' && inDate(s.saleDate))
          .map((s) => ({
            'Shop Name': ds.tenant.name,
            Location: getShopLocationLabel(ds.tenant),
            'Business Type': INDUSTRY_PROFILES[ds.tenant.businessType]?.shortTag || ds.tenant.businessType,
            Date: s.saleDate || '',
            'Receipt #': s.receiptNumber || s.id,
            Customer: s.customerName || 'Walk-in',
            'Payment Method': s.paymentMethod,
            Status: s.status,
            'Total Revenue (TZS)': Math.round(Number(s.totalAmount || 0)),
            'Amount Paid (TZS)': Math.round(Number(s.amountPaid || 0)),
            'Balance Due (TZS)': Math.round(Number(s.balanceDue || 0)),
          }))
      );
    }

    if (reportCategory === 'pnl') {
      const comp = computeConsolidatedOwnerDashboard(
        scopedDatasets,
        {
          tenantId: reportShopId,
          period: 'custom',
          dateFrom: reportFrom,
          dateTo: reportTo,
        },
        canViewAdminFinancials
      );
      return comp.shopComparisons.map((c) => {
        const base: Record<string, string | number> = {
          'Shop Name': c.tenantName,
          Location: c.location,
          'Business Type': INDUSTRY_PROFILES[c.businessType]?.shortTag || c.businessType,
          'Sales Count': c.salesCount,
          'Total Revenue (TZS)': Math.round(c.revenue),
          'Operating Expenses (TZS)': Math.round(c.expenses),
          'Payments Received (TZS)': Math.round(c.paymentsReceived),
          'Outstanding Debts (TZS)': Math.round(c.outstandingDebts),
        };
        if (canViewAdminFinancials) {
          base['Buying Costs / Capital (TZS)'] = Math.round(c.buyingCost);
          base['Gross Profit (TZS)'] = Math.round(c.grossProfit);
          base['Net Profit (TZS)'] = Math.round(c.netProfit);
        }
        return base;
      });
    }

    if (reportCategory === 'buying_costs') {
      if (!canViewAdminFinancials) return [];
      return scopedDatasets.flatMap((ds) => {
        const finBySaleId = new Map(ds.saleFinancials.map((f) => [f.saleId, f]));
        return ds.sales
          .filter((s) => s.status !== 'voided' && inDate(s.saleDate))
          .map((s) => {
            const fin = finBySaleId.get(s.id);
            const cost = fin ? Number(fin.totalCost || 0) : Number(s.totalCost || 0);
            const rev = Number(s.totalAmount || 0);
            return {
              'Shop Name': ds.tenant.name,
              Location: getShopLocationLabel(ds.tenant),
              Date: s.saleDate || '',
              'Receipt #': s.receiptNumber || s.id,
              Customer: s.customerName || 'Walk-in',
              'Revenue (TZS)': Math.round(rev),
              'Buying Cost / Capital (TZS)': Math.round(cost),
              'Gross Profit (TZS)': Math.round(rev - cost),
            };
          });
      });
    }

    if (reportCategory === 'stock') {
      return scopedDatasets.flatMap((ds) => {
        const costMap = new Map(ds.productCosts.map((c) => [c.productId, c.buyingPrice]));
        return ds.products.map((p) => {
          const qty = Number(p.stockQuantity || 0);
          const buy = canViewAdminFinancials
            ? Number(costMap.get(p.id) ?? p.purchasePrice ?? 0)
            : 0;
          const sell = Number(p.sellingPrice || 0);
          const row: Record<string, string | number> = {
            'Shop Name': ds.tenant.name,
            Location: getShopLocationLabel(ds.tenant),
            SKU: p.sku,
            Product: p.name,
            Category: p.category,
            'Stock Qty': qty,
            'Low Stock Limit': Number(p.lowStockThreshold || 0),
            'Selling Price (TZS)': Math.round(sell),
            'Selling Value (TZS)': Math.round(qty * sell),
            'Expiry Date': p.expiryDate || '-',
          };
          if (canViewAdminFinancials) {
            row['Buying Cost (TZS)'] = Math.round(buy);
            row['Stock Capital Value (TZS)'] = Math.round(qty * buy);
          }
          return row;
        });
      });
    }

    if (reportCategory === 'customers') {
      return scopedDatasets.flatMap((ds) =>
        ds.customers.map((c) => ({
          'Shop Name': ds.tenant.name,
          Location: getShopLocationLabel(ds.tenant),
          Customer: c.name,
          Phone: c.phone || '-',
          'Total Spent (TZS)': Math.round(Number(c.totalSpent || 0)),
          'Outstanding Debt (TZS)': Math.round(Number(c.outstandingDebt || 0)),
          'Last Purchase': c.lastPurchaseDate || '-',
        }))
      );
    }

    if (reportCategory === 'employees') {
      const perf = computeMultiShopEmployeePerformance(scopedDatasets, reportFrom, reportTo);
      return perf.map((e) => ({
        'Shop Name': e.tenantName,
        Location: e.location,
        Employee: e.fullName,
        Email: e.email,
        Role: e.role,
        Status: e.isActive ? 'Active' : 'Suspended',
        'Sales Count': e.salesCount,
        'Sales Revenue (TZS)': Math.round(e.totalSalesAmount),
        'Pending Approvals': e.pendingApprovalsCount,
      }));
    }

    if (reportCategory === 'debts') {
      return scopedDatasets.flatMap((ds) =>
        ds.debts.map((d) => ({
          'Shop Name': ds.tenant.name,
          Location: getShopLocationLabel(ds.tenant),
          Customer: d.customerName,
          Phone: d.customerPhone || '-',
          'Total Debt (TZS)': Math.round(Number(d.totalAmount || 0)),
          'Paid (TZS)': Math.round(Number(d.paidAmount || 0)),
          'Remaining (TZS)': Math.round(Number(d.remainingAmount || 0)),
          'Due Date': d.dueDate || '-',
          Status: d.status,
        }))
      );
    }

    if (reportCategory === 'expenses') {
      return scopedDatasets.flatMap((ds) =>
        ds.expenses
          .filter((e) => inDate(e.expenseDate))
          .map((e) => ({
            'Shop Name': ds.tenant.name,
            Location: getShopLocationLabel(ds.tenant),
            Date: e.expenseDate || '',
            Category: e.category,
            Description: e.description,
            'Payment Method': e.paymentMethod,
            'Amount (TZS)': Math.round(Number(e.amount || 0)),
          }))
      );
    }

    if (reportCategory === 'subscriptions') {
      return subOverview.shopSummaries
        .filter((s) => reportShopId === 'all' || s.tenantId === reportShopId)
        .map((s) => ({
          'Shop Name': s.tenantName,
          Location: s.location,
          'Shop ID': s.tenantId,
          Package: s.planName,
          'Base Price (TZS)': Math.round(s.basePrice),
          'Discount (TZS)': Math.round(s.discountAmount),
          'Net Price (TZS)': Math.round(s.netPrice),
          Status: s.isExpired ? 'Expired' : s.subscriptionStatus,
          'Expiry Date': s.expiresAtIso ? s.expiresAtIso.slice(0, 10) : '-',
          'Days Left': s.daysRemaining,
          'Total Paid (TZS)': Math.round(s.totalPaid),
        }));
    }

    // payments
    return payments
      .filter((p) => reportShopId === 'all' || p.tenantId === reportShopId)
      .map((p) => {
        const t = ownedTenants.find((x) => x.id === p.tenantId);
        return {
          'Shop Name': p.tenantName,
          Location: t ? getShopLocationLabel(t) : '-',
          Scope: p.paymentScope === 'combined_multi_shop' ? `Combined (${p.combinedShopCount || 2} shops)` : 'Single Shop',
          'Batch ID': p.combinedBatchId || '-',
          Package: p.planName,
          'Allocated Amount (TZS)': Math.round(Number(p.amount || 0)),
          Method: p.paymentMethod,
          Reference: p.transactionReference,
          Status: p.status,
          Date: formatDate(p.createdAt),
        };
      });
  }, [datasets, reportCategory, reportShopId, reportFrom, reportTo, canViewAdminFinancials, subOverview, payments, ownedTenants]);

  const handleExportExcel = () => {
    if (reportRows.length === 0) {
      setBanner({ type: 'error', text: 'No rows available to export for this filter.' });
      return;
    }
    const ws = XLSX.utils.json_to_sheet(reportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'MultiShopReport');
    const filename = `FertiCare_MultiShop_${reportCategory}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, filename);
  };

  const handleExportPdfPrint = () => {
    window.print();
  };

  const tabs: Array<{ id: AllShopsTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'overview', label: 'Consolidated Overview', icon: <Globe2 className="w-4 h-4" /> },
    { id: 'shops', label: `My Shops & Transfers (${ownedTenants.length})`, icon: <Store className="w-4 h-4" /> },
    { id: 'employees', label: 'Central Employees', icon: <Users className="w-4 h-4" /> },
    {
      id: 'subscriptions',
      label: 'Subscriptions & Billing',
      icon: <CreditCard className="w-4 h-4" />,
      badge: subOverview.expiredShopsCount || undefined,
    },
    { id: 'reports', label: 'Multi-Shop Reports', icon: <FileSpreadsheet className="w-4 h-4" /> },
    {
      id: 'alerts',
      label: 'Centralized Alerts',
      icon: <Bell className="w-4 h-4" />,
      badge: allNotifications.filter((n) => n.severity === 'urgent').length || undefined,
    },
  ];

  const handleAlertAction = async (item: MultiShopNotificationItem) => {
    await onOpenShopWorkspace(item.tenantId, item.targetTab);
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#0F2557] mx-auto mb-3" />
        <h3 className="text-sm font-bold text-slate-900">Loading Consolidated Multi-Shop Dashboard</h3>
        <p className="text-xs text-slate-500 mt-1">
          Aggregating isolated records across {ownedTenants.length} owned shop{ownedTenants.length === 1 ? '' : 's'}...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Hero Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#0F2557] text-white flex items-center justify-center shrink-0">
              <Layers className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                  All Shops — Consolidated Owner Command Center
                </h1>
                <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-blue-50 text-[#0F2557] border border-blue-200">
                  {ownedTenants.length} {ownedTenants.length === 1 ? 'Shop' : 'Shops'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Monitor combined performance, switch into independent shop workspaces, manage cross-shop staff & stock transfers, and control per-shop subscriptions from one login.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadAllData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh All
            </button>
            <button
              type="button"
              onClick={onOpenCreateShop}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F2557] hover:bg-[#173576] rounded-lg shadow-xs transition"
            >
              <Plus className="w-4 h-4" />
              Add New Shop
            </button>
          </div>
        </div>

        {/* Section Navigation Tabs */}
        <div className="mt-5 pt-3 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto pb-1">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? 'bg-[#0F2557] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                      active ? 'bg-rose-500 text-white' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`flex items-start justify-between gap-3 p-3.5 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-bold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 1: CONSOLIDATED OVERVIEW & SHOP-BY-SHOP COMPARISON              */}
      {/* =================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Filter Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 mb-3">
              <Filter className="w-4 h-4 text-[#0F2557]" />
              <span>Consolidated Filters</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Shop</label>
                <select
                  value={filterShopId}
                  onChange={(e) => setFilterShopId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">All Shops ({ownedTenants.length})</option>
                  {ownedTenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Location</label>
                <select
                  value={filterLocation}
                  onChange={(e) => setFilterLocation(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">All Locations</option>
                  {locationOptions.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Business Type</label>
                <select
                  value={filterBizType}
                  onChange={(e) => setFilterBizType(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="all">All Business Types</option>
                  {bizTypeOptions.map((bt) => (
                    <option key={bt} value={bt}>
                      {INDUSTRY_PROFILES[bt]?.label || bt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Time Period</label>
                <select
                  value={filterPeriod}
                  onChange={(e) => setFilterPeriod(e.target.value as ConsolidatedFilter['period'])}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="daily">Today (Daily)</option>
                  <option value="weekly">Last 7 Days (Weekly)</option>
                  <option value="monthly">This Month (Monthly)</option>
                  <option value="yearly">This Year (Yearly)</option>
                  <option value="all">All Time</option>
                  <option value="custom">Custom Date Range</option>
                </select>
              </div>
              {filterPeriod === 'custom' && (
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">From</label>
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">To</label>
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Financial Overview (9 KPIs — Strictly Owner/Admin Gated) */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-700" />
                <h2 className="text-sm font-bold text-slate-900">Consolidated Financial Overview</h2>
              </div>
              <span className="text-[11px] text-slate-500">
                Zero double-counting · {consolidated.dateFrom || 'All Time'}
                {consolidated.dateTo ? ` → ${consolidated.dateTo}` : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Sales Revenue</p>
                <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {formatMoney(consolidated.financial.totalSalesRevenue, 'TZS')}
                </p>
              </div>

              {canViewAdminFinancials && (
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Buying Costs / Capital</p>
                  <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    {formatMoney(consolidated.financial.totalBuyingCosts ?? 0, 'TZS')}
                  </p>
                </div>
              )}

              {canViewAdminFinancials && (
                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">Total Gross Profit</p>
                  <p className="text-xl font-extrabold text-emerald-900 mt-1 tabular-nums">
                    {formatMoney(consolidated.financial.totalGrossProfit ?? 0, 'TZS')}
                  </p>
                </div>
              )}

              {canViewAdminFinancials && (
                <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/60">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">Total Net Profit</p>
                  <p
                    className={`text-xl font-extrabold mt-1 tabular-nums ${
                      (consolidated.financial.totalNetProfit ?? 0) >= 0 ? 'text-[#0F2557]' : 'text-rose-700'
                    }`}
                  >
                    {formatMoney(consolidated.financial.totalNetProfit ?? 0, 'TZS')}
                  </p>
                </div>
              )}

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Operating Expenses</p>
                <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {formatMoney(consolidated.financial.totalOperatingExpenses, 'TZS')}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">Total Outstanding Debts</p>
                <p className="text-xl font-extrabold text-amber-900 mt-1 tabular-nums">
                  {formatMoney(consolidated.financial.totalOutstandingDebts, 'TZS')}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Payments Received</p>
                <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {formatMoney(consolidated.financial.totalPaymentsReceived, 'TZS')}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Savings</p>
                <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {formatMoney(consolidated.financial.totalSavings, 'TZS')}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Total Stock Value {canViewAdminFinancials ? '(At Cost / Retail)' : '(Retail)'}
                </p>
                <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {canViewAdminFinancials
                    ? formatMoney(consolidated.financial.totalStockValueAtCost ?? 0, 'TZS')
                    : formatMoney(consolidated.financial.totalStockValueAtSelling, 'TZS')}
                </p>
                {canViewAdminFinancials && (
                  <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    Retail Value: {formatMoney(consolidated.financial.totalStockValueAtSelling, 'TZS')}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Business Overview (9 KPIs) */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-center gap-2 mb-4">
              <Building2 className="w-4 h-4 text-[#0F2557]" />
              <h2 className="text-sm font-bold text-slate-900">Consolidated Business Overview</h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { label: 'Total Shops', value: consolidated.business.totalShops },
                { label: 'Active Shops', value: consolidated.business.activeShops, tone: 'text-emerald-700' },
                { label: 'Total Customers', value: consolidated.business.totalCustomers },
                { label: 'Total Products', value: consolidated.business.totalProducts },
                { label: 'Sales Transactions', value: consolidated.business.totalSalesTransactions },
                { label: 'Active Employees', value: consolidated.business.totalActiveEmployees },
                { label: 'Pending Follow-ups', value: consolidated.business.pendingFollowUps, tone: 'text-amber-700' },
                { label: 'Overdue Follow-ups', value: consolidated.business.overdueFollowUps, tone: 'text-rose-700' },
                { label: 'Pending Approvals', value: consolidated.business.pendingApprovals, tone: 'text-indigo-700' },
              ].map((stat) => (
                <div key={stat.label} className="p-3.5 rounded-xl border border-slate-200 bg-white">
                  <p className="text-[11px] font-semibold text-slate-500">{stat.label}</p>
                  <p className={`text-2xl font-extrabold mt-1 tabular-nums ${stat.tone || 'text-slate-900'}`}>
                    {stat.value.toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Shop-by-Shop Comparison Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Shop-by-Shop Performance Comparison</h2>
                <p className="text-xs text-slate-500">Click any shop to enter its dedicated independent workspace</p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Shop & Location</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3">Subscription</th>
                    <th className="px-3 py-3 text-right">Revenue</th>
                    {canViewAdminFinancials && <th className="px-3 py-3 text-right">Buying Cost</th>}
                    {canViewAdminFinancials && <th className="px-3 py-3 text-right">Net Profit</th>}
                    <th className="px-3 py-3 text-right">Expenses</th>
                    <th className="px-3 py-3 text-right">Debts</th>
                    <th className="px-3 py-3 text-right">Staff / Prod</th>
                    <th className="px-4 py-3 text-right">Workspace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {consolidated.shopComparisons.map((row) => (
                    <tr key={row.tenantId} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{row.tenantName}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3" />
                          <span>{row.location}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-700 font-medium">
                        {INDUSTRY_PROFILES[row.businessType]?.shortTag || row.businessType}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold ${
                            row.shopStatus === 'archived'
                              ? 'bg-slate-200 text-slate-700'
                              : row.isSubscriptionExpired
                                ? 'bg-rose-100 text-rose-700'
                                : row.subscriptionStatus === 'trial'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {row.shopStatus === 'archived'
                            ? 'Archived'
                            : row.isSubscriptionExpired
                              ? 'Expired'
                              : row.subscriptionStatus}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-slate-900 tabular-nums">
                        {formatMoney(row.revenue, 'TZS')}
                      </td>
                      {canViewAdminFinancials && (
                        <td className="px-3 py-3 text-right text-slate-700 tabular-nums">
                          {formatMoney(row.buyingCost, 'TZS')}
                        </td>
                      )}
                      {canViewAdminFinancials && (
                        <td
                          className={`px-3 py-3 text-right font-bold tabular-nums ${
                            row.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatMoney(row.netProfit, 'TZS')}
                        </td>
                      )}
                      <td className="px-3 py-3 text-right text-slate-700 tabular-nums">
                        {formatMoney(row.expenses, 'TZS')}
                      </td>
                      <td className="px-3 py-3 text-right text-amber-800 font-semibold tabular-nums">
                        {formatMoney(row.outstandingDebts, 'TZS')}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-600 tabular-nums">
                        {row.activeEmployeesCount} / {row.productsCount}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenShopWorkspace(row.tenantId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0F2557] text-white text-[11px] font-semibold hover:bg-[#173576] transition"
                        >
                          Open
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {consolidated.shopComparisons.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                        No shops match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: MY SHOPS MANAGEMENT & CROSS-SHOP STOCK TRANSFERS             */}
      {/* =================================================================== */}
      {activeTab === 'shops' && (
        <div className="space-y-5">
          {/* Shops Directory */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Your Independent Shops ({ownedTenants.length})</h2>
                <p className="text-xs text-slate-500">
                  Deactivating or archiving a shop preserves 100% of its historical sales, customers, inventory, and audit logs.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenCreateShop}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2557] text-white text-xs font-bold hover:bg-[#173576] transition"
              >
                <Plus className="w-4 h-4" />
                Create Another Shop
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ownedTenants.map((t) => {
                const effStatus = getShopEffectiveStatus(t);
                const biz = INDUSTRY_PROFILES[t.businessType]?.label || t.businessType;
                const subRow = subOverview.shopSummaries.find((s) => s.tenantId === t.id);
                return (
                  <div key={t.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/40 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-extrabold text-slate-900">{t.name}</h3>
                          <p className="text-[11px] font-mono text-slate-400">Shop ID: {t.id}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                              effStatus === 'active'
                                ? 'bg-emerald-100 text-emerald-800'
                                : effStatus === 'inactive'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            Shop: {effStatus}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                              subRow?.isExpired
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            Sub: {subRow?.isExpired ? 'Expired' : t.subscriptionStatus}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1 text-xs text-slate-600">
                        <p className="flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-slate-400" />
                          <span>{biz}</span>
                        </p>
                        <p className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            {getShopLocationLabel(t)}
                            {t.address ? ` — ${t.address}` : ''}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Contact: {t.phone || '-'} · Currency: {t.currency || 'TZS'} · Expires:{' '}
                          {subRow?.expiresAtIso ? subRow.expiresAtIso.slice(0, 10) : '-'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => onOpenShopWorkspace(t.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0F2557] text-white text-xs font-semibold hover:bg-[#173576] transition"
                      >
                        Open Workspace
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenEditShop(t)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      {effStatus === 'active' ? (
                        <button
                          type="button"
                          disabled={lifecycleBusyId === t.id}
                          onClick={() => handleLifecycleChange(t, 'inactive')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 transition"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={lifecycleBusyId === t.id}
                          onClick={() => handleLifecycleChange(t, 'active')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 transition"
                        >
                          <PlayCircle className="w-3.5 h-3.5" />
                          Activate
                        </button>
                      )}
                      {effStatus !== 'archived' && (
                        <button
                          type="button"
                          disabled={lifecycleBusyId === t.id}
                          onClick={() => handleLifecycleChange(t, 'archived')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-semibold hover:bg-slate-100 transition"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          Archive
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Explicit Audited Cross-Shop Stock Transfer */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <ArrowLeftRight className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Explicit Cross-Shop Stock Transfer</h2>
                <p className="text-xs text-slate-500">
                  Inventory is strictly isolated per shop. Stock only moves between shops when you execute an authorized, audited transfer here. Both shops record linked transfer and movement audit entries.
                </p>
              </div>
            </div>

            {ownedTenants.length < 2 ? (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                Add a second shop under your account to transfer inventory between locations.
              </div>
            ) : (
              <form onSubmit={handleCrossShopTransfer} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">From Source Shop</label>
                  <select
                    value={transferSourceId}
                    onChange={(e) => {
                      setTransferSourceId(e.target.value);
                      setTransferProductId('');
                    }}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {ownedTenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({getShopLocationLabel(t)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Product to Transfer</label>
                  <select
                    value={transferProductId}
                    onChange={(e) => setTransferProductId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select product...</option>
                    {sourceShopProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Stock: {p.stockQuantity} {p.unit})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">To Destination Shop</label>
                  <select
                    value={transferDestId}
                    onChange={(e) => setTransferDestId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {ownedTenants
                      .filter((t) => t.id !== transferSourceId)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({getShopLocationLabel(t)})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Quantity {selectedSourceProduct ? `(Max ${selectedSourceProduct.stockQuantity})` : ''}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={selectedSourceProduct ? Number(selectedSourceProduct.stockQuantity) : undefined}
                    step="1"
                    value={transferQty}
                    onChange={(e) => setTransferQty(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <button
                    type="submit"
                    disabled={transferBusy}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition disabled:opacity-60"
                  >
                    {transferBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Package className="w-3.5 h-3.5" />}
                    Execute Transfer
                  </button>
                </div>

                <div className="md:col-span-2 lg:col-span-5">
                  <input
                    type="text"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    placeholder="Transfer reason / dispatch note (recorded in both shops' audit trails)..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: CENTRAL MULTI-SHOP EMPLOYEE MANAGEMENT                       */}
      {/* =================================================================== */}
      {activeTab === 'employees' && (
        <div className="space-y-5">
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Central Employee Directory Across All Shops</h2>
                <p className="text-xs text-slate-500">
                  Assign employees to one or multiple shops with per-shop roles & granular permissions. Strict shop isolation ensures unassigned staff can never access other branches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInviteShopIds(ownedTenants.slice(0, 1).map((t) => t.id));
                  setInviteOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2557] text-white text-xs font-bold hover:bg-[#173576] transition"
              >
                <UserPlus className="w-4 h-4" />
                Invite Employee
              </button>
            </div>

            {/* Multi-Shop Invite Form */}
            {inviteOpen && (
              <form
                onSubmit={handleInviteMultiShopStaff}
                className="mb-5 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900">Invite New Employee to One or Multiple Shops</h3>
                  <button
                    type="button"
                    onClick={() => setInviteOpen(false)}
                    className="text-xs text-slate-500 hover:text-slate-800"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Employee Full Name"
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Employee Email Address"
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as StaffRole;
                      setInviteRole(nextRole);
                      setInvitePerms({
                        ...EMPTY_STAFF_PERMISSIONS,
                        ...(ROLE_PERMISSION_PRESETS[nextRole] || {}),
                      });
                    }}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {STAFF_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="text-[11px] font-bold text-slate-600 mb-1.5">Assign to Shop(s):</p>
                  <div className="flex flex-wrap gap-2">
                    {ownedTenants.map((t) => {
                      const checked = inviteShopIds.includes(t.id);
                      return (
                        <label
                          key={t.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                            checked
                              ? 'bg-[#0F2557] text-white border-[#0F2557]'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={checked}
                            onChange={() =>
                              setInviteShopIds((prev) =>
                                prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                              )
                            }
                          />
                          <span>{t.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-bold text-slate-600 mb-1.5">Granular Permissions:</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PERM_CHECKBOXES.map((cb) => (
                      <label key={cb.key} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(invitePerms[cb.key])}
                          onChange={(e) =>
                            setInvitePerms((prev) => ({ ...prev, [cb.key]: e.target.checked }))
                          }
                        />
                        <span>{cb.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={inviteBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F2557] text-white text-xs font-bold hover:bg-[#173576] disabled:opacity-60"
                  >
                    {inviteBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Create Invite Code(s)
                  </button>
                </div>
              </form>
            )}

            {/* Employee Directory Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-3 py-3">Assigned Shop & Location</th>
                    <th className="px-3 py-3">Role</th>
                    <th className="px-3 py-3">Key Permissions</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {unifiedEmployees.map(({ tenant: t, employee: emp }) => (
                    <tr key={`${t.id}::${emp.id}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{emp.fullName}</div>
                        <div className="text-[11px] text-slate-500">{emp.email}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-800">{t.name}</div>
                        <div className="text-[11px] text-slate-500">{getShopLocationLabel(t)}</div>
                      </td>
                      <td className="px-3 py-3 capitalize font-medium text-slate-700">
                        {emp.role.replace(/_/g, ' ')}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {emp.canManageSales && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px]">Sales</span>}
                          {emp.canEditSales && <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px]">Edit Sales</span>}
                          {emp.canManageInventory && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px]">Inventory</span>}
                          {emp.canTransferStock && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px]">Transfers</span>}
                          {emp.canViewBuyingCosts && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px]">Buying Costs</span>}
                          {emp.canViewReports && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px]">Reports</span>}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            emp.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {emp.isActive ? 'Active' : emp.status || 'Suspended'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setManageEmpTarget({ mode: 'update_permissions', employee: emp, sourceTenant: t });
                              setManageTargetTenantId(t.id);
                              setManageRole(emp.role);
                              setManagePerms({ ...EMPTY_STAFF_PERMISSIONS, ...emp });
                            }}
                            className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-semibold hover:bg-slate-100"
                          >
                            Permissions
                          </button>
                          {ownedTenants.length >= 2 && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  const other = ownedTenants.find((x) => x.id !== t.id);
                                  setManageEmpTarget({ mode: 'assign_to_shop', employee: emp, sourceTenant: t });
                                  setManageTargetTenantId(other?.id || '');
                                  setManageRole(emp.role);
                                  setManagePerms({ ...EMPTY_STAFF_PERMISSIONS, ...emp });
                                }}
                                className="px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-800 text-[11px] font-semibold hover:bg-blue-100"
                              >
                                + Assign Shop
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const other = ownedTenants.find((x) => x.id !== t.id);
                                  setManageEmpTarget({ mode: 'transfer_shop', employee: emp, sourceTenant: t });
                                  setManageTargetTenantId(other?.id || '');
                                  setManageRole(emp.role);
                                  setManagePerms({ ...EMPTY_STAFF_PERMISSIONS, ...emp });
                                  setManageDeactivateSource(true);
                                }}
                                className="px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-800 text-[11px] font-semibold hover:bg-indigo-100"
                              >
                                Transfer
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => handleQuickSuspendToggle(t, emp)}
                            className={`px-2 py-1 rounded text-[11px] font-semibold ${
                              emp.isActive
                                ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                                : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            {emp.isActive ? 'Suspend' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {unifiedEmployees.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No employees assigned yet. Use "Invite Employee" above to onboard staff to one or multiple shops.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Employee Sales Performance by Shop & Location */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Employee Activity & Sales Performance by Shop</h3>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-3 py-2.5">Shop & Location</th>
                    <th className="px-3 py-2.5">Role</th>
                    <th className="px-3 py-2.5 text-right">Transactions</th>
                    <th className="px-3 py-2.5 text-right">Sales Revenue</th>
                    <th className="px-4 py-2.5 text-right">Pending Approvals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {employeePerformance.map((ep) => (
                    <tr key={`${ep.tenantId}::${ep.employeeUid}`}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{ep.fullName}</td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {ep.tenantName} · {ep.location}
                      </td>
                      <td className="px-3 py-2.5 capitalize text-slate-600">{ep.role.replace(/_/g, ' ')}</td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{ep.salesCount}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                        {formatMoney(ep.totalSalesAmount, 'TZS')}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-amber-700 font-semibold">
                        {ep.pendingApprovalsCount}
                      </td>
                    </tr>
                  ))}
                  {employeePerformance.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                        No employee performance records yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Manage / Assign / Transfer Modal */}
          {manageEmpTarget && (
            <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
              <form
                onSubmit={handleManageEmployeeSubmit}
                className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-5 space-y-4"
              >
                <h3 className="text-sm font-bold text-slate-900">
                  {manageEmpTarget.mode === 'update_permissions'
                    ? `Edit Role & Permissions — ${manageEmpTarget.employee.fullName} (${manageEmpTarget.sourceTenant.name})`
                    : manageEmpTarget.mode === 'assign_to_shop'
                      ? `Assign ${manageEmpTarget.employee.fullName} to Additional Shop`
                      : `Transfer ${manageEmpTarget.employee.fullName} to Another Shop`}
                </h3>

                {manageEmpTarget.mode !== 'update_permissions' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Target Shop</label>
                    <select
                      value={manageTargetTenantId}
                      onChange={(e) => setManageTargetTenantId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {ownedTenants
                        .filter((x) => x.id !== manageEmpTarget.sourceTenant.id)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name} ({getShopLocationLabel(x)})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role in This Shop</label>
                  <select
                    value={manageRole}
                    onChange={(e) => setManageRole(e.target.value as StaffRole)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {STAFF_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-700 mb-1.5">Shop-Specific Permissions</p>
                  <div className="grid grid-cols-2 gap-2">
                    {PERM_CHECKBOXES.map((cb) => (
                      <label key={cb.key} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(managePerms[cb.key])}
                          onChange={(e) =>
                            setManagePerms((prev) => ({ ...prev, [cb.key]: e.target.checked }))
                          }
                        />
                        <span>{cb.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {manageEmpTarget.mode === 'transfer_shop' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 bg-amber-50 border border-amber-200 p-2.5 rounded-lg">
                    <input
                      type="checkbox"
                      checked={manageDeactivateSource}
                      onChange={(e) => setManageDeactivateSource(e.target.checked)}
                    />
                    <span>Deactivate access in {manageEmpTarget.sourceTenant.name} after transferring</span>
                  </label>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setManageEmpTarget(null)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={manageBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F2557] rounded-lg disabled:opacity-60"
                  >
                    {manageBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Assignment
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: PER-SHOP SUBSCRIPTIONS & COMBINED MULTI-SHOP BILLING         */}
      {/* =================================================================== */}
      {activeTab === 'subscriptions' && (
        <div className="space-y-5">
          {/* Official Per-Shop Pricing Reference */}
          <div className="bg-[#0F2557] text-white rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-200">
                Official Per-Shop Subscription Pricing
              </p>
              <p className="text-xs text-blue-100 mt-0.5">
                Every shop has its own independent subscription package, expiry date, and payment status. Pay individually or combine multiple shops in one transaction.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-bold">
              <span className="px-2.5 py-1 rounded bg-white/15">1 Month: TZS 49,900 / shop</span>
              <span className="px-2.5 py-1 rounded bg-white/15">3 Months: TZS 119,000 / shop</span>
              <span className="px-2.5 py-1 rounded bg-white/15">6 Months: TZS 249,000 / shop</span>
              <span className="px-2.5 py-1 rounded bg-white/15">1 Year: TZS 499,000 / shop</span>
            </div>
          </div>

          {/* Consolidated Subscription KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Total Shops</p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">{subOverview.totalShops}</p>
              <p className="text-[11px] text-emerald-700 mt-0.5">
                {subOverview.activeShopsCount} Active · {subOverview.expiredShopsCount} Expired
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Pending Payment Approvals</p>
              <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {subOverview.pendingApprovalPaymentsCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {subOverview.upcomingExpirationsCount} expiring within 7 days
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Combined Cycle Charges</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {formatMoney(subOverview.totalCurrentSubscriptionCharges, 'TZS')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Sum of all active shops</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold text-slate-500">Total Paid / Outstanding</p>
              <p className="text-xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {formatMoney(subOverview.totalPaidSubscriptions, 'TZS')}
              </p>
              <p className="text-[11px] text-rose-700 font-semibold mt-0.5">
                Due now: {formatMoney(subOverview.totalOutstandingBalance, 'TZS')}
              </p>
            </div>
          </div>

          {/* Separate Subscription Card per Shop */}
          <div className="bg-white rounded-xl border border-slate-200 p-5">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Individual Shop Subscription Status</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {subOverview.shopSummaries.map((s) => (
                <div
                  key={s.tenantId}
                  className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                    s.isExpired ? 'border-rose-200 bg-rose-50/40' : 'border-slate-200 bg-slate-50/40'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-extrabold text-slate-900">{s.tenantName}</h3>
                        <p className="text-[11px] text-slate-500">{s.location}</p>
                      </div>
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
                    </div>
                    <div className="mt-2.5 space-y-1 text-xs text-slate-700">
                      <p>
                        Package: <strong>{s.planName}</strong> ({formatMoney(s.netPrice, s.currency)}/cycle)
                      </p>
                      {s.discountAmount > 0 && (
                        <p className="text-[11px] text-emerald-700 font-semibold">
                          Admin Discount Applied: -{formatMoney(s.discountAmount, s.currency)}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500">
                        Expiry: {s.expiresAtIso ? s.expiresAtIso.slice(0, 10) : 'Not set'} ({s.daysRemaining}d left)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Total Paid: {formatMoney(s.totalPaid, s.currency)}
                        {s.pendingPaymentsCount > 0 ? ` · ${s.pendingPaymentsCount} pending` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPayShopIds([s.tenantId]);
                        const el = document.getElementById('combined-payment-builder');
                        el?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0F2557] text-white text-[11px] font-bold hover:bg-[#173576]"
                    >
                      Pay Individually
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenShopWorkspace(s.tenantId, 'subscription')}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-100"
                    >
                      Open
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Option A (Individual) & Option B (Combined Multi-Shop) Payment Builder */}
          <form
            id="combined-payment-builder"
            onSubmit={handleSubmitCombinedPayment}
            className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Pay Subscription — Option A (Individual Shop) or Option B (Combined Multi-Shop)
                </h2>
                <p className="text-xs text-slate-500">
                  Select one shop for an individual payment, or select multiple shops (even with different packages) to submit one combined payment with separate per-shop allocation records.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPayShopIds(
                      ownedTenants.filter((t) => t.shopStatus !== 'archived').map((t) => t.id)
                    )
                  }
                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 hover:bg-slate-100"
                >
                  Select All Active
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPayShopIds([])}
                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 hover:bg-slate-100"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Shop Selection & Per-Shop Package Picker */}
            <div className="space-y-2">
              {ownedTenants.map((t) => {
                const checked = selectedPayShopIds.includes(t.id);
                const chosenPlanId = planChoiceByTenant[t.id] || plans[0]?.id || 'plan_1m';
                const chosenPlan = plans.find((p) => p.id === chosenPlanId) || plans[0];
                const discount = Math.max(0, Number(t.subscriptionDiscountAmount || 0));
                const override =
                  typeof t.subscriptionPriceOverride === 'number' && t.subscriptionPriceOverride > 0
                    ? t.subscriptionPriceOverride
                    : undefined;
                const netPrice = Math.max(0, (override ?? Number(chosenPlan?.price || 49900)) - discount);

                return (
                  <div
                    key={t.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border transition ${
                      checked ? 'border-[#0F2557] bg-blue-50/40' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <label className="flex items-center gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedPayShopIds((prev) =>
                            prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                          )
                        }
                        className="w-4 h-4 rounded border-slate-300 text-[#0F2557]"
                      />
                      <div>
                        <span className="text-xs font-bold text-slate-900">{t.name}</span>
                        <span className="text-[11px] text-slate-500 ml-2">({getShopLocationLabel(t)})</span>
                      </div>
                    </label>

                    <div className="flex flex-wrap items-center gap-3">
                      <select
                        value={chosenPlanId}
                        onChange={(e) =>
                          setPlanChoiceByTenant((prev) => ({ ...prev, [t.id]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — {formatMoney(p.price, p.currency)}
                          </option>
                        ))}
                      </select>
                      <span className="text-xs font-extrabold text-slate-900 min-w-[115px] text-right tabular-nums">
                        {formatMoney(netPrice, chosenPlan?.currency || 'TZS')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Payment Instructions & Summary */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <p className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Wallet className="w-4 h-4 text-[#0F2557]" />
                  Official Payment Details
                </p>
                <p className="text-slate-600">
                  Mobile Money: <strong>{platformSettings?.mobileMoneyNumber || '+255 759 360 235'}</strong> (
                  {platformSettings?.mobileMoneyAccountName || 'MZAKIRU RAMADHAN'})
                </p>
                <p className="text-slate-600">
                  Bank Transfer: <strong>{platformSettings?.bankName || 'CRDB Bank'}</strong> · Acc:{' '}
                  <strong>{platformSettings?.bankAccountNumber || '0152659867500'}</strong> (
                  {platformSettings?.bankAccountName || 'MZAKIRU RAMADHAN'})
                </p>
                <p className="text-[11px] text-emerald-800 font-medium pt-1">
                  Only checked shops are included in this payment. Unselected shops are never activated.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Selected Shops ({combinedAlloc.allocations.length}) ·{' '}
                    {combinedAlloc.paymentScope === 'combined_multi_shop'
                      ? 'Combined Multi-Shop Payment'
                      : 'Individual Shop Payment'}
                  </span>
                  <span className="text-lg font-extrabold text-[#0F2557] tabular-nums">
                    {formatMoney(combinedAlloc.combinedTotalAmount, 'TZS')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as ExpensePaymentMethod)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="mobile_money">Mobile Money (M-Pesa / Tigo / Airtel)</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card</option>
                    <option value="cash">Cash</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="Transaction / Receipt Reference"
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={paySubmitting || combinedAlloc.allocations.length === 0}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F2557] hover:bg-[#173576] text-white text-xs font-bold transition disabled:opacity-60"
                >
                  {paySubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  Submit {combinedAlloc.allocations.length > 1 ? `Combined Payment (${combinedAlloc.allocations.length} Shops)` : 'Individual Payment'} —{' '}
                  {formatMoney(combinedAlloc.combinedTotalAmount, 'TZS')}
                </button>
              </div>
            </div>
          </form>

          {/* Consolidated Subscription Payment History */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">All Shops Subscription Payment History</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Shop</th>
                    <th className="px-3 py-2.5">Package</th>
                    <th className="px-3 py-2.5">Scope</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                    <th className="px-3 py-2.5">Reference</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 text-slate-600">{formatDate(p.createdAt)}</td>
                      <td className="px-3 py-2.5 font-bold text-slate-900">{p.tenantName}</td>
                      <td className="px-3 py-2.5 text-slate-700">{p.planName}</td>
                      <td className="px-3 py-2.5">
                        {p.paymentScope === 'combined_multi_shop' ? (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 text-[10px] font-bold">
                            Combined ({p.combinedShopCount || 2} shops)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                            Single Shop
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums">
                        {formatMoney(p.amount, p.currency)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">{p.transactionReference}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold capitalize ${
                            p.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : p.status === 'rejected'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {payments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        No subscription payment records yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: MULTI-SHOP REPORTS & EXCEL / PDF EXPORTS                     */}
      {/* =================================================================== */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Consolidated & Per-Shop Reports</h2>
                <p className="text-xs text-slate-500">
                  Every row is tagged with Shop Name & Location. Export directly to Excel (.xlsx) or print/save as PDF.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={handleExportPdfPrint}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F2557] hover:bg-[#173576] text-white text-xs font-bold transition"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Export / Print PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Report Type</label>
                <select
                  value={reportCategory}
                  onChange={(e) => setReportCategory(e.target.value as ReportCategory)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="sales">Sales Report</option>
                  <option value="pnl">Profit & Loss Summary</option>
                  {canViewAdminFinancials && <option value="buying_costs">Buying Costs & Capital Report</option>}
                  <option value="stock">Stock & Inventory Report</option>
                  <option value="customers">Customer Report</option>
                  <option value="employees">Employee Performance Report</option>
                  <option value="debts">Debts & Balances Report</option>
                  <option value="expenses">Expenses Report</option>
                  <option value="subscriptions">Subscription Status Report</option>
                  <option value="payments">Subscription Payment History</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Scope</label>
                <select
                  value={reportShopId}
                  onChange={(e) => setReportShopId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="all">All Shops (Consolidated)</option>
                  {ownedTenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({getShopLocationLabel(t)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Report Preview Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              {reportRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  <FileText className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                  No records found for this report and date range.
                </div>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                    <tr>
                      {Object.keys(reportRows[0]).map((col) => (
                        <th key={col} className="px-3 py-2.5 whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportRows.slice(0, 150).map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        {Object.entries(row).map(([k, val]) => (
                          <td key={k} className="px-3 py-2 whitespace-nowrap text-slate-700 tabular-nums">
                            {typeof val === 'number' ? val.toLocaleString() : val}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {reportRows.length > 150 && (
              <p className="text-[11px] text-slate-500">
                Showing first 150 of {reportRows.length.toLocaleString()} rows. Use "Export Excel (.xlsx)" to download all rows.
              </p>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 6: CENTRALIZED MULTI-SHOP ALERTS & NOTIFICATIONS                */}
      {/* =================================================================== */}
      {activeTab === 'alerts' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Centralized Multi-Shop Alerts ({filteredNotifications.length})
              </h2>
              <p className="text-xs text-slate-500">
                Click any alert to open the exact shop workspace and module immediately.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={alertCategoryFilter}
                onChange={(e) => setAlertCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Alert Types</option>
                <option value="subscription_expiry">Subscription Expiry</option>
                <option value="low_stock">Low Stock</option>
                <option value="expiring_product">Expiring Products</option>
                <option value="pending_approval">Pending Sales Approvals</option>
                <option value="overdue_followup">Overdue Follow-ups</option>
                <option value="dosage_reminder">Dosage Reminders</option>
              </select>
              <select
                value={alertShopFilter}
                onChange={(e) => setAlertShopFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Shops</option>
                {ownedTenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredNotifications.length === 0 ? (
            <div className="p-8 rounded-xl bg-emerald-50/50 border border-emerald-200 text-center">
              <ShieldCheck className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
              <p className="text-sm font-bold text-emerald-900">All Clear Across Your Shops</p>
              <p className="text-xs text-emerald-700 mt-0.5">No active alerts match your selected filters.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredNotifications.map((item) => (
                <div
                  key={item.id}
                  className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    item.severity === 'urgent'
                      ? 'border-rose-200 bg-rose-50/50'
                      : item.severity === 'warning'
                        ? 'border-amber-200 bg-amber-50/50'
                        : 'border-slate-200 bg-slate-50/50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {item.severity === 'urgent' ? (
                      <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-900">{item.title}</span>
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold text-slate-700">
                          {item.tenantName} · {item.location}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{item.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAlertAction(item)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0F2557] text-white text-xs font-semibold hover:bg-[#173576] shrink-0"
                  >
                    Open Module
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
