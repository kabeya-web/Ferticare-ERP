import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { clampNonNeg, clampStr, generateSafeId, todayIsoDate } from './format';
import { stripUndefinedDeep } from './firestoreSanitizer';
import {
  calculateBmi,
  calculateInsuranceBillSplit,
  canAssignBedToAdmission,
  checkMedicineDispenseSafety,
  evaluateCriticalVitals,
} from './healthcareEngines';
import type {
  AppointmentQueueItem,
  AppointmentStatus,
  ClinicalAmendment,
  ClinicalConsultation,
  DentalRecord,
  DentalToothEntry,
  HospitalBed,
  HospitalWard,
  InpatientAdmission,
  InpatientChargeItem,
  InsuranceClaim,
  InsuranceClaimStatus,
  InsuranceProvider,
  LabOrder,
  LabOrderStatus,
  LabTestDefinition,
  MedicalServiceItem,
  NursingCareNote,
  PatientAccessLog,
  PatientRecord,
  PharmacyPurchaseOrder,
  PrescriptionItem,
  PrescriptionModificationLog,
  PrescriptionRecord,
  Product,
  RadiologyOrder,
  RadiologyStatus,
  TriageVitalsRecord,
} from '../types/erp';

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('You must be signed in to perform this action.');
  return uid;
}

function actorEmail(): string {
  return auth.currentUser?.email || '';
}

function actorName(): string {
  return auth.currentUser?.displayName || auth.currentUser?.email || 'Staff';
}

// =========================================================
// 1. MASTER PATIENT REGISTRY & ACCESS LOGGING
// =========================================================

export async function logPatientAccess(
  tenantId: string,
  patientId: string,
  patientName: string,
  action: PatientAccessLog['action'],
  details: string,
  actorRole = 'staff'
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !tenantId || !patientId) return;
  const id = generateSafeId('pal');
  const path = `tenants/${tenantId}/patientAccessLogs/${id}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'patientAccessLogs', id), {
      tenantId,
      patientId,
      patientName: clampStr(patientName, 140) || 'Patient',
      actorUid: uid,
      actorEmail: clampStr(actorEmail(), 200),
      actorRole: clampStr(actorRole, 60) || 'staff',
      action,
      details: clampStr(details, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Patient access log skipped:', path, err);
  }
}

export async function listPatients(tenantId: string): Promise<PatientRecord[]> {
  const path = `tenants/${tenantId}/patients`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'patients'), orderBy('createdAt', 'desc'), limit(300))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PatientRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function createPatient(
  tenantId: string,
  input: {
    fullName: string;
    photoUrl?: string;
    dateOfBirth: string;
    sex: PatientRecord['sex'];
    phone: string;
    altPhone?: string;
    email?: string;
    address: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    nextOfKinName?: string;
    nextOfKinRelation?: string;
    bloodGroup?: string;
    allergies: string;
    chronicConditions: string;
    medicalHistory: string;
    insurerId?: string;
    insurerName?: string;
    insuranceMembershipNo?: string;
    insuranceMemberType?: 'principal' | 'dependant';
    insuranceValidUntil?: string;
    insuranceCoverageCategory?: string;
    insuranceVerificationStatus?: 'unverified' | 'verified' | 'expired' | 'rejected';
    linkedUserUid?: string;
  },
  existingCount = 0
): Promise<PatientRecord> {
  const uid = requireUid();
  const id = generateSafeId('pat');
  const year = new Date().getFullYear();
  const patientNumber = `PAT-${year}-${String(existingCount + 1).padStart(4, '0')}`;
  const path = `tenants/${tenantId}/patients/${id}`;
  const payload: Record<string, unknown> = {
    tenantId,
    patientNumber,
    fullName: clampStr(input.fullName, 140),
    photoUrl: clampStr(input.photoUrl || '', 120000),
    dateOfBirth: clampStr(input.dateOfBirth, 32),
    sex: input.sex,
    phone: clampStr(input.phone, 40),
    altPhone: clampStr(input.altPhone || '', 40),
    email: clampStr(input.email || '', 200),
    address: clampStr(input.address, 240),
    emergencyContactName: clampStr(input.emergencyContactName, 120),
    emergencyContactPhone: clampStr(input.emergencyContactPhone, 40),
    nextOfKinName: clampStr(input.nextOfKinName || '', 120),
    nextOfKinRelation: clampStr(input.nextOfKinRelation || '', 60),
    bloodGroup: clampStr(input.bloodGroup || '', 16),
    allergies: clampStr(input.allergies, 600),
    chronicConditions: clampStr(input.chronicConditions, 600),
    medicalHistory: clampStr(input.medicalHistory, 1200),
    insurerId: input.insurerId || '',
    insurerName: clampStr(input.insurerName || '', 120),
    insuranceMembershipNo: clampStr(input.insuranceMembershipNo || '', 80),
    insuranceMemberType: input.insuranceMemberType || 'principal',
    insuranceValidUntil: clampStr(input.insuranceValidUntil || '', 32),
    insuranceCoverageCategory: clampStr(input.insuranceCoverageCategory || '', 80),
    insuranceVerificationStatus: input.insuranceVerificationStatus || 'unverified',
    linkedUserUid: input.linkedUserUid || '',
    registrationDate: todayIsoDate(),
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'patients', id), payload);
    await logPatientAccess(tenantId, id, input.fullName, 'CREATE_PATIENT', `Registered ${patientNumber}`);
    return { id, ...(payload as Omit<PatientRecord, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

export async function updatePatient(
  tenantId: string,
  patientId: string,
  patch: Partial<
    Pick<
      PatientRecord,
      | 'fullName'
      | 'photoUrl'
      | 'dateOfBirth'
      | 'sex'
      | 'phone'
      | 'altPhone'
      | 'email'
      | 'address'
      | 'emergencyContactName'
      | 'emergencyContactPhone'
      | 'nextOfKinName'
      | 'nextOfKinRelation'
      | 'bloodGroup'
      | 'allergies'
      | 'chronicConditions'
      | 'medicalHistory'
      | 'insurerId'
      | 'insurerName'
      | 'insuranceMembershipNo'
      | 'insuranceMemberType'
      | 'insuranceValidUntil'
      | 'insuranceCoverageCategory'
      | 'insuranceVerificationStatus'
      | 'linkedUserUid'
    >
  >
): Promise<void> {
  const path = `tenants/${tenantId}/patients/${patientId}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.fullName !== undefined) clean.fullName = clampStr(patch.fullName, 140);
    if (patch.photoUrl !== undefined) clean.photoUrl = clampStr(patch.photoUrl, 120000);
    if (patch.dateOfBirth !== undefined) clean.dateOfBirth = clampStr(patch.dateOfBirth, 32);
    if (patch.sex !== undefined) clean.sex = patch.sex;
    if (patch.phone !== undefined) clean.phone = clampStr(patch.phone, 40);
    if (patch.altPhone !== undefined) clean.altPhone = clampStr(patch.altPhone, 40);
    if (patch.email !== undefined) clean.email = clampStr(patch.email, 200);
    if (patch.address !== undefined) clean.address = clampStr(patch.address, 240);
    if (patch.emergencyContactName !== undefined) clean.emergencyContactName = clampStr(patch.emergencyContactName, 120);
    if (patch.emergencyContactPhone !== undefined) clean.emergencyContactPhone = clampStr(patch.emergencyContactPhone, 40);
    if (patch.nextOfKinName !== undefined) clean.nextOfKinName = clampStr(patch.nextOfKinName, 120);
    if (patch.nextOfKinRelation !== undefined) clean.nextOfKinRelation = clampStr(patch.nextOfKinRelation, 60);
    if (patch.bloodGroup !== undefined) clean.bloodGroup = clampStr(patch.bloodGroup, 16);
    if (patch.allergies !== undefined) clean.allergies = clampStr(patch.allergies, 600);
    if (patch.chronicConditions !== undefined) clean.chronicConditions = clampStr(patch.chronicConditions, 600);
    if (patch.medicalHistory !== undefined) clean.medicalHistory = clampStr(patch.medicalHistory, 1200);
    if (patch.insurerId !== undefined) clean.insurerId = patch.insurerId;
    if (patch.insurerName !== undefined) clean.insurerName = clampStr(patch.insurerName, 120);
    if (patch.insuranceMembershipNo !== undefined) clean.insuranceMembershipNo = clampStr(patch.insuranceMembershipNo, 80);
    if (patch.insuranceMemberType !== undefined) clean.insuranceMemberType = patch.insuranceMemberType;
    if (patch.insuranceValidUntil !== undefined) clean.insuranceValidUntil = clampStr(patch.insuranceValidUntil, 32);
    if (patch.insuranceCoverageCategory !== undefined) clean.insuranceCoverageCategory = clampStr(patch.insuranceCoverageCategory, 80);
    if (patch.insuranceVerificationStatus !== undefined) clean.insuranceVerificationStatus = patch.insuranceVerificationStatus;
    if (patch.linkedUserUid !== undefined) clean.linkedUserUid = patch.linkedUserUid;

    await updateDoc(doc(db, 'tenants', tenantId, 'patients', patientId), clean);
    await logPatientAccess(tenantId, patientId, patch.fullName || 'Patient', 'UPDATE_PATIENT', 'Updated patient demographics/insurance');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// 2. APPOINTMENTS & LIVE OUTPATIENT QUEUE
