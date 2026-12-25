import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  MessageSquare,
  Phone,
  Plus,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { auth } from '../lib/firebase';
import {
  createFollowUp,
  logFollowUpContact,
  updateFollowUpStatus,
} from '../lib/firestoreService';
import {
  formatDate,
  formatDateTime,
  normalizeTanzanianPhone,
  todayIsoDate,
} from '../lib/format';
import type {
  Customer,
  FollowUpItem,
  FollowUpStatus,
  Sale,
  Tenant,
} from '../types/erp';

interface FollowUpsViewProps {
  tenant: Tenant;
  customers: Customer[];
  sales: Sale[];
  followUps: FollowUpItem[];
  canWrite: boolean;
  readOnlyReason?: string;
  onRefresh: () => Promise<void>;
}

interface AiSuggestion {
  customerId: string;
  customerName: string;
  customerPhone: string;
  dueDate: string;
  reason: string;
  recommendedAction: string;
}

type StatusFilter = FollowUpStatus | 'all';

export function FollowUpsView({
  tenant,
  customers,
  sales,
  followUps,
  canWrite,
  readOnlyReason,
  onRefresh,
}: FollowUpsViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [showNewModal, setShowNewModal] = useState(false);
  const [logModalItem, setLogModalItem] = useState<FollowUpItem | null>(null);
  const [rescheduleItem, setRescheduleItem] = useState<FollowUpItem | null>(null);
  const [newDueDate, setNewDueDate] = useState(todayIsoDate());

  // New follow-up form
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [dueDate, setDueDate] = useState(todayIsoDate());
  const [reason, setReason] = useState('');
  const [recommendedAction, setRecommendedAction] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');

  // Log contact form
  const [contactMethod, setContactMethod] = useState<'call' | 'whatsapp' | 'sms' | 'in_person'>('call');
  const [contactNotes, setContactNotes] = useState('');
  const [contactOutcome, setContactOutcome] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [nextStatus, setNextStatus] = useState<FollowUpStatus>('contacted');

  // Msaidizi AI suggestions
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<AiSuggestion[]>([]);
  const [addedAiIds, setAddedAiIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const today = todayIsoDate();

  // Compute effective status (overdue / due_today dynamically for open items)
  const enrichedFollowUps = useMemo(() => {
    return followUps.map((f) => {
      let effectiveStatus = f.status;
      if (f.status !== 'completed' && f.status !== 'contacted' && f.status !== 'interested' && f.dueDate) {
        if (f.dueDate < today) effectiveStatus = 'overdue';
        else if (f.dueDate === today) effectiveStatus = 'due_today';
        else effectiveStatus = 'upcoming';
      }
      return { ...f, effectiveStatus };
    });
  }, [followUps, today]);

  const counts = useMemo(() => {
    return {
      overdue: enrichedFollowUps.filter((f) => f.effectiveStatus === 'overdue').length,
      due_today: enrichedFollowUps.filter((f) => f.effectiveStatus === 'due_today').length,
      upcoming: enrichedFollowUps.filter((f) => f.effectiveStatus === 'upcoming').length,
      interested: enrichedFollowUps.filter((f) => f.effectiveStatus === 'interested').length,
      contacted: enrichedFollowUps.filter((f) => f.effectiveStatus === 'contacted').length,
      completed: enrichedFollowUps.filter((f) => f.effectiveStatus === 'completed').length,
      all: enrichedFollowUps.length,
    };
  }, [enrichedFollowUps]);

  const filteredItems = useMemo(() => {
    if (statusFilter === 'all') return enrichedFollowUps;
    return enrichedFollowUps.filter((f) => f.effectiveStatus === statusFilter);
  }, [enrichedFollowUps, statusFilter]);

  const getCustomerPurchaseContext = (customerId: string) => {
    const custSales = sales.filter((s) => s.customerId === customerId && s.status !== 'cancelled');
    const lastSale = custSales[0];
    return {
      lastVisitDate: lastSale?.saleDate || '',
      summary: lastSale
        ? lastSale.items.map((i) => `${i.name} ×${i.qty}`).slice(0, 3).join(', ')
        : '',
    };
  };

  const handleAskMsaidizi = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setLoadingAi(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/ai/follow-up-suggestions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ tenantId: tenant.id }),
      });
      const data = (await resp.json()) as {
        summary?: string;
        suggestions?: AiSuggestion[];
        error?: string;
      };
      if (!resp.ok) {
        setBanner({ type: 'error', text: data.error || 'Could not load Msaidizi suggestions.' });
        return;
      }
      setAiSummary(data.summary || 'Msaidizi analyzed your customer care records.');
      setAiSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'AI request failed.' });
    } finally {
      setLoadingAi(false);
    }
  };

  const handleAddAiSuggestion = async (s: AiSuggestion) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      const ctx = getCustomerPurchaseContext(s.customerId);
      await createFollowUp(tenant.id, {
        customerId: s.customerId,
        customerName: s.customerName,
        customerPhone: s.customerPhone,
        dueDate: s.dueDate || today,
        reason: s.reason,
        recommendedAction: s.recommendedAction,
        lastVisitDate: ctx.lastVisitDate,
        previousPurchasesSummary: ctx.summary,
      });
      setAddedAiIds((prev) => [...prev, s.customerId]);
      setBanner({ type: 'success', text: `Added follow-up for ${s.customerName} to your board.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to add follow-up.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const cust = customers.find((c) => c.id === selectedCustomerId);
    const name = cust?.fullName || manualName.trim();
    const phone = cust?.phone || manualPhone.trim();
    if (!name || !reason.trim()) {
      setBanner({ type: 'error', text: 'Customer name and follow-up reason are required.' });
      return;
    }

    setSaving(true);
    try {
      const ctx = cust ? getCustomerPurchaseContext(cust.id) : { lastVisitDate: '', summary: '' };
      await createFollowUp(tenant.id, {
        customerId: cust?.id || '',
        customerName: name,
        customerPhone: phone,
        dueDate: dueDate || today,
        reason: reason.trim(),
        recommendedAction: recommendedAction.trim(),
        lastVisitDate: ctx.lastVisitDate,
        previousPurchasesSummary: ctx.summary,
        customerNotes: customerNotes.trim() || cust?.notes || '',
      });
      setShowNewModal(false);
      setSelectedCustomerId('');
      setManualName('');
      setManualPhone('');
      setReason('');
      setRecommendedAction('');
      setCustomerNotes('');
      setBanner({ type: 'success', text: `Scheduled follow-up for ${name}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to create follow-up.' });
    } finally {
      setSaving(false);
    }
  };

  const handleLogContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !logModalItem) return;
    if (!contactNotes.trim()) return;
    setSaving(true);
    try {
      await logFollowUpContact(tenant.id, logModalItem, {
        method: contactMethod,
        notes: contactNotes.trim(),
        outcome: contactOutcome.trim() || 'Contact logged',
        nextFollowUpDate,
        nextStatus,
      });
      setLogModalItem(null);
      setContactNotes('');
      setContactOutcome('');
      setNextFollowUpDate('');
      setBanner({ type: 'success', text: `Logged care contact for ${logModalItem.customerName}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to log contact.' });
    } finally {
      setSaving(false);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !rescheduleItem || !newDueDate) return;
    setSaving(true);
    try {
      const nextSt: FollowUpStatus =
        newDueDate < today ? 'overdue' : newDueDate === today ? 'due_today' : 'upcoming';
      await updateFollowUpStatus(tenant.id, rescheduleItem.id, {
        dueDate: newDueDate,
        status: nextSt,
      });
      setRescheduleItem(null);
      setBanner({ type: 'success', text: `Rescheduled ${rescheduleItem.customerName} to ${formatDate(newDueDate)}.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to reschedule.' });
    } finally {
      setSaving(false);
    }
  };

  const handleMarkDone = async (item: FollowUpItem) => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await updateFollowUpStatus(tenant.id, item.id, { status: 'completed' });
      setBanner({ type: 'success', text: `Marked follow-up for ${item.customerName} as completed.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update status.' });
    } finally {
      setSaving(false);
    }
  };

  const statusPillStyle = (s: FollowUpStatus) => {
    switch (s) {
      case 'overdue':
        return 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
      case 'due_today':
        return 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800';
      case 'upcoming':
        return 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';
      case 'interested':
        return 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800';
      case 'contacted':
        return 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800';
      case 'completed':
        return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="PATIENTS & FOLLOW-UPS"
        title="Customer Care"
        subtitle="Refill reminders, post-dispensing check-ins, conversation logs, and Msaidizi care suggestions."
        icon={<UserCheck className="w-4 h-4 text-white" />}
        actions={
          <>
            <button
              type="button"
              disabled={loadingAi}
              onClick={handleAskMsaidizi}
              className="erp-btn-hero-secondary disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {loadingAi ? 'Analyzing records...' : 'Ask Msaidizi'}
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="erp-btn-hero-primary"
              >
                <Plus className="w-4 h-4" />
                New Follow-up
              </button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          label="Attention Needed"
          value={(counts.overdue + counts.due_today).toLocaleString()}
          sub={`${counts.overdue} overdue · ${counts.due_today} due today`}
          icon={<AlertTriangle className="w-5 h-5" />}
          featured
        />
        <ErpStatCard
          label="Upcoming Check-ins"
          value={counts.upcoming.toLocaleString()}
          sub="Scheduled future reminders"
          icon={<Calendar className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="Active Conversations"
          value={(counts.contacted + counts.interested).toLocaleString()}
          sub={`${counts.interested} interested · ${counts.contacted} contacted`}
          icon={<MessageSquare className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="Completed Care"
          value={counts.completed.toLocaleString()}
          sub={`Out of ${counts.all} total follow-ups`}
          icon={<CheckCircle2 className="w-5 h-5" />}
          tone="emerald"
        />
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
          <button type="button" onClick={() => setBanner(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Msaidizi AI Recommendations Panel */}
      {aiSummary && (
        <div className="bg-gradient-to-br from-[#0F2557] to-[#1E40AF] text-white rounded-2xl p-5 shadow-md space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-200">
                <Sparkles className="w-3.5 h-3.5" />
                Msaidizi Customer Care Suggestions
              </div>
              <p className="text-xs sm:text-sm text-slate-100 mt-1">{aiSummary}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAiSummary(null);
                setAiSuggestions([]);
              }}
              className="p-1 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {aiSuggestions.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {aiSuggestions.map((s, idx) => {
                const added = addedAiIds.includes(s.customerId);
                return (
                  <div
                    key={`${s.customerId}_${idx}`}
                    className="p-3.5 rounded-xl bg-white/10 backdrop-blur-xs border border-white/15 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm">{s.customerName}</span>
                        <span className="text-[11px] font-mono-num text-sky-200">{s.dueDate}</span>
                      </div>
                      <p className="text-xs text-slate-200 mt-1">{s.reason}</p>
                      {s.recommendedAction && (
                        <p className="text-[11px] text-sky-200 mt-1">
                          Recommended: {s.recommendedAction}
                        </p>
                      )}
                    </div>
                    {canWrite && (
                      <button
                        type="button"
                        disabled={added || saving}
                        onClick={() => handleAddAiSuggestion(s)}
                        className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white text-[#0F2557] hover:bg-sky-50 disabled:opacity-60"
                      >
                        {added ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Added to Board
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            Add to Board
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 7 Status Count Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'overdue', label: 'Overdue', count: counts.overdue },
            { id: 'due_today', label: 'Due today', count: counts.due_today },
            { id: 'upcoming', label: 'Upcoming', count: counts.upcoming },
            { id: 'interested', label: 'Interested', count: counts.interested },
            { id: 'contacted', label: 'Contacted', count: counts.contacted },
            { id: 'completed', label: 'Completed', count: counts.completed },
            { id: 'all', label: 'All', count: counts.all },
          ] as const
        ).map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setStatusFilter(chip.id)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors ${
              statusFilter === chip.id
                ? 'bg-[#132B67] text-white border-[#132B67]'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <span>{chip.label}</span>
            <span
              className={`px-1.5 py-0.5 text-[11px] font-mono-num rounded-md ${
                statusFilter === chip.id
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {chip.count}
            </span>
          </button>
        ))}
      </div>

      {/* Follow-up Cards */}
      {filteredItems.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 rounded-2xl shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)]">
          <ErpEmptyState
            icon={<UserCheck className="w-6 h-6" />}
            title="No follow-ups in this category"
            description='Create a follow-up manually or click "Ask Msaidizi" for care check-in recommendations.'
            action={
              canWrite ? (
                <button
                  type="button"
                  onClick={() => setShowNewModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Schedule Follow-up
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredItems.map((item) => {
            const waNorm = normalizeTanzanianPhone(item.customerPhone || '');
            const waUrl = waNorm
              ? `https://wa.me/${waNorm}?text=${encodeURIComponent(
                  `Hello ${item.customerName}, checking in from ${tenant.name} regarding ${item.reason}.`
                )}`
              : '';
            return (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-base text-slate-900 dark:text-white">
                        {item.customerName}
                      </div>
                      <div className="text-xs font-mono-num text-slate-500">
                        {item.customerPhone || 'No phone'}
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 text-[11px] font-bold uppercase rounded-md border ${statusPillStyle(
                        item.effectiveStatus
                      )}`}
                    >
                      {item.effectiveStatus.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="text-xs space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">{item.reason}</div>
                    {item.recommendedAction && (
                      <div className="text-slate-600 dark:text-slate-400">
                        Next step: {item.recommendedAction}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        Due: {formatDate(item.dueDate)}
                      </span>
                      {item.lastVisitDate && (
                        <span>Last visit: {formatDate(item.lastVisitDate)}</span>
                      )}
                    </div>
                    {item.previousPurchasesSummary && (
                      <div className="text-[11px] text-slate-500">
                        Previous purchase: {item.previousPurchasesSummary}
                      </div>
                    )}
                  </div>

                  {/* Conversation History */}
                  {item.conversations && item.conversations.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Conversation Log ({item.conversations.length})
                      </div>
                      {item.conversations.slice(-3).map((conv, idx) => (
                        <div
                          key={idx}
                          className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-[11px] text-slate-700 dark:text-slate-300"
                        >
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span className="font-semibold uppercase">
                              {conv.method} · {conv.staffName}
                            </span>
                            <span>{formatDateTime(conv.date)}</span>
                          </div>
                          <div className="mt-0.5">{conv.notes}</div>
                          {conv.outcome && (
                            <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                              Outcome: {conv.outcome}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Card Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  {item.customerPhone && (
                    <a
                      href={`tel:${item.customerPhone}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call
                    </a>
                  )}
                  {waUrl && (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 rounded-lg"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      WhatsApp
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {canWrite && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setLogModalItem(item);
                          setNextStatus(item.effectiveStatus === 'completed' ? 'completed' : 'contacted');
                          setNextFollowUpDate('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-lg"
                      >
                        Log Contact
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRescheduleItem(item);
                          setNewDueDate(item.dueDate || today);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        Reschedule
                      </button>
                      {item.effectiveStatus !== 'completed' && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleMarkDone(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Done
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* New Follow-up Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">New Care Follow-up</h3>
              <button type="button" onClick={() => setShowNewModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateFollowUp} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Registered customer
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => {
                    const c = customers.find((x) => x.id === e.target.value);
                    setSelectedCustomerId(e.target.value);
                    if (c) {
                      setManualName(c.fullName);
                      setManualPhone(c.phone);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">Select customer (or type below)...</option>
                  {customers.filter((c) => !c.archived).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer name *
                  </label>
                  <input
                    type="text"
                    required
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Due date *
                </label>
                <input
                  type="date"
                  required
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Reason for follow-up *
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. 14-day fertility supplement progress check"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Recommended action
                </label>
                <input
                  type="text"
                  value={recommendedAction}
                  onChange={(e) => setRecommendedAction(e.target.value)}
                  placeholder="e.g. Call to confirm dosage adherence & refill date"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Schedule Follow-up'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Log Contact Modal */}
      {logModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Log Contact — {logModalItem.customerName}
              </h3>
              <button type="button" onClick={() => setLogModalItem(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleLogContact} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Contact method
                  </label>
                  <select
                    value={contactMethod}
                    onChange={(e) => setContactMethod(e.target.value as typeof contactMethod)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="call">Phone Call</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="sms">SMS</option>
                    <option value="in_person">In-Person Visit</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    New status
                  </label>
                  <select
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as FollowUpStatus)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  >
                    <option value="contacted">Contacted</option>
                    <option value="interested">Interested</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Conversation notes *
                </label>
                <textarea
                  rows={3}
                  required
                  value={contactNotes}
                  onChange={(e) => setContactNotes(e.target.value)}
                  placeholder="Summary of customer feedback and care advice given..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Outcome
                  </label>
                  <input
                    type="text"
                    value={contactOutcome}
                    onChange={(e) => setContactOutcome(e.target.value)}
                    placeholder="e.g. Will refill next Monday"
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Next follow-up date (optional)
                  </label>
                  <input
                    type="date"
                    value={nextFollowUpDate}
                    onChange={(e) => setNextFollowUpDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLogModalItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  {saving ? 'Saving...' : 'Save Contact Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduleItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl space-y-4 animate-modal-in">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Reschedule Follow-up
            </h3>
            <form onSubmit={handleReschedule} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New follow-up date
                </label>
                <input
                  type="date"
                  required
                  value={newDueDate}
                  onChange={(e) => setNewDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRescheduleItem(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  Update Date
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
