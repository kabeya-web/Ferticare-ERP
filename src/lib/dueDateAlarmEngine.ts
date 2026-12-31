import type {
  AppointmentQueueItem,
  Customer,
  CustomerOrder,
  Debt,
  DosageFollowUp,
  FollowUpItem,
  NoPurchaseFollowUp,
  Product,
  Sale,
  Tenant,
} from '../types/erp';
import type { AlarmToneStyle, AlarmUrgency } from './alarmAudio';
import { addDaysIso, detectNonPurchasingCustomers72h } from './followUpEngine';
import { isRetailPharmacyTenant } from './industryModules';

export type DueDateAlertCategory =
  | 'dosage_followup'
  | 'customer_followup'
  | 'pending_approval'
  | 'overdue_debt'
  | 'appointment'
  | 'subscription'
  | 'stock_expiry'
  | 'pending_order';

export type DueDateAlertActionState = 'active' | 'snoozed' | 'acknowledged' | 'dismissed';

export interface DueDateAlertItem {
  id: string;
  category: DueDateAlertCategory;
  urgency: AlarmUrgency;
  title: string;
  subtitle: string;
  dueDate: string; // YYYY-MM-DD
  targetTab: string;
  recordId?: string;
  entityName?: string;
  amountLabel?: string;
}

export interface AlarmAlertRecordState {
  alertId: string;
  status: DueDateAlertActionState;
  title: string;
  subtitle: string;
  category: DueDateAlertCategory;
  urgency: AlarmUrgency;
  dueDate: string;
  targetTab: string;
  firstTriggeredAt: string;
  lastUpdatedAt: string;
  snoozedUntil?: string; // ISO timestamp
  acknowledgedAt?: string;
  dismissedAt?: string;
  soundPlayedAt?: string;
}

export interface AlarmSoundPreferences {
  soundEnabled: boolean;
  volume: number; // 0..1
  toneStyle: AlarmToneStyle;
  includeUpcoming: boolean;
}

export const DEFAULT_ALARM_PREFERENCES: AlarmSoundPreferences = {
  soundEnabled: true,
  volume: 0.7,
  toneStyle: 'gentle_chime',
  includeUpcoming: true,
};

export interface DueDateAlarmSnapshotInput {
  tenant: Tenant | null;
  todayIso: string;
  dosageFollowUps: DosageFollowUp[];
  followUps: FollowUpItem[];
  customers: Customer[];
  sales: Sale[];
  noPurchaseFollowUps: NoPurchaseFollowUp[];
  debts: Debt[];
  appointments: AppointmentQueueItem[];
  products: Product[];
  orders: CustomerOrder[];
  upcomingWindowDays?: number;
}

function classifyUrgency(dueDate: string, todayIso: string): AlarmUrgency {
  if (!dueDate) return 'due_today';
  if (dueDate < todayIso) return 'overdue';
  if (dueDate === todayIso) return 'due_today';
  return 'upcoming';
}

function safeIsoDate(raw?: string | { toDate?: () => Date } | null): string {
  if (!raw) return '';
  if (typeof raw === 'object' && typeof raw.toDate === 'function') {
    const dt = raw.toDate();
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
    return '';
  }
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const d = new Date(trimmed);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return '';
}

function urgencyRank(u: AlarmUrgency): number {
  if (u === 'overdue') return 0;
  if (u === 'due_today') return 1;
  return 2;
}

/**
 * Aggregates every active due-date alert across the workspace with deterministic IDs
 * so acknowledging or snoozing an alert reliably suppresses repeat chimes for that exact event.
 */
