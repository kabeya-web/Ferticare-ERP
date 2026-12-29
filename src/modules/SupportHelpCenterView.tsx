import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  LifeBuoy,
  MessageSquare,
  Search,
  Send,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero } from '../components/ErpUi';
import { createSupportTicket } from '../lib/firestoreService';
import { formatDateTime } from '../lib/format';
import type { SupportTicket, SupportTicketCategory, Tenant } from '../types/erp';

interface SupportHelpCenterViewProps {
  tenant: Tenant;
  tickets: SupportTicket[];
  language?: 'en' | 'sw';
  onRefresh: () => Promise<void>;
}

interface GuideArticle {
  id: string;
  section: string;
  titleEn: string;
  titleSw: string;
  stepsEn: string[];
  stepsSw: string[];
}

const GUIDE_ARTICLES: GuideArticle[] = [
  {
    id: 'pos',
    section: 'Pharmacy POS & Thermal Receipts',
    titleEn: 'How to process fast POS sales and print thermal receipts',
    titleSw: 'Jinsi ya kufanya mauzo ya haraka POS na kuchapisha risiti ya thermal',
    stepsEn: [
      'Open POS from the left menu and search medicines by brand name, generic name, SKU, or barcode.',
      'Click an in-stock medicine to add it to the cart. Expired and out-of-stock items are automatically blocked.',
      'Select a saved customer or leave as Walk-in Customer, pick payment method, and enter amount tendered.',
      'Click Complete Sale to deduct stock automatically and open the standardized 80mm / 58mm EFD-style thermal receipt.',
    ],
    stepsSw: [
      'Fungua POS upande wa kushoto na utafute dawa kwa jina, generic, SKU, au barcode.',
      'Bofya dawa iliyopo stoo kuiongeza kwenye kapu. Dawa zilizoisha muda au zilizoisha stoo haziwezi kuuzwa.',
      'Chagua mteja au acha Walk-in Customer, chagua njia ya malipo, na weka kiasi kilicholipwa.',
      'Bofya Complete Sale kupunguza stoo kiotomatiki na kufungua risiti ya thermal ya 80mm / 58mm.',
    ],
  },
  {
    id: 'catalogue',
    section: 'Catalogue Management',
    titleEn: 'Managing medicine visibility, stock, and duplicate detection',
    titleSw: 'Kusimamia katalogi ya dawa, mwonekano mtandaoni, na kugundua nakala',
    stepsEn: [
      'Use the 6 summary cards (Total Catalogue, Visible, Hidden, Mapped, In Stock, Duplicates) to filter your catalogue instantly.',
      'Visibility (Visible/Hidden online) is independent from Stock Status — you can edit out-of-stock medicines anytime without hiding or losing their listing.',
      'Always fill in medicine description, intended use, dosage information, and precautions so customers make informed orders.',
    ],
    stepsSw: [
      'Tumia kadi 6 za muhtasari (Total Catalogue, Visible, Hidden, Mapped, In Stock, Duplicates) kuchuja dawa haraka.',
      'Mwonekano (Visible/Hidden) hautegemei hali ya stoo — unaweza kuhariri dawa hata zikiwa zimeisha stoo (Out of Stock).',
      'Jaza maelezo ya dawa, matumizi, kipimo, na tahadhari ili wateja wapate taarifa sahihi kabla ya kuagiza.',
    ],
  },
  {
    id: 'inventory',
    section: 'Inventory Management',
    titleEn: 'Receiving stock, transfers, stock taking, losses, and pre-orders',
    titleSw: 'Kupokea mzigo, uhamisho wa stoo, kuhesabu stoo, hasara, na pre-order',
    stepsEn: [
      'Use Receive Stock to record incoming batches with expiry dates and buying costs (Owner only).',
      'Use Manage Transfers for outgoing/incoming branch transfers — stock only updates when approved and completed.',
      'Run physical Stock Taking periodically to compare counted quantities against system stock and post variances.',
      'Log damaged or expired items under Track Losses and Adjustments, supplier restocks under Make Orders, and customer requests under Pre-Order Book.',
    ],
    stepsSw: [
      'Tumia Receive Stock kuingiza mzigo mpya pamoja na batch, tarehe ya kuisha muda, na bei ya manunuzi.',
      'Tumia Manage Transfers kuhamisha dawa kwenda au kutoka tawi jingine — stoo inabadilika baada ya kuidhinishwa.',
      'Fanya Stock Taking mara kwa mara kulinganisha stoo halisi na ya mfumo na kurekebisha tofauti.',
      'Rekodi uharibifu au dawa zilizoisha muda katika Track Losses, oda za wasambazaji katika Make Orders, na maombi ya wateja katika Pre-Order Book.',
    ],
  },
  {
    id: 'reports',
    section: 'Reports & Track Expenses',
    titleEn: 'Profit & Loss, Petty Cash, and exporting Excel / CSV reports',
    titleSw: 'Ripoti ya Faida na Hasara, Petty Cash, na kupakua Excel / CSV',
    stepsEn: [
      'Open Reports to access all 9 pharmacy reports including Online Sales, Dormant Stock, Top Selling, Profit & Loss, Annual P&L, and Stock Balance.',
      'Use Today, This Week, This Month, This Year, or Custom Date Range filters and export to CSV, Excel (.xlsx), or Print.',
      'Under Track Expenses, manage operating costs and your Petty Cash float — all active expenses flow into Profit & Loss automatically.',
    ],
    stepsSw: [
      'Fungua Reports kupata ripoti zote 9 za famasi ikiwemo Online Sales, Dormant Stock, Top Selling, Profit & Loss, Annual P&L, na Stock Balance.',
      'Chuja kwa leo, wiki, mwezi, mwaka, au tarehe maalum na pakua CSV, Excel (.xlsx), au chapisha.',
      'Katika Track Expenses, rekodi matumizi ya kila siku na Petty Cash — matumizi yote yanaingia moja kwa moja kwenye Profit & Loss.',
    ],
  },
  {
    id: 'billing',
    section: 'Billing & Subscription',
    titleEn: 'Upgrading your subscription plan and account security',
    titleSw: 'Kuhuisha kifurushi cha usajili na usalama wa akaunti',
    stepsEn: [
      'Open Billing and Subscription to review your current plan, start date, expiry date, remaining days, and payment receipts.',
      'Select any official package (1 Month, 3 Months, 6 Months, or 1 Year) and submit your Mobile Money or CRDB Bank reference for System Admin verification.',
      'Change your password or switch between assigned workspaces anytime from the top-right profile menu.',
    ],
    stepsSw: [
      'Fungua Billing and Subscription kuona kifurushi chako, tarehe ya kuanza, tarehe ya kuisha, siku zilizobaki, na risiti za malipo.',
      'Chagua kifurushi rasmi (Mwezi 1, Miezi 3, Miezi 6, au Mwaka 1) kisha tuma namba ya muamala kwa ajili ya uthibitisho wa System Admin.',
      'Badilisha nenosiri au hamia kwenye duka lingine uliloruhusiwa kupitia menyu ya wasifu juu kulia.',
    ],
  },
];

