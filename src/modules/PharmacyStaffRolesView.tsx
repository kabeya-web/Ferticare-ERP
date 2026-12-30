import React, { useMemo, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  Activity,
  Ban,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { safeFetchJson } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';
import { formatDateTime, formatMoney } from '../lib/format';
import {
  createStaffInvite,
  revokeStaffInvite,
} from '../lib/firestoreService';
import {
  DEFAULT_PHARMACY_ROLE_PRESETS,
  derivePharmacyPermissionsFromLegacy,
  mapPharmacyPermissionsToCoarse,
  PHARMACY_PERMISSION_CATEGORIES,
  resolvePharmacyPermissions,
  type PharmacyCustomRole,
  type PharmacyGranularPermissions,
} from '../lib/pharmacyPermissions';
import { computePharmacyProfitReport } from '../lib/pharmacyProfitEngine';
import {
  savePharmacyWorkflowSettings,
  updatePharmacyEmployee,
} from '../lib/pharmacyService';
import type {
  AuditLog,
  Employee,
  Expense,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  StaffInvite,
  StaffRole,
  Tenant,
  TenantSettings,
} from '../types/erp';

interface PharmacyStaffRolesViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  employees: Employee[];
  invites: StaffInvite[];
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  auditLogs: AuditLog[];
  isOwnerOrAdmin: boolean;
  permissions: PharmacyGranularPermissions;
  onRefresh: () => Promise<void>;
}

type StaffTab = 'employees' | 'roles' | 'performance' | 'office_pos';

