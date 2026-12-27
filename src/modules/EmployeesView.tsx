import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  createStaffInvite,
  deleteEmployee,
  isStaffInviteExpired,
  replaceStaffInvite,
  revokeStaffInvite,
  updateEmployeePermissions,
} from '../lib/firestoreService';
import { formatDateTime, formatMoney } from '../lib/format';
import {
  STAFF_ROLE_LABELS,
  type AuditLog,
  type Employee,
  type Sale,
  type StaffInvite,
  type StaffPermissions,
  type StaffRole,
  type Tenant,
} from '../types/erp';

interface EmployeesViewProps {
  tenant: Tenant;
  employees: Employee[];
  invites: StaffInvite[];
  sales: Sale[];
  auditLogs: AuditLog[];
  canWrite: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

import { ROLE_PERMISSION_PRESETS } from '../lib/industryModules';

const PERMISSION_META: Array<{ key: keyof StaffPermissions; label: string; desc: string }> = [
  { key: 'canViewDashboard', label: 'Dashboard', desc: 'View shop/facility overview (buying costs & profit remain Owner-only)' },
  { key: 'canManageSales', label: 'Sales & POS', desc: 'Create sales, record payments, issue customer receipts' },
  { key: 'canManageOrders', label: 'Orders', desc: 'Process customer storefront orders & prescription workflow' },
  { key: 'canManageMarketplace', label: 'Marketplace', desc: 'View and toggle public product visibility' },
  { key: 'canManageInventory', label: 'Products & Stock', desc: 'Add/edit products, batches, expiry & stock movements' },
  { key: 'canManageExpenses', label: 'Expenses', desc: 'Record and edit daily operating expenses' },
  { key: 'canManageCustomers', label: 'Customers', desc: 'Register and update customer profiles' },
  { key: 'canManageSms', label: 'SMS Center', desc: 'Send customer reminders & SMS campaigns' },
  { key: 'canManageFollowUps', label: 'Follow-ups', desc: 'Manage dosage & customer care follow-up board' },
  { key: 'canManageDebts', label: 'Debts', desc: 'Track customer balances and record repayments' },
  { key: 'canManageSavings', label: 'Savings & Investment', desc: 'Record Akiba contributions & withdrawals' },
  { key: 'canManageSuppliers', label: 'Suppliers & Payables', desc: 'Manage supplier directory, POs & payables' },
  { key: 'canViewReports', label: 'Reports', desc: 'View sales & expense reports (no buying cost/profit for non-owners)' },
  { key: 'canManageTeam', label: 'Team View', desc: 'View team records (inviting/removing remains Owner-only)' },
  { key: 'canViewAuditTrail', label: 'Audit Trail', desc: 'Inspect immutable financial & clinical audit logs' },
  { key: 'canManageSettings', label: 'Facility Settings', desc: 'View facility configuration' },
  // Healthcare & Clinical Department Permissions
  { key: 'canManagePatients', label: 'Patients & Queue', desc: 'Register patients, issue patient cards, manage appointments & queue' },
  { key: 'canManageTriage', label: 'Nursing Triage & Vitals', desc: 'Record vitals, BMI, allergies & critical clinical flags' },
  { key: 'canManageConsultations', label: 'Doctor Consultations & EMR', desc: 'Write & finalize clinical notes, diagnoses, referrals & amendments' },
  { key: 'canManagePrescriptions', label: 'Prescriptions & Dispensing', desc: 'Issue/verify prescriptions & dispense batch-verified medicines' },
  { key: 'canManageLab', label: 'Laboratory', desc: 'Manage lab catalogue, sample receipt, results entry & verification' },
  { key: 'canManageDental', label: 'Dental Clinic & Odontogram', desc: 'Record 32-tooth FDI dental charts, dental procedures & plans' },
  { key: 'canManageRadiology', label: 'Radiology & Imaging', desc: 'Manage X-ray/Ultrasound requests, attachments & verified reports' },
  { key: 'canManageInpatient', label: 'Hospital Wards & Inpatient', desc: 'Manage admissions, wards/beds, nursing MAR & discharge workflow' },
  { key: 'canManageInsurance', label: 'Insurance & NHIF Claims', desc: 'Configure insurers, bill split calculator & claim reconciliation' },
  { key: 'canManageMedicalCatalogue', label: 'Medical Service Catalogue', desc: 'Manage medical service tariffs & departmental pricing' },
];

const ROLE_PRESETS: Record<StaffRole, StaffPermissions> = ROLE_PERMISSION_PRESETS;

export function EmployeesView({
  tenant,
  employees,
  invites,
  sales,
  auditLogs,
  canWrite,
  readOnlyReason,
  onRefresh,
}: EmployeesViewProps) {
  const [activeTab, setActiveTab] = useState<'accounts' | 'records'>('accounts');

  const defaultExpiryDate = () => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  };

