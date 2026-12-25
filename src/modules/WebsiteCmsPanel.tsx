import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Edit3,
  Globe,
  HelpCircle,
  Inbox,
  Mail,
  MessageSquareQuote,
  Newspaper,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_PUBLIC_SITE_CONTENT,
  DEFAULT_SITE_FAQS,
  DEFAULT_SITE_SERVICES,
  deleteContactInquiry,
  deletePublicNewsArticle,
  deletePublicTestimonial,
  fetchPublicSiteContent,
  listContactInquiriesAdmin,
  listPublicNews,
  listPublicTestimonials,
  savePublicNewsArticle,
  savePublicSiteContent,
  savePublicTestimonial,
  updateContactInquiryStatus,
} from '../lib/publicSiteService';
import {
  compressImageToDataUrl,
  formatDateTime,
  isSafeMediaUrl,
  todayIsoDate,
} from '../lib/format';
import type {
  ContactInquiry,
  NewsCategory,
  PublicNewsArticle,
  PublicSiteContent,
  PublicTestimonial,
  SiteFaqItem,
  SiteServiceItem,
} from '../types/erp';

type CmsSubTab = 'hero' | 'contact' | 'services_faqs' | 'news' | 'testimonials' | 'inquiries';

const SERVICE_ICON_OPTIONS = [
  { value: 'shopping-cart', label: 'Sales / Cart' },
  { value: 'package', label: 'Products / Stock' },
  { value: 'users', label: 'Customers' },
  { value: 'wallet', label: 'Debts / Payments' },
  { value: 'receipt', label: 'Expenses / Receipts' },
  { value: 'clipboard-list', label: 'Orders' },
  { value: 'user-check', label: 'Staff / Roles' },
  { value: 'bar-chart', label: 'Reports / Analytics' },
  { value: 'bell', label: 'Follow-ups / Alerts' },
  { value: 'sparkles', label: 'AI Assistant' },
];

const NEWS_CATEGORIES: Array<{ value: NewsCategory; label: string }> = [
  { value: 'update', label: 'System Update' },
  { value: 'feature', label: 'New Feature' },
  { value: 'announcement', label: 'Announcement' },
  { value: 'tutorial', label: 'User Guide / Tutorial' },
  { value: 'business_tip', label: 'Business Tip' },
];

interface WebsiteCmsPanelProps {
  onJumpToPlans?: () => void;
}