// =========================================================

export async function listAppointments(tenantId: string): Promise<AppointmentQueueItem[]> {
  const path = `tenants/${tenantId}/appointments`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'appointments'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppointmentQueueItem, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function createAppointment(
  tenantId: string,
  input: {
    patient: PatientRecord;
    department: string;
    doctorUid?: string;
    doctorName?: string;
    visitType: AppointmentQueueItem['visitType'];
    appointmentDate: string;
    appointmentTime: string;
    reason: string;
    priority: AppointmentQueueItem['priority'];
  },
  todayQueueCount = 0
): Promise<AppointmentQueueItem> {
  const uid = requireUid();
  const id = generateSafeId('apt');
  const queueNumber = `Q-${String(todayQueueCount + 1).padStart(3, '0')}`;
  const status: AppointmentStatus = input.visitType === 'walk_in' || input.visitType === 'emergency' ? 'waiting' : 'scheduled';
  const payload: Record<string, unknown> = {
    tenantId,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    patientPhone: clampStr(input.patient.phone, 40),
    linkedPatientUid: input.patient.linkedUserUid || '',
    department: clampStr(input.department, 80),
    doctorUid: input.doctorUid || '',
    doctorName: clampStr(input.doctorName || '', 120),
    visitType: input.visitType,
    queueNumber,
    appointmentDate: clampStr(input.appointmentDate || todayIsoDate(), 32),
    appointmentTime: clampStr(input.appointmentTime || '09:00', 32),
    reason: clampStr(input.reason, 400),
    status,
    priority: input.priority,
    smsReminderSent: false,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const path = `tenants/${tenantId}/appointments/${id}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'appointments', id), payload);
    return { id, ...(payload as Omit<AppointmentQueueItem, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

export async function updateAppointmentStatus(
  tenantId: string,
  appointmentId: string,
  patch: Partial<Pick<AppointmentQueueItem, 'status' | 'doctorUid' | 'doctorName' | 'appointmentDate' | 'appointmentTime' | 'priority' | 'smsReminderSent'>>
): Promise<void> {
  const path = `tenants/${tenantId}/appointments/${appointmentId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'appointments', appointmentId), {
      ...stripUndefinedDeep(patch),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// 3. NURSING TRIAGE & VITALS (APPEND-ONLY)
// =========================================================

export async function listTriageRecords(tenantId: string): Promise<TriageVitalsRecord[]> {
  const path = `tenants/${tenantId}/triageRecords`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'triageRecords'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TriageVitalsRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function recordTriageVitals(
  tenantId: string,
  input: {
    patientId: string;
    patientName: string;
    appointmentId?: string;
    weightKg: number;
    heightCm: number;
    bpSystolic: number;
    bpDiastolic: number;
    temperatureC: number;
    pulseBpm: number;
    respiratoryRate: number;
    spo2Percent: number;
    bloodGlucoseMmol?: number;
    chiefComplaints: string;
    allergiesVerified: string;
    notes: string;
  }
): Promise<TriageVitalsRecord> {
  const uid = requireUid();
  const id = generateSafeId('trg');
  const bmi = calculateBmi(input.weightKg, input.heightCm);
  const criticalFlags = evaluateCriticalVitals({
    bpSystolic: input.bpSystolic,
    bpDiastolic: input.bpDiastolic,
    temperatureC: input.temperatureC,
    pulseBpm: input.pulseBpm,
    respiratoryRate: input.respiratoryRate,
    spo2Percent: input.spo2Percent,
    bloodGlucoseMmol: input.bloodGlucoseMmol,
  });
  const payload: Record<string, unknown> = {
    tenantId,
    patientId: input.patientId,
    patientName: clampStr(input.patientName, 140),
    appointmentId: input.appointmentId || '',
    weightKg: clampNonNeg(input.weightKg),
    heightCm: clampNonNeg(input.heightCm),
    bmi: clampNonNeg(bmi),
    bpSystolic: clampNonNeg(input.bpSystolic),
    bpDiastolic: clampNonNeg(input.bpDiastolic),
    temperatureC: clampNonNeg(input.temperatureC),
    pulseBpm: clampNonNeg(input.pulseBpm),
    respiratoryRate: clampNonNeg(input.respiratoryRate),
    spo2Percent: clampNonNeg(input.spo2Percent),
    bloodGlucoseMmol: clampNonNeg(input.bloodGlucoseMmol || 0),
    chiefComplaints: clampStr(input.chiefComplaints, 600),
    allergiesVerified: clampStr(input.allergiesVerified, 400),
    criticalFlags,
    notes: clampStr(input.notes, 800),
    recordedByUid: uid,
    recordedByName: clampStr(actorName(), 120),
    recordedAtIso: new Date().toISOString(),
    createdAt: serverTimestamp(),
  };
  const path = `tenants/${tenantId}/triageRecords/${id}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'triageRecords', id), payload);
    if (input.appointmentId) {
      await updateAppointmentStatus(tenantId, input.appointmentId, { status: 'triaged' });
    }
    return { id, ...(payload as Omit<TriageVitalsRecord, 'id'>), createdAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

// =========================================================
// 4. DOCTOR CONSULTATIONS (IMMUTABLE ONCE FINALIZED + AUDITED AMENDMENTS)
// =========================================================

export async function listConsultations(tenantId: string): Promise<ClinicalConsultation[]> {
  const path = `tenants/${tenantId}/consultations`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'consultations'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClinicalConsultation, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function createConsultation(
  tenantId: string,
  input: {
    patient: PatientRecord;
    appointmentId?: string;
    triageId?: string;
    department: string;
    chiefComplaint: string;
    historyOfPresentIllness: string;
    examinationFindings: string;
    diagnosis: string;
    icdCode?: string;
    treatmentPlan: string;
    followUpDate?: string;
    referralNotes?: string;
    referredTo?: string;
    consultationFee: number;
    finalizeNow: boolean;
  }
): Promise<ClinicalConsultation> {
  const uid = requireUid();
  const id = generateSafeId('con');
  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    tenantId,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    appointmentId: input.appointmentId || '',
    triageId: input.triageId || '',
    department: clampStr(input.department || 'General Consultation', 80),
    doctorUid: uid,
    doctorName: clampStr(actorName(), 120),
    chiefComplaint: clampStr(input.chiefComplaint, 600),
    historyOfPresentIllness: clampStr(input.historyOfPresentIllness, 2000),
    examinationFindings: clampStr(input.examinationFindings, 2000),
    diagnosis: clampStr(input.diagnosis, 600),
    icdCode: clampStr(input.icdCode || '', 40),
    treatmentPlan: clampStr(input.treatmentPlan, 2000),
    followUpDate: clampStr(input.followUpDate || '', 32),
    referralNotes: clampStr(input.referralNotes || '', 1000),
    referredTo: clampStr(input.referredTo || '', 160),
    status: input.finalizeNow ? 'finalized' : 'draft',
    finalizedAtIso: input.finalizeNow ? nowIso : '',
    amendments: [],
    consultationFee: clampNonNeg(input.consultationFee),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const path = `tenants/${tenantId}/consultations/${id}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'consultations', id), payload);
    if (input.appointmentId) {
      await updateAppointmentStatus(tenantId, input.appointmentId, {
        status: input.finalizeNow ? 'completed' : 'in_consultation',
      });
    }
    await logPatientAccess(
      tenantId,
      input.patient.id,
      input.patient.fullName,
      'CREATE_CONSULTATION',
      `${input.finalizeNow ? 'Finalized' : 'Drafted'} consultation note`
    );
    return { id, ...(payload as Omit<ClinicalConsultation, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

export async function finalizeDraftConsultation(
  tenantId: string,
  consultationId: string,
  patch: Partial<
    Pick<
      ClinicalConsultation,
      | 'chiefComplaint'
      | 'historyOfPresentIllness'
      | 'examinationFindings'
      | 'diagnosis'
      | 'icdCode'
      | 'treatmentPlan'
      | 'followUpDate'
      | 'referralNotes'
      | 'referredTo'
      | 'consultationFee'
    >
  >,
  finalizeNow: boolean
): Promise<void> {
  const path = `tenants/${tenantId}/consultations/${consultationId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'consultations', consultationId), {
      ...stripUndefinedDeep(patch),
      status: finalizeNow ? 'finalized' : 'draft',
      finalizedAtIso: finalizeNow ? new Date().toISOString() : '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function amendFinalizedConsultation(
  tenantId: string,
  consultation: ClinicalConsultation,
  reason: string,
  note: string
): Promise<void> {
  const uid = requireUid();
  if (!reason.trim() || !note.trim()) {
    throw new Error('Both amendment reason and clinical addendum note are required.');
  }
  const newAmendment: ClinicalAmendment = {
    amendedAtIso: new Date().toISOString(),
    amendedByUid: uid,
    amendedByName: clampStr(actorName(), 120),
    reason: clampStr(reason, 240),
    note: clampStr(note, 1000),
  };
  const path = `tenants/${tenantId}/consultations/${consultation.id}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'consultations', consultation.id), {
      amendments: [...(consultation.amendments || []), newAmendment],
      updatedAt: serverTimestamp(),
    });
    await logPatientAccess(
      tenantId,
      consultation.patientId,
      consultation.patientName,
      'AMEND_CONSULTATION',
      `Audited amendment: ${reason.trim()}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// =========================================================
// 5. PRESCRIPTIONS & ATOMIC PHARMACY DISPENSING (EXPIRED/0-STOCK BLOCKED)
// =========================================================

export async function listPrescriptions(tenantId: string): Promise<PrescriptionRecord[]> {
  const path = `tenants/${tenantId}/prescriptions`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'prescriptions'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PrescriptionRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function createPrescription(
  tenantId: string,
  input: {
    patient: PatientRecord;
    consultationId?: string;
    department: string;
    items: PrescriptionItem[];
    notes: string;
  },
  existingCount = 0
): Promise<PrescriptionRecord> {
  const uid = requireUid();
  const id = generateSafeId('rx');
  const prescriptionNumber = `RX-${new Date().getFullYear()}-${String(existingCount + 1).padStart(4, '0')}`;
  const totalAmount = input.items.reduce((sum, item) => sum + clampNonNeg(item.quantityPrescribed) * clampNonNeg(item.unitPrice), 0);
  const payload: Record<string, unknown> = {
    tenantId,
    prescriptionNumber,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    patientPhone: clampStr(input.patient.phone, 40),
    linkedPatientUid: input.patient.linkedUserUid || '',
    consultationId: input.consultationId || '',
    prescribedByUid: uid,
    prescribedByName: clampStr(actorName(), 120),
    department: clampStr(input.department || 'Outpatient', 80),
    items: input.items,
    status: 'pending',
    dispensedByUid: '',
    dispensedByName: '',
    dispensedAtIso: '',
    linkedSaleId: '',
    totalAmount: clampNonNeg(totalAmount),
    notes: clampStr(input.notes, 800),
    modifications: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const path = `tenants/${tenantId}/prescriptions/${id}`;
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'prescriptions', id), payload);
    return { id, ...(payload as Omit<PrescriptionRecord, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

export async function modifyPrescriptionWithReason(
  tenantId: string,
  prescription: PrescriptionRecord,
  updatedItems: PrescriptionItem[],
  reason: string
): Promise<void> {
  const uid = requireUid();
  if (!reason.trim()) {
    throw new Error('Pharmacist modification reason is mandatory for clinical audit compliance.');
  }
  const logEntry: PrescriptionModificationLog = {
    modifiedAtIso: new Date().toISOString(),
    modifiedByUid: uid,
    modifiedByName: clampStr(actorName(), 120),
    reason: clampStr(reason, 240),
    summary: clampStr(
      updatedItems.map((i) => `${i.medicineName} (${i.quantityPrescribed})`).join(', '),
      300
    ),
  };
  const totalAmount = updatedItems.reduce(
    (sum, item) => sum + clampNonNeg(item.quantityPrescribed) * clampNonNeg(item.unitPrice),
    0
  );
  const path = `tenants/${tenantId}/prescriptions/${prescription.id}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'prescriptions', prescription.id), {
      items: updatedItems,
      totalAmount,
      modifications: [...(prescription.modifications || []), logEntry],
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function verifyPrescription(tenantId: string, prescriptionId: string): Promise<void> {
  const path = `tenants/${tenantId}/prescriptions/${prescriptionId}`;
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'prescriptions', prescriptionId), {
      status: 'verified',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Atomically dispenses a prescription (partial or full), enforcing strict block on expired or 0-stock batches,
 * deducting product stock, and logging append-only stockMovements.
 */
export async function dispensePrescriptionAtomic(
  tenantId: string,
  prescription: PrescriptionRecord,
  dispenseQuantities: Record<number, number>
): Promise<{ status: PrescriptionRecord['status']; dispensedUnits: number }> {
  const uid = requireUid();
  const staff = clampStr(actorName(), 120);
  const rxRef = doc(db, 'tenants', tenantId, 'prescriptions', prescription.id);

  let finalStatus: PrescriptionRecord['status'] = prescription.status;
  let totalDispensedNow = 0;

  try {
    await runTransaction(db, async (tx) => {
      const rxSnap = await tx.get(rxRef);
      if (!rxSnap.exists()) throw new Error('Prescription no longer exists.');
      const currentRx = rxSnap.data() as PrescriptionRecord;
      if (currentRx.status === 'cancelled' || currentRx.status === 'dispensed') {
        throw new Error(`Prescription is already ${currentRx.status}.`);
      }

      // 1. Read all involved products first (Firestore transaction requirement: reads before writes)
      const productDocs: Array<{
        index: number;
        qtyToDispense: number;
        prodRef: ReturnType<typeof doc>;
        product: Product;
      }> = [];

      for (let i = 0; i < currentRx.items.length; i++) {
        const item = currentRx.items[i];
        const qtyNow = Math.max(0, Math.floor(dispenseQuantities[i] || 0));
        if (qtyNow <= 0) continue;
        const remaining = Math.max(0, item.quantityPrescribed - item.quantityDispensed);
        if (qtyNow > remaining) {
          throw new Error(`Cannot dispense ${qtyNow} of ${item.medicineName}; only ${remaining} remaining.`);
        }
        if (item.productId) {
          const prodRef = doc(db, 'tenants', tenantId, 'products', item.productId);
          const prodSnap = await tx.get(prodRef);
          if (!prodSnap.exists()) {
            throw new Error(`Product "${item.medicineName}" was not found in pharmacy inventory.`);
          }
          const prod = { id: prodSnap.id, ...(prodSnap.data() as Omit<Product, 'id'>) };
          const safety = checkMedicineDispenseSafety(prod, qtyNow);
          if (!safety.allowed) {
            throw new Error(safety.reason || `Dispensing blocked for ${prod.name}.`);
          }
          productDocs.push({ index: i, qtyToDispense: qtyNow, prodRef, product: prod });
        }
      }

      // 2. Build updated prescription items & compute partial vs full status
      const nextItems: PrescriptionItem[] = currentRx.items.map((item, idx) => {
        const qtyNow = Math.max(0, Math.floor(dispenseQuantities[idx] || 0));
        totalDispensedNow += qtyNow;
        const matched = productDocs.find((p) => p.index === idx);
        return {
          ...item,
          quantityDispensed: item.quantityDispensed + qtyNow,
          batchNumber: matched?.product.batchNumber || item.batchNumber || '',
          expiryDate: matched?.product.expiryDate || item.expiryDate || '',
        };
      });

      if (totalDispensedNow <= 0) {
        throw new Error('Enter at least 1 unit to dispense.');
      }

      const allComplete = nextItems.every((i) => i.quantityDispensed >= i.quantityPrescribed);
      finalStatus = allComplete ? 'dispensed' : 'partially_dispensed';

      // 3. Apply stock deductions + stockMovement logs
      for (const entry of productDocs) {
        const prevStock = entry.product.stockQuantity;
        const nextStock = Math.max(0, prevStock - entry.qtyToDispense);
        tx.update(entry.prodRef, {
          stockQuantity: nextStock,
          updatedAt: serverTimestamp(),
        });
        const movId = generateSafeId('mov');
        tx.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
          tenantId,
          productId: entry.product.id,
          productName: clampStr(entry.product.name, 160),
          type: 'out',
          quantityChange: -entry.qtyToDispense,
          previousStock: prevStock,
          newStock: nextStock,
          reason: clampStr(`Dispensed Rx ${currentRx.prescriptionNumber} (${currentRx.patientName})`, 240),
          performedBy: uid,
          performedByName: staff,
          createdAt: serverTimestamp(),
        });
      }

      // 4. Update prescription record
      tx.update(rxRef, {
        items: stripUndefinedDeep(nextItems),
        status: finalStatus,
        dispensedByUid: uid,
        dispensedByName: staff,
        dispensedAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    });

    await logPatientAccess(
      tenantId,
      prescription.patientId,
      prescription.patientName,
      'DISPENSE_RX',
      `Dispensed ${totalDispensedNow} units on ${prescription.prescriptionNumber} (${finalStatus})`
    );
    return { status: finalStatus, dispensedUnits: totalDispensedNow };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('permission-denied')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/prescriptions/${prescription.id}`);
    throw err;
  }
}

// =========================================================
// 6. PHARMACY PURCHASE ORDERS & GOODS RECEIVED
// =========================================================

export async function listPharmacyPurchaseOrders(tenantId: string): Promise<PharmacyPurchaseOrder[]> {
  const path = `tenants/${tenantId}/purchaseOrders`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'purchaseOrders'), orderBy('createdAt', 'desc'), limit(150))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PharmacyPurchaseOrder, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function createPharmacyPurchaseOrder(
  tenantId: string,
  input: {
    supplierId: string;
    supplierName: string;
    expectedDate: string;
    items: PharmacyPurchaseOrder['items'];
    notes: string;
  },
  existingCount = 0
): Promise<PharmacyPurchaseOrder> {
  const uid = requireUid();
  const id = generateSafeId('po');
  const poNumber = `PO-${new Date().getFullYear()}-${String(existingCount + 1).padStart(4, '0')}`;
  const totalAmount = input.items.reduce((sum, i) => sum + clampNonNeg(i.totalCost), 0);
  const payload: Record<string, unknown> = {
    tenantId,
    poNumber,
    supplierId: input.supplierId || '',
    supplierName: clampStr(input.supplierName, 120),
    orderDate: todayIsoDate(),
    expectedDate: clampStr(input.expectedDate, 32),
    receivedDate: '',
    status: 'ordered',
    items: input.items,
    totalAmount,
    notes: clampStr(input.notes, 600),
    createdByUid: uid,
    createdByName: clampStr(actorName(), 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'purchaseOrders', id), payload);
    return { id, ...(payload as Omit<PharmacyPurchaseOrder, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/purchaseOrders/${id}`);
    throw err;
  }
}

export async function receivePharmacyPurchaseOrder(
  tenantId: string,
  po: PharmacyPurchaseOrder,
  products: Product[]
): Promise<void> {
  const uid = requireUid();
  const staff = clampStr(actorName(), 120);
  const batch = writeBatch(db);
  const prodMap = new Map(products.map((p) => [p.id, p]));

  const updatedItems = po.items.map((item) => {
    const qtyToAdd = Math.max(0, item.qtyOrdered - item.qtyReceived);
    const existingProd = item.productId ? prodMap.get(item.productId) : undefined;
    if (existingProd && qtyToAdd > 0) {
      const nextStock = existingProd.stockQuantity + qtyToAdd;
      batch.update(doc(db, 'tenants', tenantId, 'products', existingProd.id), {
        stockQuantity: nextStock,
        ...(item.batchNumber ? { batchNumber: clampStr(item.batchNumber, 80) } : {}),
        ...(item.expiryDate ? { expiryDate: clampStr(item.expiryDate, 32) } : {}),
        ...(po.supplierName ? { supplierName: clampStr(po.supplierName, 120) } : {}),
        updatedAt: serverTimestamp(),
      });
      const movId = generateSafeId('mov');
      batch.set(doc(db, 'tenants', tenantId, 'stockMovements', movId), {
        tenantId,
        productId: existingProd.id,
        productName: clampStr(existingProd.name, 160),
        type: 'in',
        quantityChange: qtyToAdd,
        previousStock: existingProd.stockQuantity,
        newStock: nextStock,
        reason: clampStr(`Goods Received ${po.poNumber} (Batch ${item.batchNumber || 'N/A'})`, 240),
        performedBy: uid,
        performedByName: staff,
        createdAt: serverTimestamp(),
      });
    }
    return { ...item, qtyReceived: item.qtyOrdered };
  });

  batch.update(doc(db, 'tenants', tenantId, 'purchaseOrders', po.id), {
    items: stripUndefinedDeep(updatedItems),
    status: 'received',
    receivedDate: todayIsoDate(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/purchaseOrders/${po.id}`);
  }
}

// =========================================================
// 7. LABORATORY CATALOGUE & 10-STEP WORKFLOW
// =========================================================

export async function listLabTests(tenantId: string): Promise<LabTestDefinition[]> {
  try {
    const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'labTests'), orderBy('name', 'asc'), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LabTestDefinition, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/labTests`);
    return [];
  }
}

export async function saveLabTest(
  tenantId: string,
  input: Omit<LabTestDefinition, 'id' | 'tenantId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<void> {
  const uid = requireUid();
  const id = existingId || generateSafeId('lbt');
  try {
    if (existingId) {
      await updateDoc(doc(db, 'tenants', tenantId, 'labTests', id), {
        code: clampStr(input.code, 40),
        name: clampStr(input.name, 140),
        category: clampStr(input.category, 80),
        sampleType: clampStr(input.sampleType, 80),
        preparationInstructions: clampStr(input.preparationInstructions, 500),
        referenceRange: clampStr(input.referenceRange, 200),
        unit: clampStr(input.unit, 40),
        price: clampNonNeg(input.price),
        turnaroundHours: clampNonNeg(input.turnaroundHours),
        isActive: Boolean(input.isActive),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'tenants', tenantId, 'labTests', id), {
        tenantId,
        code: clampStr(input.code, 40),
        name: clampStr(input.name, 140),
        category: clampStr(input.category, 80),
        sampleType: clampStr(input.sampleType, 80),
        preparationInstructions: clampStr(input.preparationInstructions, 500),
        referenceRange: clampStr(input.referenceRange, 200),
        unit: clampStr(input.unit, 40),
        price: clampNonNeg(input.price),
        turnaroundHours: clampNonNeg(input.turnaroundHours),
        isActive: Boolean(input.isActive),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `tenants/${tenantId}/labTests/${id}`);
  }
}

export async function listLabOrders(tenantId: string): Promise<LabOrder[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'labOrders'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LabOrder, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/labOrders`);
    return [];
  }
}

export async function createLabOrder(
  tenantId: string,
  input: {
    patient: PatientRecord;
    consultationId?: string;
    test?: LabTestDefinition;
    customTestName?: string;
    customSampleType?: string;
    customPrice?: number;
    priority: LabOrder['priority'];
  },
  existingCount = 0
): Promise<LabOrder> {
  const uid = requireUid();
  const id = generateSafeId('lbo');
  const orderNumber = `LAB-${new Date().getFullYear()}-${String(existingCount + 1).padStart(4, '0')}`;
  const payload: Record<string, unknown> = {
    tenantId,
    orderNumber,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    linkedPatientUid: input.patient.linkedUserUid || '',
    consultationId: input.consultationId || '',
    testId: input.test?.id || '',
    testCode: clampStr(input.test?.code || 'CUSTOM', 40),
    testName: clampStr(input.test?.name || input.customTestName || 'Lab Investigation', 140),
    sampleType: clampStr(input.test?.sampleType || input.customSampleType || 'Blood', 80),
    referenceRange: clampStr(input.test?.referenceRange || '', 200),
    unit: clampStr(input.test?.unit || '', 40),
    price: clampNonNeg(input.test?.price ?? input.customPrice ?? 0),
    status: 'requested' as LabOrderStatus,
    priority: input.priority,
    requestedByUid: uid,
    requestedByName: clampStr(actorName(), 120),
    sampleCollectedBy: '',
    sampleCollectedAtIso: '',
    rejectionReason: '',
    resultValue: '',
    resultInterpretation: '',
    isCriticalResult: false,
    enteredByUid: '',
    enteredByName: '',
    enteredAtIso: '',
    verifiedByUid: '',
    verifiedByName: '',
    verifiedAtIso: '',
    billingStatus: 'unbilled',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'labOrders', id), payload);
    return { id, ...(payload as Omit<LabOrder, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/labOrders/${id}`);
    throw err;
  }
}

export async function updateLabOrderWorkflow(
  tenantId: string,
  orderId: string,
  patch: Partial<
    Pick<
      LabOrder,
      | 'status'
      | 'sampleCollectedBy'
      | 'sampleCollectedAtIso'
      | 'rejectionReason'
      | 'resultValue'
      | 'resultInterpretation'
      | 'isCriticalResult'
      | 'enteredByUid'
      | 'enteredByName'
      | 'enteredAtIso'
      | 'verifiedByUid'
      | 'verifiedByName'
      | 'verifiedAtIso'
      | 'billingStatus'
    >
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'labOrders', orderId), {
      ...stripUndefinedDeep(patch),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/labOrders/${orderId}`);
  }
}

// =========================================================
// 8. DENTAL CLINIC & 32-TOOTH FDI ODONTOGRAM
// =========================================================

export async function listDentalRecords(tenantId: string): Promise<DentalRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'dentalRecords'), orderBy('createdAt', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DentalRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/dentalRecords`);
    return [];
  }
}

export async function createDentalRecord(
  tenantId: string,
  input: {
    patient: PatientRecord;
    toothChart: DentalToothEntry[];
    diagnosis: string;
    procedureName: string;
    procedurePrice: number;
    treatmentPlan: string;
    prescriptionSummary: string;
    followUpDate?: string;
    notes: string;
  }
): Promise<DentalRecord> {
  const uid = requireUid();
  const id = generateSafeId('dnt');
  const payload: Record<string, unknown> = {
    tenantId,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    dentistUid: uid,
    dentistName: clampStr(actorName(), 120),
    visitDate: todayIsoDate(),
    toothChart: input.toothChart.slice(0, 32),
    diagnosis: clampStr(input.diagnosis, 600),
    procedureName: clampStr(input.procedureName, 200),
    procedurePrice: clampNonNeg(input.procedurePrice),
    treatmentPlan: clampStr(input.treatmentPlan, 1200),
    prescriptionSummary: clampStr(input.prescriptionSummary, 800),
    followUpDate: clampStr(input.followUpDate || '', 32),
    billingStatus: 'unbilled',
    notes: clampStr(input.notes, 1000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'dentalRecords', id), payload);
    return { id, ...(payload as Omit<DentalRecord, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/dentalRecords/${id}`);
    throw err;
  }
}

export async function updateDentalBillingStatus(
  tenantId: string,
  recordId: string,
  billingStatus: DentalRecord['billingStatus']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'dentalRecords', recordId), {
      billingStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/dentalRecords/${recordId}`);
  }
}

// =========================================================
// 9. RADIOLOGY & DIAGNOSTIC IMAGING
// =========================================================

export async function listRadiologyOrders(tenantId: string): Promise<RadiologyOrder[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'radiologyOrders'), orderBy('createdAt', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RadiologyOrder, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/radiologyOrders`);
    return [];
  }
}

export async function createRadiologyOrder(
  tenantId: string,
  input: {
    patient: PatientRecord;
    consultationId?: string;
    modality: RadiologyOrder['modality'];
    studyName: string;
    clinicalIndication: string;
    price: number;
    scheduledFor?: string;
  },
  existingCount = 0
): Promise<RadiologyOrder> {
  const uid = requireUid();
  const id = generateSafeId('rad');
  const orderNumber = `RAD-${new Date().getFullYear()}-${String(existingCount + 1).padStart(4, '0')}`;
  const payload: Record<string, unknown> = {
    tenantId,
    orderNumber,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    linkedPatientUid: input.patient.linkedUserUid || '',
    consultationId: input.consultationId || '',
    modality: input.modality,
    studyName: clampStr(input.studyName, 160),
    clinicalIndication: clampStr(input.clinicalIndication, 600),
    price: clampNonNeg(input.price),
    status: 'requested' as RadiologyStatus,
    scheduledFor: clampStr(input.scheduledFor || '', 48),
    requestedByUid: uid,
    requestedByName: clampStr(actorName(), 120),
    findings: '',
    impression: '',
    attachmentUrl: '',
    reportedByUid: '',
    reportedByName: '',
    verifiedByUid: '',
    verifiedByName: '',
    verifiedAtIso: '',
    billingStatus: 'unbilled',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'radiologyOrders', id), payload);
    return { id, ...(payload as Omit<RadiologyOrder, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/radiologyOrders/${id}`);
    throw err;
  }
}

export async function updateRadiologyOrder(
  tenantId: string,
  orderId: string,
  patch: Partial<
    Pick<
      RadiologyOrder,
      | 'status'
      | 'scheduledFor'
      | 'findings'
      | 'impression'
      | 'attachmentUrl'
      | 'reportedByUid'
      | 'reportedByName'
      | 'verifiedByUid'
      | 'verifiedByName'
      | 'verifiedAtIso'
      | 'billingStatus'
    >
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'radiologyOrders', orderId), {
      ...stripUndefinedDeep(patch),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/radiologyOrders/${orderId}`);
  }
}

// =========================================================
// 10. HOSPITAL INPATIENT (WARDS, BEDS, ATOMIC BED LOCK, ADMISSIONS, MAR, DISCHARGE)
// =========================================================

export async function listWards(tenantId: string): Promise<HospitalWard[]> {
  try {
    const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'wards'), orderBy('name', 'asc'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<HospitalWard, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/wards`);
    return [];
  }
}

export async function listBeds(tenantId: string): Promise<HospitalBed[]> {
  try {
    const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'beds'), orderBy('bedNumber', 'asc'), limit(300)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<HospitalBed, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/beds`);
    return [];
  }
}

export async function createWardWithBeds(
  tenantId: string,
  input: {
    name: string;
    wardType: HospitalWard['wardType'];
    department: string;
    dailyBedRate: number;
    capacity: number;
  }
): Promise<void> {
  const uid = requireUid();
  const wardId = generateSafeId('wrd');
  const count = Math.max(1, Math.min(30, Math.floor(input.capacity)));
  const batch = writeBatch(db);
  batch.set(doc(db, 'tenants', tenantId, 'wards', wardId), {
    tenantId,
    name: clampStr(input.name, 100),
    wardType: input.wardType,
    department: clampStr(input.department || 'Inpatient', 80),
    dailyBedRate: clampNonNeg(input.dailyBedRate),
    capacity: count,
    isActive: true,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const prefix = input.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'WD';
  for (let i = 1; i <= count; i++) {
    const bedId = generateSafeId('bed');
    batch.set(doc(db, 'tenants', tenantId, 'beds', bedId), {
      tenantId,
      wardId,
      wardName: clampStr(input.name, 100),
      bedNumber: `${prefix}-${String(i).padStart(2, '0')}`,
      roomNumber: `Rm ${Math.ceil(i / 2)}`,
      dailyRate: clampNonNeg(input.dailyBedRate),
      status: 'available',
      currentAdmissionId: '',
      currentPatientId: '',
      currentPatientName: '',
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/wards/${wardId}`);
  }
}

