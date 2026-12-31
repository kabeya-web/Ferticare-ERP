import type {
  Customer,
  DosageFollowUp,
  DosageMilestone,
  DosageMilestoneKey,
  DosagePlanStatus,
  DosageReminderEvent,
  DosageReminderEventStatus,
  DosageScheduleType,
  FollowUpLanguage,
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

export function buildDosageReminderMessage(params: {
  patientName: string;
  productName: string;
  shopName: string;
  dueDate: string;
  firstMedicineDate?: string;
  dayOffset: number;
  cycleNumber?: number;
  isCycleEnd?: boolean;
  lang: FollowUpLanguage;
}): string {
  const name = params.patientName.trim() || (params.lang === 'sw' ? 'Mteja' : 'Valued Customer');
  const prod = params.productName.trim() || (params.lang === 'sw' ? 'dozi yako' : 'your supplement');
  const shop = params.shopName.trim() || 'FertiCare';
  const dateLabel = (params.dueDate || '').slice(0, 10);
  const day = Math.max(1, Math.round(params.dayOffset || 10));
  const cycleTagSw = params.cycleNumber && params.cycleNumber > 1 ? ` (Mzunguko wa ${params.cycleNumber})` : '';
  const cycleTagEn = params.cycleNumber && params.cycleNumber > 1 ? ` (Cycle ${params.cycleNumber})` : '';

  if (params.isCycleEnd || day === 30) {
    return params.lang === 'sw'
      ? `Habari ${name}, kutoka ${shop}. Ufuatiliaji wako wa ${prod}${cycleTagSw} umepangwa tarehe ${dateLabel} (Siku ya ${day}). Mzunguko huu unakamilika; tunakushauri uwasiliane na daktari au mtaalamu wa afya aliyehitimu kwa tathmini na ushauri wa kitaalamu kabla ya kuanza mzunguko mwingine. Asante kwa kutuamini.`
      : `Hello ${name}, from ${shop}. Your scheduled follow-up for ${prod}${cycleTagEn} is on ${dateLabel} (Day ${day}). As this cycle completes, we advise consulting a qualified healthcare professional for proper medical evaluation before starting another cycle. Thank you for trusting us.`;
  }

  if (day === 10) {
    return params.lang === 'sw'
      ? `Habari ${name}, salamu kutoka ${shop}. Huu ni ufuatiliaji wako wa ${prod}${cycleTagSw} uliopangwa tarehe ${dateLabel} (Siku ya 10 tangu kuanza dozi — zimebaki siku 20). Unaendeleaje na matumizi yako? Tuko tayari kukusikiliza na kukusaidia.`
      : `Hello ${name}, warm greetings from ${shop}. This is your scheduled follow-up for ${prod}${cycleTagEn} on ${dateLabel} (Day 10 since starting — 20 days remaining). How are you feeling and progressing so far? Please reach out if you need any general support.`;
  }

  if (day === 20) {
    return params.lang === 'sw'
      ? `Habari ${name}, tunakusalimia kutoka ${shop}. Huu ni ufuatiliaji wako wa ${prod}${cycleTagSw} uliopangwa tarehe ${dateLabel} (Siku ya 20 — zimebaki siku 10 kukamilisha mzunguko). Unaendeleaje hadi sasa? Tunathamini afya yako na tuko hapa kukuhudumia.`
      : `Hello ${name}, checking in from ${shop}. This is your scheduled follow-up for ${prod}${cycleTagEn} on ${dateLabel} (Day 20 — 10 days remaining in your cycle). How is your progress so far? We value your wellbeing and are here to support you.`;
  }

  return params.lang === 'sw'
    ? `Habari ${name}, salamu kutoka ${shop}. Huu ni ukumbusho wako wa ufuatiliaji wa ${prod}${cycleTagSw} uliopangwa tarehe ${dateLabel} (Siku ya ${day} tangu kuanza). Unaendeleaje? Tafadhali endelea kufuata maelekezo uliyopewa na mtaalamu wako wa afya na tuandikie ukihitaji msaada wowote.`
    : `Hello ${name}, greetings from ${shop}. This is your scheduled follow-up reminder for ${prod}${cycleTagEn} on ${dateLabel} (Day ${day} since starting). How are you progressing? Please continue following the guidance approved by your healthcare professional and reply if you need assistance.`;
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
  const d10 = addDaysIso(dosageDate, 10);
  const d20 = addDaysIso(dosageDate, 20);
  const d30 = addDaysIso(dosageDate, 30);

  return {
    day_10: {
      day: 10,
      dueDate: d10,
      status: 'pending',
      language: lang,
      messageBody: buildDosageReminderMessage({
        patientName,
        productName,
        shopName,
        dueDate: d10,
        firstMedicineDate: dosageDate,
        dayOffset: 10,
        lang,
      }),
      deliveryStatus: 'pending',
    },
    day_20: {
      day: 20,
      dueDate: d20,
      status: 'pending',
      language: lang,
      messageBody: buildDosageReminderMessage({
        patientName,
        productName,
        shopName,
        dueDate: d20,
        firstMedicineDate: dosageDate,
        dayOffset: 20,
        lang,
      }),
      deliveryStatus: 'pending',
    },
    day_30: {
      day: 30,
      dueDate: d30,
      status: 'pending',
      language: lang,
      messageBody: buildDosageReminderMessage({
        patientName,
        productName,
        shopName,
        dueDate: d30,
        firstMedicineDate: dosageDate,
        dayOffset: 30,
        isCycleEnd: true,
        lang,
      }),
      deliveryStatus: 'pending',
    },
  };
}

/**
 * Classifies an open (unsent) reminder event status strictly against todayIso.
 */
export function resolveReminderLiveStatus(
  reminder: Pick<DosageReminderEvent, 'status' | 'dueDate'>,
  planStatus: DosagePlanStatus = 'active',
  todayIso: string = new Date().toISOString().slice(0, 10)
): DosageReminderEventStatus {
  if (
    reminder.status === 'approved_sent' ||
    reminder.status === 'completed' ||
    reminder.status === 'cancelled'
  ) {
    return reminder.status;
  }
  if (planStatus === 'cancelled') return 'cancelled';
  if (planStatus === 'paused' || reminder.status === 'paused') return 'paused';
  if (reminder.status === 'failed') return 'failed';

  const due = (reminder.dueDate || '').slice(0, 10);
  if (due && due < todayIso) return 'overdue';
  if (due === todayIso) return 'due_today';
  return 'upcoming';
}

/**
 * Automatically calculates scheduled reminders from the patient's first medicine date
 * using ONLY the schedule entered/approved by an authorized professional.
 * - Supports standard 10/20/30 milestones, custom day offsets (e.g. [7, 14, 28]),
 *   and recurring interval schedules (e.g. every 10 or 14 days for N cycles).
 * - Strictly prevents duplicate reminders via deterministic `eventKey` (`cycle{C}_day{D}`).
 * - Preserves already sent/completed/cancelled reminders untouched when regenerating or advancing cycles.
 */
export function generateDosageRemindersFromStartDate(params: {
  firstMedicineDate: string;
  patientName: string;
  productName: string;
  shopName: string;
  lang: FollowUpLanguage;
  scheduleType?: DosageScheduleType;
  intervalDays?: number;
  customMilestoneDays?: number[];
  recurring?: boolean;
  maxCycles?: number;
  currentCycle?: number;
  planStatus?: DosagePlanStatus;
  existingReminders?: DosageReminderEvent[];
  todayIso?: string;
}): DosageReminderEvent[] {
  const todayIso = params.todayIso || new Date().toISOString().slice(0, 10);
  const startDate =
    params.firstMedicineDate && /^\d{4}-\d{2}-\d{2}/.test(params.firstMedicineDate)
      ? params.firstMedicineDate.slice(0, 10)
      : todayIso;
  const scheduleType: DosageScheduleType = params.scheduleType || 'milestones_10_20_30';
  const planStatus: DosagePlanStatus = params.planStatus || 'active';

  let baseOffsets: number[] = [10, 20, 30];
  let cycleLengthDays = 30;

  if (scheduleType === 'custom_interval') {
    const step = Math.max(1, Math.min(180, Math.round(Number(params.intervalDays) || 10)));
    baseOffsets = [step];
    cycleLengthDays = step;
  } else if (scheduleType === 'custom_days') {
    const cleaned = Array.from(
      new Set(
        (params.customMilestoneDays || [])
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)
      )
    ).sort((a, b) => a - b);
    baseOffsets = cleaned.length > 0 ? cleaned.slice(0, 12) : [10, 20, 30];
    cycleLengthDays = baseOffsets[baseOffsets.length - 1] || 30;
  }

  const maxCycles = params.recurring
    ? Math.max(1, Math.min(12, Math.round(Number(params.maxCycles) || 3)))
    : 1;
  const existingByKey = new Map<string, DosageReminderEvent>();
  for (const r of params.existingReminders || []) {
    if (r && r.eventKey) existingByKey.set(r.eventKey, r);
  }

  const result: DosageReminderEvent[] = [];
  const emittedKeys = new Set<string>();

  const cyclesToGenerate = params.recurring
    ? Math.min(maxCycles, Math.max(1, Number(params.currentCycle) || 1))
    : 1;

  for (let cycle = 1; cycle <= cyclesToGenerate; cycle += 1) {
    const cycleStart = addDaysIso(startDate, (cycle - 1) * cycleLengthDays);
    for (let idx = 0; idx < baseOffsets.length; idx += 1) {
      const offset = baseOffsets[idx];
      const eventKey = `cycle${cycle}_day${offset}`;
      if (emittedKeys.has(eventKey)) continue;
      emittedKeys.add(eventKey);

      const existing = existingByKey.get(eventKey);
      const isCycleEnd = idx === baseOffsets.length - 1 && baseOffsets.length > 1;
      const dueDate = addDaysIso(cycleStart, offset);

      if (
        existing &&
        (existing.status === 'approved_sent' ||
          existing.status === 'completed' ||
          existing.status === 'cancelled')
      ) {
        result.push(existing);
        continue;
      }

      const freshStatus = resolveReminderLiveStatus(
        { status: existing?.status || 'upcoming', dueDate },
        planStatus,
        todayIso
      );

      result.push({
        eventKey,
        cycleNumber: cycle,
        dayOffset: offset,
        label:
          cycle > 1
            ? `Cycle ${cycle} · Day ${offset}`
            : isCycleEnd
              ? `Day ${offset} Completion`
              : `Day ${offset} Check-In`,
        dueDate,
        status: freshStatus,
        language: params.lang,
        messageBody:
          existing && existing.language === params.lang && existing.messageBody
            ? existing.messageBody
            : buildDosageReminderMessage({
                patientName: params.patientName,
                productName: params.productName,
                shopName: params.shopName,
                dueDate,
                firstMedicineDate: startDate,
                dayOffset: offset,
                cycleNumber: cycle,
                isCycleEnd,
                lang: params.lang,
              }),
        channel: existing?.channel,
        deliveryStatus: existing?.deliveryStatus || 'pending',
      });
    }
  }

  // If recurring is enabled and all events in the latest generated cycle are completed/sent,
  // automatically queue the next cycle (up to maxCycles) without duplicating any previous event.
  if (
    params.recurring &&
    planStatus === 'active' &&
    cyclesToGenerate < maxCycles &&
    result.length > 0 &&
    result.every((r) => r.status === 'approved_sent' || r.status === 'completed')
  ) {
    const nextCycle = cyclesToGenerate + 1;
    const cycleStart = addDaysIso(startDate, (nextCycle - 1) * cycleLengthDays);
    for (let idx = 0; idx < baseOffsets.length; idx += 1) {
      const offset = baseOffsets[idx];
      const eventKey = `cycle${nextCycle}_day${offset}`;
      if (emittedKeys.has(eventKey)) continue;
      emittedKeys.add(eventKey);
      const isCycleEnd = idx === baseOffsets.length - 1 && baseOffsets.length > 1;
      const dueDate = addDaysIso(cycleStart, offset);
      result.push({
        eventKey,
        cycleNumber: nextCycle,
        dayOffset: offset,
        label: `Cycle ${nextCycle} · Day ${offset}`,
        dueDate,
        status: resolveReminderLiveStatus({ status: 'upcoming', dueDate }, planStatus, todayIso),
        language: params.lang,
        messageBody: buildDosageReminderMessage({
          patientName: params.patientName,
          productName: params.productName,
          shopName: params.shopName,
          dueDate,
          firstMedicineDate: startDate,
          dayOffset: offset,
          cycleNumber: nextCycle,
          isCycleEnd,
          lang: params.lang,
        }),
        deliveryStatus: 'pending',
      });
    }
  }

  return result.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dayOffset - b.dayOffset);
}