export const WebsiteCmsPanel: React.FC<WebsiteCmsPanelProps> = ({ onJumpToPlans }) => {
  const [subTab, setSubTab] = useState<CmsSubTab>('hero');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [siteForm, setSiteForm] = useState<Omit<PublicSiteContent, 'id' | 'updatedAt'>>({
    ...DEFAULT_PUBLIC_SITE_CONTENT,
    customServices: DEFAULT_SITE_SERVICES,
    customFaqs: DEFAULT_SITE_FAQS,
  });

  const [newsList, setNewsList] = useState<PublicNewsArticle[]>([]);
  const [editingNewsId, setEditingNewsId] = useState<string | null>(null);
  const [editingNewsCreatedAt, setEditingNewsCreatedAt] = useState<PublicNewsArticle['createdAt']>(null);
  const [newsForm, setNewsForm] = useState({
    titleSw: '',
    titleEn: '',
    category: 'update' as NewsCategory,
    publishedDate: todayIsoDate(),
    authorName: 'FertiCare ERP Team',
    imageUrl: '',
    summarySw: '',
    summaryEn: '',
    bodySw: '',
    bodyEn: '',
    published: true,
  });

  const [testimonials, setTestimonials] = useState<PublicTestimonial[]>([]);
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [editingTestCreatedAt, setEditingTestCreatedAt] = useState<PublicTestimonial['createdAt']>(null);
  const [testForm, setTestForm] = useState({
    authorName: '',
    roleTitle: '',
    businessName: '',
    location: '',
    quoteSw: '',
    quoteEn: '',
    published: true,
  });

  const [inquiries, setInquiries] = useState<ContactInquiry[]>([]);
  const [inquiryNotes, setInquiryNotes] = useState<Record<string, string>>({});

  const loadAllCms = useCallback(async () => {
    setLoading(true);
    try {
      const [content, articles, tests, inqs] = await Promise.all([
        fetchPublicSiteContent(),
        listPublicNews(true),
        listPublicTestimonials(true),
        listContactInquiriesAdmin(),
      ]);
      const { id: _id, updatedAt: _u, ...rest } = content;
      setSiteForm({
        ...DEFAULT_PUBLIC_SITE_CONTENT,
        ...rest,
        customServices:
          rest.customServices && rest.customServices.length > 0
            ? rest.customServices
            : DEFAULT_SITE_SERVICES,
        customFaqs:
          rest.customFaqs && rest.customFaqs.length > 0 ? rest.customFaqs : DEFAULT_SITE_FAQS,
      });
      setNewsList(articles);
      setTestimonials(tests);
      setInquiries(inqs);
      const notesMap: Record<string, string> = {};
      for (const inq of inqs) {
        notesMap[inq.id] = inq.adminNotes || '';
      }
      setInquiryNotes(notesMap);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load website CMS data.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAllCms();
  }, [loadAllCms]);

  const handleSaveSiteContent = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setNotice(null);
    // Validate optional external social links if non-empty
    const urlsToCheck = [
      siteForm.facebookUrl,
      siteForm.instagramUrl,
      siteForm.linkedinUrl,
      siteForm.twitterUrl,
      siteForm.youtubeUrl,
    ];
    for (const u of urlsToCheck) {
      if (u.trim() && !/^https?:\/\//i.test(u.trim())) {
        setNotice({
          type: 'error',
          text: 'Social media URLs must start with https:// or http:// (or be left blank).',
        });
        return;
      }
    }
    if (siteForm.heroImageUrl.trim() && !isSafeMediaUrl(siteForm.heroImageUrl.trim())) {
      setNotice({
        type: 'error',
        text: 'Hero image URL must be a valid https:// image URL or uploaded image.',
      });
      return;
    }

    setSaving(true);
    try {
      await savePublicSiteContent(siteForm);
      setNotice({ type: 'success', text: 'Public homepage content saved and published.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save homepage content.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Service helpers
  const services = siteForm.customServices || DEFAULT_SITE_SERVICES;
  const faqs = siteForm.customFaqs || DEFAULT_SITE_FAQS;

  const updateServiceField = (index: number, key: keyof SiteServiceItem, value: string) => {
    setSiteForm((prev) => {
      const list = [...(prev.customServices || DEFAULT_SITE_SERVICES)];
      list[index] = { ...list[index], [key]: value };
      return { ...prev, customServices: list };
    });
  };

  const addServiceItem = () => {
    setSiteForm((prev) => ({
      ...prev,
      customServices: [
        ...(prev.customServices || DEFAULT_SITE_SERVICES),
        {
          id: `srv_${Date.now()}`,
          icon: 'package',
          titleSw: '',
          titleEn: '',
          descriptionSw: '',
          descriptionEn: '',
        },
      ],
    }));
  };

  const removeServiceItem = (index: number) => {
    setSiteForm((prev) => {
      const list = [...(prev.customServices || DEFAULT_SITE_SERVICES)];
      list.splice(index, 1);
      return { ...prev, customServices: list };
    });
  };

  const updateFaqField = (index: number, key: keyof SiteFaqItem, value: string) => {
    setSiteForm((prev) => {
      const list = [...(prev.customFaqs || DEFAULT_SITE_FAQS)];
      list[index] = { ...list[index], [key]: value };
      return { ...prev, customFaqs: list };
    });
  };

  const addFaqItem = () => {
    setSiteForm((prev) => ({
      ...prev,
      customFaqs: [
        ...(prev.customFaqs || DEFAULT_SITE_FAQS),
        {
          id: `faq_${Date.now()}`,
          questionSw: '',
          questionEn: '',
          answerSw: '',
          answerEn: '',
        },
      ],
    }));
  };

  const removeFaqItem = (index: number) => {
    setSiteForm((prev) => {
      const list = [...(prev.customFaqs || DEFAULT_SITE_FAQS)];
      list.splice(index, 1);
      return { ...prev, customFaqs: list };
    });
  };

  // News CRUD
  const resetNewsForm = () => {
    setEditingNewsId(null);
    setEditingNewsCreatedAt(null);
    setNewsForm({
      titleSw: '',
      titleEn: '',
      category: 'update',
      publishedDate: todayIsoDate(),
      authorName: 'FertiCare ERP Team',
      imageUrl: '',
      summarySw: '',
      summaryEn: '',
      bodySw: '',
      bodyEn: '',
      published: true,
    });
  };

  const handleSaveNews = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!newsForm.titleSw.trim()) {
      setNotice({ type: 'error', text: 'Please enter the article headline (Swahili).' });
      return;
    }
    if (newsForm.imageUrl.trim() && !isSafeMediaUrl(newsForm.imageUrl.trim())) {
      setNotice({ type: 'error', text: 'Article image must be an https:// URL or uploaded image.' });
      return;
    }
    setSaving(true);
    try {
      await savePublicNewsArticle(
        {
          id: editingNewsId || undefined,
          ...newsForm,
        },
        editingNewsCreatedAt
      );
      resetNewsForm();
      await loadAllCms();
      setNotice({ type: 'success', text: 'News article saved.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save news article.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNews = async (articleId: string) => {
    setSaving(true);
    setNotice(null);
    try {
      await deletePublicNewsArticle(articleId);
      if (editingNewsId === articleId) resetNewsForm();
      await loadAllCms();
      setNotice({ type: 'success', text: 'Article deleted.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete article.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Testimonials CRUD
  const resetTestForm = () => {
    setEditingTestId(null);
    setEditingTestCreatedAt(null);
    setTestForm({
      authorName: '',
      roleTitle: '',
      businessName: '',
      location: '',
      quoteSw: '',
      quoteEn: '',
      published: true,
    });
  };

  const handleSaveTestimonial = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!testForm.authorName.trim() || !testForm.quoteSw.trim()) {
      setNotice({ type: 'error', text: 'Author name and testimonial quote are required.' });
      return;
    }
    setSaving(true);
    try {
      await savePublicTestimonial(
        {
          id: editingTestId || undefined,
          ...testForm,
        },
        editingTestCreatedAt
      );
      resetTestForm();
      await loadAllCms();
      setNotice({ type: 'success', text: 'Verified testimonial saved.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save testimonial.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTestimonial = async (testId: string) => {
    setSaving(true);
    setNotice(null);
    try {
      await deletePublicTestimonial(testId);
      if (editingTestId === testId) resetTestForm();
      await loadAllCms();
      setNotice({ type: 'success', text: 'Testimonial deleted.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete testimonial.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Contact Inquiry management
  const handleUpdateInquiry = async (inq: ContactInquiry, nextStatus: ContactInquiry['status']) => {
    setSaving(true);
    setNotice(null);
    try {
      await updateContactInquiryStatus(inq.id, nextStatus, inquiryNotes[inq.id] || '');
      await loadAllCms();
      setNotice({ type: 'success', text: 'Contact inquiry updated.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update contact inquiry.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteInquiry = async (inquiryId: string) => {
    setSaving(true);
    setNotice(null);
    try {
      await deleteContactInquiry(inquiryId);
      await loadAllCms();
      setNotice({ type: 'success', text: 'Contact inquiry removed.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete inquiry.',
      });
    } finally {
      setSaving(false);
    }
  };

  const unreadInquiries = inquiries.filter((i) => i.status === 'new').length;

  return (
    <div className="space-y-5">
      {/* Top Info & Plans Shortcut */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div>
          <h3 className="text-base font-bold text-[#0F265C] dark:text-white flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#0EA5E9]" />
            Public Homepage Content Management (CMS)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Control bilingual Swahili/English headings, contact details, services, FAQs, News &amp; Updates, verified Testimonials, and public contact inquiries.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onJumpToPlans && (
            <button
              type="button"
              onClick={onJumpToPlans}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[#0F265C] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Manage Pricing Plans
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={loadAllCms}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0F265C] hover:bg-[#162C6B] text-white disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Reload CMS
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'hero', label: 'Hero & About', icon: <Globe className="w-3.5 h-3.5" /> },
            { id: 'contact', label: 'Contact & Social', icon: <Mail className="w-3.5 h-3.5" /> },
            { id: 'services_faqs', label: 'Services & FAQs', icon: <HelpCircle className="w-3.5 h-3.5" /> },
            { id: 'news', label: `News & Updates (${newsList.length})`, icon: <Newspaper className="w-3.5 h-3.5" /> },
            {
              id: 'testimonials',
              label: `Testimonials (${testimonials.length})`,
              icon: <MessageSquareQuote className="w-3.5 h-3.5" />,
            },
            {
              id: 'inquiries',
              label: `Inquiries${unreadInquiries > 0 ? ` (${unreadInquiries} new)` : ` (${inquiries.length})`}`,
              icon: <Inbox className="w-3.5 h-3.5" />,
            },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border transition-colors ${
              subTab === t.id
                ? 'bg-[#0EA5E9] border-[#0EA5E9] text-white'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* SUB-TAB 1: HERO & ABOUT */}
      {subTab === 'hero' && (
        <form
          onSubmit={handleSaveSiteContent}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xs space-y-6"
        >
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
              Brand Tagline &amp; Hero Banner Copy
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Brand Tagline (Swahili)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={siteForm.brandTaglineSw}
                  onChange={(e) => setSiteForm({ ...siteForm, brandTaglineSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Brand Tagline (English)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={siteForm.brandTaglineEn}
                  onChange={(e) => setSiteForm({ ...siteForm, brandTaglineEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Hero Eyebrow / Statement (Swahili)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={siteForm.heroEyebrowSw}
                  onChange={(e) => setSiteForm({ ...siteForm, heroEyebrowSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Hero Eyebrow / Statement (English)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={siteForm.heroEyebrowEn}
                  onChange={(e) => setSiteForm({ ...siteForm, heroEyebrowEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Hero Headline (Swahili) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={siteForm.heroHeadingSw}
                  onChange={(e) => setSiteForm({ ...siteForm, heroHeadingSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Hero Headline (English) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={siteForm.heroHeadingEn}
                  onChange={(e) => setSiteForm({ ...siteForm, heroHeadingEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Hero Subheading (Swahili)
                </label>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={siteForm.heroSubheadingSw}
                  onChange={(e) => setSiteForm({ ...siteForm, heroSubheadingSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Hero Subheading (English)
                </label>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={siteForm.heroSubheadingEn}
                  onChange={(e) => setSiteForm({ ...siteForm, heroSubheadingEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Trust Statement (Swahili)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={siteForm.heroTrustStatementSw}
                  onChange={(e) => setSiteForm({ ...siteForm, heroTrustStatementSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Trust Statement (English)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={siteForm.heroTrustStatementEn}
                  onChange={(e) => setSiteForm({ ...siteForm, heroTrustStatementEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
            </div>

            <div className="mt-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-800 dark:text-white">
                    Custom Hero Visual (Optional)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Leave blank to display the built-in interactive FertiCare ERP desktop preview.
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer hover:bg-slate-100">
                  <Upload className="w-3.5 h-3.5" />
                  Upload Image
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const url = await compressImageToDataUrl(f, 960, 0.78);
                        setSiteForm((prev) => ({ ...prev, heroImageUrl: url }));
                      }
                    }}
                  />
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="https://... or upload an image"
                  value={siteForm.heroImageUrl}
                  onChange={(e) => setSiteForm({ ...siteForm, heroImageUrl: e.target.value })}
                  className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                {siteForm.heroImageUrl && (
                  <button
                    type="button"
                    onClick={() => setSiteForm({ ...siteForm, heroImageUrl: '' })}
                    className="px-3 py-2 text-xs font-semibold text-rose-600 border border-rose-200 rounded-xl hover:bg-rose-50"
                  >
                    Clear
                  </button>
                )}
              </div>
              {siteForm.heroImageUrl && isSafeMediaUrl(siteForm.heroImageUrl) && (
                <img
                  src={siteForm.heroImageUrl}
                  alt="Hero preview"
                  className="h-32 w-auto rounded-xl border border-slate-200 object-cover"
                />
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
              About FertiCare ERP (Vision, Mission &amp; Digital Commitment)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  About Section Title (Swahili)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={siteForm.aboutHeadingSw}
                  onChange={(e) => setSiteForm({ ...siteForm, aboutHeadingSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  About Section Title (English)
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={siteForm.aboutHeadingEn}
                  onChange={(e) => setSiteForm({ ...siteForm, aboutHeadingEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  About Introduction (Swahili)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={siteForm.aboutIntroSw}
                  onChange={(e) => setSiteForm({ ...siteForm, aboutIntroSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  About Introduction (English)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={siteForm.aboutIntroEn}
                  onChange={(e) => setSiteForm({ ...siteForm, aboutIntroEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Vision / Maono (Swahili)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={siteForm.visionSw}
                  onChange={(e) => setSiteForm({ ...siteForm, visionSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Vision (English)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={siteForm.visionEn}
                  onChange={(e) => setSiteForm({ ...siteForm, visionEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Mission / Dhamira (Swahili)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={siteForm.missionSw}
                  onChange={(e) => setSiteForm({ ...siteForm, missionSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Mission (English)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={siteForm.missionEn}
                  onChange={(e) => setSiteForm({ ...siteForm, missionEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Digital Transformation Commitment (Swahili)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={siteForm.commitmentSw}
                  onChange={(e) => setSiteForm({ ...siteForm, commitmentSw: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Digital Transformation Commitment (English)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={siteForm.commitmentEn}
                  onChange={(e) => setSiteForm({ ...siteForm, commitmentEn: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Hero & About Content'}
            </button>
          </div>
        </form>
      )}

      {/* SUB-TAB 2: CONTACT & SOCIAL */}
      {subTab === 'contact' && (
        <form
          onSubmit={handleSaveSiteContent}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5"
        >
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
            Verified Public Contact Information &amp; Social Profiles
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Official Support Phone
              </label>
              <input
                type="tel"
                maxLength={60}
                value={siteForm.contactPhone}
                onChange={(e) => setSiteForm({ ...siteForm, contactPhone: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Official WhatsApp Number
              </label>
              <input
                type="tel"
                maxLength={60}
                value={siteForm.contactWhatsapp}
                onChange={(e) => setSiteForm({ ...siteForm, contactWhatsapp: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Official Support Email
              </label>
              <input
                type="email"
                maxLength={200}
                value={siteForm.contactEmail}
                onChange={(e) => setSiteForm({ ...siteForm, contactEmail: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Working Hours
              </label>
              <input
                type="text"
                maxLength={120}
                value={siteForm.workingHours}
                onChange={(e) => setSiteForm({ ...siteForm, workingHours: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Office Location
              </label>
              <input
                type="text"
                maxLength={240}
                value={siteForm.officeLocation}
                onChange={(e) => setSiteForm({ ...siteForm, officeLocation: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-3">
              Social Media Links (only non-empty https:// links are shown in the footer)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Facebook URL</label>
                <input
                  type="url"
                  placeholder="https://facebook.com/..."
                  value={siteForm.facebookUrl}
                  onChange={(e) => setSiteForm({ ...siteForm, facebookUrl: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Instagram URL</label>
                <input
                  type="url"
                  placeholder="https://instagram.com/..."
                  value={siteForm.instagramUrl}
                  onChange={(e) => setSiteForm({ ...siteForm, instagramUrl: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">LinkedIn URL</label>
                <input
                  type="url"
                  placeholder="https://linkedin.com/company/..."
                  value={siteForm.linkedinUrl}
                  onChange={(e) => setSiteForm({ ...siteForm, linkedinUrl: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">X / Twitter URL</label>
                <input
                  type="url"
                  placeholder="https://x.com/..."
                  value={siteForm.twitterUrl}
                  onChange={(e) => setSiteForm({ ...siteForm, twitterUrl: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">YouTube URL</label>
                <input
                  type="url"
                  placeholder="https://youtube.com/@..."
                  value={siteForm.youtubeUrl}
                  onChange={(e) => setSiteForm({ ...siteForm, youtubeUrl: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Contact & Social Links'}
            </button>
          </div>
        </form>
      )}

      {/* SUB-TAB 3: SERVICES & FAQS */}
      {subTab === 'services_faqs' && (
        <div className="space-y-6">
          {/* Services Editor */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Homepage Services ({services.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Displayed under Huduma Zetu / Our Services on the public homepage.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSiteForm((prev) => ({ ...prev, customServices: DEFAULT_SITE_SERVICES }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Defaults
                </button>
                <button
                  type="button"
                  onClick={addServiceItem}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Service
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {services.map((srv, idx) => (
                <div
                  key={srv.id || idx}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0F265C] dark:text-sky-300">
                      Service #{idx + 1}
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        value={srv.icon}
                        onChange={(e) => updateServiceField(idx, 'icon', e.target.value)}
                        className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        {SERVICE_ICON_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => removeServiceItem(idx)}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                        aria-label="Remove service"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Title (Swahili)"
                      value={srv.titleSw}
                      onChange={(e) => updateServiceField(idx, 'titleSw', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Title (English)"
                      value={srv.titleEn}
                      onChange={(e) => updateServiceField(idx, 'titleEn', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <textarea
                      rows={2}
                      placeholder="Description (Swahili)"
                      value={srv.descriptionSw}
                      onChange={(e) => updateServiceField(idx, 'descriptionSw', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <textarea
                      rows={2}
                      placeholder="Description (English)"
                      value={srv.descriptionEn}
                      onChange={(e) => updateServiceField(idx, 'descriptionEn', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* FAQs Editor */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Frequently Asked Questions ({faqs.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Displayed in the interactive FAQ accordion on the public homepage.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSiteForm((prev) => ({ ...prev, customFaqs: DEFAULT_SITE_FAQS }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Defaults
                </button>
                <button
                  type="button"
                  onClick={addFaqItem}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add FAQ
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {faqs.map((faq, idx) => (
                <div
                  key={faq.id || idx}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#0F265C] dark:text-sky-300">
                      Question #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFaqItem(idx)}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                      aria-label="Remove FAQ"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Question (Swahili)"
                      value={faq.questionSw}
                      onChange={(e) => updateFaqField(idx, 'questionSw', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Question (English)"
                      value={faq.questionEn}
                      onChange={(e) => updateFaqField(idx, 'questionEn', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <textarea
                      rows={2}
                      placeholder="Answer (Swahili)"
                      value={faq.answerSw}
                      onChange={(e) => updateFaqField(idx, 'answerSw', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <textarea
                      rows={2}
                      placeholder="Answer (English)"
                      value={faq.answerEn}
                      onChange={(e) => updateFaqField(idx, 'answerEn', e.target.value)}
                      className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveSiteContent()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Saving...' : 'Publish Services & FAQs'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: NEWS & UPDATES */}
      {subTab === 'news' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSaveNews}
            className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingNewsId ? 'Edit News Article' : 'Publish News / System Update'}
              </h4>
              {editingNewsId && (
                <button
                  type="button"
                  onClick={resetNewsForm}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder="Headline (Swahili) *"
                value={newsForm.titleSw}
                onChange={(e) => setNewsForm({ ...newsForm, titleSw: e.target.value })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
              <input
                type="text"
                placeholder="Headline (English)"
                value={newsForm.titleEn}
                onChange={(e) => setNewsForm({ ...newsForm, titleEn: e.target.value })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
              />
              <select
                value={newsForm.category}
                onChange={(e) => setNewsForm({ ...newsForm, category: e.target.value as NewsCategory })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                {NEWS_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={newsForm.publishedDate}
                onChange={(e) => setNewsForm({ ...newsForm, publishedDate: e.target.value })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="text"
                placeholder="Author name"
                value={newsForm.authorName}
                onChange={(e) => setNewsForm({ ...newsForm, authorName: e.target.value })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Cover image URL (optional)"
                  value={newsForm.imageUrl}
                  onChange={(e) => setNewsForm({ ...newsForm, imageUrl: e.target.value })}
                  className="flex-1 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
                <label className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-200">
                  <Upload className="w-3.5 h-3.5" />
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const url = await compressImageToDataUrl(f, 800, 0.78);
                        setNewsForm((prev) => ({ ...prev, imageUrl: url }));
                      }
                    }}
                  />
                </label>
              </div>
            </div>

            <textarea
              rows={2}
              placeholder="Short summary (Swahili)"
              value={newsForm.summarySw}
              onChange={(e) => setNewsForm({ ...newsForm, summarySw: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <textarea
              rows={2}
              placeholder="Short summary (English)"
              value={newsForm.summaryEn}
              onChange={(e) => setNewsForm({ ...newsForm, summaryEn: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <textarea
              rows={4}
              placeholder="Full article body (Swahili)"
              value={newsForm.bodySw}
              onChange={(e) => setNewsForm({ ...newsForm, bodySw: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <textarea
              rows={4}
              placeholder="Full article body (English)"
              value={newsForm.bodyEn}
              onChange={(e) => setNewsForm({ ...newsForm, bodyEn: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />

            <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={newsForm.published}
                onChange={(e) => setNewsForm({ ...newsForm, published: e.target.checked })}
              />
              Published publicly on the homepage
            </label>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : editingNewsId ? 'Update Article' : 'Publish Article'}
            </button>
          </form>

          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Published &amp; Draft Articles ({newsList.length})
            </h4>
            {newsList.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 text-center">
                No news or updates published yet. Use the form to create your first announcement.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                {newsList.map((article) => (
                  <div
                    key={article.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            article.published
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                              : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {article.published ? 'Published' : 'Draft'}
                        </span>
                        <span className="text-[11px] font-mono-num text-slate-500">
                          {article.publishedDate}
                        </span>
                        <span className="text-[11px] uppercase font-semibold text-[#0EA5E9]">
                          {article.category}
                        </span>
                      </div>
                      <div className="font-bold text-slate-900 dark:text-white mt-1">
                        {article.titleSw}
                      </div>
                      {article.summarySw && (
                        <p className="text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">
                          {article.summarySw}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNewsId(article.id);
                          setEditingNewsCreatedAt(article.createdAt);
                          setNewsForm({
                            titleSw: article.titleSw,
                            titleEn: article.titleEn,
                            category: article.category,
                            publishedDate: article.publishedDate,
                            authorName: article.authorName,
                            imageUrl: article.imageUrl,
                            summarySw: article.summarySw,
                            summaryEn: article.summaryEn,
                            bodySw: article.bodySw,
                            bodyEn: article.bodyEn,
                            published: article.published,
                          });
                        }}
                        className="p-1.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700 rounded-lg"
                        aria-label="Edit article"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteNews(article.id)}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                        aria-label="Delete article"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 5: VERIFIED TESTIMONIALS */}
      {subTab === 'testimonials' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSaveTestimonial}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingTestId ? 'Edit Verified Testimonial' : 'Add Verified Testimonial'}
              </h4>
              {editingTestId && (
                <button
                  type="button"
                  onClick={resetTestForm}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  Cancel Edit
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Publish only real, verified business owner testimonials with their consent.
            </p>
            <input
              type="text"
              required
              placeholder="Customer / Owner Full Name *"
              value={testForm.authorName}
              onChange={(e) => setTestForm({ ...testForm, authorName: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Role (e.g. Owner / Pharmacist)"
                value={testForm.roleTitle}
                onChange={(e) => setTestForm({ ...testForm, roleTitle: e.target.value })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
              <input
                type="text"
                placeholder="Business Name"
                value={testForm.businessName}
                onChange={(e) => setTestForm({ ...testForm, businessName: e.target.value })}
                className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
            <input
              type="text"
              placeholder="City / Region (e.g. Dar es Salaam)"
              value={testForm.location}
              onChange={(e) => setTestForm({ ...testForm, location: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <textarea
              rows={3}
              required
              placeholder="Verified Quote (Swahili) *"
              value={testForm.quoteSw}
              onChange={(e) => setTestForm({ ...testForm, quoteSw: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <textarea
              rows={3}
              placeholder="Verified Quote (English)"
              value={testForm.quoteEn}
              onChange={(e) => setTestForm({ ...testForm, quoteEn: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
            <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={testForm.published}
                onChange={(e) => setTestForm({ ...testForm, published: e.target.checked })}
              />
              Display publicly on homepage
            </label>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#132B67] hover:bg-[#0F2557] disabled:opacity-50 rounded-xl"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : editingTestId ? 'Update Testimonial' : 'Save Testimonial'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Saved Testimonials ({testimonials.length})
            </h4>
            {testimonials.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 text-center">
                No verified testimonials yet. The homepage shows a clean authentic placeholder message until verified reviews are published here.
              </div>
            ) : (
              <div className="space-y-3">
                {testimonials.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {item.authorName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            item.published
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                              : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {item.published ? 'Published' : 'Hidden'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {[item.roleTitle, item.businessName, item.location].filter(Boolean).join(' · ')}
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 mt-2 italic">
                        &ldquo;{item.quoteSw}&rdquo;
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTestId(item.id);
                          setEditingTestCreatedAt(item.createdAt);
                          setTestForm({
                            authorName: item.authorName,
                            roleTitle: item.roleTitle,
                            businessName: item.businessName,
                            location: item.location,
                            quoteSw: item.quoteSw,
                            quoteEn: item.quoteEn,
                            published: item.published,
                          });
                        }}
                        className="p-1.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700 rounded-lg"
                        aria-label="Edit testimonial"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTestimonial(item.id)}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                        aria-label="Delete testimonial"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 6: CONTACT INQUIRIES INBOX */}
      {subTab === 'inquiries' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Public Website Contact Inquiries ({inquiries.length})
              </h4>
              <p className="text-xs text-slate-500">
                Messages submitted through the anti-spam contact form on the FertiCare ERP homepage.
              </p>
            </div>
          </div>

          {inquiries.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 text-center">
              No public contact inquiries received yet.
            </div>
          ) : (
            <div className="space-y-3">
              {inquiries.map((inq) => (
                <div
                  key={inq.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          {inq.fullName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            inq.status === 'new'
                              ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300'
                              : inq.status === 'replied'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                          }`}
                        >
                          {inq.status}
                        </span>
                        <span className="text-[11px] font-mono-num text-slate-500">
                          {formatDateTime(inq.createdAt)}
                        </span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                        {inq.phone} · {inq.email}
                      </div>
                      <div className="font-semibold text-[#0F265C] dark:text-sky-300 mt-1.5">
                        Subject: {inq.subject}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteInquiry(inq.id)}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg"
                      aria-label="Delete inquiry"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <p className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {inq.message}
                  </p>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      placeholder="Internal admin note..."
                      value={inquiryNotes[inq.id] || ''}
                      onChange={(e) =>
                        setInquiryNotes((prev) => ({ ...prev, [inq.id]: e.target.value }))
                      }
                      className="flex-1 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleUpdateInquiry(inq, 'reviewed')}
                        className="px-3 py-2 font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                      >
                        Mark Reviewed
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleUpdateInquiry(inq, 'replied')}
                        className="px-3 py-2 font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        Mark Replied
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