export function collectAllDueDateAlerts(input: DueDateAlarmSnapshotInput): DueDateAlertItem[] {
  const {
    tenant,
    todayIso,
    dosageFollowUps,
    followUps,
    customers,
    sales,
    noPurchaseFollowUps,
    debts,
    appointments,
    products,
    orders,
  } = input;

  if (!tenant) return [];
  const upcomingWindowDays = Math.max(1, input.upcomingWindowDays ?? 2);
  const upcomingCutoff = addDaysIso(todayIso, upcomingWindowDays);
  const stockExpiryCutoff = addDaysIso(todayIso, 30);
  const isPharmacy = isRetailPharmacyTenant(tenant);
  const alerts: DueDateAlertItem[] = [];
  const seenIds = new Set<string>();

  const pushAlert = (item: DueDateAlertItem) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    alerts.push(item);
  };

  // 1. Patient Dosage Follow-ups (non-pharmacy workspaces)
  if (!isPharmacy) {
    for (const doc of dosageFollowUps) {
      if (doc.planStatus === 'paused' || doc.planStatus === 'cancelled' || doc.planStatus === 'completed') {
        continue;
      }
      if (Array.isArray(doc.reminders) && doc.reminders.length > 0) {
        for (const rem of doc.reminders) {
          if (
            rem.status === 'approved_sent' ||
            rem.status === 'completed' ||
            rem.status === 'cancelled' ||
            rem.status === 'paused'
          ) {
            continue;
          }
          const due = safeIsoDate(rem.dueDate);
          if (!due || due > upcomingCutoff) continue;
          const urgency = classifyUrgency(due, todayIso);
          pushAlert({
            id: `dosage_${doc.id}_${rem.eventKey}`,
            category: 'dosage_followup',
            urgency,
            title: `Dosage Follow-up: ${doc.patientName}`,
            subtitle: `${doc.productName} · Day ${rem.dayOffset}${rem.cycleNumber > 1 ? ` (Cycle ${rem.cycleNumber})` : ''}`,
            dueDate: due,
            targetTab: 'followups',
            recordId: doc.id,
            entityName: doc.patientName,
          });
        }
      } else if (doc.milestones) {
        for (const key of ['day_10', 'day_20', 'day_30'] as const) {
          const m = doc.milestones[key];
          if (!m || m.status !== 'pending') continue;
          const due = safeIsoDate(m.dueDate);
          if (!due || due > upcomingCutoff) continue;
          const urgency = classifyUrgency(due, todayIso);
          const dayNum = key === 'day_10' ? 10 : key === 'day_20' ? 20 : 30;
          pushAlert({
            id: `dosage_${doc.id}_${key}`,
            category: 'dosage_followup',
            urgency,
            title: `Dosage Follow-up: ${doc.patientName}`,
            subtitle: `${doc.productName} · Day ${dayNum} check-in`,
            dueDate: due,
            targetTab: 'followups',
            recordId: doc.id,
            entityName: doc.patientName,
          });
        }
      }
    }

    // 2. General Customer Follow-ups
    for (const fu of followUps) {
      if (
        fu.status === 'completed' ||
        fu.status === 'moved_to_customers' ||
        fu.status === 'no_further_action' ||
        Boolean(fu.movedToCustomerAt)
      ) {
        continue;
      }
      const due = safeIsoDate(fu.dueDate);
      if (!due || due > upcomingCutoff) continue;
      pushAlert({
        id: `followup_${fu.id}_${due}`,
        category: 'customer_followup',
        urgency: classifyUrgency(due, todayIso),
        title: `Customer Follow-up: ${fu.customerName}`,
        subtitle: fu.reason || 'Scheduled customer check-in',
        dueDate: due,
        targetTab: 'followups',
        recordId: fu.id,
        entityName: fu.customerName,
      });
    }

    // 3. Pending 72-Hour Non-Purchasing Approvals
    const pending72h = detectNonPurchasingCustomers72h(customers, sales, noPurchaseFollowUps, tenant.name, 'en');
    for (const cand of pending72h) {
      const due = safeIsoDate(cand.dueAtIso) || todayIso;
      pushAlert({
        id: `approval72h_${cand.customer.id}`,
        category: 'pending_approval',
        urgency: classifyUrgency(due, todayIso),
        title: `72h Approval Needed: ${cand.customer.fullName}`,
        subtitle: `Registered ${cand.hoursSinceRegistration}h ago without purchase`,
        dueDate: due,
        targetTab: 'followups',
        recordId: cand.customer.id,
        entityName: cand.customer.fullName,
      });
    }
  }

  // 4. Pending Pharmacy Sales Approvals
  if (isPharmacy) {
    for (const s of sales) {
      if (!(s.approvalRequired === true && s.approvalStatus === 'pending_approval')) continue;
      const due = safeIsoDate(s.saleDate) || todayIso;
      pushAlert({
        id: `pharm_approval_${s.id}`,
        category: 'pending_approval',
        urgency: due < todayIso ? 'overdue' : 'due_today',
        title: `Pending Sale Approval: ${s.receiptNumber}`,
        subtitle: `${s.customerName || 'Walk-in'} · ${tenant.currency} ${Math.round(s.totalAmount || 0).toLocaleString()}`,
        dueDate: due,
        targetTab: 'pharmacy_approvals',
        recordId: s.id,
        entityName: s.customerName,
      });
    }
  }

  // 5. Overdue & Due Payments / Customer Debts
  for (const debt of debts) {
    if (debt.status === 'settled' || (debt.balance || 0) <= 0) continue;
    const due = safeIsoDate(debt.dueDate);
    if (!due || due > upcomingCutoff) continue;
    pushAlert({
      id: `debt_${debt.id}_${due}`,
      category: 'overdue_debt',
      urgency: classifyUrgency(due, todayIso),
      title: `Payment Due: ${debt.customerName}`,
      subtitle: `Balance ${tenant.currency} ${Math.round(debt.balance).toLocaleString()}`,
      dueDate: due,
      targetTab: 'debts',
      recordId: debt.id,
      entityName: debt.customerName,
      amountLabel: `${tenant.currency} ${Math.round(debt.balance).toLocaleString()}`,
    });
  }

  // 6. Scheduled Appointments
  if (!isPharmacy) {
    for (const appt of appointments) {
      if (appt.status === 'completed' || appt.status === 'cancelled' || appt.status === 'missed') continue;
      const due = safeIsoDate(appt.appointmentDate);
      if (!due || due > upcomingCutoff) continue;
      pushAlert({
        id: `appt_${appt.id}_${due}`,
        category: 'appointment',
        urgency: classifyUrgency(due, todayIso),
        title: `Appointment: ${appt.patientName}`,
        subtitle: `${appt.appointmentTime || 'Scheduled'} · ${appt.department || appt.reason || 'Consultation'}`,
        dueDate: due,
        targetTab: 'patients_clinic',
        recordId: appt.id,
        entityName: appt.patientName,
      });
    }
  }

  // 7. Pending Online Orders
  for (const ord of orders) {
    if (ord.status !== 'pending' && ord.status !== 'prescription_review') continue;
    pushAlert({
      id: `order_${ord.id}`,
      category: 'pending_order',
      urgency: 'due_today',
      title: `Pending Order: ${ord.orderNumber}`,
      subtitle: `${ord.customerName} · ${tenant.currency} ${Math.round(ord.totalAmount || 0).toLocaleString()}`,
      dueDate: todayIso,
      targetTab: 'orders',
      recordId: ord.id,
      entityName: ord.customerName,
    });
  }

  // 8. Subscription Expiry Date
  const subExpiry = safeIsoDate(tenant.subscriptionExpiresAt);
  const subCutoff = addDaysIso(todayIso, 7);
  if (subExpiry && subExpiry <= subCutoff) {
    const urgency: AlarmUrgency =
      subExpiry < todayIso || tenant.subscriptionStatus === 'expired'
        ? 'overdue'
        : subExpiry === todayIso
          ? 'due_today'
          : 'upcoming';
    pushAlert({
      id: `subscription_${tenant.id}_${subExpiry}`,
      category: 'subscription',
      urgency,
      title: urgency === 'overdue' ? 'Subscription Expired' : 'Subscription Renewal Due',
      subtitle: `${tenant.name} · Plan expires ${subExpiry}`,
      dueDate: subExpiry,
      targetTab: 'subscription',
      recordId: tenant.id,
      entityName: tenant.name,
    });
  }

  // 9. Stock Expiry Alerts (Products expiring within 30 days or expired)
  for (const prod of products) {
    if ((prod.stockQuantity || 0) <= 0) continue;
    const exp = safeIsoDate(prod.expiryDate);
    if (!exp || exp > stockExpiryCutoff) continue;
    const urgency = classifyUrgency(exp, todayIso);
    pushAlert({
      id: `expiry_${prod.id}_${exp}`,
      category: 'stock_expiry',
      urgency,
      title: urgency === 'overdue' ? `Expired Stock: ${prod.name}` : `Expiring Stock: ${prod.name}`,
      subtitle: `Qty ${prod.stockQuantity} ${prod.unit || 'pcs'} · Exp ${exp}`,
      dueDate: exp,
      targetTab: isPharmacy ? 'pharmacy_catalogue' : 'inventory',
      recordId: prod.id,
      entityName: prod.name,
    });
  }

  return alerts.sort((a, b) => {
    const ur = urgencyRank(a.urgency) - urgencyRank(b.urgency);
    if (ur !== 0) return ur;
    return a.dueDate.localeCompare(b.dueDate);
  });
}

