import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  History,
  KeyRound,
  Lock,
  Minus,
  Package,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Trash2,
  Unlock,
  User,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero } from '../components/ErpUi';
import { EditSaleModal } from '../components/EditSaleModal';
import {
  ThermalReceipt,
  printThermalReceiptElement,
  type ThermalReceiptData,
} from '../components/ThermalReceipt';
import { auth, formatUserError } from '../lib/firebase';
import { safeFetchJson } from '../lib/apiClient';
import { formatDate, formatDateTime, formatMoney, todayIsoDate } from '../lib/format';
import { downloadSaleReceiptPdf } from '../lib/pdfReceipt';
import {
  shouldPharmacySaleRequireApproval,
  type PharmacyGranularPermissions,
} from '../lib/pharmacyPermissions';
import {
  cancelPendingPharmacySale,
  createPharmacySale,
} from '../lib/pharmacyService';
import type {
  Customer,
  Debt,
  Employee,
  LineItem,
  PaymentMethod,
  Product,
  ProductCost,
  Sale,
  SaleFinancial,
  SaleReceiptVersion,
  Tenant,
  TenantSettings,
} from '../types/erp';

interface PharmacyPosViewProps {
  tenant: Tenant;
  settings: TenantSettings | null;
  products: Product[];
  productCosts: Record<string, ProductCost>;
  customers: Customer[];
  sales: Sale[];
  debts?: Debt[];
  saleFinancials?: SaleFinancial[];
  canWrite: boolean;
  isOwner: boolean;
  canDiscount?: boolean;
  readOnlyReason?: string;
  employeeRecord?: Employee | null;
  employees?: Employee[];
  pharmacyPermissions?: PharmacyGranularPermissions;
  onRefresh: () => Promise<void>;
}

interface PosCartItem {
  product: Product;
  quantity: number;
  unitPrice: number;
}

function isProductExpired(expiryDate?: string): boolean {
  if (!expiryDate) return false;
  const d = new Date(expiryDate);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d.getTime() < today.getTime();
}

function isNearExpiry(expiryDate?: string): boolean {
  if (!expiryDate) return false;
  const d = new Date(expiryDate);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  return diffDays >= 0 && diffDays <= 90;
}

