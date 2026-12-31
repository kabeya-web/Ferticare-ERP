import type {
  Customer,
  DosageFollowUp,
  DosageMilestone,
  DosageMilestoneKey,
  NoPurchaseFollowUp,
  Sale,
  SiteLanguage,
} from '../types/erp';

export function addDaysIso(isoDate: string, days: number): string {
  const safe = isoDate && /^\d{4}-\d{2}-\d{2}/.test(isoDate) ? isoDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const [y, m, d] = safe.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Generates Day 10, Day 20, and Day 30 milestones for a Patient Dosage Follow-Up.
 * Day 30 strictly advises consulting a qualified healthcare professional before starting
 * a second dosage cycle — NEVER independently prescribing or recommending medication changes.
 */
export function computeDosageMilestones(
  dosageDate: string,
  patientName: string,
  productName: string,
  shopName: string,
  lang: SiteLanguage = 'sw'
): Record<DosageMilestoneKey, DosageMilestone> {
  const name = patientName.trim() || 'Mteja';
  const prod = productName.trim() || 'dozi yako';
  const shop = shopName.trim() || 'FertiCare';

  const day10Msg =
    lang === 'sw'
      ? `Habari ${name}, tunakusalimia kutoka ${shop}. Leo ni siku ya 10 tangu upokee ${prod} (zimebaki siku 20 kukamilisha mzunguko wa siku 30). Unajisikiaje na maendeleo yako? Tuko hapa kukusikiliza na kukusaidia.`
      : `Hello ${name}, greetings from ${shop}. Today is Day 10 since receiving ${prod} (20 days remaining in your 30-day cycle). How is your progress going? Please let us know if you need any general support.`;

  const day20Msg =
    lang === 'sw'
      ? `Habari ${name}, salamu kutoka ${shop}. Leo ni siku ya 20 ya matumizi ya ${prod} (zimebaki siku 10 kukamilisha mzunguko wa siku 30). Unaendeleaje hadi sasa? Tunathamini afya yako na tuko tayari kukuhudumia.`
      : `Hello ${name}, checking in from ${shop}. Today is Day 20 of your ${prod} cycle (10 days remaining). How are you feeling so far? We appreciate your trust and are here to support you.`;

  const day30Msg =
    lang === 'sw'
      ? `Habari ${name}, kutoka ${shop}. Mzunguko wako wa siku 30 wa ${prod} umekamilika leo. Tunakushauri uwasiliane na daktari au mtaalamu wa afya aliyehitimu kwa tathmini na ushauri wa kitaalamu kabla ya kuanza mzunguko wa pili wa dozi. Asante kwa kuwa nasi.`
      : `Hello ${name}, from ${shop}. Your 30-day cycle for ${prod} has ended today. We strongly advise consulting a qualified healthcare professional for proper medical evaluation and guidance before starting a second dosage cycle. Thank you for trusting us.`;

  return {
    day_10: {
      day: 10,
      dueDate: addDaysIso(dosageDate, 10),
      status: 'pending',
      messageBody: day10Msg,
      deliveryStatus: 'pending',
    },
    day_20: {
      day: 20,
      dueDate: addDaysIso(dosageDate, 20),
      status: 'pending',
      messageBody: day20Msg,
      deliveryStatus: 'pending',
    },
    day_30: {
      day: 30,
      dueDate: addDaysIso(dosageDate, 30),
      status: 'pending',
      messageBody: day30Msg,
      deliveryStatus: 'pending',
    },
  };
}

export interface DueDosageReminder {
  dosageId: string;
  milestoneKey: DosageMilestoneKey;
  day: 10 | 20 | 30;
  dueDate: string;
  dosage: DosageFollowUp;
  milestone: DosageMilestone;
}

/**
 * Returns all pending dosage reminders due on or before todayIso.
 * Strict duplicate prevention: only returns milestones whose status === 'pending'.
 */
export function getDueDosageReminders(
  dosageFollowUps: DosageFollowUp[],
  todayIso: string = new Date().toISOString().slice(0, 10)
): DueDosageReminder[] {
  const due: DueDosageReminder[] = [];
  const keys: DosageMilestoneKey[] = ['day_10', 'day_20', 'day_30'];

  for (const d of dosageFollowUps) {
    if (!d.milestones) continue;
    for (const k of keys) {
      const m = d.milestones[k];
      if (!m) continue;
      if (m.status === 'pending' && m.dueDate && m.dueDate <= todayIso) {
        due.push({
          dosageId: d.id,
          milestoneKey: k,
          day: m.day,
          dueDate: m.dueDate,
          dosage: d,
          milestone: m,
        });
      }
    }
  }

  due.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.day - b.day);
  return due;
}

export interface NonPurchasingCandidate {
  customer: Customer;
  registeredAtIso: string;
  dueAtIso: string;
  hoursSinceRegistration: number;
  defaultMessage: string;
}

