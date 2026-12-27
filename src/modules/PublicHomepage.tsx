import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
  Compass,
  Facebook,
  FileText,
  Globe,
  Instagram,
  Layers,
  Linkedin,
  Mail,
  MapPin,
  Menu,
  MessageCircle,
  Newspaper,
  Package,
  Phone,
  Receipt,
  Send,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Target,
  UserCheck,
  Users,
  Wallet,
  X,
  Youtube,
} from 'lucide-react';
import heroCorporateImg from '../assets/images/hero_corporate_erp_1798221237183.jpg';
import aboutEnterpriseImg from '../assets/images/about_digital_enterprise_1798221238671.jpg';
import sectorSupplementImg from '../assets/images/sector_supplement_shop_1798213926359.jpg';
import sectorPharmacyImg from '../assets/images/sector_pharmacy_retail_1798213926784.jpg';
import sectorAgroImg from '../assets/images/sector_agro_inputs_1798213929154.jpg';
import sectorRetailImg from '../assets/images/sector_modern_retail_1798213930838.jpg';
import { BrandMark } from '../components/BrandMark';
import { HeroDashboardMockup, SystemDemoShowcase } from '../components/PublicSystemShowcase';
import { useLanguage } from '../contexts/LanguageContext';
import {
  DEFAULT_PUBLIC_SITE_CONTENT,
  DEFAULT_SITE_FAQS,
  DEFAULT_SITE_SERVICES,
  fetchPublicSiteContent,
  listPublicActiveSubscriptionPlans,
  listPublicNews,
  listPublicTestimonials,
} from '../lib/publicSiteService';
import { formatMoney, isSafeMediaUrl } from '../lib/format';
import type {
  NewsCategory,
  PublicNewsArticle,
  PublicSiteContent,
  PublicTestimonial,
  SubscriptionPlan,
} from '../types/erp';

interface PublicHomepageProps {
  isAuthenticated: boolean;
  onOpenLogin: () => void;
  onOpenRegister: () => void;
  onOpenDashboard?: () => void;
  onEnterDemo?: () => void;
}

function renderServiceIcon(iconKey: string): React.ReactNode {
  const cls = 'w-5 h-5';
  switch (iconKey) {
    case 'shopping-cart':
      return <ShoppingCart className={cls} />;
    case 'package':
      return <Package className={cls} />;
    case 'users':
      return <Users className={cls} />;
    case 'wallet':
      return <Wallet className={cls} />;
    case 'receipt':
      return <Receipt className={cls} />;
    case 'clipboard-list':
      return <ClipboardList className={cls} />;
    case 'user-check':
      return <UserCheck className={cls} />;
    case 'bar-chart':
      return <BarChart3 className={cls} />;
    case 'bell':
      return <Bell className={cls} />;
    case 'sparkles':
      return <Sparkles className={cls} />;
    default:
      return <Layers className={cls} />;
  }
}

const BILLING_CYCLE_LABELS: Record<string, { sw: string; en: string }> = {
  monthly: { sw: '/ mwezi', en: '/ month' },
  quarterly: { sw: '/ miezi 3', en: '/ quarter' },
  semi_annual: { sw: '/ miezi 6', en: '/ 6 months' },
  annual: { sw: '/ mwaka', en: '/ year' },
};

const NEWS_CATEGORY_LABELS: Record<NewsCategory, { sw: string; en: string }> = {
  update: { sw: 'Maboresho ya Mfumo', en: 'System Updates' },
  feature: { sw: 'Vipengele Vipya', en: 'New Features' },
  announcement: { sw: 'Matangazo', en: 'Announcements' },
  tutorial: { sw: 'Mafunzo', en: 'Tutorials' },
  business_tip: { sw: 'Mbinu za Biashara', en: 'Business Tips' },
};

