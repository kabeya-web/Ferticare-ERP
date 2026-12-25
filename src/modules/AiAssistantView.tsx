import React, { useState } from 'react';
import { Bot, Send, Sparkles } from 'lucide-react';
import { ErpPageHero } from '../components/ErpUi';
import { auth } from '../lib/firebase';
import type { Tenant } from '../types/erp';

interface AiAssistantViewProps {
  tenant: Tenant;
}

interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

const QUICK_PROMPTS = [
  'Analyze my overall business performance and net profit margin.',
  'Which products are my most profitable, and which stock items are slow-moving?',
  'Review my expenses and suggest practical cost-reduction priorities.',
  'Summarize my outstanding customer debts and recommend a collection action plan.',
  'Generate a concise executive monthly business report for this shop.',
];

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({ tenant }) => {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const askAssistant = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || loading) return;
    setError('');
    const nextHistory = [...turns];
    setTurns((prev) => [...prev, { role: 'user', text: q }]);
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
          question: q,
          history: nextHistory.slice(-8),
        }),
      });

      const data = (await resp.json()) as { answer?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Request failed (${resp.status})`);
      }

      setTurns((prev) => [...prev, { role: 'model', text: data.answer || '' }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Business Assistant.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="FERTICARE INTELLIGENCE"
        title="AI Business Advisor"
        subtitle={`Ask questions about ${tenant.name}'s live sales, profitability, inventory turnover, expenses, and customer debts.`}
        icon={<Sparkles className="w-4 h-4 text-white" />}
        meta={
          <div className="font-mono-num">
            Scope: <strong className="text-white">{tenant.name} ({tenant.currency})</strong>
          </div>
        }
        actions={
          turns.length > 0 ? (
            <button
              type="button"
              onClick={() => setTurns([])}
              className="erp-btn-hero-secondary"
            >
              Clear Conversation
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Prompt Library */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl p-5 shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
          <div className="flex items-center gap-2 text-sm font-bold text-[#0F265C] dark:text-white">
            <Sparkles className="w-4 h-4 text-[#0EA5E9]" />
            FertiCare AI Business Advisor
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            Connected securely to <strong className="text-slate-900 dark:text-white">{tenant.name}</strong>&apos;s live Firestore records via server-side verification. Analysis is strictly isolated to your shop&apos;s inventory, sales, expenses, and debts.
          </p>
          <div className="mt-4 space-y-2">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Suggested Analyses</div>
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={loading}
                onClick={() => askAssistant(prompt)}
                className="w-full text-left p-3 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-[#0F265C] dark:hover:text-sky-300 border border-slate-200 dark:border-slate-700 hover:border-sky-300 rounded-xl transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Interactive Conversation */}
      <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs flex flex-col min-h-[540px] max-h-[680px]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#0F265C] dark:text-white">
              Financial &amp; Inventory Intelligence Chat
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tenant scope: {tenant.name} ({tenant.currency})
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
                Ask anything about {tenant.name}&apos;s live performance
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
                Ask about sales trends, top-margin supplements or medicines, slow-moving stock, expiring batches, operating expense ratios, or debt collection priorities.
              </p>
            </div>
          ) : (
            turns.map((turn, idx) => (
              <div
                key={idx}
                className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    turn.role === 'user'
                      ? 'bg-[#162C6B] text-white'
                      : 'bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {turn.text}
                </div>
              </div>
            ))
          )}
          {loading && (
            <div className="flex justify-start">
              <div className="px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                Analyzing live Firestore records for {tenant.name}...
              </div>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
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
            placeholder="Ask for a sales trend breakdown, restock plan, or P&L summary..."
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
    </div>
  );
};