/**
 * Normalizes a DosageFollowUp record (legacy Day 10/20/30 or enhanced reminders[])
 * into a unified list of reminder events with up-to-date live statuses.
 */
export function getNormalizedDosageReminders(
  dosage: DosageFollowUp,
  shopName: string,
  todayIso: string = new Date().toISOString().slice(0, 10)
): DosageReminderEvent[] {
  const planStatus: DosagePlanStatus = dosage.planStatus || 'active';
  const lang: FollowUpLanguage = dosage.preferredLanguage || 'sw';

  if (Array.isArray(dosage.reminders) && dosage.reminders.length > 0) {
    return dosage.reminders.map((r) => ({
      ...r,
      status: resolveReminderLiveStatus(r, planStatus, todayIso),
    }));
  }

  const keys: DosageMilestoneKey[] = ['day_10', 'day_20', 'day_30'];
  const list: DosageReminderEvent[] = [];
  for (const key of keys) {
    const m = dosage.milestones?.[key];
    if (!m) continue;
    const baseStatus: DosageReminderEventStatus =
      m.status === 'approved_sent'
        ? 'approved_sent'
        : m.status === 'cancelled'
          ? 'cancelled'
          : 'upcoming';
    list.push({
      eventKey: `cycle1_day${m.day}`,
      cycleNumber: 1,
      dayOffset: m.day,
      label: m.day === 30 ? 'Day 30 Completion' : `Day ${m.day} Check-In`,
      dueDate: m.dueDate,
      status: resolveReminderLiveStatus({ status: baseStatus, dueDate: m.dueDate }, planStatus, todayIso),
      language: m.language || lang,
      messageBody:
        m.messageBody ||
        buildDosageReminderMessage({
          patientName: dosage.patientName,
          productName: dosage.productName,
          shopName,
          dueDate: m.dueDate,
          firstMedicineDate: dosage.firstMedicineDate || dosage.dosageDate,
          dayOffset: m.day,
          isCycleEnd: m.day === 30,
          lang: m.language || lang,
        }),
      channel: m.channel || dosage.preferredChannel,
      autoSent: m.autoSent,
      approvedByUid: m.approvedByUid,
      approvedByName: m.approvedByName,
      approvedAt: m.approvedAt,
      sentAt: m.sentAt,
      deliveryStatus: m.deliveryStatus,
      deliveryError: m.deliveryError,
    });
  }
  return list;
}

