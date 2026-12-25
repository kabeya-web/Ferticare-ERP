import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Edit3,
  Eye,
  FileImage,
  Plus,
  Receipt,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { createExpense, updateExpense, voidExpense } from '../lib/firestoreService';
import {
  compressImageToDataUrl,
  formatDate,
  formatMoney,
  isSafeMediaUrl,
  todayIsoDate,
} from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import type { Expense, ExpensePaymentMethod, Tenant } from '../types/erp';

interface ExpensesViewProps {
  tenant: Tenant;
  expenses: Expense[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

const DEFAULT_CATEGORIES = [
  'Rent',
  'Utilities & Electricity',
  'Staff Salaries & Allowances',
  'Transport & Delivery',
  'Packaging & Supplies',
  'Licensing & Regulatory',
  'Marketing & SMS Credits',
  'Equipment & Maintenance',
  'Cleaning & Security',
  'Other',
];

export function ExpensesView({
  tenant,
  expenses,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}: ExpensesViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [showVoided, setShowVoided] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Add / Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Rent');
  const [customCategory, setCustomCategory] = useState('');
  const [addingCustomCat, setAddingCustomCat] = useState(false);
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayIsoDate());
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>('cash');
  const [description, setDescription] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);

  // View Receipt modal & Void confirmation
  const [viewReceiptExpense, setViewReceiptExpense] = useState<Expense | null>(null);
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const allCategories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const e of expenses) {
      if (e.category) set.add(e.category);
    }
    return Array.from(set);
  }, [expenses]);

  const activeExpenses = useMemo(
    () => expenses.filter((e) => e.status !== 'voided'),
    [expenses]
  );

  const stats = useMemo(() => {
    const thisMonthPrefix = todayIsoDate().slice(0, 7);
    const thisMonthTotal = activeExpenses
      .filter((e) => (e.expenseDate || '').startsWith(thisMonthPrefix))
      .reduce((acc, e) => acc + (e.amount || 0), 0);
    const allTimeTotal = activeExpenses.reduce((acc, e) => acc + (e.amount || 0), 0);
    return {
      count: activeExpenses.length,
      thisMonthTotal,
      allTimeTotal,
    };
  }, [activeExpenses]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses
      .filter((e) => {
        if (!showVoided && e.status === 'voided') return false;
        if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          (e.title || '').toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          e.recordedByName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.expenseDate || '').localeCompare(a.expenseDate || ''));
  }, [expenses, showVoided, categoryFilter, search]);

  const paginatedExpenses = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredExpenses.slice(start, start + pageSize);
  }, [filteredExpenses, page, pageSize]);

  const openCreateModal = () => {
    setEditing(null);
    setTitle('');
    setCategory(DEFAULT_CATEGORIES[0]);
    setCustomCategory('');
    setAddingCustomCat(false);
    setAmount('');
    setExpenseDate(todayIsoDate());
    setPaymentMethod('cash');
    setDescription('');
    setReceiptUrl('');
    setShowModal(true);
  };

  const openEditModal = (exp: Expense) => {
    setEditing(exp);
    setTitle(exp.title || exp.description || '');
    setCategory(exp.category || 'Other');
    setCustomCategory('');
    setAddingCustomCat(false);
    setAmount(String(exp.amount || 0));
    setExpenseDate(exp.expenseDate || todayIsoDate());
    setPaymentMethod(exp.paymentMethod || 'cash');
    setDescription(exp.description || '');
    setReceiptUrl(exp.receiptUrl || '');
    setShowModal(true);
  };

  const handleReceiptUpload = async (file: File) => {
    setUploadingReceipt(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 0.78);
      setReceiptUrl(dataUrl);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to process receipt image.',
      });
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const chosenCat = addingCustomCat ? customCategory.trim() : category;
    const numericAmt = Number(amount);
    if (!title.trim()) {
      setBanner({ type: 'error', text: 'Expense title is required.' });
      return;
    }
    if (!chosenCat) {
      setBanner({ type: 'error', text: 'Expense category is required.' });
      return;
    }
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setBanner({ type: 'error', text: 'Expense amount must be greater than 0.' });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      if (editing) {
        await updateExpense(tenant.id, editing, {
          title: title.trim(),
          category: chosenCat,
          description: description.trim() || title.trim(),
          amount: numericAmt,
          paymentMethod,
          expenseDate: expenseDate || todayIsoDate(),
          receiptUrl,
        });
        setBanner({ type: 'success', text: `Updated expense "${title.trim()}".` });
      } else {
        await createExpense(tenant.id, {
          title: title.trim(),
          category: chosenCat,
          description: description.trim() || title.trim(),
          amount: numericAmt,
          paymentMethod,
          expenseDate: expenseDate || todayIsoDate(),
          receiptUrl,
        });
        setBanner({ type: 'success', text: `Recorded operating expense "${title.trim()}".` });
      }
      setShowModal(false);
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save expense.' });
    } finally {
      setSaving(false);
    }
  };

  const handleVoid = async (exp: Expense) => {
    if (!isOwner || !canWrite) return;
    setSaving(true);
    try {
      await voidExpense(tenant.id, exp);
      setConfirmVoidId(null);
      setBanner({
        type: 'success',
        text: `Voided expense "${exp.title || exp.description}". Excluded from totals and logged in Audit Trail.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to void expense.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <ErpPageHero
        eyebrow="COST CONTROL & DISBURSEMENTS"
        title="Operating Expenses"
        subtitle="Track daily operating costs with editable expense dates, receipt attachments, and audit-safe voiding."
        icon={<Receipt className="w-4 h-4 text-white" />}
        actions={
          canWrite ? (
            <button type="button" onClick={openCreateModal} className="erp-btn-hero-primary">
              <Plus className="w-4 h-4" />
              Record Expense
            </button>
          ) : undefined
        }
      />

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

      {/* 3 Unified Base44 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ErpStatCard
          featured
          label="THIS MONTH"
          value={formatMoney(stats.thisMonthTotal, tenant.currency)}
          sub="Calculated by actual expense date"
          icon={<Calendar className="w-5 h-5" />}
        />
        <ErpStatCard
          label="ALL TIME EXPENSES"
          value={formatMoney(stats.allTimeTotal, tenant.currency)}
          sub="Excludes savings & voided records"
          icon={<Receipt className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="RECORDED ENTRIES"
          value={stats.count.toLocaleString()}
          sub="Active operating expense records"
          icon={<Receipt className="w-5 h-5" />}
          tone="sky"
        />
      </div>

      {/* Filters + History Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="all">All Categories</option>
              {allCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showVoided}
                onChange={(e) => setShowVoided(e.target.checked)}
                className="rounded text-[#132B67]"
              />
              Show voided entries
            </label>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, category, note..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Title</th>
                <th className="py-3 px-3">Category</th>
                <th className="py-3 px-3">Method</th>
                <th className="py-3 px-3 text-right">Amount</th>
                <th className="py-3 px-3 text-center">Receipt</th>
                <th className="py-3 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredExpenses.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <ErpEmptyState
                      icon={<Receipt className="w-6 h-6" />}
                      title="No operating expenses found"
                      description="Record daily operating costs or import historical expenses from Excel."
                    />
                  </td>
                </tr>
              ) : (
                paginatedExpenses.map((exp) => {
                  const isVoided = exp.status === 'voided';
                  return (
                    <tr
                      key={exp.id}
                      className={isVoided ? 'opacity-50 line-through bg-slate-50/60 dark:bg-slate-800/30' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'}
                    >
                      <td className="py-3 px-3 whitespace-nowrap font-mono-num text-xs">
                        {formatDate(exp.expenseDate)}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {exp.title || exp.description}
                        </div>
                        {exp.description && exp.description !== exp.title && (
                          <div className="text-[11px] text-slate-500 truncate max-w-[240px]">
                            {exp.description}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-md">
                          {exp.category}
                        </span>
                      </td>
                      <td className="py-3 px-3 capitalize text-xs text-slate-600 dark:text-slate-300">
                        {exp.paymentMethod.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(exp.amount, tenant.currency)}
                      </td>
                      <td className="py-3 px-3 text-center">
                        {exp.receiptUrl && isSafeMediaUrl(exp.receiptUrl) ? (
                          <button
                            type="button"
                            onClick={() => setViewReceiptExpense(exp)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 rounded-lg hover:bg-sky-100"
                          >
                            <Eye className="w-3 h-3" />
                            View
                          </button>
                        ) : (
                          <span className="text-slate-400 text-xs">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {!isVoided && canWrite && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(exp)}
                              title="Edit expense"
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            {isOwner && (
                              confirmVoidId === exp.id ? (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleVoid(exp)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                                >
                                  Confirm Void
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmVoidId(exp.id)}
                                  title="Void expense"
                                  className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                                >
                                  <Ban className="w-4 h-4" />
                                </button>
                              )
                            )}
                          </div>
                        )}
                        {isVoided && <span className="text-[11px] font-semibold text-rose-500">Voided</span>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <ErpTablePagination
          totalItems={filteredExpenses.length}
          currentPage={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>

      {/* Add / Edit Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Operating Expense' : 'Record Operating Expense'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Expense title *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Monthly shop electricity bill (LUKU)"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Category *
                    </label>
                    <button
                      type="button"
                      onClick={() => setAddingCustomCat((v) => !v)}
                      className="text-[11px] font-semibold text-[#132B67] dark:text-sky-300 hover:underline"
                    >
                      {addingCustomCat ? 'Choose preset' : '+ Custom'}
                    </button>
                  </div>
                  {addingCustomCat ? (
                    <input
                      type="text"
                      required
                      value={customCategory}
                      onChange={(e) => setCustomCategory(e.target.value)}
                      placeholder="Enter new category name"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  ) : (
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      {allCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Amount ({tenant.currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="any"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Actual expense date *
                  </label>
                  <input
                    type="date"
                    required
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Payment method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as ExpensePaymentMethod)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="cash">Cash</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="card">Card</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes / vendor reference
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional receipt number, vendor name, or explanation..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              {/* Receipt Image Upload */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Receipt photo (optional)
                </label>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 rounded-xl cursor-pointer hover:bg-sky-100">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingReceipt ? 'Processing...' : receiptUrl ? 'Replace Receipt' : 'Upload Receipt'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleReceiptUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {receiptUrl && (
                    <button
                      type="button"
                      onClick={() => setReceiptUrl('')}
                      className="text-xs font-semibold text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
                {receiptUrl && isSafeMediaUrl(receiptUrl) && (
                  <img
                    src={receiptUrl}
                    alt="Receipt preview"
                    className="mt-2.5 h-28 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                  />
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingReceipt}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Receipt Modal */}
      {viewReceiptExpense && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-3 animate-modal-in">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileImage className="w-4 h-4 text-[#132B67] dark:text-sky-300" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {viewReceiptExpense.title || viewReceiptExpense.description}
                </h3>
              </div>
              <button type="button" onClick={() => setViewReceiptExpense(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            {viewReceiptExpense.receiptUrl && isSafeMediaUrl(viewReceiptExpense.receiptUrl) && (
              <img
                src={viewReceiptExpense.receiptUrl}
                alt="Expense receipt"
                className="w-full max-h-[70vh] object-contain rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
              />
            )}
            <div className="text-xs text-slate-500 flex justify-between">
              <span>{formatDate(viewReceiptExpense.expenseDate)} · {viewReceiptExpense.category}</span>
              <strong className="font-mono-num text-slate-900 dark:text-white">
                {formatMoney(viewReceiptExpense.amount, tenant.currency)}
              </strong>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
