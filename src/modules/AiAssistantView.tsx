import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Lock,
  Send,
  Shield,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { ErpPageHero } from '../components/ErpUi';
import { auth } from '../lib/firebase';
import type { WorkspaceScope } from '../contexts/AuthContext';
import type { StaffPermissions, Tenant } from '../types/erp';

interface AiAssistantViewProps {
  tenant: Tenant;
  ownedShops?: Array<{ tenantId: string; tenantName?: string; tenant: Tenant }>;
  workspaceScope?: WorkspaceScope;
  isSuperAdmin?: boolean;
  canViewAdminFinancials?: boolean;
  permissions?: StaffPermissions;
  userId?: string;
  onOpenSettings?: () => void;
  onNavigateTab?: (tab: string) => void;
}

type AiScope = 'single_shop' | 'all_shops' | 'platform_admin';

interface ChatTurn {
  role: 'user' | 'model';
  text: string;
  timestamp?: number;
}

function extractDraftBlocks(text: string): { cleanText: string; drafts: string[] } {
  const drafts: string[] = [];
  const regex = /---DRAFT---([\s\S]*?)---END DRAFT---/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const body = match[1].trim();
    if (body) drafts.push(body);
  }
  const cleanText = text.replace(regex, '').trim();
  return { cleanText, drafts };
}

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({
  tenant,
  ownedShops = [],
  workspaceScope = 'single_shop',
  isSuperAdmin = false,
  canViewAdminFinancials = false,
  permissions,
  userId = 'anon',
  onOpenSettings,
  onNavigateTab,
}) => {
  const canUseAllShops = canViewAdminFinancials && ownedShops.length > 1;
  const [aiScope, setAiScope] = useState<AiScope>(
    workspaceScope === 'all_shops' && canUseAllShops ? 'all_shops' : 'single_shop'
  );

  // Keep scope valid if user switches shops or permissions change
  useEffect(() => {
    if (aiScope === 'all_shops' && !canUseAllShops) {
      setAiScope('single_shop');
    } else if (aiScope === 'platform_admin' && !isSuperAdmin) {
      setAiScope('single_shop');
    }
  }, [aiScope, canUseAllShops, isSuperAdmin]);

  // Strictly isolated conversation key per user + active shop/scope
  const storageKey = useMemo(() => {
    const scopeId =
      aiScope === 'single_shop'
        ? `shop_${tenant.id}`
        : aiScope === 'all_shops'
          ? `all_shops_${ownedShops.map((s) => s.tenantId).sort().join('_').slice(0, 40)}`
          : 'platform_admin';
    return `ferticare_ai_chat_v2_${userId}_${scopeId}`;
  }, [aiScope, tenant.id, ownedShops, userId]);

  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasCustomKnowledge, setHasCustomKnowledge] = useState<boolean | null>(null);
  const [copiedDraftKey, setCopiedDraftKey] = useState<string | null>(null);
  const [confirmDraft, setConfirmDraft] = useState<{ text: string; targetTab: string; targetLabel: string } | null>(
    null
  );
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Load isolated chat history whenever shop/scope changes
  useEffect(() => {
    setError('');
    setHasCustomKnowledge(null);
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setTurns(
            parsed
              .filter(
                (t): t is ChatTurn =>
                  t &&
                  typeof t === 'object' &&
                  (t.role === 'user' || t.role === 'model') &&
                  typeof t.text === 'string'
              )
              .slice(-30)
          );
          return;
        }
      }
    } catch {
      // Ignore malformed storage
    }
    setTurns([]);
  }, [storageKey]);

  // Persist isolated chat history
  useEffect(() => {
    try {
      if (turns.length === 0) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, JSON.stringify(turns.slice(-30)));
      }
    } catch {
      // Storage quota fallback
    }
  }, [turns, storageKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, loading]);

  const quickPrompts = useMemo(() => {
    if (aiScope === 'platform_admin') {
      return [
        'Give me an executive overview of all registered shops, active plans, and expiring subscriptions.',
        'Which business categories have the highest number of shops on the platform?',
        'Draft a polite renewal reminder announcement for shops whose subscriptions are expiring soon.',
      ];
    }

    if (aiScope === 'all_shops') {
      return [
        'Compare performance across all my shops this month — revenue, expenses, and net profit.',
        'What are my combined sales today and this month versus last month?',
        'Which shop has the highest outstanding customer debts and what collection steps should we prioritize?',
        'Which products are low in stock across my shops and what should I restock this week?',
        'Which expense categories increased this month across my branches?',
      ];
    }

    const list: string[] = [];
    const canSales = canViewAdminFinancials || Boolean(permissions?.canManageSales) || Boolean(permissions?.canViewReports);
    const canInv = canViewAdminFinancials || Boolean(permissions?.canManageInventory) || Boolean(permissions?.canManageSales);
    const canDebts = canViewAdminFinancials || Boolean(permissions?.canManageDebts) || Boolean(permissions?.canViewReports);
    const canExp = canViewAdminFinancials || Boolean(permissions?.canManageExpenses) || Boolean(permissions?.canViewReports);
    const canCust = canViewAdminFinancials || Boolean(permissions?.canManageCustomers) || Boolean(permissions?.canManageSales);

    if (canSales) {
      list.push('What are my sales today and how does this month compare to last month?');
      list.push('Which products are selling fastest in this shop?');
    }
    if (canViewAdminFinancials) {
      list.push('What is my net profit this month compared to last month, and what is driving the margin?');
    }
    if (canInv) {
      list.push('Which products are low in stock and what should I restock this week?');
    }
    if (canDebts) {
      list.push('Which customers have the highest outstanding debts and which ones are overdue?');
    }
    if (canExp) {
      list.push('Which expense categories increased this month compared to last month?');
    }
    if (canCust || canDebts) {
      list.push('Draft a polite WhatsApp/SMS follow-up message for our top overdue customer.');
    }
    list.push('Summarize our shop SOPs, customer service guidelines, and pricing policies.');

    return list;
  }, [aiScope, canViewAdminFinancials, permissions]);

  const askAssistant = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || loading) return;
    setError('');
    const nextHistory = [...turns];
    setTurns((prev) => [...prev, { role: 'user', text: q, timestamp: Date.now() }]);
    setInput('');
    setLoading(true);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Please sign in again to use the AI Assistant.');

      const resp = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          scope: aiScope,
          ownedShopIds: aiScope === 'all_shops' ? ownedShops.map((s) => s.tenantId) : undefined,
          question: q,
          history: nextHistory.slice(-10).map((t) => ({ role: t.role, text: t.text })),
        }),
      });

      const data = (await resp.json()) as {
        answer?: string;
        error?: string;
        hasCustomKnowledge?: boolean;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Request failed (${resp.status})`);
      }

      if (typeof data.hasCustomKnowledge === 'boolean') {
        setHasCustomKnowledge(data.hasCustomKnowledge);
      }

      setTurns((prev) => [
        ...prev,
        { role: 'model', text: data.answer || '', timestamp: Date.now() },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Business Assistant.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyDraft = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDraftKey(key);
      window.setTimeout(() => setCopiedDraftKey(null), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const scopeTitle =
    aiScope === 'platform_admin'
      ? 'Platform Admin Overview'
      : aiScope === 'all_shops'
        ? `ALL MY SHOPS (${ownedShops.length} Shops)`
        : `${tenant.name} (${tenant.currency})`;

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="FERTICARE INTELLIGENCE"
        title="AI Business Advisor"
        subtitle={
          aiScope === 'all_shops'
            ? `Compare performance, stock alerts, expenses, and customer debts across all ${ownedShops.length} of your shops.`
            : aiScope === 'platform_admin'
              ? 'Analyze platform-wide shop growth, subscriptions, and operational health.'
              : `Ask questions about ${tenant.name}'s live sales, inventory, customer follow-ups, debts, and custom business SOPs.`
        }
        icon={<Sparkles className="w-4 h-4 text-white" />}
        meta={
          <div className="flex flex-wrap items-center gap-3 font-mono-num">
            <span>
              Scope: <strong className="text-white">{scopeTitle}</strong>
            </span>
            {aiScope === 'single_shop' && hasCustomKnowledge === true && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-100 text-[11px] font-sans font-semibold">
                <BookOpen className="w-3 h-3" />
                Custom Shop Training Active
              </span>
            )}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canViewAdminFinancials && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="erp-btn-hero-secondary"
              >
                <BookOpen className="w-4 h-4" />
                Train Shop AI Knowledge
              </button>
            )}
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => setTurns([])}
                className="erp-btn-hero-secondary"
              >
                Clear Thread
              </button>
            )}
          </div>
        }
      />

      {/* Scope Switcher Bar (for Multi-Shop Owners & Super Admin) */}
      {(canUseAllShops || isSuperAdmin) && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAiScope('single_shop')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                aiScope === 'single_shop'
                  ? 'bg-[#0F265C] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              Current Shop ({tenant.name})
            </button>
            {canUseAllShops && (
              <button
                type="button"
                onClick={() => setAiScope('all_shops')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                  aiScope === 'all_shops'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                ALL MY SHOPS ({ownedShops.length})
              </button>
            )}
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setAiScope('platform_admin')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                  aiScope === 'platform_admin'
                    ? 'bg-indigo-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Platform Admin Overview
              </button>
            )}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 px-2">
            Conversations are automatically isolated per scope &amp; shop.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Prompt Library & Privacy Guard */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl p-5 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F265C] dark:text-white">
              <Sparkles className="w-4 h-4 text-[#0EA5E9]" />
              FertiCare AI Business Advisor
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
              Connected securely to live Firestore records with server-side role &amp; tenant verification.
              {aiScope === 'single_shop' && (
                <>
                  {' '}
                  Uses <strong className="text-slate-900 dark:text-white">{tenant.name}</strong>&apos;s real data and private shop knowledge.
                </>
              )}
            </p>

            {!canViewAdminFinancials && (
              <div className="mt-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Role-scoped view: Buying costs, profit margins, and restricted financial reports are protected on the server.
                </span>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Quick Business Questions
              </div>
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={loading}
                  onClick={() => askAssistant(prompt)}
                  className="w-full text-left p-2.5 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-[#0F265C] dark:hover:text-sky-300 border border-slate-200 dark:border-slate-700 hover:border-sky-300 rounded-xl transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Interactive Conversation */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs flex flex-col min-h-[560px] max-h-[700px]">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F265C] dark:text-white">
                {aiScope === 'all_shops'
                  ? 'Multi-Shop Executive Intelligence Chat'
                  : aiScope === 'platform_admin'
                    ? 'Platform Operations Intelligence Chat'
                    : 'Shop Operations & Financial Intelligence Chat'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active context: {scopeTitle}
              </p>
            </div>
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => setTurns([])}
                className="text-xs font-semibold text-slate-500 hover:text-[#0F265C] dark:hover:text-white"
              >
                Clear thread
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {turns.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
                <div className="w-12 h-12 rounded-2xl bg-[#EBF5FF] dark:bg-sky-950/60 text-[#162C6B] dark:text-sky-300 flex items-center justify-center mb-3">
                  <Bot className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Ask anything about {scopeTitle}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
                  Ask in English or Kiswahili about today&apos;s sales, fastest-selling products, restock priorities, overdue debts, shop SOPs, or request a customer follow-up draft.
                </p>
              </div>
            ) : (
              turns.map((turn, idx) => {
                if (turn.role === 'user') {
                  return (
                    <div key={idx} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap bg-[#162C6B] text-white">
                        {turn.text}
                      </div>
                    </div>
                  );
                }

                const { cleanText, drafts } = extractDraftBlocks(turn.text);
                return (
                  <div key={idx} className="flex flex-col items-start gap-2.5">
                    {cleanText && (
                      <div className="max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100">
                        {cleanText}
                      </div>
                    )}
                    {drafts.map((draft, dIdx) => {
                      const dKey = `${idx}_${dIdx}`;
                      return (
                        <div
                          key={dKey}
                          className="max-w-[90%] w-full rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                              Drafted Action (Review Required Before Sending)
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopyDraft(draft, dKey)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 rounded-lg hover:bg-emerald-100/60"
                              >
                                {copiedDraftKey === dKey ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    Copy Draft
                                  </>
                                )}
                              </button>
                              {onNavigateTab && aiScope === 'single_shop' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDraft({
                                      text: draft,
                                      targetTab: 'communications',
                                      targetLabel: 'SMS & Communications',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Use Draft
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap bg-white dark:bg-slate-900/80 border border-emerald-200/80 dark:border-emerald-900 rounded-xl p-3">
                            {draft}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
            {loading && (
              <div className="flex justify-start">
                <div className="px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                  Analyzing live verified records for {scopeTitle}...
                </div>
              </div>
            )}
            {error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              askAssistant(input);
            }}
            className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
          >
            <input
              type="text"
              maxLength={1500}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                aiScope === 'all_shops'
                  ? 'Ask to compare branches, check total sales, or spot low stock across shops...'
                  : 'Ask in English or Kiswahili about sales, restock, debts, SOPs, or message drafts...'
              }
              className="flex-1 px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#162C6B]/25 focus:border-[#162C6B]"
            />
            <button
              type="submit"
              disabled={loading || input.trim().length < 2}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#162C6B] hover:bg-[#0F265C] disabled:opacity-40 text-white text-sm font-semibold rounded-xl transition-colors"
            >
              <Send className="w-4 h-4" />
              Ask
            </button>
          </form>
        </div>
      </div>

      {/* Explicit Confirmation Modal Before Navigating / Using Draft */}
      {confirmDraft && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Confirm Draft Action
              </h4>
              <button
                type="button"
                onClick={() => setConfirmDraft(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              The AI Assistant never sends messages or modifies records automatically. Confirm below to copy this draft to your clipboard and open{' '}
              <strong>{confirmDraft.targetLabel}</strong> where you can review and send manually.
            </p>
            <div className="text-xs whitespace-pre-wrap p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 max-h-48 overflow-y-auto">
              {confirmDraft.text}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDraft(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(confirmDraft.text);
                  } catch {
                    // Ignore clipboard fallback
                  }
                  const tab = confirmDraft.targetTab;
                  setConfirmDraft(null);
                  onNavigateTab?.(tab);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl"
              >
                Copy &amp; Open {confirmDraft.targetLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
