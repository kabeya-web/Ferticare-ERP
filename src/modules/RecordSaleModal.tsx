import React, { useMemo, useState } from 'react';
import {
  Lock,
  MapPin,
  Phone,
  Plus,
  Receipt,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { createCustomer, recordSale } from '../lib/firestoreService';
import { formatMoney, todayIsoDate } from '../lib/format';
import { calculateVat, NON_TRA_RECEIPT_DISCLAIMER_EN } from '../lib/vatEngine';
import {
  SALE_STATUS_LABELS,
  type Customer,
  type LineItem,
  type PaymentMethod,
  type Product,
  type ProductCost,
  type Sale,
  type SaleStatus,
  type Tenant,
  type VatMode,
} from '../types/erp';

interface RecordSaleModalProps {
  tenant: Tenant;
  products: Product[];
  productCosts: ProductCost[];
  customers: Customer[];
  isOwner: boolean;
  onClose: () => void;
  onSavedAndOpenReceipt: (savedSale: Sale) => Promise<void> | void;
  onCustomerCreated: () => Promise<void> | void;
}

interface DraftProductRow {
  rowId: string;
  productId: string;
  sku: string;
  query: string;
  qty: string;
  buyingUnit: string;
  sellingUnit: string;
  requiresPrescription: boolean;
}

type CustomerMode = 'existing' | 'walk_in';
type PaymentMode = 'full' | 'partial' | 'credit';

const ENTRY_STATUSES: SaleStatus[] = [
  'collected',
  'completed',
  'delivered',
  'ready_pickup',
  'ready_delivery',
  'purchased',
  'confirmed',
  'pending',
];

function createEmptyRow(idx: number): DraftProductRow {
  return {
    rowId: `row_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    productId: '',
    sku: '',
    query: '',
    qty: '1',
    buyingUnit: '0',
    sellingUnit: '0',
    requiresPrescription: false,
  };
}

export const RecordSaleModal: React.FC<RecordSaleModalProps> = ({
  tenant,
  products,
  productCosts,
  customers,
  isOwner,
  onClose,
  onSavedAndOpenReceipt,
  onCustomerCreated,
}) => {
  const cur = tenant.currency || 'TZS';

  // Customer section state
  const [customerMode, setCustomerMode] = useState<CustomerMode>('existing');
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerLocation, setCustomerLocation] = useState('');
  const [saleDate, setSaleDate] = useState(todayIsoDate);
  const [fulfilmentType, setFulfilmentType] = useState<'collection' | 'delivery'>('collection');
  const [orderStatus, setOrderStatus] = useState<SaleStatus>('collected');
  const [savingCustomer, setSavingCustomer] = useState(false);

  // Medicines & products rows (start with Product 1 ready)
  const [rows, setRows] = useState<DraftProductRow[]>(() => [createEmptyRow(1)]);
  const [openProductRowId, setOpenProductRowId] = useState<string | null>(null);

  // Payment & VAT section state
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('full');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [partialAmountPaid, setPartialAmountPaid] = useState('0');
  const [discountInput, setDiscountInput] = useState('0');
  const [directCostInput, setDirectCostInput] = useState('0');
  const [vatMode, setVatMode] = useState<VatMode>('none');
  const [note, setNote] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const productsMap = useMemo(() => {
    const map: Record<string, Product> = {};
    for (const p of products) map[p.id] = p;
    return map;
  }, [products]);

  const productCostsMap = useMemo(() => {
    const map: Record<string, ProductCost> = {};
    for (const c of productCosts) map[c.productId] = c;
    return map;
  }, [productCosts]);

  const activeCustomers = useMemo(
    () => customers.filter((c) => !c.archived),
    [customers]
  );

  const matchedCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return activeCustomers.slice(0, 8);
    return activeCustomers
      .filter(
        (c) =>
          (c.fullName || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.address || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [activeCustomers, customerQuery]);

  const getMatchedProducts = (qRaw: string): Product[] => {
    const q = qRaw.trim().toLowerCase();
    if (!q) return products.slice(0, 12);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          (p.brandName || '').toLowerCase().includes(q) ||
          (p.genericName || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  };

  // Automatic real-time calculations
  const computedRows = useMemo(() => {
    return rows.map((row) => {
      const qty = Math.max(0, Number(row.qty) || 0);
      const buyUnit = isOwner ? Math.max(0, Number(row.buyingUnit) || 0) : 0;
      const sellUnit = Math.max(0, Number(row.sellingUnit) || 0);
      const buyingCost = qty * buyUnit;
      const salesTotal = qty * sellUnit;
      const rowProfit = salesTotal - buyingCost;
      return { ...row, qtyNum: qty, buyUnitNum: buyUnit, sellUnitNum: sellUnit, buyingCost, salesTotal, rowProfit };
    });
  }, [rows, isOwner]);

  const subtotal = useMemo(
    () => computedRows.reduce((acc, r) => acc + r.salesTotal, 0),
    [computedRows]
  );
  const totalBuyingCost = useMemo(
    () => (isOwner ? computedRows.reduce((acc, r) => acc + r.buyingCost, 0) : 0),
    [computedRows, isOwner]
  );
  const discountNum = Math.min(subtotal, Math.max(0, Number(discountInput) || 0));
  const directCostNum = Math.max(0, Number(directCostInput) || 0);
  const salesAfterDiscount = Math.max(0, subtotal - discountNum);
  const vatCalc = useMemo(
    () => calculateVat(salesAfterDiscount, vatMode, 18),
    [salesAfterDiscount, vatMode]
  );
  const grandTotal = vatCalc.grandTotal;

  const resolvedAmountPaid = useMemo(() => {
    if (paymentMode === 'full') return grandTotal;
    if (paymentMode === 'credit') return 0;
    return Math.min(grandTotal, Math.max(0, Number(partialAmountPaid) || 0));
  }, [paymentMode, grandTotal, partialAmountPaid]);

  const balanceDue = Math.max(0, grandTotal - resolvedAmountPaid);
  const netProfit = isOwner ? grandTotal - totalBuyingCost - directCostNum : 0;

  const handleSelectCustomer = (c: Customer) => {
    setSelectedCustomer(c);
    setCustomerQuery(c.fullName);
    setCustomerPhone(c.phone || '');
    setCustomerLocation(c.address || '');
    setCustomerDropdownOpen(false);
  };

  const handleSwitchCustomerMode = (mode: CustomerMode) => {
    setCustomerMode(mode);
    setCustomerDropdownOpen(false);
    if (mode === 'walk_in') {
      setSelectedCustomer(null);
    }
  };

  const handleSaveWalkInAsCustomer = async () => {
    if (!customerQuery.trim() || savingCustomer) return;
    setSavingCustomer(true);
    setErrorMsg(null);
    try {
      const newId = await createCustomer(tenant.id, {
        fullName: customerQuery.trim(),
        phone: customerPhone.trim(),
        email: '',
        address: customerLocation.trim(),
        customerType: 'existing',
        notes: 'Registered during sale entry',
      });
      await onCustomerCreated();
      const synthetic: Customer = {
        id: newId,
        tenantId: tenant.id,
        fullName: customerQuery.trim(),
        phone: customerPhone.trim(),
        email: '',
        address: customerLocation.trim(),
        customerType: 'existing',
        notes: 'Registered during sale entry',
        totalPurchases: 0,
        totalDebt: 0,
        lastFollowUpDate: '',
        createdBy: '',
        createdAt: null,
        updatedAt: null,
      };
      setSelectedCustomer(synthetic);
      setCustomerMode('existing');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSavingCustomer(false);
    }
  };

  const updateRow = (rowId: string, patch: Partial<DraftProductRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const handleSelectProduct = (rowId: string, prod: Product) => {
    const buyPrice = isOwner
      ? productCostsMap[prod.id]?.buyingPrice ?? prod.purchasePrice ?? 0
      : 0;
    updateRow(rowId, {
      productId: prod.id,
      sku: prod.sku,
      query: prod.name,
      sellingUnit: String(prod.sellingPrice || 0),
      buyingUnit: String(buyPrice),
      requiresPrescription: Boolean(prod.requiresPrescription),
    });
    setOpenProductRowId(null);
  };

  const handleAddProductRow = () => {
    const next = createEmptyRow(rows.length + 1);
    setRows((prev) => [...prev, next]);
  };

  const handleRemoveProductRow = (rowId: string) => {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const handlePaymentModeChange = (mode: PaymentMode) => {
    setPaymentMode(mode);
    if (mode === 'credit') {
      setPaymentMethod('credit');
      setPartialAmountPaid('0');
    } else if (mode === 'full') {
      if (paymentMethod === 'credit') setPaymentMethod('cash');
    } else {
      if (paymentMethod === 'credit') setPaymentMethod('cash');
      if (Number(partialAmountPaid) <= 0 && grandTotal > 0) {
        setPartialAmountPaid(String(Math.round(grandTotal / 2)));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);

    const validRows = computedRows.filter((r) => r.query.trim().length > 0 && r.qtyNum > 0);
    if (validRows.length === 0) {
      setErrorMsg('Add at least one product or service with quantity of at least 1.');
      return;
    }

    const lineItems: LineItem[] = validRows.map((r, idx) => ({
      productId: r.productId || `custom_svc_${idx + 1}`,
      sku: r.sku || 'SVC',
      name: r.query.trim(),
      qty: Math.max(1, Math.round(r.qtyNum)),
      unitPrice: r.sellUnitNum,
      costPrice: isOwner ? r.buyUnitNum : 0,
      total: Math.max(1, Math.round(r.qtyNum)) * r.sellUnitNum,
      requiresPrescription: r.requiresPrescription,
    }));

    setSaving(true);
    try {
      const custToLink = customerMode === 'existing' ? selectedCustomer : null;
      const fallbackName = customerQuery.trim() || 'Walk-in Customer';
      const resolvedMethod: PaymentMethod =
        paymentMode === 'credit' ? 'credit' : paymentMethod;

      const res = await recordSale(tenant.id, {
        customer: custToLink,
        customerNameFallback: fallbackName,
        customerPhone: customerPhone.trim(),
        customerLocation: customerLocation.trim(),
        items: lineItems,
        productsMap,
        productCostsMap: isOwner ? productCostsMap : undefined,
        isOwnerOrAdmin: isOwner,
        useTransactionItemCosts: isOwner,
        tenantMeta: { id: tenant.id, name: tenant.name, currency: tenant.currency },
        discount: discountNum,
        vatMode,
        vatRate: vatMode === 'none' ? 0 : 18,
        directCost: directCostNum,
        amountPaid: resolvedAmountPaid,
        paymentMethod: resolvedMethod,
        status: orderStatus,
        fulfilmentType,
        deliveryInfo: customerLocation.trim(),
        notes: note.trim(),
        saleDate,
      });

      await onSavedAndOpenReceipt(res.sale);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save sale.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-4xl w-full max-h-[94vh] flex flex-col shadow-2xl animate-modal-in overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-[#0F2557] text-white flex items-start justify-between gap-4">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
              Sales entry
            </div>
            <h2 className="text-lg font-extrabold tracking-tight mt-0.5">Record a sale</h2>
            <p className="text-xs text-sky-100/85 mt-0.5">
              Add one or more products, enter the buying and selling price for this transaction, and the totals are calculated automatically.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="text-white/75 hover:text-white p-1"
            aria-label="Close sales entry"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto flex-1 p-5 sm:p-6 space-y-6">
          {errorMsg && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-4 py-3 text-xs font-medium text-rose-800 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* SECTION 1: CUSTOMER */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Customer</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Search a saved customer by name or phone — no need to register them again.
                </p>
              </div>
              <div className="inline-flex rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => handleSwitchCustomerMode('existing')}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    customerMode === 'existing'
                      ? 'bg-[#132B67] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Existing customer
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchCustomerMode('walk_in')}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    customerMode === 'walk_in'
                      ? 'bg-[#132B67] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Walk-in customer
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {/* Customer Name (searchable autocomplete) */}
              <div className="relative">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Customer name
                  </label>
                  {selectedCustomer && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                      <UserCheck className="w-3 h-3" />
                      Saved
                    </span>
                  )}
                  {customerMode === 'walk_in' && customerQuery.trim() && !selectedCustomer && (
                    <button
                      type="button"
                      disabled={savingCustomer}
                      onClick={handleSaveWalkInAsCustomer}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-[#132B67] dark:text-sky-400 hover:underline"
                    >
                      <UserPlus className="w-3 h-3" />
                      {savingCustomer ? 'Saving...' : 'Save to customers'}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={customerQuery}
                    onFocus={() => {
                      if (customerMode === 'existing') setCustomerDropdownOpen(true);
                    }}
                    onBlur={() => setTimeout(() => setCustomerDropdownOpen(false), 160)}
                    onChange={(e) => {
                      setCustomerQuery(e.target.value);
                      if (selectedCustomer && e.target.value !== selectedCustomer.fullName) {
                        setSelectedCustomer(null);
                      }
                      if (customerMode === 'existing') setCustomerDropdownOpen(true);
                    }}
                    placeholder={
                      customerMode === 'existing'
                        ? 'Search a saved customer by name'
                        : 'Walk-in customer name'
                    }
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>

                {customerMode === 'existing' && customerDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {matchedCustomers.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-slate-500">
                        No matching saved customer. Continue typing or switch to Walk-in customer.
                      </div>
                    ) : (
                      matchedCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectCustomer(c);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {c.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2">
                            {c.phone && <span className="font-mono-num">{c.phone}</span>}
                            {c.address && <span className="truncate">· {c.address}</span>}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Phone / WhatsApp */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Phone / WhatsApp
                </label>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="0712 345 678"
                    className="w-full pl-8 pr-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Location */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Location
                </label>
                <div className="relative">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={customerLocation}
                    onChange={(e) => setCustomerLocation(e.target.value)}
                    placeholder="e.g. Kinondoni"
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Sale Date */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Sale date
                </label>
                <input
                  type="date"
                  required
                  value={saleDate}
                  onChange={(e) => setSaleDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>

              {/* Fulfilment */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Fulfilment
                </label>
                <select
                  value={fulfilmentType}
                  onChange={(e) => setFulfilmentType(e.target.value as 'collection' | 'delivery')}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  <option value="collection">Office Pickup</option>
                  <option value="delivery">Delivery</option>
                </select>
              </div>

              {/* Order Status */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Order status
                </label>
                <select
                  value={orderStatus}
                  onChange={(e) => setOrderStatus(e.target.value as SaleStatus)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  {ENTRY_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {SALE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* SECTION 2: MEDICINES & PRODUCTS */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Medicines &amp; products
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pick from the stock list — prices fill in automatically and stock is reduced when the sale is saved.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddProductRow}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
              >
                <Plus className="w-3.5 h-3.5" />
                Add product
              </button>
            </div>

            <div className="space-y-3">
              {computedRows.map((row, idx) => {
                const matchedProd = row.productId ? productsMap[row.productId] : undefined;
                const suggestions =
                  openProductRowId === row.rowId ? getMatchedProducts(row.query) : [];
                return (
                  <div
                    key={row.rowId}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-4 space-y-3 shadow-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-[#132B67] dark:text-sky-400">
                          Product {idx + 1}
                        </span>
                        {matchedProd && (
                          <span className="text-[11px] text-slate-500 font-mono-num">
                            {matchedProd.category}
                            {matchedProd.stockQuantity > 0
                              ? ` · Stock: ${matchedProd.stockQuantity} ${matchedProd.unit}`
                              : ''}
                          </span>
                        )}
                      </div>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveProductRow(row.rowId)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:text-rose-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div
                      className={`grid grid-cols-1 sm:grid-cols-2 ${
                        isOwner ? 'lg:grid-cols-12' : 'lg:grid-cols-10'
                      } gap-3`}
                    >
                      {/* Product / medicine searchable combobox */}
                      <div className={`relative ${isOwner ? 'lg:col-span-6' : 'lg:col-span-6'}`}>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Product / medicine
                        </label>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={row.query}
                            onFocus={() => setOpenProductRowId(row.rowId)}
                            onBlur={() => setTimeout(() => setOpenProductRowId((curId) => (curId === row.rowId ? null : curId)), 160)}
                            onChange={(e) => {
                              updateRow(row.rowId, {
                                query: e.target.value,
                                productId: '',
                                sku: '',
                              });
                              setOpenProductRowId(row.rowId);
                            }}
                            placeholder="Search a product or type a service"
                            className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                          />
                        </div>

                        {openProductRowId === row.rowId && (
                          <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                            {suggestions.length === 0 ? (
                              <div className="px-3 py-2 text-xs text-slate-500">
                                No catalog match — will be saved as custom product/service &ldquo;{row.query}&rdquo;.
                              </div>
                            ) : (
                              suggestions.map((p) => {
                                const pBuy = isOwner
                                  ? productCostsMap[p.id]?.buyingPrice ?? p.purchasePrice ?? 0
                                  : 0;
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      handleSelectProduct(row.rowId, p);
                                    }}
                                    className="w-full text-left px-3 py-2 hover:bg-sky-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                        {p.name}
                                      </div>
                                      <div className="text-[11px] text-slate-500">
                                        {p.category}
                                        {p.stockQuantity > 0 ? ` · Stock: ${p.stockQuantity} ${p.unit}` : ''}
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0 font-mono-num">
                                      <div className="text-xs font-bold text-[#132B67] dark:text-sky-400">
                                        {formatMoney(p.sellingPrice, cur)}
                                      </div>
                                      {isOwner && (
                                        <div className="text-[10px] text-slate-500">
                                          Buy {formatMoney(pBuy, cur)}
                                        </div>
                                      )}
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>

                      {/* Quantity */}
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Quantity
                        </label>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          value={row.qty}
                          onChange={(e) => updateRow(row.rowId, { qty: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                        />
                      </div>

                      {/* Buying / unit (Owner/Admin ONLY) */}
                      {isOwner && (
                        <div className="lg:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Buying / unit
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={row.buyingUnit}
                            onChange={(e) => updateRow(row.rowId, { buyingUnit: e.target.value })}
                            className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                          />
                        </div>
                      )}

                      {/* Selling / unit */}
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Selling / unit
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={row.sellingUnit}
                          onChange={(e) => updateRow(row.rowId, { sellingUnit: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    {/* Per-row calculated totals */}
                    <div
                      className={`grid grid-cols-1 ${
                        isOwner ? 'sm:grid-cols-3' : 'sm:grid-cols-1'
                      } gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs`}
                    >
                      {isOwner && (
                        <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                          <span className="text-slate-500">Buying cost</span>
                          <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                            {formatMoney(row.buyingCost, cur)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
                        <span className="text-slate-500">Sales</span>
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {formatMoney(row.salesTotal, cur)}
                        </span>
                      </div>
                      {isOwner && (
                        <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30">
                          <span className="text-emerald-700 dark:text-emerald-300">Profit</span>
                          <span
                            className={`font-mono-num font-bold ${
                              row.rowProfit >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatMoney(row.rowProfit, cur)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* SECTION 3: PAYMENT & LIVE TOTALS */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Payment</h3>
              <div className="inline-flex rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1 text-xs font-semibold">
                {(
                  [
                    ['full', 'Full payment'],
                    ['partial', 'Partial payment'],
                    ['credit', 'Credit sale'],
                  ] as const
                ).map(([modeKey, label]) => (
                  <button
                    key={modeKey}
                    type="button"
                    onClick={() => handlePaymentModeChange(modeKey)}
                    className={`px-3 py-1.5 rounded-lg transition-colors ${
                      paymentMode === modeKey
                        ? 'bg-[#132B67] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment method
                </label>
                <select
                  value={paymentMode === 'credit' ? 'credit' : paymentMethod}
                  disabled={paymentMode === 'credit'}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white disabled:opacity-60"
                >
                  <option value="cash">Cash</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                  <option value="credit">Credit / Unpaid</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Amount paid
                </label>
                <input
                  type="number"
                  min={0}
                  max={grandTotal}
                  disabled={paymentMode !== 'partial'}
                  value={
                    paymentMode === 'partial'
                      ? partialAmountPaid
                      : String(resolvedAmountPaid)
                  }
                  onChange={(e) => setPartialAmountPaid(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white disabled:bg-slate-100 dark:disabled:bg-slate-800/80"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Discount
                </label>
                <input
                  type="number"
                  min={0}
                  max={subtotal}
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Direct costs (delivery)
                </label>
                <input
                  type="number"
                  min={0}
                  value={directCostInput}
                  onChange={(e) => setDirectCostInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Optional 18% VAT Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-white">Optional 18% VAT</div>
                <div className="text-[11px] text-slate-500">
                  {vatMode === 'none'
                    ? 'No VAT applied (ordinary sale total)'
                    : vatMode === 'exclusive'
                      ? `18% VAT added on top: +${formatMoney(vatCalc.vatAmount, cur)}`
                      : `18% VAT included in price (VAT portion: ${formatMoney(vatCalc.vatAmount, cur)})`}
                </div>
              </div>
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1 text-[11px] font-semibold">
                {(
                  [
                    ['none', 'No VAT'],
                    ['exclusive', 'VAT +18% (Excl.)'],
                    ['inclusive', 'VAT 18% (Incl.)'],
                  ] as const
                ).map(([vKey, vLabel]) => (
                  <button
                    key={vKey}
                    type="button"
                    onClick={() => setVatMode(vKey)}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      vatMode === vKey
                        ? 'bg-[#132B67] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                    }`}
                  >
                    {vLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Financial Summary */}
            <div
              className={`grid grid-cols-2 ${
                isOwner ? 'sm:grid-cols-5' : 'sm:grid-cols-3'
              } gap-2.5 pt-2`}
            >
              {isOwner && (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <div className="text-[10px] font-bold uppercase text-slate-500">
                    Total buying cost
                  </div>
                  <div className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5">
                    {formatMoney(totalBuyingCost, cur)}
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  {vatCalc.vatEnabled ? 'Final Total (incl. VAT)' : 'Sales after discount'}
                </div>
                <div className="text-sm font-extrabold font-mono-num text-[#132B67] dark:text-sky-400 mt-0.5">
                  {formatMoney(grandTotal, cur)}
                </div>
                {vatCalc.vatEnabled && (
                  <div className="text-[10px] font-mono-num text-slate-500">
                    VAT 18%: {formatMoney(vatCalc.vatAmount, cur)}
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-500">Amount paid</div>
                <div className="text-sm font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {formatMoney(resolvedAmountPaid, cur)}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-500">Balance due</div>
                <div
                  className={`text-sm font-extrabold font-mono-num mt-0.5 ${
                    balanceDue > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {formatMoney(balanceDue, cur)}
                </div>
              </div>

              {isOwner && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                  <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                    Net profit
                  </div>
                  <div
                    className={`text-sm font-extrabold font-mono-num mt-0.5 ${
                      netProfit >= 0
                        ? 'text-emerald-800 dark:text-emerald-200'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatMoney(netProfit, cur)}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* SECTION 4: NOTE (OPTIONAL) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Note (optional)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything to remember about this sale"
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
            />
          </div>

          {/* FOOTER CTA & PRIVACY NOTICE */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#132B67] dark:text-sky-400 shrink-0" />
                <span>
                  Buying prices and profit stay internal — customer receipts show selling prices only.
                </span>
              </div>
              <div className="text-[10px] text-slate-400">{NON_TRA_RECEIPT_DISCLAIMER_EN}</div>
            </div>
            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-40 rounded-xl shadow-sm"
              >
                <Receipt className="w-4 h-4" />
                {saving ? 'Saving sale...' : 'Save sale & open receipt'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