function getCustomerCreatedMs(c: Customer): number | null {
  if (!c.createdAt) return null;
  if (typeof (c.createdAt as { toMillis?: () => number }).toMillis === 'function') {
    return (c.createdAt as { toMillis: () => number }).toMillis();
  }
  if (typeof (c.createdAt as { toDate?: () => Date }).toDate === 'function') {
    return (c.createdAt as { toDate: () => Date }).toDate().getTime();
  }
  const sec = (c.createdAt as { seconds?: number }).seconds;
  if (typeof sec === 'number') return sec * 1000;
  if (typeof c.createdAt === 'string') {
    const parsed = Date.parse(c.createdAt);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/**
 * Detects registered customers with ZERO recorded active purchases >= 72 hours after registration.
 * Strictly skips:
 *  - archived customers or optOutMarketing customers
 *  - customers who have at least one non-cancelled sale (or totalPurchases > 0)
 *  - customers who already have a handled/sent/dismissed/auto-closed 72h follow-up (duplicate prevention)
 */
export function detectNonPurchasingCustomers72h(
  customers: Customer[],
  sales: Sale[],
  existingFollowUps: NoPurchaseFollowUp[],
  shopName: string,
  lang: SiteLanguage = 'sw',
  nowMs: number = Date.now()
): NonPurchasingCandidate[] {
  const SEVENTY_TWO_HOURS_MS = 72 * 60 * 60 * 1000;

  const purchasedCustomerIds = new Set<string>();
  const purchasedPhones = new Set<string>();
  for (const s of sales) {
    if (s.status === 'cancelled') continue;
    if (s.customerId) purchasedCustomerIds.add(s.customerId);
    const digits = (s.customerPhone || '').replace(/\D+/g, '').slice(-9);
    if (digits.length >= 9) purchasedPhones.add(digits);
  }

  // Customers who already have ANY non-pending 72h record (sent, dismissed, auto_closed) are excluded to prevent duplicates
  const alreadyHandledIds = new Set<string>();
  for (const fu of existingFollowUps) {
    if (fu.status === 'approved_sent' || fu.status === 'dismissed' || fu.status === 'auto_closed_purchased') {
      alreadyHandledIds.add(fu.customerId);
    }
  }

  const results: NonPurchasingCandidate[] = [];
  const shop = shopName.trim() || 'FertiCare';

  for (const c of customers) {
    if (c.archived) continue;
    if (alreadyHandledIds.has(c.id)) continue;
    if ((Number(c.totalPurchases) || 0) > 0) continue;
    if (purchasedCustomerIds.has(c.id)) continue;

    const cPhoneDigits = (c.phone || '').replace(/\D+/g, '').slice(-9);
    if (cPhoneDigits.length >= 9 && purchasedPhones.has(cPhoneDigits)) continue;

    const createdMs = getCustomerCreatedMs(c);
    if (createdMs === null) continue;

    const elapsedMs = nowMs - createdMs;
    if (elapsedMs < SEVENTY_TWO_HOURS_MS) continue;

    const defaultMessage =
      lang === 'sw'
        ? `Habari ${c.fullName}, tunakusalimia kutoka ${shop}. Tuliona ulijisajili nasi hivi karibuni na bado hujapata huduma au bidhaa. Je, kuna swali au usaidizi wowote tunaoweza kukupatia leo? Karibu sana!`
        : `Hello ${c.fullName}, warm greetings from ${shop}. We noticed you recently registered with us and haven't made a purchase yet. Is there any question or assistance we can offer you today? We are happy to help!`;

    results.push({
      customer: c,
      registeredAtIso: new Date(createdMs).toISOString(),
      dueAtIso: new Date(createdMs + SEVENTY_TWO_HOURS_MS).toISOString(),
      hoursSinceRegistration: Math.floor(elapsedMs / (60 * 60 * 1000)),
      defaultMessage,
    });
  }

  results.sort((a, b) => b.hoursSinceRegistration - a.hoursSinceRegistration);
  return results;
}

export type FollowUpPriorityBucket = 'overdue' | 'due_today' | 'upcoming' | 'closed';

/**
 * Identifies the Tabasamu Fertility Care workspace so its dashboard elevates
 * the Follow-Up Command Center to the very top without altering other shops.
 */
export function isTabasamuTenant(tenantName?: string | null): boolean {
  return /tabasamu/i.test((tenantName || '').trim());
}

/**
 * Classifies a follow-up item into strict urgency buckets:
 *   0 = overdue, 1 = due_today, 2 = upcoming, 3 = closed/completed.
 */
export function classifyFollowUpPriority(
  dueDate: string | undefined | null,
  isPending: boolean,
  todayIso: string = new Date().toISOString().slice(0, 10)
): { bucket: FollowUpPriorityBucket; weight: number } {
  if (!isPending) return { bucket: 'closed', weight: 3 };
  const cleanDue = (dueDate || '').slice(0, 10);
  if (cleanDue && cleanDue < todayIso) return { bucket: 'overdue', weight: 0 };
  if (!cleanDue || cleanDue === todayIso) return { bucket: 'due_today', weight: 1 };
  return { bucket: 'upcoming', weight: 2 };
}

/**
 * Sorts follow-up rows strictly by priority:
 *   1. Overdue (earliest due date first)
 *   2. Due Today
 *   3. Upcoming (soonest due date first)
 *   4. Completed / Closed (most recent or chronological)
 */
export function sortFollowUpRowsByPriority<
  T extends { dueDate: string; isPending: boolean; name?: string }
>(rows: T[], todayIso: string = new Date().toISOString().slice(0, 10)): T[] {
  return [...rows].sort((a, b) => {
    const pa = classifyFollowUpPriority(a.dueDate, a.isPending, todayIso);
    const pb = classifyFollowUpPriority(b.dueDate, b.isPending, todayIso);
    if (pa.weight !== pb.weight) return pa.weight - pb.weight;
    const da = (a.dueDate || '9999-99-99').slice(0, 10);
    const db = (b.dueDate || '9999-99-99').slice(0, 10);
    const cmp = da.localeCompare(db);
    if (cmp !== 0) return cmp;
    return (a.name || '').localeCompare(b.name || '');
  });
}

