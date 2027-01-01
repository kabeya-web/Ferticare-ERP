import type {
  PlatformCommChannel,
  PlatformCommDeliveryStatus,
  PlatformCommLog,
  PlatformCommRecipient,
  PlatformCommRecipientMethod,
  PlatformCommTemplateCategory,
} from '../types/erp';

export interface PhoneValidationResult {
  raw: string;
  valid: boolean;
  normalized: string;
  format: 'tanzania' | 'international' | 'invalid';
  reason?: string;
}

export interface ParsedPhoneBatch {
  valid: PhoneValidationResult[];
  invalid: PhoneValidationResult[];
  duplicatesRemoved: number;
  totalTokens: number;
}

export interface SmsSegmentEstimate {
  charCount: number;
  encoding: 'GSM-7' | 'Unicode';
  segmentsPerMessage: number;
  charsPerSegment: number;
  totalEstimatedUnits: number;
}

export interface DefaultCommTemplateSeed {
  id: string;
  name: string;
  category: PlatformCommTemplateCategory;
  language: 'en' | 'sw';
  title: string;
  body: string;
}

const GSM7_REGEX =
  /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;

/**
 * Validates and normalizes Tanzanian (06/07/+255/255...) and international E.164 phone numbers.
 * Returns normalized digits without leading '+' (e.g. '255712345678' or '254712345678') for NextSMS compatibility.
 */
export function normalizeAndValidatePhone(raw: string): PhoneValidationResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { raw, valid: false, normalized: '', format: 'invalid', reason: 'Empty phone number' };
  }

  // Strip common formatting characters (spaces, dashes, parentheses, dots)
  const cleaned = trimmed.replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(cleaned)) {
    return {
      raw: trimmed,
      valid: false,
      normalized: '',
      format: 'invalid',
      reason: 'Contains invalid non-numeric characters',
    };
  }

  // Handle '00' international dialing prefix -> '+'
  const e164Candidate = cleaned.startsWith('00') ? `+${cleaned.slice(2)}` : cleaned;

  // 1. Tanzanian local format: 06XXXXXXXX or 07XXXXXXXX (10 digits)
  if (/^0[67]\d{8}$/.test(e164Candidate)) {
    return {
      raw: trimmed,
      valid: true,
      normalized: `255${e164Candidate.slice(1)}`,
      format: 'tanzania',
    };
  }

  // 2. Tanzanian 9-digit subscriber format without leading zero: 6XXXXXXXX or 7XXXXXXXX
  if (/^[67]\d{8}$/.test(e164Candidate)) {
    return {
      raw: trimmed,
      valid: true,
      normalized: `255${e164Candidate}`,
      format: 'tanzania',
    };
  }

  // 3. Tanzanian international format: +2556/7XXXXXXXX or 2556/7XXXXXXXX (12 digits)
  const digitsOnly = e164Candidate.startsWith('+') ? e164Candidate.slice(1) : e164Candidate;
  if (/^255[67]\d{8}$/.test(digitsOnly)) {
    return {
      raw: trimmed,
      valid: true,
      normalized: digitsOnly,
      format: 'tanzania',
    };
  }

  // 4. Reject malformed Tanzanian numbers explicitly (e.g. 25507..., 07123)
  if (digitsOnly.startsWith('255') || e164Candidate.startsWith('0')) {
    return {
      raw: trimmed,
      valid: false,
      normalized: '',
      format: 'invalid',
      reason: 'Invalid Tanzanian mobile format (expected 06/07XXXXXXXX or +2556/7XXXXXXXX)',
    };
  }

  // 5. General International E.164 format (8 to 15 digits, non-zero country code)
  if (/^[1-9]\d{7,14}$/.test(digitsOnly)) {
    return {
      raw: trimmed,
      valid: true,
      normalized: digitsOnly,
      format: 'international',
    };
  }

  return {
    raw: trimmed,
    valid: false,
    normalized: '',
    format: 'invalid',
    reason: 'Phone length must be 8–15 digits in Tanzanian or international format',
  };
}

