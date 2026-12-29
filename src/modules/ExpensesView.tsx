import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileImage,
  FileSpreadsheet,
  FolderCog,
  Plus,
  Receipt,
  Search,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  createExpense,
  createExpenseCategory,
  deleteExpense,
  deleteOrReassignExpenseCategory,
  fetchTenantSettings,
  listExpenseCategories,
  saveTenantSettings,
  updateExpense,
  updateExpenseCategory,
  voidExpense,
} from '../lib/firestoreService';
import {
  createPettyCashEntry,
  listPettyCashEntries,
  voidPettyCashEntry,
} from '../lib/pharmacyService';
import {
  compressImageToDataUrl,
  downloadCsv,
  formatDate,
  formatMoney,
  isSafeMediaUrl,
  todayIsoDate,
} from '../lib/format';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import type {
  Expense,
  ExpenseCategory,
  ExpensePaymentMethod,
  PettyCashEntry,
  Tenant,
  TenantSettings,
} from '../types/erp';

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

  // View Receipt modal, Void & Delete confirmation
  const [viewReceiptExpense, setViewReceiptExpense] = useState<Expense | null>(null);
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);
  const [confirmDeleteExpense, setConfirmDeleteExpense] = useState<Expense | null>(null);

  // Custom & Built-in Expense Categories Manager
  const [customCategories, setCustomCategories] = useState<ExpenseCategory[]>([]);
  const [tenantSettings, setTenantSettings] = useState<TenantSettings | null>(null);
  const [hiddenBuiltIns, setHiddenBuiltIns] = useState<string[]>([]);
  const [showCatManager, setShowCatManager] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState('');
  const [editingCatDesc, setEditingCatDesc] = useState('');
  const [deletingCat, setDeletingCat] = useState<ExpenseCategory | null>(null);
  const [deletingBuiltInName, setDeletingBuiltInName] = useState<string | null>(null);
  const [reassignTarget, setReassignTarget] = useState('Other');

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Petty Cash Ledger state
  const [activeSection, setActiveSection] = useState<'expenses' | 'petty_cash'>('expenses');
  const [pettyEntries, setPettyEntries] = useState<PettyCashEntry[]>([]);
  const [pcType, setPcType] = useState<'top_up' | 'disbursement' | 'return'>('disbursement');
  const [pcTitle, setPcTitle] = useState('');
  const [pcCategory, setPcCategory] = useState('Transport & Delivery');
  const [pcAmount, setPcAmount] = useState('');
  const [pcDate, setPcDate] = useState(todayIsoDate());
  const [pcRef, setPcRef] = useState('');
  const [pcNotes, setPcNotes] = useState('');

  const loadPettyCash = async () => {
    try {
      const list = await listPettyCashEntries(tenant.id);
      setPettyEntries(list);
    } catch {
      // non-fatal
    }
  };

  const loadCategories = async () => {
    try {
      const [list, st] = await Promise.all([
        listExpenseCategories(tenant.id),
        fetchTenantSettings(tenant.id),
      ]);
      setCustomCategories(list);
      setTenantSettings(st);
      setHiddenBuiltIns(st?.hiddenExpenseCategories || []);
    } catch {
      // non-fatal fallback to default + existing expense categories
    }
  };

  useEffect(() => {
    loadCategories();
    loadPettyCash();
  }, [tenant.id]);

  const activeBuiltInCategories = useMemo(() => {
    const hiddenSet = new Set(hiddenBuiltIns.map((h) => h.toLowerCase()));
    return DEFAULT_CATEGORIES.filter((d) => !hiddenSet.has(d.toLowerCase()));
  }, [hiddenBuiltIns]);

  // Categories available when recording a new expense (excludes deleted built-ins and inactive custom categories)
  const selectableCategories = useMemo(() => {
    const hiddenSet = new Set(hiddenBuiltIns.map((h) => h.toLowerCase()));
    const set = new Set<string>(activeBuiltInCategories);
    for (const c of customCategories) {
      if (c.isActive && c.name && !hiddenSet.has(c.name.toLowerCase())) set.add(c.name);
    }
    if (set.size === 0) set.add('Other');
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeBuiltInCategories, customCategories, hiddenBuiltIns]);

  // Filter dropdown includes historical expense categories too so old expenses remain filterable
  const allCategories = useMemo(() => {
    const set = new Set<string>(selectableCategories);
    for (const e of expenses) {
      if (e.category) set.add(e.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expenses, selectableCategories]);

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
    setCategory(selectableCategories[0] || 'Other');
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
      if (addingCustomCat && chosenCat) {
        const exists = customCategories.some(
          (c) => c.name.toLowerCase() === chosenCat.toLowerCase()
        );
        if (!exists && !DEFAULT_CATEGORIES.some((d) => d.toLowerCase() === chosenCat.toLowerCase())) {
          await createExpenseCategory(tenant.id, { name: chosenCat }).catch(() => {});
          await loadCategories();
        }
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

  const handleDeleteExpense = async () => {
    if (!isOwner || !canWrite || !confirmDeleteExpense) return;
    setSaving(true);
    try {
      await deleteExpense(tenant.id, confirmDeleteExpense.id, {
        title: confirmDeleteExpense.title || confirmDeleteExpense.description,
        category: confirmDeleteExpense.category,
        amount: confirmDeleteExpense.amount,
      });
      setBanner({
        type: 'success',
        text: `Deleted expense "${confirmDeleteExpense.title || confirmDeleteExpense.description}". Financial totals updated & logged in Audit Trail.`,
      });
      setConfirmDeleteExpense(null);
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to delete expense.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim() || !canWrite) return;
    setSaving(true);
    try {
      await createExpenseCategory(tenant.id, {
        name: newCatName.trim(),
        description: newCatDesc.trim(),
      });
      setNewCatName('');
      setNewCatDesc('');
      await loadCategories();
      setBanner({ type: 'success', text: `Added expense category "${newCatName.trim()}".` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create category.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCategoryEdit = async (cat: ExpenseCategory) => {
    if (!editingCatName.trim() || !canWrite) return;
    setSaving(true);
    try {
      await updateExpenseCategory(
        tenant.id,
        cat.id,
        { name: editingCatName.trim(), description: editingCatDesc.trim() },
        cat.name,
        expenses
      );
      setEditingCatId(null);
      await loadCategories();
      await onRefresh();
      setBanner({ type: 'success', text: `Updated expense category to "${editingCatName.trim()}".` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update category.' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCategoryActive = async (cat: ExpenseCategory) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateExpenseCategory(tenant.id, cat.id, { isActive: !cat.isActive });
      await loadCategories();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to toggle category.' });
    } finally {
      setSaving(false);
    }
  };

  const persistHiddenBuiltIns = async (nextHidden: string[]) => {
    await saveTenantSettings(tenant.id, {
      whatsappProvider: tenantSettings?.whatsappProvider || 'wa_me_direct',
      whatsappPhoneNumberId: tenantSettings?.whatsappPhoneNumberId || '',
      whatsappBusinessAccountId: tenantSettings?.whatsappBusinessAccountId || '',
      senderDisplayName: tenantSettings?.senderDisplayName || tenant.name,
      receiptFooter: tenantSettings?.receiptFooter || 'Thank you for choosing us.',
      defaultTaxRate: tenantSettings?.defaultTaxRate || 0,
      followUpDays: tenantSettings?.followUpDays ?? 14,
      showOutOfStock: Boolean(tenantSettings?.showOutOfStock),
      hiddenExpenseCategories: nextHidden,
    });
    setHiddenBuiltIns(nextHidden);
  };

  const handleConfirmDeleteCategory = async (mode: 'delete_only' | 'deactivate' | 'reassign_delete') => {
    if (!isOwner || !canWrite) return;
    if (!deletingCat && !deletingBuiltInName) return;
    setSaving(true);
    try {
      if (deletingBuiltInName) {
        const targetName = deletingBuiltInName;
        const related = expenses.filter((e) => e.category === targetName);
        if (mode === 'reassign_delete' && related.length > 0 && reassignTarget) {
          for (const exp of related.slice(0, 200)) {
            await updateExpense(tenant.id, exp, {
              title: exp.title || exp.description,
              category: reassignTarget,
              description: exp.description,
              amount: exp.amount,
              paymentMethod: exp.paymentMethod,
              expenseDate: exp.expenseDate,
              receiptUrl: exp.receiptUrl || '',
            });
          }
        }
        const nextHidden = Array.from(new Set([...hiddenBuiltIns, targetName]));
        await persistHiddenBuiltIns(nextHidden);
        setDeletingBuiltInName(null);
        await loadCategories();
        await onRefresh();
        setBanner({
          type: 'success',
          text:
            mode === 'reassign_delete' && related.length > 0
              ? `Deleted category "${targetName}" and reassigned ${related.length} expense(s) to "${reassignTarget}".`
              : `Deleted category "${targetName}". ${related.length > 0 ? `${related.length} existing expense record(s) remain safely preserved.` : ''}`,
        });
        return;
      }

      if (deletingCat) {
        const related = expenses.filter((e) => e.category === deletingCat.name);
        const res = await deleteOrReassignExpenseCategory(
          tenant.id,
          deletingCat,
          related,
          mode === 'reassign_delete' && related.length > 0 ? reassignTarget : undefined,
          mode !== 'deactivate'
        );
        setDeletingCat(null);
        await loadCategories();
        await onRefresh();
        setBanner({
          type: 'success',
          text:
            res.mode === 'deactivated'
              ? `Deactivated "${deletingCat.name}" (${related.length} historical expense record(s) preserved).`
              : res.reassignedCount > 0
                ? `Reassigned ${res.reassignedCount} expense(s) to "${reassignTarget}" and deleted "${deletingCat.name}".`
                : `Deleted expense category "${deletingCat.name}". ${related.length > 0 ? `${related.length} historical expense record(s) preserved intact.` : ''}`,
        });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to remove category.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreBuiltInCategory = async (name: string) => {
    if (!isOwner || !canWrite) return;
    setSaving(true);
    try {
      const nextHidden = hiddenBuiltIns.filter((h) => h.toLowerCase() !== name.toLowerCase());
      await persistHiddenBuiltIns(nextHidden);
      setBanner({ type: 'success', text: `Restored standard expense category "${name}".` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to restore category.' });
    } finally {
      setSaving(false);
    }
  };

  const pettyStats = useMemo(() => {
    const active = pettyEntries.filter((p) => p.status !== 'voided');
    const topUps = active
      .filter((p) => p.entryType === 'top_up' || p.entryType === 'return')
      .reduce((s, p) => s + (p.amount || 0), 0);
    const disbursed = active
      .filter((p) => p.entryType === 'disbursement')
      .reduce((s, p) => s + (p.amount || 0), 0);
    return { topUps, disbursed, balance: topUps - disbursed, count: active.length };
  }, [pettyEntries]);

  const handleExportExpensesCsv = () => {
    downloadCsv(
      `Expenses_${todayIsoDate()}.csv`,
      ['Date', 'Title', 'Category', 'Payment Method', 'Amount', 'Status', 'Notes', 'Recorded By'],
      filteredExpenses.map((e) => [
        e.expenseDate || '',
        e.title || e.description,
        e.category,
        e.paymentMethod,
        e.amount,
        e.status || 'active',
        e.description || '',
        e.recordedByName || '',
      ])
    );
  };

  const handleExportExpensesExcel = () => {
    const headers = ['Date', 'Title', 'Category', 'Payment Method', 'Amount', 'Status', 'Notes', 'Recorded By'];
    const rows = filteredExpenses.map((e) => [
      e.expenseDate || '',
      e.title || e.description,
      e.category,
      e.paymentMethod,
      e.amount,
      e.status || 'active',
      e.description || '',
      e.recordedByName || '',
    ]);
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
    XLSX.writeFile(wb, `Expenses_${todayIsoDate()}.xlsx`);
  };

  const handleCreatePettyCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const amt = Number(pcAmount);
    if (!pcTitle.trim() || !Number.isFinite(amt) || amt <= 0) {
      setBanner({ type: 'error', text: 'Enter a title and valid positive amount for petty cash.' });
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      await createPettyCashEntry(tenant.id, {
        entryType: pcType,
        title: pcTitle.trim(),
        category: pcCategory || 'Petty Cash',
        amount: amt,
        entryDate: pcDate || todayIsoDate(),
        receiptRef: pcRef.trim(),
        notes: pcNotes.trim(),
      });
      setPcTitle('');
      setPcAmount('');
      setPcRef('');
      setPcNotes('');
      await loadPettyCash();
      setBanner({ type: 'success', text: 'Petty cash entry recorded.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save petty cash entry.' });
    } finally {
      setSaving(false);
    }
  };

  const handleVoidPettyCash = async (entryId: string) => {
    if (!isOwner || !canWrite) return;
    setSaving(true);
    try {
      await voidPettyCashEntry(tenant.id, entryId);
      await loadPettyCash();
      setBanner({ type: 'success', text: 'Petty cash entry voided.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to void petty cash entry.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Base44 Navy Hero Banner */}
      <ErpPageHero
        eyebrow="COST CONTROL & DISBURSEMENTS"
        title="Track Expenses"
        subtitle="Track daily operating costs, manage your petty cash float, export Excel/CSV sheets, and keep Profit & Loss reports accurate."
        icon={<Receipt className="w-4 h-4 text-white" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExpensesExcel}
              className="erp-btn-hero-secondary"
              title="Download expenses as Excel (.xlsx)"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Download
            </button>
            <button
              type="button"
              onClick={() => setActiveSection((s) => (s === 'petty_cash' ? 'expenses' : 'petty_cash'))}
              className="erp-btn-hero-secondary"
            >
              <Wallet className="w-4 h-4" />
              {activeSection === 'petty_cash' ? 'View Expenses' : 'Petty Cash'}
            </button>
            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => setShowCatManager(true)}
                  className="erp-btn-hero-secondary"
                >
                  <FolderCog className="w-4 h-4" />
                  Categories
                </button>
                <button type="button" onClick={openCreateModal} className="erp-btn-hero-primary">
                  <Plus className="w-4 h-4" />
                  Add New Expense
                </button>
              </>
            )}
          </div>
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

      {/* Section Switcher + CSV quick download */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSection('expenses')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeSection === 'expenses'
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Operating Expenses ({activeExpenses.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('petty_cash')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeSection === 'petty_cash'
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Petty Cash Ledger ({pettyStats.count}) · Bal: {formatMoney(pettyStats.balance, tenant.currency)}
          </button>
        </div>
        <button
          type="button"
          onClick={handleExportExpensesCsv}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl hover:bg-slate-50"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      {/* PETTY CASH LEDGER VIEW */}
      {activeSection === 'petty_cash' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <ErpStatCard
              featured
              label="PETTY CASH BALANCE"
              value={formatMoney(pettyStats.balance, tenant.currency)}
              sub="Current cash float available"
              icon={<Wallet className="w-5 h-5" />}
            />
            <ErpStatCard
              label="TOTAL TOP-UPS / RETURNS"
              value={formatMoney(pettyStats.topUps, tenant.currency)}
              sub="Cash added to petty cash box"
              icon={<Plus className="w-5 h-5" />}
              tone="emerald"
            />
            <ErpStatCard
              label="TOTAL DISBURSEMENTS"
              value={formatMoney(pettyStats.disbursed, tenant.currency)}
              sub="Small daily cash payouts"
              icon={<Receipt className="w-5 h-5" />}
              tone="amber"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {canWrite && (
              <form
                onSubmit={handleCreatePettyCash}
                className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3.5 h-fit"
              >
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Record Petty Cash Movement
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Entry Type</label>
                    <select
                      value={pcType}
                      onChange={(e) =>
                        setPcType(e.target.value as 'top_up' | 'disbursement' | 'return')
                      }
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      <option value="disbursement">Disbursement (-)</option>
                      <option value="top_up">Float Top-Up (+)</option>
                      <option value="return">Cash Return (+)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Date</label>
                    <input
                      type="date"
                      value={pcDate}
                      onChange={(e) => setPcDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Title / Description *</label>
                  <input
                    type="text"
                    required
                    value={pcTitle}
                    onChange={(e) => setPcTitle(e.target.value)}
                    placeholder="e.g. Bodaboda delivery, office drinking water, weekly float"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Category</label>
                    <select
                      value={pcCategory}
                      onChange={(e) => setPcCategory(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      {selectableCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Amount ({tenant.currency}) *
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={pcAmount}
                      onChange={(e) => setPcAmount(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={pcRef}
                    onChange={(e) => setPcRef(e.target.value)}
                    placeholder="Voucher / Receipt # (optional)"
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                  <input
                    type="text"
                    value={pcNotes}
                    onChange={(e) => setPcNotes(e.target.value)}
                    placeholder="Notes (optional)"
                    className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Petty Cash Entry'}
                </button>
              </form>
            )}

            <div className={`${canWrite ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3`}>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Petty Cash History ({pettyEntries.length})
              </h3>
              {pettyEntries.length === 0 ? (
                <ErpEmptyState
                  icon={<Wallet className="w-6 h-6" />}
                  title="No petty cash entries yet"
                  description="Record float top-ups and daily small cash disbursements here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                        <th className="py-2 px-2.5">Date</th>
                        <th className="py-2 px-2.5">Title</th>
                        <th className="py-2 px-2.5">Type</th>
                        <th className="py-2 px-2.5 text-right">Amount</th>
                        <th className="py-2 px-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pettyEntries.map((p) => {
                        const voided = p.status === 'voided';
                        return (
                          <tr key={p.id} className={voided ? 'opacity-50 line-through' : ''}>
                            <td className="py-2 px-2.5 font-mono-num whitespace-nowrap">
                              {formatDate(p.entryDate)}
                            </td>
                            <td className="py-2 px-2.5">
                              <div className="font-semibold text-slate-900 dark:text-white">{p.title}</div>
                              <div className="text-[11px] text-slate-500">
                                {p.category} {p.receiptRef ? `· Ref ${p.receiptRef}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-2.5 uppercase text-[10px] font-bold">
                              {p.entryType.replace('_', ' ')}
                            </td>
                            <td
                              className={`py-2 px-2.5 text-right font-mono-num font-bold ${
                                p.entryType === 'disbursement' ? 'text-rose-600' : 'text-emerald-600'
                              }`}
                            >
                              {p.entryType === 'disbursement' ? '-' : '+'}
                              {formatMoney(p.amount, tenant.currency)}
                            </td>
                            <td className="py-2 px-2.5 text-right">
                              {!voided && isOwner && canWrite && (
                                <button
                                  type="button"
                                  onClick={() => handleVoidPettyCash(p.id)}
                                  className="text-amber-600 hover:underline text-[11px] font-semibold"
                                >
                                  Void
                                </button>
                              )}
                              {voided && <span className="text-[10px] text-rose-500">Voided</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filters + History Table */}
      {activeSection === 'expenses' && (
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
                          <div className="inline-flex items-center gap-1">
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
                                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
                                >
                                  Confirm Void
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmVoidId(exp.id)}
                                  title="Void expense (keep audit trail)"
                                  className="p-1.5 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg"
                                >
                                  <Ban className="w-4 h-4" />
                                </button>
                              )
                            )}
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteExpense(exp)}
                                title="Delete expense"
                                className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                        {isVoided && (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-[11px] font-semibold text-rose-500">Voided</span>
                            {isOwner && canWrite && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteExpense(exp)}
                                title="Delete voided expense"
                                className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
        <ErpTablePagination
          totalItems={filteredExpenses.length}
          currentPage={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
      )}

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
                      {selectableCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                      {editing && editing.category && !selectableCategories.includes(editing.category) && (
                        <option value={editing.category}>{editing.category} (archived)</option>
                      )}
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

      {/* Delete Expense Confirmation Modal */}
      {confirmDeleteExpense && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Delete Expense?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  This permanently removes the expense record and recalculates operating totals. An immutable entry is saved in the Audit Log.
                </p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs space-y-1">
              <div className="font-bold text-slate-900 dark:text-white">
                {confirmDeleteExpense.title || confirmDeleteExpense.description}
              </div>
              <div className="text-slate-500">
                {formatDate(confirmDeleteExpense.expenseDate)} · {confirmDeleteExpense.category} ·{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {formatMoney(confirmDeleteExpense.amount, tenant.currency)}
                </strong>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDeleteExpense(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteExpense}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl"
              >
                {saving ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Expense Categories Manager Modal */}
      {showCatManager && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-2xl animate-modal-in overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Expense Categories Manager
                </h3>
                <p className="text-xs text-slate-500">
                  Add, edit, activate/deactivate, or safely delete custom categories without losing historical expenses.
                </p>
              </div>
              <button type="button" onClick={() => setShowCatManager(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* Create new custom category */}
              <form onSubmit={handleCreateCategory} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="text-xs font-bold text-slate-900 dark:text-white">Add Custom Category</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="Category name (e.g. Cold-Chain Storage)"
                    className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <input
                    type="text"
                    value={newCatDesc}
                    onChange={(e) => setNewCatDesc(e.target.value)}
                    placeholder="Short description (optional)"
                    className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving || !newCatName.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Category
                </button>
              </form>

              {/* Saved Custom Categories List */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Custom Categories ({customCategories.length})
                </div>
                {customCategories.length === 0 ? (
                  <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                    No custom categories yet. Add one above or use the built-in presets below.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {customCategories.map((cat) => {
                      const usageCount = expenses.filter((e) => e.category === cat.name).length;
                      const isEditingThis = editingCatId === cat.id;
                      return (
                        <div key={cat.id} className="p-3 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900">
                          {isEditingThis ? (
                            <div className="flex-1 flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={editingCatName}
                                onChange={(e) => setEditingCatName(e.target.value)}
                                className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg flex-1 min-w-[140px]"
                              />
                              <input
                                type="text"
                                value={editingCatDesc}
                                onChange={(e) => setEditingCatDesc(e.target.value)}
                                placeholder="Description"
                                className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg flex-1 min-w-[140px]"
                              />
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleSaveCategoryEdit(cat)}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="px-2 py-1.5 text-xs text-slate-500"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className={`text-xs font-bold ${cat.isActive ? 'text-slate-900 dark:text-white' : 'text-slate-400 line-through'}`}>
                                    {cat.name}
                                  </span>
                                  <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                    {usageCount} expense{usageCount === 1 ? '' : 's'}
                                  </span>
                                  {!cat.isActive && (
                                    <span className="text-[10px] font-bold text-amber-600">Inactive</span>
                                  )}
                                </div>
                                {cat.description && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">{cat.description}</div>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCatId(cat.id);
                                    setEditingCatName(cat.name);
                                    setEditingCatDesc(cat.description || '');
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200"
                                >
                                  Rename
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleToggleCategoryActive(cat)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 rounded-lg"
                                >
                                  {cat.isActive ? 'Deactivate' : 'Activate'}
                                </button>
                                {isOwner && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDeletingCat(cat);
                                      setReassignTarget(allCategories.find((c) => c !== cat.name) || 'Other');
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg"
                                  >
                                    Delete
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Built-in Presets (Now Deletable — e.g. Rent, Transport, Utilities!) */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Registered Standard Categories ({activeBuiltInCategories.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {activeBuiltInCategories.map((d) => {
                    const usageCount = expenses.filter((e) => e.category === d).length;
                    return (
                      <div key={d} className="px-3 py-2.5 flex items-center justify-between gap-2 bg-white dark:bg-slate-900">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{d}</span>
                          <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                            {usageCount} expense{usageCount === 1 ? '' : 's'}
                          </span>
                        </div>
                        {isOwner && canWrite && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeletingCat(null);
                              setDeletingBuiltInName(d);
                              setReassignTarget(selectableCategories.find((c) => c !== d) || 'Other');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 rounded-lg"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {hiddenBuiltIns.length > 0 && isOwner && (
                  <div className="pt-2 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      Deleted Standard Categories (click to restore):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {hiddenBuiltIns.map((h) => (
                        <button
                          key={h}
                          type="button"
                          disabled={saving}
                          onClick={() => handleRestoreBuiltInCategory(h)}
                          className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50 hover:text-[#132B67] rounded-lg border border-dashed border-slate-300 dark:border-slate-700"
                        >
                          + Restore {h}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Safe Category Delete / Reassign Modal (Works for BOTH Custom & Standard Categories!) */}
      {(deletingCat || deletingBuiltInName) && (
        <div className="fixed inset-0 z-60 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Delete Expense Category &ldquo;{deletingCat?.name || deletingBuiltInName}&rdquo;
            </h3>
            {(() => {
              const targetName = deletingCat?.name || deletingBuiltInName || '';
              const relatedCount = expenses.filter((e) => e.category === targetName).length;
              return relatedCount > 0 ? (
                <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                    <strong>{relatedCount} registered expense(s)</strong> currently use &ldquo;{targetName}&rdquo;. You can delete this category immediately while keeping those historical expense records intact, or reassign those records to another category first.
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Optional: Reassign historical expenses to:</label>
                    <select
                      value={reassignTarget}
                      onChange={(e) => setReassignTarget(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                    >
                      {selectableCategories
                        .filter((c) => c !== targetName)
                        .map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setDeletingCat(null);
                        setDeletingBuiltInName(null);
                      }}
                      className="px-3 py-2 text-xs font-semibold text-slate-600 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleConfirmDeleteCategory('reassign_delete')}
                      className="px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
                    >
                      Reassign &amp; Delete
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleConfirmDeleteCategory('delete_only')}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                    >
                      Delete Category Now
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300">
                  <p>No expenses reference this category. It will be removed from your active categories list immediately.</p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setDeletingCat(null);
                        setDeletingBuiltInName(null);
                      }}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-600 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleConfirmDeleteCategory('delete_only')}
                      className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                    >
                      Delete Category
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
