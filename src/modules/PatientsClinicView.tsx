import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Edit3,
  FileText,
  FlaskConical,
  HeartPulse,
  LayoutGrid,
  List,
  Lock,
  MessageSquare,
  Pill,
  Plus,
  Printer,
  ScanLine,
  Search,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { BankStylePatientCard, PatientCardModal } from '../components/BankStylePatientCard';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  amendFinalizedConsultation,
  createAppointment,
  createConsultation,
  createLabOrder,
  createPatient,
  createPrescription,
  createRadiologyOrder,
  finalizeDraftConsultation,
  logPatientAccess,
  recordTriageVitals,
  updateAppointmentStatus,
  updatePatient,
} from '../lib/healthcareService';
import {
  calculateBmi,
  checkSmsClinicalPrivacy,
  classifyBmi,
  detectPotentialDuplicatePatients,
  evaluateCriticalVitals,
} from '../lib/healthcareEngines';
import { auth } from '../lib/firebase';
import { generateRequestId, safeFetchJson } from '../lib/apiClient';
import { compressImageToDataUrl, formatMoney, isSafeMediaUrl, todayIsoDate } from '../lib/format';
import type {
  AppointmentQueueItem,
  AppointmentStatus,
  ClinicalConsultation,
  DentalRecord,
  InpatientAdmission,
  InsuranceProvider,
  LabOrder,
  LabTestDefinition,
  PatientRecord,
  PrescriptionItem,
  PrescriptionRecord,
  Product,
  RadiologyOrder,
  Tenant,
  TriageVitalsRecord,
} from '../types/erp';

interface PatientsClinicViewProps {
  tenant: Tenant;
  patients: PatientRecord[];
  appointments: AppointmentQueueItem[];
  triageRecords: TriageVitalsRecord[];
  consultations: ClinicalConsultation[];
  prescriptions: PrescriptionRecord[];
  labTests: LabTestDefinition[];
  labOrders: LabOrder[];
  dentalRecords: DentalRecord[];
  radiologyOrders: RadiologyOrder[];
  admissions: InpatientAdmission[];
  insurers: InsuranceProvider[];
  products: Product[];
  canManagePatients: boolean;
  canRecordTriage: boolean;
  canConsult: boolean;
  canPrescribe: boolean;
  canWrite: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type ClinicTab = 'registry' | 'queue' | 'triage' | 'consultation' | 'emr';

const DEFAULT_DEPARTMENTS = [
  'General Consultation',
  'Outpatient (OPD)',
  'Dental Clinic',
  'Maternal & Fertility Care',
  'Pediatrics',
  'Emergency / Triage',
  'Pharmacy',
];

export const PatientsClinicView: React.FC<PatientsClinicViewProps> = ({
  tenant,
  patients,
  appointments,
  triageRecords,
  consultations,
  prescriptions,
  labTests,
  labOrders,
  dentalRecords,
  radiologyOrders,
  admissions,
  insurers,
  products,
  canManagePatients,
  canRecordTriage,
  canConsult,
  canPrescribe,
  canWrite,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const departments = tenant.departments && tenant.departments.length > 0 ? tenant.departments : DEFAULT_DEPARTMENTS;

  const [tab, setTab] = useState<ClinicTab>('registry');
  const [registryViewMode, setRegistryViewMode] = useState<'cards' | 'table'>('cards');
  const [search, setSearch] = useState('');
  const [queueDeptFilter, setQueueDeptFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Patient Registration / Edit Modal
  const [patModalOpen, setPatModalOpen] = useState(false);
  const [editingPatient, setEditingPatient] = useState<PatientRecord | null>(null);
  const [pFullName, setPFullName] = useState('');
  const [pPhotoUrl, setPPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [pDob, setPDob] = useState('');
  const [pSex, setPSex] = useState<PatientRecord['sex']>('female');
  const [pPhone, setPPhone] = useState('');
  const [pAltPhone, setPAltPhone] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pAddress, setPAddress] = useState('');
  const [pEmergencyName, setPEmergencyName] = useState('');
  const [pEmergencyPhone, setPEmergencyPhone] = useState('');
  const [pNextOfKin, setPNextOfKin] = useState('');
  const [pNextOfKinRel, setPNextOfKinRel] = useState('');
  const [pBloodGroup, setPBloodGroup] = useState('');
  const [pAllergies, setPAllergies] = useState('');
  const [pChronic, setPChronic] = useState('');
  const [pHistory, setPHistory] = useState('');
  const [pInsurerId, setPInsurerId] = useState('');
  const [pInsuranceMemberNo, setPInsuranceMemberNo] = useState('');
  const [pInsuranceMemberType, setPInsuranceMemberType] = useState<'principal' | 'dependant'>('principal');
  const [pInsuranceValidUntil, setPInsuranceValidUntil] = useState('');
  const [pInsuranceCategory, setPInsuranceCategory] = useState('');
  const [pInsuranceStatus, setPInsuranceStatus] = useState<'unverified' | 'verified' | 'expired' | 'rejected'>('unverified');
  const [pLinkedUid, setPLinkedUid] = useState('');

  // Printable Patient Card Modal
  const [cardPatient, setCardPatient] = useState<PatientRecord | null>(null);

  // Appointment Form Modal
  const [aptModalOpen, setAptModalOpen] = useState(false);
  const [aptPatientId, setAptPatientId] = useState('');
  const [aptDept, setAptDept] = useState(departments[0] || 'General Consultation');
  const [aptVisitType, setAptVisitType] = useState<AppointmentQueueItem['visitType']>('walk_in');
  const [aptDate, setAptDate] = useState(todayIsoDate());
  const [aptTime, setAptTime] = useState('09:00');
  const [aptPriority, setAptPriority] = useState<AppointmentQueueItem['priority']>('normal');
  const [aptDoctorName, setAptDoctorName] = useState('');
  const [aptReason, setAptReason] = useState('');

  // Triage Form State
  const [triagePatientId, setTriagePatientId] = useState('');
  const [triageAppointmentId, setTriageAppointmentId] = useState('');
  const [tWeight, setTWeight] = useState('');
  const [tHeight, setTHeight] = useState('');
  const [tBpSys, setTBpSys] = useState('');
  const [tBpDia, setTBpDia] = useState('');
  const [tTemp, setTTemp] = useState('');
  const [tPulse, setTPulse] = useState('');
  const [tResp, setTResp] = useState('');
  const [tSpo2, setTSpo2] = useState('');
  const [tGlucose, setTGlucose] = useState('');
  const [tComplaints, setTComplaints] = useState('');
  const [tAllergies, setTAllergies] = useState('');
  const [tNotes, setTNotes] = useState('');

  // Doctor Consultation State
  const [conPatientId, setConPatientId] = useState('');
  const [conAppointmentId, setConAppointmentId] = useState('');
  const [conDraftId, setConDraftId] = useState<string | null>(null);
  const [conDept, setConDept] = useState(departments[0] || 'General Consultation');
  const [conChiefComplaint, setConChiefComplaint] = useState('');
  const [conHpi, setConHpi] = useState('');
  const [conExam, setConExam] = useState('');
  const [conDiagnosis, setConDiagnosis] = useState('');
  const [conIcd, setConIcd] = useState('');
  const [conPlan, setConPlan] = useState('');
  const [conFollowUp, setConFollowUp] = useState('');
  const [conReferredTo, setConReferredTo] = useState('');
  const [conReferralNotes, setConReferralNotes] = useState('');
  const [conFee, setConFee] = useState('25000');

  // Audited Amendment Modal
  const [amendTarget, setAmendTarget] = useState<ClinicalConsultation | null>(null);
  const [amendReason, setAmendReason] = useState('');
  const [amendNote, setAmendNote] = useState('');

  // Printable Consultation / Referral Modal
  const [printConsultation, setPrintConsultation] = useState<ClinicalConsultation | null>(null);

  // Quick Order Modals from Doctor Consultation
  const [rxModalOpen, setRxModalOpen] = useState(false);
  const [rxItems, setRxItems] = useState<PrescriptionItem[]>([]);
  const [rxNotes, setRxNotes] = useState('');
  const [labModalOpen, setLabModalOpen] = useState(false);
  const [labTestId, setLabTestId] = useState('');
  const [labCustomName, setLabCustomName] = useState('');
  const [labPriority, setLabPriority] = useState<LabOrder['priority']>('routine');
  const [radModalOpen, setRadModalOpen] = useState(false);
  const [radModality, setRadModality] = useState<RadiologyOrder['modality']>('X-Ray');
  const [radStudyName, setRadStudyName] = useState('');
  const [radIndication, setRadIndication] = useState('');
  const [radPrice, setRadPrice] = useState('45000');

  // Unified EMR State
  const [emrPatientId, setEmrPatientId] = useState('');

  const patientMap = useMemo(() => {
    const m: Record<string, PatientRecord> = {};
    for (const p of patients) m[p.id] = p;
    return m;
  }, [patients]);

  const filteredPatients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.patientNumber.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        (p.insuranceMembershipNo || '').toLowerCase().includes(q)
    );
  }, [patients, search]);

