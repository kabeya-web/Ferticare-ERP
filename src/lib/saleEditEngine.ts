import type {
  LineItem,
  PaymentMethod,
  Product,
  Sale,
  SalePaymentRecord,
  SaleReceiptVersion,
  SaleStatus,
  VatMode,
} from '../types/erp';
import {
  sanitizeLineItemForFirestore,
  sanitizeReceiptVersionForFirestore,
  stripUndefinedDeep,
} from './firestoreSanitizer';

export interface StockDeltaEntry {
  productId: string;
  productName: string;
  previousStock: number;
  newStock: number;
  /** Positive means stock restored/increased; negative means stock deducted/decreased */
  quantityChange: number;
}

export interface ReconciledPaymentsResult {
  payments: SalePaymentRecord[];
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  addedPaymentRecord: SalePaymentRecord | null;
}

export interface BuildReceiptVersionInput {
  editorUid: string;
  editorName: string;
  editedAtIso: string;
  editReason: string;
  customerName: string;
  customerPhone?: string;
  items: LineItem[];
  itemsDescription?: string;
  subtotal: number;
  discount: number;
  vatEnabled?: boolean;
  vatMode?: VatMode;
  vatRate?: number;
  vatAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  statusAtIssue: SaleStatus;
  notes?: string;
}

export interface BuiltReceiptVersionState {
  originalReceiptNumber: string;
  receiptNumber: string;
  receiptVersion: number;
  receiptVersions: SaleReceiptVersion[];
}

function isCatalogProductId(productId: string | undefined, sku?: string): boolean {
  if (!productId) return false;
  if (productId === 'hist_item' || productId === 'custom_item') return false;
  if (productId.startsWith('custom_') || productId.startsWith('hist_')) return false;
  if (sku === 'HIST' || sku === 'CUSTOM') return false;
  return true;
}

/**
 * Compute exact stock deltas when editing an existing sale.
 * - Never re-deducts the full sale: only applies delta = newQty - oldQty for catalogue products.
 * - Active -> Cancelled restores all previously deducted catalogue quantities.
 * - Cancelled -> Active deducts all new catalogue quantities.
 * - Cancelled -> Cancelled makes zero stock changes.
 * - Historical / custom / non-catalogue items (e.g. 'HIST', 'hist_item', missing from productsMap) are safely skipped.
 */
export function computeSaleEditStockDeltas(params: {
  oldItems: LineItem[];
  newItems: LineItem[];
  oldStatus: SaleStatus;
  newStatus: SaleStatus;
  oldStockDeducted?: boolean;
  productsMap: Record<string, Product>;
}): StockDeltaEntry[] {
  const { oldItems, newItems, oldStatus, newStatus, oldStockDeducted, productsMap } = params;

  const wasActiveWithStock = oldStatus !== 'cancelled' && oldStockDeducted !== false;
  const isNowActive = newStatus !== 'cancelled';

  const oldQtyByProd = new Map<string, number>();
  if (wasActiveWithStock) {
    for (const item of oldItems) {
      if (!isCatalogProductId(item.productId, item.sku)) continue;
      if (!productsMap[item.productId]) continue;
      const qty = Math.max(0, Number(item.qty) || 0);
      oldQtyByProd.set(item.productId, (oldQtyByProd.get(item.productId) || 0) + qty);
    }
  }

  const newQtyByProd = new Map<string, number>();
  if (isNowActive) {
    for (const item of newItems) {
      if (!isCatalogProductId(item.productId, item.sku)) continue;
      if (!productsMap[item.productId]) continue;
      const qty = Math.max(0, Number(item.qty) || 0);
      newQtyByProd.set(item.productId, (newQtyByProd.get(item.productId) || 0) + qty);
    }
  }

  const allProductIds = new Set<string>([...oldQtyByProd.keys(), ...newQtyByProd.keys()]);
  const deltas: StockDeltaEntry[] = [];

  for (const productId of allProductIds) {
    const prod = productsMap[productId];
    if (!prod) continue;
    const oldQty = oldQtyByProd.get(productId) || 0;
    const newQty = newQtyByProd.get(productId) || 0;
    // stockChange > 0 means returning units to stock; stockChange < 0 means deducting additional units
    const quantityChange = oldQty - newQty;
    if (quantityChange === 0) continue;

    const previousStock = Math.max(0, Number(prod.stockQuantity) || 0);
    const newStock = Math.max(0, previousStock + quantityChange);
    deltas.push({
      productId,
      productName: prod.name,
      previousStock,
      newStock,
      quantityChange,
    });
  }

  return deltas;
}

/**
 * Reconcile confirmed payments and balance due when editing a sale.
 * - Preserves existing confirmed payment history (never duplicates prior payments).
 * - Supports recording a new additional payment during edit (appended as a single entry).
 * - Supports explicit Owner/Admin correction of historical total paid when no payment array existed or when fixing a typo.
 * - Formula: Outstanding Balance = Math.max(0, Corrected Sale Total - Total Confirmed Payments).
 */
