import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  BookMarked,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Package,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero } from '../components/ErpUi';
import { formatDate, formatDateTime, formatMoney, todayIsoDate } from '../lib/format';
import {
  createPharmacyPurchaseOrder,
  receivePharmacyPurchaseOrder,
} from '../lib/healthcareService';
import {
  commitStockTake,
  completeStockTransfer,
  createPreOrder,
  createStockTransfer,
  deletePreOrder,
  listPreOrders,
  listStockTakes,
  listStockTransfers,
  receivePharmacyStock,
  recordLossOrAdjustment,
  updatePreOrderStatus,
  updateStockTransferStatus,
} from '../lib/pharmacyService';
import type {
  PharmacyPurchaseOrder,
  PreOrderItem,
  Product,
  ProductCost,
  StockMovement,
  StockMovementType,
  StockTake,
  StockTakeItem,
  StockTransfer,
  StockTransferItem,
  Supplier,
  Tenant,
} from '../types/erp';

interface PharmacyInventoryViewProps {
  tenant: Tenant;
  products: Product[];
  productCosts: Record<string, ProductCost>;
  movements: StockMovement[];
  suppliers: Supplier[];
  purchaseOrders: PharmacyPurchaseOrder[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

type InventoryTab =
  | 'view_products'
  | 'receive_stock'
  | 'manage_transfers'
  | 'stock_taking'
  | 'losses_adjustments'
  | 'make_orders'
  | 'pre_order_book';

function daysToExpiry(expiryDate?: string): number | null {
  if (!expiryDate) return null;
  const d = new Date(expiryDate);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function PharmacyInventoryView({
  tenant,
  products,
  productCosts,
  movements,
  suppliers,
  purchaseOrders,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}: PharmacyInventoryViewProps) {
  const [activeTab, setActiveTab] = useState<InventoryTab>('view_products');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Tab 1: View Products
  const [search, setSearch] = useState('');
  const [alertFilter, setAlertFilter] = useState<'all' | 'expired' | 'near_expiry' | 'low' | 'out'>('all');

  // Tab 2: Receive Stock
  const [rcvProductId, setRcvProductId] = useState('');
  const [rcvQty, setRcvQty] = useState('');
  const [rcvBatch, setRcvBatch] = useState('');
  const [rcvExpiry, setRcvExpiry] = useState('');
  const [rcvUnitCost, setRcvUnitCost] = useState('');
  const [rcvSupplier, setRcvSupplier] = useState('');
  const [rcvRef, setRcvRef] = useState('');
  const [rcvReason, setRcvReason] = useState('');

  // Tab 3: Transfers
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [trfDirection, setTrfDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [trfSource, setTrfSource] = useState(tenant.name);
  const [trfDest, setTrfDest] = useState('');
  const [trfNotes, setTrfNotes] = useState('');
  const [trfPickProdId, setTrfPickProdId] = useState('');
  const [trfPickQty, setTrfPickQty] = useState('1');
  const [trfItems, setTrfItems] = useState<StockTransferItem[]>([]);

  // Tab 4: Stock Taking
  const [stockTakes, setStockTakes] = useState<StockTake[]>([]);
  const [takeSearch, setTakeSearch] = useState('');
  const [countedMap, setCountedMap] = useState<Record<string, string>>({});
  const [takeNotes, setTakeNotes] = useState('');
  const [applyTakeAdjustments, setApplyTakeAdjustments] = useState(true);

  // Tab 5: Losses & Adjustments
  const [lossProdId, setLossProdId] = useState('');
  const [lossType, setLossType] = useState<
    Extract<StockMovementType, 'loss' | 'damage' | 'expiry' | 'adjustment' | 'return'>
  >('damage');
  const [lossQty, setLossQty] = useState('');
  const [lossReason, setLossReason] = useState('');

  // Tab 6: Make Orders (Supplier POs)
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poSupplierCustom, setPoSupplierCustom] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState(todayIsoDate());
  const [poNotes, setPoNotes] = useState('');
  const [poPickProdId, setPoPickProdId] = useState('');
  const [poPickQty, setPoPickQty] = useState('10');
  const [poPickCost, setPoPickCost] = useState('');
  const [poPickBatch, setPoPickBatch] = useState('');
  const [poPickExpiry, setPoPickExpiry] = useState('');
  const [poItems, setPoItems] = useState<PharmacyPurchaseOrder['items']>([]);

  // Tab 7: Pre-Order Book
  const [preOrders, setPreOrders] = useState<PreOrderItem[]>([]);
  const [preMedName, setPreMedName] = useState('');
  const [preGeneric, setPreGeneric] = useState('');
  const [preStrength, setPreStrength] = useState('');
  const [preQty, setPreQty] = useState('1');
  const [preEstPrice, setPreEstPrice] = useState('');
  const [preDeposit, setPreDeposit] = useState('');
  const [preCustName, setPreCustName] = useState('');
  const [preCustPhone, setPreCustPhone] = useState('');
  const [preExpectedDate, setPreExpectedDate] = useState('');
  const [preNotes, setPreNotes] = useState('');

  const loadPharmacySubCollections = async () => {
    try {
      const [trfList, takeList, preList] = await Promise.all([
        listStockTransfers(tenant.id).catch(() => []),
        listStockTakes(tenant.id).catch(() => []),
        listPreOrders(tenant.id).catch(() => []),
      ]);
      setTransfers(trfList);
      setStockTakes(takeList);
      setPreOrders(preList);
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    loadPharmacySubCollections();
  }, [tenant.id]);

  // Persistent Alerts Summary
  const alerts = useMemo(() => {
    let expired = 0;
    let nearExpiry = 0;
    let lowStock = 0;
    let outOfStock = 0;
    for (const p of products) {
      const d = daysToExpiry(p.expiryDate);
      if (d !== null && d < 0) expired += 1;
      else if (d !== null && d <= 90) nearExpiry += 1;
      if (p.stockQuantity <= 0) outOfStock += 1;
      else if (p.stockQuantity <= p.lowStockThreshold) lowStock += 1;
    }
    return { expired, nearExpiry, lowStock, outOfStock };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        const d = daysToExpiry(p.expiryDate);
        if (alertFilter === 'expired' && !(d !== null && d < 0)) return false;
        if (alertFilter === 'near_expiry' && !(d !== null && d >= 0 && d <= 90)) return false;
        if (alertFilter === 'out' && p.stockQuantity > 0) return false;
        if (alertFilter === 'low' && !(p.stockQuantity > 0 && p.stockQuantity <= p.lowStockThreshold)) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.genericName || '').toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.batchNumber || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [products, search, alertFilter]);

  const lossMovements = useMemo(
    () =>
      movements.filter((m) =>
        ['loss', 'damage', 'expiry', 'adjustment', 'return', 'out'].includes(m.type)
      ),
    [movements]
  );

  // Handlers
  const handleReceiveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const prod = products.find((p) => p.id === rcvProductId);
    if (!prod) {
      setBanner({ type: 'error', text: 'Select a medicine to receive stock.' });
      return;
    }
    const qty = Math.floor(Number(rcvQty) || 0);
    if (qty <= 0) {
      setBanner({ type: 'error', text: 'Quantity received must be greater than 0.' });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await receivePharmacyStock(
        tenant.id,
        prod,
        {
          quantity: qty,
          batchNumber: rcvBatch,
          expiryDate: rcvExpiry,
          unitCost: isOwner && rcvUnitCost.trim() ? Number(rcvUnitCost) : undefined,
          supplierName: rcvSupplier,
          referenceId: rcvRef,
          reason: rcvReason,
        },
        {
          isOwnerOrAdmin: isOwner,
          tenantMeta: { id: tenant.id, name: tenant.name, currency: tenant.currency },
        }
      );
      setRcvQty('');
      setRcvBatch('');
      setRcvExpiry('');
      setRcvUnitCost('');
      setRcvRef('');
      setRcvReason('');
      setBanner({
        type: 'success',
        text: `Received +${qty} ${prod.unit} of "${prod.name}". Stock balance updated.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to receive stock.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddTransferItem = () => {
    const prod = products.find((p) => p.id === trfPickProdId);
    const qty = Math.floor(Number(trfPickQty) || 0);
    if (!prod || qty <= 0) return;
    if (trfDirection === 'outgoing' && qty > prod.stockQuantity) {
      setBanner({
        type: 'error',
        text: `Cannot transfer ${qty} units of "${prod.name}" — only ${prod.stockQuantity} in stock.`,
      });
      return;
    }
    setTrfItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + qty };
        return next;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku || '',
          quantity: qty,
          batchNumber: prod.batchNumber,
          expiryDate: prod.expiryDate,
        },
      ];
    });
    setTrfPickProdId('');
    setTrfPickQty('1');
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || trfItems.length === 0) return;
    if (!trfDest.trim()) {
      setBanner({ type: 'error', text: 'Enter the destination/source branch or store name.' });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await createStockTransfer(tenant.id, {
        direction: trfDirection,
        sourceLocation: trfDirection === 'outgoing' ? trfSource : trfDest,
        destinationLocation: trfDirection === 'outgoing' ? trfDest : trfSource,
        items: trfItems,
        notes: trfNotes,
      });
      setTrfItems([]);
      setTrfDest('');
      setTrfNotes('');
      await loadPharmacySubCollections();
      setBanner({ type: 'success', text: 'Stock transfer created (Pending Approval).' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create transfer.' });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveTransfer = async (trf: StockTransfer) => {
    if (!canWrite) return;
    setBusy(true);
    setBanner(null);
    try {
      await completeStockTransfer(tenant.id, trf, products, {
        id: tenant.id,
        name: tenant.name,
        currency: tenant.currency,
      });
      await Promise.all([loadPharmacySubCollections(), onRefresh()]);
      setBanner({ type: 'success', text: `Transfer ${trf.transferNumber} completed and stock updated.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Transfer completion failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRejectTransfer = async (trf: StockTransfer) => {
    if (!canWrite) return;
    setBusy(true);
    setBanner(null);
    try {
      await updateStockTransferStatus(tenant.id, trf.id, 'rejected');
      await loadPharmacySubCollections();
      setBanner({ type: 'success', text: `Transfer ${trf.transferNumber} marked rejected.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Could not reject transfer.' });
    } finally {
      setBusy(false);
    }
  };

  const stockTakeRows = useMemo(() => {
    const q = takeSearch.trim().toLowerCase();
    return products.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
    );
  }, [products, takeSearch]);

  const handleCommitStockTake = async () => {
    if (!canWrite) return;
    const items: StockTakeItem[] = [];
    for (const p of products) {
      const raw = countedMap[p.id];
      if (raw === undefined || raw.trim() === '') continue;
      const countedQty = Math.max(0, Math.floor(Number(raw) || 0));
      const varianceQty = countedQty - p.stockQuantity;
      const unitVal = isOwner && productCosts[p.id] ? productCosts[p.id].buyingPrice : p.sellingPrice;
      items.push({
        productId: p.id,
        productName: p.name,
        sku: p.sku || '',
        systemQty: p.stockQuantity,
        countedQty,
        varianceQty,
        unitPrice: unitVal,
        varianceValue: varianceQty * unitVal,
      });
    }
    if (items.length === 0) {
      setBanner({ type: 'error', text: 'Enter physical count quantities for at least one medicine.' });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await commitStockTake(
        tenant.id,
        {
          takeDate: todayIsoDate(),
          items,
          notes: takeNotes,
          applyAdjustments: applyTakeAdjustments,
        },
        products,
        { id: tenant.id, name: tenant.name, currency: tenant.currency }
      );
      setCountedMap({});
      setTakeNotes('');
      await Promise.all([loadPharmacySubCollections(), onRefresh()]);
      setBanner({
        type: 'success',
        text: `Stock take saved (${items.length} products counted${applyTakeAdjustments ? ', stock adjusted' : ''}).`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save stock take.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRecordLoss = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const prod = products.find((p) => p.id === lossProdId);
    if (!prod) {
      setBanner({ type: 'error', text: 'Select a medicine first.' });
      return;
    }
    if (!lossReason.trim()) {
      setBanner({ type: 'error', text: 'Provide a clear reason for this loss or adjustment.' });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await recordLossOrAdjustment(
        tenant.id,
        prod,
        {
          type: lossType,
          quantity: Number(lossQty) || 0,
          reason: lossReason.trim(),
          batchNumber: prod.batchNumber,
        },
        { id: tenant.id, name: tenant.name, currency: tenant.currency }
      );
      setLossQty('');
      setLossReason('');
      await onRefresh();
      setBanner({
        type: 'success',
        text: `Recorded ${lossType} adjustment for "${prod.name}". Movement logged in audit trail.`,
      });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to record adjustment.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddPoLine = () => {
    const prod = products.find((p) => p.id === poPickProdId);
    const qty = Math.max(1, Math.floor(Number(poPickQty) || 0));
    const unitCost = Math.max(0, Number(poPickCost) || (prod && productCosts[prod.id]?.buyingPrice) || 0);
    if (!prod) return;
    setPoItems((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        qtyOrdered: qty,
        qtyReceived: 0,
        unitCost,
        totalCost: qty * unitCost,
        batchNumber: poPickBatch.trim(),
        expiryDate: poPickExpiry.trim(),
      },
    ]);
    setPoPickProdId('');
    setPoPickQty('10');
    setPoPickCost('');
    setPoPickBatch('');
    setPoPickExpiry('');
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || poItems.length === 0) return;
    const sup = suppliers.find((s) => s.id === poSupplierId);
    const supplierName = sup?.name || poSupplierCustom.trim();
    if (!supplierName) {
      setBanner({ type: 'error', text: 'Select a supplier or enter a supplier name.' });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await createPharmacyPurchaseOrder(
        tenant.id,
        {
          supplierId: sup?.id || '',
          supplierName,
          expectedDate: poExpectedDate || todayIsoDate(),
          items: poItems,
          notes: poNotes,
        },
        purchaseOrders.length
      );
      setPoItems([]);
      setPoNotes('');
      setPoSupplierCustom('');
      await onRefresh();
      setBanner({ type: 'success', text: `Purchase Order created for ${supplierName}.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create purchase order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReceivePo = async (po: PharmacyPurchaseOrder) => {
    if (!canWrite) return;
    setBusy(true);
    setBanner(null);
    try {
      await receivePharmacyPurchaseOrder(tenant.id, po, products);
      await onRefresh();
      setBanner({ type: 'success', text: `Received ${po.poNumber} into pharmacy inventory.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to receive PO.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePreOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !preMedName.trim()) return;
    setBusy(true);
    setBanner(null);
    try {
      await createPreOrder(tenant.id, {
        medicineName: preMedName.trim(),
        genericName: preGeneric.trim(),
        strength: preStrength.trim(),
        requestedQty: Math.max(1, Math.floor(Number(preQty) || 1)),
        estimatedPrice: preEstPrice.trim() ? Number(preEstPrice) : undefined,
        depositPaid: preDeposit.trim() ? Number(preDeposit) : undefined,
        customerName: preCustName.trim() || 'Walk-in Customer',
        customerPhone: preCustPhone.trim(),
        expectedDate: preExpectedDate.trim(),
        notes: preNotes.trim(),
      });
      setPreMedName('');
      setPreGeneric('');
      setPreStrength('');
      setPreQty('1');
      setPreEstPrice('');
      setPreDeposit('');
      setPreCustName('');
      setPreCustPhone('');
      setPreExpectedDate('');
      setPreNotes('');
      await loadPharmacySubCollections();
      setBanner({ type: 'success', text: 'Pre-order logged in Pre-Order Book.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save pre-order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePreOrderStatus = async (id: string, status: PreOrderItem['status']) => {
    if (!canWrite) return;
    setBusy(true);
    try {
      await updatePreOrderStatus(tenant.id, id, status);
      await loadPharmacySubCollections();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update status.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePreOrder = async (id: string) => {
    if (!canWrite) return;
    setBusy(true);
    try {
      await deletePreOrder(tenant.id, id);
      await loadPharmacySubCollections();
      setBanner({ type: 'success', text: 'Pre-order removed.' });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to remove pre-order.' });
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: InventoryTab; label: string; icon: React.ReactNode }> = [
    { id: 'view_products', label: '1. View Products', icon: <Package className="w-3.5 h-3.5" /> },
    { id: 'receive_stock', label: '2. Receive Stock', icon: <ArrowDownToLine className="w-3.5 h-3.5" /> },
    { id: 'manage_transfers', label: '3. Manage Transfers', icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
    { id: 'stock_taking', label: '4. Stock Taking', icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
    { id: 'losses_adjustments', label: '5. Track Losses & Adjustments', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
    { id: 'make_orders', label: '6. Make Orders', icon: <ShoppingBag className="w-3.5 h-3.5" /> },
    { id: 'pre_order_book', label: '7. Pre-Order Book', icon: <BookMarked className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5 animate-erp-in">
      <ErpPageHero
        eyebrow="PHARMACY INVENTORY MANAGEMENT"
        title="Inventory Management"
        subtitle="Full pharmacy stock control: live stock levels, batch & expiry alerts, goods receiving, transfers, physical stock taking, loss tracking, supplier orders, and customer pre-orders."
        icon={<ClipboardList className="w-4 h-4 text-white" />}
      />

      {!canWrite && readOnlyReason && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {/* Persistent Stock & Expiry Alerts Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setActiveTab('view_products');
            setAlertFilter(alertFilter === 'expired' ? 'all' : 'expired');
          }}
          className={`p-3.5 rounded-2xl border text-left transition-all ${
            alertFilter === 'expired'
              ? 'bg-rose-600 text-white border-rose-600'
              : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Expired Stock</div>
          <div className="text-2xl font-extrabold font-mono-num mt-0.5">{alerts.expired}</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('view_products');
            setAlertFilter(alertFilter === 'near_expiry' ? 'all' : 'near_expiry');
          }}
          className={`p-3.5 rounded-2xl border text-left transition-all ${
            alertFilter === 'near_expiry'
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Near Expiry (≤ 90d)</div>
          <div className="text-2xl font-extrabold font-mono-num mt-0.5">{alerts.nearExpiry}</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('view_products');
            setAlertFilter(alertFilter === 'low' ? 'all' : 'low');
          }}
          className={`p-3.5 rounded-2xl border text-left transition-all ${
            alertFilter === 'low'
              ? 'bg-[#132B67] text-white border-[#132B67]'
              : 'bg-sky-50/70 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">Low Stock Alerts</div>
          <div className="text-2xl font-extrabold font-mono-num mt-0.5">{alerts.lowStock}</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('view_products');
            setAlertFilter(alertFilter === 'out' ? 'all' : 'out');
          }}
          className={`p-3.5 rounded-2xl border text-left transition-all ${
            alertFilter === 'out'
              ? 'bg-slate-800 text-white border-slate-800'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">Out of Stock</div>
          <div className="text-2xl font-extrabold font-mono-num mt-0.5">{alerts.outOfStock}</div>
        </button>
      </div>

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
          <button type="button" onClick={() => setBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 7 Required Inventory Tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
              activeTab === t.id
                ? 'bg-[#132B67] text-white shadow-xs'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: VIEW PRODUCTS */}
      {activeTab === 'view_products' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Current Stock Balance ({filteredProducts.length})
                </h3>
                {alertFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setAlertFilter('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 rounded-md"
                  >
                    Filter: {alertFilter.replace('_', ' ')} <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search medicine, SKU, batch..."
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Medicine</th>
                    <th className="py-2.5 px-3">Batch / Expiry</th>
                    <th className="py-2.5 px-3 text-right">Stock Qty</th>
                    <th className="py-2.5 px-3 text-right">Selling Price</th>
                    {isOwner && <th className="py-2.5 px-3 text-right">Buying Cost</th>}
                    <th className="py-2.5 px-3 text-right">Retail Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={isOwner ? 6 : 5}>
                        <ErpEmptyState
                          icon={<Package className="w-6 h-6" />}
                          title="No products found"
                          description="Adjust filters or add products in Catalogue Management."
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => {
                      const expDays = daysToExpiry(p.expiryDate);
                      const cost = productCosts[p.id]?.buyingPrice ?? 0;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {p.sku} · {p.category}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-xs">
                            <div className="font-mono-num text-slate-700 dark:text-slate-300">
                              {p.batchNumber || '—'}
                            </div>
                            {p.expiryDate ? (
                              <span
                                className={`inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded ${
                                  expDays !== null && expDays < 0
                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                    : expDays !== null && expDays <= 90
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                Exp: {p.expiryDate}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">No expiry</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                            <span
                              className={
                                p.stockQuantity <= 0
                                  ? 'text-rose-600'
                                  : p.stockQuantity <= p.lowStockThreshold
                                    ? 'text-amber-600'
                                    : 'text-emerald-700 dark:text-emerald-400'
                              }
                            >
                              {p.stockQuantity} {p.unit}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num">
                            {formatMoney(p.sellingPrice, tenant.currency)}
                          </td>
                          {isOwner && (
                            <td className="py-2.5 px-3 text-right font-mono-num text-slate-600 dark:text-slate-300">
                              {formatMoney(cost, tenant.currency)}
                            </td>
                          )}
                          <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white">
                            {formatMoney(p.stockQuantity * p.sellingPrice, tenant.currency)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Movement Audit History */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Recent Stock Movement History ({movements.length})
            </h3>
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2 px-2.5">Date</th>
                    <th className="py-2 px-2.5">Medicine</th>
                    <th className="py-2 px-2.5">Type</th>
                    <th className="py-2 px-2.5 text-right">Change</th>
                    <th className="py-2 px-2.5 text-right">Balance</th>
                    <th className="py-2 px-2.5">Reason / Staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {movements.slice(0, 40).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 px-2.5 whitespace-nowrap font-mono-num text-slate-500">
                        {formatDateTime(m.createdAt)}
                      </td>
                      <td className="py-2 px-2.5 font-semibold text-slate-900 dark:text-white">
                        {m.productName}
                      </td>
                      <td className="py-2 px-2.5 uppercase text-[10px] font-bold">
                        {m.type.replace('_', ' ')}
                      </td>
                      <td
                        className={`py-2 px-2.5 text-right font-mono-num font-bold ${
                          m.quantityChange >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono-num">
                        {m.previousStock} → {m.newStock}
                      </td>
                      <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">
                        {m.reason} <span className="text-slate-400">· {m.performedByName}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: RECEIVE STOCK */}
      {activeTab === 'receive_stock' && (
        <form
          onSubmit={handleReceiveStock}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs max-w-2xl space-y-4"
        >
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Receive Incoming Pharmacy Stock
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Select Medicine *
              </label>
              <select
                required
                value={rcvProductId}
                onChange={(e) => {
                  const id = e.target.value;
                  setRcvProductId(id);
                  const found = products.find((p) => p.id === id);
                  if (found) {
                    setRcvSupplier(found.supplierName || '');
                    if (isOwner && productCosts[id]) {
                      setRcvUnitCost(String(productCosts[id].buyingPrice));
                    }
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="">-- Choose medicine --</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Current: {p.stockQuantity} {p.unit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Quantity Received *
              </label>
              <input
                type="number"
                required
                min={1}
                value={rcvQty}
                onChange={(e) => setRcvQty(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            {isOwner && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Unit Buying Cost ({tenant.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={rcvUnitCost}
                  onChange={(e) => setRcvUnitCost(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Batch Number
              </label>
              <input
                type="text"
                value={rcvBatch}
                onChange={(e) => setRcvBatch(e.target.value)}
                placeholder="e.g. BATCH-2026-04"
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Expiry Date
              </label>
              <input
                type="date"
                value={rcvExpiry}
                onChange={(e) => setRcvExpiry(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Supplier Name
              </label>
              <input
                type="text"
                value={rcvSupplier}
                onChange={(e) => setRcvSupplier(e.target.value)}
                placeholder="e.g. MSD / Shelys Pharma"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Invoice / Delivery Note #
              </label>
              <input
                type="text"
                value={rcvRef}
                onChange={(e) => setRcvRef(e.target.value)}
                placeholder="e.g. GRN-1042"
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Notes / Reason
              </label>
              <input
                type="text"
                value={rcvReason}
                onChange={(e) => setRcvReason(e.target.value)}
                placeholder="e.g. Weekly wholesaler delivery"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={!canWrite || busy}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
          >
            <ArrowDownToLine className="w-4 h-4" />
            {busy ? 'Receiving...' : 'Receive Stock into Inventory'}
          </button>
        </form>
      )}

      {/* TAB 3: MANAGE TRANSFERS */}
      {activeTab === 'manage_transfers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleCreateTransfer}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Create Stock Transfer</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Direction</label>
                <select
                  value={trfDirection}
                  onChange={(e) => setTrfDirection(e.target.value as 'outgoing' | 'incoming')}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="outgoing">Outgoing (Deduct)</option>
                  <option value="incoming">Incoming (Add)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {trfDirection === 'outgoing' ? 'Destination Branch *' : 'Source Branch *'}
                </label>
                <input
                  type="text"
                  required
                  value={trfDest}
                  onChange={(e) => setTrfDest(e.target.value)}
                  placeholder="e.g. Kariakoo Branch"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <select
                value={trfPickProdId}
                onChange={(e) => setTrfPickProdId(e.target.value)}
                className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="">Select medicine...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.stockQuantity})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                value={trfPickQty}
                onChange={(e) => setTrfPickQty(e.target.value)}
                className="w-20 px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <button
                type="button"
                onClick={handleAddTransferItem}
                className="px-3 py-2 text-xs font-semibold bg-slate-900 text-white rounded-xl"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {trfItems.length > 0 && (
              <div className="space-y-1.5 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
                {trfItems.map((it) => (
                  <div key={it.productId} className="flex items-center justify-between text-xs">
                    <span className="font-medium truncate">{it.productName}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-bold">×{it.quantity}</span>
                      <button
                        type="button"
                        onClick={() => setTrfItems((prev) => prev.filter((x) => x.productId !== it.productId))}
                        className="text-rose-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <input
              type="text"
              value={trfNotes}
              onChange={(e) => setTrfNotes(e.target.value)}
              placeholder="Transfer notes / driver / authorization ref"
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />

            <button
              type="submit"
              disabled={!canWrite || busy || trfItems.length === 0}
              className="w-full py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              {busy ? 'Creating...' : 'Create Stock Transfer'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Stock Transfers ({transfers.length})
            </h3>
            {transfers.length === 0 ? (
              <ErpEmptyState
                icon={<ArrowLeftRight className="w-6 h-6" />}
                title="No stock transfers yet"
                description="Create outgoing or incoming branch transfers and approve them to update stock automatically."
              />
            ) : (
              <div className="space-y-3">
                {transfers.map((trf) => (
                  <div
                    key={trf.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                          {trf.transferNumber}
                        </span>{' '}
                        <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                          {trf.direction}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                          trf.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : trf.status === 'rejected'
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {trf.status}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      {trf.sourceLocation} → <strong>{trf.destinationLocation}</strong>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {trf.items.map((i) => `${i.productName} (×${i.quantity})`).join(', ')}
                    </div>
                    {trf.status === 'pending' && canWrite && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleApproveTransfer(trf)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve &amp; Complete
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRejectTransfer(trf)}
                          className="px-3 py-1.5 text-[11px] font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: STOCK TAKING */}
      {activeTab === 'stock_taking' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Physical Stock Take Worksheet
                </h3>
                <p className="text-xs text-slate-500">
                  Enter counted physical quantities to calculate variance automatically. Leave blank for uncounted items.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={takeSearch}
                  onChange={(e) => setTakeSearch(e.target.value)}
                  placeholder="Filter medicines..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2 px-3">Medicine</th>
                    <th className="py-2 px-3 text-right">System Stock</th>
                    <th className="py-2 px-3 text-right">Physical Count</th>
                    <th className="py-2 px-3 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {stockTakeRows.map((p) => {
                    const raw = countedMap[p.id];
                    const hasVal = raw !== undefined && raw.trim() !== '';
                    const counted = hasVal ? Math.max(0, Math.floor(Number(raw) || 0)) : p.stockQuantity;
                    const variance = hasVal ? counted - p.stockQuantity : 0;
                    return (
                      <tr key={p.id}>
                        <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                          {p.name} <span className="text-slate-400 font-mono-num">({p.sku})</span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono-num">
                          {p.stockQuantity} {p.unit}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <input
                            type="number"
                            min={0}
                            value={raw ?? ''}
                            placeholder={String(p.stockQuantity)}
                            onChange={(e) =>
                              setCountedMap((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                            className="w-24 px-2 py-1 text-right font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono-num font-bold ${
                            !hasVal || variance === 0
                              ? 'text-slate-400'
                              : variance > 0
                                ? 'text-emerald-600'
                                : 'text-rose-600'
                          }`}
                        >
                          {hasVal ? (variance >= 0 ? `+${variance}` : variance) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyTakeAdjustments}
                    onChange={(e) => setApplyTakeAdjustments(e.target.checked)}
                    className="rounded text-[#132B67]"
                  />
                  Apply variances to live inventory automatically
                </label>
                <input
                  type="text"
                  value={takeNotes}
                  onChange={(e) => setTakeNotes(e.target.value)}
                  placeholder="Stock take audit notes..."
                  className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <button
                type="button"
                disabled={!canWrite || busy}
                onClick={handleCommitStockTake}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
              >
                {busy ? 'Saving...' : 'Save Stock Take'}
              </button>
            </div>
          </div>

          {/* Historical Stock Takes */}
          {stockTakes.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Previous Stock Takes ({stockTakes.length})
              </h3>
              {stockTakes.map((st) => (
                <div
                  key={st.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <strong className="font-mono-num text-[#132B67] dark:text-sky-300">
                      {st.referenceNumber}
                    </strong>{' '}
                    · {st.takeDate} · {st.totalItemsCounted} item(s) counted by {st.createdByName}
                  </div>
                  <div className="font-mono-num font-bold">
                    Net Variance: {st.totalVarianceQty >= 0 ? `+${st.totalVarianceQty}` : st.totalVarianceQty} (
                    {formatMoney(st.totalVarianceValue ?? 0, tenant.currency)})
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: TRACK LOSSES & ADJUSTMENTS */}
      {activeTab === 'losses_adjustments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleRecordLoss}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Record Stock Loss or Adjustment
            </h3>
            <div>
              <label className="block text-xs font-semibold mb-1">Medicine *</label>
              <select
                required
                value={lossProdId}
                onChange={(e) => setLossProdId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="">-- Select medicine --</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Available: {p.stockQuantity} {p.unit})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Adjustment Type *</label>
                <select
                  value={lossType}
                  onChange={(e) =>
                    setLossType(
                      e.target.value as Extract<
                        StockMovementType,
                        'loss' | 'damage' | 'expiry' | 'adjustment' | 'return'
                      >
                    )
                  }
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="damage">Damaged / Broken (-)</option>
                  <option value="expiry">Expired Write-off (-)</option>
                  <option value="loss">Lost / Missing (-)</option>
                  <option value="return">Customer Return (+)</option>
                  <option value="adjustment">Set Exact Stock (=)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {lossType === 'adjustment' ? 'New Exact Qty *' : 'Quantity *'}
                </label>
                <input
                  type="number"
                  required
                  min={lossType === 'adjustment' ? 0 : 1}
                  value={lossQty}
                  onChange={(e) => setLossQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Reason / Explanation *</label>
              <textarea
                rows={3}
                required
                value={lossReason}
                onChange={(e) => setLossReason(e.target.value)}
                placeholder="Explain cause (e.g. broken syrup bottle, expired batch removed from shelf)..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <button
              type="submit"
              disabled={!canWrite || busy}
              className="w-full py-2.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl"
            >
              {busy ? 'Recording...' : 'Record Loss / Adjustment'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Losses &amp; Adjustments Log ({lossMovements.length})
            </h3>
            {lossMovements.length === 0 ? (
              <ErpEmptyState
                icon={<AlertTriangle className="w-6 h-6" />}
                title="No losses or adjustments recorded"
                description="All damage, expiry write-offs, and manual stock corrections appear here for audit."
              />
            ) : (
              <div className="space-y-2 max-h-[55vh] overflow-y-auto">
                {lossMovements.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {m.productName}{' '}
                        <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                          {m.type}
                        </span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 mt-0.5">{m.reason}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {formatDateTime(m.createdAt)} · {m.performedByName}
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className={`font-bold ${m.quantityChange >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {m.previousStock} → {m.newStock}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: MAKE ORDERS (SUPPLIER POs) */}
      {activeTab === 'make_orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleCreatePo}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Create Supplier Purchase Order
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Supplier</label>
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">Other / Custom Supplier</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              {!poSupplierId && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Supplier Name *</label>
                  <input
                    type="text"
                    required
                    value={poSupplierCustom}
                    onChange={(e) => setPoSupplierCustom(e.target.value)}
                    placeholder="Wholesaler name"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Expected Delivery</label>
                <input
                  type="date"
                  value={poExpectedDate}
                  onChange={(e) => setPoExpectedDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">Add Order Line</div>
              <select
                value={poPickProdId}
                onChange={(e) => {
                  const id = e.target.value;
                  setPoPickProdId(id);
                  if (id && productCosts[id]) setPoPickCost(String(productCosts[id].buyingPrice));
                }}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">Select medicine...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Stock: {p.stockQuantity})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min={1}
                  value={poPickQty}
                  onChange={(e) => setPoPickQty(e.target.value)}
                  placeholder="Qty"
                  className="px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <input
                  type="number"
                  min={0}
                  value={poPickCost}
                  onChange={(e) => setPoPickCost(e.target.value)}
                  placeholder="Unit cost"
                  className="px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleAddPoLine}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg"
                >
                  + Add
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={poPickBatch}
                  onChange={(e) => setPoPickBatch(e.target.value)}
                  placeholder="Batch (optional)"
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
                <input
                  type="date"
                  value={poPickExpiry}
                  onChange={(e) => setPoPickExpiry(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            {poItems.length > 0 && (
              <div className="space-y-1.5 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs">
                {poItems.map((it, idx) => (
                  <div key={`${it.productId}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">{it.productName} ×{it.qtyOrdered}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num font-bold">{formatMoney(it.totalCost, tenant.currency)}</span>
                      <button
                        type="button"
                        onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-rose-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <input
              type="text"
              value={poNotes}
              onChange={(e) => setPoNotes(e.target.value)}
              placeholder="Order notes..."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <button
              type="submit"
              disabled={!canWrite || busy || poItems.length === 0}
              className="w-full py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              {busy ? 'Submitting...' : 'Submit Purchase Order'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Supplier Purchase Orders ({purchaseOrders.length})
            </h3>
            {purchaseOrders.length === 0 ? (
              <ErpEmptyState
                icon={<ShoppingBag className="w-6 h-6" />}
                title="No purchase orders yet"
                description="Create supplier restock orders and receive them directly into pharmacy stock."
              />
            ) : (
              <div className="space-y-3">
                {purchaseOrders.map((po) => (
                  <div
                    key={po.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                          {po.poNumber}
                        </span>{' '}
                        · <strong>{po.supplierName}</strong>
                      </div>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                          po.status === 'received'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {po.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Order Date: {po.orderDate} · Expected: {po.expectedDate || '—'} · Total:{' '}
                      <strong className="font-mono-num text-slate-900 dark:text-white">
                        {formatMoney(po.totalAmount ?? 0, tenant.currency)}
                      </strong>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {po.items.map((i) => `${i.productName} (×${i.qtyOrdered})`).join(', ')}
                    </div>
                    {po.status !== 'received' && canWrite && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReceivePo(po)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                        Receive Stock
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: PRE-ORDER BOOK */}
      {activeTab === 'pre_order_book' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleCreatePreOrder}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3.5 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Log Customer Medicine Pre-Order
            </h3>
            <div>
              <label className="block text-xs font-semibold mb-1">Medicine Name *</label>
              <input
                type="text"
                required
                value={preMedName}
                onChange={(e) => setPreMedName(e.target.value)}
                placeholder="e.g. Augmentin 625mg Tabs"
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={preGeneric}
                onChange={(e) => setPreGeneric(e.target.value)}
                placeholder="Generic name"
                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="text"
                value={preStrength}
                onChange={(e) => setPreStrength(e.target.value)}
                placeholder="Strength (e.g. 500mg)"
                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                min={1}
                value={preQty}
                onChange={(e) => setPreQty(e.target.value)}
                placeholder="Qty *"
                className="px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="number"
                min={0}
                value={preEstPrice}
                onChange={(e) => setPreEstPrice(e.target.value)}
                placeholder="Est. Price"
                className="px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="number"
                min={0}
                value={preDeposit}
                onChange={(e) => setPreDeposit(e.target.value)}
                placeholder="Deposit"
                className="px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={preCustName}
                onChange={(e) => setPreCustName(e.target.value)}
                placeholder="Customer Name *"
                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="text"
                required
                value={preCustPhone}
                onChange={(e) => setPreCustPhone(e.target.value)}
                placeholder="Customer Phone *"
                className="px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Expected Arrival Date</label>
              <input
                type="date"
                value={preExpectedDate}
                onChange={(e) => setPreExpectedDate(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <input
              type="text"
              value={preNotes}
              onChange={(e) => setPreNotes(e.target.value)}
              placeholder="Notes / prescriber details..."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <button
              type="submit"
              disabled={!canWrite || busy}
              className="w-full py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              {busy ? 'Saving...' : 'Add to Pre-Order Book'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Pre-Order Book ({preOrders.length})
            </h3>
            {preOrders.length === 0 ? (
              <ErpEmptyState
                icon={<BookMarked className="w-6 h-6" />}
                title="Pre-Order Book is empty"
                description="Log requested out-of-stock medicines here so you can order them and notify customers when they arrive."
              />
            ) : (
              <div className="space-y-3">
                {preOrders.map((po) => (
                  <div
                    key={po.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {po.medicineName} {po.strength ? `(${po.strength})` : ''} · ×{po.requestedQty}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {po.customerName} · <span className="font-mono-num">{po.customerPhone}</span>
                          {po.expectedDate ? ` · ETA: ${formatDate(po.expectedDate)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          disabled={!canWrite || busy}
                          value={po.status}
                          onChange={(e) =>
                            handleUpdatePreOrderStatus(po.id, e.target.value as PreOrderItem['status'])
                          }
                          className="px-2 py-1 text-[11px] font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg capitalize"
                        >
                          <option value="pending">Pending</option>
                          <option value="ordered">Ordered</option>
                          <option value="arrived">Arrived</option>
                          <option value="notified">Notified</option>
                          <option value="fulfilled">Fulfilled</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => handleDeletePreOrder(po.id)}
                            className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {(po.estimatedPrice || po.depositPaid || po.notes) && (
                      <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                        {po.estimatedPrice ? (
                          <span>Est: {formatMoney(po.estimatedPrice, tenant.currency)}</span>
                        ) : null}
                        {po.depositPaid ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            Deposit: {formatMoney(po.depositPaid, tenant.currency)}
                          </span>
                        ) : null}
                        {po.notes && <span>Note: {po.notes}</span>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
