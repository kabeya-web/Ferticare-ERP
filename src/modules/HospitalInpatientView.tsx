import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BedDouble,
  CheckCircle2,
  ClipboardPlus,
  DollarSign,
  HeartPulse,
  Hospital,
  Plus,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import {
  addInpatientChargeOrPayment,
  admitPatientToBedAtomic,
  createNursingNote,
  createWardWithBeds,
  transferPatientBedAtomic,
  updateAdmissionDischargeStep,
  updateBedStatus,
} from '../lib/healthcareService';
import { evaluateDischargeReadiness } from '../lib/healthcareEngines';
import { formatMoney, todayIsoDate } from '../lib/format';
import type {
  HospitalBed,
  HospitalWard,
  InpatientAdmission,
  InpatientChargeItem,
  NursingCareNote,
  PatientRecord,
  Tenant,
} from '../types/erp';

interface HospitalInpatientViewProps {
  tenant: Tenant;
  patients: PatientRecord[];
  wards: HospitalWard[];
  beds: HospitalBed[];
  admissions: InpatientAdmission[];
  nursingNotes: NursingCareNote[];
  canManageInpatient: boolean;
  canRecordNursing: boolean;
  canAuthorizeClinicalDischarge: boolean;
  canClearFinancialDischarge: boolean;
  canWrite: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

type InpatientTab = 'bed_board' | 'admissions' | 'nursing_mar';

export const HospitalInpatientView: React.FC<HospitalInpatientViewProps> = ({
  tenant,
  patients,
  wards,
  beds,
  admissions,
  nursingNotes,
  canManageInpatient,
  canRecordNursing,
  canAuthorizeClinicalDischarge,
  canClearFinancialDischarge,
  canWrite,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [tab, setTab] = useState<InpatientTab>('bed_board');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // New Ward Modal
  const [wardModal, setWardModal] = useState(false);
  const [wName, setWName] = useState('');
  const [wType, setWType] = useState<HospitalWard['wardType']>('general');
  const [wDept, setWDept] = useState('Inpatient');
  const [wRate, setWRate] = useState('40000');
  const [wCapacity, setWCapacity] = useState('6');

  // Admit Patient Modal
  const [admitModal, setAdmitModal] = useState(false);
  const [admPatientId, setAdmPatientId] = useState('');
  const [admBedId, setAdmBedId] = useState('');
  const [admDept, setAdmDept] = useState('Internal Medicine');
  const [admReason, setAdmReason] = useState('');
  const [admDiagnosis, setAdmDiagnosis] = useState('');

  // Bed Transfer Modal
  const [transferTarget, setTransferTarget] = useState<InpatientAdmission | null>(null);
  const [transferBedId, setTransferBedId] = useState('');

  // Itemized Billing / Payment Modal
  const [billTarget, setBillTarget] = useState<InpatientAdmission | null>(null);
  const [chgDept, setChgDept] = useState<InpatientChargeItem['department']>('Pharmacy');
  const [chgDesc, setChgDesc] = useState('');
  const [chgQty, setChgQty] = useState('1');
  const [chgPrice, setChgPrice] = useState('0');
  const [payDelta, setPayDelta] = useState('0');
  const [insDelta, setInsDelta] = useState('0');

  // Clinical Discharge Modal
  const [dischargeTarget, setDischargeTarget] = useState<InpatientAdmission | null>(null);
  const [disSummary, setDisSummary] = useState('');
  const [disMeds, setDisMeds] = useState('');
  const [disFollowUp, setDisFollowUp] = useState('');

  // Printable Discharge Summary
  const [printDischarge, setPrintDischarge] = useState<InpatientAdmission | null>(null);

  // Nursing Care / MAR Form
  const [nAdmId, setNAdmId] = useState('');
  const [nType, setNType] = useState<NursingCareNote['noteType']>('medication_admin');
  const [nShift, setNShift] = useState<NursingCareNote['shift']>('morning');
  const [nSummary, setNSummary] = useState('');
  const [nMed, setNMed] = useState('');
  const [nDose, setNDose] = useState('');
  const [nFluidIn, setNFluidIn] = useState('');
  const [nFluidOut, setNFluidOut] = useState('');
  const [nVitals, setNVitals] = useState('');

  const patientMap = useMemo(() => {
    const m: Record<string, PatientRecord> = {};
    for (const p of patients) m[p.id] = p;
    return m;
  }, [patients]);

  const availableBeds = useMemo(() => beds.filter((b) => b.status === 'available'), [beds]);
  const occupiedCount = beds.filter((b) => b.status === 'occupied').length;
  const activeAdmissions = useMemo(
    () => admissions.filter((a) => a.status !== 'discharged'),
    [admissions]
  );

  const handleCreateWard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageInpatient || !wName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await createWardWithBeds(tenant.id, {
        name: wName.trim(),
        wardType: wType,
        department: wDept.trim() || 'Inpatient',
        dailyBedRate: Math.max(0, Number(wRate) || 0),
        capacity: Math.max(1, Math.min(30, Number(wCapacity) || 4)),
      });
      setWardModal(false);
      setWName('');
      setFeedback({ type: 'ok', text: `Ward "${wName.trim()}" created with ${wCapacity} beds.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create ward.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAdmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageInpatient) return;
    const pat = patientMap[admPatientId];
    const bed = beds.find((b) => b.id === admBedId);
    if (!pat || !bed) {
      setFeedback({ type: 'err', text: 'Select both a patient and an available bed.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const adm = await admitPatientToBedAtomic(
        tenant.id,
        {
          patient: pat,
          bed,
          department: admDept.trim() || 'Inpatient',
          admissionReason: admReason.trim() || 'Inpatient care',
          initialDiagnosis: admDiagnosis.trim() || 'Under inpatient evaluation',
        },
        admissions.length
      );
      setAdmitModal(false);
      setAdmReason('');
      setAdmDiagnosis('');
      setFeedback({
        type: 'ok',
        text: `Admitted ${pat.fullName} (${adm.admissionNumber}) to ${bed.wardName} / Bed ${bed.bedNumber}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Admission failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleTransferBed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !canWrite || !canManageInpatient) return;
    const newBed = beds.find((b) => b.id === transferBedId);
    if (!newBed) return;
    setBusy(true);
    setFeedback(null);
    try {
      await transferPatientBedAtomic(tenant.id, transferTarget, newBed);
      setTransferTarget(null);
      setTransferBedId('');
      setFeedback({
        type: 'ok',
        text: `Transferred ${transferTarget.patientName} to ${newBed.wardName} / ${newBed.bedNumber}. Previous bed marked for cleaning.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Bed transfer failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddChargeOrPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!billTarget || !canWrite) return;
    setBusy(true);
    setFeedback(null);
    try {
      const qty = Math.max(1, Number(chgQty) || 1);
      const unitPrice = Math.max(0, Number(chgPrice) || 0);
      await addInpatientChargeOrPayment(tenant.id, billTarget, {
        newCharge: chgDesc.trim()
          ? {
              date: todayIsoDate(),
              department: chgDept,
              description: chgDesc.trim(),
              qty,
              unitPrice,
              total: qty * unitPrice,
            }
          : undefined,
        paymentAmount: Math.max(0, Number(payDelta) || 0),
        insuranceCoveredDelta: Math.max(0, Number(insDelta) || 0),
      });
      setBillTarget(null);
      setChgDesc('');
      setChgPrice('0');
      setPayDelta('0');
      setInsDelta('0');
      setFeedback({ type: 'ok', text: `Updated itemized inpatient bill for ${billTarget.patientName}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Billing update failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleClinicalDischarge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dischargeTarget || !canWrite || !canAuthorizeClinicalDischarge) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateAdmissionDischargeStep(tenant.id, dischargeTarget, 'clinical_authorize', {
        dischargeSummary: disSummary.trim(),
        dischargeMedications: disMeds.trim(),
        dischargeFollowUpDate: disFollowUp,
      });
      setDischargeTarget(null);
      setFeedback({
        type: 'ok',
        text: `Doctor clinical discharge authorized for ${dischargeTarget.patientName}.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Clinical discharge failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleFinancialClearance = async (adm: InpatientAdmission) => {
    if (!canWrite || !canClearFinancialDischarge) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateAdmissionDischargeStep(tenant.id, adm, 'financial_clear');
      setFeedback({
        type: 'ok',
        text: `Financial clearance recorded for ${adm.patientName}.${adm.clinicalDischargeAuthorized ? ' Patient discharged & bed moved to cleaning.' : ' Awaiting doctor clinical authorization.'}`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Financial clearance failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNursingNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canRecordNursing) return;
    const adm = admissions.find((a) => a.id === nAdmId);
    if (!adm || !nSummary.trim()) {
      setFeedback({ type: 'err', text: 'Select an admitted patient and enter a care/MAR note.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await createNursingNote(tenant.id, {
        admissionId: adm.id,
        patientId: adm.patientId,
        patientName: adm.patientName,
        noteType: nType,
        shift: nShift,
        summary: nSummary.trim(),
        medicationGiven: nMed.trim(),
        dosageGiven: nDose.trim(),
        fluidIntakeMl: Number(nFluidIn) || 0,
        fluidOutputMl: Number(nFluidOut) || 0,
        vitalsSnapshot: nVitals.trim(),
      });
      setNSummary('');
      setNMed('');
      setNDose('');
      setNFluidIn('');
      setNFluidOut('');
      setNVitals('');
      setFeedback({ type: 'ok', text: `Append-only nursing/MAR note saved for ${adm.patientName}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save nursing note.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="HOSPITAL INPATIENT · WARDS, BEDS & MAR"
        title="Inpatient Wards, Admissions & Discharge"
        subtitle="Visual bed board with atomic double-occupancy prevention, bed transfers, nursing MAR & shift handovers, itemized billing, and dual clinical/financial discharge."
        icon={<Hospital className="w-4 h-4 text-white" />}
        actions={
          <>
            {canWrite && canManageInpatient && (
              <>
                <button type="button" onClick={() => setWardModal(true)} className="erp-btn-hero-secondary">
                  <Plus className="w-4 h-4" /> Create Ward &amp; Beds
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdmPatientId(patients[0]?.id || '');
                    setAdmBedId(availableBeds[0]?.id || '');
                    setAdmitModal(true);
                  }}
                  className="erp-btn-hero-primary"
                >
                  <BedDouble className="w-4 h-4" /> Admit Patient
                </button>
              </>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpStatCard
          featured
          label="BED OCCUPANCY"
          value={`${occupiedCount} / ${beds.length}`}
          sub={`${availableBeds.length} available · ${wards.length} ward(s)`}
          icon={<BedDouble className="w-5 h-5" />}
        />
        <ErpStatCard
          label="ACTIVE ADMISSIONS"
          value={activeAdmissions.length.toLocaleString()}
          sub={`${admissions.length} total admissions`}
          icon={<Hospital className="w-5 h-5" />}
          tone="sky"
        />
        <ErpStatCard
          label="NURSING / MAR ENTRIES"
          value={nursingNotes.length.toLocaleString()}
          sub="Append-only care & medication records"
          icon={<HeartPulse className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="INPATIENT BALANCE DUE"
          value={formatMoney(
            activeAdmissions.reduce((s, a) => s + (a.balanceDue || 0), 0),
            cur
          )}
          sub="Across currently admitted patients"
          icon={<DollarSign className="w-5 h-5" />}
          tone="amber"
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

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['bed_board', `Visual Bed Board (${beds.length})`],
            ['admissions', `Admissions & Discharge (${admissions.length})`],
            ['nursing_mar', `Nursing Care & MAR (${nursingNotes.length})`],
          ] as Array<[InpatientTab, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors ${
              tab === k
                ? 'bg-[#132B67] text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: VISUAL BED BOARD */}
      {tab === 'bed_board' && (
        <div className="space-y-5">
          {wards.length === 0 ? (
            <div className="erp-card p-6">
              <ErpEmptyState
                icon={<BedDouble className="w-6 h-6" />}
                title="No hospital wards configured yet"
                description="Create General, Maternity, Pediatric, Surgical, ICU, or Private wards with auto-generated numbered beds."
              />
            </div>
          ) : (
            wards.map((ward) => {
              const wardBeds = beds.filter((b) => b.wardId === ward.id);
              return (
                <div key={ward.id} className="erp-card p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{ward.name}</h3>
                      <p className="text-[11px] text-slate-500 capitalize">
                        {ward.wardType} ward · {ward.department} · Daily rate {formatMoney(ward.dailyBedRate, cur)}
                      </p>
                    </div>
                    <span className="text-xs font-mono font-bold text-slate-600 dark:text-slate-300">
                      {wardBeds.filter((b) => b.status === 'occupied').length}/{wardBeds.length} occupied
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                    {wardBeds.map((b) => (
                      <div
                        key={b.id}
                        className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                          b.status === 'occupied'
                            ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800'
                            : b.status === 'available'
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800'
                              : 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold">{b.bedNumber}</span>
                          <span className="text-[10px] font-bold uppercase">{b.status}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">{b.roomNumber}</div>
                        {b.currentPatientName ? (
                          <div className="font-semibold text-slate-900 dark:text-white truncate">{b.currentPatientName}</div>
                        ) : (
                          <div className="text-[11px] text-slate-400">Open</div>
                        )}
                        {canWrite && canManageInpatient && b.status !== 'occupied' && (
                          <div className="flex gap-1 pt-1">
                            {b.status !== 'available' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  await updateBedStatus(tenant.id, b.id, 'available');
                                  await onRefresh();
                                  setBusy(false);
                                }}
                                className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-semibold"
                              >
                                Mark Ready
                              </button>
                            )}
                            {b.status === 'available' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdmPatientId(patients[0]?.id || '');
                                  setAdmBedId(b.id);
                                  setAdmitModal(true);
                                }}
                                className="px-2 py-0.5 rounded bg-[#132B67] text-white text-[10px] font-semibold"
                              >
                                Admit Here
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: ADMISSIONS, BILLING & DUAL DISCHARGE */}
      {tab === 'admissions' && (
        <div className="erp-card p-5 space-y-4">
          {admissions.length === 0 ? (
            <ErpEmptyState
              icon={<Hospital className="w-6 h-6" />}
              title="No inpatient admissions recorded"
              description="Admit patients to available beds, record itemized charges, and enforce separate Clinical Discharge Authorization and Financial Clearance."
            />
          ) : (
            <div className="space-y-4">
              {admissions.map((adm) => {
                const readiness = evaluateDischargeReadiness(adm);
                return (
                  <div
                    key={adm.id}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#132B67] dark:text-sky-300">{adm.admissionNumber}</span>
                          <span className="font-bold text-sm text-slate-900 dark:text-white">{adm.patientName}</span>
                          <span className="text-slate-500 font-mono">({adm.patientNumber})</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {adm.wardName} · Bed {adm.bedNumber} · Admitted {adm.admissionDate} · Dr. {adm.admittingDoctorName}
                        </div>
                        <div className="text-slate-700 dark:text-slate-300 mt-1">
                          <strong>Initial Dx:</strong> {adm.initialDiagnosis}
                        </div>
                      </div>
                      <div className="text-right space-y-1">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-bold uppercase ${
                            adm.status === 'discharged'
                              ? 'bg-emerald-100 text-emerald-800'
                              : adm.status === 'clinically_discharged'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {adm.status.replace('_', ' ')}
                        </span>
                        <div className="font-mono text-[11px]">
                          Charges: <strong>{formatMoney(adm.totalCharges, cur)}</strong> · Paid:{' '}
                          <strong className="text-emerald-700">{formatMoney(adm.amountPaid, cur)}</strong> · Due:{' '}
                          <strong className="text-rose-700">{formatMoney(adm.balanceDue, cur)}</strong>
                        </div>
                      </div>
                    </div>

                    {/* Dual Discharge Readiness Indicators */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 ${
                          adm.clinicalDischargeAuthorized
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Clinical Discharge: {adm.clinicalDischargeAuthorized ? `Authorized (${adm.clinicalDischargeByName})` : 'Pending Doctor'}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 ${
                          adm.financialCleared
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <DollarSign className="w-3.5 h-3.5" />
                        Financial Clearance: {adm.financialCleared ? `Cleared (${adm.financialClearedByName})` : 'Pending Billing'}
                      </span>
                      {!readiness.readyForFinalRelease && adm.status !== 'discharged' && (
                        <span className="text-[11px] text-amber-700 dark:text-amber-300">
                          {readiness.blockers.join(' • ')}
                        </span>
                      )}
                    </div>

                    {/* Action Bar */}
                    <div className="flex flex-wrap gap-2">
                      {canWrite && adm.status !== 'discharged' && (
                        <>
                          {canManageInpatient && availableBeds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setTransferTarget(adm);
                                setTransferBedId(availableBeds[0]?.id || '');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" /> Transfer Bed
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setBillTarget(adm)}
                            className="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-semibold inline-flex items-center gap-1"
                          >
                            <DollarSign className="w-3.5 h-3.5" /> Add Charge / Payment
                          </button>
                          {canAuthorizeClinicalDischarge && !adm.clinicalDischargeAuthorized && (
                            <button
                              type="button"
                              onClick={() => {
                                setDischargeTarget(adm);
                                setDisSummary(adm.dischargeSummary || '');
                                setDisMeds(adm.dischargeMedications || '');
                                setDisFollowUp(adm.dischargeFollowUpDate || '');
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#132B67] text-white font-semibold"
                            >
                              Authorize Clinical Discharge
                            </button>
                          )}
                          {canClearFinancialDischarge && !adm.financialCleared && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleFinancialClearance(adm)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                            >
                              Grant Financial Clearance
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setPrintDischarge(adm)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
                      >
                        <Printer className="w-3.5 h-3.5" /> Discharge &amp; Bill Summary
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: NURSING CARE & MAR */}
      {tab === 'nursing_mar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveNursingNote} className="lg:col-span-5 erp-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardPlus className="w-4 h-4 text-emerald-600" /> Record Nursing Note / MAR Entry
            </h3>
            <div>
              <label className="block font-semibold mb-1">Admitted Patient *</label>
              <select
                required
                value={nAdmId}
                onChange={(e) => setNAdmId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">-- Select Admitted Patient --</option>
                {activeAdmissions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.admissionNumber} · {a.patientName} ({a.wardName} / {a.bedNumber})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Entry Type</label>
                <select
                  value={nType}
                  onChange={(e) => setNType(e.target.value as NursingCareNote['noteType'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="medication_admin">MAR (Medication Given)</option>
                  <option value="vitals">Ward Vitals Chart</option>
                  <option value="observation">Clinical Observation</option>
                  <option value="fluid_io">Fluid Intake / Output</option>
                  <option value="care_plan">Nursing Care Plan</option>
                  <option value="shift_handover">Shift Handover</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Shift</label>
                <select
                  value={nShift}
                  onChange={(e) => setNShift(e.target.value as NursingCareNote['shift'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="morning">Morning</option>
                  <option value="afternoon">Afternoon</option>
                  <option value="night">Night</option>
                </select>
              </div>
            </div>
            {nType === 'medication_admin' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Medication Given</label>
                  <input
                    type="text"
                    value={nMed}
                    onChange={(e) => setNMed(e.target.value)}
                    placeholder="e.g. Ceftriaxone IV"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Dosage &amp; Route</label>
                  <input
                    type="text"
                    value={nDose}
                    onChange={(e) => setNDose(e.target.value)}
                    placeholder="e.g. 1g IV slow push"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}
            {nType === 'fluid_io' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Fluid Intake (mL)</label>
                  <input
                    type="number"
                    min={0}
                    value={nFluidIn}
                    onChange={(e) => setNFluidIn(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Fluid Output (mL)</label>
                  <input
                    type="number"
                    min={0}
                    value={nFluidOut}
                    onChange={(e) => setNFluidOut(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">Vitals Snapshot (optional)</label>
              <input
                type="text"
                value={nVitals}
                onChange={(e) => setNVitals(e.target.value)}
                placeholder="e.g. BP 118/76 · T 36.9°C · P 78 · SpO2 98%"
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Care / Handover Note *</label>
              <textarea
                rows={3}
                required
                value={nSummary}
                onChange={(e) => setNSummary(e.target.value)}
                placeholder="Patient response, nursing actions, handover items..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !canWrite || !canRecordNursing}
              className="w-full py-2.5 rounded-xl bg-[#132B67] text-white font-bold disabled:opacity-50"
            >
              Save Append-Only Nursing Entry
            </button>
          </form>

          <div className="lg:col-span-7 erp-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Recent Ward Nursing &amp; MAR Log ({nursingNotes.length})
            </h3>
            {nursingNotes.length === 0 ? (
              <ErpEmptyState
                icon={<HeartPulse className="w-6 h-6" />}
                title="No nursing or MAR entries yet"
                description="All inpatient nursing observations, medication administrations, fluid I/O, and shift handovers are permanently logged here."
              />
            ) : (
              <div className="space-y-2.5 max-h-[580px] overflow-y-auto pr-1">
                {nursingNotes.slice(0, 40).map((n) => (
                  <div
                    key={n.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {n.patientName}{' '}
                        <span className="ml-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] uppercase">
                          {n.noteType.replace('_', ' ')} · {n.shift}
                        </span>
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {n.recordedAtIso?.slice(0, 16).replace('T', ' ')} · {n.nurseName}
                      </span>
                    </div>
                    {n.medicationGiven && (
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        MAR: {n.medicationGiven} ({n.dosageGiven})
                      </div>
                    )}
                    {((n.fluidIntakeMl ?? 0) > 0 || (n.fluidOutputMl ?? 0) > 0) && (
                      <div className="font-mono text-[11px] text-sky-700 dark:text-sky-300">
                        Fluid I/O: In {n.fluidIntakeMl ?? 0} mL / Out {n.fluidOutputMl ?? 0} mL
                      </div>
                    )}
                    {n.vitalsSnapshot && <div className="font-mono text-[11px] text-slate-600">{n.vitalsSnapshot}</div>}
                    <div className="text-slate-700 dark:text-slate-200">{n.summary}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: CREATE WARD */}
      {wardModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleCreateWard} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Create Ward &amp; Auto-Generate Beds</h3>
              <button type="button" onClick={() => setWardModal(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Ward Name *</label>
              <input
                type="text"
                required
                value={wName}
                onChange={(e) => setWName(e.target.value)}
                placeholder="e.g. General Male Ward / Maternity Suite"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Ward Type</label>
                <select
                  value={wType}
                  onChange={(e) => setWType(e.target.value as HospitalWard['wardType'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="general">General</option>
                  <option value="private">Private</option>
                  <option value="maternity">Maternity</option>
                  <option value="pediatric">Pediatric</option>
                  <option value="surgical">Surgical</option>
                  <option value="icu">ICU / HDU</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <input
                  type="text"
                  value={wDept}
                  onChange={(e) => setWDept(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Daily Bed Rate ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={wRate}
                  onChange={(e) => setWRate(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Number of Beds (1–30)</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={wCapacity}
                  onChange={(e) => setWCapacity(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setWardModal(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Create Ward
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ADMIT PATIENT */}
      {admitModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleAdmit} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Admit Patient (Atomic Bed Lock)</h3>
              <button type="button" onClick={() => setAdmitModal(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Patient *</label>
              <select
                required
                value={admPatientId}
                onChange={(e) => setAdmPatientId(e.target.value)}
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
            <div>
              <label className="block font-semibold mb-1">Available Bed *</label>
              <select
                required
                value={admBedId}
                onChange={(e) => setAdmBedId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                <option value="">-- Select Available Bed --</option>
                {availableBeds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.wardName} · {b.bedNumber} ({formatMoney(b.dailyRate, cur)}/day)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Department</label>
              <input
                type="text"
                value={admDept}
                onChange={(e) => setAdmDept(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Admission Diagnosis *</label>
              <input
                type="text"
                required
                value={admDiagnosis}
                onChange={(e) => setAdmDiagnosis(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Reason for Admission</label>
              <input
                type="text"
                value={admReason}
                onChange={(e) => setAdmReason(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdmitModal(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Confirm Admission
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: TRANSFER BED */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleTransferBed} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Transfer Bed · {transferTarget.patientName}</h3>
              <button type="button" onClick={() => setTransferTarget(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Target Available Bed *</label>
              <select
                required
                value={transferBedId}
                onChange={(e) => setTransferBedId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                {availableBeds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.wardName} · {b.bedNumber}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTransferTarget(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Transfer Atomically
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: INPATIENT BILLING / PAYMENT */}
      {billTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleAddChargeOrPayment} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Inpatient Charge / Payment · {billTarget.patientName}</h3>
              <button type="button" onClick={() => setBillTarget(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Charge Department</label>
                <select
                  value={chgDept}
                  onChange={(e) => setChgDept(e.target.value as InpatientChargeItem['department'])}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="Bed & Ward">Bed &amp; Ward</option>
                  <option value="Pharmacy">Pharmacy / Medicines</option>
                  <option value="Laboratory">Laboratory</option>
                  <option value="Radiology">Radiology / Imaging</option>
                  <option value="Consultation">Doctor Ward Round / Consultation</option>
                  <option value="Procedure">Procedure / Theatre</option>
                  <option value="Nursing">Consumables &amp; Nursing</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Item Description (leave blank if payment only)</label>
                <input
                  type="text"
                  value={chgDesc}
                  onChange={(e) => setChgDesc(e.target.value)}
                  placeholder="e.g. IV Fluids + Cannula / Day 2 Bed Fee"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Qty</label>
                <input
                  type="number"
                  min={1}
                  value={chgQty}
                  onChange={(e) => setChgQty(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Unit Price ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={chgPrice}
                  onChange={(e) => setChgPrice(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Patient Payment Received ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={payDelta}
                  onChange={(e) => setPayDelta(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Verified Insurance Cover ({cur})</label>
                <input
                  type="number"
                  min={0}
                  value={insDelta}
                  onChange={(e) => setInsDelta(e.target.value)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBillTarget(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-sky-600 text-white font-bold">
                Update Inpatient Bill
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CLINICAL DISCHARGE AUTHORIZATION */}
      {dischargeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleClinicalDischarge} className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Doctor Clinical Discharge Authorization</h3>
              <button type="button" onClick={() => setDischargeTarget(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">Clinical Discharge Summary *</label>
              <textarea
                rows={3}
                required
                value={disSummary}
                onChange={(e) => setDisSummary(e.target.value)}
                placeholder="Hospital course, final diagnosis, condition at discharge..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Discharge Medications &amp; Instructions</label>
              <textarea
                rows={2}
                value={disMeds}
                onChange={(e) => setDisMeds(e.target.value)}
                placeholder="Take-home medications and warning signs..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Follow-up Review Date</label>
              <input
                type="date"
                value={disFollowUp}
                onChange={(e) => setDisFollowUp(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDischargeTarget(null)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#132B67] text-white font-bold">
                Authorize Clinical Discharge
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRINTABLE DISCHARGE SUMMARY & ITEMIZED BILL */}
      {printDischarge && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[#132B67]">
                  INPATIENT DISCHARGE SUMMARY &amp; ITEMIZED STATEMENT
                </div>
                <div className="text-base font-bold">{tenant.name}</div>
              </div>
              <button type="button" onClick={() => setPrintDischarge(null)} className="print:hidden">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl">
              <div><strong>Admission #:</strong> {printDischarge.admissionNumber}</div>
              <div><strong>Patient:</strong> {printDischarge.patientName} ({printDischarge.patientNumber})</div>
              <div><strong>Ward / Bed:</strong> {printDischarge.wardName} / {printDischarge.bedNumber}</div>
              <div><strong>Admitted:</strong> {printDischarge.admissionDate}</div>
            </div>
            <div><strong>Diagnosis:</strong> {printDischarge.initialDiagnosis}</div>
            {printDischarge.dischargeSummary && <div><strong>Discharge Summary:</strong> {printDischarge.dischargeSummary}</div>}
            {printDischarge.dischargeMedications && <div><strong>Take-Home Medications:</strong> {printDischarge.dischargeMedications}</div>}
            <table className="w-full text-left border border-slate-200">
              <thead>
                <tr className="bg-slate-100 text-[11px]">
                  <th className="p-2">Date</th>
                  <th className="p-2">Department &amp; Item</th>
                  <th className="p-2 text-right">Total ({cur})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(printDischarge.charges || []).map((c) => (
                  <tr key={c.id}>
                    <td className="p-2 font-mono">{c.date}</td>
                    <td className="p-2"><strong>{c.department}:</strong> {c.description} (×{c.qty})</td>
                    <td className="p-2 text-right font-mono">{formatMoney(c.total, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-right font-mono space-y-1">
              <div>Total Charges: <strong>{formatMoney(printDischarge.totalCharges, cur)}</strong></div>
              <div>Insurance Covered: <strong>{formatMoney(printDischarge.insuranceCovered, cur)}</strong></div>
              <div>Patient Paid: <strong>{formatMoney(printDischarge.amountPaid, cur)}</strong></div>
              <div className="text-sm font-bold">Balance Due: {formatMoney(printDischarge.balanceDue, cur)}</div>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button type="button" onClick={() => setPrintDischarge(null)} className="px-4 py-2 rounded-xl border border-slate-200">
                Close
              </button>
              <button type="button" onClick={() => window.print()} className="px-4 py-2 rounded-xl bg-[#132B67] text-white font-bold inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Print Summary
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
