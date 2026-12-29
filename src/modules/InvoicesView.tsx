import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightCircle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  Receipt,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { useLanguage } from '../contexts/LanguageContext';
import {
  convertProformaToInvoice,
  createBillingDocument,
  deleteBillingDocument,
  generateReceiptFromInvoice,
  listBillingDocuments,
  recordBillingDocumentPayment,
  updateBillingDocumentStatus,
} from '../lib/firestoreService';
import { formatDate, formatMoney, todayIsoDate } from '../lib/format';
import { downloadBillingDocumentPdf } from '../lib/pdfReceipt';
import { ThermalReceipt, printThermalReceiptElement } from '../components/ThermalReceipt';
import {
  calculateVat,
  NON_TRA_RECEIPT_DISCLAIMER_EN,
  NON_TRA_RECEIPT_DISCLAIMER_SW,
} from '../lib/vatEngine';
import type {
  BillingDocStatus,
  BillingDocType,
  BillingDocument,
  Customer,
  LineItem,
  PaymentMethod,
  Product,
  Tenant,
  TenantSettings,
  VatMode,
} from '../types/erp';

interface InvoicesViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  customers: Customer[];
  products: Product[];
  billingDocuments?: BillingDocument[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

interface DraftLine {
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  tenant,
  settings,
  customers,
  products,
  billingDocuments: docsProp,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}) => {
  const { language, pick } = useLanguage();
  const [activeTab, setActiveTab] = useState<BillingDocType>('proforma');
  const [localDocs, setLocalDocs] = useState<BillingDocument[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Create Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createType, setCreateType] = useState<'proforma' | 'invoice'>('proforma');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [issueDate, setIssueDate] = useState(todayIsoDate());
  const [validUntil, setValidUntil] = useState(
    new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
  );
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
  );
  const [discount, setDiscount] = useState(0);
  const [vatMode, setVatMode] = useState<VatMode>('none');
  const [paymentInstructions, setPaymentInstructions] = useState(
    'M-Pesa / Tigo Pesa / Bank Transfer — quote document number as reference.'
  );
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { productId: '', name: '', qty: 1, unitPrice: 0 },
  ]);

  // Payment recording modal state
  const [paymentTarget, setPaymentTarget] = useState<BillingDocument | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('mobile_money');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(todayIsoDate());

  // Preview / Print modal state
  const [previewDoc, setPreviewDoc] = useState<BillingDocument | null>(null);
  const [printFormat, setPrintFormat] = useState<'a4' | 'thermal80' | 'thermal58'>('a4');

  useEffect(() => {
    if (docsProp !== undefined) return;
    let active = true;
    listBillingDocuments(tenant.id)
      .then((rows) => {
        if (active) setLocalDocs(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [tenant.id, docsProp]);

  const docs = docsProp !== undefined ? docsProp : localDocs;

  const refreshAll = async () => {
    if (docsProp === undefined) {
      const rows = await listBillingDocuments(tenant.id);
      setLocalDocs(rows);
    }
    await onRefresh();
  };

  const counts = useMemo(
    () => ({
      proforma: docs.filter((d) => d.docType === 'proforma').length,
      invoice: docs.filter((d) => d.docType === 'invoice').length,
      receipt: docs.filter((d) => d.docType === 'receipt').length,
      invoiceReceivable: docs
        .filter((d) => d.docType === 'invoice' && d.status !== 'cancelled')
        .reduce((s, d) => s + Math.max(0, Number(d.balanceDue) || 0), 0),
    }),
    [docs]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return docs.filter((d) => {
      if (d.docType !== activeTab) return false;
      if (!q) return true;
      return (
        d.docNumber.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        (d.customerPhone || '').toLowerCase().includes(q)
      );
    });
  }, [docs, activeTab, searchQuery]);

  // Draft calculation preview
  const draftSummary = useMemo(() => {
    const subtotal = lines.reduce(
      (sum, l) => sum + Math.max(0, Number(l.qty) || 0) * Math.max(0, Number(l.unitPrice) || 0),
      0
    );
    const clampedDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
    const vat = calculateVat(subtotal - clampedDiscount, vatMode, 18);
    return { subtotal, discount: clampedDiscount, vat };
  }, [lines, discount, vatMode]);

  const openCreateModal = (type: 'proforma' | 'invoice') => {
    setCreateType(type);
    setSelectedCustomerId('');
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setIssueDate(todayIsoDate());
    setDiscount(0);
    setVatMode('none');
    setNotes('');
    setLines([{ productId: '', name: '', qty: 1, unitPrice: 0 }]);
    setShowCreateModal(true);
  };

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const validItems: LineItem[] = lines
      .filter((l) => l.name.trim() && l.qty > 0)
      .map((l) => {
        const matchedProd = products.find((p) => p.id === l.productId);
        return {
          productId: l.productId || '',
          sku: matchedProd?.sku || '',
          name: l.name.trim(),
          qty: Math.max(1, Number(l.qty) || 1),
          unitPrice: Math.max(0, Number(l.unitPrice) || 0),
          total: Math.max(1, Number(l.qty) || 1) * Math.max(0, Number(l.unitPrice) || 0),
          costPrice: 0,
        };
      });
    if (!customerName.trim() || validItems.length === 0) {
      setBanner({ type: 'error', text: 'Customer name and at least one item are required.' });
      return;
    }

    setSaving(true);
    try {
      const created = await createBillingDocument(tenant.id, {
        docType: createType,
        customerId: selectedCustomerId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerAddress: customerAddress.trim(),
        items: validItems,
        discount,
        vatMode,
        vatRate: 18,
        amountPaid: 0,
        issueDate,
        dueDate: createType === 'invoice' ? dueDate : '',
        validUntil: createType === 'proforma' ? validUntil : '',
        paymentInstructions: paymentInstructions.trim(),
        notes: notes.trim(),
      });
      setShowCreateModal(false);
      setActiveTab(createType);
      setPreviewDoc(created);
      setBanner({
        type: 'success',
        text: `Created ${createType === 'proforma' ? 'Proforma Invoice' : 'Invoice'} ${created.docNumber}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create billing document.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConvertProforma = async (proforma: BillingDocument) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      const inv = await convertProformaToInvoice(tenant.id, proforma);
      setActiveTab('invoice');
      setPreviewDoc(inv);
      setBanner({
        type: 'success',
        text: `Converted Proforma ${proforma.docNumber} into Invoice ${inv.docNumber} (VAT preserved without duplication).`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to convert proforma.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !paymentTarget) return;
    setSaving(true);
    try {
      const res = await recordBillingDocumentPayment(tenant.id, paymentTarget, {
        amount: payAmount,
        method: payMethod,
        reference: payRef.trim(),
        paidDate: payDate,
      });
      setPaymentTarget(null);
      setBanner({
        type: 'success',
        text: `Recorded payment of ${formatMoney(payAmount, tenant.currency)} on ${paymentTarget.docNumber}. Remaining balance: ${formatMoney(res.balanceDue, tenant.currency)}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to record invoice payment.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateReceipt = async (invoice: BillingDocument) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      const rct = await generateReceiptFromInvoice(tenant.id, invoice);
      setActiveTab('receipt');
      setPreviewDoc(rct);
      setBanner({
        type: 'success',
        text: `Generated Final Payment Receipt ${rct.docNumber} from Invoice ${invoice.docNumber}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to generate final receipt.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (docItem: BillingDocument, nextStatus: BillingDocStatus) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateBillingDocumentStatus(tenant.id, docItem.id, nextStatus);
      setBanner({ type: 'success', text: `Updated ${docItem.docNumber} status to ${nextStatus.replace('_', ' ')}.` });
      await refreshAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDoc = async (docItem: BillingDocument) => {
    if (!canWrite || !isOwner) return;
    setSaving(true);
    try {
      await deleteBillingDocument(tenant.id, docItem.id);
      setBanner({ type: 'success', text: `Deleted document ${docItem.docNumber}.` });
      await refreshAll();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to delete document.' });
    } finally {
      setSaving(false);
    }
  };

  const statusBadge = (status: BillingDocStatus) => {
    switch (status) {
      case 'paid':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'partially_paid':
        return 'bg-sky-50 text-sky-700 border-sky-200';
      case 'overdue':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'cancelled':
        return 'bg-slate-100 text-slate-500 border-slate-200';
      default:
        return 'bg-amber-50 text-amber-800 border-amber-200';
    }
  };

  const disclaimerText =
    language === 'sw' ? NON_TRA_RECEIPT_DISCLAIMER_SW : NON_TRA_RECEIPT_DISCLAIMER_EN;

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow={pick('ANKARA, PROFORMA & RISITI', 'PROFORMA, INVOICES & RECEIPTS')}
        title={pick('Proforma, Ankara na Risiti', 'Billing Documents & VAT (18%)')}
        subtitle={pick(
          'Tengeneza Proforma Invoice (nukuu bila kurekodi mauzo), badilisha kuwa Ankara rasmi bila kurudia VAT 18%, rekodi malipo na toa Risiti ya Mwisho.',
          'Create non-sale Proforma quotations, convert to official Invoices without double-VAT, track partial/full payments, and issue Final Receipts (A4 & Thermal 58mm/80mm).'
        )}
        icon={<FileText className="w-4 h-4 text-white" />}
        actions={
          canWrite ? (
            <>
              <button
                type="button"
                onClick={() => openCreateModal('proforma')}
                className="erp-btn-hero-secondary"
              >
                <Plus className="w-4 h-4" />
                {pick('Proforma Mpya', 'New Proforma')}
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('invoice')}
                className="erp-btn-hero-primary"
              >
                <FileSpreadsheet className="w-4 h-4" />
                {pick('Ankara Mpya', 'New Invoice')}
              </button>
            </>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="Proforma Quotes"
          value={counts.proforma.toLocaleString()}
          sub="Non-sale quotations"
          icon={<FileText className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Official Invoices"
          value={counts.invoice.toLocaleString()}
          sub="Track issued, partial & paid"
          icon={<FileSpreadsheet className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Invoice Receivables"
          value={formatMoney(counts.invoiceReceivable, tenant.currency)}
          sub="Unpaid balance on open invoices"
          icon={<Wallet className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="Final Receipts"
          value={counts.receipt.toLocaleString()}
          sub="Generated from paid invoices"
          icon={<Receipt className="w-5 h-5" />}
          tone="emerald"
        />
      </div>

      {/* Explicit Non-TRA Notice */}
      <div className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
        <span>
          <strong>Tax &amp; Fiscal Notice:</strong> {disclaimerText}
        </span>
      </div>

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
          <button type="button" onClick={() => setBanner(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-bold">
          {(
            [
              { id: 'proforma', label: `Proforma Invoices (${counts.proforma})` },
              { id: 'invoice', label: `Invoices (${counts.invoice})` },
              { id: 'receipt', label: `Final Receipts (${counts.receipt})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-2 rounded-lg transition-colors ${
                activeTab === t.id
                  ? 'bg-[#132B67] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search doc number, customer, phone..."
          className="px-3.5 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full sm:w-64"
        />
      </div>

      {/* Documents Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        {filteredDocs.length === 0 ? (
          <ErpEmptyState
            icon={<FileCheck2 className="w-6 h-6" />}
            title={`No ${activeTab === 'proforma' ? 'Proforma Invoices' : activeTab === 'invoice' ? 'Invoices' : 'Final Receipts'} yet`}
            description={
              activeTab === 'receipt'
                ? 'Final receipts are generated once payment is recorded on an Official Invoice.'
                : 'Create a new document above with optional 18% VAT (none, exclusive, or inclusive).'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Document #</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3 text-right">Subtotal</th>
                  <th className="px-4 py-3 text-right">VAT (18%)</th>
                  <th className="px-4 py-3 text-right">Grand Total</th>
                  {activeTab !== 'proforma' && <th className="px-4 py-3 text-right">Paid / Balance</th>}
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredDocs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                      {d.docNumber}
                      {d.linkedInvoiceId && d.docType === 'proforma' && (
                        <div className="text-[10px] font-sans font-normal text-emerald-600">
                          Converted to Invoice
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      <div>{formatDate(d.issueDate)}</div>
                      {d.docType === 'proforma' && d.validUntil && (
                        <div className="text-[10px] text-slate-400">Valid: {formatDate(d.validUntil)}</div>
                      )}
                      {d.docType === 'invoice' && d.dueDate && (
                        <div className="text-[10px] text-slate-400">Due: {formatDate(d.dueDate)}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{d.customerName}</div>
                      {d.customerPhone && (
                        <div className="text-[10px] font-mono-num text-slate-500">{d.customerPhone}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num">
                      {formatMoney(d.subtotal - d.discount, tenant.currency)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-600 dark:text-slate-300">
                      {d.vatEnabled && d.vatAmount > 0 ? (
                        <div>
                          <div>{formatMoney(d.vatAmount, tenant.currency)}</div>
                          <div className="text-[10px] text-slate-400 uppercase">{d.vatMode}</div>
                        </div>
                      ) : (
                        <span className="text-slate-400">0%</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                      {formatMoney(d.totalAmount, tenant.currency)}
                    </td>
                    {activeTab !== 'proforma' && (
                      <td className="px-4 py-3 text-right font-mono-num">
                        <div className="text-emerald-700 dark:text-emerald-400">
                          {formatMoney(d.amountPaid, tenant.currency)}
                        </div>
                        {d.balanceDue > 0 && (
                          <div className="text-[10px] text-rose-600 font-semibold">
                            Due: {formatMoney(d.balanceDue, tenant.currency)}
                          </div>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md border ${statusBadge(d.status)}`}>
                        {d.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(d)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg"
                          title="Preview & Print"
                        >
                          <Printer className="w-3 h-3" />
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadBillingDocumentPdf(d, tenant, settings)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 rounded-lg"
                          title="Download PDF"
                        >
                          <Download className="w-3 h-3" />
                          PDF
                        </button>
                        {canWrite && d.docType === 'proforma' && !d.linkedInvoiceId && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleConvertProforma(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                          >
                            <ArrowRightCircle className="w-3 h-3" />
                            Convert to Invoice
                          </button>
                        )}
                        {canWrite && d.docType === 'invoice' && d.status !== 'cancelled' && d.balanceDue > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentTarget(d);
                              setPayAmount(d.balanceDue);
                              setPayRef(d.docNumber);
                              setPayDate(todayIsoDate());
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                          >
                            <Wallet className="w-3 h-3" />
                            Pay
                          </button>
                        )}
                        {canWrite && d.docType === 'invoice' && d.amountPaid > 0 && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleGenerateReceipt(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                          >
                            <Receipt className="w-3 h-3" />
                            Final Receipt
                          </button>
                        )}
                        {canWrite && d.docType === 'invoice' && d.status === 'issued' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleStatusChange(d, 'overdue')}
                            className="px-2 py-1 text-[10px] font-semibold text-amber-700 bg-amber-50 rounded-lg"
                          >
                            Overdue
                          </button>
                        )}
                        {canWrite && isOwner && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDeleteDoc(d)}
                            className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                            title="Delete document"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Proforma / Invoice Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {createType === 'proforma'
                    ? 'Create Proforma Invoice (Non-Sale Quotation)'
                    : 'Create Official Invoice'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {createType === 'proforma'
                    ? 'Proforma quotes do not deduct inventory or record revenue until converted and paid.'
                    : 'Track partial or full payments and generate a Final Receipt when paid.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateDocument} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Pick Saved Customer (optional)
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => {
                    setSelectedCustomerId(e.target.value);
                    const c = customers.find((x) => x.id === e.target.value);
                    if (c) {
                      setCustomerName(c.fullName);
                      setCustomerPhone(c.phone);
                      setCustomerAddress(c.address || '');
                    }
                  }}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">-- Enter customer details manually --</option>
                  {customers
                    .filter((c) => !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.phone})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Address / Location
                  </label>
                  <input
                    type="text"
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Issue Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {createType === 'proforma' ? 'Valid Until' : 'Payment Due Date'}
                  </label>
                  <input
                    type="date"
                    value={createType === 'proforma' ? validUntil : dueDate}
                    onChange={(e) =>
                      createType === 'proforma'
                        ? setValidUntil(e.target.value)
                        : setDueDate(e.target.value)
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Line Items
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setLines((prev) => [...prev, { productId: '', name: '', qty: 1, unitPrice: 0 }])
                    }
                    className="text-xs font-bold text-[#132B67] dark:text-sky-300 hover:underline"
                  >
                    + Add Line Item
                  </button>
                </div>

                {lines.map((line, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
                  >
                    <select
                      value={line.productId}
                      onChange={(e) => {
                        const prod = products.find((p) => p.id === e.target.value);
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  productId: e.target.value,
                                  name: prod ? prod.name : row.name,
                                  unitPrice: prod ? prod.sellingPrice : row.unitPrice,
                                }
                              : row
                          )
                        );
                      }}
                      className="col-span-12 sm:col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      <option value="">Custom item...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatMoney(p.sellingPrice, tenant.currency)})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      placeholder="Item description"
                      value={line.name}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                        )
                      }
                      className="col-span-12 sm:col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                    <input
                      type="number"
                      min={1}
                      value={line.qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, qty: Math.max(1, Number(e.target.value) || 1) } : row
                          )
                        )
                      }
                      className="col-span-4 sm:col-span-1 px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-center"
                    />
                    <input
                      type="number"
                      min={0}
                      value={line.unitPrice}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, unitPrice: Math.max(0, Number(e.target.value) || 0) }
                              : row
                          )
                        )
                      }
                      className="col-span-6 sm:col-span-2 px-2 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-right font-mono-num"
                    />
                    <button
                      type="button"
                      disabled={lines.length === 1}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-2 sm:col-span-1 p-1 text-rose-500 disabled:opacity-30 flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Discount & Optional 18% VAT */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Discount ({tenant.currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={discount}
                    onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Optional Tanzania VAT (18%)
                  </label>
                  <select
                    value={vatMode}
                    onChange={(e) => setVatMode(e.target.value as VatMode)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="none">No VAT (0% — Optional Off)</option>
                    <option value="exclusive">Add 18% VAT Exclusive (+18%)</option>
                    <option value="inclusive">Prices Include 18% VAT (Inclusive)</option>
                  </select>
                </div>
              </div>

              {/* Totals Preview */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Subtotal:</span>
                  <span className="font-mono-num">{formatMoney(draftSummary.subtotal, tenant.currency)}</span>
                </div>
                {draftSummary.discount > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Discount:</span>
                    <span className="font-mono-num">-{formatMoney(draftSummary.discount, tenant.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">
                    VAT ({draftSummary.vat.vatEnabled ? `18% ${draftSummary.vat.vatMode}` : '0%'}):
                  </span>
                  <span className="font-mono-num">{formatMoney(draftSummary.vat.vatAmount, tenant.currency)}</span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-700 font-bold text-sm text-slate-900 dark:text-white">
                  <span>Grand Total:</span>
                  <span className="font-mono-num">{formatMoney(draftSummary.vat.grandTotal, tenant.currency)}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Payment Instructions
                  </label>
                  <textarea
                    rows={2}
                    value={paymentInstructions}
                    onChange={(e) => setPaymentInstructions(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Notes (optional)
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
                >
                  {saving
                    ? 'Saving...'
                    : createType === 'proforma'
                      ? 'Save Proforma Invoice'
                      : 'Issue Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Invoice Payment Modal */}
      {paymentTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Record Payment — {paymentTarget.docNumber}
              </h3>
              <button type="button" onClick={() => setPaymentTarget(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs space-y-1">
              <div className="flex justify-between">
                <span>Customer:</span>
                <strong>{paymentTarget.customerName}</strong>
              </div>
              <div className="flex justify-between">
                <span>Remaining Balance:</span>
                <strong className="font-mono-num text-rose-600">
                  {formatMoney(paymentTarget.balanceDue, tenant.currency)}
                </strong>
              </div>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Amount Received ({tenant.currency})</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={paymentTarget.balanceDue}
                  value={payAmount}
                  onChange={(e) => setPayAmount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="mobile_money">Mobile Money</option>
                    <option value="cash">Cash</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Date</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reference</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaymentTarget(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || payAmount <= 0}
                  className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 rounded-xl"
                >
                  {saving ? 'Recording...' : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Print & PDF Preview Modal (A4, Thermal 80mm, Thermal 58mm) */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden animate-modal-in">
            <div className="no-print px-5 py-3.5 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-700 p-0.5 text-[11px] font-bold">
                {(
                  [
                    { id: 'a4', label: 'A4 Standard' },
                    { id: 'thermal80', label: 'Thermal 80mm' },
                    { id: 'thermal58', label: 'Thermal 58mm' },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setPrintFormat(fmt.id)}
                    className={`px-2.5 py-1 rounded-md ${
                      printFormat === fmt.id ? 'bg-[#132B67] text-white' : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadBillingDocumentPdf(previewDoc, tenant, settings)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-sky-100 text-[#132B67] rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (previewDoc.docType === 'receipt') {
                      const el = document.getElementById('invoices-view-thermal-receipt-body');
                      printThermalReceiptElement(
                        el,
                        printFormat === 'thermal58' ? '58mm' : '80mm',
                        `Receipt ${previewDoc.docNumber}`
                      );
                    } else {
                      window.print();
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-[#132B67] text-white rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 max-h-[78vh] overflow-y-auto flex justify-center bg-slate-100/70 dark:bg-slate-950/60">
              {previewDoc.docType === 'receipt' ? (
                <div id="invoices-view-thermal-receipt-body">
                  <ThermalReceipt
                    paperWidth={printFormat === 'thermal58' ? '58mm' : '80mm'}
                    data={{
                      receiptNumber: previewDoc.docNumber,
                      documentTitle: 'FINAL PAYMENT RECEIPT',
                      dateTime: previewDoc.issueDate,
                      businessName: tenant.name,
                      businessTagline: tenant.tagline,
                      businessPhone: tenant.phone,
                      businessAddress: tenant.address,
                      businessEmail: tenant.email,
                      businessLogoUrl: tenant.logoUrl,
                      currency: tenant.currency || 'TZS',
                      customerName: previewDoc.customerName,
                      customerPhone: previewDoc.customerPhone,
                      customerAddress: previewDoc.customerAddress,
                      cashierName: previewDoc.createdByName,
                      paymentMethod: previewDoc.payments?.[0]?.method || 'cash',
                      items: previewDoc.items.map((item) => ({
                        name: item.name,
                        qty: item.qty,
                        unitPrice: item.unitPrice,
                        total: item.total,
                      })),
                      subtotal: previewDoc.subtotal,
                      discount: previewDoc.discount,
                      vatEnabled: previewDoc.vatEnabled,
                      vatMode: previewDoc.vatMode,
                      vatRate: previewDoc.vatRate,
                      vatAmount: previewDoc.vatAmount,
                      totalAmount: previewDoc.totalAmount,
                      amountPaid: previewDoc.amountPaid,
                      balanceDue: previewDoc.balanceDue,
                      notes: previewDoc.notes,
                      footerMessage: settings?.receiptFooter,
                    }}
                  />
                </div>
              ) : (
              <div
                className={`print-document bg-white text-slate-900 border border-slate-200 shadow-sm p-6 space-y-4 ${
                  printFormat === 'thermal58'
                    ? 'print-thermal-58 w-[58mm] p-3 text-[10px]'
                    : printFormat === 'thermal80'
                      ? 'print-thermal-80 w-[80mm] p-4 text-[11px]'
                      : 'print-a4 w-full max-w-[640px] text-xs'
                }`}
              >
                <div className="text-center border-b border-slate-300 pb-3 space-y-1">
                  <div className="text-base font-extrabold uppercase tracking-wide">
                    {tenant.name}
                  </div>
                  {tenant.tagline && <div className="text-[11px] text-slate-600">{tenant.tagline}</div>}
                  <div className="text-[10px] text-slate-500">
                    {[tenant.phone, tenant.email, tenant.address].filter(Boolean).join(' · ')}
                  </div>
                  <div className="mt-2 inline-block px-3 py-1 rounded bg-slate-900 text-white font-bold uppercase tracking-wider text-[11px]">
                    {previewDoc.docType === 'proforma'
                      ? 'PROFORMA INVOICE (NON-SALE)'
                      : previewDoc.docType === 'invoice'
                        ? 'OFFICIAL INVOICE'
                        : 'FINAL PAYMENT RECEIPT'}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <div><strong>No:</strong> {previewDoc.docNumber}</div>
                    <div><strong>Issue Date:</strong> {previewDoc.issueDate}</div>
                    {previewDoc.validUntil && <div><strong>Valid Until:</strong> {previewDoc.validUntil}</div>}
                    {previewDoc.dueDate && <div><strong>Due Date:</strong> {previewDoc.dueDate}</div>}
                  </div>
                  <div className="text-right">
                    <div><strong>Customer:</strong> {previewDoc.customerName}</div>
                    {previewDoc.customerPhone && <div>{previewDoc.customerPhone}</div>}
                    {previewDoc.customerAddress && <div>{previewDoc.customerAddress}</div>}
                  </div>
                </div>

                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="border-y border-slate-300 text-left">
                      <th className="py-1.5">Item</th>
                      <th className="py-1.5 text-center">Qty</th>
                      <th className="py-1.5 text-right">Unit</th>
                      <th className="py-1.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {previewDoc.items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 pr-2">{item.name}</td>
                        <td className="py-1.5 text-center font-mono-num">{item.qty}</td>
                        <td className="py-1.5 text-right font-mono-num">
                          {formatMoney(item.unitPrice, tenant.currency)}
                        </td>
                        <td className="py-1.5 text-right font-mono-num font-semibold">
                          {formatMoney(item.total, tenant.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border-t border-slate-300 pt-2 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>Subtotal:</span>
                    <span className="font-mono-num">{formatMoney(previewDoc.subtotal, tenant.currency)}</span>
                  </div>
                  {previewDoc.discount > 0 && (
                    <div className="flex justify-between">
                      <span>Discount:</span>
                      <span className="font-mono-num">-{formatMoney(previewDoc.discount, tenant.currency)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>
                      VAT ({previewDoc.vatEnabled ? `${previewDoc.vatRate}% ${previewDoc.vatMode}` : '0%'}):
                    </span>
                    <span className="font-mono-num">{formatMoney(previewDoc.vatAmount, tenant.currency)}</span>
                  </div>
                  <div className="flex justify-between font-extrabold text-sm pt-1 border-t border-slate-300">
                    <span>GRAND TOTAL:</span>
                    <span className="font-mono-num">{formatMoney(previewDoc.totalAmount, tenant.currency)}</span>
                  </div>
                  {previewDoc.docType !== 'proforma' && (
                    <>
                      <div className="flex justify-between">
                        <span>Amount Paid:</span>
                        <span className="font-mono-num">{formatMoney(previewDoc.amountPaid, tenant.currency)}</span>
                      </div>
                      <div className="flex justify-between font-bold">
                        <span>Balance Due:</span>
                        <span className="font-mono-num">
                          {previewDoc.balanceDue > 0
                            ? formatMoney(previewDoc.balanceDue, tenant.currency)
                            : 'PAID IN FULL'}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {previewDoc.paymentInstructions && (
                  <div className="text-[10px] text-slate-600 border-t border-slate-200 pt-2">
                    <strong>Payment Instructions:</strong> {previewDoc.paymentInstructions}
                  </div>
                )}

                <div className="text-[9px] text-center text-slate-500 border-t border-dashed border-slate-300 pt-2 space-y-1">
                  <div>{settings?.receiptFooter || 'Thank you for your business.'}</div>
                  <div className="font-semibold text-slate-700">{disclaimerText}</div>
                </div>
              </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