export function PharmacyPosView({
  tenant,
  settings,
  products,
  productCosts,
  customers,
  sales,
  debts = [],
  saleFinancials = [],
  canWrite,
  isOwner,
  canDiscount = false,
  readOnlyReason,
  employeeRecord = null,
  employees = [],
  pharmacyPermissions,
  onRefresh,
}: PharmacyPosViewProps) {
  const [activeTab, setActiveTab] = useState<'pos' | 'recent'>('pos');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [recentSearch, setRecentSearch] = useState('');

  // Office POS Shared Counter Mode state (optional restricted POS mode)
  const [officePosUnlocked, setOfficePosUnlocked] = useState(false);
  const [showOfficePosModal, setShowOfficePosModal] = useState(false);
  const [officePasswordInput, setOfficePasswordInput] = useState('');
  const [officeVerifying, setOfficeVerifying] = useState(false);
  const [posOperatorId, setPosOperatorId] = useState('');
  const [posOperatorName, setPosOperatorName] = useState('');

  // Cart state
  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [showCustomerPanel, setShowCustomerPanel] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [discountInput, setDiscountInput] = useState('0');
  const [amountTenderedInput, setAmountTenderedInput] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Feedback, Receipt Modal & Full Sale Editor
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [selectedReceiptVersion, setSelectedReceiptVersion] = useState<number | null>(null);
  const [editModalSale, setEditModalSale] = useState<Sale | null>(null);
  const [paperWidth, setPaperWidth] = useState<'80mm' | '58mm'>('80mm');
  const receiptRef = useRef<HTMLDivElement | null>(null);

  const allowDiscount =
    !officePosUnlocked &&
    (isOwner || canDiscount || Boolean(pharmacyPermissions?.manageFinancialRecords));
  const willRequireApproval = useMemo(
    () =>
      shouldPharmacySaleRequireApproval({
        isOwnerOrAdmin: isOwner && !officePosUnlocked,
        officePosMode: officePosUnlocked,
        employee: employeeRecord,
        approvalSettings: settings?.pharmacyApprovalSettings,
        customRoles: settings?.pharmacyCustomRoles,
      }),
    [isOwner, officePosUnlocked, employeeRecord, settings?.pharmacyApprovalSettings, settings?.pharmacyCustomRoles]
  );

  const handleVerifyOfficePos = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user || !officePasswordInput.trim()) return;
    setOfficeVerifying(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await safeFetchJson<{ verified?: boolean; error?: string }>(
        '/api/pharmacy/office-pos/verify',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            tenantId: tenant.id,
            password: officePasswordInput,
          }),
        }
      );
      if (!res.ok || !res.data?.verified) {
        setBanner({ type: 'error', text: res.error || res.data?.error || 'Invalid Office POS password.' });
        return;
      }
      setOfficePosUnlocked(true);
      setShowOfficePosModal(false);
      setOfficePasswordInput('');
      setBanner({
        type: 'success',
        text: 'Restricted Office POS mode active. Identify the serving employee before recording each sale.',
      });
    } finally {
      setOfficeVerifying(false);
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.genericName || '').toLowerCase().includes(q) ||
          (p.brandName || '').toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Prioritize in-stock non-expired medicines first
        const aAvail = a.stockQuantity > 0 && !isProductExpired(a.expiryDate) ? 0 : 1;
        const bAvail = b.stockQuantity > 0 && !isProductExpired(b.expiryDate) ? 0 : 1;
        if (aAvail !== bAvail) return aAvail - bAvail;
        return a.name.localeCompare(b.name);
      });
  }, [products, search, categoryFilter]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    [cart]
  );

  const appliedDiscount = useMemo(() => {
    if (!allowDiscount) return 0;
    const val = Math.max(0, Number(discountInput) || 0);
    return Math.min(cartSubtotal, val);
  }, [allowDiscount, discountInput, cartSubtotal]);

  const netTotal = Math.max(0, cartSubtotal - appliedDiscount);

  const parsedTendered = useMemo(() => {
    if (paymentMethod === 'credit') {
      return Math.max(0, Number(amountTenderedInput) || 0);
    }
    if (!amountTenderedInput.trim()) return netTotal;
    return Math.max(0, Number(amountTenderedInput) || 0);
  }, [amountTenderedInput, netTotal, paymentMethod]);

  const changeDue = paymentMethod === 'credit' ? 0 : Math.max(0, parsedTendered - netTotal);
  const amountPaidForSale = paymentMethod === 'credit' ? Math.min(netTotal, parsedTendered) : Math.min(netTotal, parsedTendered);
  const balanceDue = Math.max(0, netTotal - amountPaidForSale);

  const addToCart = (product: Product) => {
    setBanner(null);
    if (isProductExpired(product.expiryDate)) {
      setBanner({
        type: 'error',
        text: `"${product.name}" is expired (${product.expiryDate}) and cannot be dispensed at POS.`,
      });
      return;
    }
    if (product.stockQuantity <= 0) {
      setBanner({
        type: 'error',
        text: `"${product.name}" is out of stock (0 available). Receive stock or log in Pre-Order Book.`,
      });
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id);
      if (idx >= 0) {
        const existing = prev[idx];
        if (existing.quantity + 1 > product.stockQuantity) {
          setBanner({
            type: 'error',
            text: `Maximum available stock for "${product.name}" is ${product.stockQuantity} ${product.unit}.`,
          });
          return prev;
        }
        const next = [...prev];
        next[idx] = { ...existing, quantity: existing.quantity + 1 };
        return next;
      }
      return [...prev, { product, quantity: 1, unitPrice: product.sellingPrice }];
    });
  };

  const updateCartQty = (productId: string, nextQty: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item;
          const clamped = Math.max(0, Math.min(item.product.stockQuantity, Math.floor(nextQty)));
          return { ...item, quantity: clamped };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const updateCartPrice = (productId: string, nextPrice: number) => {
    if (!isOwner) return;
    setCart((prev) =>
      prev.map((item) =>
        item.product.id === productId
          ? { ...item, unitPrice: Math.max(0, Number(nextPrice) || 0) }
          : item
      )
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const clearCart = () => {
    setCart([]);
    setDiscountInput('0');
    setAmountTenderedInput('');
    setNotes('');
    setWalkInName('');
    setWalkInPhone('');
    setSelectedCustomerId('');
    setShowCustomerPanel(false);
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (cart.length === 0) {
      setBanner({ type: 'error', text: 'Add at least one medicine to the cart before checkout.' });
      return;
    }

    // Strict client-side guard against expired & negative stock
    for (const item of cart) {
      if (isProductExpired(item.product.expiryDate)) {
        setBanner({ type: 'error', text: `Remove expired item "${item.product.name}" before checkout.` });
        return;
      }
      if (item.quantity > item.product.stockQuantity) {
        setBanner({
          type: 'error',
          text: `Insufficient stock for "${item.product.name}" (available: ${item.product.stockQuantity}).`,
        });
        return;
      }
    }

    if (paymentMethod !== 'credit' && amountTenderedInput.trim() && parsedTendered < netTotal) {
      setBanner({
        type: 'error',
        text: `Amount tendered (${formatMoney(parsedTendered, tenant.currency)}) is less than total (${formatMoney(netTotal, tenant.currency)}). Leave blank for exact payment or choose Credit / Partial.`,
      });
      return;
    }

    if (paymentMethod === 'credit' && balanceDue > 0 && !selectedCustomer && !walkInName.trim()) {
      setShowCustomerPanel(true);
      setBanner({
        type: 'error',
        text: 'Select a customer or enter customer name when recording a credit balance.',
      });
      return;
    }

    if (officePosUnlocked && !posOperatorName.trim()) {
      setBanner({
        type: 'error',
        text: 'Select or enter the serving employee name/ID before recording a sale in Office POS mode.',
      });
      return;
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const lineItems: LineItem[] = cart.map((item) => ({
        productId: item.product.id,
        sku: item.product.sku || '',
        name: item.product.name,
        qty: item.quantity,
        unitPrice: item.unitPrice,
        costPrice: 0,
        total: item.quantity * item.unitPrice,
      }));

      const customerNameResolved =
        selectedCustomer?.fullName || walkInName.trim() || 'Walk-in Customer';
      const customerPhoneResolved = selectedCustomer?.phone || walkInPhone.trim() || undefined;
      const saleDateVal = todayIsoDate();

      const res = await createPharmacySale({
        tenant,
        customerId: selectedCustomer?.id || '',
        customerName: customerNameResolved,
        customerPhone: customerPhoneResolved,
        items: lineItems,
        subtotal: cartSubtotal,
        discount: appliedDiscount,
        totalAmount: netTotal,
        amountPaid: amountPaidForSale,
        paymentMethod,
        notes: notes.trim(),
        saleDate: saleDateVal,
        isOwnerOrAdmin: isOwner && !officePosUnlocked,
        employee: employeeRecord,
        approvalSettings: settings?.pharmacyApprovalSettings,
        customRoles: settings?.pharmacyCustomRoles,
        productCosts: isOwner && !officePosUnlocked ? productCosts : undefined,
        officePosMode: officePosUnlocked,
        posOperatorId: officePosUnlocked ? posOperatorId || undefined : undefined,
        posOperatorName: officePosUnlocked ? posOperatorName.trim() : undefined,
      });

      const currentUser = auth.currentUser;
      const syntheticReceiptSale: Sale = {
        id: res.saleId,
        tenantId: tenant.id,
        receiptNumber: res.receiptNumber,
        customerId: selectedCustomer?.id || '',
        customerName: customerNameResolved,
        customerPhone: customerPhoneResolved,
        items: lineItems,
        subtotal: cartSubtotal,
        discount: appliedDiscount,
        totalAmount: netTotal,
        amountPaid: amountPaidForSale,
        balanceDue,
        costOfGoods: 0,
        paymentMethod,
        paymentStatus: balanceDue <= 0 ? 'paid' : amountPaidForSale > 0 ? 'partial' : 'unpaid',
        status: res.approvalStatus === 'pending_approval' ? 'pending' : 'completed',
        approvalStatus: res.approvalStatus,
        approvalRequired: res.approvalStatus === 'pending_approval',
        stockDeducted: res.approvalStatus === 'approved',
        soldByUid: currentUser?.uid || '',
        soldByName:
          (officePosUnlocked ? posOperatorName.trim() : '') ||
          currentUser?.displayName ||
          currentUser?.email ||
          'Staff',
        approvedByName:
          res.approvalStatus === 'approved'
            ? currentUser?.displayName || currentUser?.email || 'Owner'
            : undefined,
        posOperatorName: officePosUnlocked ? posOperatorName.trim() : undefined,
        officePosMode: officePosUnlocked || undefined,
        notes: notes.trim(),
        saleDate: saleDateVal,
        createdAt: { toDate: () => new Date() } as Sale['createdAt'],
        updatedAt: { toDate: () => new Date() } as Sale['updatedAt'],
      };

      clearCart();
      setReceiptSale(syntheticReceiptSale);
      setBanner({
        type: 'success',
        text:
          res.approvalStatus === 'pending_approval'
            ? `Sale ${res.receiptNumber} submitted as PENDING APPROVAL. Inventory will be deducted once approved.`
            : `Sale ${res.receiptNumber} approved & completed. Stock and profit updated.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to complete checkout.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const recentSalesFiltered = useMemo(() => {
    const q = recentSearch.trim().toLowerCase();
    return sales
      .filter((s) => {
        if (!q) return true;
        return (
          (s.receiptNumber || '').toLowerCase().includes(q) ||
          (s.originalReceiptNumber || '').toLowerCase().includes(q) ||
          (s.id || '').toLowerCase().includes(q) ||
          (s.customerName || 'Walk-in Customer').toLowerCase().includes(q) ||
          (s.customerPhone || '').toLowerCase().includes(q) ||
          (s.soldByName || '').toLowerCase().includes(q) ||
          (s.posOperatorName || '').toLowerCase().includes(q) ||
          (s.items || []).some((i) => (i.name || '').toLowerCase().includes(q))
        );
      })
      .slice(0, 60);
  }, [sales, recentSearch]);

  const buildThermalData = (
    sale: Sale,
    versionOverride?: SaleReceiptVersion | null
  ): ThermalReceiptData => {
    const effVersion = versionOverride?.version ?? sale.receiptVersion ?? 1;
    const effStatus: 'current' | 'superseded' = versionOverride?.status || 'current';
    return {
      receiptNumber: versionOverride?.receiptNumber || sale.receiptNumber,
      originalReceiptNumber: sale.originalReceiptNumber || sale.receiptNumber,
      receiptVersion: effVersion,
      versionStatus: effStatus,
      editedByName:
        versionOverride && versionOverride.version > 1
          ? versionOverride.issuedByName
          : sale.lastEditedBy,
      editedAtIso:
        versionOverride && versionOverride.version > 1
          ? versionOverride.issuedAtIso
          : sale.lastEditedAtIso,
      editReason: versionOverride?.editReason || sale.lastEditedReason,
      transactionId: sale.id,
      approvalStatus:
        sale.approvalStatus || (sale.status === 'cancelled' ? 'cancelled' : 'approved'),
      approvedByName: sale.approvedByName,
      rejectionReason: sale.rejectionReason,
      refundAmount: sale.refundAmount,
      dateTime: formatDateTime(sale.createdAt || sale.saleDate),
      businessName: settings?.senderDisplayName || tenant.name,
      businessTagline: tenant.tagline || 'Licensed Retail Pharmacy',
      businessPhone: tenant.phone,
      businessAddress: tenant.address,
      businessEmail: tenant.email,
      businessLogoUrl: tenant.logoUrl,
      currency: tenant.currency,
      customerName: versionOverride?.customerName || sale.customerName || 'Walk-in Customer',
      customerPhone: versionOverride?.customerPhone || sale.customerPhone,
      customerAddress: sale.customerLocation,
      cashierName: sale.posOperatorName || sale.soldByName,
      paymentMethod: versionOverride?.paymentMethod || sale.paymentMethod,
      items: (versionOverride?.items || sale.items || []).map((i) => ({
        name: i.name,
        qty: i.qty,
        unitPrice: i.unitPrice,
        total: i.total,
      })),
      itemsDescription: versionOverride?.itemsDescription ?? sale.itemsDescription,
      subtotal: versionOverride?.subtotal ?? sale.subtotal,
      discount: versionOverride?.discount ?? sale.discount,
      vatEnabled: versionOverride?.vatEnabled ?? sale.vatEnabled,
      vatMode: versionOverride?.vatMode ?? sale.vatMode,
      vatRate: versionOverride?.vatRate ?? sale.vatRate,
      vatAmount: versionOverride?.vatAmount ?? sale.vatAmount,
      totalAmount: versionOverride?.totalAmount ?? sale.totalAmount,
      amountPaid: versionOverride?.amountPaid ?? sale.amountPaid,
      balanceDue: versionOverride?.balanceDue ?? sale.balanceDue,
      notes: versionOverride?.notes ?? sale.notes,
      footerMessage: settings?.receiptFooter || 'Thank you for choosing our pharmacy.',
    };
  };

  return (
    <div className="space-y-5 animate-erp-in">
      <ErpPageHero
        eyebrow="PHARMACY POINT OF SALE"
        title="Pharmacy POS"
        subtitle="Fast retail counter checkout with automatic stock deduction, expiry protection, and standardized thermal receipts."
        icon={<ShoppingCart className="w-4 h-4 text-white" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {settings?.pharmacyOfficePosEnabled && (
              officePosUnlocked ? (
                <button
                  type="button"
                  onClick={() => {
                    setOfficePosUnlocked(false);
                    setPosOperatorId('');
                    setPosOperatorName('');
                  }}
                  className="erp-btn-hero-secondary"
                >
                  <Lock className="w-4 h-4" />
                  Exit Office POS
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowOfficePosModal(true)}
                  className="erp-btn-hero-secondary"
                >
                  <KeyRound className="w-4 h-4" />
                  Office POS Mode
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className={activeTab === 'pos' ? 'erp-btn-hero-primary' : 'erp-btn-hero-secondary'}
            >
              <ShoppingCart className="w-4 h-4" />
              Point of Sale
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('recent')}
              className={activeTab === 'recent' ? 'erp-btn-hero-primary' : 'erp-btn-hero-secondary'}
            >
              <History className="w-4 h-4" />
              Recent & Pending ({sales.length})
            </button>
          </div>
        }
      />

      {/* Approval Workflow / Office POS Status Banner */}
      <div
        className={`px-4 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
          officePosUnlocked
            ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-300 text-indigo-900 dark:text-indigo-200'
            : willRequireApproval
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 text-amber-900 dark:text-amber-200'
              : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 text-emerald-900 dark:text-emerald-200'
        }`}
      >
        <div className="flex items-center gap-2">
          {officePosUnlocked ? (
            <Unlock className="w-4 h-4 shrink-0" />
          ) : (
            <ShieldCheck className="w-4 h-4 shrink-0" />
          )}
          <span>
            {officePosUnlocked
              ? 'RESTRICTED OFFICE POS MODE — Sales always route to Pending Approval; admin/profit controls are disabled.'
              : willRequireApproval
                ? 'Approval Workflow Active: Sales submitted here enter PENDING APPROVAL. Stock is deducted only upon authorized approval.'
                : 'Auto-Approved Checkout Active: Your sales are confirmed immediately and deduct inventory atomically.'}
          </span>
        </div>
        {officePosUnlocked && (
          <div className="flex items-center gap-2">
            <span className="font-bold">Serving Staff *:</span>
            {employees.length > 0 && (
              <select
                value={posOperatorId}
                onChange={(e) => {
                  const id = e.target.value;
                  setPosOperatorId(id);
                  const found = employees.find((x) => x.userId === id || x.id === id);
                  if (found) setPosOperatorName(found.fullName);
                }}
                className="px-2 py-1 rounded-lg border border-indigo-300 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="">Select staff...</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.userId}>
                    {emp.fullName}
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              value={posOperatorName}
              onChange={(e) => setPosOperatorName(e.target.value)}
              placeholder="Employee name / ID *"
              className="px-2.5 py-1 rounded-lg border border-indigo-300 bg-white dark:bg-slate-900 text-xs w-44"
            />
          </div>
        )}
      </div>

      {!canWrite && readOnlyReason && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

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

      {activeTab === 'pos' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT: Medicine Search & Product Grid */}
          <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search medicine by name, generic, brand, SKU, or barcode..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {filteredProducts.length === 0 ? (
              <ErpEmptyState
                icon={<Package className="w-6 h-6" />}
                title="No medicines match your search"
                description="Try another name, generic, or barcode, or add new medicines in Catalogue Management."
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[68vh] overflow-y-auto pr-1">
                {filteredProducts.map((p) => {
                  const expired = isProductExpired(p.expiryDate);
                  const nearExp = !expired && isNearExpiry(p.expiryDate);
                  const outOfStock = p.stockQuantity <= 0;
                  const lowStock = !outOfStock && p.stockQuantity <= p.lowStockThreshold;
                  const inCart = cart.find((c) => c.product.id === p.id);
                  const disabled = !canWrite || expired || outOfStock;

                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => addToCart(p)}
                      className={`text-left p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
                        inCart
                          ? 'bg-sky-50/70 dark:bg-sky-950/30 border-[#132B67] dark:border-sky-500 ring-1 ring-[#132B67]/20'
                          : disabled
                            ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-60 cursor-not-allowed'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-[#132B67] dark:hover:border-sky-500 hover:shadow-xs'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                            {p.name}
                          </span>
                          {inCart && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#132B67] text-white rounded-md shrink-0 font-mono-num">
                              ×{inCart.quantity}
                            </span>
                          )}
                        </div>
                        {(p.genericName || p.strength) && (
                          <div className="text-[11px] text-slate-500 truncate">
                            {[p.genericName, p.strength].filter(Boolean).join(' · ')}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="text-[10px] font-mono-num text-slate-400">{p.sku}</span>
                          {expired && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase rounded bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                              Expired
                            </span>
                          )}
                          {nearExp && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              Exp {p.expiryDate}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-end justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="font-mono-num font-extrabold text-sm text-[#0F2557] dark:text-sky-300">
                          {formatMoney(p.sellingPrice, tenant.currency)}
                        </div>
                        <span
                          className={`text-[10px] font-bold font-mono-num px-1.5 py-0.5 rounded ${
                            outOfStock
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                              : lowStock
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {p.stockQuantity} {p.unit}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT: Checkout Cart */}
          <form
            onSubmit={handleCheckout}
            className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Current Cart ({cart.reduce((s, i) => s + i.quantity, 0)} items)
                </h3>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={clearCart}
                  className="text-xs font-semibold text-rose-600 hover:underline"
                >
                  Clear Cart
                </button>
              )}
            </div>

            {/* Cart Items List */}
            {cart.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                Click any in-stock medicine on the left to add it to the POS cart.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div
                    key={item.product.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {item.product.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Stock: {item.product.stockQuantity} {item.product.unit}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFromCart(item.product.id)}
                        className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      {/* Quantity Stepper */}
                      <div className="inline-flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product.id, item.quantity - 1)}
                          className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={item.product.stockQuantity}
                          value={item.quantity}
                          onChange={(e) => updateCartQty(item.product.id, Number(e.target.value))}
                          className="w-11 text-center text-xs font-mono-num font-bold bg-transparent outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product.id, item.quantity + 1)}
                          disabled={item.quantity >= item.product.stockQuantity}
                          className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded disabled:opacity-30"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Unit Price — Owner editable only */}
                      <div className="flex items-center gap-1">
                        {isOwner ? (
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={item.unitPrice}
                            onChange={(e) => updateCartPrice(item.product.id, Number(e.target.value))}
                            title="Unit price (Owner editable)"
                            className="w-24 px-2 py-1 text-right text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                          />
                        ) : (
                          <span
                            title="Unit price is locked by Pharmacy Owner"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono-num text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 rounded-lg"
                          >
                            <Lock className="w-3 h-3 text-slate-400" />
                            {formatMoney(item.unitPrice, tenant.currency)}
                          </span>
                        )}
                      </div>

                      <div className="text-xs font-mono-num font-extrabold text-slate-900 dark:text-white text-right min-w-[76px]">
                        {formatMoney(item.quantity * item.unitPrice, tenant.currency)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Optional Customer Selection — Defaults to Anonymous Walk-in Sale */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <User className="w-3.5 h-3.5" />
                  Customer <span className="font-normal text-slate-400">(Optional)</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (showCustomerPanel && !selectedCustomerId && !walkInName.trim() && !walkInPhone.trim()) {
                      setShowCustomerPanel(false);
                    } else if (showCustomerPanel) {
                      setSelectedCustomerId('');
                      setWalkInName('');
                      setWalkInPhone('');
                      setShowCustomerPanel(false);
                    } else {
                      setShowCustomerPanel(true);
                    }
                  }}
                  className="text-[11px] font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
                >
                  {showCustomerPanel ? 'Use Walk-in Sale (No Customer)' : '+ Attach Customer (Optional)'}
                </button>
              </div>

              {!showCustomerPanel ? (
                <div className="px-3 py-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-between gap-2">
                  <div className="text-[11px] text-emerald-900 dark:text-emerald-200">
                    <span className="font-bold">Walk-in Sale</span> — Complete checkout immediately without entering customer name or phone.
                  </div>
                </div>
              ) : (
                <div className="space-y-2 p-2.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="">Walk-in Customer (Anonymous)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} {c.phone ? `(${c.phone})` : ''}
                      </option>
                    ))}
                  </select>
                  {!selectedCustomerId && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={walkInName}
                        onChange={(e) => setWalkInName(e.target.value)}
                        placeholder="Customer name (optional)"
                        className="px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                      <input
                        type="text"
                        value={walkInPhone}
                        onChange={(e) => setWalkInPhone(e.target.value)}
                        placeholder="Phone (optional)"
                        className="px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Payment Method & Discount */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="cash">Cash</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                  <option value="credit">Credit / Partial</option>
                </select>
              </div>
              <div>
                <label className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  <span>Discount ({tenant.currency})</span>
                  {!allowDiscount && <Lock className="w-3 h-3 text-slate-400" />}
                </label>
                <input
                  type="number"
                  min={0}
                  max={cartSubtotal}
                  disabled={!allowDiscount}
                  value={allowDiscount ? discountInput : '0'}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl disabled:opacity-50"
                />
              </div>
            </div>

            {/* Amount Tendered */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {paymentMethod === 'credit' ? 'Deposit Paid' : 'Amount Tendered'}
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={amountTenderedInput}
                  onChange={(e) => setAmountTenderedInput(e.target.value)}
                  placeholder={String(netTotal)}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Dosage / counter note"
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            {/* Totals Summary */}
            <div className="p-3.5 rounded-xl bg-slate-900 dark:bg-slate-950 text-white space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-300">
                <span>Subtotal</span>
                <span className="font-mono-num">{formatMoney(cartSubtotal, tenant.currency)}</span>
              </div>
              {appliedDiscount > 0 && (
                <div className="flex justify-between text-amber-300">
                  <span>Discount</span>
                  <span className="font-mono-num">-{formatMoney(appliedDiscount, tenant.currency)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-extrabold pt-1.5 border-t border-white/15">
                <span>TOTAL</span>
                <span className="font-mono-num text-emerald-400">
                  {formatMoney(netTotal, tenant.currency)}
                </span>
              </div>
              {changeDue > 0 && (
                <div className="flex justify-between text-sky-300 font-semibold pt-1">
                  <span>Change Due</span>
                  <span className="font-mono-num">{formatMoney(changeDue, tenant.currency)}</span>
                </div>
              )}
              {balanceDue > 0 && (
                <div className="flex justify-between text-rose-300 font-semibold pt-1">
                  <span>Credit Balance Due</span>
                  <span className="font-mono-num">{formatMoney(balanceDue, tenant.currency)}</span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!canWrite || submitting || cart.length === 0}
              className="w-full py-3 px-4 rounded-xl bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              {paymentMethod === 'cash' ? (
                <Banknote className="w-4 h-4" />
              ) : paymentMethod === 'mobile_money' ? (
                <Smartphone className="w-4 h-4" />
              ) : (
                <CreditCard className="w-4 h-4" />
              )}
              {submitting
                ? willRequireApproval
                  ? 'Submitting for Approval...'
                  : 'Completing Sale...'
                : willRequireApproval
                  ? `Submit Sale (Pending Approval) · ${formatMoney(netTotal, tenant.currency)}`
                  : `Complete & Approve Sale · ${formatMoney(netTotal, tenant.currency)}`}
            </button>
          </form>
        </div>
      ) : (
        /* RECENT SALES TAB */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Recent Pharmacy Sales ({recentSalesFiltered.length})
            </h3>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={recentSearch}
                onChange={(e) => setRecentSearch(e.target.value)}
                placeholder="Search receipt #, customer, cashier..."
                className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Receipt #</th>
                  <th className="py-3 px-3">Customer / Staff</th>
                  <th className="py-3 px-3">Approval Status</th>
                  <th className="py-3 px-3">Payment</th>
                  <th className="py-3 px-3 text-right">Total</th>
                  <th className="py-3 px-3 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recentSalesFiltered.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <ErpEmptyState
                        icon={<History className="w-6 h-6" />}
                        title="No sales recorded yet"
                        description="Submitted and approved POS checkouts will appear here with instant thermal receipt printing."
                      />
                    </td>
                  </tr>
                ) : (
                  recentSalesFiltered.map((s) => {
                    const appStatus =
                      s.approvalStatus || (s.status === 'cancelled' ? 'cancelled' : 'approved');
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-3 whitespace-nowrap font-mono-num text-xs text-slate-600 dark:text-slate-300">
                          {formatDate(s.saleDate || s.createdAt)}
                        </td>
                        <td className="py-3 px-3 font-mono-num font-bold text-[#132B67] dark:text-sky-300">
                          {s.receiptNumber}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {s.customerName || 'Walk-in Customer'}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              ({(s.items || []).length} item)
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {s.posOperatorName || s.soldByName}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${
                              appStatus === 'pending_approval'
                                ? 'bg-amber-100 text-amber-800 border-amber-300'
                                : appStatus === 'rejected'
                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                  : appStatus === 'cancelled'
                                    ? 'bg-slate-200 text-slate-700 border-slate-300'
                                    : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            }`}
                          >
                            {appStatus.replace('_', ' ')}
                          </span>
                          {s.rejectionReason && (
                            <div className="text-[10px] text-rose-600 font-medium mt-0.5 max-w-[200px]">
                              Reason: {s.rejectionReason}
                            </div>
                          )}
                          {s.correctionNote && appStatus === 'pending_approval' && (
                            <div className="text-[10px] text-amber-700 font-medium mt-0.5 max-w-[200px]">
                              Correction: {s.correctionNote}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 capitalize text-xs">
                          {(s.paymentMethod || 'cash').replace('_', ' ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-900 dark:text-white">
                          {formatMoney(s.totalAmount, tenant.currency)}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isOwner && canWrite && !officePosUnlocked && (
                              <button
                                type="button"
                                onClick={() => setEditModalSale(s)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
                                title="Edit sale & issue revised receipt"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setReceiptSale(s);
                                setSelectedReceiptVersion(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 rounded-lg"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              Receipt
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadSaleReceiptPdf(s, tenant, settings, s.customerPhone)}
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                              title="Download Thermal PDF"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            {appStatus === 'pending_approval' &&
                              (isOwner || pharmacyPermissions?.cancelPendingSales) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await cancelPendingPharmacySale(tenant.id, s.id, 'Cancelled from POS');
                                      await onRefresh();
                                    } catch (err) {
                                      setBanner({ type: 'error', text: formatUserError(err, 'Failed to cancel sale.') });
                                    }
                                  }}
                                  className="px-2 py-1 text-[10px] font-bold text-rose-600 border border-rose-200 rounded-lg hover:bg-rose-50"
                                >
                                  Cancel
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Office POS Shared Password Unlock Modal */}
      {showOfficePosModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleVerifyOfficePos}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-sm p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-[#132B67]" />
                Unlock Restricted Office POS
              </h3>
              <button type="button" onClick={() => setShowOfficePosModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Enter the shared Office POS password configured by the Pharmacy Owner. This unlocks restricted counter POS only (no profit, costs, or admin access).
            </p>
            <input
              type="password"
              required
              value={officePasswordInput}
              onChange={(e) => setOfficePasswordInput(e.target.value)}
              placeholder="Office POS Password"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowOfficePosModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={officeVerifying}
                className="px-4 py-2 rounded-xl bg-[#132B67] text-white text-xs font-bold"
              >
                {officeVerifying ? 'Verifying...' : 'Unlock POS'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Full POS-Style Sale Editor Modal (Owner / Admin) */}
      {editModalSale && isOwner && (
        <EditSaleModal
          tenant={tenant}
          sale={editModalSale}
          products={products}
          productCosts={Object.fromEntries(
            Object.entries(productCosts || {}).map(([k, v]) => [k, v.buyingPrice])
          )}
          customers={customers}
          linkedDebt={debts.find((d) => d.saleId === editModalSale.id) || null}
          saleFinancial={saleFinancials.find((sf) => sf.saleId === editModalSale.id) || null}
          isOwnerOrAdmin={isOwner}
          onClose={() => setEditModalSale(null)}
          onSaved={async (updatedSale) => {
            setEditModalSale(null);
            setReceiptSale(updatedSale);
            setSelectedReceiptVersion(null);
            setBanner({
              type: 'success',
              text: `Sale updated — Issued revised receipt ${updatedSale.receiptNumber} (v${updatedSale.receiptVersion || 2}). Prior receipt marked Superseded.`,
            });
            await onRefresh();
          }}
        />
      )}

      {/* Standardized EFD-Style Thermal Receipt Modal */}
      {receiptSale && (() => {
        const versions = Array.isArray(receiptSale.receiptVersions) ? receiptSale.receiptVersions : [];
        const activeVer =
          selectedReceiptVersion !== null
            ? versions.find((v) => v.version === selectedReceiptVersion) || null
            : null;
        const displayReceiptNo = activeVer?.receiptNumber || receiptSale.receiptNumber;
        return (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-modal-in">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Thermal Receipt · {displayReceiptNo}
                </h3>
                <p className="text-[11px] text-slate-500">EFD-Style Narrow Thermal Format</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReceiptSale(null);
                  setSelectedReceiptVersion(null);
                }}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {versions.length > 0 && (
              <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-1.5">
                {versions.map((ver) => {
                  const isSel =
                    (selectedReceiptVersion === null && ver.status === 'current') ||
                    selectedReceiptVersion === ver.version;
                  return (
                    <button
                      key={ver.version}
                      type="button"
                      onClick={() => setSelectedReceiptVersion(ver.status === 'current' ? null : ver.version)}
                      className={`px-2 py-1 rounded text-[10px] font-bold border ${
                        isSel
                          ? ver.status === 'current'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-amber-700 text-white border-amber-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      v{ver.version} ({ver.status === 'current' ? 'Latest' : 'Superseded'})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPaperWidth('80mm')}
                  className={`px-2.5 py-1 ${
                    paperWidth === '80mm'
                      ? 'bg-[#132B67] text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  80mm
                </button>
                <button
                  type="button"
                  onClick={() => setPaperWidth('58mm')}
                  className={`px-2.5 py-1 ${
                    paperWidth === '58mm'
                      ? 'bg-[#132B67] text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  58mm
                </button>
              </div>
              <div className="flex items-center gap-2">
                {isOwner && canWrite && !officePosUnlocked && (
                  <button
                    type="button"
                    onClick={() => setEditModalSale(receiptSale)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadSaleReceiptPdf(receiptSale, tenant, settings, receiptSale.customerPhone, activeVer)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    printThermalReceiptElement(
                      receiptRef.current,
                      paperWidth,
                      `Receipt ${displayReceiptNo}`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Thermal
                </button>
              </div>
            </div>

            <div className="p-5 bg-slate-100 dark:bg-slate-950 flex justify-center max-h-[65vh] overflow-y-auto">
              <ThermalReceipt
                data={buildThermalData(receiptSale, activeVer)}
                paperWidth={paperWidth}
                containerRef={receiptRef}
              />
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
