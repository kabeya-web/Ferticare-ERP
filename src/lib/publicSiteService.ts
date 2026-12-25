import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { clampStr, generateSafeId, sanitizeId, todayIsoDate } from './format';
import type {
  ContactInquiry,
  NewsCategory,
  PublicNewsArticle,
  PublicSiteContent,
  PublicTestimonial,
  SiteFaqItem,
  SiteServiceItem,
  SubscriptionPlan,
} from '../types/erp';

export const DEFAULT_SITE_SERVICES: SiteServiceItem[] = [
  {
    id: 'srv_sales',
    icon: 'shopping-cart',
    titleSw: 'Usimamizi wa Mauzo',
    titleEn: 'Sales Management',
    descriptionSw:
      'Rekodi mauzo ya kila siku, toa risiti za kidijitali, fuatilia malipo kamili, nusu au mkopo, na upate muhtasari wa mapato papo hapo.',
    descriptionEn:
      'Record daily transactions, generate clean digital receipts, track full, partial, or credit payments, and monitor revenue in real time.',
  },
  {
    id: 'srv_inventory',
    icon: 'package',
    titleSw: 'Usimamizi wa Bidhaa na Stoki',
    titleEn: 'Product & Stock Management',
    descriptionSw:
      'Fuatilia idadi ya bidhaa, bei ya kununulia na kuuzia, tahadhari za bidhaa zinazokwisha au zinazokaribia kuisha muda wake (expiry).',
    descriptionEn:
      'Track stock balances, internal cost and selling prices, low-stock alerts, and expiry dates across your entire product catalogue.',
  },
  {
    id: 'srv_customers',
    icon: 'users',
    titleSw: 'Usimamizi wa Wateja',
    titleEn: 'Customer Management',
    descriptionSw:
      'Hifadhi kumbukumbu za wateja, namba za simu, historia ya manunuzi na mahitaji yao ili kutoa huduma ya haraka na ya uhakika.',
    descriptionEn:
      'Maintain structured customer directories, contact details, purchase histories, and care notes for faster repeat service.',
  },
  {
    id: 'srv_debts',
    icon: 'wallet',
    titleSw: 'Usimamizi wa Madeni na Malipo',
    titleEn: 'Debts & Payments Management',
    descriptionSw:
      'Simamia mikopo ya wateja, rekodi malipo ya awamu kwa awamu, na tuma vikumbusho vya malipo bila kupoteza hesabu hata moja.',
    descriptionEn:
      'Track customer receivables, log instalment repayments accurately, and send timely payment reminders without losing a single ledger entry.',
  },
  {
    id: 'srv_expenses',
    icon: 'receipt',
    titleSw: 'Usimamizi wa Matumizi',
    titleEn: 'Expense Management',
    descriptionSw:
      'Rekodi matumizi yote ya uendeshaji kama kodi, umeme, mishahara na usafiri ili kuona faida halisi baada ya matumizi.',
    descriptionEn:
      'Record operating expenses including rent, utilities, payroll, and transport to measure true net profit after costs.',
  },
  {
    id: 'srv_orders',
    icon: 'clipboard-list',
    titleSw: 'Usimamizi wa Oda',
    titleEn: 'Order Management',
    descriptionSw:
      'Pokea na fuatilia oda za wateja kutoka hatua ya maombi, uthibitisho, ufungashaji hadi ukusanyaji au usafirishaji (delivery).',
    descriptionEn:
      'Manage customer orders seamlessly from request and confirmation through packing, office pickup, or courier dispatch.',
  },
  {
    id: 'srv_employees',
    icon: 'user-check',
    titleSw: 'Usimamizi wa Wafanyakazi',
    titleEn: 'Staff Management',
    descriptionSw:
      'Sajili wafanyakazi kwa ruhusa maalum za kazi huku bei za kununulia na ripoti za faida zikibaki siri kwa mmiliki pekee.',
    descriptionEn:
      'Assign role-based permissions for cashiers, pharmacists, and managers while keeping buying costs and profit strictly owner-only.',
  },
  {
    id: 'srv_reports',
    icon: 'bar-chart',
    titleSw: 'Ripoti za Biashara',
    titleEn: 'Business & Financial Reports',
    descriptionSw:
      'Pata ripoti za mauzo, faida, matumizi, madeni na thamani ya stoki kwa kipindi chochote na pakua katika Excel au CSV.',
    descriptionEn:
      'Generate clear sales, profit, expense, debt, and inventory valuation reports for any date range with Excel and CSV export.',
  },
  {
    id: 'srv_followups',
    icon: 'bell',
    titleSw: 'Ufuatiliaji wa Wateja',
    titleEn: 'Customer Follow-ups',
    descriptionSw:
      'Panga ratiba za kuwasiliana na wateja kwa SMS au WhatsApp kwa ajili ya huduma endelevu, marudio ya bidhaa na ukaribu wa kibiashara.',
    descriptionEn:
      'Schedule structured SMS and WhatsApp follow-ups for repeat purchases, refill reminders, and long-term customer retention.',
  },
  {
    id: 'srv_ai',
    icon: 'sparkles',
    titleSw: 'Msaidizi wa Akili Mnemba (AI)',
    titleEn: 'AI Business Assistant',
    descriptionSw:
      'Uliza maswali kuhusu mwenendo wa mauzo, bidhaa zinazouzika zaidi na stoki ndogo upate uchambuzi wa haraka kutoka data zako halisi.',
    descriptionEn:
      'Ask questions about sales trends, top-performing items, and restocking priorities backed strictly by your shop’s real records.',
  },
];

