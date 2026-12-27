import React, { useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Printer, Smile, Sparkles, X } from 'lucide-react';
import { ErpEmptyState, ErpPageHero, ErpStatCard } from '../components/ErpUi';
import { createDentalRecord, updateDentalBillingStatus } from '../lib/healthcareService';
import { formatMoney } from '../lib/format';
import type { DentalRecord, DentalToothEntry, PatientRecord, Tenant } from '../types/erp';

interface DentalClinicViewProps {
  tenant: Tenant;
  patients: PatientRecord[];
  dentalRecords: DentalRecord[];
  canManageDental: boolean;
  canWrite: boolean;
  readOnlyReason: string;
  onRefresh: () => void;
}

const UPPER_RIGHT = [18, 17, 16, 15, 14, 13, 12, 11];
const UPPER_LEFT = [21, 22, 23, 24, 25, 26, 27, 28];
const LOWER_RIGHT = [48, 47, 46, 45, 44, 43, 42, 41];
const LOWER_LEFT = [31, 32, 33, 34, 35, 36, 37, 38];

const TOOTH_STATUS_META: Record<
  DentalToothEntry['condition'],
  { label: string; badgeClass: string; toothClass: string }
> = {
  healthy: {
    label: 'Healthy',
    badgeClass: 'bg-slate-100 text-slate-700',
    toothClass: 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200',
  },
  caries: {
    label: 'Caries / Decay',
    badgeClass: 'bg-rose-100 text-rose-800',
    toothClass: 'bg-rose-500 border-rose-700 text-white',
  },
  filled: {
    label: 'Filled',
    badgeClass: 'bg-sky-100 text-sky-800',
    toothClass: 'bg-sky-500 border-sky-700 text-white',
  },
  crown: {
    label: 'Crown',
    badgeClass: 'bg-amber-100 text-amber-800',
    toothClass: 'bg-amber-400 border-amber-600 text-slate-950',
  },
  root_canal: {
    label: 'Root Canal',
    badgeClass: 'bg-purple-100 text-purple-800',
    toothClass: 'bg-purple-600 border-purple-800 text-white',
  },
  missing: {
    label: 'Missing',
    badgeClass: 'bg-slate-200 text-slate-600',
    toothClass: 'bg-slate-200 dark:bg-slate-800 border-dashed border-slate-400 text-slate-400 line-through',
  },
  extraction_needed: {
    label: 'Extraction Needed',
    badgeClass: 'bg-red-100 text-red-800',
    toothClass: 'bg-red-700 border-red-900 text-white',
  },
  fracture: {
    label: 'Fractured',
    badgeClass: 'bg-orange-100 text-orange-800',
    toothClass: 'bg-orange-500 border-orange-700 text-white',
  },
  implant: {
    label: 'Implant',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    toothClass: 'bg-emerald-600 border-emerald-800 text-white',
  },
};

const DENTAL_PROCEDURES = [
  { name: 'Dental Consultation & Oral Exam', price: 25000 },
  { name: 'Scaling & Polishing (Full Mouth)', price: 60000 },
  { name: 'Composite Tooth Filling (Single Surface)', price: 80000 },
  { name: 'Root Canal Therapy (RCT)', price: 250000 },
  { name: 'Simple Tooth Extraction', price: 50000 },
  { name: 'Surgical / Impacted Wisdom Extraction', price: 180000 },
  { name: 'Porcelain / Zirconia Crown', price: 350000 },
  { name: 'Periapical Dental X-Ray', price: 25000 },
];

