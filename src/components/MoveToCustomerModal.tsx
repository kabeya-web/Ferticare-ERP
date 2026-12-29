import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Link2,
  UserPlus,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  findCustomerByNormalizedPhone,
  transferFollowUpContactToCustomer,
  type TransferFollowUpToCustomerResult,
} from '../lib/firestoreService';
import type {
  Customer,
  CustomerType,
  DosageFollowUp,
  FollowUpItem,
  Tenant,
} from '../types/erp';

export interface MoveToCustomerTarget {
  sourceKind: 'general' | 'dosage' | 'no_purchase_72h';
  fullName: string;
  phone: string;
  customerId?: string;
  notes?: string;
  assignedStaffName?: string;
  reason?: string;
  productName?: string;
  conversationsCount?: number;
  followUpItem?: FollowUpItem | null;
  dosageFollowUp?: DosageFollowUp | null;
}

interface MoveToCustomerModalProps {
  tenant: Tenant;
  customers: Customer[];
  target: MoveToCustomerTarget;
  onClose: () => void;
  onTransferred: (result: TransferFollowUpToCustomerResult, message: string) => Promise<void> | void;
}

export const MoveToCustomerModal: React.FC<MoveToCustomerModalProps> = ({
  tenant,
  customers,
  target,
  onClose,
  onTransferred,
}) => {
  const prelinkedCustomer = useMemo(
    () => (target.customerId ? customers.find((c) => c.id === target.customerId) || null : null),
    [customers, target.customerId]
  );

  const initialNotes = useMemo(() => {
    const parts: string[] = [];
    if (target.reason) parts.push(`Follow-up reason: ${target.reason}`);
    if (target.productName) parts.push(`Dosage/Product: ${target.productName}`);
    if (target.notes) parts.push(target.notes);
    return parts.join('\n').trim();
  }, [target.notes, target.productName, target.reason]);

  const [fullName, setFullName] = useState(prelinkedCustomer?.fullName || target.fullName || '');
  const [phone, setPhone] = useState(prelinkedCustomer?.phone || target.phone || '');
  const [altPhone, setAltPhone] = useState(prelinkedCustomer?.altPhone || '');
  const [email, setEmail] = useState(prelinkedCustomer?.email || '');
  const [region, setRegion] = useState(prelinkedCustomer?.region || '');
  const [district, setDistrict] = useState(prelinkedCustomer?.district || '');
  const [address, setAddress] = useState(prelinkedCustomer?.address || '');
  const [customerType, setCustomerType] = useState<CustomerType>('existing');
  const [assignedStaffName, setAssignedStaffName] = useState(
    prelinkedCustomer?.assignedStaffName ||
      target.assignedStaffName ||
      auth.currentUser?.displayName ||
      auth.currentUser?.email ||
      ''
  );
  const [notes, setNotes] = useState(initialNotes);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverDuplicate, setServerDuplicate] = useState<Customer | null>(null);

  const matchedExistingCustomer = useMemo(() => {
    if (serverDuplicate) return serverDuplicate;
    if (prelinkedCustomer) return prelinkedCustomer;
    return findCustomerByNormalizedPhone(customers, phone);
  }, [serverDuplicate, prelinkedCustomer, customers, phone]);

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setError('Customer full name is required.');
      return;
    }
    if (!phone.trim() || phone.replace(/\D+/g, '').length < 7) {
      setError('A valid phone number is required.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await transferFollowUpContactToCustomer({
        tenantId: tenant.id,
        sourceKind: target.sourceKind,
        sourceFollowUp: target.followUpItem || null,
        sourceDosage: target.dosageFollowUp || null,
        sourceCustomerId: matchedExistingCustomer?.id || target.customerId || undefined,
        fullName: fullName.trim(),
        phone: phone.trim(),
        altPhone: altPhone.trim(),
        email: email.trim(),
        address: address.trim(),
        region: region.trim(),
        district: district.trim(),
        customerType,
        assignedStaffName: assignedStaffName.trim(),
        notes: notes.trim(),
        linkToExistingIfDuplicate: Boolean(matchedExistingCustomer),
      });

      if (res.duplicateBlocked && res.existingCustomer) {
        setServerDuplicate(res.existingCustomer);
        setError(
          `A customer with phone ${res.existingCustomer.phone} already exists (${res.existingCustomer.fullName}). Click "Link to Existing Customer" below to preserve history without creating a duplicate.`
        );
        return;
      }

      const historySummary = [
        res.linkedFollowUpsCount > 0
          ? `${res.linkedFollowUpsCount} care follow-up${res.linkedFollowUpsCount === 1 ? '' : 's'}`
          : '',
        res.linkedDosageCount > 0
          ? `${res.linkedDosageCount} dosage plan${res.linkedDosageCount === 1 ? '' : 's'}`
          : '',
      ]
        .filter(Boolean)
        .join(' & ');

      const feedback =
        res.mode === 'created'
          ? `Moved ${res.customerName} (${res.customerPhone}) to Customers module${historySummary ? ` and linked ${historySummary}` : ''}. Follow-up status updated.`
          : `Linked ${res.customerName} (${res.customerPhone}) to existing Customer profile without duplicating${historySummary ? ` (${historySummary} preserved)` : ''}. Follow-up status updated.`;

      await onTransferred(res, feedback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to transfer contact to Customers.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden animate-modal-in my-auto">
        {/* Header */}
        <div className="px-6 py-4 bg-[#0F2557] text-white flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-emerald-300">
              <UserPlus className="w-3.5 h-3.5" />
              Move to Customers Module
            </div>
            <h3 className="text-base font-extrabold mt-0.5">
              Transfer {target.fullName} into Customers
            </h3>
            <p className="text-[11px] text-sky-200/85 mt-0.5">
              Checks for duplicate phone numbers, preserves full follow-up history, and updates follow-up status automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfer modal"
            className="p-1 text-white/75 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleConfirmTransfer} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Duplicate Phone Protection Status Banner */}
          {matchedExistingCustomer ? (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-950 dark:text-amber-200 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <Link2 className="w-4 h-4 text-amber-600 shrink-0" />
                Existing Customer Matched by Phone — Duplicate Prevented
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                <strong>{matchedExistingCustomer.fullName}</strong> ({matchedExistingCustomer.phone}) is already registered in Customers
                {matchedExistingCustomer.customerType ? ` as "${matchedExistingCustomer.customerType}"` : ''}. Confirming below will{' '}
                <strong>link all follow-up history to this existing profile</strong>, merge any new details, and update the follow-up status without creating a duplicate.
              </p>
            </div>
          ) : phone.replace(/\D+/g, '').length >= 7 ? (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Phone number is unique in <strong>{tenant.name}</strong> — a new Customer profile will be created and linked.
              </span>
            </div>
          ) : null}

          {/* History Preservation Notice */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
            <History className="w-4 h-4 text-[#132B67] dark:text-sky-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-800 dark:text-slate-100">History Preserved:</strong>{' '}
              All follow-up records
              {typeof target.conversationsCount === 'number' && target.conversationsCount > 0
                ? ` (${target.conversationsCount} conversation log${target.conversationsCount === 1 ? '' : 's'})`
                : ''}{' '}
              will remain intact, link to this customer&apos;s profile in Customers, and automatically update this follow-up status to{' '}
              <strong>Moved to Customers</strong>.
            </div>
          </div>

          {/* Complete Customer Details Form */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                disabled={Boolean(matchedExistingCustomer)}
                placeholder="Customer full name"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl disabled:opacity-70"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Primary Phone *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setServerDuplicate(null);
                }}
                disabled={Boolean(prelinkedCustomer)}
                placeholder="0712 345 678"
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl disabled:opacity-70"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Alternative Phone
              </label>
              <input
                type="tel"
                value={altPhone}
                onChange={(e) => setAltPhone(e.target.value)}
                placeholder="Optional second number"
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Customer Category
              </label>
              <select
                value={customerType}
                onChange={(e) => setCustomerType(e.target.value as CustomerType)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="existing">Existing Customer</option>
                <option value="potential">Potential Customer</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="customer@email.com"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Assigned Care Staff
              </label>
              <input
                type="text"
                value={assignedStaffName}
                onChange={(e) => setAssignedStaffName(e.target.value)}
                placeholder="Responsible staff member"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Region
              </label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g. Dar es Salaam"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                District / Ward
              </label>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="e.g. Kinondoni"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Street Address / Landmark
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Physical address or delivery landmark"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Care Notes &amp; Follow-Up Summary (carried into Customer Profile)
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Care context, consultation notes, preferences..."
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white rounded-xl disabled:opacity-50 transition-colors ${
                matchedExistingCustomer
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {matchedExistingCustomer ? (
                <Link2 className="w-3.5 h-3.5" />
              ) : (
                <UserPlus className="w-3.5 h-3.5" />
              )}
              {submitting
                ? 'Transferring...'
                : matchedExistingCustomer
                  ? 'Link History to Existing Customer'
                  : 'Confirm & Move to Customers'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
