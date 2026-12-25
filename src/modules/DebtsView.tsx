import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Eye,
  MessageSquare,
  Phone,
  Plus,
  Printer,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { createManualDebt, recordDebtRepayment } from '../lib/firestoreService';
import { formatDate, formatDateTime, formatMoney, todayIsoDate } from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import type {
  Customer,
  Debt,
  DebtPayment,
  ExpensePaymentMethod,
  Tenant,
} from '../types/erp';

interface DebtsViewProps {
  tenant: Tenant;
  customers: Customer[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  canWrite: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
  onSendReminder: (debt: Debt) => void;
}

interface CustomerDebtGroup {
  key: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  unpaidDebts: Debt[];
  allDebts: Debt[];
  totalOwed: number;
  totalCollected: number;
  oldestDate: string;
}

export function DebtsView({
  tenant,
  customers,
  debts,
  debtPayments,
  canWrite,
  readOnlyReason,
  onRefresh,
  onSendReminder,
}: DebtsViewProps) {
  const [viewMode, setViewMode] = useState<'by_customer' | 'invoices' | 'payments'>('by_customer');
  const [search, setSearch] = useState('');

  // Customer statement / details modal
  const [selectedGroup, setSelectedGroup] = useState<CustomerDebtGroup | null>(null);

  // Repayment modal
  const [repayDebt, setRepayDebt] = useState<Debt | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState<ExpensePaymentMethod>('cash');
  const [repayReference, setRepayReference] = useState('');

  // Manual debt modal
  const [showNewDebtModal, setShowNewDebtModal] = useState(false);
  const [newCustomerId, setNewCustomerId] = useState('');
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newDueDate, setNewDueDate] = useState(
    new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
  );
  const [newNotes, setNewNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Group debts by customer
  const customerGroups = useMemo<CustomerDebtGroup[]>(() => {
    const map: Record<string, CustomerDebtGroup> = {};
    for (const d of debts) {
      const key = d.customerId || `${d.customerName.toLowerCase()}::${d.customerPhone}`;
      if (!map[key]) {
        map[key] = {
          key,
          customerId: d.customerId,
          customerName: d.customerName,
          customerPhone: d.customerPhone,
          unpaidDebts: [],
          allDebts: [],
          totalOwed: 0,
          totalCollected: 0,
          oldestDate: '',
        };
      }
      const g = map[key];
      g.allDebts.push(d);
      g.totalCollected += d.amountPaid || 0;
      if (d.status !== 'settled' && d.balance > 0) {
        g.unpaidDebts.push(d);
        g.totalOwed += d.balance || 0;
        const createdIso = d.createdAt?.toDate
          ? d.createdAt.toDate().toISOString().slice(0, 10)
          : d.dueDate || '';
        if (createdIso && (!g.oldestDate || createdIso < g.oldestDate)) {
          g.oldestDate = createdIso;
        }
      }
    }
    return Object.values(map).sort((a, b) => b.totalOwed - a.totalOwed);
  }, [debts]);

  const owingGroups = useMemo(() => customerGroups.filter((g) => g.totalOwed > 0), [customerGroups]);

  const stats = useMemo(() => {
    const unpaidInvoices = debts.filter((d) => d.status !== 'settled' && d.balance > 0);
    const totalOutstanding = unpaidInvoices.reduce((acc, d) => acc + (d.balance || 0), 0);
    const alreadyCollected = debtPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
    return {
      totalOutstanding,
      alreadyCollected,
      unpaidInvoiceCount: unpaidInvoices.length,
      customersOwing: owingGroups.length,
    };
  }, [debts, debtPayments, owingGroups]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return owingGroups.filter((g) => {
      if (!q) return true;
      return (
        g.customerName.toLowerCase().includes(q) ||
        g.customerPhone.toLowerCase().includes(q)
      );
    });
  }, [owingGroups, search]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return debts.filter((d) => {
      if (!q) return true;
      return (
        d.customerName.toLowerCase().includes(q) ||
        d.customerPhone.toLowerCase().includes(q) ||
        d.notes.toLowerCase().includes(q)
      );
    });
  }, [debts, search]);

  const openRepayModal = (debt: Debt) => {
    setRepayDebt(debt);
    setRepayAmount(String(debt.balance));
    setRepayMethod('cash');
    setRepayReference('');
  };

  const handleRecordRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !repayDebt) return;
    const amt = Number(repayAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setBanner({ type: 'error', text: 'Enter a valid repayment amount greater than 0.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      const cust = customers.find((c) => c.id === repayDebt.customerId) || null;
      await recordDebtRepayment(
        tenant.id,
        repayDebt,
        {
          amount: amt,
          paymentMethod: repayMethod,
          reference: repayReference.trim(),
        },
        cust
      );
      setRepayDebt(null);
      setSelectedGroup(null);
      setBanner({
        type: 'success',
        text: `Recorded repayment of ${formatMoney(Math.min(amt, repayDebt.balance), tenant.currency)} from ${repayDebt.customerName}.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record repayment.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateManualDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const cust = customers.find((c) => c.id === newCustomerId) || null;
    const name = cust?.fullName || newCustomerName.trim();
    const phone = cust?.phone || newCustomerPhone.trim();
    const amt = Number(newAmount);
    if (!name || !Number.isFinite(amt) || amt <= 0) {
      setBanner({ type: 'error', text: 'Customer name and amount greater than 0 are required.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      await createManualDebt(
        tenant.id,
        {
          customerId: cust?.id || '',
          customerName: name,
          customerPhone: phone,
          originalAmount: amt,
          dueDate: newDueDate || todayIsoDate(),
          notes: newNotes.trim() || 'Recorded credit balance',
        },
        cust
      );
      setShowNewDebtModal(false);
      setNewCustomerId('');
      setNewCustomerName('');
      setNewCustomerPhone('');
      setNewAmount('');
      setNewNotes('');
      setBanner({ type: 'success', text: `Recorded debt balance for ${name}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record debt.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <div className="no-print">
        <ErpPageHero
          eyebrow="CREDIT & RECEIVABLES"
          title="Debt Management"
          subtitle="Track unpaid customer invoices and repayments — unpaid balances are strictly excluded from cash received until collected."
          icon={<Wallet className="w-4 h-4 text-white" />}
          actions={
            <>
              <button type="button" onClick={() => window.print()} className="erp-btn-hero-secondary">
                <Printer className="w-4 h-4" />
                Print Debt Report
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setShowNewDebtModal(true)}
                  className="erp-btn-hero-primary"
                >
                  <Plus className="w-4 h-4" />
                  Record Debt
                </button>
              )}
            </>
          }
        />
      </div>

      {!canWrite && readOnlyReason && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 no-print">
          {readOnlyReason}
        </div>
      )}

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium no-print ${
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

      {/* 4 Unified Base44 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="TOTAL OUTSTANDING"
          value={formatMoney(stats.totalOutstanding, tenant.currency)}
          sub="Owed by customers, not yet received"
          icon={<Wallet className="w-5 h-5" />}
        />
        <ErpStatCard
          label="ALREADY COLLECTED"
          value={formatMoney(stats.alreadyCollected, tenant.currency)}
          sub="Debt repayments recorded"
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="UNPAID INVOICES"
          value={stats.unpaidInvoiceCount}
          sub="Open or partially paid"
          icon={<Calendar className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="CUSTOMERS OWING"
          value={stats.customersOwing}
          sub="Accounts with open balance"
          icon={<Users className="w-5 h-5" />}
          tone="sky"
        />
      </div>

      {/* View Toggle + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'by_customer', label: `Customers Owing (${owingGroups.length})` },
              { id: 'invoices', label: `All Invoices (${debts.length})` },
              { id: 'payments', label: `Repayment History (${debtPayments.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setViewMode(t.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
                viewMode === t.id
                  ? 'bg-[#132B67] text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer or phone..."
            className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
          />
        </div>
      </div>

      {/* VIEW 1: CUSTOMER DEBT CARDS */}
      {viewMode === 'by_customer' && (
        filteredGroups.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
            <ErpEmptyState
              icon={<CheckCircle2 className="w-6 h-6 text-emerald-600" />}
              title="No outstanding customer debts"
              description="All recorded customer invoices are settled."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredGroups.map((group) => {
              const primaryDebt = group.unpaidDebts[0];
              return (
                <div
                  key={group.key}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {group.customerName}
                        </h3>
                        <div className="text-xs font-mono-num text-slate-500 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3" />
                          {group.customerPhone || 'No phone'}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-md">
                        {group.unpaidDebts.length} unpaid
                      </span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-end justify-between">
                      <div>
                        <div className="text-[11px] text-slate-500">Oldest unpaid</div>
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {group.oldestDate ? formatDate(group.oldestDate) : '—'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-slate-500">Total owed</div>
                        <div className="text-xl font-extrabold font-mono-num text-amber-600 dark:text-amber-400">
                          {formatMoney(group.totalOwed, tenant.currency)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 no-print">
                    <button
                      type="button"
                      onClick={() => setSelectedGroup(group)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View details
                    </button>

                    {canWrite && primaryDebt && (
                      <button
                        type="button"
                        onClick={() => openRepayModal(primaryDebt)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                      >
                        Record payment
                      </button>
                    )}

                    {primaryDebt && (
                      <button
                        type="button"
                        onClick={() =>
                          onSendReminder({
                            ...primaryDebt,
                            balance: group.totalOwed,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 rounded-lg"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Send reminder
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* VIEW 2: ALL INVOICES TABLE */}
      {viewMode === 'invoices' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Description</th>
                <th className="py-3 px-3">Due date</th>
                <th className="py-3 px-3 text-right">Original</th>
                <th className="py-3 px-3 text-right">Paid</th>
                <th className="py-3 px-3 text-right">Balance</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right no-print">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No debt invoices found.
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{d.customerName}</div>
                      <div className="text-[11px] font-mono-num text-slate-500">{d.customerPhone}</div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">{d.notes || '—'}</td>
                    <td className="py-3 px-3 text-xs">{formatDate(d.dueDate)}</td>
                    <td className="py-3 px-3 text-right font-mono-num">{formatMoney(d.originalAmount, tenant.currency)}</td>
                    <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatMoney(d.amountPaid, tenant.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-amber-600 dark:text-amber-400">
                      {formatMoney(d.balance, tenant.currency)}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md capitalize ${
                          d.status === 'settled'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {d.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right no-print">
                      {d.status !== 'settled' && canWrite && (
                        <button
                          type="button"
                          onClick={() => openRepayModal(d)}
                          className="px-3 py-1 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                        >
                          Pay
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 3: REPAYMENT HISTORY */}
      {viewMode === 'payments' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Method</th>
                <th className="py-3 px-3">Reference</th>
                <th className="py-3 px-3">Recorded by</th>
                <th className="py-3 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {debtPayments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No debt repayments recorded yet.
                  </td>
                </tr>
              ) : (
                debtPayments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 px-3 text-xs text-slate-500">{formatDateTime(p.createdAt)}</td>
                    <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{p.customerName}</td>
                    <td className="py-3 px-3 capitalize text-xs">{p.paymentMethod.replace('_', ' ')}</td>
                    <td className="py-3 px-3 font-mono-num text-xs">{p.reference || '—'}</td>
                    <td className="py-3 px-3 text-xs text-slate-500">{p.recordedByName}</td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(p.amount, tenant.currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Customer Debt Statement / Details Modal */}
      {selectedGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[88vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Debt Statement — {selectedGroup.customerName}
                </h3>
                <p className="text-xs text-slate-500">
                  {tenant.name} · {selectedGroup.customerPhone || 'No phone'}
                </p>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button type="button" onClick={() => setSelectedGroup(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                  <div className="text-[11px] font-bold uppercase text-amber-700 dark:text-amber-300">
                    Total Outstanding
                  </div>
                  <div className="text-xl font-extrabold font-mono-num text-amber-700 dark:text-amber-300 mt-1">
                    {formatMoney(selectedGroup.totalOwed, tenant.currency)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                  <div className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                    Total Collected
                  </div>
                  <div className="text-xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-300 mt-1">
                    {formatMoney(selectedGroup.totalCollected, tenant.currency)}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                {selectedGroup.allDebts.map((d) => (
                  <div
                    key={d.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {d.notes || 'Credit Invoice'}
                      </div>
                      <div className="text-xs text-slate-500">
                        Due: {formatDate(d.dueDate)} · Original: {formatMoney(d.originalAmount, tenant.currency)} · Paid: {formatMoney(d.amountPaid, tenant.currency)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="text-sm font-extrabold font-mono-num text-amber-600 dark:text-amber-400">
                          {formatMoney(d.balance, tenant.currency)}
                        </div>
                        <div className="text-[10px] uppercase font-bold text-slate-500">{d.status}</div>
                      </div>
                      {d.status !== 'settled' && canWrite && (
                        <button
                          type="button"
                          onClick={() => openRepayModal(d)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg no-print"
                        >
                          Record Payment
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Record Repayment Modal */}
      {repayDebt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Record Debt Repayment
              </h3>
              <button type="button" onClick={() => setRepayDebt(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs space-y-1">
              <div className="font-bold text-slate-900 dark:text-white">{repayDebt.customerName}</div>
              <div className="text-slate-500">
                Remaining balance:{' '}
                <strong className="font-mono-num text-amber-600 dark:text-amber-400">
                  {formatMoney(repayDebt.balance, tenant.currency)}
                </strong>
              </div>
            </div>
            <form onSubmit={handleRecordRepayment} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment amount ({tenant.currency}) *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={repayDebt.balance}
                  step="any"
                  value={repayAmount}
                  onChange={(e) => setRepayAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment method
                </label>
                <select
                  value={repayMethod}
                  onChange={(e) => setRepayMethod(e.target.value as ExpensePaymentMethod)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="cash">Cash</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Reference / receipt note
                </label>
                <input
                  type="text"
                  value={repayReference}
                  onChange={(e) => setRepayReference(e.target.value)}
                  placeholder="e.g. M-Pesa Ref or Cash Receipt"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRepayDebt(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl"
                >
                  {saving ? 'Saving...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Debt Creation Modal */}
      {showNewDebtModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Record Customer Debt</h3>
              <button type="button" onClick={() => setShowNewDebtModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateManualDebt} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pick registered customer
                </label>
                <select
                  value={newCustomerId}
                  onChange={(e) => {
                    const c = customers.find((x) => x.id === e.target.value);
                    setNewCustomerId(e.target.value);
                    if (c) {
                      setNewCustomerName(c.fullName);
                      setNewCustomerPhone(c.phone);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">Select customer (or type below)...</option>
                  {customers.filter((c) => !c.archived).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newCustomerName}
                    onChange={(e) => setNewCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={newCustomerPhone}
                    onChange={(e) => setNewCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Amount owed ({tenant.currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="any"
                    value={newAmount}
                    onChange={(e) => setNewAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Due date
                  </label>
                  <input
                    type="date"
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Description / notes
                </label>
                <input
                  type="text"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="e.g. Opening credit balance or invoice ref"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewDebtModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Debt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