export const DEFAULT_SITE_FAQS: SiteFaqItem[] = [
  {
    id: 'faq_1',
    questionSw: 'FertiCare ERP ni nini?',
    questionEn: 'What is FertiCare ERP?',
    answerSw:
      'FertiCare ERP ni mfumo jumuishi wa kidijitali wa kusimamia biashara za afya, maduka ya virutubisho, famasi, maduka ya pembejeo za kilimo na biashara za rejareja. Unaunganisha mauzo, stoki, wateja, madeni, matumizi, oda, wafanyakazi na ripoti za kifedha katika jukwaa moja salama.',
    answerEn:
      'FertiCare ERP is an integrated cloud business management platform built for supplement shops, pharmacies, agricultural input & fertilizer stores, and compatible retail businesses. It unifies sales, inventory, customers, debts, expenses, orders, staff, and financial reporting in one secure workspace.',
  },
  {
    id: 'faq_2',
    questionSw: 'Ni biashara gani zinaweza kutumia mfumo?',
    questionEn: 'Which types of businesses can use the platform?',
    answerSw:
      'Mfumo umeundwa mahususi kwa ajili ya maduka ya virutubisho na bidhaa za ustawi (supplement shops), famasi na maduka ya dawa, maduka ya pembejeo na mbolea za kilimo (agro-vet/agro-inputs), pamoja na biashara nyingine za rejareja zinazohitaji udhibiti madhubuti wa mauzo na stoki.',
    answerEn:
      'The platform is tailored for supplement and wellness shops, pharmacies and medicine retailers, agricultural input and fertilizer suppliers, as well as general retail shops that need dependable sales, inventory, and financial control.',
  },
  {
    id: 'faq_3',
    questionSw: 'Nawezaje kujisajili?',
    questionEn: 'How do I register my business?',
    answerSw:
      'Bonyeza kitufe cha "Jisajili Sasa" juu ya ukurasa huu, tengeneza akaunti yako kwa Google au barua pepe, kisha jaza taarifa za msingi za duka lako. Ndani ya dakika chache utakuwa na dashboard yako binafsi tayari kuanza kurekodi bidhaa na mauzo.',
    answerEn:
      'Click the "Register Now" button at the top of this page, create your account with Google or email, and enter your shop details. Within minutes your isolated business dashboard will be ready for products and sales.',
  },
  {
    id: 'faq_4',
    questionSw: 'Je, naweza kutumia simu?',
    questionEn: 'Can I use FertiCare ERP on a smartphone?',
    answerSw:
      'Ndiyo. FertiCare ERP inafanya kazi vizuri kwenye kompyuta za mezani, kompyuta mpakato (laptops), tableti, simu za Android na iPhone kupitia kivinjari (browser) bila kuhitaji kifaa maalum cha gharama kubwa.',
    answerEn:
      'Yes. FertiCare ERP is fully responsive across desktop computers, laptops, tablets, Android phones, and iPhones right from your browser—no specialized hardware required.',
  },
  {
    id: 'faq_5',
    questionSw: 'Je, taarifa za biashara yangu zinalindwa?',
    questionEn: 'Is my business data secure and private?',
    answerSw:
      'Ndiyo. Kila biashara ina mazingira yake yaliyotengwa kikamilifu (multi-tenant isolation). Hakuna duka linaloweza kuona data za duka jingine, na taarifa nyeti kama bei za kununulia na faida zimefungwa kwa ruhusa za mmiliki pekee.',
    answerEn:
      'Yes. Every registered business operates in a strictly isolated tenant workspace. No shop can access another shop’s records, and sensitive data such as buying prices and net profit are protected for owners and authorized administrators only.',
  },
  {
    id: 'faq_6',
    questionSw: 'Nifanye nini kifurushi changu kikimalizika?',
    questionEn: 'What happens when my subscription expires?',
    answerSw:
      'Kifurushi kikimalizika, taarifa zako zote za biashara zinabaki salama bila kufutwa. Utaweza kufungua sehemu ya Usajili (Subscription) ndani ya dashboard yako ili kuchagua kifurushi na kuthibitisha malipo ya kuendelea na huduma.',
    answerEn:
      'When your package expires, all of your business records remain safely preserved. Simply open the Subscription page inside your dashboard to select a renewal package and submit your payment confirmation to resume full write access.',
  },
  {
    id: 'faq_7',
    questionSw: 'Nawezaje kupata msaada wa kiufundi?',
    questionEn: 'How can I get technical support?',
    answerSw:
      'Unaweza kuwasiliana na timu yetu kupitia fomu ya Mawasiliano hapa chini, kwa simu au WhatsApp rasmi iliyoonyeshwa kwenye sehemu ya Mawasiliano, au kwa kufungua tiketi ya msaada moja kwa moja ndani ya dashboard yako.',
    answerEn:
      'You can reach our support team through the Contact form on this page, via the official phone or WhatsApp details in the Contact section, or by opening a support ticket directly inside your dashboard.',
  },
];