export function reconcileSaleEditPayments(params: {
  existingSale: Pick<Sale, 'amountPaid' | 'payments' | 'paymentMethod' | 'saleDate' | 'soldByName'>;
  newTotalAmount: number;
  newStatus: SaleStatus;
  paymentMethod: PaymentMethod;
  additionalPayment?: {
    amount: number;
    method: PaymentMethod;
    reference?: string;
    date?: string;
  } | null;
  /** Optional explicit override of total confirmed amount paid (e.g. fixing a historical import typo) */
  overrideAmountPaid?: number | null;
  editorName: string;
  nowIso?: string;
}): ReconciledPaymentsResult {
  const {
    existingSale,
    newTotalAmount,
    newStatus,
    paymentMethod,
    additionalPayment,
    overrideAmountPaid,
    editorName,
    nowIso = new Date().toISOString(),
  } = params;

  const cleanTotal = Math.max(0, Number(newTotalAmount) || 0);
  const existingPaid = Math.max(0, Number(existingSale.amountPaid) || 0);
  const existingPayments: SalePaymentRecord[] = Array.isArray(existingSale.payments)
    ? existingSale.payments.map((p) => ({
        amount: Math.max(0, Number(p.amount) || 0),
        method: p.method || existingSale.paymentMethod || 'cash',
        reference: p.reference || '',
        paidAt: p.paidAt || existingSale.saleDate || nowIso.slice(0, 10),
        recordedBy: p.recordedBy || existingSale.soldByName || 'Staff',
      }))
    : [];

  // If the sale had confirmed amountPaid > 0 but no itemized payments[] array (e.g. legacy or historical Excel import),
  // preserve that original confirmed payment as the baseline record before appending any new payment.
  const basePayments: SalePaymentRecord[] =
    existingPayments.length > 0
      ? [...existingPayments]
      : existingPaid > 0
        ? [
            {
              amount: existingPaid,
              method: existingSale.paymentMethod || 'cash',
              reference: 'Original confirmed payment',
              paidAt: existingSale.saleDate || nowIso.slice(0, 10),
              recordedBy: existingSale.soldByName || 'Staff',
            },
          ]
        : [];

  let finalPayments = [...basePayments];
  let addedPaymentRecord: SalePaymentRecord | null = null;
  let finalAmountPaid = existingPaid;

  const addAmt = additionalPayment ? Math.max(0, Number(additionalPayment.amount) || 0) : 0;

  if (overrideAmountPaid !== undefined && overrideAmountPaid !== null && Number.isFinite(overrideAmountPaid)) {
    const targetPaid = Math.max(0, Number(overrideAmountPaid));
    const delta = targetPaid - existingPaid;
    finalAmountPaid = targetPaid;
    if (delta > 0) {
      const rec: SalePaymentRecord = {
        amount: delta,
        method: additionalPayment?.method || paymentMethod,
        reference: (additionalPayment?.reference || 'Payment adjustment on edit').trim().slice(0, 80),
        paidAt: additionalPayment?.date || nowIso.slice(0, 10),
        recordedBy: editorName,
      };
      addedPaymentRecord = rec;
      finalPayments.push(rec);
    } else if (delta < 0) {
      // Owner/Admin corrected an overstated historical payment: rebuild clean single confirmed payment entry if needed
      finalPayments =
        targetPaid > 0
          ? [
              {
                amount: targetPaid,
                method: paymentMethod,
                reference: `Adjusted confirmed payment (${editorName})`,
                paidAt: existingSale.saleDate || nowIso.slice(0, 10),
                recordedBy: editorName,
              },
            ]
          : [];
    }
  } else if (addAmt > 0) {
    const rec: SalePaymentRecord = {
      amount: addAmt,
      method: additionalPayment?.method || paymentMethod,
      reference: (additionalPayment?.reference || 'Additional payment during sale edit').trim().slice(0, 80),
      paidAt: additionalPayment?.date || nowIso.slice(0, 10),
      recordedBy: editorName,
    };
    addedPaymentRecord = rec;
    finalPayments.push(rec);
    finalAmountPaid = existingPaid + addAmt;
  }

  // Cap stored payments array at 20 (Firestore rule limit) by keeping earliest baseline + most recent entries
  if (finalPayments.length > 20) {
    finalPayments = finalPayments.slice(-20);
  }

  const balanceDue = newStatus === 'cancelled' ? 0 : Math.max(0, cleanTotal - finalAmountPaid);
  const paymentStatus: 'paid' | 'partial' | 'unpaid' =
    newStatus === 'cancelled'
      ? finalAmountPaid > 0
        ? 'paid'
        : 'unpaid'
      : balanceDue <= 0
        ? 'paid'
        : finalAmountPaid > 0
          ? 'partial'
          : 'unpaid';

  return {
    payments: finalPayments,
    amountPaid: finalAmountPaid,
    balanceDue,
    paymentStatus,
    addedPaymentRecord,
  };
}