export const PublicHomepage: React.FC<PublicHomepageProps> = ({
  isAuthenticated,
  onOpenLogin,
  onOpenRegister,
  onOpenDashboard,
  onEnterDemo,
}) => {
  const { language: lang, setLanguage: setLang } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [brokenEditorialImgs, setBrokenEditorialImgs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const onScroll = () => setHeaderScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Live Firestore public datasets (never private tenant records)
  const [siteContent, setSiteContent] = useState<PublicSiteContent>({
    id: 'homepage',
    ...DEFAULT_PUBLIC_SITE_CONTENT,
    updatedAt: null,
  });
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [news, setNews] = useState<PublicNewsArticle[]>([]);
  const [newsCategory, setNewsCategory] = useState<'all' | NewsCategory>('all');
  const [activeArticle, setActiveArticle] = useState<PublicNewsArticle | null>(null);
  const [testimonials, setTestimonials] = useState<PublicTestimonial[]>([]);
  const [openFaqId, setOpenFaqId] = useState<string>('faq_1');
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);

  // Sector image fallback tracker
  const [brokenSectorImgs, setBrokenSectorImgs] = useState<Record<string, boolean>>({});

  // Contact form state (with honeypot & timing anti-spam protection)
  const formLoadedAtRef = useRef<number>(Date.now());
  const [contactForm, setContactForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    businessName: '',
    subject: '',
    message: '',
    website: '', // hidden honeypot
  });
  const [contactBusy, setContactBusy] = useState(false);
  const [contactResult, setContactResult] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    try {
      localStorage.setItem('ferticare_public_lang', lang);
    } catch {
      // ignore storage failure
    }
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    let active = true;
    const loadPublicData = async () => {
      const [contentDoc, activePlans, publishedNews, publishedTestimonials] = await Promise.all([
        fetchPublicSiteContent(),
        listPublicActiveSubscriptionPlans(),
        listPublicNews(false),
        listPublicTestimonials(false),
      ]);
      if (!active) return;
      setSiteContent(contentDoc);
      setPlans(activePlans);
      setPlansLoaded(true);
      setNews(publishedNews);
      setTestimonials(publishedTestimonials);
    };
    loadPublicData();
    return () => {
      active = false;
    };
  }, []);

  const services = useMemo(
    () =>
      siteContent.customServices && siteContent.customServices.length > 0
        ? siteContent.customServices
        : DEFAULT_SITE_SERVICES,
    [siteContent.customServices]
  );

  const faqs = useMemo(
    () =>
      siteContent.customFaqs && siteContent.customFaqs.length > 0
        ? siteContent.customFaqs
        : DEFAULT_SITE_FAQS,
    [siteContent.customFaqs]
  );

  const filteredNews = useMemo(() => {
    if (newsCategory === 'all') return news;
    return news.filter((a) => a.category === newsCategory);
  }, [news, newsCategory]);

  const navItems = useMemo(
    () => [
      { id: 'mwanzo', label: lang === 'sw' ? 'Mwanzo' : 'Home' },
      { id: 'kuhusu-sisi', label: lang === 'sw' ? 'Kuhusu Sisi' : 'About Us' },
      { id: 'huduma-zetu', label: lang === 'sw' ? 'Huduma Zetu' : 'Services' },
      { id: 'vipengele', label: lang === 'sw' ? 'Vipengele vya Mfumo' : 'Features' },
      { id: 'vifurushi', label: lang === 'sw' ? 'Bei za Vifurushi' : 'Pricing' },
      { id: 'maswali', label: lang === 'sw' ? 'Maswali Yanayoulizwa' : 'FAQ' },
      { id: 'mawasiliano', label: lang === 'sw' ? 'Mawasiliano' : 'Contact' },
    ],
    [lang]
  );

  const scrollToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    if (sectionId === 'mwanzo') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleShareExperienceClick = () => {
    setContactForm((prev) => ({
      ...prev,
      subject:
        lang === 'sw'
          ? 'Ushuhuda wa Mtumiaji wa FertiCare ERP'
          : 'FertiCare ERP Customer Experience Testimonial',
    }));
    scrollToSection('mawasiliano');
  };

  const handlePricingContactClick = (planName?: string) => {
    setContactForm((prev) => ({
      ...prev,
      subject: planName
        ? lang === 'sw'
          ? `Maelezo ya Kifurushi: ${planName}`
          : `Subscription Package Inquiry: ${planName}`
        : lang === 'sw'
          ? 'Maelezo ya Vifurushi vya Matumizi'
          : 'Subscription Package Pricing Inquiry',
    }));
    scrollToSection('mawasiliano');
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactResult(null);

    if (contactForm.fullName.trim().length < 2) {
      setContactResult({
        type: 'err',
        text:
          lang === 'sw'
            ? 'Tafadhali weka jina lako kamili.'
            : 'Please enter your full name.',
      });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contactForm.email.trim())) {
      setContactResult({
        type: 'err',
        text:
          lang === 'sw'
            ? 'Tafadhali weka anwani sahihi ya barua pepe.'
            : 'Please enter a valid email address.',
      });
      return;
    }
    if (contactForm.subject.trim().length < 2 || contactForm.message.trim().length < 10) {
      setContactResult({
        type: 'err',
        text:
          lang === 'sw'
            ? 'Tafadhali jaza kichwa cha ujumbe na ujumbe wenye angalau herufi 10.'
            : 'Please enter a subject and a message of at least 10 characters.',
      });
      return;
    }

    setContactBusy(true);
    try {
      const resp = await fetch('/api/public/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...contactForm,
          language: lang,
          formLoadedAt: formLoadedAtRef.current,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setContactResult({
          type: 'err',
          text:
            data.error ||
            (lang === 'sw'
              ? 'Imeshindikana kutuma ujumbe. Tafadhali jaribu tena.'
              : 'Unable to send your message. Please try again.'),
        });
        return;
      }
      setContactResult({
        type: 'ok',
        text:
          lang === 'sw'
            ? 'Asante! Ujumbe wako umepokelewa salama. Timu ya FertiCare ERP itawasiliana nawe hivi karibuni.'
            : 'Thank you! Your message has been received securely. The FertiCare ERP team will get back to you shortly.',
      });
      setContactForm({
        fullName: '',
        email: '',
        phone: '',
        businessName: '',
        subject: '',
        message: '',
        website: '',
      });
      formLoadedAtRef.current = Date.now();
    } catch {
      setContactResult({
        type: 'err',
        text:
          lang === 'sw'
            ? 'Tatizo la mtandao limetokea. Tafadhali jaribu tena baadaye.'
            : 'A network error occurred. Please try again shortly.',
      });
    } finally {
      setContactBusy(false);
    }
  };

  const whatsappDigits = (siteContent.contactWhatsapp || siteContent.contactPhone || '').replace(
    /[^0-9]/g,
    ''
  );
  const whatsappUrl = whatsappDigits ? `https://wa.me/${whatsappDigits}` : '';

  const socialLinks = [
    { label: 'Facebook', url: siteContent.facebookUrl, icon: Facebook },
    { label: 'Instagram', url: siteContent.instagramUrl, icon: Instagram },
    { label: 'LinkedIn', url: siteContent.linkedinUrl, icon: Linkedin },
    { label: 'X / Twitter', url: siteContent.twitterUrl, icon: Globe },
    { label: 'YouTube', url: siteContent.youtubeUrl, icon: Youtube },
  ].filter((s) => s.url && /^https?:\/\//i.test(s.url));

  const targetSectors = [
    {
      id: 'supplements',
      image: sectorSupplementImg,
      titleSw: 'Maduka ya Virutubisho na Ustawi',
      titleEn: 'Supplement & Wellness Shops',
      subtitleSw: 'Supplement Shops',
      descSw:
        'Fuatilia bidhaa za virutubisho, kumbukumbu za wateja wanaorudia dozi, tarehe za ufuatiliaji kwa SMS/WhatsApp na bei za kuuzia bila kuchanganya stoki.',
      descEn:
        'Manage nutritional supplements, repeat-buyer wellness histories, scheduled refill follow-ups via SMS/WhatsApp, and real-time profit margins.',
      highlights:
        lang === 'sw'
          ? ['Kumbukumbu za marudio ya mteja', 'Udhibiti wa stoki na tarehe za mwisho']
          : ['Repeat customer refill tracking', 'Batch stock & expiry visibility'],
    },
    {
      id: 'pharmacies',
      image: sectorPharmacyImg,
      titleSw: 'Famasi na Maduka ya Dawa',
      titleEn: 'Pharmacies & Medicine Retailers',
      subtitleSw: 'Pharmacies',
      descSw:
        'Simamia dawa za kawaida na za maagizo, kagua tarehe za kuisha muda (expiry alerts), toa risiti safi za wateja na tenga ruhusa za wafamasia na keshia.',
      descEn:
        'Monitor shelf stock and expiry alerts, issue clean customer receipts, manage prescription orders, and enforce role-based access for pharmacists and cashiers.',
      highlights:
        lang === 'sw'
          ? ['Tahadhari za expiry mapema', 'Ruhusa za wafanyakazi na ulinzi wa bei ya manunuzi']
          : ['Early expiry monitoring', 'Role-based staff permissions'],
    },
    {
      id: 'agro',
      image: sectorAgroImg,
      titleSw: 'Maduka ya Pembejeo na Mbolea za Kilimo',
      titleEn: 'Agricultural Input & Fertilizer Shops',
      subtitleSw: 'Agricultural Input & Fertilizer Shops',
      descSw:
        'Rekodi mauzo ya mbolea, mbegu na dawa za kilimo kwa msimu, fuatilia mikopo ya wakulima kwa uwazi na dhibiti stoki kubwa za mifuko na lita.',
      descEn:
        'Track seasonal fertilizer, seed, and crop-care sales, manage farmer credit ledgers cleanly, and monitor bulk stock quantities across seasons.',
      highlights:
        lang === 'sw'
          ? ['Ufuatiliaji wa mikopo ya msimu', 'Ripoti za mauzo ya mbolea na pembejeo']
          : ['Seasonal credit & repayment tracking', 'Bulk stock & supplier payables'],
    },
    {
      id: 'retail',
      image: sectorRetailImg,
      titleSw: 'Biashara Nyingine za Rejareja',
      titleEn: 'Other Compatible Retail Businesses',
      subtitleSw: 'Compatible Retail Businesses',
      descSw:
        'Kwa duka lolote linalouza bidhaa na kuhitaji nidhamu ya mauzo, matumizi, madeni, wasambazaji na ripoti sahihi za faida kila siku.',
      descEn:
        'Built for any growing retail business that needs disciplined POS sales, expense tracking, customer debt ledgers, supplier control, and accurate daily profit.',
      highlights:
        lang === 'sw'
          ? ['Usimamizi wa wasambazaji na matumizi', 'Duka la mtandaoni kwa wateja wako']
          : ['Supplier & operating expense tracking', 'Optional online customer catalogue'],
    },
  ];

  const keyFeatures = [
    {
      titleSw: 'Ufuatiliaji wa Mauzo Papo Hapo',
      titleEn: 'Real-Time Sales Monitoring',
      descSw: 'Ona kila muamala unaporekodiwa, malipo yaliyopokelewa na salio lililobaki kwa wakati halisi.',
      descEn: 'Watch every sale, payment collected, and remaining balance update instantly across your shop.',
      span: 'lg:col-span-2',
    },
    {
      titleSw: 'Udhibiti Kamili wa Stoki',
      titleEn: 'Stock Management',
      descSw: 'Stoki hupungua kiotomatiki mauzo yakifanyika na kuonya kabla bidhaa hazijaisha.',
      descEn: 'Stock adjusts automatically on every sale with configurable low-stock and out-of-stock visibility.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Ufuatiliaji wa Faida na Matumizi',
      titleEn: 'Profit & Expense Tracking',
      descSw: 'Kokotoa faida halisi baada ya gharama za bidhaa, usafirishaji na matumizi ya ofisi.',
      descEn: 'Measure true net profit after product buying costs, direct delivery costs, and operating expenses.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Kumbukumbu za Wateja (CRM)',
      titleEn: 'Customer Records',
      descSw: 'Hifadhi taarifa za wateja mara moja na uzitumie tena kwa utafutaji wa haraka.',
      descEn: 'Register customers once and look them up instantly by name or phone on every return visit.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Usimamizi wa Madeni ya Wateja',
      titleEn: 'Debt Management',
      descSw: 'Fuatilia wadaiwa wote, tarehe za ahadi na historia ya malipo ya awamu.',
      descEn: 'Keep a clear receivables ledger with partial payment logs and zero lost balances.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Risiti za Kidijitali (PDF & Print)',
      titleEn: 'Digital Receipts',
      descSw: 'Toa risiti safi za wateja zenye jina la duka lako huku bei za manunuzi zikibaki siri.',
      descEn: 'Generate branded PDF and printable customer receipts that strictly show selling prices only.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Usimamizi wa Wafanyakazi na Ruhusa',
      titleEn: 'Staff Management',
      descSw: 'Alika wafanyakazi kwa kodi maalum na dhibiti kile kila mmoja anaweza kuona au kufanya.',
      descEn: 'Invite team members with granular module permissions while protecting sensitive financial data.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Ripoti za Kifedha na Uhamishaji Excel',
      titleEn: 'Financial Reports',
      descSw: 'Chuja ripoti kwa siku, wiki, mwezi au mwaka na pakua kwa ajili ya uhasibu.',
      descEn: 'Filter statements by day, week, month, or custom date range and export to Excel or CSV.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Msaidizi wa Akili Mnemba (AI)',
      titleEn: 'AI Business Assistant',
      descSw: 'Pata majibu ya haraka kuhusu mwenendo wa biashara yako kulingana na data zako halisi.',
      descEn: 'Query your shop’s real sales, top items, and restocking priorities with strict privacy isolation.',
      span: 'lg:col-span-1',
    },
    {
      titleSw: 'Usaidizi wa Maduka na Matawi Mengi',
      titleEn: 'Multi-Branch & Multi-Shop Support',
      descSw: 'Miundombinu ya multi-tenant inayowezesha kila duka au tawi kuendeshwa kwa uhuru na usalama.',
      descEn: 'True multi-tenant architecture supporting independent shops and branches where enabled.',
      span: 'lg:col-span-2',
    },
  ];

  const steps = [
    {
      num: '01',
      titleSw: 'Jisajili',
      titleEn: 'Register',
      descSw: 'Tengeneza akaunti yako salama kwa dakika chache kupitia Google au barua pepe.',
      descEn: 'Create your secure account in minutes using Google sign-in or email verification.',
    },
    {
      num: '02',
      titleSw: 'Sajili Biashara',
      titleEn: 'Register Business',
      descSw: 'Weka taarifa za duka lako, aina ya biashara, sarafu na maelezo ya mawasiliano.',
      descEn: 'Enter your shop name, business category, currency, and official contact details.',
    },
    {
      num: '03',
      titleSw: 'Chagua Kifurushi',
      titleEn: 'Choose a Package',
      descSw: 'Chagua mpango wa matumizi unaoendana na ukubwa na mahitaji ya biashara yako.',
      descEn: 'Select the subscription plan that matches your shop size, team, and operational goals.',
    },
    {
      num: '04',
      titleSw: 'Anza Kutumia',
      titleEn: 'Start Managing',
      descSw: 'Ingia kwenye dashboard yako na anza kusimamia mauzo, stoki, wateja na ripoti papo hapo.',
      descEn: 'Open your dashboard and begin managing sales, stock, customers, and reports immediately.',
    },
  ];

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* 1. CORPORATE TOP UTILITY BAR (Desktop only — keeps mobile sticky height well under 15%) */}
      <div className="hidden lg:block bg-[#071433] text-slate-300 text-xs border-b border-white/10">
        <div className="max-w-7xl mx-auto px-6 h-10 flex items-center justify-between gap-6">
          <div className="flex items-center gap-6 min-w-0">
            {siteContent.contactPhone && (
              <a
                href={`tel:${siteContent.contactPhone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1.5 text-slate-200 hover:text-white transition-colors whitespace-nowrap"
              >
                <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                {siteContent.contactPhone}
              </a>
            )}
            {siteContent.contactEmail && (
              <a
                href={`mailto:${siteContent.contactEmail}`}
                className="inline-flex items-center gap-1.5 text-slate-200 hover:text-white transition-colors truncate"
              >
                <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                {siteContent.contactEmail}
              </a>
            )}
            {siteContent.workingHours && (
              <span className="inline-flex items-center gap-1.5 text-slate-300 whitespace-nowrap">
                <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                {siteContent.workingHours}
              </span>
            )}
          </div>
          <div className="flex items-center gap-5 shrink-0">
            <button
              type="button"
              onClick={() => scrollToSection('mawasiliano')}
              className="text-sky-200 hover:text-white font-medium transition-colors whitespace-nowrap"
            >
              {lang === 'sw' ? 'Wasiliana Nasi' : 'Contact Us'}
            </button>
            <div
              role="group"
              aria-label={lang === 'sw' ? 'Chagua Lugha' : 'Language selector'}
              className="inline-flex items-center gap-1 text-[11px] font-semibold"
            >
              <button
                type="button"
                onClick={() => setLang('sw')}
                className={`px-2 py-0.5 rounded transition-colors ${
                  lang === 'sw' ? 'bg-white/18 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                SW
              </button>
              <span className="text-slate-600" aria-hidden="true">/</span>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-0.5 rounded transition-colors ${
                  lang === 'en' ? 'bg-white/18 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 2. STICKY CORPORATE NAVIGATION HEADER */}
      <header
        className={`sticky top-0 z-40 transition-all duration-200 border-b ${
          headerScrolled
            ? 'bg-white/95 backdrop-blur-md border-slate-200/90 shadow-[0_6px_24px_-12px_rgba(7,20,51,0.18)]'
            : 'bg-white border-slate-200/80'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 lg:h-[76px] flex items-center justify-between gap-6">
          {/* Zone 1: Clean Brand Wordmark */}
          <button
            type="button"
            onClick={() => scrollToSection('mwanzo')}
            className="flex items-center gap-2.5 text-left shrink-0 focus-visible:outline-none group"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0B1D4A] to-[#1465A8] text-white flex items-center justify-center shadow-xs shrink-0 transition-transform duration-200 group-hover:scale-[1.03]">
              <svg viewBox="0 0 32 32" className="w-5 h-5" fill="none" aria-hidden="true">
                <path
                  d="M16 4C11.5 4 8 7.6 8 12.2C8 18.4 16 27 16 27C16 27 24 18.4 24 12.2C24 7.6 20.5 4 16 4Z"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                />
                <path
                  d="M16 9V17M12 13H20"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <span className="font-display font-extrabold text-lg tracking-tight text-[#0B1D4A] leading-none whitespace-nowrap">
              FertiCare ERP
            </span>
          </button>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav
            aria-label={lang === 'sw' ? 'Urambazaji Mkuu' : 'Main Navigation'}
            className="hidden xl:flex items-center gap-6 text-[13.5px] font-medium text-slate-600"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="py-1 text-slate-700 hover:text-[#0B1D4A] border-b-2 border-transparent hover:border-emerald-600 transition-colors whitespace-nowrap shrink-0"
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Prominent Login + Register CTAs (+ Mobile Language Toggle & Menu) */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Compact SW/EN switcher visible on mobile/tablet where top bar is hidden */}
            <div
              role="group"
              aria-label={lang === 'sw' ? 'Chagua Lugha' : 'Language selector'}
              className="lg:hidden inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-semibold"
            >
              <button
                type="button"
                onClick={() => setLang('sw')}
                className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                  lang === 'sw' ? 'bg-[#0B1D4A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                SW
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                  lang === 'en' ? 'bg-[#0B1D4A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={isAuthenticated && onOpenDashboard ? onOpenDashboard : onOpenLogin}
              className="hidden md:inline-flex items-center px-4 py-2.5 rounded-xl text-xs font-bold tracking-wide bg-white text-[#0B1D4A] border border-slate-300 hover:border-[#0B1D4A] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'sw' ? 'INGIA KWENYE MFUMO' : 'SIGN IN'}
            </button>

            <button
              type="button"
              onClick={onOpenRegister}
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold tracking-wide text-white bg-[#DC2626] hover:bg-[#B91C1C] transition-colors shadow-xs whitespace-nowrap shrink-0"
            >
              {lang === 'sw' ? 'JISAJILI SASA' : 'REGISTER NOW'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>

            {/* Mobile & Tablet Hamburger Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="xl:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100 min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Responsive Drawer */}
        {mobileMenuOpen && (
          <div className="xl:hidden bg-white border-t border-slate-100 px-4 py-5 space-y-4 shadow-xl">
            <nav className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className="text-left px-3 py-2.5 rounded-xl text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-[#0B1D4A] min-h-[44px]"
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (isAuthenticated && onOpenDashboard) {
                    onOpenDashboard();
                  } else {
                    onOpenLogin();
                  }
                }}
                className="w-full py-3 px-4 rounded-xl border border-[#0B1D4A]/25 text-[#0B1D4A] text-xs font-bold tracking-wide min-h-[44px]"
              >
                {lang === 'sw' ? 'INGIA KWENYE MFUMO' : 'SIGN IN TO SYSTEM'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenRegister();
                }}
                className="w-full py-3 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold tracking-wide min-h-[44px]"
              >
                {lang === 'sw' ? 'JISAJILI SASA' : 'REGISTER NOW'}
              </button>
              {onEnterDemo && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onEnterDemo();
                  }}
                  className="sm:col-span-2 w-full py-3 px-4 rounded-xl bg-white border border-[#DC2626]/30 text-[#DC2626] text-xs font-bold tracking-wide min-h-[44px]"
                >
                  {lang === 'sw' ? 'JARIBU AKAUNTI YA DEMO (BURE)' : 'TRY DEMO TRAINING ACCOUNT'}
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* 3. PREMIUM CORPORATE TECHNOLOGY HERO SECTION */}
        <section
          id="mwanzo"
          className="relative overflow-hidden bg-[#071433] text-white"
        >
          {/* Full-bleed architectural corporate photography with measured contrast scrim */}
          {!brokenEditorialImgs.hero && (
            <img
              src={heroCorporateImg}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              onError={() => setBrokenEditorialImgs((prev) => ({ ...prev, hero: true }))}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-25 scale-[1.01] pointer-events-none select-none"
            />
          )}
          <div
            className="absolute inset-0 bg-gradient-to-br from-[#071433]/96 via-[#0C2152]/91 to-[#0E3669]/84 pointer-events-none"
            aria-hidden="true"
          />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-24 lg:py-28">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center">
              {/* Left Column: Executive Proposition & Clear Action Buttons */}
              <div className="lg:col-span-6 space-y-7 animate-erp-in">
                <p className="text-xs sm:text-sm font-semibold text-emerald-300 tracking-wide">
                  {lang === 'sw' ? siteContent.heroEyebrowSw : siteContent.heroEyebrowEn}
                </p>

                <h1 className="font-display font-extrabold text-[clamp(2.25rem,4.3vw,3.65rem)] leading-[1.06] tracking-tight text-white [text-wrap:balance]">
                  {lang === 'sw' ? siteContent.heroHeadingSw : siteContent.heroHeadingEn}
                </h1>

                <p className="text-base sm:text-lg text-slate-200/90 leading-relaxed max-w-xl">
                  {lang === 'sw' ? siteContent.heroSubheadingSw : siteContent.heroSubheadingEn}
                </p>

                {/* Primary & Secondary Action Buttons — Crisp Red & White Corporate Contrast */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onOpenRegister}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs sm:text-sm font-bold tracking-wide shadow-lg shadow-red-950/40 transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap"
                  >
                    {lang === 'sw' ? 'JISAJILI SASA — JARIBIO LA SIKU 14' : 'REGISTER NOW — 14-DAY FREE TRIAL'}
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={isAuthenticated && onOpenDashboard ? onOpenDashboard : onOpenLogin}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white text-[#0B1D4A] hover:bg-slate-100 text-xs sm:text-sm font-bold tracking-wide shadow-lg shadow-slate-950/20 transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap"
                  >
                    {lang === 'sw' ? 'INGIA KWENYE MFUMO' : 'SIGN IN TO SYSTEM'}
                  </button>

                  {onEnterDemo && (
                    <button
                      type="button"
                      onClick={onEnterDemo}
                      className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/30 text-white text-xs sm:text-sm font-bold tracking-wide transition-all duration-200 hover:-translate-y-0.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-4 h-4 text-rose-300" />
                      {lang === 'sw' ? 'JARIBU DEMO YA MAFUNZO' : 'TRY DEMO TRAINING'}
                    </button>
                  )}
                </div>

                {/* Discovery & Contact Links */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-1 text-xs sm:text-sm font-semibold">
                  <button
                    type="button"
                    onClick={() => scrollToSection('huduma-zetu')}
                    className="inline-flex items-center gap-1.5 text-white hover:text-sky-200 transition-colors whitespace-nowrap"
                  >
                    <span>{lang === 'sw' ? 'GUNDUA MFUMO' : 'EXPLORE PLATFORM'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <span className="text-white/25" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => scrollToSection('mawasiliano')}
                    className="inline-flex items-center gap-1.5 text-rose-200 hover:text-white transition-colors whitespace-nowrap"
                  >
                    <span>{lang === 'sw' ? 'WASILIANA NASI' : 'CONTACT US'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Quiet Institutional Trust Statement */}
                <div className="pt-5 border-t border-white/15 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-slate-200/90">
                  <span className="font-medium text-white">
                    {lang === 'sw'
                      ? siteContent.heroTrustStatementSw
                      : siteContent.heroTrustStatementEn}
                  </span>
                  <span className="text-white/30" aria-hidden="true">·</span>
                  <span className="text-sky-200/85">
                    {lang === 'sw'
                      ? 'Ulinzi wa data kwa kila duka (Multi-Tenant)'
                      : 'Isolated Multi-Tenant Security'}
                  </span>
                </div>
              </div>

              {/* Right Column: Interactive Executive ERP Preview */}
              <div className="lg:col-span-6">
                <HeroDashboardMockup lang={lang} customHeroImageUrl={siteContent.heroImageUrl} />
              </div>
            </div>
          </div>
        </section>

        {/* 4. EDITORIAL ABOUT SECTION (Asymmetric Photography + Corporate Pillars) */}
        <section id="kuhusu-sisi" className="py-20 sm:py-28 bg-white border-b border-slate-100">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              {/* Left Editorial Image */}
              <div className="lg:col-span-6 flex">
                <div className="relative w-full min-h-[280px] sm:min-h-[360px] rounded-2xl overflow-hidden bg-gradient-to-br from-[#0B1D4A] to-[#14538A] border border-slate-200/80">
                  {!brokenEditorialImgs.about ? (
                    <img
                      src={aboutEnterpriseImg}
                      alt={
                        lang === 'sw'
                          ? 'Timu ya usimamizi wa biashara ikikagua ripoti za FertiCare ERP'
                          : 'Business managers reviewing inventory and financial reports in FertiCare ERP'
                      }
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={() => setBrokenEditorialImgs((prev) => ({ ...prev, about: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-white/90 p-8 text-center">
                      <Building2 className="w-12 h-12 text-emerald-300 mb-3" />
                      <span className="font-display font-bold text-lg">FertiCare ERP</span>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#071433]/85 via-[#071433]/40 to-transparent p-6">
                    <div className="text-xs text-emerald-300 font-semibold">
                      {lang === 'sw' ? 'Jukwaa la Kisasa la Biashara' : 'Modern Cloud Enterprise Platform'}
                    </div>
                    <div className="text-sm text-white/95 font-medium mt-0.5">
                      {lang === 'sw'
                        ? 'Imeundwa kwa uhalisia wa maduka ya afya, kilimo na rejareja Afrika Mashariki.'
                        : 'Engineered for the real operational workflows of East African health, agro-input, and retail shops.'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Copy & Corporate Identity */}
              <div className="lg:col-span-6 flex flex-col justify-between space-y-6 py-1">
                <div className="space-y-4">
                  <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                    {lang === 'sw' ? 'Kuhusu Kampuni na Jukwaa' : 'Platform Identity'}
                  </div>
                  <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-[#0B1D4A] leading-tight [text-wrap:balance]">
                    {lang === 'sw' ? siteContent.aboutHeadingSw : siteContent.aboutHeadingEn}
                  </h2>
                  <p className="text-base text-slate-600 leading-relaxed">
                    {lang === 'sw' ? siteContent.aboutIntroSw : siteContent.aboutIntroEn}
                  </p>
                </div>

                <div className="divide-y divide-slate-200/80 border-t border-slate-200/80 pt-2">
                  {[
                    {
                      icon: <Compass className="w-5 h-5" />,
                      titleSw: 'Dira Yetu',
                      titleEn: 'Our Vision',
                      text: lang === 'sw' ? siteContent.visionSw : siteContent.visionEn,
                    },
                    {
                      icon: <Target className="w-5 h-5" />,
                      titleSw: 'Dhamira Yetu',
                      titleEn: 'Our Mission',
                      text: lang === 'sw' ? siteContent.missionSw : siteContent.missionEn,
                    },
                    {
                      icon: <ShieldCheck className="w-5 h-5" />,
                      titleSw: 'Mabadiliko ya Kidijitali',
                      titleEn: 'Digital Transformation',
                      text: lang === 'sw' ? siteContent.commitmentSw : siteContent.commitmentEn,
                    },
                  ].map((pillar) => (
                    <div key={pillar.titleEn} className="py-4 flex items-start gap-4">
                      <div className="w-10 h-10 rounded-xl bg-[#0B1D4A]/8 text-[#0B1D4A] flex items-center justify-center shrink-0 mt-0.5">
                        {pillar.icon}
                      </div>
                      <div className="space-y-1">
                        <h3 className="font-display font-bold text-base text-[#0B1D4A]">
                          {lang === 'sw' ? pillar.titleSw : pillar.titleEn}
                        </h3>
                        <p className="text-sm text-slate-600 leading-relaxed">{pillar.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 5. OUR SERVICES (10 Modern Elevated Cards) */}
        <section id="huduma-zetu" className="py-20 sm:py-28 bg-[#F4F7FB]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                  {lang === 'sw' ? 'Moduli Jumuishi za Uendeshaji' : 'Integrated Operational Modules'}
                </div>
                <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-[#0B1D4A] [text-wrap:balance]">
                  {lang === 'sw' ? 'Huduma Zetu' : 'Our Services'}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {lang === 'sw'
                    ? 'Zana kumi za msingi zinazofanya kazi kwa pamoja kuendesha duka lako kwa ufanisi, uwazi na usahihi wa hesabu.'
                    : 'Ten integrated operational modules built to work together across every part of your retail business.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => scrollToSection('maonyesho')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-[#0B1D4A] text-xs font-bold text-[#0B1D4A] transition-colors whitespace-nowrap"
                >
                  {lang === 'sw' ? 'GUNDUA MFUMO' : 'EXPLORE PLATFORM'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onOpenRegister}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0B1D4A] hover:bg-[#132B67] text-xs font-bold text-white transition-colors whitespace-nowrap"
                >
                  {lang === 'sw' ? 'JISAJILI SASA' : 'REGISTER NOW'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {services.map((srv, idx) => (
                <div
                  key={srv.id}
                  className="group rounded-2xl bg-white border border-slate-200/90 p-6 flex flex-col justify-between gap-4 transition-all duration-200 hover:-translate-y-1 hover:border-[#0B1D4A]/30 hover:shadow-[0_14px_30px_-18px_rgba(11,29,74,0.28)]"
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="w-11 h-11 rounded-xl bg-[#0B1D4A]/8 text-[#0B1D4A] group-hover:bg-[#0B1D4A] group-hover:text-white flex items-center justify-center transition-colors duration-200">
                        {renderServiceIcon(srv.icon)}
                      </div>
                      <span className="text-xs font-mono-num font-semibold text-slate-400">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                    </div>
                    <h3 className="font-display font-bold text-[15px] text-slate-900 leading-snug">
                      {lang === 'sw' ? srv.titleSw : srv.titleEn}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {lang === 'sw' ? srv.descriptionSw : srv.descriptionEn}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 6. WHO CAN USE FERTICARE ERP? (4 Architectural Photography Cards) */}
        <section className="py-20 sm:py-28 bg-white border-y border-slate-100">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
            <div className="max-w-3xl space-y-3">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                {lang === 'sw' ? 'Sekta Zinazohudumiwa' : 'Industries We Serve'}
              </div>
              <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-[#0B1D4A] [text-wrap:balance]">
                {lang === 'sw'
                  ? 'Suluhisho kwa Aina Mbalimbali za Biashara'
                  : 'Built for Multiple Business Sectors'}
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {lang === 'sw'
                  ? 'FertiCare ERP ni jukwaa huru la teknolojia ya biashara linalohudumia maduka tofauti kwa usawa kulingana na vifurushi vyao.'
                  : 'FertiCare ERP is an independent multi-tenant software platform serving diverse retail sectors equally according to their subscription plans.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-7">
              {targetSectors.map((sector) => (
                <article
                  key={sector.id}
                  className="group rounded-2xl bg-white border border-slate-200/90 overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_18px_36px_-20px_rgba(11,29,74,0.28)]"
                >
                  <div className="aspect-[16/10] w-full bg-gradient-to-br from-[#0B1D4A] to-[#14538A] relative overflow-hidden">
                    {!brokenSectorImgs[sector.id] ? (
                      <img
                        src={sector.image}
                        alt={lang === 'sw' ? sector.titleSw : sector.titleEn}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={() =>
                          setBrokenSectorImgs((prev) => ({ ...prev, [sector.id]: true }))
                        }
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-white/90 p-6 text-center">
                        <Building2 className="w-10 h-10 mb-2 text-emerald-300" />
                        <span className="font-display font-bold text-base">
                          {lang === 'sw' ? sector.titleSw : sector.titleEn}
                        </span>
                      </div>
                    )}
                    <div
                      className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#071433]/45 to-transparent pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="p-7 flex-1 flex flex-col justify-between space-y-5">
                    <div className="space-y-2.5">
                      <div className="text-xs font-semibold text-emerald-700">{sector.subtitleSw}</div>
                      <h3 className="font-display font-bold text-xl text-[#0B1D4A]">
                        {lang === 'sw' ? sector.titleSw : sector.titleEn}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        {lang === 'sw' ? sector.descSw : sector.descEn}
                      </p>
                    </div>
                    <ul className="pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-700">
                      {sector.highlights.map((h) => (
                        <li key={h} className="flex items-center gap-2">
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 7. KEY SYSTEM FEATURES */}
        <section id="vipengele" className="py-16 sm:py-22 bg-[#F4F7FB]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
            <div className="max-w-3xl space-y-3">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                {lang === 'sw' ? 'Uwezo wa Mfumo' : 'Core Platform Capabilities'}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C] [text-wrap:balance]">
                {lang === 'sw' ? 'Kila Kitu Muhimu, Sehemu Moja' : 'Everything Essential, One Platform'}
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {lang === 'sw'
                  ? 'Vipengele vya kitaalamu vilivyojengwa kupunguza makosa ya hesabu, kuongeza kasi ya huduma na kulinda taarifa nyeti za biashara.'
                  : 'Purpose-built capabilities designed to eliminate manual calculation errors, speed up counter operations, and protect financial records.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {keyFeatures.map((feat, idx) => (
                <div
                  key={feat.titleEn}
                  className={`${feat.span} rounded-2xl bg-white border border-slate-200/90 p-6 flex flex-col justify-between gap-3`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-display font-bold text-base text-[#0F265C]">
                      {lang === 'sw' ? feat.titleSw : feat.titleEn}
                    </h3>
                    <span className="text-xs font-mono-num text-emerald-700 font-semibold">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {lang === 'sw' ? feat.descSw : feat.descEn}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 8. HOW IT WORKS (4 Steps + Register CTA) */}
        <section className="py-16 sm:py-22 bg-[#0F265C] text-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
            <div className="max-w-3xl space-y-3">
              <div className="text-xs font-semibold text-emerald-300 tracking-wide">
                {lang === 'sw' ? 'Hatua za Kuanza' : 'Simple Onboarding'}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-white [text-wrap:balance]">
                {lang === 'sw'
                  ? 'Anza Kutumia FertiCare ERP kwa Hatua Rahisi'
                  : 'Get Started with FertiCare ERP in 4 Simple Steps'}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {steps.map((step) => (
                <div
                  key={step.num}
                  className="rounded-2xl bg-white/[0.07] border border-white/15 p-6 space-y-3"
                >
                  <div className="text-2xl font-mono-num font-extrabold text-emerald-300">
                    {step.num}
                  </div>
                  <h3 className="font-display font-bold text-lg text-white">
                    {lang === 'sw' ? step.titleSw : step.titleEn}
                  </h3>
                  <p className="text-sm text-sky-100/85 leading-relaxed">
                    {lang === 'sw' ? step.descSw : step.descEn}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-5 border-t border-white/15">
              <p className="text-sm text-sky-100/85 max-w-xl">
                {lang === 'sw'
                  ? 'Hakuna usakinishaji mgumu — fungua akaunti yako na uanze moja kwa moja kwenye kompyuta au simu.'
                  : 'No complex installation required — create your account and start right from your browser on desktop or mobile.'}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenRegister}
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-bold tracking-wide transition-colors whitespace-nowrap"
                >
                  {lang === 'sw' ? 'JISAJILI SASA' : 'REGISTER NOW'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={isAuthenticated && onOpenDashboard ? onOpenDashboard : onOpenLogin}
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/25 text-white text-xs sm:text-sm font-bold tracking-wide transition-colors whitespace-nowrap"
                >
                  {lang === 'sw' ? 'INGIA KWENYE MFUMO' : 'SIGN IN'}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 9. SUBSCRIPTION & PRICING (Live from Firestore — ZERO invented prices) */}
        <section id="vifurushi" className="py-16 sm:py-22 bg-white border-b border-slate-100">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-12">
            <div className="max-w-3xl space-y-3">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                {lang === 'sw' ? 'Mipango ya Uwazi' : 'Transparent Plans'}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C] [text-wrap:balance]">
                {lang === 'sw' ? 'Vifurushi vya Matumizi' : 'Subscription Packages'}
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {lang === 'sw'
                  ? 'Vifurushi vinavyoonyeshwa hapa vinatoka moja kwa moja kwenye mfumo rasmi wa FertiCare ERP.'
                  : 'Subscription packages displayed here are retrieved directly from the live FertiCare ERP platform configuration.'}
              </p>
            </div>

            {!plansLoaded ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-72 rounded-2xl bg-slate-100 animate-pulse border border-slate-200/70"
                  />
                ))}
              </div>
            ) : plans.length === 0 ? (
              <div className="rounded-2xl bg-[#F4F7FB] border border-slate-200 p-8 sm:p-10 text-center max-w-2xl mx-auto space-y-4">
                <h3 className="font-display font-bold text-xl sm:text-2xl text-[#0F265C]">
                  {lang === 'sw'
                    ? 'Wasiliana Nasi kwa Maelezo ya Vifurushi'
                    : 'Contact Us for Subscription Package Details'}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {lang === 'sw'
                    ? 'Timu yetu ya FertiCare ERP itakupa taarifa kamili za vifurushi vinavyopatikana na kukusaidia kuchagua mpango unaofaa biashara yako.'
                    : 'Our platform team will provide up-to-date package information and help you select the right plan for your business.'}
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => handlePricingContactClick()}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#0F265C] hover:bg-[#162C6B] text-white text-sm font-semibold transition-colors"
                  >
                    {lang === 'sw' ? 'Wasiliana na Timu Yetu' : 'Contact Platform Team'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenRegister}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-slate-300 text-slate-800 hover:bg-white text-sm font-semibold transition-colors"
                  >
                    {lang === 'sw' ? 'Jisajili Sasa' : 'Register Now'}
                  </button>
                </div>
              </div>
            ) : (
              <div
                className={`grid grid-cols-1 ${
                  plans.length === 1
                    ? 'max-w-md mx-auto'
                    : plans.length === 2
                      ? 'md:grid-cols-2 max-w-4xl mx-auto'
                      : 'md:grid-cols-2 lg:grid-cols-3'
                } gap-6`}
              >
                {plans.map((plan) => {
                  const cycleText =
                    BILLING_CYCLE_LABELS[plan.billingCycle]?.[lang] ||
                    `(${plan.durationDays} ${lang === 'sw' ? 'siku' : 'days'})`;
                  const featuresList = Array.isArray(plan.features) ? plan.features : [];
                  return (
                    <div
                      key={plan.id}
                      className="rounded-2xl bg-[#F4F7FB] border border-slate-200 p-7 flex flex-col justify-between gap-6"
                    >
                      <div className="space-y-4">
                        <div>
                          <div className="text-xs font-semibold text-emerald-700">
                            {plan.durationDays} {lang === 'sw' ? 'siku za matumizi' : 'days access'}
                            {plan.trialDays && plan.trialDays > 0
                              ? ` · ${plan.trialDays} ${lang === 'sw' ? 'siku majaribio' : 'days trial'}`
                              : ''}
                          </div>
                          <h3 className="font-display font-bold text-xl text-[#0F265C] mt-1">
                            {plan.name}
                          </h3>
                        </div>

                        <div className="flex items-baseline gap-1.5">
                          <span className="font-display font-extrabold text-3xl font-mono-num text-slate-900">
                            {formatMoney(plan.price, plan.currency)}
                          </span>
                          <span className="text-xs text-slate-500 font-medium">{cycleText}</span>
                        </div>

                        {plan.description && (
                          <p className="text-sm text-slate-600 leading-relaxed">
                            {plan.description}
                          </p>
                        )}

                        <ul className="space-y-2.5 pt-3 border-t border-slate-200/80 text-sm text-slate-700">
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>
                              {lang === 'sw'
                                ? `Hadi bidhaa ${plan.maxProducts.toLocaleString()}`
                                : `Up to ${plan.maxProducts.toLocaleString()} products`}
                            </span>
                          </li>
                          <li className="flex items-start gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>
                              {lang === 'sw'
                                ? `Hadi wafanyakazi ${plan.maxEmployees.toLocaleString()}`
                                : `Up to ${plan.maxEmployees.toLocaleString()} staff accounts`}
                            </span>
                          </li>
                          {featuresList.map((f, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={isAuthenticated && onOpenDashboard ? onOpenDashboard : onOpenRegister}
                          className="w-full py-3 px-4 rounded-xl bg-[#0F265C] hover:bg-[#162C6B] text-white text-sm font-semibold transition-colors"
                        >
                          {lang === 'sw' ? 'Chagua Kifurushi & Jisajili' : 'Choose Plan & Register'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePricingContactClick(plan.name)}
                          className="w-full py-2 px-4 text-xs font-semibold text-slate-600 hover:text-[#0F265C] transition-colors"
                        >
                          {lang === 'sw' ? 'Uliza zaidi kuhusu kifurushi hiki' : 'Ask about this plan'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* 10. SYSTEM SCREENSHOTS & DEMONSTRATION */}
        <section id="maonyesho" className="py-16 sm:py-22 bg-[#F4F7FB]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="text-center max-w-3xl mx-auto space-y-3">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                {lang === 'sw' ? 'Mwonekano wa Ndani ya Mfumo' : 'Platform Walkthrough'}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C] [text-wrap:balance]">
                {lang === 'sw'
                  ? 'Tazama Namna FertiCare ERP Inavyofanya Kazi'
                  : 'See How FertiCare ERP Works'}
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                {lang === 'sw'
                  ? 'Bonyeza moduli yoyote hapa chini kuchunguza mpangilio wa mfumo. Mifano hii ni maonyesho ya kiolesura na si taarifa halisi za duka lolote.'
                  : 'Select any module below to explore the workspace layout. These are illustrative interface previews and never display real tenant business records.'}
              </p>
            </div>

            <SystemDemoShowcase lang={lang} />
          </div>
        </section>

        {/* 11. NEWS AND UPDATES (JKCI-inspired Institutional Updates Section — ONLY published articles) */}
        <section id="habari" className="py-16 sm:py-22 bg-white border-y border-slate-100">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-3">
                <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                  {lang === 'sw' ? 'Taarifa Rasmi za Jukwaa' : 'Official Platform Updates'}
                </div>
                <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C]">
                  {lang === 'sw' ? 'Habari na Taarifa' : 'News & Updates'}
                </h2>
                <p className="text-sm sm:text-base text-slate-600">
                  {lang === 'sw'
                    ? 'Maboresho ya mfumo, vipengele vipya, matangazo, mafunzo na mbinu za usimamizi wa biashara.'
                    : 'System updates, new features, announcements, tutorials, and practical business management tips.'}
                </p>
              </div>

              {news.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewsCategory('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      newsCategory === 'all'
                        ? 'bg-[#0F265C] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {lang === 'sw' ? 'Zote' : 'All'}
                  </button>
                  {(Object.keys(NEWS_CATEGORY_LABELS) as NewsCategory[]).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setNewsCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        newsCategory === cat
                          ? 'bg-[#0F265C] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {NEWS_CATEGORY_LABELS[cat][lang]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredNews.length === 0 ? (
              <div className="rounded-2xl bg-[#F4F7FB] border border-slate-200 p-8 text-center space-y-2.5 max-w-2xl mx-auto">
                <Newspaper className="w-8 h-8 text-[#0F265C]/60 mx-auto" />
                <h3 className="font-display font-bold text-base text-[#0F265C]">
                  {lang === 'sw'
                    ? 'Hakuna taarifa zilizochapishwa kwa sasa'
                    : 'No published announcements yet'}
                </h3>
                <p className="text-sm text-slate-600">
                  {lang === 'sw'
                    ? 'Taarifa rasmi za maboresho, mafunzo na matangazo ya FertiCare ERP zitaonekana hapa pindi zitakapochapishwa na msimamizi wa mfumo.'
                    : 'Official FertiCare ERP releases, tutorials, and platform announcements will appear here as soon as they are published by the system administrator.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredNews.map((article) => (
                  <article
                    key={article.id}
                    className="rounded-2xl bg-white border border-slate-200 overflow-hidden flex flex-col justify-between erp-card-hover"
                  >
                    <div>
                      {article.imageUrl && isSafeMediaUrl(article.imageUrl) && (
                        <div className="aspect-[16/9] w-full bg-slate-100 overflow-hidden">
                          <img
                            src={article.imageUrl}
                            alt={lang === 'sw' ? article.titleSw : article.titleEn}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="p-6 space-y-3">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="font-semibold text-emerald-700">
                            {NEWS_CATEGORY_LABELS[article.category]?.[lang] || article.category}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">{article.publishedDate}</span>
                        </div>
                        <h3 className="font-display font-bold text-lg text-[#0F265C] leading-snug">
                          {lang === 'sw' ? article.titleSw : article.titleEn}
                        </h3>
                        <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                          {lang === 'sw' ? article.summarySw : article.summaryEn}
                        </p>
                      </div>
                    </div>
                    <div className="px-6 pb-5 pt-2 flex items-center justify-between border-t border-slate-100 text-xs">
                      <span className="text-slate-500">{article.authorName}</span>
                      <button
                        type="button"
                        onClick={() => setActiveArticle(article)}
                        className="inline-flex items-center gap-1 font-semibold text-[#0F265C] hover:text-emerald-700"
                      >
                        {lang === 'sw' ? 'Soma zaidi' : 'Read more'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 12. TESTIMONIALS (Strictly verified real testimonials ONLY — ZERO fabricated users) */}
        <section className="py-16 sm:py-22 bg-[#F4F7FB]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="text-center max-w-2xl mx-auto space-y-3">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                {lang === 'sw' ? 'Uzoefu Halisi wa Biashara' : 'Verified Business Experiences'}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C]">
                {lang === 'sw' ? 'Watumiaji Wetu Wanasemaje?' : 'What Our Users Say'}
              </h2>
            </div>

            {testimonials.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-8 sm:p-10 text-center max-w-2xl mx-auto space-y-4">
                <p className="text-sm sm:text-base text-slate-700 leading-relaxed">
                  {lang === 'sw'
                    ? 'Tunaamini katika uwazi — tunaonyesha ushuhuda halisi uliothibitishwa pekee kutoka kwa wamiliki wa biashara wanaotumia FertiCare ERP. Je, unatumia FertiCare ERP kwenye duka lako? Shiriki nasi uzoefu wako!'
                    : 'We publish only verified feedback from real businesses using FertiCare ERP. Already running your shop on FertiCare ERP? We invite you to share your verified experience.'}
                </p>
                <div>
                  <button
                    type="button"
                    onClick={handleShareExperienceClick}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F265C] hover:bg-[#162C6B] text-white text-sm font-semibold transition-colors"
                  >
                    {lang === 'sw' ? 'Shiriki Uzoefu Wako' : 'Share Your Experience'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {testimonials.map((t) => (
                  <blockquote
                    key={t.id}
                    className="rounded-2xl bg-white border border-slate-200 p-6 flex flex-col justify-between gap-5"
                  >
                    <p className="text-sm text-slate-700 leading-relaxed">
                      “{lang === 'sw' ? t.quoteSw : t.quoteEn}”
                    </p>
                    <footer className="pt-4 border-t border-slate-100">
                      <div className="font-display font-bold text-sm text-[#0F265C]">
                        {t.authorName}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {[t.roleTitle, t.businessName, t.location].filter(Boolean).join(' · ')}
                      </div>
                    </footer>
                  </blockquote>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 13. FAQ SECTION (Expandable Accordion) */}
        <section id="maswali" className="py-16 sm:py-22 bg-white border-t border-slate-100">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="text-center space-y-3">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                {lang === 'sw' ? 'Maswali na Majibu' : 'Frequently Asked Questions'}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C]">
                {lang === 'sw' ? 'Maswali Yanayoulizwa Mara kwa Mara' : 'Common Questions'}
              </h2>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden bg-white">
              {faqs.map((faq) => {
                const isOpen = openFaqId === faq.id;
                return (
                  <div key={faq.id}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqId(isOpen ? '' : faq.id)}
                      aria-expanded={isOpen}
                      className="w-full px-6 py-4.5 text-left flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                    >
                      <span className="font-display font-semibold text-sm sm:text-base text-slate-900">
                        {lang === 'sw' ? faq.questionSw : faq.questionEn}
                      </span>
                      <ChevronDown
                        className={`w-5 h-5 text-[#0F265C] shrink-0 transition-transform duration-200 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-6 pb-5 text-sm text-slate-600 leading-relaxed bg-[#F9FBFD]">
                        {lang === 'sw' ? faq.answerSw : faq.answerEn}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 14. CONTACT SECTION (Configurable verified contact info + Server-Validated Anti-Spam Form) */}
        <section id="mawasiliano" className="py-16 sm:py-22 bg-[#F4F7FB] border-t border-slate-200/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              {/* Left: Verified Configurable Platform Contact Info */}
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-emerald-700 tracking-wide">
                    {lang === 'sw' ? 'Timu ya Msaada na Ushauri' : 'Support & Inquiries'}
                  </div>
                  <h2 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[#0F265C]">
                    {lang === 'sw' ? 'Wasiliana Nasi' : 'Contact Us'}
                  </h2>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    {lang === 'sw'
                      ? 'Una swali kuhusu FertiCare ERP, vifurushi vya matumizi au mafunzo ya kuanza? Wasiliana nasi moja kwa moja au tuma ujumbe kupitia fomu.'
                      : 'Have a question about FertiCare ERP, subscription packages, or onboarding support? Reach out directly or send us a message using the form.'}
                  </p>
                </div>

                <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-4">
                  {siteContent.contactPhone && (
                    <a
                      href={`tel:${siteContent.contactPhone.replace(/\s+/g, '')}`}
                      className="flex items-start gap-3.5 text-sm text-slate-700 hover:text-[#0F265C]"
                    >
                      <div className="w-10 h-10 rounded-xl bg-[#0F265C]/8 text-[#0F265C] flex items-center justify-center shrink-0">
                        <Phone className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">
                          {lang === 'sw' ? 'Simu Rasmi' : 'Official Phone'}
                        </div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {siteContent.contactPhone}
                        </div>
                      </div>
                    </a>
                  )}

                  {whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-start gap-3.5 text-sm text-slate-700 hover:text-emerald-700"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                        <MessageCircle className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">WhatsApp</div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {siteContent.contactWhatsapp || siteContent.contactPhone}
                        </div>
                      </div>
                    </a>
                  )}

                  {siteContent.contactEmail && (
                    <a
                      href={`mailto:${siteContent.contactEmail}`}
                      className="flex items-start gap-3.5 text-sm text-slate-700 hover:text-[#0F265C]"
                    >
                      <div className="w-10 h-10 rounded-xl bg-[#0F265C]/8 text-[#0F265C] flex items-center justify-center shrink-0">
                        <Mail className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">
                          {lang === 'sw' ? 'Barua Pepe' : 'Email Address'}
                        </div>
                        <div className="font-semibold text-slate-900 mt-0.5 break-all">
                          {siteContent.contactEmail}
                        </div>
                      </div>
                    </a>
                  )}

                  {siteContent.officeLocation && (
                    <div className="flex items-start gap-3.5 text-sm text-slate-700">
                      <div className="w-10 h-10 rounded-xl bg-[#0F265C]/8 text-[#0F265C] flex items-center justify-center shrink-0">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">
                          {lang === 'sw' ? 'Mahali Ofisi Ilipo' : 'Office Location'}
                        </div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {siteContent.officeLocation}
                        </div>
                      </div>
                    </div>
                  )}

                  {socialLinks.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                      {socialLinks.map((s) => {
                        const Icon = s.icon;
                        return (
                          <a
                            key={s.label}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={s.label}
                            className="w-9 h-9 rounded-lg bg-slate-100 hover:bg-[#0F265C] text-slate-700 hover:text-white flex items-center justify-center transition-colors"
                          >
                            <Icon className="w-4 h-4" />
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Functional Contact Form */}
              <div className="lg:col-span-7">
                <form
                  onSubmit={handleContactSubmit}
                  noValidate
                  className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 space-y-4"
                >
                  <div>
                    <h3 className="font-display font-bold text-lg text-[#0F265C]">
                      {lang === 'sw' ? 'Tuma Ujumbe Moja kwa Moja' : 'Send a Direct Message'}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {lang === 'sw'
                        ? 'Ujumbe wako utahifadhiwa salama na kufika moja kwa moja kwa timu ya FertiCare ERP.'
                        : 'Your inquiry is validated on the server and delivered directly to the FertiCare ERP team.'}
                    </p>
                  </div>

                  {/* Honeypot field hidden from human visitors */}
                  <div className="hidden" aria-hidden="true">
                    <label htmlFor="contact-website-hp">Website</label>
                    <input
                      id="contact-website-hp"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={contactForm.website}
                      onChange={(e) =>
                        setContactForm((prev) => ({ ...prev, website: e.target.value }))
                      }
                    />
                  </div>

                  {contactResult && (
                    <div
                      role="status"
                      className={`rounded-xl px-4 py-3 text-xs font-medium ${
                        contactResult.type === 'ok'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-rose-50 text-rose-800 border border-rose-200'
                      }`}
                    >
                      {contactResult.text}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'sw' ? 'Jina Kamili *' : 'Full Name *'}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={contactForm.fullName}
                        onChange={(e) =>
                          setContactForm((prev) => ({ ...prev, fullName: e.target.value }))
                        }
                        placeholder={lang === 'sw' ? 'Mfano: Amina Juma' : 'e.g. Amina Juma'}
                        className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'sw' ? 'Barua Pepe *' : 'Email Address *'}
                      </label>
                      <input
                        type="email"
                        required
                        maxLength={200}
                        value={contactForm.email}
                        onChange={(e) =>
                          setContactForm((prev) => ({ ...prev, email: e.target.value }))
                        }
                        placeholder="name@business.com"
                        className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'sw' ? 'Namba ya Simu / WhatsApp' : 'Phone / WhatsApp'}
                      </label>
                      <input
                        type="tel"
                        maxLength={40}
                        value={contactForm.phone}
                        onChange={(e) =>
                          setContactForm((prev) => ({ ...prev, phone: e.target.value }))
                        }
                        placeholder="+255 7XX XXX XXX"
                        className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'sw' ? 'Jina la Biashara / Duka' : 'Business / Shop Name'}
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={contactForm.businessName}
                        onChange={(e) =>
                          setContactForm((prev) => ({ ...prev, businessName: e.target.value }))
                        }
                        placeholder={
                          lang === 'sw' ? 'Hiari — jina la duka lako' : 'Optional — your shop name'
                        }
                        className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'sw' ? 'Kichwa cha Ujumbe *' : 'Subject *'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={160}
                      value={contactForm.subject}
                      onChange={(e) =>
                        setContactForm((prev) => ({ ...prev, subject: e.target.value }))
                      }
                      placeholder={
                        lang === 'sw'
                          ? 'Mfano: Maelezo ya vifurushi au msaada wa kujisajili'
                          : 'e.g. Package pricing or onboarding assistance'
                      }
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'sw' ? 'Ujumbe Wako *' : 'Message *'}
                    </label>
                    <textarea
                      required
                      rows={4}
                      maxLength={2000}
                      value={contactForm.message}
                      onChange={(e) =>
                        setContactForm((prev) => ({ ...prev, message: e.target.value }))
                      }
                      placeholder={
                        lang === 'sw'
                          ? 'Andika swali au mahitaji ya biashara yako hapa...'
                          : 'Describe your question or business needs here...'
                      }
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                    />
                  </div>

                  <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">
                      {lang === 'sw'
                        ? 'Taarifa zako zinatunzwa kwa usiri.'
                        : 'Your contact details are kept confidential.'}
                    </span>
                    <button
                      type="submit"
                      disabled={contactBusy}
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#0F265C] hover:bg-[#162C6B] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                    >
                      <Send className="w-4 h-4" />
                      {contactBusy
                        ? lang === 'sw'
                          ? 'Inatuma...'
                          : 'Sending...'
                        : lang === 'sw'
                          ? 'Tuma Ujumbe'
                          : 'Send Message'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* 15. INSTITUTIONAL FOOTER (JKCI-inspired structure) */}
      <footer className="bg-[#0B1D4A] text-slate-300">
        <div className="h-[3px] flex">
          <div className="w-2/3 bg-[#0EA5E9]" />
          <div className="w-1/3 bg-emerald-500" />
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10">
          {/* Brand Column */}
          <div className="lg:col-span-4 space-y-4">
            <BrandMark size="md" inverted />
            <p className="text-sm text-slate-300/90 leading-relaxed">
              {lang === 'sw'
                ? 'Mfumo jumuishi wa kidijitali kwa ajili ya usimamizi wa mauzo, stoki, wateja, madeni, matumizi na taarifa za kifedha za biashara.'
                : 'Integrated cloud ERP platform for sales, inventory, customer care, receivables, operating expenses, and financial reporting.'}
            </p>
            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={onOpenRegister}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold tracking-wide transition-colors whitespace-nowrap"
              >
                {lang === 'sw' ? 'JISAJILI SASA' : 'REGISTER NOW'}
              </button>
              <button
                type="button"
                onClick={isAuthenticated && onOpenDashboard ? onOpenDashboard : onOpenLogin}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold tracking-wide transition-colors whitespace-nowrap"
              >
                {lang === 'sw' ? 'INGIA KWENYE MFUMO' : 'SIGN IN'}
              </button>
            </div>
          </div>

          {/* Quick Links */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="font-display font-bold text-sm text-white">
              {lang === 'sw' ? 'Viungo vya Haraka' : 'Quick Links'}
            </h4>
            <ul className="space-y-2 text-sm">
              {navItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(item.id)}
                    className="text-slate-300 hover:text-white transition-colors"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* Our Services */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-display font-bold text-sm text-white">
              {lang === 'sw' ? 'Huduma Zetu' : 'Our Services'}
            </h4>
            <ul className="space-y-2 text-sm">
              {services.slice(0, 6).map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection('huduma-zetu')}
                    className="text-left text-slate-300 hover:text-white transition-colors"
                  >
                    {lang === 'sw' ? s.titleSw : s.titleEn}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* Contact & Social */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-display font-bold text-sm text-white">
              {lang === 'sw' ? 'Mawasiliano' : 'Contact Information'}
            </h4>
            <ul className="space-y-2.5 text-sm">
              {siteContent.contactPhone && (
                <li className="flex items-center gap-2.5">
                  <Phone className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{siteContent.contactPhone}</span>
                </li>
              )}
              {siteContent.contactEmail && (
                <li className="flex items-center gap-2.5">
                  <Mail className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="break-all">{siteContent.contactEmail}</span>
                </li>
              )}
              {siteContent.officeLocation && (
                <li className="flex items-center gap-2.5">
                  <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{siteContent.officeLocation}</span>
                </li>
              )}
            </ul>
            {socialLinks.length > 0 && (
              <div className="flex items-center gap-2 pt-2">
                {socialLinks.map((s) => {
                  const Icon = s.icon;
                  return (
                    <a
                      key={s.label}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={s.label}
                      className="w-8 h-8 rounded-lg bg-white/10 hover:bg-emerald-600 text-white flex items-center justify-center transition-colors"
                    >
                      <Icon className="w-4 h-4" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Copyright & Legal Bar */}
        <div className="border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
            <div>© 2026 FertiCare ERP. All Rights Reserved.</div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setLegalModal('privacy')}
                className="hover:text-white transition-colors"
              >
                {lang === 'sw' ? 'Sera ya Faragha' : 'Privacy Policy'}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalModal('terms')}
                className="hover:text-white transition-colors"
              >
                {lang === 'sw' ? 'Vigezo na Masharti' : 'Terms and Conditions'}
              </button>
            </div>
          </div>
        </div>
      </footer>

      {/* NEWS ARTICLE READER MODAL */}
      {activeArticle && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 sticky top-0 bg-white">
              <div className="text-xs text-slate-500 flex items-center gap-2">
                <span className="font-semibold text-emerald-700">
                  {NEWS_CATEGORY_LABELS[activeArticle.category]?.[lang]}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{activeArticle.publishedDate}</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveArticle(null)}
                aria-label="Close article"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              {activeArticle.imageUrl && isSafeMediaUrl(activeArticle.imageUrl) && (
                <div className="aspect-[16/9] rounded-xl overflow-hidden bg-slate-100">
                  <img
                    src={activeArticle.imageUrl}
                    alt={lang === 'sw' ? activeArticle.titleSw : activeArticle.titleEn}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <h3 className="font-display font-extrabold text-2xl text-[#0F265C] leading-tight">
                {lang === 'sw' ? activeArticle.titleSw : activeArticle.titleEn}
              </h3>
              <div className="text-xs text-slate-500">
                {lang === 'sw' ? 'Mwandishi' : 'Author'}: {activeArticle.authorName}
              </div>
              <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line pt-2 border-t border-slate-100">
                {lang === 'sw'
                  ? activeArticle.bodySw || activeArticle.summarySw
                  : activeArticle.bodyEn || activeArticle.summaryEn}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LEGAL MODALS (Privacy Policy & Terms and Conditions) */}
      {legalModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-2xl animate-modal-in">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
              <div className="inline-flex items-center gap-2 font-display font-bold text-base text-[#0F265C]">
                <FileText className="w-4 h-4 text-emerald-600" />
                {legalModal === 'privacy'
                  ? lang === 'sw'
                    ? 'Sera ya Faragha — FertiCare ERP'
                    : 'Privacy Policy — FertiCare ERP'
                  : lang === 'sw'
                    ? 'Vigezo na Masharti — FertiCare ERP'
                    : 'Terms and Conditions — FertiCare ERP'}
              </div>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                aria-label="Close legal dialog"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm text-slate-600 leading-relaxed">
              {legalModal === 'privacy' ? (
                <>
                  <p>
                    {lang === 'sw'
                      ? 'FertiCare ERP inalinda faragha na usiri wa taarifa za kila biashara iliyosajiliwa. Kila duka lina hifadhi yake iliyotengwa (multi-tenant isolation) na hakuna biashara inayoweza kufikia mauzo, wateja, stoki au ripoti za biashara nyingine.'
                      : 'FertiCare ERP safeguards the confidentiality of every registered business. Each tenant operates in a strictly isolated workspace—no shop can access another shop’s sales, customers, stock, or financial records.'}
                  </p>
                  <p>
                    {lang === 'sw'
                      ? 'Taarifa nyeti za kifedha kama bei za kununulia na faida halisi zinapatikana kwa mmiliki na wasimamizi walioidhinishwa pekee na hazionyeshwi kwenye risiti za wateja wala kwenye ukurasa wa umma.'
                      : 'Sensitive financial figures such as product buying costs and net profit are restricted to verified shop owners and authorized administrators and are never exposed on customer receipts or public pages.'}
                  </p>
                  <p>
                    {lang === 'sw'
                      ? 'Ujumbe unaotumwa kupitia fomu ya Mawasiliano hutumika kujibu maombi yako ya msaada au usajili pekee na hauuzwi kwa wahusika wengine.'
                      : 'Information submitted through the public Contact form is used solely to respond to your support or onboarding request and is never sold to third parties.'}
                  </p>
                </>
              ) : (
                <>
                  <p>
                    {lang === 'sw'
                      ? 'Kwa kujisajili na kutumia FertiCare ERP, mmiliki wa biashara anakubali kutumia mfumo kwa shughuli halali za kibiashara na kuhifadhi usalama wa akaunti na ruhusa za wafanyakazi wake.'
                      : 'By registering and using FertiCare ERP, each business owner agrees to use the platform for lawful retail operations and to manage staff access responsibly.'}
                  </p>
                  <p>
                    {lang === 'sw'
                      ? 'Kila duka lina wajibu wa kuhakikisha usahihi wa bidhaa, bei, kodi na miamala inayorekodiwa. Upatikanaji wa huduma kamili unategemea hali ya kifurushi cha usajili kilichochaguliwa; kifurushi kikimalizika taarifa zako hubaki salama hadi utakapohuisha.'
                      : 'Each shop remains solely responsible for the accuracy of its recorded products, pricing, and transactions. Full operational access follows the active subscription plan; expired accounts retain read access to preserved records until renewed.'}
                  </p>
                  <p>
                    {lang === 'sw'
                      ? 'Biashara zote zilizosajiliwa kwenye FertiCare ERP hupata haki na huduma sawa kulingana na vifurushi vyao bila upendeleo.'
                      : 'All registered shops on FertiCare ERP receive equal platform access according to their subscription tiers.'}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
