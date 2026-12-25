import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Info,
  ShieldCheck,
} from 'lucide-react';
import {
  computeReconciliationReport,
  exportMigrationAcceptanceReportCsv,
  exportMigrationAcceptanceReportExcel,
  OFFICIAL_2026_REFERENCE,
} from '../lib/reconciliationEngine';
import { formatMoney as formatCurrency, todayIsoDate } from '../lib/format';
import { ErpStatCard } from '../components/ErpUi';
import type {
  Customer,
  Debt,
  DebtPayment,
  Expense,
  ImportBatch,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  Supplier,
  Tenant,
} from '../types/erp';

interface ReconciliationPanelProps {
  tenant: Tenant;
  sales: Sale[];
  saleFinancials: SaleFinancial[];
  expenses: Expense[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  suppliers: Supplier[];
  importBatches: ImportBatch[];
}

export const ReconciliationPanel: React.FC<ReconciliationPanelProps> = ({
  tenant,
  sales,
  saleFinancials,
  expenses,
  debts,
  debtPayments,
  products,
  productCosts,
  customers,
  suppliers,
  importBatches,
}) => {
  const [fromDate, setFromDate] = useState<string>(OFFICIAL_2026_REFERENCE.periodFrom);
  const [toDate, setToDate] = useState<string>(OFFICIAL_2026_REFERENCE.periodTo);

  const report = useMemo(
    () =>
      computeReconciliationReport({
        fromDate,
        toDate,
        sales,
        saleFinancials,
        expenses,
        debts,
        debtPayments,
        products,
        productCosts,
        customers,
        suppliers,
        importBatches,
      }),
    [
      fromDate,
      toDate,
      sales,
      saleFinancials,
      expenses,
      debts,
      debtPayments,
      products,
      productCosts,
      customers,
      suppliers,
      importBatches,
    ]
  );

  const matchedCount = report.comparisonRows.filter((r) => r.status === 'matched').length;
  const varianceCount = report.comparisonRows.filter((r) => r.status === 'variance').length;
  const pendingCount = report.comparisonRows.filter((r) => r.status === 'pending_import').length;

  const formatMetric = (val: number, unit: 'TZS' | 'count') =>
    unit === 'TZS' ? formatCurrency(val, tenant.currency) : val.toLocaleString();

  return (
    <div className="space-y-6">
      {/* Period Selector & Report Export Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#16599C] dark:text-sky-400">
            <ClipboardCheck className="w-4 h-4" />
            Live Financial Reconciliation &amp; Migration QA
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
            Every live figure below is calculated dynamically from your saved Firestore records for{' '}
            <strong>{tenant.name}</strong> — never hardcoded. Compare live totals against your historical Base44 reference
            benchmarks and inspect automated discrepancy diagnostics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFromDate(OFFICIAL_2026_REFERENCE.periodFrom);
              setToDate(OFFICIAL_2026_REFERENCE.periodTo);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
              fromDate === OFFICIAL_2026_REFERENCE.periodFrom && toDate === OFFICIAL_2026_REFERENCE.periodTo
                ? 'bg-[#162C6B] text-white border-[#162C6B]'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
            }`}
          >
            2026 Reference (Jan 1 → Dec 25)
          </button>
          <button
            type="button"
            onClick={() => {
              const today = todayIsoDate();
              setFromDate(`${today.slice(0, 4)}-01-01`);
              setToDate(today);
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100"
          >
            Current YTD
          </button>
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="bg-transparent text-xs font-mono-num text-slate-800 dark:text-slate-200 focus:outline-none"
            />
            <span className="text-slate-400">→</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="bg-transparent text-xs font-mono-num text-slate-800 dark:text-slate-200 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Top Live Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="LIVE SALES (PERIOD)"
          value={formatCurrency(report.live.totalSalesAmount, tenant.currency)}
          sub={`${report.live.activeSalesCount} active • ${report.live.cancelledSalesCount} cancelled`}
          icon={<FileSpreadsheet className="w-5 h-5" />}
        />
        <ErpStatCard
          label="GROSS / NET PROFIT"
          value={formatCurrency(report.live.grossProfitAmount, tenant.currency)}
          sub={`Net after expenses: ${formatCurrency(report.live.netAfterExpensesAmount, tenant.currency)}`}
          icon={<ShieldCheck className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="PAYMENTS RECEIVED"
          value={formatCurrency(report.live.paymentsReceivedAmount, tenant.currency)}
          sub={`Sales: ${formatCurrency(report.live.salesCashReceived, tenant.currency)} • Repay/Adv: ${formatCurrency(report.live.debtRepaymentsInPeriod + report.live.advancePaymentsInPeriod, tenant.currency)}`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="QA BENCHMARK STATUS"
          value={`${matchedCount}/${report.comparisonRows.length} Matched`}
          sub={`${varianceCount} variance • ${pendingCount} awaiting import`}
          icon={<ClipboardCheck className="w-5 h-5" />}
          tone={varianceCount > 0 ? 'amber' : 'emerald'}
        />
      </div>

      {/* Discrepancy Diagnostics (Part 9) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Automated Discrepancy Diagnostics
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspects duplicate receipt numbers, cancelled vs active sales, missing historical costs, payment-to-sales
              variance, expense date boundaries, and customer debt ledger sync.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportMigrationAcceptanceReportExcel(report, tenant.name)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#132B67] hover:bg-[#0C1D4B] text-white"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Acceptance Report (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => exportMigrationAcceptanceReportCsv(report, tenant.name)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {report.discrepancies.length === 0 ? (
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              No structural discrepancies detected in the selected date window ({fromDate} → {toDate}).
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {report.discrepancies.map((d) => {
              const style =
                d.severity === 'critical'
                  ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                  : d.severity === 'warning'
                    ? 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-sky-50/80 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200';
              const Icon =
                d.severity === 'critical' ? AlertCircle : d.severity === 'warning' ? AlertTriangle : Info;
              return (
                <div key={d.id} className={`p-4 rounded-xl border space-y-1.5 text-xs ${style}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold flex items-center gap-1.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      {d.title}
                    </div>
                    <span className="px-2 py-0.5 rounded bg-white/70 dark:bg-slate-900/60 font-mono-num text-[10px] font-bold shrink-0">
                      {d.affectedCount} rec
                    </span>
                  </div>
                  <p className="leading-relaxed opacity-90">{d.details}</p>
                  {d.sampleReferences.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-1">
                      {d.sampleReferences.map((ref, idx) => (
                        <span
                          key={idx}
                          className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 font-mono text-[10px]"
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 15-Row Live vs Official 2026 Reference Comparison Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200/80 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Live Firestore vs. 2026 Migration Verification Benchmarks ({fromDate} → {toDate})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Reference benchmarks are displayed strictly for verification after importing historical Base44 exports. Live
            values always reflect actual database records.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="px-4 py-3">Financial / Operational Metric</th>
                <th className="px-4 py-3 text-right">Live Firestore Value</th>
                <th className="px-4 py-3 text-right">Reference (2026)</th>
                <th className="px-4 py-3 text-right">Difference</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Calculation Basis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {report.comparisonRows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{row.label}</td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                    {formatMetric(row.liveValue, row.unit)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-slate-500">
                    {formatMetric(row.referenceValue, row.unit)}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono-num font-semibold ${
                      row.status === 'matched'
                        ? 'text-emerald-600'
                        : row.difference < 0
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {row.difference > 0 ? '+' : ''}
                    {formatMetric(row.difference, row.unit)}
                  </td>
                  <td className="px-4 py-3">
                    {row.status === 'matched' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                        Matched
                      </span>
                    ) : row.status === 'pending_import' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                        Awaiting Data
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                        Variance
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[11px] text-slate-500 max-w-xs">{row.explanation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
