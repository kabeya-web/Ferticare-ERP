import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileUp,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Printer,
  Receipt,
  Search,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { BankStylePatientCard, PatientCardModal } from '../components/BankStylePatientCard';
import { ErpEmptyState } from '../components/ErpUi';
import { useAuth } from '../contexts/AuthContext';
import {
  listCustomerOrders,
  listPublicProductsForShop,
  listPublicShops,
  placeMultiShopCustomerOrders,
} from '../lib/firestoreService';
import {
  addProductToCartState,
  clearMultiShopCart,
  groupCartByShop,
  isProductOrderable,
  loadMultiShopCart,
  saveMultiShopCart,
  updateCartItemQtyState,
  type MultiShopCartItem,
} from '../lib/cartStorage';
import {
  compressImageToDataUrl,
  formatDateTime,
  formatMoney,
  isSafeMediaUrl,
  normalizeTanzanianPhone,
} from '../lib/format';
import {
  ORDER_STATUS_LABELS,
  PRODUCT_CATEGORIES,
  type AppointmentQueueItem,
  type CustomerOrder,
  type LabOrder,
  type PatientRecord,
  type PrescriptionRecord,
  type PublicProduct,
  type RadiologyOrder,
  type Tenant,
} from '../types/erp';
import { loadPatientOwnRecordsForTenant } from '../lib/healthcareService';
import { isHealthcareBusinessType } from '../lib/industryModules';

interface CustomerPortalViewProps {
  onBackToOnboarding?: () => void;
}

