import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  History,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { formatMoney, todayIsoDate } from '../lib/format';
import { formatUserError } from '../lib/firebase';
import { updateSaleFull } from '../lib/firestoreService';
import { computeSaleEditStockDeltas } from '../lib/saleEditEngine';
import { calculateVat } from '../lib/vatEngine';
import {
  SALE_STATUS_LABELS,
  type Customer,
  type Debt,
  type LineItem,
  type PaymentMethod,
  type Product,
  type Sale,
  type SaleFinancial,
  type SaleStatus,
  type Tenant,
  type VatMode,
} from '../types/erp';

interface EditSaleModalProps {
  tenant: Tenant;
  sale: Sale;
  products: Product[];
  productCosts?: Record<string, number>;
  customers: Customer[];
  linkedDebt?: Debt | null;
  saleFinancial?: SaleFinancial | null;
  isOwnerOrAdmin: boolean;
  onClose: () => void;
  onSaved: (updatedSale: Sale) => void;
}

const ALL_STATUSES: SaleStatus[] = [
  'pending',
  'confirmed',
  'purchased',
  'ready_pickup',
  'ready_delivery',
  'delivered',
  'collected',
  'completed',
  'cancelled',
];

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile Money (M-Pesa / Tigo / Airtel)' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'card', label: 'Card / POS' },
  { value: 'credit', label: 'Credit / Pay Later' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'other', label: 'Other' },
];

