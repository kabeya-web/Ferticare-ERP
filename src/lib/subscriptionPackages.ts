import type { Timestamp } from 'firebase/firestore';
import type { BillingCycle, SubscriptionPayment, SubscriptionPlan, SubscriptionStatus } from '../types/erp';

export interface OfficialSubscriptionPackage {
  id: string;
  name: string;
  durationLabel: string;
  billingCycle: BillingCycle;
  price: number;
  currency: string;
  durationDays: number;
  trialDays: number;
  maxProducts: number;
  maxEmployees: number;
  maxUsers: number;
  badge?: string;
  highlight?: boolean;
  savingsLabel?: string;
  description: string;
  features: string[];
  isActive: boolean;
}

export const OFFICIAL_SUBSCRIPTION_PACKAGES: OfficialSubscriptionPackage[] = [
  {
    id: 'plan_1_month',
    name: '1 Month',
    durationLabel: '1 Month · 30 Days',
    billingCycle: 'monthly',
    price: 49900,
    currency: 'TZS',
    durationDays: 30,
    trialDays: 14,
    maxProducts: 1000,
    maxEmployees: 5,
    maxUsers: 6,
    description: 'Flexible monthly access for pharmacies, dispensaries, and growing clinics.',
    features: [
      'Full POS, Sales & Thermal Receipts',
      'Inventory, Expiry & Batch Alerts',
      'Customer Care, Debts & Follow-ups',
      'Online Marketplace Storefront',
    ],
    isActive: true,
  },
  {
    id: 'plan_3_months',
    name: '3 Months',
    durationLabel: '3 Months · 90 Days',
    billingCycle: 'quarterly',
    price: 119000,
    currency: 'TZS',
    durationDays: 90,
    trialDays: 14,
    maxProducts: 2500,
    maxEmployees: 12,
    maxUsers: 13,
    badge: 'Popular Choice',
    savingsLabel: 'Save TZS 30,700 vs monthly',
    description: 'Quarterly package tailored for busy dispensaries and multi-staff shops.',
    features: [
      'All 1 Month features included',
      'Up to 12 staff accounts & roles',
      'SMS Campaigns & Patient Reminders',
      '3-Account Savings & Financial Reports',
    ],
    isActive: true,
  },
  {
    id: 'plan_6_months',
    name: '6 Months',
    durationLabel: '6 Months · 180 Days',
    billingCycle: 'semi_annual',
    price: 249000,
    currency: 'TZS',
    durationDays: 180,
    trialDays: 14,
    maxProducts: 5000,
    maxEmployees: 25,
    maxUsers: 26,
    savingsLabel: 'Save TZS 50,400 vs monthly',
    description: 'Half-year continuity for established clinics, pharmacies, and medical centers.',
    features: [
      'All 3 Months features included',
      'Up to 25 staff accounts & audit trail',
      'Dispensary, Clinic EMR & Patient Cards',
      'Priority Support & Onboarding',
    ],
    isActive: true,
  },
  {
    id: 'plan_1_year',
    name: '1 Year',
    durationLabel: '1 Year · 365 Days',
    billingCycle: 'annual',
    price: 499000,
    currency: 'TZS',
    durationDays: 365,
    trialDays: 14,
    maxProducts: 25000,
    maxEmployees: 60,
    maxUsers: 61,
    badge: 'Best Value',
    highlight: true,
    savingsLabel: 'Save TZS 99,800 (2 Months Free)',
    description: 'Complete annual ERP license with maximum savings and enterprise capacity.',
    features: [
      'All ERP, Pharmacy & Clinical modules',
      'Up to 60 staff accounts & 25,000 items',
      'Verified Marketplace priority listing',
      'Dedicated Support & Migration Care',
    ],
    isActive: true,
  },
];

const LEGACY_PRICES_BY_CYCLE: Record<BillingCycle, number> = {
  monthly: 50000,
  quarterly: 150000,
  semi_annual: 300000,
  annual: 600000,
};

/**
 * Returns the active subscription plans for shop owners and public pricing pages.
 * Ensures all four official packages (1 Month TZS 49,900; 3 Months TZS 119,000;
 * 6 Months TZS 249,000; 1 Year TZS 499,000) are always displayed in order while
 * honoring any System Admin customizations stored in Firestore.
 */
