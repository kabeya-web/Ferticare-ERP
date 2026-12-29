import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Link2,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { createProduct, deleteProduct, updateProduct } from '../lib/firestoreService';
import { formatMoney } from '../lib/format';
import {
  getCategoriesForBusinessType,
  type Product,
  type ProductCost,
  type Tenant,
} from '../types/erp';

interface PharmacyCatalogueViewProps {
  tenant: Tenant;
  products: Product[];
  productCosts: ProductCost[];
  canWrite: boolean;
  isOwner: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type CatalogueFilter = 'all' | 'visible' | 'hidden' | 'mapped' | 'in_stock' | 'out_of_stock' | 'duplicates';

function normalizeKey(val: string | undefined): string {
  return (val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export const PharmacyCatalogueView: React.FC<PharmacyCatalogueViewProps> = ({
  tenant,
  products,
  productCosts,
  canWrite,
  isOwner,
  readOnlyReason,
  onRefresh,
}) => {
  const { pick } = useLanguage();
  const cur = tenant.currency || 'TZS';
  const categories = getCategoriesForBusinessType(tenant.businessType);

  const costMap = useMemo(() => {
    const m = new Map<string, ProductCost>();
    for (const c of productCosts) m.set(c.productId, c);
    return m;
  }, [productCosts]);

  // Duplicate detection: matches duplicate SKU or duplicate (name + strength + dosageForm)
  const duplicateIds = useMemo(() => {
    const skuCount = new Map<string, string[]>();
    const sigCount = new Map<string, string[]>();
    for (const p of products) {
      const skuKey = normalizeKey(p.sku);
      if (skuKey) skuCount.set(skuKey, [...(skuCount.get(skuKey) || []), p.id]);
      const sigKey = [normalizeKey(p.name), normalizeKey(p.strength), normalizeKey(p.dosageForm)].join('|');
      if (normalizeKey(p.name)) sigCount.set(sigKey, [...(sigCount.get(sigKey) || []), p.id]);
    }
    const dups = new Set<string>();
    for (const ids of skuCount.values()) {
      if (ids.length > 1) ids.forEach((id) => dups.add(id));
    }
    for (const ids of sigCount.values()) {
      if (ids.length > 1) ids.forEach((id) => dups.add(id));
    }
    return dups;
  }, [products]);

  const isProductVisible = (p: Product): boolean =>
    p.isVisible !== undefined ? Boolean(p.isVisible) : Boolean(p.isPublic);

  const isProductMapped = (p: Product): boolean =>
    Boolean(p.isMapped || (p.mappedCatalogCode && p.mappedCatalogCode.trim().length > 0));

  const summary = useMemo(() => {
    let visible = 0;
    let hidden = 0;
    let mapped = 0;
    let inStock = 0;
    for (const p of products) {
      if (isProductVisible(p)) visible++;
      else hidden++;
      if (isProductMapped(p)) mapped++;
      if (p.stockQuantity > 0) inStock++;
    }
    return {
      total: products.length,
      visible,
      hidden,
      mapped,
      inStock,
      duplicates: duplicateIds.size,
    };
  }, [products, duplicateIds]);

  const [filter, setFilter] = useState<CatalogueFilter>('all');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add/Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('');
  const [packaging, setPackaging] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState(categories[0] || 'Prescription Medicine');
  const [mappedCatalogCode, setMappedCatalogCode] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [buyingPrice, setBuyingPrice] = useState('');
  const [stockQuantity, setStockQuantity] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('10');
  const [unit, setUnit] = useState('pack');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [description, setDescription] = useState('');
  const [intendedUse, setIntendedUse] = useState('');
  const [dosageInfo, setDosageInfo] = useState('');
  const [precautions, setPrecautions] = useState('');
  const [isVisible, setIsVisible] = useState(true);
  const [requiresPrescription, setRequiresPrescription] = useState(false);
  const [hideWhenOutOfStock, setHideWhenOutOfStock] = useState(false);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (filter === 'visible' && !isProductVisible(p)) return false;
      if (filter === 'hidden' && isProductVisible(p)) return false;
      if (filter === 'mapped' && !isProductMapped(p)) return false;
      if (filter === 'in_stock' && p.stockQuantity <= 0) return false;
      if (filter === 'out_of_stock' && p.stockQuantity > 0) return false;
      if (filter === 'duplicates' && !duplicateIds.has(p.id)) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.brandName || '').toLowerCase().includes(q) ||
        (p.genericName || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, filter, search, categoryFilter, duplicateIds]);

  const potentialDuplicateMatch = useMemo(() => {
    const cleanName = normalizeKey(name);
    const cleanSku = normalizeKey(sku);
    if (!cleanName && !cleanSku) return null;
    return (
      products.find((p) => {
        if (editing && p.id === editing.id) return false;
        if (cleanSku && normalizeKey(p.sku) === cleanSku) return true;
        if (
          cleanName &&
          normalizeKey(p.name) === cleanName &&
          normalizeKey(p.strength) === normalizeKey(strength) &&
          normalizeKey(p.dosageForm) === normalizeKey(dosageForm)
        ) {
          return true;
        }
        return false;
      }) || null
    );
  }, [name, sku, strength, dosageForm, products, editing]);

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setBrandName('');
    setGenericName('');
    setStrength('');
    setDosageForm('');
    setPackaging('');
    setSku(`MED-${Date.now().toString().slice(-5)}`);
    setBarcode('');
    setCategory(categories[0] || 'Prescription Medicine');
    setMappedCatalogCode('');
    setSellingPrice('');
    setBuyingPrice('');
    setStockQuantity('0');
    setLowStockThreshold('10');
    setUnit('pack');
    setBatchNumber('');
    setExpiryDate('');
    setManufacturer('');
    setSupplierName('');
    setDescription('');
    setIntendedUse('');
    setDosageInfo('');
    setPrecautions('');
    setIsVisible(true);
    setRequiresPrescription(false);
    setHideWhenOutOfStock(false);
    setFeedback(null);
    setModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditing(p);
    const cost = costMap.get(p.id);
    setName(p.name);
    setBrandName(p.brandName || '');
    setGenericName(p.genericName || '');
    setStrength(p.strength || '');
    setDosageForm(p.dosageForm || '');
    setPackaging(p.packaging || '');
    setSku(p.sku || '');
    setBarcode(p.barcode || '');
    setCategory(p.category || categories[0] || 'Other');
    setMappedCatalogCode(p.mappedCatalogCode || '');
    setSellingPrice(String(p.sellingPrice ?? 0));
    setBuyingPrice(String(cost?.buyingPrice ?? p.purchasePrice ?? 0));
    setStockQuantity(String(p.stockQuantity ?? 0));
    setLowStockThreshold(String(p.lowStockThreshold ?? 10));
    setUnit(p.unit || 'pack');
    setBatchNumber(p.batchNumber || '');
    setExpiryDate(p.expiryDate || '');
    setManufacturer(p.manufacturer || '');
    setSupplierName(p.supplierName || '');
    setDescription(p.description || '');
    setIntendedUse(p.intendedUse || '');
    setDosageInfo(p.dosageInfo || '');
    setPrecautions(p.precautions || '');
    setIsVisible(isProductVisible(p));
    setRequiresPrescription(Boolean(p.requiresPrescription));
    setHideWhenOutOfStock(Boolean(p.hideWhenOutOfStock));
    setFeedback(null);
    setModalOpen(true);
  };

