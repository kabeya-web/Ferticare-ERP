import React, { useMemo, useState } from 'react';
import {
  Archive,
  Bell,
  Calendar,
  CheckCircle2,
  Edit3,
  Eye,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  CommunicationLog,
  Customer,
  CustomerOrder,
  CustomerType,
  Debt,
  DosageFollowUp,
  FollowUpItem,
  Sale,
  Tenant,
} from '../types/erp';
import {
  createCustomer,
  createFollowUp,
  deleteCustomer,
  logCommunication,
  normalizePhoneKeyForMatch,
  updateCustomer,
} from '../lib/firestoreService';
import { formatDate, formatDateTime, formatMoney } from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';

interface CustomersViewProps {
  tenant: Tenant;
  customers: Customer[];
  sales: Sale[];
  debts: Debt[];
  orders: CustomerOrder[];
  followUps: FollowUpItem[];
  dosageFollowUps?: DosageFollowUp[];
  communications: CommunicationLog[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
  onOpenFollowUps?: () => void;
  onMessageCustomer?: (customer: Customer) => void;
}

type FilterTab = 'everyone' | 'existing' | 'potential' | 'inactive';

const EMPTY_FORM = {
  fullName: '',
  phone: '',
  altPhone: '',
  email: '',
  address: '',
  region: '',
  district: '',
  customerType: 'existing' as CustomerType,
  optOutMarketing: false,
  assignedStaffName: '',
  notes: '',
  lastFollowUpDate: '',
};

export function CustomersView({
  tenant,
  customers,
  sales,
  debts,
  orders,
  followUps,
  dosageFollowUps = [],
  communications,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
  onOpenFollowUps,
  onMessageCustomer,
}: CustomersViewProps) {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>('everyone');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Add / Edit modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Profile drawer / modal
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [profileSection, setProfileSection] = useState<'overview' | 'sales' | 'debts' | 'orders' | 'care'>('overview');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Complaint / Enquiry logger inside Customer Profile Drawer
  const [enquiryType, setEnquiryType] = useState<'enquiry' | 'complaint'>('enquiry');
  const [enquiryText, setEnquiryText] = useState('');
  const [enquiryAddFollowUp, setEnquiryAddFollowUp] = useState(true);
  const [enquiryDueDate, setEnquiryDueDate] = useState(
    () => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  );
  const [savingEnquiry, setSavingEnquiry] = useState(false);

  // Per-customer computed metrics from live sales & debts
  const customerMetrics = useMemo(() => {
    const map: Record<
      string,
      {
        visits: number;
        totalPaid: number;
        balance: number;
        lastPurchaseDate: string;
        hasFinancialHistory: boolean;
      }
    > = {};

    for (const c of customers) {
      map[c.id] = {
        visits: 0,
        totalPaid: 0,
        balance: 0,
        lastPurchaseDate: '',
        hasFinancialHistory: false,
      };
    }

    for (const s of sales) {
      if (s.status === 'cancelled' || !s.customerId || !map[s.customerId]) continue;
      const m = map[s.customerId];
      m.visits += 1;
      m.totalPaid += s.amountPaid || 0;
      m.hasFinancialHistory = true;
      if (s.saleDate && (!m.lastPurchaseDate || s.saleDate > m.lastPurchaseDate)) {
        m.lastPurchaseDate = s.saleDate;
      }
    }

    for (const d of debts) {
      if (!d.customerId || !map[d.customerId]) continue;
      const m = map[d.customerId];
      m.hasFinancialHistory = true;
      if (d.status !== 'settled') {
        m.balance += d.balance || 0;
      }
    }

    return map;
  }, [customers, sales, debts]);

  const activeCustomers = useMemo(() => customers.filter((c) => !c.archived), [customers]);
  const archivedCount = customers.length - activeCustomers.length;

  const stats = useMemo(() => {
    const existing = activeCustomers.filter((c) => (c.customerType || 'existing') === 'existing').length;
    const potential = activeCustomers.filter((c) => c.customerType === 'potential').length;
    const totalDebt = debts
      .filter((d) => d.status !== 'settled')
      .reduce((acc, d) => acc + (d.balance || 0), 0);
    return {
      total: activeCustomers.length,
      existing,
      potential,
      outstandingDebts: totalDebt,
    };
  }, [activeCustomers, debts]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (!showArchived && c.archived) return false;
      if (showArchived && !c.archived) return false;

      const cType = c.customerType || 'existing';
      if (activeTab !== 'everyone' && cType !== activeTab) return false;

      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.altPhone || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.region || '').toLowerCase().includes(q) ||
        (c.district || '').toLowerCase().includes(q)
      );
    });
  }, [customers, showArchived, activeTab, search]);

  const paginatedCustomers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredCustomers.slice(start, start + pageSize);
  }, [filteredCustomers, page, pageSize]);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setShowFormModal(true);
  };

  const openEditModal = (c: Customer) => {
    setEditingCustomer(c);
    setForm({
      fullName: c.fullName || '',
      phone: c.phone || '',
      altPhone: c.altPhone || '',
      email: c.email || '',
      address: c.address || '',
      region: c.region || '',
      district: c.district || '',
      customerType: c.customerType || 'existing',
      optOutMarketing: Boolean(c.optOutMarketing),
      assignedStaffName: c.assignedStaffName || '',
      notes: c.notes || '',
      lastFollowUpDate: c.lastFollowUpDate || '',
    });
    setFormError(null);
    setShowFormModal(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!form.fullName.trim()) {
      setFormError('Customer full name is required.');
      return;
    }
    if (!form.phone.trim()) {
      setFormError('Primary phone number is required.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editingCustomer) {
        await updateCustomer(tenant.id, editingCustomer.id, {
          fullName: form.fullName.trim(),
          phone: form.phone.trim(),
          altPhone: form.altPhone.trim(),
          email: form.email.trim(),
          address: form.address.trim(),
          region: form.region.trim(),
          district: form.district.trim(),
          customerType: form.customerType,
          optOutMarketing: form.optOutMarketing,
          assignedStaffName: form.assignedStaffName.trim(),
          notes: form.notes.trim(),
          lastFollowUpDate: form.lastFollowUpDate,
        });
        setActionMsg(`Updated customer profile for ${form.fullName.trim()}.`);
      } else {
        await createCustomer(tenant.id, {
          fullName: form.fullName.trim(),
          phone: form.phone.trim(),
          altPhone: form.altPhone.trim(),
          email: form.email.trim(),
          address: form.address.trim(),
          region: form.region.trim(),
          district: form.district.trim(),
          customerType: form.customerType,
          optOutMarketing: form.optOutMarketing,
          assignedStaffName: form.assignedStaffName.trim(),
          notes: form.notes.trim(),
          lastFollowUpDate: form.lastFollowUpDate,
        });
        setActionMsg(`Registered new customer ${form.fullName.trim()}.`);
      }
      setShowFormModal(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogComplaintOrEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !selectedCustomer || !enquiryText.trim()) return;
    setSavingEnquiry(true);
    try {
      const tag = enquiryType === 'complaint' ? 'Complaint' : 'Enquiry';
      await logCommunication(tenant.id, {
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.fullName,
        customerPhone: selectedCustomer.phone || '',
        channel: 'sms',
        category: 'check_in',
        message: `[${tag}] ${enquiryText.trim()}`,
        status: 'logged',
      });
      if (enquiryAddFollowUp) {
        await createFollowUp(tenant.id, {
          customerId: selectedCustomer.id,
          customerName: selectedCustomer.fullName,
          customerPhone: selectedCustomer.phone || '',
          dueDate: enquiryDueDate || new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
          reason: `${tag}: ${enquiryText.trim().slice(0, 120)}`,
          recommendedActionCode: enquiryType === 'complaint' ? 'call_customer' : 'send_product_info',
          recommendedAction:
            enquiryType === 'complaint' ? 'Call Customer' : 'Send Product Information',
          customerNotes: enquiryText.trim(),
        });
      }
      setEnquiryText('');
      setActionMsg(
        enquiryAddFollowUp
          ? `${tag} logged for ${selectedCustomer.fullName} and follow-up scheduled.`
          : `${tag} logged for ${selectedCustomer.fullName}.`
      );
      await onRefresh();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not log complaint or enquiry.');
    } finally {
      setSavingEnquiry(false);
    }
  };

  const handleToggleArchive = async (c: Customer) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateCustomer(tenant.id, c.id, {
        fullName: c.fullName,
        phone: c.phone,
        altPhone: c.altPhone || '',
        email: c.email || '',
        address: c.address || '',
        region: c.region || '',
        district: c.district || '',
        customerType: c.customerType || 'existing',
        optOutMarketing: Boolean(c.optOutMarketing),
        assignedStaffName: c.assignedStaffName || '',
        archived: !c.archived,
        notes: c.notes || '',
        lastFollowUpDate: c.lastFollowUpDate || '',
      });
      setActionMsg(c.archived ? `Restored ${c.fullName} to active customers.` : `Archived ${c.fullName} (financial history preserved).`);
      if (selectedCustomer?.id === c.id) {
        setSelectedCustomer({ ...c, archived: !c.archived });
      }
      await onRefresh();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to update archive status.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomer = async (c: Customer) => {
    if (!canWrite || !isOwner) return;
    const m = customerMetrics[c.id];
    if (m?.hasFinancialHistory) {
      setActionMsg('Cannot delete a customer with recorded sales or debt history. Use Archive instead.');
      setConfirmDeleteId(null);
      return;
    }
    setSaving(true);
    try {
      await deleteCustomer(tenant.id, c.id);
      setActionMsg(`Removed ${c.fullName}.`);
      setConfirmDeleteId(null);
      if (selectedCustomer?.id === c.id) setSelectedCustomer(null);
      await onRefresh();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to delete customer.');
    } finally {
      setSaving(false);
    }
  };

  const typeBadge = (type?: CustomerType) => {
    const t = type || 'existing';
    if (t === 'potential') {
      return 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';
    }
    if (t === 'inactive') {
      return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    }
    return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
  };

  // Profile modal derived data
  const profileData = useMemo(() => {
    if (!selectedCustomer) return null;
    const customerPhoneKey = normalizePhoneKeyForMatch(selectedCustomer.phone);
    const customerAltPhoneKey = normalizePhoneKeyForMatch(selectedCustomer.altPhone || '');
    const matchesCustomerPhone = (phone?: string) => {
      const key = normalizePhoneKeyForMatch(phone || '');
      if (!key) return false;
      return key === customerPhoneKey || (Boolean(customerAltPhoneKey) && key === customerAltPhoneKey);
    };

    const custSales = sales.filter((s) => s.customerId === selectedCustomer.id);
    const custDebts = debts.filter((d) => d.customerId === selectedCustomer.id);
    const custOrders = orders.filter(
      (o) =>
        o.customerPhone === selectedCustomer.phone ||
        matchesCustomerPhone(o.customerPhone) ||
        o.customerName.toLowerCase() === selectedCustomer.fullName.toLowerCase()
    );
    const custFollowUps = followUps.filter(
      (f) =>
        f.customerId === selectedCustomer.id ||
        (!f.customerId && matchesCustomerPhone(f.customerPhone))
    );
    const custDosageFollowUps = dosageFollowUps.filter(
      (d) =>
        d.customerId === selectedCustomer.id ||
        (!d.customerId && matchesCustomerPhone(d.phone))
    );
    const custComms = communications.filter(
      (m) =>
        m.customerId === selectedCustomer.id ||
        (!m.customerId && matchesCustomerPhone(m.customerPhone))
    );
    const metrics = customerMetrics[selectedCustomer.id] || {
      visits: 0,
      totalPaid: 0,
      balance: 0,
      lastPurchaseDate: '',
      hasFinancialHistory: false,
    };
    return {
      custSales,
      custDebts,
      custOrders,
      custFollowUps,
      custDosageFollowUps,
      custComms,
      metrics,
    };
  }, [selectedCustomer, sales, debts, orders, followUps, dosageFollowUps, communications, customerMetrics]);

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <ErpPageHero
        eyebrow="PATIENTS & CLIENT DIRECTORY"
        title="Customers"
        subtitle="Patient & client directory, purchase history, balances, and care follow-up records."
        icon={<Users className="w-4 h-4 text-white" />}
        actions={
          <>
            {onOpenFollowUps && (
              <button type="button" onClick={onOpenFollowUps} className="erp-btn-hero-secondary">
                <Bell className="w-4 h-4" />
                Follow-ups
              </button>
            )}
            {canWrite && (
              <button type="button" onClick={openCreateModal} className="erp-btn-hero-primary">
                <Plus className="w-4 h-4" />
                Register Customer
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

      {actionMsg && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {actionMsg}
          </span>
          <button type="button" onClick={() => setActionMsg(null)} className="text-emerald-700 dark:text-emerald-300 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 4 Unified Base44 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="TOTAL CUSTOMERS"
          value={stats.total.toLocaleString()}
          sub="Active registered profiles"
          icon={<Users className="w-5 h-5" />}
        />
        <ErpStatCard
          label="EXISTING BUYERS"
          value={stats.existing.toLocaleString()}
          sub="Returning & active buyers"
          icon={<ShoppingBag className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="POTENTIAL LEADS"
          value={stats.potential.toLocaleString()}
          sub="Prospects & inquiries"
          icon={<Calendar className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="OUTSTANDING DEBTS"
          value={formatMoney(stats.outstandingDebts, tenant.currency)}
          sub="Unpaid customer balances"
          icon={<Wallet className="w-5 h-5" />}
          tone="amber"
        />
      </div>

      {/* Filter Tabs + Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'everyone', label: 'Everyone' },
                { id: 'existing', label: 'Existing' },
                { id: 'potential', label: 'Potential' },
                { id: 'inactive', label: 'Inactive' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setShowArchived(false);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors ${
                  !showArchived && activeTab === tab.id
                    ? 'bg-[#132B67] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}

            {archivedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((s) => !s)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors ${
                  showArchived
                    ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                Archived ({archivedCount})
              </button>
            )}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, region..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
            />
          </div>
        </div>

        {/* Customers Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Contact</th>
                <th className="py-3 px-3 text-right">Visits</th>
                <th className="py-3 px-3 text-right">Total paid</th>
                <th className="py-3 px-3 text-right">Balance</th>
                <th className="py-3 px-3">Last purchase</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm">
              {filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <ErpEmptyState
                      icon={<Users className="w-6 h-6" />}
                      title="No customers found"
                      description={
                        customers.length === 0
                          ? 'Register your first patient or customer to track purchases, balances, and care follow-ups.'
                          : 'No customers match your current filter or search.'
                      }
                    />
                  </td>
                </tr>
              ) : (
                paginatedCustomers.map((c) => {
                  const m = customerMetrics[c.id] || {
                    visits: 0,
                    totalPaid: 0,
                    balance: 0,
                    lastPurchaseDate: '',
                    hasFinancialHistory: false,
                  };
                  const displayBalance = Math.max(m.balance, c.totalDebt || 0);
                  const displayPaid = m.totalPaid > 0 ? m.totalPaid : Math.max(0, (c.totalPurchases || 0) - displayBalance);

                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCustomer(c);
                            setProfileSection('overview');
                          }}
                          className="text-left group"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white group-hover:text-[#132B67] dark:group-hover:text-sky-300">
                            {c.fullName}
                          </div>
                          {(c.region || c.district || c.address) && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                              {[c.district, c.region].filter(Boolean).join(', ') || c.address}
                            </div>
                          )}
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border capitalize ${typeBadge(
                            c.customerType
                          )}`}
                        >
                          {c.customerType || 'existing'}
                        </span>
                        {c.optOutMarketing && (
                          <div className="text-[10px] text-slate-400 mt-0.5">Opt-out SMS</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-mono-num text-slate-800 dark:text-slate-200">{c.phone || '—'}</div>
                        {c.email && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                            {c.email}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-700 dark:text-slate-200">
                        {m.visits}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-800 dark:text-slate-100">
                        {formatMoney(displayPaid, tenant.currency)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num font-bold">
                        <span className={displayBalance > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}>
                          {formatMoney(displayBalance, tenant.currency)}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {m.lastPurchaseDate ? formatDate(m.lastPurchaseDate) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCustomer(c);
                              setProfileSection('overview');
                            }}
                            title="View profile"
                            className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {onMessageCustomer && (
                            <button
                              type="button"
                              onClick={() => onMessageCustomer(c)}
                              title="Send SMS / WhatsApp"
                              className="p-1.5 text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/50 rounded-lg"
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                          )}
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              title="Edit customer"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <ErpTablePagination
          totalItems={filteredCustomers.length}
          currentPage={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>

      {/* Register / Edit Customer Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {editingCustomer ? `Edit Customer — ${editingCustomer.fullName}` : 'Register New Customer'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All customer details are isolated strictly to {tenant.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    placeholder="e.g. Amina Hassan"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer type
                  </label>
                  <select
                    value={form.customerType}
                    onChange={(e) => setForm({ ...form, customerType: e.target.value as CustomerType })}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  >
                    <option value="existing">Existing customer</option>
                    <option value="potential">Potential customer</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Primary phone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="0712 345 678 or +255..."
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Alternative phone
                  </label>
                  <input
                    type="tel"
                    value={form.altPhone}
                    onChange={(e) => setForm({ ...form, altPhone: e.target.value })}
                    placeholder="Optional secondary number"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email address
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="customer@email.com"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Assigned care staff
                  </label>
                  <input
                    type="text"
                    value={form.assignedStaffName}
                    onChange={(e) => setForm({ ...form, assignedStaffName: e.target.value })}
                    placeholder="Staff member responsible"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Region
                  </label>
                  <input
                    type="text"
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                    placeholder="e.g. Dar es Salaam"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    District / Ward
                  </label>
                  <input
                    type="text"
                    value={form.district}
                    onChange={(e) => setForm({ ...form, district: e.target.value })}
                    placeholder="e.g. Kinondoni"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Street address / landmark
                </label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="Physical address or delivery landmark"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Care notes / allergies / preferences
                </label>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Important dispensing notes, consultation preferences, or care reminders..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/30"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.optOutMarketing}
                  onChange={(e) => setForm({ ...form, optOutMarketing: e.target.checked })}
                  className="rounded border-slate-300 text-[#132B67] focus:ring-[#132B67]"
                />
                Opt out of promotional/marketing SMS campaigns (transactional receipts & reminders still allowed)
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {saving ? 'Saving...' : editingCustomer ? 'Save Changes' : 'Register Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full Customer Profile Drawer / Modal */}
      {selectedCustomer && profileData && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-end">
          <div className="bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 w-full max-w-2xl h-full overflow-y-auto shadow-2xl flex flex-col">
            <div className="px-6 py-5 bg-[#0F2557] text-white flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-extrabold truncate">{selectedCustomer.fullName}</h2>
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-white/15 rounded-md">
                    {selectedCustomer.customerType || 'existing'}
                  </span>
                  {selectedCustomer.archived && (
                    <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-400/20 text-amber-200 rounded-md">
                      Archived
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-200">
                  {selectedCustomer.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-sky-300" />
                      {selectedCustomer.phone}
                    </span>
                  )}
                  {selectedCustomer.email && (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="w-3.5 h-3.5 text-sky-300" />
                      {selectedCustomer.email}
                    </span>
                  )}
                  {(selectedCustomer.district || selectedCustomer.region) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-sky-300" />
                      {[selectedCustomer.district, selectedCustomer.region].filter(Boolean).join(', ')}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="p-1.5 text-slate-300 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Action Bar */}
            <div className="px-6 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {onMessageCustomer && (
                  <button
                    type="button"
                    onClick={() => {
                      onMessageCustomer(selectedCustomer);
                      setSelectedCustomer(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Send SMS / WhatsApp
                  </button>
                )}
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedCustomer;
                      setSelectedCustomer(null);
                      openEditModal(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                )}
              </div>

              {canWrite && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleArchive(selectedCustomer)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {selectedCustomer.archived ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore
                      </>
                    ) : (
                      <>
                        <Archive className="w-3.5 h-3.5" />
                        Archive
                      </>
                    )}
                  </button>

                  {isOwner && !profileData.metrics.hasFinancialHistory && (
                    confirmDeleteId === selectedCustomer.id ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleDeleteCustomer(selectedCustomer)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                      >
                        Confirm delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedCustomer.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Profile Summary Strip */}
            <div className="grid grid-cols-3 gap-3 p-6 pb-3">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-bold uppercase text-slate-500">Visits</div>
                <div className="mt-1 text-lg font-extrabold font-mono-num text-slate-900 dark:text-white">
                  {profileData.metrics.visits}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-bold uppercase text-slate-500">Total paid</div>
                <div className="mt-1 text-lg font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                  {formatMoney(profileData.metrics.totalPaid, tenant.currency)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-bold uppercase text-slate-500">Unpaid balance</div>
                <div className="mt-1 text-lg font-extrabold font-mono-num text-amber-600 dark:text-amber-400">
                  {formatMoney(profileData.metrics.balance, tenant.currency)}
                </div>
              </div>
            </div>

            {/* Profile Sub-Tabs */}
            <div className="px-6 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
              {(
                [
                  { id: 'overview', label: 'Details' },
                  { id: 'sales', label: `Purchases (${profileData.custSales.length})` },
                  { id: 'debts', label: `Debts (${profileData.custDebts.length})` },
                  { id: 'orders', label: `Orders (${profileData.custOrders.length})` },
                  {
                    id: 'care',
                    label: `Care & Enquiries (${profileData.custFollowUps.length + profileData.custDosageFollowUps.length + profileData.custComms.length})`,
                  },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setProfileSection(t.id)}
                  className={`px-3 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                    profileSection === t.id
                      ? 'border-[#132B67] text-[#132B67] dark:text-sky-300 dark:border-sky-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Profile Body */}
            <div className="p-6 flex-1 space-y-4 text-xs sm:text-sm">
              {profileSection === 'overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Primary / Alt Phone</div>
                      <div className="font-semibold text-slate-900 dark:text-white mt-0.5 font-mono-num">
                        {selectedCustomer.phone || '—'}
                        {selectedCustomer.altPhone ? ` / ${selectedCustomer.altPhone}` : ''}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Assigned Staff</div>
                      <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {selectedCustomer.assignedStaffName || 'Unassigned'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Address & Location</div>
                      <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {[selectedCustomer.address, selectedCustomer.district, selectedCustomer.region]
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Marketing SMS Consent</div>
                      <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {selectedCustomer.optOutMarketing ? 'Opted out of marketing SMS' : 'Eligible for SMS updates'}
                      </div>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                      Care & Clinical Notes
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {selectedCustomer.notes || 'No notes recorded for this customer.'}
                    </p>
                  </div>

                  {profileData.metrics.hasFinancialHistory && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Note: Because this customer has financial history (sales or debts), deletion is disabled to preserve audit integrity. Use Archive to hide them from active lists.
                    </p>
                  )}
                </div>
              )}

              {profileSection === 'sales' && (
                <div className="space-y-2.5">
                  {profileData.custSales.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">No recorded purchases yet.</div>
                  ) : (
                    profileData.custSales.map((s) => (
                      <div
                        key={s.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-bold font-mono-num text-slate-900 dark:text-white">
                            {s.receiptNumber}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatDate(s.saleDate)} · {s.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-bold font-mono-num text-slate-900 dark:text-white">
                            {formatMoney(s.totalAmount, tenant.currency)}
                          </div>
                          <div className="text-[11px] text-slate-500 capitalize">
                            Paid {formatMoney(s.amountPaid, tenant.currency)} · {s.paymentStatus}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {profileSection === 'debts' && (
                <div className="space-y-2.5">
                  {profileData.custDebts.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">No debt records for this customer.</div>
                  ) : (
                    profileData.custDebts.map((d) => (
                      <div
                        key={d.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {d.notes || 'Credit Balance'}
                          </div>
                          <div className="text-xs text-slate-500">
                            Due: {formatDate(d.dueDate)} · Status: <span className="capitalize">{d.status}</span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-bold font-mono-num text-amber-600 dark:text-amber-400">
                            {formatMoney(d.balance, tenant.currency)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            of {formatMoney(d.originalAmount, tenant.currency)}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {profileSection === 'orders' && (
                <div className="space-y-2.5">
                  {profileData.custOrders.length === 0 ? (
                    <div className="text-center py-8 text-slate-500">No storefront orders linked to this customer.</div>
                  ) : (
                    profileData.custOrders.map((o) => (
                      <div
                        key={o.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-bold font-mono-num text-slate-900 dark:text-white">
                            {o.orderNumber}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatDate(o.createdAt)} · {o.items.length} item(s) · {o.status.replace('_', ' ')}
                          </div>
                        </div>
                        <div className="font-bold font-mono-num text-slate-900 dark:text-white">
                          {formatMoney(o.totalAmount, tenant.currency)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {profileSection === 'care' && (() => {
                const complaintsAndEnquiries = profileData.custComms.filter((m) =>
                  /^\[(Complaint|Enquiry)\]/i.test(m.message || '')
                );
                const directMessages = profileData.custComms.filter(
                  (m) => !/^\[(Complaint|Enquiry)\]/i.test(m.message || '')
                );
                return (
                <div className="space-y-5">
                  {/* Log Complaint or Enquiry */}
                  {canWrite && (
                    <form
                      onSubmit={handleLogComplaintOrEnquiry}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Log Complaint or Enquiry
                        </h4>
                        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 text-[11px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setEnquiryType('enquiry')}
                            className={`px-2.5 py-1 rounded-md transition-colors ${
                              enquiryType === 'enquiry'
                                ? 'bg-[#132B67] text-white'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            Enquiry
                          </button>
                          <button
                            type="button"
                            onClick={() => setEnquiryType('complaint')}
                            className={`px-2.5 py-1 rounded-md transition-colors ${
                              enquiryType === 'complaint'
                                ? 'bg-rose-600 text-white'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            Complaint
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        required
                        value={enquiryText}
                        onChange={(e) => setEnquiryText(e.target.value)}
                        placeholder={
                          enquiryType === 'complaint'
                            ? 'Describe the customer complaint, product issue, or side-effect feedback...'
                            : 'Record the customer enquiry, dosage question, or product interest...'
                        }
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={enquiryAddFollowUp}
                            onChange={(e) => setEnquiryAddFollowUp(e.target.checked)}
                            className="rounded text-[#132B67]"
                          />
                          <span>Schedule follow-up</span>
                          {enquiryAddFollowUp && (
                            <input
                              type="date"
                              value={enquiryDueDate}
                              onChange={(e) => setEnquiryDueDate(e.target.value)}
                              className="px-2 py-1 text-[11px] font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                            />
                          )}
                        </label>
                        <button
                          type="submit"
                          disabled={savingEnquiry || !enquiryText.trim()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {savingEnquiry ? 'Saving...' : `Save ${enquiryType === 'complaint' ? 'Complaint' : 'Enquiry'}`}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Complaints & Enquiries History */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Complaints &amp; Enquiries ({complaintsAndEnquiries.length})
                    </h4>
                    {complaintsAndEnquiries.length === 0 ? (
                      <p className="text-xs text-slate-500">No complaints or enquiries logged yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {complaintsAndEnquiries.map((m) => {
                          const isComplaint = /^\[Complaint\]/i.test(m.message || '');
                          const cleanText = (m.message || '').replace(/^\[(Complaint|Enquiry)\]\s*/i, '');
                          return (
                            <div key={m.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                              <div className="flex items-center justify-between text-[11px]">
                                <span
                                  className={`uppercase font-bold px-2 py-0.5 rounded-md ${
                                    isComplaint
                                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                      : 'bg-sky-50 dark:bg-sky-950/60 text-[#132B67] dark:text-sky-300'
                                  }`}
                                >
                                  {isComplaint ? 'Complaint' : 'Enquiry'}
                                </span>
                                <span className="text-slate-500">{formatDate(m.createdAt)}</span>
                              </div>
                              <p className="text-xs text-slate-700 dark:text-slate-300 mt-1.5 whitespace-pre-wrap">
                                {cleanText}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Follow-Up History ({profileData.custFollowUps.length})
                    </h4>
                    {profileData.custFollowUps.length === 0 ? (
                      <p className="text-xs text-slate-500">No follow-ups recorded.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {profileData.custFollowUps.map((f) => {
                          const statusBadgeClass =
                            f.status === 'moved_to_customers'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : f.status === 'completed'
                              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                              : f.status === 'overdue' || f.status === 'due_today'
                              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
                          const statusLabel =
                            f.status === 'moved_to_customers'
                              ? 'Moved to Customers'
                              : f.status.replace(/_/g, ' ');
                          const conversations = f.conversations || [];
                          return (
                            <div
                              key={f.id}
                              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  {f.reason}
                                </span>
                                <span
                                  className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${statusBadgeClass}`}
                                >
                                  {statusLabel}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                <span>Due: {formatDate(f.dueDate)}</span>
                                {f.assignedToName && <span>Staff: {f.assignedToName}</span>}
                                {f.movedToCustomerAt && (
                                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                    Transferred {formatDate(f.movedToCustomerAt)}
                                    {f.movedToCustomerByName ? ` by ${f.movedToCustomerByName}` : ''}
                                  </span>
                                )}
                              </div>
                              {f.customerNotes && (
                                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                                  {f.customerNotes}
                                </p>
                              )}
                              {conversations.length > 0 && (
                                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Conversation Log ({conversations.length})
                                  </div>
                                  {conversations.map((c, idx) => (
                                    <div
                                      key={`${f.id}-conv-${idx}`}
                                      className="p-2 rounded-lg bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-[11px]"
                                    >
                                      <div className="flex items-center justify-between gap-2 text-slate-400">
                                        <span className="uppercase font-bold text-slate-600 dark:text-slate-300">
                                          {c.method.replace('_', ' ')} · {c.staffName}
                                        </span>
                                        <span>{formatDateTime(c.date)}</span>
                                      </div>
                                      {c.outcome && (
                                        <div className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">
                                          Outcome: {c.outcome}
                                        </div>
                                      )}
                                      <p className="text-slate-700 dark:text-slate-300 mt-1 whitespace-pre-wrap">
                                        {c.notes}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Linked Patient Dosage Follow-Up Plans */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Patient Dosage Follow-Up Plans ({profileData.custDosageFollowUps.length})
                    </h4>
                    {profileData.custDosageFollowUps.length === 0 ? (
                      <p className="text-xs text-slate-500">No patient dosage follow-up plans linked.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {profileData.custDosageFollowUps.map((d) => {
                          const allDone = (['day_10', 'day_20', 'day_30'] as const).every(
                            (k) => d.milestones?.[k]?.status === 'approved_sent' || d.milestones?.[k]?.status === 'dismissed'
                          );
                          return (
                            <div
                              key={d.id}
                              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="font-semibold text-slate-900 dark:text-white">
                                    {d.productName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Started: {formatDate(d.dosageDate)}
                                    {d.movedToCustomerAt
                                      ? ` · Linked ${formatDate(d.movedToCustomerAt)}`
                                      : ''}
                                  </div>
                                </div>
                                <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800">
                                  {allDone ? 'Completed' : 'Active'}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                                {(
                                  [
                                    { label: 'Day 10', m: d.milestones?.day_10 },
                                    { label: 'Day 20', m: d.milestones?.day_20 },
                                    { label: 'Day 30', m: d.milestones?.day_30 },
                                  ] as const
                                ).map(({ label, m }) => (
                                  <div
                                    key={label}
                                    className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800"
                                  >
                                    <div className="font-bold text-slate-700 dark:text-slate-200">{label}</div>
                                    <div className="text-[10px] text-slate-500">
                                      {m?.dueDate ? formatDate(m.dueDate) : '—'}
                                    </div>
                                    <div
                                      className={`text-[10px] font-semibold capitalize mt-0.5 ${
                                        m?.status === 'approved_sent'
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : m?.status === 'dismissed'
                                          ? 'text-slate-500'
                                          : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                    >
                                      {m?.status ? m.status.replace(/_/g, ' ') : 'pending'}
                                    </div>
                                  </div>
                                ))}
                              </div>
                              {d.notes && (
                                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                                  {d.notes}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Message History ({directMessages.length})
                    </h4>
                    {directMessages.length === 0 ? (
                      <p className="text-xs text-slate-500">No direct messages logged yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {directMessages.map((m) => (
                          <div key={m.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                            <div className="flex items-center justify-between text-[11px] text-slate-500">
                              <span className="uppercase font-bold">{m.channel} · {m.category.replace('_', ' ')}</span>
                              <span>{formatDate(m.createdAt)}</span>
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">{m.message}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