export async function updateBedStatus(
  tenantId: string,
  bedId: string,
  status: HospitalBed['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'beds', bedId), {
      status,
      ...(status === 'available' || status === 'cleaning' || status === 'maintenance'
        ? { currentAdmissionId: '', currentPatientId: '', currentPatientName: '' }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/beds/${bedId}`);
  }
}

export async function listAdmissions(tenantId: string): Promise<InpatientAdmission[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'admissions'), orderBy('createdAt', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InpatientAdmission, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/admissions`);
    return [];
  }
}

/**
 * Atomically admits a patient to an available bed, strictly preventing double occupancy.
 */
export async function admitPatientToBedAtomic(
  tenantId: string,
  input: {
    patient: PatientRecord;
    bed: HospitalBed;
    department: string;
    admissionReason: string;
    initialDiagnosis: string;
  },
  existingCount = 0
): Promise<InpatientAdmission> {
  const uid = requireUid();
  const staff = clampStr(actorName(), 120);
  const admId = generateSafeId('adm');
  const admissionNumber = `ADM-${new Date().getFullYear()}-${String(existingCount + 1).padStart(4, '0')}`;
  const bedRef = doc(db, 'tenants', tenantId, 'beds', input.bed.id);
  const admRef = doc(db, 'tenants', tenantId, 'admissions', admId);

  const initialCharge: InpatientChargeItem = {
    id: generateSafeId('chg'),
    date: todayIsoDate(),
    department: 'Bed & Ward',
    description: `Admission Day 1 — ${input.bed.wardName} (${input.bed.bedNumber})`,
    qty: 1,
    unitPrice: clampNonNeg(input.bed.dailyRate),
    total: clampNonNeg(input.bed.dailyRate),
    recordedByName: staff,
  };

  const payload: Record<string, unknown> = {
    tenantId,
    admissionNumber,
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    admittingDoctorUid: uid,
    admittingDoctorName: staff,
    department: clampStr(input.department || 'Inpatient', 80),
    wardId: input.bed.wardId,
    wardName: input.bed.wardName,
    bedId: input.bed.id,
    bedNumber: input.bed.bedNumber,
    admissionDate: todayIsoDate(),
    admissionReason: clampStr(input.admissionReason, 600),
    initialDiagnosis: clampStr(input.initialDiagnosis, 600),
    status: 'admitted',
    charges: input.bed.dailyRate > 0 ? [initialCharge] : [],
    totalCharges: clampNonNeg(input.bed.dailyRate),
    amountPaid: 0,
    insuranceCovered: 0,
    balanceDue: clampNonNeg(input.bed.dailyRate),
    clinicalDischargeAuthorized: false,
    clinicalDischargeByName: '',
    clinicalDischargeAtIso: '',
    dischargeSummary: '',
    dischargeMedications: '',
    dischargeFollowUpDate: '',
    financialCleared: false,
    financialClearedByName: '',
    financialClearedAtIso: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await runTransaction(db, async (tx) => {
    const bedSnap = await tx.get(bedRef);
    if (!bedSnap.exists()) throw new Error('Selected bed does not exist.');
    const liveBed = { id: bedSnap.id, ...(bedSnap.data() as Omit<HospitalBed, 'id'>) };
    const check = canAssignBedToAdmission(liveBed);
    if (!check.allowed) {
      throw new Error(check.reason || 'Bed is not available for admission.');
    }
    tx.set(admRef, payload);
    tx.update(bedRef, {
      status: 'occupied',
      currentAdmissionId: admId,
      currentPatientId: input.patient.id,
      currentPatientName: clampStr(input.patient.fullName, 140),
      updatedAt: serverTimestamp(),
    });
  });

  await logPatientAccess(
    tenantId,
    input.patient.id,
    input.patient.fullName,
    'ADMIT_PATIENT',
    `Admitted ${admissionNumber} to ${input.bed.wardName} / ${input.bed.bedNumber}`
  );
  return { id: admId, ...(payload as Omit<InpatientAdmission, 'id'>), createdAt: null, updatedAt: null };
}

export async function transferPatientBedAtomic(
  tenantId: string,
  admission: InpatientAdmission,
  targetBed: HospitalBed
): Promise<void> {
  const oldBedRef = doc(db, 'tenants', tenantId, 'beds', admission.bedId);
  const newBedRef = doc(db, 'tenants', tenantId, 'beds', targetBed.id);
  const admRef = doc(db, 'tenants', tenantId, 'admissions', admission.id);

  await runTransaction(db, async (tx) => {
    const newBedSnap = await tx.get(newBedRef);
    if (!newBedSnap.exists()) throw new Error('Target bed does not exist.');
    const liveTarget = { id: newBedSnap.id, ...(newBedSnap.data() as Omit<HospitalBed, 'id'>) };
    const check = canAssignBedToAdmission(liveTarget);
    if (!check.allowed) throw new Error(check.reason || 'Target bed is unavailable.');

    tx.update(oldBedRef, {
      status: 'cleaning',
      currentAdmissionId: '',
      currentPatientId: '',
      currentPatientName: '',
      updatedAt: serverTimestamp(),
    });
    tx.update(newBedRef, {
      status: 'occupied',
      currentAdmissionId: admission.id,
      currentPatientId: admission.patientId,
      currentPatientName: admission.patientName,
      updatedAt: serverTimestamp(),
    });
    tx.update(admRef, {
      wardId: targetBed.wardId,
      wardName: targetBed.wardName,
      bedId: targetBed.id,
      bedNumber: targetBed.bedNumber,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function addInpatientChargeOrPayment(
  tenantId: string,
  admission: InpatientAdmission,
  opts: {
    newCharge?: Omit<InpatientChargeItem, 'id' | 'recordedByName'>;
    paymentAmount?: number;
    insuranceCoveredDelta?: number;
  }
): Promise<void> {
  const staff = clampStr(actorName(), 120);
  const nextCharges = opts.newCharge
    ? [
        ...(admission.charges || []),
        {
          ...opts.newCharge,
          id: generateSafeId('chg'),
          recordedByName: staff,
        },
      ]
    : admission.charges || [];
  const totalCharges = nextCharges.reduce((s, c) => s + clampNonNeg(c.total), 0);
  const amountPaid = clampNonNeg(admission.amountPaid + (opts.paymentAmount || 0));
  const insuranceCovered = clampNonNeg(admission.insuranceCovered + (opts.insuranceCoveredDelta || 0));
  const balanceDue = Math.max(0, totalCharges - amountPaid - insuranceCovered);

  await updateDoc(doc(db, 'tenants', tenantId, 'admissions', admission.id), {
    charges: nextCharges,
    totalCharges,
    amountPaid,
    insuranceCovered,
    balanceDue,
    updatedAt: serverTimestamp(),
  });
}

export async function updateAdmissionDischargeStep(
  tenantId: string,
  admission: InpatientAdmission,
  action: 'clinical_authorize' | 'financial_clear' | 'complete_discharge',
  details?: {
    dischargeSummary?: string;
    dischargeMedications?: string;
    dischargeFollowUpDate?: string;
  }
): Promise<void> {
  const staff = clampStr(actorName(), 120);
  const nowIso = new Date().toISOString();
  const admRef = doc(db, 'tenants', tenantId, 'admissions', admission.id);

  if (action === 'clinical_authorize') {
    await updateDoc(admRef, {
      clinicalDischargeAuthorized: true,
      clinicalDischargeByName: staff,
      clinicalDischargeAtIso: nowIso,
      dischargeSummary: clampStr(details?.dischargeSummary || admission.dischargeSummary || '', 2000),
      dischargeMedications: clampStr(details?.dischargeMedications || admission.dischargeMedications || '', 1000),
      dischargeFollowUpDate: clampStr(details?.dischargeFollowUpDate || admission.dischargeFollowUpDate || '', 32),
      status: admission.financialCleared ? 'discharged' : 'clinically_discharged',
      updatedAt: serverTimestamp(),
    });
    if (admission.financialCleared) {
      await updateBedStatus(tenantId, admission.bedId, 'cleaning');
    }
    await logPatientAccess(tenantId, admission.patientId, admission.patientName, 'DISCHARGE_PATIENT', 'Doctor authorized clinical discharge');
  } else if (action === 'financial_clear') {
    await updateDoc(admRef, {
      financialCleared: true,
      financialClearedByName: staff,
      financialClearedAtIso: nowIso,
      status: admission.clinicalDischargeAuthorized ? 'discharged' : admission.status,
      updatedAt: serverTimestamp(),
    });
    if (admission.clinicalDischargeAuthorized) {
      await updateBedStatus(tenantId, admission.bedId, 'cleaning');
    }
  } else if (action === 'complete_discharge') {
    if (!admission.clinicalDischargeAuthorized || !admission.financialCleared) {
      throw new Error('Both Clinical Discharge Authorization and Financial Clearance are required before final release.');
    }
    await updateDoc(admRef, {
      status: 'discharged',
      updatedAt: serverTimestamp(),
    });
    await updateBedStatus(tenantId, admission.bedId, 'cleaning');
  }
}

export async function listNursingNotes(tenantId: string): Promise<NursingCareNote[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'nursingNotes'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NursingCareNote, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/nursingNotes`);
    return [];
  }
}

export async function createNursingNote(
  tenantId: string,
  input: {
    admissionId: string;
    patientId: string;
    patientName: string;
    noteType: NursingCareNote['noteType'];
    shift: NursingCareNote['shift'];
    summary: string;
    medicationGiven?: string;
    dosageGiven?: string;
    fluidIntakeMl?: number;
    fluidOutputMl?: number;
    vitalsSnapshot?: string;
  }
): Promise<void> {
  const uid = requireUid();
  const id = generateSafeId('nrs');
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'nursingNotes', id), {
      tenantId,
      admissionId: input.admissionId,
      patientId: input.patientId,
      patientName: clampStr(input.patientName, 140),
      noteType: input.noteType,
      shift: input.shift,
      summary: clampStr(input.summary, 1500),
      medicationGiven: clampStr(input.medicationGiven || '', 200),
      dosageGiven: clampStr(input.dosageGiven || '', 120),
      fluidIntakeMl: clampNonNeg(input.fluidIntakeMl || 0),
      fluidOutputMl: clampNonNeg(input.fluidOutputMl || 0),
      vitalsSnapshot: clampStr(input.vitalsSnapshot || '', 400),
      nurseUid: uid,
      nurseName: clampStr(actorName(), 120),
      recordedAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/nursingNotes/${id}`);
  }
}

// =========================================================
// 11. INSURANCE MANAGEMENT (NHIF & PRIVATE) & MEDICAL SERVICE CATALOGUE
// =========================================================

export async function listInsuranceProviders(tenantId: string): Promise<InsuranceProvider[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'insurers'), orderBy('name', 'asc'), limit(100))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InsuranceProvider, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/insurers`);
    return [];
  }
}

export async function saveInsuranceProvider(
  tenantId: string,
  input: Omit<InsuranceProvider, 'id' | 'tenantId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<void> {
  const uid = requireUid();
  const id = existingId || generateSafeId('ins');
  try {
    if (existingId) {
      await updateDoc(doc(db, 'tenants', tenantId, 'insurers', id), {
        name: clampStr(input.name, 120),
        schemeType: input.schemeType,
        defaultCoveragePercent: Math.min(100, clampNonNeg(input.defaultCoveragePercent)),
        defaultCopayPercent: Math.min(100, clampNonNeg(input.defaultCopayPercent)),
        annualLimit: clampNonNeg(input.annualLimit),
        excludedCategories: (input.excludedCategories || []).slice(0, 30),
        requiresPreAuth: Boolean(input.requiresPreAuth),
        contactPhone: clampStr(input.contactPhone, 40),
        contactEmail: clampStr(input.contactEmail, 200),
        notes: clampStr(input.notes, 800),
        isActive: Boolean(input.isActive),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'tenants', tenantId, 'insurers', id), {
        tenantId,
        name: clampStr(input.name, 120),
        schemeType: input.schemeType,
        defaultCoveragePercent: Math.min(100, clampNonNeg(input.defaultCoveragePercent)),
        defaultCopayPercent: Math.min(100, clampNonNeg(input.defaultCopayPercent)),
        annualLimit: clampNonNeg(input.annualLimit),
        excludedCategories: (input.excludedCategories || []).slice(0, 30),
        requiresPreAuth: Boolean(input.requiresPreAuth),
        contactPhone: clampStr(input.contactPhone, 40),
        contactEmail: clampStr(input.contactEmail, 200),
        notes: clampStr(input.notes, 800),
        isActive: Boolean(input.isActive),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `tenants/${tenantId}/insurers/${id}`);
  }
}

export async function listInsuranceClaims(tenantId: string): Promise<InsuranceClaim[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'insuranceClaims'), orderBy('createdAt', 'desc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InsuranceClaim, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/insuranceClaims`);
    return [];
  }
}