  const duplicateMatches = useMemo(() => {
    if (!patModalOpen || editingPatient) return [];
    if (!pFullName.trim() && !pPhone.trim()) return [];
    return detectPotentialDuplicatePatients(
      { fullName: pFullName, phone: pPhone, dateOfBirth: pDob },
      patients
    );
  }, [patModalOpen, editingPatient, pFullName, pPhone, pDob, patients]);

  const liveBmi = useMemo(
    () => calculateBmi(Number(tWeight) || 0, Number(tHeight) || 0),
    [tWeight, tHeight]
  );

  const liveCriticalFlags = useMemo(
    () =>
      evaluateCriticalVitals({
        bpSystolic: Number(tBpSys) || 0,
        bpDiastolic: Number(tBpDia) || 0,
        temperatureC: Number(tTemp) || 0,
        pulseBpm: Number(tPulse) || 0,
        respiratoryRate: Number(tResp) || 0,
        spo2Percent: Number(tSpo2) || 0,
        bloodGlucoseMmol: Number(tGlucose) || 0,
      }),
    [tBpSys, tBpDia, tTemp, tPulse, tResp, tSpo2, tGlucose]
  );

  const todayAppointments = useMemo(() => {
    const today = todayIsoDate();
    return appointments.filter((a) => {
      if (queueDeptFilter !== 'all' && a.department !== queueDeptFilter) return false;
      return a.appointmentDate === today || a.status === 'waiting' || a.status === 'triaged' || a.status === 'in_consultation';
    });
  }, [appointments, queueDeptFilter]);

  const waitingCount = appointments.filter((a) => a.status === 'waiting' || a.status === 'scheduled').length;
  const triagedCount = appointments.filter((a) => a.status === 'triaged').length;
  const finalizedConsultsCount = consultations.filter((c) => c.status === 'finalized').length;

  const selectedConPatient = conPatientId ? patientMap[conPatientId] || null : null;
  const latestTriageForCon = useMemo(() => {
    if (!conPatientId) return null;
    return triageRecords.find((t) => t.patientId === conPatientId) || null;
  }, [conPatientId, triageRecords]);

  const openRegisterPatient = () => {
    setEditingPatient(null);
    setPFullName('');
    setPPhotoUrl('');
    setPDob('');
    setPSex('female');
    setPPhone('');
    setPAltPhone('');
    setPEmail('');
    setPAddress('');
    setPEmergencyName('');
    setPEmergencyPhone('');
    setPNextOfKin('');
    setPNextOfKinRel('');
    setPBloodGroup('');
    setPAllergies('');
    setPChronic('');
    setPHistory('');
    setPInsurerId('');
    setPInsuranceMemberNo('');
    setPInsuranceMemberType('principal');
    setPInsuranceValidUntil('');
    setPInsuranceCategory('');
    setPInsuranceStatus('unverified');
    setPLinkedUid('');
    setPatModalOpen(true);
  };

  const openEditPatient = (p: PatientRecord) => {
    setEditingPatient(p);
    setPFullName(p.fullName);
    setPPhotoUrl(p.photoUrl || '');
    setPDob(p.dateOfBirth || '');
    setPSex(p.sex);
    setPPhone(p.phone || '');
    setPAltPhone(p.altPhone || '');
    setPEmail(p.email || '');
    setPAddress(p.address || '');
    setPEmergencyName(p.emergencyContactName || '');
    setPEmergencyPhone(p.emergencyContactPhone || '');
    setPNextOfKin(p.nextOfKinName || '');
    setPNextOfKinRel(p.nextOfKinRelation || '');
    setPBloodGroup(p.bloodGroup || '');
    setPAllergies(p.allergies || '');
    setPChronic(p.chronicConditions || '');
    setPHistory(p.medicalHistory || '');
    setPInsurerId(p.insurerId || '');
    setPInsuranceMemberNo(p.insuranceMembershipNo || '');
    setPInsuranceMemberType(p.insuranceMemberType || 'principal');
    setPInsuranceValidUntil(p.insuranceValidUntil || '');
    setPInsuranceCategory(p.insuranceCoverageCategory || '');
    setPInsuranceStatus(p.insuranceVerificationStatus || 'unverified');
    setPLinkedUid(p.linkedUserUid || '');
    setPatModalOpen(true);
  };

