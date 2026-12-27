import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { SiteLanguage } from '../types/erp';

const STORAGE_KEY = 'ferticare_lang';
const LEGACY_PUBLIC_KEY = 'ferticare_public_lang';

const DICTIONARY: Record<string, { en: string; sw: string }> = {
  // Common actions & chrome
  'nav.overview': { en: 'OVERVIEW', sw: 'MUHTASARI' },
  'nav.patients': { en: 'PATIENTS & CARE', sw: 'WATEJA NA UFUATILIAJI' },
  'nav.finance': { en: 'FINANCE', sw: 'FEDHA NA HESABU' },
  'nav.admin': { en: 'CATALOG & ADMIN', sw: 'BIDHAA NA UTAWALA' },
  'nav.dashboard': { en: 'Dashboard', sw: 'Dashibodi' },
  'nav.sales': { en: 'Sales', sw: 'Mauzo' },
  'nav.invoices': { en: 'Invoices & Proforma', sw: 'Ankara na Proforma' },
  'nav.orders': { en: 'Orders', sw: 'Oda' },
  'nav.marketplace': { en: 'Marketplace', sw: 'Soko la Wateja' },
  'nav.customers': { en: 'Customers', sw: 'Wateja' },
  'nav.communications': { en: 'Message Center', sw: 'Kituo cha Ujumbe' },
  'nav.followups': { en: 'Follow-ups & Dosage', sw: 'Ufuatiliaji na Dozi' },
  'nav.ai': { en: 'Assistant', sw: 'Msaidizi' },
  'nav.debts': { en: 'Debts & Ledger', sw: 'Madeni ya Wateja' },
  'nav.expenses': { en: 'Expenses', sw: 'Matumizi' },
  'nav.savings': { en: 'Savings & Investment', sw: 'Akiba na Uwekezaji' },
  'nav.reports': { en: 'Reports', sw: 'Ripoti za Fedha' },
  'nav.expense_reports': { en: 'Expense Reports', sw: 'Ripoti za Matumizi' },
  'nav.inventory': { en: 'Products & Stock', sw: 'Bidhaa na Stoki' },
  'nav.suppliers': { en: 'Suppliers', sw: 'Wasambazaji' },
  'nav.employees': { en: 'Team', sw: 'Wafanyakazi' },
  'nav.audit': { en: 'Audit Trail', sw: 'Kumbukumbu za Ukaguzi' },
  'nav.subscription': { en: 'Subscription', sw: 'Kifurushi na Malipo' },
  'nav.sms_settings': { en: 'SMS API Settings', sw: 'Mipangilio ya SMS API' },
  'nav.settings': { en: 'Settings', sw: 'Mipangilio' },
  'nav.migration': { en: 'Import & Export', sw: 'Ingiza na Hamisha Data' },

  // Header & utilities
  'header.searchPlaceholder': {
    en: 'Search customers, receipts, invoices or expenses...',
    sw: 'Tafuta wateja, risiti, ankara au matumizi...',
  },
  'header.calculator': { en: 'Calculator', sw: 'Kikokotoo' },
  'header.website': { en: 'Website', sw: 'Tovuti' },
  'header.customerShop': { en: 'Customer shop', sw: 'Duka la Wateja' },
  'header.backToErp': { en: 'Back to ERP', sw: 'Rudi kwenye ERP' },
  'header.platformConsole': { en: 'Platform console', sw: 'Jopo la Msimamizi' },
  'header.backToShop': { en: 'Back to shop', sw: 'Rudi dukani' },
  'header.signOut': { en: 'Sign out', sw: 'Toka' },
  'header.supportBanner': {
    en: 'ACTIVE SUPER ADMIN SUPPORT ACCESS',
    sw: 'UMESHIRIKI KIPINDI CHA MSAADA WA SUPER ADMIN',
  },
  'header.exitSupport': { en: 'Exit Support Session', sw: 'Maliza Kipindi cha Msaada' },

  // Common UI
  'common.save': { en: 'Save', sw: 'Hifadhi' },
  'common.cancel': { en: 'Cancel', sw: 'Ghairi' },
  'common.delete': { en: 'Delete', sw: 'Futa' },
  'common.edit': { en: 'Edit', sw: 'Hariri' },
  'common.close': { en: 'Close', sw: 'Funga' },
  'common.print': { en: 'Print', sw: 'Chapisha' },
  'common.downloadPdf': { en: 'Download PDF', sw: 'Pakua PDF' },
  'common.approveSend': { en: 'Approve & Send', sw: 'Idhinisha na Tuma' },
  'common.dismiss': { en: 'Dismiss', sw: 'Ondoa' },
  'common.search': { en: 'Search...', sw: 'Tafuta...' },
  'common.loading': { en: 'Loading...', sw: 'Inapakia...' },
  'common.all': { en: 'All', sw: 'Zote' },
  'common.active': { en: 'Active', sw: 'Hai' },
  'common.inactive': { en: 'Inactive', sw: 'Imesitishwa' },
  'common.paid': { en: 'Paid', sw: 'Imelipwa' },
  'common.partial': { en: 'Partially Paid', sw: 'Imelipwa Kiasi' },
  'common.unpaid': { en: 'Unpaid', sw: 'Haijalipwa' },
  'common.overdue': { en: 'Overdue', sw: 'Imechelewa' },
  'common.trialBadge': { en: '14-Day Free Trial', sw: 'Majaribio ya Bure Siku 14' },
  'common.demoMode': { en: 'DEMO TRAINING MODE', sw: 'HALI YA MAFUNZO (DEMO)' },
  'common.exitDemo': { en: 'Exit Demo', sw: 'Toka kwenye Demo' },

  // Auth / Login
  'auth.signInTitle': { en: 'Sign in to FertiCare ERP', sw: 'Ingia kwenye FertiCare ERP' },
  'auth.registerTitle': { en: 'Create an account', sw: 'Fungua Akaunti Mpya' },
  'auth.resetTitle': { en: 'Reset your password', sw: 'Weka Nenosiri Jipya' },
  'auth.tryDemo': { en: 'Try Demo Training Account', sw: 'Jaribu Akaunti ya Mafunzo (Demo)' },
  'auth.backHome': { en: 'Back to Homepage', sw: 'Rudi Mwanzo' },

  // VAT disclaimer
  'vat.ordinaryDisclaimer': {
    en: 'Ordinary system business document — NOT a TRA Fiscal Receipt (EFD).',
    sw: 'Hii ni risiti/ankara ya kawaida ya mfumo — SI risiti ya kodi ya TRA (EFD).',
  },
};