/**
 * Create the next receipt version snapshot on every authorized sale edit:
 * - Preserves `originalReceiptNumber` immutably.
 * - Ensures v1 is archived as `superseded` if editing a legacy sale that had no `receiptVersions` yet.
 * - Marks all prior versions as `status: 'superseded'` (NEVER 'cancelled' while the sale itself is valid).
 * - Issues a new version number & receipt identifier (`${originalReceiptNumber}-R${nextVersion}`) with `status: 'current'`.
 */
export function buildNextReceiptVersionState(
  existingSale: Sale,
  nextInput: BuildReceiptVersionInput
): BuiltReceiptVersionState {
  const originalReceiptNumber = (
    existingSale.originalReceiptNumber || existingSale.receiptNumber || existingSale.id
  ).trim();

  const existingVersions: SaleReceiptVersion[] = Array.isArray(existingSale.receiptVersions)
    ? existingSale.receiptVersions.map((v, idx) =>
        sanitizeReceiptVersionForFirestore({
          ...v,
          version: Number(v.version) || idx + 1,
          receiptNumber: v.receiptNumber || originalReceiptNumber,
          status: 'superseded',
        })
      )
    : [];

  if (existingVersions.length === 0) {
    const baseVersion = Math.max(1, Number(existingSale.receiptVersion) || 1);
    existingVersions.push(
      sanitizeReceiptVersionForFirestore({
        version: baseVersion,
        receiptNumber: existingSale.receiptNumber || originalReceiptNumber,
        status: 'superseded',
        issuedAtIso: existingSale.saleDate
          ? `${existingSale.saleDate}T00:00:00.000Z`
          : nextInput.editedAtIso,
        issuedByUid: existingSale.soldByUid || '',
        issuedByName: existingSale.soldByName || 'Staff',
        customerName: existingSale.customerName || 'Walk-in Customer',
        customerPhone: existingSale.customerPhone || '',
        items: Array.isArray(existingSale.items)
          ? existingSale.items.map((item) => sanitizeLineItemForFirestore(item, { stripCostPrice: true }))
          : [],
        itemsDescription: existingSale.itemsDescription || '',
        subtotal: Number(existingSale.subtotal) || 0,
        discount: Number(existingSale.discount) || 0,
        vatEnabled: existingSale.vatEnabled === true,
        vatMode: existingSale.vatMode || (existingSale.vatEnabled ? 'exclusive' : 'none'),
        vatRate: existingSale.vatEnabled ? Number(existingSale.vatRate) || 0 : 0,
        vatAmount: existingSale.vatEnabled ? Number(existingSale.vatAmount) || 0 : 0,
        totalAmount: Number(existingSale.totalAmount) || 0,
        amountPaid: Number(existingSale.amountPaid) || 0,
        balanceDue: Number(existingSale.balanceDue) || 0,
        paymentMethod: existingSale.paymentMethod || 'cash',
        statusAtIssue: existingSale.status || 'completed',
        notes: existingSale.notes || '',
      })
    );
  }

  const maxExistingVersion = existingVersions.reduce((mx, v) => Math.max(mx, Number(v.version) || 1), 1);
  const nextVersion = Math.min(100, Math.max(maxExistingVersion, Number(existingSale.receiptVersion) || 1) + 1);
  const nextReceiptNumber = `${originalReceiptNumber}-R${nextVersion}`.slice(0, 64);

  const newSnapshot: SaleReceiptVersion = sanitizeReceiptVersionForFirestore({
    version: nextVersion,
    receiptNumber: nextReceiptNumber,
    status: 'current',
    issuedAtIso: nextInput.editedAtIso,
    issuedByUid: nextInput.editorUid,
    issuedByName: nextInput.editorName,
    editReason: nextInput.editReason,
    customerName: nextInput.customerName,
    customerPhone: nextInput.customerPhone || '',
    items: nextInput.items.map((item) => sanitizeLineItemForFirestore(item, { stripCostPrice: true })),
    itemsDescription: nextInput.itemsDescription || '',
    subtotal: nextInput.subtotal,
    discount: nextInput.discount,
    vatEnabled: nextInput.vatEnabled === true,
    vatMode: nextInput.vatMode || (nextInput.vatEnabled ? 'exclusive' : 'none'),
    vatRate: nextInput.vatEnabled ? Number(nextInput.vatRate) || 0 : 0,
    vatAmount: nextInput.vatEnabled ? Number(nextInput.vatAmount) || 0 : 0,
    totalAmount: nextInput.totalAmount,
    amountPaid: nextInput.amountPaid,
    balanceDue: nextInput.balanceDue,
    paymentMethod: nextInput.paymentMethod,
    statusAtIssue: nextInput.statusAtIssue,
    notes: nextInput.notes || '',
  });

  // Respect Firestore rule max of 30 versions while always keeping v1 and the latest versions
  let combined = [...existingVersions, newSnapshot];
  if (combined.length > 30) {
    combined = [combined[0], ...combined.slice(-29)];
  }

  return {
    originalReceiptNumber,
    receiptNumber: nextReceiptNumber,
    receiptVersion: nextVersion,
    receiptVersions: stripUndefinedDeep(combined),
  };
}
