import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  CreditCard,
  Globe2,
  Layers,
  MapPin,
  Plus,
  Search,
  Store,
} from 'lucide-react';
import type { AuthorizedShopSummary } from '../lib/firestoreService';
import type { WorkspaceScope } from '../contexts/AuthContext';
import { INDUSTRY_PROFILES } from '../lib/industryModules';
import { getShopLocationLabel } from '../lib/multiShopEngine';

interface WorkspaceSelectorProps {
  authorizedShops: AuthorizedShopSummary[];
  ownedShops: AuthorizedShopSummary[];
  activeTenantId: string;
  workspaceScope: WorkspaceScope;
  isSuperAdmin: boolean;
  onSelectShop: (tenantId: string) => Promise<void> | void;
  onSelectAllShops: (initialTab?: 'overview' | 'shops' | 'employees' | 'subscriptions' | 'reports' | 'alerts') => void;
  onOpenAddShop: () => void;
}

export const WorkspaceSelector: React.FC<WorkspaceSelectorProps> = ({
  authorizedShops,
  ownedShops,
  activeTenantId,
  workspaceScope,
  isSuperAdmin,
  onSelectShop,
  onSelectAllShops,
  onOpenAddShop,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const activeShop = useMemo(
    () => authorizedShops.find((s) => s.tenantId === activeTenantId) || null,
    [authorizedShops, activeTenantId]
  );

  const canUseAllShops = ownedShops.length > 0;
  const expiredCount = useMemo(
    () => ownedShops.filter((s) => s.isSubscriptionExpired && s.shopStatus !== 'archived').length,
    [ownedShops]
  );

  const filteredShops = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return authorizedShops;
    return authorizedShops.filter((s) => {
      const loc = getShopLocationLabel(s.tenant).toLowerCase();
      const biz = (INDUSTRY_PROFILES[s.businessType]?.shortTag || s.businessType).toLowerCase();
      return s.name.toLowerCase().includes(q) || loc.includes(q) || biz.includes(q) || s.tenantId.toLowerCase().includes(q);
    });
  }, [authorizedShops, query]);

  const handlePickShop = async (tid: string) => {
    if (switchingId) return;
    setSwitchingId(tid);
    try {
      await onSelectShop(tid);
      setOpen(false);
      setQuery('');
    } finally {
      setSwitchingId(null);
    }
  };

  const renderStatusBadge = (shop: AuthorizedShopSummary) => {
    if (shop.shopStatus === 'archived') {
      return <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-slate-200 text-slate-700 rounded">Archived</span>;
    }
    if (shop.shopStatus === 'inactive') {
      return <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-slate-200 text-slate-700 rounded">Inactive</span>;
    }
    if (shop.isSubscriptionExpired) {
      return <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-rose-100 text-rose-700 rounded">Expired</span>;
    }
    if (shop.subscriptionStatus === 'trial') {
      return <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">Trial</span>;
    }
    return <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">Active</span>;
  };

  const shopCountLabel = `${authorizedShops.length} ${authorizedShops.length === 1 ? 'Shop' : 'Shops'}`;

  return (
    <div ref={containerRef} className="relative">
      {/* Contrasting Right-Side Shop Workspace Switcher */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Switch Shop Workspace"
        className={`flex items-center gap-2.5 px-3 py-1.5 rounded-xl border transition-colors text-left max-w-[230px] sm:max-w-[290px] shadow-sm ${
          workspaceScope === 'all_shops'
            ? 'bg-[#0F265C] hover:bg-[#173680] text-white border-sky-400/35'
            : activeShop?.isSubscriptionExpired
              ? 'bg-rose-800 hover:bg-rose-900 text-white border-rose-400/40'
              : 'bg-[#065F46] hover:bg-[#047857] text-white border-emerald-400/35'
        }`}
        title="Switch active shop workspace or view ALL MY SHOPS consolidated dashboard"
      >
        <div
          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
            workspaceScope === 'all_shops' ? 'bg-white/15 text-sky-100' : 'bg-white/15 text-emerald-50'
          }`}
        >
          {workspaceScope === 'all_shops' ? <Layers className="w-4 h-4" /> : <Store className="w-4 h-4" />}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-extrabold tracking-tight text-white truncate">
              {workspaceScope === 'all_shops'
                ? 'ALL MY SHOPS'
                : activeShop?.name || 'Select Shop'}
            </span>
            <span className="hidden sm:inline-flex items-center px-1.5 py-0.2 rounded bg-white/15 text-[10px] font-bold text-white/95 shrink-0 tabular-nums">
              {shopCountLabel}
            </span>
          </div>
          <p className="text-[10px] text-white/80 truncate leading-tight">
            {workspaceScope === 'all_shops'
              ? `Consolidated Overview · ${ownedShops.length} Owned`
              : activeShop
                ? getShopLocationLabel(activeShop.tenant)
                : 'Switch workspace'}
          </p>
        </div>

        <ChevronDown
          className={`w-4 h-4 text-white/85 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[315px] sm:w-[375px] bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xl z-50 overflow-hidden">
          {/* Header */}
          <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              My Shop Workspaces ({authorizedShops.length})
            </span>
            {expiredCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                <AlertTriangle className="w-3 h-3" />
                {expiredCount} Expired
              </span>
            )}
          </div>

          {/* Prominent ALL MY SHOPS Consolidated Option (Owners) */}
          {canUseAllShops && (
            <div className="p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => {
                  onSelectAllShops('overview');
                  setOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left transition ${
                  workspaceScope === 'all_shops'
                    ? 'bg-[#0F265C] text-white shadow-xs'
                    : 'bg-sky-50/80 dark:bg-sky-950/40 hover:bg-sky-100/80 dark:hover:bg-sky-950/70 text-slate-900 dark:text-white border border-sky-200/80 dark:border-sky-800'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    workspaceScope === 'all_shops'
                      ? 'bg-white/15 text-white'
                      : 'bg-[#0F265C] text-white'
                  }`}
                >
                  <Globe2 className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-extrabold tracking-wide flex items-center gap-1.5">
                    <span>ALL MY SHOPS</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-bold tabular-nums ${
                        workspaceScope === 'all_shops'
                          ? 'bg-white/20 text-white'
                          : 'bg-[#0F265C]/10 text-[#0F265C] dark:bg-sky-900 dark:text-sky-200'
                      }`}
                    >
                      {ownedShops.length}
                    </span>
                  </div>
                  <p
                    className={`text-[11px] truncate ${
                      workspaceScope === 'all_shops' ? 'text-sky-100' : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Combined sales, revenue, expenses, profit, debts &amp; stock
                  </p>
                </div>
                {workspaceScope === 'all_shops' && <Check className="w-4 h-4 shrink-0 text-emerald-300" />}
              </button>
            </div>
          )}

          {/* Search box if many shops */}
          {authorizedShops.length >= 4 && (
            <div className="px-2.5 pt-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search shop name or location..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#065F46]"
                />
              </div>
            </div>
          )}

          {/* Individual Shop List */}
          <div className="max-h-[280px] overflow-y-auto p-2 space-y-1">
            {filteredShops.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-4">No matching shops found.</p>
            ) : (
              filteredShops.map((shop) => {
                const isSelected = workspaceScope === 'single_shop' && shop.tenantId === activeTenantId;
                const bizTag = INDUSTRY_PROFILES[shop.businessType]?.shortTag || shop.businessType;
                const loc = getShopLocationLabel(shop.tenant);
                return (
                  <button
                    key={shop.tenantId}
                    type="button"
                    disabled={switchingId === shop.tenantId}
                    onClick={() => handlePickShop(shop.tenantId)}
                    className={`w-full flex items-start gap-2.5 px-2.5 py-2.5 rounded-lg text-left transition ${
                      isSelected
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 border border-transparent'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected
                          ? 'bg-[#065F46] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {shop.name}
                          {loc && loc !== 'Location not set' ? ` – ${loc}` : ''}
                        </span>
                        {renderStatusBadge(shop)}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
                        <span className="truncate">{loc}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">{bizTag}</span>
                        <span>·</span>
                        <span>{shop.accessRole === 'shop_owner' ? 'Owner' : shop.staffRole || 'Staff'}</span>
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-[#065F46] dark:text-emerald-400 shrink-0 mt-1" />}
                  </button>
                );
              })
            )}
          </div>

          {/* Owner Actions Footer */}
          {(canUseAllShops || isSuperAdmin) && (
            <div className="p-2 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenAddShop();
                }}
                className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#065F46] hover:bg-[#047857] text-white text-xs font-semibold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Shop
              </button>
              {canUseAllShops && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSelectAllShops('subscriptions');
                  }}
                  className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Billing ({ownedShops.length})
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