export const EditSaleModal: React.FC<EditSaleModalProps> = ({
  tenant,
  sale,
  products,
  productCosts = {},
  customers,
  linkedDebt = null,
  saleFinancial = null,
  isOwnerOrAdmin,
  onClose,
  onSaved,
}) => {
  const cur = tenant.currency || 'TZS';

  const productsMap = useMemo(() => {
    const map: Record<string, Product> = {};
    for (const p of products) map[p.id] = p;
    return map;
  }, [products]);

  const customersMap = useMemo(() => {
    const map: Record<string, Customer> = {};
    for (const c of customers) map[c.id] = c;
    return map;
  }, [customers]);

  // Seed initial line items cleanly with explicit concrete fields (never blind-spreading legacy undefined keys)
  const [items, setItems] = useState<LineItem[]>(() =>
    (sale.items || []).map((item) => {
      const finCost = saleFinancial?.itemCosts?.find((ic) => ic.productId === item.productId)?.unitCost;
      const fallbackCost =
        finCost ??
        (item.productId ? productCosts[item.productId] : undefined) ??
        (item.productId ? productsMap[item.productId]?.purchasePrice : undefined) ??
        0;
      const qty = Math.max(1, Number.isFinite(Number(item.qty)) && Number(item.qty) > 0 ? Number(item.qty) : 1);
      const unitPrice = Math.max(0, Number.isFinite(Number(item.unitPrice)) ? Number(item.unitPrice) : 0);
      const costPrice = Math.max(0, Number.isFinite(Number(fallbackCost)) ? Number(fallbackCost) : 0);
      const cleanItem: LineItem = {
        productId: item.productId || 'custom_item',
        sku: item.sku || 'CUSTOM',
        name: item.name || 'Item',
        qty,
        unitPrice,
        total: qty * unitPrice,
        costPrice,
      };
      if (typeof item.requiresPrescription === 'boolean') {
        cleanItem.requiresPrescription = item.requiresPrescription;
      }
      return cleanItem;
    })
  );

  const [customerId, setCustomerId] = useState(sale.customerId || '');
  const [customerName, setCustomerName] = useState(sale.customerName || 'Walk-in Customer');
  const [customerPhone, setCustomerPhone] = useState(sale.customerPhone || '');
  const [customerLocation, setCustomerLocation] = useState(sale.customerLocation || '');
  const [saleDate, setSaleDate] = useState(sale.saleDate || todayIsoDate());
  const [discount, setDiscount] = useState(String(sale.discount || 0));
  const [vatMode, setVatMode] = useState<VatMode>(sale.vatMode || (sale.vatEnabled ? 'exclusive' : 'none'));
  const [vatRate, setVatRate] = useState(String(sale.vatRate ?? 18));
  const [directCost, setDirectCost] = useState(String(sale.directCost ?? saleFinancial?.directCost ?? 0));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(sale.paymentMethod || 'cash');
  const [status, setStatus] = useState<SaleStatus>(sale.status || 'completed');
  const [fulfilmentType, setFulfilmentType] = useState<'collection' | 'delivery'>(
    sale.fulfilmentType || 'collection'
  );
  const [fulfilmentTouched, setFulfilmentTouched] = useState(false);
  const [deliveryInfo, setDeliveryInfo] = useState(sale.deliveryInfo || '');
  const [notes, setNotes] = useState(sale.notes || '');
  const [editReason, setEditReason] = useState('');

  // Payment reconciliation state
  const [paymentMode, setPaymentMode] = useState<'preserve' | 'add_payment' | 'override_paid'>('preserve');
  const [additionalPayAmount, setAdditionalPayAmount] = useState('');
  const [additionalPayMethod, setAdditionalPayMethod] = useState<PaymentMethod>(sale.paymentMethod || 'cash');
  const [additionalPayRef, setAdditionalPayRef] = useState('');
  const [overridePaidInput, setOverridePaidInput] = useState(String(sale.amountPaid || 0));

  // Product catalogue quick-add state
  const [productQuery, setProductQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return products.slice(0, 8);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.genericName || '').toLowerCase().includes(q) ||
          (p.brandName || '').toLowerCase().includes(q)
      )
      .slice(0, 10);
  }, [products, productQuery]);

  // Live financial preview
  const subtotal = useMemo(
    () => items.reduce((sum, i) => sum + Math.max(0, Number(i.qty) || 0) * Math.max(0, Number(i.unitPrice) || 0), 0),
    [items]
  );
  const discountNum = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const vatRateNum = Math.min(100, Math.max(0, Number(vatRate) || 0));
  const vatPreview = useMemo(
    () => calculateVat(subtotal - discountNum, vatMode, vatRateNum),
    [subtotal, discountNum, vatMode, vatRateNum]
  );
  const correctedTotal = vatPreview.grandTotal;

  const confirmedPaidBaseline = Math.max(0, Number(sale.amountPaid) || 0);
  const effectivePaid = useMemo(() => {
    if (paymentMode === 'add_payment') {
      return confirmedPaidBaseline + Math.max(0, Number(additionalPayAmount) || 0);
    }
    if (paymentMode === 'override_paid') {
      return Math.max(0, Number(overridePaidInput) || 0);
    }
    return confirmedPaidBaseline;
  }, [paymentMode, confirmedPaidBaseline, additionalPayAmount, overridePaidInput]);

  const projectedBalance = status === 'cancelled' ? 0 : Math.max(0, correctedTotal - effectivePaid);
  const projectedOverpayment = status === 'cancelled' ? 0 : Math.max(0, effectivePaid - correctedTotal);

  const stockDeltas = useMemo(
    () =>
      computeSaleEditStockDeltas({
        oldItems: sale.items || [],
        newItems: items,
        oldStatus: sale.status,
        newStatus: status,
        oldStockDeducted: sale.stockDeducted,
        productsMap,
      }),
    [sale.items, sale.status, sale.stockDeducted, items, status, productsMap]
  );

  const nextVersionNumber = (sale.receiptVersion || 1) + 1;
  const originalRef = sale.originalReceiptNumber || sale.receiptNumber;
  const nextReceiptPreview = `${originalRef}-R${nextVersionNumber}`;

  const handleSelectCustomer = (selectedId: string) => {
    setCustomerId(selectedId);
    if (!selectedId) {
      setCustomerName('Walk-in Customer');
      setCustomerPhone('');
      setCustomerLocation('');
      return;
    }
    const found = customersMap[selectedId];
    if (found) {
      setCustomerName(found.fullName);
      setCustomerPhone(found.phone || '');
      setCustomerLocation(found.address || '');
    }
  };

  const handleAddCatalogProduct = (prod: Product) => {
    const unitCost = productCosts[prod.id] ?? prod.purchasePrice ?? 0;
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);
      if (idx >= 0) {
        return prev.map((item, i) => {
          if (i !== idx) return item;
          const nextQty = item.qty + 1;
          return { ...item, qty: nextQty, total: nextQty * item.unitPrice };
        });
      }
      return [
        ...prev,
        {
          productId: prod.id,
          sku: prod.sku || prod.id.slice(0, 8),
          name: prod.name,
          qty: 1,
          unitPrice: Math.max(0, Number(prod.sellingPrice) || 0),
          total: Math.max(0, Number(prod.sellingPrice) || 0),
          costPrice: Math.max(0, Number(unitCost) || 0),
        },
      ];
    });
    setProductQuery('');
  };

  const handleAddCustomItem = () => {
    setItems((prev) => [
      ...prev,
      {
        productId: `custom_${Date.now().toString(36)}`,
        sku: 'CUSTOM',
        name: 'Custom Item / Service',
        qty: 1,
        unitPrice: 0,
        total: 0,
        costPrice: 0,
      },
    ]);
  };

  const updateLine = (idx: number, patch: Partial<LineItem>) => {
    setItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        const qty = Math.max(1, Number(next.qty) || 1);
        const unitPrice = Math.max(0, Number(next.unitPrice) || 0);
        return { ...next, qty, unitPrice, total: qty * unitPrice };
      })
    );
  };

  const removeLine = (idx: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (items.length === 0) {
      setErrorMsg('Please keep at least one item in the sale.');
      return;
    }
    if (items.some((item) => !item.name.trim() || !Number.isFinite(item.qty) || item.qty < 1 || !Number.isFinite(item.unitPrice) || item.unitPrice < 0)) {
      setErrorMsg('Every line item must have a valid name, quantity (>= 1), and non-negative unit price.');
      return;
    }
    if (editReason.trim().length < 3) {
      setErrorMsg('Please enter a clear edit reason (at least 3 characters) for the audit trail.');
      return;
    }

    const parsedDirectCost = Number(directCost);
    const parsedAddPay = Number(additionalPayAmount);
    const parsedOverridePaid = Number(overridePaidInput);
    if (!Number.isFinite(parsedDirectCost) || parsedDirectCost < 0) {
      setErrorMsg('Direct cost must be a valid non-negative number.');
      return;
    }
    if (paymentMode === 'add_payment' && additionalPayAmount.trim() !== '' && (!Number.isFinite(parsedAddPay) || parsedAddPay < 0)) {
      setErrorMsg('Additional payment must be a valid non-negative number.');
      return;
    }
    if (paymentMode === 'override_paid' && (!Number.isFinite(parsedOverridePaid) || parsedOverridePaid < 0)) {
      setErrorMsg('Corrected confirmed payment must be a valid non-negative number.');
      return;
    }

    // Preserve unchanged optional fields rather than overwriting legacy sales with default empty values
    const shouldSendFulfilment = fulfilmentTouched || Boolean(sale.fulfilmentType);
    const trimmedDeliveryInfo = deliveryInfo.trim();
    const shouldSendDeliveryInfo =
      trimmedDeliveryInfo !== (sale.deliveryInfo || '').trim() ||
      (sale.deliveryInfo !== undefined && sale.deliveryInfo !== '');

    setSaving(true);
    try {
      const result = await updateSaleFull(
        tenant.id,
        sale,
        {
          customerId,
          customerName: customerName.trim() || 'Walk-in Customer',
          customerPhone: customerPhone.trim(),
          customerLocation: customerLocation.trim(),
          saleDate: saleDate || todayIsoDate(),
          items,
          discount: discountNum,
          vatMode,
          vatRate: vatRateNum,
          directCost: Math.max(0, parsedDirectCost || 0),
          ...(paymentMode === 'override_paid'
            ? {
                amountPaid: Math.max(0, parsedOverridePaid || 0),
                overrideConfirmedPaid: true,
              }
            : {
                overrideConfirmedPaid: false,
              }),
          additionalPayment:
            paymentMode === 'add_payment' && parsedAddPay > 0
              ? {
                  amount: Math.max(0, parsedAddPay),
                  method: additionalPayMethod,
                  reference: additionalPayRef.trim() || `Add-on ${nextReceiptPreview}`,
                  date: todayIsoDate(),
                }
              : null,
          paymentMethod,
          status,
          ...(shouldSendFulfilment ? { fulfilmentType } : {}),
          ...(shouldSendDeliveryInfo ? { deliveryInfo: trimmedDeliveryInfo } : {}),
          notes: notes.trim(),
          editReason: editReason.trim(),
        },
        {
          productsMap,
          customersMap,
          saleFinancial,
          linkedDebt,
          isOwnerOrAdmin,
        }
      );

      onSaved(result.sale);
    } catch (err) {
      setErrorMsg(formatUserError(err, 'Failed to save sale changes. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Edit3 className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                Edit Sale — {sale.receiptNumber}
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                Will issue {nextReceiptPreview} (v{nextVersionNumber})
              </span>
              {sale.items?.[0]?.sku === 'HIST' && (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-semibold">
                  Historical Import
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Original Ref: <span className="font-mono font-semibold">{originalRef}</span> · Txn ID:{' '}
              <span className="font-mono">{sale.id}</span> · Prior receipt will be archived as{' '}
              <span className="font-semibold text-amber-700">Superseded</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-900 transition"
            aria-label="Close edit sale modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Section 1: Customer & Transaction Metadata */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                <User className="w-3.5 h-3.5 text-emerald-700" />
                Customer Information
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Select Existing Customer (Optional)
                </label>
                <select
                  value={customerId}
                  onChange={(e) => handleSelectCustomer(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">Walk-in / Custom Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Customer Name *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g. 0712345678"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Location / Address</label>
                <input
                  type="text"
                  value={customerLocation}
                  onChange={(e) => setCustomerLocation(e.target.value)}
                  placeholder="Optional customer location"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                <History className="w-3.5 h-3.5 text-emerald-700" />
                Sale Date, Status & Fulfilment
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Sale Date</label>
                  <input
                    type="date"
                    value={saleDate}
                    onChange={(e) => setSaleDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Sale Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as SaleStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {ALL_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {SALE_STATUS_LABELS[st] || st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Primary Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm.value} value={pm.value}>
                        {pm.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Fulfilment</label>
                  <select
                    value={fulfilmentType}
                    onChange={(e) => {
                      setFulfilmentType(e.target.value as 'collection' | 'delivery');
                      setFulfilmentTouched(true);
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="collection">In-Shop Collection</option>
                    <option value="delivery">Delivery</option>
                  </select>
                </div>
              </div>
              {fulfilmentType === 'delivery' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Delivery Address / Rider Info</label>
                  <input
                    type="text"
                    value={deliveryInfo}
                    onChange={(e) => setDeliveryInfo(e.target.value)}
                    placeholder="Delivery landmark, rider name or contact"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Receipt Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Receipt note or delivery details"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Products & Quantities (POS-Style Picker + Line Items) */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
                <Package className="w-4 h-4 text-emerald-700" />
                Sold Products & Prices ({items.length} line{items.length === 1 ? '' : 's'})
              </div>
              <button
                type="button"
                onClick={handleAddCustomItem}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="w-3.5 h-3.5" /> Add Custom Line Item
              </button>
            </div>

            {/* Live Catalogue Search & Quick Add */}
            <div className="p-3 bg-emerald-50/50 border-b border-slate-200">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="Search shop catalogue by product name, SKU, brand, or generic name to add..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-emerald-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              {productQuery.trim().length > 0 && (
                <div className="mt-2 max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 shadow-xs">
                  {filteredProducts.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-slate-500">
                      No matching catalogue products. You can add a custom line item instead.
                    </div>
                  ) : (
                    filteredProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleAddCatalogProduct(p)}
                        className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-emerald-50 transition text-xs"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                          <div className="text-[11px] text-slate-500">
                            SKU: {p.sku} · Stock: {p.stockQuantity} {p.unit}
                          </div>
                        </div>
                        <div className="shrink-0 flex items-center gap-2">
                          <span className="font-bold text-emerald-700">{formatMoney(p.sellingPrice, cur)}</span>
                          <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-semibold">+ Add</span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Editable Line Items Table */}
            <div className="divide-y divide-slate-100">
              {items.map((item, idx) => (
                <div
                  key={`${item.productId}-${idx}`}
                  className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-white hover:bg-slate-50/70"
                >
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      Item Name {item.sku === 'HIST' ? '(Historical)' : item.productId && productsMap[item.productId] ? '(Catalogue)' : '(Custom)'}
                    </label>
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) => updateLine(idx, { name: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Qty</label>
                    <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() => updateLine(idx, { qty: Math.max(1, item.qty - 1) })}
                        className="px-2 py-1.5 text-slate-600 hover:bg-slate-100"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={item.qty}
                        onChange={(e) => updateLine(idx, { qty: Math.max(1, Number(e.target.value) || 1) })}
                        className="w-full text-center text-sm font-semibold py-1 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => updateLine(idx, { qty: item.qty + 1 })}
                        className="px-2 py-1.5 text-slate-600 hover:bg-slate-100"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Unit Price ({cur})</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={item.unitPrice}
                      onChange={(e) => updateLine(idx, { unitPrice: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  {isOwnerOrAdmin && (
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">Unit Cost ({cur})</label>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={item.costPrice ?? 0}
                        onChange={(e) => updateLine(idx, { costPrice: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  )}

                  <div className={`${isOwnerOrAdmin ? 'sm:col-span-2' : 'sm:col-span-4'} flex items-center justify-between gap-2 pb-1`}>
                    <div className="text-right flex-1">
                      <div className="text-[10px] text-slate-400 uppercase font-semibold">Line Total</div>
                      <div className="text-sm font-bold text-slate-900">{formatMoney(item.total, cur)}</div>
                    </div>
                    <button
                      type="button"
                      disabled={items.length <= 1}
                      onClick={() => removeLine(idx)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Remove item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Stock Delta Reconciliation Preview */}
            {stockDeltas.length > 0 && (
              <div className="px-4 py-2.5 bg-sky-50 border-t border-sky-200 text-xs text-sky-900">
                <span className="font-bold">Inventory Delta Reconciliation (only net difference applied): </span>
                {stockDeltas.map((d, i) => (
                  <span key={d.productId} className="inline-block mr-3">
                    {i > 0 ? '· ' : ''}
                    <strong>{d.productName}</strong>:{' '}
                    <span className={d.quantityChange > 0 ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                      {d.quantityChange > 0 ? `+${d.quantityChange} restored` : `${d.quantityChange} deducted`}
                    </span>{' '}
                    ({d.previousStock} → {d.newStock})
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Section 3: Pricing Adjustments & Confirmed Payments Reconciliation */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Discounts, VAT & Direct Cost */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Discounts, VAT & Direct Costs
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Discount ({cur})</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                {isOwnerOrAdmin && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Direct Cost ({cur})</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={directCost}
                      onChange={(e) => setDirectCost(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">VAT Mode</label>
                  <select
                    value={vatMode}
                    onChange={(e) => setVatMode(e.target.value as VatMode)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="none">No VAT</option>
                    <option value="exclusive">VAT Exclusive (+%)</option>
                    <option value="inclusive">VAT Inclusive</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">VAT Rate (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    disabled={vatMode === 'none'}
                    value={vatRate}
                    onChange={(e) => setVatRate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* Confirmed Payments & Balance Reconciliation */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/70">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                  <Wallet className="w-3.5 h-3.5 text-emerald-700" />
                  Payments & Balance Reconciliation
                </div>
                <span className="text-xs font-bold text-emerald-700">
                  Confirmed Paid: {formatMoney(confirmedPaidBaseline, cur)}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPaymentMode('preserve')}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                    paymentMode === 'preserve'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  Keep Confirmed
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMode('add_payment')}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                    paymentMode === 'add_payment'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  + Add Payment
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMode('override_paid')}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                    paymentMode === 'override_paid'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  Adjust Paid
                </button>
              </div>

              {paymentMode === 'preserve' && (
                <p className="text-xs text-slate-600">
                  Existing confirmed payments ({formatMoney(confirmedPaidBaseline, cur)}) will be preserved without
                  duplication. Outstanding balance updates automatically to{' '}
                  <strong>{formatMoney(projectedBalance, cur)}</strong>.
                </p>
              )}

              {paymentMode === 'add_payment' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Additional Payment ({cur})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={additionalPayAmount}
                        onChange={(e) => setAdditionalPayAmount(e.target.value)}
                        placeholder={String(Math.max(0, correctedTotal - confirmedPaidBaseline))}
                        className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Method</label>
                      <select
                        value={additionalPayMethod}
                        onChange={(e) => setAdditionalPayMethod(e.target.value as PaymentMethod)}
                        className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        {PAYMENT_METHODS.map((pm) => (
                          <option key={pm.value} value={pm.value}>
                            {pm.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={additionalPayRef}
                    onChange={(e) => setAdditionalPayRef(e.target.value)}
                    placeholder="Payment reference / M-Pesa receipt (optional)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              {paymentMode === 'override_paid' && (
                <div>
                  <label className="block text-[11px] font-semibold text-amber-800 mb-1">
                    Corrected Total Confirmed Paid ({cur})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={overridePaidInput}
                    onChange={(e) => setOverridePaidInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-sm bg-white border border-amber-300 rounded-lg"
                  />
                  <p className="text-[11px] text-amber-700 mt-1">
                    Use only to fix an incorrect historical/recorded paid amount.
                  </p>
                </div>
              )}

              {/* Live Totals Summary */}
              <div className="pt-2 border-t border-slate-200 space-y-1 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>{formatMoney(subtotal, cur)}</span>
                </div>
                {discountNum > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Discount</span>
                    <span>-{formatMoney(discountNum, cur)}</span>
                  </div>
                )}
                {vatPreview.vatEnabled && vatPreview.vatAmount > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>VAT ({vatRateNum}%)</span>
                    <span>{formatMoney(vatPreview.vatAmount, cur)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-slate-900 text-sm pt-1 border-t border-slate-200">
                  <span>Corrected Sale Total</span>
                  <span>{formatMoney(correctedTotal, cur)}</span>
                </div>
                <div className="flex justify-between text-emerald-700 font-semibold">
                  <span>Total Confirmed Payments</span>
                  <span>{formatMoney(effectivePaid, cur)}</span>
                </div>
                <div className="flex justify-between font-extrabold text-sm">
                  <span>Outstanding Balance</span>
                  <span className={projectedBalance > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                    {projectedBalance > 0 ? formatMoney(projectedBalance, cur) : 'PAID IN FULL'}
                  </span>
                </div>
                {projectedOverpayment > 0 && (
                  <div className="text-[11px] text-amber-700 font-semibold">
                    Customer credit / overpayment: {formatMoney(projectedOverpayment, cur)}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Section 4: Mandatory Audit Reason */}
          <div className="border border-amber-200 bg-amber-50/70 rounded-xl p-4">
            <label className="block text-xs font-bold text-amber-950 mb-1.5">
              Mandatory Edit Reason (Recorded in Immutable Audit Trail & Revised Receipt) *
            </label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={280}
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder="e.g., Added missing supplement bottle, corrected selling price, or recorded balance payment"
              className="w-full px-3 py-2 text-sm bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Footer Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 shadow-sm disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Saving & Issuing Revised Receipt...' : 'Save Changes & Issue Revised Receipt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
