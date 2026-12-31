import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  DownloadCloud,
  Edit3,
  FileBarChart,
  ImagePlus,
  Package,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  adjustProductStock,
  createProduct,
  deleteProduct,
  updateProduct,
} from '../lib/firestoreService';
import { compressImageToDataUrl, formatDateTime, formatMoney, isSafeMediaUrl } from '../lib/format';
import {
  getTabasamuCatalogMissingCount,
  isTabasamuTenant,
  syncTabasamuProductCatalog,
  TABASAMU_CATALOG_SYNC_VERSION,
  TABASAMU_PRODUCT_CATALOG,
} from '../lib/tabasamuCatalog';
import { isSupplementShopTenant } from '../lib/industryModules';
import { ErpEmptyState, ErpPageHero, ErpStatCard, ErpTablePagination } from '../components/ErpUi';
import {
  getCategoriesForBusinessType,
  type Product,
  type ProductCost,
  type StockMovement,
  type Tenant,
  type TenantSettings,
} from '../types/erp';

interface InventoryViewProps {
  tenant: Tenant;
  settings?: TenantSettings | null;
  products: Product[];
  productCosts: ProductCost[];
  movements: StockMovement[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type InventoryTab = 'catalog' | 'report' | 'movements';

export const InventoryView: React.FC<InventoryViewProps> = ({
  tenant,
  settings = null,
  products,
  productCosts,
  movements,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [tab, setTab] = useState<InventoryTab>('catalog');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [catalogPage, setCatalogPage] = useState(1);
  const [reportPage, setReportPage] = useState(1);
  const [movPage, setMovPage] = useState(1);

  // Product Form Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [description, setDescription] = useState('');
  const [brandName, setBrandName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('');
  const [packaging, setPackaging] = useState('');
  const [category, setCategory] = useState<string>('Fertility Medicine');
  const [sellingPrice, setSellingPrice] = useState('');
  const [suggestedBuyingPrice, setSuggestedBuyingPrice] = useState('');
  const [buyingPrice, setBuyingPrice] = useState('');
  const [stockQuantity, setStockQuantity] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [expiryDate, setExpiryDate] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [barcode, setBarcode] = useState('');
  const [storageRequirements, setStorageRequirements] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [unit, setUnit] = useState('pack');
  const [imageUrl, setImageUrl] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [requiresPrescription, setRequiresPrescription] = useState(false);
  const [hideWhenOutOfStock, setHideWhenOutOfStock] = useState(false);
  const [defaultFollowUpIntervalDays, setDefaultFollowUpIntervalDays] = useState('');
  const [defaultFollowUpDaysInput, setDefaultFollowUpDaysInput] = useState('');
  const [defaultFollowUpRecurring, setDefaultFollowUpRecurring] = useState(false);
  const [followUpInstructions, setFollowUpInstructions] = useState('');

  // Stock Adjustment Modal
  const [adjProduct, setAdjProduct] = useState<Product | null>(null);
  const [adjType, setAdjType] = useState<'in' | 'out' | 'adjustment' | 'return'>('in');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  const [busy, setBusy] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isTabasamu = isTabasamuTenant(tenant);
  const isSupplementShop = isSupplementShopTenant(tenant);
  const missingTabasamuCount = useMemo(
    () => (isTabasamu ? getTabasamuCatalogMissingCount(products) : 0),
    [isTabasamu, products]
  );

  const handleSyncTabasamuCatalog = async () => {
    if (!canWrite || !isOwner || syncingCatalog) return;
    setSyncingCatalog(true);
    setFeedback(null);
    try {
      const res = await syncTabasamuProductCatalog(tenant, products, productCosts, isOwner);
      try {
        localStorage.setItem(`ferticare_tabasamu_catalog_${TABASAMU_CATALOG_SYNC_VERSION}_${tenant.id}`, 'done');
      } catch {
        // ignore storage restrictions
      }
      await onRefresh();
      setFeedback({
        type: res.failedCount > 0 ? 'err' : 'ok',
        text: `TABASAMU Product Catalog synced: ${res.createdCount} added, ${res.skippedCount} already present${res.costBackfilledCount > 0 ? `, ${res.costBackfilledCount} buying prices updated` : ''}${res.failedCount > 0 ? `, ${res.failedCount} failed` : ''}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to sync product catalog.',
      });
    } finally {
      setSyncingCatalog(false);
    }
  };

  const availableCategories = useMemo(() => {
    const preset = getCategoriesForBusinessType(tenant.businessType);
    const set = new Set<string>(preset);
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [tenant.businessType, products]);

  const costMap = useMemo(() => {
    const m: Record<string, ProductCost> = {};
    for (const c of productCosts) m[c.productId] = c;
    return m;
  }, [productCosts]);

  const getBuyPrice = (p: Product): number => {
    if (!isOwner) return 0;
    return costMap[p.id]?.buyingPrice ?? p.purchasePrice ?? 0;
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.brandName || '').toLowerCase().includes(q) ||
          (p.genericName || '').toLowerCase().includes(q) ||
          (p.batchNumber || '').toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q) ||
          (p.manufacturer || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [products, search, categoryFilter]);

  const paginatedCatalog = useMemo(() => {
    const start = (catalogPage - 1) * 16;
    return filtered.slice(start, start + 16);
  }, [filtered, catalogPage]);

  const paginatedReport = useMemo(() => {
    const start = (reportPage - 1) * 20;
    return products.slice(start, start + 20);
  }, [products, reportPage]);

  const paginatedMovements = useMemo(() => {
    const start = (movPage - 1) * 20;
    return movements.slice(start, start + 20);
  }, [movements, movPage]);

  const stockStats = useMemo(() => {
    const totalUnits = products.reduce((a, p) => a + p.stockQuantity, 0);
    const lowCount = products.filter((p) => p.stockQuantity <= p.lowStockThreshold).length;
    const outCount = products.filter((p) => p.stockQuantity <= 0).length;
    const totalSellingValue = products.reduce((a, p) => a + p.sellingPrice * p.stockQuantity, 0);
    const totalBuyingValue = isOwner
      ? products.reduce((a, p) => a + getBuyPrice(p) * p.stockQuantity, 0)
      : 0;
    return { totalUnits, lowCount, outCount, totalSellingValue, totalBuyingValue };
  }, [products, costMap, isOwner]);

  const expiryAlerts = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const expired: Product[] = [];
    const expiringSoon: Array<{ product: Product; daysLeft: number }> = [];
    for (const p of products) {
      if (!p.expiryDate || p.stockQuantity <= 0) continue;
      const d = new Date(`${p.expiryDate}T00:00:00`);
      if (Number.isNaN(d.getTime())) continue;
      const daysLeft = Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft < 0) expired.push(p);
      else if (daysLeft <= 90) expiringSoon.push({ product: p, daysLeft });
    }
    expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);
    return { expired, expiringSoon };
  }, [products]);

  const openAddModal = () => {
    setEditing(null);
    setName('');
    setSku('');
    setDescription('');
    setBrandName('');
    setGenericName('');
    setStrength('');
    setDosageForm('');
    setPackaging('');
    setCategory(availableCategories[0] || 'Other');
    setSellingPrice('');
    setSuggestedBuyingPrice('');
    setBuyingPrice('');
    setStockQuantity('0');
    setLowStockThreshold('5');
    setExpiryDate('');
    setBatchNumber('');
    setManufacturer('');
    setBarcode('');
    setStorageRequirements('');
    setSupplierName('');
    setUnit('pack');
    setImageUrl('');
    setIsPublic(true);
    setRequiresPrescription(false);
    setHideWhenOutOfStock(false);
    setDefaultFollowUpIntervalDays('');
    setDefaultFollowUpDaysInput('');
    setDefaultFollowUpRecurring(false);
    setFollowUpInstructions('');
    setModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditing(p);
    setName(p.name);
    setSku(p.sku);
    setDescription(p.description || '');
    setBrandName(p.brandName || '');
    setGenericName(p.genericName || '');
    setStrength(p.strength || '');
    setDosageForm(p.dosageForm || '');
    setPackaging(p.packaging || '');
    setCategory(p.category || 'Other');
    setSellingPrice(String(p.sellingPrice));
    if (isOwner) {
      const c = costMap[p.id];
      setBuyingPrice(String(c?.buyingPrice ?? p.purchasePrice ?? 0));
      setSuggestedBuyingPrice(String(c?.suggestedBuyingPrice ?? c?.buyingPrice ?? p.purchasePrice ?? 0));
    } else {
      setBuyingPrice('0');
      setSuggestedBuyingPrice('0');
    }
    setStockQuantity(String(p.stockQuantity));
    setLowStockThreshold(String(p.lowStockThreshold));
    setExpiryDate(p.expiryDate || '');
    setBatchNumber(p.batchNumber || '');
    setManufacturer(p.manufacturer || '');
    setBarcode(p.barcode || '');
    setStorageRequirements(p.storageRequirements || '');
    setSupplierName(p.supplierName || '');
    setUnit(p.unit || 'pack');
    setImageUrl(p.imageUrl || '');
    setIsPublic(Boolean(p.isPublic));
    setRequiresPrescription(Boolean(p.requiresPrescription));
    setHideWhenOutOfStock(Boolean(p.hideWhenOutOfStock));
    setDefaultFollowUpIntervalDays(
      p.defaultFollowUpIntervalDays ? String(p.defaultFollowUpIntervalDays) : ''
    );
    setDefaultFollowUpDaysInput(
      Array.isArray(p.defaultFollowUpDays) && p.defaultFollowUpDays.length > 0
        ? p.defaultFollowUpDays.join(', ')
        : ''
    );
    setDefaultFollowUpRecurring(Boolean(p.defaultFollowUpRecurring));
    setFollowUpInstructions(p.followUpInstructions || '');
    setModalOpen(true);
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 700, 0.78);
      setImageUrl(dataUrl);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to process image.' });
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !name.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const payload = {
        sku: sku.trim() || `MED-${Date.now().toString().slice(-5)}`,
        name: name.trim(),
        brandName: brandName.trim(),
        genericName: genericName.trim(),
        strength: strength.trim(),
        dosageForm: dosageForm.trim(),
        packaging: packaging.trim(),
        category,
        description: description.trim(),
        imageUrl,
        purchasePrice: isOwner ? Math.max(0, Number(buyingPrice) || 0) : 0,
        suggestedBuyingPrice: isOwner ? Math.max(0, Number(suggestedBuyingPrice) || Number(buyingPrice) || 0) : 0,
        sellingPrice: Math.max(0, Number(sellingPrice) || 0),
        stockQuantity: Math.max(0, Number(stockQuantity) || 0),
        lowStockThreshold: Math.max(0, Number(lowStockThreshold) || 0),
        expiryDate,
        batchNumber: batchNumber.trim(),
        manufacturer: manufacturer.trim(),
        barcode: barcode.trim(),
        storageRequirements: storageRequirements.trim(),
        supplierName: supplierName.trim(),
        unit: unit.trim() || 'pack',
        isPublic,
        requiresPrescription,
        hideWhenOutOfStock,
        showOutOfStock: false,
        ...(isSupplementShop
          ? {
              defaultFollowUpIntervalDays: defaultFollowUpIntervalDays.trim()
                ? Math.max(0, Math.min(180, Math.round(Number(defaultFollowUpIntervalDays) || 0)))
                : undefined,
              defaultFollowUpDays: defaultFollowUpDaysInput.trim()
                ? Array.from(
                    new Set(
                      defaultFollowUpDaysInput
                        .split(/[,\s]+/)
                        .map((s) => Math.round(Number(s.trim())))
                        .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)
                    )
                  )
                    .sort((a, b) => a - b)
                    .slice(0, 12)
                : undefined,
              defaultFollowUpRecurring,
              followUpInstructions: followUpInstructions.trim() || undefined,
            }
          : {}),
      };
      const tenantMeta = { id: tenant.id, name: tenant.name, currency: tenant.currency };
      if (editing) {
        await updateProduct(tenant.id, editing.id, payload, {
          isOwnerOrAdmin: isOwner,
          existingPurchasePrice: editing.purchasePrice,
          tenantMeta,
        });
        setFeedback({ type: 'ok', text: `Updated "${payload.name}" successfully.` });
      } else {
        await createProduct(tenant.id, payload, { isOwnerOrAdmin: isOwner, tenantMeta });
        setFeedback({ type: 'ok', text: `Added "${payload.name}" to catalog.` });
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save product.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (p: Product) => {
    if (!canWrite) return;
    setBusy(true);
    try {
      await deleteProduct(tenant.id, p.id, isOwner);
      setFeedback({ type: 'ok', text: `Deleted "${p.name}".` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Delete failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjProduct || !canWrite) return;
    setBusy(true);
    try {
      await adjustProductStock(
        tenant.id,
        adjProduct,
        {
          type: adjType,
          quantity: Math.max(0, Number(adjQty) || 0),
          reason: adjReason.trim() || 'Manual stock adjustment',
        },
        { id: tenant.id, name: tenant.name, currency: tenant.currency }
      );
      setAdjProduct(null);
      setAdjQty('1');
      setAdjReason('');
      setFeedback({ type: 'ok', text: `Updated stock for "${adjProduct.name}".` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Stock adjustment failed.' });
    } finally {
      setBusy(false);
    }
  };

  const computedUnitProfit = Math.max(0, Number(sellingPrice) || 0) - Math.max(0, Number(buyingPrice) || 0);

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="INVENTORY & CATALOG"
        title="Products & Stock"
        subtitle="Manage pharmacy catalog, medicine metadata, marketplace visibility, and stock movements."
        icon={<Package className="w-4 h-4 text-white" />}
        actions={
          <>
            {isTabasamu && isOwner && canWrite && missingTabasamuCount > 0 && (
              <button
                type="button"
                disabled={syncingCatalog}
                onClick={handleSyncTabasamuCatalog}
                className="erp-btn-hero-secondary"
              >
                <DownloadCloud className="w-4 h-4" />
                {syncingCatalog
                  ? 'Loading Catalog...'
                  : `Load ${missingTabasamuCount}/${TABASAMU_PRODUCT_CATALOG.length} Catalog Items`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab(tab === 'report' ? 'catalog' : 'report')}
              className="erp-btn-hero-secondary"
            >
              <FileBarChart className="w-4 h-4" />
              {tab === 'report' ? 'Back to Products' : 'Stock Report'}
            </button>
            {canWrite && (
              <button type="button" onClick={openAddModal} className="erp-btn-hero-primary">
                <Plus className="w-4 h-4" />
                Add Product
              </button>
            )}
          </>
        }
      />

      {/* Top Inventory KPI Strip */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isOwner ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}>
        <ErpStatCard
          featured
          label="RETAIL STOCK VALUE"
          value={formatMoney(stockStats.totalSellingValue, cur)}
          sub={`${products.length} products • ${stockStats.totalUnits.toLocaleString()} units`}
          icon={<Package className="w-5 h-5" />}
        />
        <ErpStatCard
          label="TOTAL UNITS IN STOCK"
          value={stockStats.totalUnits.toLocaleString()}
          sub="Across all catalog categories"
          icon={<ArrowDownUp className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="LOW / OUT OF STOCK"
          value={`${stockStats.lowCount} low · ${stockStats.outCount} out`}
          sub="Items needing restock attention"
          icon={<FileBarChart className="w-5 h-5" />}
          tone="amber"
        />
        {isOwner && (
          <ErpStatCard
            label="COST VALUATION (ADMIN)"
            value={formatMoney(stockStats.totalBuyingValue, cur)}
            sub="Total buying cost × stock on hand"
            icon={<ShieldCheck className="w-5 h-5" />}
            tone="emerald"
          />
        )}
      </div>

      {!canWrite && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {(expiryAlerts.expired.length > 0 || expiryAlerts.expiringSoon.length > 0) && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/25 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Batch &amp; Expiry Safety Alert:{' '}
                {expiryAlerts.expired.length > 0 && (
                  <span>{expiryAlerts.expired.length} expired item(s) blocked from dispensing</span>
                )}
                {expiryAlerts.expired.length > 0 && expiryAlerts.expiringSoon.length > 0 && ' · '}
                {expiryAlerts.expiringSoon.length > 0 && (
                  <span>{expiryAlerts.expiringSoon.length} expiring within 90 days</span>
                )}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {expiryAlerts.expired.slice(0, 6).map((p) => (
              <div
                key={`exp-${p.id}`}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 text-[11px]"
              >
                <span className="font-bold text-rose-700 dark:text-rose-300">EXPIRED</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                {p.batchNumber && <span className="font-mono text-slate-500">#{p.batchNumber}</span>}
                <span className="text-rose-600 font-mono">{p.expiryDate}</span>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => {
                      setAdjProduct(p);
                      setAdjType('out');
                      setAdjQty(String(p.stockQuantity));
                      setAdjReason(`Expired batch write-off (${p.expiryDate})`);
                    }}
                    className="ml-1 px-2 py-0.5 rounded bg-rose-600 text-white font-semibold hover:bg-rose-700"
                  >
                    Write-off
                  </button>
                )}
              </div>
            ))}
            {expiryAlerts.expiringSoon.slice(0, 4).map(({ product: p, daysLeft }) => (
              <div
                key={`soon-${p.id}`}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 text-[11px]"
              >
                <span className="font-bold text-amber-700 dark:text-amber-300">{daysLeft}d</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                {p.batchNumber && <span className="font-mono text-slate-500">#{p.batchNumber}</span>}
                <span className="text-amber-700 dark:text-amber-300 font-mono">{p.expiryDate}</span>
              </div>
            ))}
          </div>
        </div>
      )}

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

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['catalog', `Product Catalog (${products.length})`],
            ['report', 'Stock Report'],
            ['movements', `Stock Movements (${movements.length})`],
          ] as Array<[InventoryTab, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
              tab === k
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'catalog' && (
        <>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCatalogPage(1);
                }}
                placeholder="Search medicine name, brand, generic, or SKU..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setCatalogPage(1);
              }}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Categories</option>
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
              <ErpEmptyState
                icon={<Package className="w-6 h-6" />}
                title="No products found"
                description="Add your medicines and retail items to start selling and publishing to the marketplace."
              />
            </div>
          ) : (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {paginatedCatalog.map((p) => {
                const buyPrice = getBuyPrice(p);
                const unitProfit = p.sellingPrice - buyPrice;
                const isLow = p.stockQuantity <= p.lowStockThreshold;
                return (
                  <div
                    key={p.id}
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
                        <Package className="w-10 h-10 text-slate-300 dark:text-slate-600" />
                      )}
                      {p.requiresPrescription && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 text-[10px] font-bold bg-purple-700 text-white rounded-md shadow-xs">
                          Rx Only
                        </span>
                      )}
                      {p.isPublic && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 text-[10px] font-semibold bg-[#0F2557]/90 text-white rounded-md shadow-xs">
                          Shop Listed
                        </span>
                      )}
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                          {p.category}
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 mt-0.5">
                          {p.name}
                        </h3>
                        {(p.brandName || p.genericName || p.strength) && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {[p.brandName, p.genericName, p.strength, p.dosageForm].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-1.5 min-h-[2rem]">
                          {p.description?.trim() ? p.description : 'No description yet.'}
                        </p>
                      </div>

                      <div className="space-y-1 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Selling Price</span>
                          <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                            {formatMoney(p.sellingPrice, cur)}
                          </span>
                        </div>
                        {isOwner && (
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-500">Buy / Unit Profit</span>
                            <span className="font-mono-num text-emerald-700 dark:text-emerald-400 font-semibold">
                              Buy {formatMoney(buyPrice, cur)} (+{formatMoney(unitProfit, cur)})
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Stock on Hand</span>
                          <span
                            className={`font-mono-num font-semibold ${
                              p.stockQuantity <= 0
                                ? 'text-slate-500 dark:text-slate-400'
                                : isLow
                                  ? 'text-amber-600'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {p.stockQuantity} {p.unit}
                          </span>
                        </div>
                      </div>

                      {canWrite && (
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setAdjProduct(p)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-400 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 rounded-lg"
                          >
                            <ArrowDownUp className="w-3.5 h-3.5" />
                            Stock
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(p)}
                            disabled={busy}
                            aria-label="Delete product"
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <ErpTablePagination
                totalItems={filtered.length}
                currentPage={catalogPage}
                pageSize={16}
                onPageChange={setCatalogPage}
              />
            </div>
            </>
          )}
        </>
      )}

      {tab === 'report' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Stock</th>
                    <th className="px-4 py-3 text-right">Sell Price</th>
                    {isOwner && <th className="px-4 py-3 text-right">Buy Price</th>}
                    {isOwner && <th className="px-4 py-3 text-right">Cost Value</th>}
                    <th className="px-4 py-3 text-right">Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedReport.map((p) => {
                    const buy = getBuyPrice(p);
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">
                          {p.name}
                          <div className="text-[11px] text-slate-400 font-mono-num">{p.sku}</div>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{p.category}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-semibold">
                          {p.stockQuantity} {p.unit}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num">{formatMoney(p.sellingPrice, cur)}</td>
                        {isOwner && (
                          <td className="px-4 py-2.5 text-right font-mono-num">{formatMoney(buy, cur)}</td>
                        )}
                        {isOwner && (
                          <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(buy * p.stockQuantity, cur)}
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-right font-mono-num text-xs text-slate-500">
                          {p.expiryDate || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ErpTablePagination
              totalItems={products.length}
              currentPage={reportPage}
              pageSize={20}
              onPageChange={setReportPage}
            />
          </div>
        </div>
      )}

      {tab === 'movements' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
          {movements.length === 0 ? (
            <ErpEmptyState
              icon={<ArrowDownUp className="w-6 h-6" />}
              title="No stock movements logged yet"
              description="Every sale, restock, return, and manual stock adjustment is tracked automatically here."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-left text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">When</th>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3 text-right">Change</th>
                      <th className="px-4 py-3 text-right">New Stock</th>
                      <th className="px-4 py-3">Reason</th>
                      <th className="px-4 py-3">By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedMovements.map((m) => (
                      <tr key={m.id}>
                        <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{m.productName}</td>
                        <td className="px-4 py-2.5 text-xs uppercase font-semibold text-slate-600 dark:text-slate-300">{m.type}</td>
                        <td className={`px-4 py-2.5 text-right font-mono-num font-bold ${m.quantityChange >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{m.newStock}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">{m.reason}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{m.performedByName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ErpTablePagination
              totalItems={movements.length}
              currentPage={movPage}
              pageSize={20}
              onPageChange={setMovPage}
            />
            </>
          )}
        </div>
      )}

      {/* ADD / EDIT PRODUCT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Product' : 'Add Product'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-5 space-y-4">
              {/* Product Image Upload — uncropped full-frame live preview */}
              <div className="flex items-center gap-4">
                <div className="w-24 h-24 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-center p-1.5 overflow-hidden shrink-0">
                  {imageUrl && isSafeMediaUrl(imageUrl) ? (
                    <img
                      src={imageUrl}
                      alt="Product preview"
                      className="max-w-full max-h-full w-auto h-auto object-contain rounded-md"
                    />
                  ) : (
                    <ImagePlus className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Product Picture (Full Uncropped Display)
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Product photos are shown in full aspect ratio so labels and bottles are never cut off.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <label className="cursor-pointer px-3 py-1.5 text-xs font-semibold text-[#132B67] dark:text-sky-400 bg-sky-50 dark:bg-sky-950/40 rounded-lg hover:bg-sky-100">
                      {imageUrl ? 'Replace image' : 'Upload image'}
                      <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
                    </label>
                    {imageUrl && (
                      <button
                        type="button"
                        onClick={() => setImageUrl('')}
                        className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                      >
                        Remove image
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. FertiPlus Women Formula 60 Caps"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Brand Name
                  </label>
                  <input
                    type="text"
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    placeholder="e.g. Vitabiotics"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Generic Name
                  </label>
                  <input
                    type="text"
                    value={genericName}
                    onChange={(e) => setGenericName(e.target.value)}
                    placeholder="e.g. Clomiphene Citrate / Folic Acid"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Strength
                  </label>
                  <input
                    type="text"
                    value={strength}
                    onChange={(e) => setStrength(e.target.value)}
                    placeholder="e.g. 50mg / 400mcg"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Dosage Form
                  </label>
                  <input
                    type="text"
                    value={dosageForm}
                    onChange={(e) => setDosageForm(e.target.value)}
                    placeholder="e.g. Tablets, Capsules, Syrup"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Packaging
                  </label>
                  <input
                    type="text"
                    value={packaging}
                    onChange={(e) => setPackaging(e.target.value)}
                    placeholder="e.g. Box of 30 tablets"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Category (choose or type custom)
                  </label>
                  <input
                    type="text"
                    list="erp-product-category-options"
                    required
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="e.g. Supplements, Fertilizers, OTC Medicine..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                  <datalist id="erp-product-category-options">
                    {availableCategories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Usage instructions or product overview..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              {/* Pricing (Admin-Only Buying Prices strictly hidden from non-admin staff) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Selling Price ({cur}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                {isOwner && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Suggested Buying Price ({cur})
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={suggestedBuyingPrice}
                        onChange={(e) => setSuggestedBuyingPrice(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Buying Price ({cur}) [Admin Only]
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={buyingPrice}
                        onChange={(e) => setBuyingPrice(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  </>
                )}
              </div>

              {isOwner && sellingPrice !== '' && (
                <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-lg px-3 py-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Estimated Unit Profit:{' '}
                    <strong className="font-mono-num">{formatMoney(computedUnitProfit, cur)}</strong> (visible to Administrators only)
                  </span>
                </div>
              )}

              {/* Stock & Inventory Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">SKU</label>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="Auto"
                    className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Stock</label>
                  <input
                    type="number"
                    min={0}
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Alert At</label>
                  <input
                    type="number"
                    min={0}
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Unit</label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Expiry</label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full px-2 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              {/* Pharmacy Batch, Barcode & Storage Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Batch / Lot Number
                  </label>
                  <input
                    type="text"
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder="e.g. BN-2026-08A"
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Barcode / GTIN
                  </label>
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Scan or type barcode"
                    className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Manufacturer
                  </label>
                  <input
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder="e.g. Shelys / GSK / Cipla"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Supplier Name
                  </label>
                  <input
                    type="text"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder="e.g. MSD / Medipharm Distributors"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Storage Requirements
                  </label>
                  <input
                    type="text"
                    value={storageRequirements}
                    onChange={(e) => setStorageRequirements(e.target.value)}
                    placeholder="e.g. Store below 25°C, protect from light, or 2–8°C Cold Chain"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>

              {/* Supplement Shop Optional Patient Dosage Follow-Up Defaults */}
              {isSupplementShop && (
                <div className="p-3.5 rounded-xl bg-sky-50/60 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800 space-y-2.5">
                  <div className="text-xs font-bold text-[#132B67] dark:text-sky-300">
                    Patient Follow-Up Schedule Defaults (Optional · Supplement Shop)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Default Interval (days, e.g. 10 or 14)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={180}
                        value={defaultFollowUpIntervalDays}
                        onChange={(e) => setDefaultFollowUpIntervalDays(e.target.value)}
                        placeholder="e.g. 10"
                        className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Custom Milestone Days (e.g. 10, 20, 30)
                      </label>
                      <input
                        type="text"
                        value={defaultFollowUpDaysInput}
                        onChange={(e) => setDefaultFollowUpDaysInput(e.target.value)}
                        placeholder="10, 20, 30"
                        className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <input
                      type="text"
                      maxLength={400}
                      value={followUpInstructions}
                      onChange={(e) => setFollowUpInstructions(e.target.value)}
                      placeholder="Care check-in note (never alters prescribed dosage)"
                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={defaultFollowUpRecurring}
                        onChange={(e) => setDefaultFollowUpRecurring(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        Enable recurring follow-up cycles by default
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {/* Marketplace & Rx checkboxes */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPublic}
                    onChange={(e) => setIsPublic(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Show this product in the customer shop (Marketplace)
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresPrescription}
                    onChange={(e) => setRequiresPrescription(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Prescription-only (requires pharmacist prescription approval before dispensing)
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hideWhenOutOfStock}
                    onChange={(e) => setHideWhenOutOfStock(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Hide completely from public marketplace when stock is 0
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {busy ? 'Saving...' : editing ? 'Save Changes' : 'Add Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STOCK ADJUSTMENT MODAL */}
      {adjProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Adjust Stock — {adjProduct.name}
              </h3>
              <button type="button" onClick={() => setAdjProduct(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAdjustStock} className="p-5 space-y-3">
              <div className="text-xs text-slate-500">
                Current stock: <strong className="font-mono-num text-slate-900 dark:text-white">{adjProduct.stockQuantity} {adjProduct.unit}</strong>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Movement Type</label>
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as 'in' | 'out' | 'adjustment' | 'return')}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="in">Stock In (Restock / Purchase)</option>
                  <option value="out">Stock Out (Damaged / Expired / Loss)</option>
                  <option value="adjustment">Set Exact Count (Audit Adjustment)</option>
                  <option value="return">Customer Return (+)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Quantity</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reason</label>
                <input
                  type="text"
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Supplier invoice #402"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAdjProduct(null)} className="px-3.5 py-2 text-xs rounded-xl bg-slate-100 dark:bg-slate-800">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl">
                  {busy ? 'Saving...' : 'Save Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
