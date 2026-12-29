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
  Minus,
  Newspaper,
  Package,
  Phone,
  Plus,
  Receipt,
  Search,
  Send,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Store,
  Target,
  Trash2,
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
import { useLanguage } from '../contexts/LanguageContext';
import {
  addProductToCartState,
  clearMultiShopCart,
  getMaxOrderableQty,
  groupCartByShop,
  isProductOrderable,
  loadMultiShopCart,
  saveMultiShopCart,
  updateCartItemQtyState,
  type MultiShopCartItem,
} from '../lib/cartStorage';
import { listAllPublicMarketplaceProducts } from '../lib/firestoreService';
import { formatMoney, isSafeMediaUrl } from '../lib/format';
import { getPackageMetadata, resolveOfficialSubscriptionPlans } from '../lib/subscriptionPackages';
import {
  DEFAULT_PUBLIC_SITE_CONTENT,
  DEFAULT_SITE_FAQS,
  DEFAULT_SITE_SERVICES,
  fetchPublicSiteContent,
  listPublicActiveSubscriptionPlans,
  listPublicNews,
  listPublicTestimonials,
} from '../lib/publicSiteService';
import type {
  NewsCategory,
  PublicNewsArticle,
  PublicProduct,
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
  const [brokenImgs, setBrokenImgs] = useState<Record<string, boolean>>({});

  // Live public datasets
  const [siteContent, setSiteContent] = useState<PublicSiteContent>({
    id: 'homepage',
    ...DEFAULT_PUBLIC_SITE_CONTENT,
    updatedAt: null,
  });
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [news, setNews] = useState<PublicNewsArticle[]>([]);
  const [newsCategory, setNewsCategory] = useState<'all' | NewsCategory>('all');
  const [activeArticle, setActiveArticle] = useState<PublicNewsArticle | null>(null);
  const [testimonials, setTestimonials] = useState<PublicTestimonial[]>([]);
  const [openFaqId, setOpenFaqId] = useState<string>('faq_1');
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);

  // Participating Shops & Products Marketplace
  const [marketplaceProducts, setMarketplaceProducts] = useState<PublicProduct[]>([]);
  const [marketplaceLoading, setMarketplaceLoading] = useState(true);
  const [shopFilter, setShopFilter] = useState<string>('all');
  const [productCategoryFilter, setProductCategoryFilter] = useState<string>('all');
  const [productSearch, setProductSearch] = useState('');
  const [cart, setCart] = useState<MultiShopCartItem[]>(() => loadMultiShopCart());
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  // Contact form state
  const formLoadedAtRef = useRef<number>(Date.now());
  const [contactForm, setContactForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    businessName: '',
    subject: '',
    message: '',
    website: '',
  });
  const [contactBusy, setContactBusy] = useState(false);
  const [contactResult, setContactResult] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    try {
      localStorage.setItem('ferticare_public_lang', lang);
    } catch {
      // ignore storage restrictions
    }
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    saveMultiShopCart(cart);
  }, [cart]);

  useEffect(() => {
    let active = true;
    const loadPublicData = async () => {
      const [contentDoc, activePlans, publishedNews, publishedTestimonials, pubProducts] =
        await Promise.all([
          fetchPublicSiteContent().catch(() => ({
            id: 'homepage',
            ...DEFAULT_PUBLIC_SITE_CONTENT,
            updatedAt: null,
          })),
          listPublicActiveSubscriptionPlans().catch(() => []),
          listPublicNews(false).catch(() => []),
          listPublicTestimonials(false).catch(() => []),
          listAllPublicMarketplaceProducts(160).catch(() => []),
        ]);
      if (!active) return;
      setSiteContent(contentDoc);
      setPlans(activePlans);
      setNews(publishedNews);
      setTestimonials(publishedTestimonials);
      setMarketplaceProducts(pubProducts);
      setMarketplaceLoading(false);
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

  const participatingShops = useMemo(() => {
    const map = new Map<string, { tenantId: string; shopName: string; productCount: number }>();
    for (const p of marketplaceProducts) {
      if (!p.tenantId) continue;
      const existing = map.get(p.tenantId);
      if (existing) {
        existing.productCount += 1;
      } else {
        map.set(p.tenantId, {
          tenantId: p.tenantId,
          shopName: p.tenantName || 'Registered Shop',
          productCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.shopName.localeCompare(b.shopName));
  }, [marketplaceProducts]);

  const productCategories = useMemo(() => {
    const set = new Set<string>();
    for (const p of marketplaceProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set).sort();
  }, [marketplaceProducts]);

  const filteredMarketplaceProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return marketplaceProducts.filter((p) => {
      if (shopFilter !== 'all' && p.tenantId !== shopFilter) return false;
      if (productCategoryFilter !== 'all' && p.category !== productCategoryFilter) return false;
      if (q) {
        return (
          (p.name || '').toLowerCase().includes(q) ||
          (p.tenantName || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [marketplaceProducts, shopFilter, productCategoryFilter, productSearch]);

  const groupedCart = useMemo(() => groupCartByShop(cart), [cart]);
  const totalCartItems = useMemo(() => cart.reduce((sum, i) => sum + i.qty, 0), [cart]);
  const totalCartAmount = useMemo(
    () => cart.reduce((sum, i) => sum + i.qty * i.unitPrice, 0),
    [cart]
  );
  const cartCurrency = cart[0]?.currency || 'TZS';

  const filteredNews = useMemo(() => {
    if (newsCategory === 'all') return news;
    return news.filter((a) => a.category === newsCategory);
  }, [news, newsCategory]);

  const navItems = useMemo(
    () => [
      { id: 'mwanzo', label: lang === 'sw' ? 'Mwanzo' : 'Home' },
      { id: 'kuhusu-sisi', label: lang === 'sw' ? 'Kuhusu Mfumo' : 'About' },
      { id: 'huduma-zetu', label: lang === 'sw' ? 'Huduma' : 'Services' },
      { id: 'maduka-na-bidhaa', label: lang === 'sw' ? 'Maduka na Bidhaa' : 'Shops & Products' },
      { id: 'matangazo', label: lang === 'sw' ? 'Matangazo' : 'Announcements' },
      { id: 'vifurushi', label: lang === 'sw' ? 'Vifurushi' : 'Packages' },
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
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleAddToCart = (product: PublicProduct) => {
    const res = addProductToCartState(cart, product, 1);
    if (res.error) {
      setCartNotice(res.error);
      window.setTimeout(() => setCartNotice(null), 4000);
      return;
    }
    setCart(res.items);
    setCartNotice(
      lang === 'sw'
        ? `"${product.name}" imeongezwa kwenye kikapu (${product.tenantName || 'Duka'}).`
        : `Added "${product.name}" to cart (${product.tenantName || 'Shop'}).`
    );
    window.setTimeout(() => setCartNotice(null), 3500);
  };

  const handleUpdateCartQty = (tenantId: string, productId: string, nextQty: number) => {
    const res = updateCartItemQtyState(cart, tenantId, productId, nextQty);
    if (res.error) {
      setCartNotice(res.error);
      window.setTimeout(() => setCartNotice(null), 4000);
      return;
    }
    setCart(res.items);
  };

  const handleProceedCheckout = () => {
    setCartDrawerOpen(false);
    if (isAuthenticated && onOpenDashboard) {
      onOpenDashboard();
    } else {
      onOpenLogin();
    }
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
        text: lang === 'sw' ? 'Tafadhali weka jina lako kamili.' : 'Please enter your full name.',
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
            ? 'Tafadhali jaza kichwa cha ujumbe na maelezo yenye angalau herufi 10.'
            : 'Please enter a subject and message of at least 10 characters.',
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
            ? 'Asante! Ujumbe wako umepokelewa rasmi. Timu yetu itawasiliana nawe hivi karibuni.'
            : 'Thank you! Your inquiry has been officially received. Our support team will contact you shortly.',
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
            ? 'Hitilafu ya mtandao. Tafadhali jaribu tena baadaye.'
            : 'Network error. Please try again shortly.',
      });
    } finally {
      setContactBusy(false);
    }
  };

  const heroSrc =
    siteContent.heroImageUrl && isSafeMediaUrl(siteContent.heroImageUrl) && !brokenImgs['hero']
      ? siteContent.heroImageUrl
      : heroCorporateImg;

  const cleanWhatsappDigits = (siteContent.contactWhatsapp || siteContent.contactPhone || '').replace(
    /[^\d]/g,
    ''
  );

  const sectors = [
    {
      key: 'supplement',
      img: sectorSupplementImg,
      title: lang === 'sw' ? 'Maduka ya Virutubisho na Afya' : 'Supplement & Wellness Stores',
      desc:
        lang === 'sw'
          ? 'Usimamizi wa bidhaa za afya, ufuatiliaji wa wateja na vikumbusho vya marudio ya dozi.'
          : 'Structured tracking for wellness products, patient follow-ups, and refill schedules.',
    },
    {
      key: 'pharmacy',
      img: sectorPharmacyImg,
      title: lang === 'sw' ? 'Famasi na Maduka ya Dawa' : 'Pharmacies & Dispensaries',
      desc:
        lang === 'sw'
          ? 'Udhibiti wa tarehe za mwisho wa matumizi (expiry), namba za batch na ruhusa za wafamasia.'
          : 'Batch and expiry safety controls, prescription approvals, and role-based dispensing.',
    },
    {
      key: 'agro',
      img: sectorAgroImg,
      title: lang === 'sw' ? 'Pembejeo na Mbolea za Kilimo' : 'Agro-Input & Fertilizer Shops',
      desc:
        lang === 'sw'
          ? 'Usimamizi wa mauzo ya msimu, madeni ya wakulima na hesabu sahihi za ghala.'
          : 'Seasonal stock control, farmer credit ledgers, and reliable multi-unit inventory.',
    },
    {
      key: 'retail',
      img: sectorRetailImg,
      title: lang === 'sw' ? 'Biashara za Rejareja' : 'Modern Retail Enterprises',
      desc:
        lang === 'sw'
          ? 'Risiti za kidijitali, udhibiti wa matumizi na ripoti za faida kwa uwazi kamili.'
          : 'Digital receipts, operating expense control, and transparent daily financial reporting.',
    },
  ];

  const socialLinks = [
    { label: 'Facebook', url: siteContent.facebookUrl, icon: <Facebook className="w-4 h-4" /> },
    { label: 'Instagram', url: siteContent.instagramUrl, icon: <Instagram className="w-4 h-4" /> },
    { label: 'LinkedIn', url: siteContent.linkedinUrl, icon: <Linkedin className="w-4 h-4" /> },
    { label: 'YouTube', url: siteContent.youtubeUrl, icon: <Youtube className="w-4 h-4" /> },
  ].filter((s) => s.url && /^https?:\/\//i.test(s.url));

  return (
    <div id="mwanzo" className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* 1. Official Tanzanian Institutional Ribbon */}
      <div className="h-1 w-full grid grid-cols-4 shrink-0" aria-hidden="true">
        <div className="bg-[#1EB53A]" />
        <div className="bg-[#FCD116]" />
        <div className="bg-[#0F172A]" />
        <div className="bg-[#00A3DD]" />
      </div>

      {/* 2. Official Utility Top Bar (TAMISEMI-inspired) */}
      <div className="bg-[#0A1F44] text-slate-200 border-b border-white/10 text-[11px] sm:text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {siteContent.contactPhone && (
              <a
                href={`tel:${siteContent.contactPhone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1.5 hover:text-white transition-colors font-mono-num"
              >
                <Phone className="w-3.5 h-3.5 text-[#FCD116]" />
                {siteContent.contactPhone}
              </a>
            )}
            {siteContent.contactEmail && (
              <a
                href={`mailto:${siteContent.contactEmail}`}
                className="hidden sm:inline-flex items-center gap-1.5 hover:text-white transition-colors"
              >
                <Mail className="w-3.5 h-3.5 text-[#FCD116]" />
                {siteContent.contactEmail}
              </a>
            )}
            {siteContent.workingHours && (
              <span className="hidden lg:inline-flex items-center gap-1.5 text-slate-300">
                <Clock className="w-3.5 h-3.5 text-[#00A3DD]" />
                {siteContent.workingHours}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-flex items-center border border-white/20 rounded overflow-hidden">
              <button
                type="button"
                onClick={() => setLang('sw')}
                className={`px-2 py-0.5 font-semibold transition-colors ${
                  lang === 'sw' ? 'bg-[#1EB53A] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                SW
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-0.5 font-semibold transition-colors ${
                  lang === 'en' ? 'bg-[#1EB53A] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>
            {isAuthenticated ? (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="font-semibold text-[#FCD116] hover:underline"
              >
                {lang === 'sw' ? 'Fungua Dashboard' : 'Open Dashboard'}
              </button>
            ) : (
              <div className="hidden sm:flex items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="hover:text-white font-semibold transition-colors"
                >
                  {lang === 'sw' ? 'Ingia' : 'Login'}
                </button>
                <span className="text-white/30">|</span>
                <button
                  type="button"
                  onClick={onOpenRegister}
                  className="text-[#FCD116] hover:text-white font-semibold transition-colors"
                >
                  {lang === 'sw' ? 'Fungua Akaunti' : 'Create Account'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Institutional Masthead (Logo, Official Portal Name & Quick Actions) */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="shrink-0 p-1.5 rounded-xl bg-[#0A1F44] border border-slate-200 shadow-xs">
              <BrandMark size="md" inverted />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-[#1EB53A] truncate">
                {lang === 'sw'
                  ? 'Jukwaa Rasmi la Kidijitali la Usimamizi wa Biashara'
                  : 'Official Integrated Business & Commerce Portal'}
              </div>
              <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight text-[#0A1F44] leading-tight truncate">
                FertiCare ERP
              </h1>
              <p className="text-[11px] sm:text-xs text-slate-600 truncate">
                {lang === 'sw' ? siteContent.brandTaglineSw : siteContent.brandTaglineEn}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Shopping Cart Trigger */}
            <button
              type="button"
              onClick={() => setCartDrawerOpen(true)}
              className="relative inline-flex items-center gap-2 px-3 py-2 text-xs font-bold text-[#0A1F44] bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors"
              aria-label={lang === 'sw' ? 'Kikapu cha Manunuzi' : 'Shopping Cart'}
            >
              <ShoppingCart className="w-4 h-4" />
              <span className="hidden md:inline">
                {lang === 'sw' ? 'Kikapu' : 'Cart'}
              </span>
              <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded bg-[#0A1F44] text-white text-[11px] font-mono-num">
                {totalCartItems}
              </span>
            </button>

            {isAuthenticated ? (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0A1F44] hover:bg-[#132B67] rounded-lg transition-colors"
              >
                {lang === 'sw' ? 'Dashboard' : 'Dashboard'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0A1F44] bg-white hover:bg-slate-50 border border-[#0A1F44] rounded-lg transition-colors"
                >
                  {lang === 'sw' ? 'Ingia' : 'Login'}
                </button>
                <button
                  type="button"
                  onClick={onOpenRegister}
                  className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#1EB53A] hover:bg-[#17942e] rounded-lg transition-colors"
                >
                  {lang === 'sw' ? 'Fungua Akaunti' : 'Create Account'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 rounded-lg border border-slate-300 text-[#0A1F44] hover:bg-slate-100"
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* 4. Official Horizontal Navigation Bar */}
        <nav className="hidden lg:block bg-[#0F2B5B] text-white border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between">
            <ul className="flex items-center">
              {navItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(item.id)}
                    className="px-4 py-3 text-xs font-bold uppercase tracking-wide text-slate-100 hover:bg-[#1EB53A] hover:text-white transition-colors"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
            {onEnterDemo && !isAuthenticated && (
              <button
                type="button"
                onClick={onEnterDemo}
                className="px-3.5 py-1.5 text-[11px] font-bold text-[#0A1F44] bg-[#FCD116] hover:bg-[#eab308] rounded transition-colors"
              >
                {lang === 'sw' ? 'Jaribu Mfumo (Demo)' : 'Explore Live Demo'}
              </button>
            )}
          </div>
        </nav>

        {/* Mobile Drawer Navigation */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-[#0F2B5B] text-white border-t border-white/15 px-4 py-4 space-y-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="block w-full text-left px-3 py-2.5 text-sm font-semibold rounded-lg hover:bg-white/10"
              >
                {item.label}
              </button>
            ))}
            {!isAuthenticated && (
              <div className="pt-3 mt-2 border-t border-white/15 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenLogin();
                  }}
                  className="py-2.5 text-xs font-bold text-white border border-white/40 rounded-lg"
                >
                  {lang === 'sw' ? 'Ingia' : 'Login'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenRegister();
                  }}
                  className="py-2.5 text-xs font-bold text-white bg-[#1EB53A] rounded-lg"
                >
                  {lang === 'sw' ? 'Fungua Akaunti' : 'Create Account'}
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Floating Cart Feedback Toast */}
      {cartNotice && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm bg-[#0A1F44] text-white px-4 py-3 rounded-xl shadow-xl border border-white/15 text-xs font-semibold flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#1EB53A] shrink-0" />
            {cartNotice}
          </span>
          <button
            type="button"
            onClick={() => setCartDrawerOpen(true)}
            className="underline text-[#FCD116] shrink-0"
          >
            {lang === 'sw' ? 'Angalia Kikapu' : 'View Cart'}
          </button>
        </div>
      )}

      {/* 5. Official Institutional Hero Banner */}
      <section className="relative bg-[#0A1F44] text-white overflow-hidden border-b border-slate-200">
        <div className="absolute inset-0">
          <img
            src={heroSrc}
            alt="FertiCare ERP Institutional Platform"
            onError={() => setBrokenImgs((prev) => ({ ...prev, hero: true }))}
            className="w-full h-full object-cover opacity-30"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0A1F44]/95 via-[#0A1F44]/85 to-[#0F2B5B]/75" />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="text-xs font-bold uppercase tracking-widest text-[#FCD116]">
                {lang === 'sw' ? siteContent.heroEyebrowSw : siteContent.heroEyebrowEn}
              </div>
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight text-white">
                {lang === 'sw' ? siteContent.heroHeadingSw : siteContent.heroHeadingEn}
              </h2>
              <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-2xl">
                {lang === 'sw' ? siteContent.heroSubheadingSw : siteContent.heroSubheadingEn}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {isAuthenticated ? (
                  <button
                    type="button"
                    onClick={onOpenDashboard}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-white bg-[#1EB53A] hover:bg-[#17942e] rounded-lg transition-colors"
                  >
                    {lang === 'sw' ? 'Ingia Kwenye Dashboard Yako' : 'Open Your Dashboard'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onOpenRegister}
                      className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-white bg-[#1EB53A] hover:bg-[#17942e] rounded-lg transition-colors"
                    >
                      {lang === 'sw' ? 'Fungua Akaunti Sasa' : 'Create Account'}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={onOpenLogin}
                      className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-white bg-white/10 hover:bg-white/20 border border-white/30 rounded-lg transition-colors"
                    >
                      {lang === 'sw' ? 'Ingia Kwenye Mfumo' : 'Sign In'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => scrollToSection('maduka-na-bidhaa')}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-bold text-[#0A1F44] bg-[#FCD116] hover:bg-[#eab308] rounded-lg transition-colors"
                >
                  <Store className="w-4 h-4" />
                  {lang === 'sw' ? 'Angalia Maduka na Bidhaa' : 'Browse Shops & Products'}
                </button>
              </div>
            </div>

            {/* Institutional Summary Card */}
            <div className="lg:col-span-5">
              <div className="bg-white/95 text-slate-900 rounded-xl border border-white/20 p-6 shadow-xl space-y-5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#0F2B5B]">
                      {lang === 'sw' ? 'Muhtasari wa Jukwaa' : 'Portal Overview'}
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      {lang === 'sw'
                        ? siteContent.heroTrustStatementSw
                        : siteContent.heroTrustStatementEn}
                    </div>
                  </div>
                  <ShieldCheck className="w-6 h-6 text-[#1EB53A] shrink-0" />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'sw' ? 'Maduka Yanayoshiriki' : 'Participating Shops'}
                    </div>
                    <div className="text-2xl font-extrabold font-mono-num text-[#0A1F44] mt-1">
                      {participatingShops.length}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'sw' ? 'Bidhaa Sokoni' : 'Listed Products'}
                    </div>
                    <div className="text-2xl font-extrabold font-mono-num text-[#1EB53A] mt-1">
                      {marketplaceProducts.length}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'sw' ? 'Matangazo Rasmi' : 'Official Notices'}
                    </div>
                    <div className="text-2xl font-extrabold font-mono-num text-[#0F2B5B] mt-1">
                      {news.length}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'sw' ? 'Usalama wa Data' : 'Tenant Isolation'}
                    </div>
                    <div className="text-sm font-extrabold text-emerald-700 mt-2">
                      100% {lang === 'sw' ? 'Salama' : 'Isolated'}
                    </div>
                  </div>
                </div>

                <ul className="space-y-2 text-xs text-slate-700 pt-1">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#1EB53A] shrink-0 mt-0.5" />
                    <span>
                      {lang === 'sw'
                        ? 'Nunua bidhaa kutoka maduka tofauti kwenye kikapu kimoja.'
                        : 'Shop across multiple participating shops with a unified cart.'}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#1EB53A] shrink-0 mt-0.5" />
                    <span>
                      {lang === 'sw'
                        ? 'Ingia kwa urahisi ukitumia Barua Pepe au Namba ya Simu.'
                        : 'Sign in conveniently using your Email Address or Mobile Phone Number.'}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#1EB53A] shrink-0 mt-0.5" />
                    <span>
                      {lang === 'sw'
                        ? 'Usimamizi kamili wa mauzo, stoki, akiba, wafanyakazi na ripoti.'
                        : 'Full ERP tools for sales, stock, savings accounts, staff, and reports.'}
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className="flex-1">
        {/* 6. Participating Shops & Available Products Showcase */}
        <section id="maduka-na-bidhaa" className="py-14 sm:py-16 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
              <div className="space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-widest text-[#1EB53A]">
                  {lang === 'sw' ? 'Soko la Kidijitali la Maduka' : 'Official Multi-Shop Directory'}
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F44]">
                  {lang === 'sw'
                    ? 'Maduka Yanayoshiriki na Bidhaa Zinazopatikana'
                    : 'Participating Shops & Available Products'}
                </h2>
                <p className="text-sm text-slate-600 max-w-2xl">
                  {lang === 'sw'
                    ? 'Chagua bidhaa kutoka duka lolote hapa chini na uziongeze kwenye kikapu. Oda za kila duka zitatumwa moja kwa moja kwa mmiliki wa duka husika.'
                    : 'Browse verified products across participating shops and add items to your cart. At checkout, orders are automatically routed to each respective shop.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCartDrawerOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#0A1F44] hover:bg-[#132B67] rounded-lg shrink-0 self-start md:self-auto"
              >
                <ShoppingCart className="w-4 h-4" />
                {lang === 'sw' ? 'Fungua Kikapu' : 'Open Cart'} ({totalCartItems})
              </button>
            </div>

            {/* Filter Toolbar */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="md:col-span-5 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder={
                    lang === 'sw'
                      ? 'Tafuta bidhaa, duka au aina ya bidhaa...'
                      : 'Search products, shop name, or description...'
                  }
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                />
              </div>
              <div className="md:col-span-4">
                <select
                  value={shopFilter}
                  onChange={(e) => setShopFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                >
                  <option value="all">
                    {lang === 'sw'
                      ? `Maduka Yote (${participatingShops.length})`
                      : `All Participating Shops (${participatingShops.length})`}
                  </option>
                  {participatingShops.map((shop) => (
                    <option key={shop.tenantId} value={shop.tenantId}>
                      {shop.shopName} ({shop.productCount})
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <select
                  value={productCategoryFilter}
                  onChange={(e) => setProductCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                >
                  <option value="all">
                    {lang === 'sw' ? 'Aina Zote za Bidhaa' : 'All Categories'}
                  </option>
                  {productCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Product Grid */}
            {marketplaceLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-72 rounded-xl border border-slate-200 bg-slate-50 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredMarketplaceProducts.length === 0 ? (
              <div className="text-center py-12 px-6 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <Package className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-700">
                  {lang === 'sw'
                    ? 'Hakuna bidhaa zilizopatikana kwa kichujio ulichochagua.'
                    : 'No products matched your current filter.'}
                </p>
                <p className="text-xs text-slate-500">
                  {lang === 'sw'
                    ? 'Jaribu kutafuta neno jingine au fungua akaunti ya duka lako uanze kuuza.'
                    : 'Try adjusting your search or register your shop to list products here.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {filteredMarketplaceProducts.slice(0, 24).map((product) => {
                  const orderable = isProductOrderable(product);
                  const maxQty = getMaxOrderableQty(product);
                  const prodKey = product.productId || product.id;
                  const inCart = cart.find(
                    (c) => c.productId === prodKey && c.tenantId === product.tenantId
                  );
                  return (
                    <div
                      key={`${product.tenantId}_${product.id}`}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col hover:border-[#0F2B5B]/40 transition-colors"
                    >
                      <div className="h-44 bg-slate-50 border-b border-slate-200 flex items-center justify-center p-3 relative">
                        {product.imageUrl && isSafeMediaUrl(product.imageUrl) ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            loading="lazy"
                            className="max-w-full max-h-full w-auto h-auto object-contain"
                          />
                        ) : (
                          <Package className="w-10 h-10 text-slate-300" />
                        )}
                      </div>

                      <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-bold text-[#0F2B5B] truncate">
                              {product.tenantName || 'Registered Shop'}
                            </span>
                            {orderable && (
                              <span className="font-semibold text-[#1EB53A] shrink-0">
                                {lang === 'sw' ? 'Inapatikana' : 'Available'}
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-bold text-slate-900 line-clamp-2">
                            {product.name}
                          </h3>
                          {product.category && (
                            <div className="text-[11px] text-slate-500">{product.category}</div>
                          )}
                          {product.description && (
                            <p className="text-xs text-slate-600 line-clamp-2 pt-0.5">
                              {product.description}
                            </p>
                          )}
                        </div>

                        <div className="pt-3 border-t border-slate-100 space-y-2.5">
                          <div className="flex items-baseline justify-between">
                            <span className="text-[11px] text-slate-500">
                              {lang === 'sw' ? 'Bei' : 'Price'}
                            </span>
                            <span className="text-sm font-extrabold font-mono-num text-[#0A1F44]">
                              {formatMoney(product.sellingPrice, product.currency || 'TZS')}
                            </span>
                          </div>

                          {inCart ? (
                            <div className="flex items-center justify-between gap-2 bg-slate-100 border border-slate-200 rounded-lg p-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateCartQty(product.tenantId, prodKey, inCart.qty - 1)
                                }
                                className="p-1.5 rounded bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                                aria-label="Decrease quantity"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="text-xs font-bold font-mono-num text-[#0A1F44]">
                                {inCart.qty} {lang === 'sw' ? 'kwenye kikapu' : 'in cart'}
                              </span>
                              <button
                                type="button"
                                disabled={maxQty > 0 && inCart.qty >= maxQty}
                                onClick={() =>
                                  handleUpdateCartQty(product.tenantId, prodKey, inCart.qty + 1)
                                }
                                className="p-1.5 rounded bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                aria-label="Increase quantity"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!orderable}
                              onClick={() => handleAddToCart(product)}
                              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold rounded-lg transition-colors bg-[#0F2B5B] hover:bg-[#0A1F44] text-white disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed"
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                              {orderable
                                ? lang === 'sw'
                                  ? 'Weka Kwenye Kikapu'
                                  : 'Add to Cart'
                                : lang === 'sw'
                                  ? 'Haipatikani Kwa Sasa'
                                  : 'Currently Unavailable'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* 7. About, Vision & Mission Section */}
        <section id="kuhusu-sisi" className="py-14 sm:py-16 bg-[#F8FAFC] border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-6 space-y-4">
                <div className="text-xs font-bold uppercase tracking-widest text-[#1EB53A]">
                  {lang === 'sw' ? 'Utangulizi wa Taasisi na Mfumo' : 'Institutional Profile'}
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F44]">
                  {lang === 'sw' ? siteContent.aboutHeadingSw : siteContent.aboutHeadingEn}
                </h2>
                <p className="text-sm sm:text-base text-slate-700 leading-relaxed">
                  {lang === 'sw' ? siteContent.aboutIntroSw : siteContent.aboutIntroEn}
                </p>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  {lang === 'sw' ? siteContent.commitmentSw : siteContent.commitmentEn}
                </p>
              </div>
              <div className="lg:col-span-6">
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-white shadow-xs">
                  <img
                    src={aboutEnterpriseImg}
                    alt="FertiCare ERP Enterprise Operations"
                    className="w-full h-72 sm:h-80 object-cover"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <div className="flex items-center gap-2.5 text-[#0A1F44]">
                  <div className="w-9 h-9 rounded-lg bg-[#0A1F44] text-white flex items-center justify-center shrink-0">
                    <Compass className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-extrabold">
                    {lang === 'sw' ? 'Dira Yetu (Vision)' : 'Our Vision'}
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                  {lang === 'sw' ? siteContent.visionSw : siteContent.visionEn}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <div className="flex items-center gap-2.5 text-[#0A1F44]">
                  <div className="w-9 h-9 rounded-lg bg-[#1EB53A] text-white flex items-center justify-center shrink-0">
                    <Target className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-extrabold">
                    {lang === 'sw' ? 'Dhima Yetu (Mission)' : 'Our Mission'}
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                  {lang === 'sw' ? siteContent.missionSw : siteContent.missionEn}
                </p>
              </div>
            </div>

            {/* Sectors Served */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {sectors.map((s) => (
                <div
                  key={s.key}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="h-36 bg-slate-100 border-b border-slate-200 overflow-hidden">
                    {!brokenImgs[s.key] ? (
                      <img
                        src={s.img}
                        alt={s.title}
                        loading="lazy"
                        onError={() => setBrokenImgs((prev) => ({ ...prev, [s.key]: true }))}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <Building2 className="w-8 h-8" />
                      </div>
                    )}
                  </div>
                  <div className="p-4 space-y-1.5">
                    <h4 className="text-sm font-bold text-[#0A1F44]">{s.title}</h4>
                    <p className="text-xs text-slate-600 leading-relaxed">{s.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 8. Official Services Section */}
        <section id="huduma-zetu" className="py-14 sm:py-16 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="space-y-1.5 border-b border-slate-200 pb-5">
              <div className="text-xs font-bold uppercase tracking-widest text-[#1EB53A]">
                {lang === 'sw' ? 'Huduma Kuu za Mfumo' : 'Core System Capabilities'}
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F44]">
                {lang === 'sw'
                  ? 'Moduli za Usimamizi wa Biashara'
                  : 'Integrated Business Services'}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {services.map((srv) => (
                <div
                  key={srv.id}
                  className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-5 space-y-3 hover:border-[#0F2B5B]/40 transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-[#0A1F44] text-white flex items-center justify-center">
                    {renderServiceIcon(srv.icon)}
                  </div>
                  <h3 className="text-sm sm:text-base font-bold text-[#0A1F44]">
                    {lang === 'sw' ? srv.titleSw : srv.titleEn}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {lang === 'sw' ? srv.descriptionSw : srv.descriptionEn}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 9. Announcements & Important Information Section */}
        <section id="matangazo" className="py-14 sm:py-16 bg-[#F8FAFC] border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
              <div className="space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-widest text-[#1EB53A]">
                  {lang === 'sw' ? 'Taarifa kwa Umma na Watumiaji' : 'Public Information Desk'}
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F44]">
                  {lang === 'sw'
                    ? 'Matangazo na Taarifa Muhimu'
                    : 'Announcements & Important Information'}
                </h2>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(['all', 'announcement', 'update', 'feature', 'tutorial'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNewsCategory(cat)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      newsCategory === cat
                        ? 'bg-[#0A1F44] text-white border-[#0A1F44]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {cat === 'all'
                      ? lang === 'sw'
                        ? 'Zote'
                        : 'All'
                      : lang === 'sw'
                        ? NEWS_CATEGORY_LABELS[cat].sw
                        : NEWS_CATEGORY_LABELS[cat].en}
                  </button>
                ))}
              </div>
            </div>

            {filteredNews.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                <Newspaper className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-700">
                  {lang === 'sw'
                    ? 'Hakuna matangazo mapya kwa sasa.'
                    : 'No announcements published in this category yet.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {filteredNews.slice(0, 6).map((article) => (
                  <article
                    key={article.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between hover:border-[#0F2B5B]/40 transition-colors"
                  >
                    <div className="p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-bold uppercase tracking-wider text-[#0F2B5B]">
                          {lang === 'sw'
                            ? NEWS_CATEGORY_LABELS[article.category]?.sw || article.category
                            : NEWS_CATEGORY_LABELS[article.category]?.en || article.category}
                        </span>
                        <span className="font-mono-num">{article.publishedDate}</span>
                      </div>
                      <h3 className="text-base font-bold text-[#0A1F44] line-clamp-2">
                        {lang === 'sw' ? article.titleSw : article.titleEn || article.titleSw}
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                        {lang === 'sw'
                          ? article.summarySw
                          : article.summaryEn || article.summarySw}
                      </p>
                    </div>
                    <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                      <span className="text-[11px] text-slate-500">{article.authorName}</span>
                      <button
                        type="button"
                        onClick={() => setActiveArticle(article)}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#0F2B5B] hover:text-[#1EB53A]"
                      >
                        {lang === 'sw' ? 'Soma Zaidi' : 'Read Notice'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 10. Subscription Packages & FAQ */}
        <section id="vifurushi" className="py-14 sm:py-16 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-5">
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-widest text-[#1EB53A]">
                      {lang === 'sw' ? 'Vifurushi vya Matumizi kwa Maduka' : 'Shop Subscription Packages'}
                    </div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F44]">
                      {lang === 'sw' ? 'Vifurushi Rasmi vya Huduma' : 'Official Subscription Packages'}
                    </h2>
                  </div>
                  <div className="text-xs font-semibold text-slate-600">
                    {lang === 'sw'
                      ? 'Majaribio ya siku 14 bure kwa kila duka jipya'
                      : 'Includes a 14-day free trial for every new shop'}
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                  {resolveOfficialSubscriptionPlans(plans).map((plan) => {
                    const meta = getPackageMetadata(plan);
                    const isFeatured = Boolean(meta.highlight);
                    return (
                      <div
                        key={plan.id}
                        className={`rounded-xl p-6 flex flex-col justify-between space-y-5 border transition-shadow ${
                          isFeatured
                            ? 'bg-[linear-gradient(155deg,#0A1F44_0%,#132B67_60%,#14548F_100%)] text-white border-[#0A1F44] shadow-md'
                            : 'bg-[#F8FAFC] border-slate-200 hover:shadow-sm'
                        }`}
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div
                                className={`text-[10px] font-bold uppercase tracking-wider ${
                                  isFeatured ? 'text-sky-200' : 'text-slate-500'
                                }`}
                              >
                                {meta.durationLabel}
                              </div>
                              <h3
                                className={`text-lg font-extrabold mt-0.5 ${
                                  isFeatured ? 'text-white' : 'text-[#0A1F44]'
                                }`}
                              >
                                {plan.name}
                              </h3>
                            </div>
                            {meta.badge && (
                              <span
                                className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                                  isFeatured
                                    ? 'bg-amber-400 text-slate-950'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {meta.badge}
                              </span>
                            )}
                          </div>
                          <div>
                            <div className="flex items-baseline gap-1.5">
                              <span
                                className={`text-2xl font-extrabold font-mono-num ${
                                  isFeatured ? 'text-white' : 'text-[#0A1F44]'
                                }`}
                              >
                                {formatMoney(plan.price, plan.currency || 'TZS')}
                              </span>
                            </div>
                            <div
                              className={`text-[11px] font-mono-num ${
                                isFeatured ? 'text-sky-200' : 'text-slate-500'
                              }`}
                            >
                              {BILLING_CYCLE_LABELS[plan.billingCycle]?.[lang] || `${plan.durationDays} days`}
                            </div>
                            {meta.savingsLabel && (
                              <div
                                className={`text-[11px] font-semibold mt-1 ${
                                  isFeatured ? 'text-amber-300' : 'text-emerald-700'
                                }`}
                              >
                                {meta.savingsLabel}
                              </div>
                            )}
                          </div>
                          {plan.description && (
                            <p
                              className={`text-xs ${
                                isFeatured ? 'text-sky-100/90' : 'text-slate-600'
                              }`}
                            >
                              {plan.description}
                            </p>
                          )}
                          <ul
                            className={`space-y-2 pt-2 border-t text-xs ${
                              isFeatured
                                ? 'border-white/15 text-sky-50'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          >
                            {(plan.features || []).slice(0, 6).map((feat, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <Check
                                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                                    isFeatured ? 'text-amber-300' : 'text-[#1EB53A]'
                                  }`}
                                />
                                <span>{feat}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={onOpenRegister}
                            className={`flex-1 py-2.5 text-xs font-bold rounded-lg transition-colors ${
                              isFeatured
                                ? 'bg-white text-[#0A1F44] hover:bg-sky-50'
                                : 'text-white bg-[#0A1F44] hover:bg-[#132B67]'
                            }`}
                          >
                            {lang === 'sw' ? 'Chagua Kifurushi' : 'Select Package'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePricingContactClick(plan.name)}
                            className={`px-3 py-2.5 text-xs font-bold border rounded-lg transition-colors ${
                              isFeatured
                                ? 'text-white border-white/30 hover:bg-white/10'
                                : 'text-[#0A1F44] border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {lang === 'sw' ? 'Uliza' : 'Inquire'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

            {/* Testimonials (if published) */}
            {testimonials.length > 0 && (
              <div className="space-y-5">
                <h3 className="text-xl font-extrabold text-[#0A1F44]">
                  {lang === 'sw' ? 'Maoni ya Wamiliki wa Biashara' : 'Verified Shop Feedback'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {testimonials.slice(0, 3).map((t) => (
                    <div
                      key={t.id}
                      className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-5 space-y-3"
                    >
                      <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                        &ldquo;{lang === 'sw' ? t.quoteSw : t.quoteEn || t.quoteSw}&rdquo;
                      </p>
                      <div className="pt-2 border-t border-slate-200">
                        <div className="text-xs font-bold text-[#0A1F44]">{t.authorName}</div>
                        <div className="text-[11px] text-slate-500">
                          {[t.roleTitle, t.businessName, t.location].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Frequently Asked Questions */}
            <div className="space-y-4">
              <h3 className="text-xl font-extrabold text-[#0A1F44]">
                {lang === 'sw' ? 'Maswali Yanayoulizwa Mara kwa Mara' : 'Frequently Asked Questions'}
              </h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden">
                {faqs.slice(0, 7).map((faq) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div key={faq.id}>
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(isOpen ? '' : faq.id)}
                        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50"
                      >
                        <span className="text-xs sm:text-sm font-bold text-[#0A1F44]">
                          {lang === 'sw' ? faq.questionSw : faq.questionEn}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div className="px-5 pb-4 text-xs sm:text-sm text-slate-600 leading-relaxed">
                          {lang === 'sw' ? faq.answerSw : faq.answerEn}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 11. Official Contact Section */}
        <section id="mawasiliano" className="py-14 sm:py-16 bg-[#F8FAFC]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-5 space-y-5">
                <div className="space-y-1.5">
                  <div className="text-xs font-bold uppercase tracking-widest text-[#1EB53A]">
                    {lang === 'sw' ? 'Dawati la Huduma kwa Wateja' : 'Official Support Desk'}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0A1F44]">
                    {lang === 'sw' ? 'Wasiliana Nasi' : 'Contact Information'}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {lang === 'sw'
                      ? 'Wasiliana na timu ya msaada wa kiufundi kwa maswali ya usajili, mafunzo au huduma za maduka.'
                      : 'Reach our support team for onboarding assistance, shop inquiries, or technical support.'}
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs sm:text-sm">
                  {siteContent.officeLocation && (
                    <div className="flex items-start gap-3">
                      <MapPin className="w-4 h-4 text-[#0F2B5B] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-[#0A1F44]">
                          {lang === 'sw' ? 'Anwani ya Ofisi' : 'Office Location'}
                        </div>
                        <div className="text-slate-600">{siteContent.officeLocation}</div>
                      </div>
                    </div>
                  )}
                  {siteContent.contactPhone && (
                    <div className="flex items-start gap-3">
                      <Phone className="w-4 h-4 text-[#0F2B5B] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-[#0A1F44]">
                          {lang === 'sw' ? 'Simu Rasmi' : 'Official Phone'}
                        </div>
                        <a
                          href={`tel:${siteContent.contactPhone.replace(/\s+/g, '')}`}
                          className="text-slate-700 font-mono-num hover:underline"
                        >
                          {siteContent.contactPhone}
                        </a>
                      </div>
                    </div>
                  )}
                  {siteContent.contactEmail && (
                    <div className="flex items-start gap-3">
                      <Mail className="w-4 h-4 text-[#0F2B5B] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-[#0A1F44]">
                          {lang === 'sw' ? 'Barua Pepe' : 'Email Address'}
                        </div>
                        <a
                          href={`mailto:${siteContent.contactEmail}`}
                          className="text-slate-700 hover:underline"
                        >
                          {siteContent.contactEmail}
                        </a>
                      </div>
                    </div>
                  )}
                  {siteContent.workingHours && (
                    <div className="flex items-start gap-3">
                      <Clock className="w-4 h-4 text-[#0F2B5B] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-[#0A1F44]">
                          {lang === 'sw' ? 'Saa za Kazi' : 'Working Hours'}
                        </div>
                        <div className="text-slate-600">{siteContent.workingHours}</div>
                      </div>
                    </div>
                  )}
                  {cleanWhatsappDigits && (
                    <a
                      href={`https://wa.me/${cleanWhatsappDigits}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#1EB53A] hover:bg-[#17942e] rounded-lg"
                    >
                      <MessageCircle className="w-4 h-4" />
                      {lang === 'sw' ? 'Wasiliana Kupitia WhatsApp' : 'Message on WhatsApp'}
                    </a>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7">
                <form
                  onSubmit={handleContactSubmit}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <h3 className="text-base font-extrabold text-[#0A1F44]">
                    {lang === 'sw' ? 'Tuma Ujumbe Rasmi' : 'Send an Inquiry'}
                  </h3>

                  {contactResult && (
                    <div
                      className={`p-3 rounded-lg border text-xs font-medium ${
                        contactResult.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {contactResult.text}
                    </div>
                  )}

                  {/* Hidden anti-spam honeypot */}
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={contactForm.website}
                    onChange={(e) => setContactForm((p) => ({ ...p, website: e.target.value }))}
                    className="hidden"
                    aria-hidden="true"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {lang === 'sw' ? 'Jina Kamili *' : 'Full Name *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={contactForm.fullName}
                        onChange={(e) =>
                          setContactForm((p) => ({ ...p, fullName: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {lang === 'sw' ? 'Barua Pepe *' : 'Email Address *'}
                      </label>
                      <input
                        type="email"
                        required
                        value={contactForm.email}
                        onChange={(e) => setContactForm((p) => ({ ...p, email: e.target.value }))}
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {lang === 'sw' ? 'Namba ya Simu' : 'Phone Number'}
                      </label>
                      <input
                        type="tel"
                        value={contactForm.phone}
                        onChange={(e) => setContactForm((p) => ({ ...p, phone: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {lang === 'sw' ? 'Jina la Biashara / Duka' : 'Shop / Organization Name'}
                      </label>
                      <input
                        type="text"
                        value={contactForm.businessName}
                        onChange={(e) =>
                          setContactForm((p) => ({ ...p, businessName: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'sw' ? 'Kichwa cha Ujumbe *' : 'Subject *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={contactForm.subject}
                      onChange={(e) => setContactForm((p) => ({ ...p, subject: e.target.value }))}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {lang === 'sw' ? 'Ujumbe *' : 'Message *'}
                    </label>
                    <textarea
                      required
                      rows={4}
                      value={contactForm.message}
                      onChange={(e) => setContactForm((p) => ({ ...p, message: e.target.value }))}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F2B5B]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={contactBusy}
                    className="inline-flex items-center gap-2 px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-[#0A1F44] hover:bg-[#132B67] disabled:opacity-50 rounded-lg"
                  >
                    <Send className="w-4 h-4" />
                    {contactBusy
                      ? lang === 'sw'
                        ? 'Inatuma...'
                        : 'Sending...'
                      : lang === 'sw'
                        ? 'Tuma Ujumbe'
                        : 'Submit Inquiry'}
                  </button>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* 12. Official Multi-Column Institutional Footer */}
      <footer className="bg-[#0A1F44] text-slate-300 border-t-4 border-[#1EB53A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <BrandMark size="sm" inverted />
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {lang === 'sw' ? siteContent.brandTaglineSw : siteContent.brandTaglineEn}
            </p>
            {socialLinks.length > 0 && (
              <div className="flex items-center gap-2 pt-1">
                {socialLinks.map((s) => (
                  <a
                    key={s.label}
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={s.label}
                    className="p-2 rounded bg-white/10 hover:bg-[#1EB53A] text-white transition-colors"
                  >
                    {s.icon}
                  </a>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#FCD116]">
              {lang === 'sw' ? 'Viungo Muhimu' : 'Useful Links'}
            </h4>
            <ul className="space-y-2 text-xs">
              {navItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(item.id)}
                    className="hover:text-white transition-colors"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#FCD116]">
              {lang === 'sw' ? 'Akaunti na Huduma' : 'Portal Access'}
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <button type="button" onClick={onOpenLogin} className="hover:text-white">
                  {lang === 'sw' ? 'Ingia Kwenye Mfumo' : 'Sign In (Email or Phone)'}
                </button>
              </li>
              <li>
                <button type="button" onClick={onOpenRegister} className="hover:text-white">
                  {lang === 'sw' ? 'Fungua Akaunti Mpya' : 'Create Shop or Customer Account'}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setLegalModal('privacy')}
                  className="hover:text-white"
                >
                  {lang === 'sw' ? 'Sera ya Faragha' : 'Privacy Policy'}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setLegalModal('terms')}
                  className="hover:text-white"
                >
                  {lang === 'sw' ? 'Masharti ya Matumizi' : 'Terms of Service'}
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#FCD116]">
              {lang === 'sw' ? 'Mawasiliano Rasmi' : 'Official Contact'}
            </h4>
            <ul className="space-y-2 text-xs text-slate-300">
              {siteContent.officeLocation && (
                <li className="flex items-start gap-2">
                  <MapPin className="w-3.5 h-3.5 text-[#1EB53A] shrink-0 mt-0.5" />
                  <span>{siteContent.officeLocation}</span>
                </li>
              )}
              {siteContent.contactPhone && (
                <li className="flex items-start gap-2 font-mono-num">
                  <Phone className="w-3.5 h-3.5 text-[#1EB53A] shrink-0 mt-0.5" />
                  <span>{siteContent.contactPhone}</span>
                </li>
              )}
              {siteContent.contactEmail && (
                <li className="flex items-start gap-2">
                  <Mail className="w-3.5 h-3.5 text-[#1EB53A] shrink-0 mt-0.5" />
                  <span>{siteContent.contactEmail}</span>
                </li>
              )}
              {siteContent.workingHours && (
                <li className="flex items-start gap-2">
                  <Globe className="w-3.5 h-3.5 text-[#1EB53A] shrink-0 mt-0.5" />
                  <span>{siteContent.workingHours}</span>
                </li>
              )}
            </ul>
          </div>
        </div>

        <div className="border-t border-white/10 bg-[#071633]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              &copy; {new Date().getFullYear()} FertiCare ERP.{' '}
              {lang === 'sw' ? 'Haki zote zimehifadhiwa.' : 'All rights reserved.'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#1EB53A]" />
              {lang === 'sw'
                ? 'Mfumo Salama wa Biashara Nyingi (Multi-Tenant)'
                : 'Secure Multi-Tenant Commerce & ERP Platform'}
            </span>
          </div>
        </div>
      </footer>

      {/* Slide-Over Multi-Shop Shopping Cart Drawer */}
      {cartDrawerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex justify-end">
          <div className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl">
            <div className="px-5 py-4 bg-[#0A1F44] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-[#FCD116]" />
                <div>
                  <h3 className="text-sm font-extrabold">
                    {lang === 'sw' ? 'Kikapu cha Manunuzi' : 'Shopping Cart'} ({totalCartItems})
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    {groupedCart.length}{' '}
                    {groupedCart.length === 1
                      ? lang === 'sw'
                        ? 'duka'
                        : 'shop'
                      : lang === 'sw'
                        ? 'maduka'
                        : 'shops'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCartDrawerOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {cart.length === 0 ? (
                <div className="text-center py-14 space-y-2">
                  <ShoppingCart className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-700">
                    {lang === 'sw' ? 'Kikapu chako hakina bidhaa.' : 'Your cart is empty.'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {lang === 'sw'
                      ? 'Chagua bidhaa kutoka maduka yanayoshiriki ili kuanza kuagiza.'
                      : 'Add products from any participating shop to start ordering.'}
                  </p>
                </div>
              ) : (
                groupedCart.map((group) => (
                  <div
                    key={group.tenantId}
                    className="border border-slate-200 rounded-xl overflow-hidden"
                  >
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                      <span className="font-bold text-[#0A1F44] flex items-center gap-1.5">
                        <Store className="w-3.5 h-3.5 text-[#1EB53A]" />
                        {group.tenantName}
                      </span>
                      <span className="font-mono-num font-bold text-[#0A1F44]">
                        {formatMoney(group.subtotal, group.currency)}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {group.items.map((item) => {
                        const maxQty =
                          typeof item.availableStock === 'number' ? item.availableStock : 999;
                        return (
                          <div
                            key={`${item.tenantId}_${item.productId}`}
                            className="p-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {item.name}
                              </div>
                              <div className="text-[11px] font-mono-num text-slate-500">
                                {formatMoney(item.unitPrice, item.currency)} × {item.qty}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateCartQty(item.tenantId, item.productId, item.qty - 1)
                                }
                                className="p-1 rounded border border-slate-200 hover:bg-slate-100"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="text-xs font-mono-num font-bold w-6 text-center">
                                {item.qty}
                              </span>
                              <button
                                type="button"
                                disabled={item.qty >= maxQty}
                                onClick={() =>
                                  handleUpdateCartQty(item.tenantId, item.productId, item.qty + 1)
                                }
                                className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateCartQty(item.tenantId, item.productId, 0)
                                }
                                className="p-1 rounded text-rose-600 hover:bg-rose-50"
                                aria-label="Remove item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {cart.length > 0 && (
              <div className="p-5 border-t border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold text-slate-700">
                    {lang === 'sw' ? 'Jumla Kuu' : 'Grand Total'}
                  </span>
                  <span className="text-lg font-extrabold font-mono-num text-[#0A1F44]">
                    {formatMoney(totalCartAmount, cartCurrency)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {isAuthenticated
                    ? lang === 'sw'
                      ? 'Oda zitatengwa kiotomatiki kwa kila duka na kutumwa kwa mmiliki wa duka husika.'
                      : 'Orders will automatically split per shop so each shop fulfills its own items.'
                    : lang === 'sw'
                      ? 'Kikapu chako kimehifadhiwa. Ingia au fungua akaunti ya mteja ili kukamilisha oda yako.'
                      : 'Your cart is saved automatically. Sign in or create a customer account to complete checkout.'}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      clearMultiShopCart();
                      setCart([]);
                    }}
                    className="px-3 py-2.5 text-xs font-bold text-slate-600 border border-slate-300 hover:bg-slate-200 rounded-lg"
                  >
                    {lang === 'sw' ? 'Futa' : 'Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={handleProceedCheckout}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-bold text-white bg-[#1EB53A] hover:bg-[#17942e] rounded-lg"
                  >
                    {isAuthenticated
                      ? lang === 'sw'
                        ? 'Endelea Kukamilisha Oda'
                        : 'Proceed to Checkout'
                      : lang === 'sw'
                        ? 'Ingia Kukamilisha Oda'
                        : 'Sign In to Checkout'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Announcement Reader Modal */}
      {activeArticle && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[85vh] overflow-y-auto shadow-2xl">
            <div className="px-6 py-4 bg-[#0A1F44] text-white flex items-center justify-between sticky top-0">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FCD116]">
                <FileText className="w-4 h-4" />
                {lang === 'sw'
                  ? NEWS_CATEGORY_LABELS[activeArticle.category]?.sw || 'Tangazo'
                  : NEWS_CATEGORY_LABELS[activeArticle.category]?.en || 'Notice'}
              </div>
              <button
                type="button"
                onClick={() => setActiveArticle(null)}
                className="p-1 rounded hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="text-xs text-slate-500 font-mono-num">
                {activeArticle.publishedDate} · {activeArticle.authorName}
              </div>
              <h3 className="text-xl font-extrabold text-[#0A1F44]">
                {lang === 'sw'
                  ? activeArticle.titleSw
                  : activeArticle.titleEn || activeArticle.titleSw}
              </h3>
              <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                {lang === 'sw'
                  ? activeArticle.bodySw || activeArticle.summarySw
                  : activeArticle.bodyEn || activeArticle.summaryEn || activeArticle.bodySw}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Legal Policy Modal */}
      {legalModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-extrabold text-[#0A1F44]">
                {legalModal === 'privacy'
                  ? lang === 'sw'
                    ? 'Sera ya Faragha'
                    : 'Privacy Policy'
                  : lang === 'sw'
                    ? 'Masharti ya Matumizi'
                    : 'Terms of Service'}
              </h3>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="p-1 rounded hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {legalModal === 'privacy'
                ? lang === 'sw'
                  ? 'FertiCare ERP inalinda taarifa za kila duka na mteja kwa mfumo wa utengano kamili wa data (multi-tenant isolation). Hakuna duka linaloweza kufikia taarifa za biashara ya duka jingine.'
                  : 'FertiCare ERP protects every business and customer account through strict multi-tenant isolation. Shop financial data, buying costs, and customer records remain strictly private to each authorized tenant.'
                : lang === 'sw'
                  ? 'Kwa kutumia jukwaa la FertiCare ERP, watumiaji wanakubali kutoa taarifa sahihi za usajili, kulinda nywila zao, na kuzingatia sheria za biashara za Jamhuri ya Muungano wa Tanzania.'
                  : 'By using FertiCare ERP, shop owners, staff, and customers agree to provide accurate account details, safeguard their credentials, and comply with applicable commerce regulations.'}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="px-4 py-2 text-xs font-bold text-white bg-[#0A1F44] rounded-lg"
              >
                {lang === 'sw' ? 'Funga' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
