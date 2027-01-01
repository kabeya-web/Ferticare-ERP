import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Link2,
  Mail,
  MessageSquare,
  Phone,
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
  assignExistingUserToShop,
  createStaffDirectly,
  createStaffInvite,
  deleteEmployee,
  isStaffInviteExpired,
  replaceStaffInvite,
  revokeStaffInvite,
  sendStaffInviteSms,
  triggerStaffPasswordReset,
  updateEmployeePermissions,
  type AuthorizedShopSummary,
  type DirectStaffCreateResult,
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
  ownedShops?: AuthorizedShopSummary[];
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
  ownedShops = [],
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

  const assignableShops = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    map.set(tenant.id, { id: tenant.id, name: tenant.name });
    for (const s of ownedShops) {
      if (s.shopStatus !== 'archived') {
        map.set(s.tenantId, { id: s.tenantId, name: s.name });
      }
    }
    return Array.from(map.values());
  }, [tenant.id, tenant.name, ownedShops]);

  // Unified Add Staff Modal (3 Onboarding Modes: Direct Account, Assign Existing User, Email/SMS Invite Link)
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [onboardMode, setOnboardMode] = useState<'direct' | 'existing' | 'invite'>('direct');
  const [targetShopId, setTargetShopId] = useState<string>(tenant.id);
  const [invFullName, setInvFullName] = useState('');
  const [invPhone, setInvPhone] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invJobTitle, setInvJobTitle] = useState('');
  const [invRole, setInvRole] = useState<StaffRole>('salesperson');
  const [invBranchName, setInvBranchName] = useState('Main Shop');
  const [invExpiresAtDate, setInvExpiresAtDate] = useState(defaultExpiryDate);
  const [invPerms, setInvPerms] = useState<StaffPermissions>({ ...ROLE_PRESETS.salesperson });
  const [directTempPassword, setDirectTempPassword] = useState('');
  const [directIsActive, setDirectIsActive] = useState(true);
  const [directSendResetEmail, setDirectSendResetEmail] = useState(true);
  const [directSendWelcomeSms, setDirectSendWelcomeSms] = useState(false);
  const [directResult, setDirectResult] = useState<DirectStaffCreateResult | null>(null);
  const [existingIdentifier, setExistingIdentifier] = useState('');
  const [createdInviteCode, setCreatedInviteCode] = useState<string | null>(null);
  const [inviteSmsPhone, setInviteSmsPhone] = useState('');
  const [sendingInviteSms, setSendingInviteSms] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inviteStatusFilter, setInviteStatusFilter] = useState<'all' | 'pending' | 'claimed' | 'expired' | 'revoked'>('all');

  // Edit Employee Modal
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<StaffRole>('salesperson');
  const [editBranchName, setEditBranchName] = useState('Main Shop');
  const [editActive, setEditActive] = useState(true);
  const [editPerms, setEditPerms] = useState<StaffPermissions>({ ...ROLE_PRESETS.salesperson });
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [resettingEmpId, setResettingEmpId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const buildActivationLink = (code: string) => {
    if (typeof window === 'undefined') return `/?invite=${encodeURIComponent(code)}`;
    return `${window.location.origin}/?invite=${encodeURIComponent(code)}`;
  };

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

  const handleCreateDirectStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!invFullName.trim()) {
      setBanner({ type: 'error', text: 'Please enter the staff member full name.' });
      return;
    }
    if (!invPhone.trim() && !invEmail.trim()) {
      setBanner({ type: 'error', text: 'Enter either a phone number or an email address for the staff member.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    setDirectResult(null);
    try {
      const res = await createStaffDirectly({
        tenantId: targetShopId || tenant.id,
        fullName: invFullName.trim(),
        phone: invPhone.trim() || undefined,
        email: invEmail.trim() || undefined,
        jobTitle: invJobTitle.trim() || undefined,
        branchName: invBranchName || 'Main Shop',
        role: invRole,
        isActive: directIsActive,
        temporaryPassword: directTempPassword.trim() || undefined,
        permissions: invPerms,
        sendResetEmail: directSendResetEmail,
        sendWelcomeSms: directSendWelcomeSms,
      });
      setDirectResult(res);
      setInvFullName('');
      setInvPhone('');
      setInvEmail('');
      setInvJobTitle('');
      setDirectTempPassword('');
      setBanner({ type: 'success', text: res.message });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create staff account.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAssignExistingUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!existingIdentifier.trim()) {
      setBanner({ type: 'error', text: 'Enter the staff member phone number or registered email.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const res = await assignExistingUserToShop({
        tenantId: targetShopId || tenant.id,
        identifier: existingIdentifier.trim(),
        fullName: invFullName.trim() || undefined,
        jobTitle: invJobTitle.trim() || undefined,
        branchName: invBranchName || 'Main Shop',
        role: invRole,
        permissions: invPerms,
        ownedShopIds: assignableShops.map((s) => s.id),
      });
      if (!res.success && res.requiresActivationLink) {
        setOnboardMode('invite');
        if (existingIdentifier.includes('@')) {
          setInvEmail(existingIdentifier.trim());
        } else {
          setInviteSmsPhone(existingIdentifier.trim());
        }
        setBanner({ type: 'error', text: res.message });
        return;
      }
      setExistingIdentifier('');
      setInvFullName('');
      setInvJobTitle('');
      setShowInviteModal(false);
      setBanner({ type: 'success', text: res.message });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to assign existing user.' });
    } finally {
      setSaving(false);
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
      if (inviteSmsPhone.trim()) {
        try {
          await sendStaffInviteSms({
            tenantId: tenant.id,
            phone: inviteSmsPhone.trim(),
            staffName: invFullName.trim(),
            inviteCode: code,
            activationUrl: buildActivationLink(code),
            roleLabel: STAFF_ROLE_LABELS[invRole] || invRole,
          });
          setBanner({
            type: 'success',
            text: `Activation link & SMS sent to ${inviteSmsPhone.trim()} (Code: ${code}).`,
          });
        } catch (smsErr) {
          setBanner({
            type: 'success',
            text: `Invite link & code ${code} created! (SMS note: ${smsErr instanceof Error ? smsErr.message : 'SMS gateway not configured — copy the activation link below.'})`,
          });
        }
      } else {
        setBanner({
          type: 'success',
          text: `Activation link & invite code ${code} created! Share via Email, SMS, or copy the link below.`,
        });
      }
      setInvFullName('');
      setInvEmail('');
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create invite.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSendInviteSmsLater = async (inv: StaffInvite, phoneInput: string) => {
    if (!phoneInput.trim()) return;
    setSendingInviteSms(true);
    setBanner(null);
    try {
      const res = await sendStaffInviteSms({
        tenantId: tenant.id,
        phone: phoneInput.trim(),
        staffName: inv.fullName,
        inviteCode: inv.id,
        activationUrl: buildActivationLink(inv.id),
        roleLabel: STAFF_ROLE_LABELS[inv.role] || inv.role,
      });
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to send SMS.' });
    } finally {
      setSendingInviteSms(false);
    }
  };

  const handleTriggerPasswordReset = async (emp: Employee) => {
    if (!canWrite) return;
    setResettingEmpId(emp.id);
    setBanner(null);
    try {
      const res = await triggerStaffPasswordReset(tenant.id, emp.id);
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Password reset failed.' });
    } finally {
      setResettingEmpId(null);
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
        subtitle="Add staff directly, assign existing users across shops, send Email/SMS activation links, and enforce granular permissions."
        icon={<Users className="w-4 h-4 text-white" />}
        meta={
          <div className="font-mono-num">
            Active seats: <strong className="text-white">{activeStaffCount} / {maxStaff}</strong>
          </div>
        }
        actions={
          canWrite ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setOnboardMode('direct');
                  setTargetShopId(tenant.id);
                  setDirectResult(null);
                  setCreatedInviteCode(null);
                  setInvRole('salesperson');
                  setInvPerms({ ...ROLE_PRESETS.salesperson });
                  setShowInviteModal(true);
                }}
                className="erp-btn-hero-primary"
              >
                <UserPlus className="w-4 h-4" />
                Add Staff
              </button>
              <button
                type="button"
                onClick={() => {
                  setOnboardMode('existing');
                  setTargetShopId(tenant.id);
                  setDirectResult(null);
                  setCreatedInviteCode(null);
                  setInvRole('salesperson');
                  setInvPerms({ ...ROLE_PRESETS.salesperson });
                  setShowInviteModal(true);
                }}
                className="erp-btn-hero-secondary"
              >
                <Users className="w-4 h-4" />
                Assign Existing
              </button>
            </div>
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
                            <div className="text-[11px] text-slate-500">
                              {emp.email}
                              {emp.phone ? ` · ${emp.phone}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                            <div>{STAFF_ROLE_LABELS[emp.role] || emp.role}</div>
                            {emp.customRoleName && (
                              <div className="text-[10px] font-normal text-slate-500">{emp.customRoleName}</div>
                            )}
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
                                  disabled={resettingEmpId === emp.id}
                                  onClick={() => handleTriggerPasswordReset(emp)}
                                  title="Send password reset email"
                                  className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                                >
                                  <KeyRound className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleToggleSuspend(emp)}
                                  title={emp.isActive ? 'Deactivate / suspend access' : 'Reactivate access'}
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
                                    Confirm Revoke
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveId(emp.id)}
                                    title="Revoke staff access"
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
                          <>
                            <button
                              type="button"
                              onClick={() => handleCopyCode(buildActivationLink(inv.id))}
                              className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg"
                            >
                              {copiedId === buildActivationLink(inv.id) ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Link2 className="w-3.5 h-3.5" />
                              )}
                              {copiedId === buildActivationLink(inv.id) ? 'Link Copied' : 'Copy Link'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyCode(inv.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
                            >
                              {copiedId === inv.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                              {copiedId === inv.id ? 'Copied' : 'Copy Code'}
                            </button>
                          </>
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

      {/* Unified Add / Onboard Staff Modal (3 Flexible Methods) */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Add & Onboard Staff Member</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Create a staff account directly, assign an existing FERTICARE user, or send an Email/SMS activation link.
                </p>
              </div>
              <button type="button" onClick={() => setShowInviteModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 3 Onboarding Mode Switcher */}
            <div className="px-6 pt-4">
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => { setOnboardMode('direct'); setDirectResult(null); setCreatedInviteCode(null); }}
                  className={`py-2 px-2.5 rounded-lg font-semibold transition ${
                    onboardMode === 'direct'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Add Staff Directly
                </button>
                <button
                  type="button"
                  onClick={() => { setOnboardMode('existing'); setDirectResult(null); setCreatedInviteCode(null); }}
                  className={`py-2 px-2.5 rounded-lg font-semibold transition ${
                    onboardMode === 'existing'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Assign Existing User
                </button>
                <button
                  type="button"
                  onClick={() => { setOnboardMode('invite'); setDirectResult(null); setCreatedInviteCode(null); }}
                  className={`py-2 px-2.5 rounded-lg font-semibold transition ${
                    onboardMode === 'invite'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  Email / SMS Link
                </button>
              </div>
            </div>

            <form
              onSubmit={
                onboardMode === 'direct'
                  ? handleCreateDirectStaff
                  : onboardMode === 'existing'
                    ? handleAssignExistingUser
                    : handleCreateInvite
              }
              className="p-6 space-y-4"
            >
              {/* Direct Account Created One-Time Credentials Card */}
              {directResult && (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2">
                  <div className="font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Staff Account Created! Share these login credentials securely:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white dark:bg-slate-900 p-3 rounded-lg border border-emerald-200 dark:border-emerald-700 font-mono-num">
                    <div>
                      <div className="text-[10px] uppercase text-slate-500 font-sans">Login Email / Phone</div>
                      <div className="font-bold text-slate-900 dark:text-white break-all">
                        {directResult.loginPhone || directResult.loginEmail}
                      </div>
                      {directResult.loginPhone && !directResult.loginEmail.endsWith('@ferticare-staff.local') && (
                        <div className="text-[11px] text-slate-500">{directResult.loginEmail}</div>
                      )}
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-slate-500 font-sans">Temporary Password</div>
                      <div className="font-bold text-[#132B67] dark:text-sky-300">{directResult.temporaryPassword}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-emerald-800 dark:text-emerald-300">
                    {directResult.emailVerificationSent && <span>Verification email sent.</span>}
                    {directResult.passwordResetEmailSent && <span>Password reset link emailed.</span>}
                    {directResult.welcomeSmsSent && <span>Welcome SMS delivered via NextSMS.</span>}
                    {directResult.welcomeSmsError && (
                      <span className="text-amber-700 dark:text-amber-300">SMS note: {directResult.welcomeSmsError}</span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyCode(
                          `FERTICARE ERP Staff Login\nShop: ${tenant.name}\nLogin: ${directResult.loginPhone || directResult.loginEmail}\nTemp Password: ${directResult.temporaryPassword}\nURL: ${window.location.origin}`
                        )
                      }
                      className="ml-auto px-2.5 py-1 bg-[#132B67] text-white rounded-md font-semibold"
                    >
                      Copy Credentials
                    </button>
                  </div>
                </div>
              )}

              {/* Invite Activation Link Card */}
              {createdInviteCode && (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2.5">
                  <div className="font-bold text-emerald-800 dark:text-emerald-200">
                    Activation Link &amp; Invite Code Ready!
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-700">
                    <span className="font-mono-num text-[11px] text-[#132B67] dark:text-sky-300 break-all">
                      {buildActivationLink(createdInviteCode)}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyCode(buildActivationLink(createdInviteCode))}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-[#132B67] rounded-lg"
                      >
                        {copiedId === buildActivationLink(createdInviteCode) ? 'Copied Link!' : 'Copy Link'}
                      </button>
                      <a
                        href={`mailto:${encodeURIComponent(invEmail || '')}?subject=${encodeURIComponent(
                          `Invitation to join ${tenant.name} on FERTICARE ERP`
                        )}&body=${encodeURIComponent(
                          `Hello,\n\nYou have been invited to join ${tenant.name} on FERTICARE ERP.\n\nOpen this activation link: ${buildActivationLink(createdInviteCode)}\nInvite Code: ${createdInviteCode}\n`
                        )}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#132B67] bg-sky-50 border border-sky-200 rounded-lg"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email
                      </a>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="tel"
                      value={inviteSmsPhone}
                      onChange={(e) => setInviteSmsPhone(e.target.value)}
                      placeholder="Send via SMS: 0712345678"
                      className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-700 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={sendingInviteSms || !inviteSmsPhone.trim()}
                      onClick={() =>
                        handleSendInviteSmsLater(
                          { id: createdInviteCode, fullName: invFullName || 'Staff Member', role: invRole } as StaffInvite,
                          inviteSmsPhone
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      {sendingInviteSms ? 'Sending...' : 'Send SMS Link'}
                    </button>
                  </div>
                </div>
              )}

              {/* MODE 1: ADD STAFF DIRECTLY */}
              {onboardMode === 'direct' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Full Name *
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
                        <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" /> Phone Number *</span>
                      </label>
                      <input
                        type="tel"
                        value={invPhone}
                        onChange={(e) => setInvPhone(e.target.value)}
                        placeholder="0712 345 678 or +255712345678"
                        className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Email Address (recommended for password reset)
                      </label>
                      <input
                        type="email"
                        value={invEmail}
                        onChange={(e) => setInvEmail(e.target.value)}
                        placeholder="staff@shop.com"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Job Title / Position
                      </label>
                      <input
                        type="text"
                        value={invJobTitle}
                        onChange={(e) => setInvJobTitle(e.target.value)}
                        placeholder="e.g. Senior Salesperson, Store Manager"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Assigned Shop
                      </label>
                      <select
                        value={targetShopId}
                        onChange={(e) => setTargetShopId(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      >
                        {assignableShops.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Role Preset *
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
                          <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Temporary Password (leave blank to auto-generate)
                      </label>
                      <input
                        type="text"
                        minLength={6}
                        value={directTempPassword}
                        onChange={(e) => setDirectTempPassword(e.target.value)}
                        placeholder="Auto-generated strong password"
                        className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Account Status
                      </label>
                      <select
                        value={directIsActive ? 'active' : 'inactive'}
                        onChange={(e) => setDirectIsActive(e.target.value === 'active')}
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      >
                        <option value="active">Active (Immediate Access)</option>
                        <option value="inactive">Inactive (Activate Later)</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={directSendResetEmail}
                        onChange={(e) => setDirectSendResetEmail(e.target.checked)}
                        className="rounded text-[#132B67]"
                      />
                      Send password setup link to email
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={directSendWelcomeSms}
                        onChange={(e) => setDirectSendWelcomeSms(e.target.checked)}
                        className="rounded text-[#132B67]"
                      />
                      Send login details via SMS (NextSMS)
                    </label>
                  </div>
                </div>
              )}

              {/* MODE 2: ASSIGN EXISTING REGISTERED USER */}
              {onboardMode === 'existing' && (
                <div className="space-y-3.5">
                  <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
                    Assign an existing registered FERTICARE user (e.g. a staff member from another shop or someone who already registered) directly to any of your shops without creating a duplicate account. They will automatically be able to switch between authorized shops.
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Registered Phone Number or Email *
                      </label>
                      <input
                        type="text"
                        required
                        value={existingIdentifier}
                        onChange={(e) => setExistingIdentifier(e.target.value)}
                        placeholder="e.g. 0712345678 or staff@email.com"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Assigned Shop *
                      </label>
                      <select
                        value={targetShopId}
                        onChange={(e) => setTargetShopId(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      >
                        {assignableShops.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Role Preset *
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
                          <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Display Name (optional override)
                      </label>
                      <input
                        type="text"
                        value={invFullName}
                        onChange={(e) => setInvFullName(e.target.value)}
                        placeholder="Leave blank to keep user's profile name"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Job Title (optional)
                      </label>
                      <input
                        type="text"
                        value={invJobTitle}
                        onChange={(e) => setInvJobTitle(e.target.value)}
                        placeholder="e.g. Branch Cashier"
                        className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* MODE 3: EMAIL & SMS ACTIVATION LINK / INVITE CODE */}
              {onboardMode === 'invite' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Full Name *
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
                      Staff Email (optional — restricts link to this email)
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
                      Send SMS Activation Link To (optional)
                    </label>
                    <input
                      type="tel"
                      value={inviteSmsPhone}
                      onChange={(e) => setInviteSmsPhone(e.target.value)}
                      placeholder="0712 345 678 (auto-sends SMS via NextSMS)"
                      className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Role Preset *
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
                        <option key={r} value={r}>{STAFF_ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      <span className="inline-flex items-center gap-1"><Building2 className="w-3 h-3" /> Shop / Branch</span>
                    </label>
                    <select
                      value={invBranchName}
                      onChange={(e) => setInvBranchName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      {branchOptions.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      <span className="inline-flex items-center gap-1"><Calendar className="w-3 h-3" /> Expires on *</span>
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
              )}

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Granular Module Permissions (Buying Costs &amp; Overall Profit Remain Owner-Only)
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
                  {saving
                    ? 'Processing...'
                    : onboardMode === 'direct'
                      ? 'Create Staff Account'
                      : onboardMode === 'existing'
                        ? 'Assign User to Shop'
                        : 'Generate Activation Link'}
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
