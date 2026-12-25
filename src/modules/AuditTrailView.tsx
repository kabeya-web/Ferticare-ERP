import React, { useMemo, useState } from 'react';
import { Activity, History, RefreshCw, Search, ShieldCheck, Wallet } from 'lucide-react';
import {
  ErpEmptyState,
  ErpPageHero,
  ErpStatCard,
  ErpTablePagination,
} from '../components/ErpUi';
import { formatDateTime } from '../lib/format';
import type { AuditLog, Tenant } from '../types/erp';

interface AuditTrailViewProps {
  tenant: Tenant;
  auditLogs: AuditLog[];
  onRefresh: () => Promise<void>;
}

const FINANCIAL_ACTIONS = new Set([
  'CREATE_SALE',
  'RECORD_SALE',
  'ADD_SALE_PAYMENT',
  'CANCEL_SALE',
  'UPDATE_SALE_STATUS',
  'COMPLETE_ORDER',
  'CREATE_EXPENSE',
  'UPDATE_EXPENSE',
  'VOID_EXPENSE',
  'DEBT_REPAYMENT',
  'SAVINGS_CONTRIBUTION',
  'SAVINGS_TOP_UP',
  'SAVINGS_WITHDRAWAL',
  'STOCK_ADJUSTMENT',
  'CREATE_PRODUCT',
  'UPDATE_PRODUCT',
  'DELETE_PRODUCT',
  'EXCEL_IMPORT_BATCH',
  'ROLLBACK_IMPORT_BATCH',
]);

export function AuditTrailView({ tenant, auditLogs, onRefresh }: AuditTrailViewProps) {
  const [filterMode, setFilterMode] = useState<'financial' | 'all'>('financial');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const financialCount = useMemo(
    () => auditLogs.filter((l) => FINANCIAL_ACTIONS.has(l.action)).length,
    [auditLogs]
  );

  const uniqueActorsCount = useMemo(
    () => new Set(auditLogs.map((l) => l.actorEmail || l.actorUid).filter(Boolean)).size,
    [auditLogs]
  );

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (filterMode === 'financial' && !FINANCIAL_ACTIONS.has(log.action)) {
        return false;
      }
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.summary.toLowerCase().includes(q) ||
        (log.actorName || '').toLowerCase().includes(q) ||
        log.actorEmail.toLowerCase().includes(q) ||
        log.entityType.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, filterMode, search]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedLogs = useMemo(
    () => filteredLogs.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredLogs, safePage, pageSize]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="COMPLIANCE & GOVERNANCE"
        title="Audit Trail"
        subtitle={`Immutable, append-only ledger of financial edits, stock adjustments, Excel imports, and staff changes for ${tenant.name}.`}
        icon={<History className="w-4 h-4 text-white" />}
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="erp-btn-hero-primary"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Log
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ErpStatCard
          label="Total Logged Events"
          value={auditLogs.length.toLocaleString()}
          sub="Protected append-only entries"
          icon={<History className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Financial & Stock Changes"
          value={financialCount.toLocaleString()}
          sub="Sales, expenses, debts & imports"
          icon={<Wallet className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="Active Staff Actors"
          value={uniqueActorsCount.toLocaleString()}
          sub="Unique verified user accounts"
          icon={<Activity className="w-5 h-5" />}
          tone="sky"
        />
      </div>

      <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
        <ShieldCheck className="w-4 h-4 shrink-0" />
        <span>
          Audit records are write-once and protected by Firestore Security Rules — entries cannot be edited or deleted by any staff member.
        </span>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFilterMode('financial');
                setCurrentPage(1);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors ${
                filterMode === 'financial'
                  ? 'bg-[#132B67] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70'
              }`}
            >
              Financial Changes ({financialCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterMode('all');
                setCurrentPage(1);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-colors ${
                filterMode === 'all'
                  ? 'bg-[#132B67] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70'
              }`}
            >
              All Events ({auditLogs.length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search action, user, details..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <ErpEmptyState
            icon={<History className="w-6 h-6" />}
            title="No audit events match your filter"
            description="Try switching between Financial Changes and All Events, or clear your search query."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">When</th>
                    <th className="py-3 px-3">Action</th>
                    <th className="py-3 px-3">Detail</th>
                    <th className="py-3 px-3">Previous → New</th>
                    <th className="py-3 px-4">Saved by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 text-xs font-mono-num text-slate-500 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 text-[11px] font-mono-num font-bold bg-[#EEF2FB] dark:bg-slate-800 text-[#132B67] dark:text-sky-300 rounded-md">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-800 dark:text-slate-200">
                        {log.summary}
                      </td>
                      <td className="py-3 px-3 font-mono-num text-xs text-slate-600 dark:text-slate-400">
                        {log.previousValue || log.newValue ? (
                          <span>
                            {log.previousValue || '—'} →{' '}
                            <strong className="text-slate-900 dark:text-white">{log.newValue || '—'}</strong>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 dark:text-white">{log.actorName || 'User'}</div>
                        <div className="text-[11px] text-slate-400">{log.actorEmail}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ErpTablePagination
              totalItems={filteredLogs.length}
              currentPage={safePage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
            />
          </>
        )}
      </div>
    </div>
  );
}