/**
 * Parses a pasted block of phone numbers separated by commas, spaces, semicolons, tabs, or newlines.
 * Deduplicates valid numbers automatically while reporting invalid entries and duplicates removed.
 */
export function parsePastedPhoneNumbers(input: string): ParsedPhoneBatch {
  const tokens = String(input || '')
    .split(/[\n\r,;\t\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const valid: PhoneValidationResult[] = [];
  const invalid: PhoneValidationResult[] = [];
  let duplicatesRemoved = 0;

  for (const token of tokens) {
    const res = normalizeAndValidatePhone(token);
    if (!res.valid) {
      invalid.push(res);
      continue;
    }
    if (seen.has(res.normalized)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(res.normalized);
    valid.push(res);
  }

  return {
    valid,
    invalid,
    duplicatesRemoved,
    totalTokens: tokens.length,
  };
}

/**
 * Deduplicates a combined list of platform recipients cleanly:
 * - Deduplicates SMS-capable recipients by normalizedPhone
 * - Keeps distinct in-app recipients by uid/tenantId when no phone is present
 */
export function deduplicateRecipients(recipients: PlatformCommRecipient[]): {
  unique: PlatformCommRecipient[];
  duplicatesRemoved: number;
  smsEligibleCount: number;
  uniqueTenantIds: string[];
} {
  const seenPhone = new Set<string>();
  const seenKey = new Set<string>();
  const unique: PlatformCommRecipient[] = [];
  const tenantSet = new Set<string>();
  let duplicatesRemoved = 0;

  for (const r of recipients) {
    const normPhone = r.normalizedPhone || (r.phone ? normalizeAndValidatePhone(r.phone).normalized : '');
    const dedupeId = normPhone ? `phone:${normPhone}` : `entity:${r.uid || r.tenantId || r.key}`;

    if (normPhone && seenPhone.has(normPhone)) {
      duplicatesRemoved += 1;
      if (r.tenantId) tenantSet.add(r.tenantId);
      continue;
    }
    if (seenKey.has(dedupeId)) {
      duplicatesRemoved += 1;
      if (r.tenantId) tenantSet.add(r.tenantId);
      continue;
    }

    if (normPhone) seenPhone.add(normPhone);
    seenKey.add(dedupeId);
    if (r.tenantId) tenantSet.add(r.tenantId);

    unique.push({
      ...r,
      normalizedPhone: normPhone,
    });
  }

  const smsEligibleCount = unique.filter((r) => Boolean(r.normalizedPhone)).length;
  return {
    unique,
    duplicatesRemoved,
    smsEligibleCount,
    uniqueTenantIds: Array.from(tenantSet),
  };
}

/**
 * Estimates SMS character encoding (GSM-7 vs Unicode/UCS-2), segment count per recipient,
 * and total SMS units required for a broadcast.
 */
export function estimateSmsSegments(message: string, smsRecipientCount: number): SmsSegmentEstimate {
  const text = String(message || '');
  const charCount = text.length;
  if (charCount === 0) {
    return {
      charCount: 0,
      encoding: 'GSM-7',
      segmentsPerMessage: 0,
      charsPerSegment: 160,
      totalEstimatedUnits: 0,
    };
  }

  const isGsm7 = GSM7_REGEX.test(text);
  const singleLimit = isGsm7 ? 160 : 70;
  const multiLimit = isGsm7 ? 153 : 67;
  const segmentsPerMessage = charCount <= singleLimit ? 1 : Math.ceil(charCount / multiLimit);
  const charsPerSegment = segmentsPerMessage === 1 ? singleLimit : multiLimit;
  const safeRecipients = Math.max(0, Math.floor(smsRecipientCount));

  return {
    charCount,
    encoding: isGsm7 ? 'GSM-7' : 'Unicode',
    segmentsPerMessage,
    charsPerSegment,
    totalEstimatedUnits: segmentsPerMessage * safeRecipients,
  };
}

/**
 * Splits any array into fixed-size chunks for timeout-safe backend batch dispatch.
 */
export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const size = Math.max(1, Math.floor(chunkSize));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export const RECIPIENT_METHOD_LABELS: Record<PlatformCommRecipientMethod, string> = {
  paste_phones: 'Pasted Phone Numbers',
  shop_owners: 'Shop Owners',
  customers: 'Customers',
  specific_shops: 'Specific Shops',
  staff_members: 'Staff Members',
  all_users: 'All Registered Users',
  custom_selection: 'Custom Selection',
};

export const TEMPLATE_CATEGORY_LABELS: Record<PlatformCommTemplateCategory, string> = {
  system_maintenance: 'System Maintenance',
  new_features: 'New Features & Improvements',
  subscription_renewal: 'Subscription & Renewal Reminders',
  new_year_greetings: 'New Year Greetings',
  holiday_greetings: 'Holiday Greetings',
  important_notice: 'Important System Notices',
  thank_you: 'Thank You Messages',
  promotional: 'Promotional Announcements',
  general_custom: 'General Custom Messages',
};

/**
 * Built-in bilingual (English + Kiswahili) templates covering all 9 required Super Admin communication categories.
 */
export const DEFAULT_PLATFORM_COMM_TEMPLATES: DefaultCommTemplateSeed[] = [
  // 1. System Maintenance Announcements
  {
    id: 'tpl_maint_en',
    name: 'System Maintenance Notice (EN)',
    category: 'system_maintenance',
    language: 'en',
    title: 'Scheduled FERTICARE ERP Maintenance',
    body: 'Dear Valued User, FERTICARE ERP will undergo scheduled maintenance on [DATE] from [START_TIME] to [END_TIME] EAT to improve speed and security. Please save your work beforehand. Thank you for your patience.',
  },
  {
    id: 'tpl_maint_sw',
    name: 'Taarifa ya Matengenezo ya Mfumo (SW)',
    category: 'system_maintenance',
    language: 'sw',
    title: 'Matengenezo ya Mfumo wa FERTICARE ERP',
    body: 'Mpendwa Mtumiaji, mfumo wa FERTICARE ERP utafanyiwa maboresho tarehe [TAREHE] kuanzia saa [MUDA_KUANZA] hadi [MUDA_KUISHA] ili kuongeza kasi na usalama. Tafadhali hifadhi kazi zako mapema. Asante kwa uvumilivu wako.',
  },

  // 2. New System Features and Improvements
  {
    id: 'tpl_features_en',
    name: 'New System Features & Improvements (EN)',
    category: 'new_features',
    language: 'en',
    title: 'Exciting New Features Live on FERTICARE ERP',
    body: 'Hello! We have released new updates on FERTICARE ERP including faster sales reporting, multi-shop workspace controls, and improved customer follow-up tools. Log in today to explore the improvements!',
  },
  {
    id: 'tpl_features_sw',
    name: 'Vipengele Vipya na Maboresho (SW)',
    category: 'new_features',
    language: 'sw',
    title: 'Maboresho Mapya Yamefika FERTICARE ERP',
    body: 'Habari! Tumeongeza vipengele vipya kwenye FERTICARE ERP ikiwemo ripoti za mauzo zenye kasi zaidi, usimamizi wa maduka mengi, na ufuatiliaji bora wa wateja. Ingia leo ujionee maboresho!',
  },

  // 3. Subscription and Renewal Reminders
  {
    id: 'tpl_sub_en',
    name: 'Subscription & Renewal Reminder (EN)',
    category: 'subscription_renewal',
    language: 'en',
    title: 'FERTICARE ERP Subscription Renewal Reminder',
    body: 'Hello, this is a friendly reminder to renew your FERTICARE ERP shop subscription before your expiry date to enjoy uninterrupted access to sales, inventory, and reports. Open the Subscription page to submit your renewal.',
  },
  {
    id: 'tpl_sub_sw',
    name: 'Ukumbusho wa Malipo ya Usajili (SW)',
    category: 'subscription_renewal',
    language: 'sw',
    title: 'Ukumbusho wa Kuhuisha Usajili wa FERTICARE ERP',
    body: 'Habari, tunakukumbusha kuhuisha usajili wa duka lako kwenye FERTICARE ERP kabla ya tarehe ya mwisho ili kuendelea kutumia huduma za mauzo, stoo na ripoti bila usumbufu. Tembelea ukurasa wa Usajili kukamilisha malipo.',
  },

  // 4. New Year Greetings
  {
    id: 'tpl_newyear_en',
    name: 'New Year Greetings (EN)',
    category: 'new_year_greetings',
    language: 'en',
    title: 'Happy New Year from FERTICARE ERP!',
    body: 'Wishing you, your team, and your business a prosperous, healthy, and successful New Year! Thank you for growing with FERTICARE ERP. We look forward to supporting your success all year long.',
  },
  {
    id: 'tpl_newyear_sw',
    name: 'Salamu za Mwaka Mpya (SW)',
    category: 'new_year_greetings',
    language: 'sw',
    title: 'Heri ya Mwaka Mpya kutoka FERTICARE ERP!',
    body: 'Tunakutakia wewe, timu yako na biashara yako Mwaka Mpya wenye mafanikio, afya njema na baraka tele! Asante kwa kuendelea kuwa nasi kwenye FERTICARE ERP.',
  },

  // 5. Holiday Greetings
  {
    id: 'tpl_holiday_en',
    name: 'Holiday Greetings (EN)',
    category: 'holiday_greetings',
    language: 'en',
    title: 'Warm Holiday Wishes from FERTICARE ERP',
    body: 'Warm greetings to you and your loved ones this holiday season! May this celebration bring peace, joy, and renewed energy to your business. Best wishes from the entire FERTICARE ERP team.',
  },
  {
    id: 'tpl_holiday_sw',
    name: 'Salamu za Sikukuu (SW)',
    category: 'holiday_greetings',
    language: 'sw',
    title: 'Heri ya Sikukuu kutoka FERTICARE ERP',
    body: 'Tunakutakia sikukuu njema yenye furaha, amani na baraka tele pamoja na familia yako na wateja wako! Heri njema kutoka kwa timu nzima ya FERTICARE ERP.',
  },

  // 6. Important System Notices
  {
    id: 'tpl_notice_en',
    name: 'Important System Notice (EN)',
    category: 'important_notice',
    language: 'en',
    title: 'Important Notice from FERTICARE ERP Administration',
    body: 'Important Notice: Please ensure your shop profile, verified email, and backup settings are up to date for maximum account security. Contact FERTICARE ERP Support anytime if you need assistance.',
  },
  {
    id: 'tpl_notice_sw',
    name: 'Tangazo Muhimu la Mfumo (SW)',
    category: 'important_notice',
    language: 'sw',
    title: 'Tangazo Muhimu kutoka Uongozi wa FERTICARE ERP',
    body: 'Tangazo Muhimu: Tafadhali hakikisha taarifa za duka lako, barua pepe iliyothibitishwa na usalama wa akaunti yako viko sawa. Wasiliana na huduma kwa wateja wa FERTICARE ERP wakati wowote unapohitaji msaada.',
  },

  // 7. Thank You Messages
  {
    id: 'tpl_thanks_en',
    name: 'Thank You Message (EN)',
    category: 'thank_you',
    language: 'en',
    title: 'Thank You for Trusting FERTICARE ERP',
    body: 'Thank you for being a valued part of the FERTICARE ERP community! Your trust and feedback help us build better tools for your business every day. We truly appreciate your continued partnership.',
  },
  {
    id: 'tpl_thanks_sw',
    name: 'Ujumbe wa Shukrani (SW)',
    category: 'thank_you',
    language: 'sw',
    title: 'Asante kwa Kuamini FERTICARE ERP',
    body: 'Asante sana kwa kuwa mteja wetu muhimu wa FERTICARE ERP! Imani yako na maoni yako yanatusaidia kuboresha huduma zetu kila siku. Tunathamini sana ushirikiano wako.',
  },

  // 8. Promotional Announcements
  {
    id: 'tpl_promo_en',
    name: 'Promotional Announcement (EN)',
    category: 'promotional',
    language: 'en',
    title: 'Special Offer on FERTICARE ERP Annual & Multi-Shop Plans',
    body: 'Special Offer! Upgrade to an Annual Plan or add a new branch workspace on FERTICARE ERP this month and enjoy exclusive savings. Contact our team or visit Subscription inside your dashboard for details.',
  },
  {
    id: 'tpl_promo_sw',
    name: 'Tangazo la Ofa Maalum (SW)',
    category: 'promotional',
    language: 'sw',
    title: 'Ofa Maalum ya Vifurushi vya FERTICARE ERP',
    body: 'Ofa Maalum! Jiunge na kifurushi cha Mwaka au ongeza tawi jipya kwenye FERTICARE ERP mwezi huu upate punguzo maalum. Tembelea ukurasa wa Usajili au wasiliana nasi kwa maelezo zaidi.',
  },

  // 9. General Custom Messages
  {
    id: 'tpl_general_en',
    name: 'General Custom Message (EN)',
    category: 'general_custom',
    language: 'en',
    title: 'Update from FERTICARE ERP',
    body: 'Hello, we are reaching out from FERTICARE ERP with an update for you: [WRITE YOUR MESSAGE HERE].',
  },
  {
    id: 'tpl_general_sw',
    name: 'Ujumbe wa Kawaida (SW)',
    category: 'general_custom',
    language: 'sw',
    title: 'Taarifa kutoka FERTICARE ERP',
    body: 'Habari, tunawasiliana nawe kutoka FERTICARE ERP kukufahamisha kuwa: [ANDIKA UJUMBE WAKO HAPA].',
  },
];

export interface CommHistoryFilter {
  search?: string;
  channel?: PlatformCommChannel | 'all';
  status?: PlatformCommDeliveryStatus | 'all';
  dateFrom?: string;
  dateTo?: string;
}

/**
 * Filters communication history logs by keyword, channel, delivery status, and date range.
 */
export function filterCommunicationHistory(
  logs: PlatformCommLog[],
  filter: CommHistoryFilter
): PlatformCommLog[] {
  const q = String(filter.search || '').trim().toLowerCase();
  const channel = filter.channel || 'all';
  const status = filter.status || 'all';
  const fromMs = filter.dateFrom ? Date.parse(`${filter.dateFrom}T00:00:00.000Z`) : NaN;
  const toMs = filter.dateTo ? Date.parse(`${filter.dateTo}T23:59:59.999Z`) : NaN;

  return logs.filter((log) => {
    if (channel !== 'all' && log.channel !== channel) return false;
    if (status !== 'all' && log.status !== status) return false;

    if (Number.isFinite(fromMs) || Number.isFinite(toMs)) {
      const createdMs =
        typeof log.createdAt?.toMillis === 'function'
          ? log.createdAt.toMillis()
          : typeof log.createdAt === 'string'
            ? Date.parse(log.createdAt)
            : NaN;
      if (Number.isFinite(fromMs) && (!Number.isFinite(createdMs) || createdMs < fromMs)) {
        return false;
      }
      if (Number.isFinite(toMs) && (!Number.isFinite(createdMs) || createdMs > toMs)) {
        return false;
      }
    }

    if (q) {
      const haystack = [
        log.title,
        log.message,
        log.senderName,
        log.senderEmail,
        log.recipientMethodLabel,
        log.templateName || '',
        ...(log.recipientSamples || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}