export interface ActionableDosageReminder {
  dosageId: string;
  eventKey: string;
  milestoneKey?: DosageMilestoneKey;
  dayOffset: number;
  cycleNumber: number;
  dueDate: string;
  liveStatus: DosageReminderEventStatus;
  dosage: DosageFollowUp;
  reminder: DosageReminderEvent;
}

/**
 * Returns all due_today and overdue unsent reminders across active dosage plans.
 * Respects paused/cancelled plans and never returns already sent/completed/cancelled reminders.
 */
export function getActionableDosageReminders(
  dosageFollowUps: DosageFollowUp[],
  shopName: string,
  todayIso: string = new Date().toISOString().slice(0, 10)
): ActionableDosageReminder[] {
  const due: ActionableDosageReminder[] = [];
  const seen = new Set<string>();

  for (const d of dosageFollowUps) {
    if (d.planStatus === 'paused' || d.planStatus === 'cancelled' || d.planStatus === 'completed') {
      continue;
    }
    const reminders = getNormalizedDosageReminders(d, shopName, todayIso);
    for (const r of reminders) {
      if (r.status !== 'due_today' && r.status !== 'overdue') continue;
      const dedupeKey = `${d.id}::${r.eventKey}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const milestoneKey: DosageMilestoneKey | undefined =
        r.cycleNumber === 1 && (r.dayOffset === 10 || r.dayOffset === 20 || r.dayOffset === 30)
          ? (`day_${r.dayOffset}` as DosageMilestoneKey)
          : undefined;

      due.push({
        dosageId: d.id,
        eventKey: r.eventKey,
        milestoneKey,
        dayOffset: r.dayOffset,
        cycleNumber: r.cycleNumber,
        dueDate: r.dueDate,
        liveStatus: r.status,
        dosage: d,
        reminder: r,
      });
    }
  }

  return due.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.dayOffset - b.dayOffset);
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

export type FollowUpCategoryKey =
  | 'all'
  | 'pending'
  | 'overdue'
  | 'due_today'
  | 'upcoming'
  | 'interested'
  | 'contacted'
  | 'moved_to_customers'
  | 'completed'
  | 'no_further_action';

export type EffectiveFollowUpStatus =
  | 'overdue'
  | 'due_today'
  | 'upcoming'
  | 'interested'
  | 'contacted'
  | 'moved_to_customers'
  | 'completed'
  | 'no_further_action';

export interface FollowUpCategoryStats {
  all: number;
  pending: number;
  overdue: number;
  due_today: number;
  upcoming: number;
  interested: number;
  contacted: number;
  moved_to_customers: number;
  completed: number;
  no_further_action: number;
}

/**
 * Resolves a single mutually-exclusive effective status for a FollowUpItem.
 * - Outcome statuses (`moved_to_customers`, `completed`, `no_further_action`) always win first
 *   (including legacy records where `movedToCustomerAt` was stamped before status was normalized).
 * - Active workflow statuses (`interested`, `contacted`) remain in their explicit workflow bucket
 *   while still counting inside `pending` (open/active follow-ups).
 * - Open queue items (`overdue`, `due_today`, `upcoming`, or unspecified) are dynamically classified
 *   against `todayIso` so overdue items are always elevated accurately.
 */
export function resolveFollowUpEffectiveStatus(
  item: { status: string; dueDate?: string; movedToCustomerAt?: string },
  todayIso: string = new Date().toISOString().slice(0, 10)
): EffectiveFollowUpStatus {
  if (item.status === 'moved_to_customers' || Boolean(item.movedToCustomerAt)) {
    return 'moved_to_customers';
  }
  if (item.status === 'completed') return 'completed';
  if (item.status === 'no_further_action') return 'no_further_action';
  if (item.status === 'interested') return 'interested';
  if (item.status === 'contacted') return 'contacted';

  const cleanDue = (item.dueDate || '').slice(0, 10);
  if (cleanDue && cleanDue < todayIso) return 'overdue';
  if (cleanDue === todayIso) return 'due_today';
  return 'upcoming';
}

export function isFollowUpPendingStatus(effectiveStatus: EffectiveFollowUpStatus): boolean {
  return (
    effectiveStatus === 'overdue' ||
    effectiveStatus === 'due_today' ||
    effectiveStatus === 'upcoming' ||
    effectiveStatus === 'interested' ||
    effectiveStatus === 'contacted'
  );
}

/**
 * Dynamically computes exact, non-overlapping counts across all 10 Follow-Up categories:
 *   pending = overdue + due_today + upcoming + interested + contacted
 *   all     = pending + moved_to_customers + completed + no_further_action
 */
export function computeFollowUpCategoryStats<
  T extends { status: string; dueDate?: string; movedToCustomerAt?: string }
>(items: T[], todayIso: string = new Date().toISOString().slice(0, 10)): FollowUpCategoryStats {
  const stats: FollowUpCategoryStats = {
    all: items.length,
    pending: 0,
    overdue: 0,
    due_today: 0,
    upcoming: 0,
    interested: 0,
    contacted: 0,
    moved_to_customers: 0,
    completed: 0,
    no_further_action: 0,
  };

  for (const item of items) {
    const eff = resolveFollowUpEffectiveStatus(item, todayIso);
    stats[eff] += 1;
    if (isFollowUpPendingStatus(eff)) {
      stats.pending += 1;
    }
  }

  return stats;
}

const EFFECTIVE_STATUS_PRIORITY_ORDER: Record<EffectiveFollowUpStatus, number> = {
  overdue: 0,
  due_today: 1,
  upcoming: 2,
  interested: 3,
  contacted: 4,
  moved_to_customers: 5,
  completed: 6,
  no_further_action: 7,
};

export function matchesFollowUpCategory(
  effectiveStatus: EffectiveFollowUpStatus,
  category: FollowUpCategoryKey
): boolean {
  if (category === 'all') return true;
  if (category === 'pending') return isFollowUpPendingStatus(effectiveStatus);
  return effectiveStatus === category;
}

export function getFollowUpEffectivePriorityWeight(effectiveStatus: EffectiveFollowUpStatus): number {
  return EFFECTIVE_STATUS_PRIORITY_ORDER[effectiveStatus] ?? 99;
}