interface LanguageContextValue {
  lang: SiteLanguage;
  setLang: (next: SiteLanguage) => void;
  language: SiteLanguage;
  setLanguage: (next: SiteLanguage) => void;
  toggleLang: () => void;
  t: (key: string, fallback?: string) => string;
  pick: <T = string>(sw: T, en: T) => T;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<SiteLanguage>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_PUBLIC_KEY);
      return saved === 'sw' ? 'sw' : saved === 'en' ? 'en' : 'en';
    } catch {
      return 'en';
    }
  });

  const setLang = useCallback((next: SiteLanguage) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
      localStorage.setItem(LEGACY_PUBLIC_KEY, next);
    } catch {
      // ignore storage errors
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'sw' ? 'en' : 'sw');
  }, [lang, setLang]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (key: string, fallback?: string) => {
      const entry = DICTIONARY[key];
      if (entry) return entry[lang];
      return fallback ?? key;
    },
    [lang]
  );

  const pick = useCallback(<T = string,>(sw: T, en: T): T => (lang === 'sw' ? sw : en), [lang]);

  const value = useMemo(
    () => ({ lang, setLang, language: lang, setLanguage: setLang, toggleLang, t, pick }),
    [lang, setLang, toggleLang, t, pick]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside LanguageProvider');
  return ctx;
}
