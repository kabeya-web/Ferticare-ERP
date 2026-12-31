import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Coins, History, Lock, Save, X } from 'lucide-react';
import type { Product, ProductCost, Sale, SaleFinancial, Tenant } from '../types/erp';
import { resolveSaleBuyingCost } from '../lib/supplementCapitalEngine';
import { updateSaleBuyingCosts } from '../lib/firestoreService';
import { formatDate, formatMoney } from '../lib/format';

interface EditSaleBuyingCostModalProps {
  tenant: Tenant;
  sale: Sale;
  saleFinancial?: SaleFinancial;
  products: Product[];
  productCosts: ProductCost[];
  editorName: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

interface EditableItemCostRow {
  productId: string;
  productName: string;
  sku: string;
  qty: number;
  sellingUnitPrice: number;
  lineRevenue: number;
  unitCostInput: string;
  markVerifiedZero: boolean;
}

export function EditSaleBuyingCostModal({
  tenant,
  sale,
  saleFinancial,
  products,
  productCosts,
  editorName,
  onClose,
  onSaved,
}: EditSaleBuyingCostModalProps) {
  const productCostsMap = useMemo(() => {
    const m: Record<string, ProductCost> = {};
    for (const pc of productCosts) m[pc.productId] = pc;
    return m;
  }, [productCosts]);

  const productsMap = useMemo(() => {
    const m: Record<string, Product> = {};
    for (const p of products) m[p.id] = p;
    return m;
  }, [products]);

  const resolved = useMemo(
    () => resolveSaleBuyingCost(sale, saleFinancial, productCostsMap, productsMap),
    [sale, saleFinancial, productCostsMap, productsMap]
  );

  const isAggregateOnly = resolved.itemBreakdown.length === 0;

  const [itemRows, setItemRows] = useState<EditableItemCostRow[]>(() =>
    resolved.itemBreakdown.map((item) => ({
      productId: item.productId,
      productName: item.productName,
      sku: item.sku,
      qty: item.qty,
      sellingUnitPrice: item.sellingUnitPrice,
      lineRevenue: item.lineRevenue,
      unitCostInput: item.costMissing ? '' : String(item.unitBuyingCost),
      markVerifiedZero: !item.costMissing && item.unitBuyingCost === 0,
    }))
  );

  const [aggregateCostInput, setAggregateCostInput] = useState<string>(
    resolved.costStatus === 'missing' ? '' : String(resolved.totalBuyingCost)
  );
  const [directCostInput, setDirectCostInput] = useState<string>(String(resolved.directCost || 0));
  const [reason, setReason] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const previewTotals = useMemo(() => {
    const directCost = Math.max(0, Number(directCostInput) || 0);
    if (isAggregateOnly) {
      const totalBuyingCost = Math.max(0, Number(aggregateCostInput) || 0);
      const grossProfit = resolved.effectiveRevenue - totalBuyingCost - directCost;
      const marginPct =
        resolved.effectiveRevenue > 0 ? (grossProfit / resolved.effectiveRevenue) * 100 : 0;
      return {
        totalBuyingCost,
        directCost,
        grossProfit,
        marginPct,
        missingCount: aggregateCostInput.trim() === '' ? 1 : 0,
      };
    }

    let totalBuyingCost = 0;
    let missingCount = 0;
    for (const r of itemRows) {
      const parsed = Number(r.unitCostInput);
      const isMissing = r.unitCostInput.trim() === '' && !r.markVerifiedZero;
      if (isMissing) {
        missingCount += 1;
      } else {
        const safeUnit = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        totalBuyingCost += safeUnit * r.qty;
      }
    }
    const grossProfit = resolved.effectiveRevenue - totalBuyingCost - directCost;
    const marginPct =
      resolved.effectiveRevenue > 0 ? (grossProfit / resolved.effectiveRevenue) * 100 : 0;
    return { totalBuyingCost, directCost, grossProfit, marginPct, missingCount };
  }, [isAggregateOnly, aggregateCostInput, directCostInput, itemRows, resolved.effectiveRevenue]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      setError('Please enter a brief audit reason for this buying cost update (e.g., "Updated supplier invoice price").');
      return;
    }

    if (isAggregateOnly && aggregateCostInput.trim() === '') {
      setError('Please enter the total buying cost for this historical sale.');
      return;
    }

    setSaving(true);
    try {
      const payloadItems = isAggregateOnly
        ? [
            {
              productId: 'historical_aggregate',
              productName: sale.itemsDescription || 'Historical Sale Aggregate',
              unitCost: Math.max(0, Number(aggregateCostInput) || 0),
              qty: 1,
              totalCost: Math.max(0, Number(aggregateCostInput) || 0),
              costMissing: false,
            },
          ]
        : itemRows.map((row) => {
            const isMissing = row.unitCostInput.trim() === '' && !row.markVerifiedZero;
            const unitCost = isMissing ? 0 : Math.max(0, Number(row.unitCostInput) || 0);
            return {
              productId: row.productId,
              productName: row.productName,
              unitCost,
              qty: row.qty,
              totalCost: Math.round(unitCost * row.qty * 100) / 100,
              costMissing: isMissing,
            };
          });

      await updateSaleBuyingCosts(tenant.id, sale, saleFinancial, {
        itemCosts: payloadItems,
        totalCost: previewTotals.totalBuyingCost,
        directCost: previewTotals.directCost,
        reason: trimmedReason,
        editorName,
      });

      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save buying cost update.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#132B67] dark:text-sky-400">
              <Lock className="w-3.5 h-3.5" />
              <span>Owner &amp; Admin Financial Control · Buying Cost Editor</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
              Edit Buying Cost — {sale.receiptNumber}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {sale.customerName} · Sale Date {formatDate(sale.saleDate)} · Preserves original sale, receipt, quantities &amp; payments
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Preserved Original Sale Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Net Sales Revenue</div>
              <div className="text-sm font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {formatMoney(resolved.effectiveRevenue, tenant.currency)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">New Capital Cost</div>
              <div className="text-sm font-bold font-mono-num text-[#132B67] dark:text-sky-300 mt-0.5">
                {formatMoney(previewTotals.totalBuyingCost, tenant.currency)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Updated Gross Profit</div>
              <div
                className={`text-sm font-bold font-mono-num mt-0.5 ${
                  previewTotals.grossProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatMoney(previewTotals.grossProfit, tenant.currency)}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Gross Margin</div>
              <div className="text-sm font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                {previewTotals.marginPct.toFixed(1)}%
              </div>
            </div>
          </div>

          {saleFinancial?.lastCostEditedAtIso && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/70 text-xs text-sky-900 dark:text-sky-200">
              <History className="w-4 h-4 shrink-0 mt-0.5 text-[#132B67] dark:text-sky-400" />
              <div>
                Last cost edit by <strong>{saleFinancial.lastCostEditedBy || 'Admin'}</strong> on{' '}
                {formatDate(saleFinancial.lastCostEditedAtIso)}
                {saleFinancial.lastCostEditReason ? ` — "${saleFinancial.lastCostEditReason}"` : ''}
              </div>
            </div>
          )}

          {/* Per-Item or Aggregate Buying Cost Inputs */}
          {isAggregateOnly ? (
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Historical Sale Purchase Cost (Aggregate)
              </div>
              {sale.itemsDescription && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Recorded items: {sale.itemsDescription}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Total Buying Cost ({tenant.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={aggregateCostInput}
                  onChange={(e) => setAggregateCostInput(e.target.value)}
                  placeholder="Enter verified purchase cost"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#132B67]"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Products Sold ({itemRows.length}) — Unit Buying Cost
                </span>
                {previewTotals.missingCount > 0 && (
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                    {previewTotals.missingCount} item(s) still missing cost
                  </span>
                )}
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
                {itemRows.map((row, idx) => {
                  const unitNum = Math.max(0, Number(row.unitCostInput) || 0);
                  const lineCost = Math.round(unitNum * row.qty * 100) / 100;
                  const isMissing = row.unitCostInput.trim() === '' && !row.markVerifiedZero;
                  return (
                    <div
                      key={`${row.productId}_${idx}`}
                      className="p-3.5 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {row.productName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num mt-0.5">
                          Qty {row.qty} × Sell {formatMoney(row.sellingUnitPrice, tenant.currency)} ={' '}
                          {formatMoney(row.lineRevenue, tenant.currency)}
                        </div>
                        {isMissing && (
                          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-0.5">
                            Purchase cost missing — enter actual unit buying cost
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="w-36">
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                            Unit Buying Cost
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={row.unitCostInput}
                            onChange={(e) => {
                              const v = e.target.value;
                              setItemRows((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, unitCostInput: v, markVerifiedZero: false } : it
                                )
                              );
                            }}
                            placeholder="Missing"
                            className="w-full px-2.5 py-1.5 text-sm font-mono-num bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#132B67]"
                          />
                        </div>
                        <div className="text-right min-w-[92px]">
                          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                            Line Capital
                          </div>
                          <div className="text-xs font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                            {isMissing ? 'Missing' : formatMoney(lineCost, tenant.currency)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Direct Cost & Mandatory Audit Reason */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Direct Sale Cost ({tenant.currency})
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={directCostInput}
                onChange={(e) => setDirectCostInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Audit Reason for Cost Change *
              </label>
              <input
                type="text"
                required
                maxLength={250}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Added missing historical purchase cost from supplier invoice #412"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#132B67]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Original sale date, customer details, quantities, selling prices, and payment records stay untouched. Every change is logged in the Audit Trail.
            </span>
          </div>
        </form>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving Cost...' : 'Save Buying Cost & Recalculate'}
          </button>
        </div>
      </div>
    </div>
  );
}