export function SupportHelpCenterView({
  tenant,
  tickets,
  language = 'en',
  onRefresh,
}: SupportHelpCenterViewProps) {
  const [section, setSection] = useState<'support' | 'docs'>('support');
  const [category, setCategory] = useState<SupportTicketCategory>('question');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [docSearch, setDocSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string>(GUIDE_ARTICLES[0].id);
  const isSw = language === 'sw';

  const filteredGuides = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return GUIDE_ARTICLES;
    return GUIDE_ARTICLES.filter(
      (g) =>
        g.section.toLowerCase().includes(q) ||
        g.titleEn.toLowerCase().includes(q) ||
        g.titleSw.toLowerCase().includes(q) ||
        g.stepsEn.some((s) => s.toLowerCase().includes(q)) ||
        g.stepsSw.some((s) => s.toLowerCase().includes(q))
    );
  }, [docSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      await createSupportTicket(tenant, {
        category,
        priority,
        subject: subject.trim(),
        message: message.trim(),
      });
      setSubject('');
      setMessage('');
      setBanner({
        type: 'success',
        text: isSw
          ? 'Ombi lako limetumwa kwa timu ya msaada. Utapata majibu hapa.'
          : 'Your support ticket has been submitted to System Admin. Replies will appear below.',
      });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to submit support ticket.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 animate-erp-in max-w-6xl">
      <ErpPageHero
        eyebrow="SUPPORT & HELP CENTER"
        title="Support and Help Center"
        subtitle="Submit questions, technical issues, or feedback directly to platform support, or browse step-by-step training guides."
        icon={<LifeBuoy className="w-4 h-4 text-white" />}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSection('support')}
              className={section === 'support' ? 'erp-btn-hero-primary' : 'erp-btn-hero-secondary'}
            >
              <MessageSquare className="w-4 h-4" />
              1. Feedback &amp; Support
            </button>
            <button
              type="button"
              onClick={() => setSection('docs')}
              className={section === 'docs' ? 'erp-btn-hero-primary' : 'erp-btn-hero-secondary'}
            >
              <BookOpen className="w-4 h-4" />
              2. Training &amp; Documentation
            </button>
          </div>
        }
      />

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

      {section === 'support' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
              Submit Feedback or Support Request
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="question">Question</option>
                  <option value="technical_issue">Technical Issue</option>
                  <option value="billing">Billing &amp; Subscription</option>
                  <option value="suggestion">Suggestion / Feature Request</option>
                  <option value="complaint">Complaint</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high')}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Subject *</label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief summary of your question or issue"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Message *</label>
              <textarea
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Provide details so our support team can help quickly..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <Send className="w-4 h-4" />
              {saving ? 'Submitting...' : 'Submit Ticket'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Your Submitted Tickets ({tickets.length})
            </h3>
            {tickets.length === 0 ? (
              <ErpEmptyState
                icon={<HelpCircle className="w-6 h-6" />}
                title="No support tickets yet"
                description="Submit a question, suggestion, or technical issue using the form on the left."
              />
            ) : (
              <div className="space-y-3">
                {tickets.map((tk) => (
                  <div
                    key={tk.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-900 dark:text-white">{tk.subject}</div>
                      <div className="flex items-center gap-1.5">
                        {tk.category && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                            {tk.category.replace('_', ' ')}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                            tk.status === 'resolved' || tk.status === 'closed'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : tk.status === 'in_progress'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {tk.status.replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{tk.message}</p>
                    <div className="text-[11px] text-slate-400">{formatDateTime(tk.createdAt)}</div>
                    {tk.adminReply && (
                      <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200">
                        <strong>Support Reply:</strong> {tk.adminReply}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* SECTION 2: TRAINING & DOCUMENTATION */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isSw ? 'Mafunzo na Mwongozo wa Mfumo' : 'System Training & User Documentation'}
              </h3>
              <p className="text-xs text-slate-500">
                {isSw
                  ? 'Hatua za haraka za kutumia POS, Katalogi, Stoo, Ripoti, na Matumizi.'
                  : 'Step-by-step operational guides for POS, Catalogue, Inventory, Reports, Expenses, and Billing.'}
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={docSearch}
                onChange={(e) => setDocSearch(e.target.value)}
                placeholder={isSw ? 'Tafuta mwongozo...' : 'Search guides & FAQs...'}
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
          </div>

          <div className="space-y-3">
            {filteredGuides.map((g) => {
              const open = expandedId === g.id;
              return (
                <div
                  key={g.id}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedId(open ? '' : g.id)}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-800/40 text-left"
                  >
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#132B67] dark:text-sky-400">
                        {g.section}
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {isSw ? g.titleSw : g.titleEn}
                      </div>
                    </div>
                    {open ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>
                  {open && (
                    <ol className="px-5 py-4 space-y-2 text-xs text-slate-700 dark:text-slate-300 list-decimal list-inside bg-white dark:bg-slate-900">
                      {(isSw ? g.stepsSw : g.stepsEn).map((step, i) => (
                        <li key={i} className="leading-relaxed">
                          {step}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
