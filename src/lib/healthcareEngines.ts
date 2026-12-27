import type {
  HospitalBed,
  InpatientAdmission,
  InsuranceProvider,
  PatientRecord,
  Product,
} from '../types/erp';

// =========================================================
// 1. NURSING TRIAGE: BMI & CRITICAL VITALS EVALUATION
// =========================================================

export function calculateBmi(weightKg: number, heightCm: number): number {
  if (!Number.isFinite(weightKg) || !Number.isFinite(heightCm) || weightKg <= 0 || heightCm <= 0) {
    return 0;
  }
  const heightM = heightCm / 100;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

export function classifyBmi(bmi: number): string {
  if (bmi <= 0) return 'N/A';
  if (bmi < 18.5) return 'Underweight';
  if (bmi < 25) return 'Normal';
  if (bmi < 30) return 'Overweight';
  return 'Obese';
}

export function evaluateCriticalVitals(vitals: {
  bpSystolic?: number;
  bpDiastolic?: number;
  temperatureC?: number;
  pulseBpm?: number;
  respiratoryRate?: number;
  spo2Percent?: number;
  bloodGlucoseMmol?: number;
}): string[] {
  const flags: string[] = [];
  if (vitals.bpSystolic && vitals.bpSystolic >= 180) {
    flags.push(`Hypertensive crisis (Sys BP ${vitals.bpSystolic} mmHg)`);
  } else if (vitals.bpSystolic && vitals.bpSystolic > 0 && vitals.bpSystolic < 90) {
    flags.push(`Hypotension (Sys BP ${vitals.bpSystolic} mmHg)`);
  }
  if (vitals.bpDiastolic && vitals.bpDiastolic >= 120) {
    flags.push(`Severe diastolic hypertension (${vitals.bpDiastolic} mmHg)`);
  }
  if (vitals.temperatureC && vitals.temperatureC >= 39.5) {
    flags.push(`High fever (${vitals.temperatureC}°C)`);
  } else if (vitals.temperatureC && vitals.temperatureC > 0 && vitals.temperatureC < 35.0) {
    flags.push(`Hypothermia (${vitals.temperatureC}°C)`);
  }
  if (vitals.spo2Percent && vitals.spo2Percent > 0 && vitals.spo2Percent < 92) {
    flags.push(`Low oxygen saturation (SpO2 ${vitals.spo2Percent}%)`);
  }
  if (vitals.pulseBpm && vitals.pulseBpm >= 130) {
    flags.push(`Severe tachycardia (${vitals.pulseBpm} bpm)`);
  } else if (vitals.pulseBpm && vitals.pulseBpm > 0 && vitals.pulseBpm < 45) {
    flags.push(`Severe bradycardia (${vitals.pulseBpm} bpm)`);
  }
  if (vitals.respiratoryRate && vitals.respiratoryRate >= 28) {
    flags.push(`Tachypnea (${vitals.respiratoryRate}/min)`);
  } else if (vitals.respiratoryRate && vitals.respiratoryRate > 0 && vitals.respiratoryRate < 10) {
    flags.push(`Bradypnea (${vitals.respiratoryRate}/min)`);
  }
  if (vitals.bloodGlucoseMmol && vitals.bloodGlucoseMmol > 0 && vitals.bloodGlucoseMmol < 3.5) {
    flags.push(`Hypoglycemia (${vitals.bloodGlucoseMmol} mmol/L)`);
  } else if (vitals.bloodGlucoseMmol && vitals.bloodGlucoseMmol >= 16.0) {
    flags.push(`Severe hyperglycemia (${vitals.bloodGlucoseMmol} mmol/L)`);
  }
  return flags;
}

// =========================================================
// 2. PHARMACY DISPENSING SAFETY (STRICT EXPIRY & STOCK LOCK)
// =========================================================

export interface DispenseSafetyResult {
  allowed: boolean;
  reason?: string;
  isExpired: boolean;
  daysToExpiry: number | null;
}

export function checkMedicineDispenseSafety(
  product: Pick<Product, 'name' | 'stockQuantity' | 'expiryDate' | 'batchNumber'>,
  requestedQty: number,
  todayIso: string = new Date().toISOString().slice(0, 10)
): DispenseSafetyResult {
  if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
    return { allowed: false, reason: 'Dispense quantity must be greater than 0.', isExpired: false, daysToExpiry: null };
  }

  let isExpired = false;
  let daysToExpiry: number | null = null;

  if (product.expiryDate && /^\d{4}-\d{2}-\d{2}/.test(product.expiryDate)) {
    const expStr = product.expiryDate.slice(0, 10);
    const expMs = Date.parse(`${expStr}T00:00:00Z`);
    const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(expMs) && Number.isFinite(todayMs)) {
      daysToExpiry = Math.floor((expMs - todayMs) / 86_400_000);
      if (daysToExpiry < 0) {
        isExpired = true;
      }
    }
  }

  if (isExpired) {
    return {
      allowed: false,
      isExpired: true,
      daysToExpiry,
      reason: `DISPENSING BLOCKED: "${product.name}"${product.batchNumber ? ` (Batch ${product.batchNumber})` : ''} expired on ${product.expiryDate}. Expired medicine cannot be dispensed.`,
    };
  }

  if ((product.stockQuantity || 0) < requestedQty) {
    return {
      allowed: false,
      isExpired: false,
      daysToExpiry,
      reason: `INSUFFICIENT STOCK: "${product.name}" has only ${product.stockQuantity || 0} in stock (requested ${requestedQty}).`,
    };
  }

  return { allowed: true, isExpired: false, daysToExpiry };
}