  const branchOptions = useMemo(() => {
    const list = ['Main Shop', ...(Array.isArray(tenant.branches) ? tenant.branches.filter(Boolean) : [])];
    return Array.from(new Set(list));
  }, [tenant.branches]);

  // Invite Modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [invFullName, setInvFullName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invRole, setInvRole] = useState<StaffRole>('pharmacist');
  const [invBranchName, setInvBranchName] = useState('Main Shop');
  const [invExpiresAtDate, setInvExpiresAtDate] = useState(defaultExpiryDate);
  const [invPerms, setInvPerms] = useState<StaffPermissions>({ ...ROLE_PRESETS.pharmacist });
  const [createdInviteCode, setCreatedInviteCode] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inviteStatusFilter, setInviteStatusFilter] = useState<'all' | 'pending' | 'claimed' | 'expired' | 'revoked'>('all');

  // Edit Employee Modal
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<StaffRole>('pharmacist');
  const [editBranchName, setEditBranchName] = useState('Main Shop');
  const [editActive, setEditActive] = useState(true);
  const [editPerms, setEditPerms] = useState<StaffPermissions>({ ...ROLE_PRESETS.pharmacist });
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const maxStaff = tenant.maxStaffAccounts || 5;
  const activeStaffCount = employees.filter((e) => e.isActive).length;

  const tenantInvites = useMemo(
    () =>
      invites
        .filter((i) => i.tenantId === tenant.id)
        .map((inv) => {
          const expired = inv.status === 'pending' && isStaffInviteExpired(inv);
          const effectiveStatus: 'pending' | 'claimed' | 'revoked' | 'expired' = expired
            ? 'expired'
            : inv.status;
          return { ...inv, effectiveStatus };
        }),
    [invites, tenant.id]
  );

  const pendingInvites = useMemo(
    () => tenantInvites.filter((i) => i.effectiveStatus === 'pending'),
    [tenantInvites]
  );

  const filteredInvites = useMemo(() => {
    if (inviteStatusFilter === 'all') return tenantInvites;
    return tenantInvites.filter((i) => i.effectiveStatus === inviteStatusFilter);
  }, [tenantInvites, inviteStatusFilter]);

  const extractAllPermissions = (emp: Employee): StaffPermissions => ({
    canViewDashboard: emp.canViewDashboard ?? true,
    canManageSales: Boolean(emp.canManageSales),
    canManageOrders: emp.canManageOrders ?? Boolean(emp.canManageSales),
    canManageMarketplace: Boolean(emp.canManageMarketplace),
    canManageInventory: Boolean(emp.canManageInventory),
    canManageExpenses: Boolean(emp.canManageExpenses),
    canManageCustomers: Boolean(emp.canManageCustomers),
    canManageSms: Boolean(emp.canManageSms),
    canManageFollowUps: Boolean(emp.canManageFollowUps),
    canManageDebts: Boolean(emp.canManageDebts),
    canManageSavings: Boolean(emp.canManageSavings),
    canManageSuppliers: Boolean(emp.canManageSuppliers),
    canViewReports: Boolean(emp.canViewReports),
    canManageTeam: Boolean(emp.canManageTeam),
    canViewAuditTrail: Boolean(emp.canViewAuditTrail),
    canManageSettings: Boolean(emp.canManageSettings),
    canManagePatients: Boolean(emp.canManagePatients),
    canManageTriage: Boolean(emp.canManageTriage),
    canManageConsultations: Boolean(emp.canManageConsultations),
    canManageLab: Boolean(emp.canManageLab),
    canManageDental: Boolean(emp.canManageDental),
    canManageRadiology: Boolean(emp.canManageRadiology),
    canManagePrescriptions: Boolean(emp.canManagePrescriptions),
    canManageInpatient: Boolean(emp.canManageInpatient),
    canManageInsurance: Boolean(emp.canManageInsurance),
    canManageMedicalCatalogue: Boolean(emp.canManageMedicalCatalogue),
  });

  // Per-staff performance metrics for Team Records tab
  const staffPerformance = useMemo(() => {
    return employees.map((emp) => {
      const empSales = sales.filter((s) => s.status !== 'cancelled' && s.soldByUid === emp.userId);
      const revenue = empSales.reduce((acc, s) => acc + (s.totalAmount || 0), 0);
      const actionsCount = auditLogs.filter((l) => l.actorUid === emp.userId).length;
      const lastAction = auditLogs.find((l) => l.actorUid === emp.userId)?.createdAt || null;
      return {
        emp,
        salesCount: empSales.length,
        revenue,
        actionsCount,
        lastAction,
      };
    });
  }, [employees, sales, auditLogs]);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(code);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard may be restricted in iframe
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (activeStaffCount + pendingInvites.length >= maxStaff) {
      setBanner({
        type: 'error',
        text: `Staff account limit reached (${maxStaff} accounts on your current plan). Upgrade your subscription or revoke an unused invite.`,
      });
      return;
    }
    if (!invFullName.trim()) {
      setBanner({ type: 'error', text: 'Please enter the staff member name.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      const code = await createStaffInvite(tenant, {
        fullName: invFullName.trim(),
        email: invEmail.trim(),
        role: invRole,
        branchName: invBranchName || 'Main Shop',
        expiresAtDate: invExpiresAtDate,
        permissions: invPerms,
      });
      setCreatedInviteCode(code);
      setInvFullName('');
      setInvEmail('');
      setBanner({
        type: 'success',
        text: `Invite code ${code} created! Share it with the staff member to register or sign in and join ${tenant.name}.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create invite.' });
    } finally {
      setSaving(false);
    }
  };

  const handleReplaceInvite = async (inv: StaffInvite) => {
    if (!canWrite) return;
    setSaving(true);
    setBanner(null);
    try {
      const newCode = await replaceStaffInvite(tenant, inv, defaultExpiryDate());
      setCreatedInviteCode(newCode);
      setBanner({
        type: 'success',
        text: `Replacement invite code ${newCode} generated for ${inv.fullName}. Previous code ${inv.id} has been invalidated.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to replace invite.' });
    } finally {
      setSaving(false);
    }
  };

  const openEditEmployee = (emp: Employee) => {
    setEditingEmp(emp);
    setEditFullName(emp.fullName);
    setEditRole(emp.role);
    setEditBranchName(emp.branchName || 'Main Shop');
    setEditActive(emp.isActive);
    setEditPerms(extractAllPermissions(emp));
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !editingEmp) return;
    setSaving(true);
    setBanner(null);
    try {
      await updateEmployeePermissions(tenant.id, editingEmp.id, {
        fullName: editFullName.trim() || editingEmp.fullName,
        role: editRole,
        branchName: editBranchName || 'Main Shop',
        isActive: editActive,
        ...editPerms,
      });
      setEditingEmp(null);
      setBanner({ type: 'success', text: `Updated access permissions for ${editFullName.trim()}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update employee.' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSuspend = async (emp: Employee) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateEmployeePermissions(tenant.id, emp.id, {
        fullName: emp.fullName,
        role: emp.role,
        branchName: emp.branchName || 'Main Shop',
        isActive: !emp.isActive,
        ...extractAllPermissions(emp),
      });
      setBanner({
        type: 'success',
        text: emp.isActive
          ? `Suspended ${emp.fullName}. Their shop access is disabled immediately while all historical transactions remain intact.`
          : `Reactivated ${emp.fullName}.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Action failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveEmployee = async (emp: Employee) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await deleteEmployee(tenant.id, emp.id, emp.fullName);
      setConfirmRemoveId(null);
      setBanner({
        type: 'success',
        text: `Revoked staff access for ${emp.fullName}. All historical sales and audit logs created by them remain preserved.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to remove staff.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="ACCESS & PERMISSIONS"
        title="Team Management"
        subtitle="Manage staff invitations, 15 granular module permissions, and team activity records."
        icon={<Users className="w-4 h-4 text-white" />}
        meta={
          <div className="font-mono-num">
            Active seats: <strong className="text-white">{activeStaffCount} / {maxStaff}</strong>
          </div>
        }
        actions={
          canWrite ? (
            <button
              type="button"
              onClick={() => {
                setCreatedInviteCode(null);
                setInvRole('pharmacist');
                setInvPerms({ ...ROLE_PRESETS.pharmacist });
                setShowInviteModal(true);
              }}
              className="erp-btn-hero-primary"
            >
              <UserPlus className="w-4 h-4" />
              Invite Staff
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="Active Staff"
          value={`${activeStaffCount} / ${maxStaff}`}
          sub={`${employees.length} total staff accounts`}
          icon={<UserCheck className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Pending Invites"
          value={pendingInvites.length.toLocaleString()}
          sub="Awaiting staff sign-in"
          icon={<UserPlus className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="Team Sales Volume"
          value={formatMoney(
            staffPerformance.reduce((sum, r) => sum + r.revenue, 0),
            tenant.currency
          )}
          sub={`${staffPerformance.reduce((sum, r) => sum + r.salesCount, 0)} receipts recorded`}
          icon={<Wallet className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="Logged Team Actions"
          value={staffPerformance.reduce((sum, r) => sum + r.actionsCount, 0).toLocaleString()}
          sub="Tracked in immutable audit log"
          icon={<Shield className="w-5 h-5" />}
          tone="sky"
        />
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
          <button type="button" onClick={() => setBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('accounts')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl ${
            activeTab === 'accounts'
              ? 'bg-[#132B67] text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <Shield className="w-4 h-4" />
          Accounts & Permissions ({employees.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('records')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl ${
            activeTab === 'records'
              ? 'bg-[#132B67] text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <Users className="w-4 h-4" />
          Team Records
        </button>
      </div>

      {/* TAB 1: ACCOUNTS & PERMISSIONS */}
      {activeTab === 'accounts' && (
        <div className="space-y-6">
          {/* Active & Suspended Staff Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Registered Staff Accounts
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-3 px-3">Staff Member</th>
                    <th className="py-3 px-3">Role</th>
                    <th className="py-3 px-3">Enabled Modules</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {employees.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-0">
                        <ErpEmptyState
                          icon={<Users className="w-6 h-6" />}
                          title="No staff accounts linked yet"
                          description="Invite your pharmacist, cashier, or shop manager with tailored module permissions."
                        />
                      </td>
                    </tr>
                  ) : (
                    employees.map((emp) => {
                      const enabledCount = PERMISSION_META.filter((p) => Boolean(emp[p.key])).length;
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{emp.fullName}</div>
                            <div className="text-[11px] text-slate-500">{emp.email}</div>
                          </td>
                          <td className="py-3 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {STAFF_ROLE_LABELS[emp.role] || emp.role}
                          </td>
                          <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-400">
                            <span className="font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                              {enabledCount}
                            </span>{' '}
                            / {PERMISSION_META.length} modules
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md ${
                                emp.isActive
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {emp.isActive ? 'Active' : 'Suspended'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            {canWrite && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditEmployee(emp)}
                                  title="Edit permissions"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Permissions
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleToggleSuspend(emp)}
                                  title={emp.isActive ? 'Suspend access' : 'Reactivate access'}
                                  className="p-1.5 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg"
                                >
                                  {emp.isActive ? <UserMinus className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                                </button>
                                {confirmRemoveId === emp.id ? (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => handleRemoveEmployee(emp)}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 rounded-lg"
                                  >
                                    Confirm Remove
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveId(emp.id)}
                                    title="Remove staff access"
                                    className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                                  >
                                    <Trash2 className="w-4 h-4" />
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
            </div>
          </div>

          {/* All Staff Invitations (Pending, Accepted, Expired, Revoked) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Staff Invitations ({tenantInvites.length})
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Track pending, accepted, expired, and revoked invitation codes. Share codes so staff can register or sign in with an existing account.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(['all', 'pending', 'claimed', 'expired', 'revoked'] as const).map((statusKey) => {
                  const count =
                    statusKey === 'all'
                      ? tenantInvites.length
                      : tenantInvites.filter((i) => i.effectiveStatus === statusKey).length;
                  const label =
                    statusKey === 'all'
                      ? 'All'
                      : statusKey === 'claimed'
                        ? 'Accepted'
                        : statusKey.charAt(0).toUpperCase() + statusKey.slice(1);
                  return (
                    <button
                      key={statusKey}
                      type="button"
                      onClick={() => setInviteStatusFilter(statusKey)}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                        inviteStatusFilter === statusKey
                          ? 'bg-[#132B67] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {label} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredInvites.length === 0 ? (
              <p className="text-xs text-slate-500">No invitations matching this filter.</p>
            ) : (
              <div className="space-y-2.5">
                {filteredInvites.map((inv) => {
                  const statusStyles: Record<'pending' | 'claimed' | 'expired' | 'revoked', string> = {
                    pending: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
                    claimed: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
                    expired: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
                    revoked: 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
                  };
                  const statusLabel =
                    inv.effectiveStatus === 'claimed'
                      ? 'Accepted'
                      : inv.effectiveStatus.charAt(0).toUpperCase() + inv.effectiveStatus.slice(1);
                  return (
                    <div
                      key={inv.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">{inv.fullName}</span>
                          <span className="text-slate-500">
                            {inv.email ? `(${inv.email})` : '(Open code — any verified staff email)'}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusStyles[inv.effectiveStatus]}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>Role: <strong className="text-slate-700 dark:text-slate-200">{STAFF_ROLE_LABELS[inv.role] || inv.role}</strong></span>
                          <span>Branch: <strong className="text-slate-700 dark:text-slate-200">{inv.branchName || 'Main Shop'}</strong></span>
                          <span>
                            Code:{' '}
                            <strong className="font-mono-num text-[#132B67] dark:text-sky-300">{inv.id}</strong>
                          </span>
                          {inv.expiresAtIso && (
                            <span>Expires: {inv.expiresAtIso.slice(0, 10)}</span>
                          )}
                          {inv.effectiveStatus === 'claimed' && inv.claimedByEmail && (
                            <span className="text-emerald-700 dark:text-emerald-300">
                              Accepted by {inv.claimedByEmail}
                              {inv.claimedAtIso ? ` on ${inv.claimedAtIso.slice(0, 10)}` : ''}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {inv.effectiveStatus === 'pending' && (
                          <button
                            type="button"
                            onClick={() => handleCopyCode(inv.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
                          >
                            {copiedId === inv.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedId === inv.id ? 'Copied' : 'Copy Code'}
                          </button>
                        )}
                        {canWrite && inv.effectiveStatus !== 'claimed' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleReplaceInvite(inv)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Replacement Code
                          </button>
                        )}
                        {canWrite && inv.effectiveStatus === 'pending' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={async () => {
                              await revokeStaffInvite(inv.id, tenant.id);
                              await onRefresh();
                            }}
                            className="px-3 py-1.5 font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/50 rounded-lg"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: TEAM RECORDS */}
      {activeTab === 'records' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs overflow-x-auto">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            Staff Sales & Activity Summary
          </h3>
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-3 px-3">Staff Member</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3 text-right">Sales Recorded</th>
                <th className="py-3 px-3 text-right">Total Sales Volume</th>
                <th className="py-3 px-3 text-right">Logged Actions</th>
                <th className="py-3 px-3">Last Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {staffPerformance.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No staff performance records yet.
                  </td>
                </tr>
              ) : (
                staffPerformance.map((row) => (
                  <tr key={row.emp.id}>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{row.emp.fullName}</div>
                      <div className="text-[11px] text-slate-500">{row.emp.email}</div>
                    </td>
                    <td className="py-3 px-3 text-xs">{STAFF_ROLE_LABELS[row.emp.role] || row.emp.role}</td>
                    <td className="py-3 px-3 text-right font-mono-num font-semibold">{row.salesCount}</td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                      {formatMoney(row.revenue, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">{row.actionsCount}</td>
                    <td className="py-3 px-3 text-xs text-slate-500">{formatDateTime(row.lastAction)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Invite Staff Modal */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Invite Staff Member</h3>
              <button type="button" onClick={() => setShowInviteModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateInvite} className="p-6 space-y-4">
              {createdInviteCode && (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2">
                  <div className="font-bold text-emerald-800 dark:text-emerald-200">
                    Invitation Created! Share this code with your staff member:
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-700">
                    <span className="font-mono-num font-extrabold text-sm text-[#132B67] dark:text-sky-300">
                      {createdInviteCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyCode(createdInviteCode)}
                      className="px-3 py-1 text-xs font-semibold text-white bg-[#132B67] rounded-lg"
                    >
                      {copiedId === createdInviteCode ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full name *
                  </label>
                  <input
                    type="text"
                    required
                    value={invFullName}
                    onChange={(e) => setInvFullName(e.target.value)}
                    placeholder="e.g. Neema Juma"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Staff email (optional — leave blank for code-only)
                  </label>
                  <input
                    type="email"
                    value={invEmail}
                    onChange={(e) => setInvEmail(e.target.value)}
                    placeholder="staff@email.com (optional)"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Role preset *
                  </label>
                  <select
                    value={invRole}
                    onChange={(e) => {
                      const r = e.target.value as StaffRole;
                      setInvRole(r);
                      setInvPerms({ ...ROLE_PRESETS[r] });
                    }}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {(Object.keys(STAFF_ROLE_LABELS) as StaffRole[]).map((r) => (
                      <option key={r} value={r}>
                        {STAFF_ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="w-3 h-3" />
                        Shop / Branch
                      </span>
                    </label>
                    <select
                      value={invBranchName}
                      onChange={(e) => setInvBranchName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      {branchOptions.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        Expires on *
                      </span>
                    </label>
                    <input
                      type="date"
                      required
                      min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                      value={invExpiresAtDate}
                      onChange={(e) => setInvExpiresAtDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Granular Module Permissions (15 Controls)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PERMISSION_META.map((perm) => (
                    <label
                      key={perm.key}
                      className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(invPerms[perm.key])}
                        onChange={(e) => {
                          setInvRole('custom');
                          setInvPerms((prev) => ({ ...prev, [perm.key]: e.target.checked }));
                        }}
                        className="mt-0.5 rounded text-[#132B67]"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">{perm.label}</div>
                        <div className="text-[10px] text-slate-500 leading-tight">{perm.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {saving ? 'Generating...' : 'Generate Invite Code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Employee Permissions Modal */}
      {editingEmp && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Edit Permissions — {editingEmp.fullName}
              </h3>
              <button type="button" onClick={() => setEditingEmp(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEmployee} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full name
                  </label>
                  <input
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Role preset
                  </label>
                  <select
                    value={editRole}
                    onChange={(e) => {
                      const r = e.target.value as StaffRole;
                      setEditRole(r);
                      if (r !== 'custom') setEditPerms({ ...ROLE_PRESETS[r] });
                    }}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {(Object.keys(STAFF_ROLE_LABELS) as StaffRole[]).map((r) => (
                      <option key={r} value={r}>
                        {STAFF_ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Shop / Branch
                  </label>
                  <select
                    value={editBranchName}
                    onChange={(e) => setEditBranchName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    {branchOptions.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="rounded text-[#132B67]"
                />
                Account active (uncheck to suspend staff access immediately)
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PERMISSION_META.map((perm) => (
                  <label
                    key={perm.key}
                    className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(editPerms[perm.key])}
                      onChange={(e) => {
                        setEditRole('custom');
                        setEditPerms((prev) => ({ ...prev, [perm.key]: e.target.checked }));
                      }}
                      className="mt-0.5 rounded text-[#132B67]"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">{perm.label}</div>
                      <div className="text-[10px] text-slate-500 leading-tight">{perm.desc}</div>
                    </div>
                  </label>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingEmp(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