export const DEFAULT_PUBLIC_SITE_CONTENT: Omit<PublicSiteContent, 'id' | 'updatedAt'> = {
  brandTaglineSw: 'Mfumo Jumuishi wa Usimamizi wa Biashara',
  brandTaglineEn: 'Integrated Business Management Platform',
  heroEyebrowSw: 'Teknolojia Bora kwa Usimamizi wa Biashara za Afya na Bidhaa za Kilimo.',
  heroEyebrowEn: 'Smart Technology for Health Retail & Agricultural Input Businesses.',
  heroHeadingSw: 'Simamia Biashara Yako kwa Urahisi.',
  heroHeadingEn: 'Manage Your Business With Clarity.',
  heroSubheadingSw:
    'Kuanzia mauzo na stoki hadi wateja, madeni, matumizi na faida. FertiCare ERP inakupa uwezo wa kusimamia biashara yako kwa mfumo mmoja wa kisasa.',
  heroSubheadingEn:
    'From sales and stock to customers, debts, expenses, and profit. FertiCare ERP gives you one modern platform to run daily operations smoothly.',
  heroTrustStatementSw: 'Suluhisho moja. Biashara nyingi. Usimamizi rahisi.',
  heroTrustStatementEn: 'One platform. Multiple businesses. Effortless control.',
  heroImageUrl: '',
  aboutHeadingSw: 'Kuhusu FertiCare ERP',
  aboutHeadingEn: 'About FertiCare ERP',
  aboutIntroSw:
    'FertiCare ERP ni mfumo jumuishi wa kidijitali unaorahisisha usimamizi wa mauzo, bidhaa, stoki, wateja, matumizi, madeni, oda, wafanyakazi na taarifa za kifedha katika biashara yako — ukiondoa uandikaji wa daftari usio na uhakika na kuleta uwazi kamili wa kibiashara.',
  aboutIntroEn:
    'FertiCare ERP is an integrated digital business management platform built to streamline sales, products, stock, customers, expenses, debts, orders, staff, and financial reporting—replacing scattered manual notebooks with dependable real-time control.',
  visionSw:
    'Kuwa jukwaa linaloaminika zaidi Afrika Mashariki kwa kuwezesha maduka ya afya, virutubisho, pembejeo za kilimo na biashara za rejareja kukua kwa misingi ya data sahihi na uwazi wa kifedha.',
  visionEn:
    'To be East Africa’s most trusted cloud platform helping health retailers, supplement shops, agricultural input stores, and retail enterprises grow on accurate data and financial clarity.',
  missionSw:
    'Kutoa mfumo rahisi kutumia, salama na wa gharama nafuu unaounganisha shughuli zote za kila siku za duka ili wamiliki wa biashara wafanye maamuzi sahihi kwa haraka.',
  missionEn:
    'To deliver an intuitive, secure, and accessible platform that unifies every daily shop operation so business owners can make confident decisions quickly.',
  commitmentSw:
    'Tumejidhatiti kuleta mabadiliko ya kweli ya kidijitali kwa biashara ndogo na za kati kupitia teknolojia thabiti, ulinzi wa taarifa za wateja na msaada wa karibu wa kiufundi.',
  commitmentEn:
    'We are committed to driving practical digital transformation for growing businesses through reliable engineering, strict tenant data isolation, and responsive technical support.',
  contactPhone: '+255 759 360 235',
  contactWhatsapp: '+255 759 360 235',
  contactEmail: 'mzakiruramadhan95@gmail.com',
  officeLocation: 'Dar es Salaam, Tanzania',
  workingHours: 'Jumatatu – Jumamosi, 08:00 – 18:00 EAT',
  facebookUrl: '',
  instagramUrl: '',
  linkedinUrl: '',
  twitterUrl: '',
  youtubeUrl: '',
};

