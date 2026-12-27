import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Eye,
  FileDown,
  MessageSquare,
  Phone,
  Plus,
  Printer,
  Scale,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  createManualDebt,
  recordAllocatedPayment,
  recordDebtRepayment,
} from '../lib/firestoreService';
import { buildCustomerDebtLedger, type CustomerDebtLedgerEntry } from '../lib/debtEngine';
import { downloadCustomerDebtStatementPdf } from '../lib/pdfReceipt';
import { formatDate, formatDateTime, formatMoney, todayIsoDate } from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import type {
  Customer,
  Debt,
  DebtPayment,
  ExpensePaymentMethod,
  PaymentPurpose,
  Sale,
  Tenant,
} from '../types/erp';

interface DebtsViewProps {
  tenant: Tenant;
  customers: Customer[];
  sales?: Sale[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  canWrite: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
  onSendReminder: (debt: Debt) => void;
}

const PURPOSE_LABELS: Record<PaymentPurpose, string> = {
  previous_debt: 'Previous Debt Repayment',
  partial_payment: 'Partial Payment on Credit',
  current_sale: 'Current Sale Payment',
  advance_payment: 'Customer Advance / Deposit',
  adjustment: 'Approved Balance Adjustment',
  reversal: 'Payment Reversal / Refund',
};

export function DebtsView({
  tenant,
  customers,
  sales = [],
  debts,
  debtPayments,
  canWrite,
  readOnlyReason,
  onRefresh,
  onSendReminder,
}: DebtsViewProps) {
  const [viewMode, setViewMode] = useState<'ledger' | 'invoices' | 'payments'>('ledger');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'owing' | 'all' | 'advance' | 'flagged'>('owing');
  const [minBalance, setMinBalance] = useState('');

  // Customer statement / details modal (reconciled ledger entry)
  const [selectedLedger, setSelectedLedger] = useState<CustomerDebtLedgerEntry | null>(null);

  // Purpose-aware Payment / Repayment modal
  const [repayTarget, setRepayTarget] = useState<{
    ledger?: CustomerDebtLedgerEntry;
    debt?: Debt | null;
    customerId: string;
    customerName: string;
    maxBalance: number;
  } | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState<ExpensePaymentMethod>('cash');
  const [repayPurpose, setRepayPurpose] = useState<PaymentPurpose>('previous_debt');
  const [repayDate, setRepayDate] = useState(todayIsoDate());
  const [repayReference, setRepayReference] = useState('');
  const [repayNotes, setRepayNotes] = useState('');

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

  // Accurate per-customer reconciled ledger (never merges similar names, separates advance credits)
  const ledgerSummary = useMemo(
    () => buildCustomerDebtLedger(customers, sales, debts, debtPayments),
    [customers, sales, debts, debtPayments]
  );

  const stats = useMemo(() => {
    const unpaidInvoices = debts.filter((d) => d.status !== 'settled' && d.balance > 0);
    const alreadyCollected = debtPayments
      .filter((p) => p.status !== 'reversed' && p.purpose !== 'reversal')
      .reduce((acc, p) => acc + (p.amount || 0), 0);
    return {
      totalOutstanding: ledgerSummary.totalOutstandingDebt,
      totalAdvanceCredits: ledgerSummary.totalAdvanceCredits,
      alreadyCollected,
      unpaidInvoiceCount: unpaidInvoices.length,
      customersOwing: ledgerSummary.totalDebtAccountsWithBalance,
      flaggedCount: ledgerSummary.flaggedAccountsCount,
    };
  }, [ledgerSummary, debts, debtPayments]);

  const filteredLedgers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minVal = Number(minBalance) || 0;
    return ledgerSummary.ledgers.filter((entry) => {
      if (statusFilter === 'owing' && entry.outstandingBalance <= 0) return false;
      if (statusFilter === 'advance' && entry.advanceCreditBalance <= 0) return false;
      if (statusFilter === 'flagged' && entry.flags.length === 0) return false;
      if (minVal > 0 && entry.outstandingBalance < minVal) return false;
      if (!q) return true;
      return (
        entry.customerName.toLowerCase().includes(q) ||
        entry.customerPhone.toLowerCase().includes(q)
      );
    });
  }, [ledgerSummary.ledgers, search, statusFilter, minBalance]);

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

  const openPaymentModalForDebt = (debt: Debt, ledger?: CustomerDebtLedgerEntry) => {
    setRepayTarget({
      ledger,
      debt,
      customerId: debt.customerId,
      customerName: debt.customerName,
      maxBalance: debt.balance,
    });
    setRepayAmount(String(debt.balance));
    setRepayMethod('cash');
    setRepayPurpose('previous_debt');
    setRepayDate(todayIsoDate());
    setRepayReference('');
    setRepayNotes('');
  };

  const openPaymentModalForLedger = (ledger: CustomerDebtLedgerEntry) => {
    const firstOpenDebt = ledger.debts.find((d) => d.status !== 'settled' && d.balance > 0) || null;
    setRepayTarget({
      ledger,
      debt: firstOpenDebt,
      customerId: ledger.customerId,
      customerName: ledger.customerName,
      maxBalance: firstOpenDebt ? firstOpenDebt.balance : ledger.outstandingBalance,
    });
    setRepayAmount(String(firstOpenDebt ? firstOpenDebt.balance : ledger.outstandingBalance || ''));
    setRepayMethod('cash');
    setRepayPurpose(firstOpenDebt ? 'previous_debt' : 'advance_payment');
    setRepayDate(todayIsoDate());
    setRepayReference('');
    setRepayNotes('');
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !repayTarget) return;
    const amt = Number(repayAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setBanner({ type: 'error', text: 'Enter a valid payment amount greater than 0.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      const cust = customers.find((c) => c.id === repayTarget.customerId) || null;
      if (
        repayTarget.debt &&
        (repayPurpose === 'previous_debt' || repayPurpose === 'partial_payment') &&
        !repayNotes.trim()
      ) {
        // Use recordAllocatedPayment for full purpose-aware tracking and debt sync
        await recordAllocatedPayment(
          tenant.id,
          {
            customerId: repayTarget.customerId,
            customerName: repayTarget.customerName,
            amount: amt,
            paymentMethod: repayMethod,
            purpose: repayPurpose,
            debtId: repayTarget.debt.id,
            saleId: repayTarget.debt.saleId || undefined,
            reference: repayReference.trim(),
            paidDate: repayDate || todayIsoDate(),
            notes: repayNotes.trim() || PURPOSE_LABELS[repayPurpose],
          },
          repayTarget.debt,
          cust
        );
      } else if (repayTarget.debt && repayPurpose === 'previous_debt' && repayNotes.trim() === '__legacy__') {
        await recordDebtRepayment(
          tenant.id,
          repayTarget.debt,
          { amount: amt, paymentMethod: repayMethod, reference: repayReference.trim() },
          cust
        );
      } else {
        await recordAllocatedPayment(
          tenant.id,
          {
            customerId: repayTarget.customerId,
            customerName: repayTarget.customerName,
            amount: amt,
            paymentMethod: repayMethod,
            purpose: repayPurpose,
            debtId: repayTarget.debt?.id,
            saleId: repayTarget.debt?.saleId || undefined,
            reference: repayReference.trim(),
            paidDate: repayDate || todayIsoDate(),
            notes: repayNotes.trim() || PURPOSE_LABELS[repayPurpose],
          },
          repayTarget.debt || null,
          cust
        );
      }
      setRepayTarget(null);
      setSelectedLedger(null);
      setBanner({
        type: 'success',
        text: `Recorded ${PURPOSE_LABELS[repayPurpose]} of ${formatMoney(amt, tenant.currency)} for ${repayTarget.customerName}.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record payment.' });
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
      {/* Navy Hero Banner */}
      <div className="no-print">
        <ErpPageHero
          eyebrow="CREDIT & ACCURATE RECEIVABLES LEDGER"
          title="Customer Debt Management"
          subtitle="Reconciled per-customer balances separating current-sale payments, previous-debt repayments, and advance deposits — never auto-merging distinct customers."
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

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="RECONCILED OUTSTANDING DEBT"
          value={formatMoney(stats.totalOutstanding, tenant.currency)}
          sub={`${stats.customersOwing} account(s) with open balance`}
          icon={<Wallet className="w-5 h-5" />}
        />
        <ErpStatCard
          label="ALLOCATED COLLECTIONS"
          value={formatMoney(stats.alreadyCollected, tenant.currency)}
          sub={
            stats.totalAdvanceCredits > 0
              ? `Includes ${formatMoney(stats.totalAdvanceCredits, tenant.currency)} advance credits`
              : 'Verified repayments recorded'
          }
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="OPEN CREDIT ACCOUNTS"
          value={stats.unpaidInvoiceCount}
          sub="Open or partially paid invoices"
          icon={<Calendar className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="RECONCILIATION FLAGS"
          value={stats.flaggedCount}
          sub={stats.flaggedCount > 0 ? 'Accounts needing review' : 'All accounts reconciled cleanly'}
          icon={<Scale className="w-5 h-5" />}
          tone={stats.flaggedCount > 0 ? 'rose' : 'sky'}
        />
      </div>

      {/* View Toggle + Filters + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'ledger', label: `Customer Debt Ledger (${ledgerSummary.ledgers.length})` },
              { id: 'invoices', label: `All Debt Accounts (${debts.length})` },
              { id: 'payments', label: `Payment Allocations (${debtPayments.length})` },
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

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'ledger' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'owing' | 'all' | 'advance' | 'flagged')}
                className="px-3 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
              >
                <option value="owing">Owing Only ({stats.customersOwing})</option>
                <option value="all">All Ledger Accounts</option>
                <option value="advance">Has Advance Credit</option>
                <option value="flagged">Flagged for Review ({stats.flaggedCount})</option>
              </select>
              <input
                type="number"
                min={0}
                value={minBalance}
                onChange={(e) => setMinBalance(e.target.value)}
                placeholder="Min debt..."
                className="w-28 px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
              />
            </>
          )}
          <div className="relative w-60 sm:w-64">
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
      </div>

      {/* VIEW 1: RECONCILED CUSTOMER DEBT LEDGER */}
      {viewMode === 'ledger' && (
        filteredLedgers.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
            <ErpEmptyState
              icon={<CheckCircle2 className="w-6 h-6 text-emerald-600" />}
              title="No matching customer accounts"
              description="Adjust your filter or search query, or all customer balances are settled."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredLedgers.map((entry) => {
              const firstOpenDebt = entry.debts.find((d) => d.status !== 'settled' && d.balance > 0);
              return (
                <div
                  key={entry.ledgerKey}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {entry.customerName}
                        </h3>
                        <div className="text-xs font-mono-num text-slate-500 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3" />
                          {entry.customerPhone || 'No phone'}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        {entry.outstandingBalance > 0 ? (
                          <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-md">
                            Owing
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-md">
                            Settled
                          </span>
                        )}
                        {entry.flags.length > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 rounded-md">
                            <AlertTriangle className="w-3 h-3" />
                            {entry.flags.length} flag{entry.flags.length > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Total Sales ({entry.totalSalesCount})</div>
                        <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                          {formatMoney(entry.totalSalesAmount, tenant.currency)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase text-slate-500">Outstanding Debt</div>
                        <div className="text-lg font-extrabold font-mono-num text-amber-600 dark:text-amber-400">
                          {formatMoney(entry.outstandingBalance, tenant.currency)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Repayments</div>
                        <div className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(entry.debtRepayments, tenant.currency)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase text-slate-500">Advance Credit</div>
                        <div className="font-mono-num font-semibold text-sky-700 dark:text-sky-400">
                          {formatMoney(entry.advanceCreditBalance, tenant.currency)}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 no-print">
                    <button
                      type="button"
                      onClick={() => setSelectedLedger(entry)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Statement
                    </button>

                    <button
                      type="button"
                      onClick={() => downloadCustomerDebtStatementPdf(entry, tenant)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 rounded-lg"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      PDF
                    </button>

                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => openPaymentModalForLedger(entry)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                      >
                        Record Payment
                      </button>
                    )}

                    {firstOpenDebt && (
                      <button
                        type="button"
                        onClick={() =>
                          onSendReminder({
                            ...firstOpenDebt,
                            balance: entry.outstandingBalance,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Remind
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* VIEW 2: ALL DEBT ACCOUNTS TABLE */}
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
                    No debt accounts found.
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
                          onClick={() => openPaymentModalForDebt(d)}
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

      {/* VIEW 3: PAYMENT ALLOCATION HISTORY */}
      {viewMode === 'payments' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Purpose</th>
                <th className="py-3 px-3">Method</th>
                <th className="py-3 px-3">Reference</th>
                <th className="py-3 px-3">Recorded by</th>
                <th className="py-3 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {debtPayments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No allocated payments recorded yet.
                  </td>
                </tr>
              ) : (
                debtPayments.map((p) => {
                  const purpose =
                    p.purpose ||
                    (p.source === 'advance_payment'
                      ? 'advance_payment'
                      : p.source === 'sale_payment'
                        ? 'current_sale'
                        : 'previous_debt');
                  return (
                    <tr key={p.id}>
                      <td className="py-3 px-3 text-xs text-slate-500">
                        {p.paidDate || formatDateTime(p.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{p.customerName}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {PURPOSE_LABELS[purpose] || purpose}
                        </span>
                      </td>
                      <td className="py-3 px-3 capitalize text-xs">{p.paymentMethod.replace('_', ' ')}</td>
                      <td className="py-3 px-3 font-mono-num text-xs">{p.reference || '—'}</td>
                      <td className="py-3 px-3 text-xs text-slate-500">{p.recordedByName}</td>
                      <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(p.amount, tenant.currency)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Reconciled Customer Debt Statement Modal */}
      {selectedLedger && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Customer Debt Statement — {selectedLedger.customerName}
                </h3>
                <p className="text-xs text-slate-500">
                  {tenant.name} · {selectedLedger.customerPhone || 'No phone'}
                </p>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => downloadCustomerDebtStatementPdf(selectedLedger, tenant)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button type="button" onClick={() => setSelectedLedger(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {/* Summary Boxes */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Total Sales</div>
                  <div className="text-base font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                    {formatMoney(selectedLedger.totalSalesAmount, tenant.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                  <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Paid + Repaid</div>
                  <div className="text-base font-extrabold font-mono-num text-emerald-700 dark:text-emerald-300 mt-0.5">
                    {formatMoney(selectedLedger.paidAtSale + selectedLedger.debtRepayments, tenant.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800">
                  <div className="text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">Advance Credit</div>
                  <div className="text-base font-extrabold font-mono-num text-sky-700 dark:text-sky-300 mt-0.5">
                    {formatMoney(selectedLedger.advanceCreditBalance, tenant.currency)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                  <div className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">Outstanding Debt</div>
                  <div className="text-base font-extrabold font-mono-num text-amber-700 dark:text-amber-300 mt-0.5">
                    {formatMoney(selectedLedger.outstandingBalance, tenant.currency)}
                  </div>
                </div>
              </div>

              {/* Reconciliation Flags */}
              {selectedLedger.flags.length > 0 && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-1.5">
                  <div className="text-xs font-bold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Reconciliation Notices (Flagged for Verification — Records Preserved)
                  </div>
                  <ul className="list-disc pl-5 text-xs text-rose-700 dark:text-rose-300 space-y-0.5">
                    {selectedLedger.flags.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Debt Accounts */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Debt Accounts ({selectedLedger.debts.length})
                </div>
                {selectedLedger.debts.length === 0 ? (
                  <div className="text-xs text-slate-500">No separate debt documents recorded.</div>
                ) : (
                  selectedLedger.debts.map((d) => (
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
                            onClick={() => openPaymentModalForDebt(d, selectedLedger)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg no-print"
                          >
                            Allocate Payment
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Payment History */}
              {selectedLedger.payments.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Allocated Payments ({selectedLedger.payments.length})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl text-xs">
                    {selectedLedger.payments.map((p) => (
                      <div key={p.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {PURPOSE_LABELS[p.purpose || 'previous_debt']}
                          </span>
                          <span className="text-slate-500 ml-2 capitalize">
                            · {p.paymentMethod.replace('_', ' ')} {p.reference ? `(${p.reference})` : ''}
                          </span>
                        </div>
                        <div className="text-right font-mono-num">
                          <span className="font-bold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(p.amount, tenant.currency)}
                          </span>
                          <span className="text-[11px] text-slate-400 ml-2">
                            {p.paidDate || formatDate(p.createdAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Purpose-Aware Record Payment Modal */}
      {repayTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Record Allocated Customer Payment
              </h3>
              <button type="button" onClick={() => setRepayTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs space-y-1">
              <div className="font-bold text-slate-900 dark:text-white">{repayTarget.customerName}</div>
              <div className="text-slate-500">
                Open balance on selected account:{' '}
                <strong className="font-mono-num text-amber-600 dark:text-amber-400">
                  {formatMoney(repayTarget.maxBalance, tenant.currency)}
                </strong>
              </div>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Purpose *
                </label>
                <select
                  value={repayPurpose}
                  onChange={(e) => setRepayPurpose(e.target.value as PaymentPurpose)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  {(Object.keys(PURPOSE_LABELS) as PaymentPurpose[]).map((pk) => (
                    <option key={pk} value={pk}>
                      {PURPOSE_LABELS[pk]}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Advance deposits are tracked separately and will not distort prior sales debt.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Amount ({tenant.currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="any"
                    value={repayAmount}
                    onChange={(e) => setRepayAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={repayDate}
                    onChange={(e) => setRepayDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={repayMethod}
                    onChange={(e) => setRepayMethod(e.target.value as ExpensePaymentMethod)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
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
                    Reference
                  </label>
                  <input
                    type="text"
                    value={repayReference}
                    onChange={(e) => setRepayReference(e.target.value)}
                    placeholder="M-Pesa / Receipt #"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Allocation Notes
                </label>
                <input
                  type="text"
                  value={repayNotes}
                  onChange={(e) => setRepayNotes(e.target.value)}
                  placeholder="Optional note explaining how payment is allocated..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRepayTarget(null)}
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
