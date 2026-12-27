import type { VatMode } from '../types/erp';

export interface VatCalculation {
  vatEnabled: boolean;
  vatMode: VatMode;
  vatRate: number;
  taxableSubtotal: number;
  vatAmount: number;
  grandTotal: number;
}

/**
 * Computes optional VAT (default 18%) cleanly without rounding drift.
 * - 'none': no VAT added or extracted.
 * - 'exclusive': 18% VAT added on top of taxableSubtotal.
 * - 'inclusive': 18% VAT extracted from taxableSubtotal (VAT = total * rate / (100 + rate)).
 */
export function calculateVat(
  amountAfterDiscount: number,
  vatMode: VatMode,
  vatRate = 18
): VatCalculation {
  const safeBase = Math.max(0, Number.isFinite(amountAfterDiscount) ? amountAfterDiscount : 0);
  const safeRate = Math.max(0, Math.min(100, Number.isFinite(vatRate) ? vatRate : 18));

  if (vatMode === 'none' || safeRate === 0) {
    return {
      vatEnabled: false,
      vatMode: 'none',
      vatRate: 0,
      taxableSubtotal: Math.round(safeBase),
      vatAmount: 0,
      grandTotal: Math.round(safeBase),
    };
  }

  if (vatMode === 'exclusive') {
    const vatAmount = Math.round((safeBase * safeRate) / 100);
    return {
      vatEnabled: true,
      vatMode: 'exclusive',
      vatRate: safeRate,
      taxableSubtotal: Math.round(safeBase),
      vatAmount,
      grandTotal: Math.round(safeBase) + vatAmount,
    };
  }

  // Inclusive: grand total equals safeBase; extract embedded VAT cleanly
  const grandTotal = Math.round(safeBase);
  const vatAmount = Math.round((grandTotal * safeRate) / (100 + safeRate));
  const taxableSubtotal = Math.max(0, grandTotal - vatAmount);
  return {
    vatEnabled: true,
    vatMode: 'inclusive',
    vatRate: safeRate,
    taxableSubtotal,
    vatAmount,
    grandTotal,
  };
}

/**
 * Safeguard when converting Proforma -> Invoice -> Final Receipt:
 * Reuses the exact pre-discount subtotal, discount, and VAT mode so VAT is NEVER applied twice.
 */
export function carryForwardVatWithoutDuplication(source: {
  subtotal: number;
  discount: number;
  vatMode: VatMode;
  vatRate: number;
}): VatCalculation {
  const afterDiscount = Math.max(0, (Number(source.subtotal) || 0) - (Number(source.discount) || 0));
  return calculateVat(afterDiscount, source.vatMode, source.vatMode === 'none' ? 0 : source.vatRate || 18);
}

export const NON_TRA_RECEIPT_DISCLAIMER_EN =
  'Ordinary system document / receipt for internal and customer records — NOT a TRA Fiscal Receipt (EFD).';

export const NON_TRA_RECEIPT_DISCLAIMER_SW =
  'Hati / risiti ya kawaida ya mfumo kwa kumbukumbu za biashara na mteja — SI Risiti ya Kielektroniki ya TRA (EFD).';
