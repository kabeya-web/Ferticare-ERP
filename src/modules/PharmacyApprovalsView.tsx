import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  FileWarning,
  Printer,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { formatMoney } from '../lib/format';
import { ThermalReceipt, printThermalReceiptElement } from '../components/ThermalReceipt';
import { downloadSaleReceiptPdf } from '../lib/pdfReceipt';
import {
  canActorApprovePharmacySale,
  DEFAULT_PHARMACY_APPROVAL_SETTINGS,
  DEFAULT_PHARMACY_ROLE_PRESETS,
  type PharmacyApprovalSettings,
  type PharmacyGranularPermissions,
} from '../lib/pharmacyPermissions';
import {
  approvePharmacySaleTransaction,
  cancelPendingPharmacySale,
  processPharmacySaleReturn,
  rejectPharmacySale,
  requestPharmacySaleCorrection,
  savePharmacyWorkflowSettings,
} from '../lib/pharmacyService';
import type {
  Employee,
  ProductCost,
  Sale,
  Tenant,
  TenantSettings,
} from '../types/erp';

interface PharmacyApprovalsViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  sales: Sale[];
  employees: Employee[];
  productCosts: Record<string, ProductCost>;
  currentUid: string;
  isOwnerOrAdmin: boolean;
  permissions: PharmacyGranularPermissions;
  onRefresh: () => Promise<void>;
}

type ApprovalViewTab = 'pending' | 'receipts' | 'policy';

function getApprovalBadge(sale: Sale) {
  const status = sale.approvalStatus || (sale.status === 'cancelled' ? 'cancelled' : 'approved');
  if (status === 'pending_approval') {
    return {
      label: 'PENDING APPROVAL',
      cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300',
      value: 'pending_approval' as const,
    };
  }
  if (status === 'rejected') {
    return {
      label: 'REJECTED',
      cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300',
      value: 'rejected' as const,
    };
  }
  if (status === 'cancelled') {
    return {
      label: 'CANCELLED',
      cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300',
      value: 'cancelled' as const,
    };
  }
  return {
    label: 'APPROVED',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300',
    value: 'approved' as const,
  };
}

function formatSaleDateTime(sale: Sale): string {
  if (sale.createdAt && typeof sale.createdAt.toDate === 'function') {
    return sale.createdAt.toDate().toLocaleString();
  }
  return sale.saleDate || '';
}