export function resolveOfficialSubscriptionPlans(
  firestorePlans: SubscriptionPlan[]
): SubscriptionPlan[] {
  const activeDbPlans = firestorePlans.filter((p) => p.isActive !== false);
  const byId = new Map<string, SubscriptionPlan>();
  const byCycle = new Map<BillingCycle, SubscriptionPlan>();

  for (const p of activeDbPlans) {
    byId.set(p.id, p);
    // Prefer canonical IDs over legacy seeded plans when both exist for the same billing cycle
    const existing = byCycle.get(p.billingCycle);
    const isCanonical = p.id.startsWith('plan_');
    const isLegacyPrice = LEGACY_PRICES_BY_CYCLE[p.billingCycle] === p.price;
    if (!existing || isCanonical || (!isLegacyPrice && existing.price === LEGACY_PRICES_BY_CYCLE[p.billingCycle])) {
      byCycle.set(p.billingCycle, p);
    }
  }

  const resolved: SubscriptionPlan[] = OFFICIAL_SUBSCRIPTION_PACKAGES.map((pkg) => {
    const exactDoc = byId.get(pkg.id);
    if (exactDoc) {
      return exactDoc;
    }
    const cycleDoc = byCycle.get(pkg.billingCycle);
    if (cycleDoc && cycleDoc.price !== LEGACY_PRICES_BY_CYCLE[pkg.billingCycle]) {
      return cycleDoc;
    }
    return {
      id: pkg.id,
      name: pkg.name,
      billingCycle: pkg.billingCycle,
      price: pkg.price,
      currency: pkg.currency,
      durationDays: pkg.durationDays,
      trialDays: pkg.trialDays,
      maxProducts: pkg.maxProducts,
      maxEmployees: pkg.maxEmployees,
      maxUsers: pkg.maxUsers,
      features: pkg.features,
      description: pkg.description,
      isActive: true,
      createdAt: null,
      updatedAt: null,
    };
  });

  // Append any extra custom System Admin packages that don't overlap the 4 canonical packages
  const usedIds = new Set(resolved.map((p) => p.id));
  for (const p of activeDbPlans) {
    if (usedIds.has(p.id)) continue;
    const isLegacySeeded =
      !p.id.startsWith('plan_') && LEGACY_PRICES_BY_CYCLE[p.billingCycle] === p.price;
    if (isLegacySeeded) continue;
    if (byCycle.get(p.billingCycle)?.id === p.id && OFFICIAL_SUBSCRIPTION_PACKAGES.some((o) => o.billingCycle === p.billingCycle)) {
      continue;
    }
    resolved.push(p);
  }

  return resolved.sort((a, b) => a.durationDays - b.durationDays || a.price - b.price);
}

/**
 * Resolves the authoritative duration in days for a subscription payment using
 * Firestore plans, canonical official packages, and fallback name/amount heuristics.
 */
export function resolvePlanDurationDays(
  payment: Pick<SubscriptionPayment, 'planId' | 'planName' | 'amount'>,
  plans: SubscriptionPlan[] = []
): number {
  const matchedDb = plans.find((p) => p.id === payment.planId);
  if (matchedDb && matchedDb.durationDays > 0) return matchedDb.durationDays;

  const matchedOfficial = OFFICIAL_SUBSCRIPTION_PACKAGES.find((p) => p.id === payment.planId);
  if (matchedOfficial) return matchedOfficial.durationDays;

  const lower = (payment.planName || '').toLowerCase();
  if (lower.includes('year') || lower.includes('annual') || lower.includes('12 month')) return 365;
  if (lower.includes('6 month') || lower.includes('semi')) return 180;
  if (lower.includes('3 month') || lower.includes('quarter')) return 90;
  if (lower.includes('1 month') || lower.includes('month')) return 30;

  if (payment.amount >= 450000) return 365;
  if (payment.amount >= 220000) return 180;
  if (payment.amount >= 100000) return 90;
  return 30;
}

/**
 * Calculates the subscription start and expiry dates upon System Admin approval.
 * Preserves any remaining active paid days when renewing early, and starts immediately
 * from the approval date when upgrading from a trial or expired subscription.
 */
export function calculateSubscriptionPeriod(params: {
  approvalDate?: Date;
  existingStatus?: SubscriptionStatus;
  existingExpiresAt?: Timestamp | Date | null;
  durationDays: number;
}): { startDate: Date; expiryDate: Date; extendedFromExisting: boolean } {
  const approvalDate = params.approvalDate ? new Date(params.approvalDate.getTime()) : new Date();
  const safeDays = Math.max(1, Math.round(params.durationDays || 30));

  let existingExpMs = 0;
  if (params.existingStatus === 'active' && params.existingExpiresAt) {
    if (params.existingExpiresAt instanceof Date) {
      existingExpMs = params.existingExpiresAt.getTime();
    } else if (typeof (params.existingExpiresAt as Timestamp).toDate === 'function') {
      existingExpMs = (params.existingExpiresAt as Timestamp).toDate().getTime();
    }
  }

  const extendedFromExisting = existingExpMs > approvalDate.getTime();
  const baseMs = extendedFromExisting ? existingExpMs : approvalDate.getTime();
  const startDate = approvalDate;
  const expiryDate = new Date(baseMs + safeDays * 86_400_000);
  return { startDate, expiryDate, extendedFromExisting };
}

export function getPackageMetadata(plan: Pick<SubscriptionPlan, 'id' | 'billingCycle' | 'durationDays'>): {
  durationLabel: string;
  badge?: string;
  savingsLabel?: string;
  highlight?: boolean;
} {
  const match =
    OFFICIAL_SUBSCRIPTION_PACKAGES.find((p) => p.id === plan.id) ||
    OFFICIAL_SUBSCRIPTION_PACKAGES.find((p) => p.billingCycle === plan.billingCycle);
  if (match) {
    return {
      durationLabel: match.durationLabel,
      badge: match.badge,
      savingsLabel: match.savingsLabel,
      highlight: match.highlight,
    };
  }
  return {
    durationLabel: `${plan.durationDays} Days`,
  };
}