export async function createInsuranceClaim(
  tenantId: string,
  input: {
    insurerId: string;
    insurerName: string;
    patient: PatientRecord;
    membershipNumber: string;
    memberType: 'principal' | 'dependant';
    verificationStatus: InsuranceClaim['verificationStatus'];
    serviceDate: string;
    department: string;
    servicesSummary: string;
    totalServiceCost: number;
    nonCoveredCharges: number;
    coveragePercent: number;
    amountPaidByPatient: number;
    notes: string;
  },
  existingCount = 0
): Promise<InsuranceClaim> {
  const uid = requireUid();
  const id = generateSafeId('clm');
  const claimNumber = `CLM-${new Date().getFullYear()}-${String(existingCount + 1).padStart(4, '0')}`;
  const split = calculateInsuranceBillSplit({
    totalServiceCost: input.totalServiceCost,
    nonCoveredCharges: input.nonCoveredCharges,
    coveragePercent: input.coveragePercent,
    verificationStatus: input.verificationStatus,
    amountPaidByPatient: input.amountPaidByPatient,
    amountPaidByInsurer: 0,
  });

  const payload: Record<string, unknown> = {
    tenantId,
    claimNumber,
    insurerId: input.insurerId || '',
    insurerName: clampStr(input.insurerName, 120),
    patientId: input.patient.id,
    patientNumber: input.patient.patientNumber,
    patientName: clampStr(input.patient.fullName, 140),
    membershipNumber: clampStr(input.membershipNumber, 80),
    memberType: input.memberType,
    verificationStatus: input.verificationStatus,
    serviceDate: clampStr(input.serviceDate || todayIsoDate(), 32),
    department: clampStr(input.department, 80),
    servicesSummary: clampStr(input.servicesSummary, 800),
    totalServiceCost: split.totalServiceCost,
    insurerCoveredAmount: split.insurerCoveredAmount,
    patientCopayment: split.patientCopayment,
    nonCoveredCharges: split.nonCoveredCharges,
    amountPaidByPatient: split.amountPaidByPatient,
    amountClaimedFromInsurer: split.amountClaimedFromInsurer,
    approvedAmount: 0,
    amountPaidByInsurer: 0,
    outstandingInsurerBalance: split.outstandingInsurerBalance,
    status: 'draft' as InsuranceClaimStatus,
    rejectionReason: '',
    submissionReference: '',
    notes: clampStr(input.notes, 800),
    createdByUid: uid,
    createdByName: clampStr(actorName(), 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'insuranceClaims', id), payload);
    return { id, ...(payload as Omit<InsuranceClaim, 'id'>), createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/insuranceClaims/${id}`);
    throw err;
  }
}

export async function updateInsuranceClaimStatus(
  tenantId: string,
  claim: InsuranceClaim,
  patch: {
    status: InsuranceClaimStatus;
    approvedAmount?: number;
    amountPaidByInsurer?: number;
    amountPaidByPatient?: number;
    submissionReference?: string;
    rejectionReason?: string;
    notes?: string;
  }
): Promise<void> {
  const approved = patch.approvedAmount ?? claim.approvedAmount;
  const paidByInsurer = patch.amountPaidByInsurer ?? claim.amountPaidByInsurer;
  const paidByPatient = patch.amountPaidByPatient ?? claim.amountPaidByPatient;
  const baseClaim = approved > 0 ? approved : claim.amountClaimedFromInsurer;
  const outstandingInsurerBalance =
    patch.status === 'rejected' ? 0 : Math.max(0, baseClaim - paidByInsurer);

  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'insuranceClaims', claim.id), {
      status: patch.status,
      approvedAmount: clampNonNeg(approved),
      amountPaidByInsurer: clampNonNeg(paidByInsurer),
      amountPaidByPatient: clampNonNeg(paidByPatient),
      outstandingInsurerBalance,
      ...(patch.submissionReference !== undefined ? { submissionReference: clampStr(patch.submissionReference, 100) } : {}),
      ...(patch.rejectionReason !== undefined ? { rejectionReason: clampStr(patch.rejectionReason, 400) } : {}),
      ...(patch.notes !== undefined ? { notes: clampStr(patch.notes, 800) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/insuranceClaims/${claim.id}`);
  }
}

