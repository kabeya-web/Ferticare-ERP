import React, { useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  LayoutGrid,
  Package,
  Receipt,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { isSafeMediaUrl } from '../lib/format';
import type { SiteLanguage } from '../types/erp';

interface HeroDashboardMockupProps {
  lang: SiteLanguage;
  customHeroImageUrl?: string;
}

export const HeroDashboardMockup: React.FC<HeroDashboardMockupProps> = ({
  lang,
  customHeroImageUrl,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const showCustomImage =
    Boolean(customHeroImageUrl && isSafeMediaUrl(customHeroImageUrl)) && !imgFailed;

  if (showCustomImage && customHeroImageUrl) {
    return (
      <div className="w-full">
        <div className="rounded-2xl border border-white/20 bg-slate-950/60 p-2 shadow-2xl">
          <div className="flex items-center gap-1.5 px-3 py-2 border-b border-white/10">
            <span className="w-2.5 h-2.5 rounded-full bg-white/30" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/30" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/30" />
            <span className="ml-2 text-[11px] text-sky-200/80 font-mono truncate">
              FertiCare ERP · Workspace Preview
            </span>
          </div>
          <div className="aspect-[16/10] w-full overflow-hidden rounded-b-xl bg-[#0B1B44]">
            <img
              src={customHeroImageUrl}
              alt="FertiCare ERP Dashboard Interface"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full" aria-label={lang === 'sw' ? 'Mfano wa Dashboard ya FertiCare ERP' : 'FertiCare ERP Dashboard Preview'}>
      {/* Desktop Monitor Frame */}
      <div className="rounded-2xl border border-white/20 bg-[#0A193D] p-2.5 shadow-[0_28px_70px_-18px_rgba(4,12,34,0.65)]">
        {/* Browser Chrome */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/10">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white/25" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/25" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/25" />
          </div>
          <div className="text-[11px] font-mono text-sky-100/75 truncate">
            app.ferticare-erp · {lang === 'sw' ? 'Mfano wa Mwonekano' : 'Illustrative Interface'}
          </div>
          <div className="text-[10px] text-emerald-300/90 font-medium whitespace-nowrap">
            {lang === 'sw' ? 'Mtiririko wa Kazi' : 'Workspace UI'}
          </div>
        </div>

        {/* App Shell */}
        <div className="rounded-xl bg-[#F4F7FB] text-slate-900 overflow-hidden mt-2">
          {/* Thin accent strip matching FertiCare ERP */}
          <div className="h-[3px] flex">
            <div className="w-2/3 bg-[#0EA5E9]" />
            <div className="w-1/3 bg-[#059669]" />
          </div>

          <div className="grid grid-cols-12 min-h-[340px]">
            {/* Mini Sidebar */}
            <div className="hidden sm:flex col-span-3 bg-white border-r border-slate-200/80 p-3 flex-col gap-1.5">
              <div className="flex items-center gap-2 pb-2 mb-1 border-b border-slate-100">
                <div className="w-6 h-6 rounded-md bg-[#0F265C] text-white flex items-center justify-center text-[10px] font-bold">
                  FC
                </div>
                <span className="text-[11px] font-display font-bold text-[#0F265C] truncate">
                  FertiCare ERP
                </span>
              </div>
              {[
                { label: lang === 'sw' ? 'Dashboard' : 'Dashboard', icon: LayoutGrid, active: true },
                { label: lang === 'sw' ? 'Mauzo' : 'Sales', icon: ShoppingCart, active: false },
                { label: lang === 'sw' ? 'Stoki' : 'Inventory', icon: Package, active: false },
                { label: lang === 'sw' ? 'Wateja' : 'Customers', icon: Users, active: false },
                { label: lang === 'sw' ? 'Madeni' : 'Debts', icon: Wallet, active: false },
                { label: lang === 'sw' ? 'Ripoti' : 'Reports', icon: BarChart3, active: false },
              ].map((nav) => {
                const Icon = nav.icon;
                return (
                  <div
                    key={nav.label}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium ${
                      nav.active
                        ? 'bg-[#0F265C] text-white'
                        : 'text-slate-600'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{nav.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Main Dashboard Canvas */}
            <div className="col-span-12 sm:col-span-9 p-3.5 sm:p-4 space-y-3">
              {/* Mini Banner */}
              <div className="rounded-xl bg-gradient-to-r from-[#0F265C] to-[#14538A] text-white p-3.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] text-sky-200 font-medium">
                    {lang === 'sw' ? 'Muhtasari wa Biashara (Mfano)' : 'Business Overview (Sample)'}
                  </div>
                  <div className="text-sm font-display font-bold mt-0.5">
                    {lang === 'sw' ? 'Mauzo, Stoki na Fedha' : 'Sales, Stock & Finance'}
                  </div>
                </div>
                <div className="px-2.5 py-1 rounded-lg bg-white text-[#0F265C] text-[10px] font-bold whitespace-nowrap">
                  + {lang === 'sw' ? 'Rekodi Mauzo' : 'New Sale'}
                </div>
              </div>

              {/* 3 Financial KPI Cards */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-white border border-slate-200/90 p-2.5">
                  <div className="text-[10px] text-slate-500 font-medium">
                    {lang === 'sw' ? 'Mauzo' : 'Sales'}
                  </div>
                  <div className="text-xs sm:text-sm font-mono-num font-bold text-[#0F265C] mt-1">
                    TZS 4,820,000
                  </div>
                  <div className="text-[10px] text-emerald-700 font-medium mt-0.5">
                    +18.4%
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-slate-200/90 p-2.5">
                  <div className="text-[10px] text-slate-500 font-medium">
                    {lang === 'sw' ? 'Faida Halisi' : 'Net Profit'}
                  </div>
                  <div className="text-xs sm:text-sm font-mono-num font-bold text-emerald-700 mt-1">
                    TZS 1,640,000
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {lang === 'sw' ? 'Baada ya gharama' : 'After expenses'}
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-slate-200/90 p-2.5">
                  <div className="text-[10px] text-slate-500 font-medium">
                    {lang === 'sw' ? 'Bidhaa Stoki' : 'Active Stock'}
                  </div>
                  <div className="text-xs sm:text-sm font-mono-num font-bold text-slate-900 mt-1">
                    148 {lang === 'sw' ? 'aina' : 'SKUs'}
                  </div>
                  <div className="text-[10px] text-amber-700 font-medium mt-0.5">
                    4 {lang === 'sw' ? 'zinakwisha' : 'low stock'}
                  </div>
                </div>
              </div>

              {/* Mini Revenue Chart + Stock Indicators */}
              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-7 rounded-lg bg-white border border-slate-200/90 p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-semibold text-slate-700">
                      {lang === 'sw' ? 'Mwenendo wa Mauzo (Wiki)' : 'Weekly Sales Trend'}
                    </span>
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <div className="flex items-end gap-1.5 h-20 pt-2">
                    {[42, 58, 48, 74, 66, 88, 79].map((h, i) => (
                      <div key={i} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                        <div
                          className={`w-full rounded-t-sm ${
                            i === 5 ? 'bg-emerald-600' : 'bg-[#14538A]/80'
                          }`}
                          style={{ height: `${h}%` }}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="col-span-5 rounded-lg bg-white border border-slate-200/90 p-3 flex flex-col justify-between">
                  <div className="text-[10px] font-semibold text-slate-700 mb-1.5">
                    {lang === 'sw' ? 'Hali ya Stoki' : 'Stock Indicators'}
                  </div>
                  <div className="space-y-2 text-[10px]">
                    {[
                      { name: 'Prenatal Complex', pct: 86, tone: 'bg-emerald-600' },
                      { name: 'Omega-3 1000mg', pct: 64, tone: 'bg-[#14538A]' },
                      { name: 'NPK Foliar Boost', pct: 24, tone: 'bg-amber-500' },
                    ].map((row) => (
                      <div key={row.name}>
                        <div className="flex justify-between text-slate-600 mb-0.5">
                          <span className="truncate pr-1">{row.name}</span>
                          <span className="font-mono-num">{row.pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div className={`h-full rounded-full ${row.tone}`} style={{ width: `${row.pct}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Monitor Stand Accent */}
      <div className="mx-auto w-28 h-2.5 bg-white/15 rounded-b-lg" aria-hidden="true" />
      <p className="text-[11px] text-sky-200/75 text-center mt-2">
        {lang === 'sw'
          ? 'Mfano wa kiolesura cha FertiCare ERP — takwimu halisi za kila duka hubaki siri ndani ya akaunti yake.'
          : 'Illustrative FertiCare ERP interface — actual business metrics remain strictly private inside each shop account.'}
      </p>
    </div>
  );
};

type DemoModuleKey = 'dashboard' | 'sales' | 'stock' | 'customers' | 'reports';

export const SystemDemoShowcase: React.FC<{ lang: SiteLanguage }> = ({ lang }) => {
  const [activeModule, setActiveModule] = useState<DemoModuleKey>('dashboard');

  const tabs: Array<{ key: DemoModuleKey; labelSw: string; labelEn: string; icon: React.ReactNode }> = [
    {
      key: 'dashboard',
      labelSw: 'Dashboard Kuu',
      labelEn: 'Main Dashboard',
      icon: <LayoutGrid className="w-4 h-4 shrink-0" />,
    },
    {
      key: 'sales',
      labelSw: 'Moduli ya Mauzo',
      labelEn: 'Sales Module',
      icon: <ShoppingCart className="w-4 h-4 shrink-0" />,
    },
    {
      key: 'stock',
      labelSw: 'Moduli ya Stoki',
      labelEn: 'Stock Module',
      icon: <Package className="w-4 h-4 shrink-0" />,
    },
    {
      key: 'customers',
      labelSw: 'Usimamizi wa Wateja',
      labelEn: 'Customer Management',
      icon: <Users className="w-4 h-4 shrink-0" />,
    },
    {
      key: 'reports',
      labelSw: 'Ripoti za Kifedha',
      labelEn: 'Financial Reports',
      icon: <BarChart3 className="w-4 h-4 shrink-0" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Segmented Interactive Tab Bar */}
      <div
        role="tablist"
        aria-label={lang === 'sw' ? 'Moduli za mfumo' : 'System modules'}
        className="flex flex-wrap items-center justify-center gap-2"
      >
        {tabs.map((tab) => {
          const isActive = activeModule === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveModule(tab.key)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 border ${
                isActive
                  ? 'bg-[#0F265C] text-white border-[#0F265C] shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#0F265C]/40 hover:text-[#0F265C]'
              }`}
            >
              {tab.icon}
              {lang === 'sw' ? tab.labelSw : tab.labelEn}
            </button>
          );
        })}
      </div>

      {/* Preview Window Frame */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-[0_18px_50px_-24px_rgba(15,38,92,0.18)] overflow-hidden">
        {/* Window Top Strip */}
        <div className="bg-[#0F265C] text-white px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium">
            <span className="font-display font-bold tracking-tight">FertiCare ERP</span>
            <span aria-hidden="true" className="text-sky-300/60">·</span>
            <span className="text-sky-100">
              {lang === 'sw'
                ? tabs.find((t) => t.key === activeModule)?.labelSw
                : tabs.find((t) => t.key === activeModule)?.labelEn}
            </span>
          </div>
          <div className="text-[11px] text-sky-200/90">
            {lang === 'sw'
              ? 'Mfano wa Mwonekano wa Mfumo (Data za Mfano)'
              : 'Illustrative Module Preview (Sample Figures)'}
          </div>
        </div>
        <div className="h-[3px] flex">
          <div className="w-2/3 bg-[#0EA5E9]" />
          <div className="w-1/3 bg-[#059669]" />
        </div>

        {/* Active Module Preview Content */}
        <div className="p-5 sm:p-7 bg-[#F4F7FB]">
          {activeModule === 'dashboard' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: lang === 'sw' ? 'Jumla ya Mauzo' : 'Total Sales',
                    val: 'TZS 14,650,000',
                    sub: lang === 'sw' ? 'Miamala 112 (Mfano)' : '112 Transactions (Sample)',
                    featured: true,
                  },
                  {
                    label: lang === 'sw' ? 'Faida Halisi' : 'Net Profit',
                    val: 'TZS 4,980,000',
                    sub: lang === 'sw' ? 'Baada ya matumizi' : 'After operating expenses',
                    featured: false,
                  },
                  {
                    label: lang === 'sw' ? 'Madeni ya Wateja' : 'Receivables',
                    val: 'TZS 620,000',
                    sub: lang === 'sw' ? 'Wateja 6 wenye salio' : '6 open customer balances',
                    featured: false,
                  },
                  {
                    label: lang === 'sw' ? 'Thamani ya Stoki' : 'Inventory Value',
                    val: 'TZS 18,400,000',
                    sub: lang === 'sw' ? 'Bidhaa 164 zinapatikana' : '164 active products',
                    featured: false,
                  },
                ].map((card) => (
                  <div
                    key={card.label}
                    className={`rounded-xl p-4 border ${
                      card.featured
                        ? 'bg-gradient-to-br from-[#0F265C] to-[#14538A] text-white border-transparent'
                        : 'bg-white text-slate-900 border-slate-200'
                    }`}
                  >
                    <div className={`text-xs font-medium ${card.featured ? 'text-sky-200' : 'text-slate-500'}`}>
                      {card.label}
                    </div>
                    <div className="text-lg sm:text-xl font-mono-num font-bold mt-1.5">{card.val}</div>
                    <div className={`text-xs mt-1 ${card.featured ? 'text-sky-100/80' : 'text-slate-500'}`}>
                      {card.sub}
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 rounded-xl bg-white border border-slate-200 p-5">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <div className="text-sm font-display font-bold text-[#0F265C]">
                        {lang === 'sw' ? 'Mwenendo wa Mauzo dhidi ya Matumizi' : 'Sales vs. Operating Expenses'}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {lang === 'sw' ? 'Ulinganisho wa miezi 6 (Mfano)' : '6-month illustrative comparison'}
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-slate-600">
                      <span>{lang === 'sw' ? 'Mauzo' : 'Sales'}</span>
                      <span>·</span>
                      <span className="text-emerald-700 font-medium">{lang === 'sw' ? 'Faida' : 'Profit'}</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-6 gap-3 items-end h-36 pt-2">
                    {[
                      { m: 'Jul', s: 55, p: 32 },
                      { m: 'Aug', s: 68, p: 40 },
                      { m: 'Sep', s: 62, p: 36 },
                      { m: 'Oct', s: 80, p: 50 },
                      { m: 'Nov', s: 76, p: 47 },
                      { m: 'Dec', s: 92, p: 59 },
                    ].map((bar) => (
                      <div key={bar.m} className="flex flex-col items-center gap-1.5 h-full justify-end">
                        <div className="w-full flex items-end justify-center gap-1 h-full">
                          <div className="w-3.5 sm:w-5 rounded-t bg-[#0F265C]" style={{ height: `${bar.s}%` }} />
                          <div className="w-3.5 sm:w-5 rounded-t bg-emerald-600" style={{ height: `${bar.p}%` }} />
                        </div>
                        <span className="text-[11px] text-slate-500 font-mono-num">{bar.m}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200 p-5 flex flex-col justify-between">
                  <div>
                    <div className="text-sm font-display font-bold text-[#0F265C]">
                      {lang === 'sw' ? 'Tahadhari Muhimu' : 'Actionable Alerts'}
                    </div>
                    <ul className="mt-3 space-y-3 text-xs text-slate-700">
                      <li className="pb-2.5 border-b border-slate-100">
                        <div className="font-semibold text-slate-900">
                          {lang === 'sw' ? 'Stoki ya bidhaa 4 imepungua' : '4 items below reorder level'}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {lang === 'sw' ? 'Tayari kuagiza kutoka kwa wasambazaji' : 'Ready for supplier replenishment'}
                        </div>
                      </li>
                      <li className="pb-2.5 border-b border-slate-100">
                        <div className="font-semibold text-slate-900">
                          {lang === 'sw' ? 'Ufuatiliaji wa wateja 5 leo' : '5 customer follow-ups due today'}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {lang === 'sw' ? 'Tuma ujumbe wa SMS au WhatsApp moja kwa moja' : 'Send direct SMS or WhatsApp check-ins'}
                        </div>
                      </li>
                      <li>
                        <div className="font-semibold text-slate-900">
                          {lang === 'sw' ? 'Oda 3 zinasubiri usafirishaji' : '3 orders awaiting dispatch'}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {lang === 'sw' ? 'Zimekamilika kufungashwa' : 'Packed and ready for courier'}
                        </div>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeModule === 'sales' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-display font-bold text-[#0F265C]">
                    {lang === 'sw' ? 'Jedwali la Mauzo na Risiti za Kidijitali' : 'Sales Register & Digital Receipts'}
                  </div>
                  <div className="text-xs text-slate-500">
                    {lang === 'sw'
                      ? 'Malipo kamili, nusu au mkopo — bei za kununulia zinabaki siri kwa mmiliki'
                      : 'Full, partial, or credit payments — buying costs remain strictly private to owners'}
                  </div>
                </div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                  <Receipt className="w-4 h-4" />
                  {lang === 'sw' ? 'Risiti za PDF & Printa' : 'PDF & Printable Receipts'}
                </div>
              </div>
              <div className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">{lang === 'sw' ? 'Tarehe' : 'Date'}</th>
                      <th className="px-4 py-3 font-semibold">{lang === 'sw' ? 'Risiti' : 'Receipt'}</th>
                      <th className="px-4 py-3 font-semibold">{lang === 'sw' ? 'Mteja (Mfano)' : 'Customer (Sample)'}</th>
                      <th className="px-4 py-3 font-semibold">{lang === 'sw' ? 'Bidhaa' : 'Items'}</th>
                      <th className="px-4 py-3 font-semibold text-right">{lang === 'sw' ? 'Jumla' : 'Total'}</th>
                      <th className="px-4 py-3 font-semibold text-right">{lang === 'sw' ? 'Salio' : 'Balance'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[
                      { d: '2026-12-24', r: 'FC-2026-0412', c: 'Sample Walk-in A', i: 'Vitamin D3 10,000 IU ×1', t: 'TZS 120,000', b: 'Paid' },
                      { d: '2026-12-24', r: 'FC-2026-0411', c: 'Sample Client B', i: 'Omega-3 Fish Oil ×2', t: 'TZS 160,000', b: 'TZS 40,000' },
                      { d: '2026-12-23', r: 'FC-2026-0410', c: 'Sample Agro Client C', i: 'NPK Foliar 5L ×3', t: 'TZS 195,000', b: 'Paid' },
                    ].map((row) => (
                      <tr key={row.r}>
                        <td className="px-4 py-3 font-mono-num text-slate-600">{row.d}</td>
                        <td className="px-4 py-3 font-mono-num font-semibold text-[#0F265C]">{row.r}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">{row.c}</td>
                        <td className="px-4 py-3 text-slate-600">{row.i}</td>
                        <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900">{row.t}</td>
                        <td className={`px-4 py-3 text-right font-mono-num font-semibold ${row.b === 'Paid' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {row.b}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeModule === 'stock' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                {
                  name: 'Prenatal Folic Acid + DHA',
                  cat: lang === 'sw' ? 'Virutubisho' : 'Supplements',
                  sell: 'TZS 150,000',
                  stock: '34 pcs',
                  exp: '2027-08',
                  status: lang === 'sw' ? 'Inapatikana' : 'In Stock',
                  ok: true,
                },
                {
                  name: 'Amoxicillin 500mg Caps',
                  cat: lang === 'sw' ? 'Dawa za Famasi' : 'Pharmacy',
                  sell: 'TZS 18,000',
                  stock: '6 boxes',
                  exp: '2027-02',
                  status: lang === 'sw' ? 'Stoki Ndogo' : 'Low Stock',
                  ok: false,
                },
                {
                  name: 'Organic Humic Fertilizer 10kg',
                  cat: lang === 'sw' ? 'Pembejeo za Kilimo' : 'Agro-Inputs',
                  sell: 'TZS 65,000',
                  stock: '42 bags',
                  exp: '2028-04',
                  status: lang === 'sw' ? 'Inapatikana' : 'In Stock',
                  ok: true,
                },
              ].map((item) => (
                <div key={item.name} className="rounded-xl bg-white border border-slate-200 p-4 space-y-3">
                  <div>
                    <div className="text-xs text-slate-500">{item.cat}</div>
                    <div className="text-sm font-display font-bold text-slate-900 mt-0.5">{item.name}</div>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
                    <span className="text-base font-mono-num font-bold text-[#0F265C]">{item.sell}</span>
                    <span className="text-xs font-mono-num text-slate-600">{item.stock}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Expiry: <span className="font-mono-num">{item.exp}</span></span>
                    <span className={`font-semibold ${item.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {item.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeModule === 'customers' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-white border border-slate-200 p-5 space-y-3">
                <div className="text-sm font-display font-bold text-[#0F265C]">
                  {lang === 'sw' ? 'Kumbukumbu Kamili ya Mteja' : 'Unified Customer Profiles'}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'sw'
                    ? 'Tafuta mteja kwa jina au namba ya simu wakati wa kurekodi mauzo, angalia historia yake ya manunuzi, salio la madeni na tarehe ya ufuatiliaji unaofuata.'
                    : 'Search saved customers by name or phone while recording a sale, view purchase history, track outstanding credit balances, and log follow-up conversations.'}
                </p>
                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="rounded-lg bg-slate-50 p-3 border border-slate-200/80">
                    <div className="text-[11px] text-slate-500">{lang === 'sw' ? 'Utafutaji wa Haraka' : 'Instant Lookup'}</div>
                    <div className="text-xs font-semibold text-slate-900 mt-0.5">
                      {lang === 'sw' ? 'Jina · Simu · Eneo' : 'Name · Phone · Location'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 border border-slate-200/80">
                    <div className="text-[11px] text-slate-500">{lang === 'sw' ? 'Mawasiliano' : 'Outreach'}</div>
                    <div className="text-xs font-semibold text-emerald-700 mt-0.5">SMS & WhatsApp</div>
                  </div>
                </div>
              </div>
              <div className="rounded-xl bg-white border border-slate-200 p-5 space-y-3">
                <div className="text-sm font-display font-bold text-[#0F265C]">
                  {lang === 'sw' ? 'Ratiba ya Ufuatiliaji na Madeni' : 'Follow-up & Debt Ledger'}
                </div>
                <ul className="space-y-2.5 text-xs text-slate-700">
                  {[
                    lang === 'sw'
                      ? 'Kumbusho la kiotomatiki kwa wateja wanaokaribia kumaliza dozi au virutubisho'
                      : 'Scheduled reminders for customers approaching supplement refill dates',
                    lang === 'sw'
                      ? 'Ufuatiliaji wa malipo ya awamu kwa uwazi bila kuchanganya hesabu'
                      : 'Clear instalment payment tracking without manual ledger errors',
                    lang === 'sw'
                      ? 'Historia ya mazungumzo ya timu yako yote sehemu moja'
                      : 'Shared team conversation notes across staff shifts',
                  ].map((pt) => (
                    <li key={pt} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {activeModule === 'reports' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                {
                  title: lang === 'sw' ? 'Taarifa ya Faida na Hasara' : 'Profit & Loss Statement',
                  metric: 'TZS 4,980,000',
                  desc: lang === 'sw'
                    ? 'Hukokotoa mauzo halisi ukitoa gharama za bidhaa na matumizi yote ya uendeshaji.'
                    : 'Automatically deducts locked cost of goods sold and operating expenses from net sales.',
                },
                {
                  title: lang === 'sw' ? 'Mtiririko wa Fedha (Cashflow)' : 'Payments & Cashflow Summary',
                  metric: 'TZS 14,030,000',
                  desc: lang === 'sw'
                    ? 'Tofautisha pesa taslimu, malipo ya simu (M-Pesa/Mixx), benki na mikopo ya wateja.'
                    : 'Break down collections across Cash, Mobile Money, Bank Transfers, and Credit receivables.',
                },
                {
                  title: lang === 'sw' ? 'Uhamishaji wa Excel & CSV' : 'Excel & CSV Exports',
                  metric: '1-Click Export',
                  desc: lang === 'sw'
                    ? 'Pakua ripoti za mauzo, matumizi na stoki kwa ajili ya ukaguzi wa mahesabu au usimamizi.'
                    : 'Download clean spreadsheets for accounting reviews, tax compliance, and management meetings.',
                },
              ].map((rep) => (
                <div key={rep.title} className="rounded-xl bg-white border border-slate-200 p-5 space-y-2.5">
                  <div className="text-xs font-semibold text-emerald-700 font-mono-num">{rep.metric}</div>
                  <div className="text-sm font-display font-bold text-[#0F265C]">{rep.title}</div>
                  <p className="text-xs text-slate-600 leading-relaxed">{rep.desc}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
