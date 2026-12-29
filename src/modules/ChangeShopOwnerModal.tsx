import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  changeShopOwnerAdmin,
  type ChangeShopOwnerResult,
} from '../lib/firestoreService';
import { normalizeLoginPhone } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import {
  BUSINESS_TYPE_LABELS,
  type Tenant,
  type UserProfile,
} from '../types/erp';

interface ChangeShopOwnerModalProps {
  tenant: Tenant;
  users: UserProfile[];
  onClose: () => void;
  onRefreshUsers: () => Promise<void>;
  onSuccess: (result: ChangeShopOwnerResult) => Promise<void> | void;
}

export const ChangeShopOwnerModal: React.FC<ChangeShopOwnerModalProps> = ({
  tenant,
  users,
  onClose,
  onRefreshUsers,
  onSuccess,
}) => {
  const { firebaseUser, canApproveOwnershipTransfers } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUid, setSelectedUid] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshingUsers, setRefreshingUsers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ChangeShopOwnerResult | null>(null);

  const usersByUid = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users) {
      map.set(u.uid || u.id, u);
    }
    return map;
  }, [users]);

  const currentOwner = usersByUid.get(tenant.ownerId) || null;
  const currentOwnerEmail = currentOwner?.email || tenant.ownerEmail || '';

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const normQueryPhone = normalizeLoginPhone(searchQuery);
    return users
      .filter((u) => {
        const email = (u.email || '').trim().toLowerCase();
        if (!email) return false;
        if (!q) return true;
        const userNormPhone = normalizeLoginPhone(u.phone || '');
        return (
          email.includes(q) ||
          (u.displayName || '').toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q) ||
          Boolean(normQueryPhone && userNormPhone && userNormPhone.includes(normQueryPhone)) ||
          (u.uid || u.id).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aIsCurrent = (a.uid || a.id) === tenant.ownerId ? 1 : 0;
        const bIsCurrent = (b.uid || b.id) === tenant.ownerId ? 1 : 0;
        if (aIsCurrent !== bIsCurrent) return aIsCurrent - bIsCurrent;
        return (a.email || '').localeCompare(b.email || '');
      });
  }, [users, searchQuery, tenant.ownerId]);

  const selectedUser = selectedUid ? usersByUid.get(selectedUid) || null : null;

  const handleRefreshUsers = async () => {
    setRefreshingUsers(true);
    setError(null);
    try {
      await onRefreshUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh registered users.');
    } finally {
      setRefreshingUsers(false);
    }
  };

  const handleConfirmChange = async () => {
    if (busy || !selectedUser) return;
    if (!canApproveOwnershipTransfers) {
      setError(
        `Only the verified System Admin account (mzakiruramadhan95@gmail.com) can approve or execute shop ownership transfers. Current signed-in account: ${firebaseUser?.email || 'unknown'} (UID: ${firebaseUser?.uid || 'none'}).`
      );
      return;
    }
    if (!confirmed) {
      setError('Please tick the confirmation checkbox before reassigning shop ownership.');
      return;
    }
    const targetUid = selectedUser.uid || selectedUser.id;
    if (targetUid === tenant.ownerId) {
      setError('Please select a different registered user than the current shop owner.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await changeShopOwnerAdmin(tenant.id, targetUid);
      setResult(res);
      await onSuccess(res);
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Failed to change shop owner. Please check permissions and retry.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-6 shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#0F265C] dark:text-white inline-flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-emerald-600" />
              Change Shop Owner
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Directly reassign ownership of an existing shop to another registered user.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Shop & Current Owner Summary */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Existing Shop (Preserved)
            </div>
            <div className="font-bold text-slate-900 dark:text-white mt-0.5">{tenant.name}</div>
            <div className="text-[11px] text-slate-500">
              {BUSINESS_TYPE_LABELS[tenant.businessType] || tenant.businessType} · ID:{' '}
              <code className="font-mono-num text-slate-700 dark:text-slate-300">{tenant.id}</code>
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Current Shop Owner
            </div>
            <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
              {currentOwner?.displayName || tenant.ownerName || 'Not set'}
            </div>
            <div className="text-[11px] text-slate-500 break-all">
              {currentOwnerEmail || tenant.ownerId}
              {currentOwner?.role === 'super_admin' && (
                <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                  System Admin
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Error Alert (always visible inside modal) */}
        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2"
          >
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1 break-words">
              <div className="font-bold">Unable to Change Shop Owner</div>
              <p className="mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {/* Success & Live Verification State */}
        {result ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100 space-y-2 text-xs">
              <div className="font-bold text-sm flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                Shop Ownership Reassigned Successfully
              </div>
              <p>{result.verificationSummary}</p>
              <ul className="list-disc pl-5 space-y-1 text-[11px]">
                <li>
                  Shop ID preserved: <code className="font-mono-num font-semibold">{result.tenantId}</code>
                </li>
                <li>
                  New Shop Owner: <strong>{result.newOwnerEmail}</strong> (UID:{' '}
                  <code className="font-mono-num">{result.newOwnerUid}</code> · Role:{' '}
                  <span className="font-semibold">{result.newOwnerRole}</span>)
                </li>
                <li>
                  Previous Owner ({result.previousOwnerEmail || result.previousOwnerUid}): Shop Owner privileges removed for this shop
                  {result.previousOwnerPreservedAsAdmin ? ' (System Admin privileges preserved).' : '.'}
                </li>
                <li>
                  Live Access Verification:{' '}
                  <strong className={result.verified ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700'}>
                    {result.verified ? 'Confirmed in Firestore' : 'Check shop row'}
                  </strong>
                </li>
              </ul>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Searchable Registered Users List */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Select New Owner from Existing Registered Users ({filteredUsers.length})
                </label>
                <button
                  type="button"
                  disabled={busy || refreshingUsers}
                  onClick={handleRefreshUsers}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded-lg hover:bg-sky-100 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingUsers ? 'animate-spin' : ''}`} />
                  Refresh Users
                </button>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  disabled={busy}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search registered users by email address, name, phone, or UID..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/25"
                />
              </div>

              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900">
                {filteredUsers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No registered users match &ldquo;{searchQuery}&rdquo;. Ask the new owner to sign in or register first, then click Refresh Users.
                  </div>
                ) : (
                  filteredUsers.map((u) => {
                    const uid = u.uid || u.id;
                    const isCurrentOwner = uid === tenant.ownerId;
                    const isSelected = uid === selectedUid;
                    return (
                      <button
                        key={uid}
                        type="button"
                        disabled={busy || isCurrentOwner}
                        onClick={() => {
                          setSelectedUid(uid);
                          setConfirmed(false);
                          setError(null);
                        }}
                        className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                          isCurrentOwner
                            ? 'bg-slate-50 dark:bg-slate-800/40 opacity-60 cursor-not-allowed'
                            : isSelected
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 ring-1 ring-inset ring-emerald-400'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white truncate">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{u.email}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {u.displayName || 'Unnamed User'}
                            {u.phone ? ` · ${u.phone}` : ''} · UID:{' '}
                            <span className="font-mono-num">{uid}</span>
                          </div>
                        </div>
                        <div className="shrink-0 flex items-center gap-1.5">
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {u.role.replace('_', ' ')}
                          </span>
                          {isCurrentOwner ? (
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800">
                              Current Owner
                            </span>
                          ) : isSelected ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : null}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Confirmation Summary */}
            {selectedUser && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-100 space-y-2 text-xs">
                  <div className="font-bold flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Confirm reassigning <strong>{tenant.name}</strong> to{' '}
                      <strong>{selectedUser.email}</strong>
                    </span>
                  </div>
                  <ul className="list-disc pl-5 text-[11px] space-y-1">
                    <li>
                      Original Shop ID <code className="font-mono-num font-semibold">{tenant.id}</code> and ALL existing products, sales, expenses, customers, debts, staff, reports, SMS settings, and subscription data stay 100% intact. No duplicate shop is created.
                    </li>
                    <li>
                      New Owner: <strong>{selectedUser.email}</strong> (UID:{' '}
                      <code className="font-mono-num">{selectedUser.uid || selectedUser.id}</code>) will receive full <strong>Shop Owner</strong> permissions (not System Admin privileges).
                    </li>
                    <li>
                      Previous Owner (<strong>{currentOwnerEmail || tenant.ownerName}</strong>): Shop Owner privileges for this shop will be removed
                      {currentOwner?.role === 'super_admin'
                        ? ', while System Admin privileges remain intact.'
                        : '.'}
                    </li>
                  </ul>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={busy}
                    onChange={(e) => {
                      setConfirmed(e.target.checked);
                      setError(null);
                    }}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span className="text-slate-700 dark:text-slate-200">
                    I confirm transferring ownership of <strong>{tenant.name}</strong> ({tenant.id}) to{' '}
                    <strong>{selectedUser.email}</strong>.
                  </span>
                </label>
              </div>
            )}

            {/* Footer Buttons */}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !selectedUser || !confirmed || !canApproveOwnershipTransfers}
                onClick={handleConfirmChange}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                {busy ? 'Reassigning Owner...' : 'Confirm & Change Shop Owner'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