export async function fetchPublicSiteContent(): Promise<PublicSiteContent> {
  try {
    const snap = await getDoc(doc(db, 'publicSiteContent', 'homepage'));
    if (snap.exists()) {
      const data = snap.data() as Partial<PublicSiteContent>;
      return {
        id: 'homepage',
        ...DEFAULT_PUBLIC_SITE_CONTENT,
        ...data,
        updatedAt: data.updatedAt ?? null,
      };
    }
  } catch {
    // Gracefully fall back to institutional defaults if document has not been initialized yet
  }
  return {
    id: 'homepage',
    ...DEFAULT_PUBLIC_SITE_CONTENT,
    updatedAt: null,
  };
}

export async function savePublicSiteContent(
  input: Omit<PublicSiteContent, 'id' | 'updatedAt'>
): Promise<void> {
  const payload: Record<string, unknown> = {
    brandTaglineSw: clampStr(input.brandTaglineSw, 160),
    brandTaglineEn: clampStr(input.brandTaglineEn, 160),
    heroEyebrowSw: clampStr(input.heroEyebrowSw, 200),
    heroEyebrowEn: clampStr(input.heroEyebrowEn, 200),
    heroHeadingSw: clampStr(input.heroHeadingSw || DEFAULT_PUBLIC_SITE_CONTENT.heroHeadingSw, 200),
    heroHeadingEn: clampStr(input.heroHeadingEn || DEFAULT_PUBLIC_SITE_CONTENT.heroHeadingEn, 200),
    heroSubheadingSw: clampStr(input.heroSubheadingSw, 600),
    heroSubheadingEn: clampStr(input.heroSubheadingEn, 600),
    heroTrustStatementSw: clampStr(input.heroTrustStatementSw, 200),
    heroTrustStatementEn: clampStr(input.heroTrustStatementEn, 200),
    heroImageUrl: clampStr(input.heroImageUrl, 200000),
    aboutHeadingSw: clampStr(input.aboutHeadingSw, 160),
    aboutHeadingEn: clampStr(input.aboutHeadingEn, 160),
    aboutIntroSw: clampStr(input.aboutIntroSw, 1000),
    aboutIntroEn: clampStr(input.aboutIntroEn, 1000),
    visionSw: clampStr(input.visionSw, 600),
    visionEn: clampStr(input.visionEn, 600),
    missionSw: clampStr(input.missionSw, 600),
    missionEn: clampStr(input.missionEn, 600),
    commitmentSw: clampStr(input.commitmentSw, 600),
    commitmentEn: clampStr(input.commitmentEn, 600),
    contactPhone: clampStr(input.contactPhone, 60),
    contactWhatsapp: clampStr(input.contactWhatsapp, 60),
    contactEmail: clampStr(input.contactEmail, 200),
    officeLocation: clampStr(input.officeLocation, 240),
    workingHours: clampStr(input.workingHours, 120),
    facebookUrl: clampStr(input.facebookUrl, 300),
    instagramUrl: clampStr(input.instagramUrl, 300),
    linkedinUrl: clampStr(input.linkedinUrl, 300),
    twitterUrl: clampStr(input.twitterUrl, 300),
    youtubeUrl: clampStr(input.youtubeUrl, 300),
    updatedAt: serverTimestamp(),
  };

  if (Array.isArray(input.customServices)) {
    payload.customServices = input.customServices.slice(0, 20).map((s, idx) => ({
      id: clampStr(s.id || `srv_${idx + 1}`, 40),
      icon: clampStr(s.icon || 'package', 40),
      titleSw: clampStr(s.titleSw, 120),
      titleEn: clampStr(s.titleEn, 120),
      descriptionSw: clampStr(s.descriptionSw, 400),
      descriptionEn: clampStr(s.descriptionEn, 400),
    }));
  }

  if (Array.isArray(input.customFaqs)) {
    payload.customFaqs = input.customFaqs.slice(0, 30).map((f, idx) => ({
      id: clampStr(f.id || `faq_${idx + 1}`, 40),
      questionSw: clampStr(f.questionSw, 240),
      questionEn: clampStr(f.questionEn, 240),
      answerSw: clampStr(f.answerSw, 1000),
      answerEn: clampStr(f.answerEn, 1000),
    }));
  }

  try {
    await setDoc(doc(db, 'publicSiteContent', 'homepage'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'publicSiteContent/homepage');
  }
}

export async function listPublicActiveSubscriptionPlans(): Promise<SubscriptionPlan[]> {
  try {
    const q = query(
      collection(db, 'subscriptionPlans'),
      where('isActive', '==', true),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as SubscriptionPlan)
      .sort((a, b) => a.price - b.price);
  } catch {
    return [];
  }
}

export async function listPublicNews(includeUnpublished = false): Promise<PublicNewsArticle[]> {
  try {
    const q = includeUnpublished
      ? query(collection(db, 'publicNews'), limit(60))
      : query(collection(db, 'publicNews'), where('published', '==', true), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as PublicNewsArticle)
      .sort((a, b) => (b.publishedDate || '').localeCompare(a.publishedDate || ''));
  } catch {
    return [];
  }
}

export async function savePublicNewsArticle(
  input: {
    id?: string;
    titleSw: string;
    titleEn: string;
    summarySw: string;
    summaryEn: string;
    bodySw: string;
    bodyEn: string;
    category: NewsCategory;
    imageUrl: string;
    publishedDate: string;
    authorName: string;
    published: boolean;
  },
  existingCreatedAt?: PublicNewsArticle['createdAt']
): Promise<string> {
  const articleId = input.id ? sanitizeId(input.id, 'news') : generateSafeId('news');
  const docRef = doc(db, 'publicNews', articleId);
  const payload = {
    titleSw: clampStr(input.titleSw, 180),
    titleEn: clampStr(input.titleEn || input.titleSw, 180),
    summarySw: clampStr(input.summarySw, 400),
    summaryEn: clampStr(input.summaryEn || input.summarySw, 400),
    bodySw: clampStr(input.bodySw, 8000),
    bodyEn: clampStr(input.bodyEn || input.bodySw, 8000),
    category: input.category,
    imageUrl: clampStr(input.imageUrl, 200000),
    publishedDate: clampStr(input.publishedDate || todayIsoDate(), 30),
    authorName: clampStr(input.authorName || 'FertiCare ERP Team', 120),
    published: Boolean(input.published),
    createdAt: input.id && existingCreatedAt ? existingCreatedAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload);
    return articleId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `publicNews/${articleId}`);
    return articleId;
  }
}

