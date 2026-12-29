import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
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
import { clampNonNeg, clampStr, generateSafeId } from './format';
import type {
  PettyCashEntry,
  PreOrderItem,
  Product,
  StockMovementType,
  StockTake,
  StockTakeItem,
  StockTransfer,
  StockTransferItem,
  Tenant,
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
