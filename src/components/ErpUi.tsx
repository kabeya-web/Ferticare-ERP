import React from 'react';
import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { AnimatedFinancialValue } from './AnimatedMoney';

/**
 * Unified Base44-inspired FertiCare ERP visual system primitives.
 * Enforces one cohesive visual language across every module:
 * deep navy hero headers, featured + crisp white icon-tiled KPI cards,
 * unified pagination, loading skeletons, and clean empty states.
 */

export interface ErpPageHeroProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  icon?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}

export function ErpPageHero({
  eyebrow,
  title,
  subtitle,
  icon,
  meta,
  actions,
}: ErpPageHeroProps) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#0C1D4B] via-[#132B67] to-[#16599C] text-white px-6 py-5 sm:px-7 sm:py-6 shadow-[0_12px_32px_-16px_rgba(12,29,75,0.48)]">
      <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-sky-200/90">
            {eyebrow}
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-extrabold tracking-tight text-white flex items-center gap-2.5 text-balance">
            {icon && (
              <span className="w-8 h-8 rounded-xl bg-white/15 border border-white/15 flex items-center justify-center shrink-0">
                {icon}
              </span>
            )}
            <span className="truncate">{title}</span>
          </h1>
          <p className="text-xs sm:text-sm text-sky-100/85 max-w-2xl leading-relaxed">
            {subtitle}
          </p>
        </div>

        {(meta || actions) && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
            {meta && (
              <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 backdrop-blur-xs text-xs text-sky-50">
                {meta}
              </div>
            )}
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

export type StatTone = 'navy' | 'emerald' | 'amber' | 'sky' | 'rose' | 'violet';

const TONE_ICON_STYLES: Record<StatTone, string> = {
  navy: 'bg-[#EEF2FB] dark:bg-sky-950/60 text-[#132B67] dark:text-sky-300',
  emerald: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400',
  amber: 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400',
  sky: 'bg-[#EBF7FA] dark:bg-cyan-950/50 text-[#0891B2] dark:text-cyan-400',
  rose: 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400',
  violet: 'bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400',
};

const TONE_VALUE_STYLES: Record<StatTone, string> = {
  navy: 'text-[#0F172A] dark:text-white',
  emerald: 'text-emerald-700 dark:text-emerald-400',
  amber: 'text-amber-700 dark:text-amber-400',
  sky: 'text-[#0F172A] dark:text-white',
  rose: 'text-rose-700 dark:text-rose-400',
  violet: 'text-[#0F172A] dark:text-white',
};

export interface ErpStatCardProps {
  label: string;
  value: string | number;
  sub?: string;
  icon?: React.ReactNode;
  tone?: StatTone;
  featured?: boolean;
  onClick?: () => void;
}

export function ErpStatCard({
  label,
  value,
  sub,
  icon,
  tone = 'navy',
  featured = false,
  onClick,
}: ErpStatCardProps) {
  if (featured) {
    return (
      <div
        onClick={onClick}
        className={`rounded-2xl bg-gradient-to-br from-[#0D1E4D] via-[#132B67] to-[#1A4B84] text-white p-5 shadow-[0_10px_24px_-12px_rgba(13,30,77,0.5)] erp-card-hover ${
          onClick ? 'cursor-pointer' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-sky-200/90">
            {label}
          </div>
          {icon && (
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0 text-white">
              {icon}
            </div>
          )}
        </div>
        <div className="mt-2 text-2xl sm:text-[26px] font-kpi-num font-extrabold tracking-tight text-white">
          <AnimatedFinancialValue value={value} />
        </div>
        {sub && <div className="mt-2 text-xs text-sky-100/80">{sub}</div>}
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      className={`rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 p-5 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] erp-card-hover ${
        onClick ? 'cursor-pointer' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
          {label}
        </div>
        {icon && (
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${TONE_ICON_STYLES[tone]}`}
          >
            {icon}
          </div>
        )}
      </div>
      <div
        className={`mt-2 text-2xl sm:text-[26px] font-kpi-num font-extrabold tracking-tight ${TONE_VALUE_STYLES[tone]}`}
      >
        <AnimatedFinancialValue value={value} />
      </div>
      {sub && <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">{sub}</div>}
    </div>
  );
}

export interface ErpTablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
}

export function ErpTablePagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50],
}: ErpTablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  if (totalItems === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200/80 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-900/60 rounded-b-2xl">
      <div className="flex items-center gap-3">
        <span className="font-mono-num">
          Showing <strong className="text-slate-900 dark:text-white">{start}–{end}</strong> of{' '}
          <strong className="text-slate-900 dark:text-white">{totalItems.toLocaleString()}</strong>
        </span>
        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span>Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                onPageSizeChange(Number(e.target.value));
                onPageChange(1);
              }}
              className="px-2 py-1 text-xs font-mono-num bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>
        <span className="px-2.5 py-1.5 font-mono-num font-semibold text-slate-700 dark:text-slate-200">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export interface ErpEmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function ErpEmptyState({ icon, title, description, action }: ErpEmptyStateProps) {
  return (
    <div className="py-12 px-6 text-center flex flex-col items-center justify-center">
      <div className="w-12 h-12 rounded-2xl bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-400 flex items-center justify-center mb-3">
        {icon || <Inbox className="w-6 h-6" />}
      </div>
      <div className="text-sm font-bold text-slate-900 dark:text-white">{title}</div>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErpTableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="p-4 space-y-3">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="h-4 bg-slate-200/80 dark:bg-slate-800 rounded-md" />
          ))}
        </div>
      ))}
    </div>
  );
}