export async function deletePublicNewsArticle(articleId: string): Promise<void> {
  const safeId = sanitizeId(articleId, 'news');
  try {
    await deleteDoc(doc(db, 'publicNews', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `publicNews/${safeId}`);
  }
}

export async function listPublicTestimonials(
  includeUnpublished = false
): Promise<PublicTestimonial[]> {
  try {
    const q = includeUnpublished
      ? query(collection(db, 'publicTestimonials'), limit(50))
      : query(collection(db, 'publicTestimonials'), where('published', '==', true), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PublicTestimonial);
  } catch {
    return [];
  }
}

export async function savePublicTestimonial(
  input: {
    id?: string;
    authorName: string;
    roleTitle: string;
    businessName: string;
    location: string;
    quoteSw: string;
    quoteEn: string;
    published: boolean;
  },
  existingCreatedAt?: PublicTestimonial['createdAt']
): Promise<string> {
  const testId = input.id ? sanitizeId(input.id, 'test') : generateSafeId('test');
  const docRef = doc(db, 'publicTestimonials', testId);
  const payload = {
    authorName: clampStr(input.authorName, 120),
    roleTitle: clampStr(input.roleTitle, 120),
    businessName: clampStr(input.businessName, 140),
    location: clampStr(input.location, 120),
    quoteSw: clampStr(input.quoteSw, 800),
    quoteEn: clampStr(input.quoteEn || input.quoteSw, 800),
    published: Boolean(input.published),
    createdAt: input.id && existingCreatedAt ? existingCreatedAt : serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload);
    return testId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `publicTestimonials/${testId}`);
    return testId;
  }
}