  const handleToggleVisibility = async (p: Product) => {
    if (!canWrite || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const nextVisible = !isProductVisible(p);
      const cost = costMap.get(p.id);
      await updateProduct(
        tenant.id,
        p.id,
        {
          sku: p.sku,
          name: p.name,
          brandName: p.brandName,
          genericName: p.genericName,
          strength: p.strength,
          dosageForm: p.dosageForm,
          packaging: p.packaging,
          category: p.category,
          description: p.description,
          intendedUse: p.intendedUse,
          dosageInfo: p.dosageInfo,
          precautions: p.precautions,
          imageUrl: p.imageUrl,
          purchasePrice: isOwner ? (cost?.buyingPrice ?? p.purchasePrice ?? 0) : 0,
          sellingPrice: p.sellingPrice,
          stockQuantity: p.stockQuantity,
          lowStockThreshold: p.lowStockThreshold,
          expiryDate: p.expiryDate,
          unit: p.unit,
          isPublic: nextVisible,
          isVisible: nextVisible,
          isMapped: p.isMapped,
          mappedCatalogCode: p.mappedCatalogCode,
          requiresPrescription: p.requiresPrescription,
          hideWhenOutOfStock: p.hideWhenOutOfStock,
          showOutOfStock: p.showOutOfStock,
          batchNumber: p.batchNumber,
          manufacturer: p.manufacturer,
          barcode: p.barcode,
          storageRequirements: p.storageRequirements,
          supplierName: p.supplierName,
        },
        {
          isOwnerOrAdmin: isOwner,
          existingPurchasePrice: p.purchasePrice,
          tenantMeta: { id: tenant.id, name: tenant.name, currency: cur },
        }
      );
      setFeedback({
        type: 'ok',
        text: nextVisible
          ? pick(`"${p.name}" sasa inaonekana kwenye orodha.`, `"${p.name}" is now visible in the catalogue.`)
          : pick(`"${p.name}" imefichwa bila kufuta stoo.`, `"${p.name}" is now hidden (stock preserved).`),
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update visibility.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!name.trim()) {
      setFeedback({ type: 'err', text: pick('Jina la dawa linahitajika.', 'Medicine name is required.') });
      return;
    }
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
        category: category.trim() || 'Other',
        description: description.trim() || intendedUse.trim(),
        intendedUse: intendedUse.trim(),
        dosageInfo: dosageInfo.trim(),
        precautions: precautions.trim(),
        purchasePrice: isOwner ? Math.max(0, Number(buyingPrice) || 0) : 0,
        sellingPrice: Math.max(0, Number(sellingPrice) || 0),
        stockQuantity: Math.max(0, Math.floor(Number(stockQuantity) || 0)),
        lowStockThreshold: Math.max(0, Math.floor(Number(lowStockThreshold) || 0)),
        expiryDate: expiryDate.trim(),
        unit: unit.trim() || 'pack',
        isPublic: isVisible,
        isVisible,
        isMapped: mappedCatalogCode.trim().length > 0,
        mappedCatalogCode: mappedCatalogCode.trim(),
        requiresPrescription,
        hideWhenOutOfStock,
        showOutOfStock: !hideWhenOutOfStock,
        batchNumber: batchNumber.trim(),
        manufacturer: manufacturer.trim(),
        barcode: barcode.trim(),
        supplierName: supplierName.trim(),
      };
      const tenantMeta = { id: tenant.id, name: tenant.name, currency: cur };

      if (editing) {
        await updateProduct(tenant.id, editing.id, payload, {
          isOwnerOrAdmin: isOwner,
          existingPurchasePrice: editing.purchasePrice,
          tenantMeta,
        });
        setFeedback({ type: 'ok', text: `Updated "${payload.name}" successfully.` });
      } else {
        await createProduct(tenant.id, payload, {
          isOwnerOrAdmin: isOwner,
          tenantMeta,
        });
        setFeedback({ type: 'ok', text: `Added "${payload.name}" to pharmacy catalogue.` });
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not save medicine.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (p: Product) => {
    if (!canWrite || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await deleteProduct(tenant.id, p.id, isOwner);
      setFeedback({ type: 'ok', text: `Removed "${p.name}" from catalogue.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to delete medicine.' });
    } finally {
      setBusy(false);
    }
  };

  const summaryCards: Array<{ key: CatalogueFilter; label: string; value: number; icon: React.FC<{ className?: string }>; tone: string }> = [
    { key: 'all', label: pick('Jumla Orodha', 'Total Catalogue'), value: summary.total, icon: Package, tone: 'text-[#0F265C] bg-slate-100 dark:bg-slate-800' },
    { key: 'visible', label: pick('Zinazoonekana', 'Visible'), value: summary.visible, icon: Eye, tone: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/50' },
    { key: 'hidden', label: pick('Zilizofichwa', 'Hidden'), value: summary.hidden, icon: EyeOff, tone: 'text-slate-600 bg-slate-100 dark:bg-slate-800' },
    { key: 'mapped', label: pick('Zilizounganishwa', 'Mapped'), value: summary.mapped, icon: Link2, tone: 'text-sky-700 bg-sky-50 dark:bg-sky-950/50' },
    { key: 'in_stock', label: pick('Zipo Stoo', 'In Stock'), value: summary.inStock, icon: CheckCircle2, tone: 'text-teal-700 bg-teal-50 dark:bg-teal-950/50' },
    { key: 'duplicates', label: pick('Nakala Mbili', 'Duplicates'), value: summary.duplicates, icon: Copy, tone: 'text-amber-700 bg-amber-50 dark:bg-amber-950/50' },
  ];

  return (
    <div className="space-y-5 animate-erp-in">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white">
            {pick('Usimamizi wa Orodha ya Dawa', 'Catalogue Management')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {pick(
              'Simamia majina ya dawa, chapa, generic, bei, mwonekano, na kugundua nakala zinazojirudia. Unaweza kuhariri dawa hata kama stoo ni 0.',
              'Manage medicine names, brands, generics, SKUs, pricing, visibility, and duplicates. Authorized users can edit items even when Out of Stock.'
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={!canWrite}
          title={!canWrite ? readOnlyReason : undefined}
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#0F265C] hover:bg-[#162C6B] disabled:opacity-50 rounded-xl transition-colors"
        >
          <Plus className="w-4 h-4" />
          {pick('Ongeza Dawa Mpya', 'Add Medicine')}
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 6 Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          const active = filter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setFilter(card.key)}
              className={`text-left p-4 rounded-xl border transition-all ${
                active
                  ? 'bg-[#0F265C] text-white border-[#0F265C] shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-sky-400'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={`text-[11px] font-semibold ${active ? 'text-sky-200' : 'text-slate-500'}`}>
                  {card.label}
                </span>
                <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${active ? 'bg-white/15 text-white' : card.tone}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className={`mt-2 text-xl font-kpi-num font-bold ${active ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                {card.value}
              </div>
            </button>
          );
        })}
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={pick('Tafuta kwa jina, chapa, generic, SKU, barcode...', 'Search by medicine name, brand, generic, SKU, barcode...')}
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
        >
          <option value="all">{pick('Kategoria Zote', 'All Categories')}</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        {filter !== 'all' && (
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="px-3 py-2 text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline"
          >
            {pick('Onyesha Zote', 'Clear Filter')}
          </button>
        )}
      </div>

      {/* Catalogue Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left">
                <th className="py-3 px-4 font-semibold">{pick('Dawa / Chapa / Generic', 'Medicine / Brand / Generic')}</th>
                <th className="py-3 px-3 font-semibold">SKU</th>
                <th className="py-3 px-3 font-semibold">{pick('Kategoria', 'Category')}</th>
                <th className="py-3 px-3 text-right font-semibold">{pick('Bei ya Kuuza', 'Selling Price')}</th>
                <th className="py-3 px-3 text-center font-semibold">{pick('Hali ya Stoo', 'Stock Status')}</th>
                <th className="py-3 px-3 text-center font-semibold">{pick('Mwonekano', 'Visibility')}</th>
                <th className="py-3 px-4 text-right font-semibold">{pick('Vitendo', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    {pick('Hakuna dawa zinazolingana na utafutaji wako.', 'No medicines match your current filter.')}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const vis = isProductVisible(p);
                  const isDup = duplicateIds.has(p.id);
                  const mapped = isProductMapped(p);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span>{p.name}</span>
                          {p.strength && <span className="text-slate-500 font-normal">{p.strength}</span>}
                          {isDup && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800">
                              <AlertTriangle className="w-2.5 h-2.5" /> Duplicate
                            </span>
                          )}
                          {mapped && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-sky-100 text-sky-800">
                              Mapped
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {[p.brandName && `Brand: ${p.brandName}`, p.genericName && `Generic: ${p.genericName}`, p.dosageForm]
                            .filter(Boolean)
                            .join(' · ') || p.description?.slice(0, 60) || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono-num text-slate-700 dark:text-slate-300">{p.sku}</td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{p.category}</td>
                      <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-900 dark:text-white">
                        {formatMoney(p.sellingPrice, cur)}
                      </td>
                      <td className="py-3 px-3 text-center">
                        {p.stockQuantity <= 0 ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 font-semibold text-[11px]">
                            {pick('Imeisha (0)', 'Out of Stock (0)')}
                          </span>
                        ) : p.stockQuantity <= p.lowStockThreshold ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-semibold text-[11px]">
                            {pick('Chache', 'Low')} ({p.stockQuantity})
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-semibold text-[11px]">
                            {pick('Ipo', 'In Stock')} ({p.stockQuantity})
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <button
                          type="button"
                          disabled={!canWrite || busy}
                          onClick={() => handleToggleVisibility(p)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                            vis
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {vis ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                          {vis ? pick('Inaonekana', 'Visible') : pick('Imefichwa', 'Hidden')}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!canWrite}
                            title={pick('Hariri dawa (hata kama stoo ni 0)', 'Edit medicine (allowed even when Out of Stock)')}
                            onClick={() => openEditModal(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#0F265C] font-semibold disabled:opacity-50"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            {pick('Hariri', 'Edit')}
                          </button>
                          <button
                            type="button"
                            disabled={!canWrite || busy}
                            onClick={() => handleDelete(p)}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            title={pick('Futa', 'Delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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

      {/* Add / Edit Medicine Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl animate-modal-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editing
                  ? pick(`Hariri Dawa: ${editing.name}`, `Edit Medicine: ${editing.name}`)
                  : pick('Ongeza Dawa Kwenye Orodha', 'Add Medicine to Catalogue')}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              {potentialDuplicateMatch && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <strong>{pick('Tahadhari ya Nakala:', 'Possible Duplicate Detected:')}</strong>{' '}
                    {pick(
                      `Dawa "${potentialDuplicateMatch.name}" (SKU: ${potentialDuplicateMatch.sku}) tayari ipo kwenye orodha yako.`,
                      `A similar medicine "${potentialDuplicateMatch.name}" (SKU: ${potentialDuplicateMatch.sku}) already exists in your catalogue.`
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Jina la Dawa *', 'Medicine Name *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Amoxicillin 500mg Capsules"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">SKU *</label>
                  <input
                    type="text"
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Chapa (Brand Name)', 'Brand Name')}
                  </label>
                  <input
                    type="text"
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    placeholder="e.g. Amoxil"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Jina la Generic', 'Generic Name')}
                  </label>
                  <input
                    type="text"
                    value={genericName}
                    onChange={(e) => setGenericName(e.target.value)}
                    placeholder="e.g. Amoxicillin Trihydrate"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Nguvu (Strength)', 'Strength')}
                  </label>
                  <input
                    type="text"
                    value={strength}
                    onChange={(e) => setStrength(e.target.value)}
                    placeholder="e.g. 500mg"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Aina ya Dozi', 'Dosage Form')}
                  </label>
                  <input
                    type="text"
                    value={dosageForm}
                    onChange={(e) => setDosageForm(e.target.value)}
                    placeholder="e.g. Tablet, Syrup, Capsule"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Kategoria', 'Category')}
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Kodi ya Mapping (Catalogue Code)', 'Mapped Catalogue Code')}
                  </label>
                  <input
                    type="text"
                    value={mappedCatalogCode}
                    onChange={(e) => setMappedCatalogCode(e.target.value)}
                    placeholder="Optional standard code / barcode"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick(`Bei ya Kuuza (${cur}) *`, `Selling Price (${cur}) *`)}
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                {isOwner && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      {pick(`Bei ya Kununua (${cur})`, `Buying Cost (${cur})`)}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={buyingPrice}
                      onChange={(e) => setBuyingPrice(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Idadi Stoo', 'Stock Qty')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Kiwango cha Chini', 'Low Stock Alert')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Unit</label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="pack / strip / bottle"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Batch No.</label>
                  <input
                    type="text"
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Expiry Date</label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Barcode</label>
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Matumizi ya Dawa (Intended Use)', 'Intended Use / Description')}
                  </label>
                  <textarea
                    rows={2}
                    value={intendedUse || description}
                    onChange={(e) => {
                      setIntendedUse(e.target.value);
                      setDescription(e.target.value);
                    }}
                    placeholder="What this medicine is used for..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {pick('Maelekezo ya Dozi & Tahadhari', 'Dosage & Precautions')}
                  </label>
                  <textarea
                    rows={2}
                    value={dosageInfo}
                    onChange={(e) => setDosageInfo(e.target.value)}
                    placeholder="Dosage instructions & safety precautions..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isVisible}
                    onChange={(e) => setIsVisible(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{pick('Inaonekana kwenye Orodha & Mtandaoni', 'Visible in Catalogue & Storefront')}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresPrescription}
                    onChange={(e) => setRequiresPrescription(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{pick('Inahitaji Cheti cha Daktari (Rx)', 'Requires Prescription (Rx)')}</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hideWhenOutOfStock}
                    onChange={(e) => setHideWhenOutOfStock(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{pick('Ficha Mtandaoni Stoo Ikiisha', 'Auto-hide Online when Out of Stock')}</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  {pick('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-xs font-bold text-white bg-[#0F265C] hover:bg-[#162C6B] disabled:opacity-50 rounded-xl"
                >
                  {busy ? pick('Inahifadhi...', 'Saving...') : editing ? pick('Hifadhi Mabadiliko', 'Save Changes') : pick('Ongeza Dawa', 'Add Medicine')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