// =========================================================
// 3. DUPLICATE PATIENT DETECTION (WARNING ONLY — NEVER AUTO-MERGES)
// =========================================================

export interface DuplicatePatientMatch {
  patient: PatientRecord;
  matchReasons: string[];
}

export function detectPotentialDuplicatePatients(
  candidate: { fullName: string; phone: string; dateOfBirth: string },
  existingPatients: PatientRecord[]
): DuplicatePatientMatch[] {
  const normName = candidate.fullName.trim().toLowerCase().replace(/\s+/g, ' ');
  const normPhone = candidate.phone.replace(/[^0-9]/g, '').slice(-9);
  const normDob = candidate.dateOfBirth.trim();

  const matches: DuplicatePatientMatch[] = [];
  for (const p of existingPatients) {
    const reasons: string[] = [];
    const pPhone = (p.phone || '').replace(/[^0-9]/g, '').slice(-9);
    const pName = (p.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');

    if (normPhone.length >= 9 && pPhone === normPhone) {
      reasons.push('Same phone number');
    }
    if (normName.length >= 3 && pName === normName) {
      reasons.push('Identical full name');
    } else if (
      normName.length >= 4 &&
      normDob &&
      p.dateOfBirth === normDob &&
      (pName.includes(normName.split(' ')[0]) || normName.includes(pName.split(' ')[0]))
    ) {
      reasons.push('Similar name & same date of birth');
    }
    if (reasons.length > 0) {
      matches.push({ patient: p, matchReasons: reasons });
    }
  }
  return matches.slice(0, 5);
}

// =========================================================
// 4. HOSPITAL BED OCCUPANCY LOCK & SEPARATE DISCHARGE VALIDATION
// =========================================================

export function canAssignBedToAdmission(
  bed: Pick<HospitalBed, 'status' | 'currentAdmissionId' | 'bedNumber'>,
  admissionId: string = ''
): { allowed: boolean; reason?: string } {
  if (bed.status === 'occupied' && bed.currentAdmissionId && bed.currentAdmissionId !== admissionId) {
    return {
      allowed: false,
      reason: `Bed ${bed.bedNumber} is already occupied by another active inpatient admission.`,
    };
  }
  if (bed.status === 'maintenance' || bed.status === 'cleaning') {
    return {
      allowed: false,
      reason: `Bed ${bed.bedNumber} is currently marked as ${bed.status} and cannot accept a patient.`,
    };
  }
  return { allowed: true };
}

export function evaluateDischargeReadiness(
  admission: Pick<InpatientAdmission, 'clinicalDischargeAuthorized' | 'financialCleared' | 'balanceDue'>
): {
  canCompleteFinalDischarge: boolean;
  readyForFinalRelease: boolean;
  blockers: string[];
  clinicalStatus: 'Authorized' | 'Pending Doctor Authorization';
  financialStatus: 'Cleared' | 'Pending Clearance';
} {
  const blockers: string[] = [];
  if (!admission.clinicalDischargeAuthorized) {
    blockers.push('Pending Doctor Clinical Discharge Authorization');
  }
  if (!admission.financialCleared) {
    blockers.push(
      admission.balanceDue > 0
        ? `Pending Financial Clearance (Balance due: ${admission.balanceDue.toLocaleString()})`
        : 'Pending Billing / Cashier Financial Clearance'
    );
  }
  const ready = Boolean(admission.clinicalDischargeAuthorized && admission.financialCleared);
  return {
    canCompleteFinalDischarge: ready,
    readyForFinalRelease: ready,
    blockers,
    clinicalStatus: admission.clinicalDischargeAuthorized ? 'Authorized' : 'Pending Doctor Authorization',
    financialStatus: admission.financialCleared ? 'Cleared' : 'Pending Clearance',
  };
}

// =========================================================
// 5. INSURANCE (NHIF & PRIVATE) 7-PART BILL SPLIT CALCULATOR
// =========================================================

export interface InsuranceSplitInputItem {
  description: string;
  category: string;
  amount: number;
  isCoveredByScheme: boolean;
}

export interface InsuranceBillSplit {
  totalServiceCost: number;
  insurerCoveredAmount: number;
  patientCopayment: number;
  nonCoveredCharges: number;
  patientTotalDue: number;
  patientTotalPayable: number;
  amountPaidByPatient: number;
  patientBalanceDue: number;
  amountClaimedFromInsurer: number;
  outstandingInsurerBalance: number;
  warning?: string;
}

export interface InsuranceSummarySplitInput {
  totalServiceCost: number;
  nonCoveredCharges: number;
  coveragePercent: number;
  verificationStatus: 'unverified' | 'verified' | 'expired' | 'rejected';
  amountPaidByPatient?: number;
  amountPaidByInsurer?: number;
  annualLimit?: number;
}

export function calculateInsuranceBillSplit(input: InsuranceSummarySplitInput): InsuranceBillSplit;
export function calculateInsuranceBillSplit(
  items: InsuranceSplitInputItem[],
  insurer: Pick<InsuranceProvider, 'defaultCoveragePercent' | 'defaultCopayPercent' | 'annualLimit' | 'excludedCategories'> | null,
  verificationStatus: 'unverified' | 'verified' | 'expired' | 'rejected',
  amountPaidByPatient?: number,
  amountPaidByInsurer?: number
): InsuranceBillSplit;
export function calculateInsuranceBillSplit(
  itemsOrSummary: InsuranceSplitInputItem[] | InsuranceSummarySplitInput,
  insurerArg: Pick<InsuranceProvider, 'defaultCoveragePercent' | 'defaultCopayPercent' | 'annualLimit' | 'excludedCategories'> | null = null,
  verificationStatusArg: 'unverified' | 'verified' | 'expired' | 'rejected' = 'unverified',
  amountPaidByPatientArg = 0,
  amountPaidByInsurerArg = 0
): InsuranceBillSplit {
  if (!Array.isArray(itemsOrSummary)) {
    const total = Math.max(0, Math.round(Number(itemsOrSummary.totalServiceCost) || 0));
    const nonCov = Math.min(total, Math.max(0, Math.round(Number(itemsOrSummary.nonCoveredCharges) || 0)));
    const coveredBase = Math.max(0, total - nonCov);
    const pct = Math.max(0, Math.min(100, Number(itemsOrSummary.coveragePercent) || 0));
    const paidPat = Math.max(0, Math.round(Number(itemsOrSummary.amountPaidByPatient) || 0));
    const paidIns = Math.max(0, Math.round(Number(itemsOrSummary.amountPaidByInsurer) || 0));
    const syntheticItems: InsuranceSplitInputItem[] = [];
    if (coveredBase > 0) {
      syntheticItems.push({ description: 'Eligible services', category: 'Eligible', amount: coveredBase, isCoveredByScheme: true });
    }
    if (nonCov > 0) {
      syntheticItems.push({ description: 'Non-covered charges', category: 'Excluded', amount: nonCov, isCoveredByScheme: false });
    }
    return calculateInsuranceBillSplit(
      syntheticItems,
      {
        defaultCoveragePercent: pct,
        defaultCopayPercent: 100 - pct,
        annualLimit: itemsOrSummary.annualLimit || 0,
        excludedCategories: [],
      },
      itemsOrSummary.verificationStatus,
      paidPat,
      paidIns
    );
  }

  const items = itemsOrSummary;
  const insurer = insurerArg;
  const verificationStatus = verificationStatusArg;
  const paidPatient = Math.max(0, Math.round(Number(amountPaidByPatientArg) || 0));
  const paidInsurer = Math.max(0, Math.round(Number(amountPaidByInsurerArg) || 0));

  const totalServiceCost = Math.round(
    items.reduce((acc, i) => acc + Math.max(0, Number(i.amount) || 0), 0)
  );

  // CRITICAL: Entering a membership number NEVER auto-waives charges unless verified & insurer configured!
  if (!insurer || verificationStatus !== 'verified') {
    const patientBalanceDue = Math.max(0, totalServiceCost - paidPatient);
    return {
      totalServiceCost,
      insurerCoveredAmount: 0,
      patientCopayment: 0,
      nonCoveredCharges: totalServiceCost,
      patientTotalDue: totalServiceCost,
      patientTotalPayable: patientBalanceDue,
      amountPaidByPatient: paidPatient,
      patientBalanceDue,
      amountClaimedFromInsurer: 0,
      outstandingInsurerBalance: 0,
      warning:
        !insurer
          ? 'Select a configured insurance scheme to calculate coverage.'
          : `Insurance membership status is "${verificationStatus}". Charges remain patient-payable until verified.`,
    };
  }

  const excluded = new Set((insurer.excludedCategories || []).map((c) => c.toLowerCase()));
  let eligibleTotal = 0;
  let nonCoveredCharges = 0;

  for (const item of items) {
    const amt = Math.max(0, Number(item.amount) || 0);
    if (!item.isCoveredByScheme || excluded.has(item.category.toLowerCase())) {
      nonCoveredCharges += amt;
    } else {
      eligibleTotal += amt;
    }
  }

  const coveragePct = Math.max(0, Math.min(100, Number(insurer.defaultCoveragePercent) || 0));
  let insurerCoveredAmount = Math.round((eligibleTotal * coveragePct) / 100);
  if (insurer.annualLimit > 0 && insurerCoveredAmount > insurer.annualLimit) {
    const overflow = insurerCoveredAmount - insurer.annualLimit;
    insurerCoveredAmount = insurer.annualLimit;
    nonCoveredCharges += overflow;
  }

  const patientCopayment = Math.max(0, Math.round(eligibleTotal - insurerCoveredAmount));
  const totalPatientResponsibility = patientCopayment + Math.round(nonCoveredCharges);
  const patientBalanceDue = Math.max(0, totalPatientResponsibility - paidPatient);
  const amountClaimedFromInsurer = insurerCoveredAmount;
  const outstandingInsurerBalance = Math.max(0, amountClaimedFromInsurer - paidInsurer);

  return {
    totalServiceCost,
    insurerCoveredAmount,
    patientCopayment,
    nonCoveredCharges: Math.round(nonCoveredCharges),
    patientTotalDue: totalPatientResponsibility,
    patientTotalPayable: patientBalanceDue,
    amountPaidByPatient: paidPatient,
    patientBalanceDue,
    amountClaimedFromInsurer,
    outstandingInsurerBalance,
  };
}

// =========================================================
// 6. CLINICAL SMS PRIVACY GUARD
// =========================================================

const SENSITIVE_CLINICAL_TERMS = [
  'hiv',
  'aids',
  'positive',
  'syphilis',
  'gonorrhea',
  'tuberculosis',
  'cancer',
  'diagnosis',
  'biopsy',
  'hepatitis',
  'sti',
  'pregnancy test',
];

export function checkSmsClinicalPrivacy(message: string): { safe: boolean; flaggedTerms: string[] } {
  const lower = message.toLowerCase();
  const flagged = SENSITIVE_CLINICAL_TERMS.filter((t) => lower.includes(t));
  return { safe: flagged.length === 0, flaggedTerms: flagged };
}