export async function deletePublicTestimonial(testimonialId: string): Promise<void> {
  const safeId = sanitizeId(testimonialId, 'test');
  try {
    await deleteDoc(doc(db, 'publicTestimonials', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `publicTestimonials/${safeId}`);
  }
}

export async function listContactInquiriesAdmin(): Promise<ContactInquiry[]> {
  try {
    const snap = await getDocs(query(collection(db, 'contactInquiries'), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as ContactInquiry)
      .sort((a, b) => {
        const at = a.createdAt?.toMillis?.() ?? 0;
        const bt = b.createdAt?.toMillis?.() ?? 0;
        return bt - at;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contactInquiries');
    return [];
  }
}

export async function updateContactInquiryStatus(
  inquiryId: string,
  status: ContactInquiry['status'],
  adminNotes: string
): Promise<void> {
  const safeId = sanitizeId(inquiryId, 'inq');
  try {
    await updateDoc(doc(db, 'contactInquiries', safeId), {
      status,
      adminNotes: clampStr(adminNotes, 1000),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `contactInquiries/${safeId}`);
  }
}

export async function deleteContactInquiry(inquiryId: string): Promise<void> {
  const safeId = sanitizeId(inquiryId, 'inq');
  try {
    await deleteDoc(doc(db, 'contactInquiries', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `contactInquiries/${safeId}`);
  }
}