export const PharmacyStaffRolesView: React.FC<PharmacyStaffRolesViewProps> = ({
  tenant,
  settings,
  employees,
  invites,
  sales,
  saleFinancials,
  expenses,
  products,
  productCosts,
  auditLogs,
  isOwnerOrAdmin,
  permissions,
  onRefresh,
}) => {
  const { pick } = useLanguage();
  const cur = tenant.currency || 'TZS';

  const [tab, setTab] = useState<StaffTab>('employees');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const canManageStaff = Boolean(
    isOwnerOrAdmin ||
      permissions.registerEmployees ||
      permissions.editEmployees ||
      permissions.managePermissions
  );
  const canSuspendStaff = Boolean(isOwnerOrAdmin || permissions.activateDeactivateEmployees);
  const canManageRoles = Boolean(
    isOwnerOrAdmin || permissions.assignRoles || permissions.managePermissions
  );
  const canViewProfit = Boolean(isOwnerOrAdmin || permissions.viewProfit || permissions.viewProfitReports);

  const customRoles: PharmacyCustomRole[] = useMemo(
    () =>
      (settings?.pharmacyCustomRoles || []).map((r) => ({
        ...r,
        permissions: {
          ...DEFAULT_PHARMACY_ROLE_PRESETS[0].permissions,
          ...(r.permissions as Partial<PharmacyGranularPermissions>),
        },
      })),
    [settings?.pharmacyCustomRoles]
  );

  const allRoles = useMemo(
    () => [...DEFAULT_PHARMACY_ROLE_PRESETS, ...customRoles],
    [customRoles]
  );

  // Invite Modal State
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [invFullName, setInvFullName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invPhone, setInvPhone] = useState('');
  const [invUsername, setInvUsername] = useState('');
  const [invBranch, setInvBranch] = useState('Main Pharmacy');
  const [invRoleId, setInvRoleId] = useState<string>(DEFAULT_PHARMACY_ROLE_PRESETS[0].id);
  const [invAutoApprove, setInvAutoApprove] = useState(false);
  const [invExpiresDate, setInvExpiresDate] = useState('');
  const [invPerms, setInvPerms] = useState<PharmacyGranularPermissions>({
    ...DEFAULT_PHARMACY_ROLE_PRESETS[0].permissions,
  });
  const [createdInviteCode, setCreatedInviteCode] = useState<string | null>(null);

  // Edit Employee Modal State
  const [editEmp, setEditEmp] = useState<Employee | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editRoleId, setEditRoleId] = useState('');
  const [editAutoApprove, setEditAutoApprove] = useState(false);
  const [editPerms, setEditPerms] = useState<PharmacyGranularPermissions>(
    derivePharmacyPermissionsFromLegacy({ role: 'cashier' })
  );

  // Custom Role Builder State
  const [editingRole, setEditingRole] = useState<PharmacyCustomRole | null>(null);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [roleBase, setRoleBase] = useState<StaffRole>('custom');
  const [roleRequiresApproval, setRoleRequiresApproval] = useState(true);
  const [rolePerms, setRolePerms] = useState<PharmacyGranularPermissions>(
    derivePharmacyPermissionsFromLegacy({ role: 'cashier' })
  );

  // Suspend Modal State
  const [suspendTarget, setSuspendTarget] = useState<Employee | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  // Office POS Shared Password State (Owner/Admin only)
  const [officePassword, setOfficePassword] = useState('');
  const [officePasswordConfirm, setOfficePasswordConfirm] = useState('');
  const [officeBusy, setOfficeBusy] = useState(false);

  // Activity filter
  const [activityFilterUid, setActivityFilterUid] = useState<string>('all');

  const profitReport = useMemo(
    () =>
      computePharmacyProfitReport({
        sales,
        saleFinancials,
        expenses,
        products,
        productCosts,
        fromDate: '2000-01-01',
        toDate: '2099-12-31',
      }),
    [sales, saleFinancials, expenses, products, productCosts]
  );

  const filteredLogs = useMemo(() => {
    if (activityFilterUid === 'all') return auditLogs.slice(0, 80);
    return auditLogs.filter((l) => l.actorUid === activityFilterUid).slice(0, 80);
  }, [auditLogs, activityFilterUid]);

  const applyRolePresetToInvite = (roleId: string) => {
    setInvRoleId(roleId);
    const found = allRoles.find((r) => r.id === roleId);
    if (found) {
      setInvPerms({ ...found.permissions });
    }
  };

  const applyRolePresetToEdit = (roleId: string) => {
    setEditRoleId(roleId);
    const found = allRoles.find((r) => r.id === roleId);
    if (found) {
      setEditPerms({ ...found.permissions });
    }
  };

  const openEditEmployee = (emp: Employee) => {
    setEditEmp(emp);
    setEditName(emp.fullName || '');
    setEditPhone(emp.phone || '');
    setEditUsername(emp.username || '');
    setEditBranch(emp.branchName || 'Main Pharmacy');
    setEditRoleId(emp.customRoleId || `preset_${emp.role}`);
    setEditAutoApprove(Boolean(emp.autoApproveSales));
    setEditPerms(
      resolvePharmacyPermissions({
        isOwnerOrAdmin: false,
        employee: { ...emp, isActive: true, status: 'active' },
        customRoles,
      })
    );
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invFullName.trim() || !invEmail.trim()) {
      setFeedback({ type: 'err', text: 'Full name and email address are required.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const selectedRole = allRoles.find((r) => r.id === invRoleId);
      const coarse = mapPharmacyPermissionsToCoarse(invPerms);
      const code = await createStaffInvite(tenant, {
        email: invEmail.trim(),
        fullName: invFullName.trim(),
        role: selectedRole?.baseRole || 'custom',
        branchName: invBranch.trim() || 'Main Pharmacy',
        expiresAtDate: invExpiresDate || undefined,
        permissions: coarse,
        pharmacyPermissions: { ...invPerms },
        customRoleId: selectedRole?.id || invRoleId,
        customRoleName: selectedRole?.name || 'Custom Pharmacy Staff',
        autoApproveSales: invAutoApprove,
        phone: invPhone.trim() || undefined,
        username: invUsername.trim() || undefined,
      });
      setCreatedInviteCode(code);
      setFeedback({
        type: 'ok',
        text: `Staff invite ${code} created for ${invFullName.trim()}. Share this code with them to activate their account.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create staff invite.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEmployee = async () => {
    if (!editEmp) return;
    setBusy(true);
    setFeedback(null);
    try {
      const selectedRole = allRoles.find((r) => r.id === editRoleId);
      await updatePharmacyEmployee(tenant.id, editEmp.id, {
        fullName: editName.trim() || editEmp.fullName,
        phone: editPhone.trim(),
        username: editUsername.trim(),
        branchName: editBranch.trim() || 'Main Pharmacy',
        role: selectedRole?.baseRole || editEmp.role,
        customRoleId: selectedRole?.id || editRoleId,
        customRoleName: selectedRole?.name || editEmp.customRoleName || editEmp.role,
        autoApproveSales: editAutoApprove,
        pharmacyPermissions: editPerms,
      });
      setEditEmp(null);
      setFeedback({
        type: 'ok',
        text: `Updated ${editName.trim() || editEmp.fullName}'s profile and granular permissions.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update employee.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendPasswordReset = async (emp: Employee) => {
    if (!emp.email) return;
    setBusy(true);
    setFeedback(null);
    try {
      await sendPasswordResetEmail(auth, emp.email);
      setFeedback({
        type: 'ok',
        text: `Password reset email sent to ${emp.email}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send password reset email.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEmployeeStatus = async (emp: Employee, nextStatus: 'active' | 'inactive' | 'suspended', reason = '') => {
    setBusy(true);
    setFeedback(null);
    try {
      await updatePharmacyEmployee(tenant.id, emp.id, {
        status: nextStatus,
        isActive: nextStatus === 'active',
        suspendedReason: nextStatus === 'suspended' ? reason : '',
      });
      setSuspendTarget(null);
      setSuspendReason('');
      setFeedback({
        type: 'ok',
        text: `${emp.fullName}'s account status changed to ${nextStatus.toUpperCase()}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update account status.',
      });
    } finally {
      setBusy(false);
    }
  };

  const openNewRoleModal = () => {
    setEditingRole(null);
    setRoleName('');
    setRoleDesc('');
    setRoleBase('custom');
    setRoleRequiresApproval(true);
    setRolePerms(derivePharmacyPermissionsFromLegacy({ role: 'cashier' }));
    setShowRoleModal(true);
  };

  const openEditRoleModal = (role: PharmacyCustomRole) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleDesc(role.description || '');
    setRoleBase(role.baseRole || 'custom');
    setRoleRequiresApproval(role.requiresSaleApproval !== false);
    setRolePerms({ ...role.permissions });
    setShowRoleModal(true);
  };

  const handleSaveCustomRole = async () => {
    if (!roleName.trim()) {
      setFeedback({ type: 'err', text: 'Role name is required.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const roleObj: PharmacyCustomRole = {
        id: editingRole?.id || `role_${Date.now().toString(36)}`,
        name: roleName.trim(),
        description: roleDesc.trim(),
        baseRole: roleBase,
        isSystemPreset: false,
        requiresSaleApproval: roleRequiresApproval,
        permissions: { ...rolePerms },
      };
      const nextList = editingRole
        ? customRoles.map((r) => (r.id === editingRole.id ? roleObj : r))
        : [...customRoles, roleObj];
      await savePharmacyWorkflowSettings(tenant.id, settings, {
        pharmacyCustomRoles: nextList,
      });
      setShowRoleModal(false);
      setFeedback({ type: 'ok', text: `Custom role "${roleObj.name}" saved.` });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save custom role.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustomRole = async (roleId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const nextList = customRoles.filter((r) => r.id !== roleId);
      await savePharmacyWorkflowSettings(tenant.id, settings, {
        pharmacyCustomRoles: nextList,
      });
      setFeedback({ type: 'ok', text: 'Custom role deleted.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to delete role.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfigureOfficePos = async (enabled: boolean) => {
    const user = auth.currentUser;
    if (!user) return;
    if (enabled) {
      if (officePassword.trim().length < 6) {
        setFeedback({ type: 'err', text: 'Office POS password must be at least 6 characters.' });
        return;
      }
      if (officePassword !== officePasswordConfirm) {
        setFeedback({ type: 'err', text: 'Passwords do not match.' });
        return;
      }
    }
    setOfficeBusy(true);
    setFeedback(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ ok?: boolean; enabled?: boolean; error?: string }>(
        '/api/pharmacy/office-pos/configure',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            enabled,
            password: enabled ? officePassword : '',
          }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || res.data?.error || 'Failed to update Office POS password.' });
        return;
      }
      setOfficePassword('');
      setOfficePasswordConfirm('');
      setFeedback({
        type: 'ok',
        text: enabled
          ? 'Shared Office POS password saved & encrypted server-side. Restricted POS mode is now enabled.'
          : 'Shared Office POS password revoked and disabled.',
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setOfficeBusy(false);
    }
  };

  const renderPermissionMatrix = (
    value: PharmacyGranularPermissions,
    onChange: (next: PharmacyGranularPermissions) => void
  ) => (
    <div className="space-y-3 max-h-[46vh] overflow-y-auto pr-1">
      {PHARMACY_PERMISSION_CATEGORIES.map((cat) => {
        const enabledCount = cat.permissions.filter((i) => value[i.key]).length;
        const allEnabled = enabledCount === cat.permissions.length;
        return (
          <div
            key={cat.code}
            className="border border-slate-200 dark:border-slate-700 rounded-xl p-3 bg-slate-50/50 dark:bg-slate-800/30"
          >
            <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200 dark:border-slate-700">
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Category {cat.code}: {cat.title}
                </div>
                <div className="text-[10px] text-slate-500">
                  {enabledCount} / {cat.permissions.length} enabled
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = { ...value };
                  for (const item of cat.permissions) next[item.key] = !allEnabled;
                  onChange(next);
                }}
                className="text-[11px] font-semibold text-[#0F265C] dark:text-sky-400 hover:underline"
              >
                {allEnabled ? 'Uncheck All' : 'Check All'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {cat.permissions.map((item) => (
                <label
                  key={item.key}
                  className={`flex items-start gap-2 p-1.5 rounded-lg text-[11px] cursor-pointer hover:bg-white dark:hover:bg-slate-800 ${
                    item.sensitive ? 'border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/30 dark:bg-amber-950/10' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(value[item.key])}
                    onChange={(e) => onChange({ ...value, [item.key]: e.target.checked })}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
                    {item.sensitive && (
                      <span className="ml-1 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-400">
                        Sensitive
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-5 animate-erp-in">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-400">
            <Users className="w-3.5 h-3.5" />
            {pick('Usimamizi wa Wafanyakazi wa Famasi', 'Pharmacy Staff, Roles & Granular Access Control')}
          </div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white mt-0.5">
            {pick('Wafanyakazi, Majukumu Maalum (A–H) & Office POS', 'Staff Management, 8-Category Permissions & Office POS')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {pick(
              'Dhibiti ruhusa 61 zinazojitegemea kwa kila mfanyakazi au jukumu, tuma kiungo cha kubadili nenosiri, na weka nenosiri la POS la pamoja.',
              'Configure 61 independent permissions across Categories A–H per role or individual employee, manage account status, and configure restricted Office POS.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1">
            {(
              [
                ['employees', pick('Wafanyakazi', 'Employees'), Users],
                ['roles', pick('Majukumu (A–H)', 'Roles & Perms'), Shield],
                ['performance', pick('Utendaji & Kumbukumbu', 'Activity & Sales'), Activity],
                ...(isOwnerOrAdmin ? ([['office_pos', 'Office POS', KeyRound]] as const) : []),
              ] as Array<[StaffTab, string, React.ComponentType<{ className?: string }>]>
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
                  tab === id ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>
          {canManageStaff && (
            <button
              type="button"
              onClick={() => {
                setCreatedInviteCode(null);
                setInvFullName('');
                setInvEmail('');
                setInvPhone('');
                setInvUsername('');
                applyRolePresetToInvite(DEFAULT_PHARMACY_ROLE_PRESETS[0].id);
                setShowInviteModal(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {pick('Sajili Mfanyakazi', 'Invite Employee')}
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: EMPLOYEES & PENDING INVITES */}
      {tab === 'employees' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {pick('Wafanyakazi wa Famasi', 'Registered Pharmacy Staff')} ({employees.length})
            </h2>
            {employees.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No pharmacy employees registered yet. Click "Invite Employee" to register your first team member with custom permissions.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                      <th className="py-2 pr-3 font-semibold">Employee</th>
                      <th className="py-2 px-3 font-semibold">Role & Auto-Approve</th>
                      <th className="py-2 px-3 font-semibold">Status</th>
                      <th className="py-2 px-3 font-semibold">Key Permissions</th>
                      <th className="py-2 pl-3 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {employees.map((emp) => {
                      const status = emp.status || (emp.isActive ? 'active' : 'inactive');
                      const resolved = resolvePharmacyPermissions({
                        isOwnerOrAdmin: false,
                        employee: { ...emp, isActive: true, status: 'active' },
                        customRoles,
                      });
                      const grantedCount = Object.values(resolved).filter(Boolean).length;
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 pr-3">
                            <div className="font-bold text-slate-900 dark:text-white">{emp.fullName}</div>
                            <div className="text-[11px] text-slate-500">
                              {emp.email} {emp.phone ? `· ${emp.phone}` : ''}
                            </div>
                            {emp.username && (
                              <div className="text-[10px] text-slate-400">@{emp.username} · {emp.branchName || 'Main Pharmacy'}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {emp.customRoleName || emp.role.replace('_', ' ')}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {emp.autoApproveSales ? 'Auto-approve enabled' : 'Sales require approval'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                                status === 'active'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : status === 'suspended'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {status}
                            </span>
                            {emp.suspendedReason && (
                              <div className="text-[10px] text-rose-600 mt-0.5 max-w-[160px] truncate">
                                {emp.suspendedReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                              {grantedCount} / 61 flags active
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {[
                                resolved.approveSales && 'Approver',
                                resolved.viewProfit && 'Profit',
                                resolved.viewPurchaseCosts && 'Costs',
                                resolved.sendBulkSms && 'Bulk SMS',
                              ]
                                .filter(Boolean)
                                .join(' · ') || 'Standard POS / Operations'}
                            </div>
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {canManageStaff && (
                                <button
                                  type="button"
                                  onClick={() => openEditEmployee(emp)}
                                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit & Perms
                                </button>
                              )}
                              {canManageStaff && emp.email && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleSendPasswordReset(emp)}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  title="Send Password Reset Email"
                                >
                                  <Mail className="w-3.5 h-3.5 text-sky-600" />
                                </button>
                              )}
                              {canSuspendStaff && (
                                status === 'active' ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setSuspendTarget(emp);
                                      setSuspendReason('');
                                    }}
                                    className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50"
                                    title="Suspend / Deactivate Employee"
                                  >
                                    <Ban className="w-3.5 h-3.5 text-rose-600" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleEmployeeStatus(emp, 'active')}
                                    className="p-1.5 rounded-lg border border-emerald-200 hover:bg-emerald-50"
                                    title="Reactivate Employee"
                                  >
                                    <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                  </button>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Pending Staff Invites */}
          {invites.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Mialiko ya Wafanyakazi', 'Staff Invitations')} ({invites.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {invites.map((inv) => (
                  <div
                    key={inv.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 text-xs">
                      <div className="font-bold text-slate-900 dark:text-white truncate">{inv.fullName}</div>
                      <div className="text-slate-500 truncate">{inv.email}</div>
                      <div className="text-[11px] mt-0.5">
                        <span className="font-mono font-bold text-[#0F265C] dark:text-sky-400">{inv.id}</span>
                        {' · '}
                        <span>{inv.customRoleName || inv.role}</span>
                        {' · '}
                        <span className="uppercase font-semibold">{inv.status}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(inv.id);
                          setFeedback({ type: 'ok', text: `Invite code ${inv.id} copied to clipboard.` });
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100"
                        title="Copy Invite Code"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {inv.status === 'pending' && canManageStaff && (
                        <button
                          type="button"
                          onClick={async () => {
                            await revokeStaffInvite(inv.id);
                            await onRefresh();
                          }}
                          className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600"
                          title="Revoke Invite"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CUSTOM ROLES & PERMISSIONS (CATEGORIES A–H) */}
      {tab === 'roles' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Majukumu ya Famasi (6 Chaguo-msingi + Maalum)', 'Pharmacy Role Templates & Custom Roles')}
              </h2>
              <p className="text-xs text-slate-500">
                Each role toggles any of the 61 independent permissions across Categories A through H.
              </p>
            </div>
            {canManageRoles && (
              <button
                type="button"
                onClick={openNewRoleModal}
                className="px-3.5 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Custom Role
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {allRoles.map((role) => {
              const count = Object.values(role.permissions).filter(Boolean).length;
              return (
                <div
                  key={role.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">{role.name}</span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                          role.isSystemPreset
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            : 'bg-violet-100 text-violet-800'
                        }`}
                      >
                        {role.isSystemPreset ? 'Built-in' : 'Custom'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">{role.description}</p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
                      <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 font-semibold">
                        {count} / 61 permissions
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
                        {role.requiresSaleApproval ? 'Requires Sale Approval' : 'Can Auto-Approve'}
                      </span>
                      {role.permissions.viewProfit && (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold">
                          Profit Access
                        </span>
                      )}
                    </div>
                  </div>
                  {!role.isSystemPreset && canManageRoles && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => openEditRoleModal(role)}
                        className="text-xs font-semibold text-[#0F265C] dark:text-sky-400 hover:underline"
                      >
                        Edit Role
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomRole(role.id)}
                        className="text-xs font-semibold text-rose-600 hover:underline"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: EMPLOYEE PERFORMANCE & ACTIVITY LOGS */}
      {tab === 'performance' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {pick('Utendaji wa Mauzo kwa Kila Mfanyakazi', 'Sales Performance Per Employee')}
            </h2>
            {profitReport.employeePerformance.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No employee sales recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                      <th className="py-2 pr-3 font-semibold">Employee</th>
                      <th className="py-2 px-3 text-right font-semibold">Confirmed Sales</th>
                      <th className="py-2 px-3 text-right font-semibold">Pending</th>
                      <th className="py-2 px-3 text-right font-semibold">Rejected</th>
                      <th className="py-2 px-3 text-right font-semibold">Confirmed Revenue</th>
                      {canViewProfit && <th className="py-2 px-3 text-right font-semibold">Confirmed Profit</th>}
                      <th className="py-2 pl-3 text-right font-semibold">Avg Sale</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {profitReport.employeePerformance.map((row) => (
                      <tr key={row.employeeUid}>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-white">{row.employeeName}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400 font-bold">
                          {row.confirmedCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-amber-600">{row.pendingCount}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-rose-600">{row.rejectedCount}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold">
                          {formatMoney(row.confirmedRevenue, cur)}
                        </td>
                        {canViewProfit && (
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(row.confirmedProfit, cur)}
                          </td>
                        )}
                        <td className="py-2.5 pl-3 text-right font-mono text-slate-500">
                          {formatMoney(row.averageSaleValue, cur)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Kumbukumbu za Matukio ya Wafanyakazi', 'Employee Activity Audit Trail')}
              </h2>
              <select
                value={activityFilterUid}
                onChange={(e) => setActivityFilterUid(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="all">All Staff & Owner</option>
                {employees.map((e) => (
                  <option key={e.userId} value={e.userId}>
                    {e.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto text-xs">
              {filteredLogs.length === 0 ? (
                <p className="py-6 text-center text-slate-400">No activity logs recorded yet.</p>
              ) : (
                filteredLogs.map((log) => (
                  <div key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 mr-2">
                        {log.action}
                      </span>
                      <span className="text-slate-800 dark:text-slate-200">{log.summary}</span>
                      <div className="text-[10px] text-slate-400 mt-0.5">Actor: {log.actorEmail || log.actorUid}</div>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">{formatDateTime(log.createdAt)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SHARED OFFICE ACCESS PASSWORD (RESTRICTED POS MODE — OWNER ONLY) */}
      {tab === 'office_pos' && isOwnerOrAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#0F265C] dark:text-sky-400" />
                Optional Shared Office Access Password (Restricted Counter POS Mode)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Individual employee accounts remain the primary authentication method. Enable this optional shared password ONLY for a dedicated counter POS terminal.
              </p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold shrink-0 ${
                settings?.pharmacyOfficePosEnabled
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {settings?.pharmacyOfficePosEnabled ? 'ENABLED' : 'DISABLED'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800">
              <div className="font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                Server-Verified Hashing
              </div>
              <p className="text-emerald-800/80 dark:text-emerald-300/80 mt-1">
                Hashed with cryptographic scrypt + random salt and encrypted with AES-256-GCM on the server. Never exposed to the browser.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
              <div className="font-bold text-amber-900 dark:text-amber-300">Strict POS-Only Scope</div>
              <p className="text-amber-800/80 dark:text-amber-300/80 mt-1">
                Never grants Shop Owner/Admin access, never exposes purchase costs, profits, expenses, staff management, or SMS settings.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800">
              <div className="font-bold text-sky-900 dark:text-sky-300">Mandatory Operator Attribution</div>
              <p className="text-sky-800/80 dark:text-sky-300/80 mt-1">
                Every sale recorded in Office POS mode requires selecting/identifying the serving employee and ALWAYS routes to Pending Approval.
              </p>
            </div>
          </div>

          <div className="max-w-md space-y-3">
            <div>
              <label className="block text-xs font-semibold mb-1">
                {settings?.pharmacyOfficePosEnabled ? 'New / Rotated Office POS Password' : 'Set Office POS Password'} (min 6 chars)
              </label>
              <input
                type="password"
                value={officePassword}
                onChange={(e) => setOfficePassword(e.target.value)}
                placeholder="Enter strong counter POS password"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Confirm Office POS Password</label>
              <input
                type="password"
                value={officePasswordConfirm}
                onChange={(e) => setOfficePasswordConfirm(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={officeBusy}
                onClick={() => handleConfigureOfficePos(true)}
                className="px-4 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {settings?.pharmacyOfficePosEnabled ? 'Rotate Password' : 'Enable & Save Password'}
              </button>
              {settings?.pharmacyOfficePosEnabled && (
                <button
                  type="button"
                  disabled={officeBusy}
                  onClick={() => handleConfigureOfficePos(false)}
                  className="px-4 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold"
                >
                  Revoke & Disable Office POS
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* INVITE EMPLOYEE MODAL */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateInvite}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Invite Pharmacy Employee & Assign Granular Permissions
              </h3>
              <button type="button" onClick={() => setShowInviteModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdInviteCode ? (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 space-y-3 text-xs">
                <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300 text-sm">
                  <CheckCircle2 className="w-5 h-5" />
                  Invitation Ready!
                </div>
                <p className="text-slate-700 dark:text-slate-300">
                  Share this invite code with <strong>{invFullName}</strong> ({invEmail}). When they sign up or sign in as Staff and enter this code, their Pharmacy permissions activate automatically.
                </p>
                <div className="flex items-center gap-2">
                  <code className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 font-mono text-sm font-bold">
                    {createdInviteCode}
                  </code>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(createdInviteCode)}
                    className="px-3 py-2 rounded-lg bg-[#0F265C] text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Code
                  </button>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(false)}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">Full Name *</label>
                    <input
                      required
                      value={invFullName}
                      onChange={(e) => setInvFullName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Email Address *</label>
                    <input
                      required
                      type="email"
                      value={invEmail}
                      onChange={(e) => setInvEmail(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Phone Number</label>
                    <input
                      value={invPhone}
                      onChange={(e) => setInvPhone(e.target.value)}
                      placeholder="07XXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Username / Staff ID</label>
                    <input
                      value={invUsername}
                      onChange={(e) => setInvUsername(e.target.value)}
                      placeholder="e.g. aisha.pharm"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Pharmacy Role Preset</label>
                    <select
                      value={invRoleId}
                      onChange={(e) => applyRolePresetToInvite(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {allRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Invite Expiry Date</label>
                    <input
                      type="date"
                      value={invExpiresDate}
                      onChange={(e) => setInvExpiresDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <input
                    type="checkbox"
                    checked={invAutoApprove}
                    onChange={(e) => setInvAutoApprove(e.target.checked)}
                  />
                  <span>Allow this employee to make auto-approved sales (when policy allows selected employees)</span>
                </label>

                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white mb-2">
                    Customize Individual Permissions (Categories A–H)
                  </div>
                  {renderPermissionMatrix(invPerms, setInvPerms)}
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-5 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] text-white text-xs font-bold"
                  >
                    {busy ? 'Creating Invite...' : 'Create Staff Invite'}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}

      {/* EDIT EMPLOYEE & GRANULAR PERMISSIONS MODAL */}
      {editEmp && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Edit Employee & Granular Permissions · {editEmp.fullName}
              </h3>
              <button type="button" onClick={() => setEditEmp(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Full Name</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Phone</label>
                <input
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Username</label>
                <input
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Branch</label>
                <input
                  value={editBranch}
                  onChange={(e) => setEditBranch(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Apply Role Template (Overwrites Checkboxes Below)</label>
                <select
                  value={editRoleId}
                  onChange={(e) => applyRolePresetToEdit(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {allRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <input
                type="checkbox"
                checked={editAutoApprove}
                onChange={(e) => setEditAutoApprove(e.target.checked)}
              />
              <span>Allow auto-approved sales for this employee</span>
            </label>

            {renderPermissionMatrix(editPerms, setEditPerms)}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditEmp(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveEmployee}
                className="px-5 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] text-white text-xs font-bold"
              >
                {busy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT CUSTOM ROLE MODAL */}
      {showRoleModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingRole ? `Edit Custom Role: ${editingRole.name}` : 'Create Pharmacy Custom Role'}
              </h3>
              <button type="button" onClick={() => setShowRoleModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Role Name *</label>
                <input
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="e.g. Night Shift Dispenser"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Base Role Category</label>
                <select
                  value={roleBase}
                  onChange={(e) => setRoleBase(e.target.value as StaffRole)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="custom">Custom</option>
                  <option value="cashier">Cashier</option>
                  <option value="pharmacist">Pharmacist</option>
                  <option value="inventory_clerk">Inventory Clerk</option>
                  <option value="accountant">Accountant</option>
                  <option value="manager">Manager</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Description</label>
                <input
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                  placeholder="Short role responsibility summary"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <input
                type="checkbox"
                checked={roleRequiresApproval}
                onChange={(e) => setRoleRequiresApproval(e.target.checked)}
              />
              <span>Sales created by employees in this role require approval by default</span>
            </label>

            {renderPermissionMatrix(rolePerms, setRolePerms)}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowRoleModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveCustomRole}
                className="px-5 py-2 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] text-white text-xs font-bold"
              >
                {busy ? 'Saving...' : 'Save Custom Role'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUSPEND / DEACTIVATE MODAL */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-rose-700 dark:text-rose-400">
              Deactivate or Suspend · {suspendTarget.fullName}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Suspended or inactive staff are immediately blocked from accessing Pharmacy modules, POS, and Firestore data.
            </p>
            <input
              type="text"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Optional reason (e.g. On leave / Shift ended)"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleEmployeeStatus(suspendTarget, 'inactive', suspendReason)}
                className="px-3.5 py-2 rounded-xl bg-slate-700 text-white text-xs font-bold"
              >
                Deactivate
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleEmployeeStatus(suspendTarget, 'suspended', suspendReason)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold"
              >
                Suspend Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