export async function listMedicalServices(tenantId: string): Promise<MedicalServiceItem[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'medicalServices'), orderBy('name', 'asc'), limit(250))
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MedicalServiceItem, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}/medicalServices`);
    return [];
  }
}

export async function saveMedicalService(
  tenantId: string,
  input: Omit<MedicalServiceItem, 'id' | 'tenantId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<void> {
  const uid = requireUid();
  const id = existingId || generateSafeId('msv');
  try {
    if (existingId) {
      await updateDoc(doc(db, 'tenants', tenantId, 'medicalServices', id), {
        code: clampStr(input.code, 40),
        name: clampStr(input.name, 140),
        department: input.department,
        cashPrice: clampNonNeg(input.cashPrice),
        insuranceTariffPrice: clampNonNeg(input.insuranceTariffPrice),
        isInsuranceCovered: Boolean(input.isInsuranceCovered),
        description: clampStr(input.description, 600),
        isActive: Boolean(input.isActive),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'tenants', tenantId, 'medicalServices', id), {
        tenantId,
        code: clampStr(input.code, 40),
        name: clampStr(input.name, 140),
        department: input.department,
        cashPrice: clampNonNeg(input.cashPrice),
        insuranceTariffPrice: clampNonNeg(input.insuranceTariffPrice),
        isInsuranceCovered: Boolean(input.isInsuranceCovered),
        description: clampStr(input.description, 600),
        isActive: Boolean(input.isActive),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `tenants/${tenantId}/medicalServices/${id}`);
  }
}

export async function deleteMedicalService(tenantId: string, serviceId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'medicalServices', serviceId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/medicalServices/${serviceId}`);
  }
}