  const handlePatientPhotoUpload = async (file: File) => {
    setUploadingPhoto(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, 320, 0.8);
      setPPhotoUrl(dataUrl);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not process patient photo.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSavePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManagePatients || !pFullName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const selectedInsurer = insurers.find((ins) => ins.id === pInsurerId);
      const payload = {
        fullName: pFullName.trim(),
        photoUrl: pPhotoUrl,
        dateOfBirth: pDob,
        sex: pSex,
        phone: pPhone.trim(),
        altPhone: pAltPhone.trim(),
        email: pEmail.trim(),
        address: pAddress.trim(),
        emergencyContactName: pEmergencyName.trim(),
        emergencyContactPhone: pEmergencyPhone.trim(),
        nextOfKinName: pNextOfKin.trim(),
        nextOfKinRelation: pNextOfKinRel.trim(),
        bloodGroup: pBloodGroup.trim(),
        allergies: pAllergies.trim(),
        chronicConditions: pChronic.trim(),
        medicalHistory: pHistory.trim(),
        insurerId: selectedInsurer?.id || '',
        insurerName: selectedInsurer?.name || '',
        insuranceMembershipNo: pInsuranceMemberNo.trim(),
        insuranceMemberType: pInsuranceMemberType,
        insuranceValidUntil: pInsuranceValidUntil,
        insuranceCoverageCategory: pInsuranceCategory.trim(),
        insuranceVerificationStatus: pInsuranceStatus,
        linkedUserUid: pLinkedUid.trim(),
      };
      if (editingPatient) {
        await updatePatient(tenant.id, editingPatient.id, payload);
        setFeedback({ type: 'ok', text: `Updated patient record for ${payload.fullName}.` });
      } else {
        const created = await createPatient(tenant.id, payload, patients.length);
        setFeedback({
          type: 'ok',
          text: `Registered patient ${created.fullName} with unique ID ${created.patientNumber}.`,
        });
      }
      setPatModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save patient.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManagePatients) return;
    const pat = patientMap[aptPatientId];
    if (!pat) return;
    setBusy(true);
    setFeedback(null);
    try {
      const todayCount = appointments.filter((a) => a.appointmentDate === aptDate).length;
      const created = await createAppointment(
        tenant.id,
        {
          patient: pat,
          department: aptDept,
          doctorName: aptDoctorName.trim(),
          visitType: aptVisitType,
          appointmentDate: aptDate,
          appointmentTime: aptTime,
          reason: aptReason.trim() || 'Outpatient consultation',
          priority: aptPriority,
        },
        todayCount
      );
      setAptModalOpen(false);
      setAptReason('');
      setFeedback({
        type: 'ok',
        text: `Queue ${created.queueNumber} created for ${pat.fullName} (${created.department}).`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to book appointment.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAppointmentStatusChange = async (apt: AppointmentQueueItem, status: AppointmentStatus) => {
    if (!canWrite) return;
    setBusy(true);
    try {
      await updateAppointmentStatus(tenant.id, apt.id, { status });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSendSafeSmsReminder = async (apt: AppointmentQueueItem) => {
    if (!canWrite || !apt.patientPhone) return;
    const message = `Hello ${apt.patientName}, reminder of your appointment at ${tenant.name} on ${apt.appointmentDate} at ${apt.appointmentTime} (Queue ${apt.queueNumber}). Please arrive 15 mins early.`;
    const privacy = checkSmsClinicalPrivacy(message);
    if (!privacy.safe) {
      setFeedback({
        type: 'err',
        text: `SMS blocked by clinical privacy policy: contains restricted terms (${privacy.flaggedTerms.join(', ')}).`,
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await safeFetchJson<{
        success?: boolean;
        sent?: boolean;
        status?: string;
        messageId?: string;
        error?: string;
        message?: string;
      }>('/api/sms/send-single', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          to: apt.patientPhone,
          message,
          recipientName: apt.patientName,
          category: 'follow_up',
          requestId: generateRequestId(`apt_${apt.id.slice(0, 6)}`),
        }),
      });
      if (!res.ok || res.data?.success === false || res.data?.sent === false) {
        throw new Error(res.error || res.data?.error || res.data?.message || `SMS failed (HTTP ${res.status})`);
      }
      await updateAppointmentStatus(tenant.id, apt.id, { smsReminderSent: true });
      await onRefresh();
      const refText = res.data?.messageId ? ` (Ref: ${res.data.messageId})` : '';
      setFeedback({
        type: 'ok',
        text: `Appointment SMS reminder submitted via NextSMS to ${apt.patientName}${refText}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not send appointment reminder SMS.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRecordTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canRecordTriage) return;
    const pat = patientMap[triagePatientId];
    if (!pat) {
      setFeedback({ type: 'err', text: 'Select a patient before recording triage vitals.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const rec = await recordTriageVitals(tenant.id, {
        patientId: pat.id,
        patientName: pat.fullName,
        appointmentId: triageAppointmentId,
        weightKg: Number(tWeight) || 0,
        heightCm: Number(tHeight) || 0,
        bpSystolic: Number(tBpSys) || 0,
        bpDiastolic: Number(tBpDia) || 0,
        temperatureC: Number(tTemp) || 0,
        pulseBpm: Number(tPulse) || 0,
        respiratoryRate: Number(tResp) || 0,
        spo2Percent: Number(tSpo2) || 0,
        bloodGlucoseMmol: Number(tGlucose) || 0,
        chiefComplaints: tComplaints.trim(),
        allergiesVerified: tAllergies.trim() || pat.allergies || 'NKDA',
        notes: tNotes.trim(),
      });
      setTWeight('');
      setTHeight('');
      setTBpSys('');
      setTBpDia('');
      setTTemp('');
      setTPulse('');
      setTResp('');
      setTSpo2('');
      setTGlucose('');
      setTComplaints('');
      setTAllergies('');
      setTNotes('');
      setTriageAppointmentId('');
      setFeedback({
        type: 'ok',
        text:
          rec.criticalFlags.length > 0
            ? `Triage saved for ${pat.fullName} with ${rec.criticalFlags.length} CRITICAL vital alert(s) flagged for clinician attention.`
            : `Triage vitals saved for ${pat.fullName} (BMI ${rec.bmi || '—'}). Patient moved to Triaged queue.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save triage vitals.' });
    } finally {
      setBusy(false);
    }
  };

  const loadDraftIntoForm = (c: ClinicalConsultation) => {
    setConDraftId(c.id);
    setConPatientId(c.patientId);
    setConAppointmentId(c.appointmentId || '');
    setConDept(c.department || departments[0] || 'General Consultation');
    setConChiefComplaint(c.chiefComplaint || '');
    setConHpi(c.historyOfPresentIllness || '');
    setConExam(c.examinationFindings || '');
    setConDiagnosis(c.diagnosis || '');
    setConIcd(c.icdCode || '');
    setConPlan(c.treatmentPlan || '');
    setConFollowUp(c.followUpDate || '');
    setConReferredTo(c.referredTo || '');
    setConReferralNotes(c.referralNotes || '');
    setConFee(String(c.consultationFee || 0));
    setTab('consultation');
  };

  const resetConsultationForm = () => {
    setConDraftId(null);
    setConAppointmentId('');
    setConChiefComplaint('');
    setConHpi('');
    setConExam('');
    setConDiagnosis('');
    setConIcd('');
    setConPlan('');
    setConFollowUp('');
    setConReferredTo('');
    setConReferralNotes('');
  };

  const handleSaveConsultation = async (finalizeNow: boolean) => {
    if (!canWrite || !canConsult) return;
    if (!selectedConPatient) {
      setFeedback({ type: 'err', text: 'Select a patient for this consultation.' });
      return;
    }
    if (!conChiefComplaint.trim()) {
      setFeedback({ type: 'err', text: 'Chief complaint is required.' });
      return;
    }
    if (finalizeNow && !conDiagnosis.trim()) {
      setFeedback({ type: 'err', text: 'A clinical diagnosis/impression is required before finalizing the note.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      if (conDraftId) {
        await finalizeDraftConsultation(
          tenant.id,
          conDraftId,
          {
            chiefComplaint: conChiefComplaint.trim(),
            historyOfPresentIllness: conHpi.trim(),
            examinationFindings: conExam.trim(),
            diagnosis: conDiagnosis.trim(),
            icdCode: conIcd.trim(),
            treatmentPlan: conPlan.trim(),
            followUpDate: conFollowUp,
            referredTo: conReferredTo.trim(),
            referralNotes: conReferralNotes.trim(),
            consultationFee: Math.max(0, Number(conFee) || 0),
          },
          finalizeNow
        );
        if (finalizeNow && conAppointmentId) {
          await updateAppointmentStatus(tenant.id, conAppointmentId, { status: 'completed' });
        }
        setFeedback({
          type: 'ok',
          text: finalizeNow
            ? `Consultation finalized & locked for ${selectedConPatient.fullName}. Future changes require audited amendments.`
            : `Consultation draft updated for ${selectedConPatient.fullName}.`,
        });
      } else {
        await createConsultation(tenant.id, {
          patient: selectedConPatient,
          appointmentId: conAppointmentId,
          triageId: latestTriageForCon?.id || '',
          department: conDept,
          chiefComplaint: conChiefComplaint.trim(),
          historyOfPresentIllness: conHpi.trim(),
          examinationFindings: conExam.trim(),
          diagnosis: conDiagnosis.trim(),
          icdCode: conIcd.trim(),
          treatmentPlan: conPlan.trim(),
          followUpDate: conFollowUp,
          referredTo: conReferredTo.trim(),
          referralNotes: conReferralNotes.trim(),
          consultationFee: Math.max(0, Number(conFee) || 0),
          finalizeNow,
        });
        setFeedback({
          type: 'ok',
          text: finalizeNow
            ? `Finalized & locked consultation note for ${selectedConPatient.fullName}.`
            : `Saved consultation draft for ${selectedConPatient.fullName}.`,
        });
      }
      if (finalizeNow) resetConsultationForm();
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save consultation.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAmendment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amendTarget || !canWrite || !canConsult) return;
    setBusy(true);
    setFeedback(null);
    try {
      await amendFinalizedConsultation(tenant.id, amendTarget, amendReason, amendNote);
      setAmendTarget(null);
      setAmendReason('');
      setAmendNote('');
      setFeedback({
        type: 'ok',
        text: `Audited clinical addendum appended to locked consultation for ${amendTarget.patientName}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Amendment failed.' });
    } finally {
      setBusy(false);
    }
  };

  const openQuickRxModal = () => {
    if (!selectedConPatient) return;
    setRxItems([
      {
        productId: '',
        medicineName: '',
        dosage: '',
        frequency: 'BD (Twice daily)',
        duration: '5 days',
        quantityPrescribed: 1,
        quantityDispensed: 0,
        unitPrice: 0,
        instructions: 'Oral · Take after meals',
      },
    ]);
    setRxNotes('');
    setRxModalOpen(true);
  };

  const handleSaveQuickRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConPatient || !canWrite || !canPrescribe) return;
    const valid = rxItems.filter((i) => i.medicineName.trim() && i.quantityPrescribed > 0);
    if (valid.length === 0) {
      setFeedback({ type: 'err', text: 'Add at least one medicine with quantity > 0.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const rx = await createPrescription(
        tenant.id,
        {
          patient: selectedConPatient,
          consultationId: conDraftId || '',
          department: conDept,
          items: valid,
          notes: rxNotes.trim(),
        },
        prescriptions.length
      );
      setRxModalOpen(false);
      setFeedback({
        type: 'ok',
        text: `Prescription ${rx.prescriptionNumber} sent to Pharmacy Dispensing Queue for ${selectedConPatient.fullName}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create prescription.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQuickLab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConPatient || !canWrite || !canConsult) return;
    const test = labTests.find((t) => t.id === labTestId);
    if (!test && !labCustomName.trim()) {
      setFeedback({ type: 'err', text: 'Select a lab test from catalogue or type a custom test name.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const order = await createLabOrder(
        tenant.id,
        {
          patient: selectedConPatient,
          consultationId: conDraftId || '',
          test,
          customTestName: labCustomName.trim(),
          priority: labPriority,
        },
        labOrders.length
      );
      setLabModalOpen(false);
      setLabTestId('');
      setLabCustomName('');
      setFeedback({
        type: 'ok',
        text: `Lab order ${order.orderNumber} (${order.testName}) sent to Laboratory.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to order lab test.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQuickRad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConPatient || !canWrite || !canConsult || !radStudyName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const order = await createRadiologyOrder(
        tenant.id,
        {
          patient: selectedConPatient,
          consultationId: conDraftId || '',
          modality: radModality,
          studyName: radStudyName.trim(),
          clinicalIndication: radIndication.trim() || conDiagnosis.trim() || 'Clinical evaluation',
          price: Math.max(0, Number(radPrice) || 0),
        },
        radiologyOrders.length
      );
      setRadModalOpen(false);
      setRadStudyName('');
      setRadIndication('');
      setFeedback({
        type: 'ok',
        text: `Imaging order ${order.orderNumber} (${order.studyName}) sent to Radiology.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to order imaging.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSelectEmrPatient = (pid: string) => {
    setEmrPatientId(pid);
    const pat = patientMap[pid];
    if (pat) {
      void logPatientAccess(tenant.id, pat.id, pat.fullName, 'VIEW_EMR', 'Opened Unified EMR timeline');
    }
  };

  const emrPatient = emrPatientId ? patientMap[emrPatientId] || null : null;
  const emrTimeline = useMemo(() => {
    if (!emrPatient) return [];
    const events: Array<{
      id: string;
      dateIso: string;
      category: 'Triage' | 'Consultation' | 'Prescription' | 'Laboratory' | 'Radiology' | 'Dental' | 'Inpatient';
      title: string;
      subtitle: string;
      details: string;
      badge?: string;
    }> = [];

    for (const t of triageRecords.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `trg-${t.id}`,
        dateIso: t.recordedAtIso || '',
        category: 'Triage',
        title: `Vitals & Triage · BP ${t.bpSystolic}/${t.bpDiastolic} · Temp ${t.temperatureC}°C · SpO2 ${t.spo2Percent}%`,
        subtitle: `Recorded by ${t.recordedByName} · BMI ${t.bmi || '—'}`,
        details: t.criticalFlags.length > 0 ? `CRITICAL: ${t.criticalFlags.join(' | ')}` : t.chiefComplaints || t.notes,
        badge: t.criticalFlags.length > 0 ? 'CRITICAL VITALS' : 'Triaged',
      });
    }
    for (const c of consultations.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `con-${c.id}`,
        dateIso: c.finalizedAtIso || '',
        category: 'Consultation',
        title: `${c.department}: ${c.diagnosis || c.chiefComplaint}`,
        subtitle: `Dr. ${c.doctorName} · ${c.icdCode ? `ICD ${c.icdCode} · ` : ''}${c.status.toUpperCase()}`,
        details: `Plan: ${c.treatmentPlan || '—'}${c.amendments.length > 0 ? ` · ${c.amendments.length} audited amendment(s)` : ''}`,
        badge: c.status === 'finalized' ? 'Locked Note' : 'Draft',
      });
    }
    for (const rx of prescriptions.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `rx-${rx.id}`,
        dateIso: rx.dispensedAtIso || '',
        category: 'Prescription',
        title: `${rx.prescriptionNumber} (${rx.items.length} medicine${rx.items.length === 1 ? '' : 's'})`,
        subtitle: `Prescribed by ${rx.prescribedByName} · Total ${formatMoney(rx.totalAmount, cur)}`,
        details: rx.items.map((i) => `${i.medicineName} ${i.dosage} ×${i.quantityPrescribed}`).join('; '),
        badge: rx.status.toUpperCase(),
      });
    }
    for (const l of labOrders.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `lab-${l.id}`,
        dateIso: l.verifiedAtIso || l.enteredAtIso || '',
        category: 'Laboratory',
        title: `${l.orderNumber} · ${l.testName}`,
        subtitle: `Sample: ${l.sampleType} · Requested by ${l.requestedByName}`,
        details: l.resultValue
          ? `Result: ${l.resultValue} ${l.unit} (Ref: ${l.referenceRange || '—'}) — ${l.resultInterpretation}`
          : `Status: ${l.status.replace('_', ' ')}`,
        badge: l.isCriticalResult ? 'CRITICAL LAB' : l.status.toUpperCase(),
      });
    }
    for (const r of radiologyOrders.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `rad-${r.id}`,
        dateIso: r.verifiedAtIso || r.scheduledFor || '',
        category: 'Radiology',
        title: `${r.orderNumber} · ${r.modality.toUpperCase()} — ${r.studyName}`,
        subtitle: `Requested by ${r.requestedByName}`,
        details: r.impression || r.findings || r.clinicalIndication,
        badge: r.status.toUpperCase(),
      });
    }
    for (const d of dentalRecords.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `dnt-${d.id}`,
        dateIso: d.visitDate || '',
        category: 'Dental',
        title: `Dental Visit: ${d.procedureName || d.diagnosis}`,
        subtitle: `Dentist: ${d.dentistName} · ${d.toothChart.length} charted tooth entries`,
        details: d.treatmentPlan || d.notes,
        badge: d.billingStatus.toUpperCase(),
      });
    }
    for (const adm of admissions.filter((x) => x.patientId === emrPatient.id)) {
      events.push({
        id: `adm-${adm.id}`,
        dateIso: adm.admissionDate || '',
        category: 'Inpatient',
        title: `${adm.admissionNumber} · ${adm.wardName} / Bed ${adm.bedNumber}`,
        subtitle: `Attending: ${adm.admittingDoctorName} · Diagnosis: ${adm.initialDiagnosis}`,
        details: `Status: ${adm.status} · Total billed: ${formatMoney(adm.totalCharges, cur)} · Paid: ${formatMoney(adm.amountPaid, cur)}`,
        badge: adm.status.toUpperCase(),
      });
    }
    events.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));
    return events;
  }, [emrPatient, triageRecords, consultations, prescriptions, labOrders, radiologyOrders, dentalRecords, admissions, cur]);

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="OUTPATIENT CLINIC & ELECTRONIC MEDICAL RECORDS"
        title="Patients, Queue, Triage & Consultations"
        subtitle="Master patient index, live outpatient queue, nursing triage with critical vital alerts, immutable doctor SOAP notes, and unified EMR timeline."
        icon={<Stethoscope className="w-4 h-4 text-white" />}
        actions={
          <>
            {canWrite && canManagePatients && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAptPatientId(patients[0]?.id || '');
                    setAptModalOpen(true);
                  }}
                  className="erp-btn-hero-secondary"
                >
                  <Calendar className="w-4 h-4" />
                  Book / Walk-in Queue
                </button>
                <button type="button" onClick={openRegisterPatient} className="erp-btn-hero-primary">
                  <UserPlus className="w-4 h-4" />
                  Register Patient
                </button>
              </>
            )}
          </>
        }
      />

      {/* Clinical Decision Responsibility Notice */}
      <div className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/25 px-4 py-2.5 text-[11px] text-sky-900 dark:text-sky-200 flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 shrink-0 text-sky-700 dark:text-sky-400" />
        <span>
          <strong>Clinical Record System Notice:</strong> FertiCare ERP records vitals, notes, and orders entered by authorized clinicians. All medical diagnoses, prescriptions, and clinical decisions remain the sole responsibility of licensed healthcare professionals.
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="REGISTERED PATIENTS"
          value={patients.length.toLocaleString()}
          sub="Master patient index (unique IDs)"
          icon={<UserCheck className="w-5 h-5" />}
        />
        <ErpStatCard
          label="WAITING / SCHEDULED"
          value={waitingCount.toLocaleString()}
          sub={`${todayAppointments.length} active in today's queue`}
          icon={<Calendar className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="TRIAGED FOR DOCTOR"
          value={triagedCount.toLocaleString()}
          sub={`${triageRecords.length} total vitals assessments`}
          icon={<HeartPulse className="w-5 h-5" />}
          tone="amber"
        />
        <ErpStatCard
          label="FINALIZED CONSULTATIONS"
          value={finalizedConsultsCount.toLocaleString()}
          sub={`${consultations.length} total clinical notes`}
          icon={<Lock className="w-5 h-5" />}
          tone="emerald"
        />
      </div>

      {!canWrite && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          {readOnlyReason}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
              : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5-Tab Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['registry', `Patient Registry (${patients.length})`],
            ['queue', `Appointments & Queue (${todayAppointments.length})`],
            ['triage', `Nursing Triage & Vitals (${triageRecords.length})`],
            ['consultation', `Doctor Consultation (${consultations.length})`],
            ['emr', 'Unified EMR Timeline'],
          ] as Array<[ClinicTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
              tab === key
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: PATIENT REGISTRY (Premium Bank-Style Patient Cards + Optional Table View) */}
      {tab === 'registry' && (
        <div className="erp-card p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by Patient ID, full name, phone, or insurance membership #..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setRegistryViewMode('cards')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    registryViewMode === 'cards'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Bank Cards
                </button>
                <button
                  type="button"
                  onClick={() => setRegistryViewMode('table')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    registryViewMode === 'table'
                      ? 'bg-[#132B67] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  Table
                </button>
              </div>

              {canWrite && canManagePatients && (
                <button
                  type="button"
                  onClick={openRegisterPatient}
                  className="px-3.5 py-2 rounded-xl bg-[#132B67] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#0E2152]"
                >
                  <UserPlus className="w-3.5 h-3.5" /> New Patient
                </button>
              )}
            </div>
          </div>

          {filteredPatients.length === 0 ? (
            <ErpEmptyState
              icon={<UserPlus className="w-6 h-6" />}
              title="No patients registered yet"
              description="Register your first patient to generate a unique Patient ID, premium digital bank-style card with QR & barcode, and unified medical record."
            />
          ) : registryViewMode === 'cards' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredPatients.map((p) => (
                <BankStylePatientCard
                  key={p.id}
                  patient={p}
                  tenant={tenant}
                  onClick={() => setCardPatient(p)}
                  actions={
                    <>
                      <button
                        type="button"
                        onClick={() => setCardPatient(p)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#132B67] hover:bg-[#0F2557] text-white text-[11px] font-semibold transition-colors"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        View / Print Card
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectEmrPatient(p.id);
                            setTab('emr');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[11px] font-semibold hover:bg-sky-100"
                        >
                          EMR
                        </button>
                        {canWrite && canManagePatients && (
                          <button
                            type="button"
                            onClick={() => openEditPatient(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold"
                            title="Edit Patient"
                          >
                            <Edit3 className="w-3 h-3" />
                            Edit
                          </button>
                        )}
                      </div>
                    </>
                  }
                />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3">Patient ID</th>
                    <th className="py-2.5 px-3">Full Name &amp; Contact</th>
                    <th className="py-2.5 px-3">DOB / Sex</th>
                    <th className="py-2.5 px-3">Allergies / Alerts</th>
                    <th className="py-2.5 px-3">Insurance</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredPatients.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3 font-mono font-bold text-[#132B67] dark:text-sky-300">
                        {p.patientNumber}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{p.fullName}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.phone || 'No phone'} {p.address ? `· ${p.address}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        <div>{p.dateOfBirth || '—'}</div>
                        <div className="text-[11px] capitalize text-slate-500">
                          {p.sex} {p.bloodGroup ? `· ${p.bloodGroup}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {p.allergies ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-medium">
                            <AlertTriangle className="w-3 h-3" /> {p.allergies.slice(0, 40)}
                          </span>
                        ) : (
                          <span className="text-slate-400">None noted</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {p.insurerName ? (
                          <div>
                            <div className="font-semibold text-slate-800 dark:text-slate-200">{p.insurerName}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {p.insuranceMembershipNo} ·{' '}
                              <span
                                className={
                                  p.insuranceVerificationStatus === 'verified'
                                    ? 'text-emerald-600 font-semibold'
                                    : 'text-amber-600 font-semibold'
                                }
                              >
                                {p.insuranceVerificationStatus || 'unverified'}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">Cash / Self-pay</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCardPatient(p)}
                            className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1"
                            title="Digital Patient Card"
                          >
                            <CreditCard className="w-3 h-3" /> Card
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handleSelectEmrPatient(p.id);
                              setTab('emr');
                            }}
                            className="px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[11px] font-semibold"
                          >
                            EMR
                          </button>
                          {canWrite && canManagePatients && (
                            <button
                              type="button"
                              onClick={() => openEditPatient(p)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Edit Patient"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: APPOINTMENTS & LIVE QUEUE */}
      {tab === 'queue' && (
        <div className="erp-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <select
                value={queueDeptFilter}
                onChange={(e) => setQueueDeptFilter(e.target.value)}
                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            {canWrite && canManagePatients && (
              <button
                type="button"
                onClick={() => {
                  setAptPatientId(patients[0]?.id || '');
                  setAptModalOpen(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#132B67] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> New Queue Entry / Appointment
              </button>
            )}
          </div>

          {todayAppointments.length === 0 ? (
            <ErpEmptyState
              icon={<Calendar className="w-6 h-6" />}
              title="No active appointments or queue entries"
              description="Register walk-in, scheduled, or emergency visits to manage live clinic flow from Reception → Triage → Doctor."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3">Queue #</th>
                    <th className="py-2.5 px-3">Patient</th>
                    <th className="py-2.5 px-3">Department &amp; Type</th>
                    <th className="py-2.5 px-3">Schedule</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Workflow Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {todayAppointments.map((apt) => (
                    <tr key={apt.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3">
                        <span className="font-mono font-bold text-sm text-[#132B67] dark:text-sky-300">
                          {apt.queueNumber}
                        </span>
                        {apt.priority !== 'normal' && (
                          <div className="text-[10px] font-bold uppercase text-rose-600">{apt.priority}</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{apt.patientName}</div>
                        <div className="text-[11px] text-slate-500">
                          {apt.patientNumber} · {apt.patientPhone}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-800 dark:text-slate-200">{apt.department}</div>
                        <div className="text-[11px] text-slate-500 capitalize">
                          {apt.visitType.replace('_', ' ')} {apt.doctorName ? `· ${apt.doctorName}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {apt.appointmentDate} · {apt.appointmentTime}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                            apt.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : apt.status === 'triaged'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                : apt.status === 'in_consultation'
                                  ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {apt.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {canWrite && canRecordTriage && (apt.status === 'waiting' || apt.status === 'scheduled') && (
                            <button
                              type="button"
                              onClick={() => {
                                setTriagePatientId(apt.patientId);
                                setTriageAppointmentId(apt.id);
                                setTComplaints(apt.reason || '');
                                setTab('triage');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold hover:bg-amber-700"
                            >
                              Triage
                            </button>
                          )}
                          {canWrite && canConsult && (apt.status === 'triaged' || apt.status === 'waiting' || apt.status === 'in_consultation') && (
                            <button
                              type="button"
                              onClick={() => {
                                setConPatientId(apt.patientId);
                                setConAppointmentId(apt.id);
                                setConDept(apt.department);
                                setConChiefComplaint(apt.reason || '');
                                setTab('consultation');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#132B67] text-white text-[11px] font-semibold hover:bg-[#0E2152]"
                            >
                              Consult
                            </button>
                          )}
                          {canWrite && apt.patientPhone && !apt.smsReminderSent && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSendSafeSmsReminder(apt)}
                              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                              title="Send safe non-clinical SMS reminder"
                            >
                              <MessageSquare className="w-3 h-3" /> SMS
                            </button>
                          )}
                          {canWrite && apt.status !== 'completed' && apt.status !== 'cancelled' && (
                            <select
                              value={apt.status}
                              onChange={(e) => handleAppointmentStatusChange(apt, e.target.value as AppointmentStatus)}
                              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                            >
                              <option value="scheduled">Scheduled</option>
                              <option value="waiting">Waiting</option>
                              <option value="triaged">Triaged</option>
                              <option value="in_consultation">In Consultation</option>
                              <option value="completed">Completed</option>
                              <option value="missed">Missed</option>
                              <option value="rescheduled">Rescheduled</option>
                              <option value="cancelled">Cancelled</option>
                            </select>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: NURSING TRIAGE & VITALS */}
      {tab === 'triage' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleRecordTriage} className="lg:col-span-6 erp-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <HeartPulse className="w-4 h-4 text-rose-600" /> Record Nursing Triage &amp; Vitals
              </h3>
              {liveBmi > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-mono font-bold">
                  BMI {liveBmi} ({classifyBmi(liveBmi)})
                </span>
              )}
            </div>

            {liveCriticalFlags.length > 0 && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-1">
                <div className="text-xs font-bold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Critical Vital Signs Alert
                </div>
                {liveCriticalFlags.map((flag) => (
                  <div key={flag} className="text-[11px] text-rose-700 dark:text-rose-300">
                    • {flag}
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Patient *</label>
              <select
                required
                value={triagePatientId}
                onChange={(e) => {
                  setTriagePatientId(e.target.value);
                  const pat = patientMap[e.target.value];
                  if (pat) setTAllergies(pat.allergies || '');
                }}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="">-- Select Patient --</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.patientNumber} · {p.fullName} ({p.phone})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Weight (kg)</label>
                <input
                  type="number"
                  step="0.1"
                  value={tWeight}
                  onChange={(e) => setTWeight(e.target.value)}
                  placeholder="68"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Height (cm)</label>
                <input
                  type="number"
                  step="0.1"
                  value={tHeight}
                  onChange={(e) => setTHeight(e.target.value)}
                  placeholder="168"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">BP Systolic</label>
                <input
                  type="number"
                  value={tBpSys}
                  onChange={(e) => setTBpSys(e.target.value)}
                  placeholder="120"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">BP Diastolic</label>
                <input
                  type="number"
                  value={tBpDia}
                  onChange={(e) => setTBpDia(e.target.value)}
                  placeholder="80"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Temp (°C)</label>
                <input
                  type="number"
                  step="0.1"
                  value={tTemp}
                  onChange={(e) => setTTemp(e.target.value)}
                  placeholder="36.8"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Pulse (bpm)</label>
                <input
                  type="number"
                  value={tPulse}
                  onChange={(e) => setTPulse(e.target.value)}
                  placeholder="76"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Resp Rate</label>
                <input
                  type="number"
                  value={tResp}
                  onChange={(e) => setTResp(e.target.value)}
                  placeholder="16"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">SpO2 (%)</label>
                <input
                  type="number"
                  value={tSpo2}
                  onChange={(e) => setTSpo2(e.target.value)}
                  placeholder="98"
                  className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Blood Glucose (mmol/L, optional)</label>
                <input
                  type="number"
                  step="0.1"
                  value={tGlucose}
                  onChange={(e) => setTGlucose(e.target.value)}
                  placeholder="e.g. 5.4"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Verified Allergies</label>
                <input
                  type="text"
                  value={tAllergies}
                  onChange={(e) => setTAllergies(e.target.value)}
                  placeholder="NKDA or list drug/food allergies"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Presenting Complaints</label>
              <textarea
                rows={2}
                value={tComplaints}
                onChange={(e) => setTComplaints(e.target.value)}
                placeholder="Reason for visit and symptom duration..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Nursing Triage Notes</label>
              <input
                type="text"
                value={tNotes}
                onChange={(e) => setTNotes(e.target.value)}
                placeholder="Observations, pain score, escort notes..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={busy || !canWrite || !canRecordTriage}
              className="w-full py-2.5 rounded-xl bg-[#132B67] text-white text-xs font-bold hover:bg-[#0E2152] disabled:opacity-50"
            >
              {busy ? 'Saving Triage...' : 'Save Append-Only Triage Vitals'}
            </button>
          </form>

          <div className="lg:col-span-6 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-600" /> Recent Triage Assessments ({triageRecords.length})
            </h3>
            {triageRecords.length === 0 ? (
              <ErpEmptyState
                icon={<HeartPulse className="w-6 h-6" />}
                title="No triage vitals recorded"
                description="Triage assessments are append-only clinical records that feed directly into the doctor consultation screen."
              />
            ) : (
              <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
                {triageRecords.slice(0, 30).map((t) => (
                  <div
                    key={t.id}
                    className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                      t.criticalFlags.length > 0
                        ? 'border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{t.patientName}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {t.recordedAtIso ? t.recordedAtIso.slice(0, 16).replace('T', ' ') : ''} · {t.recordedByName}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      <span>BP: {t.bpSystolic}/{t.bpDiastolic}</span>
                      <span>Temp: {t.temperatureC}°C</span>
                      <span>Pulse: {t.pulseBpm}</span>
                      <span>SpO2: {t.spo2Percent}%</span>
                      {t.bmi > 0 && <span>BMI: {t.bmi}</span>}
                    </div>
                    {t.criticalFlags.length > 0 && (
                      <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                        CRITICAL: {t.criticalFlags.join(' • ')}
                      </div>
                    )}
                    {t.chiefComplaints && <p className="text-[11px] text-slate-600 dark:text-slate-400">{t.chiefComplaints}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: DOCTOR CONSULTATION DASHBOARD */}
      {tab === 'consultation' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 erp-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Stethoscope className="w-4 h-4 text-[#132B67] dark:text-sky-400" />
                {conDraftId ? 'Editing Consultation Draft' : 'New Doctor SOAP Consultation'}
              </h3>
              {selectedConPatient && canWrite && (
                <div className="flex flex-wrap gap-1.5">
                  {canPrescribe && (
                    <button
                      type="button"
                      onClick={openQuickRxModal}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-emerald-700"
                    >
                      <Pill className="w-3.5 h-3.5" /> Prescribe Rx
                    </button>
                  )}
                  {canConsult && (
                    <>
                      <button
                        type="button"
                        onClick={() => setLabModalOpen(true)}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-sky-700"
                      >
                        <FlaskConical className="w-3.5 h-3.5" /> Order Lab
                      </button>
                      <button
                        type="button"
                        onClick={() => setRadModalOpen(true)}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-indigo-700"
                      >
                        <ScanLine className="w-3.5 h-3.5" /> Order Imaging
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Patient *</label>
                <select
                  value={conPatientId}
                  onChange={(e) => setConPatientId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="">-- Select Patient --</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.patientNumber} · {p.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Department</label>
                <select
                  value={conDept}
                  onChange={(e) => setConDept(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Latest Triage Snapshot */}
            {latestTriageForCon && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 text-[11px] space-y-1">
                <div className="font-bold text-slate-700 dark:text-slate-200">
                  Latest Triage Snapshot ({latestTriageForCon.recordedAtIso?.slice(0, 16).replace('T', ' ')})
                </div>
                <div className="flex flex-wrap gap-3 font-mono text-slate-600 dark:text-slate-300">
                  <span>BP {latestTriageForCon.bpSystolic}/{latestTriageForCon.bpDiastolic}</span>
                  <span>Temp {latestTriageForCon.temperatureC}°C</span>
                  <span>Pulse {latestTriageForCon.pulseBpm}</span>
                  <span>SpO2 {latestTriageForCon.spo2Percent}%</span>
                  <span>BMI {latestTriageForCon.bmi || '—'}</span>
                </div>
                {latestTriageForCon.allergiesVerified && (
                  <div className="text-rose-700 dark:text-rose-300 font-semibold">
                    Allergies: {latestTriageForCon.allergiesVerified}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Chief Complaint (S) *</label>
              <input
                type="text"
                value={conChiefComplaint}
                onChange={(e) => setConChiefComplaint(e.target.value)}
                placeholder="Primary presenting complaint..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">History of Present Illness</label>
                <textarea
                  rows={3}
                  value={conHpi}
                  onChange={(e) => setConHpi(e.target.value)}
                  placeholder="Onset, progression, associated symptoms..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Physical Examination (O)</label>
                <textarea
                  rows={3}
                  value={conExam}
                  onChange={(e) => setConExam(e.target.value)}
                  placeholder="General & systemic examination findings..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Clinical Diagnosis / Assessment (A) *</label>
                <input
                  type="text"
                  value={conDiagnosis}
                  onChange={(e) => setConDiagnosis(e.target.value)}
                  placeholder="Primary & differential diagnosis..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">ICD-10 / Code</label>
                <input
                  type="text"
                  value={conIcd}
                  onChange={(e) => setConIcd(e.target.value)}
                  placeholder="e.g. J06.9 / K02.9"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Treatment &amp; Management Plan (P)</label>
              <textarea
                rows={3}
                value={conPlan}
                onChange={(e) => setConPlan(e.target.value)}
                placeholder="Medications, investigations, lifestyle advice, safety netting..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Follow-up Date</label>
                <input
                  type="date"
                  value={conFollowUp}
                  onChange={(e) => setConFollowUp(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Referral Facility (if any)</label>
                <input
                  type="text"
                  value={conReferredTo}
                  onChange={(e) => setConReferredTo(e.target.value)}
                  placeholder="e.g. Muhimbili National Hospital"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Consultation Fee ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={conFee}
                  onChange={(e) => setConFee(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            {conReferredTo.trim() && (
              <div>
                <label className="block text-xs font-semibold mb-1">Referral Letter Notes</label>
                <textarea
                  rows={2}
                  value={conReferralNotes}
                  onChange={(e) => setConReferralNotes(e.target.value)}
                  placeholder="Reason for referral, treatment already given..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                disabled={busy || !canWrite || !canConsult}
                onClick={() => handleSaveConsultation(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Save as Draft
              </button>
              <button
                type="button"
                disabled={busy || !canWrite || !canConsult}
                onClick={() => handleSaveConsultation(true)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#132B67] text-white text-xs font-bold hover:bg-[#0E2152] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" /> Finalize &amp; Lock Clinical Note
              </button>
              {conDraftId && (
                <button
                  type="button"
                  onClick={resetConsultationForm}
                  className="px-3 py-2.5 rounded-xl text-xs text-slate-500 hover:underline"
                >
                  Cancel Draft Edit
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-emerald-600" /> Consultation History ({consultations.length})
            </h3>
            {consultations.length === 0 ? (
              <ErpEmptyState
                icon={<FileText className="w-6 h-6" />}
                title="No consultations recorded"
                description="Draft notes can be edited until finalized. Once finalized, notes are immutable and only accept audited amendments."
              />
            ) : (
              <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
                {consultations.slice(0, 30).map((c) => (
                  <div
                    key={c.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 text-xs space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {c.patientName}{' '}
                          <span className="font-mono font-normal text-slate-500">({c.patientNumber})</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {c.department} · Dr. {c.doctorName}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-flex items-center gap-1 ${
                          c.status === 'finalized'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                        }`}
                      >
                        {c.status === 'finalized' && <Lock className="w-2.5 h-2.5" />}
                        {c.status}
                      </span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-200">
                      <strong>Dx:</strong> {c.diagnosis || 'Draft — pending diagnosis'}{' '}
                      {c.icdCode && <span className="font-mono text-[11px] text-slate-500">({c.icdCode})</span>}
                    </div>
                    {c.amendments && c.amendments.length > 0 && (
                      <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-2 space-y-1">
                        <div className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                          Audited Addenda ({c.amendments.length})
                        </div>
                        {c.amendments.map((am, idx) => (
                          <div key={idx} className="text-[11px] text-amber-900 dark:text-amber-200">
                            <strong>{am.reason}:</strong> {am.note}{' '}
                            <span className="text-[10px] opacity-75">— {am.amendedByName}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setPrintConsultation(c)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-white dark:hover:bg-slate-800"
                      >
                        <Printer className="w-3 h-3" /> Print / Referral
                      </button>
                      {canWrite && canConsult && c.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => loadDraftIntoForm(c)}
                          className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold"
                        >
                          Edit Draft
                        </button>
                      )}
                      {canWrite && canConsult && c.status === 'finalized' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAmendTarget(c);
                            setAmendReason('');
                            setAmendNote('');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#132B67] text-white text-[11px] font-semibold"
                        >
                          + Audited Amendment
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: UNIFIED EMR TIMELINE */}
      {tab === 'emr' && (
        <div className="erp-card p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[260px]">
              <label className="block text-xs font-semibold mb-1">Select Patient to Open Unified EMR (Access Audited)</label>
              <select
                value={emrPatientId}
                onChange={(e) => handleSelectEmrPatient(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              >
                <option value="">-- Choose a patient --</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.patientNumber} · {p.fullName} ({p.phone})
                  </option>
                ))}
              </select>
            </div>
            {emrPatient && (
              <button
                type="button"
                onClick={() => setCardPatient(emrPatient)}
                className="mt-5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Electronic Patient Card
              </button>
            )}
          </div>

          {!emrPatient ? (
            <ErpEmptyState
              icon={<FileText className="w-6 h-6" />}
              title="Select a patient to view their chronological EMR"
              description="Every EMR view is recorded in the tenant's Patient Access Audit Log. Combines triage, consultations, prescriptions, lab results, radiology, dental, and inpatient care."
            />
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-5">
                  <BankStylePatientCard
                    patient={emrPatient}
                    tenant={tenant}
                    compact
                    onClick={() => setCardPatient(emrPatient)}
                  />
                </div>
                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
                  <div className="space-y-1">
                    <div className="text-[11px] uppercase font-bold text-slate-400">Medical Alerts</div>
                    <div className="text-rose-700 dark:text-rose-300 font-semibold">
                      Allergies: {emrPatient.allergies || 'None reported'}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Chronic: {emrPatient.chronicConditions || 'None reported'}
                    </div>
                    {emrPatient.medicalHistory && (
                      <div className="text-slate-500 pt-1">
                        History: {emrPatient.medicalHistory}
                      </div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] uppercase font-bold text-slate-400">Insurance &amp; Emergency</div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {emrPatient.insurerName ? `${emrPatient.insurerName} (${emrPatient.insuranceMembershipNo})` : 'Cash / Self-pay'}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Emergency: {emrPatient.emergencyContactName || '—'} {emrPatient.emergencyContactPhone}
                    </div>
                    <div className="text-slate-500">
                      Residence: {emrPatient.address || '—'}
                    </div>
                  </div>
                </div>
              </div>

              {emrTimeline.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">
                  No clinical encounters recorded yet for {emrPatient.fullName}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {emrTimeline.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#132B67]/10 dark:bg-sky-900/40 text-[#132B67] dark:text-sky-300 text-[10px] font-bold uppercase">
                            {ev.category}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">{ev.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">{ev.subtitle}</div>
                        <div className="text-slate-700 dark:text-slate-300">{ev.details}</div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        {ev.badge && (
                          <span className="inline-block px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold">
                            {ev.badge}
                          </span>
                        )}
                        <div className="text-[10px] font-mono text-slate-400">
                          {ev.dateIso ? ev.dateIso.slice(0, 16).replace('T', ' ') : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODAL: REGISTER / EDIT PATIENT */}
      {patModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePatient}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingPatient ? `Edit Patient (${editingPatient.patientNumber})` : 'Register New Patient'}
              </h3>
              <button type="button" onClick={() => setPatModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            {duplicateMatches.length > 0 && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs space-y-1">
                <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Possible Duplicate Patient Detected (Will NOT auto-merge)
                </div>
                {duplicateMatches.map((m) => (
                  <div key={m.patient.id} className="text-[11px] text-amber-800 dark:text-amber-300">
                    • <strong>{m.patient.patientNumber}</strong> — {m.patient.fullName} ({m.patient.phone}) · {m.matchReasons.join(', ')}
                  </div>
                ))}
              </div>
            )}

            {/* Optional Patient Photograph for Digital Bank-Style Card */}
            <div className="flex flex-wrap items-center gap-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="w-14 h-14 rounded-2xl overflow-hidden bg-[#132B67]/10 dark:bg-sky-950/60 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                {pPhotoUrl && isSafeMediaUrl(pPhotoUrl) ? (
                  <img
                    src={pPhotoUrl}
                    alt={pFullName || 'Patient portrait'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Camera className="w-5 h-5 text-slate-400" />
                )}
              </div>
              <div className="flex-1 min-w-[180px] space-y-1 text-xs">
                <div className="font-bold text-slate-900 dark:text-white">
                  Patient Photograph (Optional)
                </div>
                <p className="text-[11px] text-slate-500">
                  Displayed on the digital bank-style patient card alongside QR &amp; barcode.
                </p>
                <div className="flex items-center gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-[#132B67] dark:text-sky-300 cursor-pointer hover:bg-slate-50">
                    <Camera className="w-3.5 h-3.5" />
                    {uploadingPhoto ? 'Processing...' : pPhotoUrl ? 'Change Photo' : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handlePatientPhotoUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {pPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => setPPhotoUrl('')}
                      className="text-[11px] font-semibold text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={pFullName}
                  onChange={(e) => setPFullName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Phone / WhatsApp *</label>
                <input
                  type="text"
                  required
                  value={pPhone}
                  onChange={(e) => setPPhone(e.target.value)}
                  placeholder="+255 7XX XXX XXX"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Date of Birth</label>
                <input
                  type="date"
                  value={pDob}
                  onChange={(e) => setPDob(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Sex</label>
                <select
                  value={pSex}
                  onChange={(e) => setPSex(e.target.value as PatientRecord['sex'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Blood Group</label>
                <input
                  type="text"
                  value={pBloodGroup}
                  onChange={(e) => setPBloodGroup(e.target.value)}
                  placeholder="e.g. O+, A-, B+"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Address / Residence</label>
                <input
                  type="text"
                  value={pAddress}
                  onChange={(e) => setPAddress(e.target.value)}
                  placeholder="e.g. Kinondoni, Dar es Salaam"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Emergency Contact Name</label>
                <input
                  type="text"
                  value={pEmergencyName}
                  onChange={(e) => setPEmergencyName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Emergency Contact Phone</label>
                <input
                  type="text"
                  value={pEmergencyPhone}
                  onChange={(e) => setPEmergencyPhone(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Known Allergies</label>
                <input
                  type="text"
                  value={pAllergies}
                  onChange={(e) => setPAllergies(e.target.value)}
                  placeholder="e.g. Penicillin, Sulfa drugs (or leave blank if none)"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Chronic Conditions &amp; Medical History</label>
                <textarea
                  rows={2}
                  value={pChronic}
                  onChange={(e) => setPChronic(e.target.value)}
                  placeholder="e.g. Hypertension, Diabetes, Asthma..."
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            {/* Insurance & Patient Portal Link */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Insurer (NHIF / Private)</label>
                <select
                  value={pInsurerId}
                  onChange={(e) => setPInsurerId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="">Cash / Self-pay</option>
                  {insurers.map((ins) => (
                    <option key={ins.id} value={ins.id}>
                      {ins.name} ({ins.schemeType.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Membership / Card #</label>
                <input
                  type="text"
                  value={pInsuranceMemberNo}
                  onChange={(e) => setPInsuranceMemberNo(e.target.value)}
                  placeholder="e.g. 1029384756"
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Verification Status</label>
                <select
                  value={pInsuranceStatus}
                  onChange={(e) => setPInsuranceStatus(e.target.value as 'unverified' | 'verified' | 'expired' | 'rejected')}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="unverified">Unverified</option>
                  <option value="verified">Verified</option>
                  <option value="expired">Expired</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Member Type</label>
                <select
                  value={pInsuranceMemberType}
                  onChange={(e) => setPInsuranceMemberType(e.target.value as 'principal' | 'dependant')}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="principal">Principal</option>
                  <option value="dependant">Dependant</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Card Valid Until</label>
                <input
                  type="date"
                  value={pInsuranceValidUntil}
                  onChange={(e) => setPInsuranceValidUntil(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Patient Portal Account UID (Optional)</label>
                <input
                  type="text"
                  value={pLinkedUid}
                  onChange={(e) => setPLinkedUid(e.target.value)}
                  placeholder="Firebase Auth UID for self-service"
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPatModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 rounded-xl bg-[#132B67] text-white text-xs font-bold hover:bg-[#0E2152] disabled:opacity-50"
              >
                {busy ? 'Saving...' : editingPatient ? 'Save Changes' : 'Register Patient'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: NEW APPOINTMENT / WALK-IN */}
      {aptModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAppointment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Book Appointment / Walk-in Queue</h3>
              <button type="button" onClick={() => setAptModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Patient *</label>
              <select
                required
                value={aptPatientId}
                onChange={(e) => setAptPatientId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">-- Select Patient --</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.patientNumber} · {p.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <select
                  value={aptDept}
                  onChange={(e) => setAptDept(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Visit Type</label>
                <select
                  value={aptVisitType}
                  onChange={(e) => setAptVisitType(e.target.value as AppointmentQueueItem['visitType'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="walk_in">Walk-in</option>
                  <option value="scheduled">Scheduled Appointment</option>
                  <option value="follow_up">Follow-up</option>
                  <option value="emergency">Emergency</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Date</label>
                <input
                  type="date"
                  value={aptDate}
                  onChange={(e) => setAptDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Time</label>
                <input
                  type="time"
                  value={aptTime}
                  onChange={(e) => setAptTime(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Priority</label>
                <select
                  value={aptPriority}
                  onChange={(e) => setAptPriority(e.target.value as AppointmentQueueItem['priority'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="normal">Normal</option>
                  <option value="urgent">Urgent</option>
                  <option value="emergency">Emergency</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Clinician / Doctor Name</label>
                <input
                  type="text"
                  value={aptDoctorName}
                  onChange={(e) => setAptDoctorName(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Reason for Visit</label>
              <input
                type="text"
                value={aptReason}
                onChange={(e) => setAptReason(e.target.value)}
                placeholder="e.g. Routine consultation, dental check-up, fever..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAptModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                {busy ? 'Creating...' : 'Issue Queue Number'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: AUDITED AMENDMENT ON LOCKED CONSULTATION */}
      {amendTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitAmendment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Append Audited Clinical Amendment
              </h3>
              <button type="button" onClick={() => setAmendTarget(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <p className="text-slate-500">
              Original finalized note for <strong>{amendTarget.patientName}</strong> remains immutable and preserved. Your addendum will be permanently timestamped and attributed to your user account.
            </p>
            <div>
              <label className="block font-semibold mb-1">Mandatory Reason for Amendment *</label>
              <input
                type="text"
                required
                value={amendReason}
                onChange={(e) => setAmendReason(e.target.value)}
                placeholder="e.g. Updated after verified lab results arrived"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Clinical Addendum Note *</label>
              <textarea
                rows={4}
                required
                value={amendNote}
                onChange={(e) => setAmendNote(e.target.value)}
                placeholder="Enter additional clinical findings or updated management plan..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAmendTarget(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                {busy ? 'Appending...' : 'Append Audited Addendum'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: QUICK PRESCRIBE MEDICINE */}
      {rxModalOpen && selectedConPatient && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveQuickRx}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Send Prescription to Pharmacy · {selectedConPatient.fullName}
              </h3>
              <button type="button" onClick={() => setRxModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="space-y-3">
              {rxItems.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-6 gap-2">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold mb-1">Medicine (from stock or custom)</label>
                    <select
                      value={item.productId}
                      onChange={(e) => {
                        const prod = products.find((p) => p.id === e.target.value);
                        setRxItems((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  productId: prod?.id || '',
                                  medicineName: prod ? prod.name : row.medicineName,
                                  unitPrice: prod ? prod.sellingPrice : row.unitPrice,
                                }
                              : row
                          )
                        );
                      }}
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      <option value="">-- Pick pharmacy stock item --</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Stock: {p.stockQuantity} · {formatMoney(p.sellingPrice, cur)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold mb-1">Medicine Name *</label>
                    <input
                      type="text"
                      required
                      value={item.medicineName}
                      onChange={(e) =>
                        setRxItems((prev) => prev.map((r, i) => (i === idx ? { ...r, medicineName: e.target.value } : r)))
                      }
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold mb-1">Dosage</label>
                    <input
                      type="text"
                      value={item.dosage}
                      placeholder="e.g. 500mg"
                      onChange={(e) =>
                        setRxItems((prev) => prev.map((r, i) => (i === idx ? { ...r, dosage: e.target.value } : r)))
                      }
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold mb-1">Frequency / Duration</label>
                    <input
                      type="text"
                      value={item.frequency}
                      onChange={(e) =>
                        setRxItems((prev) => prev.map((r, i) => (i === idx ? { ...r, frequency: e.target.value } : r)))
                      }
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={item.quantityPrescribed}
                      onChange={(e) =>
                        setRxItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, quantityPrescribed: Math.max(1, Number(e.target.value) || 1) } : r))
                        )
                      }
                      className="w-full px-2 py-1.5 font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Price</label>
                    <input
                      type="number"
                      min={0}
                      value={item.unitPrice}
                      onChange={(e) =>
                        setRxItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, unitPrice: Math.max(0, Number(e.target.value) || 0) } : r))
                        )
                      }
                      className="w-full px-2 py-1.5 font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setRxItems((prev) => [
                    ...prev,
                    {
                      productId: '',
                      medicineName: '',
                      dosage: '',
                      frequency: 'OD (Once daily)',
                      duration: '7 days',
                      route: 'Oral',
                      quantityPrescribed: 1,
                      quantityDispensed: 0,
                      unitPrice: 0,
                      instructions: '',
                    },
                  ])
                }
                className="text-xs font-semibold text-[#132B67] dark:text-sky-400 hover:underline"
              >
                + Add another medicine
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Pharmacist Counseling Notes</label>
              <input
                type="text"
                value={rxNotes}
                onChange={(e) => setRxNotes(e.target.value)}
                placeholder="Special dosing instructions..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRxModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-emerald-600 text-white font-bold">
                {busy ? 'Sending...' : 'Send to Pharmacy Queue'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: QUICK ORDER LAB TEST */}
      {labModalOpen && selectedConPatient && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveQuickLab}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Order Laboratory Test</h3>
              <button type="button" onClick={() => setLabModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Select from Lab Catalogue</label>
              <select
                value={labTestId}
                onChange={(e) => setLabTestId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">-- Custom Test Below --</option>
                {labTests.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} · {t.name} ({formatMoney(t.price, cur)})
                  </option>
                ))}
              </select>
            </div>
            {!labTestId && (
              <div>
                <label className="block font-semibold mb-1">Custom Test Name</label>
                <input
                  type="text"
                  value={labCustomName}
                  onChange={(e) => setLabCustomName(e.target.value)}
                  placeholder="e.g. Complete Blood Count (CBC) / Malaria RDT"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">Priority</label>
              <select
                value={labPriority}
                onChange={(e) => setLabPriority(e.target.value as LabOrder['priority'])}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="routine">Routine</option>
                <option value="urgent">Urgent</option>
                <option value="stat">STAT (Immediate)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLabModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-sky-600 text-white font-bold">
                Send to Laboratory
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: QUICK ORDER RADIOLOGY */}
      {radModalOpen && selectedConPatient && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveQuickRad}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Order Radiology / Imaging</h3>
              <button type="button" onClick={() => setRadModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Modality</label>
              <select
                value={radModality}
                onChange={(e) => setRadModality(e.target.value as RadiologyOrder['modality'])}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="X-Ray">X-Ray</option>
                <option value="Ultrasound">Ultrasound</option>
                <option value="Dental X-Ray">Dental X-Ray (OPG / Periapical)</option>
                <option value="CT Scan">CT Scan</option>
                <option value="MRI">MRI</option>
                <option value="ECG">ECG / Echo</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Study Name *</label>
              <input
                type="text"
                required
                value={radStudyName}
                onChange={(e) => setRadStudyName(e.target.value)}
                placeholder="e.g. Chest X-Ray PA / Pelvic Ultrasound"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Clinical Indication</label>
              <input
                type="text"
                value={radIndication}
                onChange={(e) => setRadIndication(e.target.value)}
                placeholder="Reason for imaging..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Estimated Fee ({cur})</label>
              <input
                type="number"
                min={0}
                value={radPrice}
                onChange={(e) => setRadPrice(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRadModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold">
                Send to Radiology
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: PREMIUM BANK-STYLE DIGITAL PATIENT CARD */}
      {cardPatient && (
        <PatientCardModal
          patient={cardPatient}
          tenant={tenant}
          onClose={() => setCardPatient(null)}
        />
      )}

      {/* MODAL: PRINTABLE CONSULTATION SUMMARY / REFERRAL LETTER */}
      {printConsultation && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[#132B67]">
                  {printConsultation.referredTo ? 'CLINICAL REFERRAL & CONSULTATION SUMMARY' : 'OUTPATIENT CONSULTATION SUMMARY'}
                </div>
                <div className="text-base font-bold">{tenant.name}</div>
                <div className="text-[11px] text-slate-500">
                  {tenant.address} · {tenant.phone}
                </div>
              </div>
              <button type="button" onClick={() => setPrintConsultation(null)} className="print:hidden">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl">
              <div>
                <strong>Patient:</strong> {printConsultation.patientName} ({printConsultation.patientNumber})
              </div>
              <div>
                <strong>Clinician:</strong> Dr. {printConsultation.doctorName}
              </div>
              <div>
                <strong>Department:</strong> {printConsultation.department}
              </div>
              <div>
                <strong>Status:</strong> {printConsultation.status.toUpperCase()}
              </div>
            </div>
            <div className="space-y-2">
              <div><strong>Chief Complaint:</strong> {printConsultation.chiefComplaint}</div>
              {printConsultation.historyOfPresentIllness && <div><strong>HPI:</strong> {printConsultation.historyOfPresentIllness}</div>}
              {printConsultation.examinationFindings && <div><strong>Examination:</strong> {printConsultation.examinationFindings}</div>}
              <div>
                <strong>Diagnosis:</strong> {printConsultation.diagnosis} {printConsultation.icdCode && `(${printConsultation.icdCode})`}
              </div>
              <div><strong>Management Plan:</strong> {printConsultation.treatmentPlan || '—'}</div>
              {printConsultation.followUpDate && <div><strong>Follow-up Date:</strong> {printConsultation.followUpDate}</div>}
              {printConsultation.referredTo && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
                  <div className="font-bold text-amber-900">Referred To: {printConsultation.referredTo}</div>
                  <div>{printConsultation.referralNotes}</div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 print:hidden">
              <button type="button" onClick={() => setPrintConsultation(null)} className="px-4 py-2 rounded-xl border border-slate-200">
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-xl bg-[#132B67] text-white font-bold inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Print Summary
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
