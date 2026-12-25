import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Download,
  Edit3,
  History,
  Mail,
  MapPin,
  Package,
  Phone,
  Plus,
  Search,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import {
  createSupplier,
  deleteSupplier,
  recordSupplierTransaction,
  updateSupplier,
} from '../lib/firestoreService';
import { formatDate, formatMoney, todayIsoDate } from '../lib/format';
import type {
  ExpensePaymentMethod,
  Supplier,
  SupplierTransaction,
  Tenant,
} from '../types/erp';

interface SuppliersViewProps {
  tenant: Tenant;
  suppliers: Supplier[];
  supplierTransactions: SupplierTransaction[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

type SuppliersTab = 'directory' | 'ledger';

export const SuppliersView: React.FC<SuppliersViewProps> = ({
  tenant,
  suppliers,
  supplierTransactions,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [activeTab, setActiveTab] = useState<SuppliersTab>('directory');
  const [search, setSearch] = useState('');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'owing' | 'settled'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [ledgerPage, setLedgerPage] = useState(1);

  // Create / Edit Supplier Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [productsSupplied, setProductsSupplied] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [notes, setNotes] = useState('');

  // Record Purchase / Payment Modal
  const [txSupplier, setTxSupplier] = useState<Supplier | null>(null);
  const [txType, setTxType] = useState<'purchase' | 'payment'>('purchase');
  const [txAmount, setTxAmount] = useState('');
  const [txMethod, setTxMethod] = useState<ExpensePaymentMethod>('bank_transfer');
  const [txDate, setTxDate] = useState(todayIsoDate());
  const [txReference, setTxReference] = useState('');
  const [txItemsSummary, setTxItemsSummary] = useState('');
  const [txNotes, setTxNotes] = useState('');

  // History Drawer
  const [historySupplier, setHistorySupplier] = useState<Supplier | null>(null);

  // Confirm Delete
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const stats = useMemo(() => {
    const active = suppliers.filter((s) => s.isActive !== false);
    const totalPurchased = active.reduce((acc, s) => acc + (s.totalPurchased || 0), 0);
    const totalPaid = active.reduce((acc, s) => acc + (s.totalPaid || 0), 0);
    const totalOutstanding = active.reduce((acc, s) => acc + (s.outstandingBalance || 0), 0);
    const withBalance = active.filter((s) => (s.outstandingBalance || 0) > 0).length;
    return {
      count: active.length,
      totalPurchased,
      totalPaid,
      totalOutstanding,
      withBalance,
    };
  }, [suppliers]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (balanceFilter === 'owing' && (s.outstandingBalance || 0) <= 0) return false;
      if (balanceFilter === 'settled' && (s.outstandingBalance || 0) > 0) return false;
      if (q) {
        return (
          s.name.toLowerCase().includes(q) ||
          (s.contactPerson || '').toLowerCase().includes(q) ||
          (s.phone || '').toLowerCase().includes(q) ||
          (s.productsSupplied || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [suppliers, search, balanceFilter]);

  const paginatedSuppliers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSuppliers.slice(start, start + pageSize);
  }, [filteredSuppliers, page, pageSize]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return supplierTransactions.filter((t) => {
      if (!q) return true;
      return (
        t.supplierName.toLowerCase().includes(q) ||
        (t.reference || '').toLowerCase().includes(q) ||
        (t.itemsSummary || '').toLowerCase().includes(q)
      );
    });
  }, [supplierTransactions, search]);

  const paginatedLedger = useMemo(() => {
    const start = (ledgerPage - 1) * 20;
    return filteredTransactions.slice(start, start + 20);
  }, [filteredTransactions, ledgerPage]);

  const historySupplierTxs = useMemo(() => {
    if (!historySupplier) return [];
    return supplierTransactions.filter((t) => t.supplierId === historySupplier.id);
  }, [historySupplier, supplierTransactions]);

  const openNewModal = () => {
    setEditing(null);
    setName('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setProductsSupplied('');
    setOpeningBalance('0');
    setNotes('');
    setFormOpen(true);
  };

  const openEditModal = (s: Supplier) => {
    setEditing(s);
    setName(s.name);
    setContactPerson(s.contactPerson || '');
    setPhone(s.phone || '');
    setEmail(s.email || '');
    setAddress(s.address || '');
    setProductsSupplied(s.productsSupplied || '');
    setOpeningBalance(String(s.outstandingBalance || 0));
    setNotes(s.notes || '');
    setFormOpen(true);
  };

  const openTxModal = (s: Supplier, type: 'purchase' | 'payment') => {
    setTxSupplier(s);
    setTxType(type);
    setTxAmount(type === 'payment' && s.outstandingBalance > 0 ? String(s.outstandingBalance) : '');
    setTxMethod('bank_transfer');
    setTxDate(todayIsoDate());
    setTxReference('');
    setTxItemsSummary('');
    setTxNotes('');
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!name.trim()) {
      setFeedback({ type: 'err', text: 'Supplier name is required.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      if (editing) {
        await updateSupplier(tenant.id, editing.id, {
          name: name.trim(),
          contactPerson: contactPerson.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          productsSupplied: productsSupplied.trim(),
          notes: notes.trim(),
        });
        setFeedback({ type: 'ok', text: `Updated supplier "${name.trim()}".` });
      } else {
        const opening = Math.max(0, Number(openingBalance) || 0);
        await createSupplier(tenant.id, {
          name: name.trim(),
          contactPerson: contactPerson.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          productsSupplied: productsSupplied.trim(),
          openingBalance: opening,
          notes: notes.trim(),
        });
        setFeedback({ type: 'ok', text: `Supplier "${name.trim()}" registered.` });
      }
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not save supplier.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !txSupplier) return;
    const amt = Number(txAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'err', text: 'Enter a valid amount greater than 0.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await recordSupplierTransaction(tenant.id, txSupplier, {
        type: txType,
        amount: amt,
        paymentMethod: txMethod,
        reference: txReference.trim(),
        transactionDate: txDate || todayIsoDate(),
        itemsSummary: txItemsSummary.trim(),
        notes: txNotes.trim(),
      });
      setFeedback({
        type: 'ok',
        text:
          txType === 'purchase'
            ? `Recorded supplier purchase of ${formatMoney(amt, cur)} from ${txSupplier.name}.`
            : `Recorded payment of ${formatMoney(amt, cur)} to ${txSupplier.name}.`,
      });
      setTxSupplier(null);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to record supplier transaction.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !canWrite || !isOwner) return;
    setBusy(true);
    setFeedback(null);
    try {
      await deleteSupplier(tenant.id, deleteTarget);
      setFeedback({ type: 'ok', text: `Deleted supplier "${deleteTarget.name}".` });
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to delete supplier.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const supRows = suppliers.map((s) => ({
      'Supplier Name': s.name,
      'Contact Person': s.contactPerson,
      Phone: s.phone,
      Email: s.email,
      Address: s.address,
      'Products Supplied': s.productsSupplied,
      'Total Purchased': s.totalPurchased,
      'Total Paid': s.totalPaid,
      'Outstanding Balance': s.outstandingBalance,
      Notes: s.notes,
    }));
    const txRows = supplierTransactions.map((t) => ({
      Date: t.transactionDate,
      Supplier: t.supplierName,
      Type: t.type === 'purchase' ? 'Purchase' : 'Payment',
      Amount: t.amount,
      Method: t.paymentMethod.replace('_', ' '),
      Reference: t.reference,
      'Items / Summary': t.itemsSummary,
      'Recorded By': t.recordedByName,
      Notes: t.notes,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(supRows), 'Suppliers');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txRows), 'Supplier Ledger');
    XLSX.writeFile(wb, `${tenant.name.replace(/\s+/g, '_')}_Suppliers_${todayIsoDate()}.xlsx`);
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="PROCUREMENT & PAYABLES"
        title="Suppliers Management"
        subtitle="Manage wholesale suppliers, supplied product lines, purchase invoices, supplier payments, and outstanding payables."
        icon={<Truck className="w-4 h-4 text-white" />}
        actions={
          <>
            <button type="button" onClick={handleExportExcel} className="erp-btn-hero-secondary">
              <Download className="w-4 h-4" />
              Export Excel
            </button>
            {canWrite && (
              <button type="button" onClick={openNewModal} className="erp-btn-hero-primary">
                <Plus className="w-4 h-4" />
                Add Supplier
              </button>
            )}
          </>
        }
      />

      {!canWrite && readOnlyReason && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4 Base44 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="REGISTERED SUPPLIERS"
          value={stats.count}
          sub={`${stats.withBalance} with open payable balance`}
          icon={<Building2 className="w-5 h-5" />}
        />
        <ErpStatCard
          label="TOTAL PURCHASES"
          value={formatMoney(stats.totalPurchased, cur)}
          sub="Cumulative supplier invoices"
          icon={<Package className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="TOTAL PAID TO SUPPLIERS"
          value={formatMoney(stats.totalPaid, cur)}
          sub="Settled supplier payments"
          icon={<Wallet className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="OUTSTANDING PAYABLES"
          value={formatMoney(stats.totalOutstanding, cur)}
          sub="Balance owed to suppliers"
          icon={<Truck className="w-5 h-5" />}
          tone={stats.totalOutstanding > 0 ? 'amber' : 'navy'}
        />
      </div>

      {/* Tabs + Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('directory')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeTab === 'directory'
                ? 'bg-[#132B67] text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Supplier Directory ({suppliers.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ledger')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeTab === 'ledger'
                ? 'bg-[#132B67] text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Purchase & Payment Ledger ({supplierTransactions.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'directory' && (
            <select
              value={balanceFilter}
              onChange={(e) => {
                setBalanceFilter(e.target.value as 'all' | 'owing' | 'settled');
                setPage(1);
              }}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="all">All Suppliers</option>
              <option value="owing">With Balance Owed</option>
              <option value="settled">Settled (Zero Balance)</option>
            </select>
          )}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
                setLedgerPage(1);
              }}
              placeholder="Search supplier, phone, product..."
              className="pl-8 pr-3 py-2 text-xs w-60 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
        </div>
      </div>

      {/* TAB 1: SUPPLIER DIRECTORY */}
      {activeTab === 'directory' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Products Supplied</th>
                  <th className="py-3 px-4 text-right">Total Purchased</th>
                  <th className="py-3 px-4 text-right">Total Paid</th>
                  <th className="py-3 px-4 text-right">Balance Owed</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <ErpEmptyState
                        icon={<Truck className="w-6 h-6" />}
                        title="No suppliers recorded yet"
                        description="Add wholesale distributors, pharmaceutical vendors, or agro-input suppliers to track purchases and balances."
                        action={
                          canWrite ? (
                            <button
                              type="button"
                              onClick={openNewModal}
                              className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                            >
                              Add First Supplier
                            </button>
                          ) : undefined
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedSuppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 dark:text-white">{s.name}</div>
                        {s.address && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[200px]">{s.address}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 space-y-0.5">
                        {s.contactPerson && (
                          <div className="font-medium text-slate-800 dark:text-slate-200">{s.contactPerson}</div>
                        )}
                        {s.phone && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 font-mono-num">
                            <Phone className="w-3 h-3" />
                            {s.phone}
                          </div>
                        )}
                        {s.email && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-1">
                            <Mail className="w-3 h-3" />
                            {s.email}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-[220px]">
                        <span className="line-clamp-2">{s.productsSupplied || '—'}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                        {formatMoney(s.totalPurchased, cur)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(s.totalPaid, cur)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-bold">
                        <span
                          className={
                            s.outstandingBalance > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {formatMoney(s.outstandingBalance, cur)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canWrite && (
                            <>
                              <button
                                type="button"
                                onClick={() => openTxModal(s, 'purchase')}
                                title="Record Purchase Invoice"
                                className="px-2 py-1 text-[11px] font-semibold bg-[#EEF2FB] dark:bg-sky-950/50 text-[#132B67] dark:text-sky-300 hover:bg-sky-100 rounded-lg"
                              >
                                + Purchase
                              </button>
                              <button
                                type="button"
                                onClick={() => openTxModal(s, 'payment')}
                                title="Record Supplier Payment"
                                className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 rounded-lg"
                              >
                                Pay
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setHistorySupplier(s)}
                            title="View History"
                            className="p-1.5 text-slate-500 hover:text-[#132B67] hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditModal(s)}
                              title="Edit Supplier"
                              className="p-1.5 text-slate-500 hover:text-[#132B67] hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canWrite && isOwner && s.outstandingBalance === 0 && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(s)}
                              title="Delete Supplier"
                              className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <ErpTablePagination
            totalItems={filteredSuppliers.length}
            currentPage={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}

      {/* TAB 2: PURCHASE & PAYMENT LEDGER */}
      {activeTab === 'ledger' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-[11px] font-bold uppercase text-slate-500">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Reference / Items</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Recorded By</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <ErpEmptyState
                        icon={<History className="w-6 h-6" />}
                        title="No supplier transactions yet"
                        description="Record a supplier purchase order or payment from the Supplier Directory to populate this ledger."
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedLedger.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono-num whitespace-nowrap">{formatDate(tx.transactionDate)}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">{tx.supplierName}</td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            tx.type === 'purchase'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {tx.type === 'purchase' ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          {tx.type === 'purchase' ? 'Purchase' : 'Payment'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        <div className="font-mono-num text-[11px] font-semibold">{tx.reference || '—'}</div>
                        {tx.itemsSummary && <div className="text-[11px] text-slate-500">{tx.itemsSummary}</div>}
                      </td>
                      <td className="py-2.5 px-4 capitalize">{tx.paymentMethod.replace('_', ' ')}</td>
                      <td className="py-2.5 px-4 text-slate-500">{tx.recordedByName}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(tx.amount, cur)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <ErpTablePagination
            totalItems={filteredTransactions.length}
            currentPage={ledgerPage}
            pageSize={20}
            onPageChange={setLedgerPage}
          />
        </div>
      )}

      {/* ADD / EDIT SUPPLIER MODAL */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-lg w-full shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Supplier' : 'Register New Supplier'}
              </h2>
              <button type="button" onClick={() => setFormOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSupplier} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Supplier / Company Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. MedPharma Wholesale TZ"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Contact Person</label>
                  <input
                    type="text"
                    value={contactPerson}
                    onChange={(e) => setContactPerson(e.target.value)}
                    placeholder="Account manager name"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+255 7XX XXX XXX"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Email Address</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="orders@supplier.co.tz"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Address / Location</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Kariakoo, Dar es Salaam"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Products Supplied</label>
                  <input
                    type="text"
                    value={productsSupplied}
                    onChange={(e) => setProductsSupplied(e.target.value)}
                    placeholder="e.g. Fertility supplements, Test kits, Fertilizers, Seeds"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                {!editing && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold mb-1">Opening Payable Balance ({cur})</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={openingBalance}
                      onChange={(e) => setOpeningBalance(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Payment terms, delivery days, bank account..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl disabled:opacity-50"
                >
                  {busy ? 'Saving...' : editing ? 'Save Changes' : 'Create Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECORD PURCHASE OR PAYMENT MODAL */}
      {txSupplier && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {txType === 'purchase' ? 'Record Supplier Purchase' : 'Record Supplier Payment'}
                </h2>
                <p className="text-xs text-slate-500">
                  {txSupplier.name} · Current Balance: {formatMoney(txSupplier.outstandingBalance, cur)}
                </p>
              </div>
              <button type="button" onClick={() => setTxSupplier(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordTx} className="p-5 space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTxType('purchase')}
                  className={`py-2 text-xs font-semibold rounded-xl border ${
                    txType === 'purchase'
                      ? 'bg-[#132B67] text-white border-[#132B67]'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Purchase Invoice (+Owed)
                </button>
                <button
                  type="button"
                  onClick={() => setTxType('payment')}
                  className={`py-2 text-xs font-semibold rounded-xl border ${
                    txType === 'payment'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Payment Sent (-Owed)
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Amount ({cur}) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="1"
                    value={txAmount}
                    onChange={(e) => setTxAmount(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Method</label>
                  <select
                    value={txMethod}
                    onChange={(e) => setTxMethod(e.target.value as ExpensePaymentMethod)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Invoice / Receipt Ref</label>
                  <input
                    type="text"
                    value={txReference}
                    onChange={(e) => setTxReference(e.target.value)}
                    placeholder="INV-2026-001"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  {txType === 'purchase' ? 'Items Purchased Summary' : 'Payment Description'}
                </label>
                <input
                  type="text"
                  value={txItemsSummary}
                  onChange={(e) => setTxItemsSummary(e.target.value)}
                  placeholder={txType === 'purchase' ? 'e.g. 20 boxes Folic Acid, 10 packs Test Kits' : 'e.g. Settlement for INV-001'}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <input
                  type="text"
                  value={txNotes}
                  onChange={(e) => setTxNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTxSupplier(null)}
                  className="px-4 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl disabled:opacity-50"
                >
                  {busy ? 'Recording...' : txType === 'purchase' ? 'Save Purchase' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUPPLIER HISTORY MODAL */}
      {historySupplier && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">{historySupplier.name} — History</h2>
                <p className="text-xs text-slate-500">
                  Purchased: {formatMoney(historySupplier.totalPurchased, cur)} · Paid:{' '}
                  {formatMoney(historySupplier.totalPaid, cur)} · Balance:{' '}
                  {formatMoney(historySupplier.outstandingBalance, cur)}
                </p>
              </div>
              <button type="button" onClick={() => setHistorySupplier(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5">
              {historySupplierTxs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">No transactions recorded for this supplier yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {historySupplierTxs.map((tx) => (
                    <div key={tx.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {tx.type === 'purchase' ? 'Purchase Invoice' : 'Payment Sent'}{' '}
                          {tx.reference && <span className="font-mono-num text-slate-500">({tx.reference})</span>}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatDate(tx.transactionDate)} · {tx.paymentMethod.replace('_', ' ')} · {tx.recordedByName}
                        </div>
                        {tx.itemsSummary && <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{tx.itemsSummary}</div>}
                      </div>
                      <div
                        className={`font-mono-num font-bold ${
                          tx.type === 'purchase'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {tx.type === 'purchase' ? '+' : '-'}
                        {formatMoney(tx.amount, cur)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl animate-modal-in">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Delete Supplier?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Remove <strong>{deleteTarget.name}</strong> from your active supplier directory? Historical audit records are preserved.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl disabled:opacity-50"
              >
                {busy ? 'Deleting...' : 'Delete Supplier'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