// =========================================================
// 12. PATIENT SELF-SERVICE PORTAL QUERIES (STRICTLY LINKED TO UID)
// =========================================================

export async function loadPatientOwnRecordsForTenant(
  tenantId: string,
  userUid: string
): Promise<{
  patients: PatientRecord[];
  appointments: AppointmentQueueItem[];
  prescriptions: PrescriptionRecord[];
  labOrders: LabOrder[];
  radiologyOrders: RadiologyOrder[];
}> {
  const safeQuery = async <T,>(colName: string, field: string, extraVerifiedOnly = false): Promise<T[]> => {
    try {
      const constraints = [where(field, '==', userUid), limit(100)];
      if (extraVerifiedOnly) constraints.push(where('status', '==', 'verified'));
      const snap = await getDocs(query(collection(db, 'tenants', tenantId, colName), ...constraints));
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
    } catch {
      return [];
    }
  };

  const [patients, appointments, prescriptions, labOrders, radiologyOrders] = await Promise.all([
    safeQuery<PatientRecord>('patients', 'linkedUserUid'),
    safeQuery<AppointmentQueueItem>('appointments', 'linkedPatientUid'),
    safeQuery<PrescriptionRecord>('prescriptions', 'linkedPatientUid'),
    safeQuery<LabOrder>('labOrders', 'linkedPatientUid', true),
    safeQuery<RadiologyOrder>('radiologyOrders', 'linkedPatientUid', true),
  ]);
  return { patients, appointments, prescriptions, labOrders, radiologyOrders };
}
