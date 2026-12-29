import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCopy,
  History,
  KeyRound,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  approveOwnershipTransferAdmin,
  createOwnershipTransferInvitationAdmin,
  listAllOwnershipTransferRequestsAdmin,
  rejectOwnershipTransferAdmin,
} from '../lib/firestoreService';
import { formatDateTime } from '../lib/format';
import type { OwnershipTransferRequest, Tenant, UserProfile } from '../types/erp';

interface OwnershipTransfersHubProps {
  tenants: Tenant[];
  users: UserProfile[];
  canApproveOwnershipTransfers: boolean;
  onOpenDirectTransfer: (tenant: Tenant) => void;
  onRefreshAll: () => Promise<void>;
}

export const OwnershipTransfersHub: React.FC<OwnershipTransfersHubProps> = ({
  tenants,
  users,
  canApproveOwnershipTransfers,
  onOpenDirectTransfer,
  onRefreshAll,
}) => {
  const [requests, setRequests] = useState<OwnershipTransferRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Option 1: Direct Admin Transfer shop selector
  const [directShopId, setDirectShopId] = useState<string>('');

  // Option 2: Invitation-Based Transfer form
  const [inviteShopId, setInviteShopId] = useState<string>('');
  const [inviteIdentifier, setInviteIdentifier] = useState('');
  const [inviteNotes, setInviteNotes] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [latestInviteCode, setLatestInviteCode] = useState<{
    code: string;
    shopName: string;
    recipient: string;
  } | null>(null);

  // Option 3: Matched tenant & rejection reason per request
  const [matchedShopByReq, setMatchedShopByReq] = useState<Record<string, string>>({});
  const [rejectReasonByReq, setRejectReasonByReq] = useState<Record<string, string>>({});

  const loadRequests = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listAllOwnershipTransferRequestsAdmin();
      setRequests(list);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load ownership transfer records.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (!directShopId && tenants.length > 0) setDirectShopId(tenants[0].id);
    if (!inviteShopId && tenants.length > 0) setInviteShopId(tenants[0].id);
  }, [tenants, directShopId, inviteShopId]);

  const activeInvitations = useMemo(
    () =>
      requests.filter(
        (r) => r.status === 'invited' || r.status === 'accepted_by_recipient'
      ),
    [requests]
  );

  const pendingOwnerRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );

  const completedHistory = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.status === 'approved' || r.status === 'rejected' || r.status === 'cancelled'
      ),
    [requests]
  );

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canApproveOwnershipTransfers) {
      setBanner({
        type: 'error',
        text: 'Only the verified System Admin (mzakiruramadhan95@gmail.com) can issue ownership transfer invitations.',
      });
      return;
    }
    if (!inviteShopId || !inviteIdentifier.trim()) {
      setBanner({
        type: 'error',
        text: 'Please choose a shop and enter the recipient email address or mobile phone number.',
      });
      return;
    }
    setCreatingInvite(true);
    setBanner(null);
    try {
      const res = await createOwnershipTransferInvitationAdmin({
        tenantId: inviteShopId,
        inviteeIdentifier: inviteIdentifier.trim(),
        notes: inviteNotes.trim(),
      });
      const shop = tenants.find((t) => t.id === inviteShopId);
      setLatestInviteCode({
        code: res.inviteCode,
        shopName: shop?.name || inviteShopId,
        recipient: res.inviteeEmail || res.inviteePhone || inviteIdentifier.trim(),
      });
      setInviteIdentifier('');
      setInviteNotes('');
      setBanner({
        type: 'success',
        text: `Ownership transfer invitation ${res.inviteCode} created. Share the code with the recipient; once they accept, click Final Approve & Transfer below.`,
      });
      await loadRequests();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create ownership transfer invitation.',
      });
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleApproveTransfer = async (req: OwnershipTransferRequest) => {
    if (!canApproveOwnershipTransfers || busyId) return;
    const targetTenantId =
      matchedShopByReq[req.id] ||
      req.matchedTenantId ||
      tenants.find((t) => t.name.toLowerCase() === (req.requestedShopName || '').toLowerCase())
        ?.id ||
      '';
    if (!targetTenantId) {
      setBanner({
        type: 'error',
        text: 'Please select the exact existing shop to transfer before approving.',
      });
      return;
    }
    setBusyId(req.id);
    setBanner(null);
    try {
      await approveOwnershipTransferAdmin(req.id, targetTenantId);
      setBanner({
        type: 'success',
        text: `Ownership transfer completed for ${req.requestedShopName || targetTenantId}. Original shop ID and all data were preserved.`,
      });
      await Promise.all([loadRequests(), onRefreshAll()]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to approve ownership transfer.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectTransfer = async (req: OwnershipTransferRequest) => {
    if (!canApproveOwnershipTransfers || busyId) return;
    const reason = (rejectReasonByReq[req.id] || '').trim();
    if (reason.length < 3) {
      setBanner({
        type: 'error',
        text: 'Please enter a short rejection / revocation reason (at least 3 characters).',
      });
      return;
    }
    setBusyId(req.id);
    setBanner(null);
    try {
      await rejectOwnershipTransferAdmin(req.id, reason);
      setBanner({
        type: 'success',
        text: `Request / invitation ${req.inviteCode || req.id} has been rejected and unlocked.`,
      });
      await loadRequests();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reject transfer.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setBanner({ type: 'success', text: `Copied invite code ${code} to clipboard.` });
    } catch {
      // Ignore clipboard failure
    }
  };

  const selectedDirectTenant = tenants.find((t) => t.id === directShopId) || null;

  return (
    <div className="space-y-6">
      {!canApproveOwnershipTransfers && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Only the verified System Admin account (mzakiruramadhan95@gmail.com) can approve or execute shop ownership transfers.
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
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Three Clear Transfer Options Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* OPTION 1: Direct Admin Transfer */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Option 1 · Instant Transfer
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 mt-0.5">
                <UserCheck className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Direct Admin Transfer
              </h3>
            </div>
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Select any existing shop, search the registered recipient by <strong>email or mobile phone number</strong>, review, and reassign ownership immediately in one atomic transaction while preserving the original Shop ID and all data.
          </p>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Select Existing Shop
              </label>
              <select
                value={directShopId}
                onChange={(e) => setDirectShopId(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.id}) — Owner: {t.ownerEmail || t.ownerName}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={!canApproveOwnershipTransfers || !selectedDirectTenant}
              onClick={() => selectedDirectTenant && onOpenDirectTransfer(selectedDirectTenant)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <UserCheck className="w-4 h-4" />
              Search User (Email / Phone) &amp; Transfer Immediately
            </button>
            <div className="text-[11px] text-slate-500">
              {users.length} registered users available for selection.
            </div>
          </div>
        </div>

        {/* OPTION 2: Invitation-Based Transfer */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                Option 2 · Two-Step Verification
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 mt-0.5">
                <KeyRound className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                Invitation-Based Ownership Transfer
              </h3>
            </div>
            <Mail className="w-5 h-5 text-sky-600 shrink-0" />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Generate a secure code (<code>OWN-XXXXXX</code>) for the new owner&apos;s email or mobile phone. Once the recipient signs in and accepts the invitation, you grant <strong>Final Admin Approval</strong> to complete the transfer.
          </p>

          <form onSubmit={handleCreateInvitation} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Select Existing Shop *
              </label>
              <select
                value={inviteShopId}
                onChange={(e) => setInviteShopId(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.id})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New Owner Email Address or Mobile Phone Number *
              </label>
              <input
                type="text"
                required
                value={inviteIdentifier}
                onChange={(e) => setInviteIdentifier(e.target.value)}
                placeholder="owner@email.com or 0712 345 678 / +255..."
                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Admin Notes (optional)
              </label>
              <input
                type="text"
                value={inviteNotes}
                onChange={(e) => setInviteNotes(e.target.value)}
                placeholder="e.g. Official handover to actual shop owner"
                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <button
              type="submit"
              disabled={!canApproveOwnershipTransfers || creatingInvite}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl"
            >
              {creatingInvite ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {creatingInvite ? 'Generating Invitation...' : 'Generate Ownership Invitation Code'}
            </button>
          </form>

          {latestInviteCode && (
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1.5">
              <div className="font-bold text-emerald-900 dark:text-emerald-200">
                Invitation Ready for {latestInviteCode.shopName}
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="text-base font-extrabold font-mono-num text-[#0F2557] dark:text-white tracking-wider">
                  {latestInviteCode.code}
                </code>
                <button
                  type="button"
                  onClick={() => copyCode(latestInviteCode.code)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-emerald-300 rounded-lg"
                >
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  Copy Code
                </button>
              </div>
              <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                Recipient: {latestInviteCode.recipient}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* OPTION 2 ACTIVE INVITATIONS QUEUE (Awaiting Recipient Acceptance or Final Admin Approval) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Option 2 — Active Ownership Invitations ({activeInvitations.length})
            </h3>
            <p className="text-xs text-slate-500">
              Once a recipient accepts their code, click <strong>Final Approve &amp; Transfer</strong> to complete the atomic transfer.
            </p>
          </div>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
        </div>

        {activeInvitations.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No active ownership invitations right now.
          </div>
        ) : (
          <div className="space-y-3">
            {activeInvitations.map((inv) => {
              const accepted = inv.status === 'accepted_by_recipient';
              return (
                <div
                  key={inv.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                        {inv.requestedShopName || inv.matchedTenantName}
                        {inv.inviteCode && (
                          <button
                            type="button"
                            onClick={() => copyCode(inv.inviteCode!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 font-mono-num text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded"
                          >
                            {inv.inviteCode}
                            <ClipboardCopy className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        Invited Recipient:{' '}
                        <strong>{inv.inviteeEmail || inv.requestedByEmail || inv.inviteePhone}</strong>
                        {inv.inviteePhone ? ` · Phone: ${inv.inviteePhone}` : ''}
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                        accepted
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {accepted ? 'Accepted by Recipient — Ready for Final Approval' : 'Awaiting Recipient Acceptance'}
                    </span>
                  </div>

                  {accepted && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200">
                      Accepted by verified user <strong>{inv.requestedFullName || inv.requestedByEmail}</strong> ({inv.requestedByEmail}, UID:{' '}
                      <code className="font-mono-num">{inv.requestedByUid}</code>).
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {accepted && (
                      <button
                        type="button"
                        disabled={!canApproveOwnershipTransfers || busyId === inv.id}
                        onClick={() => handleApproveTransfer(inv)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {busyId === inv.id ? 'Transferring...' : 'Final Approve & Transfer Ownership'}
                      </button>
                    )}
                    <input
                      type="text"
                      value={rejectReasonByReq[inv.id] || ''}
                      onChange={(e) =>
                        setRejectReasonByReq((p) => ({ ...p, [inv.id]: e.target.value }))
                      }
                      placeholder="Reason to revoke / reject..."
                      className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={!canApproveOwnershipTransfers || busyId === inv.id}
                      onClick={() => handleRejectTransfer(inv)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Revoke / Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* OPTION 3: Owner-Submitted Transfer Requests & Approvals */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            Option 3 · Owner-Submitted Requests
          </div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
            Pending Ownership Transfer Requests ({pendingOwnerRequests.length})
          </h3>
        </div>

        {pendingOwnerRequests.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No pending shop ownership transfer requests submitted by users.
          </div>
        ) : (
          <div className="space-y-4">
            {pendingOwnerRequests.map((req) => {
              const autoMatch =
                matchedShopByReq[req.id] ||
                req.matchedTenantId ||
                tenants.find(
                  (t) => t.name.toLowerCase() === (req.requestedShopName || '').toLowerCase()
                )?.id ||
                '';
              return (
                <div
                  key={req.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-3 text-xs"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="font-bold text-slate-900 dark:text-white">
                        Requested Shop: {req.requestedShopName}
                      </div>
                      {req.currentOwnerInfo && (
                        <div className="text-slate-600 dark:text-slate-300">
                          Current Owner Info: {req.currentOwnerInfo}
                        </div>
                      )}
                      <div className="text-slate-600 dark:text-slate-300">
                        Requester: <strong>{req.requestedFullName}</strong> ({req.requestedByEmail})
                      </div>
                      {req.contactPhone && (
                        <div className="text-slate-600 dark:text-slate-300 font-mono-num">
                          Phone: {req.contactPhone}
                        </div>
                      )}
                    </div>
                    <div className="space-y-1">
                      {req.reason && (
                        <div>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Reason:
                          </span>{' '}
                          <span className="text-slate-600 dark:text-slate-300">{req.reason}</span>
                        </div>
                      )}
                      {req.supportingInfo && (
                        <div>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Supporting Info:
                          </span>{' '}
                          <span className="text-slate-600 dark:text-slate-300">
                            {req.supportingInfo}
                          </span>
                        </div>
                      )}
                      {req.notes && (
                        <div>
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Notes:
                          </span>{' '}
                          <span className="text-slate-600 dark:text-slate-300">{req.notes}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <select
                      value={autoMatch}
                      onChange={(e) =>
                        setMatchedShopByReq((p) => ({ ...p, [req.id]: e.target.value }))
                      }
                      className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                    >
                      <option value="">-- Match Existing Shop --</option>
                      {tenants.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.id})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!canApproveOwnershipTransfers || !autoMatch || busyId === req.id}
                      onClick={() => handleApproveTransfer(req)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {busyId === req.id ? 'Transferring...' : 'Approve & Transfer'}
                    </button>
                    <input
                      type="text"
                      value={rejectReasonByReq[req.id] || ''}
                      onChange={(e) =>
                        setRejectReasonByReq((p) => ({ ...p, [req.id]: e.target.value }))
                      }
                      placeholder="Rejection reason..."
                      className="flex-1 min-w-[160px] px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={!canApproveOwnershipTransfers || busyId === req.id}
                      onClick={() => handleRejectTransfer(req)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Audit & Transfer History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-3 overflow-x-auto">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <History className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
          Ownership Transfer History ({completedHistory.length})
        </h3>
        {completedHistory.length === 0 ? (
          <p className="text-xs text-slate-500">No completed or rejected ownership transfers yet.</p>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-2 px-3">Shop</th>
                <th className="py-2 px-3">Method</th>
                <th className="py-2 px-3">New Owner</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Reviewed By</th>
                <th className="py-2 px-3">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {completedHistory.map((h) => (
                <tr key={h.id}>
                  <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                    {h.matchedTenantName || h.requestedShopName}
                  </td>
                  <td className="py-2.5 px-3 capitalize text-slate-600 dark:text-slate-300">
                    {(h.transferMethod || 'owner_request').replace(/_/g, ' ')}
                  </td>
                  <td className="py-2.5 px-3">{h.requestedByEmail || h.inviteeEmail}</td>
                  <td className="py-2.5 px-3 capitalize font-bold">
                    <span
                      className={
                        h.status === 'approved'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {h.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-500">{h.approvedByEmail || 'System Admin'}</td>
                  <td className="py-2.5 px-3 font-mono-num text-slate-500">
                    {h.reviewedAtIso ? formatDateTime(h.reviewedAtIso) : formatDateTime(h.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
