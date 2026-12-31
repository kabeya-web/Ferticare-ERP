import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Info,
  Play,
  RefreshCw,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { createImportBatchRecord, recordSale } from '../lib/firestoreService';
import { formatUserError } from '../lib/firebase';
import { formatMoney } from '../lib/format';
import {
  exportHistoricalImportReportExcel,
  parseHistoricalSalesFile,
  parsePastedHistoricalSalesText,
  REVIEW_FLAG_LABELS,
  validateHistoricalSalesRows,
  type HistoricalSalesImportReport,
  type HistoricalSalesParseResult,
  type ParsedHistoricalSaleRow,
} from '../lib/historicalSalesImporter';
import { OFFICIAL_2026_REFERENCE } from '../lib/reconciliationEngine';
import { SALE_STATUS_LABELS, type Customer, type Sale, type Tenant } from '../types/erp';

interface HistoricalSalesImportModalProps {
  tenant: Tenant;
  customers: Customer[];
  existingSales: Sale[];
  onClose: () => void;
  onImportComplete: () => Promise<void> | void;
}

type InputMode = 'paste' | 'file';
type PreviewFilter = 'all' | 'ready' | 'review' | 'duplicates' | 'invalid';

export const HistoricalSalesImportModal: React.FC<HistoricalSalesImportModalProps> = ({
  tenant,
  customers,
  existingSales,
  onClose,
  onImportComplete,
}) => {
  const cur = tenant.currency || 'TZS';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>('paste');
  const [pastedText, setPastedText] = useState('');
  const [sourceFileName, setSourceFileName] = useState('Pasted_Historical_Sales.tsv');
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<HistoricalSalesParseResult | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [importReport, setImportReport] = useState<HistoricalSalesImportReport | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);

  const customerByNormalizedName = useMemo(() => {
    const map = new Map<string, Customer>();
    for (const c of customers) {
      const key = (c.fullName || '').trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, c);
    }
    return map;
  }, [customers]);

  const handleParsePaste = () => {
    setParseError(null);
    setImportReport(null);
    setImportErrors([]);
    try {
      const { rows } = parsePastedHistoricalSalesText(pastedText);
      const validated = validateHistoricalSalesRows(rows, existingSales);
      setSourceFileName(`Pasted_Historical_Sales_${rows.length}_rows.tsv`);
      setParsedResult(validated);
      setPreviewFilter('all');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse pasted sales table.');
      setParsedResult(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setImportReport(null);
    setImportErrors([]);
    try {
      const buffer = await file.arrayBuffer();
      const { rows } = parseHistoricalSalesFile(buffer, file.name);
      if (rows.length === 0) {
        throw new Error('The uploaded file contains no transaction rows.');
      }
      const validated = validateHistoricalSalesRows(rows, existingSales);
      setSourceFileName(file.name);
      setParsedResult(validated);
      setPreviewFilter('all');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to read Excel/CSV file.');
      setParsedResult(null);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filteredPreviewRows = useMemo(() => {
    if (!parsedResult) return [];
    return parsedResult.rows.filter((r) => {
      if (previewFilter === 'ready') {
        return !r.isHardInvalid && !r.isDuplicateExisting && !r.isDuplicateInFile;
      }
      if (previewFilter === 'review') return r.needsReview;
      if (previewFilter === 'duplicates') return r.isDuplicateExisting || r.isDuplicateInFile;
      if (previewFilter === 'invalid') return r.isHardInvalid;
      return true;
    });
  }, [parsedResult, previewFilter]);

  const handleRunImport = async () => {
    if (!parsedResult || importing) return;
    const actionable = parsedResult.rows.filter(
      (r) => !r.isHardInvalid && !r.isDuplicateExisting && !r.isDuplicateInFile
    );
    if (actionable.length === 0) return;

    setImporting(true);
    setImportErrors([]);
    setProgress({ done: 0, total: actionable.length });

    const createdIds: string[] = [];
    const createdDebtIds: string[] = [];
    const errors: string[] = [];
    const succeededRows: ParsedHistoricalSaleRow[] = [];

    for (let i = 0; i < actionable.length; i++) {
      const row = actionable[i];
      try {
        const isGeneric = row.reviewFlags.includes('GENERIC_CUSTOMER');
        const matchedCustomer = !isGeneric
          ? customerByNormalizedName.get(row.customerName.trim().toLowerCase()) || null
          : null;

        const res = await recordSale(tenant.id, {
          id: row.sourceRecordId,
          receiptNumber: row.receiptNumber,
          customer: matchedCustomer,
          customerNameFallback: row.customerName,
          items: [
            {
              productId: 'hist_item',
              sku: 'HIST',
              name: row.itemsDescription.slice(0, 140),
              qty: 1,
              unitPrice: row.totalAmount,
              costPrice: row.totalCost,
              total: row.totalAmount,
            },
          ],
          productsMap: {},
          isOwnerOrAdmin: true,
          discount: 0,
          amountPaid: row.amountPaid,
          paymentMethod: row.paymentMethod,
          status: row.status,
          itemsDescription: row.itemsDescription,
          sourceRecordId: row.sourceRecordId,
          reviewFlags: row.reviewFlags,
          notes: row.notes || 'Historical sales record imported',
          saleDate: row.saleDate,
          deductStock: false,
          preserveHistoricalFinancials: {
            totalCost: row.totalCost,
            totalSales: row.totalAmount,
            profit: row.profit,
            useItemCostPrice: false,
          },
        });
        createdIds.push(res.saleId);
        if (res.debtId) createdDebtIds.push(res.debtId);
        succeededRows.push(row);
      } catch (err) {
        errors.push(
          `Row ${row.rowNumber} (${row.receiptNumber}): ${formatUserError(err, 'Write failed')}`
        );
      }
      setProgress({ done: i + 1, total: actionable.length });
    }

    const duplicateCount = parsedResult.duplicateExistingCount + parsedResult.duplicateInFileCount;
    const failedCount = parsedResult.hardInvalidCount + errors.length;

    try {
      const batchId = `IMP_HIST_SALES_${Date.now()}`;
      await createImportBatchRecord(tenant.id, {
        batchId,
        templateType: 'sales',
        fileName: sourceFileName,
        totalRows: parsedResult.totalSuppliedRows,
        createdCount: createdIds.length,
        updatedCount: 0,
        skippedCount: duplicateCount,
        failedCount,
        createdIds,
        createdDebtIds,
      });
    } catch {
      // Batch log failure should not block reporting the imported rows
    }

    const activeImported = succeededRows.filter((r) => r.status !== 'cancelled');
    const totalImportedSales = activeImported.reduce((a, r) => a + r.totalAmount, 0);
    const totalImportedProfit = activeImported.reduce((a, r) => a + r.profit, 0);
    const totalPaymentsReceived = activeImported.reduce((a, r) => a + r.amountPaid, 0);
    const outstandingBalances = activeImported.reduce((a, r) => a + r.balanceDue, 0);

    const flaggedRows = parsedResult.rows
      .filter((r) => r.needsReview)
      .map((r) => ({
        rowNumber: r.rowNumber,
        date: r.saleDate,
        receipt: r.receiptNumber,
        customer: r.customerName,
        total: r.totalAmount,
        balance: r.balanceDue,
        profit: r.profit,
        flags: r.reviewFlags.map((f) => REVIEW_FLAG_LABELS[f] || f),
      }));

    const report: HistoricalSalesImportReport = {
      generatedAt: new Date().toISOString(),
      tenantName: tenant.name,
      totalSuppliedRows: parsedResult.totalSuppliedRows,
      successfullyImportedCount: succeededRows.length,
      duplicateRecordsCount: duplicateCount,
      failedCount,
      recordsRequiringReviewCount: flaggedRows.length,
      totalImportedSales,
      totalImportedProfit,
      totalPaymentsReceived,
      outstandingBalances,
      differencesFromOfficial2026: {
        transactionsDiff: activeImported.length - OFFICIAL_2026_REFERENCE.totalSalesCount,
        salesDiff: totalImportedSales - OFFICIAL_2026_REFERENCE.totalSalesAmount,
        profitDiff: totalImportedProfit - OFFICIAL_2026_REFERENCE.totalProfitAmount,
        paymentsDiff: totalPaymentsReceived - OFFICIAL_2026_REFERENCE.paymentsReceivedAmount,
        outstandingDiff: outstandingBalances - OFFICIAL_2026_REFERENCE.outstandingDebtsAmount,
      },
      flaggedRows,
    };

    setImportErrors(errors);
    setImportReport(report);
    setImporting(false);
    await onImportComplete();
  };

  const formatDiff = (val: number, isCurrency: boolean) => {
    if (val === 0) return 'Exact match';
    const prefix = val > 0 ? '+' : '';
    return isCurrency ? `${prefix}${formatMoney(val, cur)}` : `${prefix}${val.toLocaleString()}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-5xl w-full max-h-[93vh] flex flex-col shadow-2xl animate-modal-in overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-[#0F2557] text-white">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">Import Historical Sales Transactions</h2>
              <p className="text-xs text-sky-200">
                Idempotent Base44 historical import for <strong>{tenant.name}</strong> · Preserves original receipts, dates, statuses &amp; profit
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="text-white/70 hover:text-white disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Integrity Safeguards Banner */}
          <div className="rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 px-4 py-3 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2.5">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-sky-700 dark:text-sky-400" />
            <div className="space-y-1">
              <div className="font-semibold">Historical Preservation &amp; Duplicate Protection Active</div>
              <p className="text-sky-800 dark:text-sky-300 leading-relaxed">
                Original receipt numbers, transaction dates, generic customer names (&ldquo;Customer&rdquo;, &ldquo;Costomer&rdquo;, &ldquo;Deleted customer&rdquo;), blank statuses (stored as <em>Unspecified</em>), and comma-separated item lists are preserved verbatim without fabricating unit prices or quantities. Re-running the same file automatically skips already-imported receipts via deterministic source IDs.
              </p>
            </div>
          </div>

          {/* POST-IMPORT 9-POINT RECONCILIATION REPORT */}
          {importReport ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      Historical Sales Import Completed — Post-Import Reconciliation Report
                    </div>
                    <div className="text-xs text-emerald-700 dark:text-emerald-300">
                      {importReport.successfullyImportedCount} imported · {importReport.duplicateRecordsCount} duplicates skipped · {importReport.recordsRequiringReviewCount} flagged for review · {importReport.failedCount} failed
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => exportHistoricalImportReportExcel(importReport)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download 9-Point Report (.xlsx)
                </button>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Reconciliation Metric</th>
                      <th className="px-4 py-2.5 text-right">Imported Batch</th>
                      <th className="px-4 py-2.5 text-right">Official 2026 Reference</th>
                      <th className="px-4 py-2.5 text-right">Difference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    <tr>
                      <td className="px-4 py-2.5 font-medium">1. Total supplied transaction rows</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{importReport.totalSuppliedRows}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">{OFFICIAL_2026_REFERENCE.totalSalesCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatDiff(importReport.totalSuppliedRows - OFFICIAL_2026_REFERENCE.totalSalesCount, false)}</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">2. Total successfully imported transactions</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">{importReport.successfullyImportedCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">{OFFICIAL_2026_REFERENCE.totalSalesCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatDiff(importReport.differencesFromOfficial2026.transactionsDiff, false)}</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">3. Duplicate records skipped</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{importReport.duplicateRecordsCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">0</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{importReport.duplicateRecordsCount}</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">4. Records requiring review</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-amber-700 dark:text-amber-400 font-semibold">{importReport.recordsRequiringReviewCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">—</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">Review in Sales queue</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">5. Total imported sales</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatMoney(importReport.totalImportedSales, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">{formatMoney(OFFICIAL_2026_REFERENCE.totalSalesAmount, cur)}</td>
                      <td className={`px-4 py-2.5 text-right font-mono-num font-semibold ${importReport.differencesFromOfficial2026.salesDiff === 0 ? 'text-emerald-600' : 'text-amber-700 dark:text-amber-400'}`}>
                        {formatDiff(importReport.differencesFromOfficial2026.salesDiff, true)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">6. Total imported profit</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatMoney(importReport.totalImportedProfit, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">{formatMoney(OFFICIAL_2026_REFERENCE.totalProfitAmount, cur)}</td>
                      <td className={`px-4 py-2.5 text-right font-mono-num font-semibold ${importReport.differencesFromOfficial2026.profitDiff === 0 ? 'text-emerald-600' : 'text-amber-700 dark:text-amber-400'}`}>
                        {formatDiff(importReport.differencesFromOfficial2026.profitDiff, true)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">7. Total payments received (from sales batch)</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatMoney(importReport.totalPaymentsReceived, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">{formatMoney(OFFICIAL_2026_REFERENCE.paymentsReceivedAmount, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-600 dark:text-slate-300">
                        {formatDiff(importReport.differencesFromOfficial2026.paymentsDiff, true)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-medium">8. Outstanding balances</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatMoney(importReport.outstandingBalances, cur)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">{formatMoney(OFFICIAL_2026_REFERENCE.outstandingDebtsAmount, cur)}</td>
                      <td className={`px-4 py-2.5 text-right font-mono-num font-semibold ${importReport.differencesFromOfficial2026.outstandingDiff === 0 ? 'text-emerald-600' : 'text-amber-700 dark:text-amber-400'}`}>
                        {formatDiff(importReport.differencesFromOfficial2026.outstandingDiff, true)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {importErrors.length > 0 && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                  <div className="font-bold">Row Write Errors ({importErrors.length}):</div>
                  <div className="max-h-32 overflow-y-auto space-y-0.5 font-mono-num">
                    {importErrors.map((e, idx) => (
                      <div key={idx}>{e}</div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setImportReport(null);
                    setParsedResult(null);
                    setPastedText('');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Import Another File
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  Done &amp; View Sales Dashboard
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Input Mode Switch */}
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <button
                  type="button"
                  onClick={() => setInputMode('paste')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                    inputMode === 'paste'
                      ? 'bg-[#132B67] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Paste Sales Table (TSV / Markdown / CSV)
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('file')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                    inputMode === 'file'
                      ? 'bg-[#132B67] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Excel / CSV File (.xlsx, .csv)
                </button>
              </div>

              {inputMode === 'paste' ? (
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Paste historical sales rows (columns: Date, Receipt, Customer, Items, Status, Total, Balance, Profit)
                  </label>
                  <textarea
                    rows={6}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder={`Date\tReceipt\tCustomer\tItems\tStatus\tTotal\tBalance\tProfit\n2026-01-05\tTFC-20260105-01\tAmina Hassan\tFertilaid Women, Ovaboost\tCompleted\t180000\t0\t110000`}
                    className="w-full p-3 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Supports direct copy-paste from Base44 tables, Excel/Google Sheets, Markdown pipe tables, or CSV.
                    </span>
                    <button
                      type="button"
                      disabled={!pastedText.trim() || importing}
                      onClick={handleParsePaste}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-lg"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Validate &amp; Preview Rows
                    </button>
                  </div>
                </div>
              ) : (
                <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center space-y-2">
                  <Upload className="w-7 h-7 mx-auto text-slate-400" />
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Select an Excel (.xlsx / .xls) or CSV (.csv) sales export file
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Recognizes Date, Receipt, Customer, Items, Status, Total, Balance, Profit, Payment Method, and Notes columns automatically.
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Choose File
                  </button>
                </div>
              )}

              {parseError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Validation Summary & Preview Table */}
              {parsedResult && (
                <div className="space-y-4">
                  {/* KPI Summary Row */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Supplied Rows</div>
                      <div className="text-base font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                        {parsedResult.totalSuppliedRows}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Ready to Import</div>
                      <div className="text-base font-extrabold font-mono-num text-emerald-800 dark:text-emerald-200 mt-0.5">
                        {parsedResult.readyToImportCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                      <div className="text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">Duplicates Skipped</div>
                      <div className="text-base font-extrabold font-mono-num text-sky-800 dark:text-sky-200 mt-0.5">
                        {parsedResult.duplicateExistingCount + parsedResult.duplicateInFileCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                      <div className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">Needs Review</div>
                      <div className="text-base font-extrabold font-mono-num text-amber-800 dark:text-amber-200 mt-0.5">
                        {parsedResult.needsReviewCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Batch Sales Total</div>
                      <div className="text-xs font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
                        {formatMoney(parsedResult.totalImportedSalesPreview, cur)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Batch Profit Total</div>
                      <div className="text-xs font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
                        {formatMoney(parsedResult.totalImportedProfitPreview, cur)}
                      </div>
                    </div>
                  </div>

                  {/* Preview Filter Tabs */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {(
                        [
                          ['all', `All (${parsedResult.totalSuppliedRows})`],
                          ['ready', `Ready (${parsedResult.readyToImportCount})`],
                          ['review', `Needs Review (${parsedResult.needsReviewCount})`],
                          ['duplicates', `Duplicates (${parsedResult.duplicateExistingCount + parsedResult.duplicateInFileCount})`],
                          ['invalid', `Invalid (${parsedResult.hardInvalidCount})`],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setPreviewFilter(key)}
                          className={`px-2.5 py-1 rounded-lg font-semibold ${
                            previewFilter === key
                              ? 'bg-[#132B67] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-num">
                      Payments: {formatMoney(parsedResult.totalPaymentsPreview, cur)} · Balance: {formatMoney(parsedResult.totalOutstandingBalancePreview, cur)}
                    </div>
                  </div>

                  {/* Preview Table (first 100 matching rows) */}
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="max-h-72 overflow-auto">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 sticky top-0">
                          <tr>
                            <th className="px-2.5 py-2 text-left">#</th>
                            <th className="px-2.5 py-2 text-left">Date</th>
                            <th className="px-2.5 py-2 text-left">Receipt</th>
                            <th className="px-2.5 py-2 text-left">Customer</th>
                            <th className="px-2.5 py-2 text-left">Items</th>
                            <th className="px-2.5 py-2 text-left">Status</th>
                            <th className="px-2.5 py-2 text-right">Total</th>
                            <th className="px-2.5 py-2 text-right">Balance</th>
                            <th className="px-2.5 py-2 text-right">Profit</th>
                            <th className="px-2.5 py-2 text-left">Validation / Flags</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredPreviewRows.slice(0, 100).map((r) => (
                            <tr key={`${r.rowNumber}-${r.sourceRecordId}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="px-2.5 py-1.5 font-mono-num text-slate-400">{r.rowNumber}</td>
                              <td className="px-2.5 py-1.5 font-mono-num whitespace-nowrap">{r.saleDate}</td>
                              <td className="px-2.5 py-1.5 font-mono-num font-semibold text-[#132B67] dark:text-sky-400 whitespace-nowrap">
                                {r.receiptNumber}
                              </td>
                              <td className="px-2.5 py-1.5 max-w-[130px] truncate">{r.customerName}</td>
                              <td className="px-2.5 py-1.5 max-w-[160px] truncate text-slate-600 dark:text-slate-300" title={r.itemsDescription}>
                                {r.itemsDescription}
                              </td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap">{SALE_STATUS_LABELS[r.status] || r.status}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num whitespace-nowrap">{formatMoney(r.totalAmount, cur)}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num whitespace-nowrap">
                                {r.balanceDue > 0 ? formatMoney(r.balanceDue, cur) : 'Paid'}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                                {formatMoney(r.profit, cur)}
                              </td>
                              <td className="px-2.5 py-1.5">
                                {r.isHardInvalid ? (
                                  <span className="text-rose-600 font-semibold">Invalid (Skipped)</span>
                                ) : r.isDuplicateExisting || r.isDuplicateInFile ? (
                                  <span className="text-sky-600 font-semibold">Duplicate (Skipped)</span>
                                ) : r.needsReview ? (
                                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium" title={r.reviewFlags.map((f) => REVIEW_FLAG_LABELS[f]).join('; ')}>
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    {r.reviewFlags.filter((f) => f !== 'AGGREGATE_ITEMS_ONLY').join(', ')}
                                  </span>
                                ) : (
                                  <span className="text-emerald-600 font-semibold">Ready</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {filteredPreviewRows.length > 100 && (
                      <div className="px-3 py-1.5 text-[11px] text-slate-500 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800">
                        Showing first 100 of {filteredPreviewRows.length} rows in preview. All {parsedResult.readyToImportCount} valid rows will be imported.
                      </div>
                    )}
                  </div>

                  {/* Progress & Run Import CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      {importing && progress ? (
                        <span className="font-semibold text-[#132B67] dark:text-sky-400">
                          Importing historical sales: {progress.done} / {progress.total}...
                        </span>
                      ) : (
                        <span>
                          Target tenant: <strong>{tenant.name}</strong> · Stock quantities will not be re-deducted for historical records.
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={importing}
                        onClick={onClose}
                        className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={importing || parsedResult.readyToImportCount === 0}
                        onClick={handleRunImport}
                        className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-xl"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {importing
                          ? `Importing (${progress?.done ?? 0}/${progress?.total ?? 0})...`
                          : `Import ${parsedResult.readyToImportCount} Valid Transaction(s)`}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
