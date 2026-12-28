import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  Phone,
  Search,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  approveOwnershipTransferAdmin,
  rejectOwnershipTransferAdmin,
} from '../lib/firestoreService';
import { formatDateTime } from '../lib/format';
import {
  BUSINESS_TYPE_LABELS,
  type OwnershipTransferRequest,
  type OwnershipTransferStatus,
  type Tenant,
  type UserProfile,
} from '../types/erp';

interface OwnershipTransfersPanelProps {
  requests: OwnershipTransferRequest[];
  tenants: Tenant[];
  users: UserProfile[];
  onRefreshAll: () => Promise<void>;
  onBanner: (banner: { type: 'success' | 'error'; text: string }) => void;
}

function normalizeNameKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const OwnershipTransfersPanel: React.FC<OwnershipTransfersPanelProps> = ({
  requests,
  tenants,
  users,
  onRefreshAll,
  onBanner,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | OwnershipTransferStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [busy, setBusy] = useState(false);

  // Modals
  const [detailReq, setDetailReq] = useState<OwnershipTransferRequest | null>(null);
  const [approveReq, setApproveReq] = useState<OwnershipTransferRequest | null>(null);
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [approveConfirmed, setApproveConfirmed] = useState(false);
  const [rejectReq, setRejectReq] = useState<OwnershipTransferRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const usersByUid = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users) map.set(u.uid || u.id, u);
    return map;
  }, [users]);

  const tenantsById = useMemo(() => {
    const map = new Map<string, Tenant>();
    for (const t of tenants) map.set(t.id, t);
    return map;
  }, [tenants]);

  const findBestMatchingTenant = (req: OwnershipTransferRequest): Tenant | null => {
    if (req.matchedTenantId && tenantsById.has(req.matchedTenantId)) {
      return tenantsById.get(req.matchedTenantId) || null;
    }
    const targetNorm = req.normalizedShopName || normalizeNameKey(req.requestedShopName);
    const exact = tenants.find((t) => normalizeNameKey(t.name) === targetNorm);
    if (exact) return exact;
    const partial = tenants.find((t) => normalizeNameKey(t.name).includes(targetNorm) || targetNorm.includes(normalizeNameKey(t.name)));
    return partial || null;
  };

  const filteredRequests = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.requestedShopName.toLowerCase().includes(q) ||
        (r.matchedTenantName || '').toLowerCase().includes(q) ||
        r.requestedFullName.toLowerCase().includes(q) ||
        r.requestedByEmail.toLowerCase().includes(q) ||
        r.requestedByUid.toLowerCase().includes(q) ||
        r.contactPhone.toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, searchTerm]);

  const counts = useMemo(
    () => ({
      all: requests.length,
      pending: requests.filter((r) => r.status === 'pending').length,
      approved: requests.filter((r) => r.status === 'approved').length,
      rejected: requests.filter((r) => r.status === 'rejected').length,
      cancelled: requests.filter((r) => r.status === 'cancelled').length,
    }),
    [requests]
  );

  const openApproveModal = (req: OwnershipTransferRequest) => {
    const matched = findBestMatchingTenant(req);
    setSelectedTenantId(matched?.id || '');
    setApproveConfirmed(false);
    setApproveReq(req);
  };

  const handleConfirmApprove = async () => {
    if (!approveReq || !selectedTenantId) return;
    setBusy(true);
    try {
      const result = await approveOwnershipTransferAdmin(approveReq.id, selectedTenantId);
      setApproveReq(null);
      setApproveConfirmed(false);
      onBanner({
        type: 'success',
        text: `Ownership of "${result.tenantName}" transferred to ${result.newOwnerEmail} with all existing shop data preserved.${
          result.previousOwnerPreservedAsAdmin ? ' Previous owner System Admin access remained intact.' : ''
        }`,
      });
      await onRefreshAll();
    } catch (err) {
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Ownership transfer approval failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectReq || rejectionReason.trim().length < 3) return;
    setBusy(true);
    try {
      await rejectOwnershipTransferAdmin(rejectReq.id, rejectionReason.trim());
      setRejectReq(null);
      setRejectionReason('');
      onBanner({
        type: 'success',
        text: `Rejected ownership transfer request for "${rejectReq.requestedShopName}".`,
      });
      await onRefreshAll();
    } catch (err) {
      onBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reject ownership transfer request.',
      });
    } finally {
      setBusy(false);
    }
  };

  const statusBadge = (status: OwnershipTransferStatus) => {
    if (status === 'approved') {
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    }
    if (status === 'rejected') {
      return 'bg-rose-100 text-rose-800 border-rose-200';
    }
    if (status === 'cancelled') {
      return 'bg-slate-100 text-slate-600 border-slate-200';
    }
    return 'bg-amber-100 text-amber-800 border-amber-200';
  };

  const selectedApproveTenant = selectedTenantId ? tenantsById.get(selectedTenantId) || null : null;
  const selectedApprovePrevOwner = selectedApproveTenant
    ? usersByUid.get(selectedApproveTenant.ownerId) || null
    : null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#0F265C] dark:text-white inline-flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-emerald-600" />
            Shop Ownership Transfer Requests
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Review and approve ownership transfer requests from actual shop owners. Approved transfers update{' '}
            <code className="px-1 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-[11px]">ownerId</code>{' '}
            atomically on the existing shop without creating duplicates or losing any historical data.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search shop, owner, email, UID..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/25"
          />
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: `All (${counts.all})` },
            { id: 'pending', label: `Pending (${counts.pending})` },
            { id: 'approved', label: `Approved (${counts.approved})` },
            { id: 'rejected', label: `Rejected (${counts.rejected})` },
            { id: 'cancelled', label: `Cancelled (${counts.cancelled})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
              statusFilter === tab.id
                ? 'bg-[#132B67] text-white border-[#132B67]'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filteredRequests.length === 0 ? (
        <div className="py-12 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <UserCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            No ownership transfer requests match this view.
          </p>
          <p className="text-xs text-slate-400 mt-1">
            When shop owners register via &ldquo;Claim Existing Shop – Request Shop Ownership&rdquo;, their requests appear here for verification.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 pr-3">Shop Name</th>
                  <th className="py-3 px-3">Current Registered Owner</th>
                  <th className="py-3 px-3">Requested New Owner</th>
                  <th className="py-3 px-3">Contact &amp; UID</th>
                  <th className="py-3 px-3">Request Date</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRequests.map((req) => {
                  const matchedTenant = findBestMatchingTenant(req);
                  const currentOwnerProfile = matchedTenant ? usersByUid.get(matchedTenant.ownerId) : undefined;
                  const currentOwnerDisplay =
                    req.status === 'approved'
                      ? req.previousOwnerName || req.previousOwnerEmail || req.previousOwnerUid || '—'
                      : matchedTenant?.ownerName || currentOwnerProfile?.displayName || 'Unmatched';
                  const currentOwnerEmail =
                    req.status === 'approved'
                      ? req.previousOwnerEmail || ''
                      : currentOwnerProfile?.email || matchedTenant?.email || '';

                  return (
                    <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                      <td className="py-3.5 pr-3">
                        <div className="font-bold text-[#0F265C] dark:text-white">
                          {req.matchedTenantName || req.requestedShopName}
                        </div>
                        {matchedTenant ? (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 mt-0.5">
                            <Building2 className="w-3 h-3" />
                            Matched: {matchedTenant.name}
                          </div>
                        ) : (
                          <div className="text-[11px] text-amber-700 mt-0.5">
                            Manual shop selection needed on approval
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">{currentOwnerDisplay}</div>
                        {currentOwnerEmail && <div className="text-[11px] text-slate-500">{currentOwnerEmail}</div>}
                        {currentOwnerProfile?.role === 'super_admin' && req.status === 'pending' && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 text-[10px] font-bold uppercase rounded bg-sky-100 text-[#0F265C]">
                            System Admin (preserved)
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{req.requestedFullName}</div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">{req.requestedByEmail}</div>
                        {req.requestedByEmailVerified && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 mt-0.5">
                            <ShieldCheck className="w-3 h-3" /> Email Verified
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {req.contactPhone}
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-400 mt-1 break-all max-w-[160px]">
                          UID: {req.requestedByUid}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDateTime(req.createdAt)}
                      </td>
                      <td className="py-3.5 px-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusBadge(
                            req.status
                          )}`}
                        >
                          {req.status === 'pending' && <Clock className="w-3 h-3" />}
                          {req.status === 'approved' && <CheckCircle2 className="w-3 h-3" />}
                          {req.status === 'rejected' && <XCircle className="w-3 h-3" />}
                          {req.status}
                        </span>
                      </td>
                      <td className="py-3.5 pl-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDetailReq(req)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Details
                          </button>
                          {req.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openApproveModal(req)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve Transfer
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setRejectionReason('');
                                  setRejectReq(req);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 rounded-lg"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="lg:hidden space-y-3">
            {filteredRequests.map((req) => {
              const matchedTenant = findBestMatchingTenant(req);
              const currentOwnerProfile = matchedTenant ? usersByUid.get(matchedTenant.ownerId) : undefined;
              return (
                <div
                  key={req.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#0F265C] dark:text-white">
                        {req.matchedTenantName || req.requestedShopName}
                      </div>
                      <div className="text-[11px] text-slate-500">{formatDateTime(req.createdAt)}</div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusBadge(
                        req.status
                      )}`}
                    >
                      {req.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <span className="text-slate-400 block">Current Owner</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {req.status === 'approved'
                          ? req.previousOwnerEmail || req.previousOwnerName || '—'
                          : currentOwnerProfile?.email || matchedTenant?.ownerName || 'Select on approval'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Requested New Owner</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {req.requestedFullName} ({req.requestedByEmail})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Contact Phone</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">{req.contactPhone}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">New Owner UID</span>
                      <span className="font-mono-num text-[10px] text-slate-500 break-all">{req.requestedByUid}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setDetailReq(req)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg"
                    >
                      View Details
                    </button>
                    {req.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openApproveModal(req)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                        >
                          Approve Transfer
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRejectionReason('');
                            setRejectReq(req);
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
                        >
                          Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* VIEW DETAILS MODAL */}
      {detailReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F265C] dark:text-white inline-flex items-center gap-2">
                <Eye className="w-4 h-4 text-[#1465A8]" />
                Ownership Transfer Request Details
              </h3>
              <button type="button" onClick={() => setDetailReq(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <div className="text-slate-400">Request ID</div>
                <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-200 break-all">{detailReq.id}</div>
              </div>
              <div>
                <div className="text-slate-400">Status</div>
                <span className={`inline-flex px-2 py-0.5 text-[10px] font-bold uppercase rounded border mt-0.5 ${statusBadge(detailReq.status)}`}>
                  {detailReq.status}
                </span>
              </div>
              <div>
                <div className="text-slate-400">Requested Shop Name</div>
                <div className="font-bold text-[#0F265C] dark:text-white">{detailReq.requestedShopName}</div>
              </div>
              <div>
                <div className="text-slate-400">Request Date</div>
                <div className="font-medium text-slate-700 dark:text-slate-300">{formatDateTime(detailReq.createdAt)}</div>
              </div>
              <div>
                <div className="text-slate-400">New Owner Full Name</div>
                <div className="font-semibold text-slate-900 dark:text-white">{detailReq.requestedFullName}</div>
              </div>
              <div>
                <div className="text-slate-400">New Owner Email</div>
                <div className="font-semibold text-slate-900 dark:text-white break-all">{detailReq.requestedByEmail}</div>
              </div>
              <div>
                <div className="text-slate-400">Contact Number</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">{detailReq.contactPhone}</div>
              </div>
              <div>
                <div className="text-slate-400">New Owner UID</div>
                <div className="font-mono-num text-[11px] text-slate-700 dark:text-slate-300 break-all">{detailReq.requestedByUid}</div>
              </div>
              {detailReq.matchedTenantId && (
                <div className="sm:col-span-2">
                  <div className="text-slate-400">Transferred Existing Shop</div>
                  <div className="font-semibold text-emerald-700">
                    {detailReq.matchedTenantName} ({detailReq.matchedTenantId})
                  </div>
                </div>
              )}
              {detailReq.previousOwnerUid && (
                <div className="sm:col-span-2">
                  <div className="text-slate-400">Previous Registered Owner</div>
                  <div className="font-medium text-slate-700 dark:text-slate-300">
                    {detailReq.previousOwnerName || '—'} · {detailReq.previousOwnerEmail || detailReq.previousOwnerUid}
                  </div>
                </div>
              )}
              {detailReq.notes && (
                <div className="sm:col-span-2">
                  <div className="text-slate-400">Verification Note</div>
                  <div className="text-slate-700 dark:text-slate-300">{detailReq.notes}</div>
                </div>
              )}
              {detailReq.rejectionReason && (
                <div className="sm:col-span-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                  <strong>Rejection Reason:</strong> {detailReq.rejectionReason}
                </div>
              )}
              {detailReq.approvedByEmail && (
                <div className="sm:col-span-2">
                  <div className="text-slate-400">Reviewed By System Admin</div>
                  <div className="text-slate-700 dark:text-slate-300">
                    {detailReq.approvedByEmail}
                    {detailReq.reviewedAtIso ? ` · ${detailReq.reviewedAtIso}` : ''}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDetailReq(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
              >
                Close
              </button>
              {detailReq.status === 'pending' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailReq;
                    setDetailReq(null);
                    openApproveModal(target);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl"
                >
                  Proceed to Approve
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* APPROVE OWNERSHIP TRANSFER CONFIRMATION MODAL */}
      {approveReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F265C] dark:text-white inline-flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                Confirm Shop Ownership Transfer
              </h3>
              <button type="button" onClick={() => setApproveReq(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Select Existing Shop to Transfer *
                </label>
                <select
                  value={selectedTenantId}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#132B67]/25"
                >
                  <option value="">-- Select an existing registered shop --</option>
                  {tenants.map((t) => {
                    const ownerU = usersByUid.get(t.ownerId);
                    return (
                      <option key={t.id} value={t.id}>
                        {t.name} ({BUSINESS_TYPE_LABELS[t.businessType] || t.businessType}) — Current Owner:{' '}
                        {ownerU?.email || t.ownerName}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Requested name: <strong>{approveReq.requestedShopName}</strong>
                </p>
              </div>

              {selectedApproveTenant && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2">
                  <div className="font-bold flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Are you sure you want to transfer ownership of {selectedApproveTenant.name} to{' '}
                      {approveReq.requestedByEmail}? The new owner will receive full Shop Owner permissions.
                    </span>
                  </div>
                  <ul className="list-disc pl-5 text-[11px] space-y-1 text-amber-900">
                    <li>
                      No duplicate shop will be created — existing shop ID{' '}
                      <code className="font-mono-num">{selectedApproveTenant.id}</code> and all existing products, sales, expenses, customers, debts, staff, reports, and subscription status remain 100% preserved.
                    </li>
                    <li>
                      New Shop Owner: <strong>{approveReq.requestedFullName}</strong> ({approveReq.requestedByEmail} · UID:{' '}
                      <span className="font-mono-num">{approveReq.requestedByUid}</span>)
                    </li>
                    <li>
                      Previous Owner:{' '}
                      <strong>{selectedApprovePrevOwner?.email || selectedApproveTenant.ownerName}</strong>
                      {selectedApprovePrevOwner?.role === 'super_admin'
                        ? ' — System Admin role will be preserved.'
                        : ' — Shop Owner access to this shop will be removed.'}
                    </li>
                  </ul>
                </div>
              )}

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={approveConfirmed}
                  onChange={(e) => setApproveConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-slate-700 dark:text-slate-200">
                  I have verified the requester&apos;s identity and authorize this permanent ownership transfer.
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setApproveReq(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !selectedTenantId || !approveConfirmed}
                onClick={handleConfirmApprove}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl"
              >
                <CheckCircle2 className="w-4 h-4" />
                {busy ? 'Transferring Ownership...' : 'Approve & Transfer Ownership'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REJECT REQUEST MODAL */}
      {rejectReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-rose-700 dark:text-rose-400 inline-flex items-center gap-2">
                <XCircle className="w-5 h-5" />
                Reject Ownership Transfer Request
              </h3>
              <button type="button" onClick={() => setRejectReq(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Provide a clear reason for rejecting <strong>{rejectReq.requestedFullName}</strong>&apos;s request for{' '}
              <strong>{rejectReq.requestedShopName}</strong>. This reason will be visible to the requester.
            </p>
            <form onSubmit={handleConfirmReject} className="space-y-3">
              <textarea
                required
                minLength={3}
                maxLength={500}
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g. Unable to verify shop ownership via phone contact. Please call support with your registration documents."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/25"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRejectReq(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || rejectionReason.trim().length < 3}
                  className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl"
                >
                  {busy ? 'Rejecting...' : 'Confirm Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
