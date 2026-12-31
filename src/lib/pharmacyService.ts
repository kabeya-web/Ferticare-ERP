import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  logAuditEvent,
  saveProductCost,
  syncPublicProductDoc,
} from './firestoreService';
import { clampNonNeg, clampStr, generateSafeId, todayIsoDate } from './format';
import { stripUndefinedDeep } from './firestoreSanitizer';
import {
  canActorApprovePharmacySale,
  mapPharmacyPermissionsToCoarse,
  shouldPharmacySaleRequireApproval,
  type PharmacyApprovalSettings,
  type PharmacyCustomRole,
  type PharmacyCustomRoleLike,
  type PharmacyGranularPermissions,
} from './pharmacyPermissions';
import type {
  Employee,
  LineItem,
  MessageTemplateCategory,
  PaymentMethod,
  PettyCashEntry,
  PreOrderItem,
  Product,
  ProductCost,
  Sale,
  SalePaymentRecord,
  StaffRole,
  StockMovementType,
  StockTake,
  StockTakeItem,
  StockTransfer,
  StockTransferItem,
  Tenant,
  TenantSettings,
} from '../types/erp';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string): never {
  const errMsg = error instanceof Error ? error.message : String(error);
  console.error(`Firestore ${operationType} failed at ${path}:`, errMsg);
  throw error instanceof Error ? error : new Error(errMsg);
}

function requireUser() {
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  return user;
}

function actorDisplayName(user: { displayName: string | null; email: string | null }): string {
  return clampStr(user.displayName || user.email || 'Staff', 120);
}

// =========================================================
// RECEIVE STOCK (With batch, expiry, unit cost & audit log)
// =========================================================