export const DentalClinicView: React.FC<DentalClinicViewProps> = ({
  tenant,
  patients,
  dentalRecords,
  canManageDental,
  canWrite,
  readOnlyReason,
  onRefresh,
}) => {
  const cur = tenant.currency || 'TZS';
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [toothMap, setToothMap] = useState<Record<number, DentalToothEntry>>({});
  const [activeTooth, setActiveTooth] = useState<number>(16);
  const [toothStatus, setToothStatus] = useState<DentalToothEntry['condition']>('caries');
  const [toothNote, setToothNote] = useState('');
  const [toothProcedure, setToothProcedure] = useState('');

  const [diagnosis, setDiagnosis] = useState('');
  const [procedureName, setProcedureName] = useState(DENTAL_PROCEDURES[0].name);
  const [procedurePrice, setProcedurePrice] = useState(String(DENTAL_PROCEDURES[0].price));
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [prescriptionSummary, setPrescriptionSummary] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [printRecord, setPrintRecord] = useState<DentalRecord | null>(null);

  const patientMap = useMemo(() => {
    const m: Record<string, PatientRecord> = {};
    for (const p of patients) m[p.id] = p;
    return m;
  }, [patients]);

  const chartedEntries = useMemo(
    () => Object.values(toothMap).filter((t) => t.condition !== 'healthy' || t.notes || t.procedureDone),
    [toothMap]
  );

  const selectTooth = (num: number) => {
    setActiveTooth(num);
    const existing = toothMap[num];
    setToothStatus(existing?.condition || 'healthy');
    setToothNote(existing?.notes || '');
    setToothProcedure(existing?.procedureDone || '');
  };

  const applyToothUpdate = () => {
    setToothMap((prev) => ({
      ...prev,
      [activeTooth]: {
        toothNumber: activeTooth,
        condition: toothStatus,
        notes: toothNote.trim(),
        procedureDone: toothProcedure.trim(),
        updatedAtIso: new Date().toISOString(),
      },
    }));
  };

  const handleSaveDentalRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !canManageDental) return;
    const pat = patientMap[selectedPatientId];
    if (!pat) {
      setFeedback({ type: 'err', text: 'Select a patient from the master registry first.' });
      return;
    }
    if (!diagnosis.trim()) {
      setFeedback({ type: 'err', text: 'Enter a dental diagnosis before saving.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await createDentalRecord(tenant.id, {
        patient: pat,
        toothChart: chartedEntries,
        diagnosis: diagnosis.trim(),
        procedureName: procedureName.trim(),
        procedurePrice: Math.max(0, Number(procedurePrice) || 0),
        treatmentPlan: treatmentPlan.trim(),
        prescriptionSummary: prescriptionSummary.trim(),
        followUpDate,
        notes: notes.trim(),
      });
      setToothMap({});
      setDiagnosis('');
      setTreatmentPlan('');
      setPrescriptionSummary('');
      setFollowUpDate('');
      setNotes('');
      setFeedback({ type: 'ok', text: `Dental chart & procedure saved for ${pat.fullName}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save dental record.' });
    } finally {
      setBusy(false);
    }
  };

  const handleBillingChange = async (rec: DentalRecord, status: DentalRecord['billingStatus']) => {
    if (!canWrite || !canManageDental) return;
    setBusy(true);
    try {
      await updateDentalBillingStatus(tenant.id, rec.id, status);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Billing status update failed.' });
    } finally {
      setBusy(false);
    }
  };

  const renderToothRow = (teeth: number[], label: string) => (
    <div className="space-y-1">
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</div>
      <div className="grid grid-cols-8 gap-1.5">
        {teeth.map((n) => {
          const entry = toothMap[n];
          const status = entry?.condition || 'healthy';
          const meta = TOOTH_STATUS_META[status];
          const isSelected = activeTooth === n;
          return (
            <button
              key={n}
              type="button"
              onClick={() => selectTooth(n)}
              className={`h-11 rounded-lg border-2 flex flex-col items-center justify-center transition-all text-[11px] font-mono font-bold ${meta.toothClass} ${
                isSelected ? 'ring-2 ring-[#132B67] ring-offset-1 scale-105' : ''
              }`}
              title={`Tooth ${n}: ${meta.label}`}
            >
              <span>{n}</span>
              {status !== 'healthy' && <span className="text-[8px] uppercase leading-none opacity-90">{status.slice(0, 4)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );

  const totalDentalValue = dentalRecords.reduce((s, r) => s + (r.procedurePrice || 0), 0);
  const unpaidCount = dentalRecords.filter((r) => r.billingStatus !== 'paid').length;

  return (
    <div className="space-y-6 animate-erp-in">
      <ErpPageHero
        eyebrow="DENTAL CLINIC · 32-TOOTH FDI ODONTOGRAM"
        title="Dental Charting & Procedures"
        subtitle="Interactive adult FDI 32-tooth odontogram (11–48) linked directly to master patient records, procedures, treatment plans, and billing."
        icon={<Smile className="w-4 h-4 text-white" />}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ErpStatCard
          featured
          label="DENTAL VISITS RECORDED"
          value={dentalRecords.length.toLocaleString()}
          sub="Linked to master patient registry"
          icon={<Smile className="w-5 h-5" />}
        />
        <ErpStatCard
          label="TOTAL DENTAL BILLING"
          value={formatMoney(totalDentalValue, cur)}
          sub="Across all recorded dental procedures"
          icon={<Sparkles className="w-5 h-5" />}
          tone="emerald"
        />
        <ErpStatCard
          label="PENDING BILLING / UNPAID"
          value={unpaidCount.toLocaleString()}
          sub="Visits awaiting billing completion"
          icon={<ClipboardCheck className="w-5 h-5" />}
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Interactive Odontogram & Treatment Form */}
        <form onSubmit={handleSaveDentalRecord} className="lg:col-span-7 erp-card p-5 space-y-5 text-xs">
          <div>
            <label className="block font-semibold mb-1">Patient (Master Registry) *</label>
            <select
              required
              value={selectedPatientId}
              onChange={(e) => setSelectedPatientId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              <option value="">-- Select Patient --</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.patientNumber} · {p.fullName} ({p.phone})
                </option>
              ))}
            </select>
          </div>

          {/* 32-Tooth FDI Interactive Grid */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-900 dark:text-white">
                Interactive 32-Tooth FDI Adult Odontogram
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                {chartedEntries.length} tooth finding(s) marked
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {renderToothRow(UPPER_RIGHT, 'Q1 · Upper Right (18–11)')}
              {renderToothRow(UPPER_LEFT, 'Q2 · Upper Left (21–28)')}
              {renderToothRow(LOWER_RIGHT, 'Q4 · Lower Right (48–41)')}
              {renderToothRow(LOWER_LEFT, 'Q3 · Lower Left (31–38)')}
            </div>

            {/* Active Tooth Editor */}
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-bold text-[#132B67] dark:text-sky-300 mb-1">
                  Tooth #{activeTooth} Status
                </label>
                <select
                  value={toothStatus}
                  onChange={(e) => setToothStatus(e.target.value as DentalToothEntry['condition'])}
                  className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  {(Object.keys(TOOTH_STATUS_META) as DentalToothEntry['condition'][]).map((st) => (
                    <option key={st} value={st}>
                      {TOOTH_STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Procedure on #{activeTooth}</label>
                <input
                  type="text"
                  value={toothProcedure}
                  onChange={(e) => setToothProcedure(e.target.value)}
                  placeholder="e.g. Composite filling"
                  className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Tooth Note</label>
                <input
                  type="text"
                  value={toothNote}
                  onChange={(e) => setToothNote(e.target.value)}
                  placeholder="e.g. Mesial caries"
                  className="w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={applyToothUpdate}
                className="py-1.5 px-3 rounded-lg bg-[#132B67] text-white font-bold hover:bg-[#0E2152]"
              >
                Mark Tooth #{activeTooth}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Primary Dental Procedure</label>
              <select
                value={procedureName}
                onChange={(e) => {
                  const found = DENTAL_PROCEDURES.find((d) => d.name === e.target.value);
                  setProcedureName(e.target.value);
                  if (found) setProcedurePrice(String(found.price));
                }}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              >
                {DENTAL_PROCEDURES.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name} ({formatMoney(d.price, cur)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Procedure Fee ({cur})</label>
              <input
                type="number"
                min={0}
                value={procedurePrice}
                onChange={(e) => setProcedurePrice(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold mb-1">Dental Diagnosis *</label>
            <input
              type="text"
              required
              value={diagnosis}
              onChange={(e) => setDiagnosis(e.target.value)}
              placeholder="e.g. Deep dentinal caries tooth #16 with reversible pulpitis"
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Treatment Plan</label>
              <textarea
                rows={2}
                value={treatmentPlan}
                onChange={(e) => setTreatmentPlan(e.target.value)}
                placeholder="Staged dental plan, hygiene instructions..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Dental Prescription Summary</label>
              <textarea
                rows={2}
                value={prescriptionSummary}
                onChange={(e) => setPrescriptionSummary(e.target.value)}
                placeholder="e.g. Amoxicillin 500mg TDS ×5d, Ibuprofen 400mg PRN"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Follow-up Review Date</label>
              <input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Clinical Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Anesthesia used, hemostasis, consent..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || !canWrite || !canManageDental}
            className="w-full py-2.5 rounded-xl bg-[#132B67] text-white font-bold hover:bg-[#0E2152] disabled:opacity-50"
          >
            {busy ? 'Saving Dental Chart...' : 'Save Dental Chart & Treatment Record'}
          </button>
        </form>

        {/* Dental History List */}
        <div className="lg:col-span-5 erp-card p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Recorded Dental Visits ({dentalRecords.length})
          </h3>
          {dentalRecords.length === 0 ? (
            <ErpEmptyState
              icon={<Smile className="w-6 h-6" />}
              title="No dental records yet"
              description="Click teeth on the 32-tooth FDI odontogram to record caries, fillings, root canals, crowns, extractions, or implants."
            />
          ) : (
            <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
              {dentalRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 text-xs space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {rec.patientName} <span className="font-mono font-normal text-slate-500">({rec.patientNumber})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {rec.visitDate} · Dr. {rec.dentistName}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(rec.procedurePrice, cur)}
                    </span>
                  </div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{rec.procedureName}</div>
                  <div className="text-slate-600 dark:text-slate-300">Dx: {rec.diagnosis}</div>
                  {rec.toothChart.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {rec.toothChart.map((t) => (
                        <span
                          key={t.toothNumber}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                            TOOTH_STATUS_META[t.condition]?.badgeClass || 'bg-slate-100'
                          }`}
                        >
                          #{t.toothNumber} {TOOTH_STATUS_META[t.condition]?.label || t.condition}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1">
                    <select
                      disabled={!canWrite || !canManageDental || busy}
                      value={rec.billingStatus}
                      onChange={(e) => handleBillingChange(rec, e.target.value as DentalRecord['billingStatus'])}
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                    >
                      <option value="unbilled">Unbilled</option>
                      <option value="billed">Billed</option>
                      <option value="paid">Paid</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setPrintRecord(rec)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <Printer className="w-3 h-3" /> Print Chart
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* PRINTABLE DENTAL RECORD */}
      {printRecord && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[#132B67]">DENTAL CHART &amp; TREATMENT SUMMARY</div>
                <div className="text-base font-bold">{tenant.name}</div>
              </div>
              <button type="button" onClick={() => setPrintRecord(null)} className="print:hidden">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl">
              <div><strong>Patient:</strong> {printRecord.patientName} ({printRecord.patientNumber})</div>
              <div><strong>Date:</strong> {printRecord.visitDate}</div>
              <div><strong>Dentist:</strong> {printRecord.dentistName}</div>
              <div><strong>Procedure Fee:</strong> {formatMoney(printRecord.procedurePrice, cur)}</div>
            </div>
            <div><strong>Procedure:</strong> {printRecord.procedureName}</div>
            <div><strong>Diagnosis:</strong> {printRecord.diagnosis}</div>
            {printRecord.toothChart.length > 0 && (
              <div>
                <strong>FDI Charted Teeth:</strong>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {printRecord.toothChart.map((t) => (
                    <span key={t.toothNumber} className="px-2 py-1 rounded bg-slate-100 font-mono text-[11px]">
                      #{t.toothNumber}: {t.condition} {t.procedureDone ? `(${t.procedureDone})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {printRecord.treatmentPlan && <div><strong>Treatment Plan:</strong> {printRecord.treatmentPlan}</div>}
            {printRecord.prescriptionSummary && <div><strong>Prescription:</strong> {printRecord.prescriptionSummary}</div>}
            <div className="flex justify-end gap-2 print:hidden">
              <button type="button" onClick={() => setPrintRecord(null)} className="px-4 py-2 rounded-xl border border-slate-200">
                Close
              </button>
              <button type="button" onClick={() => window.print()} className="px-4 py-2 rounded-xl bg-[#132B67] text-white font-bold inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Print Dental Summary
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
