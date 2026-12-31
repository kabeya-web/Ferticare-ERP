import type { LineItem, SaleReceiptVersion, VatMode } from '../types/erp';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date || value instanceof RegExp) return false;
  const proto = Object.getPrototypeOf(value);
  // Firestore FieldValue (serverTimestamp, increment, deleteField), Timestamp, GeoPoint, DocumentReference
  // all have class prototypes (not Object.prototype / null) and must be preserved untouched.
  if (proto !== Object.prototype && proto !== null) return false;
  // Extra guard for serialized/mocked FieldValue sentinels
  if ('_methodName' in (value as Record<string, unknown>)) return false;
  return true;
}

/**
 * Recursively removes keys with `undefined` values from plain objects and cleans array items,
 * while preserving Firestore FieldValue sentinels (serverTimestamp, increment, deleteField),
 * Timestamp, Date, and all defined primitive values (including 0, '', false, null).
 *
 * NOTE: This is a defense-in-depth safeguard on top of fixing undefined sources at their origin.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    const cleaned: unknown[] = [];
    for (const item of value) {
      if (item === undefined) continue;
      cleaned.push(stripUndefinedDeep(item));
    }
    return cleaned as unknown as T;
  }

  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (val === undefined) continue;
      out[key] = stripUndefinedDeep(val);
    }
    return out as unknown as T;
  }

  return value;
}

/**
 * Diagnostic helper (used in automated verification tests) that returns every dotted path
 * where an `undefined` value exists in a Firestore payload.
 */
export function findUndefinedPaths(value: unknown, prefix = ''): string[] {
  const paths: string[] = [];
  if (value === undefined) {
    paths.push(prefix || '<root>');
    return paths;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      const nextPrefix = `${prefix}[${idx}]`;
      if (item === undefined) {
        paths.push(nextPrefix);
      } else {
        paths.push(...findUndefinedPaths(item, nextPrefix));
      }
    });
    return paths;
  }
  if (isPlainObject(value)) {
    for (const [key, val] of Object.entries(value)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      if (val === undefined) {
        paths.push(nextPrefix);
      } else {
        paths.push(...findUndefinedPaths(val, nextPrefix));
      }
    }
  }
  return paths;
}

function safeNonNeg(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function safeStr(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : fallback;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

/**
 * Explicitly constructs a Firestore-safe LineItem with finite numbers and concrete strings.
 * Never spreads arbitrary keys from legacy or UI objects, guaranteeing zero `undefined` fields.
 */
export function sanitizeLineItemForFirestore(
  item: Partial<LineItem> | Record<string, unknown>,
  options?: { stripCostPrice?: boolean }
): LineItem {
  const qty = Math.max(1, safeNonNeg(item.qty, 1));
  const unitPrice = safeNonNeg(item.unitPrice, 0);
  const rawTotal = item.total !== undefined ? safeNonNeg(item.total, qty * unitPrice) : qty * unitPrice;
  const total = safeNonNeg(qty * unitPrice, rawTotal);
  const costPrice = options?.stripCostPrice ? 0 : safeNonNeg(item.costPrice, 0);

  const clean: LineItem = {
    productId: safeStr(item.productId, 128, 'custom_item') || 'custom_item',
    sku: safeStr(item.sku, 64, 'CUSTOM') || 'CUSTOM',
    name: safeStr(item.name, 160, 'Item') || 'Item',
    qty,
    unitPrice,
    costPrice,
    total,
  };

  if (item.requiresPrescription === true) {
    clean.requiresPrescription = true;
  } else if (item.requiresPrescription === false) {
    clean.requiresPrescription = false;
  }

  return clean;
}

export function normalizeVatMode(val: unknown, vatEnabled?: unknown): VatMode {
  if (val === 'exclusive' || val === 'inclusive' || val === 'none') {
    return val;
  }
  return vatEnabled === true ? 'exclusive' : 'none';
}

/**
 * Normalizes a SaleReceiptVersion snapshot so every field has a concrete Firestore-compatible value
 * and no optional property (such as vatEnabled/vatMode/vatRate/vatAmount/editReason) is ever `undefined`.
 */
export function sanitizeReceiptVersionForFirestore(
  version: Partial<SaleReceiptVersion> & {
    version: number;
    receiptNumber: string;
    status: 'current' | 'superseded';
  }
): SaleReceiptVersion {
  const vatEnabled = version.vatEnabled === true;
  const vatMode = normalizeVatMode(version.vatMode, vatEnabled);
  const vatRate = vatEnabled ? Math.min(100, safeNonNeg(version.vatRate, 0)) : 0;
  const vatAmount = vatEnabled ? safeNonNeg(version.vatAmount, 0) : 0;

  const clean: SaleReceiptVersion = {
    version: Math.max(1, Math.min(100, Math.floor(safeNonNeg(version.version, 1)))),
    receiptNumber: safeStr(version.receiptNumber, 64, 'RCP') || 'RCP',
    status: version.status === 'current' ? 'current' : 'superseded',
    issuedAtIso: safeStr(version.issuedAtIso, 48, new Date().toISOString()) || new Date().toISOString(),
    issuedByUid: safeStr(version.issuedByUid, 128, ''),
    issuedByName: safeStr(version.issuedByName, 120, 'Staff') || 'Staff',
    customerName: safeStr(version.customerName, 120, 'Walk-in Customer') || 'Walk-in Customer',
    customerPhone: safeStr(version.customerPhone, 40, ''),
    items: Array.isArray(version.items)
      ? version.items.map((item) => sanitizeLineItemForFirestore(item, { stripCostPrice: true }))
      : [],
    itemsDescription: safeStr(version.itemsDescription, 600, ''),
    subtotal: safeNonNeg(version.subtotal, 0),
    discount: safeNonNeg(version.discount, 0),
    vatEnabled,
    vatMode,
    vatRate,
    vatAmount,
    totalAmount: safeNonNeg(version.totalAmount, 0),
    amountPaid: safeNonNeg(version.amountPaid, 0),
    balanceDue: safeNonNeg(version.balanceDue, 0),
    paymentMethod: version.paymentMethod || 'cash',
    statusAtIssue: version.statusAtIssue || 'completed',
    notes: safeStr(version.notes, 400, ''),
  };

  const editReason = safeStr(version.editReason, 300, '');
  if (editReason) {
    clean.editReason = editReason;
  }

  return clean;
}