export async function receivePharmacyStock(
  tenantId: string,
  product: Product,
  params: {
    quantity: number;
    batchNumber?: string;
    expiryDate?: string;
    unitCost?: number;
    supplierName?: string;
    referenceId?: string;
    reason?: string;
  },
  options?: {
    isOwnerOrAdmin?: boolean;
    tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>;
  }
): Promise<void> {
  const user = requireUser();
  const qty = Math.max(0, Math.floor(Number(params.quantity) || 0));
  if (qty <= 0) throw new Error('Quantity received must be greater than zero.');

  const prev = Math.max(0, Number(product.stockQuantity) || 0);
  const next = prev + qty;
  const movId = generateSafeId('mov');
  const path = `tenants/${tenantId}/products/${product.id}`;

  try {
    const batch = writeBatch(db);
    const prodPatch: Record<string, unknown> = {
      stockQuantity: next,
      updatedAt: serverTimestamp(),
    };
    if (params.batchNumber && params.batchNumber.trim()) {
      prodPatch.batchNumber = clampStr(params.batchNumber.trim(), 80);
    }
    if (params.expiryDate && params.expiryDate.trim()) {
      prodPatch.expiryDate = clampStr(params.expiryDate.trim(), 32);
    }
    if (params.supplierName && params.supplierName.trim()) {
      prodPatch.supplierName = clampStr(params.supplierName.trim(), 140);
    }
    batch.update(doc(db, 'tenants', tenantId, 'products', product.id), prodPatch);

    batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
      tenantId,
      productId: product.id,
      productName: clampStr(product.name, 160),
      type: 'in',
      quantityChange: qty,
      previousStock: prev,
      newStock: next,
      reason: clampStr(params.reason?.trim() || 'Stock received into pharmacy', 240),
      ...(params.batchNumber?.trim() ? { batchNumber: clampStr(params.batchNumber.trim(), 80) } : {}),
      ...(params.expiryDate?.trim() ? { expiryDate: clampStr(params.expiryDate.trim(), 32) } : {}),
      ...(typeof params.unitCost === 'number' && params.unitCost >= 0 ? { unitCost: clampNonNeg(params.unitCost) } : {}),
      ...(params.referenceId?.trim() ? { referenceId: clampStr(params.referenceId.trim(), 128) } : {}),
      performedBy: user.uid,
      performedByName: actorDisplayName(user),
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    if (options?.isOwnerOrAdmin && typeof params.unitCost === 'number' && params.unitCost > 0) {
      await saveProductCost(tenantId, product.id, clampNonNeg(params.unitCost), clampNonNeg(params.unitCost));
    }

    if (options?.tenantMeta) {
      try {
        await syncPublicProductDoc(options.tenantMeta, { ...product, stockQuantity: next });
      } catch {
        // non-fatal sync warning
      }
    }

    await logAuditEvent({
      tenantId,
      action: 'RECEIVE_STOCK',
      entityType: 'product',
      entityId: product.id,
      summary: `Received +${qty} ${product.unit} of "${product.name}" (Stock: ${prev} -> ${next})`,
      previousValue: String(prev),
      newValue: String(next),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// LOSSES & ADJUSTMENTS (Damage / Expiry / Loss / Audit)
// =========================================================

export async function recordLossOrAdjustment(
  tenantId: string,
  product: Product,
  params: {
    type: Extract<StockMovementType, 'loss' | 'damage' | 'expiry' | 'adjustment' | 'out' | 'return'>;
    quantity: number;
    reason: string;
    batchNumber?: string;
  },
  tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>
): Promise<void> {
  const user = requireUser();
  const prev = Math.max(0, Number(product.stockQuantity) || 0);
  const rawQty = Math.max(0, Math.floor(Number(params.quantity) || 0));

  let next = prev;
  let delta = 0;

  if (params.type === 'loss' || params.type === 'damage' || params.type === 'expiry' || params.type === 'out') {
    if (rawQty <= 0) throw new Error('Quantity must be greater than zero.');
    if (rawQty > prev) {
      throw new Error(`Cannot deduct ${rawQty} units — only ${prev} available in stock (negative stock prevented).`);
    }
    delta = -rawQty;
    next = prev - rawQty;
  } else if (params.type === 'return') {
    if (rawQty <= 0) throw new Error('Quantity must be greater than zero.');
    delta = rawQty;
    next = prev + rawQty;
  } else {
    next = rawQty;
    delta = next - prev;
  }

  const movId = generateSafeId('mov');
  const path = `tenants/${tenantId}/products/${product.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'products', product.id), {
      stockQuantity: next,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
      tenantId,
      productId: product.id,
      productName: clampStr(product.name, 160),
      type: params.type,
      quantityChange: delta,
      previousStock: prev,
      newStock: next,
      reason: clampStr(params.reason.trim() || `${params.type} adjustment`, 240),
      ...(params.batchNumber?.trim() ? { batchNumber: clampStr(params.batchNumber.trim(), 80) } : {}),
      performedBy: user.uid,
      performedByName: actorDisplayName(user),
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    if (tenantMeta) {
      try {
        await syncPublicProductDoc(tenantMeta, { ...product, stockQuantity: next });
      } catch {
        // non-fatal
      }
    }

    await logAuditEvent({
      tenantId,
      action: 'STOCK_LOSS_ADJUSTMENT',
      entityType: 'product',
      entityId: product.id,
      summary: `Recorded ${params.type} for "${product.name}" (${delta >= 0 ? '+' : ''}${delta}): ${params.reason}`,
      previousValue: String(prev),
      newValue: String(next),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// STOCK TRANSFERS (Create, List, Approve/Complete, Reject)
// =========================================================

export async function listStockTransfers(tenantId: string, maxRows = 120): Promise<StockTransfer[]> {
  const path = `tenants/${tenantId}/stockTransfers`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'stockTransfers'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createStockTransfer(
  tenantId: string,
  input: {
    direction: 'outgoing' | 'incoming';
    sourceLocation: string;
    destinationLocation: string;
    items: StockTransferItem[];
    notes: string;
  }
): Promise<string> {
  const user = requireUser();
  if (!input.items.length) throw new Error('Add at least one medicine to transfer.');
  const transferId = generateSafeId('trf');
  const transferNumber = `TRF-${Date.now().toString().slice(-6)}`;
  const path = `tenants/${tenantId}/stockTransfers/${transferId}`;

  try {
    await setDoc(doc(db, 'tenants', tenantId, 'stockTransfers', transferId), {
      tenantId,
      transferNumber,
      direction: input.direction,
      sourceLocation: clampStr(input.sourceLocation.trim() || 'Main Pharmacy', 140),
      destinationLocation: clampStr(input.destinationLocation.trim() || 'Branch', 140),
      items: input.items.slice(0, 100),
      status: 'pending',
      notes: clampStr(input.notes || '', 500),
      createdByUid: user.uid,
      createdByName: actorDisplayName(user),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId,
      action: 'CREATE_STOCK_TRANSFER',
      entityType: 'stockTransfer',
      entityId: transferId,
      summary: `Created ${input.direction} transfer ${transferNumber} (${input.items.length} items)`,
    });
    return transferId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function completeStockTransfer(
  tenantId: string,
  transfer: StockTransfer,
  products: Product[],
  tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>
): Promise<void> {
  const user = requireUser();
  if (transfer.status === 'completed' || transfer.status === 'rejected' || transfer.status === 'cancelled') {
    throw new Error(`Transfer ${transfer.transferNumber} is already ${transfer.status}.`);
  }

  const prodMap = new Map(products.map((p) => [p.id, p]));
  // Pre-validate negative stock for outgoing transfers
  if (transfer.direction === 'outgoing') {
    for (const item of transfer.items) {
      const prod = prodMap.get(item.productId);
      if (!prod) throw new Error(`Product "${item.productName}" not found.`);
      if (item.quantity > prod.stockQuantity) {
        throw new Error(
          `Insufficient stock for "${prod.name}": requested ${item.quantity}, available ${prod.stockQuantity}.`
        );
      }
    }
  }

  const batch = writeBatch(db);
  const toSync: Product[] = [];

  for (const item of transfer.items) {
    const prod = prodMap.get(item.productId);
    if (!prod) continue;
    const prev = Math.max(0, Number(prod.stockQuantity) || 0);
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    if (qty <= 0) continue;

    const delta = transfer.direction === 'outgoing' ? -qty : qty;
    const next = Math.max(0, prev + delta);
    batch.update(doc(db, 'tenants', tenantId, 'products', prod.id), {
      stockQuantity: next,
      updatedAt: serverTimestamp(),
    });
    const movId = generateSafeId('mov');
    batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
      tenantId,
      productId: prod.id,
      productName: clampStr(prod.name, 160),
      type: transfer.direction === 'outgoing' ? 'transfer_out' : 'transfer_in',
      quantityChange: delta,
      previousStock: prev,
      newStock: next,
      reason: clampStr(
        `Transfer ${transfer.transferNumber}: ${transfer.sourceLocation} -> ${transfer.destinationLocation}`,
        240
      ),
      ...(item.batchNumber ? { batchNumber: clampStr(item.batchNumber, 80) } : {}),
      ...(item.expiryDate ? { expiryDate: clampStr(item.expiryDate, 32) } : {}),
      referenceId: transfer.transferNumber,
      destinationShop: clampStr(
        transfer.direction === 'outgoing' ? transfer.destinationLocation : transfer.sourceLocation,
        140
      ),
      performedBy: user.uid,
      performedByName: actorDisplayName(user),
      createdAt: serverTimestamp(),
    });
    toSync.push({ ...prod, stockQuantity: next });
  }

  batch.update(doc(db, 'tenants', tenantId, 'stockTransfers', transfer.id), {
    status: 'completed',
    approvedByUid: user.uid,
    approvedByName: actorDisplayName(user),
    approvedAtIso: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (tenantMeta && toSync.length > 0) {
      await Promise.all(toSync.map((p) => syncPublicProductDoc(tenantMeta, p).catch(() => {})));
    }
    await logAuditEvent({
      tenantId,
      action: 'COMPLETE_STOCK_TRANSFER',
      entityType: 'stockTransfer',
      entityId: transfer.id,
      summary: `Approved & completed transfer ${transfer.transferNumber} (${transfer.direction})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/stockTransfers/${transfer.id}`);
  }
}

export async function updateStockTransferStatus(
  tenantId: string,
  transferId: string,
  status: 'approved' | 'rejected' | 'cancelled'
): Promise<void> {
  const user = requireUser();
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'stockTransfers', transferId), {
      status,
      approvedByUid: user.uid,
      approvedByName: actorDisplayName(user),
      approvedAtIso: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/stockTransfers/${transferId}`);
  }
}

// =========================================================
// STOCK TAKING (Physical count & atomic variance commit)
// =========================================================

export async function listStockTakes(tenantId: string, maxRows = 60): Promise<StockTake[]> {
  const path = `tenants/${tenantId}/stockTakes`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'stockTakes'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockTake, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function commitStockTake(
  tenantId: string,
  input: {
    takeDate: string;
    items: StockTakeItem[];
    notes: string;
    applyAdjustments: boolean;
  },
  products: Product[],
  tenantMeta?: Pick<Tenant, 'id' | 'name' | 'currency'>
): Promise<string> {
  const user = requireUser();
  if (!input.items.length) throw new Error('Count at least one product before saving stock take.');
  const stockTakeId = generateSafeId('stk');
  const referenceNumber = `ST-${Date.now().toString().slice(-6)}`;
  const totalVarianceQty = input.items.reduce((s, i) => s + i.varianceQty, 0);
  const totalVarianceValue = input.items.reduce((s, i) => s + i.varianceValue, 0);

  const batch = writeBatch(db);
  const prodMap = new Map(products.map((p) => [p.id, p]));
  const toSync: Product[] = [];

  batch.set(doc(db, 'tenants', tenantId, 'stockTakes', stockTakeId), {
    tenantId,
    referenceNumber,
    takeDate: clampStr(input.takeDate, 32),
    items: input.items.slice(0, 200),
    totalItemsCounted: input.items.length,
    totalVarianceQty,
    totalVarianceValue,
    status: input.applyAdjustments ? 'completed' : 'draft',
    notes: clampStr(input.notes || '', 500),
    createdByUid: user.uid,
    createdByName: actorDisplayName(user),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (input.applyAdjustments) {
    for (const item of input.items) {
      if (item.varianceQty === 0) continue;
      const prod = prodMap.get(item.productId);
      if (!prod) continue;
      const counted = Math.max(0, Math.floor(Number(item.countedQty) || 0));
      batch.update(doc(db, 'tenants', tenantId, 'products', prod.id), {
        stockQuantity: counted,
        updatedAt: serverTimestamp(),
      });
      const movId = generateSafeId('mov');
      batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
        tenantId,
        productId: prod.id,
        productName: clampStr(prod.name, 160),
        type: 'stock_take',
        quantityChange: counted - prod.stockQuantity,
        previousStock: prod.stockQuantity,
        newStock: counted,
        reason: clampStr(`Physical Stock Take ${referenceNumber}`, 240),
        referenceId: referenceNumber,
        performedBy: user.uid,
        performedByName: actorDisplayName(user),
        createdAt: serverTimestamp(),
      });
      toSync.push({ ...prod, stockQuantity: counted });
    }
  }

  try {
    await batch.commit();
    if (tenantMeta && toSync.length > 0) {
      await Promise.all(toSync.map((p) => syncPublicProductDoc(tenantMeta, p).catch(() => {})));
    }
    await logAuditEvent({
      tenantId,
      action: 'STOCK_TAKE',
      entityType: 'stockTake',
      entityId: stockTakeId,
      summary: `Stock take ${referenceNumber}: ${input.items.length} items counted, net variance ${totalVarianceQty >= 0 ? '+' : ''}${totalVarianceQty}`,
    });
    return stockTakeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/stockTakes/${stockTakeId}`);
  }
}

// =========================================================
// PRE-ORDER BOOK (Requested / Out-of-Stock Medicines)
// =========================================================

export async function listPreOrders(tenantId: string, maxRows = 150): Promise<PreOrderItem[]> {
  const path = `tenants/${tenantId}/preOrders`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'preOrders'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PreOrderItem, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPreOrder(
  tenantId: string,
  input: {
    productId?: string;
    medicineName: string;
    genericName?: string;
    strength?: string;
    requestedQty: number;
    estimatedPrice?: number;
    depositPaid?: number;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    expectedDate?: string;
    notes: string;
  }
): Promise<string> {
  const user = requireUser();
  const preOrderId = generateSafeId('pre');
  const path = `tenants/${tenantId}/preOrders/${preOrderId}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'preOrders', preOrderId), {
      tenantId,
      ...(input.productId ? { productId: input.productId } : {}),
      medicineName: clampStr(input.medicineName.trim(), 160),
      ...(input.genericName?.trim() ? { genericName: clampStr(input.genericName.trim(), 120) } : {}),
      ...(input.strength?.trim() ? { strength: clampStr(input.strength.trim(), 80) } : {}),
      requestedQty: Math.max(1, Math.floor(Number(input.requestedQty) || 1)),
      ...(typeof input.estimatedPrice === 'number' ? { estimatedPrice: clampNonNeg(input.estimatedPrice) } : {}),
      ...(typeof input.depositPaid === 'number' ? { depositPaid: clampNonNeg(input.depositPaid) } : {}),
      ...(input.customerId ? { customerId: input.customerId } : {}),
      customerName: clampStr(input.customerName.trim() || 'Walk-in Customer', 120),
      customerPhone: clampStr(input.customerPhone.trim(), 40),
      ...(input.expectedDate?.trim() ? { expectedDate: clampStr(input.expectedDate.trim(), 32) } : {}),
      status: 'pending',
      notes: clampStr(input.notes || '', 500),
      createdByUid: user.uid,
      createdByName: actorDisplayName(user),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return preOrderId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updatePreOrderStatus(
  tenantId: string,
  preOrderId: string,
  status: PreOrderItem['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'preOrders', preOrderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/preOrders/${preOrderId}`);
  }
}

export async function deletePreOrder(tenantId: string, preOrderId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'preOrders', preOrderId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/preOrders/${preOrderId}`);
  }
}

// =========================================================
// PETTY CASH LEDGER (Track Expenses)
// =========================================================

export async function listPettyCashEntries(tenantId: string, maxRows = 200): Promise<PettyCashEntry[]> {
  const path = `tenants/${tenantId}/pettyCash`;
  try {
    const q = query(collection(db, 'tenants', tenantId, 'pettyCash'), orderBy('createdAt', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PettyCashEntry, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPettyCashEntry(
  tenantId: string,
  input: {
    entryType: 'top_up' | 'disbursement' | 'return';
    title: string;
    category: string;
    amount: number;
    entryDate: string;
    receiptRef?: string;
    notes: string;
  }
): Promise<string> {
  const user = requireUser();
  const entryId = generateSafeId('pc');
  const path = `tenants/${tenantId}/pettyCash/${entryId}`;
  const cleanAmount = clampNonNeg(input.amount);
  if (cleanAmount <= 0) throw new Error('Amount must be greater than zero.');

  try {
    await setDoc(doc(db, 'tenants', tenantId, 'pettyCash', entryId), {
      tenantId,
      entryType: input.entryType,
      title: clampStr(input.title.trim(), 160),
      category: clampStr(input.category.trim() || 'Petty Cash', 80),
      amount: cleanAmount,
      entryDate: clampStr(input.entryDate.trim(), 32),
      ...(input.receiptRef?.trim() ? { receiptRef: clampStr(input.receiptRef.trim(), 120) } : {}),
      notes: clampStr(input.notes || '', 400),
      status: 'active',
      recordedByUid: user.uid,
      recordedByName: actorDisplayName(user),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return entryId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function voidPettyCashEntry(tenantId: string, entryId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'pettyCash', entryId), {
      status: 'voided',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/pettyCash/${entryId}`);
  }
}

// =========================================================
// PHARMACY SALES APPROVAL WORKFLOW (ATOMIC TRANSACTIONS)
// =========================================================

export interface CreatePharmacySaleInput {
  tenant: Tenant;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  items: LineItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  notes: string;
  saleDate?: string;
  isOwnerOrAdmin: boolean;
  employee?: Employee | null;
  approvalSettings?: PharmacyApprovalSettings | null;
  customRoles?: PharmacyCustomRoleLike[] | null;
  productCosts?: Record<string, ProductCost>;
  officePosMode?: boolean;
  posOperatorId?: string;
  posOperatorName?: string;
}

/**
 * Create a Pharmacy POS sale.
 * - If approval is required (default for Pharmacy employees): saves with `approvalStatus: 'pending_approval'`,
 *   `stockDeducted: false`, `status: 'pending'` — ZERO premature stock deduction, ZERO impact on confirmed sales/profit!
 * - If auto-approved (Shop Owner, System Admin, or explicitly auto-approved employee): runs an atomic Firestore
 *   transaction deducting stock ONCE, logging stock movements, updating customer totals/debt, and saving saleFinancials.
 */
export async function createPharmacySale(input: CreatePharmacySaleInput): Promise<{
  saleId: string;
  receiptNumber: string;
  approvalStatus: 'pending_approval' | 'approved';
}> {
  const user = requireUser();
  if (!input.items.length) throw new Error('Add at least one medicine to the cart.');
  if (input.officePosMode && (!input.posOperatorName || !input.posOperatorName.trim())) {
    throw new Error('Employee identification is required before recording a sale in Office POS mode.');
  }

  const requiresApproval = shouldPharmacySaleRequireApproval({
    isOwnerOrAdmin: input.isOwnerOrAdmin,
    officePosMode: input.officePosMode,
    employee: input.employee,
    approvalSettings: input.approvalSettings,
    customRoles: input.customRoles,
  });

  const saleId = generateSafeId('sale');
  const receiptNumber = `RX-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
  const saleDate = clampStr(input.saleDate || todayIsoDate(), 32);
  const nowIso = new Date().toISOString();
  const cleanSubtotal = clampNonNeg(input.subtotal);
  const cleanDiscount = Math.min(cleanSubtotal, clampNonNeg(input.discount));
  const cleanTotal = clampNonNeg(input.totalAmount);
  const cleanPaid = Math.min(cleanTotal, clampNonNeg(input.amountPaid));
  const cleanBalance = Math.max(0, cleanTotal - cleanPaid);
  const paymentStatus: 'paid' | 'partial' | 'unpaid' =
    cleanBalance <= 0 ? 'paid' : cleanPaid > 0 ? 'partial' : 'unpaid';

  const sanitizedItems: LineItem[] = input.items.map((it) => ({
    productId: it.productId,
    sku: clampStr(it.sku || '', 64),
    name: clampStr(it.name || 'Medicine', 160),
    qty: Math.max(1, Math.floor(Number(it.qty) || 1)),
    unitPrice: clampNonNeg(it.unitPrice),
    // Never leak confidential buying costs onto staff-readable sale line items
    costPrice: 0,
    total: clampNonNeg(it.total),
  }));

  const payments: SalePaymentRecord[] =
    cleanPaid > 0
      ? [
          {
            amount: cleanPaid,
            method: input.paymentMethod,
            reference: receiptNumber,
            paidAt: nowIso,
            recordedBy: clampStr(input.posOperatorName || actorDisplayName(user), 120),
          },
        ]
      : [];

  const soldByName = clampStr(input.posOperatorName || actorDisplayName(user), 120);
  const path = `tenants/${input.tenant.id}/sales/${saleId}`;

  if (requiresApproval) {
    try {
      await setDoc(doc(db, 'tenants', input.tenant.id, 'sales', saleId), {
        tenantId: input.tenant.id,
        receiptNumber,
        customerId: input.customerId || '',
        customerName: clampStr(input.customerName || 'Walk-in Customer', 120),
        ...(input.customerPhone?.trim() ? { customerPhone: clampStr(input.customerPhone.trim(), 40) } : {}),
        items: sanitizedItems,
        subtotal: cleanSubtotal,
        discount: cleanDiscount,
        totalAmount: cleanTotal,
        amountPaid: cleanPaid,
        balanceDue: cleanBalance,
        costOfGoods: 0,
        paymentMethod: input.paymentMethod,
        payments,
        paymentStatus,
        status: 'pending',
        approvalStatus: 'pending_approval',
        approvalRequired: true,
        stockDeducted: false,
        soldByUid: user.uid,
        soldByName,
        ...(input.posOperatorId ? { posOperatorId: clampStr(input.posOperatorId, 128) } : {}),
        ...(input.posOperatorName ? { posOperatorName: clampStr(input.posOperatorName, 120) } : {}),
        ...(input.officePosMode ? { officePosMode: true } : {}),
        notes: clampStr(input.notes || '', 400),
        saleDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await logAuditEvent({
        tenantId: input.tenant.id,
        action: 'PHARMACY_SALE_SUBMITTED_FOR_APPROVAL',
        entityType: 'sale',
        entityId: saleId,
        summary: `Submitted POS sale ${receiptNumber} (${input.tenant.currency} ${cleanTotal.toLocaleString()}) by ${soldByName} for approval`,
      }).catch(() => {});

      return { saleId, receiptNumber, approvalStatus: 'pending_approval' };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  }

  // Auto-approved sale (Owner / System Admin / explicitly auto-approved employee):
  // Execute atomically in a Firestore transaction so stock, customer totals, debt, and saleFinancials stay 100% consistent.
  try {
    await runTransaction(db, async (tx) => {
      const prodSnaps = await Promise.all(
        sanitizedItems.map((it) => tx.get(doc(db, 'tenants', input.tenant.id, 'products', it.productId)))
      );
      const custRef = input.customerId ? doc(db, 'tenants', input.tenant.id, 'customers', input.customerId) : null;
      const custSnap = custRef ? await tx.get(custRef) : null;

      let totalCogs = 0;
      const itemCosts: Array<{ productId: string; unitCost: number; qty: number; totalCost: number }> = [];

      for (let i = 0; i < sanitizedItems.length; i += 1) {
        const it = sanitizedItems[i];
        const snap = prodSnaps[i];
        if (!snap.exists()) {
          throw new Error(`Medicine "${it.name}" no longer exists in inventory.`);
        }
        const pData = snap.data() as Product;
        const prevStock = Number(pData.stockQuantity) || 0;
        if (prevStock < it.qty) {
          throw new Error(`Insufficient stock for "${it.name}" (available: ${prevStock}, requested: ${it.qty}).`);
        }
        const newStock = prevStock - it.qty;
        tx.update(snap.ref, {
          stockQuantity: newStock,
          updatedAt: serverTimestamp(),
        });

        const unitCost =
          input.productCosts?.[it.productId]?.buyingPrice ??
          (Number(pData.purchasePrice) || 0);
        const lineCost = Math.max(0, unitCost * it.qty);
        totalCogs += lineCost;
        itemCosts.push({ productId: it.productId, unitCost, qty: it.qty, totalCost: lineCost });

        const movId = generateSafeId('mov');
        tx.set(doc(db, 'tenants', input.tenant.id, 'stockMovements', movId), {
          tenantId: input.tenant.id,
          productId: it.productId,
          productName: it.name,
          type: 'sale',
          quantityChange: -it.qty,
          previousStock: prevStock,
          newStock,
          reason: `POS Sale ${receiptNumber}`,
          referenceId: saleId,
          performedBy: user.uid,
          performedByName: soldByName,
          createdAt: serverTimestamp(),
        });
      }

      if (custRef && custSnap?.exists()) {
        const cData = custSnap.data();
        tx.update(custRef, {
          totalPurchases: clampNonNeg((Number(cData.totalPurchases) || 0) + cleanTotal),
          totalDebt: clampNonNeg((Number(cData.totalDebt) || 0) + cleanBalance),
          customerType: 'existing',
          updatedAt: serverTimestamp(),
        });
      }

      if (cleanBalance > 0) {
        const debtId = generateSafeId('debt');
        tx.set(doc(db, 'tenants', input.tenant.id, 'debts', debtId), {
          tenantId: input.tenant.id,
          customerId: input.customerId || '',
          customerName: clampStr(input.customerName || 'Walk-in Customer', 120),
          customerPhone: clampStr(input.customerPhone || '', 40),
          saleId,
          originalAmount: cleanTotal,
          amountPaid: cleanPaid,
          balance: cleanBalance,
          dueDate: saleDate,
          status: cleanPaid > 0 ? 'partial' : 'open',
          notes: clampStr(`Balance from POS sale ${receiptNumber}`, 400),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'tenants', input.tenant.id, 'sales', saleId), {
        tenantId: input.tenant.id,
        receiptNumber,
        customerId: input.customerId || '',
        customerName: clampStr(input.customerName || 'Walk-in Customer', 120),
        ...(input.customerPhone?.trim() ? { customerPhone: clampStr(input.customerPhone.trim(), 40) } : {}),
        items: sanitizedItems,
        subtotal: cleanSubtotal,
        discount: cleanDiscount,
        totalAmount: cleanTotal,
        amountPaid: cleanPaid,
        balanceDue: cleanBalance,
        costOfGoods: input.isOwnerOrAdmin ? totalCogs : 0,
        paymentMethod: input.paymentMethod,
        payments,
        paymentStatus,
        status: 'completed',
        approvalStatus: 'approved',
        approvalRequired: false,
        stockDeducted: true,
        approvedByUid: user.uid,
        approvedByName: soldByName,
        approvedAtIso: nowIso,
        soldByUid: user.uid,
        soldByName,
        ...(input.posOperatorId ? { posOperatorId: clampStr(input.posOperatorId, 128) } : {}),
        ...(input.posOperatorName ? { posOperatorName: clampStr(input.posOperatorName, 120) } : {}),
        ...(input.officePosMode ? { officePosMode: true } : {}),
        notes: clampStr(input.notes || '', 400),
        saleDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (input.isOwnerOrAdmin) {
        tx.set(doc(db, 'tenants', input.tenant.id, 'saleFinancials', saleId), {
          tenantId: input.tenant.id,
          saleId,
          receiptNumber,
          totalCost: totalCogs,
          totalSales: cleanTotal,
          profit: cleanTotal - totalCogs,
          itemCosts,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    await logAuditEvent({
      tenantId: input.tenant.id,
      action: 'PHARMACY_SALE_AUTO_APPROVED',
      entityType: 'sale',
      entityId: saleId,
      summary: `Completed auto-approved POS sale ${receiptNumber} (${input.tenant.currency} ${cleanTotal.toLocaleString()}) by ${soldByName}`,
    }).catch(() => {});

    return { saleId, receiptNumber, approvalStatus: 'approved' };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

/**
 * Atomically approve a PENDING APPROVAL Pharmacy sale.
 * Enforces:
 * 1. Approver authorization + no self-approval (unless Owner/Admin or explicitly permitted)
 * 2. Idempotency: throws immediately if already approved or stockDeducted === true (zero duplicate stock deductions!)
 * 3. Stock validation for every item before committing
 * 4. Single atomic commit: deduct stock, create stockMovements, update customer totals/debt, create debt if unpaid,
 *    record authoritative saleFinancials snapshot, and stamp approval metadata.
 */
export async function approvePharmacySaleTransaction(params: {
  tenant: Tenant;
  saleId: string;
  isOwnerOrAdmin: boolean;
  permissions: PharmacyGranularPermissions;
  approvalSettings?: PharmacyApprovalSettings | null;
  productCosts?: Record<string, ProductCost>;
  reviewNotes?: string;
}): Promise<void> {
  const user = requireUser();
  const approverName = actorDisplayName(user);
  const nowIso = new Date().toISOString();
  const saleRef = doc(db, 'tenants', params.tenant.id, 'sales', params.saleId);

  try {
    let receiptNo = params.saleId;
    let saleTotal = 0;

    await runTransaction(db, async (tx) => {
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new Error('Sale transaction not found.');
      }
      const sale = { id: saleSnap.id, ...(saleSnap.data() as Omit<Sale, 'id'>) };
      receiptNo = sale.receiptNumber;
      saleTotal = Number(sale.totalAmount) || 0;

      if (sale.approvalStatus === 'approved' || sale.stockDeducted === true) {
        throw new Error('This sale has already been approved and stock was already deducted. Duplicate approval prevented.');
      }
      if (sale.approvalStatus === 'rejected' || sale.status === 'cancelled' || sale.approvalStatus === 'cancelled') {
        throw new Error('Rejected or cancelled sales cannot be approved.');
      }
      if (sale.approvalStatus !== 'pending_approval') {
        throw new Error('This sale is not in Pending Approval status.');
      }

      const authCheck = canActorApprovePharmacySale({
        actorUid: user.uid,
        isOwnerOrAdmin: params.isOwnerOrAdmin,
        permissions: params.permissions,
        saleSoldByUid: sale.soldByUid,
        approvalSettings: params.approvalSettings,
      });
      if (!authCheck.allowed) {
        throw new Error(authCheck.reason || 'Not authorized to approve this sale.');
      }

      const items = Array.isArray(sale.items) ? sale.items : [];
      const prodSnaps = await Promise.all(
        items.map((it) => tx.get(doc(db, 'tenants', params.tenant.id, 'products', it.productId)))
      );
      const custRef = sale.customerId ? doc(db, 'tenants', params.tenant.id, 'customers', sale.customerId) : null;
      const custSnap = custRef ? await tx.get(custRef) : null;

      // Read productCosts inside transaction for accurate COGS snapshot if not preloaded
      const costSnaps = await Promise.all(
        items.map((it) =>
          params.productCosts?.[it.productId]
            ? Promise.resolve(null)
            : tx.get(doc(db, 'tenants', params.tenant.id, 'productCosts', it.productId)).catch(() => null)
        )
      );

      let totalCogs = 0;
      const itemCosts: Array<{ productId: string; unitCost: number; qty: number; totalCost: number }> = [];

      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const snap = prodSnaps[i];
        if (!snap.exists()) {
          throw new Error(`Product "${it.name}" no longer exists in inventory.`);
        }
        const pData = snap.data() as Product;
        const prevStock = Number(pData.stockQuantity) || 0;
        if (prevStock < it.qty) {
          throw new Error(`Insufficient stock to approve "${it.name}" (available: ${prevStock}, required: ${it.qty}).`);
        }
        const newStock = prevStock - it.qty;
        tx.update(snap.ref, {
          stockQuantity: newStock,
          updatedAt: serverTimestamp(),
        });

        const costSnap = costSnaps[i];
        const buyingPriceFromDoc = costSnap && costSnap.exists() ? Number(costSnap.data()?.buyingPrice) || 0 : 0;
        const unitCost =
          params.productCosts?.[it.productId]?.buyingPrice ??
          (buyingPriceFromDoc > 0 ? buyingPriceFromDoc : Number(pData.purchasePrice) || 0);
        const lineCost = Math.max(0, unitCost * it.qty);
        totalCogs += lineCost;
        itemCosts.push({ productId: it.productId, unitCost, qty: it.qty, totalCost: lineCost });

        const movId = generateSafeId('mov');
        tx.set(doc(db, 'tenants', params.tenant.id, 'stockMovements', movId), {
          tenantId: params.tenant.id,
          productId: it.productId,
          productName: it.name,
          type: 'sale',
          quantityChange: -it.qty,
          previousStock: prevStock,
          newStock,
          reason: `Approved POS Sale ${sale.receiptNumber}`,
          referenceId: sale.id,
          performedBy: user.uid,
          performedByName: approverName,
          createdAt: serverTimestamp(),
        });
      }

      if (custRef && custSnap?.exists()) {
        const cData = custSnap.data();
        tx.update(custRef, {
          totalPurchases: clampNonNeg((Number(cData.totalPurchases) || 0) + saleTotal),
          totalDebt: clampNonNeg((Number(cData.totalDebt) || 0) + (Number(sale.balanceDue) || 0)),
          customerType: 'existing',
          updatedAt: serverTimestamp(),
        });
      }

      if ((Number(sale.balanceDue) || 0) > 0) {
        const debtId = generateSafeId('debt');
        tx.set(doc(db, 'tenants', params.tenant.id, 'debts', debtId), {
          tenantId: params.tenant.id,
          customerId: sale.customerId || '',
          customerName: clampStr(sale.customerName || 'Walk-in Customer', 120),
          customerPhone: clampStr(sale.customerPhone || '', 40),
          saleId: sale.id,
          originalAmount: saleTotal,
          amountPaid: clampNonNeg(sale.amountPaid),
          balance: clampNonNeg(sale.balanceDue),
          dueDate: sale.saleDate || todayIsoDate(),
          status: (Number(sale.amountPaid) || 0) > 0 ? 'partial' : 'open',
          notes: clampStr(`Approved sale balance (${sale.receiptNumber})`, 400),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(saleRef, {
        status: 'completed',
        approvalStatus: 'approved',
        stockDeducted: true,
        approvedByUid: user.uid,
        approvedByName: approverName,
        approvedAtIso: nowIso,
        costOfGoods: totalCogs,
        ...(params.reviewNotes?.trim() ? { reviewNotes: clampStr(params.reviewNotes.trim(), 400) } : {}),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'tenants', params.tenant.id, 'saleFinancials', sale.id), {
        tenantId: params.tenant.id,
        saleId: sale.id,
        receiptNumber: sale.receiptNumber,
        totalCost: totalCogs,
        totalSales: saleTotal,
        profit: saleTotal - totalCogs,
        itemCosts,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await logAuditEvent({
      tenantId: params.tenant.id,
      action: 'PHARMACY_SALE_APPROVED',
      entityType: 'sale',
      entityId: params.saleId,
      summary: `Approved Pharmacy sale ${receiptNo} (${params.tenant.currency} ${saleTotal.toLocaleString()}) by ${approverName}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${params.tenant.id}/sales/${params.saleId}`);
  }
}

export async function rejectPharmacySale(params: {
  tenantId: string;
  saleId: string;
  reason: string;
  reviewNotes?: string;
  isOwnerOrAdmin: boolean;
  permissions: PharmacyGranularPermissions;
  approvalSettings?: PharmacyApprovalSettings | null;
}): Promise<void> {
  const user = requireUser();
  const cleanReason = clampStr(params.reason.trim(), 400);
  if (!cleanReason) {
    throw new Error('A rejection reason is required so the employee understands why the sale was rejected.');
  }
  const actorName = actorDisplayName(user);
  const nowIso = new Date().toISOString();
  const saleRef = doc(db, 'tenants', params.tenantId, 'sales', params.saleId);

  try {
    let receiptNo = params.saleId;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(saleRef);
      if (!snap.exists()) throw new Error('Sale transaction not found.');
      const sale = { id: snap.id, ...(snap.data() as Omit<Sale, 'id'>) };
      receiptNo = sale.receiptNumber;

      if (sale.approvalStatus !== 'pending_approval') {
        throw new Error('Only sales currently in Pending Approval status can be rejected.');
      }

      const authCheck = canActorApprovePharmacySale({
        actorUid: user.uid,
        isOwnerOrAdmin: params.isOwnerOrAdmin,
        permissions: params.permissions,
        saleSoldByUid: sale.soldByUid,
        approvalSettings: params.approvalSettings,
      });
      if (!authCheck.allowed) {
        throw new Error(authCheck.reason || 'Not authorized to reject this sale.');
      }

      tx.update(saleRef, {
        status: 'cancelled',
        approvalStatus: 'rejected',
        stockDeducted: false,
        rejectedByUid: user.uid,
        rejectedByName: actorName,
        rejectedAtIso: nowIso,
        rejectionReason: cleanReason,
        ...(params.reviewNotes?.trim() ? { reviewNotes: clampStr(params.reviewNotes.trim(), 400) } : {}),
        updatedAt: serverTimestamp(),
      });
    });

    await logAuditEvent({
      tenantId: params.tenantId,
      action: 'PHARMACY_SALE_REJECTED',
      entityType: 'sale',
      entityId: params.saleId,
      summary: `Rejected Pharmacy sale ${receiptNo} by ${actorName}. Reason: ${cleanReason}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${params.tenantId}/sales/${params.saleId}`);
  }
}

export async function requestPharmacySaleCorrection(params: {
  tenantId: string;
  saleId: string;
  correctionNote: string;
  reviewNotes?: string;
}): Promise<void> {
  const user = requireUser();
  const cleanNote = clampStr(params.correctionNote.trim(), 400);
  if (!cleanNote) throw new Error('Enter a correction instruction for the employee.');

  const saleRef = doc(db, 'tenants', params.tenantId, 'sales', params.saleId);
  try {
    await updateDoc(saleRef, {
      correctionNote: cleanNote,
      ...(params.reviewNotes?.trim() ? { reviewNotes: clampStr(params.reviewNotes.trim(), 400) } : {}),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent({
      tenantId: params.tenantId,
      action: 'PHARMACY_SALE_CORRECTION_REQUESTED',
      entityType: 'sale',
      entityId: params.saleId,
      summary: `Requested correction on pending sale ${params.saleId} by ${actorDisplayName(user)}: ${cleanNote}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${params.tenantId}/sales/${params.saleId}`);
  }
}

export async function cancelPendingPharmacySale(tenantId: string, saleId: string, reason?: string): Promise<void> {
  const user = requireUser();
  const saleRef = doc(db, 'tenants', tenantId, 'sales', saleId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(saleRef);
      if (!snap.exists()) throw new Error('Sale not found.');
      const sale = snap.data() as Sale;
      if (sale.approvalStatus !== 'pending_approval' || sale.stockDeducted === true) {
        throw new Error('Only unapproved pending sales can be cancelled here.');
      }
      tx.update(saleRef, {
        status: 'cancelled',
        approvalStatus: 'cancelled',
        stockDeducted: false,
        notes: clampStr([sale.notes, reason ? `Cancelled: ${reason}` : 'Cancelled before approval'].filter(Boolean).join(' | '), 400),
        updatedAt: serverTimestamp(),
      });
    });

    await logAuditEvent({
      tenantId,
      action: 'PHARMACY_PENDING_SALE_CANCELLED',
      entityType: 'sale',
      entityId: saleId,
      summary: `Cancelled pending Pharmacy sale ${saleId} by ${actorDisplayName(user)}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/sales/${saleId}`);
  }
}

/**
 * Atomic Return / Refund on an APPROVED Pharmacy sale.
 * Restores stock for returned items, writes 'return' stock movements, adjusts sale.refundAmount,
 * and updates saleFinancials so Net Revenue, COGS, and Net Profit immediately reflect the return.
 */
export async function processPharmacySaleReturn(params: {
  tenant: Tenant;
  saleId: string;
  refundAmount: number;
  reason: string;
  restockItems: Array<{ productId: string; qty: number }>;
}): Promise<void> {
  const user = requireUser();
  const actorName = actorDisplayName(user);
  const cleanReason = clampStr(params.reason.trim(), 400);
  if (!cleanReason) throw new Error('Return / refund reason is required.');

  const saleRef = doc(db, 'tenants', params.tenant.id, 'sales', params.saleId);
  const finRef = doc(db, 'tenants', params.tenant.id, 'saleFinancials', params.saleId);
  const nowIso = new Date().toISOString();

  try {
    let receiptNo = params.saleId;
    await runTransaction(db, async (tx) => {
      const [saleSnap, finSnap] = await Promise.all([tx.get(saleRef), tx.get(finRef).catch(() => null)]);
      if (!saleSnap.exists()) throw new Error('Sale not found.');
      const sale = { id: saleSnap.id, ...(saleSnap.data() as Omit<Sale, 'id'>) };
      receiptNo = sale.receiptNumber;

      if (sale.approvalStatus === 'pending_approval' || sale.approvalStatus === 'rejected' || sale.status === 'cancelled') {
        throw new Error('Only approved sales can be returned or refunded.');
      }

      const prevRefund = Math.max(0, Number(sale.refundAmount) || 0);
      const addRefund = clampNonNeg(params.refundAmount);
      const maxRemaining = Math.max(0, (Number(sale.totalAmount) || 0) - prevRefund);
      if (addRefund <= 0 || addRefund > maxRemaining) {
        throw new Error(`Refund amount must be between 1 and ${maxRemaining.toLocaleString()}.`);
      }

      const validRestocks = params.restockItems.filter((r) => r.productId && r.qty > 0);
      const prodSnaps = await Promise.all(
        validRestocks.map((r) => tx.get(doc(db, 'tenants', params.tenant.id, 'products', r.productId)))
      );

      for (let i = 0; i < validRestocks.length; i += 1) {
        const r = validRestocks[i];
        const snap = prodSnaps[i];
        if (!snap.exists()) continue;
        const pData = snap.data() as Product;
        const prevStock = Number(pData.stockQuantity) || 0;
        const newStock = prevStock + Math.floor(r.qty);
        tx.update(snap.ref, {
          stockQuantity: newStock,
          updatedAt: serverTimestamp(),
        });

        const movId = generateSafeId('mov');
        tx.set(doc(db, 'tenants', params.tenant.id, 'stockMovements', movId), {
          tenantId: params.tenant.id,
          productId: r.productId,
          productName: pData.name || r.productId,
          type: 'return',
          quantityChange: Math.floor(r.qty),
          previousStock: prevStock,
          newStock,
          reason: clampStr(`Return on ${sale.receiptNumber}: ${cleanReason}`, 240),
          referenceId: sale.id,
          performedBy: user.uid,
          performedByName: actorName,
          createdAt: serverTimestamp(),
        });
      }

      const totalRefund = prevRefund + addRefund;
      tx.update(saleRef, {
        refundAmount: totalRefund,
        refundReason: cleanReason,
        refundedAtIso: nowIso,
        refundedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });

      if (finSnap && finSnap.exists()) {
        const fData = finSnap.data();
        const grossSales = Math.max(0, Number(sale.totalAmount) || 0);
        const retainedRatio = grossSales > 0 ? Math.max(0, (grossSales - totalRefund) / grossSales) : 0;
        const baseCost = Math.max(0, Number(fData.totalCost) || 0);
        const nextSales = Math.max(0, grossSales - totalRefund);
        const nextCost = Math.round(baseCost * retainedRatio * 100) / 100;
        tx.update(finRef, {
          totalSales: nextSales,
          totalCost: nextCost,
          profit: nextSales - nextCost,
          updatedAt: serverTimestamp(),
        });
      }
    });

    await logAuditEvent({
      tenantId: params.tenant.id,
      action: 'PHARMACY_SALE_RETURN_REFUND',
      entityType: 'sale',
      entityId: params.saleId,
      summary: `Processed refund of ${params.tenant.currency} ${params.refundAmount.toLocaleString()} on ${receiptNo}: ${cleanReason}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${params.tenant.id}/sales/${params.saleId}`);
  }
}

// =========================================================
// PHARMACY STAFF, CUSTOM ROLES & WORKFLOW SETTINGS
// =========================================================

export async function updatePharmacyEmployee(
  tenantId: string,
  employeeId: string,
  updates: {
    fullName?: string;
    role?: StaffRole;
    branchName?: string;
    phone?: string;
    username?: string;
    customRoleId?: string;
    customRoleName?: string;
    autoApproveSales?: boolean;
    pharmacyPermissions?: PharmacyGranularPermissions;
    status?: 'active' | 'inactive' | 'suspended';
    isActive?: boolean;
    suspendedReason?: string;
  }
): Promise<void> {
  const user = requireUser();
  const ref = doc(db, 'tenants', tenantId, 'employees', employeeId);
  const path = `tenants/${tenantId}/employees/${employeeId}`;

  try {
    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.fullName !== undefined) patch.fullName = clampStr(updates.fullName.trim(), 120);
    if (updates.role !== undefined) patch.role = updates.role;
    if (updates.branchName !== undefined) patch.branchName = clampStr(updates.branchName.trim() || 'Main Shop', 120);
    if (updates.phone !== undefined) patch.phone = clampStr(updates.phone.trim(), 40);
    if (updates.username !== undefined) patch.username = clampStr(updates.username.trim(), 64);
    if (updates.customRoleId !== undefined) patch.customRoleId = clampStr(updates.customRoleId.trim(), 128);
    if (updates.customRoleName !== undefined) patch.customRoleName = clampStr(updates.customRoleName.trim(), 120);
    if (updates.autoApproveSales !== undefined) patch.autoApproveSales = Boolean(updates.autoApproveSales);
    if (updates.status !== undefined) {
      patch.status = updates.status;
      patch.isActive = updates.status === 'active';
    } else if (updates.isActive !== undefined) {
      patch.isActive = Boolean(updates.isActive);
      patch.status = updates.isActive ? 'active' : 'inactive';
    }
    if (updates.suspendedReason !== undefined) {
      patch.suspendedReason = clampStr(updates.suspendedReason.trim(), 300);
    }
    if (updates.pharmacyPermissions) {
      patch.pharmacyPermissions = stripUndefinedDeep({ ...updates.pharmacyPermissions });
      const coarse = mapPharmacyPermissionsToCoarse(updates.pharmacyPermissions);
      Object.assign(patch, coarse);
    }

    await updateDoc(ref, stripUndefinedDeep(patch));

    await logAuditEvent({
      tenantId,
      action: 'PHARMACY_EMPLOYEE_UPDATED',
      entityType: 'employee',
      entityId: employeeId,
      summary: `Updated Pharmacy staff member ${updates.fullName || employeeId} (${updates.customRoleName || updates.role || 'permissions'}) by ${actorDisplayName(user)}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function savePharmacyWorkflowSettings(
  tenantId: string,
  currentSettings: TenantSettings | null,
  patch: {
    pharmacyApprovalSettings?: PharmacyApprovalSettings;
    pharmacyCustomRoles?: PharmacyCustomRole[];
    pharmacyOfficePosEnabled?: boolean;
    pharmacyOfficePosUpdatedAt?: string;
  }
): Promise<void> {
  const user = requireUser();
  const ref = doc(db, 'tenants', tenantId, 'settings', 'default');
  const path = `tenants/${tenantId}/settings/default`;
  try {
    const existingSnap = await getDoc(ref).catch(() => null);
    const existing = existingSnap?.exists() ? existingSnap.data() : currentSettings || {};
    const payload: Record<string, unknown> = {
      tenantId,
      whatsappProvider: (existing.whatsappProvider as string) || 'wa_me_direct',
      whatsappPhoneNumberId: String(existing.whatsappPhoneNumberId || ''),
      whatsappBusinessAccountId: String(existing.whatsappBusinessAccountId || ''),
      senderDisplayName: String(existing.senderDisplayName || ''),
      receiptFooter: String(existing.receiptFooter || 'Thank you for choosing our pharmacy!'),
      defaultTaxRate: Number(existing.defaultTaxRate) || 0,
      followUpDays: Number.isInteger(existing.followUpDays) ? existing.followUpDays : 14,
      ...(typeof existing.showOutOfStock === 'boolean' ? { showOutOfStock: existing.showOutOfStock } : {}),
      ...(Array.isArray(existing.hiddenExpenseCategories) ? { hiddenExpenseCategories: existing.hiddenExpenseCategories } : {}),
      ...(Array.isArray(existing.savingsAccounts) && existing.savingsAccounts.length === 3 ? { savingsAccounts: existing.savingsAccounts } : {}),
      ...(existing.pharmacyApprovalSettings ? { pharmacyApprovalSettings: existing.pharmacyApprovalSettings } : {}),
      ...(Array.isArray(existing.pharmacyCustomRoles) ? { pharmacyCustomRoles: existing.pharmacyCustomRoles } : {}),
      ...(typeof existing.pharmacyOfficePosEnabled === 'boolean' ? { pharmacyOfficePosEnabled: existing.pharmacyOfficePosEnabled } : {}),
      ...(typeof existing.pharmacyOfficePosUpdatedAt === 'string' ? { pharmacyOfficePosUpdatedAt: existing.pharmacyOfficePosUpdatedAt } : {}),
      ...stripUndefinedDeep(patch),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, stripUndefinedDeep(payload));

    await logAuditEvent({
      tenantId,
      action: 'PHARMACY_SETTINGS_UPDATED',
      entityType: 'settings',
      entityId: 'default',
      summary: `Updated Pharmacy workflow/roles/POS settings by ${actorDisplayName(user)}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// PHARMACY SMS TEMPLATES (7 DEDICATED EDITABLE TEMPLATES)
// =========================================================

export interface PharmacyDefaultSmsTemplate {
  key: string;
  name: string;
  category: MessageTemplateCategory;
  bodyEn: string;
  bodySw: string;
}

export const PHARMACY_DEFAULT_SMS_TEMPLATES: PharmacyDefaultSmsTemplate[] = [
  {
    key: 'pharmacy_customer_followup',
    name: '1. Customer Follow-Up',
    category: 'follow_up',
    bodyEn: 'Hello {{name}}, thank you for visiting {{pharmacy}}. We are checking in to see how you are feeling with your medication. Reply or visit us anytime for pharmacist guidance.',
    bodySw: 'Habari {{name}}, asante kwa kutembelea {{pharmacy}}. Tunakufuatilia kujua unaendeleaje na dawa zako. Karibu tena au tuwasiliane kwa ushauri wa mfamasia.',
  },
  {
    key: 'pharmacy_debt_reminder',
    name: '2. Outstanding Debt Reminder',
    category: 'debt_reminder',
    bodyEn: 'Hello {{name}}, this is a friendly reminder from {{pharmacy}} regarding your outstanding balance of {{balance}}. Please settle at your convenience. Thank you.',
    bodySw: 'Habari {{name}}, huu ni ukumbusho mwema kutoka {{pharmacy}} kuhusu salio lako la deni la {{balance}}. Tafadhali lipa kwa wakati wako. Asante.',
  },
  {
    key: 'pharmacy_order_confirmation',
    name: '3. Order Confirmation',
    category: 'order_confirmation',
    bodyEn: 'Hello {{name}}, your pharmacy order at {{pharmacy}} has been confirmed and is being prepared. We will notify you once it is ready for pickup or delivery.',
    bodySw: 'Habari {{name}}, oda yako ya dawa katika {{pharmacy}} imethibitishwa na inaandaliwa. Tutakujulisha mara tu itakapokuwa tayari kuchukuliwa au kufikishwa.',
  },
  {
    key: 'pharmacy_product_availability',
    name: '4. Product Availability Notification',
    category: 'general',
    bodyEn: 'Good news {{name}}! The medicine you requested is now back in stock at {{pharmacy}}. Visit us or call to reserve your pack today.',
    bodySw: 'Habari njema {{name}}! Dawa uliyoulizia sasa inapatikana {{pharmacy}}. Karibu dukani au tupigie simu tukutunzie yako leo.',
  },
  {
    key: 'pharmacy_promotional',
    name: '5. Promotional Message',
    category: 'promotional',
    bodyEn: 'Hello {{name}}, enjoy special wellness offers this week at {{pharmacy}} on selected vitamins, personal care & OTC essentials. Visit us today!',
    bodySw: 'Habari {{name}}, furahia ofa maalum wiki hii katika {{pharmacy}} kwa vitamini, bidhaa za afya na matunzo. Karibu leo!',
  },
  {
    key: 'pharmacy_appreciation',
    name: '6. Customer Appreciation',
    category: 'thank_you',
    bodyEn: 'Thank you {{name}} for trusting {{pharmacy}} with your health and wellness needs. We truly value your loyalty and look forward to serving you again!',
    bodySw: 'Asante sana {{name}} kwa kuamini {{pharmacy}} kwa mahitaji yako ya afya. Tunathamini sana uaminifu wako na karibu tena!',
  },
  {
    key: 'pharmacy_announcement',
    name: '7. General Pharmacy Announcement',
    category: 'broadcast',
    bodyEn: 'Important notice from {{pharmacy}}: Hello {{name}}, please note our updated pharmacy hours and services. Contact us anytime for assistance.',
    bodySw: 'Taarifa muhimu kutoka {{pharmacy}}: Habari {{name}}, tafadhali fahamu ratiba na huduma zetu mpya. Wasiliana nasi wakati wowote kwa msaada.',
  },
];

export async function seedPharmacySmsTemplates(tenantId: string): Promise<number> {
  const user = requireUser();
  let created = 0;
  const batch = writeBatch(db);
  for (const tpl of PHARMACY_DEFAULT_SMS_TEMPLATES) {
    const ref = doc(db, 'tenants', tenantId, 'messageTemplates', tpl.key);
    const snap = await getDoc(ref).catch(() => null);
    if (!snap || !snap.exists()) {
      batch.set(ref, {
        tenantId,
        name: tpl.name,
        category: tpl.category,
        body: tpl.bodyEn,
        bodyEn: tpl.bodyEn,
        bodySw: tpl.bodySw,
        isActive: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      created += 1;
    }
  }
  if (created > 0) {
    await batch.commit();
  }
  return created;
}