export function isAlertCurrentlySnoozed(
  record: AlarmAlertRecordState | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!record || record.status !== 'snoozed' || !record.snoozedUntil) return false;
  const untilMs = new Date(record.snoozedUntil).getTime();
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

/**
 * Determines which due/overdue alerts should trigger a fresh audible alarm sound.
 * - Never replays sound for acknowledged, dismissed, or actively snoozed alerts.
 * - Never replays sound for alerts whose chime already played in this alert lifecycle
 *   (unless a snooze window just expired!).
 */
export function filterAlertsRequiringNewSound(
  activeAlerts: DueDateAlertItem[],
  stateMap: Record<string, AlarmAlertRecordState>,
  nowMs: number = Date.now()
): DueDateAlertItem[] {
  return activeAlerts.filter((alert) => {
    if (alert.urgency === 'upcoming') return false;
    const rec = stateMap[alert.id];
    if (!rec) return true;
    if (rec.status === 'acknowledged' || rec.status === 'dismissed') return false;
    if (rec.status === 'snoozed') {
      // Only re-trigger once the snooze timestamp has passed
      return !isAlertCurrentlySnoozed(rec, nowMs);
    }
    // Active alert: only play once unless soundPlayedAt was cleared
    return !rec.soundPlayedAt;
  });
}

export function computeSnoozeUntilIso(
  minutesOrPreset: number | 'tomorrow',
  nowMs: number = Date.now()
): string {
  if (minutesOrPreset === 'tomorrow') {
    const d = new Date(nowMs);
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.toISOString();
  }
  return new Date(nowMs + Math.max(1, minutesOrPreset) * 60_000).toISOString();
}