export const PharmacyApprovalsView: React.FC<PharmacyApprovalsViewProps> = ({
  tenant,
  settings,
  sales,
  employees,
  productCosts,
  currentUid,
  isOwnerOrAdmin,
  permissions,
  onRefresh,
}) => {
  const { pick } = useLanguage();
  const cur = tenant.currency || 'TZS';

  const [tab, setTab] = useState<ApprovalViewTab>('pending');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Action states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inspection / Review Modal
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');

  // Reject / Correction / Refund Modals
  const [rejectTarget, setRejectTarget] = useState<Sale | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [correctionTarget, setCorrectionTarget] = useState<Sale | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [refundTarget, setRefundTarget] = useState<Sale | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [restockQtys, setRestockQtys] = useState<Record<string, number>>({});

  // Receipt Preview Modal
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [paperWidth, setPaperWidth] = useState<'80mm' | '58mm'>('80mm');
  const receiptRef = useRef<HTMLDivElement | null>(null);

  // Approval Policy Settings state
  const currentApprovalSettings: PharmacyApprovalSettings = useMemo(
    () => ({
      ...DEFAULT_PHARMACY_APPROVAL_SETTINGS,
      ...(settings?.pharmacyApprovalSettings || {}),
    }),
    [settings?.pharmacyApprovalSettings]
  );

  const [policyDraft, setPolicyDraft] = useState<PharmacyApprovalSettings>(currentApprovalSettings);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const availableRoles = useMemo(() => {
    const custom = settings?.pharmacyCustomRoles || [];
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string }> = [];
    for (const r of [...DEFAULT_PHARMACY_ROLE_PRESETS, ...custom]) {
      if (!seen.has(r.id)) {
        seen.add(r.id);
        list.push({ id: r.id, name: r.name });
      }
    }
    return list;
  }, [settings?.pharmacyCustomRoles]);

  const pendingSales = useMemo(
    () =>
      sales.filter((s) => s.status !== 'cancelled' && s.approvalStatus === 'pending_approval'),
    [sales]
  );

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      const badge = getApprovalBadge(s);
      if (statusFilter !== 'all' && badge.value !== statusFilter) return false;
      const d = (s.saleDate || '').slice(0, 10);
      if (dateFrom && d && d < dateFrom) return false;
      if (dateTo && d && d > dateTo) return false;
      if (q) {
        const hay = `${s.receiptNumber} ${s.id} ${s.customerName} ${s.customerPhone || ''} ${s.soldByName} ${s.posOperatorName || ''} ${s.approvedByName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sales, search, statusFilter, dateFrom, dateTo]);

  const canProcessReturns = Boolean(isOwnerOrAdmin || permissions.processReturnsRefunds);
  const canPrintReceipt = Boolean(
    isOwnerOrAdmin || permissions.printReceipts || permissions.reprintReceipts || permissions.createSales
  );

  const handleApprove = async (sale: Sale) => {
    setFeedback(null);
    setBusyId(sale.id);
    try {
      await approvePharmacySaleTransaction({
        tenant,
        saleId: sale.id,
        isOwnerOrAdmin,
        permissions,
        approvalSettings: currentApprovalSettings,
        productCosts,
        reviewNotes,
      });
      setSelectedSale(null);
      setReviewNotes('');
      setFeedback({
        type: 'ok',
        text: pick(
          `Mauzo ${sale.receiptNumber} yameidhinishwa! Stoo imepunguzwa na mapato/faida yamesasishwa.`,
          `Sale ${sale.receiptNumber} approved! Stock deducted once and confirmed revenue/profit updated.`
        ),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to approve sale.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    if (!rejectReason.trim()) {
      setFeedback({
        type: 'err',
        text: pick('Weka sababu ya kukataa mauzo haya.', 'Please provide a mandatory rejection reason.'),
      });
      return;
    }
    setFeedback(null);
    setBusyId(rejectTarget.id);
    try {
      await rejectPharmacySale({
        tenantId: tenant.id,
        saleId: rejectTarget.id,
        reason: rejectReason,
        reviewNotes,
        isOwnerOrAdmin,
        permissions,
        approvalSettings: currentApprovalSettings,
      });
      const rcp = rejectTarget.receiptNumber;
      setRejectTarget(null);
      setRejectReason('');
      setSelectedSale(null);
      setReviewNotes('');
      setFeedback({
        type: 'ok',
        text: pick(
          `Mauzo ${rcp} yamekataliwa bila kupunguza stoo.`,
          `Sale ${rcp} rejected. No stock was deducted and reason is visible to the employee.`
        ),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to reject sale.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRequestCorrection = async () => {
    if (!correctionTarget || !correctionNote.trim()) return;
    setFeedback(null);
    setBusyId(correctionTarget.id);
    try {
      await requestPharmacySaleCorrection({
        tenantId: tenant.id,
        saleId: correctionTarget.id,
        correctionNote,
        reviewNotes,
      });
      const rcp = correctionTarget.receiptNumber;
      setCorrectionTarget(null);
      setCorrectionNote('');
      setFeedback({
        type: 'ok',
        text: pick(
          `Ombi la marekebisho limetumwa kwa muuzaji wa ${rcp}.`,
          `Correction request saved on ${rcp} and visible to the employee.`
        ),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to request correction.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelPending = async (sale: Sale) => {
    setFeedback(null);
    setBusyId(sale.id);
    try {
      await cancelPendingPharmacySale(tenant.id, sale.id, 'Cancelled from approvals queue');
      setSelectedSale(null);
      setFeedback({
        type: 'ok',
        text: pick(`Mauzo ${sale.receiptNumber} yameghairiwa.`, `Pending sale ${sale.receiptNumber} cancelled.`),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to cancel sale.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const openRefundModal = (sale: Sale) => {
    const remaining = Math.max(0, (Number(sale.totalAmount) || 0) - (Number(sale.refundAmount) || 0));
    setRefundTarget(sale);
    setRefundAmount(String(remaining));
    setRefundReason('');
    const initRestock: Record<string, number> = {};
    for (const it of sale.items || []) {
      if (it.productId) initRestock[it.productId] = 0;
    }
    setRestockQtys(initRestock);
  };

  const handleProcessRefund = async () => {
    if (!refundTarget) return;
    const amt = Number(refundAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'err', text: 'Enter a valid positive refund amount.' });
      return;
    }
    if (!refundReason.trim()) {
      setFeedback({ type: 'err', text: 'Return / refund reason is required.' });
      return;
    }
    setBusyId(refundTarget.id);
    setFeedback(null);
    try {
      const restockItems = Object.entries(restockQtys)
        .filter(([, q]) => q > 0)
        .map(([productId, qty]) => ({ productId, qty }));
      await processPharmacySaleReturn({
        tenant,
        saleId: refundTarget.id,
        refundAmount: amt,
        reason: refundReason,
        restockItems,
      });
      const rcp = refundTarget.receiptNumber;
      setRefundTarget(null);
      setFeedback({
        type: 'ok',
        text: pick(
          `Rejesho la ${formatMoney(amt, cur)} kwa risiti ${rcp} limekamilika na stoo/faida vimesasishwa.`,
          `Refund of ${formatMoney(amt, cur)} on ${rcp} recorded. Stock and Net Profit updated.`
        ),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to process return/refund.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSavePolicy = async () => {
    setSavingPolicy(true);
    setFeedback(null);
    try {
      await savePharmacyWorkflowSettings(tenant.id, settings, {
        pharmacyApprovalSettings: policyDraft,
      });
      setFeedback({
        type: 'ok',
        text: pick('Sera ya idhini ya mauzo imehifadhiwa.', 'Pharmacy sales approval policy saved successfully.'),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save approval policy.',
      });
    } finally {
      setSavingPolicy(false);
    }
  };

  return (
    <div className="space-y-5 animate-erp-in">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            <ClipboardCheck className="w-3.5 h-3.5" />
            {pick('Mtiririko wa Idhini ya Mauzo & Risiti', 'Pharmacy Sales Approval Workflow & Receipts')}
          </div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white mt-0.5">
            {pick('Idhini za Mauzo, Risiti na Sera ya Udhibiti', 'Sales Approvals, Receipt Management & Controls')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {pick(
              'Kagua mauzo ya wafanyakazi kabla ya kupunguza stoo na kuhesabu faida. Chapisha au pakua risiti za PDF zenye hali halisi ya idhini.',
              'Verify employee sales before stock is deducted and profit is recognized. Print thermal receipts or download PDFs with explicit approval status.'
            )}
          </p>
        </div>

        {/* Sub-navigation */}
        <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1">
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 ${
              tab === 'pending' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <span>{pick('Foleni ya Idhini', 'Pending Approvals')}</span>
            {pendingSales.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-500 text-white">
                {pendingSales.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('receipts')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
              tab === 'receipts' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {pick('Risiti & Historia', 'All Receipts & History')} ({sales.length})
          </button>
          {isOwnerOrAdmin && (
            <button
              type="button"
              onClick={() => {
                setPolicyDraft(currentApprovalSettings);
                setTab('policy');
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1 ${
                tab === 'policy' ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{pick('Sera ya Idhini', 'Approval Policy')}</span>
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
          <button type="button" onClick={() => setFeedback(null)} className="p-0.5">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: PENDING SALES APPROVAL QUEUE */}
      {tab === 'pending' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Mauzo Yanayosubiri Idhini', 'Pending Sales Approval Queue')} ({pendingSales.length})
              </h2>
              <p className="text-xs text-slate-500">
                {pick(
                  'Stoo haijapunguzwa kwa mauzo haya. Ukibofya Idhinisha, stoo itapunguzwa mara moja tu na faida itahesabiwa.',
                  'Inventory has NOT been deducted yet. Approving atomically deducts stock once, records customer balance, and updates Profit Management.'
                )}
              </p>
            </div>
            <div className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              {pick('Sera ya sasa:', 'Current policy:')}{' '}
              <span className="text-[#0F265C] dark:text-sky-400">
                {currentApprovalSettings.mode === 'all_employees'
                  ? 'All Employee Sales Require Approval'
                  : currentApprovalSettings.mode === 'selected_roles'
                    ? 'Selected Roles Require Approval'
                    : 'Selected Employees Auto-Approved'}
              </span>
            </div>
          </div>

          {pendingSales.length === 0 ? (
            <div className="py-12 text-center text-slate-500">
              <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
              <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                {pick('Hakuna mauzo yanayosubiri idhini', 'All caught up — no pending sales approvals')}
              </div>
              <p className="text-xs mt-1">
                {pick('Mauzo mapya ya wafanyakazi yataonekana hapa moja kwa moja.', 'New employee sales requiring approval will appear here immediately.')}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {pendingSales.map((sale) => {
                const authCheck = canActorApprovePharmacySale({
                  actorUid: currentUid,
                  isOwnerOrAdmin,
                  permissions,
                  saleSoldByUid: sale.soldByUid,
                  approvalSettings: currentApprovalSettings,
                });
                const isBusy = busyId === sale.id;
                return (
                  <div
                    key={sale.id}
                    className="border border-amber-200 dark:border-amber-900/60 bg-amber-50/30 dark:bg-amber-950/10 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-[#0F265C] dark:text-sky-300">
                          {sale.receiptNumber}
                        </span>
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded border bg-amber-100 text-amber-800 border-amber-300">
                          PENDING APPROVAL
                        </span>
                        {sale.officePosMode && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-indigo-100 text-indigo-800">
                            OFFICE POS · {sale.posOperatorName}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500">{formatSaleDateTime(sale)}</span>
                      </div>
                      <div className="text-xs text-slate-700 dark:text-slate-300">
                        <span className="font-semibold">{sale.customerName || 'Walk-in Customer'}</span>
                        {' · '}
                        {pick('Muuzaji', 'Served by')}:{' '}
                        <span className="font-semibold">{sale.posOperatorName || sale.soldByName}</span>
                        {' · '}
                        {sale.items.length} {pick('bidhaa', 'item(s)')} ({(sale.paymentMethod || 'cash').replace('_', ' ').toUpperCase()})
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {sale.items.map((it) => `${it.name} ×${it.qty}`).join(', ')}
                      </div>
                      {sale.correctionNote && (
                        <div className="text-[11px] text-amber-800 dark:text-amber-300 font-medium flex items-center gap-1 pt-1">
                          <FileWarning className="w-3.5 h-3.5 shrink-0" />
                          <span>Correction requested: {sale.correctionNote}</span>
                        </div>
                      )}
                      {!authCheck.allowed && (
                        <div className="text-[11px] text-rose-700 dark:text-rose-400 flex items-center gap-1 pt-1">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          <span>{authCheck.reason}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="text-base font-kpi-num font-bold text-slate-900 dark:text-white">
                          {formatMoney(sale.totalAmount, cur)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {pick('Imelipwa', 'Paid')}: {formatMoney(sale.amountPaid, cur)}
                          {sale.balanceDue > 0 && (
                            <span className="text-rose-600 font-semibold">
                              {' '}· {pick('Deni', 'Bal')}: {formatMoney(sale.balanceDue, cur)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSale(sale);
                            setReviewNotes(sale.reviewNotes || '');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {pick('Kagua', 'Inspect')}
                        </button>
                        {authCheck.allowed && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprove(sale)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {isBusy ? pick('Inaidhinisha...', 'Approving...') : pick('Idhinisha', 'Approve')}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectTarget(sale);
                                setRejectReason('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {pick('Kataa', 'Reject')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ALL RECEIPTS & SALES HISTORY */}
      {tab === 'receipts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="relative md:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={pick('Tafuta namba ya risiti, ID, mteja au mfanyakazi...', 'Search receipt #, transaction ID, customer, employee...')}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="all">{pick('Hali Zote za Idhini', 'All Approval Statuses')}</option>
              <option value="pending_approval">PENDING APPROVAL</option>
              <option value="approved">APPROVED</option>
              <option value="rejected">REJECTED</option>
              <option value="cancelled">CANCELLED</option>
            </select>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-1/2 px-2 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-1/2 px-2 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                  <th className="py-2 pr-3 font-semibold">{pick('Risiti / ID', 'Receipt / Txn ID')}</th>
                  <th className="py-2 px-3 font-semibold">{pick('Tarehe', 'Date')}</th>
                  <th className="py-2 px-3 font-semibold">{pick('Mteja', 'Customer')}</th>
                  <th className="py-2 px-3 font-semibold">{pick('Muuzaji', 'Employee')}</th>
                  <th className="py-2 px-3 font-semibold">{pick('Hali ya Idhini', 'Approval Status')}</th>
                  <th className="py-2 px-3 text-right font-semibold">{pick('Jumla', 'Total')}</th>
                  <th className="py-2 pl-3 text-right font-semibold">{pick('Vitendo', 'Receipt & Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSales.slice(0, 120).map((sale) => {
                  const badge = getApprovalBadge(sale);
                  return (
                    <tr key={sale.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-bold text-[#0F265C] dark:text-sky-300">{sale.receiptNumber}</div>
                        <div className="text-[10px] font-mono text-slate-400">{sale.id.slice(0, 14)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{sale.saleDate}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900 dark:text-white">{sale.customerName}</div>
                        {sale.customerPhone && <div className="text-[10px] text-slate-500">{sale.customerPhone}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                        <div>{sale.posOperatorName || sale.soldByName}</div>
                        {sale.approvedByName && badge.value === 'approved' && (
                          <div className="text-[10px] text-emerald-600">Approved: {sale.approvedByName}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {sale.rejectionReason && (
                          <div className="text-[10px] text-rose-600 mt-0.5 max-w-[180px] truncate" title={sale.rejectionReason}>
                            {sale.rejectionReason}
                          </div>
                        )}
                        {(sale.refundAmount || 0) > 0 && (
                          <div className="text-[10px] text-rose-600 font-semibold mt-0.5">
                            Refunded: {formatMoney(sale.refundAmount || 0, cur)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                        <div>{formatMoney(sale.totalAmount, cur)}</div>
                        {sale.balanceDue > 0 && (
                          <div className="text-[10px] text-amber-600">Bal: {formatMoney(sale.balanceDue, cur)}</div>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canPrintReceipt && (
                            <>
                              <button
                                type="button"
                                onClick={() => setReceiptSale(sale)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Preview / Reprint Thermal Receipt"
                              >
                                <Printer className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadSaleReceiptPdf(sale, tenant, settings, sale.customerPhone)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Download PDF Receipt"
                              >
                                <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
                              </button>
                            </>
                          )}
                          {badge.value === 'approved' && canProcessReturns && (
                            <button
                              type="button"
                              onClick={() => openRefundModal(sale)}
                              className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              title="Process Return / Refund"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredSales.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      {pick('Hakuna risiti zinazolingana na vichujio vyako.', 'No matching sales receipts found.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CONFIGURABLE APPROVAL POLICY SETTINGS (Owner/Admin Only) */}
      {tab === 'policy' && isOwnerOrAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0F265C] dark:text-sky-400" />
              {pick('Sera ya Idhini ya Mauzo ya Famasi', 'Configurable Pharmacy Sales Approval Policy')}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {pick(
                'Chagua ni mauzo yapi ya wafanyakazi yanayohitaji idhini kabla ya kupunguza stoo. Mauzo ya Mmiliki wa Famasi huidhinishwa moja kwa moja.',
                'Configure which employee sales require approval prior to stock deduction and profit recognition. Shop Owner sales are always auto-approved.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'all_employees',
                  title: pick('1. Wafanyakazi Wote (Chaguo-msingi)', '1. All Employee Sales (Default)'),
                  desc: pick(
                    'Kila muamala wa mfanyakazi huingia PENDING APPROVAL hadi uidhinishwe.',
                    'Every employee sale enters PENDING APPROVAL until approved by an authorized approver.'
                  ),
                },
                {
                  id: 'selected_roles',
                  title: pick('2. Majukumu Yaliyochaguliwa Pekee', '2. Selected Roles Only'),
                  desc: pick(
                    'Chagua majukumu yanayohitaji idhini; majukumu mengine huidhinishwa moja kwa moja.',
                    'Only employees in checked roles require approval; other roles auto-approve.'
                  ),
                },
                {
                  id: 'selected_employees',
                  title: pick('3. Wafanyakazi Maalum Wanaojiidhinisha', '3. Selected Employees Auto-Approved'),
                  desc: pick(
                    'Wafanyakazi walioteuliwa hukamilisha mauzo moja kwa moja; wengine husubiri idhini.',
                    'Trusted employees you check below auto-approve; all others require approval.'
                  ),
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPolicyDraft((p) => ({ ...p, mode: opt.id }))}
                className={`text-left p-4 rounded-xl border-2 transition-all ${
                  policyDraft.mode === opt.id
                    ? 'border-[#0F265C] bg-sky-50/50 dark:bg-sky-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold text-slate-900 dark:text-white">{opt.title}</div>
                <p className="text-[11px] text-slate-500 mt-1">{opt.desc}</p>
              </button>
            ))}
          </div>

          {policyDraft.mode === 'selected_roles' && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {pick('Chagua Majukumu Yanayohitaji Idhini:', 'Roles Requiring Approval:')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {availableRoles.map((role) => {
                  const checked = policyDraft.approvalRequiredRoles.includes(role.id);
                  return (
                    <label
                      key={role.id}
                      className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...policyDraft.approvalRequiredRoles, role.id]
                            : policyDraft.approvalRequiredRoles.filter((x: string) => x !== role.id);
                          setPolicyDraft((p) => ({ ...p, approvalRequiredRoles: next }));
                        }}
                      />
                      <span>{role.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {policyDraft.mode === 'selected_employees' && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {pick('Chagua Wafanyakazi Wanaoruhusiwa Kuuza Moja kwa Moja:', 'Employees Allowed Auto-Approved Sales:')}
              </div>
              {employees.length === 0 ? (
                <p className="text-xs text-slate-500">No employees registered yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {employees.map((emp) => {
                    const checked = policyDraft.autoApprovedEmployeeIds.includes(emp.userId);
                    return (
                      <label
                        key={emp.id}
                        className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...policyDraft.autoApprovedEmployeeIds, emp.userId]
                              : policyDraft.autoApprovedEmployeeIds.filter((x: string) => x !== emp.userId);
                            setPolicyDraft((p) => ({ ...p, autoApprovedEmployeeIds: next }));
                          }}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{emp.fullName}</div>
                          <div className="text-[10px] text-slate-500 truncate">{emp.customRoleName || emp.role}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="p-4 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200">
              <div className="font-bold">Anti-Self-Approval Safeguard Active</div>
              <p className="mt-0.5">
                Non-owner employees are blocked in both the app and Firestore Security Rules from approving their own pending sales, and Office POS shared sessions always require approval.
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingPolicy}
              onClick={handleSavePolicy}
              className="px-5 py-2.5 rounded-xl bg-[#0F265C] hover:bg-[#1a3a82] disabled:opacity-50 text-white text-xs font-bold"
            >
              {savingPolicy ? pick('Inahifadhi...', 'Saving Policy...') : pick('Hifadhi Sera ya Idhini', 'Save Approval Policy')}
            </button>
          </div>
        </div>
      )}

      {/* INSPECT SALE MODAL */}
      {selectedSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {pick('Ukaguzi wa Muamala', 'Inspect Sale')} · {selectedSale.receiptNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  TXN ID: {selectedSale.id} · {formatSaleDateTime(selectedSale)}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedSale(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Customer</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">{selectedSale.customerName}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Employee</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedSale.posOperatorName || selectedSale.soldByName}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Payment Method</div>
                <div className="font-bold uppercase mt-0.5">{selectedSale.paymentMethod.replace('_', ' ')}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800">
                <div className="text-slate-500">Total / Paid</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatMoney(selectedSale.totalAmount, cur)} / {formatMoney(selectedSale.amountPaid, cur)}
                </div>
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 text-left">Medicine</th>
                    <th className="py-2 px-3 text-right">Qty</th>
                    <th className="py-2 px-3 text-right">Unit Price</th>
                    <th className="py-2 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedSale.items.map((it, idx) => (
                    <tr key={`${it.productId}-${idx}`}>
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{it.name}</td>
                      <td className="py-2 px-3 text-right font-mono">{it.qty}</td>
                      <td className="py-2 px-3 text-right font-mono">{formatMoney(it.unitPrice, cur)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">{formatMoney(it.total, cur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {pick('Maelezo ya Mkaguzi (Hiari)', 'Internal Review Notes (Optional)')}
              </label>
              <textarea
                rows={2}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="Add verification notes..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCorrectionTarget(selectedSale);
                    setCorrectionNote(selectedSale.correctionNote || '');
                  }}
                  className="px-3 py-2 rounded-xl border border-amber-400 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30"
                >
                  {pick('Omba Marekebisho', 'Request Correction')}
                </button>
                <button
                  type="button"
                  disabled={busyId === selectedSale.id}
                  onClick={() => handleCancelPending(selectedSale)}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {pick('Ghairi', 'Cancel Pending')}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyId === selectedSale.id}
                  onClick={() => {
                    setRejectTarget(selectedSale);
                    setRejectReason('');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                >
                  {pick('Kataa Mauzo', 'Reject Sale')}
                </button>
                <button
                  type="button"
                  disabled={busyId === selectedSale.id}
                  onClick={() => handleApprove(selectedSale)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                >
                  {busyId === selectedSale.id
                    ? pick('Inaidhinisha...', 'Approving...')
                    : pick('Idhinisha & Punguza Stoo', 'Approve & Deduct Stock')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REJECT SALE MODAL */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-rose-700 dark:text-rose-400">
              {pick('Kataa Muamala', 'Reject Pending Sale')} · {rejectTarget.receiptNumber}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {pick(
                'Sababu ya kukataa ni lazima na itaonekana kwa mfanyakazi aliyetuma mauzo haya. Stoo haitapunguzwa.',
                'A rejection reason is mandatory and will be visible to the employee. No stock will be deducted.'
              )}
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={pick('Mfano: Bei haikuwa sahihi au malipo hayajathibitika...', 'e.g. Incorrect pricing or mobile money payment not received...')}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {pick('Funga', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={busyId === rejectTarget.id || !rejectReason.trim()}
                onClick={handleReject}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold"
              >
                {pick('Thibitisha Kukataa', 'Confirm Rejection')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CORRECTION REQUEST MODAL */}
      {correctionTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-amber-800 dark:text-amber-300">
              {pick('Omba Marekebisho', 'Request Correction')} · {correctionTarget.receiptNumber}
            </h3>
            <textarea
              rows={3}
              value={correctionNote}
              onChange={(e) => setCorrectionNote(e.target.value)}
              placeholder={pick('Eleza marekebisho yanayohitajika...', 'Describe what the employee needs to verify or correct...')}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrectionTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                {pick('Funga', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={!correctionNote.trim() || busyId === correctionTarget.id}
                onClick={handleRequestCorrection}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold"
              >
                {pick('Tuma Ombi', 'Send Correction Note')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RETURN / REFUND MODAL (Approved Sales) */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {pick('Rejesho la Dawa / Pesa', 'Process Return / Refund')} · {refundTarget.receiptNumber}
              </h3>
              <button type="button" onClick={() => setRefundTarget(null)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-500">
              Total Sale: <strong>{formatMoney(refundTarget.totalAmount, cur)}</strong> · Already Refunded:{' '}
              <strong>{formatMoney(refundTarget.refundAmount || 0, cur)}</strong>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Refund Amount ({cur})</label>
              <input
                type="number"
                min={1}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Units to Restock into Inventory (Optional)</label>
              <div className="space-y-1.5 max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                {refundTarget.items.map((it, idx) => (
                  <div key={`${it.productId}-${idx}`} className="flex items-center justify-between text-xs">
                    <span className="truncate pr-2">
                      {it.name} (Sold: {it.qty})
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={it.qty}
                      value={restockQtys[it.productId] ?? 0}
                      onChange={(e) =>
                        setRestockQtys((prev) => ({
                          ...prev,
                          [it.productId]: Math.min(it.qty, Math.max(0, Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-16 px-2 py-1 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Return / Refund Reason *</label>
              <input
                type="text"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g. Customer returned unopened pack"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === refundTarget.id}
                onClick={handleProcessRefund}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                Confirm Refund & Adjust Profit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* THERMAL RECEIPT PREVIEW & PRINT MODAL */}
      {receiptSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {pick('Risiti ya Famasi', 'Pharmacy Receipt')} · {receiptSale.receiptNumber}
              </h3>
              <button type="button" onClick={() => setReceiptSale(null)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
                {(['80mm', '58mm'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPaperWidth(w)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold ${
                      paperWidth === w ? 'bg-[#0F265C] text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    printThermalReceiptElement(
                      receiptRef.current,
                      paperWidth,
                      `Receipt ${receiptSale.receiptNumber}`
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#0F265C] text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadSaleReceiptPdf(receiptSale, tenant, settings, receiptSale.customerPhone)
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
              </div>
            </div>

            <div className="bg-slate-100 dark:bg-slate-950 p-3 rounded-xl overflow-x-auto">
              <ThermalReceipt
                containerRef={receiptRef}
                paperWidth={paperWidth}
                data={{
                  receiptNumber: receiptSale.receiptNumber,
                  transactionId: receiptSale.id,
                  approvalStatus:
                    receiptSale.approvalStatus ||
                    (receiptSale.status === 'cancelled' ? 'cancelled' : 'approved'),
                  approvedByName: receiptSale.approvedByName,
                  rejectionReason: receiptSale.rejectionReason,
                  refundAmount: receiptSale.refundAmount,
                  dateTime: formatSaleDateTime(receiptSale),
                  businessName: tenant.name,
                  businessTagline: tenant.tagline,
                  businessPhone: tenant.phone,
                  businessAddress: tenant.address,
                  businessEmail: tenant.email,
                  businessLogoUrl: tenant.logoUrl,
                  currency: cur,
                  customerName: receiptSale.customerName,
                  customerPhone: receiptSale.customerPhone,
                  cashierName: receiptSale.posOperatorName || receiptSale.soldByName,
                  paymentMethod: receiptSale.paymentMethod,
                  items: receiptSale.items.map((it) => ({
                    name: it.name,
                    qty: it.qty,
                    unitPrice: it.unitPrice,
                    total: it.total,
                  })),
                  subtotal: receiptSale.subtotal,
                  discount: receiptSale.discount,
                  totalAmount: receiptSale.totalAmount,
                  amountPaid: receiptSale.amountPaid,
                  balanceDue: receiptSale.balanceDue,
                  notes: receiptSale.notes,
                  footerMessage: settings?.receiptFooter,
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