export const CustomerPortalView: React.FC<CustomerPortalViewProps> = ({ onBackToOnboarding }) => {
  const { firebaseUser, profile } = useAuth();
  const [shops, setShops] = useState<Tenant[]>([]);
  const [allPublicProducts, setAllPublicProducts] = useState<PublicProduct[]>([]);
  const [myOrders, setMyOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true);

  const [viewTab, setViewTab] = useState<'marketplace' | 'my_orders' | 'payment_history' | 'medical_records'>('marketplace');
  const [selectedShop, setSelectedShop] = useState<Tenant | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<CustomerOrder | null>(null);
  const [portalCardTarget, setPortalCardTarget] = useState<{
    patient: PatientRecord;
    tenant: Pick<Tenant, 'id' | 'name' | 'logoUrl' | 'phone' | 'address' | 'businessType'>;
  } | null>(null);
  const [myMedical, setMyMedical] = useState<{
    patients: Array<PatientRecord & { facilityName: string }>;
    appointments: Array<AppointmentQueueItem & { facilityName: string }>;
    prescriptions: Array<PrescriptionRecord & { facilityName: string }>;
    labOrders: Array<LabOrder & { facilityName: string }>;
    radiologyOrders: Array<RadiologyOrder & { facilityName: string }>;
  }>({ patients: [], appointments: [], prescriptions: [], labOrders: [], radiologyOrders: [] });
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All products');

  // Shared persistent multi-shop Cart & Checkout (carries items seamlessly from Public Landing Website!)
  const [cart, setCart] = useState<MultiShopCartItem[]>(() => loadMultiShopCart());
  const [checkoutOpen, setCheckoutOpen] = useState(() => loadMultiShopCart().length > 0);
  const [customerName, setCustomerName] = useState(profile?.displayName || firebaseUser?.displayName || '');
  const [customerPhone, setCustomerPhone] = useState(profile?.phone || '');
  const [fulfilmentType, setFulfilmentType] = useState<'collection' | 'delivery'>('collection');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [prescriptionUrl, setPrescriptionUrl] = useState('');
  const [prescriptionNotes, setPrescriptionNotes] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [placing, setPlacing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    saveMultiShopCart(cart);
  }, [cart]);

  const loadMarketplace = useCallback(async () => {
    setLoading(true);
    try {
      const publicShops = await listPublicShops(60);
      setShops(publicShops);
      const productLists = await Promise.all(
        publicShops.map((s) => listPublicProductsForShop(s.id, 100).catch(() => []))
      );
      setAllPublicProducts(productLists.flat());
      if (firebaseUser) {
        const orders = await listCustomerOrders(firebaseUser.uid, 80).catch(() => []);
        setMyOrders(orders);
        // Load strictly UID-isolated own patient records across healthcare facilities
        const healthcareFacilities = publicShops.filter((s) => isHealthcareBusinessType(s.businessType));
        const medResults = await Promise.all(
          healthcareFacilities.map(async (fac) => {
            const r = await loadPatientOwnRecordsForTenant(fac.id, firebaseUser.uid).catch(() => null);
            return r ? { facilityName: fac.name, ...r } : null;
          })
        );
        const aggregated = {
          patients: [] as Array<PatientRecord & { facilityName: string }>,
          appointments: [] as Array<AppointmentQueueItem & { facilityName: string }>,
          prescriptions: [] as Array<PrescriptionRecord & { facilityName: string }>,
          labOrders: [] as Array<LabOrder & { facilityName: string }>,
          radiologyOrders: [] as Array<RadiologyOrder & { facilityName: string }>,
        };
        for (const item of medResults) {
          if (!item) continue;
          aggregated.patients.push(...item.patients.map((p) => ({ ...p, facilityName: item.facilityName })));
          aggregated.appointments.push(...item.appointments.map((a) => ({ ...a, facilityName: item.facilityName })));
          aggregated.prescriptions.push(...item.prescriptions.map((rx) => ({ ...rx, facilityName: item.facilityName })));
          aggregated.labOrders.push(...item.labOrders.map((l) => ({ ...l, facilityName: item.facilityName })));
          aggregated.radiologyOrders.push(...item.radiologyOrders.map((r) => ({ ...r, facilityName: item.facilityName })));
        }
        setMyMedical(aggregated);
      }
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    loadMarketplace();
  }, [loadMarketplace]);

  const productCountByShop = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of allPublicProducts) {
      map[p.tenantId] = (map[p.tenantId] || 0) + 1;
    }
    return map;
  }, [allPublicProducts]);

  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = { 'All products': allPublicProducts.length };
    for (const c of PRODUCT_CATEGORIES) map[c] = 0;
    for (const p of allPublicProducts) {
      if (p.category) {
        map[p.category] = (map[p.category] || 0) + 1;
      }
    }
    return map;
  }, [allPublicProducts]);

  const dynamicCategoryList = useMemo(() => {
    const set = new Set<string>(['All products', ...PRODUCT_CATEGORIES]);
    for (const p of allPublicProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set).filter((c) => c === 'All products' || (categoryCounts[c] || 0) > 0 || PRODUCT_CATEGORIES.includes(c as never));
  }, [allPublicProducts, categoryCounts]);

  const filteredShops = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.region || '').toLowerCase().includes(q) ||
        (s.district || '').toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q)
    );
  }, [shops, search]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allPublicProducts.filter((p) => {
      if (selectedShop && p.tenantId !== selectedShop.id) return false;
      if (categoryFilter !== 'All products' && p.category !== categoryFilter) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.brandName.toLowerCase().includes(q) ||
          p.genericName.toLowerCase().includes(q) ||
          p.tenantName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [allPublicProducts, selectedShop, categoryFilter, search]);

  const paymentSummary = useMemo(() => {
    const paidOrders = myOrders.filter((o) => o.amountPaid > 0 || o.status === 'completed');
    const totalPaid = myOrders.reduce((acc, o) => acc + (o.amountPaid || 0), 0);
    const totalOrdered = myOrders
      .filter((o) => o.status !== 'cancelled')
      .reduce((acc, o) => acc + (o.totalAmount || 0), 0);
    const totalBalance = Math.max(0, totalOrdered - totalPaid);
    return { paidOrders, totalPaid, totalOrdered, totalBalance };
  }, [myOrders]);

  const handleDownloadReceiptText = (order: CustomerOrder) => {
    const lines = [
      `========================================`,
      `${order.tenantName.toUpperCase()}`,
      `CUSTOMER RECEIPT`,
      `========================================`,
      `Receipt #: ${order.completedReceiptNumber || order.orderNumber}`,
      `Order #:   ${order.orderNumber}`,
      `Date:      ${formatDateTime(order.createdAt)}`,
      `Customer:  ${order.customerName}`,
      `Phone:     ${order.customerPhone}`,
      `Status:    ${ORDER_STATUS_LABELS[order.status] || order.status}`,
      `----------------------------------------`,
      `ITEMS:`,
      ...order.items.map(
        (i) => `  - ${i.name} x${i.qty} @ ${formatMoney(i.unitPrice, 'TZS')} = ${formatMoney(i.total, 'TZS')}`
      ),
      `----------------------------------------`,
      `Total Amount: ${formatMoney(order.totalAmount, 'TZS')}`,
      `Amount Paid:  ${formatMoney(order.amountPaid, 'TZS')}`,
      `Balance Due:  ${formatMoney(Math.max(0, order.totalAmount - order.amountPaid), 'TZS')}`,
      `Payment:      ${order.paymentStatus.toUpperCase()}`,
      `========================================`,
      `Thank you for shopping with ${order.tenantName}.`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Receipt_${(order.completedReceiptNumber || order.orderNumber).replace(/[^A-Za-z0-9_-]/g, '_')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const cartGroups = useMemo(() => groupCartByShop(cart), [cart]);
  const cartRequiresRx = cart.some((c) => c.requiresPrescription);
  const cartTotal = cart.reduce((a, c) => a + c.unitPrice * c.qty, 0);
  const cartItemCount = cart.reduce((a, c) => a + c.qty, 0);
  const cartCurrency = cart[0]?.currency || 'TZS';

  const handleAddToCart = (prod: PublicProduct) => {
    const res = addProductToCartState(cart, prod, 1);
    if (res.error) {
      setFeedback({ type: 'err', text: res.error });
      return;
    }
    setCart(res.items);
    setFeedback({
      type: 'ok',
      text: `Added "${prod.name}" (${prod.tenantName}) to your shopping cart.`,
    });
  };

  const handleUpdateCartQty = (tenantId: string, productId: string, nextQty: number) => {
    const res = updateCartItemQtyState(cart, tenantId, productId, nextQty);
    if (res.error) {
      setFeedback({ type: 'err', text: res.error });
    }
    setCart(res.items);
  };

  const handlePrescriptionUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 900, 0.8);
      setPrescriptionUrl(dataUrl);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not read prescription image.' });
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    if (cartRequiresRx && !prescriptionUrl) {
      setFeedback({
        type: 'err',
        text: 'One or more medicines require a valid prescription. Please upload a clear photo of your prescription.',
      });
      return;
    }
    setPlacing(true);
    setFeedback(null);
    try {
      const confirmations = await placeMultiShopCustomerOrders({
        items: cart,
        customerName: customerName.trim() || 'Customer',
        customerPhone: customerPhone.trim(),
        deliveryAddress: fulfilmentType === 'delivery' ? deliveryAddress.trim() : 'Store Collection',
        fulfilmentType,
        prescriptionUrl,
        prescriptionNotes: prescriptionNotes.trim(),
        notes: orderNotes.trim(),
      });
      clearMultiShopCart();
      setCart([]);
      setPrescriptionUrl('');
      setPrescriptionNotes('');
      setOrderNotes('');
      setCheckoutOpen(false);
      setViewTab('my_orders');
      const summaryText = confirmations
        .map((c) => `${c.tenantName} (${c.orderNumber})`)
        .join(', ');
      setFeedback({
        type: 'ok',
        text:
          confirmations.length > 1
            ? `${confirmations.length} separate shop orders submitted: ${summaryText}. Track each order status under My Orders.`
            : `Order submitted to ${summaryText}! You can track its approval and receipt under My Orders.`,
      });
      await loadMarketplace();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to place order.' });
    } finally {
      setPlacing(false);
    }
  };

  const availableNowCount = useMemo(
    () => allPublicProducts.filter((p) => isProductOrderable(p)).length,
    [allPublicProducts]
  );

  return (
    <div className="space-y-6 animate-erp-in">
      {/* Hero Banner — Karibu FertiCare Marketplace */}
      <section className="rounded-2xl bg-gradient-to-r from-[#0C214E] via-[#13367A] to-[#1A589C] text-white p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            {onBackToOnboarding && (
              <button
                type="button"
                onClick={onBackToOnboarding}
                className="inline-flex items-center gap-1.5 text-xs text-sky-200 hover:text-white mb-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Register your own pharmacy
              </button>
            )}
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Karibu FertiCare Marketplace
            </h1>
            <p className="text-sm text-sky-100/90">
              Find the medicine you need, from a pharmacy near you.
            </p>
            <div className="pt-2 max-w-lg relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 mt-1" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tafuta dawa au duka..."
                className="w-full pl-10 pr-4 py-2.5 text-sm rounded-xl bg-white text-slate-900 placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-300"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="bg-white/10 border border-white/15 rounded-xl px-4 py-3 text-center min-w-[100px]">
              <div className="text-xl font-bold font-mono-num">{shops.length}</div>
              <div className="text-[11px] text-sky-100/80">Pharmacies</div>
            </div>
            <div className="bg-white/10 border border-white/15 rounded-xl px-4 py-3 text-center min-w-[100px]">
              <div className="text-xl font-bold font-mono-num">{allPublicProducts.length}</div>
              <div className="text-[11px] text-sky-100/80">Medicines Listed</div>
            </div>
            <div className="bg-white/10 border border-white/15 rounded-xl px-4 py-3 text-center min-w-[100px]">
              <div className="text-xl font-bold font-mono-num">{availableNowCount}</div>
              <div className="text-[11px] text-sky-100/80">Available Now</div>
            </div>
          </div>
        </div>
      </section>

      {/* Tabs + Cart Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setViewTab('marketplace');
              setSelectedShop(null);
            }}
            className={`px-4 py-2 text-xs font-semibold rounded-xl ${
              viewTab === 'marketplace'
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            Browse Marketplace
          </button>
          <button
            type="button"
            onClick={() => setViewTab('my_orders')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl ${
              viewTab === 'my_orders'
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            My Orders ({myOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setViewTab('payment_history')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl ${
              viewTab === 'payment_history'
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            Receipts & Payments
          </button>
          {firebaseUser && (
            <button
              type="button"
              onClick={() => setViewTab('medical_records')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl ${
                viewTab === 'medical_records'
                  ? 'bg-[#132B67] text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <BadgeCheck className="w-3.5 h-3.5" />
              My Medical Records
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setCheckoutOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl shadow-sm"
        >
          <ShoppingCart className="w-4 h-4" />
          Cart ({cartItemCount})
          {cartGroups.length > 1 ? ` · ${cartGroups.length} Shops` : ''} · {formatMoney(cartTotal, cartCurrency)}
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {viewTab === 'marketplace' && (
        <div className="space-y-6">
          {/* Popular Categories Strip */}
          <div className="flex flex-wrap gap-2">
            {dynamicCategoryList.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
                  categoryFilter === cat
                    ? 'bg-[#132B67] text-white'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {cat} ({categoryCounts[cat] || 0})
              </button>
            ))}
          </div>

          {/* Featured Pharmacies */}
          {!selectedShop && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Featured Pharmacies
              </h2>
              {loading ? (
                <div className="text-xs text-slate-500">Loading pharmacies...</div>
              ) : filteredShops.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl">
                  <ErpEmptyState
                    icon={<Store className="w-6 h-6" />}
                    title="No public pharmacies listed yet"
                    description="Try adjusting your search or check back as verified pharmacies publish their catalogs."
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredShops.map((shop) => {
                    const waPhone = normalizeTanzanianPhone(shop.whatsappPhone || shop.phone || '');
                    const showContact = shop.showContactPublicly !== false;
                    return (
                      <div
                        key={shop.id}
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3 erp-card-hover"
                      >
                        <div className="flex items-start gap-3">
                          {shop.logoUrl && isSafeMediaUrl(shop.logoUrl) ? (
                            <img
                              src={shop.logoUrl}
                              alt={shop.name}
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-[#0F2557] text-white font-bold flex items-center justify-center shrink-0">
                              <Store className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {shop.name}
                              </h3>
                              {shop.isVerified === true && (
                                <span
                                  title="Verified by Platform Administrator"
                                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-400 shrink-0"
                                >
                                  <BadgeCheck className="w-4 h-4 text-sky-600" />
                                  Verified
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                              <MapPin className="w-3 h-3 shrink-0" />
                              {[shop.district, shop.region, shop.address].filter(Boolean).join(', ') || 'Tanzania'}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-2">
                              <span>{productCountByShop[shop.id] || 0} medicines</span>
                              <span>·</span>
                              <span className="capitalize">
                                {shop.fulfilmentMethod === 'both' || !shop.fulfilmentMethod
                                  ? 'Collection & Delivery'
                                  : shop.fulfilmentMethod}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => setSelectedShop(shop)}
                            className="flex-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                          >
                            View pharmacy
                          </button>
                          {showContact && shop.phone && (
                            <a
                              href={`tel:${shop.phone}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              Call
                            </a>
                          )}
                          {showContact && waPhone && (
                            <a
                              href={`https://wa.me/${waPhone}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 rounded-lg"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              WhatsApp
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Selected Shop Header */}
          {selectedShop && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setSelectedShop(null)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  All Pharmacies
                </button>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">{selectedShop.name}</h2>
                  {selectedShop.isVerified === true && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-400">
                      <BadgeCheck className="w-4 h-4" />
                      Verified
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap gap-3">
                  {selectedShop.address && <span>{selectedShop.address}</span>}
                  {selectedShop.openingHours && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {selectedShop.openingHours}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Recently Added / Filtered Medicines Grid (Customer-safe projection — ZERO buying prices!) */}
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {selectedShop ? `Medicines at ${selectedShop.name}` : 'Recently Added Medicines'}
            </h2>
            {filteredProducts.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl">
                <ErpEmptyState
                  icon={<Package className="w-6 h-6" />}
                  title="No medicines match your search"
                  description="Clear the category filter or try searching by generic or brand name."
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {filteredProducts.map((p) => (
                  <div
                    key={`${p.tenantId}-${p.productId}`}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col erp-card-hover"
                  >
                    <div className="h-44 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 relative flex items-center justify-center p-3 overflow-hidden">
                      {p.imageUrl && isSafeMediaUrl(p.imageUrl) ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          loading="lazy"
                          className="max-w-full max-h-full w-auto h-auto object-contain rounded-lg"
                        />
                      ) : (
                        <Package className="w-9 h-9 text-slate-300 dark:text-slate-600" />
                      )}
                      {p.requiresPrescription && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 text-[10px] font-bold bg-purple-700 text-white rounded-md shadow-xs">
                          Prescription Required
                        </span>
                      )}
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                          {p.category} · {p.tenantName}
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5 line-clamp-1">
                          {p.name}
                        </h3>
                        {(p.brandName || p.strength || p.packaging) && (
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">
                            {[p.brandName, p.strength, p.dosageForm, p.packaging].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-extrabold font-mono-num text-[#0F2557] dark:text-white">
                            {formatMoney(p.sellingPrice, p.currency)}
                          </span>
                          {isProductOrderable(p) && (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              Available
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={!isProductOrderable(p)}
                          onClick={() => handleAddToCart(p)}
                          className="w-full py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed rounded-xl transition-colors"
                        >
                          {isProductOrderable(p) ? 'Add to Cart' : 'Currently Unavailable'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MY ORDERS TAB */}
      {viewTab === 'my_orders' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {myOrders.length === 0 ? (
            <ErpEmptyState
              icon={<ShoppingBag className="w-6 h-6" />}
              title="No orders placed yet"
              description="Browse verified pharmacies in the Marketplace tab and add medicines to place your first order."
              action={
                <button
                  type="button"
                  onClick={() => setViewTab('marketplace')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  Browse Marketplace
                </button>
              }
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myOrders.map((o) => (
                <div key={o.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num text-xs font-bold text-[#132B67] dark:text-sky-400">
                        {o.orderNumber}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {o.tenantName}
                      </span>
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {ORDER_STATUS_LABELS[o.status] || o.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      {o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Placed {formatDateTime(o.createdAt)}
                      {o.completedReceiptNumber && ` · Receipt ${o.completedReceiptNumber}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="font-mono-num font-bold text-slate-900 dark:text-white">
                        {formatMoney(o.totalAmount, 'TZS')}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Paid: {formatMoney(o.amountPaid, 'TZS')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReceiptOrder(o)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#EEF2FB] dark:bg-sky-950/50 text-[#132B67] dark:text-sky-300 hover:bg-sky-100 rounded-lg"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Receipt
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PAYMENT HISTORY & RECEIPTS TAB */}
      {viewTab === 'payment_history' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Total Paid</div>
              <div className="mt-1 text-2xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
                {formatMoney(paymentSummary.totalPaid, 'TZS')}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Remaining Balance</div>
              <div className="mt-1 text-2xl font-extrabold font-mono-num text-amber-700 dark:text-amber-400">
                {formatMoney(paymentSummary.totalBalance, 'TZS')}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Receipts Available</div>
              <div className="mt-1 text-2xl font-extrabold font-mono-num text-slate-900 dark:text-white">
                {paymentSummary.paidOrders.length}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {paymentSummary.paidOrders.length === 0 ? (
              <ErpEmptyState
                icon={<Wallet className="w-6 h-6" />}
                title="No payments or receipts yet"
                description="Once your orders are confirmed or paid at a shop, your payment history and downloadable receipts appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-[11px] font-bold uppercase text-slate-500">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Shop</th>
                      <th className="py-3 px-4">Receipt / Order #</th>
                      <th className="py-3 px-4 text-right">Order Total</th>
                      <th className="py-3 px-4 text-right">Amount Paid</th>
                      <th className="py-3 px-4 text-right">Balance</th>
                      <th className="py-3 px-4 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paymentSummary.paidOrders.map((o) => {
                      const bal = Math.max(0, o.totalAmount - o.amountPaid);
                      return (
                        <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-mono-num whitespace-nowrap">{formatDateTime(o.createdAt)}</td>
                          <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{o.tenantName}</td>
                          <td className="py-3 px-4 font-mono-num font-semibold text-[#132B67] dark:text-sky-400">
                            {o.completedReceiptNumber || o.orderNumber}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num">{formatMoney(o.totalAmount, 'TZS')}</td>
                          <td className="py-3 px-4 text-right font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(o.amountPaid, 'TZS')}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num">
                            {formatMoney(bal, 'TZS')}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setReceiptOrder(o)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#132B67] dark:text-sky-300 bg-[#EEF2FB] dark:bg-sky-950/50 rounded-lg"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PATIENT SELF-SERVICE MEDICAL RECORDS TAB (STRICTLY ISOLATED TO AUTHENTICATED USER UID) */}
      {viewTab === 'medical_records' && firebaseUser && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Authenticated Patient Self-Service Portal
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Strictly isolated to your signed-in account. Share your Account UID below with your clinic or hospital receptionist to link your electronic medical card.
              </p>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-200">
              Account UID: <strong>{firebaseUser.uid}</strong>
            </div>
          </div>

          {myMedical.patients.length === 0 &&
          myMedical.appointments.length === 0 &&
          myMedical.prescriptions.length === 0 &&
          myMedical.labOrders.length === 0 &&
          myMedical.radiologyOrders.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
              <ErpEmptyState
                icon={<BadgeCheck className="w-6 h-6" />}
                title="No linked medical records yet"
                description="When your clinic, pharmacy, or hospital links your Patient Profile to your Account UID, your appointments, prescriptions, and verified lab/imaging reports will appear securely here."
              />
            </div>
          ) : (
            <div className="space-y-5">
              {myMedical.patients.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <CreditCard className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                      My Digital Patient Cards ({myMedical.patients.length})
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Tap a card to view back details or print
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {myMedical.patients.map((pat) => {
                      const matchedFacility = shops.find((s) => s.id === pat.tenantId);
                      const cardTenant: Pick<
                        Tenant,
                        'id' | 'name' | 'logoUrl' | 'phone' | 'address' | 'businessType'
                      > = matchedFacility || {
                        id: pat.tenantId,
                        name: pat.facilityName,
                        logoUrl: '',
                        phone: '',
                        address: '',
                        businessType: 'clinic',
                      };
                      return (
                        <BankStylePatientCard
                          key={pat.id}
                          patient={pat}
                          tenant={cardTenant}
                          onClick={() => setPortalCardTarget({ patient: pat, tenant: cardTenant })}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <h4 className="font-bold text-slate-900 dark:text-white">My Appointments ({myMedical.appointments.length})</h4>
                {myMedical.appointments.length === 0 ? (
                  <p className="text-slate-500">No linked appointments.</p>
                ) : (
                  myMedical.appointments.map((a) => (
                    <div key={a.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                      <div className="font-bold">{a.facilityName} · {a.department}</div>
                      <div className="text-slate-500 font-mono">
                        {a.appointmentDate} {a.appointmentTime} · Queue {a.queueNumber} · {a.status.toUpperCase()}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <h4 className="font-bold text-slate-900 dark:text-white">My Prescriptions ({myMedical.prescriptions.length})</h4>
                {myMedical.prescriptions.length === 0 ? (
                  <p className="text-slate-500">No linked prescriptions.</p>
                ) : (
                  myMedical.prescriptions.map((rx) => (
                    <div key={rx.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-1">
                      <div className="flex justify-between font-bold">
                        <span>{rx.prescriptionNumber} · {rx.facilityName}</span>
                        <span className="uppercase text-emerald-700">{rx.status}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">
                        {rx.items.map((i) => `${i.medicineName} (${i.dosage} · ${i.frequency})`).join(', ')}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <h4 className="font-bold text-slate-900 dark:text-white">Verified Lab Reports ({myMedical.labOrders.length})</h4>
                {myMedical.labOrders.length === 0 ? (
                  <p className="text-slate-500">No verified lab reports released yet.</p>
                ) : (
                  myMedical.labOrders.map((l) => (
                    <div key={l.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-1">
                      <div className="font-bold">{l.testName} · {l.facilityName}</div>
                      <div className="font-mono font-semibold text-[#132B67] dark:text-sky-300">
                        Result: {l.resultValue} {l.unit} (Ref: {l.referenceRange || '—'})
                      </div>
                      {l.resultInterpretation && <div className="text-slate-500">{l.resultInterpretation}</div>}
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <h4 className="font-bold text-slate-900 dark:text-white">Verified Radiology Reports ({myMedical.radiologyOrders.length})</h4>
                {myMedical.radiologyOrders.length === 0 ? (
                  <p className="text-slate-500">No verified imaging reports released yet.</p>
                ) : (
                  myMedical.radiologyOrders.map((r) => (
                    <div key={r.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-1">
                      <div className="font-bold">{r.studyName} ({r.modality.toUpperCase()}) · {r.facilityName}</div>
                      <div className="text-slate-600 dark:text-slate-300">{r.impression || r.findings}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
            </div>
          )}
        </div>
      )}

      {portalCardTarget && (
        <PatientCardModal
          patient={portalCardTarget.patient}
          tenant={portalCardTarget.tenant}
          onClose={() => setPortalCardTarget(null)}
        />
      )}

      {/* CUSTOMER RECEIPT PREVIEW / PRINT / DOWNLOAD MODAL (Customer-safe: ZERO buying prices/profit) */}
      {receiptOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full shadow-xl animate-modal-in overflow-hidden">
            <div className="px-5 py-4 bg-gradient-to-r from-[#0C214E] to-[#1A4B8C] text-white flex items-center justify-between no-print">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4" />
                <span className="text-sm font-bold">Customer Receipt</span>
              </div>
              <button type="button" onClick={() => setReceiptOrder(null)} className="text-sky-100 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="text-center border-b border-dashed border-slate-200 dark:border-slate-700 pb-3">
                <div className="text-base font-extrabold text-slate-900 dark:text-white">
                  {receiptOrder.tenantName}
                </div>
                <div className="font-mono-num text-[11px] text-slate-500 mt-0.5">
                  Receipt: {receiptOrder.completedReceiptNumber || receiptOrder.orderNumber}
                </div>
                <div className="text-[11px] text-slate-500">{formatDateTime(receiptOrder.createdAt)}</div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Customer</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{receiptOrder.customerName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Status</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {ORDER_STATUS_LABELS[receiptOrder.status] || receiptOrder.status}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Phone</span>
                  <span className="font-mono-num">{receiptOrder.customerPhone}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Fulfilment</span>
                  <span className="capitalize">{receiptOrder.fulfilmentType || 'collection'}</span>
                </div>
              </div>

              <div className="border-t border-b border-slate-200 dark:border-slate-800 py-2.5 space-y-2">
                {receiptOrder.items.map((item, idx) => (
                  <div key={`${item.productId}_${idx}`} className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{item.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.qty} × {formatMoney(item.unitPrice, 'TZS')}
                      </div>
                    </div>
                    <div className="font-mono-num font-bold text-slate-900 dark:text-white">
                      {formatMoney(item.total, 'TZS')}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Order Total</span>
                  <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                    {formatMoney(receiptOrder.totalAmount, 'TZS')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Amount Paid</span>
                  <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                    {formatMoney(receiptOrder.amountPaid, 'TZS')}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Balance Due</span>
                  <span className="font-mono-num font-extrabold text-slate-900 dark:text-white">
                    {formatMoney(Math.max(0, receiptOrder.totalAmount - receiptOrder.amountPaid), 'TZS')}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 no-print">
                <button
                  type="button"
                  onClick={() => handleDownloadReceiptText(receiptOrder)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-xl"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Receipt
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CHECKOUT DRAWER MODAL */}
      {checkoutOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Complete Your Order</h2>
              <button type="button" onClick={() => setCheckoutOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">Your shopping cart is empty.</div>
            ) : (
              <form onSubmit={handlePlaceOrder} className="p-5 space-y-4">
                {cartGroups.length > 1 && (
                  <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3.5 py-2.5 text-xs text-sky-900 dark:text-sky-200">
                    Your cart includes items from <strong>{cartGroups.length} participating shops</strong>. When you submit, the system automatically creates a separate order for each shop so every shop owner manages their own items independently.
                  </div>
                )}

                <div className="space-y-3">
                  {cartGroups.map((group) => (
                    <div
                      key={group.tenantId}
                      className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden"
                    >
                      <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
                        <span className="font-bold text-[#132B67] dark:text-sky-300 flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5" />
                          {group.tenantName}
                        </span>
                        <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-200">
                          {formatMoney(group.subtotal, group.currency)}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {group.items.map((item) => (
                          <div key={`${item.tenantId}_${item.productId}`} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">{item.name}</div>
                              <div className="text-[11px] text-slate-500">
                                {formatMoney(item.unitPrice, item.currency)} / {item.unit}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleUpdateCartQty(item.tenantId, item.productId, item.qty - 1)}
                                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                -
                              </button>
                              <span className="w-7 text-center font-mono-num font-bold">{item.qty}</span>
                              <button
                                type="button"
                                onClick={() => handleUpdateCartQty(item.tenantId, item.productId, item.qty + 1)}
                                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                +
                              </button>
                              <span className="font-mono-num font-bold ml-1.5 min-w-[72px] text-right">
                                {formatMoney(item.unitPrice * item.qty, item.currency)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleUpdateCartQty(item.tenantId, item.productId, 0)}
                                className="text-rose-500 hover:text-rose-700 ml-1"
                                title="Remove item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="px-4 py-3 bg-[#EEF2FB] dark:bg-slate-800/70 rounded-xl flex justify-between items-center text-xs font-bold">
                    <span>Grand Total ({cartItemCount} items · {cartGroups.length} {cartGroups.length === 1 ? 'shop' : 'shops'})</span>
                    <span className="font-mono-num text-sm text-[#132B67] dark:text-sky-300">
                      {formatMoney(cartTotal, cartCurrency)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Phone Number *</label>
                    <input
                      type="text"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="+255 7XX XXX XXX"
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Fulfilment Option</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFulfilmentType('collection')}
                      className={`py-2 text-xs font-semibold rounded-lg border ${
                        fulfilmentType === 'collection'
                          ? 'bg-[#132B67] text-white border-[#132B67]'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Store Collection
                    </button>
                    <button
                      type="button"
                      onClick={() => setFulfilmentType('delivery')}
                      className={`py-2 text-xs font-semibold rounded-lg border ${
                        fulfilmentType === 'delivery'
                          ? 'bg-[#132B67] text-white border-[#132B67]'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Home Delivery
                    </button>
                  </div>
                </div>

                {fulfilmentType === 'delivery' && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">Delivery Address *</label>
                    <input
                      type="text"
                      required
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Street, area, landmark..."
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                )}

                {cartRequiresRx && (
                  <div className="p-3.5 rounded-xl bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 space-y-2.5">
                    <div className="text-xs font-bold text-purple-900 dark:text-purple-200">
                      Prescription Attachment Required
                    </div>
                    <p className="text-[11px] text-purple-800 dark:text-purple-300">
                      Your order includes a prescription-only medicine. Upload your doctor&apos;s prescription for pharmacist verification before dispensing.
                    </p>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 rounded-lg">
                      <FileUp className="w-3.5 h-3.5" />
                      {prescriptionUrl ? 'Change prescription image' : 'Upload prescription photo'}
                      <input type="file" accept="image/*" onChange={handlePrescriptionUpload} className="hidden" />
                    </label>
                    {prescriptionUrl && (
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Prescription attached cleanly
                      </div>
                    )}
                    <input
                      type="text"
                      value={prescriptionNotes}
                      onChange={(e) => setPrescriptionNotes(e.target.value)}
                      placeholder="Doctor or clinic name (optional)"
                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-700 rounded-lg"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold mb-1">Order Notes (optional)</label>
                  <input
                    type="text"
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Preferred pickup/delivery time..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCheckoutOpen(false)}
                    className="px-4 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 rounded-xl"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={placing}
                    className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                  >
                    {placing ? 'Submitting...' : 'Submit Order'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
